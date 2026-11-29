/** `physx-web/chemistry` — first-class OPERATION CHEM surface.
 *
 * Re-exports the entire verified production chemistry facade with full types.
 * The Node-only Cantera bridge is still lazy inside the vendored module, so
 * importing this entry in a browser never evaluates Node built-ins.
 */

export * from "./vendor/platform/web/pxw_chemistry.js";

import {
  PXW_CHEM_BACKEND,
  PXW_CHEM_CAPS,
  pxwChemCapsFor,
  pxwChemCreate,
  pxwChemStatus,
} from "./vendor/platform/web/pxw_chemistry.js";
import { CHEMISTRY_WITHHELD_NATIVE_GPU } from "./capabilities-data.js";
import { CapabilityError } from "./errors.js";

export interface ChemistryCreateOptions {
  /** Canonical backend id from PXW_CHEM_BACKEND. Defaults to CANTERA_ORACLE. */
  backend?: number;
  /** Domain to bind. Gas-phase backends need { device, fluid }. */
  target?: unknown;
  requiredCaps?: number;
  /** Injected Cantera bridge (Node bridge is used when omitted). */
  bridge?: unknown;
  interpreter?: string;
  module?: string;
  mechanism?: string;
}

export interface ChemistryCapabilities {
  backend: number;
  caps: number;
  withheld: string[];
}

const CAP_BITS = Object.entries(PXW_CHEM_CAPS) as Array<[string, number]>;

/** Verified mask and withheld capability names for one canonical backend id. */
export function capabilitiesFor(backend: number): ChemistryCapabilities {
  const caps = pxwChemCapsFor(backend);
  const withheld = new Set<string>(
    CAP_BITS.filter(([, bit]) => (caps & bit) !== bit).map(([name]) => name),
  );
  if (backend === PXW_CHEM_BACKEND.NATIVE_GPU) {
    for (const name of CHEMISTRY_WITHHELD_NATIVE_GPU) withheld.add(name);
  }
  return { backend, caps, withheld: Array.from(withheld).sort() };
}

/** Refuse an unverified capability request instead of silently downgrading. */
export function assertCapability(backend: number, requiredCaps: number): void {
  const { caps, withheld } = capabilitiesFor(backend);
  if ((caps & requiredCaps) !== requiredCaps) {
    const names = CAP_BITS
      .filter(([, bit]) => (requiredCaps & bit) === bit && (caps & bit) !== bit)
      .map(([name]) => name);
    throw new CapabilityError(
      names.length ? names.join(",") : `caps-0x${requiredCaps.toString(16)}`,
      `backend ${backend} advertises 0x${caps.toString(16)}, withheld: ${withheld.join(", ")}`,
    );
  }
}

/** Create a chemistry backend through the one canonical entry point. */
export async function createChemistry(options: ChemistryCreateOptions = {}): Promise<unknown> {
  const backend = options.backend ?? PXW_CHEM_BACKEND.CANTERA_ORACLE;
  if (options.requiredCaps !== undefined) assertCapability(backend, options.requiredCaps);
  const forwarded: Record<string, unknown> = {};
  if (options.requiredCaps !== undefined) forwarded.requiredCaps = options.requiredCaps;
  if (options.bridge !== undefined) forwarded.bridge = options.bridge;
  if (options.interpreter !== undefined) forwarded.interpreter = options.interpreter;
  if (options.module !== undefined) forwarded.module = options.module;
  if (options.mechanism !== undefined) forwarded.mechanism = options.mechanism;
  return pxwChemCreate(backend, options.target ?? {}, forwarded);
}

export function chemistryStatus(): string {
  return pxwChemStatus();
}
