// PhysX-Web unified thermochemistry backend.
//
// Every function below delegates to upstream Sandia TChem / Tines.  No
// scientific algorithm is reimplemented here: this file only marshals bulk
// SoA buffers in and out of TChem::*::runDeviceBatch.  See pxw_chemistry.h
// for the capability contract (a bit is exposed only when implemented).
#include "pxw_chemistry.h"

#include <Kokkos_Core.hpp>
#include <TChem_KineticModelData.hpp>
#include <TChem_Util.hpp>
#include <TChem_SpecificHeatCapacityPerMass.hpp>
#include <TChem_SpecificHeatCapacityConsVolumePerMass.hpp>
#include <TChem_EnthalpyMass.hpp>
#include <TChem_EntropyMass.hpp>
#include <TChem_InternalEnergyMass.hpp>
#include <TChem_NetProductionRatePerMass.hpp>
#include <TChem_RateOfProgress.hpp>
#include <TChem_RateOfProgressSurface.hpp>
#include <TChem_NetProductionRateSurfacePerMass.hpp>
#include <TChem_SimpleSurface.hpp>
#include <TChem_Jacobian.hpp>
#if defined(KOKKOS_ENABLE_CUDA)
#include <cuda_runtime_api.h>
#endif

#include <cstdio>
#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <type_traits>
#include <unordered_map>
#include <vector>

namespace {

using TChem::exec_space;
using ordinal_type = TChem::ordinal_type;
using real_type = TChem::real_type;
using real_type_1d_view = TChem::real_type_1d_view;
using real_type_2d_view = TChem::real_type_2d_view;
using real_type_3d_view = TChem::real_type_3d_view;
using real_type_1d_view_host = TChem::real_type_1d_view_host;
using real_type_2d_view_host = TChem::real_type_2d_view_host;
using real_type_3d_view_host = TChem::real_type_3d_view_host;
using policy_type = typename TChem::UseThisTeamPolicy<exec_space>::type;
using kmcd_type = decltype(std::declval<TChem::KineticModelData>()
                             .createConstData<exec_space>());
using kmcd_surf_type = decltype(std::declval<TChem::KineticModelData>()
                                  .createConstSurfData<exec_space>());

// Capabilities genuinely implemented AND independently verified for the native
// CPU path. Surface kinetics, reactors and Sacado sensitivities are
// upstream-supported but are deliberately NOT advertised until a verified
// binding exists.
//
// JACOBIAN is deliberately NOT advertised (0x10 cleared). The upstream
// TChem::Jacobian call is bound (pxwChemJacobian) and its columns behave as
// documented in pxw_chemistry.h, but an independent finite-difference oracle
// does not reproduce the full matrix: the Y columns match exactly, the P
// column is zero by construction, and the T column has a systematic,
// step-size-independent deviation that is sensitive to the fixed-P vs
// fixed-rho convention. Advertising it as "verified" would be false, so the
// bit stays clear until a corrected FD check passes.
constexpr uint32_t kNativeCaps =
  PXW_CHEM_CAP_GAS_MECHANISM |
  PXW_CHEM_CAP_THERMO |
  PXW_CHEM_CAP_NET_PRODUCTION |
  PXW_CHEM_CAP_RATE_OF_PROGRESS |
  PXW_CHEM_CAP_BATCH |
  PXW_CHEM_CAP_ENERGY_EXCHANGE; // 0x180f — no JACOBIAN

// Capabilities genuinely executed and independently verified on a real CUDA
// device through the public C ABI (PHYSX_TCHEM_NATIVE_GPU_PASS and the narrow
// PXW_CHEM_PUBLIC_API_CUDA_PASS gate: GRI 3.0, 53 species / 325 reactions,
// NVIDIA MX450 cc 7.5, omega/ropFwd/ropRev compared against the Cantera oracle
// and CPU TChem). The v1 device-buffer ABI uses library-owned Kokkos device
// allocations, preserves batch validation/ownership, accounts for direct-call
// transfer bytes and reports actual CUDA-event execution time. The latest
// final-mask gate compiled but could not run because the host driver is lost.
// Thermal scalars remain zero, so THERMO, ENERGY_EXCHANGE, JACOBIAN, reactors,
// sensitivity and surface kinetics stay withheld. These values MUST stay
// bit-for-bit identical to PXW_CHEM_VERIFIED_CAPS[NATIVE_GPU] in the contract.
constexpr uint32_t kGpuCaps =
  PXW_CHEM_CAP_GAS_MECHANISM |
  PXW_CHEM_CAP_NET_PRODUCTION |
  PXW_CHEM_CAP_RATE_OF_PROGRESS |
  PXW_CHEM_CAP_BATCH |
  PXW_CHEM_CAP_DEVICE_BUFFER_ABI; // 0x280d — kinetic batch + device buffers

// The CANTERA_ORACLE backend is the independently finite-difference-verified
// real Cantera 3.2.0 engine (advanced facade + tools/chemistry/chem_advanced.py).
// It adds JACOBIAN, the reactor kinds, PFR/CSTR and SENSITIVITY to the baseline
// but still withholds SURFACE_KINETICS (0x20). These values MUST stay bit-for-bit
// identical to PXW_CHEM_VERIFIED_CAPS in pxw_chemistry_contract.js.
constexpr uint32_t kOracleCaps =
  PXW_CHEM_CAP_GAS_MECHANISM |
  PXW_CHEM_CAP_THERMO |
  PXW_CHEM_CAP_NET_PRODUCTION |
  PXW_CHEM_CAP_RATE_OF_PROGRESS |
  PXW_CHEM_CAP_JACOBIAN |
  PXW_CHEM_CAP_CONST_VOLUME_REACTOR |
  PXW_CHEM_CAP_CONST_PRESSURE_REACTOR |
  PXW_CHEM_CAP_CSTR |
  PXW_CHEM_CAP_PFR |
  PXW_CHEM_CAP_SENSITIVITY |
  PXW_CHEM_CAP_BATCH |
  PXW_CHEM_CAP_ENERGY_EXCHANGE; // 0x1fdf — no SURFACE_KINETICS

struct Model {
  TChem::KineticModelData kmd;
  kmcd_type kmcd;
  kmcd_surf_type kmcdSurf;
  ordinal_type nSpec = 0;
  ordinal_type nReac = 0;
  ordinal_type stride = 0;
  ordinal_type nSurfaceSpec = 0;
  ordinal_type nSurfaceReac = 0;
  bool hasSurface = false;
  // Host copy of kmcd.sMass [kg/kmol], in mechanism order.  Needed by the
  // molecular-weight accessor and by the molar->mass energy conversion in
  // pxwChemHeatRelease.
  std::vector<double> molWeight;
  // Reuse only the most recent modest batch; large workloads keep their
  // temporary allocation so a single spike cannot pin unbounded device memory.
  int cachedStateBatch = 0;
  real_type_2d_view_host cachedStateHost;
  real_type_2d_view cachedStateDevice;
  uint64_t hostToDeviceBytes = 0;
  uint64_t deviceToHostBytes = 0;
#if defined(KOKKOS_ENABLE_CUDA)
  cudaEvent_t executionStart = nullptr;
  cudaEvent_t executionStop = nullptr;
  bool executionEventsCreated = false;
  bool executionPending = false;
  uint32_t executionSamples = 0;
  double lastGpuExecutionMs = 0.0;
#endif
};

struct DeviceBuffer {
  PxwChemHandle model = PXW_CHEM_INVALID_HANDLE;
  uint32_t kind = 0;
  real_type_2d_view view;
  DeviceBuffer(PxwChemHandle owner, uint32_t type, uint32_t rows, uint32_t cols)
    : model(owner), kind(type), view("pxw::device-buffer", rows, cols) {}
};

std::mutex g_mutex;
std::unordered_map<PxwChemHandle, Model *> g_models;
std::unordered_map<PxwChemDeviceBufferHandle, std::unique_ptr<DeviceBuffer>> g_device_buffers;
PxwChemHandle g_next = 1;
PxwChemDeviceBufferHandle g_next_device_buffer = 1;
int g_runtime_refs = 0;
thread_local char g_error[512] = {0};

int fail(int code, const char *msg) {
  std::snprintf(g_error, sizeof(g_error), "%s", msg ? msg : "unknown error");
  return code;
}

int validateDeviceAbi(uint32_t version, const void *out, uint32_t structSize,
                      size_t requiredSize) {
  if (!out || structSize < requiredSize)
    return fail(PXW_CHEM_ERR_ARG, "device ABI output structure is null or too small");
  if (version != PXW_CHEM_DEVICE_BUFFER_ABI_VERSION)
    return fail(PXW_CHEM_ERR_ARG, "unsupported device-buffer ABI version");
#if !defined(KOKKOS_ENABLE_CUDA)
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return PXW_CHEM_OK;
#endif
}

#if defined(KOKKOS_ENABLE_CUDA)
bool recordGpuStart(Model &m) {
  if (!m.executionEventsCreated) {
    if (cudaEventCreate(&m.executionStart) != cudaSuccess ||
        cudaEventCreate(&m.executionStop) != cudaSuccess) {
      if (m.executionStart) cudaEventDestroy(m.executionStart);
      if (m.executionStop) cudaEventDestroy(m.executionStop);
      m.executionStart = nullptr;
      m.executionStop = nullptr;
      return false;
    }
    m.executionEventsCreated = true;
  }
  return cudaEventRecord(m.executionStart, exec_space().cuda_stream()) == cudaSuccess;
}

bool recordGpuStop(Model &m) {
  if (!m.executionEventsCreated ||
      cudaEventRecord(m.executionStop, exec_space().cuda_stream()) != cudaSuccess) return false;
  m.executionPending = true;
  return true;
}

void destroyGpuEvents(Model &m) {
  if (!m.executionEventsCreated) return;
  cudaEventDestroy(m.executionStart);
  cudaEventDestroy(m.executionStop);
  m.executionStart = nullptr;
  m.executionStop = nullptr;
  m.executionEventsCreated = false;
}
#endif

uint32_t bufferColumns(const Model &m, uint32_t kind) {
  switch (kind) {
    case PXW_CHEM_DEVICE_STATE: return static_cast<uint32_t>(m.stride);
    case PXW_CHEM_DEVICE_NET_PRODUCTION: return static_cast<uint32_t>(m.nSpec);
    case PXW_CHEM_DEVICE_ROP_FORWARD:
    case PXW_CHEM_DEVICE_ROP_REVERSE: return static_cast<uint32_t>(m.nReac);
    default: return 0;
  }
}

void describeDeviceBuffer(const DeviceBuffer &buffer,
                          PxwChemDeviceBufferHandle handle,
                          PxwChemDeviceBufferDescriptor &out) {
  out.structSize = sizeof(out);
  out.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  out.handle = handle;
  out.kind = buffer.kind;
  out.rows = static_cast<uint32_t>(buffer.view.extent(0));
  out.columns = static_cast<uint32_t>(buffer.view.extent(1));
  out.elementBytes = sizeof(real_type);
  out.byteLength = static_cast<uint64_t>(buffer.view.size()) * sizeof(real_type);
  out.devicePointer = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(buffer.view.data()));
#if defined(KOKKOS_ENABLE_CUDA)
  const auto execution = exec_space();
  out.executionStream = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(execution.cuda_stream()));
  out.deviceOrdinal = static_cast<uint32_t>(execution.cuda_device());
