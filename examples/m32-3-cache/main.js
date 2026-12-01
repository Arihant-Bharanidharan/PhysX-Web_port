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
  if(!await cache.has(a.sha256) || await cache.has(b.sha256)) throw new Error('cache metadata hint failed');
  // Seed the previous schema, then verify its data survives the v2 upgrade.
  const legacyName=`${name}-legacy`;
  const legacy=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(legacyName,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('chunks',{keyPath:'hash'});
    request.onerror=()=>reject(request.error); request.onsuccess=()=>resolve(request.result);
  });
  await new Promise((resolve,reject)=>{
    const tx=legacy.transaction('chunks','readwrite');
    tx.objectStore('chunks').put({hash:a.sha256,bytes:original.slice().buffer,size:original.length,used:1});
    tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error);
  });
  legacy.close();
  const migrated=await PhysX.assets.createIndexedDBAssetCache({name:legacyName,budgetBytes:5000});
  const migratedBytes=await migrated.get(a.sha256);
  if(!migratedBytes || !original.every((byte,i)=>byte===migratedBytes[i]) || (await migrated.inspect()).entries!==1)
    throw new Error('IndexedDB v1 migration failed');
  migrated.close(); indexedDB.deleteDatabase(legacyName);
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
  if (status.bytes > 5000 || status.entries !== 1 || await cache.get(a.sha256) || await cache.has(a.sha256)) throw new Error(`quota eviction failed ${JSON.stringify(status)}`);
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
  const meshManifest=await (await fetch(`/build/${fixture}/mesh-manifest.json`)).json();
  const meshLoader=await PhysX.assets.createProgressiveDelivery(meshManifest,{meshoptMode:'worker'});
  const meshResult=await meshLoader.load('mesh');
  const meshOriginal=new Uint8Array(await (await fetch(`/build/${fixture}/mesh.bin`)).arrayBuffer());
  if(!meshOriginal.every((byte,i)=>byte===meshResult[i]) || meshLoader.getTelemetry().workerDecodes!==1)
    throw new Error('Meshoptimizer worker reconstruction differs');
  const interrupted = await PhysX.assets.createProgressiveDelivery({version:1,regions:[],assets:[{
    id:'interrupted',url:`/build/${fixture}/source.bin?m32interrupt=1`,sha256:file.sha256,
    byteLength:file.byteLength,encodedByteLength:file.byteLength,encoding:'identity'}]});
  const recovered = await interrupted.load('interrupted');
  const resume = interrupted.getTelemetry();
  if (!canonical.every((byte,i)=>byte===recovered[i]) || resume.requests!==2 || resume.resumedDownloads!==1 || resume.transferredBytes!==canonical.length)
    throw new Error(`browser range recovery failed: ${JSON.stringify(resume)}`);
  const updateCache = await PhysX.assets.createIndexedDBAssetCache({name:`${name}-update`,budgetBytes:65536});
  try {
    const first = await PhysX.assets.createProgressiveDelivery(zstdManifest,{persistentCache:updateCache});
    await first.loadChunks(file.chunks,file.sha256,file.byteLength);
    const updatedManifest = await (await fetch(`/build/${fixture}/update/manifest.json`)).json();
    const updatedFile = updatedManifest.files[0];
    const second = await PhysX.assets.createProgressiveDelivery(updatedManifest,{persistentCache:updateCache});
    const updated = await second.loadChunks(updatedFile.chunks,updatedFile.sha256,updatedFile.byteLength);
    const updatedCanonical = new Uint8Array(await (await fetch(`/build/${fixture}/updated.bin`)).arrayBuffer());
    if (!updated.every((byte,i)=>byte===updatedCanonical[i])) throw new Error('updated asset reconstruction differs');
    if (second.getTelemetry().requests !== 1 || second.getTelemetry().persistentHits !== 1) throw new Error('incremental update did not reuse its unchanged chunk');
    var updateBytes=second.getTelemetry().transferredBytes;
  } finally { updateCache.close(); indexedDB.deleteDatabase(`${name}-update`); }
  out.textContent = 'M32_3_IDB_CACHE_PASS\n' + JSON.stringify({ offlineHit: true, corruptionRecovery: true, status, requests,
    zstdExact: true, canonicalBytes: canonical.length, zstdRequests: zstdLoader.getTelemetry().requests,
    workerDecodes: zstdLoader.getTelemetry().workerDecodes, meshoptExact:true, migration:true, updateBytes, resumeRequests:resume.requests, resumeBytes:resume.transferredBytes });
} catch (error) { out.textContent = 'M32_3_IDB_CACHE_FAIL\n' + (error?.stack ?? String(error)); }
finally {
  cache?.close();
  indexedDB.deleteDatabase(name);
}
