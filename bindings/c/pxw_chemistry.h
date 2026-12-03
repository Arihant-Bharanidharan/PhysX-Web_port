/* PhysX-Web unified thermochemistry C ABI.
 *
 * This is the native TChem/Tines chemistry C ABI for standalone and native
 * PhysX-Web clients. It is a thin, batched binding over the upstream Sandia
 * implementation; it does not implement any scientific algorithm of its own.
 * The Genesis TypeScript chemistry provider does not yet wrap the native
 * surface or CUDA device-buffer entry points. Cantera is used only as an
 * independent validation oracle.
 *
 * Every capability exposed by this header is backed by a real upstream call
 * and is gated by a capability bit.  A bit is set only when that capability is
 * genuinely implemented AND verified for the selected backend; callers must
 * query pxwChemGetCapabilities()/pxwChemNativeCapabilities() before use.
 *
 * Backends remain distinct:
 *   NATIVE_CPU  - TChem/Tines (Kokkos Serial/OpenMP host) in the SDK process;
 *                 verified mask 0x180f.
 *   NATIVE_GPU  - TChem/Tines Kokkos device execution (only if toolchain built).
 *                 On a CUDA build, pxwChemGetCapabilities() reports this
 *                 backend with verified mask 0x280d: GAS_MECHANISM,
 *                 NET_PRODUCTION, RATE_OF_PROGRESS, BATCH and the versioned
 *                 device-buffer ABI were executed on a real NVIDIA GPU and
 *                 compared against the Cantera oracle.
 *                 THERMO, ENERGY_EXCHANGE, JACOBIAN, reactors, sensitivity and
 *                 surface kinetics are deliberately withheld (not verified on
 *                 device). The versioned 0x2000 ABI owns persistent CUDA
 *                 allocations and runs TChem batches directly on those buffers;
 *                 final re-execution of its MX450 gate is blocked by the
 *                 current host/WSL CUDA driver failure.
 *   BROWSER_GPU - WGSL translation of the same generated mechanism (WebGPU).
 *   WASM_HOST   - the same generated mechanism evaluated on the WASM host.
 *   CANTERA_ORACLE - real Cantera 3.2.0; independently verified Jacobians,
 *                    sensitivities and reactors (mask 0x1fdf).
 *
 * No separate chemistry application, required native browser server or
 * JavaScript physics fallback is introduced by this API.
 */
#ifndef PXW_CHEMISTRY_H
#define PXW_CHEMISTRY_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef uint32_t PxwChemHandle;
#define PXW_CHEM_INVALID_HANDLE 0u

/* Capability bits -------------------------------------------------------- */
#define PXW_CHEM_CAP_GAS_MECHANISM         0x00000001u
#define PXW_CHEM_CAP_THERMO                0x00000002u
#define PXW_CHEM_CAP_NET_PRODUCTION        0x00000004u
#define PXW_CHEM_CAP_RATE_OF_PROGRESS      0x00000008u
/* JACOBIAN is present as a TChem call but is NOT advertised by the four
 * TChem/generated backends: the upstream matrix is not reproduced by an
 * independent finite-difference oracle (Y columns exact, P column zero by
 * construction, T column convention-sensitive and step-size independent).
 * It IS verified on the CANTERA_ORACLE backend (4), whose Jacobian is
 * reproduced by central finite differences in BOTH the T and concentration
 * columns; callers must query the per-backend verified mask before use. */
#define PXW_CHEM_CAP_JACOBIAN              0x00000010u
#define PXW_CHEM_CAP_SURFACE_KINETICS      0x00000020u
#define PXW_CHEM_CAP_CONST_VOLUME_REACTOR  0x00000040u
#define PXW_CHEM_CAP_CONST_PRESSURE_REACTOR 0x00000080u
#define PXW_CHEM_CAP_CSTR                  0x00000100u
#define PXW_CHEM_CAP_PFR                   0x00000200u
#define PXW_CHEM_CAP_SENSITIVITY           0x00000400u
#define PXW_CHEM_CAP_BATCH                 0x00000800u
#define PXW_CHEM_CAP_ENERGY_EXCHANGE       0x00001000u
/* Versioned, library-owned CUDA buffers for zero-copy TChem batch execution.
 * Advertised on NATIVE_GPU only after MX450 parity and transfer telemetry pass. */
#define PXW_CHEM_CAP_DEVICE_BUFFER_ABI     0x00002000u

#define PXW_CHEM_DEVICE_BUFFER_ABI_VERSION 1u
typedef uint32_t PxwChemDeviceBufferHandle;
enum pxw_chem_device_buffer_kind_t {
  PXW_CHEM_DEVICE_STATE = 1,
  PXW_CHEM_DEVICE_NET_PRODUCTION = 2,
  PXW_CHEM_DEVICE_ROP_FORWARD = 3,
  PXW_CHEM_DEVICE_ROP_REVERSE = 4
};
typedef struct PxwChemDeviceBufferDescriptor {
  uint32_t structSize;
  uint32_t abiVersion;
  PxwChemDeviceBufferHandle handle;
  uint32_t kind;
  uint32_t rows;
  uint32_t columns;
  uint32_t elementBytes;
  uint64_t byteLength;
  uint64_t devicePointer; /* library-owned CUDA allocation; never caller-freed */
  uint64_t executionStream; /* CUDA stream handle; zero is the default stream. */ /* enqueue interop work here before TChem calls */
  uint32_t deviceOrdinal;
  uint32_t reserved;
} PxwChemDeviceBufferDescriptor;

