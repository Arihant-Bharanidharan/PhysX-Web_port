// OPERATION CONTACT SHADOWS CLOSURE — bounded REAL public-route browser gate
// for the dedicated depth-target contact-shadows surface.
//
// Drives a genuine 64x64 WebGPU framebuffer readback through the unified
// Genesis facade (PhysX.contactShadows.create) in a real headless Chrome, then
// asserts the readbacks, pinned upstream descriptor and measured deltas on the
// Node side. The fixture marker is a comparison string only; this driver never
// emits a marker as its own verdict.
//
// Crediting rule: import/construction success alone is never evidence. The
// surface is credited only for real GPU frames whose pixels change when the
// rig is added, when the blocker moves closer, and when setBlur fires. No
// GTAO / SSAO / CSM quality is claimed — this is depth-target contact
// shadowing via the pinned upstream GaussianBlurNode addon.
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

const PASS = 'PHYSX_CONTACT_SHADOWS_PASS';
const FAIL = 'PHYSX_CONTACT_SHADOWS_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-contact-shadows-gate',
  exampleRelPath: 'examples/m31-contact-shadows',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 180000,
});

console.log('=== M31 CONTACT SHADOWS BROWSER GATE ===');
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
check(text.startsWith(PASS), 'fixture textContent starts with the contact-shadows PASS marker');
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
  check(payload.status === PASS, 'fixture JSON status equals the contact-shadows PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 15,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const results = payload.results || {};
  check(results.route === 'PhysX.contactShadows',
    'the surface was driven through the public PhysX.contactShadows route');
  check(results.deviceBackend === 'webgpu',
    'frames were rendered on a real WebGPU device');
  check(results.deviceDestroyCalled === false,
    'the shared GPUDevice was never destroyed by the fixture');
  check(results.selfPromotion === 'none',
    'the wrapper never self-promoted to VERIFIED');
  check(results.verified === false,
    'the wrapper reports verified=false');
  check(results.gpuFrameTimeMs === null && results.gpuMemoryBytes === null &&
    results.denoiseReconstructionMs === null,
    'unmeasured GPU time / memory / denoise stay null, not fabricated');

  const modules = results.modules || {};
  for (const label of ['physx-web', 'physx-web/contact-shadows', 'three/webgpu',
    'three/tsl', 'three/addons/tsl/display/GaussianBlurNode.js']) {
    check(modules[label]?.ok === true, 'real ' + label + ' module loaded in-browser');
  }

  const descriptor = results.descriptor || {};
  check(descriptor.specifier === 'three/addons/tsl/display/GaussianBlurNode.js' &&
    descriptor.exportName === 'gaussianBlur',
    'descriptor pins the exact upstream specifier and export name');
  check(descriptor.classification === 'UPSTREAM three/addons/tsl/display/GaussianBlurNode.js',
    'descriptor carries the exact UPSTREAM classification');

  const handle = results.handle || {};
  check(handle.specifier === descriptor.specifier &&
    handle.exportName === descriptor.exportName &&
    handle.classification === descriptor.classification,
    'the handle exposes the pinned specifier / exportName / classification');

  check(results.depth?.isRenderTarget === true && results.depth?.renderDepthOk === true,
    'the surface owns a genuine depth RenderTarget and renderDepth() returned true');
  check(Number.isFinite(results.depth?.renderPasses) && results.depth.renderPasses >= 2,
    'at least two genuine depth-only render passes were executed');

  const gb = results.gaussianBlur || {};
  check(gb.isGaussianBlurNode === true,
    'the surface produced a genuine upstream GaussianBlurNode instance');
  check(gb.kernelSize === 3 + 2 * gb.sigma && gb.expectedKernelSize === gb.kernelSize &&
    gb.sigma === 4 && gb.kernelSize === 11,
    'the upstream 11-tap kernel (kernelSize = 3 + 2*sigma) is confirmed');

  check(results.frame?.width === 64 && results.frame?.height === 64 &&
    Number.isFinite(results.frame?.readbacks) && results.frame.readbacks >= 4,
    'at least four genuine 64x64 GPU framebuffer readbacks were performed');

  check(results.baseline?.pixelCount === 64 * 64 &&
    results.baseline?.channels === results.baseline.pixelCount * 4,
    'baseline is a genuine full 64x64 RGBA frame');
  const groupDelta = results.withShadowGroup?.delta || {};
  check(results.withShadowGroup?.stats?.pixelCount === 64 * 64 &&
    Number.isFinite(groupDelta.changedPixels) && groupDelta.changedPixels > 0 &&
    Number.isFinite(groupDelta.sumAbsDelta) && groupDelta.sumAbsDelta > 0,
    'adding the real shadowGroup changed the rendered framebuffer');

  const moveDelta = results.movingObject?.delta || {};
  check(results.movingObject?.far?.pixelCount === 64 * 64 &&
    results.movingObject?.near?.pixelCount === 64 * 64 &&
    Number.isFinite(moveDelta.changedPixels) && moveDelta.changedPixels > 0 &&
    Number.isFinite(moveDelta.darkenedPixels) && moveDelta.darkenedPixels > 0 &&
    Number.isFinite(moveDelta.sumAbsDelta) && moveDelta.sumAbsDelta > 0,
    'moving the blocker closer darkened real framebuffer pixels');

  const blurDelta = results.setBlur?.delta || {};
  check(results.setBlur?.after?.pixelCount === 64 * 64 &&
    Number.isFinite(blurDelta.changedPixels) && blurDelta.changedPixels > 0 &&
    Number.isFinite(blurDelta.sumAbsDelta) && blurDelta.sumAbsDelta > 0,
    'setBlur caused a further measurable change in the real framebuffer');

  check(/no GTAO/i.test(results.claim || '') &&
    /no SSAO/i.test(results.claim || '') &&
    /no CSM/i.test(results.claim || ''),
    'no GTAO / SSAO / CSM quality is claimed');
}

const gatePassed = problems.length === 0;
console.log('=== DRIVER SUMMARY: ' +
  (gatePassed ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
console.log(JSON.stringify({ gatePassed, failedAsserts: problems.length }));
process.exitCode = gatePassed ? 0 : 1;
