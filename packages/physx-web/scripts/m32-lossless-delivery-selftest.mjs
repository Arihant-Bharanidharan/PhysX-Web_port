import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { PhysX } from '../dist/index.js';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';

function bytes(size, seed) {
  const out = new Uint8Array(size);
  let state = seed;
  for (let i = 0; i < size; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (i % 97 < 80) ? seed : state & 255;
  }
  return out;
}
const canonical = new Map([
  ['collision-a', bytes(4096, 1)], ['navigation-a', bytes(2048, 2)],
  ['collision-b', bytes(4096, 3)], ['navigation-b', bytes(2048, 4)],
  ['shared-mesh', bytes(65536, 5)], ['texture-a', bytes(524288, 6)],
  ['texture-b', bytes(524288, 7)], ['animation', bytes(8192, 8)],
  ['audio', bytes(32768, 9)],
]);
const assets = [...canonical].map(([id, value]) => ({
  id, url: `https://fixture.invalid/${id}.gz`,
  sha256: createHash('sha256').update(value).digest('hex'),
  byteLength: value.byteLength, encoding: 'gzip',
}));
const manifest = { version: 1, assets, regions: [
  { id: 'a', required: ['collision-a', 'navigation-a'], optional: ['shared-mesh', 'texture-a', 'animation', 'audio'] },
  { id: 'b', required: ['collision-b', 'navigation-b'], optional: ['shared-mesh', 'texture-b', 'animation', 'audio'] },
] };
const payloads = new Map([...canonical].map(([id, value]) => [id, gzipSync(value)]));
const payloadFor = (url) => payloads.get(url.split('/').at(-1).replace('.gz', ''));

let transferred = 0;
let active = 0;
let peakActive = 0;
const fetcher = async (url, { signal }) => {
  if (signal.aborted) throw signal.reason;
  active++;
  peakActive = Math.max(peakActive, active);
  try {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (signal.aborted) throw signal.reason;
    const payload = payloadFor(url);
    if (!payload) return new Response(null, { status: 404 });
    transferred += payload.byteLength;
    return new Response(payload);
  } finally { active--; }
};
const eagerStart = performance.now();
for (const asset of assets) await fetcher(asset.url, { signal: new AbortController().signal });
const eagerMs = performance.now() - eagerStart;
const eagerBytes = transferred;
transferred = 0;

if (PhysX.assets.createProgressiveDelivery !== PhysX.streaming.createProgressiveDelivery) {
  throw new Error('public facade aliases differ');
}
const facadeDelivery = await PhysX.assets.createProgressiveDelivery(manifest, { fetcher, cacheBudgetBytes: 0 });
if (typeof facadeDelivery.stageRegion !== 'function') throw new Error('lazy public facade did not create delivery');
const delivery = createProgressiveDelivery(manifest, { fetcher, maxConcurrent: 2, cacheBudgetBytes: 2 * 1024 * 1024 });
let activated = 0;
const world = { getRegionResidency() { return { state: 'STAGED' }; },
  activateRegion(id) { if (id !== 'a') throw new Error('wrong region'); activated++; } };
const coldStart = performance.now();
const staged = await delivery.activateRegion('a', world);
const prerequisiteReadyMs = performance.now() - coldStart;
const prerequisiteBytes = transferred;
if (activated !== 1 || staged.required.size !== 2 || prerequisiteBytes >= eagerBytes) {
  throw new Error('progressive staging did not reduce prerequisite bytes');
}
for (const [id, value] of staged.required) {
  if (!Buffer.from(value).equals(canonical.get(id))) throw new Error(`non-exact required asset ${id}`);
}
await delivery.prefetchRegion('a');
await delivery.stageRegion('b');
await delivery.prefetchRegion('b');
for (const [id, expected] of canonical) {
  const actual = await delivery.load(id);
  if (!Buffer.from(actual).equals(expected)) throw new Error(`non-exact decoded asset ${id}`);
}
const altered = await delivery.load('collision-a');
altered[0] ^= 1;
if (!Buffer.from(await delivery.load('collision-a')).equals(canonical.get('collision-a'))) {
  throw new Error('caller mutated cached canonical bytes');
}
const stats = delivery.getTelemetry();
if (stats.requests !== assets.length || stats.cacheHits < 1 || stats.cacheBytes > 2 * 1024 * 1024 || peakActive > 2) {
  throw new Error(`dedup/cache budget failed: ${JSON.stringify(stats)}`);
}

