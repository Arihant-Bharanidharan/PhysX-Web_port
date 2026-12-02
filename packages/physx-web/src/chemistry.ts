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
  profile?: "GRAPHICS" | "DETAILED_CPU" | "DETAILED_GPU";
  maxActiveCells?: number;
  substeps?: number;
  maxStep?: number;
}

export interface ChemistryDeviceBufferRequestV1 {
  readonly version: 1;
  readonly dt: number;
  readonly buffers: Readonly<{ state: object; e0: object; heat: object }>;
}

export interface ChemistryDeviceBufferAbiV1 {
  readonly version: 1;
  readonly backend: "webgpu";
  readonly ownership: "engine-owned-borrowed";
  readonly device: object;
  readonly buffers: Readonly<{ state: object; e0: object; heat: object }>;
  readonly state: Readonly<Record<string, string | number>>;
  readonly activeCells: number;
  readonly capacity: number;
  readonly synchronizedBy: string;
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
  if (options.profile !== undefined) forwarded.profile = options.profile;
  if (options.maxActiveCells !== undefined) forwarded.maxActiveCells = options.maxActiveCells;
  if (options.substeps !== undefined) forwarded.substeps = options.substeps;
  if (options.maxStep !== undefined) forwarded.maxStep = options.maxStep;
  return pxwChemCreate(backend, options.target ?? {}, forwarded);
}

/** Inspect a real backend's versioned borrowed GPU-buffer contract. */
export function chemistryDeviceBufferAbiV1(handle: unknown): ChemistryDeviceBufferAbiV1 {
  const getter = (handle as { getDeviceBufferAbiV1?: unknown } | null)?.getDeviceBufferAbiV1;
  if (typeof getter !== "function") throw new CapabilityError("chemistry.deviceBuffersV1", "backend does not expose the WebGPU device-buffer ABI");
  const result = getter.call(handle) as ChemistryDeviceBufferAbiV1;
  if (result?.version !== 1 || result.backend !== "webgpu" || result.ownership !== "engine-owned-borrowed") {
    throw new CapabilityError("chemistry.deviceBuffersV1", "backend returned an incompatible device-buffer ABI descriptor");
  }
  return result;
}

/** Execute M30 kinetics in caller-owned GPUBuffers. The promise resolves only
 * after submitted chemistry and compatible fluid-coupling work have completed. */
export async function advanceChemistryDeviceBuffersV1(
  handle: unknown,
  request: ChemistryDeviceBufferRequestV1,
): Promise<Record<string, unknown>> {
  const advance = (handle as { advanceDeviceBufferV1?: unknown } | null)?.advanceDeviceBufferV1;
  if (typeof advance !== "function") throw new CapabilityError("chemistry.advanceDeviceBuffersV1", "backend does not implement WebGPU device-buffer execution");
  if (!request || request.version !== 1 || !(request.dt > 0) || !Number.isFinite(request.dt)) {
    throw new CapabilityError("chemistry.advanceDeviceBuffersV1", "a valid version 1 request and positive finite timestep are required");
  }
  const result = await advance.call(handle, request);
  if (!result || (result as Record<string, unknown>).version !== 1 ||
      (result as Record<string, unknown>).hostStateBytesStaged !== 0 ||
      (result as Record<string, unknown>).queueCompleted !== true) {
    throw new CapabilityError("chemistry.advanceDeviceBuffersV1", "backend violated the version 1 in-place execution contract");
  }
  return result as Record<string, unknown>;
}

export function chemistryStatus(): string {
  return pxwChemStatus();
}
