import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createProgressiveDelivery } from '../dist/lossless-delivery.js';

const payload = randomBytes(32768);
const sha256 = createHash('sha256').update(payload).digest('hex');
let requests = 0, range;
const server = createServer((request, response) => {
  requests++;
  range = request.headers.range;
  if (!range) {
    response.writeHead(200, { 'Content-Length': payload.length });
    response.write(payload.subarray(0, 8192));
    setTimeout(() => response.destroy(), 30);
  } else {
    const start = Number(/^bytes=(\d+)-$/.exec(range)?.[1]);
    assert.equal(start, 8192);
    response.writeHead(206, { 'Content-Length': payload.length-start,
      'Content-Range': `bytes ${start}-${payload.length-1}/${payload.length}` });
    response.end(payload.subarray(start));
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const delivery = createProgressiveDelivery({ version: 1, assets: [{ id:'asset',
    url:`http://127.0.0.1:${server.address().port}/asset`, sha256,
    byteLength:payload.length, encodedByteLength:payload.length, encoding:'identity' }], regions:[] });
  const actual = await delivery.load('asset');
  assert.deepEqual(Buffer.from(actual), payload);
  const telemetry = delivery.getTelemetry();
  assert.equal(requests, 2);
  assert.equal(telemetry.resumedDownloads, 1);
  assert.equal(telemetry.transferredBytes, payload.length);
  console.log('M32_3_RANGE_RESUME_SELFTEST_PASS', JSON.stringify({requests, range, ...telemetry}));
} finally { server.close(); }
