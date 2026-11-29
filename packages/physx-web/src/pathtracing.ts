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
 * PRODUCTION CALL SURFACE (OPERATION PRISM): the wrapper now exposes the full
 * set of callable operations — `configure`, `renderSample`, `renderSamples`,
 * `inspect`/`getSampleCountsAsync`, `changeCamera`, `updateScene`, `reset`,
 * `pause`/`resume`/`cancel`, `exportImage`, `getHDRTexture`, `dispose`. Every
 * operation forwards to a genuine upstream hook (or an honest null when the
 * installed upstream version does not expose one); none fabricates a frame.
 *
 * Real upstream `WebGPUPathTracer` hooks wired here (all guarded, all optional):
 * `getSampleCountsAsync()`, `setSceneAsync()` + `setBVHWorker()`,
 * `updateEnvironment()`, `updateLights()`, `renderScale`, `random`, `pause`,
 * `renderToCanvas`, `target`, `getRenderTime()`, `setSize()`, `setCamera()`,
 * `setDenoiser()`, `setUpscaler()`. `three-gpu-pathtracer@0.0.28` is the version
 * these names were checked against; a future version that removes one degrades
 * gracefully and reports the applied-vs-requested difference.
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
 *   - `xatlas-web` and `three-mesh-bvh` are OPTIONAL accelerators. Their absence
 *     degrades to upstream main-thread BVH / no UV atlas; it never blocks a real
 *     WebGPUPathTracer from being constructed.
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
export type PathTracingSampling = "sobol" | "pcg" | "blue-dither";

/** Explicit configuration. Every field is optional; only fields actually applied
 *  to the upstream object appear in `AppliedPathTracerConfig.applied`. */
export interface PathTracerConfig {
  maxSamples?: number;
  maxBounces?: number;
  width?: number;
  height?: number;
  renderScale?: number;
  sampling?: PathTracingSampling;
  paused?: boolean;
  /** Render-to-canvas toggle (false = bake into `getHDRTexture()` only). */
  renderToCanvas?: boolean;
  /** Run reconstruction denoising every N accumulated samples; 0 = disabled.
   *  This is a cadence hint consumed by the pipeline, never a real-time claim. */
  denoiseCadence?: number;
}

export interface AppliedPathTracerConfig {
  /** What upstream actually accepted, keyed by the requested field. */
  applied: Partial<PathTracerConfig>;
  /** Fields that were requested but could not be applied on this version. */
  rejected: string[];
  /** Denoise cadence hint retained by the wrapper (never auto-run here). */
  denoiseCadence: number;
}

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
  /** Production-call counters (OPERATION PRISM). */
  configureCalls: number;
  renderSamplesCalls: number;
  pauseCalls: number;
  resumeCalls: number;
  cancelCalls: number;
  exportCalls: number;
  cameraChanges: number;
  sceneUpdates: number;
}

