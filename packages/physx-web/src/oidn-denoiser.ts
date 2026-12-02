/** `physx-web/oidn-denoiser` — REAL upstream `OIDNDenoiser` for path-traced HDR.
 *
 * This module is a lazy ESM entry: importing it does NOT evaluate three.js,
 * `three-gpu-pathtracer` or `oidn-webgpu`. Both required modules are resolved at
 * call time through `load` (default: the shared cached `loadModule`), so tests
 * and gates can inject faithful doubles without a GPU.
 *
 * The upstream implementation is `OIDNDenoiser` from
 * `three-gpu-pathtracer/webgpu@0.0.28`. It is constructed with the REAL
 * `initUNetFromURL` exported by the bundled `oidn-webgpu@0.6.1`
 * `dist/oidn.js` entry (the unbundled `lib/main.js` uses extensionless relative
 * imports and does not resolve under NodeNext ESM) and with the vendored
 * `.tza` weights shipped in `dist/vendor/reconstruction/tzas/`. No denoising
 * algorithm is re-implemented here and no image is fabricated.
 *
 * Modes are honest:
 *  - `aux-hdr`    : guided HDR model using genuine albedo + normal buffers.
 *  - `color-only` : HDR model with no guides (blurrier, explicit fallback).
 *
 * The existing working `DenoiserPass` in `reconstruction.ts` is NOT touched or
 * replaced; this wrapper is an ADDITIONAL upstream route.
 *
 * Timings are measured with an injectable clock around REAL calls. A timing
 * stays `null` only when no call executed; once `denoise()` ran,
 * `lastDenoiseMs` is a number. Completion timing is derived from the genuine
 * upstream `progress` event reaching 1.0, never guessed.
 */

import { loadModule } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

export interface OidnDeps {
  load?: LoadFn;
  /** Clock used for measured telemetry. Defaults to `performance.now()`. */
  now?: () => number;
  /** Override the same-origin weights base URL (gates/tests only). */
  weightsBaseUrl?: string;
  /** Optional real availability check (fs.existsSync / HEAD request). */
  verifyWeights?: (url: string) => boolean | Promise<boolean>;
}

export interface OidnModuleSpecifiers {
  readonly denoiser: "three-gpu-pathtracer/webgpu";
  readonly runtime: "oidn-webgpu/dist/oidn.js";
}

export const OIDN_MODULE_SPECIFIERS: Readonly<OidnModuleSpecifiers> = Object.freeze({
  denoiser: "three-gpu-pathtracer/webgpu",
  runtime: "oidn-webgpu/dist/oidn.js",
});

/** Vendored OIDN weight filenames (verified present in src and dist). */
export const OIDN_WEIGHTS = Object.freeze({
  /** Guided HDR model, small tiles — default auxiliary mode. */
  auxHdr: "rt_hdr_calb_cnrm_small.tza",
  /** Guided HDR model, full weights — optional high-quality auxiliary mode. */
  auxHdrFull: "rt_hdr_calb_cnrm.tza",
  /** Color-only HDR model — used when no guides are supplied. */
  colorHdr: "rt_hdr_small.tza",
  /** Color-only LDR model — optional alternative for display-referred input. */
  colorLdr: "rt_ldr_small.tza",
});

export type OidnWeightName = keyof typeof OIDN_WEIGHTS;
export const OIDN_WEIGHT_NAMES: readonly OidnWeightName[] = Object.freeze([
  "auxHdr", "auxHdrFull", "colorHdr", "colorLdr",
]);

/** Same-origin weights directory, derived from this module's URL (no server
 *  route, no CDN). `new URL` keeps it byte-identical between src and dist. */
export const OIDN_WEIGHTS_URL: string =
  new URL("./vendor/reconstruction/tzas", import.meta.url).href.replace(/\/$/, "");

export class OidnUnavailableError extends Error {
  readonly code = "OIDN_UNAVAILABLE";
  constructor(message: string) {
    super(message);
    this.name = "OidnUnavailableError";
    Object.setPrototypeOf(this, OidnUnavailableError.prototype);
  }
}

export class OidnInitError extends Error {
  readonly code = "OIDN_INIT_ERROR";
  constructor(message: string) {
    super(message);
    this.name = "OidnInitError";
    Object.setPrototypeOf(this, OidnInitError.prototype);
  }
}

export type OidnMode = "aux-hdr" | "color-only";

export interface OidnWeightUrls {
  readonly auxHdr: string;
  readonly auxHdrFull: string;
  readonly colorHdr: string;
  readonly colorLdr: string;
}

