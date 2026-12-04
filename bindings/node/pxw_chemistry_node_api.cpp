#include <node_api.h>

#include "pxw_chemistry.h"

#include <cmath>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#if defined(PXW_CHEM_NODE_CUDA)
#include <cuda_runtime_api.h>
#endif

namespace {

std::unordered_map<uint32_t, std::pair<uint64_t, uint64_t>> explicitTransferBytes;
std::mutex explicitTransferMutex;
std::mutex runtimeMutex;
uint32_t runtimeLeases = 0;
uint32_t runtimeEnvironments = 0;
bool runtimeInitialized = false;
bool runtimeFinalized = false;

void cleanupRuntimeEnvironment(void *) {
  std::lock_guard<std::mutex> lock(runtimeMutex);
  if (runtimeEnvironments > 0) --runtimeEnvironments;
  if (runtimeEnvironments == 0 && runtimeInitialized) {
    // Kokkos cannot be reinitialized after finalize. Keep the runtime pinned
    // while Node can still create models, then finalize it exactly once when
    // the last Node environment using this addon shuts down.
    pxwChemFinalize();
    runtimeInitialized = false;
    runtimeFinalized = true;
    runtimeLeases = 0;
  }
}

void check(napi_env env, napi_status status, const char *message) {
  if (status != napi_ok) napi_throw_error(env, nullptr, message);
}

napi_value number(napi_env env, double value) {
  napi_value result;
  check(env, napi_create_double(env, value, &result), "cannot create number");
  return result;
}

napi_value uint32(napi_env env, uint32_t value) {
  napi_value result;
  check(env, napi_create_uint32(env, value, &result), "cannot create uint32");
  return result;
}

napi_value uint64(napi_env env, uint64_t value) {
  napi_value result;
  check(env, napi_create_bigint_uint64(env, value, &result), "cannot create uint64");
  return result;
}

napi_value boolean(napi_env env, bool value) {
  napi_value result;
  check(env, napi_get_boolean(env, value, &result), "cannot create boolean");
  return result;
}

napi_value nullValue(napi_env env) {
  napi_value result;
  check(env, napi_get_null(env, &result), "cannot create null");
  return result;
}

napi_value undefinedValue(napi_env env) {
  napi_value result;
  check(env, napi_get_undefined(env, &result), "cannot create undefined");
  return result;
}

napi_value text(napi_env env, const char *value) {
  napi_value result;
  check(env, napi_create_string_utf8(env, value ? value : "", NAPI_AUTO_LENGTH, &result), "cannot create string");
  return result;
}

napi_value object(napi_env env) {
  napi_value result;
  check(env, napi_create_object(env, &result), "cannot create object");
  return result;
}

void set(napi_env env, napi_value target, const char *name, napi_value value) {
  check(env, napi_set_named_property(env, target, name, value), "cannot set result property");
}

std::vector<napi_value> arguments(napi_env env, napi_callback_info info, size_t expected) {
  std::vector<napi_value> values(expected);
  size_t count = expected;
  check(env, napi_get_cb_info(env, info, &count, values.data(), nullptr, nullptr), "cannot read arguments");
  if (count != expected) {
    napi_throw_type_error(env, nullptr, "invalid number of arguments");
    return {};
  }
  return values;
}

std::string stringArg(napi_env env, napi_value value) {
  size_t length = 0;
  check(env, napi_get_value_string_utf8(env, value, nullptr, 0, &length), "expected a string");
  std::vector<char> result(length + 1);
  check(env, napi_get_value_string_utf8(env, value, result.data(), result.size(), &length), "cannot read string");
  return std::string(result.data(), length);
}

uint32_t u32Arg(napi_env env, napi_value value) {
  uint32_t result = 0;
  check(env, napi_get_value_uint32(env, value, &result), "expected an unsigned integer");
  return result;
}

double numberArg(napi_env env, napi_value value) {
  double result = 0;
  check(env, napi_get_value_double(env, value, &result), "expected a number");
  if (!std::isfinite(result)) napi_throw_range_error(env, nullptr, "number must be finite");
  return result;
}

std::vector<double> float64Arg(napi_env env, napi_value value) {
  bool isTypedArray = false;
  check(env, napi_is_typedarray(env, value, &isTypedArray), "cannot inspect typed array");
  if (!isTypedArray) {
    napi_throw_type_error(env, nullptr, "expected a Float64Array");
    return {};
  }
  napi_typedarray_type type;
  size_t length = 0;
  void *data = nullptr;
  napi_value buffer;
  size_t offset = 0;
  check(env, napi_get_typedarray_info(env, value, &type, &length, &data, &buffer, &offset), "cannot read typed array");
  if (type != napi_float64_array) {
    napi_throw_type_error(env, nullptr, "expected a Float64Array");
    return {};
  }
  const double *source = static_cast<const double *>(data);
  return std::vector<double>(source, source + length);
}

napi_value float64(napi_env env, const double *values, size_t length) {
  napi_value buffer, result;
  void *data = nullptr;
  check(env, napi_create_arraybuffer(env, length * sizeof(double), &data, &buffer), "cannot allocate Float64Array buffer");
  if (length) std::memcpy(data, values, length * sizeof(double));
  check(env, napi_create_typedarray(env, napi_float64_array, length, buffer, 0, &result), "cannot create Float64Array");
  return result;
}

napi_value fail(napi_env env, int status) {
  std::string message = std::string("TChem C ABI error ") + std::to_string(status) + ": " + pxwChemLastError();
  napi_throw_error(env, nullptr, message.c_str());
  return nullptr;
}

bool ensureInitialized(napi_env env) {
  std::lock_guard<std::mutex> lock(runtimeMutex);
  if (runtimeFinalized) {
    napi_throw_error(env, nullptr, "TChem Kokkos runtime was finalized with its Node environment and cannot be restarted");
    return false;
  }
  if (!runtimeInitialized) {
    const int status = pxwChemInitialize(0, nullptr);
    if (status != PXW_CHEM_OK) {
      fail(env, status);
      return false;
    }
    runtimeInitialized = true;
  }
  ++runtimeLeases;
  return true;
}

napi_value initialize(napi_env env, napi_callback_info) {
  if (!ensureInitialized(env)) return nullptr;
  napi_value result = object(env);
  set(env, result, "version", text(env, pxwChemVersion()));
  return result;
}

napi_value version(napi_env env, napi_callback_info) { return text(env, pxwChemVersion()); }

napi_value createModel(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 2);
  if (args.size() != 2) return nullptr;
  const std::string chem = stringArg(env, args[0]);
  napi_valuetype thermType;
  check(env, napi_typeof(env, args[1], &thermType), "cannot inspect thermodynamic path");
  const bool isNull = thermType == napi_null;
  std::string therm;
  if (!isNull) therm = stringArg(env, args[1]);
  PxwChemHandle handle = PXW_CHEM_INVALID_HANDLE;
  const int status = pxwChemCreate(chem.c_str(), isNull || therm.empty() ? nullptr : therm.c_str(), &handle);
  if (status != PXW_CHEM_OK) return fail(env, status);
  return uint32(env, handle);
}

