import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';
const ids=['hold','low','high','deadline'];
const assets=ids.map(id=>({id,url:id,sha256:createHash('sha256').update(id).digest('hex'),
  byteLength:Buffer.byteLength(id),encoding:'identity'}));
let release, started;
const blocked=new Promise(resolve=>{release=resolve;});
const running=new Promise(resolve=>{started=resolve;});
const order=[];
const loader=createProgressiveDelivery({version:1,assets,regions:[]},{maxConcurrent:1,fetcher:async url=>{
  order.push(url);
  if(url==='hold') {started(); await blocked;}
  return new Response(url);
}});
const hold=loader.load('hold'); await running;
const low=loader.load('low',undefined,{priority:-1});
const high=loader.load('high',undefined,{priority:1});
const promoted=loader.load('low',undefined,{priority:5});
const deadline=loader.load('deadline',undefined,{priority:-10,deadlineMs:0});
await new Promise(resolve=>setTimeout(resolve,0)); release();
await Promise.all([hold,low,high,promoted,deadline]);
assert.deepEqual(order,['hold','deadline','low','high']);
assert.equal(loader.getTelemetry().requests,4);
await assert.rejects(()=>loader.load('low',undefined,{priority:NaN}),/schedule/);
let releaseBounded, startedBounded;
const boundedBlock=new Promise(resolve=>{releaseBounded=resolve;});
const boundedRunning=new Promise(resolve=>{startedBounded=resolve;});
const bounded=createProgressiveDelivery({version:1,assets,regions:[]},{maxConcurrent:1,maxPending:1,
  fetcher:async url=>{ if(url==='hold') {startedBounded(); await boundedBlock;} return new Response(url); }});
const first=bounded.load('hold'); await boundedRunning;
const queued=bounded.load('low');
await assert.rejects(()=>bounded.load('high'),/capacity/);
releaseBounded(); await Promise.all([first,queued]);
console.log('M31_B_DEADLINE_SCHEDULING_SELFTEST_PASS',JSON.stringify(order));
