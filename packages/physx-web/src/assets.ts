/** `physx-web/assets` — optional asset loading and export.
 *
 * Three.js loaders/exporters are NEVER imported statically. Every third-party
 * module is resolved on demand through the injected `load` (default: the shared
 * `loadModule` in ./loader.js). Missing modules produce explicit typed statuses;
 * no success, data or zero-copy behaviour is fabricated.
 *
 * Physics state is untouched: loaded objects are visual-only and advisory.
 * Collider cooking calls the real `geometry.createCollider()` with a caller
 * supplied PhysX cooker; it never synthesises physics shapes in JavaScript.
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
  fbxLoader: "three/examples/jsm/loaders/FBXLoader.js",
  objLoader: "three/examples/jsm/loaders/OBJLoader.js",
  mtlLoader: "three/examples/jsm/loaders/MTLLoader.js",
  stlLoader: "three/examples/jsm/loaders/STLLoader.js",
  plyLoader: "three/examples/jsm/loaders/PLYLoader.js",
  colladaLoader: "three/examples/jsm/loaders/ColladaLoader.js",
  threeMFLoader: "three/examples/jsm/loaders/3MFLoader.js",
  usdLoader: "three/examples/jsm/loaders/USDLoader.js",
  usdzLoader: "three/examples/jsm/loaders/USDZLoader.js",
  bvhLoader: "three/examples/jsm/loaders/BVHLoader.js",
  vrmlLoader: "three/examples/jsm/loaders/VRMLLoader.js",
  objExporter: "three/examples/jsm/exporters/OBJExporter.js",
  stlExporter: "three/examples/jsm/exporters/STLExporter.js",
  plyExporter: "three/examples/jsm/exporters/PLYExporter.js",
  usdzExporter: "three/examples/jsm/exporters/USDZExporter.js",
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

/** Formats the universal manager can recognise from a URL extension. */
export type AssetFormat =
  | "gltf" | "glb" | "fbx" | "obj" | "mtl" | "stl" | "ply"
  | "dae" | "3mf" | "usd" | "usdz" | "bvh" | "vrml";

/** Formats with a real upstream Three.js exporter in the installed tree. */
export type ExportFormat = "glb" | "gltf" | "obj" | "stl" | "ply" | "usdz";

export interface UniversalLoadOptions extends LoadOptions {
  /** Override extension sniffing (also available via `detectFormat`). */
  format?: AssetFormat;
}

export interface UniversalAssetStatus extends AssetStatus {
  /** Per import-format availability, including GLB/GLTF. */
  formats: Record<AssetFormat, DecoderAvailability>;
  /** Per export-format availability (updated when an exporter is used). */
  exportFormats: Record<ExportFormat, DecoderAvailability>;
}

