#include "pxw_chemistry.h"

#include <cuda_runtime_api.h>

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

namespace {
constexpr uint32_t kMagic = 0x50575843u;

template <typename T>
bool readExact(FILE *file, T *out, size_t count) {
  return std::fread(out, sizeof(T), count, file) == count;
}

bool checkCuda(cudaError_t status, const char *operation) {
  if (status == cudaSuccess) return true;
  std::fprintf(stderr, "%s: %s\n", operation, cudaGetErrorString(status));
  return false;
}

bool checkChem(int status, const char *operation) {
  if (status == PXW_CHEM_OK) return true;
  std::fprintf(stderr, "%s: %s (%d)\n", operation, pxwChemLastError(), status);
  return false;
}
}

int main(int argc, char **argv) {
  if (argc != 5) {
    std::fprintf(stderr, "usage: device_buffer_cuda <chem.inp> <therm.dat> <states.bin> <result.bin>\n");
    return 2;
  }

  FILE *input = std::fopen(argv[3], "rb");
  if (!input) { std::perror("open states"); return 2; }
  int header[3] = {};
  if (!readExact(input, header, 3) || static_cast<uint32_t>(header[0]) != kMagic ||
      header[1] <= 0 || header[2] <= 0) {
    std::fprintf(stderr, "invalid state fixture\n"); std::fclose(input); return 2;
  }
  const int nBatch = header[1], stride = header[2];
  std::vector<double> state(static_cast<size_t>(nBatch) * stride);
  if (!readExact(input, state.data(), state.size())) {
    std::fprintf(stderr, "truncated state fixture\n"); std::fclose(input); return 2;
  }
  std::fclose(input);

  int deviceCount = 0;
  if (!checkCuda(cudaGetDeviceCount(&deviceCount), "cudaGetDeviceCount") || deviceCount < 1) return 3;
  cudaDeviceProp device{};
  if (!checkCuda(cudaGetDeviceProperties(&device, 0), "cudaGetDeviceProperties")) return 3;
  if (std::strstr(device.name, "MX450") == nullptr || device.major != 7 || device.minor != 5) {
    std::fprintf(stderr, "device-buffer gate requires the qualified SM 7.5 MX450-or-newer target\n");
    return 3;
  }

  bool initialized = false;
  PxwChemHandle model = PXW_CHEM_INVALID_HANDLE;
  std::vector<PxwChemDeviceBufferHandle> buffers;
  auto finish = [&](int code) {
    if (model) {
      for (auto id : buffers) pxwChemDeviceBufferRelease(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, id);
      pxwChemDestroy(model);
    }
    if (initialized) pxwChemFinalize();
    return code;
  };

  if (!checkChem(pxwChemInitialize(argc, argv), "pxwChemInitialize")) return finish(1);
  initialized = true;
  if (!checkChem(pxwChemCreate(argv[1], argv[2], &model), "pxwChemCreate")) return finish(1);
  PxwChemCapabilities capabilities{};
  if (!checkChem(pxwChemGetCapabilities(model, &capabilities), "pxwChemGetCapabilities")) return finish(1);
  if (capabilities.backend != PXW_CHEM_BACKEND_NATIVE_GPU ||
      capabilities.stateStride != static_cast<uint32_t>(stride)) {
    std::fprintf(stderr, "CUDA backend/fixture shape mismatch\n"); return finish(1);
  }
  if ((capabilities.caps & PXW_CHEM_CAP_DEVICE_BUFFER_ABI) == 0) {
    std::fprintf(stderr, "verified CUDA device-buffer capability bit is missing\n"); return finish(1);
  }

  const size_t omegaCount = static_cast<size_t>(nBatch) * capabilities.nSpecies;
  const size_t ropCount = static_cast<size_t>(nBatch) * capabilities.nReactions;
  std::vector<double> omegaHost(omegaCount), forwardHost(ropCount), reverseHost(ropCount);
  if (!checkChem(pxwChemNetProduction(model, nBatch, state.data(), omegaHost.data()), "host ABI net production") ||
      !checkChem(pxwChemRateOfProgress(model, nBatch, state.data(), forwardHost.data(), reverseHost.data()),
                 "host ABI rate of progress")) return finish(1);
  PxwChemTransferTelemetry before{};
  before.structSize = sizeof(before);
  if (!checkChem(pxwChemGetTransferTelemetry(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, &before),
                 "transfer telemetry before device call")) return finish(1);
  if (!before.hostToDeviceBytes || !before.deviceToHostBytes) {
    std::fprintf(stderr, "legacy host path did not record its actual staging transfers\n"); return finish(1);
  }

  auto createBuffer = [&](uint32_t kind, PxwChemDeviceBufferDescriptor &desc) -> bool {
    desc = {};
    desc.structSize = sizeof(desc);
    if (!checkChem(pxwChemDeviceBufferCreate(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION,
                                              kind, nBatch, &desc), "device buffer create")) return false;
    buffers.push_back(desc.handle);
    return desc.devicePointer != 0 && desc.byteLength != 0 &&
      desc.deviceOrdinal == 0;
  };
  PxwChemDeviceBufferDescriptor stateDesc{}, omegaDesc{}, forwardDesc{}, reverseDesc{};
  if (!createBuffer(PXW_CHEM_DEVICE_STATE, stateDesc) ||
      !createBuffer(PXW_CHEM_DEVICE_NET_PRODUCTION, omegaDesc) ||
      !createBuffer(PXW_CHEM_DEVICE_ROP_FORWARD, forwardDesc) ||
      !createBuffer(PXW_CHEM_DEVICE_ROP_REVERSE, reverseDesc)) return finish(1);
  if (stateDesc.rows != static_cast<uint32_t>(nBatch) || stateDesc.columns != static_cast<uint32_t>(stride) ||
      omegaDesc.columns != capabilities.nSpecies || forwardDesc.columns != capabilities.nReactions ||
      reverseDesc.columns != capabilities.nReactions ||
      stateDesc.executionStream != omegaDesc.executionStream ||
      stateDesc.executionStream != forwardDesc.executionStream ||
      stateDesc.executionStream != reverseDesc.executionStream) {
    std::fprintf(stderr, "device buffer descriptor dimensions or stream do not match\n"); return finish(1);
  }

  const auto stream = reinterpret_cast<cudaStream_t>(static_cast<uintptr_t>(stateDesc.executionStream));
  if (!checkCuda(cudaMemcpyAsync(reinterpret_cast<void *>(static_cast<uintptr_t>(stateDesc.devicePointer)),
                                  state.data(), stateDesc.byteLength, cudaMemcpyHostToDevice, stream),
                 "stage test fixture on TChem stream")) return finish(1);
  if (!checkChem(pxwChemDeviceNetProduction(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION,
                                            stateDesc.handle, omegaDesc.handle),
                 "device buffer net production") ||
      !checkChem(pxwChemDeviceRateOfProgress(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION,
                                             stateDesc.handle, forwardDesc.handle, reverseDesc.handle),
                 "device buffer rate of progress") ||
      !checkChem(pxwChemDeviceSynchronize(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION),
                 "device buffer synchronize")) return finish(1);

  std::vector<double> omegaDevice(omegaCount), forwardDevice(ropCount), reverseDevice(ropCount);
  if (!checkCuda(cudaMemcpyAsync(omegaDevice.data(), reinterpret_cast<void *>(static_cast<uintptr_t>(omegaDesc.devicePointer)),
                                  omegaDesc.byteLength, cudaMemcpyDeviceToHost, stream), "read net production") ||
      !checkCuda(cudaMemcpyAsync(forwardDevice.data(), reinterpret_cast<void *>(static_cast<uintptr_t>(forwardDesc.devicePointer)),
                                  forwardDesc.byteLength, cudaMemcpyDeviceToHost, stream), "read forward ROP") ||
      !checkCuda(cudaMemcpyAsync(reverseDevice.data(), reinterpret_cast<void *>(static_cast<uintptr_t>(reverseDesc.devicePointer)),
                                  reverseDesc.byteLength, cudaMemcpyDeviceToHost, stream), "read reverse ROP") ||
      !checkCuda(cudaStreamSynchronize(stream), "readback synchronize")) return finish(1);

  auto equal = [](const std::vector<double> &a, const std::vector<double> &b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i)
      if (!std::isfinite(a[i]) || std::abs(a[i] - b[i]) > 1e-12 * (1.0 + std::abs(a[i]))) return false;
    return true;
  };
  if (!equal(omegaHost, omegaDevice) || !equal(forwardHost, forwardDevice) || !equal(reverseHost, reverseDevice)) {
    std::fprintf(stderr, "device-buffer outputs differ from the host ABI at identical numerical settings\n");
    return finish(1);
  }

  PxwChemTransferTelemetry after{};
  after.structSize = sizeof(after);
  if (!checkChem(pxwChemGetTransferTelemetry(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, &after),
                 "transfer telemetry after device call")) return finish(1);
  if (before.hostToDeviceBytes != after.hostToDeviceBytes || before.deviceToHostBytes != after.deviceToHostBytes) {
    std::fprintf(stderr, "device-resident calls incurred library-side host/device copies\n"); return finish(1);
  }
  PxwChemExecutionTelemetry timing{};
  timing.structSize = sizeof(timing);
  if (!checkChem(pxwChemGetExecutionTelemetry(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, &timing),
                 "CUDA-event telemetry")) return finish(1);
  if (timing.gpuEventTimingSupported != 1 || timing.completedSamples == 0 ||
      !std::isfinite(timing.lastGpuExecutionMs) || timing.lastGpuExecutionMs < 0) {
    std::fprintf(stderr, "direct TChem call did not produce actual CUDA-event timing\n"); return finish(1);
  }
  std::printf("CUDA_DEVICE=%s cc=%d.%d batch=%d species=%u reactions=%u\n",
              device.name, device.major, device.minor, nBatch,
              capabilities.nSpecies, capabilities.nReactions);
  std::printf("LIBRARY_TRANSFER_DELTA h2d=0 d2h=0 external_test_stage_h2d=%llu external_validation_d2h=%llu\n",
              static_cast<unsigned long long>(stateDesc.byteLength),
              static_cast<unsigned long long>(omegaDesc.byteLength + forwardDesc.byteLength + reverseDesc.byteLength));
  std::printf("CUDA_EVENT_MS=%.6f samples=%u\n", timing.lastGpuExecutionMs, timing.completedSamples);

  FILE *output = std::fopen(argv[4], "wb");
  if (!output) { std::perror("open result"); return finish(2); }
  const bool wrote = std::fwrite(omegaDevice.data(), sizeof(double), omegaDevice.size(), output) == omegaDevice.size() &&
    std::fwrite(forwardDevice.data(), sizeof(double), forwardDevice.size(), output) == forwardDevice.size() &&
    std::fwrite(reverseDevice.data(), sizeof(double), reverseDevice.size(), output) == reverseDevice.size();
  std::fclose(output);
  if (wrote) std::printf("PXW_CHEM_DEVICE_BUFFER_CUDA_PASS\n");
  return finish(wrote ? 0 : 2);
}
