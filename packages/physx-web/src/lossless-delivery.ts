/** Strict, browser-native delivery of canonical asset bytes. This prepares
 * verified bytes for the existing asset decoders and M29 region scheduler; it
 * does not parse assets, simulate physics, or invent a second world manager. */

import { loadModule } from './loader.js';

export type LosslessEncoding = "identity" | "gzip" | "zstd" | "meshopt";
const MAX_CHUNK_BYTES = 256 * 1024 * 1024;

export interface DeliveryAsset {
  id: string;
  url: string;
  /** SHA-256 of canonical bytes, after decoding. Lowercase hexadecimal. */
  sha256: string;
  byteLength: number;
  /** Optional compressed size enables byte-range recovery after an interruption. */
  encodedByteLength?: number;
  /** Vertex record size for lossless Meshoptimizer vertex streams. */
  meshoptStride?: number;
  encoding: LosslessEncoding;
  dependencies?: readonly string[];
}

export interface DeliveryRegion {
  id: string;
  /** Collision/navigation and other assets needed before simulation activation. */
  required: readonly string[];
  /** Optional visual/audio assets may finish after activation. */
  optional?: readonly string[];
}

export interface DeliveryManifest {
  version: 1;
  assets: readonly DeliveryAsset[];
  regions: readonly DeliveryRegion[];
}

export type DeliveryResourceProfile = 'auto' | 'integrated' | 'discrete' | 'desktop';

export interface DeliveryFrameMetrics {
  frameIntervalMs?: number;
  simulationMs?: number;
  stateReadbackMs?: number;
  renderSubmitMs?: number;
  memoryUsedBytes?: number;
  memoryLimitBytes?: number;
}

export interface DeliveryOptions {
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
  maxConcurrent?: number;
  /** Maximum queued downloads; callers receive a capacity error when full. */
  maxPending?: number;
  cacheBudgetBytes?: number;
  /** Conservative reservation for simultaneous download/decode/copy buffers. */
  transientBudgetBytes?: number;
  maxAssetBytes?: number;
  /** Optional caller-owned persistent cache; corrupt entries are discarded. */
  persistentCache?: import('./asset-cache.js').AssetCache;
  /** Automatic presets; explicit concurrency and memory budgets take precedence. */
  resourceProfile?: DeliveryResourceProfile;
  /** Fixed is intended for controlled comparisons; adaptive is the production default. */
  backgroundPolicy?: 'adaptive' | 'fixed';
  /** Maximum simultaneous predictive/background assets; urgency keeps a foreground lane. */
  maxBackgroundConcurrency?: number;
  /** Bound reserved transfer/decode/cache bytes for predictive/background tasks. */
  maxBackgroundBytesInFlight?: number;
  /** Starvation bound for deferred optional work, in milliseconds. */
  maxBackgroundDeferralMs?: number;
  /** Frame-time target used by adaptive background scheduling. */
  frameBudgetMs?: number;
  /** Auto uses a bounded module Worker when supported; main is an explicit fallback. */
  gzipMode?: 'auto' | 'worker' | 'main';
  zstdMode?: 'auto' | 'worker' | 'main';
  meshoptMode?: 'auto' | 'worker' | 'main';
  /** Maximum retries after a network interruption; byte-range resume requires encodedByteLength. */
  downloadRetries?: number;
}

export interface DeliveryTelemetry {
  transferredBytes: number;
  decodedBytes: number;
  cacheBytes: number;
  cacheHits: number;
  requests: number;
  integrityFailures: number;
  activeRequests: number;
  queuedRequests: number;
  outstandingLoads: number;
  reservedTransientBytes: number;
  transientBudgetBytes: number;
  persistentHits: number;
  persistentFailures: number;
  workerDecodes: number;
  mainThreadDecodes: number;
  workerDecodedBytes: number;
  /** In-flight transferred input plus declared output buffers, excluding codec internals. */
  workerBufferBytesInFlight: number;
  /** High-water mark for the in-flight transferred input plus output-buffer reservation. */
  workerBufferBytesPeak: number;
  workerDecodesInFlight: number;
  workerDecodesInFlightPeak: number;
  /** Sum of active worker decode wall time; overlapping workers can exceed wall time. */
  workerBusyMs: number;
  resourceProfile: Exclude<DeliveryResourceProfile, 'auto'>;
  backgroundPolicy: 'adaptive' | 'fixed';
  backgroundConcurrencyLimit: number;
  backgroundConcurrencyCeiling: number;
  backgroundBytesInFlight: number;
  maxBackgroundBytesInFlight: number;
  backgroundDeferredChecks: number;
  backgroundYieldWaiters: number;
  recentFramePressure: boolean;
  resumedDownloads: number;
  preemptedDownloads: number;
  /** Sums of per-request elapsed times; concurrent operations can overlap. */
  networkMs: number;
  decompressionMs: number;
  /** Canonical bytes emitted by successful compressed decode operations. */
  decompressedBytes: number;
  hashMs: number;
  persistentCacheMs: number;
}

export interface VerifiedRegion {
  id: string;
  required: ReadonlyMap<string, Uint8Array>;
}

export interface DeliverySchedule {
  /** Larger values run first when deadlines are equal. */
  priority?: number;
  /** Absolute performance.now() deadline; omitted means no deadline. */
  deadlineMs?: number;
  /** Allows this request to pause lower-priority range-addressable prefetches. */
  urgent?: boolean;
  /** Marks predictive/optional work eligible for frame-aware throttling. */
  background?: boolean;
}

