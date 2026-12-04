/** Typed Node-only entry points for the committed TChem C ABI. The loader is
 * intentionally dynamic so browser use of PhysX.chemistry never imports Node. */

import { CapabilityError } from "./errors.js";
import type {
  NativeChemistryAddon, NativeChemistryBackend, NativeChemistryDeviceDescriptor,
} from "./node-native-chemistry.js";

export type { NativeChemistryAddon, NativeChemistryBackend, NativeChemistryDeviceDescriptor } from "./node-native-chemistry.js";

export const TCHEM_DEVICE_BUFFER_KIND = Object.freeze({
  STATE: 1,
  NET_PRODUCTION: 2,
  ROP_FORWARD: 3,
  ROP_REVERSE: 4,
} as const);

export interface NativeTChemModelOptions {
  readonly backend: NativeChemistryBackend;
  /** Chemkin gas mechanism. */
  readonly chemFile: string;
  /** Chemkin thermodynamics file; omit only when thermochemistry is inline. */
  readonly thermFile?: string;
}

export interface NativeTChemSurfaceOptions {
  /** TChem SimpleSurface is qualified on the native CPU route. */
  readonly backend?: "native-cpu";
  readonly gasChemFile: string;
  readonly gasThermFile: string;
  readonly surfaceChemFile: string;
  readonly surfaceThermFile: string;
}

export interface NativeTChemCapabilities {
  readonly backend: number;
  readonly caps: number;
  readonly species: number;
  readonly reactions: number;
  readonly stateStride: number;
}

export interface NativeTChemDeviceBuffer {
  readonly backend: "native-cuda";
  readonly descriptor: NativeChemistryDeviceDescriptor;
  describe(): NativeChemistryDeviceDescriptor;
  /** Explicitly stage one complete Float64 buffer and count its bytes. */
  upload(values: Float64Array): bigint;
  /** Explicitly read one complete Float64 buffer and count its bytes. */
  download(): Float64Array;
  dispose(): void;
}

export interface NativeTChemModel {
  readonly backend: NativeChemistryBackend;
  readonly id: number;
  readonly version: string;
  readonly capabilities: NativeTChemCapabilities;
  readonly deviceBuffers: {
    create(kind: keyof typeof TCHEM_DEVICE_BUFFER_KIND, rows: number): NativeTChemDeviceBuffer;
    netProduction(state: NativeTChemDeviceBuffer, output: NativeTChemDeviceBuffer): void;
    rateOfProgress(state: NativeTChemDeviceBuffer, forward: NativeTChemDeviceBuffer,
      reverse: NativeTChemDeviceBuffer): void;
    synchronize(): void;
    transferTelemetry(): {
      readonly version: 1; readonly hostToDeviceBytes: bigint; readonly deviceToHostBytes: bigint;
    };
    executionTelemetry(): {
      readonly version: 1; readonly supported: boolean; readonly completedSamples: number;
      readonly lastGpuExecutionMs: number | null;
    };
  };
  dispose(): void;
}

export interface NativeTChemSurfaceCapabilities {
  readonly version: 1;
  readonly gasSpecies: number;
  readonly surfaceSpecies: number;
  readonly surfaceReactions: number;
  readonly gasStateStride: number;
}

export interface NativeTChemSurfaceRates {
  readonly gasProductionRates: Float64Array;
  readonly surfaceProductionRates: Float64Array;
  readonly forwardRatesOfProgress: Float64Array;
  readonly reverseRatesOfProgress: Float64Array;
  /** Input coverages in TChem surface-species order, copied to avoid aliasing. */
  readonly coverages: Float64Array;
}

export interface NativeTChemSurfaceAdvance {
  readonly coverages: Float64Array;
  readonly timeReached: Float64Array;
  readonly stepReached: Float64Array;
}

export interface NativeTChemSurfaceHandle {
  readonly backend: "native-cpu";
  readonly id: number;
  readonly capabilities: NativeTChemSurfaceCapabilities;
  rates(gasState: Float64Array, coverages: Float64Array, batch?: number): NativeTChemSurfaceRates;
  advance(gasState: Float64Array, coverages: Float64Array, options: {
    readonly endTime: number; readonly initialStep: number;
    readonly absoluteTolerance: number; readonly relativeTolerance: number;
  }, batch?: number): NativeTChemSurfaceAdvance;
  dispose(): void;
}

