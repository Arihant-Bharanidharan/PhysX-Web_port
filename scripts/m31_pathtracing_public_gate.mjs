// OPERATION GRAPHICS CLOSURE — bounded REAL public-route path-tracing browser gate.
//
// Drives one real WebGPU path-traced frame through the UNIFIED Genesis facade
// (PhysX.graphics.pathtracing) in a real headless Chrome, then asserts the GPU
// sample-count readback, timing and presented framebuffer on the Node side.
// The fixture marker is a comparison string only; this driver never emits a
// marker as its own verdict.
import { execFileSync } from 'node:child_process';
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

const PASS = 'PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS';
const FAIL = 'PHYSX_PATH_TRACING_PUBLIC_ROUTE_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-pathtracing-public',
  exampleRelPath: 'examples/m31-pathtracing-public',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 150000,
});

console.log('=== M31 PUBLIC-ROUTE PATH-TRACING BROWSER GATE ===');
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
check(text.startsWith(PASS), 'fixture textContent starts with the PUBLIC PASS marker');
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
  check(payload.status === PASS, 'fixture JSON status equals PUBLIC PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 10,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  check(payload.results?.route === 'PhysX.graphics.pathtracing',
    'frame was driven through the public PhysX.graphics.pathtracing route');

  const modules = payload.results?.modules || {};
  check(modules['physx-web']?.ok === true,
    'real unified physx-web Genesis facade loaded in-browser');
  check(modules['three/webgpu']?.ok === true,
    'real three/webgpu module loaded in-browser');

  const counts = payload.results?.sampleCounts || {};
  check(Number.isFinite(counts.min) && counts.min > 0,
    'public GPU sample-count readback min > 0 (a path-traced frame ran)');
  check(Number.isFinite(counts.max) && counts.max >= counts.min,
    'public sample-count max finite and >= min');
  check(Number.isFinite(payload.results?.renderTimeMs) && payload.results.renderTimeMs >= 0,
    'public render time is finite and non-negative');
  check(payload.results?.renderInfo?.width === 64 && payload.results?.renderInfo?.height === 64,
    'public inspect() reported the genuine 64x64 target');
  check(Number.isFinite(payload.results?.telemetry?.renderCalls) &&
    payload.results.telemetry.renderCalls >= 6,
    'public render() accumulated multiple real upstream samples');
  check(payload.results?.framebuffer?.png === true &&
    Number.isFinite(payload.results?.framebuffer?.length) &&
    payload.results.framebuffer.length > 100,
    'public exportImage() returned a genuine presented PNG framebuffer');
  console.log('DRIVER_NOTE|public getHDRTexture() present=' + payload.results?.hdrTexturePresent +
    ' (informational: upstream target getter returns outputTarget ?? null)');

  check(payload.results?.gpuFrameTimeMs === null &&
    payload.results?.gpuMemoryBytes === null &&
    payload.results?.denoiseReconstructionMs === null,
    'unmeasured GPU time / memory / denoise cost stay null, not fabricated');

  const status = payload.results?.status || {};
  check(status.status !== 'VERIFIED',
    'public route status was never upgraded to VERIFIED by the fixture');
  console.log('DRIVER_NOTE|public route status=' + status.status +
    (status.blockers?.length ? '|blockers=' + status.blockers.join(' | ') : ''));
}

const gatePassed = problems.length === 0;
console.log('=== DRIVER SUMMARY: ' + (gatePassed ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
console.log(JSON.stringify({ gatePassed, failedAsserts: problems.length }));
process.exitCode = gatePassed ? 0 : 1;