export interface ProgressiveDelivery {
  load(id: string, signal?: AbortSignal, schedule?: DeliverySchedule): Promise<Uint8Array>;
  /** Assemble ordered, independently verified chunks and verify the whole asset. */
  loadChunks(ids: readonly string[], sha256: string, byteLength: number, signal?: AbortSignal,
    schedule?: DeliverySchedule): Promise<Uint8Array>;
  /** Fetches only required assets, including their dependencies. */
  stageRegion(id: string, signal?: AbortSignal, schedule?: DeliverySchedule): Promise<VerifiedRegion>;
  /** Requires an independently STAGED M29 region; never supplies a provider. */
  activateRegion(id: string, world: {
    getRegionResidency(id: string): { state: string };
    activateRegion(id: string): unknown;
  }, signal?: AbortSignal): Promise<VerifiedRegion>;
  prefetchRegion(id: string, signal?: AbortSignal): Promise<void>;
  /** Feed measured frame costs into the adaptive optional-work scheduler. */
  reportFrameMetrics(metrics: DeliveryFrameMetrics): void;
  /** Yield optional parsing/upload work until measured frame slack returns. */
  waitForBackgroundSlack(signal?: AbortSignal): Promise<void>;
  cancel(id?: string): void;
  clearCache(): void;
  getTelemetry(): DeliveryTelemetry;
}

interface Pending {
  asset: DeliveryAsset;
  priority: number;
  deadlineMs: number;
  queuedAt: number;
  background: boolean;
  controller: AbortController;
  requestController: AbortController;
  resume?: { parts: Uint8Array[]; length: number };
  entry?: InFlight;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: unknown) => void;
}
interface InFlight {
  promise: Promise<Uint8Array>;
  controller: AbortController;
  waiters: number;
  priority: number;
  task: Pending;
}

const PREEMPT_DOWNLOAD = 'physx-web:download-preempted';
class PreemptedDownload extends Error {
  constructor(readonly partial: { parts: Uint8Array[]; length: number }) {
    super(PREEMPT_DOWNLOAD);
  }
}

