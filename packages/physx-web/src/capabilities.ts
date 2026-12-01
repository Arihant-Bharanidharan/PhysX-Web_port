/** Machine-readable capability inventory entry point (`physx-web/capabilities`). */

import {
  API_INVENTORY_ENTRIES,
  collectUnsupportedRoutes,
  computeApiInventoryStats,
} from "./api-inventory.js";
import {
  CAPABILITY_INVENTORY_ENTRIES,
  CAPABILITY_MILESTONES,
  CHEMISTRY_VERIFIED_MASKS,
  CHEMISTRY_WITHHELD_NATIVE_GPU,
  FRESHLY_EXECUTED_GATES,
  GATE_MARKERS,
  KNOWN_LIMITATIONS,
  VERIFICATION_POSTURE_NOTE,
} from "./capabilities-data.js";
import { VERSION } from "./version.js";
import type {
  CapabilityInventory, ExecutedVerification, VerificationPosture,
} from "./types.js";

export { discoverBackends } from "./discovery.js";
export {
  CAPABILITY_MILESTONES,
  CHEMISTRY_VERIFIED_MASKS,
  CHEMISTRY_WITHHELD_NATIVE_GPU,
  FRESHLY_EXECUTED_GATES,
  KNOWN_LIMITATIONS,
  GATE_MARKERS,
};

export const CAPABILITY_INVENTORY = CAPABILITY_INVENTORY_ENTRIES;

/** Execution evidence is derived from the API inventory's own gate/selftest
 *  entries, never from the presence of a terminal `_PASS` string in a driver.
 *  Freshly re-run M31.B gates are added explicitly. */
function getVerificationPosture(): VerificationPosture {
  const executedGates: ExecutedVerification[] = API_INVENTORY_ENTRIES
    .filter(e => e.verification.kind === "gate")
    .map(e => ({
      kind: "gate" as const, marker: e.verification.marker, evidence: e.verification.evidence,
    }));
  executedGates.push(...FRESHLY_EXECUTED_GATES);

  const executedSelftests: ExecutedVerification[] = API_INVENTORY_ENTRIES
    .filter(e => e.verification.kind === "selftest")
    .map(e => ({
      kind: "selftest" as const, marker: null, evidence: e.verification.evidence,
    }));

  return {
    knownGateMarkers: GATE_MARKERS,
    executedGates: Object.freeze(executedGates),
    executedSelftests: Object.freeze(executedSelftests),
    note: VERIFICATION_POSTURE_NOTE,
  };
}

export function getCapabilities(): CapabilityInventory {
  return {
    format: "physx-web-capability-inventory-v1",
    version: VERSION,
    entries: CAPABILITY_INVENTORY_ENTRIES,
    limitations: KNOWN_LIMITATIONS,
    gateMarkers: GATE_MARKERS,
    chemistryMasks: CHEMISTRY_VERIFIED_MASKS,
    chemistryWithheldNativeGpu: CHEMISTRY_WITHHELD_NATIVE_GPU,
    stats: computeApiInventoryStats(),
    milestones: CAPABILITY_MILESTONES,
    verificationPosture: getVerificationPosture(),
    unsupportedRoutes: collectUnsupportedRoutes(),
  };
}