export interface UniversalAssetManager extends AssetManager {
  supportedFormats(): readonly AssetFormat[];
  supportedExportFormats(): readonly ExportFormat[];
  exportAsset(
    scene: unknown,
    format: ExportFormat,
    options?: { binary?: boolean; onDone?: (data: Uint8Array | string) => void },
  ): Promise<Uint8Array | string>;
  cookColliders(
    object: unknown,
    cooker: import("./geometry.js").TriangleMeshCooker,
  ): Promise<import("./geometry.js").CookedCollider[]>;
  detectFormat(url: string, explicit?: AssetFormat): AssetFormat;
  load(url: string, options?: UniversalLoadOptions): Promise<unknown>;
  getStatus(): UniversalAssetStatus;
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

/** Resolve an optional module once, recording honest availability/reasons. */
async function tryOptionalModule<T>(
  loadDep: ModuleLoader,
  availability: Record<string, DecoderAvailability>,
  reasons: Record<string, string>,
  name: string,
  specifier: string | null,
): Promise<T | null> {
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

interface GLTFSetup {
  gltf: any;
  dracoPath: string | null | undefined;
  basisPath: string | null | undefined;
}

/** Shared GLTF setup (Draco/KTX2/meshopt are GLTF-only hooks). */
async function setupGLTFLoader(
  underlyingRenderer: unknown,
  loadDep: ModuleLoader,
  options: AssetManagerOptions,
  specs: typeof ASSET_MODULE_SPECIFIERS,
  availability: Record<string, DecoderAvailability>,
  reasons: Record<string, string>,
): Promise<GLTFSetup> {
  const dracoPath = options.dracoDecoderPath === undefined ? ASSET_DECODER_PATHS.draco : options.dracoDecoderPath;
  const basisPath = options.ktx2TranscoderPath === undefined ? ASSET_DECODER_PATHS.basis : options.ktx2TranscoderPath;

  const gltfModule = await tryOptionalModule<unknown>(loadDep, availability, reasons, "gltfLoader", specs.gltfLoader);
  const GLTFLoaderCtor = ctorOf<new () => any>(gltfModule, "GLTFLoader");
  if (!GLTFLoaderCtor) {
    throw new OptionalModuleUnavailableError(
      "gltfLoader",
      reasons.gltfLoader || "module did not export a GLTFLoader constructor",
    );
  }
  const gltf = new GLTFLoaderCtor();

  const dracoSpec = dracoPath === null ? null : specs.dracoLoader;
  const dracoModule = await tryOptionalModule<unknown>(loadDep, availability, reasons, "draco", dracoSpec);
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
  const ktx2Module = await tryOptionalModule<unknown>(loadDep, availability, reasons, "ktx2", ktx2Spec);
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
  const meshoptModule = await tryOptionalModule<unknown>(loadDep, availability, reasons, "meshopt", meshoptSpec);
  if (meshoptModule && typeof gltf.setMeshoptDecoder === "function") {
    const ns = meshoptModule as Record<string, unknown>;
    const decoder = ns.MeshoptDecoder ?? ns.default ?? meshoptModule;
    gltf.setMeshoptDecoder(decoder);
  } else if (availability.meshopt === "available") {
    availability.meshopt = "unavailable";
    reasons.meshopt = "loader did not expose setMeshoptDecoder";
  }

  return { gltf, dracoPath, basisPath };
}

interface CacheCoreConfig {
  availability: Record<string, DecoderAvailability>;
  reasons: Record<string, string>;
  decoderPaths: { draco: string | null; basis: string | null };
  loadImpl: (
    key: string,
    options: LoadOptions,
    handlers: {
      settle: (value: unknown) => void;
      progress: (event: LoadProgress) => void;
      fail: (error: unknown) => void;
    },
  ) => void;
  statusExtras?: () => Record<string, unknown>;
}

/** Refcounted cache + progress/abort/dispose machinery shared by both managers. */
function createCacheCore(cfg: CacheCoreConfig): AssetManager {
  const { availability, reasons, decoderPaths, loadImpl } = cfg;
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
      decoderPaths: { draco: decoderPaths.draco ?? null, basis: decoderPaths.basis ?? null },
      cacheSize: cache.size,
      inFlight: inFlight.size,
      loads: counters.loads,
      cacheHits: counters.cacheHits,
      cancels: counters.cancels,
      disposals: counters.disposals,
      ...(cfg.statusExtras?.() ?? {}),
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
        loadImpl(key, options, {
          settle,
          progress: (event: LoadProgress) => { options.onProgress?.(event); },
          fail,
        });
      } catch (error) {
        fail(error);
      }
      controller.signal.addEventListener("abort", () => {
        // Explicit cancel() marks the entry settled and counts it itself. A
        // caller-supplied AbortSignal reaches here with a live load, so count
        // that cancellation too instead of reporting it only as a failure.
        if (!entry.settled) counters.cancels++;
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

  const availability: Record<string, DecoderAvailability> = {
    gltfLoader: "unknown", draco: "unknown", ktx2: "unknown", meshopt: "unknown",
  };
  const reasons: Record<string, string> = {};
  const { gltf, dracoPath, basisPath } = await setupGLTFLoader(
    underlyingRenderer, loadDep, options, specs, availability, reasons,
  );

  return createCacheCore({
    availability,
    reasons,
    decoderPaths: { draco: dracoPath ?? null, basis: basisPath ?? null },
    loadImpl: (key, opts, handlers) => {
      gltf.load(
        key,
        (value: unknown) => handlers.settle(value),
        (event: LoadProgress) => handlers.progress(event),
        (error: unknown) => handlers.fail(error),
      );
    },
  });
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

/* ============================ Lane B: universal import/export ============================ */

const ASSET_FORMATS: readonly AssetFormat[] = [
  "gltf", "glb", "fbx", "obj", "mtl", "stl", "ply", "dae", "3mf", "usd", "usdz", "bvh", "vrml",
];
const EXPORT_FORMATS: readonly ExportFormat[] = ["glb", "gltf", "obj", "stl", "ply", "usdz"];

interface LoaderSpecInfo {
  specKey: keyof typeof ASSET_MODULE_SPECIFIERS;
  ctorName: string;
}

/** The real constructor exported by each installed three.js loader addon.
 *  Note: 3MFLoader.js exports `ThreeMFLoader`, not `3MFLoader`. */
const LOADER_INFO: Record<AssetFormat, LoaderSpecInfo> = {
  gltf: { specKey: "gltfLoader", ctorName: "GLTFLoader" },
  glb: { specKey: "gltfLoader", ctorName: "GLTFLoader" },
  fbx: { specKey: "fbxLoader", ctorName: "FBXLoader" },
  obj: { specKey: "objLoader", ctorName: "OBJLoader" },
  mtl: { specKey: "mtlLoader", ctorName: "MTLLoader" },
  stl: { specKey: "stlLoader", ctorName: "STLLoader" },
  ply: { specKey: "plyLoader", ctorName: "PLYLoader" },
  dae: { specKey: "colladaLoader", ctorName: "ColladaLoader" },
  "3mf": { specKey: "threeMFLoader", ctorName: "ThreeMFLoader" },
  usd: { specKey: "usdLoader", ctorName: "USDLoader" },
  usdz: { specKey: "usdzLoader", ctorName: "USDZLoader" },
  bvh: { specKey: "bvhLoader", ctorName: "BVHLoader" },
  vrml: { specKey: "vrmlLoader", ctorName: "VRMLLoader" },
};

const EXTENSION_FORMAT: Record<string, AssetFormat> = {
  gltf: "gltf", glb: "glb", fbx: "fbx", obj: "obj", mtl: "mtl", stl: "stl", ply: "ply",
  dae: "dae", "3mf": "3mf", usd: "usd", usda: "usd", usdc: "usd", usdz: "usdz",
  bvh: "bvh", wrl: "vrml", vrml: "vrml",
};

function detectAssetFormat(url: string, explicit?: AssetFormat): AssetFormat {
  if (explicit !== undefined) {
    if (!Object.prototype.hasOwnProperty.call(LOADER_INFO, explicit)) {
      throw new TypeError(`Unsupported asset format "${explicit}"`);
    }
    return explicit;
  }
  const clean = String(url).split(/[?#]/, 1)[0] ?? "";
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  if (dot < 0) throw new TypeError(`Cannot detect asset format from URL "${url}" (no extension)`);
  const ext = base.slice(dot + 1).toLowerCase();
  const format = EXTENSION_FORMAT[ext];
  if (!format) throw new TypeError(`Unsupported asset extension ".${ext}" in "${url}"`);
  return format;
}

/** Derive the sibling MTL URL from an OBJ URL, preserving its relative base. */
function siblingMTL(url: string): string | null {
  const clean = String(url).split(/[?#]/, 1)[0] ?? "";
  const slash = clean.lastIndexOf("/");
  const base = clean.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  if (dot < 0) return null;
  return `${clean.slice(0, slash + 1)}${base.slice(0, dot)}.mtl`;
}

interface ThreeLoaderLike {
  load(
    url: string,
    onLoad: (value: unknown) => void,
    onProgress?: (event: unknown) => void,
    onError?: (error: unknown) => void,
  ): void;
  setMaterials?: (materials: unknown) => void;
}

/** Resolve a real Three.js exporter constructor through the injected loader. */
async function exporterCtor<T>(
  load: ModuleLoader,
  specKey: keyof typeof ASSET_MODULE_SPECIFIERS,
  moduleName: string,
  ctorName: string,
): Promise<T> {
  let module: unknown;
  try {
    module = await load<unknown>(ASSET_MODULE_SPECIFIERS[specKey]);
  } catch (error) {
    throw new OptionalModuleUnavailableError(moduleName, errorMessage(error));
  }
  const ctor = ctorOf<new () => any>(module, ctorName);
  if (!ctor) {
    throw new OptionalModuleUnavailableError(moduleName, `module did not export a ${ctorName} constructor`);
  }
  return ctor as T;
}

function normalizeExportResult(value: unknown): Uint8Array | string {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof DataView) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  throw new TypeError("Exporter returned an unexpected result type (expected string, ArrayBuffer, DataView or Uint8Array)");
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Standalone real exporter dispatch. GLB delegates to the existing exportGLB. */
export async function exportAsset(
  scene: unknown,
  format: ExportFormat,
  deps: { load?: ModuleLoader; options?: Record<string, unknown> } = {},
): Promise<Uint8Array | string> {
  const load: ModuleLoader = deps.load ?? loadModule;
  const options = deps.options ?? {};
  const binary = options.binary === true;
  const onDone = typeof options.onDone === "function"
    ? options.onDone as (data: Uint8Array | string) => void
    : undefined;

  let data: Uint8Array | string;
  switch (format) {
    case "glb": {
      data = await exportGLB(scene, { load, options: { ...(options as ExportGLBOptions), binary: true } });
      break;
    }
    case "gltf": {
      const Exporter = await exporterCtor<new () => any>(load, "gltfExporter", "gltfExporter", "GLTFExporter");
      const exporter = new Exporter();
      const opts = { ...options, binary: false, onlyVisible: true, truncateDrawRange: true };
      const result = await new Promise<unknown>((resolve, reject) => {
        try {
          exporter.parse(
            scene,
            resolve,
            (error: unknown) => reject(asError(error)),
            opts,
          );
        } catch (error) {
          reject(asError(error));
        }
      });
      // Three's non-binary GLTFExporter yields a JSON object, not a string.
      data = typeof result === "string" ? result : JSON.stringify(result);
      break;
    }
    case "obj": {
      const Exporter = await exporterCtor<new () => any>(load, "objExporter", "objExporter", "OBJExporter");
      data = normalizeExportResult(new Exporter().parse(scene));
      break;
    }
    case "stl": {
      const Exporter = await exporterCtor<new () => any>(load, "stlExporter", "stlExporter", "STLExporter");
      data = normalizeExportResult(new Exporter().parse(scene, { binary }));
      break;
    }
    case "ply": {
      const Exporter = await exporterCtor<new () => any>(load, "plyExporter", "plyExporter", "PLYExporter");
      // Pass no onDone: three schedules it via requestAnimationFrame, while the
      // exporter returns the real result synchronously. We notify once below.
      data = normalizeExportResult(new Exporter().parse(scene, undefined, { binary }));
      break;
    }
    case "usdz": {
      const Exporter = await exporterCtor<new () => any>(load, "usdzExporter", "usdzExporter", "USDZExporter");
      const exporter = new Exporter();
      const result = await new Promise<unknown>((resolve, reject) => {
        try {
          if (typeof exporter.parseAsync === "function") {
            exporter.parseAsync(scene, options).then(resolve, (error: unknown) => reject(asError(error)));
          } else {
            exporter.parse(scene, resolve, (error: unknown) => reject(asError(error)), options);
          }
        } catch (error) {
          reject(asError(error));
        }
      });
      data = normalizeExportResult(result);
      break;
    }
    default:
      throw new TypeError(`Unsupported export format "${String(format)}"`);
  }

  onDone?.(data);
  return data;
}

/* ---- real mesh geometry extraction for collider cooking (no physics in JS) ---- */

interface GeometryAttributeLike {
  count: number;
  itemSize?: number;
  getX(index: number): number;
  getY(index: number): number;
  getZ(index: number): number;
}

interface BufferGeometryLike {
  attributes?: { position?: GeometryAttributeLike };
  index?: { count: number; getX(index: number): number } | null;
}

interface MeshNodeLike {
  isMesh?: boolean;
  geometry?: BufferGeometryLike;
  matrixWorld?: { elements: ArrayLike<number> };
  children?: unknown[];
  updateWorldMatrix?: (updateParents: boolean, updateChildren: boolean) => void;
  updateMatrixWorld?: (force?: boolean) => void;
  traverse?: (callback: (node: unknown) => void) => void;
}

interface TriangleSoup {
  vertices: Float32Array;
  indices: Uint32Array;
}

function collectNodes(root: unknown): unknown[] {
  if (!root || typeof root !== "object") return [];
  const node = root as MeshNodeLike;
  if (typeof node.traverse === "function") {
    const nodes: unknown[] = [];
    node.traverse((child: unknown) => nodes.push(child));
    return nodes;
  }
  const nodes: unknown[] = [root];
  const walk = (children: unknown[] | undefined): void => {
    for (const child of children ?? []) {
      nodes.push(child);
      if (child && typeof child === "object") walk((child as MeshNodeLike).children);
    }
  };
  walk(node.children);
  return nodes;
}

function soupFromMesh(node: unknown): TriangleSoup | null {
  if (!node || typeof node !== "object") return null;
  const mesh = node as MeshNodeLike;
  const geometry = mesh.geometry;
  const position = geometry?.attributes?.position;
  if (!position || typeof position.count !== "number" || position.count < 3) return null;
  if (typeof position.getX !== "function" || typeof position.getY !== "function" || typeof position.getZ !== "function") {
    return null;
  }

  if (typeof mesh.updateWorldMatrix === "function") mesh.updateWorldMatrix(true, false);
  else if (typeof mesh.updateMatrixWorld === "function") mesh.updateMatrixWorld(true);
  const e = mesh.matrixWorld?.elements;

  const vertices = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const o = i * 3;
    if (!e) {
      vertices[o] = x;
      vertices[o + 1] = y;
      vertices[o + 2] = z;
    } else {
      // three.js Matrix4.elements is column-major.
      vertices[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      vertices[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      vertices[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
  }

  const index = geometry?.index;
  const triangleCount = index ? Math.floor(index.count / 3) : Math.floor(position.count / 3);
  if (triangleCount === 0) return null;
  const indices = new Uint32Array(triangleCount * 3);
  for (let i = 0; i < indices.length; i++) {
    const value = index ? index.getX(i) : i;
    if (!Number.isInteger(value) || value < 0 || value >= position.count) {
      throw new TypeError(`Mesh index ${i} (${value}) is out of range for ${position.count} vertices`);
    }
    indices[i] = value;
  }
  return { vertices, indices };
}

/** Cook REAL world-transformed triangle geometry through the real geometry
 *  engine and a caller-supplied PhysX cooker. Never fabricates a collider. */
export async function cookAssetColliders(
  object: unknown,
  cooker: import("./geometry.js").TriangleMeshCooker,
  deps: { load?: ModuleLoader } = {},
): Promise<import("./geometry.js").CookedCollider[]> {
  const geometry = await import("./geometry.js");
  if (!cooker || typeof cooker.addTriangleMesh !== "function") {
    throw new geometry.GeometryUnavailableError(
      "physx-cooking",
      "cookAssetColliders requires a real TriangleMeshCooker (e.g. WasmSession.addTriangleMesh); no collider was fabricated",
    );
  }

  const soups: TriangleSoup[] = [];
  for (const node of collectNodes(object)) {
    const soup = soupFromMesh(node);
    if (soup) soups.push(soup);
  }
  if (soups.length === 0) {
    throw new geometry.GeometryUnavailableError(
      "asset-geometry",
      "no real triangle mesh geometry found in the supplied object; no collider was fabricated",
    );
  }

  const engine = await geometry.createGeometryEngine(deps.load ? { load: deps.load } : {});
  const colliders: import("./geometry.js").CookedCollider[] = [];
  for (const soup of soups) {
    colliders.push(await engine.createCollider(soup, cooker));
  }
  return colliders;
}

/** Create a universal asset manager using real, format-specific addons. */
export async function createUniversalAssetManager(
  renderer: unknown,
  deps: AssetDeps = {},
): Promise<UniversalAssetManager> {
  const underlyingRenderer = ((renderer as { renderer?: unknown } | null)?.renderer ?? renderer);
  const loadDep: ModuleLoader = deps.load ?? loadModule;
  const options: AssetManagerOptions = deps.options ?? {};
  const specs = { ...ASSET_MODULE_SPECIFIERS, ...(options.loaderSpecifiers ?? {}) };

  const availability: Record<string, DecoderAvailability> = {
    gltfLoader: "unknown", draco: "unknown", ktx2: "unknown", meshopt: "unknown",
  };
  const reasons: Record<string, string> = {};
  const { gltf, dracoPath, basisPath } = await setupGLTFLoader(
    underlyingRenderer, loadDep, options, specs, availability, reasons,
  );

  const formatAvailability = {} as Record<AssetFormat, DecoderAvailability>;
  for (const format of ASSET_FORMATS) formatAvailability[format] = "unknown";
  formatAvailability.gltf = availability.gltfLoader;
  formatAvailability.glb = availability.gltfLoader;
  const formatReasons: Record<string, string> = {};
  const loaderCtors = new Map<AssetFormat, new () => ThreeLoaderLike>();

  // Probe each non-GLTF loader addon once. A missing module is recorded as
  // unavailable and is never exposed as a usable constructor.
  for (const format of ASSET_FORMATS) {
    if (format === "gltf" || format === "glb") continue;
    const info = LOADER_INFO[format];
    const module = await tryOptionalModule<unknown>(
      loadDep,
      formatAvailability as Record<string, DecoderAvailability>,
      formatReasons,
      format,
      specs[info.specKey],
    );
    const ctor = ctorOf<new () => ThreeLoaderLike>(module, info.ctorName);
    if (ctor) loaderCtors.set(format, ctor);
    else {
      formatAvailability[format] = "unavailable";
      formatReasons[format] = formatReasons[format]
        ?? `module did not export a ${info.ctorName} constructor`;
    }
  }

  const exportAvailability = {} as Record<ExportFormat, DecoderAvailability>;
  for (const format of EXPORT_FORMATS) exportAvailability[format] = "unknown";

  const detectFormat = (url: string, explicit?: AssetFormat): AssetFormat => detectAssetFormat(url, explicit);

  const loaderFor = (format: AssetFormat): ThreeLoaderLike => {
    if (format === "gltf" || format === "glb") return gltf as ThreeLoaderLike;
    const ctor = loaderCtors.get(format);
    if (!ctor) {
      throw new OptionalModuleUnavailableError(
        format,
        formatReasons[format] ?? "no usable loader constructor was resolved",
      );
    }
    return new ctor();
  };

  const loadSiblingMaterials = async (url: string): Promise<unknown | null> => {
    const mtlUrl = siblingMTL(url);
    if (!mtlUrl) return null;
    try {
      const mtlLoader = loaderFor("mtl");
      return await new Promise<unknown>((resolve, reject) => {
        mtlLoader.load(mtlUrl, resolve, undefined, reject);
      });
    } catch (error) {
      formatReasons.objMtl = errorMessage(error);
      return null;
    }
  };

  const core = createCacheCore({
    availability,
    reasons,
    decoderPaths: { draco: dracoPath ?? null, basis: basisPath ?? null },
    statusExtras: () => ({
      formats: { ...formatAvailability },
      exportFormats: { ...exportAvailability },
      reasons: { ...reasons, ...formatReasons },
    }),
    loadImpl: (key, opts, handlers) => {
      void (async (): Promise<void> => {
        const format = detectFormat(key, (opts as UniversalLoadOptions).format);
        const loader = loaderFor(format);
        // MTLLoader must finish before OBJLoader parses: real sibling URL.
        if (format === "obj") {
          const materials = await loadSiblingMaterials(key);
          if (materials && typeof loader.setMaterials === "function") loader.setMaterials(materials);
        }
        loader.load(
          key,
          (value: unknown) => handlers.settle(value),
          (event: unknown) => handlers.progress(event as LoadProgress),
          (error: unknown) => handlers.fail(error),
        );
      })().catch((error: unknown) => handlers.fail(error));
    },
  });

  const manager: UniversalAssetManager = {
    ...core,
    load: (url, opts) => core.load(url, opts),
    loadAsync: (url, opts) => core.load(url, opts),
    getStatus: () => core.getStatus() as UniversalAssetStatus,
    supportedFormats: () => ASSET_FORMATS.filter(
      (format) => format === "gltf" || format === "glb" || loaderCtors.has(format),
    ),
    supportedExportFormats: () => [...EXPORT_FORMATS],
    detectFormat,
    exportAsset: async (scene, format, opts) => {
      try {
        const data = await exportAsset(scene, format, {
          load: loadDep,
          options: opts as Record<string, unknown> | undefined,
        });
        exportAvailability[format] = "available";
        return data;
      } catch (error) {
        if (error instanceof OptionalModuleUnavailableError) {
          exportAvailability[format] = "unavailable";
          formatReasons[`export:${format}`] = error.reason;
        }
        throw error;
      }
    },
    cookColliders: (object, cooker) => cookAssetColliders(object, cooker, { load: loadDep }),
  };
  return manager;
}
