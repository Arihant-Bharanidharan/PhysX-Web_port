// OPERATION GRAPHICS CLOSURE — bounded REAL public-route browser gate for two
// DISTINCT WebGPU surfaces, evidenced separately:
//   1. PhysX.oidn.capabilities / createDenoiser — the real upstream
//      OIDNDenoiser driven on a genuine half-float GPU texture.
//   2. PhysX.pathtracing.create / createPathTracingPipeline — the real
//      accumulated HDR target consumed by the working DenoiserPass, with
//      denoising ONLY on explicit request.
//
// Section 2 uses `DenoiserPass` from reconstruction.ts, NOT the OIDN wrapper
// from Section 1. A pass here must never be cited as proof of the other
// surface. Both run on ONE shared WebGPU device in a real headless Chrome; all
// assertions below are Node-side checks of genuine browser telemetry.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBrowserGate } from './m31_browser_gate.mjs';

// Resource-conscious: keep the driver below normal priority for the one
// GPU-heavy process. Best effort — never fail the gate if this is unavailable.
try {
  execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `(Get-Process -Id ${process.pid}).PriorityClass = 'BelowNormal'`,
  ], { stdio: 'ignore', windowsHide: true });
  console.log('DRIVER_NOTE|node process priority set to BelowNormal');
} catch (error) {
  console.log('DRIVER_NOTE|could not set BelowNormal priority: ' + error.message);
}

const PASS = 'PHYSX_OIDN_WEBGPU_FRAME_PASS';
const FAIL = 'PHYSX_OIDN_WEBGPU_FRAME_FAIL';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.join(repoRoot, 'packages', 'physx-web');
let exampleRelPath = 'examples/m31-oidn-webgpu-frame';
let generatedExample = null;
if (process.env.PHYSX_PACKAGE_DIST) {
  const buildRoot = path.resolve(packageRoot, 'build');
  const packageDist = path.resolve(packageRoot, process.env.PHYSX_PACKAGE_DIST);
  const relToBuild = path.relative(buildRoot, packageDist);
  if (relToBuild.startsWith('..') || path.isAbsolute(relToBuild)) {
    throw new Error('PHYSX_PACKAGE_DIST must resolve inside packages/physx-web/build');
  }
  const route = `/packages/physx-web/${path.relative(packageRoot, packageDist).split(path.sep).join('/')}/`;
  generatedExample = path.join(buildRoot, 'm31-oidn-gpu-telemetry-example');
  const resolvedGeneratedExample = path.resolve(generatedExample);
  if (!resolvedGeneratedExample.startsWith(buildRoot + path.sep)) {
    throw new Error('refusing to replace an OIDN example outside package build directory');
  }
  const sourceExample = path.join(repoRoot, exampleRelPath);
  fs.rmSync(resolvedGeneratedExample, { recursive: true, force: true });
  fs.cpSync(sourceExample, resolvedGeneratedExample, { recursive: true });
  const indexPath = path.join(resolvedGeneratedExample, 'index.html');
  const originalIndex = fs.readFileSync(indexPath, 'utf8');
  if (!originalIndex.includes('/packages/physx-web/dist/')) {
    throw new Error('OIDN example import map has no package dist mappings to redirect');
  }
  fs.writeFileSync(indexPath,
    originalIndex.replaceAll('/packages/physx-web/dist/', route));
  exampleRelPath = path.relative(repoRoot, resolvedGeneratedExample).split(path.sep).join('/');
}

const gate = await runBrowserGate({
  tag: 'm31-oidn-frame-gate',
  exampleRelPath,
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 240000,
});
if (generatedExample) {
  const buildRoot = path.resolve(packageRoot, 'build');
  const resolvedExample = path.resolve(generatedExample);
  if (!resolvedExample.startsWith(buildRoot + path.sep)) {
    throw new Error('refusing to remove OIDN example outside package build directory');
  }
  fs.rmSync(resolvedExample, { recursive: true, force: true });
}

console.log('=== M31 OIDN WEBGPU FRAME BROWSER GATE ===');
console.log(JSON.stringify({
  passed: gate.passed,
  timedOut: gate.timedOut,
  elapsed: gate.elapsed,
  pageUrl: gate.pageUrl,
}, null, 2));
console.log('--- fixture output (textContent) ---');
console.log(gate.text);
console.log('--- browser console lines ---');
console.log((gate.consoleLines || []).join('\n'));
console.log('=== END BROWSER GATE ===');

const problems = [];
function check(condition, message) {
  if (condition) console.log('DRIVER_ASSERT_OK|' + message);
  else { problems.push(message); console.log('DRIVER_ASSERT_FAIL|' + message); }
}

check(gate.passed === true, 'browser gate reported passed=true');
check(gate.timedOut === false, 'browser gate did not time out');
const text = String(gate.text || '');
check(text.startsWith(PASS), 'fixture textContent starts with the OIDN PASS marker');
check(!text.startsWith(FAIL), 'fixture textContent does not start with the FAIL marker');

