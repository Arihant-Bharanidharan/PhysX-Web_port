/** `physx-web/pathtracing` — OPTIONAL, EXPERIMENTAL three-gpu-pathtracer control.
 *
 * This module is a lazy ESM entry. Importing it does NOT import Three.js,
 * three-gpu-pathtracer, xatlas-web or three-mesh-bvh; every third-party module is
 * fetched on demand through `loadModule` (or an injected `load` for tests).
 *
 * There is exactly ONE path-tracing implementation used here: the upstream
 * `WebGPUPathTracer` exported by `three-gpu-pathtracer/webgpu`. It is wrapped
 * around the SINGLE WebGPURenderer owned by M27 render-interop (the one behind
 * the Lane-A RendererHandle). No second renderer, scene, resource manager or
 * GPUDevice is created. Rendering is driven by `renderSample()` once per frame,
 * accumulating into the canvas until `maxSamples` is reached; camera motion is
 * signalled with `updateCamera()` and accumulation is restarted with `reset()`.
 *
 * Real upstream `WebGPUPathTracer` hooks wired here (all guarded, all optional):
 * `getSampleCountsAsync()`, `setSceneAsync()` + `setBVHWorker()`,
 * `updateEnvironment()`, `updateLights()`, `renderScale`, `pause`,
 * `getRenderTime()`, `setSize()`. Each forwards to the installed upstream
 * version and returns null/false when absent; none of them upgrades the status
 * below. `three-gpu-pathtracer@0.0.28` is the version these names were checked
 * against; a future version that removes one degrades gracefully.
 *
 * HONESTY CONTRACT (frozen M31.1 contract §6, capsule invariant):
 *   - Import success is NOT capability success. An import probe can only say a
 *     module resolved; it can never qualify WebGPU path tracing. Consequently
 *     `getPathTracingStatus()` NEVER reports a completed render — only a real
 *     browser gate that executes and measures a path-traced frame can do that.
 *     This module never emits a fabricated PASS.
 *   - Missing / incompatible dependencies return an explicit status or null,
 *     never a fabricated renderer or a fake image.
 *   - One shared GPUDevice is owned by M27 render-interop; this module never
 *     creates a device, scene, renderer or resource manager of its own. The
 *     `renderer` passed to `createPathTracer` is the Lane-A RendererHandle.
 */

import { loadModule } from "./loader.js";

export type PathTracingStatusValue = "EXPERIMENTAL" | "BLOCKED" | "VERIFIED";

export interface PathTracingStatus {
  status: PathTracingStatusValue;
  blockers: string[];
  reasons: string[];
}

/** Dependency injection shape shared by every async factory in this module. */
export interface ModuleDeps {
  load?: <T>(specifier: string) => Promise<T>;
}

export type PathTracingQuality = "low" | "medium" | "high" | "ultra";

export interface PathTracerTelemetry {
  renderCalls: number;
  qualityChanges: number;
  resetCalls: number;
  cameraUpdates: number;
  disposeCalls: number;
  /** Hooks forwarded to the upstream path tracer by reconstruction. */
  denoiserAttachments: number;
  upscalerAttachments: number;
  /** Domain-level resets explicitly reported by the host (camera cut, seek, ...). */
  reconstructionResets: number;
  denoiseRequests: number;
  upscaleRequests: number;
  /** Real upstream sample-count readbacks (getSampleCountsAsync). */
  sampleCountReads: number;
  /** Real upstream render-time reads (getRenderTime). */
  renderTimeReads: number;
}

