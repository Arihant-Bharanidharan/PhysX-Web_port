/** `physx-web/reconstruction` — OPTIONAL, EXPERIMENTAL denoise / reconstruction entry.
 *
 * This is a lazy ESM entry. Importing it does NOT import Three.js, `denoiser`,
 * `@pmndrs/upscaler` or any native graphics SDK. Every third-party module is
 * fetched on demand through `loadModule` (or an injected `load` for tests).
 *
 * There is exactly ONE browser execution path in this module: real WebGPU
 * compute on the SINGLE GPUDevice owned by M27 render-interop, using
 *   - `denoiser` 2.1.0 (WGSL OIDN) for denoising, and
 *   - `@pmndrs/upscaler` 0.5.0 (FSR spatial / bilinear / temporal) for upscaling.
 * Native NVIDIA (DLSS SR/RR, NRD, OptiX via Streamline) and AMD (FSR SR, FSR Ray
 * Regeneration, FidelityFX Denoiser) are exposed ONLY as explicit interface
 * descriptors that FAIL CLOSED by default. This module never claims a browser
 * WebGPU run is DLSS, never trains a replacement denoiser, never re-invents FSR
 * and never assumes an AMD iGPU supports Ray Regeneration.
 *
 * HONESTY CONTRACT:
 *   - Status is EXPERIMENTAL at best. Only a real-browser gate with a GPU
 *     readback can qualify output; this module never emits VERIFIED.
 *   - No motion vectors are ever fabricated. Temporal reconstruction requires
 *     genuine depth + velocity + sub-pixel camera jitter or it throws an
 *     explicit `TemporalInputError`. There is no silent spatial-for-temporal
 *     substitution.
 *   - The shared GPUDevice is never destroyed. Only per-pass textures/pipelines
 *     are disposed. `getZeroCopyPaths()` is empty until a real gate proves one.
 */

import { loadModule } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

export interface ModuleDeps {
  load?: LoadFn;
  /** Opt in to a caller-supplied native adapter. Default: fail closed. */
  allowNative?: boolean;
  nativeAdapters?: readonly NativeAdapter[];
}

// ---------------------------------------------------------------------------
// Public vocabulary
// ---------------------------------------------------------------------------

export type ProviderKind = "browser-webgpu" | "nvidia" | "amd";
export type ProviderSelection = "auto" | ProviderKind;
export type QualityMode =
  | "native-aa" | "quality" | "balanced" | "performance" | "ultra-performance";
export type UpscalePath = "bilinear" | "spatial" | "temporal" | "guides";
export type DenoiseEffect = "oidn" | "ffx-shadow" | "ffx-reflection";
export type ResetReason =
  | "camera-cut" | "scene-edit" | "timeline-seek" | "resolution-change" | "manual";

export interface ProviderDescriptor {
  kind: ProviderKind;
  label: string;
  /** False for every native provider by default. */
  available: boolean;
  /** True when an unavailable provider throws instead of silently degrading. */
  failClosed: boolean;
  reason: string;
  capabilities: readonly string[];
}

export interface ReconstructionCapabilities {
  status: "EXPERIMENTAL" | "BLOCKED";
  browserWebGpu: boolean;
  browserReason: string;
  availableModules: readonly string[];
  blockers: readonly string[];
  nativeProviders: readonly ProviderDescriptor[];
  tzaUrl: string;
}

export interface ReconstructionBuffers {
  /** Linear HDR color (a GPUTexture). Always required. */
  color: unknown;
  width: number;
  height: number;
  /** Genuine depth texture (FloatType). Required for temporal. */
  depth?: unknown;
  /** Surface normals in view space. */
  normal?: unknown;
  albedo?: unknown;
  roughness?: unknown;
  /** Genuine per-pixel velocity from a jittered render. Required for temporal. */
  motionVectors?: unknown;
  /** Sub-pixel jitter in render pixels, each axis in [-0.5, 0.5]. */
  cameraJitter?: readonly [number, number];
  hitDistance?: unknown;
}

export interface BufferRequirements {
  temporal?: boolean;
  /** Albedo + normal guides (OIDN cleanAux). Never fabricated. */
  guides?: boolean;
}

