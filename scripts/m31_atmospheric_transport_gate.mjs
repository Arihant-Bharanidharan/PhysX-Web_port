// OPERATION GRAPHICS CLOSURE — bounded REAL public-route browser gate for the
// atmospheric-transport blocker (upstream Bruneton precomputed scattering).
//
// Drives genuine WebGPU framebuffer readbacks through the unified Genesis
// facade (PhysX.atmosphericTransport.create) in a real headless Chrome, then
// asserts the GPU readbacks, upstream descriptors and measured altitude / sun /
// attenuation deltas on the Node side. The fixture marker is a comparison
// string only; this driver never emits a marker as its own verdict.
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

const PASS = 'PHYSX_ATMOSPHERIC_TRANSPORT_PASS';
const FAIL = 'PHYSX_ATMOSPHERIC_TRANSPORT_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-atmospheric-transport-gate',
  exampleRelPath: 'examples/m31-atmospheric-transport',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 180000,
});

console.log('=== M31 ATMOSPHERIC TRANSPORT BROWSER GATE ===');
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
check(text.startsWith(PASS), 'fixture textContent starts with the atmospheric-transport PASS marker');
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
  check(results.route === 'PhysX.atmosphericTransport.create',
    'all frames were driven through the public PhysX.atmosphericTransport route');
  check(results.deviceBackend === 'webgpu',
    'frames were rendered on a real WebGPU device');
  check(/Bruneton/.test(results.classification || ''),
    'classification names the real upstream Bruneton scattering model');
  check(results.descriptor?.specifier === '@takram/three-atmosphere/webgpu' &&
    results.descriptor?.exportName === 'aerialPerspective' &&
    results.descriptor?.pinnedVersion === '@takram/three-atmosphere@0.19.1',
    'pinned upstream specifier / export / version are exposed honestly');
  check(Array.isArray(results.approximations?.wavelengthsNm) &&
    results.approximations.wavelengthsNm.length === 3 &&
    /not unrestricted spectral/.test(results.approximations.honesty || ''),
    'numerical approximations are documented (680/550/440 nm, finite LUTs)');
  check(results.gpuFrameTimeMs === null && results.gpuMemoryBytes === null &&
    results.denoiseReconstructionMs === null,
    'unmeasured GPU time / memory / denoiser stay null, not fabricated');

  const modules = results.modules || {};
  for (const label of [
    'physx-web', 'three/webgpu', 'three/tsl', 'physx-web/rendering',
    '@takram/three-geospatial', '@takram/three-atmosphere',
    '@takram/three-atmosphere/webgpu',
  ]) {
    check(modules[label]?.ok === true, 'real ' + label + ' module loaded in-browser');
  }

  check(results.frame?.width === 64 && results.frame?.height === 64 &&
    Number.isFinite(results.frame?.readbacks) && results.frame.readbacks >= 9,
    'at least nine genuine 64x64 GPU framebuffer readbacks were performed');

  const baseline = results.baseline;
  check(baseline?.pixelCount === 64 * 64 && baseline?.channels === baseline.pixelCount * 4 &&
    baseline?.nonBlackFraction > 0.05,
    'baseline raster frame is a genuine full non-black RGBA image');
  check(results.lowAltitude?.pixelCount === 64 * 64 &&
    results.highAltitude?.pixelCount === 64 * 64 &&
    results.sunset?.pixelCount === 64 * 64,
    'altitude and sunset frames are genuine full RGBA images');

  check(Number.isFinite(results.deltas?.transport?.signatureAbs) &&
    results.deltas.transport.signatureAbs > 0,
    'real aerial-perspective transport changed the measured framebuffer');
  check(Number.isFinite(results.deltas?.altitude?.signatureAbs) &&
    results.deltas.altitude.signatureAbs > 0,
    'altitude-dependent scattering produced a measurable pixel delta');
  check(results.sun?.dot < 0.95 && Number.isFinite(results.sun?.dot),
    'upstream getSunDirectionECEF produced a distinct sunset sun vector');
  check(Number.isFinite(results.deltas?.sunset?.signatureAbs) &&
    results.deltas.sunset.signatureAbs > 0,
    'sunset sun direction changed the measured scattering framebuffer');
  check(Number.isFinite(results.deltas?.sunset?.redAvgAbs) &&
    (results.deltas.sunset.redAvgAbs > 0 || results.deltas.sunset.blueAvgAbs > 0),
    'sun-angle change altered the spectral (red/blue) balance of the frame');
  check(Number.isFinite(results.attenuation?.farHalfChange) &&
    results.attenuation.farHalfChange > 0 &&
    results.attenuation.farHalfChange >= results.attenuation.nearHalfChange,
    'distant object was measurably more attenuated than the near object');

  check(results.lut?.initialResolution?.transmittance?.[0] > 0 &&
    results.lut?.reducedResolution?.transmittance?.[0] > 0,
    'public LUT dimension readback reports upstream storage dimensions');
  check(Number.isFinite(results.lut?.numericalControlDelta?.signatureAbs) &&
    results.lut.numericalControlDelta.signatureAbs > 0,
    'supported Bruneton coefficient updates changed a GPU-completed framebuffer');
  check(Number.isFinite(results.lut?.resolutionDelta?.signatureAbs) &&
    results.lut.resolutionDelta.signatureAbs > 0,
    'regenerated LUT resolution changed a GPU-completed framebuffer');
  check(Number.isFinite(results.lut?.convergenceDelta?.signatureAbs) &&
    Number.isFinite(results.lut?.convergenceTolerance) &&
    results.lut.convergenceDelta.signatureAbs <= results.lut.convergenceTolerance,
    'canonical parameter and LUT restoration converged within the stated pixel tolerance');
}

const gatePassed = problems.length === 0;
console.log('=== DRIVER SUMMARY: ' + (gatePassed ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
if (gatePassed) console.log('PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS');
console.log(JSON.stringify({ gatePassed, failedAsserts: problems.length }));
process.exitCode = gatePassed ? 0 : 1;
