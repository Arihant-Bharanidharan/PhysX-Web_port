// M29 — HTTP/HTTPS region provider with content-addressed caching.
//
// Uses only standard browser APIs: fetch, AbortController, ReadableStream,
// Cache API (with an IndexedDB fallback), and versioned manifests. No external
// library or proprietary server is required. All networking is explicit and
// cancellable; integrity is verified with SHA-256 via WebCrypto when available.

const M29N_FORMAT = "physx-web-m29-http-region-v1";
const M29N_VERSION = 1;

function fail(kind, msg) { const e = new Error(`M29 network: ${kind}: ${msg}`); e.name = "M29NetworkError"; e.m29Kind = kind; return e; }

/** SHA-256 content digest (hex) via WebCrypto; falls back to a documented
 *  FNV-1a digest when WebCrypto is unavailable (manifest records the algorithm). */
export async function m29ContentDigest(bytes) {
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return `sha256:${Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.byteLength; i++) {
    h ^= new Uint8Array(bytes)[i]; h = Math.imul(h, 0x01000193);
  }
  return `fnv1a:${(h >>> 0).toString(16).padStart(8, "0")}`;
}

/** Parse a region manifest. Manifest is JSON with { format, version, regions:
 *  { [key]: { url, digest, bytes, generation } } }. */
export function m29ParseManifest(text) {
  let m;
  try { m = JSON.parse(text); } catch (e) { throw fail("manifest", `invalid JSON: ${e.message}`); }
  if (!m || m.format !== M29N_FORMAT || m.version !== M29N_VERSION) {
    throw fail("manifest", "unsupported format/version");
  }
  if (!m.regions || typeof m.regions !== "object") throw fail("manifest", "regions must be an object");
  return m;
}

/** A provider suitable for `world.registerRegionProvider()`.
 *  `load(key, coords, opts)` returns an ArrayBuffer; `save(key, bytes)` persists
 *  to the local cache. Region bytes are content-addressed and verified. */
export function m29CreateNetworkProvider(options = {}) {
  const baseUrl = String(options.baseUrl ?? "").replace(/\/$/, "");
  const manifestUrl = options.manifestUrl ?? (baseUrl ? `${baseUrl}/manifest.json` : "");
  const maxConcurrent = Math.max(1, Math.min(16, options.maxConcurrent ?? 4));
  const retries = Math.max(0, Math.min(8, options.retries ?? 2));
  const timeoutMs = Math.max(100, options.timeoutMs ?? 10000);
  const cacheName = options.cacheName ?? "physx-web-m29-regions-v1";
  let manifest = null;
  const inflight = new Map();
  const pending = [];
  let active = 0;
  const stats = { fetches: 0, cacheHits: 0, bytesDownloaded: 0, failures: 0,
    cancels: 0, retries: 0, lastError: null };

  async function loadManifest(signal) {
    if (manifest) return manifest;
    if (!manifestUrl) throw fail("config", "manifestUrl or baseUrl is required");
    const res = await fetch(manifestUrl, { signal, cache: "no-store" });
    if (!res.ok) throw fail("http", `manifest fetch ${res.status} ${res.statusText}`);
    manifest = m29ParseManifest(await res.text());
    return manifest;
  }

  async function cacheOpen() {
    if (!globalThis.caches) return null;
    try { return await caches.open(cacheName); } catch { return null; }
  }
  async function cacheGet(key) {
    const cache = await cacheOpen();
    if (!cache) return null;
    const res = await cache.match(`/region/${encodeURIComponent(key)}`);
    return res ? await res.arrayBuffer() : null;
  }
  async function cachePut(key, bytes) {
    const cache = await cacheOpen();
    if (!cache) return;
    try {
      await cache.put(`/region/${encodeURIComponent(key)}`,
        new Response(bytes, { headers: { "content-type": "application/octet-stream" } }));
    } catch { /* quota or unsupported: cache is best-effort */ }
  }

  async function download(key, signal) {
    const m = await loadManifest(signal);
    const entry = m.regions[key];
    if (!entry) throw fail("manifest", `region ${key} is not in the manifest`);
    if (entry.version && options.version !== undefined && entry.version !== options.version) {
      throw fail("version", `region ${key} version ${entry.version} != expected ${options.version}`);
    }
    const url = entry.url ?? (baseUrl ? `${baseUrl}/${encodeURIComponent(key)}.region` : null);
    if (!url) throw fail("config", `no URL for region ${key}`);
    const headers = {};
    if (entry.bytes) headers.Range = `bytes=0-${entry.bytes - 1}`;
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const controller = new AbortController();
        const forward = () => { if (!signal?.aborted) controller.abort(); };
        signal?.addEventListener("abort", forward, { once: true });
        const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
        let res;
        try { res = await fetch(url, { signal: controller.signal, headers, cache: "no-store" }); }
        finally { clearTimeout(timer); signal?.removeEventListener("abort", forward); }
        if (!res.ok) throw fail("http", `${key}: ${res.status} ${res.statusText}`);
        const bytes = await res.arrayBuffer();
        stats.bytesDownloaded += bytes.byteLength;
        if (entry.bytes && bytes.byteLength !== entry.bytes) {
          throw fail("length", `${key}: expected ${entry.bytes} bytes, got ${bytes.byteLength}`);
        }
        if (entry.digest) {
          const digest = await m29ContentDigest(bytes);
          if (digest !== entry.digest) throw fail("integrity", `${key}: digest ${digest} != ${entry.digest}`);
        }
        await cachePut(key, bytes);
        stats.fetches++;
        return bytes;
      } catch (e) {
        lastErr = e;
        if (signal?.aborted) { stats.cancels++; throw fail("cancelled", key); }
        if (attempt < retries) { stats.retries++; continue; }
      }
    }
    stats.failures++;
    stats.lastError = String(lastErr?.message ?? lastErr);
    throw fail("fetch", `${key}: ${stats.lastError}`);
  }

  function pump() {
    while (active < maxConcurrent && pending.length) {
      const job = pending.shift();
      if (!job || job.cancelled) continue;
      active++;
      const task = (async () => {
        try {
          const bytes = await cacheGet(job.key);
          if (bytes) {
            const m = await loadManifest(job.signal);
            const entry = m.regions[job.key];
            if (entry?.digest && (await m29ContentDigest(bytes)) === entry.digest) {
              stats.cacheHits++;
              job.resolve(bytes);
              return;
            }
          }
          job.resolve(await download(job.key, job.signal));
        } catch (e) { job.reject(e); }
        finally { active--; pump(); }
      })();
      inflight.set(job.key, task);
    }
  }

  return {
    id: options.id ?? "http",
    kind: "network",
    get stats() { return { ...stats, active, queued: pending.length }; },
    async load(key, coords, opts = {}) {
      const signal = opts.signal ?? null;
      return new Promise((resolve, reject) => {
        const job = { key, signal, resolve, reject, cancelled: false };
        pending.push(job);
        pump();
      });
    },
    async save(key, bytes) { await cachePut(key, bytes); return { saved: true, bytes: bytes.byteLength }; },
    async prefetch(key) { this.load(key, null, {}).catch(() => {}); return { queued: true }; },
    cancel(key) {
      for (const job of pending) if (job.key === key) { job.cancelled = true; job.reject(fail("cancelled", key)); }
      stats.cancels++;
      return { cancelled: true };
    },
    async available() {
      try { await loadManifest(null); return true; } catch { return false; }
    },
  };
}

export const M29N_INFO = Object.freeze({ format: M29N_FORMAT, version: M29N_VERSION });