typedef struct PxwChemTransferTelemetry {
  uint32_t structSize;
  uint32_t abiVersion;
  uint64_t hostToDeviceBytes;
  uint64_t deviceToHostBytes;
} PxwChemTransferTelemetry;

typedef struct PxwChemExecutionTelemetry {
  uint32_t structSize;
  uint32_t abiVersion;
  uint32_t gpuEventTimingSupported;
  uint32_t completedSamples;
  double lastGpuExecutionMs;
} PxwChemExecutionTelemetry;

/* Backend identifiers ---------------------------------------------------- */
#define PXW_CHEM_BACKEND_NATIVE_CPU    0u
#define PXW_CHEM_BACKEND_NATIVE_GPU    1u
#define PXW_CHEM_BACKEND_BROWSER_GPU   2u
#define PXW_CHEM_BACKEND_WASM_HOST     3u
#define PXW_CHEM_BACKEND_CANTERA_ORACLE 4u

/* Return codes ----------------------------------------------------------- */
#define PXW_CHEM_OK                 0
#define PXW_CHEM_ERR_ARG           -1
#define PXW_CHEM_ERR_HANDLE        -2
#define PXW_CHEM_ERR_CAPABILITY    -3
#define PXW_CHEM_ERR_MECHANISM     -4
#define PXW_CHEM_ERR_BACKEND       -5
#define PXW_CHEM_ERR_INTERNAL      -6

typedef struct PxwChemCapabilities {
  uint32_t backend;   /* PXW_CHEM_BACKEND_* */
  uint32_t caps;      /* bitmask of implemented + verified capabilities */
  uint32_t nSpecies;
  uint32_t nReactions;
  uint32_t stateStride; /* rho, P, T, Y[0..nSpecies-1] */
  uint32_t reserved;
} PxwChemCapabilities;

typedef struct PxwChemSurfaceCapabilities {
  uint32_t structSize;
  uint32_t abiVersion;
  uint32_t nGasSpecies;
  uint32_t nSurfaceSpecies;
  uint32_t nSurfaceReactions;
  uint32_t gasStateStride;
} PxwChemSurfaceCapabilities;

/* Runtime / lifecycle ---------------------------------------------------- */
/* Kokkos may only be initialized once per process; these are ref-counted. */
int          pxwChemInitialize(int argc, char **argv);
void         pxwChemFinalize(void);
const char * pxwChemVersion(void);        /* "tchem-<ver>/tines-<ver>" */
uint32_t     pxwChemNativeCapabilities(void); /* static native CPU bitmask */
/* Verified capability mask for ANY canonical backend id (including
 * PXW_CHEM_BACKEND_CANTERA_ORACLE). This mirrors the JS contract's
 * PXW_CHEM_VERIFIED_CAPS exactly; unknown ids return 0. */
uint32_t     pxwChemVerifiedCapabilitiesForBackend(uint32_t backend);

/* Mechanism lifecycle. chemFile is a Chemkin-style gas mechanism; thermFile
 * may be NULL when the thermodynamic data is inline in chemFile. */
int pxwChemCreate(const char *chemFile, const char *thermFile, PxwChemHandle *out);
/* Construct one upstream TChem gas + surface model from four Chemkin files. */
int pxwChemCreateSurface(const char *gasChemFile, const char *gasThermFile,
                         const char *surfaceChemFile, const char *surfaceThermFile,
                         PxwChemHandle *out);
int pxwChemDestroy(PxwChemHandle handle);
int pxwChemGetCapabilities(PxwChemHandle handle, PxwChemCapabilities *out);
int pxwChemGetSurfaceCapabilities(PxwChemHandle handle,
                                  PxwChemSurfaceCapabilities *out);
int pxwChemStateStride(PxwChemHandle handle, int *out);
/* Molecular weights of the gas species in mechanism order [kg/kmol].  This
 * is part of the gas-mechanism metadata (PXW_CHEM_CAP_GAS_MECHANISM); a
 * caller that wants dY/dt from omega, or mass-specific quantities from
 * molar ones, needs it.  `out` must hold nSpecies doubles. */
int pxwChemGetMolecularWeights(PxwChemHandle handle, double *out);

/* Batched gas-phase evaluation.
 *
 * `state` is a row-major (nBatch x stateStride) SoA view.  Each row is the
 * upstream TChem state vector: [rho[kg/m^3], P[Pa], T[K], Y[0..nSpecies-1]].
 * All outputs are row-major (nBatch x ...).  One call evaluates the whole
 * batch through upstream TChem::*::runDeviceBatch - no per-body JS/WASM calls.
 */
int pxwChemThermo(PxwChemHandle handle, int nBatch, const double *state,
                  double *cp, double *cv, double *h, double *s, double *u);
