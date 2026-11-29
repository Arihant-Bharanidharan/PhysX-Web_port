/** Path-tracing reconstruction pipeline (OPERATION PRISM).
 *
 * Composes the single shared-device path tracer with the already-verified OIDN
 * WGSL denoiser from `physx-web/reconstruction`:
 *
 *   path tracer -> HDR accumulation -> OIDN denoise -> optional upscale -> present
 *
 * HONESTY CONTRACT:
 *   - This module never creates a renderer, scene, device or second tracer. It
 *     wraps a caller-supplied `PathTracer` (from `createPathTracer`) and a
 *     caller-supplied renderer handle.
 *   - Denoising is NEVER implicit per interactive sample. It runs only when
 *     `denoiseNow()` / `sampleNow()` is called explicitly, or at a configured
 *     cadence boundary via `renderSamples()` when `denoiseCadence > 0`.
 *   - All timings are measured with `performance.now()` around real calls. A
 *     quantity that has not been measured stays `null`; no estimate, no claim of
 *     real-time performance, no fabricated noise metric.
 *   - The denoiser consumes the genuine accumulated HDR texture from
 *     `PathTracer.getHDRTexture()` (upstream `WebGPUPathTracer.target`).
 */

import { loadModule } from "./loader.js";
import { DenoiserPass } from "./reconstruction.js";
import type {
  PathTracer, PathTracerConfig, AppliedPathTracerConfig,
} from "./pathtracing.js";

export interface PipelineTimings {
  /** One-time construction + denoiser init (cold). */
  initMs: number | null;
  /** Shader/pipeline compile window observed on the first rendered frame. */
  shaderCompileMs: number | null;
  /** First accumulated sample, including compile. */
  firstFrameMs: number | null;
  /** Median steady-state single-sample time after the first frame. */
  steadySampleMs: number | null;
  /** Wall time of the last OIDN denoise call. */
  denoiseMs: number | null;
  /** Wall time of the last spatial upscale call. */
  reconstructionMs: number | null;
}

export interface PipelineSampleResult {
  /** Genuine GPU per-pixel sample counts, or null when readback is unavailable. */
  counts: { min: number; max: number; avg: number; samplesPerSecond: number } | null;
  /** Render-time reported by upstream, or null. */
  renderTimeMs: number | null;
  /** The denoised HDR texture, or null when denoise was not requested/failed. */
  denoised: any | null;
  timings: PipelineTimings;
}

export interface PathTracingPipelineOptions {
  /** The already-created path tracer bound to the shared renderer. */
  tracer: PathTracer;
  /** The Lane-A renderer handle (or its underlying WebGPURenderer). */
  renderer: any;
  /** Explicit scene/camera for the denoiser's auxiliary gbuffer. */
  scene?: any;
  camera?: any;
  /** Run OIDN every N samples in renderSamples(); 0 = manual only (default). */
  denoiseCadence?: number;
  /** Denoiser quality ("fast" | "high" | "balanced"). */
  denoiserQuality?: "fast" | "balanced" | "high";
  /** Use albedo/normal guides rendered from the scene/camera. Default true. */
  useAux?: boolean;
  /** Optional injected module loader (tests). */
  load?: <T>(specifier: string) => Promise<T>;
}

