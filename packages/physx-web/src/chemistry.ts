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
import { pxwChemAdvancedCreate } from "./vendor/platform/web/pxw_chemistry_advanced.js";
import {
  createNativeTChemModel, createNativeTChemSurface, loadNativeTChemAddon, nativeTChemBackends,
} from "./native-chemistry.js";

export * from "./native-chemistry.js";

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

export interface ChemistrySurfaceOptions {
  /** Surface kinetics is currently qualified only by the Cantera oracle. */
  backend?: number;
  /** Cantera mechanism YAML containing the gas and surface phases. */
  mechanism: string;
  surfacePhase: string;
  gasPhase?: string;
  temperature?: number;
  /** Pressure in Pa. */
  pressure?: number;
  composition?: string | Readonly<Record<string, number>>;
  coverages?: string | Readonly<Record<string, number>>;
  volume?: number;
  area?: number;
  interpreter?: string;
  module?: string;
  env?: Readonly<Record<string, string>>;
  /** Optional bridge implementing request(req) and close(). */
  bridge?: unknown;
}

export interface ChemistrySurfaceCapabilities {
  readonly backend: number;
  readonly supported: boolean;
  readonly implementation: string | null;
  readonly reason: string | null;
}

export interface ChemistrySurfaceSnapshot {
  readonly handle: number;
  readonly time: number;
  readonly gas: Readonly<Record<string, unknown>>;
  readonly surface: Readonly<Record<string, unknown>>;
  readonly elementInventoryMoles: Readonly<Record<string, number>>;
  readonly [key: string]: unknown;
}

export interface ChemistrySurfaceRates {
  readonly handle: number;
  readonly forwardRatesOfProgress: readonly number[];
  readonly reverseRatesOfProgress: readonly number[];
  readonly netRatesOfProgress: readonly number[];
  readonly gasProductionRates: readonly number[];
  readonly surfaceProductionRates: readonly number[];
  readonly siteBalanceRate: number;
  readonly siteBalanceRelativeResidual: number;
  readonly elementalRateResiduals: Readonly<Record<string, { balanceRate: number; relativeResidual: number }>>;
  readonly coverages: readonly number[];
  readonly coverageSum: number;
}

export interface ChemistrySurfaceHandle {
  readonly backend: number;
  readonly id: number;
  info(): Promise<ChemistrySurfaceSnapshot>;
  rates(): Promise<ChemistrySurfaceRates>;
  advance(targetTime: number): Promise<ChemistrySurfaceSnapshot>;
  close(): Promise<{ readonly handle: number; readonly closed: true }>;
  dispose(): Promise<{ readonly handle: number; readonly closed: true }>;
}

const CAP_BITS = Object.entries(PXW_CHEM_CAPS) as Array<[string, number]>;

/** Surface chemistry is a separate Cantera-only route; it does not set the
 * shared `SURFACE_KINETICS` bit in the gas-phase C ABI mask. */
export function surfaceCapabilitiesFor(
  backend: number = PXW_CHEM_BACKEND.CANTERA_ORACLE,
): ChemistrySurfaceCapabilities {
  const supported = backend === PXW_CHEM_BACKEND.CANTERA_ORACLE || backend === PXW_CHEM_BACKEND.NATIVE_CPU;
  const implementation = backend === PXW_CHEM_BACKEND.CANTERA_ORACLE
    ? "Cantera Interface / ReactorSurface"
    : backend === PXW_CHEM_BACKEND.NATIVE_CPU ? "TChem SimpleSurface (native CPU Node-API)" : null;
  return {
    backend,
    supported,
    implementation,
    reason: supported ? null : "Surface kinetics is qualified through Cantera or the TChem native CPU SimpleSurface route; this backend has no verified surface binding.",
  };
}

/** Create genuine Cantera surface kinetics through the packaged advanced
 * bridge. The bridge owns the upstream ReactorSurface and gas coupling. */
export async function createSurfaceKinetics(
  options: ChemistrySurfaceOptions,
): Promise<ChemistrySurfaceHandle> {
  const backend = options.backend ?? PXW_CHEM_BACKEND.CANTERA_ORACLE;
  if (backend !== PXW_CHEM_BACKEND.CANTERA_ORACLE) {
    throw new CapabilityError("SURFACE_KINETICS", "createSurfaceKinetics is the Cantera YAML route; use createNativeTChemSurface for native TChem Chemkin files");
  }
  const capability = surfaceCapabilitiesFor(backend);
  if (!capability.supported) {
    throw new CapabilityError("SURFACE_KINETICS", capability.reason ?? "unsupported backend");
  }
  if (!options.mechanism || !options.surfacePhase) {
    throw new CapabilityError("SURFACE_KINETICS", "a mechanism YAML and surface phase are required");
  }
  const advanced = await pxwChemAdvancedCreate({
    bridge: options.bridge,
    interpreter: options.interpreter,
    module: options.module,
    mechanism: options.mechanism,
    env: options.env,
  });
  let id: number | undefined;
  let closed = false;
  try {
    const created = await advanced.surface.create(options) as { handle: number };
    id = created.handle;
    const active = () => {
      if (closed || id === undefined) throw new CapabilityError("SURFACE_KINETICS", "surface handle is closed");
      return id;
    };
    const close = async () => {
      if (closed || id === undefined) return { handle: id ?? 0, closed: true as const };
      const handle = id;
      try {
        await advanced.surface.close(handle);
      } finally {
        closed = true;
        advanced.close();
      }
      return { handle, closed: true as const };
    };
    return {
      backend,
      id,
      info: async () => await advanced.surface.info(active()) as ChemistrySurfaceSnapshot,
      rates: async () => await advanced.surface.rates(active()) as ChemistrySurfaceRates,
      advance: async (targetTime: number) => await advanced.surface.advance(active(), targetTime) as ChemistrySurfaceSnapshot,
      close,
      dispose: close,
    };
  } catch (error) {
    advanced.close();
    throw error;
  }
}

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

/** Native TChem factories remain opt-in and Node-only. The dynamic Node-API
 * loader is reached only when a caller selects one of these methods. */
export const nativeTChem = Object.freeze({
  backends: nativeTChemBackends,
  loadAddon: loadNativeTChemAddon,
  createModel: createNativeTChemModel,
  createSurface: createNativeTChemSurface,
});
