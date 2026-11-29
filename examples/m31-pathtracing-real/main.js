// Bounded real-browser path-tracing probe.
//
// Drives the REAL upstream `WebGPUPathTracer` from three-gpu-pathtracer@0.0.28
// on a single real Three.js WebGPURenderer, on one tiny 64x64 canvas. Qualification
// requires a genuine GPU sample-count readback with min > 0 and a finite render
// time. Import/constructor success alone never writes the PASS marker.
//
// The public wrapper's status probe is recorded but is NOT used to qualify this
// gate: `getPathTracingStatus()` probes xatlas-web, which is CommonJS and fails
// to import as ESM here, so the wrapper deliberately reports BLOCKED while the
// direct upstream tracer still runs. Both facts are reported honestly.
//
// Terminal convention: marker is the FIRST line of <pre id="output">, JSON
// payload follows on subsequent lines (m31_browser_gate matches startsWith).
const PASS = 'PHYSX_PATH_TRACING_REAL_FRAME_PASS';
const FAIL = 'PHYSX_PATH_TRACING_REAL_FRAME_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = {};

function note(line) { lines.push(String(line)); }
function assert(condition, message) {
  if (!condition) throw new Error('ASSERTION_FAILED: ' + message);
  note('ASSERT_OK|' + message);
}
function errText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function finish(status, error) {
  const payload = {
    status,
    results,
    checks: lines,
    fatal: error ? errText(error) : null,
  };
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}
window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

async function run() {
  // ---- Load real modules through the importmap, recording each outcome ----
  results.modules = {};
  async function load(label, specifier) {
    try {
      const mod = await import(specifier);
      results.modules[label] = { specifier, ok: true };
      note('MODULE_OK|' + label + '|' + specifier);
      return mod;
    } catch (error) {
      results.modules[label] = { specifier, ok: false, error: errText(error) };
      note('MODULE_FAIL|' + label + '|' + specifier + '|' + errText(error));
      throw error;
    }
  }

  // Public wrapper status, recorded verbatim (never used to qualify the gate).
  try {
    const wrapper = await load('physx-web/pathtracing', 'physx-web/pathtracing');
    const status = await wrapper.getPathTracingStatus();
    results.wrapperStatus = status;
    note('WRAPPER_STATUS|' + status.status);
    results.wrapperCtor = typeof wrapper.createPathTracer === 'function';
  } catch (error) {
    results.wrapperStatus = { status: 'BLOCKED', blockers: [errText(error)], reasons: [] };
    note('WRAPPER_STATUS|BLOCKED (module load failed)');
  }

  const THREE = await load('three/webgpu', 'three/webgpu');
  const tracerMod = await load('three-gpu-pathtracer/webgpu', 'three-gpu-pathtracer/webgpu');

  assert(typeof THREE.WebGPURenderer === 'function',
    'three/webgpu exports a real WebGPURenderer constructor');
  assert(typeof tracerMod.WebGPUPathTracer === 'function',
    'three-gpu-pathtracer/webgpu exports a real WebGPUPathTracer constructor');

  // ---- One real WebGPU device / renderer, one tiny canvas ----
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  document.body.appendChild(canvas);
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  assert(renderer._initialized === true,
    'single WebGPURenderer initialized on a real WebGPU device');
  results.rendererBackend = String(renderer.backend ?? 'unknown');
  renderer.setSize(64, 64);
  renderer.setPixelRatio(1);

  // ---- Minimal lit scene with real geometry so a BVH is built ----
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.25, 0.25, 0.35);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 0, 3);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const geometry = new THREE.BoxGeometry(1.6, 1.6, 1.6);
  const material = new THREE.MeshBasicNodeMaterial();
  material.color.setRGB(0.85, 0.8, 0.7);
  const box = new THREE.Mesh(geometry, material);
  scene.add(box);
  const light = new THREE.DirectionalLight(0xffffff, 3);
  light.position.set(2, 3, 4);
  scene.add(light);
  assert(typeof THREE.MeshBasicNodeMaterial === 'function' && box.isMesh === true,
    'scene contains one real mesh with a genuine NodeMaterial');

  // ---- Real upstream path tracer, bounded to 64x64 and a few samples ----
  const tracer = new tracerMod.WebGPUPathTracer(renderer);
  tracer.setSize(64, 64);
  tracer.maxSamples = 4;
  tracer.minSamples = 1;
  tracer.renderDelay = 0;
  assert(typeof tracer.renderSample === 'function' &&
    typeof tracer.getSampleCountsAsync === 'function' &&
    typeof tracer.getRenderTime === 'function',
    'real WebGPUPathTracer exposes renderSample / sample-count / time hooks');

  // Synchronous setScene builds the BVH on the main thread; with one small box
  // it is fast, and the bounded fixture deliberately skips the BVH worker path.
  tracer.setScene(scene, camera);
  note('SET_SCENE|synchronous MeshBVH built for one small box');

  const SAMPLES = 6;
  let renderSampleCalls = 0;
  for (let i = 0; i < SAMPLES; i += 1) {
    tracer.renderSample();
    renderSampleCalls += 1;
    // Let the GPU submit complete before the next accumulation round.
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  results.renderSampleCalls = renderSampleCalls;
  assert(renderSampleCalls === SAMPLES,
    'executed ' + SAMPLES + ' real renderSample() calls without throwing');

  // Real GPU readback of per-pixel sample counts; this is the qualification.
  const counts = await tracer.getSampleCountsAsync();
  const renderTimeMs = tracer.getRenderTime();
  results.sampleCounts = {
    min: counts.min, max: counts.max, avg: counts.avg,
    samplesPerSecond: counts.samplesPerSecond,
  };
  results.renderTimeMs = renderTimeMs;
  note('SAMPLE_COUNTS|min=' + counts.min + '|max=' + counts.max +
    '|avg=' + counts.avg + '|renderTimeMs=' + renderTimeMs);

  // Explicitly unmeasured quantities stay null rather than fabricated.
  results.gpuFrameTimeMs = null;
  results.gpuMemoryBytes = null;
  results.denoiseReconstructionMs = null;

  assert(Number.isFinite(counts.min) && counts.min > 0,
    'real GPU sample-count readback reports min > 0 (a path-traced frame ran)');
  assert(Number.isFinite(counts.max) && counts.max >= counts.min,
    'sample-count max is finite and >= min');
  assert(Number.isFinite(renderTimeMs) && renderTimeMs >= 0,
    'real render time is finite and non-negative');

  // Tear down only what this fixture created.
  if (typeof tracer.dispose === 'function') {
    try { tracer.dispose(); } catch { /* best effort */ }
  }
  if (typeof renderer.dispose === 'function') {
    try { renderer.dispose(); } catch { /* best effort */ }
  }

  assert(results.wrapperStatus.status !== 'VERIFIED',
    'path-tracing status is never upgraded to VERIFIED by an import probe');
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