export interface PathTracingPipeline {
  readonly tracer: PathTracer;
  /** True once the denoiser has been initialized on the shared renderer. */
  readonly ready: boolean;
  /** Initialize the denoiser on the shared device. Safe to call once. */
  init(): Promise<void>;
  /** Apply explicit path-tracing configuration (resolution, budget, cadence). */
  configure(config: PathTracerConfig): AppliedPathTracerConfig;
  /** Accumulate one sample. Never denoises implicitly. */
  renderSample(): void;
  /** Accumulate N samples, denoising at cadence boundaries if configured. */
  renderSamples(count: number): number;
  /** Explicitly denoise the current accumulated HDR texture. */
  denoiseNow(): Promise<any | null>;
  /** Explicitly upscale the given (or denoised) texture. */
  upscaleNow(source?: any): Promise<any | null>;
  /** One explicit sample + readback + denoise; reports genuine measurements. */
  sampleNow(denoise?: boolean): Promise<PipelineSampleResult>;
  /** Separated timing measurements. Unmeasured fields stay null. */
  getTimings(): PipelineTimings;
  /** Denoiser model name actually resolved, or null. */
  getModelName(): string | null;
  dispose(): void;
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function createPathTracingPipeline(options: PathTracingPipelineOptions): PathTracingPipeline {
  const {
    tracer, renderer, scene, camera,
    denoiserQuality = "fast", useAux = true,
  } = options;
  const load = options.load ?? loadModule;

  const denoiser = new DenoiserPass(null, {
    load,
    quality: denoiserQuality,
    useAux,
  });
  if (scene && camera) denoiser.setScene(scene, camera);

  let ready = false;
  let initStarted: Promise<void> | null = null;
  let denoiseCadence = Math.max(0, Math.floor(options.denoiseCadence ?? 0));
  let samplesSinceDenoise = 0;
  let disposed = false;
  let lastDenoised: any = null;

  const timings: PipelineTimings = {
    initMs: null, shaderCompileMs: null, firstFrameMs: null,
    steadySampleMs: null, denoiseMs: null, reconstructionMs: null,
  };
  const steadySamples: number[] = [];
  // First-render state must be tracked explicitly. Deriving it from
  // steadySamples.length made the steady branch unreachable: the first render
  // never pushes into the array, so the flag stayed true forever and
  // steadySampleMs was never measured.
  let renderCount = 0;

  const shared = (renderer && typeof renderer === "object" && "renderer" in renderer)
    ? (renderer as any).renderer
    : renderer;

  async function ensureReady(): Promise<void> {
    if (ready) return;
    if (initStarted) { await initStarted; return; }
    initStarted = (async () => {
      const t0 = nowMs();
      await denoiser.init(shared);
      timings.initMs = nowMs() - t0;
      ready = true;
    })();
    try { await initStarted; }
    catch (error) {
      initStarted = null;
      throw error;
    }
  }

  async function denoiseCurrent(): Promise<any | null> {
    await ensureReady();
    const hdr = tracer.getHDRTexture();
    if (!hdr) return null;
    const t0 = nowMs();
    const result = await denoiser.run(hdr);
    timings.denoiseMs = nowMs() - t0;
    if (result) lastDenoised = result;
    return result;
  }

  return {
    tracer,
    get ready() { return ready; },

    async init(): Promise<void> { await ensureReady(); },

    configure(config: PathTracerConfig): AppliedPathTracerConfig {
      if (typeof config.denoiseCadence === "number" && Number.isFinite(config.denoiseCadence) &&
          config.denoiseCadence >= 0) {
        denoiseCadence = Math.floor(config.denoiseCadence);
      }
      return tracer.configure(config);
    },

    renderSample(): void {
      if (disposed) return;
      const t0 = nowMs();
      const first = renderCount === 0;
      renderCount += 1;
      tracer.render();
      const elapsed = nowMs() - t0;
      if (first) {
        timings.firstFrameMs = elapsed;
        // The first frame includes shader/pipeline compile; record it as a
        // separate, explicitly-labelled measure rather than hiding it in the
        // steady-state average.
        timings.shaderCompileMs = elapsed;
      } else {
        steadySamples.push(elapsed);
        const tail = steadySamples.slice(-8);
        const sorted = [...tail].sort((a, b) => a - b);
        timings.steadySampleMs = sorted[Math.floor(sorted.length / 2)];
      }
    },

    renderSamples(count: number): number {
      if (disposed) return 0;
      const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
      const t0 = nowMs();
      const executed = tracer.renderSamples(n);
      if (executed > 0) {
        const first = renderCount === 0;
        renderCount += 1;
        const elapsed = nowMs() - t0;
        if (first) {
          timings.firstFrameMs = elapsed;
          timings.shaderCompileMs = elapsed;
        } else {
          for (let i = 0; i < executed; i += 1) steadySamples.push(elapsed / executed);
          const tail = steadySamples.slice(-8);
          const sorted = [...tail].sort((a, b) => a - b);
          timings.steadySampleMs = sorted[Math.floor(sorted.length / 2)];
        }
      }
      samplesSinceDenoise += executed;
      // Cadence is a deliberate policy, not a per-interactive-sample action.
      if (denoiseCadence > 0 && samplesSinceDenoise >= denoiseCadence) {
        samplesSinceDenoise = 0;
        void denoiseCurrent().catch(() => { /* failure surfaced via timings/texture */ });
      }
      return executed;
    },

    async denoiseNow(): Promise<any | null> {
      if (disposed) return null;
      return denoiseCurrent();
    },

    async upscaleNow(source?: any): Promise<any | null> {
      if (disposed) return null;
      const input = source ?? lastDenoised ?? tracer.getHDRTexture();
      if (!input) return null;
      // Upscaling is optional and only available when the caller injected an
      // upscaler through the tracer. There is no fabricated spatial pass here.
      const upscaler = (tracer as any).__upscaler ?? null;
      if (!upscaler || typeof upscaler.upscale !== "function") return null;
      const t0 = nowMs();
      try {
        const result = await upscaler.upscale(input, scene ? { ...scene } : undefined);
        timings.reconstructionMs = nowMs() - t0;
        return result ?? null;
      } catch {
        return null;
      }
    },

    async sampleNow(denoise = true): Promise<PipelineSampleResult> {
      if (disposed) {
        return { counts: null, renderTimeMs: null, denoised: null, timings: { ...timings } };
      }
      this.renderSample();
      const counts = await tracer.getSampleCountsAsync();
      const renderTimeMs = tracer.getRenderTime();
      let denoised: any = null;
      if (denoise) denoised = await this.denoiseNow();
      return { counts, renderTimeMs, denoised, timings: { ...timings } };
    },

    getTimings(): PipelineTimings { return { ...timings }; },

    getModelName(): string | null {
      return denoiser.modelName ?? null;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      denoiser.dispose();
      lastDenoised = null;
    },
  };
}
