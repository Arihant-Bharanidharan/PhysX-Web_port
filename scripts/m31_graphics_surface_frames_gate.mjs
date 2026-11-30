// OPERATION GRAPHICS CLOSURE — bounded REAL public-route browser gate for the
// newly integrated raster graphics surfaces (cinematic passes, cascaded
// shadows, reflection probes, baked lightmaps).
//
// Drives genuine WebGPU framebuffer readbacks through the unified Genesis
// facade (PhysX.cinematic.*) in a real headless Chrome, then asserts the GPU
// readbacks, upstream descriptors and measured deltas on the Node side.
// The fixture marker is a comparison string only; this driver never emits a
// marker as its own verdict.
//
// Crediting rule: import/construction success alone is never evidence. Every
// credited surface is backed by a real RGBA framebuffer whose pixels changed
// under the operation. CSM is credited for the genuine upstream lights/defines
// and a real frame; its pixel delta is INFORMATIONAL only (the WebGL
// onBeforeCompile patch is not consumed by WebGPU NodeMaterials), so no
// soft-contact-shadow quality is claimed.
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

const PASS = 'PHYSX_GRAPHICS_SURFACE_FRAMES_PASS';
const FAIL = 'PHYSX_GRAPHICS_SURFACE_FRAMES_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-gfx-surface-gate',
  exampleRelPath: 'examples/m31-graphics-surface-frames',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 180000,
});

console.log('=== M31 GRAPHICS SURFACE FRAMES BROWSER GATE ===');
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
check(text.startsWith(PASS), 'fixture textContent starts with the surface PASS marker');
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
  check(payload.status === PASS, 'fixture JSON status equals the surface PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 20,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const results = payload.results || {};
  check(results.route === 'PhysX.cinematic',
    'all surfaces were driven through the public PhysX.cinematic route');
  check(results.deviceBackend === 'webgpu',
    'frames were rendered on a real WebGPU device');
  check(results.selfPromotion === 'none',
    'the wrappers never self-promoted to VERIFIED');
  check(results.gpuFrameTimeMs === null && results.gpuMemoryBytes === null,
    'unmeasured GPU time / memory stay null, not fabricated');

  const modules = results.modules || {};
  for (const label of ['physx-web', 'three/webgpu', 'three/tsl', 'physx-web/rendering']) {
    check(modules[label]?.ok === true, 'real ' + label + ' module loaded in-browser');
  }

  check(results.frame?.width === 64 && results.frame?.height === 64 &&
    Number.isFinite(results.frame?.readbacks) && results.frame.readbacks >= 8,
    'at least eight genuine 64x64 GPU framebuffer readbacks were performed');

  const baseline = results.cinematic?.baseline;
  check(baseline?.pixelCount === 64 * 64 && baseline?.channels === baseline.pixelCount * 4 &&
    baseline?.nonBlackFraction > 0.05,
    'baseline raster frame is a genuine full non-black RGBA image');

  for (const feature of ['sepia', 'rgb-shift', 'bloom']) {
    const entry = results.cinematic?.[feature];
    check(entry?.descriptor?.verifiedByFactory === true &&
      typeof entry?.descriptor?.specifier === 'string' &&
      typeof entry?.descriptor?.exportName === 'string',
      feature + ' loaded a pinned upstream export via createCinematicPass');
    check(entry?.stats?.pixelCount === 64 * 64,
      feature + ' produced a full real RGBA frame');
    check(Number.isFinite(entry?.delta?.signatureAbs) && entry.delta.signatureAbs > 0,
      feature + ' caused a measurable change in the real framebuffer');
  }

  const csm = results.cascadedShadows || {};
  check(csm.lightCount === 3 && csm.cascades === 3 &&
    csm.lightsAreDirectional === true && csm.lightsInScene === true,
    'cascadedShadows produced three real directional lights in the scene');
  check(csm.defines?.USE_CSM === 1 && csm.defines?.CSM_CASCADES === 3 &&
    csm.defines?.CSM_FADE === true,
    'the genuine USE_CSM / CSM_CASCADES / CSM_FADE defines were set');
  check(csm.after?.pixelCount === 64 * 64 && csm.after?.nonBlackFraction > 0.05,
    'CSM-composed real frame is a non-black full RGBA image');
  check(csm.frameDeltaIsInformational === true &&
    /no measured soft-contact-shadow/i.test(csm.claim || ''),
    'CSM frame delta is informational only; no soft-contact-shadow quality is claimed');

  const probe = results.reflectionProbe || {};
  check(probe.mode === 'baked-scene' && probe.texturePresent === true &&
    probe.targetPresent === true,
    'reflectionProbe performed a real PMREM from-scene bake');
  check(Number.isFinite(probe.delta?.signatureAbs) && probe.delta.signatureAbs > 0,
    'applying the real baked envMap changed the rendered frame');

  const lm = results.lightmap || {};
  check(lm.applied === true && lm.materialLightMapSet === true && lm.textureChannel === 0,
    'applyLightmap wired the real lightmap into the real material slot/channel');
  check(Number.isFinite(lm.delta?.signatureAbs) && lm.delta.signatureAbs > 0,
    'the real baked lightmap changed the rendered frame');
}

const gatePassed = problems.length === 0;
console.log('=== DRIVER SUMMARY: ' + (gatePassed ? 'ALL_ASSERTIONS_PASSED' : problems.length + ' ASSERTION(S) FAILED') + ' ===');
if (problems.length) {
  for (const p of problems) console.log('  FAILED: ' + p);
}
console.log(JSON.stringify({ gatePassed, failedAsserts: problems.length }));
process.exitCode = gatePassed ? 0 : 1;