#if !defined(PXW_CHEM_NODE_CUDA)
napi_value createSurfaceModel(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 4);
  if (args.size() != 4) return nullptr;
  const std::string gasChem = stringArg(env, args[0]);
  const std::string gasTherm = stringArg(env, args[1]);
  const std::string surfaceChem = stringArg(env, args[2]);
  const std::string surfaceTherm = stringArg(env, args[3]);
  PxwChemHandle handle = PXW_CHEM_INVALID_HANDLE;
  const int status = pxwChemCreateSurface(gasChem.c_str(), gasTherm.c_str(), surfaceChem.c_str(), surfaceTherm.c_str(), &handle);
  if (status != PXW_CHEM_OK) return fail(env, status);
  return uint32(env, handle);
}
#endif

napi_value destroyModel(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 1);
  if (args.size() != 1) return nullptr;
  const int status = pxwChemDestroy(u32Arg(env, args[0]));
  if (status != PXW_CHEM_OK) return fail(env, status);
  {
    std::lock_guard<std::mutex> lock(explicitTransferMutex);
    explicitTransferBytes.erase(u32Arg(env, args[0]));
  }
  return boolean(env, true);
}

napi_value capabilities(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 1);
  if (args.size() != 1) return nullptr;
  PxwChemCapabilities caps{};
  const int status = pxwChemGetCapabilities(u32Arg(env, args[0]), &caps);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "backend", uint32(env, caps.backend));
  set(env, result, "caps", uint32(env, caps.caps));
  set(env, result, "species", uint32(env, caps.nSpecies));
  set(env, result, "reactions", uint32(env, caps.nReactions));
  set(env, result, "stateStride", uint32(env, caps.stateStride));
  return result;
}

