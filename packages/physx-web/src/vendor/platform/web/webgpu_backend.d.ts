/** Hand-authored declarations for webgpu_backend.js (verbatim vendor copy).
 *  GPU objects are structurally typed to avoid a mandatory @webgpu/types dep. */
export interface WebGPUAdapterSummary {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
  fallback: boolean;
}
export interface WebGPUBackendReport {
  backend: "webgpu";
  available: boolean;
  unavailableReason?: string;
  gpuDevice?: object;
  device?: object;
  adapterSummary?: WebGPUAdapterSummary;
  physicsFeatures: readonly string[];
  computeFeatures: readonly string[];
  supportsWebgpuBroadphase: boolean;
  supportsWebgpuRenderInterop: boolean;
  limits: Readonly<Record<string, number>>;
  [key: string]: unknown;
}
export interface WebGPUQueryHit {
  version: number;
  queryId: number;
  actorId: number;
  shapeId: number;
  gpuHitType: number;
  faceIndex: number;
  gpuValidity: number;
  distance: number;
  position: number[];
  normal: number[];
  status: number;
  validityFlags?: number;
  hasPosition?: boolean;
  hasNormal?: boolean;
  hitType?: number;
}
export interface WebGPUQueryResult {
  hits: WebGPUQueryHit[];
  requiredHitCount: number;
  writtenHitCount: number;
  hitOverflow: boolean;
  pairOverflow: boolean;
  candidates: number;
  unsupportedShapeCount: number;
  chunks: number;
  dispatches: number;
  stats: Readonly<Record<string, number>>;
  timings: Readonly<Record<string, number>>;
  telemetry?: Readonly<{
    operation: string;
    gpuExecutionMs: number | null;
    gpuTimingSupported: boolean;
    gpuTimingReason: string | null;
    gpuCompletionLatencyMs: number;
    gpuOwnedBufferBytes: number;
    gpuBufferCount: number;
    gpuUploadBytes: number;
    gpuReadbackBytes: number;
  }>;
}
export interface WebGPUSceneLike {
  readonly __m24Scene: true;
  readonly id: number;
  readonly frame: number;
  readonly time: number;
  readonly timestep: number;
  readonly sceneGeneration: number;
  readonly alive: boolean;
  readonly dead: boolean;
  readonly configHash: number;
  readonly gpuDevice: object;
  simulate(dtOverride?: number, inputs?: unknown[]): Promise<{ frame: number; time: number }>;
  step(dt?: number): Promise<{ frame: number; time: number }>;
  createCheckpoint(): Promise<WebGPUCheckpoint>;
  restoreCheckpoint(cp: WebGPUCheckpoint): Promise<unknown>;
  releaseCheckpoint(cp: WebGPUCheckpoint): unknown;
  rollbackToFrame(frame: number): Promise<unknown>;
  createBody(desc?: Record<string, unknown>): Promise<{ id: number; generation: number }>;
  destroyBody(handle: { id: number; generation: number }): Promise<unknown>;
  attachQueryShape(desc?: Record<string, unknown>): { id: number };
  removeQueryShape(handle: { id: number }): { removed: boolean };
  raycast(descriptor: Record<string, unknown>): Promise<WebGPUQueryResult>;
  raycastBatch(descriptors: Record<string, unknown>[]): Promise<WebGPUQueryResult>;
  sweep(descriptor: Record<string, unknown>): Promise<WebGPUQueryResult>;
  overlap(descriptor: Record<string, unknown>): Promise<WebGPUQueryResult>;
  getState(): Promise<{
    frame: number;
    time: number;
    sceneGeneration: number;
    timestep: number;
    bodies: Array<{
      posX: number; posY: number; posZ: number;
      rotX: number; rotY: number; rotZ: number; rotW: number;
      linVelX: number; linVelY: number; linVelZ: number;
      angVelX: number; angVelY: number; angVelZ: number;
      [key: string]: number;
    }>;
    particles: unknown[];
    joints: number;
    deformables: unknown[];
    queryShapes: number;
  }>;
  getBodyIdentities(): Array<{ id: number; generation: number; slot: number }>;
  getRenderInteropResources(): Record<string, unknown>;
  destroy(): Promise<unknown>;
  [key: string]: unknown;
}
export interface WebGPUCheckpoint {
  __m24Checkpoint: true;
  bytes: Uint8Array;
  frame: number;
  time: number;
  released: boolean;
  owner: WebGPUSceneLike;
}
export interface WebGPUBackendLike {
  readonly backend: "webgpu";
  readonly device: object;
  readonly gpuDevice: object;
  readonly supportsWebgpuRenderInterop: boolean;
  readonly supportsWebgpuBroadphase: boolean;
  createPhysicsScene(options?: Record<string, unknown>): Promise<WebGPUSceneLike>;
  [key: string]: unknown;
}
export declare function requestWebGPUBackend(
  options?: {
    powerPreference?: string;
    forceFallbackAdapter?: boolean;
    /** Additive per-device limits, clamped to what the adapter exposes. */
    requiredLimits?: Record<string, number>;
  },
): Promise<WebGPUBackendReport>;
