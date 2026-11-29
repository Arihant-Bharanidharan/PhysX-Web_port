/** Machine-readable capability inventory entry point (`physx-web/capabilities`). */

import {
  CAPABILITY_INVENTORY_ENTRIES,
  CHEMISTRY_VERIFIED_MASKS,
  CHEMISTRY_WITHHELD_NATIVE_GPU,
  GATE_MARKERS,
  KNOWN_LIMITATIONS,
} from "./capabilities-data.js";
import { VERSION } from "./version.js";
import type { CapabilityInventory } from "./types.js";

export { discoverBackends } from "./discovery.js";
export {
  CHEMISTRY_VERIFIED_MASKS,
  CHEMISTRY_WITHHELD_NATIVE_GPU,
  KNOWN_LIMITATIONS,
  GATE_MARKERS,
};

export const CAPABILITY_INVENTORY = CAPABILITY_INVENTORY_ENTRIES;

export function getCapabilities(): CapabilityInventory {
  return {
    format: "physx-web-capability-inventory-v1",
    version: VERSION,
    entries: CAPABILITY_INVENTORY_ENTRIES,
    limitations: KNOWN_LIMITATIONS,
    gateMarkers: GATE_MARKERS,
    chemistryMasks: CHEMISTRY_VERIFIED_MASKS,
    chemistryWithheldNativeGpu: CHEMISTRY_WITHHELD_NATIVE_GPU,
  };
}