export interface ReconstructionTelemetry {
  denoiseCalls: number;
  upscaleCalls: number;
  temporalCalls: number;
  resetCalls: number;
  resetsByReason: Readonly<Record<string, number>>;
  /** Bytes of GPU texture allocations made by this module (estimate). */
  gpuBytesEstimated: number;
  /** Texture copies/uploads recorded by the caller. */
  gpuCopies: number;
  /** Explicit readbacks recorded by the caller. */
  gpuReadbacks: number;
  lastDenoiseMs: number;
  lastUpscaleMs: number;
  totalDenoiseMs: number;
  totalUpscaleMs: number;
  /** Latest completed timestamp-query sample from @pmndrs/upscaler. This is
   * actual GPU execution time, not the CPU-side dispatch duration above. Null
   * means the provider has not produced a completed timing sample. */
  latestCompletedUpscaleGpuMs: number | null;
  latestCompletedUpscaleGpuPasses: Readonly<Record<string, number>> | null;
  /** Always empty until a real browser gate proves a direct-GPU-buffer path. */
  zeroCopyPaths: readonly string[];
}

export interface ReconstructionOptions {
  provider?: ProviderSelection;
  quality?: QualityMode;
  /** Per-effect disable. */
  denoise?: boolean;
  upscale?: boolean;
  denoiseEffect?: DenoiseEffect;
  denoiseQuality?: "fast" | "balanced" | "high";
  upscalePath?: UpscalePath;
  sharpness?: number;
  /** Advisory blend of the denoised result with the input; [0,1]. */
  denoiseStrength?: number;
  /** Rasterize albedo/normal guides (OIDN cleanAux models). */
  useAux?: boolean;
  tzaUrl?: string;
  allowNative?: boolean;
  nativeAdapters?: readonly NativeAdapter[];
  load?: LoadFn;
}

export interface NativeAdapter {
  kind: "nvidia" | "amd";
  label: string;
  available: boolean;
  reason: string;
}

export interface ReconstructionResult {
  texture: any;
  denoised: boolean;
  upscaled: boolean;
  path: UpscalePath;
  resetReason: ResetReason | null;
}