/** Build a real, same-origin URL for one vendored weight file. */
export function oidnWeightUrl(name: OidnWeightName, baseUrl: string = OIDN_WEIGHTS_URL): string {
  const file = OIDN_WEIGHTS[name];
  if (typeof file !== "string" || file.length === 0) {
    throw new OidnUnavailableError(`unknown OIDN weight "${String(name)}"`);
  }
  return `${baseUrl.replace(/\/$/, "")}/${file}`;
}

export function allOidnWeightUrls(baseUrl: string = OIDN_WEIGHTS_URL): OidnWeightUrls {
  return Object.freeze({
    auxHdr: oidnWeightUrl("auxHdr", baseUrl),
    auxHdrFull: oidnWeightUrl("auxHdrFull", baseUrl),
    colorHdr: oidnWeightUrl("colorHdr", baseUrl),
    colorLdr: oidnWeightUrl("colorLdr", baseUrl),
  });
}

export interface OidnCapabilities {
  available: boolean;
  reason: string;
  mode: OidnMode;
  specifiers: OidnModuleSpecifiers;
  exports: Readonly<Record<string, boolean>>;
  weightUrls: OidnWeightUrls;
  blockers: string[];
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return `${error.name}: ${error.message}`;
  return String(error);
}

function defaultNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** Probe the real upstream modules and weight URLs. Presence is reported
 *  honestly as presence — it is never presented as proof of a rendered frame. */
export async function getOidnCapabilities(
  options: { useAuxiliaryBuffers?: boolean; weightsBaseUrl?: string } = {},
  deps: OidnDeps = {},
): Promise<OidnCapabilities> {
  const load = deps.load ?? loadModule;
  const mode: OidnMode = options.useAuxiliaryBuffers === false ? "color-only" : "aux-hdr";
  const blockers: string[] = [];
  const exports: Record<string, boolean> = {};

  for (const [key, specifier] of Object.entries(OIDN_MODULE_SPECIFIERS)) {
    try {
      const mod = await load<any>(specifier);
      const wanted = key === "denoiser" ? "OIDNDenoiser" : "initUNetFromURL";
      exports[`${specifier}#${wanted}`] = typeof mod?.[wanted] === "function";
      if (typeof mod?.[wanted] !== "function") {
        blockers.push(`${specifier} does not export ${wanted}()`);
      }
    } catch (error) {
      exports[`${specifier}#${key === "denoiser" ? "OIDNDenoiser" : "initUNetFromURL"}`] = false;
      blockers.push(`${specifier}: ${describeError(error)}`);
    }
  }

  const weightUrls = allOidnWeightUrls(options.weightsBaseUrl ?? deps.weightsBaseUrl ?? OIDN_WEIGHTS_URL);
  const requiredWeight: OidnWeightName = mode === "aux-hdr" ? "auxHdr" : "colorHdr";
  const requiredUrl = weightUrls[requiredWeight];
  if (deps.verifyWeights) {
    try {
      if (!(await deps.verifyWeights(requiredUrl))) {
        blockers.push(`${requiredWeight} weights are unavailable at ${requiredUrl}`);
      }
    } catch (error) {
      blockers.push(`${requiredWeight} weight check failed: ${describeError(error)}`);
    }
  }

  return {
    available: blockers.length === 0,
    reason: blockers.length === 0
      ? `OIDNDenoiser + initUNetFromURL resolved; ${mode} weights URL constructed (presence only, not a rendered frame).`
      : "OIDN route is blocked; see blockers. No image or timing is fabricated.",
    mode,
    specifiers: OIDN_MODULE_SPECIFIERS,
    exports: Object.freeze(exports),
    weightUrls,
    blockers,
  };
}

export interface OidnTelemetry {
  initCalls: number;
  denoiseCalls: number;
  updateCalls: number;
  resetCalls: number;
  disposeCalls: number;
  progressEvents: number;
  errorEvents: number;
  /** Measured wall time of the awaited upstream denoise() call. */
  lastDenoiseMs: number | null;
  /** Measured time from denoise() start until genuine progress reached 1.0. */
  lastCompleteMs: number | null;
  /** Opt-in wall interval from denoise() start through completion of the shared
   * WebGPU queue. This includes other work already queued on that device. */
  lastOperationToQueueCompletionMs: number | null;
  /** Time spent awaiting queue.onSubmittedWorkDone() after upstream denoise(). */
  lastQueueDrainMs: number | null;
  queueCompletionUnavailableReason: string | null;
  /** OIDN owns its command encoder, so no timestamp-query interval is exposed. */
  gpuExecutionMs: null;
  gpuExecutionUnavailableReason: string;
  lastProgress: number;
  lastError: string | null;
  /** Number of denoise() calls that carried genuine albedo + normal guides. */
  auxInputsUsed: number;
  /** Number of denoise() calls that fell back to the color-only model. */
  colorOnlyFallbacks: number;
}