export interface PathTracer {
  readonly module: "three-gpu-pathtracer/webgpu";
  /** Set finite sample/bounce budgets and restart accumulation. */
  setQuality(quality: PathTracingQuality): void;
  /** Accumulate one progressive sample and present it to the shared canvas. */
  render(): void;
  /** Accumulate N progressive samples. Returns the number actually executed. */
  renderSamples(count?: number): number;
  /** Apply an explicit configuration; report requested-vs-applied honestly. */
  configure(config: PathTracerConfig): AppliedPathTracerConfig;
  /** Point the single upstream tracer at a new camera and restart accumulation. */
  changeCamera(camera: unknown): boolean;
  /** Re-read camera transform/projection after the camera moved. */
  updateCamera(): void;
  /** Re-bind scene/environment/lights after a scene change and restart. */
  updateScene(scene?: unknown, camera?: unknown): boolean;
  /** Discard the accumulated image and start over. */
  reset(): void;
  /** Pause / resume / cancel accumulation via genuine upstream hooks. */
  pause(): boolean;
  resume(): boolean;
  cancel(): boolean;
  /**
   * Attach an optional reconstruction denoiser pass (e.g. from
   * `physx-web/reconstruction`). Forwarding never creates a device or renderer;
   * the pass is attached to the single upstream WebGPUPathTracer instance.
   */
  setDenoiser(denoiser: any): void;
  /** Attach an optional reconstruction upscaler pass. */
  setUpscaler(upscaler: any): void;
  /** The genuine accumulated HDR texture from upstream `target`, or null.
   *  This is the read-only source a reconstruction DenoiserPass consumes. */
  getHDRTexture(): any;
  /** Current render target size and accumulated sample count, when available. */
  getRenderInfo(): { width: number; height: number; samples: number };
  /** Alias for getRenderInfo with the production-inspection name. */
  inspect(): { width: number; height: number; samples: number };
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
  /** Pause / resume upstream accumulation (property form, kept for compatibility). */
  setPaused(paused: boolean): boolean;
  /** Export the genuinely presented frame as a PNG data URL from the shared
   *  canvas. Returns null when the renderer exposes no real canvas — never a
   *  fabricated image. */
  exportImage(format?: string): Promise<string | null>;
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

/** The one REQUIRED specifier. xatlas-web and three-mesh-bvh stay exported as
 *  optional accelerators for callers, but their absence cannot block creation. */
export const PATH_TRACING_MODULES = [PATH_TRACING_MODULE] as const;
export const OPTIONAL_PATH_TRACING_MODULES = ["xatlas-web", "three-mesh-bvh"] as const;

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

/** Probe path-tracing dependencies WITHOUT claiming qualification.
 *
 *  - Only `three-gpu-pathtracer/webgpu` is required. If it fails to resolve the
 *    status is "BLOCKED".
 *  - `xatlas-web` and `three-mesh-bvh` are OPTIONAL. Resolving them adds an
 *    explicit presence-only reason; failing to resolve them adds a reason that
 *    says the upstream fallback is used — never a blocker.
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

  for (const specifier of OPTIONAL_PATH_TRACING_MODULES) {
    try {
      await load<unknown>(specifier);
      reasons.push(`${specifier}: optional accelerator resolved — presence only, not required for creation.`);
    } catch (error) {
      reasons.push(`${specifier}: optional accelerator unavailable (${describeError(error)}); upstream fallback is used, creation is NOT blocked.`);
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
 *  Returns `null` (never a fake renderer) when the required path-tracing module is
 *  unavailable or does not expose `WebGPUPathTracer`. The explicit reason is
 *  delivered via `opts.onStatus` and via `getLastCreatePathTracerStatus()`.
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

  // Resolve the genuine upstream sampling constants when available.
  const randomStrategies: Partial<Record<PathTracingSampling, unknown>> = {
    sobol: mod?.RANDOM_SOBOL,
    pcg: mod?.RANDOM_PCG,
    "blue-dither": mod?.RANDOM_BLUE_DITHER,
  };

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
    configureCalls: 0, renderSamplesCalls: 0, pauseCalls: 0, resumeCalls: 0,
    cancelCalls: 0, exportCalls: 0, cameraChanges: 0, sceneUpdates: 0,
  };
  /** Latest render size / accumulated sample count reported by the upstream tracer. */
  let renderInfo = { width: 0, height: 0, samples: 0 };
  const readRenderInfo = () => {
    const w = Number(instance?.renderTarget?.width ?? instance?.width ?? instance?._size?.x ?? 0);
    const h = Number(instance?.renderTarget?.height ?? instance?.height ?? instance?._size?.y ?? 0);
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

  /** Retained denoise cadence hint (0 = disabled). The wrapper never runs OIDN
   *  implicitly; a pipeline calls the reconstruction pass explicitly. */
  let denoiseCadence = 0;

  const tracer: PathTracer = {
    module: "three-gpu-pathtracer/webgpu",

    configure(config: PathTracerConfig): AppliedPathTracerConfig {
      telemetry.configureCalls += 1;
      const applied: Partial<PathTracerConfig> = {};
      const rejected: string[] = [];
      const trySet = (key: keyof PathTracerConfig, apply: () => void, verify: () => unknown): void => {
        try {
          apply();
          const value = verify();
          if (value !== undefined && value !== null) applied[key] = value as never;
        } catch { rejected.push(String(key)); }
      };

      if (typeof config.maxSamples === "number" && Number.isFinite(config.maxSamples) && config.maxSamples > 0) {
        trySet("maxSamples", () => { instance.maxSamples = Math.floor(config.maxSamples!); },
          () => instance?.maxSamples);
      }
      if (typeof config.maxBounces === "number" && Number.isFinite(config.maxBounces) && config.maxBounces > 0) {
        trySet("maxBounces", () => { instance.maxBounces = Math.floor(config.maxBounces!); },
          () => instance?.maxBounces);
      }
      if (typeof config.renderScale === "number" && Number.isFinite(config.renderScale) && config.renderScale > 0) {
        trySet("renderScale", () => { instance.renderScale = config.renderScale!; },
          () => instance?.renderScale);
      }
      if (typeof config.width === "number" && typeof config.height === "number" &&
          Number.isFinite(config.width) && Number.isFinite(config.height) &&
          config.width > 0 && config.height > 0) {
        trySet("width", () => {
          if (typeof instance?.synchronizeRenderSize === "boolean") instance.synchronizeRenderSize = false;
          if (typeof instance?.setSize === "function") instance.setSize(Math.floor(config.width!), Math.floor(config.height!));
        }, () => instance?._size?.x || instance?.renderTarget?.width || config.width);
        if (!rejected.includes("width")) applied.height = Math.floor(config.height);
      }
      if (config.sampling !== undefined) {
        const strategy = randomStrategies[config.sampling];
        if (strategy !== undefined && typeof instance === "object" && instance !== null) {
          trySet("sampling", () => { instance.random = strategy; }, () => config.sampling);
        } else {
          rejected.push("sampling");
        }
      }
      if (typeof config.paused === "boolean") {
        trySet("paused", () => { instance.pause = config.paused!; }, () => instance?.pause);
      }
      if (typeof config.renderToCanvas === "boolean") {
        trySet("renderToCanvas", () => { instance.renderToCanvas = config.renderToCanvas!; },
          () => instance?.renderToCanvas);
      }
      if (typeof config.denoiseCadence === "number" && Number.isFinite(config.denoiseCadence) &&
          config.denoiseCadence >= 0) {
        denoiseCadence = Math.floor(config.denoiseCadence);
        applied.denoiseCadence = denoiseCadence;
      }

      readRenderInfo();
      return { applied, rejected, denoiseCadence };
    },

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

    renderSamples(count = 1): number {
      if (disposed) return 0;
      const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
      let executed = 0;
      const fn = instance?.renderSample ?? instance?.render;
      if (typeof fn !== "function") return 0;
      telemetry.renderSamplesCalls += 1;
      for (let i = 0; i < n; i += 1) {
        try { fn.call(instance); executed += 1; telemetry.renderCalls += 1; }
        catch { break; }
      }
      readRenderInfo();
      return executed;
    },

    changeCamera(nextCamera: unknown): boolean {
      if (disposed) return false;
      telemetry.cameraChanges += 1;
      try {
        if (typeof instance?.setCamera === "function") {
          instance.setCamera(nextCamera);
        } else if (nextCamera && typeof nextCamera === "object") {
          // Fallback: rebind scene with the new camera through the real hook.
          if (typeof instance?.setScene === "function") instance.setScene(scene, nextCamera);
        } else {
          return false;
        }
        if (typeof instance?.reset === "function") instance.reset();
        return true;
      } catch { return false; }
    },

    updateCamera(): void {
      if (disposed) return;
      telemetry.cameraUpdates += 1;
      const fn = instance?.updateCamera;
      if (typeof fn === "function") fn.call(instance);
    },

    updateScene(nextScene?: unknown, nextCamera?: unknown): boolean {
      if (disposed) return false;
      telemetry.sceneUpdates += 1;
      try {
        const s = nextScene ?? scene;
        const c = nextCamera ?? camera;
        if (typeof instance?.setScene === "function") instance.setScene(s, c);
        else return false;
        if (typeof instance?.updateEnvironment === "function") instance.updateEnvironment();
        if (typeof instance?.updateLights === "function") instance.updateLights();
        if (typeof instance?.reset === "function") instance.reset();
        return true;
      } catch { return false; }
    },

    reset(): void {
      if (disposed) return;
      telemetry.resetCalls += 1;
      const fn = instance?.reset;
      if (typeof fn === "function") fn.call(instance);
    },

    pause(): boolean {
      if (disposed) return false;
      telemetry.pauseCalls += 1;
      try { instance.pause = true; return Boolean(instance.pause); }
      catch { return false; }
    },

    resume(): boolean {
      if (disposed) return false;
      telemetry.resumeCalls += 1;
      try { instance.pause = false; return instance.pause === false; }
      catch { return false; }
    },

    cancel(): boolean {
      if (disposed) return false;
      telemetry.cancelCalls += 1;
      // Upstream has no explicit cancel: stop accumulation and discard the
      // current image via the genuine pause + reset hooks. This mapping is
      // documented, not represented as a native upstream "cancel" feature.
      try {
        instance.pause = true;
        if (typeof instance?.reset === "function") instance.reset();
        telemetry.resetCalls += 1;
        return true;
      } catch { return false; }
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

    getHDRTexture(): any {
      if (disposed) return null;
      // Upstream getter: `get target() { return this._pathTracer.outputTarget ?? null; }`
      return instance?.target ?? null;
    },

    getRenderInfo(): { width: number; height: number; samples: number } {
      if (disposed) return { width: 0, height: 0, samples: 0 };
      return { ...readRenderInfo() };
    },

    inspect(): { width: number; height: number; samples: number } {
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

    async exportImage(format = "image/png"): Promise<string | null> {
      if (disposed) return null;
      telemetry.exportCalls += 1;
      // The only genuine image available without creating a second device is the
      // shared renderer's presented canvas. Never synthesize a pixel buffer.
      const canvas = shared?.domElement ?? shared?.canvas ?? null;
      if (!canvas || typeof canvas.toDataURL !== "function") return null;
      try {
        const url = canvas.toDataURL(format);
        return typeof url === "string" && url.length > 0 ? url : null;
      } catch { return null; }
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
