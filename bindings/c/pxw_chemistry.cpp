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
#include <TChem_Jacobian.hpp>

#include <cstdio>
#include <cstring>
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
// and CPU TChem).  Only the kinetic batch operations that were actually run on
// the device are advertised: the GPU driver writes thermal scalars as zeros,
// so THERMO, ENERGY_EXCHANGE, JACOBIAN, reactors, sensitivity and surface
// kinetics stay withheld.  These values MUST stay bit-for-bit identical to
// PXW_CHEM_VERIFIED_CAPS[NATIVE_GPU] in pxw_chemistry_contract.js.
constexpr uint32_t kGpuCaps =
  PXW_CHEM_CAP_GAS_MECHANISM |
  PXW_CHEM_CAP_NET_PRODUCTION |
  PXW_CHEM_CAP_RATE_OF_PROGRESS |
  PXW_CHEM_CAP_BATCH; // 0x080d — kinetic batch operations only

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
  ordinal_type nSpec = 0;
  ordinal_type nReac = 0;
  ordinal_type stride = 0;
  // Host copy of kmcd.sMass [kg/kmol], in mechanism order.  Needed by the
  // molecular-weight accessor and by the molar->mass energy conversion in
  // pxwChemHeatRelease.
  std::vector<double> molWeight;
  // Reuse only the most recent modest batch; large workloads keep their
  // temporary allocation so a single spike cannot pin unbounded device memory.
  int cachedStateBatch = 0;
  real_type_2d_view_host cachedStateHost;
  real_type_2d_view cachedStateDevice;
};

std::mutex g_mutex;
std::unordered_map<PxwChemHandle, Model *> g_models;
PxwChemHandle g_next = 1;
int g_runtime_refs = 0;
thread_local char g_error[512] = {0};

int fail(int code, const char *msg) {
  std::snprintf(g_error, sizeof(g_error), "%s", msg ? msg : "unknown error");
  return code;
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
  return PXW_CHEM_OK;
}

template <typename View>
void download(const View &device, double *out) {
  auto host = Kokkos::create_mirror_view(device);
  Kokkos::deep_copy(host, device);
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
    for (auto &kv : g_models) delete kv.second;
    g_models.clear();
    g_next = 1;
    Kokkos::finalize();
  }
}

const char *pxwChemVersion(void) { return "tchem-2.2.1/tines-1.0/native-cpu"; }

uint32_t pxwChemNativeCapabilities(void) { return kNativeCaps; }

uint32_t pxwChemVerifiedCapabilitiesForBackend(uint32_t backend) {
  switch (backend) {
    case PXW_CHEM_BACKEND_NATIVE_CPU:
    case PXW_CHEM_BACKEND_BROWSER_GPU:
    case PXW_CHEM_BACKEND_WASM_HOST:
      return kNativeCaps;                 // 0x180f
    case PXW_CHEM_BACKEND_NATIVE_GPU:
      return kGpuCaps;                    // 0x080d — verified kinetic batch ops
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

int pxwChemDestroy(PxwChemHandle handle) {
  std::lock_guard<std::mutex> lock(g_mutex);
  auto it = g_models.find(handle);
  if (it == g_models.end()) return fail(PXW_CHEM_ERR_HANDLE, "unknown handle");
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

    download(cpMix, cp);
    download(cvMix, cv);
    download(hMix, h);
    download(sMix, s);
    download(uMix, u);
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
    download(om, omega);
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
    download(fwd, ropFwd);
    download(rev, ropRev);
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
    download(J, jac);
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

const char *pxwChemLastError(void) { return g_error; }

} // extern "C"
