/** `physx-web/assets` — optional asset loading and GLB export.
 *
 * Three.js loaders/exporters are NEVER imported statically. Every third-party
 * module is resolved on demand through the injected `load` (default: the shared
 * `loadModule` in ./loader.js). Missing modules produce explicit typed statuses;
 * no success, data or zero-copy behaviour is fabricated.
 *
 * Physics state is untouched: loaded objects are visual-only and advisory.
 */

import { loadModule } from "./loader.js";

export type ModuleLoader = <T>(specifier: string) => Promise<T>;

export interface AssetDeps {
  /** Injectable loader for deterministic tests; defaults to `loadModule`. */
  load?: ModuleLoader;
  options?: AssetManagerOptions;
}

/** Bare specifiers resolved relative to the built dist/ tree. */
export const ASSET_MODULE_SPECIFIERS = {
  gltfLoader: "three/examples/jsm/loaders/GLTFLoader.js",
  dracoLoader: "three/examples/jsm/loaders/DRACOLoader.js",
  ktx2Loader: "three/examples/jsm/loaders/KTX2Loader.js",
  meshoptDecoder: "three/examples/jsm/libs/meshopt_decoder.module.js",
  gltfExporter: "three/examples/jsm/exporters/GLTFExporter.js",
  rgbeLoader: "three/examples/jsm/loaders/RGBELoader.js",
} as const;

/** Decoder asset directories shipped locally in `dist/decoders/`. The URLs are
 *  derived from `import.meta.url` so no CDN is mandatory and no absolute dev
 *  path is embedded; `build.mjs` copies the vendored Draco/Basis files into
 *  that directory with a layout matching each loader's expectations. */
export const ASSET_DECODER_PATHS = {
  draco: new URL("./decoders/draco/", import.meta.url).href,
  basis: new URL("./decoders/basis/", import.meta.url).href,
} as const;

export interface AssetManagerOptions {
  /** URL prefix for Draco decoder files; `null` disables Draco. */
  dracoDecoderPath?: string | null;
  /** URL prefix for Basis/KTX2 transcoder files; `null` disables KTX2. */
  ktx2TranscoderPath?: string | null;
  /** Module specifier for meshoptimizer, or `null` to disable it. */
  meshoptDecoderSpecifier?: string | null;
  /** Override individual loader/exporter specifiers. */
  loaderSpecifiers?: Partial<typeof ASSET_MODULE_SPECIFIERS>;
  /** Call KTX2Loader.detectSupport(renderer); default true, set false to skip.
   *  WebGPURenderer is supported by upstream detectSupport(). */
  ktx2DetectSupport?: boolean;
}

export type DecoderAvailability = "available" | "unavailable" | "disabled" | "unknown";

export interface AssetStatus {
  gltfLoader: DecoderAvailability;
  draco: DecoderAvailability;
  ktx2: DecoderAvailability;
  meshopt: DecoderAvailability;
  reasons: Record<string, string>;
  decoderPaths: { draco: string | null; basis: string | null };
  cacheSize: number;
  inFlight: number;
  loads: number;
  cacheHits: number;
  cancels: number;
  disposals: number;
}

export interface LoadProgress {
  loaded: number;
  total: number;
  lengthComputable?: boolean;
}

export interface LoadOptions {
  /** Progress callback forwarded from the underlying Three.js loader. */
  onProgress?: (event: LoadProgress) => void;
  /** Abort an in-flight load; `cancel(url)` also works without a signal. */
  signal?: AbortSignal;
}

export interface CacheView {
  url: string;
  refcount: number;
}

export interface AssetManager {
  load(url: string, options?: LoadOptions): Promise<unknown>;
  loadAsync(url: string, options?: LoadOptions): Promise<unknown>;
  get(url: string): unknown | undefined;
  getCache(): readonly CacheView[];
  dispose(url?: string): number;
  cancel(url?: string): number;
  getStatus(): AssetStatus;
  getTransferTelemetry(): Record<string, number | readonly string[]>;
}