#if !defined(PXW_CHEM_NODE_CUDA)
napi_value surfaceCapabilities(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 1);
  if (args.size() != 1) return nullptr;
  PxwChemSurfaceCapabilities caps{};
  caps.structSize = sizeof(caps);
  caps.abiVersion = 1;
  const int status = pxwChemGetSurfaceCapabilities(u32Arg(env, args[0]), &caps);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "version", uint32(env, caps.abiVersion));
  set(env, result, "gasSpecies", uint32(env, caps.nGasSpecies));
  set(env, result, "surfaceSpecies", uint32(env, caps.nSurfaceSpecies));
  set(env, result, "surfaceReactions", uint32(env, caps.nSurfaceReactions));
  set(env, result, "gasStateStride", uint32(env, caps.gasStateStride));
  return result;
}

napi_value surfaceRates(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 4);
  if (args.size() != 4) return nullptr;
  const PxwChemHandle model = u32Arg(env, args[0]);
  const int batch = static_cast<int>(u32Arg(env, args[1]));
  auto gas = float64Arg(env, args[2]);
  auto surface = float64Arg(env, args[3]);
  PxwChemSurfaceCapabilities caps{};
  caps.structSize = sizeof(caps); caps.abiVersion = 1;
  int status = pxwChemGetSurfaceCapabilities(model, &caps);
  if (status != PXW_CHEM_OK) return fail(env, status);
  if (!batch || gas.size() != static_cast<size_t>(batch) * caps.gasStateStride ||
      surface.size() != static_cast<size_t>(batch) * caps.nSurfaceSpecies) {
    napi_throw_range_error(env, nullptr, "gasState or surfaceState has the wrong batch shape");
    return nullptr;
  }
  std::vector<double> gasOmega(static_cast<size_t>(batch) * caps.nGasSpecies);
  std::vector<double> surfaceOmega(static_cast<size_t>(batch) * caps.nSurfaceSpecies);
  std::vector<double> forward(static_cast<size_t>(batch) * caps.nSurfaceReactions);
  std::vector<double> reverse(forward.size());
  status = pxwChemSurfaceRates(model, batch, gas.data(), surface.data(), gasOmega.data(), surfaceOmega.data(), forward.data(), reverse.data());
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "gasProductionRates", float64(env, gasOmega.data(), gasOmega.size()));
  set(env, result, "surfaceProductionRates", float64(env, surfaceOmega.data(), surfaceOmega.size()));
  set(env, result, "forwardRatesOfProgress", float64(env, forward.data(), forward.size()));
  set(env, result, "reverseRatesOfProgress", float64(env, reverse.data(), reverse.size()));
  return result;
}

