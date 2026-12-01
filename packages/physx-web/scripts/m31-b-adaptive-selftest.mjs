import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PhysX } from '../dist/index.js';
const choose=PhysX.assets.chooseAdaptiveDelivery;
assert.equal(choose,PhysX.streaming.chooseAdaptiveDelivery);
const base={bandwidthBytesPerSecond:1_000_000,latencyMs:20,availableMemoryBytes:100_000_000,maxConcurrent:2};
const small=choose({...base,assets:[{id:'critical',canonicalBytes:1000,requiredForStart:true},
  {id:'later',canonicalBytes:1000}]});
assert.equal(small.mode,'eager');
const large=choose({...base,assets:[{id:'critical',canonicalBytes:1000,requiredForStart:true},
  {id:'large',canonicalBytes:20_000_000,compressedBytes:10_000_000,decodeBytesPerSecond:100_000_000}]});
assert.equal(large.mode,'progressive');
assert.equal(large.assets.find(a=>a.id==='large').encoding,'compressed');
const slow=choose({...base,assets:[{id:'slow',canonicalBytes:1000,compressedBytes:900,decodeBytesPerSecond:100}]});
assert.equal(slow.assets[0].encoding,'identity');
const bytes=new Uint8Array(1000).fill(7), sha256=createHash('sha256').update(bytes).digest('hex');
const manifest={version:1,assets:[{id:'slow',url:'compressed',sha256,byteLength:1000,encoding:'gzip'}],regions:[]};
const selected=PhysX.assets.selectAdaptiveRepresentations(manifest,slow,{slow:{identity:{url:'identity'}}});
assert.equal(selected.assets[0].url,'identity');
assert.equal(selected.assets[0].sha256,sha256);
const delivery=await PhysX.assets.createProgressiveDelivery(selected,{fetcher:async url=>{
  assert.equal(url,'identity'); return new Response(bytes);
}});
assert.deepEqual(await delivery.load('slow'),bytes);
assert.throws(()=>PhysX.assets.selectAdaptiveRepresentations(manifest,slow,{}),/unavailable/);
const cached=choose({...base,availableMemoryBytes:999,assets:[{id:'cached',canonicalBytes:1000,cached:true,requiredForStart:true}]});
assert.deepEqual(cached.blockedByMemory,['cached']);
assert.equal(cached.assets[0].transferredBytes,0);
assert.throws(()=>choose({...base,assets:[{id:'x',canonicalBytes:1},{id:'x',canonicalBytes:1}]}),/invalid/);
console.log('M31_B_ADAPTIVE_POLICY_SELFTEST_PASS',JSON.stringify({small:small.mode,large:large.mode}));