export class OptionalModuleUnavailableError extends Error {
  readonly code = "OPTIONAL_MODULE_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional module "${module}" is unavailable: ${reason}. No placeholder was substituted.`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

export class AssetLoadCancelledError extends Error {
  readonly code = "ASSET_LOAD_CANCELLED" as const;
  readonly url: string;

  constructor(url: string) {
    super(`Asset load for "${url}" was cancelled.`);
    this.name = "AssetLoadCancelledError";
    this.url = url;
    Object.setPrototypeOf(this, AssetLoadCancelledError.prototype);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Accept either a class constructor or an ESM namespace `{ GLTFLoader }`. */
function ctorOf<T>(module: unknown, name: string): T | null {
  if (typeof module === "function") return module as T;
  if (module && typeof module === "object") {
    const ns = module as Record<string, unknown>;
    const candidate = ns[name] ?? ns.default;
    if (typeof candidate === "function") return candidate as T;
  }
  return null;
}

interface CacheEntry {
  value: unknown;
  refcount: number;
}

interface InFlightEntry {
  promise: Promise<unknown>;
  controller: AbortController;
  /** Direct rejection path: abort() must reject even after the entry is
   *  marked settled, otherwise cancel() would leave waiters hanging. */
  reject: (error: unknown) => void;
  settled: boolean;
  waiters: number;
}

function disposeValue(value: unknown): void {
  if (!value || typeof value !== "object") return;
  const obj = value as { dispose?: () => void; traverse?: (cb: (child: unknown) => void) => void };
  if (typeof obj.traverse === "function") {
    obj.traverse((child: unknown) => {
      const node = child as { dispose?: () => void } | null;
      if (node && typeof node.dispose === "function") node.dispose();
    });
  }
  if (typeof obj.dispose === "function") obj.dispose();
}

/** Create a refcounted asset cache backed by real Three.js loaders. */
export async function createAssetManager(
  renderer: unknown,
  deps: AssetDeps = {},
): Promise<AssetManager> {
  // RendererHandle is only a façade; KTX2Loader.detectSupport() needs the real
  // WebGPURenderer (isWebGPURenderer / hasFeature). Accept both shapes, matching
  // lighting.ts, so callers may pass the handle or the underlying renderer.
  const underlyingRenderer = ((renderer as { renderer?: unknown } | null)?.renderer ?? renderer);
  const loadDep: ModuleLoader = deps.load ?? loadModule;
  const options: AssetManagerOptions = deps.options ?? {};
  const specs = { ...ASSET_MODULE_SPECIFIERS, ...(options.loaderSpecifiers ?? {}) };

  const dracoPath = options.dracoDecoderPath === undefined ? ASSET_DECODER_PATHS.draco : options.dracoDecoderPath;
  const basisPath = options.ktx2TranscoderPath === undefined ? ASSET_DECODER_PATHS.basis : options.ktx2TranscoderPath;

  const availability: Record<string, DecoderAvailability> = {
    gltfLoader: "unknown", draco: "unknown", ktx2: "unknown", meshopt: "unknown",
  };
  const reasons: Record<string, string> = {};

  async function optional<T>(name: string, specifier: string | null): Promise<T | null> {
    if (specifier === null) {
      availability[name] = "disabled";
      reasons[name] = "disabled by options";
      return null;
    }
    try {
      const module = await loadDep<T>(specifier);
      availability[name] = "available";
      return module;
    } catch (error) {
      availability[name] = "unavailable";
      reasons[name] = errorMessage(error);
      return null;
    }
  }

  const gltfModule = await optional<unknown>("gltfLoader", specs.gltfLoader);
  const GLTFLoaderCtor = ctorOf<new () => any>(gltfModule, "GLTFLoader");
  if (!GLTFLoaderCtor) {
    throw new OptionalModuleUnavailableError(
      "gltfLoader",
      reasons.gltfLoader || "module did not export a GLTFLoader constructor",
    );
  }
  const gltf = new GLTFLoaderCtor();

  const dracoSpec = dracoPath === null ? null : specs.dracoLoader;
  const dracoModule = await optional<unknown>("draco", dracoSpec);
  const dracoCtor = ctorOf<new () => any>(dracoModule, "DRACOLoader");
  if (dracoCtor && dracoPath !== null && typeof gltf.setDRACOLoader === "function") {
    const draco = new dracoCtor();
    if (typeof draco.setDecoderPath === "function") draco.setDecoderPath(dracoPath);
    gltf.setDRACOLoader(draco);
  } else if (availability.draco === "available") {
    availability.draco = "unavailable";
    reasons.draco = "loader did not expose a usable DRACOLoader hook";
  }

  const ktx2Spec = basisPath === null ? null : specs.ktx2Loader;
  const ktx2Module = await optional<unknown>("ktx2", ktx2Spec);
  const ktx2Ctor = ctorOf<new () => any>(ktx2Module, "KTX2Loader");
  if (ktx2Ctor && basisPath !== null && typeof gltf.setKTX2Loader === "function") {
    const ktx2 = new ktx2Ctor();
    if (typeof ktx2.setTranscoderPath === "function") ktx2.setTranscoderPath(basisPath);
    if (options.ktx2DetectSupport !== false && typeof ktx2.detectSupport === "function") {
      ktx2.detectSupport(underlyingRenderer);
    }
    gltf.setKTX2Loader(ktx2);
  } else if (availability.ktx2 === "available") {
    availability.ktx2 = "unavailable";
    reasons.ktx2 = "loader did not expose a usable KTX2Loader hook";
  }

  const meshoptSpec = options.meshoptDecoderSpecifier === undefined
    ? specs.meshoptDecoder : options.meshoptDecoderSpecifier;
  const meshoptModule = await optional<unknown>("meshopt", meshoptSpec);
  if (meshoptModule && typeof gltf.setMeshoptDecoder === "function") {
    const ns = meshoptModule as Record<string, unknown>;
    const decoder = ns.MeshoptDecoder ?? ns.default ?? meshoptModule;
    gltf.setMeshoptDecoder(decoder);
  } else if (availability.meshopt === "available") {
    availability.meshopt = "unavailable";
    reasons.meshopt = "loader did not expose setMeshoptDecoder";
  }

  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, InFlightEntry>();
  const counters = { loads: 0, cacheHits: 0, cancels: 0, disposals: 0 };

  function status(): AssetStatus {
    return {
      gltfLoader: availability.gltfLoader,
      draco: availability.draco,
      ktx2: availability.ktx2,
      meshopt: availability.meshopt,
      reasons: { ...reasons },
      decoderPaths: { draco: dracoPath ?? null, basis: basisPath ?? null },
      cacheSize: cache.size,
      inFlight: inFlight.size,
      loads: counters.loads,
      cacheHits: counters.cacheHits,
      cancels: counters.cancels,
      disposals: counters.disposals,
    };
  }

  function cancel(url?: string): number {
    const keys = url === undefined ? [...inFlight.keys()] : [url];
    let count = 0;
    for (const key of keys) {
      const entry = inFlight.get(key);
      if (!entry || entry.settled) continue;
      inFlight.delete(key);
      entry.settled = true;
      entry.controller.abort();
      entry.reject(new AssetLoadCancelledError(key));
      counters.cancels++;
      count++;
    }
    return count;
  }

  function load(url: string, options: LoadOptions = {}): Promise<unknown> {
    const key = String(url);
    const cached = cache.get(key);
    if (cached) {
      cached.refcount++;
      counters.cacheHits++;
      return Promise.resolve(cached.value);
    }
    const pending = inFlight.get(key);
    if (pending && !pending.settled) {
      pending.waiters++;
      counters.cacheHits++;
      return pending.promise;
    }

    const controller = new AbortController();
    const entry: InFlightEntry = {
      promise: undefined as unknown as Promise<unknown>,
      controller,
      reject: undefined as unknown as (error: unknown) => void,
      settled: false,
      waiters: 0,
    };
    entry.promise = new Promise<unknown>((resolve, reject) => {
      entry.reject = reject;
      function settle(value: unknown): void {
        if (entry.settled) return;
        entry.settled = true;
        inFlight.delete(key);
        cache.set(key, { value, refcount: 1 + entry.waiters });
        counters.loads++;
        resolve(value);
      }
      function fail(error: unknown): void {
        if (entry.settled) return;
        entry.settled = true;
        inFlight.delete(key);
        reject(error);
      }
      try {
        gltf.load(
          key,
          settle,
          (event: LoadProgress) => { options.onProgress?.(event); },
          fail,
        );
      } catch (error) {
        fail(error);
      }
      controller.signal.addEventListener("abort", () => {
        fail(new AssetLoadCancelledError(key));
      }, { once: true });
    });
    inFlight.set(key, entry);

    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
    return entry.promise;
  }

  function dispose(url?: string): number {
    if (url !== undefined) {
      cancel(url);
      const entry = cache.get(url);
      if (!entry) return 0;
      entry.refcount--;
      if (entry.refcount > 0) return 0;
      cache.delete(url);
      disposeValue(entry.value);
      counters.disposals++;
      return 1;
    }
    cancel();
    let count = 0;
    for (const [key, entry] of cache) {
      disposeValue(entry.value);
      cache.delete(key);
      counters.disposals++;
      count++;
    }
    return count;
  }

  return {
    load,
    loadAsync: load,
    get(url: string): unknown | undefined {
      return cache.get(String(url))?.value;
    },
    getCache(): readonly CacheView[] {
      return [...cache.entries()].map(([url, entry]) => ({ url, refcount: entry.refcount }));
    },
    dispose,
    cancel,
    getStatus: status,
    getTransferTelemetry(): Record<string, number | readonly string[]> {
      return {
        loads: counters.loads,
        cacheHits: counters.cacheHits,
        cancels: counters.cancels,
        disposals: counters.disposals,
        // Asset loading transfers bytes into JS memory; no direct GPU path is proven here.
        gpuReadbacks: 0,
        gpuUploads: 0,
        zeroCopyPaths: [],
      };
    },
  };
}

export interface ExportGLBOptions {
  /** GLTFExporter.parse options; defaults are fixed for deterministic output. */
  binary?: boolean;
  onlyVisible?: boolean;
  truncateDrawRange?: boolean;
  includeCustomExtensions?: boolean;
}

/** Serialise a scene to GLB bytes. The export is a full in-memory copy and is
 *  reported as such; it is never claimed to be zero-copy. */
export async function exportGLB(
  scene: unknown,
  deps: { load?: ModuleLoader; options?: ExportGLBOptions } = {},
): Promise<Uint8Array> {
  const load: ModuleLoader = deps.load ?? loadModule;
  let exporterModule: unknown;
  try {
    exporterModule = await load<unknown>(ASSET_MODULE_SPECIFIERS.gltfExporter);
  } catch (error) {
    throw new OptionalModuleUnavailableError("gltfExporter", errorMessage(error));
  }
  const ExporterCtor = ctorOf<new () => any>(exporterModule, "GLTFExporter");
  if (!ExporterCtor) {
    throw new OptionalModuleUnavailableError("gltfExporter", "module did not export a GLTFExporter constructor");
  }
  const opts: ExportGLBOptions = {
    binary: true,
    onlyVisible: true,
    truncateDrawRange: true,
    includeCustomExtensions: false,
    ...(deps.options ?? {}),
  };
  const exporter = new ExporterCtor();
  return new Promise<Uint8Array>((resolve, reject) => {
    try {
      exporter.parse(
        scene,
        (result: ArrayBuffer | Uint8Array) => {
          if (result instanceof Uint8Array) resolve(result);
          else if (result instanceof ArrayBuffer) resolve(new Uint8Array(result));
          else reject(new TypeError("GLTFExporter returned an unexpected result type"));
        },
        (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
        opts,
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
