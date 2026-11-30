// OPERATION GRAPHICS CLOSURE — bounded REAL public-route browser gate for the
// volumetric-clouds blocker (upstream @yong_three/three-clouds WebGPU clouds).
//
// Drives genuine WebGPU framebuffer readbacks through the unified Genesis
// facade (PhysX.volumetricClouds.create) in a real headless Chrome, then asserts
// the GPU readbacks, upstream descriptors and measured density / sun / cloud-
// shadow deltas on the Node side. The fixture marker is a comparison string
// only; this driver never emits a marker as its own verdict.
//
// Crediting rule: import/construction success alone is never evidence. Every
// credited claim is backed by real RGBA framebuffers whose pixels changed.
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

const PASS = 'PHYSX_VOLUMETRIC_CLOUDS_PASS';
const FAIL = 'PHYSX_VOLUMETRIC_CLOUDS_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-volumetric-clouds-gate',
  exampleRelPath: 'examples/m31-volumetric-clouds',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 180000,
});

console.log('=== M31 VOLUMETRIC CLOUDS BROWSER GATE ===');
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
check(text.startsWith(PASS), 'fixture textContent starts with the volumetric-clouds PASS marker');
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
  check(payload.status === PASS, 'fixture JSON status equals the PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 20,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const results = payload.results || {};
  check(results.route === 'PhysX.volumetricClouds.create',
    'all frames were driven through the public PhysX.volumetricClouds route');
  check(results.deviceBackend === 'webgpu',
    'frames were rendered on a real WebGPU device');
  check(/raymarched volumetric clouds/.test(results.classification || ''),
    'classification names the real upstream raymarched volumetric-cloud pipeline');
  check(results.descriptor?.specifier === '@yong_three/three-clouds/webgpu' &&
    results.descriptor?.exportName === 'clouds' &&
    results.descriptor?.pinnedVersion === '@yong_three/three-clouds@0.1.3',
    'pinned upstream specifier / export / version are exposed honestly');
  check(/CloudShadowNode/.test(results.limits?.shadow || '') &&
    /aerial perspective/i.test(results.limits?.sunTransmittance || ''),
    'cloud-shadow node and aerial-perspective sun-transmittance hook are documented');
  check(!/verified/i.test(JSON.stringify(results.descriptor || {}).replace(/"verified":false/g, '')) ||
    results.descriptor?.verified === false,
    'descriptor does not self-promote to VERIFIED');
  check(results.gpuFrameTimeMs === null && results.gpuMemoryBytes === null &&
    results.denoiseReconstructionMs === null,
    'unmeasured GPU time / memory / denoiser stay null, not fabricated');

  const modules = results.modules || {};
  for (const label of [
    'physx-web', 'three/webgpu', 'three/tsl', 'physx-web/volumetric-clouds',
    '@yong_three/three-clouds/webgpu', '@takram/three-atmosphere/webgpu',
    '@takram/three-geospatial',
  ]) {
    check(modules[label]?.ok === true, 'real ' + label + ' module loaded in-browser');
  }

  check(results.assets?.localWeather === true && results.assets?.turbulence === true &&
    results.assets?.shape === true && results.assets?.shapeDetail === true &&
    results.assets?.stbn === 'generated',
    'four same-origin cloud textures and a deterministic STBN texture were used');

  check(results.frame?.width === 64 && results.frame?.height === 64 &&
    Number.isFinite(results.frame?.readbacks) && results.frame.readbacks >= 5,
    'at least five genuine 64x64 GPU framebuffer readbacks were performed');

  const baseline = results.baseline;
  check(baseline?.pixelCount === 64 * 64 && baseline?.channels === baseline.pixelCount * 4 &&
    baseline?.nonBlackFraction > 0.05 && baseline?.distinctColors >= 2,
    'baseline raster frame is a genuine full non-black, varied RGBA image');
  check(results.cloudsOn?.pixelCount === 64 * 64 &&
    results.cloudsSunLate?.pixelCount === 64 * 64 &&
    results.bsmOn?.pixelCount === 64 * 64 &&
    results.bsmOff?.pixelCount === 64 * 64,
    'cloud, sun and cloud-shadow frames are genuine full RGBA images');

  check(Number.isFinite(results.deltas?.density?.signatureAbs) &&
    results.deltas.density.signatureAbs > 0,
    'real volumetric clouds changed the framebuffer vs the no-cloud baseline');
  check(results.sun?.dot < 0.99 && Number.isFinite(results.sun?.dot),
    'upstream getSunDirectionECEF produced distinct noon / late sun vectors');
  check(Number.isFinite(results.deltas?.sun?.signatureAbs) &&
    results.deltas.sun.signatureAbs > 0,
    'sun direction change altered the measured cloud framebuffer');
  check(Number.isFinite(results.deltas?.shadow?.signatureAbs) &&
    results.deltas.shadow.signatureAbs > 0,
    'cloud-shadow (cascaded beer shadow map) toggle changed the measured cloud framebuffer');
}

const gatePassed = problems.length === 0;
console.log('=== DRIVER SUMMARY: ' + (gatePassed ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
console.log(JSON.stringify({ gatePassed, failedAsserts: problems.length }));
process.exitCode = gatePassed ? 0 : 1;