export interface PathTracer {
  readonly module: "three-gpu-pathtracer/webgpu";
  /** Set finite sample/bounce budgets and restart accumulation. */
  setQuality(quality: PathTracingQuality): void;
  /** Accumulate one progressive sample and present it to the shared canvas. */
  render(): void;
  /** Re-read the camera transform/projection after the camera moved. */
  updateCamera(): void;
  /** Discard the accumulated image and start over. */
  reset(): void;
  /**
   * Attach an optional reconstruction denoiser pass (e.g. from
   * `physx-web/reconstruction`). Forwarding never creates a device or renderer;
   * the pass is attached to the single upstream WebGPUPathTracer instance.
   */
  setDenoiser(denoiser: any): void;
  /** Attach an optional reconstruction upscaler pass. */
  setUpscaler(upscaler: any): void;
  /** Current render target size and accumulated sample count, when available. */
  getRenderInfo(): { width: number; height: number; samples: number };
  /** Real upstream GPU sample-count readback. Returns null when the installed
   *  upstream version does not expose it; never fabricates convergence numbers. */
  getSampleCountsAsync(): Promise<{ min: number; max: number; avg: number; samplesPerSecond: number } | null>;
  /** Register a real upstream BVH worker constructor (e.g. GenerateMeshBVHWorker
   *  from three-mesh-bvh). Required before setSceneAsync; caller owns the worker. */
  setBVHWorker(workerConstructor: unknown): boolean;
  /** Real upstream async scene/BVH setup. Requires a registered BVH worker;
   *  upstream errors are propagated, never swallowed into a fake success. */
  setSceneAsync(scene: unknown, camera: unknown): Promise<boolean>;
  /** Re-read the upstream scene environment / lights after a scene change. */
  updateEnvironment(): void;
  updateLights(): void;
  /** Upstream render scale (1 = native). Visual quality only; never physics. */
  setRenderScale(scale: number): number;
  /** Pause / resume upstream accumulation. */
  setPaused(paused: boolean): boolean;
  /** Milliseconds since the last upstream reset, or null when unavailable. */
  getRenderTime(): number | null;
  /** Resize the single shared path-trace target through upstream setSize(). */
  setSize(width: number, height: number): void;
  /** Report a domain-level reconstruction history reset (camera cut, seek, edit). */
  noteReconstructionReset(reason: string): void;
  dispose(): void;
  getStatus(): PathTracingStatus;
  /** Counts work done by this wrapper. No GPU readback is performed here. */
  getTransferTelemetry(): Readonly<PathTracerTelemetry>;
  /** Always empty: no direct-GPU-buffer path has been proven for this wrapper. */
  getZeroCopyPaths(): readonly string[];
}

/** Typed failure for an unavailable / incompatible optional module. */
export class OptionalModuleUnavailableError extends Error {
  readonly code = "OPTIONAL_MODULE_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional module "${module}" is unavailable: ${reason}`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

/** The single upstream implementation used by this wrapper. */
export const PATH_TRACING_MODULE = "three-gpu-pathtracer/webgpu" as const;

/** Modules whose resolution is probed. Resolution != qualification. */
export const PATH_TRACING_MODULES = [PATH_TRACING_MODULE, "xatlas-web", "three-mesh-bvh"] as const;

const QUALITY_PROFILES: Readonly<Record<PathTracingQuality, { samples: number; bounces: number }>> = {
  low: { samples: 8, bounces: 2 },
  medium: { samples: 16, bounces: 3 },
  high: { samples: 32, bounces: 4 },
  ultra: { samples: 64, bounces: 6 },
};

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return `${error.name}: ${error.message}`;
  return String(error);
}

/** Most recent status observed by `createPathTracer`, including the null path.
 *  This is how an unavailable path tracer reports an explicit reason even though
 *  the factory returns `null` (the wrapper object does not exist to be asked). */
let lastCreateStatus: PathTracingStatus | null = null;
export function getLastCreatePathTracerStatus(): PathTracingStatus | null {
  return lastCreateStatus;
}

function withStatus(status: PathTracingStatus, opts: PathTracerOptions): PathTracingStatus {
  lastCreateStatus = status;
  if (typeof opts.onStatus === "function") opts.onStatus(status);
  return status;
}

/** Probe optional path-tracing dependencies WITHOUT claiming qualification.
 *
 *  - Every module that resolves adds a reason that explicitly says the result
 *    is import-presence only, never proof of a working WebGPU path tracer.
 *  - Any module that fails to resolve becomes a blocker and the status is
 *    "BLOCKED".
 *  - The status is "EXPERIMENTAL" at best. A successful render is only ever
 *    observable through a real browser gate, never through this probe.
 */