export interface Reconstruction {
  readonly module: string;
  readonly provider: ProviderDescriptor;
  readonly status: "EXPERIMENTAL" | "BLOCKED";
  readonly denoiserPass: DenoiserPass;
  readonly upscalerPass: UpscalerPass;
  setQuality(quality: QualityMode): void;
  setEnabled(effect: "denoise" | "upscale", enabled: boolean): void;
  setUpscalePath(path: UpscalePath): void;
  /** Configure pipelines for `source` and wait for them to be warm. */
  prepare(source: any, camera: any): Promise<void>;
  /** Denoise a three texture (the path-tracer accumulation target). */
  denoise(source: any): Promise<any | null>;
  /** Spatial / bilinear upscale of a three texture to the drawing buffer. */
  upscale(source: any, camera: any): any;
  /**
   * Temporal reconstruction; requires genuine depth + velocity + jitter.
   * `render`, when supplied, is called between `beginFrame`/`endFrame` so the
   * caller draws color+velocity+depth with the jitter-free projection bound.
   */
  temporal(buffers: ReconstructionBuffers, camera: any, deltaTime?: number, render?: () => void): Promise<any>;
  reset(reason: ResetReason): void;
  getTelemetry(): Readonly<ReconstructionTelemetry>;
  recordCopy(bytes: number): void;
  recordReadback(bytes: number): void;
  getZeroCopyPaths(): readonly string[];
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ReconstructionErrorCode =
  | "OPTIONAL_MODULE_UNAVAILABLE"
  | "PROVIDER_UNAVAILABLE"
  | "MISSING_RECONSTRUCTION_BUFFER"
  | "TEMPORAL_INPUTS_INCOMPLETE"
  | "UNSUPPORTED_EFFECT"
  | "INVALID_QUALITY"
  | "RECONSTRUCTION_DISPOSED";

export class ReconstructionError extends Error {
  readonly code: ReconstructionErrorCode;
  constructor(code: ReconstructionErrorCode, message: string) {
    super(message);
    this.name = "ReconstructionError";
    this.code = code;
    Object.setPrototypeOf(this, ReconstructionError.prototype);
  }
}

export class OptionalModuleUnavailableError extends ReconstructionError {
  readonly module: string;
  readonly reason: string;
  constructor(module: string, reason: string) {
    super("OPTIONAL_MODULE_UNAVAILABLE", `Optional module "${module}" is unavailable: ${reason}`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

export class UnsupportedProviderError extends ReconstructionError {
  readonly kind: ProviderKind;
  constructor(kind: ProviderKind, reason: string) {
    super("PROVIDER_UNAVAILABLE", `Provider "${kind}" is unavailable: ${reason}`);
    this.name = "UnsupportedProviderError";
    this.kind = kind;
    Object.setPrototypeOf(this, UnsupportedProviderError.prototype);
  }
}

export class MissingBufferError extends ReconstructionError {
  readonly buffer: string;
  constructor(buffer: string) {
    super("MISSING_RECONSTRUCTION_BUFFER", `Required reconstruction buffer is missing: ${buffer}`);
    this.name = "MissingBufferError";
    this.buffer = buffer;
    Object.setPrototypeOf(this, MissingBufferError.prototype);
  }
}

export class TemporalInputError extends ReconstructionError {
  readonly missing: string;
  constructor(missing: string) {
    super("TEMPORAL_INPUTS_INCOMPLETE",
      `Temporal reconstruction requires genuine depth, motion vectors and camera jitter; missing: ${missing}. ` +
      "No spatial fallback or fabricated velocity will be used.");
    this.name = "TemporalInputError";
    this.missing = missing;
    Object.setPrototypeOf(this, TemporalInputError.prototype);
  }
}

// ---------------------------------------------------------------------------
// Module specifiers (runtime strings; never static imports)
// ---------------------------------------------------------------------------

export const RECONSTRUCTION_MODULES = [
  "three/webgpu", "three/tsl", "denoiser", "denoiser/wgsl",
  "denoiser/three", "@pmndrs/upscaler",
] as const;

/** Same-origin OIDN weights. No trailing slash (WgslRuntime appends `/<model>.tza`). */
export const TZA_URL: string = new URL("./vendor/reconstruction/tzas", import.meta.url).href.replace(/\/$/, "");

const QUALITY_MAP: Readonly<Record<QualityMode, UpscalePath>> = Object.freeze({
  "native-aa": "bilinear",
  quality: "spatial",
  balanced: "spatial",
  performance: "spatial",
  "ultra-performance": "spatial",
});

/** Render-scale guidance for each preset; the host applies it to its render target. */
export const QUALITY_RENDER_SCALE: Readonly<Record<QualityMode, number>> = Object.freeze({
  "native-aa": 1,
  quality: 1 / 1.3,
  balanced: 1 / 1.5,
  performance: 1 / 2,
  "ultra-performance": 1 / 3,
});

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return `${error.name}: ${error.message}`;
  return String(error);
}

function finitePair(jitter: unknown): jitter is readonly [number, number] {
  return Array.isArray(jitter) && jitter.length === 2 &&
    Number.isFinite(jitter[0]) && Number.isFinite(jitter[1]);
}

// ---------------------------------------------------------------------------
// Native provider interfaces — fail closed by default
// ---------------------------------------------------------------------------

export const NATIVE_PROVIDERS: readonly ProviderDescriptor[] = Object.freeze([
  {
    kind: "nvidia",
    label: "NVIDIA Streamline (DLSS SR/RR, NRD, OptiX)",
    available: false,
    failClosed: true,
    reason: "Requires the native Streamline/NRD/OptiX SDK and a real NVIDIA GPU; " +
      "browser WebGPU cannot run DLSS. No native adapter is registered by default.",
    capabilities: ["DLSS-SR", "DLSS-RR", "NRD", "OptiX"],
  },
  {
    kind: "amd",
    label: "AMD FidelityFX (FSR SR, Ray Regeneration, FidelityFX Denoiser)",
    available: false,
    failClosed: true,
    reason: "Requires the native FidelityFX SDK and supported discrete hardware; " +
      "FSR Ray Regeneration is NOT assumed on AMD iGPUs. No native adapter is registered by default.",
    capabilities: ["FSR-SR", "FSR-Ray-Regeneration", "FidelityFX-Denoiser"],
  },
]);

// ---------------------------------------------------------------------------
// Capability probe and provider selection
// ---------------------------------------------------------------------------

export async function getReconstructionCapabilities(deps: ModuleDeps = {}): Promise<ReconstructionCapabilities> {
  const load = deps.load ?? loadModule;
  const availableModules: string[] = [];
  const blockers: string[] = [];
  for (const specifier of RECONSTRUCTION_MODULES) {
    try {
      await load<unknown>(specifier);
      availableModules.push(specifier);
    } catch (error) {
      blockers.push(`${specifier}: ${describeError(error)}`);
    }
  }
  const browserWebGpu = blockers.length === 0;
  return {
    status: browserWebGpu ? "EXPERIMENTAL" : "BLOCKED",
    browserWebGpu,
    browserReason: browserWebGpu
      ? "All browser reconstruction modules resolved; qualification still requires a real-browser GPU gate."
      : "One or more browser reconstruction modules failed to resolve; no fallback will be fabricated.",
    availableModules,
    blockers,
    nativeProviders: NATIVE_PROVIDERS.map((p) => ({ ...p, capabilities: [...p.capabilities] })),
    tzaUrl: TZA_URL,
  };
}

export async function selectReconstructionProvider(
  request: ProviderSelection = "auto",
  deps: ModuleDeps = {},
): Promise<ProviderDescriptor> {
  if (request === "nvidia" || request === "amd") {
    if (deps.allowNative === true) {
      const adapter = (deps.nativeAdapters ?? []).find((a) => a.kind === request);
      if (adapter?.available) {
        const base = NATIVE_PROVIDERS.find((p) => p.kind === request)!;
        return { ...base, available: true, failClosed: false,
          reason: `Caller-supplied native adapter "${adapter.label}" accepted: ${adapter.reason}` };
      }
    }
    const base = NATIVE_PROVIDERS.find((p) => p.kind === request)!;
    throw new UnsupportedProviderError(request, base.reason);
  }
  const caps = await getReconstructionCapabilities(deps);
  if (!caps.browserWebGpu) {
    throw new OptionalModuleUnavailableError("browser-webgpu", caps.blockers.join("; "));
  }
  return {
    kind: "browser-webgpu",
    label: "Browser WebGPU (WGSL OIDN + FSR)",
    available: true,
    failClosed: false,
    reason: caps.browserReason,
    capabilities: ["oidn-uwr", "fsr-spatial", "fsr-temporal-with-genuine-inputs", "configurable-render-scale"],
  };
}

// ---------------------------------------------------------------------------
// Genuine-buffer validation — no fabrication, no silent fallback
// ---------------------------------------------------------------------------

export function validateBuffers(buffers: ReconstructionBuffers, requirements: BufferRequirements = {}): void {
  if (!buffers || typeof buffers !== "object") throw new MissingBufferError("buffers");
  if (buffers.color == null) throw new MissingBufferError("color");
  if (!Number.isFinite(buffers.width) || !Number.isFinite(buffers.height) ||
      buffers.width <= 0 || buffers.height <= 0) throw new MissingBufferError("width/height");
  if (requirements.temporal) {
    if (buffers.depth == null) throw new TemporalInputError("depth");
    if (buffers.motionVectors == null) throw new TemporalInputError("motionVectors");
    if (!finitePair(buffers.cameraJitter)) throw new TemporalInputError("cameraJitter");
  }
  if (requirements.guides) {
    // Guides are never synthesized. Missing guides simply select a no-aux model;
    // callers that require them must provide genuine textures.
    if (buffers.albedo == null) throw new MissingBufferError("albedo");
    if (buffers.normal == null) throw new MissingBufferError("normal");
  }
}

/** Estimate RGBA16F texture bytes (8 bytes per texel). */
export function estimateTextureBytes(width: number, height: number, bytesPerTexel = 8): number {
  return Math.max(0, Math.floor(width) * Math.floor(height) * bytesPerTexel);
}

/** Decide whether temporal history must be discarded after a view change. */
export function historyResetReason(previous: ReconstructionBuffers, current: ReconstructionBuffers): ResetReason | null {
  if (previous.width !== current.width || previous.height !== current.height) return "resolution-change";
  const a = previous.cameraJitter;
  const b = current.cameraJitter;
  if (finitePair(a) && finitePair(b) && (Math.abs(a[0] - b[0]) > 0.75 || Math.abs(a[1] - b[1]) > 0.75)) {
    return "camera-cut";
  }
  return null;
}

// ---------------------------------------------------------------------------
// DenoiserPass — structural port of pipeline-lab/src/passes.ts (no static imports)
// ---------------------------------------------------------------------------

export interface DenoiserPassOptions {
  load?: LoadFn;
  quality?: "fast" | "balanced" | "high";
  useAux?: boolean;
  tzaUrl?: string;
  onAllocation?: (bytes: number) => void;
}

type Listener = (event: any) => void;

export class DenoiserPass {
  readonly useAuxiliaryBuffers = false;
  useAux: boolean;
  lastMs = 0;
  readonly coldMs = new Map<string, number>();
  onDenoised?: (ms: number) => void;

  private readonly load: LoadFn;
  private readonly options: DenoiserPassOptions;
  private renderer: any = null;
  private scene: any = null;
  private camera: any = null;
  private THREE: any = null;
  private loadedTsl: any = null;
  private denoiser: any = null;
  private threeMod: any = null;
  private out: any = null;
  private gbuffer: any = null;
  private _complete = false;
  private _running = false;
  private _texture: any = null;
  private epoch = 0;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(denoiser: any = null, options: DenoiserPassOptions = {}) {
    this.denoiser = denoiser;
    this.load = options.load ?? loadModule;
    this.options = options;
    this.useAux = options.useAux ?? true;
  }

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) { set = new Set(); this.listeners.set(type, set); }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(event: any): boolean {
    for (const fn of this.listeners.get(String(event?.type)) ?? []) {
      try { fn(event); } catch { /* listeners are advisory */ }
    }
    return event?.defaultPrevented !== true;
  }

  get texture() { return this._texture; }
  get complete() { return this._complete; }
  get running() { return this._running; }
  get modelName(): string | undefined { return this.denoiser?.modelName; }

  async init(renderer: any): Promise<void> {
    this.renderer = renderer;
    this.THREE = await this.load<any>("three/webgpu");
    this.loadedTsl = await this.load<any>("three/tsl");
    this.threeMod = await this.load<any>("denoiser/three");
    if (!this.denoiser) {
      const wgsl = await this.load<any>("denoiser/wgsl");
      const tzaUrl = this.options.tzaUrl ?? TZA_URL;
      this.denoiser = await this.threeMod.createDenoiserForRenderer(renderer, {
        runtime: (device: any) => new wgsl.WgslRuntime({ device, tzaUrl, profile: true }),
        precision: "fp32",
        quality: this.options.quality ?? "fast",
      });
    }
    if (this.useAux && !this.gbuffer) {
      this.gbuffer = new this.THREE.RenderTarget(1, 1, { count: 2, type: this.THREE.HalfFloatType });
      this.gbuffer.textures[0].name = "albedo";
      this.gbuffer.textures[1].name = "normal";
    }
    this.dispatchEvent({ type: "init" });
  }

  setScene(scene: any, camera: any): void { this.scene = scene; this.camera = camera; }

  update(target: any): any {
    if (this._complete || this._running) return this._texture;
    void this.run(target).catch((error) => {
      this._running = false;
      this.dispatchEvent({ type: "error", error });
      console.error("denoise failed", error);
    });
    return this._texture;
  }

  async run(target: any): Promise<any | null> {
    const r = this.renderer;
    const THREE = this.THREE;
    if (!r || !THREE) throw new Error("DenoiserPass.init(renderer) must be awaited before run()");
    const image = target?.image ?? {};
    const width = Number(image.width);
    const height = Number(image.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error("DenoiserPass.run: target has no valid width/height");
    }
    this._running = true;
    const epoch = this.epoch;
    if (!this.out || this.out.width !== width || this.out.height !== height) {
      this.out?.dispose();
      this.out = new THREE.StorageTexture(width, height);
      this.out.type = THREE.HalfFloatType;
      this.out.generateMipmaps = false;
      this.out.colorSpace = THREE.LinearSRGBColorSpace;
      r.initTexture(this.out);
      this.options.onAllocation?.(estimateTextureBytes(width, height));
    }
    let albedo: any;
    let normal: any;
    if (this.useAux && this.gbuffer) {
      this.renderGBuffer(width, height);
      albedo = this.threeMod.getGPUTexture(r, this.gbuffer.textures[0]);
      normal = this.threeMod.getGPUTexture(r, this.gbuffer.textures[1]);
    }
    r.initTexture(target);
    const t0 = performance.now();
    const result = await this.denoiser.denoiseTextures({
      color: this.threeMod.getGPUTexture(r, target),
      albedo, normal,
      hdr: true,
      inputFlipY: false,
      transfer: "linear",
      output: this.threeMod.getGPUTexture(r, this.out),
    });
    if (epoch !== this.epoch) return null; // reset while in flight: stale result
    this._running = false;
    if (!result) return null; // aborted
    this.lastMs = performance.now() - t0;
    const key = `${this.denoiser.quality ?? this.options.quality ?? "fast"}|${this.useAux}|${width}x${height}`;
    if (!this.coldMs.has(key)) this.coldMs.set(key, this.lastMs);
    this._complete = true;
    this._texture = this.out;
    this.dispatchEvent({ type: "progress", value: 1, ms: this.lastMs });
    this.onDenoised?.(this.lastMs);
    return this.out;
  }

  modelKey(width: number, height: number): string {
    return `${this.denoiser?.quality ?? this.options.quality ?? "fast"}|${this.useAux}|${width}x${height}`;
  }

  reset(): void {
    this.epoch += 1;
    try { this.denoiser?.abort?.(); } catch { /* advisory */ }
    this._running = false;
    this._complete = false;
    this._texture = null;
  }

  dispose(): void {
    this.reset();
    this.out?.dispose();
    this.gbuffer?.dispose();
    this.out = null;
    this.gbuffer = null;
  }

  private renderGBuffer(width: number, height: number): void {
    const r = this.renderer;
    const THREE = this.THREE;
    const tsl = this.loadedTsl;
    this.gbuffer.setSize(width, height);
    const prevTarget = r.getRenderTarget();
    const prevMRT = r.getMRT();
    const prevTone = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    r.setRenderTarget(this.gbuffer);
    if (tsl) {
      r.setMRT(tsl.mrt({ albedo: tsl.diffuseColor, normal: tsl.normalView }));
    }
    r.render(this.scene, this.camera);
    r.setMRT(prevMRT);
    r.setRenderTarget(prevTarget);
    r.toneMapping = prevTone;
  }
}

// ---------------------------------------------------------------------------
// UpscalerPass — structural port + genuine temporal dispatch
// ---------------------------------------------------------------------------

export interface UpscalerPassOptions {
  load?: LoadFn;
  quality?: QualityMode;
  sharpness?: number;
  onAllocation?: (bytes: number) => void;
}

export class UpscalerPass {
  path: UpscalePath = "spatial";
  sharpness: number;
  private readonly load: LoadFn;
  private readonly options: UpscalerPassOptions;
  private renderer: any = null;
  private upscaler: any = null;
  private size: any = null;
  private configured = "";
  ready: Promise<void> = Promise.resolve();
  /** Set when a temporal dispatch actually executed on genuine inputs. */
  temporalExecuted = false;

