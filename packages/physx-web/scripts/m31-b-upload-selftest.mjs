import assert from 'node:assert/strict';
import { PhysX } from '../dist/index.js';
let frame=0;
const writes=[];
const uploader=await PhysX.assets.createBoundedTextureUploader({queue:{writeTexture:(dst,data,layout,size)=>{
  writes.push({frame,y:dst.origin.y,bytes:Array.from(data.slice(layout.offset,layout.offset+size.height*layout.bytesPerRow))});
}}},{maxBytesPerFrame:16,maxPending:2,maxQueuedBytes:64,nextFrame:async()=>{frame++;}});
const a=Uint8Array.from({length:32},(_,i)=>i), b=Uint8Array.from({length:16},(_,i)=>i+32);
await Promise.all([uploader.upload({texture:{},width:2,height:4,bytes:a}),uploader.upload({texture:{},width:2,height:2,bytes:b})]);
assert.deepEqual(writes.map(x=>x.frame),[1,2,3]);
assert.deepEqual(writes.flatMap(x=>x.bytes),[...a,...b]);
assert.equal(uploader.getStats().maxWriteBytes,16);
assert.equal(uploader.getStats().pending,0);
await assert.rejects(()=>uploader.upload({texture:{},width:5,height:1,bytes:new Uint8Array(20)}),/budget/);
const controller=new AbortController(); controller.abort(new Error('cancelled'));
await assert.rejects(()=>uploader.upload({texture:{},width:2,height:1,bytes:new Uint8Array(8),signal:controller.signal}),/cancelled/);
let unblock;
const waiting=new Promise(resolve=>{unblock=resolve;});
const bounded=await PhysX.assets.createBoundedTextureUploader({queue:{writeTexture(){}}},
  {maxBytesPerFrame:16,maxPending:1,maxQueuedBytes:32,nextFrame:()=>waiting});
const pending=bounded.upload({texture:{},width:2,height:2,bytes:new Uint8Array(16)});
await assert.rejects(()=>bounded.upload({texture:{},width:2,height:2,bytes:new Uint8Array(16)}),/capacity/);
unblock(); await pending;
assert.equal(bounded.getStats().queuedBytes,0);
console.log('M31_B_BOUNDED_UPLOAD_SELFTEST_PASS',JSON.stringify(uploader.getStats()));
