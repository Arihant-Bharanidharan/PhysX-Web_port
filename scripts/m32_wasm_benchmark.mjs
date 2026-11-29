/** M32 production SDK scalar-WASM body snapshot + scene-query benchmark.
 * Run serially after `npm run build` in packages/physx-web. No GPU is used.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(repo, 'packages/physx-web/dist');
const args = process.argv.slice(2);
const value = (flag, fallback) => {
  const at = args.indexOf(flag);
  return at < 0 ? fallback : args[at + 1];
};
const bodies = Number(value('--bodies', '96'));
const trials = Number(value('--trials', '200'));
const warmup = Number(value('--warmup', '20'));
const output = value('--output', '');
if (![bodies, trials, warmup].every(Number.isSafeInteger) || bodies < 1 || bodies > 4096 || trials < 10 || trials > 10000 || warmup < 0 || warmup > 1000) {
  throw new Error('invalid bounds: bodies 1..4096, trials 10..10000, warmup 0..1000');
}

const { createPhysics } = await import(pathToFileURL(resolve(dist, 'index.js')).href);
const glue = await import(pathToFileURL(resolve(dist, 'vendor/wasm/physx-web.js')).href);
const wasmBinary = readFileSync(resolve(dist, 'vendor/wasm/physx-web.wasm'));
const module = await glue.default({ wasmBinary });
const session = await createPhysics({ backend: 'wasm', wasmFactory: async () => module });
try {
  for (let i = 0; i < bodies; i++) {
    await session.addBox({ position: [i % 12, 3 + Math.floor(i / 12) * 2, Math.floor(i / 12)] });
  }
  await session.step();
  const before = await session.serialize();
  const checkpoint = await session.createCheckpoint();
  const first = (await session.getBodies())[0];
  await session.setVelocity(first, [1, 2, 3]);
  await session.restoreCheckpoint(checkpoint);
  const after = await session.serialize();
  if (before.length !== after.length || before.some((byte, i) => byte !== after[i])) {
    throw new Error('checkpoint round-trip changed serialized world bytes');
  }
  const run = async () => {
    const states = await session.getBodies();
    const hit = await session.raycast([0, 20, 0], [0, -20, 0]);
    if (states.length !== bodies || !hit || !Number.isFinite(hit.distance)) {
      throw new Error(`numerical contract failed: states=${states.length}, hit=${JSON.stringify(hit)}`);
    }
    return { states, hit };
  };
  for (let i = 0; i < warmup; i++) await run();
  // Emscripten replaces its own lazy malloc wrapper on first use. Instrument
  // only after warmup so both original and optimized SDKs are counted fairly.
  let mallocCalls = 0;
  let freeCalls = 0;
  const malloc = module._malloc;
  const free = module._free;
  module._malloc = (...a) => { mallocCalls++; return malloc(...a); };
  module._free = (...a) => { freeCalls++; return free(...a); };
  const samples = [];
  let checksum = 0;
  for (let i = 0; i < trials; i++) {
    const start = performance.now();
    const { states, hit } = await run();
    samples.push(performance.now() - start);
    checksum += states[0].position[1] + hit.distance;
  }
  samples.sort((a, b) => a - b);
  const percentile = (p) => samples[Math.ceil(p * samples.length) - 1];
  const diff = spawnSync('git', ['diff', '--quiet', '--', 'packages/physx-web/src/wasm-runtime.ts'], { cwd: repo });
  if (diff.status !== 0 && diff.status !== 1) throw new Error(`git source probe failed: ${diff.stderr}`);
  const result = {
    schema: 'physx-m32-wasm-benchmark-v1',
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    modifiedSource: diff.status === 1,
    sourceDigest: createHash('sha256').update(readFileSync(resolve(repo, 'packages/physx-web/src/wasm-runtime.ts'))).digest('hex'),
    builtArtifactDigest: createHash('sha256').update(readFileSync(resolve(dist, 'wasm-runtime.js'))).digest('hex'),
    configurationDigest: createHash('sha256').update(JSON.stringify({ bodies, trials, warmup, backend: 'wasm' })).digest('hex'),
    backend: session.backend,
    runtime: process.version,
    bodies, trials, warmup, checkpointRoundTrip: true,
    medianMs: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
    mallocCalls, freeCalls, wasmHeapBytes: module.HEAPU8.byteLength, checksum,
  };
  console.log(JSON.stringify(result));
  if (output) {
    writeFileSync(output, output.endsWith('.csv')
      ? `${Object.keys(result).join(',')}\n${Object.values(result).join(',')}\n`
      : `${JSON.stringify(result, null, 2)}\n`);
  }
} finally {
  await session.dispose();
}
