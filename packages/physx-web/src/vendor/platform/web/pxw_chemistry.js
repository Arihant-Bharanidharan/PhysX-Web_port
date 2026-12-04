// OPERATION CHEM — unified browser/WASM thermochemistry API.
//
// One API for every PhysX-Web client (fluid domains, reacting-solid surfaces,
// standalone thermochemical batches) and the browser/WASM counterpart of the
// native C ABI in bindings/c/pxw_chemistry.h.  The contract (capability bits,
// backend ids, state layout) lives in pxw_chemistry_contract.js so the C and
// JS sides cannot drift.
//
// This module is a thin facade + capability registry.  It does NOT implement a
// second scientific library: the concrete gas-phase backend is the validated
// M30 generated-mechanism engine in m30_chemistry.js, registered below for
// BROWSER_GPU and WASM_HOST.  The CANTERA_ORACLE (4) backend delegates to the
// independently verified advanced Cantera facade in pxw_chemistry_advanced.js.
// Capabilities are advertised only when implemented AND independently verified:
// JACOBIAN is withheld on the TChem/generated backends but IS advertised on
// CANTERA_ORACLE — see the bit comment in the contract.

import * as contract from "./pxw_chemistry_contract.js";
import {
  m30CreateChemistryBackend,
  buildMechanism,
  cpuAdvance,
  M30_CHEMISTRY_PROFILES,
  M30_CHEMISTRY_FORMAT,
} from "./m30_chemistry.js";
import { pxwChemAdvancedCreate } from "./pxw_chemistry_advanced.js";

export * from "./pxw_chemistry_contract.js";
export {
  m30CreateChemistryBackend,
  buildMechanism,
  cpuAdvance,
  M30_CHEMISTRY_PROFILES,
  M30_CHEMISTRY_FORMAT,
};
export {
  pxwChemAdvancedCreate,
  pxwChemAdvancedCaps,
  pxwChemAdvancedStatus,
  CANTERA_ORACLE_BACKEND,
  LANE_D_VERIFIED_CAPS,
} from "./pxw_chemistry_advanced.js";

const {
  PXW_CHEM_CAPS,
  PXW_CHEM_BACKEND,
  PXW_CHEM_VERIFIED_CAPS,
  PXW_CHEM_STATE,
  PXW_CHEM_STATUS,
  pxwChemCapsFor,
  pxwChemHasCap,
} = contract;

/** Registered concrete backends. Keyed by PXW_CHEM_BACKEND id. */
const registry = new Map();

/**
 * Register a concrete backend factory. `factory(target, options)` must return
 * an object exposing initialize/setActiveCells/advance/readState/checkpoint/
 * restore/getCapabilities/destroy. Registration is idempotent per id so a
 * module evaluated twice (e.g. with a cache-busting query string) cannot
 * duplicate the registry entry.
 */
export function pxwChemRegisterBackend(backend, factory, meta = {}) {
  if (!Number.isInteger(backend) || typeof factory !== "function") {
    throw new Error("pxwChemRegisterBackend: backend id and factory required");
  }
  if (!registry.has(backend)) {
    registry.set(backend, { backend, factory, meta: Object.freeze({ ...meta }) });
  }
  return registry.get(backend);
}

/** Backend descriptors currently available in this process. */
export function pxwChemListBackends() {
  return Array.from(registry.values()).map(({ backend, meta }) => ({
    backend,
    name: meta.name ?? `backend-${backend}`,
    caps: pxwChemCapsFor(backend),
    mechanism: meta.mechanism ?? null,
  }));
}

/** Static capability query, mirroring PxwChemCapabilities from the C ABI. */
export function pxwChemGetCapabilities(backend, info = {}) {
  return {
    backend,
    caps: pxwChemCapsFor(backend),
    nSpecies: info.nSpecies ?? 0,
    nReactions: info.nReactions ?? 0,
    stateStride: PXW_CHEM_STATE.strideFor(info.nSpecies ?? 0),
    reserved: 0,
  };
}