export async function getPathTracingStatus(deps: ModuleDeps = {}): Promise<PathTracingStatus> {
  const load = deps.load ?? loadModule;
  const blockers: string[] = [];
  const reasons: string[] = [];

  for (const specifier of PATH_TRACING_MODULES) {
    try {
      await load<unknown>(specifier);
      reasons.push(`${specifier}: import resolved — presence only, NOT proof of WebGPU path-tracing capability.`);
    } catch (error) {
      blockers.push(`${specifier}: ${describeError(error)}`);
    }
  }

  reasons.push(
    "WebGPUPathTracer from three-gpu-pathtracer/webgpu is wired to the single shared WebGPURenderer, " +
    "but only a real-browser CDP gate that executes and measures a path-traced frame can qualify it.",
  );
  reasons.push("An import probe alone can never qualify a rendered frame; this function has no measurement path.");

  const status: PathTracingStatusValue = blockers.length > 0 ? "BLOCKED" : "EXPERIMENTAL";
  return { status, blockers, reasons };
}

export interface PathTracerOptions {
  /** Initial quality profile; applied on construction. */
  quality?: PathTracingQuality;
  /** Receives the explicit status on both the success and the null (unavailable) path. */
  onStatus?: (status: PathTracingStatus) => void;
}

/** Unwrap the Lane-A RendererHandle to the single underlying WebGPURenderer. */
function underlyingRenderer(renderer: any): any {
  return renderer?.renderer ?? renderer;
}

/** Create an experimental WebGPU path-tracer wrapper around the Lane-A renderer.
 *
 *  Returns `null` (never a fake renderer) when the path-tracing deps are
 *  unavailable or the loaded module does not expose `WebGPUPathTracer`.
 *  The explicit reason is delivered via `opts.onStatus` and via
 *  `getLastCreatePathTracerStatus()`.
 *
 *  A successfully constructed wrapper still reports EXPERIMENTAL from
 *  `getStatus()`: construction and import are not browser qualification.
 */