  constructor(options: UpscalerPassOptions = {}) {
    this.load = options.load ?? loadModule;
    this.options = options;
    this.sharpness = options.sharpness ?? 0.8;
    if (options.quality) this.path = QUALITY_MAP[options.quality];
  }

  async init(renderer: any): Promise<void> {
    if (this.renderer === renderer && this.upscaler) return;
    this.renderer = renderer;
    this.configured = "";
    this.upscaler?.dispose?.();
    const mod = await this.load<any>("@pmndrs/upscaler");
    this.upscaler = new mod.Upscaler({ renderer, gpuTiming: true });
    const tsl = await this.load<any>("three/tsl");
    // Motion vectors must be jitter-free: bind the global TSL `velocity` node to
    // the upscaler's stable unjittered projection matrix (upstream UpscalePass
    // recipe). One pass owns this binding for the shared renderer.
    tsl.velocity?.setProjectionMatrix?.(this.upscaler.unjitteredProjectionMatrix);
    this.size = new (await this.load<any>("three/webgpu")).Vector2();
    this.ready = Promise.resolve(this.upscaler.init());
    await this.ready;
  }

  setPath(path: UpscalePath): void {
    this.path = path;
    this.configured = "";
  }

  get gpuMs(): number {
    let ms = 0;
    for (const v of this.upscaler?.gpuTimings?.values() ?? []) ms += Number(v) || 0;
    return ms;
  }
  get completedGpuTimings(): Readonly<Record<string, number>> | null {
    const timings = this.upscaler?.gpuTimings;
    if (!timings || typeof timings.entries !== "function") return null;
    const samples = Array.from(timings.entries() as Iterable<[unknown, unknown]>)
      .filter(([name, milliseconds]) => typeof name === "string" &&
        typeof milliseconds === "number" && Number.isFinite(milliseconds) && milliseconds >= 0);
    if (samples.length === 0) return null;
    return Object.freeze(Object.fromEntries(samples as Array<[string, number]>));
  }
  get output(): any { return this.upscaler?.outputTexture; }
  get isReady(): boolean { return this.upscaler?.isReady === true; }
  get unjitteredProjectionMatrix(): any { return this.upscaler?.unjitteredProjectionMatrix; }