napi_value surfaceAdvance(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 8);
  if (args.size() != 8) return nullptr;
  const PxwChemHandle model = u32Arg(env, args[0]);
  const int batch = static_cast<int>(u32Arg(env, args[1]));
  auto gas = float64Arg(env, args[2]);
  auto surface = float64Arg(env, args[3]);
  const double end = numberArg(env, args[4]);
  const double initialStep = numberArg(env, args[5]);
  const double absoluteTolerance = numberArg(env, args[6]);
  const double relativeTolerance = numberArg(env, args[7]);
  PxwChemSurfaceCapabilities caps{};
  caps.structSize = sizeof(caps); caps.abiVersion = 1;
  int status = pxwChemGetSurfaceCapabilities(model, &caps);
  if (status != PXW_CHEM_OK) return fail(env, status);
  if (!batch || gas.size() != static_cast<size_t>(batch) * caps.gasStateStride ||
      surface.size() != static_cast<size_t>(batch) * caps.nSurfaceSpecies) {
    napi_throw_range_error(env, nullptr, "gasState or surfaceState has the wrong batch shape");
    return nullptr;
  }
  std::vector<double> times(batch), steps(batch);
  status = pxwChemSurfaceAdvance(model, batch, gas.data(), surface.data(), end, initialStep,
                                 absoluteTolerance, relativeTolerance, times.data(), steps.data());
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "surfaceState", float64(env, surface.data(), surface.size()));
  set(env, result, "timeReached", float64(env, times.data(), times.size()));
  set(env, result, "stepReached", float64(env, steps.data(), steps.size()));
  return result;
}
#endif

napi_value deviceBufferCreate(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 3);
  if (args.size() != 3) return nullptr;
  PxwChemDeviceBufferDescriptor desc{};
  desc.structSize = sizeof(desc); desc.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  const int status = pxwChemDeviceBufferCreate(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION,
                                                u32Arg(env, args[1]), u32Arg(env, args[2]), &desc);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "version", uint32(env, desc.abiVersion));
  set(env, result, "handle", uint32(env, desc.handle));
  set(env, result, "kind", uint32(env, desc.kind));
  set(env, result, "rows", uint32(env, desc.rows));
  set(env, result, "columns", uint32(env, desc.columns));
  set(env, result, "elementBytes", uint32(env, desc.elementBytes));
  set(env, result, "byteLength", uint64(env, desc.byteLength));
  set(env, result, "devicePointer", uint64(env, desc.devicePointer));
  set(env, result, "executionStream", uint64(env, desc.executionStream));
  set(env, result, "deviceOrdinal", uint32(env, desc.deviceOrdinal));
  return result;
}

napi_value deviceBufferDescribe(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 2);
  if (args.size() != 2) return nullptr;
  PxwChemDeviceBufferDescriptor desc{};
  desc.structSize = sizeof(desc); desc.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  const int status = pxwChemDeviceBufferDescribe(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, u32Arg(env, args[1]), &desc);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "version", uint32(env, desc.abiVersion));
  set(env, result, "handle", uint32(env, desc.handle));
  set(env, result, "kind", uint32(env, desc.kind));
  set(env, result, "rows", uint32(env, desc.rows));
  set(env, result, "columns", uint32(env, desc.columns));
  set(env, result, "elementBytes", uint32(env, desc.elementBytes));
  set(env, result, "byteLength", uint64(env, desc.byteLength));
  set(env, result, "devicePointer", uint64(env, desc.devicePointer));
  set(env, result, "executionStream", uint64(env, desc.executionStream));
  set(env, result, "deviceOrdinal", uint32(env, desc.deviceOrdinal));
  return result;
}

napi_value deviceBufferRelease(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 2);
  if (args.size() != 2) return nullptr;
  const int status = pxwChemDeviceBufferRelease(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, u32Arg(env, args[1]));
  if (status != PXW_CHEM_OK) return fail(env, status);
  return boolean(env, true);
}

napi_value deviceBufferUpload(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 3);
  if (args.size() != 3) return nullptr;
