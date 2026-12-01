import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';
await MeshoptEncoder.ready;
const canonical=Uint8Array.from({length:16*1024},(_,i)=>(i*31+(i>>>4))&255);
const encoded=MeshoptEncoder.encodeVertexBuffer(canonical,1024,16);
const sha256=createHash('sha256').update(canonical).digest('hex');
const manifest={version:1,assets:[{id:'mesh',url:'mesh',sha256,byteLength:canonical.length,
  encodedByteLength:encoded.length,encoding:'meshopt',meshoptStride:16}],regions:[]};
const loader=createProgressiveDelivery(manifest,{fetcher:async()=>new Response(encoded),meshoptMode:'main'});
assert.deepEqual(await loader.load('mesh'),canonical);
const bad=createProgressiveDelivery({...manifest,assets:[{...manifest.assets[0],sha256:'0'.repeat(64)}]},
  {fetcher:async()=>new Response(encoded),meshoptMode:'main'});
await assert.rejects(()=>bad.load('mesh'),/SHA-256/);
assert.throws(()=>createProgressiveDelivery({...manifest,assets:[{...manifest.assets[0],meshoptStride:3}]}),/invalid/);
console.log('M31_B_MESHOPT_LOSSLESS_SELFTEST_PASS',JSON.stringify({canonical:canonical.length,encoded:encoded.length}));