#else
  out.executionStream = 0;
  out.deviceOrdinal = 0;
#endif
  out.reserved = 0;
}

bool ensureKokkos() {
  if (g_runtime_refs > 0) return true;
  Kokkos::initialize();
  return true;
}

// Run with a locked, validated model.  The lock is held for the whole upstream
// call so handle destruction cannot race a batch evaluation.
template <typename Fn>
int withModel(PxwChemHandle handle, Fn &&fn) {
  if (handle == PXW_CHEM_INVALID_HANDLE) return fail(PXW_CHEM_ERR_HANDLE, "invalid handle");
  std::lock_guard<std::mutex> lock(g_mutex);
  auto it = g_models.find(handle);
  if (it == g_models.end()) return fail(PXW_CHEM_ERR_HANDLE, "unknown handle");
  return fn(*it->second);
}

policy_type makePolicy(int nBatch, ordinal_type per_team_extent) {
  policy_type policy(exec_space(), nBatch, Kokkos::AUTO());
  const ordinal_type level = 1;
  policy.set_scratch_size(
    level, Kokkos::PerTeam(TChem::Scratch<real_type_1d_view>::shmem_size(per_team_extent)));
  return policy;
}

// Upload a host (nBatch x stride) SoA state view to the device.
int uploadState(Model &m, int nBatch, const double *state, real_type_2d_view &device) {
  if (nBatch <= 0 || state == nullptr) return fail(PXW_CHEM_ERR_ARG, "invalid batch/state");
  constexpr int kMaxCachedStateBatch = 256;
  constexpr size_t kMaxCachedStateBytes = 8u * 1024u * 1024u;
  real_type_2d_view_host host;
  if (nBatch <= kMaxCachedStateBatch && m.stride > 0 &&
      static_cast<size_t>(m.stride) <= kMaxCachedStateBytes / (sizeof(double) * static_cast<size_t>(nBatch))) {
    if (m.cachedStateBatch != nBatch) {
      real_type_2d_view_host nextHost("pxw::state", nBatch, m.stride);
      real_type_2d_view nextDevice("pxw::state::dev", nBatch, m.stride);
      m.cachedStateHost = nextHost;
      m.cachedStateDevice = nextDevice;
      m.cachedStateBatch = nBatch;
    }
    host = m.cachedStateHost;
    device = m.cachedStateDevice;
  } else {
    host = real_type_2d_view_host("pxw::state", nBatch, m.stride);
    device = real_type_2d_view("pxw::state::dev", nBatch, m.stride);
  }
  for (int i = 0; i < nBatch; ++i)
    for (ordinal_type j = 0; j < m.stride; ++j)
      host(i, j) = state[static_cast<size_t>(i) * m.stride + j];
  Kokkos::deep_copy(device, host);
#if defined(KOKKOS_ENABLE_CUDA)
  m.hostToDeviceBytes += static_cast<uint64_t>(device.size()) * sizeof(real_type);
#endif
  return PXW_CHEM_OK;
}