#if defined(PXW_CHEM_NODE_CUDA)
  const uint32_t model = u32Arg(env, args[0]);
  const uint32_t buffer = u32Arg(env, args[1]);
  PxwChemDeviceBufferDescriptor desc{};
  desc.structSize = sizeof(desc); desc.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  int status = pxwChemDeviceBufferDescribe(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, buffer, &desc);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_typedarray_type type;
  size_t length = 0, offset = 0;
  void *data = nullptr;
  napi_value arrayBuffer;
  check(env, napi_get_typedarray_info(env, args[2], &type, &length, &data, &arrayBuffer, &offset), "expected a Float64Array");
  if (type != napi_float64_array || desc.elementBytes != sizeof(double) ||
      length * sizeof(double) != desc.byteLength || !desc.devicePointer) {
    napi_throw_range_error(env, nullptr, "upload requires a Float64Array matching the device buffer size");
    return nullptr;
  }
  for (size_t i = 0; i < length; ++i) {
    if (!std::isfinite(static_cast<const double *>(data)[i])) {
      napi_throw_range_error(env, nullptr, "upload values must be finite");
      return nullptr;
    }
  }
  const cudaError_t copied = cudaMemcpy(reinterpret_cast<void *>(static_cast<uintptr_t>(desc.devicePointer)),
                                        data, static_cast<size_t>(desc.byteLength), cudaMemcpyHostToDevice);
  if (copied != cudaSuccess) {
    napi_throw_error(env, nullptr, cudaGetErrorString(copied));
    return nullptr;
  }
  {
    std::lock_guard<std::mutex> lock(explicitTransferMutex);
    explicitTransferBytes[model].first += desc.byteLength;
  }
  return uint64(env, desc.byteLength);
#else
  napi_throw_error(env, nullptr, "explicit device buffer uploads require the native-cuda addon");
  return nullptr;
#endif
}

napi_value deviceBufferDownload(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 2);
  if (args.size() != 2) return nullptr;
#if defined(PXW_CHEM_NODE_CUDA)
  const uint32_t model = u32Arg(env, args[0]);
  const uint32_t buffer = u32Arg(env, args[1]);
  PxwChemDeviceBufferDescriptor desc{};
  desc.structSize = sizeof(desc); desc.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  const int status = pxwChemDeviceBufferDescribe(model, PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, buffer, &desc);
  if (status != PXW_CHEM_OK) return fail(env, status);
  if (desc.elementBytes != sizeof(double) || !desc.devicePointer || desc.byteLength > SIZE_MAX) {
    napi_throw_range_error(env, nullptr, "device buffer descriptor cannot be downloaded as Float64Array");
    return nullptr;
  }
  const size_t length = static_cast<size_t>(desc.byteLength) / sizeof(double);
  std::vector<double> values(length);
  const cudaError_t copied = cudaMemcpy(values.data(), reinterpret_cast<const void *>(static_cast<uintptr_t>(desc.devicePointer)),
                                        static_cast<size_t>(desc.byteLength), cudaMemcpyDeviceToHost);
  if (copied != cudaSuccess) {
    napi_throw_error(env, nullptr, cudaGetErrorString(copied));
    return nullptr;
  }
  {
    std::lock_guard<std::mutex> lock(explicitTransferMutex);
    explicitTransferBytes[model].second += desc.byteLength;
  }
  return float64(env, values.data(), values.size());
#else
  napi_throw_error(env, nullptr, "explicit device buffer downloads require the native-cuda addon");
  return nullptr;
#endif
}

napi_value deviceNetProduction(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 3);
  if (args.size() != 3) return nullptr;
  const int status = pxwChemDeviceNetProduction(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, u32Arg(env, args[1]), u32Arg(env, args[2]));
  if (status != PXW_CHEM_OK) return fail(env, status);
  return boolean(env, true);
}

napi_value deviceRateOfProgress(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 4);
  if (args.size() != 4) return nullptr;
  const int status = pxwChemDeviceRateOfProgress(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION,
                                                  u32Arg(env, args[1]), u32Arg(env, args[2]), u32Arg(env, args[3]));
  if (status != PXW_CHEM_OK) return fail(env, status);
  return boolean(env, true);
}

napi_value deviceSynchronize(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 1);
  if (args.size() != 1) return nullptr;
  const int status = pxwChemDeviceSynchronize(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION);
  if (status != PXW_CHEM_OK) return fail(env, status);
  return boolean(env, true);
}

