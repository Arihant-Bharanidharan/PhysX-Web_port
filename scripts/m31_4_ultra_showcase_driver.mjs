// OPERATION PRISM ULTRA — independent driver. Runs the REAL browser gate against
// the integrated showcase fixture and verifies the result with Node-side
// assertions. Terminal PASS/FAIL markers are fixture/driver comparison strings
// only; this driver never emits a marker as its own verdict line.
import { runBrowserGate } from './m31_browser_gate.mjs';

const PASS = 'PHYSX_M31_4_ULTRA_SHOWCASE_PASS';
const FAIL = 'PHYSX_M31_4_ULTRA_SHOWCASE_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-4-ultra-showcase',
  exampleRelPath: 'examples/m31-4-ultra-showcase',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 300000,
  query: 'm31_headless=1',
});

console.log('=== M31.4 ULTRA SHOWCASE BROWSER GATE (real run) ===');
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

// Marker must be the FIRST line; the JSON payload follows on subsequent lines.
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
  check(Array.isArray(payload.checks) && payload.checks.length > 25,
    'fixture JSON contains a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const results = payload.results || {};
  check(typeof results.deviceBackend === 'string' && results.deviceBackend.length > 0,
    'fixture reports a real WebGPU backend');

  const graphics = results.graphics || {};
  // The fixture publishes the detection result at `resolved.hardware` and the
  // raw device limits at `limits`; both come from the real GPUDevice.limits.
  const detectedHardware = graphics.resolved && graphics.resolved.hardware;
  check(detectedHardware && detectedHardware.detected === true &&
    graphics.limits && graphics.limits.maxTextureDimension2D > 0 &&
    detectedHardware.limits && detectedHardware.limits.maxTextureDimension2D > 0,
    'graphics capabilities were read from the real GPUDevice.limits');
  check(typeof graphics.selected === 'string' && graphics.selected.length > 0 &&
    graphics.resolved && graphics.resolved.name === graphics.selected,
    'a hardware-aware graphics preset was actually selected and resolved');
  check(graphics.resolved && graphics.resolved.simulationUntouched === true &&
    Array.isArray(graphics.resolved.physicsParameterKeys) &&
    graphics.resolved.physicsParameterKeys.length === 0,
    'resolved preset explicitly changes no physics/chemistry parameter');
  check(graphics.resolved && graphics.resolved.status === 'EXPERIMENTAL',
    'graphics preset stays EXPERIMENTAL (no VERIFIED claim)');

  check(results.lighting && results.lighting.ambientCount >= 1 && results.lighting.lights > 0,
    'upstream studio lighting created real light objects');
  check(Array.isArray(results.materialStatuses) && results.materialStatuses.length >= 6 &&
    results.materialStatuses.every((s) => s.materialType === 'MeshPhysicalMaterial' &&
      s.kind === 'physical' && s.verified === false && s.parameterCount >= 3),
    'all six named presets constructed genuine MeshPhysicalMaterial instances');
  check(results.tslAccess && results.tslAccess.nodeMaterialAvailable === true &&
    results.tslAccess.tslFunctionProbe === 'vec3',
    'real MeshPhysicalNodeMaterial and three/tsl namespace are reachable in-browser');

  const frameA = results.frameA || {};
  check(frameA.pixelCount === 64 * 64 && frameA.channels === frameA.pixelCount * 4,
    'real WebGPU readback produced a full RGBA framebuffer');
  check(frameA.nonBlackFraction > 0.25 && frameA.maxChannel > 80 && frameA.distinctColors >= 2,
    'real PBR frame is non-black and varied under real lighting');

  const timing = results.timing || {};
  check(Number.isFinite(timing.cpuFrameMsP50) && Number.isFinite(timing.cpuFrameMsP95) &&
    timing.cpuFrameMsP95 >= timing.cpuFrameMsP50 && timing.frames >= 25,
    'CPU frame-time P50/P95 computed from real renderer calls');
  check(timing.readbackCount >= 2 && Number.isFinite(timing.lastReadbackMs) &&
    timing.lastReadbackMs >= 0,
    'readback cost measured from real readRenderTargetPixelsAsync calls');
  check(timing.gpuFrameTimeMs === null && typeof timing.gpuFrameTimeReason === 'string' &&
    timing.denoiseReconstructionMs === null && timing.gpuMemoryBytes === null,
    'unmeasured GPU time / denoise cost / GPU memory are honestly null, not fabricated');

  check(Number.isFinite(results.rightHalfDelta) && results.rightHalfDelta > 10,
    'real applyPreset produced a measurable rendered-pixel change');
  const frameB = results.frameB || {};
  check(frameB.pixelCount === 64 * 64 && frameB.nonBlackFraction > 0.25,
    'second real PBR frame after applyPreset is still non-black');

  check(results.materialTelemetry && results.materialTelemetry.physicalMaterialsCreated >= 6 &&
    results.materialTelemetry.materialsDisposed >= 6,
    'material telemetry counted real constructions and disposals');

  // ---- OPERATION PRISM: three terminal markers, emitted only after real ops ----
  const markerNames = [
    'PHYSX_PUBLIC_PATH_TRACING_PASS',
    'PHYSX_PATH_TRACING_DENOISE_PASS',
    'PHYSX_PRISM_ULTRA_FUNCTIONAL_PASS',
  ];
  const emitted = Array.isArray(results.prismMarkers)
    ? results.prismMarkers.map((m) => m && m.name) : [];
  for (const name of markerNames) {
    check(emitted.includes(name), 'fixture emitted ' + name);
    check(payload.checks.some((line) => String(line).startsWith('PRISM_MARKER|' + name + '|')),
      'fixture logged ' + name + ' as terminal evidence');
  }
  check(emitted.length === markerNames.length,
    'exactly the three required PRISM markers were emitted');

  const pt = results.pathTracing || {};
  check(pt.requested && pt.applied && Array.isArray(pt.applied.rejected),
    'path tracing reported requested-vs-applied configuration');
  check(pt.applied && pt.applied.applied && pt.applied.applied.maxSamples === 6 &&
    pt.applied.applied.maxBounces === 2 && pt.applied.applied.width === 64 &&
    pt.applied.applied.denoiseCadence === 0,
    'requested path-tracing budgets were genuinely applied');
  check(pt.sampleCounts && Number.isFinite(pt.sampleCounts.min) && pt.sampleCounts.min > 0,
    'real GPU sample-count readback reported min > 0');
  check(pt.inspect && pt.inspect.width === 64 && pt.inspect.height === 64,
    'inspect() reported the real 64x64 render target');
  check(Array.isArray(pt.hdrSize) && pt.hdrSize[0] === 64 && pt.hdrSize[1] === 64,
    'genuine accumulated HDR texture was exposed');
  check(pt.telemetry && pt.telemetry.configureCalls === 1 &&
    pt.telemetry.renderCalls >= 6 && pt.telemetry.cameraChanges === 1 &&
    pt.telemetry.sceneUpdates === 1,
    'production path-tracing call surface was genuinely exercised');
  check(pt.status !== 'VERIFIED' && pt.createStatus !== 'VERIFIED',
    'path tracing stays non-VERIFIED');

  const pipeline = results.pipeline || {};
  const timings = pipeline.timings || {};
  check(pipeline.modelName === 'rt_hdr_small',
    'OIDN fast/no-aux model selected in the pipeline');
  check(Array.isArray(pipeline.denoisedSize) && pipeline.denoisedSize[0] === 64,
    'denoiseNow() produced a full-resolution denoised texture');
  for (const key of ['initMs', 'shaderCompileMs', 'firstFrameMs', 'steadySampleMs', 'denoiseMs']) {
    check(Number.isFinite(timings[key]), 'pipeline timing ' + key + ' measured');
  }
  check(timings.reconstructionMs === null,
    'no-upscale reconstruction timing is honestly null');

  const fx = results.effects || {};
  check(fx.sky && fx.sky.classification === 'UPSTREAM SKYMESH' &&
    fx.fog && fx.fog.classification === 'TSL FOG APPROXIMATION' &&
    fx.volumetric && fx.volumetric.classification === 'TSL VOLUMETRIC APPROXIMATION' &&
    fx.decal && fx.decal.classification === 'UPSTREAM DECALGEOMETRY',
    'sky / fog / volumetric / decal effects were genuinely constructed');
  check(fx.dynamicLight && Number.isFinite(fx.dynamicLight.signatureDelta) &&
    fx.dynamicLight.signatureDelta > 0,
    'dynamic light produced a measurable real-frame change');
  check(fx.animatedObject && fx.animatedObject.physicsSimulation === false,
    'animated object is honestly marked as scripted, not physics-simulated');

  const lines = payload.checks.map((line) => String(line)).join('\n');
  check(lines.includes('GRAPHICS_PRESET|'), 'fixture logged the resolved preset line');
  check(lines.includes('FRAME_TIMING|'), 'fixture logged real frame timing');
  check(lines.includes('MATERIAL_DIFF|'), 'fixture logged the real material difference');
  check(lines.includes('RENDERED_OUTPUT|'), 'fixture logged the real rendered output');
  check(lines.includes('PATH_TRACING_SAMPLES|'), 'fixture logged real path-traced sample counts');
  check(lines.includes('PIPELINE_TIMINGS|'), 'fixture logged separated pipeline timings');
  check(lines.includes('EFFECTS_FRAME|'), 'fixture logged the effects-composed real frame');
}

console.log('=== M31.4 ULTRA DRIVER SUMMARY ===');
console.log(JSON.stringify({
  gatePassed: gate.passed && problems.length === 0,
  problems,
  failedAsserts: problems.length,
}, null, 2));
if (problems.length > 0 || gate.passed !== true) process.exitCode = 1;
