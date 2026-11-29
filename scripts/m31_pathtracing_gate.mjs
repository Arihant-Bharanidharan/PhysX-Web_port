// OPERATION PRISM ULTRA — bounded REAL path-tracing browser gate.
//
// Drives one real WebGPU path-traced frame through upstream
// three-gpu-pathtracer in a real headless Chrome, then asserts the GPU
// sample-count readback and timing on the Node side. The fixture marker is a
// comparison string only; this driver never emits a marker as its own verdict.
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

const PASS = 'PHYSX_PATH_TRACING_REAL_FRAME_PASS';
const FAIL = 'PHYSX_PATH_TRACING_REAL_FRAME_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-pathtracing-real',
  exampleRelPath: 'examples/m31-pathtracing-real',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 150000,
});

console.log('=== M31 REAL PATH-TRACING BROWSER GATE ===');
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
check(text.startsWith(PASS), 'fixture textContent starts with the PASS marker');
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
  check(payload.status === PASS, 'fixture JSON status equals PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 8,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const modules = payload.results?.modules || {};
  check(modules['three/webgpu']?.ok === true,
    'real three/webgpu module loaded in-browser');
  check(modules['three-gpu-pathtracer/webgpu']?.ok === true,
    'real three-gpu-pathtracer/webgpu module loaded in-browser');

  const counts = payload.results?.sampleCounts || {};
  check(Number.isFinite(counts.min) && counts.min > 0,
    'real GPU sample-count readback min > 0 (a path-traced frame ran)');
  check(Number.isFinite(counts.max) && counts.max >= counts.min,
    'sample-count max finite and >= min');
  check(payload.results?.renderSampleCalls >= 6,
    'multiple real renderSample() calls executed');
  check(Number.isFinite(payload.results?.renderTimeMs) && payload.results.renderTimeMs >= 0,
    'real render time is finite and non-negative');

  check(payload.results?.gpuFrameTimeMs === null &&
    payload.results?.gpuMemoryBytes === null &&
    payload.results?.denoiseReconstructionMs === null,
    'unmeasured GPU time / memory / denoise cost stay null, not fabricated');

  const wrapperStatus = payload.results?.wrapperStatus || {};
  check(wrapperStatus.status !== 'VERIFIED',
    'wrapper status was never upgraded to VERIFIED');
  noteHonestWrapper(wrapperStatus);
}

function noteHonestWrapper(status) {
  const blockers = Array.isArray(status.blockers) ? status.blockers.join(' | ') : '';
  console.log('DRIVER_NOTE|wrapper status=' + status.status +
    (blockers ? '|blockers=' + blockers : ''));
}

console.log('=== DRIVER SUMMARY: ' + (problems.length === 0 ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
process.exitCode = problems.length === 0 ? 0 : 1;