export interface OidnStatus {
  status: "EXPERIMENTAL";
  available: boolean;
  mode: OidnMode;
  model: "aux-hdr" | "color-only";
  complete: boolean;
  running: boolean;
  failed: boolean;
  weightUrls: OidnWeightUrls;
  telemetry: OidnTelemetry;
}

export interface OidnDenoiserHandle {
  readonly module: "three-gpu-pathtracer/webgpu";
  readonly mode: OidnMode;
  readonly weightUrls: OidnWeightUrls;
  readonly texture: unknown;
  readonly complete: boolean;
  readonly running: boolean;
  /** Load modules and construct the real upstream OIDNDenoiser. */
  init(renderer: unknown): Promise<boolean>;
  /** Safe-to-call-per-frame upstream update (unpacks aux, starts a pass). */
  update(target: unknown, aux?: unknown): unknown;
  /** Explicit denoise with optional REAL albedo/normal guides. */
  denoise(color: unknown, albedo?: unknown, normal?: unknown): Promise<unknown>;
  /** Discard the pass/history after a camera cut or scene change. */
  reset(): void;
  dispose(): void;
  getStatus(): OidnStatus;
  getTelemetry(): OidnTelemetry;
}

export interface OidnOptions {
  useAuxiliaryBuffers?: boolean;
  maxTileSize?: number | null;
  dynamicTile?: boolean | Record<string, unknown> | null;
  weightsBaseUrl?: string;
  /** Add an explicit WebGPU queue-completion wait to denoise() telemetry.
   * Disabled by default because it can synchronize other renderer work. */
  gpuCompletionTelemetry?: boolean;
}

/** Construct the real upstream denoiser wrapper. Returns `null` (never a fake)
 *  when dependencies are absent; the explicit reason is in `getOidnCapabilities`. */
