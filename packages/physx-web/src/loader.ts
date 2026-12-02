/** Lazy module loading for the unified SDK.
 *
 * Heavy vendor modules (WebGPU backend, render interop, WASM glue, chemistry,
 * advanced subsystems) are never imported statically from the public entries.
 * That keeps the SIMPLE entry tiny, makes tree-shaking effective, and ensures
 * browser-only consumers do not evaluate Node-only code (notably the advanced
 * chemistry Cantera bridge).
 *
 * Specifiers are runtime strings resolved relative to the compiled dist/ file;
 * build.mjs copies the vendor tree verbatim to dist/vendor/ so the relative
 * import graph stays byte-compatible with the upstream repository layout.
 */

import type { WasmModuleLike } from "./types.js";

const cache = new Map<string, Promise<unknown>>();

/** Dynamically import a vendored module by its dist-relative specifier. */
export async function loadModule<T>(specifier: string): Promise<T> {
  let pending = cache.get(specifier);
  if (!pending) {
    pending = import(/* @vite-ignore */ specifier);
    cache.set(specifier, pending);
  }
  try {
    return (await pending) as T;
  } catch (error) {
    cache.delete(specifier);
    throw error;
  }
}

export const VENDOR = {
  webgpuBackend: "./vendor/platform/web/webgpu_backend.js",
  renderInterop: "./vendor/platform/web/m27_render_interop.js",
  wasmGlue: "./vendor/wasm/physx-web.js",
  wasmVariants: {
    scalar: "./vendor/wasm/physx-web.js",
    simd128: "./vendor/wasm/variants/simd128/physx-web.js",
    threaded: "./vendor/wasm/variants/threaded/physx-web.js",
    "simd128-threaded": "./vendor/wasm/variants/simd128-threaded/physx-web.js",
  },
  chemistry: "./vendor/platform/web/pxw_chemistry.js",
  recorder: "./vendor/platform/web/m26_recorder.js",
  kernelEngine: "./vendor/platform/web/m28_kernel_engine.js",
  wgslStructural: "./vendor/platform/web/m28_wgsl_structural.js",
  streamingWorld: "./vendor/platform/web/m29_streaming_world.js",
  networkProvider: "./vendor/platform/web/m29_network_provider.js",
  femPartition: "./vendor/platform/web/m29_fem_partition.js",
  sparseFluid: "./vendor/platform/web/m30_sparse_fluid.js",
  fluidEngine: "./vendor/platform/web/m30_fluid_engine.js",
  numericsReference: "./vendor/platform/web/m30_numerics_ref.js",
  broadphaseReference: "./vendor/platform/web/broadphase_reference.js",
} as const;

/** Minimal declared shape of the WebGPU backend module used by core code. */
export interface WebGPUBackendModule {
  requestWebGPUBackend(options?: {
    powerPreference?: string;
    forceFallbackAdapter?: boolean;
    [key: string]: unknown;
  }): Promise<WebGPUBackendReportLike>;
}

export interface WebGPUBackendReportLike {
  backend: "webgpu";
  available: boolean;
  unavailableReason?: string;
  gpuDevice?: object;
  device?: object;
  physicsFeatures?: readonly string[];
  computeFeatures?: readonly string[];
  supportsWebgpuBroadphase?: boolean;
  supportsWebgpuRenderInterop?: boolean;
  limits?: Readonly<Record<string, number>>;
  [key: string]: unknown;
}

/** Minimal declared shape of the M27 render-interop module used by core code. */
export interface RenderInteropModule {
  initializeWebGPUDevice(options?: Record<string, unknown>): Promise<object>;
  createPhysicsScene(options?: Record<string, unknown>): Promise<WebGPUSceneLike>;
  attachSceneToDevice(scene: object, device: object): object;
  getDeviceBackend(device: object): unknown;
  getDeviceOwnership(device: object): unknown;
  createRenderer(options?: Record<string, unknown>): object;
  createRenderInterop(options?: Record<string, unknown>): object;
}

/** Minimal declared shape of a real M24/M27 WebGPU scene. */
export interface WebGPUSceneLike {
  readonly frame: number;
  readonly time: number;
  readonly timestep: number;
  readonly sceneGeneration: number;
  simulate(dtOverride?: number, inputs?: unknown[]): Promise<{ frame: number; time: number }>;
  createCheckpoint(): Promise<WebGPUCheckpointLike>;
  restoreCheckpoint(cp: WebGPUCheckpointLike): Promise<unknown>;
  releaseCheckpoint(cp: WebGPUCheckpointLike): unknown;
  createBody(desc?: Record<string, unknown>): Promise<{ id: number; generation: number }>;
  destroyBody(handle: { id: number; generation: number }): Promise<unknown>;
  attachQueryShape(desc?: Record<string, unknown>): { id: number };
  removeQueryShape(handle: { id: number }): { removed: boolean };
  raycast(descriptor: Record<string, unknown>): Promise<WebGPUQueryLike>;
  raycastBatch(descriptors: Record<string, unknown>[]): Promise<WebGPUQueryLike>;
  getState(): Promise<WebGPUStateLike>;
  getBodyIdentities(): Array<{ id: number; generation: number; slot: number }>;
  destroy(): Promise<unknown>;
  [key: string]: unknown;
}

export interface WebGPUCheckpointLike {
  __m24Checkpoint: true;
  bytes: Uint8Array;
  frame: number;
  time: number;
  released: boolean;
  owner: object;
}

export interface WebGPUQueryLike {
  hits: Array<{
    actorId: number;
    shapeId: number;
    distance: number;
    position: number[];
    normal: number[];
    hasPosition?: boolean;
    hasNormal?: boolean;
    hitType?: number;
    [key: string]: unknown;
  }>;
  telemetry?: {
    operation: string;
    gpuExecutionMs: number | null;
    gpuTimingSupported: boolean;
    gpuTimingReason: string | null;
    gpuCompletionLatencyMs: number;
    gpuOwnedBufferBytes: number;
    gpuBufferCount: number;
    gpuUploadBytes: number;
    gpuReadbackBytes: number;
  };
  [key: string]: unknown;
}

export interface WebGPUStateLike {
  frame: number;
  time: number;
  bodies: Array<{
    posX: number; posY: number; posZ: number;
    rotX: number; rotY: number; rotZ: number; rotW: number;
    linVelX: number; linVelY: number; linVelZ: number;
    angVelX: number; angVelY: number; angVelZ: number;
    [key: string]: number;
  }>;
  [key: string]: unknown;
}

/** Minimal declared shape of the WASM glue module (default export factory). */
export interface WasmGlueModule {
  default(moduleArg?: Record<string, unknown>): Promise<WasmModuleLike>;
}
