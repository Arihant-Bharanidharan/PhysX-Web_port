// M31.1 independent driver. Runs the REAL browser gate against the rendering
// integration fixture and verifies the result with Node-side assertions.
// Terminal PASS/FAIL markers are fixture/driver comparison strings only; this
// driver never emits a marker as its own verdict line.
import { runBrowserGate } from './m31_browser_gate.mjs';

const PASS = 'PHYSX_M31_1_RENDERING_INTEGRATION_PASS';
const FAIL = 'PHYSX_M31_1_RENDERING_INTEGRATION_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-1-rendering-lab',
  exampleRelPath: 'examples/m31-1-rendering-lab',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 300000,
  query: 'm31_headless=1',
});

console.log('=== M31.1 BROWSER GATE (real run) ===');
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
  if (condition) {
    console.log('DRIVER_ASSERT_OK|' + message);
  } else {
    problems.push(message);
    console.log('DRIVER_ASSERT_FAIL|' + message);
  }
}

check(gate.passed === true, 'browser gate reported passed=true');
check(gate.timedOut === false, 'browser gate did not time out');
const text = String(gate.text || '');
check(text.startsWith(PASS), 'fixture textContent starts with the PASS marker');
check(!text.startsWith(FAIL), 'fixture textContent does not start with the FAIL marker');

// The gate requires the marker to be the FIRST line; the JSON payload follows
// on the line after it. Parse from the first newline to end of text.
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
  check(Array.isArray(payload.checks) && payload.checks.length > 20,
    'fixture JSON contains a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');
  const results = payload.results || {};
  check(typeof results.deviceBackend === 'string' && results.deviceBackend.length > 0,
    'fixture reports a real WebGPU backend');
  check(results.pathTracingVerifiedClaimed === false, 'fixture explicitly reports no VERIFIED path-tracing claim');
  check(results.pathTracingStatus !== 'VERIFIED', 'fixture path-tracing status is never VERIFIED');
  check(results.renderTelemetry && results.renderTelemetry.transformUploads === 1 &&
    results.renderTelemetry.transformBytesUploaded === 64,
    'renderer transform telemetry is exactly one 64-byte logical upload');
  check(results.directRenderedOutput && results.directRenderedOutput.pixelCount === 64 * 64 &&
    results.directRenderedOutput.nonBlackFraction > 0.25 && results.directRenderedOutput.maxChannel > 80 &&
    results.directRenderedOutput.distinctColors >= 2,
    'direct WebGPU render read back real non-black, varied pixels');
  check(results.pipelineRenderedOutput && results.pipelineRenderedOutput.pixelCount === 64 * 64 &&
    results.pipelineRenderedOutput.nonBlackFraction > 0.25 && results.pipelineRenderedOutput.maxChannel > 80 &&
    results.pipelineRenderedOutput.distinctColors >= 2,
    'real RenderPipeline read back real non-black, varied post-processed pixels');
  check(results.bvhStats && results.bvhStats.generatedBy === 'three-mesh-bvh' && results.bvhStats.advisoryOnly === true,
    'BVH stats come from three-mesh-bvh and are advisory-only');
  check(results.assetStatus && results.assetStatus.loads === 1 && results.assetStatus.gltfLoader === 'available' &&
    results.assetStatus.meshopt === 'available',
    'one real GLB load through the available GLTFLoader with meshopt available');
  check(results.assetBytes && results.assetBytes.input === 484 && results.assetBytes.bin === 36 &&
    results.assetBytes.exported > 0,
    'deterministic 484-byte GLB (36-byte BIN chunk) exported to non-empty bytes');
  check(results.lightingStatus && results.lightingStatus.lights > 0, 'real lighting objects were created');
  check(results.postProcessing && results.postProcessing.applied === true && results.postProcessing.verified === false &&
    Array.isArray(results.postProcessing.nodes) && results.postProcessing.nodes.includes('pass') &&
    results.postProcessing.nodes.includes('renderOutput'),
    'post-processing was applied with real pass/renderOutput nodes but stays unverified');
  check(results.animationStatus && results.animationStatus.mixerAvailable === true &&
    results.animationStatus.clipCount === 1, 'real AnimationMixer registered one clip');
  check(results.animationBakedSamples > 1, 'real clip bake produced multiple samples');
  const lines = payload.checks.map((line) => String(line)).join('\n');
  check(lines.includes('RENDERED_OUTPUT|path=direct|'), 'direct rendered-output readback line present in fixture log');
  check(lines.includes('RENDERED_OUTPUT|path=pipeline|'), 'pipeline rendered-output readback line present in fixture log');
  check(lines.includes('ASSERT_OK|zero-copy path list explicitly empty'), 'no zero-copy claim in rendering');
  check(lines.includes('ASSERT_OK|asset transfer accounting'),
    'explicit asset GPU readback/upload accounting present');
  check(lines.includes('PATH_TRACING_STATUS|'), 'path-tracing status line present in fixture log');
  check(lines.includes('PATH_TRACING_OPTIONAL_DEP|oidn-webgpu|unavailable') ||
    lines.includes('PATH_TRACING_OPTIONAL_DEP|oidn-webgpu|resolved'),
  'fixture probed oidn-webgpu availability');
  check(lines.includes('PATH_TRACING_OPTIONAL_DEP|@pmndrs/upscaler|unavailable') ||
    lines.includes('PATH_TRACING_OPTIONAL_DEP|@pmndrs/upscaler|resolved'),
  'fixture probed @pmndrs/upscaler availability');
}

console.log('=== M31.1 DRIVER SUMMARY ===');
console.log(JSON.stringify({ gatePassed: gate.passed, problems, failedAsserts: problems.length }, null, 2));
if (problems.length > 0 || gate.passed !== true) {
  process.exitCode = 1;
}
