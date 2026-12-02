// OPERATION CHEM — Lane D first-class advanced chemistry API.
//
// This facade adds reaction Jacobians, reaction sensitivities, first-class
// reactors (const-volume, const-pressure, CSTR, tanks-in-series PFR, batch)
// and checkpoint/replay on top of the ONE canonical contract in
// pxw_chemistry_contract.js. It imports but never modifies that contract.
//
// The scientific engine is the genuine Cantera 3.2.0 implementation in
// tools/chemistry/chem_advanced.py, reached through the JSON-line bridge in
// scripts/chem_advanced_bridge.mjs. No JavaScript physics fallback exists.
//
// The backend id (CANTERA_ORACLE = 4) and the extended verified mask (0x1fdf)
// are ADOPTED into the shared canonical contract (pxw_chemistry_contract.js)
// and the C ABI after the Lane D gates were independently verified. This module
// derives its constants from that contract so the two can never drift; the
// exported aliases below are kept for callers that used the lane-local names.
//
// Every method returns a Promise resolving to the oracle's JSON response.
// A bridge may be injected (e.g. a mock in tests) via options.bridge; the
// object must expose `request(req) -> Promise<{json, raw, error, parseError}>`.

import * as contract from "./pxw_chemistry_contract.js";

export * from "./pxw_chemistry_contract.js";

const { PXW_CHEM_CAPS, PXW_CHEM_BACKEND, PXW_CHEM_VERIFIED_CAPS,
        PXW_CHEM_STATUS, pxwChemHasCap } = contract;

/** Canonical CANTERA_ORACLE backend id (adopted from the contract). */
export const CANTERA_ORACLE_BACKEND = PXW_CHEM_BACKEND.CANTERA_ORACLE;

/**
 * Verified mask adopted from the canonical contract: 0x180f baseline +
 * JACOBIAN (0x10) + CONST_VOLUME_REACTOR (0x40) + CONST_PRESSURE_REACTOR (0x80)
 * + CSTR (0x100) + PFR (0x200) + SENSITIVITY (0x400). SURFACE_KINETICS (0x20)
 * is deliberately NOT included (unverified).
 */
export const LANE_D_VERIFIED_CAPS =
  PXW_CHEM_VERIFIED_CAPS[CANTERA_ORACLE_BACKEND];

const ADVANCED_CAPS = [
  "JACOBIAN", "CONST_VOLUME_REACTOR", "CONST_PRESSURE_REACTOR", "CSTR",
  "PFR", "SENSITIVITY", "BATCH", "ENERGY_EXCHANGE",
];

/** Default node bridge factory (lazy, so importing in a browser is harmless). */
async function defaultBridge(options) {
  const { createChemAdvancedBridge } = await import(
    "../../scripts/chem_advanced_bridge.mjs"
  );
  return createChemAdvancedBridge(options);
}

/**
 * Create the advanced chemistry client.
 * options.bridge        : injected bridge (overrides the default node bridge)
 * options.interpreter/module/mechanism/env : forwarded to the default bridge
 */
export async function pxwChemAdvancedCreate(options = {}) {
  const bridge = options.bridge ?? (await defaultBridge(options));
  let ownBridge = !options.bridge;

  async function call(req) {
    const res = await bridge.request(req);
    if (res?.error) throw new Error(`chem oracle: ${res.error}`);
    if (res?.parseError) throw new Error(`chem oracle parse: ${res.parseError}`);
    if (!res?.json) throw new Error("chem oracle: no response");
    if (res.json.status !== undefined && res.json.status !== PXW_CHEM_STATUS.OK) {
      const e = new Error(
        `chem oracle status ${res.json.status}: ${res.json.message ?? ""}`
      );
      e.result = res.json;
      throw e;
    }
    return res.json;
  }

  return {
    backend: CANTERA_ORACLE_BACKEND,

    info: () => call({ op: "info" }),
    selftest: () => call({ op: "selftest" }),

    jacobian: (T, P, Y) => call({ op: "jacobian", T, P, Y }),
    jacobianFdCheck: (T, P, Y) => call({ op: "jacobian_fd_check", T, P, Y }),
    sensitivity: (T, P, Y, reactionIndex, tEnd) =>
      call({ op: "sensitivity", T, P, Y, reactionIndex, tEnd }),
    sensitivityFdCheck: (T, P, Y, reactionIndex, tEnd) =>
      call({ op: "sensitivity_fd_check", T, P, Y, reactionIndex, tEnd }),

    reactorCreate: (kind, T, P, Y, cfg = {}) =>
      call({ op: "reactor_create", kind, T, P, Y, ...cfg }),
    reactorAdvance: (handle, tEnd) =>
      call({ op: "reactor_advance", handle, tEnd }),
    reactorCheckpoint: (handle) => call({ op: "reactor_checkpoint", handle }),
    reactorReplay: (checkpoint) => call({ op: "reactor_replay", checkpoint }),
    reactorStepContinue: (handle, tEnd) =>
      call({ op: "reactor_step_continue", handle, tEnd }),

    // Cantera's separate surface contract. It does not set the shared TChem C
    // ABI SURFACE_KINETICS bit; callers query this route's backend support.
    surface: Object.freeze({
      create: (cfg) => call({ op: "surface_create",
        mechanism: cfg.mechanism, surface_phase: cfg.surfacePhase,
        gas_phase: cfg.gasPhase ?? "gas", temperature: cfg.temperature ?? 900,
        pressure: cfg.pressure, composition: cfg.composition,
        coverages: cfg.coverages, volume: cfg.volume ?? 1, area: cfg.area ?? 1,
      }),
      info: (handle) => call({ op: "surface_info", handle }),
      rates: (handle) => call({ op: "surface_rates", handle }),
      advance: (handle, tEnd) => call({ op: "surface_advance", handle, tEnd }),
      close: (handle) => call({ op: "surface_close", handle }),
    }),

    hasCap: (cap) => pxwChemHasCap(CANTERA_ORACLE_BACKEND, cap) ||
      (LANE_D_VERIFIED_CAPS & cap) === cap,
    caps: () => pxwChemAdvancedCaps(),

    close: () => { if (ownBridge && bridge.close) bridge.close(); ownBridge = false; },
  };
}

export function pxwChemAdvancedCaps() {
  return {
    backend: CANTERA_ORACLE_BACKEND,
    caps: LANE_D_VERIFIED_CAPS,
    advancedCaps: ADVANCED_CAPS.map((name) => ({ name, bit: PXW_CHEM_CAPS[name] })),
    unclaimed: ["SURFACE_KINETICS"],
    surface: { backend: "Cantera Interface / ReactorSurface", independentlyGated: true },
    note: "Gas-phase C ABI mask is separate from the Cantera-only surface API",
  };
}

export function pxwChemAdvancedStatus() {
  return (
    `physx-web-chemistry-advanced: CANTERA_ORACLE=${CANTERA_ORACLE_BACKEND} ` +
    `caps=0x${LANE_D_VERIFIED_CAPS.toString(16).padStart(4, "0")} ` +
    `JACOBIAN|SENSITIVITY|REACTORS|CHECKPOINT advertised ` +
    `(surface kinetics exposed by the separately gated Cantera interface route)`
  );
}
