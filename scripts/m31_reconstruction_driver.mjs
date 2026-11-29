// M31.3 independent driver. Runs the REAL browser gate against the reconstruction
// fixture and verifies the result with Node-side assertions.
// Terminal PASS/FAIL markers are fixture/driver comparison strings only; this
// driver never emits a marker as its own verdict line.
import { runBrowserGate } from './m31_browser_gate.mjs';

const PASS = 'PHYSX_M31_RECONSTRUCTION_PASS';
const FAIL = 'PHYSX_M31_RECONSTRUCTION_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-3-reconstruction-lab',
  exampleRelPath: 'examples/m31-3-reconstruction-lab',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 300000,
  query: 'm31_headless=1',
});

console.log('=== M31.3 BROWSER GATE (real run) ===');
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

// The gate requires the marker to be the FIRST line; JSON follows on the next line.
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

  check(results.capabilities && results.capabilities.browserWebGpu === true &&
    results.capabilities.status === 'EXPERIMENTAL' && results.capabilities.modules.length === 6,
    'real capability probe resolved all six browser reconstruction modules');
  check(results.capabilities && results.capabilities.nativeFailClosed === true,
    'native NVIDIA/AMD providers fail closed by default');
  check(typeof results.capabilities?.tzaUrl === 'string' &&
    results.capabilities.tzaUrl.includes('vendor/reconstruction/tzas'),
    'OIDN weights resolve from a same-origin vendored URL (no CDN)');
  check(results.autoProvider === 'browser-webgpu', 'auto provider selection chose browser WebGPU');
  check(typeof results.deviceBackend === 'string' && results.deviceBackend.length > 0,
    'fixture reports a real WebGPU backend');

  check(results.denoise && results.denoise.model === 'rt_hdr_small',
    'OIDN fast/no-aux selected the genuine rt_hdr_small model');
  check(results.denoise && results.denoise.lastDenoiseMs > 0,
    'denoise measured real GPU cost > 0 ms');
  check(results.denoise && Number.isFinite(results.denoise.noiseBefore) &&
    results.denoise.noiseBefore > 0.05 && Number.isFinite(results.denoise.noiseAfter) &&
    results.denoise.noiseAfter < results.denoise.noiseBefore,
    'real GPU readback proved OIDN reduced neighbour noise');

  check(results.upscale && results.upscale.source === '64x64' &&
    results.upscale.display === '128x128' && results.upscale.bilinear === true &&
    results.upscale.spatial === true,
    'bilinear and spatial upscaling resolved 64x64 to the 128x128 display');

  check(results.temporal && results.temporal.executed === true &&
    results.temporal.mrtAttachments === 2 && results.temporal.depthType === 'FloatType' &&
    results.temporal.renderedInCallback === 1 && results.temporal.output === '128x128',
    'genuine temporal reconstruction executed with MRT, FloatType depth and a real render callback');

  const pt = results.pathTracing || {};
  check(pt.status !== 'VERIFIED', 'path-tracing status is never VERIFIED');
  if (pt.created === true) {
    check(pt.telemetry && pt.telemetry.renderCalls === 2 && pt.telemetry.cameraUpdates === 1,
      'two progressive renders and one camera update counted on the real tracer');
    check(pt.telemetry && pt.telemetry.denoiseRequests === 1 &&
      pt.telemetry.upscaleRequests === 1 && pt.telemetry.denoiserAttachments === 1 &&
      pt.telemetry.upscalerAttachments === 1 && pt.telemetry.reconstructionResets === 1,
      'denoiser/upscaler/reset hooks attached and counted exactly once');
  } else {
    check(pt.created === false, 'no path tracer fabricated when construction is unavailable');
  }

  const tel = results.reconstructionTelemetry || {};
  check(tel.denoiseCalls === 1 && tel.upscaleCalls >= 2 && tel.temporalCalls === 2,
    'reconstruction call telemetry counted enabled dispatches');
  check(tel.resetCalls === 1 && tel.gpuBytesEstimated > 0 && tel.gpuCopies >= 1 &&
    tel.gpuReadbacks >= 2, 'reset and GPU allocation/copy/readback accounting recorded');
  check(tel.totalDenoiseMs > 0 && tel.totalUpscaleMs > 0,
    'real denoise and upscale cost measured (not fabricated)');
  check(tel.zeroCopyPaths === 0, 'zero-copy path list stays empty');

  const lines = payload.checks.map((line) => String(line)).join('\n');
  check(lines.includes('BUFFER_VALIDATION|temporal inputs enforced'),
    'fixture enforced genuine temporal buffers');
  check(lines.includes('DENOISE_RESULT|model=rt_hdr_small|'),
    'fixture logged the real denoise readback line');
  check(lines.includes('UPSCALE_RESULT|source=64x64|display=128x128|'),
    'fixture logged the real upscale resolution line');
  check(lines.includes('TEMPORAL_RESULT|mrtAttachments=2|'),
    'fixture logged the genuine temporal line');
  check(lines.includes('PATH_TRACING_TELEMETRY|'), 'fixture logged path-tracing telemetry');
  check(lines.includes('RECON_ACCOUNTING|'), 'fixture logged reconstruction GPU accounting');
}

console.log('=== M31.3 DRIVER SUMMARY ===');
console.log(JSON.stringify({ gatePassed: gate.passed, problems, failedAsserts: problems.length }, null, 2));
if (problems.length > 0 || gate.passed !== true) {
  process.exitCode = 1;
}