const newline = text.indexOf('\n');
const jsonPart = newline >= 0 ? text.slice(newline + 1) : '';
let payload = null;
try {
  payload = JSON.parse(jsonPart);
  console.log('DRIVER_ASSERT_OK|fixture emitted parseable JSON after the leading marker line');
} catch (error) {
  problems.push('fixture JSON could not be parsed: ' + error.message);
  console.log('DRIVER_ASSERT_FAIL|fixture JSON could not be parsed: ' + error.message);
}

if (payload) {
  check(payload.status === PASS, 'fixture JSON status equals the OIDN PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 20,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const results = payload.results || {};
  check(results.deviceBackend === 'webgpu',
    'both surfaces ran on a real WebGPU device');

  // ---- Section 1: OIDN wrapper -------------------------------------------
  const caps = results.oidnCapabilities || {};
  check(caps.available === true && caps.mode === 'color-only' &&
    Array.isArray(caps.blockers) && caps.blockers.length === 0,
    'OIDN capabilities resolved with no blockers in color-only mode');
  check(caps.exports &&
    caps.exports['three-gpu-pathtracer/webgpu#OIDNDenoiser'] === true &&
    caps.exports['oidn-webgpu/dist/oidn.js#initUNetFromURL'] === true,
    'real upstream denoiser and runtime exports resolved in-browser');
  check(caps.weightUrls && Object.keys(caps.weightUrls).length === 4,
    'all four same-origin vendored .tza weight URLs resolved');

  const oidn = results.oidn || {};
  check(oidn.status === 'EXPERIMENTAL' && oidn.complete === true &&
    oidn.mode === 'color-only',
    'OIDN wrapper stayed EXPERIMENTAL and the genuine pass completed');
  const tel = oidn.telemetry || {};
  check(Number.isFinite(tel.progressEvents) && tel.progressEvents > 0 &&
    tel.errorEvents === 0 && tel.lastProgress === 1,
    'genuine upstream progress reached 1.0 with no error events');
  check(Number.isFinite(tel.lastDenoiseMs) && tel.lastDenoiseMs > 0 &&
    Number.isFinite(tel.lastCompleteMs) && tel.lastCompleteMs > 0,
    'denoise and completion times were measured from real calls');
  check(Number.isFinite(tel.lastOperationToQueueCompletionMs) &&
    tel.lastOperationToQueueCompletionMs >= tel.lastDenoiseMs &&
    Number.isFinite(tel.lastQueueDrainMs) && tel.lastQueueDrainMs >= 0 &&
    tel.queueCompletionUnavailableReason === null,
    'opt-in GPU queue completion was measured after the real OIDN pass');
  check(tel.gpuExecutionMs === null && /command encoder/.test(tel.gpuExecutionUnavailableReason),
    'unsupported OIDN GPU execution timing remains null with its encoder limitation');
  check(tel.colorOnlyFallbacks === 1 && tel.auxInputsUsed === 0,
    'color-only fallback counted; no auxiliary guides were fabricated');
  check(Number.isFinite(oidn.noiseBefore) && oidn.noiseBefore > 0.05 &&
    Number.isFinite(oidn.noiseAfter) && oidn.noiseAfter < oidn.noiseBefore &&
    Number.isFinite(oidn.denoisedMean) && oidn.denoisedMean > 0.1,
    'raw GPU readback shows real HDR texels with reduced neighbour noise');
  check(Number.isFinite(oidn.waitedFrames) && oidn.waitedFrames > 0,
    'completion was observed by yielding genuine animation frames');

  // ---- Section 2: explicit pipeline, separate evidence -------------------
  const pipeline = results.pipeline || {};
  check(pipeline.modelName === 'rt_hdr_small',
    'the real HDR denoise model was selected on explicit request');
  check(Array.isArray(pipeline.denoisedSize) && pipeline.denoisedSize[0] === 64 &&
    pipeline.denoisedSize[1] === 64,
    'denoiseNow() produced a full-resolution 64x64 texture');
  check(Number.isFinite(pipeline.sampleCounts?.min) && pipeline.sampleCounts.min > 0 &&
    pipeline.sampleCounts.max >= pipeline.sampleCounts.min,
    'real GPU sample-count readback with min > 0');
  check(Number.isFinite(pipeline.renderTimeMs) && pipeline.renderTimeMs >= 0,
    'path-tracer render time is finite and non-negative');

  const timings = pipeline.timings || {};
  for (const key of ['initMs', 'shaderCompileMs', 'firstFrameMs', 'steadySampleMs', 'denoiseMs']) {
    check(Number.isFinite(timings[key]), 'pipeline ' + key + ' was measured from a real operation');
  }
  check(timings.reconstructionMs === null,
    'no upscaler attached; reconstruction timing stays null, not fabricated');
}

const gatePassed = problems.length === 0;
console.log('=== DRIVER SUMMARY: ' + (gatePassed ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
console.log(JSON.stringify({ gatePassed, failedAsserts: problems.length }));
process.exitCode = gatePassed ? 0 : 1;