int pxwChemNetProduction(PxwChemHandle handle, int nBatch, const double *state,
                         double *omega);            /* nBatch x nSpecies */
int pxwChemRateOfProgress(PxwChemHandle handle, int nBatch, const double *state,
                          double *ropFwd, double *ropRev); /* nBatch x nReactions */
/* Upstream TChem analytic Jacobian, nBatch x stateStride x stateStride.
 * Available for advanced use but NOT covered by PXW_CHEM_CAP_JACOBIAN: see the
 * bit comment above.  Column semantics of the upstream matrix:
 *   column 0 (rho) : derived via (sum_k Y_k * J[3+k,0] - omega/rho)/rho
 *   column 1 (P)   : zero by construction (upstream never writes it)
 *   column 2 (T)   : mass-scaled dY/dt-like row,  * (MW_k/rho * 1e3)
 *   columns 3+k (Y): mass-scaled dY/dt-like, agrees with FD exactly
 * The T column carries falloff/third-body and rate-constant derivatives but
 * omits an explicit d(concX)/dT term, so an FD through the P,T-based EOS does
 * not reproduce it.  Do not use as a verified Newton/gradient input. */
int pxwChemJacobian(PxwChemHandle handle, int nBatch, const double *state,
                    double *jac);

/* Reaction enthalpy / energy exchange [W/kg]:
 *   q = -sum_k (h_k(T) * MW_k) * omega_k / rho
 * where h_k is the upstream mass-specific species enthalpy [J/kg],
 * MW_k is the species molecular weight [kg/kmol] (make h_k molar),
 * omega_k is the upstream molar net production [kmol/(m^3*s)], and
 * rho is the batch density [kg/m^3] from the state vector.  The result is
 * J/(m^3*s) / (kg/m^3) = W/kg.  This is a composition of verified upstream
 * quantities, not a new scientific model. */
int pxwChemHeatRelease(PxwChemHandle handle, int nBatch, const double *state,
                       double *heat);
/* TChem upstream surface rates. `surfaceState` stores site fractions in the
 * order reported by TChem's surface mechanism. `gasOmega` and `surfaceOmega`
 * are molar production rates; forward/reverse outputs are per surface reaction. */
int pxwChemSurfaceRates(PxwChemHandle handle, int nBatch,
                        const double *gasState, const double *surfaceState,
                        double *gasOmega, double *surfaceOmega,
                        double *ropForward, double *ropReverse);
/* Integrate surface coverages with upstream TChem::SimpleSurface while the gas
 * state is held fixed, using explicit end time, step bounds and tolerances. */
int pxwChemSurfaceAdvance(PxwChemHandle handle, int nBatch,
                          const double *gasState, double *surfaceState,
                          double endTime, double initialStep,
                          double absoluteTolerance, double relativeTolerance,
                          double *timeReached, double *stepReached);

/* CUDA-only zero-copy batch API, ABI version 1. The library owns every view;
 * consumers may write/read its devicePointer but must not free or reallocate
 * it. Create a STATE view (nBatch x stateStride) and the requested output
 * views (nBatch x nSpecies/reactions), then call the operation. Producer
 * kernels and copies must use the descriptor's executionStream. TChem queues
 * work on that stream; call synchronize before host inspection or release.
 * CPU builds return PXW_CHEM_ERR_BACKEND and keep the capability bit clear. */
int pxwChemDeviceBufferCreate(PxwChemHandle model, uint32_t abiVersion,
                              uint32_t kind, uint32_t nBatch,
                              PxwChemDeviceBufferDescriptor *out);
int pxwChemDeviceBufferDescribe(PxwChemHandle model, uint32_t abiVersion,
                                PxwChemDeviceBufferHandle buffer,
                                PxwChemDeviceBufferDescriptor *out);
int pxwChemDeviceBufferRelease(PxwChemHandle model, uint32_t abiVersion,
                               PxwChemDeviceBufferHandle buffer);
int pxwChemDeviceNetProduction(PxwChemHandle model, uint32_t abiVersion,
                               PxwChemDeviceBufferHandle state,
                               PxwChemDeviceBufferHandle omega);
int pxwChemDeviceRateOfProgress(PxwChemHandle model, uint32_t abiVersion,
                                PxwChemDeviceBufferHandle state,
                                PxwChemDeviceBufferHandle forward,
                                PxwChemDeviceBufferHandle reverse);
int pxwChemDeviceSynchronize(PxwChemHandle model, uint32_t abiVersion);
int pxwChemGetTransferTelemetry(PxwChemHandle model, uint32_t abiVersion,
                                PxwChemTransferTelemetry *out);
/* Reports elapsed CUDA-event time for the last direct device-batch call after
 * pxwChemDeviceSynchronize. It never substitutes host queue/completion time. */
int pxwChemGetExecutionTelemetry(PxwChemHandle model, uint32_t abiVersion,
                                 PxwChemExecutionTelemetry *out);

const char * pxwChemLastError(void);

#ifdef __cplusplus
}
#endif
#endif /* PXW_CHEMISTRY_H */