function assertManifest(manifest: DeliveryManifest): { assets: Map<string, DeliveryAsset>; regions: Map<string, DeliveryRegion> } {
  if (manifest?.version !== 1 || !Array.isArray(manifest.assets) || !Array.isArray(manifest.regions)) {
    throw new TypeError("delivery manifest must have version 1, assets and regions arrays");
  }
  const assets = new Map<string, DeliveryAsset>();
  const lengthsByHash = new Map<string, number>();
  for (const asset of manifest.assets) {
    if (!asset || typeof asset.id !== "string" || !asset.id || assets.has(asset.id)
      || typeof asset.url !== "string" || !asset.url
      || !/^[0-9a-f]{64}$/.test(asset.sha256)
      || !Number.isSafeInteger(asset.byteLength) || asset.byteLength < 0 || asset.byteLength > MAX_CHUNK_BYTES
      || (asset.encodedByteLength !== undefined && (!Number.isSafeInteger(asset.encodedByteLength)
        || asset.encodedByteLength < 0 || asset.encodedByteLength > asset.byteLength * 2 + 65536))
      || (asset.encoding !== "identity" && asset.encoding !== "gzip" && asset.encoding !== "zstd" && asset.encoding !== "meshopt")
      || (asset.encoding === "zstd" && asset.byteLength === 0)
      || (asset.encoding === "meshopt" && (!Number.isInteger(asset.meshoptStride) || asset.meshoptStride! < 4 ||
        asset.meshoptStride! > 256 || asset.meshoptStride! % 4 !== 0 || asset.byteLength % asset.meshoptStride! !== 0 || asset.byteLength===0))
      || (asset.dependencies !== undefined && !Array.isArray(asset.dependencies))) {
      throw new TypeError(`invalid or duplicate delivery asset: ${String(asset?.id)}`);
    }
    const priorLength = lengthsByHash.get(asset.sha256);
    if (priorLength !== undefined && priorLength !== asset.byteLength) {
      throw new TypeError(`conflicting canonical lengths for SHA-256 ${asset.sha256}`);
    }
    lengthsByHash.set(asset.sha256, asset.byteLength);
    assets.set(asset.id, Object.freeze({ ...asset,
      dependencies: Object.freeze([...(asset.dependencies ?? [])]) }));
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (!assets.has(id)) throw new TypeError(`unknown asset dependency: ${id}`);
    if (visiting.has(id)) throw new TypeError(`asset dependency cycle at ${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dep of assets.get(id)?.dependencies ?? []) visit(dep);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of assets.keys()) visit(id);
  const regions = new Map<string, DeliveryRegion>();
  for (const region of manifest.regions) {
    if (!region || typeof region.id !== "string" || !region.id || regions.has(region.id)
      || !Array.isArray(region.required) || (region.optional !== undefined && !Array.isArray(region.optional))) {
      throw new TypeError(`invalid or duplicate delivery region: ${String(region?.id)}`);
    }
    for (const id of [...region.required, ...(region.optional ?? [])]) {
      if (!assets.has(id)) throw new TypeError(`region ${region.id} references unknown asset ${id}`);
    }
    regions.set(region.id, Object.freeze({ ...region,
      required: Object.freeze([...region.required]),
      optional: Object.freeze([...(region.optional ?? [])]) }));
  }
  return { assets, regions };
}

async function digestBytes(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("SHA-256 Web Crypto unavailable");
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function readExactStream(stream: ReadableStream<Uint8Array>, size: number, assetId: string): Promise<Uint8Array> {
  const output = new Uint8Array(size);
  const reader = stream.getReader();
  let offset = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value.byteLength > size - offset) throw new Error(`asset ${assetId} exceeds declared byte length`);
      output.set(next.value, offset);
      offset += next.value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  if (offset !== size) throw new Error(`asset ${assetId} decoded length mismatch`);
  return output;
}

async function decodeInWorker(payload: Uint8Array, asset: DeliveryAsset, signal: AbortSignal,
  kind: 'gzip' | 'zstd' | 'meshopt', decoderUrl: string | undefined,
  onWorkerBufferDelta: (bytes: number) => void,
  onWorkerActivity: (delta: number, elapsedMs?: number) => void): Promise<Uint8Array> {
  const worker = new Worker(new URL('./zstd-worker.js', import.meta.url), { type: 'module' });
  const transferable = payload.byteOffset === 0 && payload.byteLength === payload.buffer.byteLength
    ? payload.buffer as ArrayBuffer : payload.slice().buffer as ArrayBuffer;
  const reservedBytes = transferable.byteLength + asset.byteLength;
  const workerStart = performance.now();
  onWorkerBufferDelta(reservedBytes);
  onWorkerActivity(1);
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      const cleanup = () => signal.removeEventListener('abort', onAbort);
      signal.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = (event: MessageEvent<{ bytes?: ArrayBuffer; error?: string }>) => {
        cleanup();
        if (signal.aborted) { reject(signal.reason); return; }
        if (event.data.error || !(event.data.bytes instanceof ArrayBuffer)) {
          reject(new Error(event.data.error ?? 'invalid decoder worker output'));
        } else resolve(new Uint8Array(event.data.bytes));
      };
      worker.onerror = event => { cleanup(); reject(new Error(event.message)); };
      if (signal.aborted) { cleanup(); reject(signal.reason); return; }
      worker.postMessage({ decoderUrl, payload: transferable, size: asset.byteLength,
        kind, stride: asset.meshoptStride }, [transferable]);
    });
  } finally {
    worker.terminate();
    onWorkerBufferDelta(-reservedBytes);
    onWorkerActivity(-1, performance.now() - workerStart);
  }
}

async function canonicalBytes(payload: Uint8Array, asset: DeliveryAsset,
  signal: AbortSignal, gzipMode: 'auto' | 'worker' | 'main', zstdMode: 'auto' | 'worker' | 'main',
  meshoptMode: 'auto' | 'worker' | 'main', onDecode: (worker: boolean, bytes: number) => void,
  onWorkerBufferDelta: (bytes: number) => void,
  onWorkerActivity: (delta: number, elapsedMs?: number) => void,
  onTiming: (kind: 'decode' | 'hash', ms: number) => void): Promise<Uint8Array> {
  if (payload.byteLength > asset.byteLength * 2 + 65536) throw new Error(`asset ${asset.id} exceeds declared transfer budget`);
  let bytes = payload;
  const decodeStart = performance.now();
  if (asset.encoding === "gzip") {
    const canWorker = typeof Worker !== 'undefined' && typeof DecompressionStream !== 'undefined';
    if (gzipMode === 'worker' && !canWorker) throw new Error('gzip worker decoding is unavailable');
    if (gzipMode !== 'main' && canWorker) {
      bytes = await decodeInWorker(payload, asset, signal, 'gzip', undefined, onWorkerBufferDelta, onWorkerActivity);
      onDecode(true, bytes.byteLength);
    } else {
      if (typeof DecompressionStream === 'undefined') throw new Error("gzip DecompressionStream unavailable");
      const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("gzip"));
      bytes = await readExactStream(stream, asset.byteLength, asset.id);
      onDecode(false, bytes.byteLength);
    }
  } else if (asset.encoding === "zstd" || asset.encoding === "meshopt") {
    // Use the decoder already shipped by the pinned optional Three.js package.
    // The output capacity is the manifest's bounded canonical byte length;
    // exact length and SHA-256 are checked below before anything is cached.
    const specifier = asset.encoding === 'meshopt' ? 'meshoptimizer/decoder' : 'three/examples/jsm/libs/zstddec.module.js';
    const mode=asset.encoding==='meshopt'?meshoptMode:zstdMode;
    const resolver = (import.meta as ImportMeta & { resolve?: (specifier: string) => string }).resolve;
    const canWorker = typeof Worker !== 'undefined' && typeof resolver === 'function';
    if (mode === 'worker' && !canWorker) throw new Error(`${asset.encoding} worker decoding is unavailable`);
    if (mode !== 'main' && canWorker) {
      const decoderUrl = resolver!(specifier);
      bytes = await decodeInWorker(payload, asset, signal, asset.encoding, decoderUrl, onWorkerBufferDelta, onWorkerActivity);
      onDecode(true, bytes.byteLength);
    } else {
      if(asset.encoding==='meshopt') {
        const module=await loadModule<{MeshoptDecoder:{ready:Promise<void>;decodeVertexBuffer(target:Uint8Array,count:number,stride:number,source:Uint8Array):void}}>(specifier);
        await module.MeshoptDecoder.ready;
        bytes=new Uint8Array(asset.byteLength);
        module.MeshoptDecoder.decodeVertexBuffer(bytes,asset.byteLength/asset.meshoptStride!,asset.meshoptStride!,payload);
      } else {
        const module = await loadModule<{ ZSTDDecoder: new () => {
          init(): Promise<unknown>; decode(input: Uint8Array, size: number): Uint8Array;
        } }>(specifier);
        const decoder = new module.ZSTDDecoder();
        await decoder.init();
        bytes = decoder.decode(payload, asset.byteLength);
      }
      onDecode(false, bytes.byteLength);
    }
  }
  if (asset.encoding !== 'identity') onTiming('decode', performance.now() - decodeStart);
  if (bytes.byteLength !== asset.byteLength) throw new Error(`asset ${asset.id} decoded length mismatch`);
  const hashStart = performance.now();
  const hash = await digestBytes(bytes);
  onTiming('hash', performance.now() - hashStart);
  if (hash !== asset.sha256) throw new Error(`asset ${asset.id} SHA-256 mismatch`);
  return bytes;
}

/** A bounded download queue and exact-content cache. Returned arrays are copies
 * so callers cannot mutate cached canonical bytes. Cache insertion is atomic
 * after complete decode, byte-length check and SHA-256 verification. */
export function createProgressiveDelivery(manifest: DeliveryManifest, options: DeliveryOptions = {}): ProgressiveDelivery {
  const { assets, regions } = assertManifest(manifest);
  const fetcher = options.fetcher ?? ((url: string, init: RequestInit) => fetch(url, init));
  const hardwareConcurrency = typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
    ? Math.max(1, navigator.hardwareConcurrency) : 4;
  const requestedProfile = options.resourceProfile ?? 'auto';
  const backgroundPolicy = options.backgroundPolicy ?? 'adaptive';
  const resourceProfile = requestedProfile === 'auto'
    ? hardwareConcurrency >= 16 ? 'desktop' : hardwareConcurrency <= 4 ? 'integrated' : 'discrete'
    : requestedProfile;
  const profileConcurrency = resourceProfile === 'integrated' ? 2
    : resourceProfile === 'discrete' ? 4 : Math.max(4, Math.min(32, hardwareConcurrency - 2));
  const maxConcurrent = options.maxConcurrent ?? profileConcurrency;
  const maxPending = options.maxPending ?? 1024;
  const cacheBudgetBytes = options.cacheBudgetBytes ??
    (resourceProfile === 'desktop' ? 512 * 1024 * 1024 : 64 * 1024 * 1024);
  const transientBudgetBytes = options.transientBudgetBytes ??
    (resourceProfile === 'desktop' ? 1024 * 1024 * 1024 : 128 * 1024 * 1024);
  const maxAssetBytes = options.maxAssetBytes ??
    (resourceProfile === 'desktop' ? 128 * 1024 * 1024 : 16 * 1024 * 1024);
  const frameBudgetMs = options.frameBudgetMs ?? 1000 / 60;
  const maxBackgroundDeferralMs = options.maxBackgroundDeferralMs ?? 1000;
  const gzipMode = options.gzipMode ?? 'auto';
  const zstdMode = options.zstdMode ?? 'auto';
  const meshoptMode = options.meshoptMode ?? 'auto';
  const downloadRetries = options.downloadRetries ?? 2;
  if (!['auto', 'integrated', 'discrete', 'desktop'].includes(requestedProfile)
    || !['adaptive', 'fixed'].includes(backgroundPolicy)
    || !Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 64
    || !Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 4096
    || !Number.isSafeInteger(cacheBudgetBytes) || cacheBudgetBytes < 0
    || !Number.isSafeInteger(transientBudgetBytes) || transientBudgetBytes < 65536 || transientBudgetBytes > 1536 * 1024 * 1024
    || !Number.isSafeInteger(maxAssetBytes) || maxAssetBytes < 1 || maxAssetBytes > MAX_CHUNK_BYTES
    || !['auto', 'worker', 'main'].includes(gzipMode) || !['auto', 'worker', 'main'].includes(zstdMode)
    || !['auto', 'worker', 'main'].includes(meshoptMode)
    || !Number.isFinite(frameBudgetMs) || frameBudgetMs < 8 || frameBudgetMs > 100
    || !Number.isSafeInteger(maxBackgroundDeferralMs) || maxBackgroundDeferralMs < 100 || maxBackgroundDeferralMs > 30000
    || (options.maxBackgroundConcurrency !== undefined && (!Number.isSafeInteger(options.maxBackgroundConcurrency)
      || options.maxBackgroundConcurrency < 1 || options.maxBackgroundConcurrency > 64))
    || (options.maxBackgroundBytesInFlight !== undefined && (!Number.isSafeInteger(options.maxBackgroundBytesInFlight)
      || options.maxBackgroundBytesInFlight < 1 || options.maxBackgroundBytesInFlight > transientBudgetBytes))
    || !Number.isSafeInteger(downloadRetries) || downloadRetries < 0 || downloadRetries > 8) {
    throw new RangeError("invalid delivery concurrency or memory budget");
  }
  const reservation = (asset: DeliveryAsset): number => asset.byteLength * 5 + 65536;
  let largestReservation = 0;
  for (const asset of assets.values()) {
    if (asset.byteLength > maxAssetBytes || reservation(asset) > transientBudgetBytes) {
      throw new RangeError(`asset ${asset.id} exceeds configured delivery memory budget`);
    }
    largestReservation = Math.max(largestReservation, reservation(asset));
  }
  const profileBackgroundCeiling = resourceProfile === 'integrated' ? 1
    : resourceProfile === 'discrete' ? 2 : Math.max(2, Math.min(16, hardwareConcurrency - 2));
  const backgroundConcurrencyCeiling = Math.min(options.maxBackgroundConcurrency ?? profileBackgroundCeiling,
    maxConcurrent > 1 ? maxConcurrent - 1 : 1);
  const profileBackgroundBudget = resourceProfile === 'integrated' ? Math.floor(transientBudgetBytes * 0.55)
    : resourceProfile === 'discrete' ? Math.floor(transientBudgetBytes * 0.75) : Math.floor(transientBudgetBytes * 0.9);
  const maxBackgroundBytesInFlight = options.maxBackgroundBytesInFlight ??
    Math.min(transientBudgetBytes, Math.max(largestReservation, profileBackgroundBudget));
  if (maxBackgroundBytesInFlight < largestReservation) {
    throw new RangeError('background byte budget must fit the largest configured asset reservation');
  }
  const cache = new Map<string, Uint8Array>(); // key = canonical SHA-256, insertion order = LRU
  const inFlight = new Map<string, InFlight>(); // canonical SHA-256 key
  const pending: Pending[] = [];
  const activeTasks = new Set<Pending>();
  const backgroundYieldWaiters = new Set<() => void>();
  const maxResumableBytes = Math.min(16 * 1024 * 1024, Math.floor(transientBudgetBytes / 4));
  let cacheBytes = 0;
  let active = 0;
  let activeBackground = 0, backgroundBytesInFlight = 0, backgroundDeferredChecks = 0;
  let backgroundPumpTimer: ReturnType<typeof setTimeout> | undefined;
  let backgroundPumpAt = Infinity;
  let backgroundReleaseUntil = 0;
  let backgroundConcurrencyLimit = backgroundConcurrencyCeiling;
  let recentFramePressure = false, pressureFrames = 0, healthyFrames = 0;
  let latestFrameSlackMs: number | undefined;
  let backgroundHoldUntil = 0, lastPolicyChange = -Infinity, hasFrameMetrics = false;
  let lastFrameMetricsAt = -Infinity;
  let reservedTransientBytes = 0;
  let transferredBytes = 0;
  let decodedBytes = 0;
  let cacheHits = 0;
  let requests = 0;
  let integrityFailures = 0;
  let persistentHits = 0;
  let persistentFailures = 0;
  let workerDecodes = 0, mainThreadDecodes = 0;
  let workerDecodedBytes=0, workerBufferBytesInFlight=0, workerBufferBytesPeak=0;
  let workerDecodesInFlight=0, workerDecodesInFlightPeak=0, workerBusyMs=0;
  let resumedDownloads = 0;
  let preemptedDownloads = 0, resumableBytes = 0;
  let outstandingLoads = 0;
  let networkMs=0, decompressionMs=0, decompressedBytes=0, hashMs=0, persistentCacheMs=0;
  const timedDigest = async (bytes: Uint8Array): Promise<string> => {
    const started=performance.now();
    try { return await digestBytes(bytes); }
    finally { hashMs+=performance.now()-started; }
  };

  const shouldYieldBackground = (now = performance.now(), queuedAt = now): boolean => {
    if (backgroundPolicy === 'fixed') return false;
    // If no frames have been reported for a complete starvation window, there
    // is no active frame workload to protect (for example, the scene is idle).
    if (now - lastFrameMetricsAt >= maxBackgroundDeferralMs) return false;
    // Once a request reaches its starvation bound, admit a short bounded batch
    // so multi-asset preparation does not pay the full delay for every chunk.
    if (now < backgroundReleaseUntil) return false;
    // Bound each queued request independently. A global timer reset whenever
    // one background task starts can starve the tail of a long asset queue.
    if (now - queuedAt >= maxBackgroundDeferralMs) return false;
    return now < backgroundHoldUntil || recentFramePressure;
  };
  const scheduleBackgroundRetry = (task: Pending, now: number): void => {
    if (backgroundPolicy === 'fixed') return;
    const retryAt = task.queuedAt + maxBackgroundDeferralMs + 1;
    if (backgroundPumpTimer !== undefined && backgroundPumpAt <= retryAt) return;
    if (backgroundPumpTimer !== undefined) clearTimeout(backgroundPumpTimer);
    backgroundPumpAt = retryAt;
    const delay = Math.max(0, retryAt - now);
    backgroundPumpTimer = setTimeout(() => {
      backgroundPumpTimer = undefined;
      backgroundPumpAt = Infinity;
      backgroundReleaseUntil = performance.now() + 250;
      pump();
    }, delay);
  };
  const releaseBackgroundWaiters = (): void => {
    if (shouldYieldBackground()) return;
    for (const release of backgroundYieldWaiters) release();
  };
  const reportFrameMetrics = (metrics: DeliveryFrameMetrics): void => {
    const values = Object.entries(metrics);
    if (values.some(([, value]) => value !== undefined && (!Number.isFinite(value) || value < 0))
      || ((metrics.memoryUsedBytes !== undefined || metrics.memoryLimitBytes !== undefined) &&
        !(Number.isFinite(metrics.memoryUsedBytes) && Number.isFinite(metrics.memoryLimitBytes) && metrics.memoryLimitBytes! > 0))) {
      throw new RangeError('invalid frame-pressure metrics');
    }
    const now = performance.now();
    if (!hasFrameMetrics) hasFrameMetrics = true;
    lastFrameMetricsAt = now;
    const simulationCost = (metrics.simulationMs ?? 0) + (metrics.stateReadbackMs ?? 0);
    const frameCost = simulationCost + (metrics.renderSubmitMs ?? 0);
    latestFrameSlackMs = frameBudgetMs - frameCost;
    const memoryRatio = metrics.memoryUsedBytes === undefined ? 0 : metrics.memoryUsedBytes / metrics.memoryLimitBytes!;
    const severe = (metrics.frameIntervalMs ?? 0) >= 50 || frameCost > frameBudgetMs * 1.5 || memoryRatio >= 0.97;
    const pressured = severe || (metrics.frameIntervalMs ?? 0) > frameBudgetMs * 1.35 ||
      frameCost > frameBudgetMs * 0.85 || memoryRatio >= 0.9;
    recentFramePressure = pressured;
    if (backgroundPolicy === 'fixed') {
      releaseBackgroundWaiters();
      pump();
      return;
    }
    if (pressured) {
      pressureFrames++;
      healthyFrames = 0;
      if ((severe || pressureFrames >= 3) && now - lastPolicyChange >= 200) {
        backgroundConcurrencyLimit = Math.max(1, backgroundConcurrencyLimit - 1);
        backgroundHoldUntil = now + (severe ? 100 : 200);
        lastPolicyChange = now;
      }
    } else {
      pressureFrames = 0;
      if (latestFrameSlackMs >= frameBudgetMs * 0.2 && memoryRatio < 0.85) healthyFrames++;
      else healthyFrames = 0;
      if (healthyFrames >= 12 && now - lastPolicyChange >= 300 &&
          backgroundConcurrencyLimit < backgroundConcurrencyCeiling) {
        backgroundConcurrencyLimit++;
        healthyFrames = 0;
        backgroundHoldUntil = 0;
        lastPolicyChange = now;
      }
    }
    releaseBackgroundWaiters();
    pump();
  };
  const waitForBackgroundSlack = (signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!shouldYieldBackground()) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        backgroundYieldWaiters.delete(onRelease);
        signal?.removeEventListener('abort', onAbort);
        if (error !== undefined) reject(error); else resolve();
      };
      const onRelease = () => finish();
      const onAbort = () => finish(signal?.reason);
      const timer = setTimeout(onRelease, maxBackgroundDeferralMs);
      backgroundYieldWaiters.add(onRelease);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  };

  const download = async (asset: DeliveryAsset, signal: AbortSignal,
    resume?: { parts: Uint8Array[]; length: number }): Promise<Uint8Array> => {
    const maximum = asset.encodedByteLength ?? asset.byteLength * 2 + 65536;
    let parts: Uint8Array[] = resume?.parts ?? [];
    let length = resume?.length ?? 0;
    for (let attempt = 0; ; attempt++) {
      const start = asset.encodedByteLength === undefined ? 0 : length;
      if (start === 0) { parts = []; length = 0; }
      try {
        requests++;
        const response = await fetcher(asset.url, { signal, headers: start ? { Range: `bytes=${start}-` } : undefined });
        if (!response.ok) throw new Error(`asset ${asset.id} HTTP ${response.status}`);
        if (asset.encoding !== 'identity' && response.headers.get('content-encoding')) {
          throw new Error(`asset ${asset.id} must not use HTTP Content-Encoding with manifest compression`);
        }
        if (start) {
          if (response.status === 200) { parts = []; length = 0; }
          else {
            const range = response.headers.get('content-range');
            if (response.status !== 206 || range !== `bytes ${start}-${maximum - 1}/${maximum}`)
              throw new Error(`asset ${asset.id} invalid Content-Range`);
            resumedDownloads++;
          }
        } else if (response.status !== 200) throw new Error(`asset ${asset.id} unexpected partial response`);
        if (response.body) {
          const reader = response.body.getReader();
          try {
            for (;;) {
              const item = await reader.read();
              if (item.done) break;
              transferredBytes += item.value.byteLength;
              length += item.value.byteLength;
              if (length > maximum) throw new Error(`asset ${asset.id} exceeds declared transfer budget`);
              parts.push(item.value);
            }
          } finally { reader.releaseLock(); }
        } else {
          const bytes = new Uint8Array(await response.arrayBuffer());
          transferredBytes += bytes.byteLength; length += bytes.byteLength;
          if (length > maximum) throw new Error(`asset ${asset.id} exceeds declared transfer budget`);
          parts.push(bytes);
        }
        if (asset.encodedByteLength !== undefined && length !== maximum)
          throw new Error(`asset ${asset.id} incomplete transfer`);
        const payload = new Uint8Array(length);
        let offset = 0;
        for (const part of parts) { payload.set(part, offset); offset += part.byteLength; }
        // Drop references to the received stream chunks before decompression
        // and cache work begin; payload now owns the assembled transfer bytes.
        parts.length = 0;
        return payload;
      } catch (error) {
        if (signal.aborted && signal.reason === PREEMPT_DOWNLOAD && asset.encodedByteLength !== undefined) {
          throw new PreemptedDownload({ parts, length });
        }
        if (signal.aborted || attempt >= downloadRetries) throw error;
        // Never reuse a complete or unbounded partial representation.
        if (asset.encodedByteLength === undefined || length >= maximum) { parts = []; length = 0; }
      }
    }
  };

  const getCached = (sha256: string): Uint8Array | undefined => {
    const value = cache.get(sha256);
    if (!value) return undefined;
    cache.delete(sha256);
    cache.set(sha256, value);
    cacheHits++;
    return value.slice();
  };
  const putCached = (sha256: string, value: Uint8Array): void => {
    if (value.byteLength > cacheBudgetBytes) return;
    const old = cache.get(sha256);
    if (old) { cacheBytes -= old.byteLength; cache.delete(sha256); }
    while (cacheBytes + value.byteLength > cacheBudgetBytes) {
      const oldest = cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      cacheBytes -= cache.get(oldest)?.byteLength ?? 0;
      cache.delete(oldest);
    }
    // value is manager-owned canonical output, never returned directly.
    // Retaining it avoids a second full-size copy; public loads still clone.
    cache.set(sha256, value);
    cacheBytes += value.byteLength;
  };
  const pump = (): void => {
    while (active < maxConcurrent && pending.length) {
      let index=-1;
      for(let i=0;i<pending.length;i++) {
        const task=pending[i];
        const reusable = task.resume?.length ?? 0;
        if(!task.controller.signal.aborted && reservedTransientBytes+resumableBytes-reusable+reservation(task.asset)>transientBudgetBytes) continue;
        const now = performance.now();
        const frameDeferred = task.background && shouldYieldBackground(now, task.queuedAt);
        if (task.background && (activeBackground >= backgroundConcurrencyLimit ||
          backgroundBytesInFlight + reservation(task.asset) > maxBackgroundBytesInFlight || frameDeferred)) {
          backgroundDeferredChecks++;
          if (frameDeferred) scheduleBackgroundRetry(task, now);
          continue;
        }
        if(index<0 || task.controller.signal.aborted ||
          task.deadlineMs<pending[index].deadlineMs ||
          (task.deadlineMs===pending[index].deadlineMs && task.priority>pending[index].priority)) index=i;
        if(task.controller.signal.aborted) break;
      }
      if (index < 0) break;
      const task = pending.splice(index, 1)[0];
      if (task.controller.signal.aborted) {
        task.reject(task.controller.signal.reason);
        continue;
      }
      if (task.resume) {
        resumableBytes -= task.resume.length;
      }
      const resume = task.resume;
      task.resume = undefined;
      if (task.requestController.signal.aborted) task.requestController = new AbortController();
      active++;
      if (task.background) {
        activeBackground++;
        backgroundBytesInFlight += reservation(task.asset);
        // Keep consecutive chunks in a finite progress burst; otherwise a
        // producer that queues assets in small batches pays one full deferral
        // interval for every batch despite sustained backlog.
        backgroundReleaseUntil = Math.max(backgroundReleaseUntil, performance.now() + 300);
      }
      activeTasks.add(task);
      reservedTransientBytes += reservation(task.asset);
      void (async () => {
        try {
          const networkStart=performance.now();
          let payload: Uint8Array;
          try { payload = await download(task.asset, task.requestController.signal, resume); }
          finally { networkMs+=performance.now()-networkStart; }
          let bytes: Uint8Array;
          try {
            bytes = await canonicalBytes(payload, task.asset,
              task.controller.signal, gzipMode, zstdMode, meshoptMode,
              (worker, decoded) => { if (worker) workerDecodes++; else mainThreadDecodes++; if(worker) workerDecodedBytes+=decoded; },
              delta => { workerBufferBytesInFlight+=delta; workerBufferBytesPeak=Math.max(workerBufferBytesPeak,workerBufferBytesInFlight); },
              (delta, elapsedMs) => { workerDecodesInFlight+=delta; workerDecodesInFlightPeak=Math.max(workerDecodesInFlightPeak,workerDecodesInFlight); if(elapsedMs!==undefined)workerBusyMs+=elapsedMs; },
              (kind, ms) => { if(kind==='decode') {decompressionMs+=ms; decompressedBytes+=task.asset.byteLength;} else hashMs+=ms; });
          } catch (error) {
            integrityFailures++;
            throw error;
          }
          if (task.controller.signal.aborted) throw task.controller.signal.reason;
          decodedBytes += bytes.byteLength;
          putCached(task.asset.sha256, bytes);
          if (options.persistentCache) {
            const cacheStart=performance.now();
            try { await options.persistentCache.put(task.asset.sha256, bytes); }
            catch { persistentFailures++; }
            finally { persistentCacheMs+=performance.now()-cacheStart; }
          }
          if (task.controller.signal.aborted) throw task.controller.signal.reason;
          // awaitShared returns a fresh copy for each caller. The task promise
          // stays private to the manager, so another clone here was redundant.
          task.resolve(bytes);
        } catch (error) {
          if (error instanceof PreemptedDownload && !task.controller.signal.aborted) {
            const partial = error.partial;
            if (partial.length > 0 && partial.length <= maxResumableBytes - resumableBytes) {
              task.resume = partial;
              resumableBytes += partial.length;
            }
            preemptedDownloads++;
            pending.push(task);
          } else {
            task.reject(error);
          }
        } finally {
          active--;
          if (task.background) {
            activeBackground--;
            backgroundBytesInFlight -= reservation(task.asset);
          }
          activeTasks.delete(task);
          reservedTransientBytes -= reservation(task.asset);
          pump();
        }
      })();
    }
  };
  const promoteForeground = (task: Pending): void => {
    if (!task.background) return;
    task.background = false;
    if (activeTasks.has(task)) {
      activeBackground--;
      backgroundBytesInFlight -= reservation(task.asset);
      pump();
    }
  };
  const preemptForUrgent = (priority: number): void => {
    if (pending.length >= maxPending) return;
    let candidate: Pending | undefined;
    for (const task of activeTasks) {
      if (task.asset.encodedByteLength === undefined || task.requestController.signal.aborted ||
        task.priority >= priority || (task.entry && task.entry.priority >= priority)) continue;
      if (!candidate || task.priority < candidate.priority) candidate = task;
    }
    candidate?.requestController.abort(PREEMPT_DOWNLOAD);
  };
  const awaitShared = async (entry: InFlight, signal?: AbortSignal): Promise<Uint8Array> => {
    entry.waiters++;
    let onAbort: (() => void) | undefined;
    try {
      if (!signal) return (await entry.promise).slice();
      const cancelled = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
      return (await Promise.race([entry.promise, cancelled])).slice();
    } finally {
      if (onAbort && signal) signal.removeEventListener("abort", onAbort);
      entry.waiters--;
      if (entry.waiters === 0) entry.controller.abort();
    }
  };
  const load = async (id: string, signal?: AbortSignal, schedule: DeliverySchedule = {}): Promise<Uint8Array> => {
    // Bound cache lookups and shared waiters as well as the network queue.
    // Callers can retry after an existing request settles.
    if(outstandingLoads>=maxPending+maxConcurrent) throw new RangeError('delivery queue capacity exceeded');
    outstandingLoads++;
    try {
    const priority=schedule.priority??0, deadlineMs=schedule.deadlineMs??Infinity;
    if(!Number.isFinite(priority) || (deadlineMs!==Infinity && !Number.isFinite(deadlineMs)) ||
      (schedule.urgent!==undefined && typeof schedule.urgent!=='boolean') ||
      (schedule.background!==undefined && typeof schedule.background!=='boolean'))
      throw new RangeError('invalid delivery schedule');
    const asset = assets.get(id);
    if (!asset) throw new TypeError(`unknown delivery asset: ${id}`);
    if (signal?.aborted) throw signal.reason;
    for (const dep of asset.dependencies ?? []) await load(dep, signal, schedule);
    if (signal?.aborted) throw signal.reason;
    const cached = getCached(asset.sha256);
    if (cached) return cached;
    if (options.persistentCache) {
      const cacheStart=performance.now();
      try {
        const stored = await options.persistentCache.get(asset.sha256);
        if (signal?.aborted) throw signal.reason;
        if (stored && stored.byteLength === asset.byteLength && await timedDigest(stored) === asset.sha256) {
          persistentHits++;
          putCached(asset.sha256, stored);
          return stored.slice();
        }
        if (stored) {
          integrityFailures++;
          await options.persistentCache.delete(asset.sha256);
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        persistentFailures++;
      } finally { persistentCacheMs+=performance.now()-cacheStart; }
    }
    if (signal?.aborted) throw signal.reason;
    const racedCache = getCached(asset.sha256);
    if (racedCache) return racedCache;
    const existing = inFlight.get(asset.sha256);
    if (existing) {
      if (schedule.urgent) promoteForeground(existing.task);
      existing.priority=Math.max(existing.priority,priority);
      existing.task.priority=Math.max(existing.task.priority,priority);
      const queued=pending.find(task=>task.controller===existing.controller);
      if(queued) { queued.priority=Math.max(queued.priority,priority); queued.deadlineMs=Math.min(queued.deadlineMs,deadlineMs); }
      return await awaitShared(existing, signal);
    }
    if(pending.length>=maxPending) throw new RangeError('delivery queue capacity exceeded');
    const controller = new AbortController();
    let resolveTask!: (bytes: Uint8Array) => void, rejectTask!: (error: unknown) => void;
    const promise = new Promise<Uint8Array>((resolve, reject) => { resolveTask = resolve; rejectTask = reject; });
    const task: Pending = { asset, controller, requestController: new AbortController(), queuedAt: performance.now(), resolve: resolveTask,
      reject: rejectTask, priority, deadlineMs, background: schedule.background === true && !schedule.urgent };
    const entry: InFlight = { promise, controller, waiters: 0, priority, task };
    task.entry = entry;
    controller.signal.addEventListener("abort", () => {
      const queued = pending.findIndex((candidate) => candidate.controller === controller);
      if (queued >= 0) {
        const [removed] = pending.splice(queued, 1);
        if (removed.resume) resumableBytes -= removed.resume.length;
      }
      task.requestController.abort(controller.signal.reason);
      rejectTask(controller.signal.reason);
      pump();
    }, { once: true });
    inFlight.set(asset.sha256, entry);
    void promise.then(() => inFlight.delete(asset.sha256), () => inFlight.delete(asset.sha256));
    pending.push(task);
    if(schedule.urgent) preemptForUrgent(priority);
    pump();
    return await awaitShared(entry, signal);
    } finally { outstandingLoads--; }
  };
  const regionFor = (id: string): DeliveryRegion => {
    const region = regions.get(id);
    if (!region) throw new TypeError(`unknown delivery region: ${id}`);
    return region;
  };
  const stageRegion = async (id: string, signal?: AbortSignal, schedule: DeliverySchedule = {priority:1,urgent:true}): Promise<VerifiedRegion> => {
    const region = regionFor(id);
    const values = await Promise.all(region.required.map((asset) => load(asset, signal, schedule)));
    return { id, required: new Map(region.required.map((asset, index) => [asset, values[index]])) };
  };
  return {
    load,
    loadChunks: async (ids, sha256, byteLength, signal, schedule) => {
      if (!Array.isArray(ids) || !/^[0-9a-f]{64}$/.test(sha256) ||
        !Number.isSafeInteger(byteLength) || byteLength < 0 ||
        reservedTransientBytes + resumableBytes + byteLength + largestReservation > transientBudgetBytes) {
        throw new RangeError('invalid or over-budget assembled asset');
      }
      reservedTransientBytes += byteLength;
      try {
        if (schedule?.background && !schedule.urgent) await waitForBackgroundSlack(signal);
        const output = new Uint8Array(byteLength);
        let offset = 0;
        for (const id of ids) {
          const chunk = await load(id, signal, schedule);
          if (offset + chunk.byteLength > byteLength) throw new Error('assembled asset exceeds declared length');
          output.set(chunk, offset);
          offset += chunk.byteLength;
        }
        if (offset !== byteLength || await timedDigest(output) !== sha256) throw new Error('assembled asset integrity mismatch');
        return output;
      } finally {
        reservedTransientBytes -= byteLength;
        pump();
      }
    },
    stageRegion,
    activateRegion: async (id, world, signal) => {
      const staged = await stageRegion(id, signal);
      if (world.getRegionResidency(id)?.state !== "STAGED") {
        throw new Error(`M29 region ${id} is not STAGED; provide it through the M29 region provider first`);
      }
      await world.activateRegion(id);
      return staged;
    },
    prefetchRegion: async (id, signal) => {
      const region = regionFor(id);
      await Promise.all((region.optional ?? []).map((asset) => load(asset, signal, {priority:-1,background:true})));
    },
    reportFrameMetrics,
    waitForBackgroundSlack,
    cancel: (id) => {
      if (id === undefined) for (const entry of inFlight.values()) entry.controller.abort();
      else inFlight.get(assets.get(id)?.sha256 ?? "")?.controller.abort();
    },
    clearCache: () => { cache.clear(); cacheBytes = 0; },
    getTelemetry: () => ({ transferredBytes, decodedBytes, cacheBytes, cacheHits, requests,
      integrityFailures, activeRequests: active, queuedRequests: pending.length, outstandingLoads,
      reservedTransientBytes: reservedTransientBytes+resumableBytes, transientBudgetBytes, persistentHits, persistentFailures, workerDecodes, mainThreadDecodes, resumedDownloads, preemptedDownloads,
      networkMs, decompressionMs, decompressedBytes, hashMs, persistentCacheMs,
      workerDecodedBytes,workerBufferBytesInFlight,workerBufferBytesPeak,workerDecodesInFlight,
      workerDecodesInFlightPeak,workerBusyMs,resourceProfile,backgroundConcurrencyLimit,
      backgroundPolicy,backgroundConcurrencyCeiling,backgroundBytesInFlight,maxBackgroundBytesInFlight,
      backgroundDeferredChecks,backgroundYieldWaiters:backgroundYieldWaiters.size,recentFramePressure }),
  };
}
