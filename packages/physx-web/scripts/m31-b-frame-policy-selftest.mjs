import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';

const ids=['bg-0','bg-1','bg-2','bg-3','urgent'];
const canonical=new Map(ids.map((id,index)=>[id,new Uint8Array(4096).fill(index+1)]));
const assets=ids.map(id=>({id,url:id,sha256:createHash('sha256').update(canonical.get(id)).digest('hex'),
  byteLength:canonical.get(id).byteLength,encoding:'identity'}));
const manifest={version:1,assets,regions:[]};
const pending=new Map();
let active=0,peak=0;
const delivery=createProgressiveDelivery(manifest,{resourceProfile:'desktop',maxConcurrent:4,
  backgroundPolicy:'adaptive',
  maxBackgroundConcurrency:3,maxBackgroundBytesInFlight:180000,transientBudgetBytes:1024*1024,
  fetcher:(url)=>new Promise(resolve=>{
    active++; peak=Math.max(peak,active);
    pending.set(url,()=>{active--;resolve(new Response(canonical.get(url)));});
  })});
const waitUntil=async (predicate,label)=>{
  const deadline=Date.now()+2000;
  while(!predicate()&&Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,5));
  assert(predicate(),`timed out waiting for ${label}`);
};

const background=ids.slice(0,4).map(id=>delivery.load(id,undefined,{priority:-1,background:true}));
await waitUntil(()=>pending.size===2,'background byte budget to cap two assets');
assert(delivery.getTelemetry().backgroundBytesInFlight<=180000);
const urgent=delivery.load('urgent',undefined,{priority:10,urgent:true});
await waitUntil(()=>pending.has('urgent'),'reserved foreground slot to start urgent dependency');
pending.get('urgent')();
await urgent;
for(let i=0;i<3;i++) delivery.reportFrameMetrics({frameIntervalMs:60,simulationMs:46,stateReadbackMs:12,renderSubmitMs:2});
assert.equal(delivery.getTelemetry().backgroundConcurrencyLimit,2,'frame pressure should throttle background starts');
for(const id of ['bg-0','bg-1']) pending.get(id)();
await new Promise(resolve=>setTimeout(resolve,120));
delivery.reportFrameMetrics({frameIntervalMs:16,simulationMs:2,stateReadbackMs:1,renderSubmitMs:1});
await waitUntil(()=>pending.has('bg-2'),'background queue to resume within the byte budget');
pending.get('bg-2')();
await waitUntil(()=>pending.has('bg-3'),'fourth background asset to start');
pending.get('bg-3')();
await Promise.all(background);
await new Promise(resolve=>setTimeout(resolve,320));
for(let i=0;i<12;i++) delivery.reportFrameMetrics({frameIntervalMs:16,simulationMs:2,stateReadbackMs:1,renderSubmitMs:1});
assert.equal(delivery.getTelemetry().backgroundConcurrencyLimit,3,'healthy frames should restore the configured ceiling');
assert.equal(delivery.getTelemetry().backgroundBytesInFlight,0);
assert.equal(delivery.getTelemetry().workerDecodesInFlight,0);
assert(peak<=4,'urgent plus background exceeded the configured total concurrency');

const starvePending=new Map();
const starvation=createProgressiveDelivery({version:1,assets:[assets[0]],regions:[]},{resourceProfile:'integrated',
  backgroundPolicy:'adaptive',maxConcurrent:2,maxBackgroundDeferralMs:100,transientBudgetBytes:1024*1024,
  fetcher:url=>new Promise(resolve=>starvePending.set(url,()=>resolve(new Response(canonical.get(url)))))});
starvation.reportFrameMetrics({frameIntervalMs:70,simulationMs:50,stateReadbackMs:15,renderSubmitMs:2});
const deferred=starvation.load('bg-0',undefined,{background:true});
await new Promise(resolve=>setTimeout(resolve,120));
starvation.reportFrameMetrics({frameIntervalMs:70,simulationMs:50,stateReadbackMs:15,renderSubmitMs:2});
await waitUntil(()=>starvePending.has('bg-0'),'starvation bound to release one background request');
starvePending.get('bg-0')();
await deferred;
assert.equal(starvation.getTelemetry().transferredBytes,4096);

let staleStartedAt=0;
const stale= createProgressiveDelivery({version:1,assets:[assets[0]],regions:[]},{resourceProfile:'integrated',
  backgroundPolicy:'adaptive',maxConcurrent:2,maxBackgroundDeferralMs:100,transientBudgetBytes:1024*1024,
  fetcher:url=>{staleStartedAt=Date.now();return Promise.resolve(new Response(canonical.get(url)));}});
stale.reportFrameMetrics({frameIntervalMs:70,simulationMs:50,stateReadbackMs:15,renderSubmitMs:2});
await new Promise(resolve=>setTimeout(resolve,120));
const staleRequestAt=Date.now();
await stale.load('bg-0',undefined,{background:true});
assert(staleStartedAt-staleRequestAt<100,'idle frame telemetry should release stale background pressure');

const defaults=createProgressiveDelivery({version:1,assets:[],regions:[]},{resourceProfile:'integrated'}).getTelemetry();
assert.equal(defaults.resourceProfile,'integrated');
assert.equal(defaults.backgroundConcurrencyCeiling,1);
assert.equal(defaults.backgroundPolicy,'fixed','the known-faster fixed policy must remain the SDK default');
const optInAdaptive=createProgressiveDelivery({version:1,assets:[],regions:[]},
  {resourceProfile:'integrated',backgroundPolicy:'adaptive'}).getTelemetry();
assert.equal(optInAdaptive.backgroundPolicy,'adaptive','developers must retain explicit adaptive control');
console.log('M31_B_FRAME_POLICY_SELFTEST_PASS',JSON.stringify({profile:delivery.getTelemetry().resourceProfile,
  finalConcurrency:delivery.getTelemetry().backgroundConcurrencyLimit,
  backgroundByteLimit:delivery.getTelemetry().maxBackgroundBytesInFlight,
  defaultPolicy:defaults.backgroundPolicy,adaptiveOptIn:optInAdaptive.backgroundPolicy,
  urgentMaxConcurrent:peak,starvationDeferredMs:120,idleRestartDelayMs:staleStartedAt-staleRequestAt}));
