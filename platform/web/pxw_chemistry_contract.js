// OPERATION CHEM — canonical thermochemistry contract.
//
// This module has no imports.  It is the browser/WASM mirror of the native C
// ABI in bindings/c/pxw_chemistry.h and defines the ONE set of capability bits,
// backend identifiers and state-vector layout used by every PhysX-Web client:
// fluid domains, reacting-solid surfaces and standalone thermochemical batches.
// Keep the numeric values bit-for-bit identical to the C header.
//
// A capability is advertised only when it is implemented AND independently
// verified for that backend.  JACOBIAN is withheld from the TChem/generated
// backends (see the bit comment in the C header) but IS advertised for the
// independently finite-difference-verified CANTERA_ORACLE backend.

/** Capability bits — identical to PXW_CHEM_CAP_* in pxw_chemistry.h. */
export const PXW_CHEM_CAPS = Object.freeze({
  GAS_MECHANISM: 0x00000001,
  THERMO: 0x00000002,
  NET_PRODUCTION: 0x00000004,
  RATE_OF_PROGRESS: 0x00000008,
  JACOBIAN: 0x00000010, // withheld on TChem/generated; verified on CANTERA_ORACLE
  SURFACE_KINETICS: 0x00000020,
  CONST_VOLUME_REACTOR: 0x00000040,
  CONST_PRESSURE_REACTOR: 0x00000080,
  CSTR: 0x00000100,
  PFR: 0x00000200,
  SENSITIVITY: 0x00000400,
  BATCH: 0x00000800,
  ENERGY_EXCHANGE: 0x00001000,
  DEVICE_BUFFER_ABI: 0x00002000,
});

/** Backend identifiers — identical to PXW_CHEM_BACKEND_* in pxw_chemistry.h. */
export const PXW_CHEM_BACKEND = Object.freeze({
  NATIVE_CPU: 0,     // TChem/Tines Kokkos host execution
  NATIVE_GPU: 1,     // TChem/Tines Kokkos device execution (CUDA build only)
  BROWSER_GPU: 2,    // WGSL translation of the generated mechanism (WebGPU)
  WASM_HOST: 3,      // the same generated mechanism evaluated on the WASM host
  CANTERA_ORACLE: 4, // real Cantera 3.2.0 oracle (advanced thermo/kinetics/reactors)
});

/**
 * Verified capability mask per backend.
 *
 * NATIVE_CPU, BROWSER_GPU and WASM_HOST advertise the baseline 0x180f =
 * GAS_MECHANISM | THERMO | NET_PRODUCTION | RATE_OF_PROGRESS | BATCH |
 * ENERGY_EXCHANGE.  WASM_HOST is the documented DETAILED_CPU compatibility
 * path (same generated algorithm on the host), not a distinct WASM-GPU solver.
 *
 * NATIVE_GPU (1) advertises 0x280d = GAS_MECHANISM | NET_PRODUCTION |
 * RATE_OF_PROGRESS | BATCH | DEVICE_BUFFER_ABI: kinetic batch operations and
 * the versioned, library-owned CUDA buffer API that were
 * genuinely executed on a real NVIDIA GPU (MX450, cc 7.5) through the CUDA
 * production binding and independently compared against the Cantera oracle and
 * CPU TChem.  THERMO and ENERGY_EXCHANGE were not computed on device (thermal
 * scalars are written as zeros), and JACOBIAN, reactors, sensitivity and
 * surface kinetics remain unclaimed.  This is evidence for one GPU only;
 * cross-GPU verification is still an open limitation.
 *
 * None of the four gas-phase backends advertises JACOBIAN, surface kinetics,
 * reactors, PFR/CSTR or sensitivity.
 *
 * CANTERA_ORACLE (4) is the independently finite-difference-verified real
 * Cantera 3.2.0 backend.  Its mask 0x1fdf adds JACOBIAN, the four reactor
 * kinds, PFR/CSTR and SENSITIVITY to the baseline; SURFACE_KINETICS (0x20)
 * remains unclaimed.  Evidence: the executed Lane D gates recorded in
 * tools/chemistry/chem_advanced.py (D:\TEMP\chem-advanced\gate_evidence.json).
 */
export const PXW_CHEM_VERIFIED_CAPS = Object.freeze({
  [PXW_CHEM_BACKEND.NATIVE_CPU]: 0x180f,
  [PXW_CHEM_BACKEND.NATIVE_GPU]: 0x280d,
  [PXW_CHEM_BACKEND.BROWSER_GPU]: 0x180f,
  [PXW_CHEM_BACKEND.WASM_HOST]: 0x180f,
  [PXW_CHEM_BACKEND.CANTERA_ORACLE]: 0x1fdf,
});

/** State layout: [rho, P, T, Y[0..nSpecies-1]] with real_type = double. */
export const PXW_CHEM_STATE = Object.freeze({
  RHO: 0,
  PRESSURE: 1,
  TEMPERATURE: 2,
  Y0: 3,
  strideFor(nSpecies) { return nSpecies + 3; },
});

/** Return codes — identical to PXW_CHEM_* in pxw_chemistry.h. */
export const PXW_CHEM_STATUS = Object.freeze({
  OK: 0, ARG: -1, HANDLE: -2, CAPABILITY: -3, MECHANISM: -4, BACKEND: -5, INTERNAL: -6,
});

export function pxwChemCapsFor(backend) {
  return PXW_CHEM_VERIFIED_CAPS[backend] ?? 0;
}

export function pxwChemHasCap(backend, cap) {
  return (pxwChemCapsFor(backend) & cap) === cap;
}