const corrupt = createProgressiveDelivery(manifest, {
  fetcher: async (url) => {
    const id = url.split('/').at(-1).replace('.gz', '');
    const changed = Uint8Array.from(canonical.get(id));
    changed[0] ^= 1;
    return new Response(gzipSync(changed));
  },
});
let corruptActivated = false;
await corrupt.activateRegion('a', { getRegionResidency() { return { state: 'STAGED' }; },
  activateRegion() { corruptActivated = true; } })
  .then(() => { throw new Error('corruption was accepted'); }, () => undefined);
if (corruptActivated || corrupt.getTelemetry().cacheBytes !== 0 || corrupt.getTelemetry().integrityFailures < 1) {
  throw new Error('corrupt region activated, cached, or not identified');
}
await delivery.activateRegion('a', { getRegionResidency() { return { state: 'UNLOADED' }; },
  activateRegion() { throw new Error('unstaged M29 activation called'); } })
  .then(() => { throw new Error('unstaged M29 region accepted'); }, () => undefined);

const cancellable = createProgressiveDelivery(manifest, {
  fetcher: (url, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(new Response(payloadFor(url))), 50);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  }),
});
const pending = cancellable.load('collision-a');
cancellable.cancel('collision-a');
await pending.then(() => { throw new Error('cancelled request completed'); }, () => undefined);
if (cancellable.getTelemetry().cacheBytes !== 0) throw new Error('cancelled asset cached');
let releaseSlow;
const queueTest = createProgressiveDelivery(manifest, {
  maxConcurrent: 1,
  fetcher: async (url) => {
    if (url.includes('collision-a')) await new Promise((resolve) => { releaseSlow = resolve; });
    return new Response(payloadFor(url));
  },
});
const slow = queueTest.load('collision-a');
const queued = queueTest.load('navigation-a');
queueTest.cancel('navigation-a');
await Promise.race([
  queued.then(() => { throw new Error('queued cancel completed'); }, () => undefined),
  new Promise((_resolve, reject) => setTimeout(() => reject(new Error('queued cancel hung')), 100)),
]);
releaseSlow();
await slow;

const mutableManifest = structuredClone(manifest);
const snapshotted = createProgressiveDelivery(mutableManifest, { fetcher });
mutableManifest.assets[0].url = '/wrong.gz';
mutableManifest.regions[0].required[0] = 'wrong';
if ((await snapshotted.stageRegion('a')).required.size !== 2) {
  throw new Error('caller mutation changed validated manifest');
}
const sharedAsset = assets[0];
const shared = createProgressiveDelivery({ version: 1, assets: [sharedAsset,
  { ...sharedAsset, id: 'alias', url: '/should-not-fetch.gz' }], regions: [] }, { fetcher });
const keep = new AbortController();
const drop = new AbortController();
const kept = shared.load(sharedAsset.id, keep.signal);
const dropped = shared.load('alias', drop.signal);
drop.abort(new Error('caller cancelled'));
await dropped.then(() => { throw new Error('shared caller abort ignored'); }, () => undefined);
if (!Buffer.from(await kept).equals(canonical.get(sharedAsset.id)) || shared.getTelemetry().requests !== 1) {
  throw new Error('shared request was cancelled or fetched twice');
}
try {
  createProgressiveDelivery(manifest, { transientBudgetBytes: 65536 });
  throw new Error('transient memory budget was ignored');
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
}

const result = {
  schema: 'physx-m32-delivery-fixture-v1',
  canonicalBytes: [...canonical.values()].reduce((sum, item) => sum + item.byteLength, 0),
  eagerTransferredBytes: eagerBytes,
  prerequisiteTransferredBytes: prerequisiteBytes,
  eagerMs, prerequisiteReadyMs,
  allAssetsSha256Verified: true,
  corruptionRejected: true,
  cancellationVerified: true,
  queuedCancellationVerified: true,
  sharedCancellationVerified: true, manifestSnapshotVerified: true,
  transientBudgetVerified: true,
  assets: assets.length, regions: manifest.regions.length,
  peakActive, cacheBytes: stats.cacheBytes, cacheHits: stats.cacheHits,
};
console.log(JSON.stringify(result));
console.log('PHYSX_M32_LOSSLESS_DELIVERY_SELFTEST_PASS');