  configure(displayWidth: number, displayHeight: number, renderWidth: number, renderHeight: number,
            path: UpscalePath = this.path): void {
    this.path = path;
    this.upscaler.configure({
      displayWidth, displayHeight, renderWidth, renderHeight,
      qualityMode: "custom", path,
    });
    const key = `${displayWidth}x${displayHeight}<${renderWidth}x${renderHeight}:${path}`;
    this.configured = key;
    this.options.onAllocation?.(estimateTextureBytes(displayWidth, displayHeight));
  }

  beginFrame(camera: any): void { this.upscaler.beginFrame(camera); }
  endFrame(camera: any): void { this.upscaler.endFrame(camera); }

  upscale(source: any, camera: any): any {
    const r = this.renderer;
    if (!r || !this.upscaler) throw new Error("UpscalerPass.init(renderer) must be awaited before upscale()");
    if (this.path === "temporal" || this.path === "guides") {
      throw new TemporalInputError("use temporal(buffers, camera) with genuine depth/velocity/jitter");
    }
    r.initTexture(source);
    r.getDrawingBufferSize(this.size);
    const image = source?.image ?? {};
    const width = Number(image.width);
    const height = Number(image.height);
    const key = `${this.size.x}x${this.size.y}<${width}x${height}:${this.path}`;
    if (key !== this.configured) {
      this.upscaler.configure({
        displayWidth: this.size.x, displayHeight: this.size.y,
        renderWidth: width, renderHeight: height, path: this.path,
      });
      this.configured = key;
      this.ready = Promise.resolve(this.upscaler.prepare());
    }
    if (!this.upscaler.isReady) return source;
    this.upscaler.settings.sharpness = this.sharpness;
    this.upscaler.dispatch({ color: source }, camera);
    return this.upscaler.outputTexture;
  }