template <typename View>
void download(Model &m, const View &device, double *out) {
  auto host = Kokkos::create_mirror_view(device);
  Kokkos::deep_copy(host, device);
#if defined(KOKKOS_ENABLE_CUDA)
  m.deviceToHostBytes += static_cast<uint64_t>(device.size()) * sizeof(real_type);
#else
  (void)m;
#endif
  const size_t n = device.size();
  for (size_t i = 0; i < n; ++i) out[i] = static_cast<double>(host.data()[i]);
}

} // namespace

extern "C" {

int pxwChemInitialize(int /*argc*/, char ** /*argv*/) {
  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_runtime_refs == 0) ensureKokkos();
  ++g_runtime_refs;
  g_error[0] = 0;
  return PXW_CHEM_OK;
}

void pxwChemFinalize(void) {
  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_runtime_refs == 0) return;
  if (--g_runtime_refs == 0) {
    Kokkos::fence();
    g_device_buffers.clear();
    for (auto &kv : g_models) {
#if defined(KOKKOS_ENABLE_CUDA)
      destroyGpuEvents(*kv.second);
#endif
      delete kv.second;
    }
    g_models.clear();
    g_next = 1;
    g_next_device_buffer = 1;
    Kokkos::finalize();
  }
}

const char *pxwChemVersion(void) {
#if defined(KOKKOS_ENABLE_CUDA)
  return "tchem-2.2.1/tines-1.0/native-cuda";
#else
  return "tchem-2.2.1/tines-1.0/native-cpu";
#endif
}

uint32_t pxwChemNativeCapabilities(void) { return kNativeCaps; }

uint32_t pxwChemVerifiedCapabilitiesForBackend(uint32_t backend) {
  switch (backend) {
    case PXW_CHEM_BACKEND_NATIVE_CPU:
    case PXW_CHEM_BACKEND_BROWSER_GPU:
    case PXW_CHEM_BACKEND_WASM_HOST:
      return kNativeCaps;                 // 0x180f
    case PXW_CHEM_BACKEND_NATIVE_GPU:
      return kGpuCaps;                    // 0x280d — kinetic batch + device-buffer ABI
    case PXW_CHEM_BACKEND_CANTERA_ORACLE:
      return kOracleCaps;                 // 0x1fdf
    default:
      return 0u;                          // unknown backend -> no caps
  }
}

int pxwChemCreate(const char *chemFile, const char *thermFile, PxwChemHandle *out) {
  if (!chemFile || !out) return fail(PXW_CHEM_ERR_ARG, "chemFile/out required");
  *out = PXW_CHEM_INVALID_HANDLE;
  if (g_runtime_refs <= 0) return fail(PXW_CHEM_ERR_BACKEND, "call pxwChemInitialize first");
  std::lock_guard<std::mutex> lock(g_mutex);
  try {
    auto *m = new Model();
    // Bind to std::string temporaries explicitly: passing raw const char*
    // would let the (std::string, bool) overload win (pointer->bool is a
    // standard conversion), silently treating the thermo file as a flag and
    // parsing the Chemkin mechanism as YAML.
    const std::string chem(chemFile);
    if (thermFile && thermFile[0]) {
      const std::string therm(thermFile);
      m->kmd = TChem::KineticModelData(chem, therm);
    } else {
      m->kmd = TChem::KineticModelData(chem, false);
    }
    m->kmcd = m->kmd.createConstData<exec_space>();
    m->nSpec = m->kmcd.nSpec;
    m->nReac = m->kmcd.nReac;
    m->stride = TChem::Impl::getStateVectorSize(m->nSpec);
    if (m->nSpec <= 0 || m->nReac <= 0 || m->stride != m->nSpec + 3) {
      delete m;
      return fail(PXW_CHEM_ERR_MECHANISM, "invalid mechanism dimensions");
    }
    // Copy the authoritative molecular weights off the device view once at
    // model construction; all later calls are host-only metadata lookups.
    {
      auto mwHost = Kokkos::create_mirror_view(m->kmcd.sMass);
      Kokkos::deep_copy(mwHost, m->kmcd.sMass);
      m->molWeight.resize(m->nSpec);
      for (ordinal_type k = 0; k < m->nSpec; ++k)
        m->molWeight[k] = static_cast<double>(mwHost(k));
    }
    const PxwChemHandle h = g_next++;
    g_models.emplace(h, m);
    *out = h;
    g_error[0] = 0;
    return PXW_CHEM_OK;
  } catch (const std::exception &e) {
    return fail(PXW_CHEM_ERR_MECHANISM, e.what());
  } catch (...) {
    return fail(PXW_CHEM_ERR_MECHANISM, "mechanism construction failed");
  }
}

