/*
 * Narrow CUDA evidence gate for the PRODUCTION public thermochemistry C ABI.
 *
 * This driver is deliberately different from tests/native/validate_gpu.cpp
 * (the upstream LANE A gate): it does NOT launch any TChem kernel itself and
 * does NOT import any TChem kernel implementation.  Every numeric value it
 * consumes is obtained through the public pxwChem* C API declared in
 * bindings/c/pxw_chemistry.h, i.e. the exact same binary that ships in the
 * product.  The Kokkos / TChem / CUDA headers below are included only to
 * report honest device evidence (execution-space type, CUDA runtime version,
 * attached GPU) - never to compute the numbers being compared.
 *
 * It prints PXW_CHEM-ish evidence tokens and exits 0 only when:
 *   - Kokkos was built with CUDA and TChem::exec_space is Kokkos::Cuda,
 *   - pxwChemCreate selected PXW_CHEM_BACKEND_NATIVE_GPU,
 *   - pxwChemGetCapabilities reports the independently verified 0x280d mask,
 *   - pxwChemNetProduction / pxwChemRateOfProgress ran through that binding on
 *     the real device with no CUDA error, and
 *   - the resulting gpu.bin is written for gpu_compare.py to check against the
 *     Cantera oracle and CPU TChem.
 *
 * Usage: pxw_chemistry_public_api_cuda <chem.inp> <therm.dat> <states.bin> <gpu.bin>
 * The wrapper script scripts/test-tchem-public-api-cuda.sh performs the
 * comparison and emits the single marker PXW_CHEM_PUBLIC_API_CUDA_PASS.
 */
#include "pxw_chemistry.h" /* the public API under test */

/* Device evidence only - no numeric kernel call from these headers. */
#include <TChem_Util.hpp>
#include <Kokkos_Core.hpp>
#include <cuda_runtime.h>

#include <cstdio>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <type_traits>
#include <vector>

namespace {

unsigned long long profileStateAllocs = 0, profileStateBytes = 0;
void profileAllocation(Kokkos_Profiling_SpaceHandle, const char* label, const void*, uint64_t bytes) {
  if (std::strncmp(label, "pxw::state", 10) == 0) {
    ++profileStateAllocs;
    profileStateBytes += bytes;
  }
}

const unsigned MAGIC = 0x50575843u; /* 'PXWC', same as gpu_compare.py layout */

template <typename T>
void read_exact(FILE *f, T *out, size_t count) {
  if (std::fread(out, sizeof(T), count, f) != count) {
    std::fprintf(stderr, "read_exact failed\n");
    std::exit(2);
  }
}

template <typename T>
void write_exact(FILE *f, const T *in, size_t count) {
  if (std::fwrite(in, sizeof(T), count, f) != count) {
    std::fprintf(stderr, "write_exact failed\n");
    std::exit(2);
  }
}

} // namespace

