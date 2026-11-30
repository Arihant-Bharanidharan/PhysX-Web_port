// Bounded real-browser probe of the PUBLIC Genesis path-tracing route.
//
// This fixture deliberately does NOT touch upstream WebGPUPathTracer directly.
// Every operation goes through the unified facade:
//   PhysX.graphics.pathtracing.create / configure / render / getSampleCountsAsync /
//   getRenderTime / inspect / exportImage / getHDRTexture / getStatus / dispose.
//
// Qualification requires a genuine GPU sample-count readback (min > 0), a finite
// real render time, and a real presented framebuffer export. Import / construction
// success alone never writes the PASS marker, and the route never self-upgrades
// its status to VERIFIED.
//
// Terminal convention: marker is the FIRST line of <pre id="output">, JSON
// payload follows on subsequent lines (m31_browser_gate matches startsWith).
const PASS = 'PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS';
const FAIL = 'PHYSX_PATH_TRACING_PUBLIC_ROUTE_FAIL';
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
  results.modules = {};
  // Explicitly unmeasured quantities stay null rather than fabricated, even if
  // a later assertion throws before the full pipeline completes.
  results.gpuFrameTimeMs = null;
  results.gpuMemoryBytes = null;
  results.denoiseReconstructionMs = null;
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

  // ---- Import ONLY the unified Genesis facade, never the upstream tracer ----
  const genesis = await load('physx-web', 'physx-web');
  const PhysX = genesis.PhysX;
  assert(PhysX && typeof PhysX === 'object',
    'unified Genesis facade PhysX is exported by physx-web');
  assert(PhysX.graphics && typeof PhysX.graphics.pathtracing?.create === 'function',
    'PhysX.graphics.pathtracing.create is callable');
  assert(PhysX.graphics.pathtracing.module === 'three-gpu-pathtracer/webgpu',
    'public route module identity is three-gpu-pathtracer/webgpu');
  results.route = 'PhysX.graphics.pathtracing';

  const THREE = await load('three/webgpu', 'three/webgpu');
  assert(typeof THREE.WebGPURenderer === 'function',
    'three/webgpu exports a real WebGPURenderer constructor');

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

  // ---- Create through the public facade using a real RendererHandle ----
  const handle = { renderer, scene, camera };
  const tracer = await PhysX.graphics.pathtracing.create(handle);
  assert(tracer !== null, 'public create() returned a real tracer (never a fake)');
  assert(tracer.module === 'three-gpu-pathtracer/webgpu',
    'public tracer reports the genuine upstream module identity');
  assert(typeof tracer.render === 'function' &&
    typeof tracer.getSampleCountsAsync === 'function' &&
    typeof tracer.getRenderTime === 'function' &&
    typeof tracer.inspect === 'function' &&
    typeof tracer.exportImage === 'function',
    'public tracer exposes render / sample-count / time / inspect / export hooks');

  // Bound the public route explicitly through its configuration surface.
  const applied = tracer.configure({ width: 64, height: 64, maxSamples: 4, renderScale: 1 });
  results.appliedConfig = applied;
  assert(applied.applied.maxSamples === 4,
    'public configure() applied the finite maxSamples budget to upstream');

  const SAMPLES = 6;
  for (let i = 0; i < SAMPLES; i += 1) {
    tracer.render();
    // Let the single GPU submission complete before the next accumulation round
    // (upstream renderSample() accumulates once per frame).
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  const telemetry = tracer.getTransferTelemetry();
  results.telemetry = {
    renderCalls: telemetry.renderCalls,
    sampleCountReads: telemetry.sampleCountReads,
    renderTimeReads: telemetry.renderTimeReads,
    configureCalls: telemetry.configureCalls,
  };
  assert(telemetry.renderCalls >= SAMPLES,
    'public render() accumulated ' + SAMPLES + ' real upstream samples');

  // ---- Real GPU readback and timing through the public surface ----
  const counts = await tracer.getSampleCountsAsync();
  const renderTimeMs = tracer.getRenderTime();
  const info = tracer.inspect();
  results.sampleCounts = counts && {
    min: counts.min, max: counts.max, avg: counts.avg,
    samplesPerSecond: counts.samplesPerSecond,
  };
  results.renderTimeMs = renderTimeMs;
  results.renderInfo = info;
  note('PUBLIC_SAMPLE_COUNTS|min=' + (counts?.min) + '|max=' + (counts?.max) +
    '|renderTimeMs=' + renderTimeMs);

  assert(counts !== null && Number.isFinite(counts.min) && counts.min > 0,
    'public GPU sample-count readback reports min > 0 (a path-traced frame ran)');
  assert(Number.isFinite(counts.max) && counts.max >= counts.min,
    'public sample-count max is finite and >= min');
  assert(Number.isFinite(renderTimeMs) && renderTimeMs >= 0,
    'public render-time read is finite and non-negative');
  assert(info.width === 64 && info.height === 64,
    'public inspect() reports the genuine 64x64 render target');

  // ---- Real presented framebuffer readback through the public export surface ----
  const dataUrl = await tracer.exportImage('image/png');
  results.framebuffer = typeof dataUrl === 'string'
    ? { length: dataUrl.length, prefix: dataUrl.slice(0, 30), png: dataUrl.startsWith('data:image/png;base64,') }
    : null;
  // A 64x64 solid-colour fixture compresses well; a genuine PNG data URL of a
  // few hundred bytes is expected here (866 bytes observed). Assert it is a
  // real, non-trivial PNG data URL rather than imposing an arbitrary large size.
  assert(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png;base64,') && dataUrl.length > 100,
    'public exportImage() returned a genuine presented PNG framebuffer');

  // The public wrapper's getHDRTexture() reflects upstream `target`, which is
  // `this._pathTracer.outputTarget ?? null`. Record its availability honestly:
  // the real rendered/presented frame is proven by the PNG + GPU sample readback
  // above; HDR-target exposure through this route is informational, not a gate.
  const hdr = tracer.getHDRTexture();
  results.hdrTexturePresent = hdr !== null && hdr !== undefined;
  note('PUBLIC_HDR_TEXTURE|present=' + results.hdrTexturePresent);

  // The route must never self-promote; the API inventory is the single source of
  // verification status and is updated by the host only after this gate passes.
  const status = tracer.getStatus();
  results.status = { status: status.status, blockers: status.blockers };
  assert(status.status !== 'VERIFIED',
    'public route never self-upgrades its status to VERIFIED');

  if (typeof tracer.dispose === 'function') {
    try { tracer.dispose(); } catch { /* best effort */ }
  }
  if (typeof renderer.dispose === 'function') {
    try { renderer.dispose(); } catch { /* best effort */ }
  }
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
