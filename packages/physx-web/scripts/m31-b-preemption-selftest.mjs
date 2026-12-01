import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';

const lowBytes = new TextEncoder().encode('abcdef');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
let lowStarted, firstChunkSent;
const started = new Promise(resolve => { lowStarted = resolve; });
const firstChunk = new Promise(resolve => { firstChunkSent = resolve; });
const calls = [];
let lowRangeRequested = false;
const loader = createProgressiveDelivery({ version: 1, regions: [], assets: [
  { id: 'prefetch', url: '/prefetch', sha256: sha256(lowBytes), byteLength: lowBytes.length,
    encodedByteLength: lowBytes.length, encoding: 'identity' },
  { id: 'urgent', url: '/urgent', sha256: sha256(new TextEncoder().encode('now')),
    byteLength: 3, encoding: 'identity' },
] }, { maxConcurrent: 1, fetcher: async (url, init) => {
  calls.push([url, init.headers?.Range]);
  if (url === '/urgent') return new Response('now');
  if (init.headers?.Range) {
    lowRangeRequested = true;
    return new Response(lowBytes.slice(3), { status: 206,
      headers: { 'Content-Range': 'bytes 3-5/6' } });
  }
  lowStarted();
  let controller;
  const body = new ReadableStream({
    start(c) {
      controller = c;
      c.enqueue(lowBytes.slice(0, 3));
      firstChunkSent();
      init.signal.addEventListener('abort', () => c.error(init.signal.reason), { once: true });
    },
  });
  return new Response(body);
} });

const low = loader.load('prefetch', undefined, { priority: -1 });
await Promise.all([started, firstChunk]);
const urgent = await loader.load('urgent', undefined, { priority: 10, urgent: true });
assert.equal(new TextDecoder().decode(urgent), 'now');
const recovered = await low;
assert.deepEqual(recovered, lowBytes, 'resumed bytes must exactly reconstruct the canonical asset');
assert.equal(lowRangeRequested, true, 'preempted asset must resume with a validated byte range');
assert.equal(loader.getTelemetry().preemptedDownloads, 1);
assert.equal(loader.getTelemetry().resumedDownloads, 1);
assert.deepEqual(calls, [['/prefetch', undefined], ['/urgent', undefined], ['/prefetch', 'bytes=3-']]);

let rejectRange = false;
const strict = createProgressiveDelivery({ version: 1, regions: [], assets: [
  { id: 'asset', url: '/asset', sha256: sha256(lowBytes), byteLength: lowBytes.length,
    encodedByteLength: lowBytes.length, encoding: 'identity' },
] }, { fetcher: async (_url, init) => init.headers?.Range
  ? (rejectRange = true, new Response(lowBytes.slice(2), { status: 206,
    headers: { 'Content-Range': 'bytes 2-5/6' } }))
  : new Response(lowBytes) });
assert.deepEqual(await strict.load('asset'), lowBytes);
assert.equal(rejectRange, false);
console.log('M31_B_URGENT_PREEMPTION_SELFTEST_PASS', JSON.stringify(loader.getTelemetry()));
