import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';

const root=resolve('../..');
const manifest=JSON.parse(await readFile(resolve(root,'build/m32-3-zstd/manifest.json'),'utf8'));
const canonical=await readFile(resolve(root,'build/m32-3-source.bin'));
let requests=0;
const loader=createProgressiveDelivery(manifest,{ fetcher:async (url) => {
  requests++;
  return new Response(await readFile(resolve(root,url.replace(/^\//,''))));
}});
const file=manifest.files[0];
assert.equal(file.chunks.length,3);
assert.equal(manifest.assets.length,1);
assert.deepEqual(Buffer.from(await loader.loadChunks(file.chunks,file.sha256,file.byteLength)),canonical);
assert.equal(requests,1);
await assert.rejects(() => loader.loadChunks(file.chunks,'0'.repeat(64),file.byteLength),/integrity mismatch/);
const bad=createProgressiveDelivery(manifest,{ fetcher:async () => new Response(new Uint8Array([1,2,3])) });
await assert.rejects(() => bad.load(file.chunks[0]));
console.log('M32_3_ZSTD_CHUNKS_SELFTEST_PASS',JSON.stringify({canonicalBytes:canonical.length,uniqueChunks:manifest.assets.length,networkRequests:requests}));
