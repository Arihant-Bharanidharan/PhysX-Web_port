/** Hand-authored declarations for m27_render_interop.js (verbatim vendor copy). */
export interface DeviceInitOptions {
  device?: object;
  powerPreference?: string;
  forceFallbackAdapter?: boolean;
  /** Additive per-device limits forwarded to requestWebGPUBackend. */
  requiredLimits?: Record<string, number>;
  [key: string]: unknown;
}
export interface DeviceOwnership {
  token: string;
  sceneCount: number;
  rendererCount: number;
  [key: string]: unknown;
}
export interface RenderInteropOptions {
  device?: object;
  sceneOptions?: Record<string, unknown>;
  canvas?: object;
  physics?: object;
  renderer?: object;
  path?: "direct" | "copy";
  materials?: unknown;
  /** Opt in to timestamp-query render timing and queue completion telemetry. */
  gpuTelemetry?: boolean;
  [key: string]: unknown;
}
export interface RenderTelemetrySnapshot {
  backend: "webgpu";
  operation: "m27.render";
  gpuTimingSupported: boolean;
  gpuExecutionMs: number | null;
  gpuCompletionLatencyMs: number | null;
  gpuOwnedBufferBytes: number;
  gpuBufferCount: number;
  gpuUploadBytes: number;
  gpuReadbackBytes: number;
  reason: string | null;
}
export interface WebGPURenderInteropRenderer {
  readonly device: object;
  readonly ownedBufferBytes: number;
  getGpuTelemetry(): RenderTelemetrySnapshot;
  renderScene(interop: object, options?: {
    validation?: boolean; flush?: boolean; capturePixels?: boolean; gpuTelemetry?: boolean;
  }): Promise<{ telemetry: RenderTelemetrySnapshot; [key: string]: unknown }>;
  destroy(): { destroyed: boolean };
}
export declare function initializeWebGPUDevice(
  options?: DeviceInitOptions,
): Promise<object>;
export declare function getDeviceBackend(device: object): string;
export declare function getDeviceOwnership(device: object): DeviceOwnership | null;
export declare function createPhysicsScene(
  options?: RenderInteropOptions,
): Promise<object>;
export declare function attachSceneToDevice(scene: object, device: object): object;
export declare function createRenderer(options?: RenderInteropOptions): WebGPURenderInteropRenderer;
export declare function createRenderInterop(
  options?: RenderInteropOptions,
): object;
export declare const M27_FORMAT: Readonly<{
  api: string;
  version: number;
  paths: ReadonlyArray<string>;
  strideBytes: Readonly<Record<string, number>>;
}>;
export declare const M27_NORMALS_STRATEGY: Readonly<{
  method: string;
  derivedFromDeformedGpuPositions: boolean;
  recomputedEveryFrame: boolean;
  normalBufferTransportedSimToRender: boolean;
  derivativeStage: string;
}>;
export declare const M27_WGSL_SOURCES: Readonly<{
  vertex: Readonly<Record<string, string>>;
  fragment: Readonly<Record<string, string>>;
}>;
