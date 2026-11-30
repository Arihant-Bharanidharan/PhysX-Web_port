/** Strict, browser-native delivery of canonical asset bytes. This prepares
 * verified bytes for the existing asset decoders and M29 region scheduler; it
 * does not parse assets, simulate physics, or invent a second world manager. */

export type LosslessEncoding = "identity" | "gzip";
const MAX_CHUNK_BYTES = 256 * 1024 * 1024;

export interface DeliveryAsset {
  id: string;
  url: string;
  /** SHA-256 of canonical bytes, after decoding. Lowercase hexadecimal. */
  sha256: string;
  byteLength: number;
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

export interface DeliveryOptions {
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
  maxConcurrent?: number;
  cacheBudgetBytes?: number;
  /** Conservative reservation for simultaneous download/decode/copy buffers. */
  transientBudgetBytes?: number;
  maxAssetBytes?: number;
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
  reservedTransientBytes: number;
  transientBudgetBytes: number;
}

export interface VerifiedRegion {
  id: string;
  required: ReadonlyMap<string, Uint8Array>;
}

export interface ProgressiveDelivery {
  load(id: string, signal?: AbortSignal): Promise<Uint8Array>;
  /** Fetches only required assets, including their dependencies. */
  stageRegion(id: string, signal?: AbortSignal): Promise<VerifiedRegion>;
  /** Requires an independently STAGED M29 region; never supplies a provider. */
  activateRegion(id: string, world: {
    getRegionResidency(id: string): { state: string };
    activateRegion(id: string): unknown;
  }, signal?: AbortSignal): Promise<VerifiedRegion>;
  prefetchRegion(id: string, signal?: AbortSignal): Promise<void>;
  cancel(id?: string): void;
  clearCache(): void;
  getTelemetry(): DeliveryTelemetry;
}

interface Pending {
  asset: DeliveryAsset;
  controller: AbortController;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: unknown) => void;
}
interface InFlight {
  promise: Promise<Uint8Array>;
  controller: AbortController;
  waiters: number;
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
      || (asset.encoding !== "identity" && asset.encoding !== "gzip")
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

async function canonicalBytes(response: Response, asset: DeliveryAsset, onPayload: (bytes: number) => void): Promise<Uint8Array> {
  if (!response.ok) throw new Error(`asset ${asset.id} HTTP ${response.status}`);
  // A .gz payload is an asset encoding, not an HTTP Content-Encoding response.
  if (asset.encoding === "gzip" && response.headers.get("content-encoding")) {
    throw new Error(`asset ${asset.id} must not use HTTP Content-Encoding with manifest gzip`);
  }
  const readBounded = async (stream: ReadableStream<Uint8Array>, maximum: number): Promise<Uint8Array> => {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > maximum) throw new Error(`asset ${asset.id} exceeds declared byte budget`);
        chunks.push(next.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  };
  const payload = response.body
    ? await readBounded(response.body, asset.byteLength * 2 + 65536)
    : new Uint8Array(await response.arrayBuffer());
  onPayload(payload.byteLength);
  if (payload.byteLength > asset.byteLength * 2 + 65536) throw new Error(`asset ${asset.id} exceeds declared transfer budget`);
  let bytes = payload;
  if (asset.encoding === "gzip") {
    if (typeof DecompressionStream === "undefined") throw new Error("gzip DecompressionStream unavailable");
    const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = await readBounded(stream, asset.byteLength);
  }
  if (bytes.byteLength !== asset.byteLength) throw new Error(`asset ${asset.id} decoded length mismatch`);
  if (!globalThis.crypto?.subtle) throw new Error("SHA-256 Web Crypto unavailable");
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((value) => value.toString(16).padStart(2, "0")).join("");
  if (hash !== asset.sha256) throw new Error(`asset ${asset.id} SHA-256 mismatch`);
  return bytes;
}

/** A bounded download queue and exact-content cache. Returned arrays are copies
 * so callers cannot mutate cached canonical bytes. Cache insertion is atomic
 * after complete decode, byte-length check and SHA-256 verification. */
export function createProgressiveDelivery(manifest: DeliveryManifest, options: DeliveryOptions = {}): ProgressiveDelivery {
  const { assets, regions } = assertManifest(manifest);
  const fetcher = options.fetcher ?? ((url: string, init: RequestInit) => fetch(url, init));
  const maxConcurrent = options.maxConcurrent ?? 2;
  const cacheBudgetBytes = options.cacheBudgetBytes ?? 64 * 1024 * 1024;
  const transientBudgetBytes = options.transientBudgetBytes ?? 128 * 1024 * 1024;
  const maxAssetBytes = options.maxAssetBytes ?? 16 * 1024 * 1024;
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 4
    || !Number.isSafeInteger(cacheBudgetBytes) || cacheBudgetBytes < 0
    || !Number.isSafeInteger(transientBudgetBytes) || transientBudgetBytes < 65536 || transientBudgetBytes > 1536 * 1024 * 1024
    || !Number.isSafeInteger(maxAssetBytes) || maxAssetBytes < 1 || maxAssetBytes > MAX_CHUNK_BYTES) {
    throw new RangeError("invalid delivery concurrency or memory budget");
  }
  const reservation = (asset: DeliveryAsset): number => asset.byteLength * 5 + 65536;
  for (const asset of assets.values()) {
    if (asset.byteLength > maxAssetBytes || reservation(asset) > transientBudgetBytes) {
      throw new RangeError(`asset ${asset.id} exceeds configured delivery memory budget`);
    }
  }
  const cache = new Map<string, Uint8Array>(); // key = canonical SHA-256, insertion order = LRU
  const inFlight = new Map<string, InFlight>(); // canonical SHA-256 key
  const pending: Pending[] = [];
  let cacheBytes = 0;
  let active = 0;
  let reservedTransientBytes = 0;
  let transferredBytes = 0;
  let decodedBytes = 0;
  let cacheHits = 0;
  let requests = 0;
  let integrityFailures = 0;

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
    cache.set(sha256, value.slice());
    cacheBytes += value.byteLength;
  };
  const pump = (): void => {
    while (active < maxConcurrent && pending.length) {
      const index = pending.findIndex((task) =>
        task.controller.signal.aborted || reservedTransientBytes + reservation(task.asset) <= transientBudgetBytes);
      if (index < 0) break;
      const task = pending.splice(index, 1)[0];
      if (task.controller.signal.aborted) {
        task.reject(task.controller.signal.reason);
        continue;
      }
      active++;
      reservedTransientBytes += reservation(task.asset);
      requests++;
      void (async () => {
        try {
          const response = await fetcher(task.asset.url, { signal: task.controller.signal });
          let bytes: Uint8Array;
          try {
            bytes = await canonicalBytes(response, task.asset,
              (count) => { transferredBytes += count; });
          } catch (error) {
            integrityFailures++;
            throw error;
          }
          if (task.controller.signal.aborted) throw task.controller.signal.reason;
          decodedBytes += bytes.byteLength;
          putCached(task.asset.sha256, bytes);
          task.resolve(bytes.slice());
        } catch (error) {
          task.reject(error);
        } finally {
          active--;
          reservedTransientBytes -= reservation(task.asset);
          pump();
        }
      })();
    }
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
  const load = async (id: string, signal?: AbortSignal): Promise<Uint8Array> => {
    const asset = assets.get(id);
    if (!asset) throw new TypeError(`unknown delivery asset: ${id}`);
    if (signal?.aborted) throw signal.reason;
    for (const dep of asset.dependencies ?? []) await load(dep, signal);
    if (signal?.aborted) throw signal.reason;
    const cached = getCached(asset.sha256);
    if (cached) return cached;
    const existing = inFlight.get(asset.sha256);
    if (existing) return awaitShared(existing, signal);
    const controller = new AbortController();
    const promise = new Promise<Uint8Array>((resolve, reject) => {
      controller.signal.addEventListener("abort", () => {
        const queued = pending.findIndex((task) => task.controller === controller);
        if (queued >= 0) pending.splice(queued, 1);
        reject(controller.signal.reason);
        pump();
      }, { once: true });
      pending.push({ asset, controller, resolve, reject });
      pump();
    });
    const entry: InFlight = { promise, controller, waiters: 0 };
    inFlight.set(asset.sha256, entry);
    void promise.then(() => inFlight.delete(asset.sha256), () => inFlight.delete(asset.sha256));
    return awaitShared(entry, signal);
  };
  const regionFor = (id: string): DeliveryRegion => {
    const region = regions.get(id);
    if (!region) throw new TypeError(`unknown delivery region: ${id}`);
    return region;
  };
  const stageRegion = async (id: string, signal?: AbortSignal): Promise<VerifiedRegion> => {
    const region = regionFor(id);
    const values = await Promise.all(region.required.map((asset) => load(asset, signal)));
    return { id, required: new Map(region.required.map((asset, index) => [asset, values[index]])) };
  };
  return {
    load,
    stageRegion,
    activateRegion: async (id, world, signal) => {
      const staged = await stageRegion(id, signal);
      if (world.getRegionResidency(id)?.state !== "STAGED") {
        throw new Error(`M29 region ${id} is not STAGED; provide it through the M29 region provider first`);
      }
      world.activateRegion(id);
      return staged;
    },
    prefetchRegion: async (id, signal) => {
      const region = regionFor(id);
      await Promise.all((region.optional ?? []).map((asset) => load(asset, signal)));
    },
    cancel: (id) => {
      if (id === undefined) for (const entry of inFlight.values()) entry.controller.abort();
      else inFlight.get(assets.get(id)?.sha256 ?? "")?.controller.abort();
    },
    clearCache: () => { cache.clear(); cacheBytes = 0; },
    getTelemetry: () => ({ transferredBytes, decodedBytes, cacheBytes, cacheHits, requests,
      integrityFailures, activeRequests: active, queuedRequests: pending.length,
      reservedTransientBytes, transientBudgetBytes }),
  };
}
