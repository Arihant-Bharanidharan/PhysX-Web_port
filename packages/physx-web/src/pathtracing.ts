/** `physx-web/pathtracing` — OPTIONAL, EXPERIMENTAL three-gpu-pathtracer control.
 *
 * This module is a lazy ESM entry. Importing it does NOT import Three.js,
 * three-gpu-pathtracer, xatlas-web or three-mesh-bvh; every third-party module is
 * fetched on demand through `loadModule` (or an injected `load` for tests).
 *
 * HONESTY CONTRACT (frozen M31.1 contract §6, capsule invariant):
 *   - Import success is NOT capability success. An import probe can only say a
 *     module resolved; it can never qualify WebGPU path tracing. Consequently
 *     `getPathTracingStatus()` NEVER returns "VERIFIED". Only a real-browser CDP
 *     gate that executes and measures a path-traced frame could do that, and this
 *     module does not run such a gate.
 *   - Missing / incompatible dependencies return an explicit status or null,
 *     never a fabricated renderer or a fake PASS.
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
  disposeCalls: number;
}

export interface PathTracer {
  readonly module: "three-gpu-pathtracer";
  setQuality(quality: PathTracingQuality): void;
  render(): void;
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

/** Modules whose resolution is probed. Resolution != qualification. */
export const PATH_TRACING_MODULES = ["three-gpu-pathtracer", "xatlas-web", "three-mesh-bvh"] as const;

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
 *  - The status is "EXPERIMENTAL" at best. "VERIFIED" is deliberately
 *    unreachable from this function: there is no executed/measured frame here.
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
    "three-gpu-pathtracer WebGPU support and stability with three@0.187.0 are not qualified in this environment; " +
    "a real-browser CDP gate that executes and measures a path-traced frame is required before VERIFIED.",
  );
  reasons.push("An import probe alone can never produce VERIFIED; this function has no rendering or measurement path.");

  const status: PathTracingStatusValue = blockers.length > 0 ? "BLOCKED" : "EXPERIMENTAL";
  return { status, blockers, reasons };
}

export interface PathTracerOptions {
  /** Initial quality profile; applied on construction. */
  quality?: PathTracingQuality;
  /** Receives the explicit status on both the success and the null (unavailable) path. */
  onStatus?: (status: PathTracingStatus) => void;
}

function constructorOptions(opts: PathTracerOptions): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...opts };
  delete copy.onStatus;
  delete copy.quality;
  return copy;
}

/** Create an experimental path-tracer wrapper around the Lane-A renderer.
 *
 *  Returns `null` (never a fake renderer) when the path-tracing deps are
 *  unavailable or the loaded module does not expose a usable renderer class.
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
    mod = await load<any>("three-gpu-pathtracer");
  } catch (error) {
    const status: PathTracingStatus = {
      status: "BLOCKED",
      blockers: [`three-gpu-pathtracer: ${describeError(error)}`],
      reasons: ["Failed to load path-tracer renderer at construction time; no renderer was fabricated."],
    };
    withStatus(status, opts);
    return null;
  }

  const RendererCtor: unknown =
    mod?.PathTracingRenderer ??
    mod?.WebGLPathTracer ??
    mod?.default?.PathTracingRenderer ??
    mod?.default?.WebGLPathTracer;
  if (typeof RendererCtor !== "function") {
    const status: PathTracingStatus = {
      status: "BLOCKED",
      blockers: ["three-gpu-pathtracer: no PathTracingRenderer/WebGLPathTracer constructor export"],
      reasons: ["Loaded module did not expose a usable renderer class; no renderer was fabricated."],
    };
    withStatus(status, opts);
    return null;
  }

  let instance: any;
  try {
    instance = new (RendererCtor as new (args: Record<string, unknown>) => any)({
      renderer,
      ...constructorOptions(opts),
    });
  } catch (error) {
    const status: PathTracingStatus = {
      status: "BLOCKED",
      blockers: [`three-gpu-pathtracer constructor: ${describeError(error)}`],
      reasons: ["Path-tracer renderer construction threw; no renderer was fabricated."],
    };
    withStatus(status, opts);
    return null;
  }

  const experimental: PathTracingStatus = {
    status: "EXPERIMENTAL",
    blockers: [],
    reasons: [
      "PathTracer constructed from three-gpu-pathtracer; browser WebGPU qualification and stability with three@0.187.0 were NOT executed here.",
      "Construction / import never yields VERIFIED; a real-browser CDP gate with measured frames is required.",
    ],
  };
  withStatus(experimental, opts);

  let disposed = false;
  const telemetry: PathTracerTelemetry = { renderCalls: 0, qualityChanges: 0, disposeCalls: 0 };
  let quality: PathTracingQuality | null = null;

  function applyQuality(next: PathTracingQuality): void {
    quality = next;
    telemetry.qualityChanges += 1;
    // Advisory: apply to the real object when it exposes a matching hook; a
    // missing hook does not turn this into a verified capability.
    try {
      if (typeof instance?.setQuality === "function") instance.setQuality(QUALITY_PROFILES[next]);
      else if (typeof instance?.setDefine === "function") {
        instance.setDefine?.("samples", QUALITY_PROFILES[next].samples);
      }
    } catch {
      /* advisory only; recorded as a quality change regardless */
    }
  }

  const tracer: PathTracer = {
    module: "three-gpu-pathtracer",
    setQuality(next: PathTracingQuality): void {
      if (!Object.prototype.hasOwnProperty.call(QUALITY_PROFILES, next)) {
        throw new Error(`Unknown path-tracing quality: ${String(next)}`);
      }
      applyQuality(next);
    },
    render(): void {
      if (disposed) return;
      telemetry.renderCalls += 1;
      const fn = instance?.render;
      if (typeof fn === "function") fn.call(instance);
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
  // `quality` is tracked locally for diagnostics; no fabricated capability is
  // derived from it. Silence the unused-local warning in strict builds.
  void quality;
  return tracer;
}