int pxwChemCreateSurface(const char *gasChemFile, const char *gasThermFile,
                        const char *surfaceChemFile, const char *surfaceThermFile,
                        PxwChemHandle *out) {
  if (!gasChemFile || !surfaceChemFile || !surfaceThermFile || !out)
    return fail(PXW_CHEM_ERR_ARG, "gas, surface, and output paths are required");
  *out = PXW_CHEM_INVALID_HANDLE;
  if (g_runtime_refs <= 0) return fail(PXW_CHEM_ERR_BACKEND, "call pxwChemInitialize first");
  std::lock_guard<std::mutex> lock(g_mutex);
  try {
    std::unique_ptr<Model> m(new Model());
    const std::string gasChem(gasChemFile);
    const std::string surfaceChem(surfaceChemFile);
    const std::string surfaceTherm(surfaceThermFile);
    if (gasThermFile && gasThermFile[0]) {
      const std::string gasTherm(gasThermFile);
      m->kmd = TChem::KineticModelData(gasChem, gasTherm, surfaceChem, surfaceTherm);
    } else {
      // TChem 2.x has no three-path surface overload. Its native parser reads
      // the mechanism's inline thermochemistry when no separate gas file is present.
      return fail(PXW_CHEM_ERR_ARG, "surface models require an explicit gas thermo file");
    }
    m->kmcd = m->kmd.createConstData<exec_space>();
    m->kmcdSurf = m->kmd.createConstSurfData<exec_space>();
    m->nSpec = m->kmcd.nSpec;
    m->nReac = m->kmcd.nReac;
    m->stride = TChem::Impl::getStateVectorSize(m->nSpec);
    m->nSurfaceSpec = m->kmcdSurf.nSpec;
    m->nSurfaceReac = m->kmcdSurf.nReac;
    m->hasSurface = m->nSurfaceSpec > 0 && m->nSurfaceReac > 0;
    if (m->nSpec <= 0 || m->nReac <= 0 || m->stride != m->nSpec + 3 || !m->hasSurface)
      return fail(PXW_CHEM_ERR_MECHANISM, "surface mechanism has invalid gas or surface dimensions");
    auto mwHost = Kokkos::create_mirror_view(m->kmcd.sMass);
    Kokkos::deep_copy(mwHost, m->kmcd.sMass);
    m->molWeight.resize(m->nSpec);
    for (ordinal_type k = 0; k < m->nSpec; ++k)
      m->molWeight[k] = static_cast<double>(mwHost(k));
    const PxwChemHandle id = g_next++;
    g_models.emplace(id, m.release());
    *out = id;
    g_error[0] = 0;
    return PXW_CHEM_OK;
  } catch (const std::exception &e) {
    return fail(PXW_CHEM_ERR_MECHANISM, e.what());
  } catch (...) {
    return fail(PXW_CHEM_ERR_MECHANISM, "surface mechanism construction failed");
  }
}

int pxwChemDestroy(PxwChemHandle handle) {
  std::lock_guard<std::mutex> lock(g_mutex);
  auto it = g_models.find(handle);
  if (it == g_models.end()) return fail(PXW_CHEM_ERR_HANDLE, "unknown handle");
  Kokkos::fence();
  for (auto buffer = g_device_buffers.begin(); buffer != g_device_buffers.end();) {
    if (buffer->second->model == handle) buffer = g_device_buffers.erase(buffer);
    else ++buffer;
  }
#if defined(KOKKOS_ENABLE_CUDA)
  destroyGpuEvents(*it->second);
#endif
  delete it->second;
  g_models.erase(it);
  return PXW_CHEM_OK;
}