export function pxwChemHasCapability(backend, cap) {
  return pxwChemHasCap(backend, cap);
}

/**
 * Create a chemistry backend through the ONE entry point.
 *
 * `target` is the domain to bind: { device, fluid } for the M30 gas-phase
 * backend (fluid must expose getChemistryBuffers()/assertCurrent()); a future
 * reacting-solid or standalone-batch backend defines its own target shape.
 * `options.requiredCaps` is checked against the verified mask before creation,
 * so an unverified request (e.g. JACOBIAN, surface kinetics, a reactor) is
 * rejected rather than silently running on an unadvertised code path.
 */
export function pxwChemCreate(backend, target, options = {}) {
  const entry = registry.get(backend);
  if (!entry) throw new Error(`pxwChemCreate: backend ${backend} is not registered`);
  const required = options.requiredCaps ?? 0;
  const caps = pxwChemCapsFor(backend);
  if ((caps & required) !== required) {
    throw new Error(
      `pxwChemCreate: backend ${backend} caps 0x${caps.toString(16)} ` +
      `do not cover required 0x${required.toString(16)} (unverified capability refused)`,
    );
  }
  return entry.factory(target, options);
}

// ---------------------------------------------------------------------------
// Built-in registration: the validated M30 generated-mechanism engine is the
// gas-phase implementation for both browser WebGPU and the WASM-host
// compatibility path. No new algorithm is introduced here.
// ---------------------------------------------------------------------------
const m30GasFactory = (target, options) => {
  const device = target?.device;
  const fluid = target?.fluid;
  if (!device || typeof device.createBuffer !== "function") {
    throw new Error("pxwChemCreate(BROWSER_GPU): target.device must be a real GPUDevice");
  }
  if (!fluid || typeof fluid.getChemistryBuffers !== "function") {
    throw new Error("pxwChemCreate(BROWSER_GPU): target.fluid must expose getChemistryBuffers()");
  }
  return m30CreateChemistryBackend(device, fluid, options);
};

pxwChemRegisterBackend(PXW_CHEM_BACKEND.BROWSER_GPU, m30GasFactory, {
  name: "m30-generated-gas-phase/WebGPU",
  mechanism: "caller-supplied mechanism",
});
pxwChemRegisterBackend(PXW_CHEM_BACKEND.WASM_HOST, m30GasFactory, {
  name: "m30-generated-gas-phase/host-compatibility",
  mechanism: "caller-supplied mechanism",
});

// The CANTERA_ORACLE backend is the independently verified advanced Cantera
// facade. Its factory returns a Promise<PxwChemAdvancedClient> (the oracle bridge
// is started lazily), unlike the synchronous M30 gas handle above — callers must
// await pxwChemCreate(CANTERA_ORACLE, ...). Importing this module in a browser is
// safe: the Node child-process bridge is only loaded on first client creation.
pxwChemRegisterBackend(PXW_CHEM_BACKEND.CANTERA_ORACLE,
  (target, options) => pxwChemAdvancedCreate(options), {
    name: "cantera-3.2.0-oracle/advanced",
    mechanism: "caller-supplied mechanism",
  });

// Human-readable status for the capability registry (used by gate diagnostics).
export function pxwChemStatus() {
  const lines = Object.entries(PXW_CHEM_BACKEND).map(([name, id]) => {
    const caps = PXW_CHEM_VERIFIED_CAPS[id] ?? 0;
    const registered = registry.has(id) ? "registered" : "not-registered";
    return `${name}=0x${caps.toString(16).padStart(4, "0")}:${registered}`;
  });
  return (
    `physx-web-chemistry: ${lines.join(" ")} ` +
    `(JACOBIAN 0x10 withheld on TChem/generated; verified on CANTERA_ORACLE)`
  );
}