int main(int argc, char **argv) {
  if (argc < 5) {
    std::fprintf(stderr,
      "usage: pxw_chemistry_public_api_cuda <chem.inp> <therm.dat> "
      "<states.bin> <gpu.bin>\n");
    return 2;
  }
  const char *chemFile = argv[1];
  const char *thermFile = argv[2];
  const char *statesPath = argv[3];
  const char *outPath = argv[4];

  /* Read the batched states on the host (input only, never an output). */
  FILE *fs = std::fopen(statesPath, "rb");
  if (!fs) { std::fprintf(stderr, "cannot open states\n"); return 2; }
  int sh[3];
  read_exact(fs, sh, 3);
  if ((unsigned)sh[0] != MAGIC) {
    std::fprintf(stderr, "bad states magic\n");
    std::fclose(fs);
    return 2;
  }
  const int nBatch = sh[1];
  const int stride = sh[2];
  std::vector<double> state((size_t)nBatch * stride);
  read_exact(fs, state.data(), state.size());
  std::fclose(fs);
  std::printf("READ_STATES n=%d stride=%d\n", nBatch, stride);

  /* ---------- device evidence (compile-time traits + CUDA runtime) -------- */
#if defined(KOKKOS_ENABLE_CUDA)
  std::printf("KOKKOS_ENABLE_CUDA=1\n");
  const int exec_is_cuda =
    (int)std::is_same<TChem::exec_space, Kokkos::Cuda>::value;
  std::printf("EXEC_IS_KOKKOS_CUDA=%d\n", exec_is_cuda);
#else
  std::printf("KOKKOS_ENABLE_CUDA=0\n");
  const int exec_is_cuda = 0;
  std::printf("EXEC_IS_KOKKOS_CUDA=0\n");
#endif

  int drvVer = 0, rtVer = 0;
  cudaDriverGetVersion(&drvVer);
  cudaRuntimeGetVersion(&rtVer);
  std::printf("CUDA_DRIVER_VERSION=%d.%d CUDA_RUNTIME_VERSION=%d.%d\n",
    drvVer / 1000, (drvVer % 100) / 10, rtVer / 1000, (rtVer % 100) / 10);
  int devCount = -1;
  cudaError_t ce = cudaGetDeviceCount(&devCount);
  std::printf("CUDA_GETDEVICECOUNT=%d count=%d err=%s\n",
    (int)ce, devCount, cudaGetErrorString(ce));
  if (ce != cudaSuccess || devCount < 1) {
    std::fprintf(stderr, "FATAL: no CUDA device reported\n");
    return 9;
  }
  cudaDeviceProp prop;
  ce = cudaGetDeviceProperties(&prop, 0);
  std::printf("CUDA_GETDEVICEPROPERTIES=%d err=%s\n",
    (int)ce, cudaGetErrorString(ce));
  if (ce != cudaSuccess) return 9;
  std::printf("CUDA_DEVICE=%s cc=%d.%d SMs=%d\n",
    prop.name, prop.major, prop.minor, prop.multiProcessorCount);
  if (exec_is_cuda != 1) {
    std::fprintf(stderr, "FATAL: TChem::exec_space is not Kokkos::Cuda\n");
    return 9;
  }

  /* ---------- everything numeric goes through the PUBLIC C API ----------- */
  PxwChemHandle h = PXW_CHEM_INVALID_HANDLE;
  bool initialized = false;
  bool created = false;

  auto finish = [&](int code) -> int {
    if (created) pxwChemDestroy(h);
    if (initialized) pxwChemFinalize();
    return code;
  };
  auto failure = [&](const char *msg) -> int {
    std::fprintf(stderr, "PUBLIC_API_CUDA_FAIL: %s\n", msg);
    return finish(1);
  };

  if (pxwChemInitialize(argc, argv) != PXW_CHEM_OK)
    return failure("pxwChemInitialize");
  initialized = true;

  if (pxwChemCreate(chemFile, thermFile, &h) != PXW_CHEM_OK) {
    std::fprintf(stderr, "pxwChemCreate: %s\n", pxwChemLastError());
    return failure("pxwChemCreate");
  }
  created = true;

  PxwChemCapabilities cap;
  std::memset(&cap, 0, sizeof(cap));
  if (pxwChemGetCapabilities(h, &cap) != PXW_CHEM_OK)
    return failure("pxwChemGetCapabilities");
  std::printf("BACKEND=%u CAPS=0x%04x ns=%u nr=%u stride=%u\n",
    cap.backend, cap.caps, cap.nSpecies, cap.nReactions, cap.stateStride);
  const int backend_is_gpu =
    (cap.backend == PXW_CHEM_BACKEND_NATIVE_GPU) ? 1 : 0;
  std::printf("BACKEND_IS_NATIVE_GPU=%d\n", backend_is_gpu);
  const int caps_match = (cap.caps == 0x280du) ? 1 : 0;
  std::printf("CAPS_MATCH_GPU_MASK=%d\n", caps_match);
  const uint32_t verified =
    pxwChemVerifiedCapabilitiesForBackend(PXW_CHEM_BACKEND_NATIVE_GPU);
  std::printf("VERIFIED_CAPS_GPU=0x%04x\n", verified);
  const int ns = (int)cap.nSpecies;
  const int nr = (int)cap.nReactions;
  const int svd = (int)cap.stateStride;
  std::printf("SHAPES ns=%d nr=%d stride=%d n=%d\n", ns, nr, svd, nBatch);
  if (backend_is_gpu != 1) return failure("backend is not NATIVE_GPU");
  if (caps_match != 1) return failure("GPU capability mask is not 0x280d");
  if (verified != 0x280du) return failure("static verified GPU mask mismatch");
  if (ns != 53 || nr != 325 || svd != 56 || stride != svd)
    return failure("unexpected mechanism shape");
  if (nBatch != 12) return failure("unexpected batch count");

  int strideOut = 0;
  if (pxwChemStateStride(h, &strideOut) != PXW_CHEM_OK || strideOut != svd)
    return failure("pxwChemStateStride");

  std::vector<double> molWeight((size_t)ns);
  if (pxwChemGetMolecularWeights(h, molWeight.data()) != PXW_CHEM_OK)
    return failure("pxwChemGetMolecularWeights");

  std::vector<double> omega((size_t)nBatch * ns, 0.0);
  std::vector<double> ropFwd((size_t)nBatch * nr, 0.0);
  std::vector<double> ropRev((size_t)nBatch * nr, 0.0);
  if (pxwChemNetProduction(h, nBatch, state.data(), omega.data()) != PXW_CHEM_OK) {
    std::fprintf(stderr, "pxwChemNetProduction: %s\n", pxwChemLastError());
    return failure("pxwChemNetProduction");
  }
  if (pxwChemRateOfProgress(h, nBatch, state.data(),
                            ropFwd.data(), ropRev.data()) != PXW_CHEM_OK) {
    std::fprintf(stderr, "pxwChemRateOfProgress: %s\n", pxwChemLastError());
    return failure("pxwChemRateOfProgress");
  }

  // Optional M32.2 profile: same production ABI and quality settings, with
  // batch changes to check workspace invalidation and the non-cached path.
  if (std::getenv("PXW_CHEM_PROFILE")) {
    const std::vector<double> initialOmega = omega;
    for (int batch : {6, 12, 257, 12}) {
      std::vector<double> input((size_t)batch * svd), output((size_t)batch * ns);
      for (int i = 0; i < batch; ++i)
        for (int j = 0; j < svd; ++j)
          input[(size_t)i * svd + j] = state[(size_t)(i % nBatch) * svd + j];
      if (pxwChemNetProduction(h, batch, input.data(), output.data()) != PXW_CHEM_OK)
        return failure("profile batch resize");
      for (int j = 0; j < ns; ++j)
        if (std::abs(output[j] - initialOmega[j]) > 1e-12 * (1.0 + std::abs(initialOmega[j])))
          return failure("profile batch resize numerical mismatch");
    }
    std::puts("PROFILE_BATCH_RESIZE_PASS 6,12,257,12");
    for (int i = 0; i < 3; ++i) {
      if (pxwChemNetProduction(h, nBatch, state.data(), omega.data()) != PXW_CHEM_OK ||
          pxwChemRateOfProgress(h, nBatch, state.data(), ropFwd.data(), ropRev.data()) != PXW_CHEM_OK)
        return failure("profile warmup");
    }
    Kokkos::Tools::Experimental::set_allocate_data_callback(profileAllocation);
    for (int i = 0; i < 20; ++i) {
      const auto begin = std::chrono::steady_clock::now();
      if (pxwChemNetProduction(h, nBatch, state.data(), omega.data()) != PXW_CHEM_OK)
        return failure("profile production");
      const auto mid = std::chrono::steady_clock::now();
      if (pxwChemRateOfProgress(h, nBatch, state.data(), ropFwd.data(), ropRev.data()) != PXW_CHEM_OK)
        return failure("profile rate");
      const auto end = std::chrono::steady_clock::now();
      std::printf("PROFILE trial=%d production_ms=%.6f rate_ms=%.6f\n", i,
        std::chrono::duration<double, std::milli>(mid - begin).count(),
        std::chrono::duration<double, std::milli>(end - mid).count());
    }
    Kokkos::Tools::Experimental::set_allocate_data_callback(nullptr);
    std::printf("PROFILE_STATE_ALLOCATIONS count=%llu bytes=%llu\n", profileStateAllocs, profileStateBytes);
  }

  /* No kernel is launched in this file, so any asynchronous device error
   * raised by the production binding surfaces here. */
  ce = cudaGetLastError();
  std::printf("CUDA_KERNEL_LAST_ERROR=%d err=%s\n",
    (int)ce, cudaGetErrorString(ce));
  if (ce != cudaSuccess) return failure("cudaGetLastError");

  /* Write gpu.bin in the exact layout consumed by gpu_compare.py.
   * Thermal scalars are written as zeros: this gate never claims THERMO or
   * ENERGY_EXCHANGE on NATIVE_GPU. */
  FILE *fo = std::fopen(outPath, "wb");
  if (!fo) return failure("cannot open output");
  const int oh[4] = {(int)MAGIC, nBatch, ns, nr};
  write_exact(fo, oh, 4);
  const double zero = 0.0;
  for (int i = 0; i < nBatch; ++i) write_exact(fo, &zero, 1); /* cp */
  for (int i = 0; i < nBatch; ++i) write_exact(fo, &zero, 1); /* cv */
  for (int i = 0; i < nBatch; ++i) write_exact(fo, &zero, 1); /* h  */
  for (int i = 0; i < nBatch; ++i) write_exact(fo, &zero, 1); /* s  */
  for (int i = 0; i < nBatch; ++i) write_exact(fo, &zero, 1); /* u  */
  for (size_t i = 0; i < omega.size();  ++i) write_exact(fo, &omega[i],  1);
  for (size_t i = 0; i < ropFwd.size(); ++i) write_exact(fo, &ropFwd[i], 1);
  for (size_t i = 0; i < ropRev.size(); ++i) write_exact(fo, &ropRev[i], 1);
  for (int i = 0; i < nBatch; ++i) write_exact(fo, &zero, 1); /* heat */
  std::fclose(fo);

  std::printf("GPU_EVAL_OK n=%d ns=%d nr=%d exec=Kokkos::Cuda\n",
    nBatch, ns, nr);
  return finish(0);
}