export async function createOidnDenoiser(
  options: OidnOptions = {},
  deps: OidnDeps = {},
): Promise<OidnDenoiserHandle | null> {
  const caps = await getOidnCapabilities({ useAuxiliaryBuffers: options.useAuxiliaryBuffers }, deps);
  if (!caps.available) return null;

  const load = deps.load ?? loadModule;
  const now = deps.now ?? defaultNow;
  const mod = await load<any>(OIDN_MODULE_SPECIFIERS.denoiser);
  const runtime = await load<any>(OIDN_MODULE_SPECIFIERS.runtime);
  const OIDNDenoiser = mod.OIDNDenoiser;
  const initUNetFromURL = runtime.initUNetFromURL;
  if (typeof OIDNDenoiser !== "function" || typeof initUNetFromURL !== "function") {
    throw new OidnUnavailableError("upstream exports are not callable; refusing to fabricate a denoiser");
  }

  const mode: OidnMode = options.useAuxiliaryBuffers === false ? "color-only" : "aux-hdr";
  const useAux = mode === "aux-hdr";
  const auxWeightsUrl = caps.weightUrls.auxHdr;
  const colorWeightsUrl = caps.weightUrls.colorHdr;

  let instance: any = null;
  let rendererRef: any = null;
  let disposed = false;
  let failed = false;
  const telemetry: OidnTelemetry = {
    initCalls: 0, denoiseCalls: 0, updateCalls: 0, resetCalls: 0, disposeCalls: 0,
    progressEvents: 0, errorEvents: 0,
    lastDenoiseMs: null, lastCompleteMs: null,
    lastOperationToQueueCompletionMs: null, lastQueueDrainMs: null,
    queueCompletionUnavailableReason: options.gpuCompletionTelemetry === true ? null : "disabled by caller",
    gpuExecutionMs: null,
    gpuExecutionUnavailableReason: "upstream OIDNDenoiser does not expose its command encoder for timestamp-query placement",
    lastProgress: 0, lastError: null,
    auxInputsUsed: 0, colorOnlyFallbacks: 0,
  };
  let passStartedAt: number | null = null;

  function installListeners(obj: any): void {
    if (typeof obj?.addEventListener !== "function") return;
    obj.addEventListener("progress", (event: any) => {
      telemetry.progressEvents += 1;
      const p = Number(event?.progress);
      telemetry.lastProgress = Number.isFinite(p) ? p : telemetry.lastProgress;
      if (p >= 1 && passStartedAt !== null) {
        telemetry.lastCompleteMs = now() - passStartedAt;
      }
    });
    obj.addEventListener("error", (event: any) => {
      telemetry.errorEvents += 1;
      failed = true;
      telemetry.lastError = describeError(event?.error ?? event);
    });
  }

  function requireInstance(): any {
    if (disposed) throw new OidnInitError("OIDN denoiser has been disposed");
    if (!instance) throw new OidnInitError("init(renderer) must be awaited before denoise/update");
    return instance;
  }

  const handle: OidnDenoiserHandle = {
    module: "three-gpu-pathtracer/webgpu",
    mode,
    weightUrls: caps.weightUrls,
    get texture() { return instance?.texture ?? null; },
    get complete() { return instance?.complete === true; },
    get running() { return instance?.running === true; },

    async init(renderer: unknown): Promise<boolean> {
      if (disposed) throw new OidnInitError("OIDN denoiser has been disposed");
      telemetry.initCalls += 1;
      rendererRef = renderer;
      instance = new OIDNDenoiser({
        initUNetFromURL,
        auxWeightsUrl,
        colorWeightsUrl,
        useAuxiliaryBuffers: useAux,
        maxTileSize: options.maxTileSize ?? null,
        dynamicTile: options.dynamicTile ?? null,
      });
      installListeners(instance);
      if (typeof instance.init === "function") instance.init(renderer);
      return true;
    },

    update(target: unknown, aux?: unknown): unknown {
      const obj = requireInstance();
      telemetry.updateCalls += 1;
      return obj.update(target, aux ?? null);
    },

    async denoise(color: unknown, albedo?: unknown, normal?: unknown): Promise<unknown> {
      const obj = requireInstance();
      const guided = useAux && albedo != null && normal != null;
      if (guided) telemetry.auxInputsUsed += 1;
      else telemetry.colorOnlyFallbacks += 1;
      telemetry.denoiseCalls += 1;
      passStartedAt = now();
      telemetry.lastOperationToQueueCompletionMs = null;
      telemetry.lastQueueDrainMs = null;
      telemetry.queueCompletionUnavailableReason = options.gpuCompletionTelemetry === true
        ? null : "disabled by caller";
      try {
        // Upstream selects the guided model only when both guides are objects.
        const result = await obj.denoise(color, guided ? albedo : null, guided ? normal : null);
        telemetry.lastDenoiseMs = now() - (passStartedAt as number);
        telemetry.lastOperationToQueueCompletionMs = null;
        telemetry.lastQueueDrainMs = null;
        if (options.gpuCompletionTelemetry === true) {
          const queue = rendererRef?.backend?.device?.queue ?? rendererRef?.device?.queue;
          if (typeof queue?.onSubmittedWorkDone === "function") {
            const drainStartedAt = now();
            try {
              await queue.onSubmittedWorkDone();
              telemetry.lastQueueDrainMs = now() - drainStartedAt;
              telemetry.lastOperationToQueueCompletionMs = now() - (passStartedAt as number);
              telemetry.queueCompletionUnavailableReason = null;
            } catch (error) {
              telemetry.queueCompletionUnavailableReason = `queue completion wait failed: ${describeError(error)}`;
            }
          } else {
            telemetry.queueCompletionUnavailableReason = "renderer does not expose a WebGPU queue with onSubmittedWorkDone()";
          }
        }
        return result;
      } catch (error) {
        failed = true;
        telemetry.lastError = describeError(error);
        telemetry.lastDenoiseMs = now() - (passStartedAt as number);
        throw error;
      }
    },

    reset(): void {
      if (instance && typeof instance.reset === "function") instance.reset();
      telemetry.resetCalls += 1;
      passStartedAt = null;
      telemetry.lastProgress = 0;
      telemetry.lastCompleteMs = null;
      telemetry.lastOperationToQueueCompletionMs = null;
      telemetry.lastQueueDrainMs = null;
      failed = false;
      telemetry.lastError = null;
    },

    dispose(): void {
      if (disposed) return;
      if (instance && typeof instance.dispose === "function") instance.dispose();
      telemetry.disposeCalls += 1;
      disposed = true;
      instance = null;
    },

    getStatus(): OidnStatus {
      return {
        status: "EXPERIMENTAL",
        available: caps.available,
        mode,
        model: mode,
        complete: handle.complete,
        running: handle.running,
        failed,
        weightUrls: caps.weightUrls,
        telemetry: { ...telemetry },
      };
    },

    getTelemetry(): OidnTelemetry { return { ...telemetry }; },
  };

  return handle;
}