export async function createPathTracer(
  renderer: any,
  opts: PathTracerOptions = {},
  deps: ModuleDeps = {},
): Promise<PathTracer | null> {
  const probe = await getPathTracingStatus(deps);
  if (probe.status === "BLOCKED") {
    probe.reasons.push("createPathTracer refused to construct: required optional module(s) unavailable.");
    withStatus(probe, opts);
    return null;
  }

  const load = deps.load ?? loadModule;
  let mod: any;
  try {
    mod = await load<any>(PATH_TRACING_MODULE);
  } catch (error) {
    const status: PathTracingStatus = {
      status: "BLOCKED",
      blockers: [`${PATH_TRACING_MODULE}: ${describeError(error)}`],
      reasons: ["Failed to load WebGPUPathTracer at construction time; no renderer was fabricated."],
    };
    withStatus(status, opts);
    return null;
  }

  const RendererCtor: unknown =
    mod?.WebGPUPathTracer ??
    mod?.default?.WebGPUPathTracer;
  if (typeof RendererCtor !== "function") {
    const status: PathTracingStatus = {
      status: "BLOCKED",
      blockers: [`${PATH_TRACING_MODULE}: no WebGPUPathTracer constructor export`],
      reasons: ["Loaded module did not expose WebGPUPathTracer; no renderer was fabricated."],
    };
    withStatus(status, opts);
    return null;
  }

  const shared = underlyingRenderer(renderer);
  let instance: any;
  try {
    instance = new (RendererCtor as new (r: any) => any)(shared);
  } catch (error) {
    const status: PathTracingStatus = {
      status: "BLOCKED",
      blockers: [`WebGPUPathTracer constructor: ${describeError(error)}`],
      reasons: ["WebGPUPathTracer construction threw; no renderer was fabricated."],
    };
    withStatus(status, opts);
    return null;
  }

  // Capture the scene/camera from the single RendererHandle and give them to
  // the one path tracer. Only a real RendererHandle supplies both.
  const scene = renderer?.scene;
  const camera = renderer?.camera;
  if (scene && camera && typeof instance?.setScene === "function") {
    try { instance.setScene(scene, camera); } catch { /* best effort */ }
  }

  // Record backend identity from the owner; never spin up a second device/renderer.
  const backend = renderer?.importPath ?? renderer?.backend ?? "unknown";
  const experimental: PathTracingStatus = {
    status: "EXPERIMENTAL",
    blockers: [],
    reasons: [
      "WebGPUPathTracer constructed on the single shared WebGPURenderer (backend: " + String(backend) + ").",
      "Construction / import is not a measured frame; only a real-browser gate with a readback can qualify output.",
    ],
  };
  withStatus(experimental, opts);

  let disposed = false;
  const telemetry: PathTracerTelemetry = {
    renderCalls: 0, qualityChanges: 0, resetCalls: 0, cameraUpdates: 0, disposeCalls: 0,
    denoiserAttachments: 0, upscalerAttachments: 0, reconstructionResets: 0,
    denoiseRequests: 0, upscaleRequests: 0, sampleCountReads: 0, renderTimeReads: 0,
  };
  /** Latest render size / accumulated sample count reported by the upstream tracer. */
  let renderInfo = { width: 0, height: 0, samples: 0 };
  const readRenderInfo = () => {
    const w = Number(instance?.renderTarget?.width ?? instance?.width ?? 0);
    const h = Number(instance?.renderTarget?.height ?? instance?.height ?? 0);
    const s = Number(instance?.sampleCount ?? instance?._sampleCount ?? 0);
    renderInfo = {
      width: Number.isFinite(w) ? w : 0,
      height: Number.isFinite(h) ? h : 0,
      samples: Number.isFinite(s) ? s : 0,
    };
    return renderInfo;
  };
  /** Mirror the upstream hook semantics without ever touching the shared device. */
  function attachPass(kind: "denoiser" | "upscaler", pass: any): void {
    if (disposed) return;
    if (kind === "denoiser") {
      // WebGPUPathTracer.setDenoiser() calls reset(), rebinds the 'progress'
      // listener, inits the pass on the shared renderer and restarts accumulation.
      try {
        if (typeof instance?.setDenoiser === "function") instance.setDenoiser(pass);
        else if (pass && typeof pass.init === "function") pass.init(shared);
      } catch { /* best effort; never fabricate a result */ }
      telemetry.denoiserAttachments += 1;
    } else {
      try {
        if (typeof instance?.setUpscaler === "function") instance.setUpscaler(pass);
        else if (pass && typeof pass.init === "function") void pass.init(shared);
      } catch { /* best effort */ }
      telemetry.upscalerAttachments += 1;
    }
  }

  function applyQuality(next: PathTracingQuality): void {
    const profile = QUALITY_PROFILES[next];
    // Advisory: set the real finite budgets on the upstream object. The setters
    // on WebGPUPathTracer reset accumulation for bounces; we reset explicitly so
    // both budgets take effect together. A missing hook never fabricates output.
    try { instance.maxSamples = profile.samples; } catch { /* optional in stubs */ }
    try { instance.maxBounces = profile.bounces; } catch { /* optional in stubs */ }
    if (typeof instance?.reset === "function") {
      try { instance.reset(); telemetry.resetCalls += 1; } catch { /* best effort */ }
    }
    telemetry.qualityChanges += 1;
  }

  const tracer: PathTracer = {
    module: "three-gpu-pathtracer/webgpu",
    setQuality(next: PathTracingQuality): void {
      if (!Object.prototype.hasOwnProperty.call(QUALITY_PROFILES, next)) {
        throw new Error(`Unknown path-tracing quality: ${String(next)}`);
      }
      applyQuality(next);
    },
    render(): void {
      if (disposed) return;
      telemetry.renderCalls += 1;
      const fn = instance?.renderSample ?? instance?.render;
      if (typeof fn === "function") fn.call(instance);
      readRenderInfo();
    },
    updateCamera(): void {
      if (disposed) return;
      telemetry.cameraUpdates += 1;
      const fn = instance?.updateCamera;
      if (typeof fn === "function") fn.call(instance);
    },
    reset(): void {
      if (disposed) return;
      telemetry.resetCalls += 1;
      const fn = instance?.reset;
      if (typeof fn === "function") fn.call(instance);
    },
    setDenoiser(denoiser: any): void {
      if (disposed) return;
      attachPass("denoiser", denoiser);
      telemetry.denoiseRequests += 1;
    },
    setUpscaler(upscaler: any): void {
      if (disposed) return;
      attachPass("upscaler", upscaler);
      telemetry.upscaleRequests += 1;
    },
    getRenderInfo(): { width: number; height: number; samples: number } {
      if (disposed) return { width: 0, height: 0, samples: 0 };
      return { ...readRenderInfo() };
    },
    async getSampleCountsAsync() {
      if (disposed || typeof instance?.getSampleCountsAsync !== "function") return null;
      try {
        telemetry.sampleCountReads += 1;
        const counts = await instance.getSampleCountsAsync();
        const read = {
          min: Number(counts?.min ?? 0), max: Number(counts?.max ?? 0),
          avg: Number(counts?.avg ?? 0), samplesPerSecond: Number(counts?.samplesPerSecond ?? 0),
        };
        return Object.fromEntries(
          Object.entries(read).map(([key, value]) => [key, Number.isFinite(value) ? value : 0]),
        ) as typeof read;
      } catch {
        // The GPU readback failed; never fall back to an invented sample count.
        return null;
      }
    },
    setBVHWorker(workerConstructor: unknown): boolean {
      if (disposed || typeof instance?.setBVHWorker !== "function") return false;
      try { instance.setBVHWorker(workerConstructor); return true; } catch { return false; }
    },
    async setSceneAsync(scene: unknown, camera: unknown): Promise<boolean> {
      if (disposed || typeof instance?.setSceneAsync !== "function") return false;
      try { await instance.setSceneAsync(scene, camera); return true; } catch (error) {
        // Propagate the real upstream failure (e.g. missing BVH worker) as a
        // typed error rather than reporting a fabricated successful scene setup.
        throw new OptionalModuleUnavailableError(
          PATH_TRACING_MODULE, `setSceneAsync failed: ${describeError(error)}`,
        );
      }
    },
    updateEnvironment(): void {
      if (disposed || typeof instance?.updateEnvironment !== "function") return;
      try { instance.updateEnvironment(); } catch { /* best effort */ }
    },
    updateLights(): void {
      if (disposed || typeof instance?.updateLights !== "function") return;
      try { instance.updateLights(); } catch { /* best effort */ }
    },
    setRenderScale(scale: number): number {
      if (disposed || !Number.isFinite(scale) || scale <= 0) return 1;
      try {
        instance.renderScale = scale;
        const applied = Number(instance.renderScale);
        return Number.isFinite(applied) ? applied : 1;
      } catch { return 1; }
    },
    setPaused(paused: boolean): boolean {
      if (disposed) return false;
      try {
        instance.pause = Boolean(paused);
        return Boolean(instance.pause);
      } catch { return false; }
    },
    getRenderTime(): number | null {
      if (disposed || typeof instance?.getRenderTime !== "function") return null;
      try {
        telemetry.renderTimeReads += 1;
        const ms = Number(instance.getRenderTime());
        return Number.isFinite(ms) ? ms : null;
      } catch { return null; }
    },
    setSize(width: number, height: number): void {
      if (disposed || typeof instance?.setSize !== "function") return;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
      try { instance.setSize(Math.floor(width), Math.floor(height)); } catch { /* best effort */ }
      readRenderInfo();
    },
    noteReconstructionReset(reason: string): void {
      if (disposed) return;
      telemetry.reconstructionResets += 1;
      // Report at status level only; never fabricate a VERIFIED status.
      void reason;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      telemetry.disposeCalls += 1;
      try {
        if (typeof instance?.dispose === "function") instance.dispose();
      } catch {
        /* dispose is best-effort; idempotence is guaranteed by `disposed` */
      }
    },
    getStatus(): PathTracingStatus {
      return { status: experimental.status, blockers: [...experimental.blockers], reasons: [...experimental.reasons] };
    },
    getTransferTelemetry(): Readonly<PathTracerTelemetry> {
      return { ...telemetry };
    },
    getZeroCopyPaths(): readonly string[] {
      return [];
    },
  };

  if (opts.quality !== undefined) applyQuality(opts.quality);
  return tracer;
}