  /**
   * Temporal reconstruction; refuses anything but genuine inputs. Configures
   * the `temporal` path explicitly (never reuses a spatial configuration),
   * waits for `prepare()`/`isReady`, and drives the genuine frame lifecycle:
   * `beginFrame(camera)` → `render?.()` → `endFrame(camera)` → `dispatch()`.
   */
  async temporal(buffers: ReconstructionBuffers, camera: any, deltaTime = 1 / 60,
                  render?: () => void): Promise<any> {
    validateBuffers(buffers, { temporal: true });
    if (!this.upscaler) throw new Error("UpscalerPass.init(renderer) must be awaited before temporal()");
    await this.ready;
    const r = this.renderer;
    const image = (buffers.color as any)?.image ?? {};
    const renderWidth = Number(image.width) || buffers.width;
    const renderHeight = Number(image.height) || buffers.height;
    r.getDrawingBufferSize(this.size);
    const displayWidth = this.size.x || buffers.width;
    const displayHeight = this.size.y || buffers.height;
    const key = `${displayWidth}x${displayHeight}<${renderWidth}x${renderHeight}:temporal`;
    if (key !== this.configured) {
      // Configure temporal BEFORE any dispatch so a prior spatial configuration
      // can never silently leak into a temporal call.
      this.upscaler.configure({
        displayWidth, displayHeight, renderWidth, renderHeight,
        qualityMode: "custom", path: "temporal",
      });
      this.path = "temporal";
      this.configured = key;
      this.options.onAllocation?.(estimateTextureBytes(displayWidth, displayHeight));
      this.ready = Promise.resolve(this.upscaler.prepare());
      await this.ready;
    }
    if (!this.upscaler.isReady) {
      throw new Error("UpscalerPass.temporal: temporal pipeline is not ready after prepare()");
    }
    r.initTexture(buffers.color as any);
    r.initTexture(buffers.depth as any);
    r.initTexture(buffers.motionVectors as any);
    this.upscaler.settings.sharpness = this.sharpness;
    this.upscaler.beginFrame(camera);
    try {
      // The caller binds genuine color+velocity+depth to the render target with
      // MRT (count 2, FloatType depth) and the unjittered projection matrix.
      render?.();
    } finally {
      this.upscaler.endFrame(camera);
    }
    this.upscaler.dispatch({
      color: buffers.color,
      depth: buffers.depth,
      velocity: buffers.motionVectors,
      deltaTime,
    }, camera);
    this.temporalExecuted = true;
    return this.upscaler.outputTexture;
  }