napi_value transferTelemetry(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 1);
  if (args.size() != 1) return nullptr;
  PxwChemTransferTelemetry telemetry{};
  telemetry.structSize = sizeof(telemetry); telemetry.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  const int status = pxwChemGetTransferTelemetry(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, &telemetry);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "version", uint32(env, telemetry.abiVersion));
  std::pair<uint64_t, uint64_t> explicitBytes{};
  {
    std::lock_guard<std::mutex> lock(explicitTransferMutex);
    const auto it = explicitTransferBytes.find(u32Arg(env, args[0]));
    if (it != explicitTransferBytes.end()) explicitBytes = it->second;
  }
  set(env, result, "hostToDeviceBytes", uint64(env, telemetry.hostToDeviceBytes + explicitBytes.first));
  set(env, result, "deviceToHostBytes", uint64(env, telemetry.deviceToHostBytes + explicitBytes.second));
  return result;
}

napi_value executionTelemetry(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info, 1);
  if (args.size() != 1) return nullptr;
  PxwChemExecutionTelemetry telemetry{};
  telemetry.structSize = sizeof(telemetry); telemetry.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  const int status = pxwChemGetExecutionTelemetry(u32Arg(env, args[0]), PXW_CHEM_DEVICE_BUFFER_ABI_VERSION, &telemetry);
  if (status != PXW_CHEM_OK) return fail(env, status);
  napi_value result = object(env);
  set(env, result, "version", uint32(env, telemetry.abiVersion));
  set(env, result, "supported", boolean(env, telemetry.gpuEventTimingSupported != 0));
  set(env, result, "completedSamples", uint32(env, telemetry.completedSamples));
  set(env, result, "lastGpuExecutionMs", telemetry.gpuEventTimingSupported ? number(env, telemetry.lastGpuExecutionMs) : nullValue(env));
  return result;
}

napi_value finalize(napi_env env, napi_callback_info) {
  std::lock_guard<std::mutex> lock(runtimeMutex);
  if (runtimeLeases > 0) --runtimeLeases;
  return undefinedValue(env);
}

napi_value init(napi_env env, napi_value exports) {
  {
    std::lock_guard<std::mutex> lock(runtimeMutex);
    if (runtimeFinalized) {
      napi_throw_error(env, nullptr, "TChem Kokkos runtime cannot be reloaded after finalization");
      return nullptr;
    }
    ++runtimeEnvironments;
  }
  const napi_status cleanupStatus = napi_add_env_cleanup_hook(env, cleanupRuntimeEnvironment, nullptr);
  if (cleanupStatus != napi_ok) {
    std::lock_guard<std::mutex> lock(runtimeMutex);
    --runtimeEnvironments;
    check(env, cleanupStatus, "cannot register TChem environment cleanup");
    return nullptr;
  }
  napi_property_descriptor properties[] = {
    {"initialize", nullptr, initialize, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"version", nullptr, version, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"createModel", nullptr, createModel, nullptr, nullptr, nullptr, napi_default, nullptr},
#if !defined(PXW_CHEM_NODE_CUDA)
    {"createSurfaceModel", nullptr, createSurfaceModel, nullptr, nullptr, nullptr, napi_default, nullptr},
#endif
    {"destroyModel", nullptr, destroyModel, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"capabilities", nullptr, capabilities, nullptr, nullptr, nullptr, napi_default, nullptr},
#if !defined(PXW_CHEM_NODE_CUDA)
    {"surfaceCapabilities", nullptr, surfaceCapabilities, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"surfaceRates", nullptr, surfaceRates, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"surfaceAdvance", nullptr, surfaceAdvance, nullptr, nullptr, nullptr, napi_default, nullptr},
#endif
    {"deviceBufferCreate", nullptr, deviceBufferCreate, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceBufferDescribe", nullptr, deviceBufferDescribe, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceBufferRelease", nullptr, deviceBufferRelease, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceBufferUpload", nullptr, deviceBufferUpload, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceBufferDownload", nullptr, deviceBufferDownload, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceNetProduction", nullptr, deviceNetProduction, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceRateOfProgress", nullptr, deviceRateOfProgress, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deviceSynchronize", nullptr, deviceSynchronize, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"transferTelemetry", nullptr, transferTelemetry, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"executionTelemetry", nullptr, executionTelemetry, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"finalize", nullptr, finalize, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  check(env, napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties), "cannot define chemistry addon methods");
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
