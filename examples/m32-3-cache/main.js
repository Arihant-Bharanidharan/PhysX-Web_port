import { PhysX } from '../../packages/physx-web/dist/index.js';
const out = document.getElementById('output');
const name = `m32-cache-${crypto.randomUUID()}`;
let cache;
try {
  const manifest = await (await fetch('/build/m32-delivery-fixture/manifest.json')).json();
  const [a,b] = manifest.assets;
  cache = await PhysX.assets.createIndexedDBAssetCache({ name, budgetBytes: 5000 });
  await cache.clear();
  let requests = 0;
  const online = await PhysX.assets.createProgressiveDelivery(manifest, { persistentCache: cache, cacheBudgetBytes: 0,
    fetcher: (url, init) => { requests++; return fetch(url, init); } });
  const original = await online.load(a.id);
  if (requests !== 1 || (await cache.inspect()).entries !== 1) throw new Error('initial cache write failed');
  cache.close();
  cache = await PhysX.assets.createIndexedDBAssetCache({ name, budgetBytes: 5000 });
  const offline = await PhysX.assets.createProgressiveDelivery(manifest, { persistentCache: cache, cacheBudgetBytes: 0,
    fetcher: () => { throw new Error('unexpected network request'); } });
  const reused = await offline.load(a.id);
  if (!original.every((byte,i) => byte === reused[i]) || offline.getTelemetry().persistentHits !== 1) throw new Error('persistent offline reuse failed');
  await cache.put(a.sha256, new Uint8Array(original.length));
  const recover = await PhysX.assets.createProgressiveDelivery(manifest, { persistentCache: cache, cacheBudgetBytes: 0,
    fetcher: (url,init) => { requests++; return fetch(url,init); } });
  const repaired = await recover.load(a.id);
  if (!original.every((byte,i) => byte === repaired[i]) || recover.getTelemetry().integrityFailures !== 1 || requests !== 2) throw new Error('corruption recovery failed');
  await recover.load(b.id);
  const status = await cache.inspect();
  if (status.bytes > 5000 || status.entries !== 1 || await cache.get(a.sha256)) throw new Error(`quota eviction failed ${JSON.stringify(status)}`);
  const params = new URL(location.href).searchParams;
  const fixture = params.get('fixture');
  if (!fixture || !/^m32-3-zstd-[a-zA-Z0-9]+$/.test(fixture)) throw new Error('missing fixture directory');
  const zstdManifest = await (await fetch(`/build/${fixture}/chunks/manifest.json`)).json();
  const zstdLoader = await PhysX.assets.createProgressiveDelivery(zstdManifest);
  const file = zstdManifest.files[0];
  const reconstructed = await zstdLoader.loadChunks(file.chunks,file.sha256,file.byteLength);
  const canonical = new Uint8Array(await (await fetch(`/build/${fixture}/source.bin`)).arrayBuffer());
  if (canonical.length !== reconstructed.length || !canonical.every((byte,i) => byte === reconstructed[i])) throw new Error('Zstandard reconstruction differs');
  if (zstdLoader.getTelemetry().requests !== 1 || zstdLoader.getTelemetry().workerDecodes !== 1) throw new Error('repeated chunks were not deduplicated or worker was not used');
  out.textContent = 'M32_3_IDB_CACHE_PASS\n' + JSON.stringify({ offlineHit: true, corruptionRecovery: true, status, requests,
    zstdExact: true, canonicalBytes: canonical.length, zstdRequests: zstdLoader.getTelemetry().requests,
    workerDecodes: zstdLoader.getTelemetry().workerDecodes });
} catch (error) { out.textContent = 'M32_3_IDB_CACHE_FAIL\n' + (error?.stack ?? String(error)); }
finally {
  cache?.close();
  indexedDB.deleteDatabase(name);
}