  async warm(source: any, camera: any): Promise<void> {
    // Warm only spatial/bilinear paths here; temporal needs genuine buffers and
    // is prepared inside temporal() from the real render/depth/velocity sizes.
    if (this.path === "temporal" || this.path === "guides") return;
    this.upscale(source, camera);
    await this.ready;
    this.upscale(source, camera);
  }

  dispose(): void { this.upscaler?.dispose?.(); }
}

// ---------------------------------------------------------------------------
// Unified factory
// ---------------------------------------------------------------------------

export async function createReconstruction(
  renderer: any,
  options: ReconstructionOptions = {},
): Promise<Reconstruction> {
  const deps: ModuleDeps = {
    load: options.load,
    allowNative: options.allowNative,
    nativeAdapters: options.nativeAdapters,
  };
  const provider = await selectReconstructionProvider(options.provider ?? "auto", deps);
  const load = options.load ?? loadModule;

  const resetsByReason: Record<string, number> = {};
  const telemetry: ReconstructionTelemetry = {
    denoiseCalls: 0, upscaleCalls: 0, temporalCalls: 0, resetCalls: 0,
    resetsByReason, gpuBytesEstimated: 0, gpuCopies: 0, gpuReadbacks: 0,
    lastDenoiseMs: 0, lastUpscaleMs: 0, totalDenoiseMs: 0, totalUpscaleMs: 0,
    latestCompletedUpscaleGpuMs: null, latestCompletedUpscaleGpuPasses: null,
    zeroCopyPaths: Object.freeze([] as string[]),
  };
  const onAllocation = (bytes: number) => { telemetry.gpuBytesEstimated += bytes; };

  const denoiserPass = new DenoiserPass(null, {
    load, quality: options.denoiseQuality ?? "fast",
    useAux: options.useAux ?? true, tzaUrl: options.tzaUrl, onAllocation,
  });
  const upscalerPass = new UpscalerPass({ load, quality: options.quality, sharpness: options.sharpness,
    onAllocation });

  await denoiserPass.init(renderer);
  await upscalerPass.init(renderer);

  let disposed = false;
  let denoiseEnabled = options.denoise !== false;
  let upscaleEnabled = options.upscale !== false;
  let quality: QualityMode = options.quality ?? "balanced";
  let lastReset: ResetReason | null = null;

  denoiserPass.onDenoised = (ms: number) => {
    telemetry.lastDenoiseMs = ms;
    telemetry.totalDenoiseMs += ms;
  };

  const assertLive = () => {
    if (disposed) throw new ReconstructionError("RECONSTRUCTION_DISPOSED", "reconstruction has been disposed");
  };

  const reconstruction: Reconstruction = {
    module: "physx-web/reconstruction",
    provider,
    status: "EXPERIMENTAL",
    denoiserPass,
    upscalerPass,
    setQuality(next: QualityMode): void {
      assertLive();
      if (!Object.prototype.hasOwnProperty.call(QUALITY_MAP, next)) {
        throw new ReconstructionError("INVALID_QUALITY", `Unknown quality mode: ${String(next)}`);
      }
      quality = next;
      upscalerPass.setPath(QUALITY_MAP[next]);
    },
    setEnabled(effect: "denoise" | "upscale", enabled: boolean): void {
      assertLive();
      if (effect === "denoise") denoiseEnabled = !!enabled;
      else if (effect === "upscale") upscaleEnabled = !!enabled;
      else throw new ReconstructionError("UNSUPPORTED_EFFECT", `Unknown effect: ${String(effect)}`);
    },
    setUpscalePath(path: UpscalePath): void {
      assertLive();
      if (path === "temporal" || path === "guides") {
        // Exposure only; execution always goes through temporal(buffers, ...).
        upscalerPass.setPath(path);
        return;
      }
      upscalerPass.setPath(path);
    },
    async prepare(source: any, camera: any): Promise<void> {
      assertLive();
      if (denoiseEnabled) {
        denoiserPass.setScene?.(renderer?.scene, renderer?.camera);
      }
      if (upscaleEnabled) await upscalerPass.warm(source, camera);
    },
    async denoise(source: any): Promise<any | null> {
      assertLive();
      if (!denoiseEnabled) return null;
      telemetry.denoiseCalls += 1;
      return denoiserPass.run(source);
    },
    upscale(source: any, camera: any): any {
      assertLive();
      if (!upscaleEnabled) return source;
      telemetry.upscaleCalls += 1;
      const t0 = performance.now();
      const out = upscalerPass.upscale(source, camera);
      telemetry.lastUpscaleMs = performance.now() - t0;
      telemetry.totalUpscaleMs += telemetry.lastUpscaleMs;
      return out;
    },
    async temporal(buffers: ReconstructionBuffers, camera: any, deltaTime = 1 / 60,
                    render?: () => void): Promise<any> {
      assertLive();
      if (!upscaleEnabled) return buffers.color;
      telemetry.temporalCalls += 1;
      const t0 = performance.now();
      const out = await upscalerPass.temporal(buffers, camera, deltaTime, render);
      telemetry.lastUpscaleMs = performance.now() - t0;
      telemetry.totalUpscaleMs += telemetry.lastUpscaleMs;
      return out;
    },
    reset(reason: ResetReason): void {
      assertLive();
      denoiserPass.reset();
      telemetry.resetCalls += 1;
      resetsByReason[reason] = (resetsByReason[reason] ?? 0) + 1;
      lastReset = reason;
    },
    getTelemetry(): Readonly<ReconstructionTelemetry> {
      const gpuPasses = upscalerPass.completedGpuTimings;
      const latestCompletedUpscaleGpuMs = gpuPasses
        ? Object.values(gpuPasses).reduce((sum, milliseconds) => sum + milliseconds, 0)
        : null;
      return { ...telemetry,
        latestCompletedUpscaleGpuMs,
        latestCompletedUpscaleGpuPasses: gpuPasses,
        resetsByReason: { ...telemetry.resetsByReason },
        zeroCopyPaths: telemetry.zeroCopyPaths,
      };
    },
    recordCopy(bytes: number): void { assertLive(); telemetry.gpuCopies += 1; telemetry.gpuBytesEstimated += Math.max(0, bytes); },
    recordReadback(bytes: number): void { assertLive(); telemetry.gpuReadbacks += 1; },
    getZeroCopyPaths(): readonly string[] { return telemetry.zeroCopyPaths; },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      // Never destroy the shared device; only release this module's resources.
      denoiserPass.dispose();
      upscalerPass.dispose();
      void lastReset;
      void quality;
    },
  };
  return reconstruction;
}