type NativeLoaderModule = typeof import("./node-native-chemistry.js");
let nodeLoader: Promise<NativeLoaderModule> | undefined;

function loadNodeLoader(): Promise<NativeLoaderModule> {
  const nodeProcess = (globalThis as { process?: { versions?: { node?: string } } }).process;
  if (typeof nodeProcess?.versions?.node !== "string") {
    throw new CapabilityError("NATIVE_TCHEM", "TChem native chemistry is available only in Node.js");
  }
  nodeLoader ??= import("./node-native-chemistry.js");
  return nodeLoader;
}

function positiveInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive safe integer`);
}

function typedArray(value: Float64Array, name: string): void {
  if (!(value instanceof Float64Array)) throw new TypeError(`${name} must be a Float64Array`);
  for (const item of value) if (!Number.isFinite(item)) throw new RangeError(`${name} must contain only finite values`);
}

function checkCoverageSum(coverages: Float64Array, species: number, batch: number): void {
  for (let row = 0; row < batch; row += 1) {
    let sum = 0;
    for (let column = 0; column < species; column += 1) {
      const value = coverages[row * species + column];
      if (value < 0) throw new RangeError("coverages must be nonnegative");
      sum += value;
    }
    if (Math.abs(sum - 1) > 1e-8) throw new RangeError("each surface coverage row must sum to one");
  }
}

function assertModelActive(active: boolean): void {
  if (!active) throw new CapabilityError("NATIVE_TCHEM", "TChem model has been disposed");
}

/** Report packaged adapter files without initializing Kokkos or CUDA. */
export async function nativeTChemBackends(): Promise<readonly NativeChemistryBackend[]> {
  return (await loadNodeLoader()).availableNativeChemistryBackends();
}

/** RAW access to the native Node-API C ABI adapter. The caller owns runtime
 * initialization/finalization and every returned native handle. */
export async function loadNativeTChemAddon(
  backend: NativeChemistryBackend,
): Promise<NativeChemistryAddon> {
  return (await loadNodeLoader()).loadNativeChemistryAddon(backend);
}

/** Create a TChem gas mechanism and (for CUDA) expose the versioned, library-
 * owned device-buffer ABI. Device pointers are borrowed interop addresses;
 * only this wrapper may release their underlying allocations. */
export async function createNativeTChemModel(options: NativeTChemModelOptions): Promise<NativeTChemModel> {
  if (!options.chemFile) throw new TypeError("chemFile is required");
  const addon = await loadNativeTChemAddon(options.backend);
  addon.initialize();
  let id: number;
  try {
    id = addon.createModel(options.chemFile, options.thermFile ?? null);
  } catch (error) {
    addon.finalize();
    throw error;
  }
  let capabilities: NativeTChemCapabilities;
  try {
    capabilities = Object.freeze(addon.capabilities(id));
  } catch (error) {
    addon.destroyModel(id);
    addon.finalize();
    throw error;
  }
  if (options.backend === "native-cuda" && (capabilities.caps & 0x2000) === 0) {
    addon.destroyModel(id);
    addon.finalize();
    throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "the loaded TChem CUDA model does not advertise verified device-buffer ABI v1");
  }

  let active = true;
  const buffers = new Set<number>();
  const requireCuda = () => {
    assertModelActive(active);
    if (options.backend !== "native-cuda") {
      throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "native TChem device buffers require the native-cuda backend");
    }
  };
  const unwrap = (buffer: NativeTChemDeviceBuffer) => {
    requireCuda();
    if (buffer.backend !== "native-cuda" || !buffers.has(buffer.descriptor.handle)) {
      throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "device buffer is not owned by this model");
    }
    return buffer.descriptor;
  };

  const deviceBuffers = Object.freeze({
    create(kind: keyof typeof TCHEM_DEVICE_BUFFER_KIND, rows: number): NativeTChemDeviceBuffer {
      requireCuda();
      positiveInt(rows, "rows");
      const kindId = TCHEM_DEVICE_BUFFER_KIND[kind];
      const descriptor = Object.freeze(addon.deviceBufferCreate(id, kindId, rows));
      if (descriptor.version !== 1 || descriptor.kind !== kindId || descriptor.rows !== rows ||
          descriptor.elementBytes !== 8 || descriptor.byteLength !== BigInt(descriptor.rows) * BigInt(descriptor.columns) * BigInt(descriptor.elementBytes) ||
          descriptor.devicePointer === 0n) {
        addon.deviceBufferRelease(id, descriptor.handle);
        throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "native TChem returned an invalid device-buffer descriptor");
      }
      buffers.add(descriptor.handle);
      let released = false;
      return Object.freeze({
        backend: "native-cuda" as const,
        descriptor,
        describe(): NativeChemistryDeviceDescriptor {
          requireCuda();
          if (released) throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "device buffer has been disposed");
          return Object.freeze(addon.deviceBufferDescribe(id, descriptor.handle));
        },
        upload(values: Float64Array): bigint {
          requireCuda();
          if (released) throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "device buffer has been disposed");
          typedArray(values, "values");
          if (values.length !== descriptor.rows * descriptor.columns) {
            throw new RangeError("upload length does not match the device buffer shape");
          }
          return addon.deviceBufferUpload(id, descriptor.handle, values);
        },
        download(): Float64Array {
          requireCuda();
          if (released) throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "device buffer has been disposed");
          const values = addon.deviceBufferDownload(id, descriptor.handle);
          if (values.length !== descriptor.rows * descriptor.columns) {
            throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "native TChem returned a device buffer with the wrong shape");
          }
          return values;
        },
        dispose(): void {
          if (released || !active) return;
          requireCuda();
          addon.deviceBufferRelease(id, descriptor.handle);
          buffers.delete(descriptor.handle);
          released = true;
        },
      });
    },
    netProduction(state: NativeTChemDeviceBuffer, output: NativeTChemDeviceBuffer): void {
      const s = unwrap(state), o = unwrap(output);
      if (s.kind !== TCHEM_DEVICE_BUFFER_KIND.STATE || o.kind !== TCHEM_DEVICE_BUFFER_KIND.NET_PRODUCTION || s.rows !== o.rows) {
        throw new RangeError("netProduction requires matching STATE and NET_PRODUCTION batch buffers");
      }
      addon.deviceNetProduction(id, s.handle, o.handle);
    },
    rateOfProgress(state: NativeTChemDeviceBuffer, forward: NativeTChemDeviceBuffer,
      reverse: NativeTChemDeviceBuffer): void {
      const s = unwrap(state), f = unwrap(forward), r = unwrap(reverse);
      if (s.kind !== TCHEM_DEVICE_BUFFER_KIND.STATE || f.kind !== TCHEM_DEVICE_BUFFER_KIND.ROP_FORWARD ||
          r.kind !== TCHEM_DEVICE_BUFFER_KIND.ROP_REVERSE || s.rows !== f.rows || s.rows !== r.rows) {
        throw new RangeError("rateOfProgress requires matching STATE, ROP_FORWARD and ROP_REVERSE batch buffers");
      }
      addon.deviceRateOfProgress(id, s.handle, f.handle, r.handle);
    },
    synchronize(): void { requireCuda(); addon.deviceSynchronize(id); },
    transferTelemetry() {
      requireCuda();
      const result = addon.transferTelemetry(id);
      if (result.version !== 1) throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "unsupported native transfer telemetry version");
      return Object.freeze({ ...result, version: 1 as const });
    },
    executionTelemetry() {
      requireCuda();
      const result = addon.executionTelemetry(id);
      if (result.version !== 1) throw new CapabilityError("CHEM_DEVICE_BUFFER_ABI", "unsupported native execution telemetry version");
      return Object.freeze({ ...result, version: 1 as const });
    },
  });

  return Object.freeze({
    backend: options.backend,
    id,
    version: addon.version(),
    capabilities,
    deviceBuffers,
    dispose(): void {
      if (!active) return;
      active = false;
      let failure: unknown;
      if (options.backend === "native-cuda") {
        for (const buffer of [...buffers]) {
          try { addon.deviceBufferRelease(id, buffer); } catch (error) { failure ??= error; }
          buffers.delete(buffer);
        }
      }
      try { addon.destroyModel(id); } catch (error) { failure ??= error; }
      try { addon.finalize(); } catch (error) { failure ??= error; }
      if (failure) throw failure;
    },
  });
}

/** Create TChem's upstream SimpleSurface solver on a native CPU model. Gas
 * production and surface production rates are returned together, preserving
 * TChem's gas/surface coupling. Coverages are ordered as TChem reports them. */
export async function createNativeTChemSurface(options: NativeTChemSurfaceOptions): Promise<NativeTChemSurfaceHandle> {
  const backend = options.backend ?? "native-cpu";
  if (!options.gasChemFile || !options.gasThermFile || !options.surfaceChemFile || !options.surfaceThermFile) {
    throw new TypeError("gas and surface Chemkin mechanism/thermo files are required");
  }
  const addon = await loadNativeTChemAddon(backend);
  if (!addon.createSurfaceModel || !addon.surfaceCapabilities || !addon.surfaceRates || !addon.surfaceAdvance) {
    throw new CapabilityError("TCHEM_SURFACE", "the loaded native addon does not include the CPU TChem SimpleSurface route");
  }
  addon.initialize();
  let id: number;
  try {
    id = addon.createSurfaceModel(options.gasChemFile, options.gasThermFile, options.surfaceChemFile, options.surfaceThermFile);
  } catch (error) {
    addon.finalize();
    throw error;
  }
  let rawCapabilities: ReturnType<NonNullable<NativeChemistryAddon["surfaceCapabilities"]>>;
  try {
    rawCapabilities = addon.surfaceCapabilities!(id);
  } catch (error) {
    addon.destroyModel(id);
    addon.finalize();
    throw error;
  }
  if (rawCapabilities.version !== 1) {
    addon.destroyModel(id);
    addon.finalize();
    throw new CapabilityError("TCHEM_SURFACE", `unsupported TChem surface capability version ${rawCapabilities.version}`);
  }
  const capabilities = Object.freeze({ ...rawCapabilities, version: 1 as const });
  let active = true;
  const checkInputs = (gasState: Float64Array, coverages: Float64Array, batch: number) => {
    assertModelActive(active);
    positiveInt(batch, "batch");
    typedArray(gasState, "gasState");
    typedArray(coverages, "coverages");
    if (gasState.length !== batch * capabilities.gasStateStride || coverages.length !== batch * capabilities.surfaceSpecies) {
      throw new RangeError("gasState or coverages length does not match the model batch shape");
    }
    checkCoverageSum(coverages, capabilities.surfaceSpecies, batch);
  };
  return Object.freeze({
    backend,
    id,
    capabilities,
    rates(gasState: Float64Array, coverages: Float64Array, batch = 1): NativeTChemSurfaceRates {
      checkInputs(gasState, coverages, batch);
      const rates = addon.surfaceRates!(id, batch, gasState, coverages);
      return Object.freeze({ ...rates, coverages: new Float64Array(coverages) });
    },
    advance(gasState: Float64Array, coverages: Float64Array, step: {
      endTime: number; initialStep: number; absoluteTolerance: number; relativeTolerance: number;
    }, batch = 1): NativeTChemSurfaceAdvance {
      checkInputs(gasState, coverages, batch);
      for (const [name, value] of Object.entries(step)) {
        if (!(Number.isFinite(value) && value > 0)) throw new RangeError(`${name} must be positive and finite`);
      }
      const result = addon.surfaceAdvance!(id, batch, gasState, coverages,
        step.endTime, step.initialStep, step.absoluteTolerance, step.relativeTolerance);
      return Object.freeze({ coverages: result.surfaceState, timeReached: result.timeReached, stepReached: result.stepReached });
    },
    dispose(): void {
      if (!active) return;
      active = false;
      let failure: unknown;
      try { addon.destroyModel(id); } catch (error) { failure = error; }
      try { addon.finalize(); } catch (error) { failure ??= error; }
      if (failure) throw failure;
    },
  });
}