int pxwChemGetCapabilities(PxwChemHandle handle, PxwChemCapabilities *out) {
  if (!out) return fail(PXW_CHEM_ERR_ARG, "out required");
  return withModel(handle, [&](Model &m) -> int {
#if defined(KOKKOS_ENABLE_CUDA)
    // A CUDA-enabled Kokkos build executes every TChem::*::runDeviceBatch call
    // through TChem::exec_space (Kokkos::Cuda), so report the verified device
    // backend/mask.  No capability is claimed that was not executed on device.
    out->backend = PXW_CHEM_BACKEND_NATIVE_GPU;
    out->caps = kGpuCaps;
#else
    out->backend = PXW_CHEM_BACKEND_NATIVE_CPU;
    out->caps = kNativeCaps;
#endif
    out->nSpecies = static_cast<uint32_t>(m.nSpec);
    out->nReactions = static_cast<uint32_t>(m.nReac);
    out->stateStride = static_cast<uint32_t>(m.stride);
    out->reserved = 0;
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

int pxwChemGetSurfaceCapabilities(PxwChemHandle handle,
                                  PxwChemSurfaceCapabilities *out) {
  if (!out || out->structSize < sizeof(*out) ||
      out->abiVersion != PXW_CHEM_DEVICE_BUFFER_ABI_VERSION)
    return fail(PXW_CHEM_ERR_ARG, "surface capability ABI descriptor is null, too small, or unsupported");
  return withModel(handle, [&](Model &m) -> int {
    if (!m.hasSurface) return fail(PXW_CHEM_ERR_CAPABILITY, "model was created without a surface phase");
    out->structSize = sizeof(*out);
    out->nGasSpecies = static_cast<uint32_t>(m.nSpec);
    out->nSurfaceSpecies = static_cast<uint32_t>(m.nSurfaceSpec);
    out->nSurfaceReactions = static_cast<uint32_t>(m.nSurfaceReac);
    out->gasStateStride = static_cast<uint32_t>(m.stride);
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

int pxwChemStateStride(PxwChemHandle handle, int *out) {
  if (!out) return fail(PXW_CHEM_ERR_ARG, "out required");
  return withModel(handle, [&](Model &m) -> int {
    *out = static_cast<int>(m.stride);
    return PXW_CHEM_OK;
  });
}

int pxwChemGetMolecularWeights(PxwChemHandle handle, double *out) {
  if (!out) return fail(PXW_CHEM_ERR_ARG, "out required");
  return withModel(handle, [&](Model &m) -> int {
    for (size_t k = 0; k < m.molWeight.size(); ++k) out[k] = m.molWeight[k];
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

int pxwChemThermo(PxwChemHandle handle, int nBatch, const double *state,
                  double *cp, double *cv, double *h, double *s, double *u) {
  if (!cp || !cv || !h || !s || !u) return fail(PXW_CHEM_ERR_ARG, "output buffers required");
  return withModel(handle, [&](Model &m) -> int {
    real_type_2d_view dev;
    const int rc = uploadState(m, nBatch, state, dev);
    if (rc != PXW_CHEM_OK) return rc;

    // Species-level outputs are required by the upstream signatures even when
    // the caller only needs mixture values.
    real_type_2d_view cpSpecies("cp_k", nBatch, m.nSpec);
    real_type_1d_view cpMix("cp", nBatch);
    real_type_1d_view cvMix("cv", nBatch);
    real_type_2d_view hSpecies("h_k", nBatch, m.nSpec);
    real_type_1d_view hMix("h", nBatch);
    real_type_2d_view sSpecies("s_k", nBatch, m.nSpec);
    real_type_1d_view sMix("s", nBatch);
    real_type_2d_view uSpecies("u_k", nBatch, m.nSpec);
    real_type_1d_view uMix("u", nBatch);

    const auto ex = exec_space();
    {
      auto policy = makePolicy(nBatch, TChem::SpecificHeatCapacityPerMass::getWorkSpaceSize());
      TChem::SpecificHeatCapacityPerMass::runDeviceBatch(policy, dev, cpSpecies, cpMix, m.kmcd);
    }
    TChem::SpecificHeatCapacityConsVolumePerMass::runDeviceBatch(
      ex, -1, -1, nBatch, dev, cvMix, m.kmcd);
    TChem::EnthalpyMass::runDeviceBatch(ex, -1, -1, nBatch, dev, hSpecies, hMix, m.kmcd);
    TChem::EntropyMass::runDeviceBatch(ex, -1, -1, nBatch, dev, sSpecies, sMix, m.kmcd);
    TChem::InternalEnergyMass::runDeviceBatch(ex, -1, -1, nBatch, dev, uSpecies, uMix, m.kmcd);
    Kokkos::fence();

    download(m, cpMix, cp);
    download(m, cvMix, cv);
    download(m, hMix, h);
    download(m, sMix, s);
    download(m, uMix, u);
    return PXW_CHEM_OK;
  });
}

int pxwChemNetProduction(PxwChemHandle handle, int nBatch, const double *state,
                         double *omega) {
  if (!omega) return fail(PXW_CHEM_ERR_ARG, "omega required");
  return withModel(handle, [&](Model &m) -> int {
    real_type_2d_view dev;
    const int rc = uploadState(m, nBatch, state, dev);
    if (rc != PXW_CHEM_OK) return rc;
    real_type_2d_view om("omega", nBatch, m.nSpec);
    TChem::NetProductionRatePerMass::runDeviceBatch(nBatch, dev, om, m.kmcd);
    Kokkos::fence();
    download(m, om, omega);
    return PXW_CHEM_OK;
  });
}

int pxwChemRateOfProgress(PxwChemHandle handle, int nBatch, const double *state,
                          double *ropFwd, double *ropRev) {
  if (!ropFwd || !ropRev) return fail(PXW_CHEM_ERR_ARG, "rop buffers required");
  return withModel(handle, [&](Model &m) -> int {
    real_type_2d_view dev;
    const int rc = uploadState(m, nBatch, state, dev);
    if (rc != PXW_CHEM_OK) return rc;
    real_type_2d_view fwd("ropFwd", nBatch, m.nReac);
    real_type_2d_view rev("ropRev", nBatch, m.nReac);
    TChem::RateOfProgress::runDeviceBatch(nBatch, dev, fwd, rev, m.kmcd);
    Kokkos::fence();
    download(m, fwd, ropFwd);
    download(m, rev, ropRev);
    return PXW_CHEM_OK;
  });
}

int pxwChemJacobian(PxwChemHandle handle, int nBatch, const double *state,
                    double *jac) {
  if (!jac) return fail(PXW_CHEM_ERR_ARG, "jac required");
  return withModel(handle, [&](Model &m) -> int {
    real_type_2d_view dev;
    const int rc = uploadState(m, nBatch, state, dev);
    if (rc != PXW_CHEM_OK) return rc;
    real_type_3d_view J("jacobian", nBatch, m.stride, m.stride);
    TChem::Jacobian::runDeviceBatch(nBatch, dev, J, m.kmcd);
    Kokkos::fence();
    download(m, J, jac);
    return PXW_CHEM_OK;
  });
}

int pxwChemHeatRelease(PxwChemHandle handle, int nBatch, const double *state,
                       double *heat) {
  if (!heat) return fail(PXW_CHEM_ERR_ARG, "heat required");
  return withModel(handle, [&](Model &m) -> int {
    real_type_2d_view dev;
    const int rc = uploadState(m, nBatch, state, dev);
    if (rc != PXW_CHEM_OK) return rc;

    real_type_2d_view hSpecies("h_k", nBatch, m.nSpec);
    real_type_1d_view hMix("h", nBatch);
    TChem::EnthalpyMass::runDeviceBatch(exec_space(), -1, -1, nBatch, dev,
                                        hSpecies, hMix, m.kmcd);
    real_type_2d_view om("omega", nBatch, m.nSpec);
    TChem::NetProductionRatePerMass::runDeviceBatch(nBatch, dev, om, m.kmcd);
    Kokkos::fence();

    auto hHost = Kokkos::create_mirror_view(hSpecies);
    auto omHost = Kokkos::create_mirror_view(om);
    Kokkos::deep_copy(hHost, hSpecies);
    Kokkos::deep_copy(omHost, om);
#if defined(KOKKOS_ENABLE_CUDA)
    m.deviceToHostBytes += static_cast<uint64_t>(hSpecies.size() + om.size()) * sizeof(real_type);
#endif
    for (int i = 0; i < nBatch; ++i) {
      const double rho = state[static_cast<size_t>(i) * m.stride];
      double q = 0.0;
      for (ordinal_type k = 0; k < m.nSpec; ++k) {
        // h_k is mass-specific [J/kg]; multiply by MW_k to get molar [J/kmol].
        // omega_k is molar [kmol/(m^3*s)].  Their product is [W/m^3]; dividing
        // by rho [kg/m^3] yields [W/kg].
        const double hMolar = static_cast<double>(hHost(i, k)) * m.molWeight[k];
        q -= hMolar * static_cast<double>(omHost(i, k));
      }
      heat[i] = q / rho;
    }
    return PXW_CHEM_OK;
  });
}

int pxwChemSurfaceRates(PxwChemHandle handle, int nBatch,
                        const double *gasState, const double *surfaceState,
                        double *gasOmega, double *surfaceOmega,
                        double *ropForward, double *ropReverse) {
  if (nBatch <= 0 || !gasState || !surfaceState || !gasOmega || !surfaceOmega ||
      !ropForward || !ropReverse)
    return fail(PXW_CHEM_ERR_ARG, "surface batch buffers and positive batch size are required");
  return withModel(handle, [&](Model &m) -> int {
    if (!m.hasSurface) return fail(PXW_CHEM_ERR_CAPABILITY, "model was created without a surface phase");
    real_type_2d_view_host gasHost("pxw::surface::gas-host", nBatch, m.stride);
    real_type_2d_view_host surfHost("pxw::surface::coverage-host", nBatch, m.nSurfaceSpec);
    real_type_2d_view gas("pxw::surface::gas", nBatch, m.stride);
    real_type_2d_view surface("pxw::surface::coverage", nBatch, m.nSurfaceSpec);
    for (int i = 0; i < nBatch; ++i) {
      for (ordinal_type j = 0; j < m.stride; ++j)
        gasHost(i, j) = static_cast<real_type>(gasState[static_cast<size_t>(i) * m.stride + j]);
      for (ordinal_type j = 0; j < m.nSurfaceSpec; ++j)
        surfHost(i, j) = static_cast<real_type>(surfaceState[static_cast<size_t>(i) * m.nSurfaceSpec + j]);
    }
    Kokkos::deep_copy(gas, gasHost);
    Kokkos::deep_copy(surface, surfHost);
#if defined(KOKKOS_ENABLE_CUDA)
    m.hostToDeviceBytes += static_cast<uint64_t>(gas.size() + surface.size()) * sizeof(real_type);
#endif
    real_type_2d_view gasRate("pxw::surface::gas-rate", nBatch, m.nSpec);
    real_type_2d_view surfaceRate("pxw::surface::surface-rate", nBatch, m.nSurfaceSpec);
    real_type_2d_view forward("pxw::surface::forward", nBatch, m.nSurfaceReac);
    real_type_2d_view reverse("pxw::surface::reverse", nBatch, m.nSurfaceReac);
    TChem::NetProductionRateSurfacePerMass::runDeviceBatch(
      nBatch, gas, surface, gasRate, surfaceRate, m.kmcd, m.kmcdSurf);
    TChem::RateOfProgressSurface::runDeviceBatch(
      nBatch, gas, surface, forward, reverse, m.kmcd, m.kmcdSurf);
    Kokkos::fence();
    download(m, gasRate, gasOmega);
    download(m, surfaceRate, surfaceOmega);
    download(m, forward, ropForward);
    download(m, reverse, ropReverse);
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

int pxwChemSurfaceAdvance(PxwChemHandle handle, int nBatch,
                          const double *gasState, double *surfaceState,
                          double endTime, double initialStep,
                          double absoluteTolerance, double relativeTolerance,
                          double *timeReached, double *stepReached) {
  if (nBatch <= 0 || !gasState || !surfaceState || !timeReached || !stepReached ||
      !std::isfinite(endTime) || endTime <= 0 || !std::isfinite(initialStep) ||
      initialStep <= 0 || !std::isfinite(absoluteTolerance) || absoluteTolerance <= 0 ||
      !std::isfinite(relativeTolerance) || relativeTolerance <= 0)
    return fail(PXW_CHEM_ERR_ARG, "invalid surface integration state, time range, or tolerances");
  return withModel(handle, [&](Model &m) -> int {
    if (!m.hasSurface) return fail(PXW_CHEM_ERR_CAPABILITY, "model was created without a surface phase");
    real_type_2d_view_host gasHost("pxw::simple-surface::gas-host", nBatch, m.stride);
    real_type_2d_view_host surfaceHost("pxw::simple-surface::coverage-host", nBatch, m.nSurfaceSpec);
    real_type_2d_view gas("pxw::simple-surface::gas", nBatch, m.stride);
    real_type_2d_view surface("pxw::simple-surface::coverage", nBatch, m.nSurfaceSpec);
    for (int i = 0; i < nBatch; ++i) {
      for (ordinal_type j = 0; j < m.stride; ++j)
        gasHost(i, j) = static_cast<real_type>(gasState[static_cast<size_t>(i) * m.stride + j]);
      for (ordinal_type j = 0; j < m.nSurfaceSpec; ++j) {
        const double z = surfaceState[static_cast<size_t>(i) * m.nSurfaceSpec + j];
        if (!std::isfinite(z) || z < 0)
          return fail(PXW_CHEM_ERR_ARG, "surface site fractions must be finite and nonnegative");
        surfaceHost(i, j) = static_cast<real_type>(z);
      }
      double coverageSum = 0;
      for (ordinal_type j = 0; j < m.nSurfaceSpec; ++j)
        coverageSum += static_cast<double>(surfaceHost(i, j));
      if (std::abs(coverageSum - 1.0) > 1e-8)
        return fail(PXW_CHEM_ERR_ARG, "surface site fractions must sum to one");
    }
    Kokkos::deep_copy(gas, gasHost);
    Kokkos::deep_copy(surface, surfaceHost);
#if defined(KOKKOS_ENABLE_CUDA)
    m.hostToDeviceBytes += static_cast<uint64_t>(gas.size() + surface.size()) * sizeof(real_type);
#endif

    TChem::time_advance_type advance;
    advance._tbeg = 0;
    advance._tend = static_cast<real_type>(endTime);
    advance._dt = static_cast<real_type>(initialStep);
    advance._dtmin = std::max(static_cast<real_type>(initialStep * 1e-8),
                              std::numeric_limits<real_type>::min());
    advance._dtmax = static_cast<real_type>(std::max(initialStep, endTime));
    advance._max_num_newton_iterations = 100;
    advance._num_time_iterations_per_interval = 10;
    TChem::time_advance_type_1d_view timeAdvance("pxw::simple-surface::tadv", nBatch);
    Kokkos::deep_copy(timeAdvance, advance);
    real_type_1d_view newtonTolerance("pxw::simple-surface::newton-tol", 2);
    auto newtonToleranceHost = Kokkos::create_mirror_view(newtonTolerance);
    newtonToleranceHost(0) = static_cast<real_type>(absoluteTolerance);
    newtonToleranceHost(1) = static_cast<real_type>(relativeTolerance);
    Kokkos::deep_copy(newtonTolerance, newtonToleranceHost);
    real_type_2d_view timeTolerance("pxw::simple-surface::time-tol", m.nSurfaceSpec, 2);
    auto timeToleranceHost = Kokkos::create_mirror_view(timeTolerance);
    for (ordinal_type i = 0; i < m.nSurfaceSpec; ++i) {
      timeToleranceHost(i, 0) = static_cast<real_type>(absoluteTolerance);
      timeToleranceHost(i, 1) = static_cast<real_type>(relativeTolerance);
    }
    Kokkos::deep_copy(timeTolerance, timeToleranceHost);
    real_type_2d_view fac("pxw::simple-surface::jacobian-fac", nBatch, m.nSurfaceSpec);
    Kokkos::deep_copy(fac, static_cast<real_type>(1e-6));
    real_type_1d_view t("pxw::simple-surface::time", nBatch);
    real_type_1d_view dt("pxw::simple-surface::step", nBatch);
    Kokkos::deep_copy(t, static_cast<real_type>(0));
    Kokkos::deep_copy(dt, static_cast<real_type>(initialStep));
    auto policy = makePolicy(nBatch, TChem::SimpleSurface::getWorkSpaceSize(m.kmcd, m.kmcdSurf));
    auto timeHost = Kokkos::create_mirror_view(t);
    const real_type completionTolerance = static_cast<real_type>(std::max(std::numeric_limits<real_type>::epsilon() * std::abs(endTime) * 16, endTime * 1e-10));
    bool reachedEnd = false;
    constexpr int kMaxSurfaceSteps = 100000;
    for (int iter = 0; iter < kMaxSurfaceSteps; ++iter) {
      TChem::SimpleSurface::runDeviceBatch(policy, newtonTolerance, timeTolerance,
        timeAdvance, gas, surface, t, dt, surface, fac, m.kmcd, m.kmcdSurf);
      // Carry each accepted adaptive step into TChem's next interval.
      Kokkos::parallel_for("pxw::simple-surface::carry-time-and-project-coverage",
        Kokkos::RangePolicy<exec_space>(0, nBatch), KOKKOS_LAMBDA(const ordinal_type i) {
          real_type coverageSum = 0;
          for (ordinal_type j = 0; j < m.nSurfaceSpec; ++j) coverageSum += surface(i, j);
          if (coverageSum > 0)
            for (ordinal_type j = 0; j < m.nSurfaceSpec; ++j) surface(i, j) /= coverageSum;
          timeAdvance(i)._tbeg = t(i);
          timeAdvance(i)._dt = dt(i);
        });
      // Check immediately after each solver call. Continuing after a sample
      // reaches _tend can send a zero dt into SimpleSurface and corrupt coverage.
      Kokkos::deep_copy(timeHost, t);
      real_type minimumTime = std::numeric_limits<real_type>::max();
      for (int i = 0; i < nBatch; ++i)
        minimumTime = std::min(minimumTime, static_cast<real_type>(timeHost(i)));
      if (minimumTime + completionTolerance >= static_cast<real_type>(endTime)) {
        reachedEnd = true;
        break;
      }
    }    if (!reachedEnd)
      return fail(PXW_CHEM_ERR_INTERNAL, "TChem SimpleSurface exceeded its adaptive-step limit before end time");
    Kokkos::fence();
    auto stepHost = Kokkos::create_mirror_view(dt);
    Kokkos::deep_copy(stepHost, dt);
#if defined(KOKKOS_ENABLE_CUDA)
    m.deviceToHostBytes += static_cast<uint64_t>(t.size() + dt.size()) * sizeof(real_type);
#endif
    download(m, surface, surfaceState);
    for (int i = 0; i < nBatch; ++i) {
      timeReached[i] = static_cast<double>(timeHost(i));
      stepReached[i] = static_cast<double>(stepHost(i));
    }
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

int pxwChemDeviceBufferCreate(PxwChemHandle model, uint32_t abiVersion,
                              uint32_t kind, uint32_t nBatch,
                              PxwChemDeviceBufferDescriptor *out) {
  if (!out) return fail(PXW_CHEM_ERR_ARG, "device buffer descriptor required");
  const int abiRc = validateDeviceAbi(abiVersion, out, out->structSize, sizeof(*out));
  if (abiRc != PXW_CHEM_OK) return abiRc;
#if !defined(KOKKOS_ENABLE_CUDA)
  (void)model; (void)kind; (void)nBatch;
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return withModel(model, [&](Model &m) -> int {
    const uint32_t columns = bufferColumns(m, kind);
    if (columns == 0 || nBatch == 0 || nBatch > static_cast<uint32_t>(std::numeric_limits<ordinal_type>::max()))
      return fail(PXW_CHEM_ERR_ARG, "invalid device buffer kind or batch size");
    if (static_cast<size_t>(nBatch) > std::numeric_limits<size_t>::max() / columns / sizeof(real_type))
      return fail(PXW_CHEM_ERR_ARG, "device buffer dimensions overflow addressable memory");
    try {
      PxwChemDeviceBufferHandle id = g_next_device_buffer++;
      if (id == PXW_CHEM_INVALID_HANDLE) id = g_next_device_buffer++;
      while (id == PXW_CHEM_INVALID_HANDLE || g_device_buffers.find(id) != g_device_buffers.end()) {
        id = g_next_device_buffer++;
        if (g_next_device_buffer == PXW_CHEM_INVALID_HANDLE)
          return fail(PXW_CHEM_ERR_INTERNAL, "device buffer handle space exhausted");
      }
      std::unique_ptr<DeviceBuffer> buffer(new DeviceBuffer(model, kind, nBatch, columns));
      auto *bufferPtr = buffer.get();
      g_device_buffers.emplace(id, std::move(buffer));
      describeDeviceBuffer(*bufferPtr, id, *out);
      g_error[0] = 0;
      return PXW_CHEM_OK;
    } catch (const std::exception &e) {
      return fail(PXW_CHEM_ERR_INTERNAL, e.what());
    } catch (...) {
      return fail(PXW_CHEM_ERR_INTERNAL, "device buffer allocation failed");
    }
  });
#endif
}

int pxwChemDeviceBufferDescribe(PxwChemHandle model, uint32_t abiVersion,
                                PxwChemDeviceBufferHandle buffer,
                                PxwChemDeviceBufferDescriptor *out) {
  if (!out) return fail(PXW_CHEM_ERR_ARG, "device buffer descriptor required");
  const int abiRc = validateDeviceAbi(abiVersion, out, out->structSize, sizeof(*out));
  if (abiRc != PXW_CHEM_OK) return abiRc;
#if !defined(KOKKOS_ENABLE_CUDA)
  (void)model; (void)buffer;
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return withModel(model, [&](Model &) -> int {
    const auto it = g_device_buffers.find(buffer);
    if (it == g_device_buffers.end() || it->second->model != model)
      return fail(PXW_CHEM_ERR_HANDLE, "unknown or foreign device buffer handle");
    describeDeviceBuffer(*it->second, buffer, *out);
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
#endif
}

int pxwChemDeviceBufferRelease(PxwChemHandle model, uint32_t abiVersion,
                               PxwChemDeviceBufferHandle buffer) {
  const int abiRc = validateDeviceAbi(abiVersion, &buffer, sizeof(buffer), sizeof(buffer));
  if (abiRc != PXW_CHEM_OK) return abiRc;
#if !defined(KOKKOS_ENABLE_CUDA)
  (void)model;
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return withModel(model, [&](Model &) -> int {
    auto it = g_device_buffers.find(buffer);
    if (it == g_device_buffers.end() || it->second->model != model)
      return fail(PXW_CHEM_ERR_HANDLE, "unknown or foreign device buffer handle");
    exec_space().fence("pxw chemistry buffer release");
    g_device_buffers.erase(it);
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
#endif
}

int pxwChemDeviceNetProduction(PxwChemHandle model, uint32_t abiVersion,
                               PxwChemDeviceBufferHandle state,
                               PxwChemDeviceBufferHandle omega) {
  const int abiRc = validateDeviceAbi(abiVersion, &state, sizeof(state), sizeof(state));
  if (abiRc != PXW_CHEM_OK) return abiRc;
#if !defined(KOKKOS_ENABLE_CUDA)
  (void)model; (void)omega;
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return withModel(model, [&](Model &m) -> int {
    auto s = g_device_buffers.find(state);
    auto o = g_device_buffers.find(omega);
    if (s == g_device_buffers.end() || o == g_device_buffers.end() ||
        s->second->model != model || o->second->model != model)
      return fail(PXW_CHEM_ERR_HANDLE, "unknown or foreign device buffer handle");
    if (s->second->kind != PXW_CHEM_DEVICE_STATE || o->second->kind != PXW_CHEM_DEVICE_NET_PRODUCTION ||
        s->second->view.extent(0) != o->second->view.extent(0))
      return fail(PXW_CHEM_ERR_ARG, "device buffer kind or batch dimensions do not match net-production operation");
    if (!recordGpuStart(m)) return fail(PXW_CHEM_ERR_INTERNAL, "failed to record CUDA start event");
    TChem::NetProductionRatePerMass::runDeviceBatch(
      static_cast<ordinal_type>(s->second->view.extent(0)), s->second->view, o->second->view, m.kmcd);
    if (!recordGpuStop(m)) return fail(PXW_CHEM_ERR_INTERNAL, "failed to record CUDA stop event");
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
#endif
}

int pxwChemDeviceRateOfProgress(PxwChemHandle model, uint32_t abiVersion,
                                PxwChemDeviceBufferHandle state,
                                PxwChemDeviceBufferHandle forward,
                                PxwChemDeviceBufferHandle reverse) {
  const int abiRc = validateDeviceAbi(abiVersion, &state, sizeof(state), sizeof(state));
  if (abiRc != PXW_CHEM_OK) return abiRc;
#if !defined(KOKKOS_ENABLE_CUDA)
  (void)model; (void)forward; (void)reverse;
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return withModel(model, [&](Model &m) -> int {
    auto s = g_device_buffers.find(state);
    auto f = g_device_buffers.find(forward);
    auto r = g_device_buffers.find(reverse);
    if (s == g_device_buffers.end() || f == g_device_buffers.end() || r == g_device_buffers.end() ||
        s->second->model != model || f->second->model != model || r->second->model != model)
      return fail(PXW_CHEM_ERR_HANDLE, "unknown or foreign device buffer handle");
    if (s->second->kind != PXW_CHEM_DEVICE_STATE ||
        f->second->kind != PXW_CHEM_DEVICE_ROP_FORWARD ||
        r->second->kind != PXW_CHEM_DEVICE_ROP_REVERSE ||
        s->second->view.extent(0) != f->second->view.extent(0) ||
        s->second->view.extent(0) != r->second->view.extent(0))
      return fail(PXW_CHEM_ERR_ARG, "device buffer kind or batch dimensions do not match rate-of-progress operation");
    if (!recordGpuStart(m)) return fail(PXW_CHEM_ERR_INTERNAL, "failed to record CUDA start event");
    TChem::RateOfProgress::runDeviceBatch(
      static_cast<ordinal_type>(s->second->view.extent(0)), s->second->view,
      f->second->view, r->second->view, m.kmcd);
    if (!recordGpuStop(m)) return fail(PXW_CHEM_ERR_INTERNAL, "failed to record CUDA stop event");
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
#endif
}

int pxwChemDeviceSynchronize(PxwChemHandle model, uint32_t abiVersion) {
  const int abiRc = validateDeviceAbi(abiVersion, &model, sizeof(model), sizeof(model));
  if (abiRc != PXW_CHEM_OK) return abiRc;
#if !defined(KOKKOS_ENABLE_CUDA)
  return fail(PXW_CHEM_ERR_BACKEND, "device-buffer ABI requires a CUDA-enabled TChem/Kokkos build");
#else
  return withModel(model, [&](Model &m) -> int {
#if defined(KOKKOS_ENABLE_CUDA)
    if (m.executionEventsCreated && m.executionPending) {
      if (cudaEventSynchronize(m.executionStop) != cudaSuccess)
        return fail(PXW_CHEM_ERR_INTERNAL, "CUDA event synchronization failed");
      float elapsed = 0.0f;
      if (cudaEventElapsedTime(&elapsed, m.executionStart, m.executionStop) != cudaSuccess)
        return fail(PXW_CHEM_ERR_INTERNAL, "CUDA event elapsed-time query failed");
      m.lastGpuExecutionMs = elapsed;
      m.executionPending = false;
      ++m.executionSamples;
    } else {
      exec_space().fence("pxw chemistry device synchronization");
    }
#else
    (void)m;
    (void)model;
#endif
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
#endif
}

int pxwChemGetTransferTelemetry(PxwChemHandle model, uint32_t abiVersion,
                                PxwChemTransferTelemetry *out) {
  if (!out) return fail(PXW_CHEM_ERR_ARG, "transfer telemetry output required");
  const int abiRc = validateDeviceAbi(abiVersion, out, out->structSize, sizeof(*out));
  if (abiRc != PXW_CHEM_OK) return abiRc;
  return withModel(model, [&](Model &m) -> int {
    out->structSize = sizeof(*out);
    out->abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
    out->hostToDeviceBytes = m.hostToDeviceBytes;
    out->deviceToHostBytes = m.deviceToHostBytes;
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

int pxwChemGetExecutionTelemetry(PxwChemHandle model, uint32_t abiVersion,
                                 PxwChemExecutionTelemetry *out) {
  if (!out || out->structSize < sizeof(*out) ||
      abiVersion != PXW_CHEM_DEVICE_BUFFER_ABI_VERSION)
    return fail(PXW_CHEM_ERR_ARG, "execution telemetry ABI descriptor is null, too small, or unsupported");
  return withModel(model, [&](Model &m) -> int {
    out->structSize = sizeof(*out);
    out->abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
#if defined(KOKKOS_ENABLE_CUDA)
    out->gpuEventTimingSupported = 1u;
    out->completedSamples = m.executionSamples;
    out->lastGpuExecutionMs = m.executionSamples ? m.lastGpuExecutionMs : 0.0;
#else
    out->gpuEventTimingSupported = 0;
    out->completedSamples = 0;
    out->lastGpuExecutionMs = 0.0;
#endif
    g_error[0] = 0;
    return PXW_CHEM_OK;
  });
}

const char *pxwChemLastError(void) { return g_error; }

} // extern "C"
