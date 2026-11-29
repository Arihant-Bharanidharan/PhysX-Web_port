// Deterministic M31.3 reconstruction fixture.
// Emits a leading marker line followed by one JSON object into <pre id="output">.
// Every assertion runs against real modules on the single shared WebGPU device;
// no mocks, no fabricated motion vectors, no spatial-for-temporal fallback.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import * as rendering from 'physx-web/rendering';
import * as pathtracing from 'physx-web/pathtracing';
import * as reconstruction from 'physx-web/reconstruction';
import { getGPUTexture } from 'denoiser/three';

const PASS = 'PHYSX_M31_RECONSTRUCTION_PASS';
const FAIL = 'PHYSX_M31_RECONSTRUCTION_FAIL';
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
function codeOf(error) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}
function finish(status, error) {
  const payload = { status, results, checks: lines, fatal: error ? errText(error) : null };
  // The gate matches with text.startsWith(marker): the marker MUST be the first
  // line of textContent. The JSON payload follows on subsequent lines.
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}

window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

// ---- IEEE half-float conversion for an RGBA16F deterministic source ---------
function floatToHalf(value) {
  const f = new Float32Array(1);
  f[0] = Number.isFinite(value) ? value : 0;
  const x = new Uint32Array(f.buffer)[0];
  let bits = (x >> 16) & 0x8000;
  let m = (x >> 12) & 0x07ff;
  const e = (x >> 23) & 0xff;
  if (e < 103) return bits;
  if (e > 142) return bits | 0x7c00;
  if (e < 113) {
    m |= 0x0800;
    bits |= (m >> (114 - e)) + ((m >> (113 - e)) & 1);
    return bits & 0xffff;
  }
  bits |= ((e - 112) << 10) | (m >> 1);
  bits += m & 1;
  return bits & 0xffff;
}
function halfToFloat(h) {
  const s = (h & 0x8000) ? -1 : 1;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1f) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

// Four constant quadrants plus deterministic +/-0.25 LCG noise: a real HDR
// buffer whose horizontal-neighbour difference is a measurable noise metric.
function makeNoisyHdr(size, seed) {
  const data = new Uint16Array(size * size * 4);
  const quads = [0.35, 0.6, 0.85, 1.1];
  let state = (seed >>> 0) || 1;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const qi = (y >= size / 2 ? 2 : 0) + (x >= size / 2 ? 1 : 0);
      const base = quads[qi];
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) {
        data[i + c] = floatToHalf(base + (rand() * 2 - 1) * 0.25);
      }
      data[i + 3] = floatToHalf(1);
    }
  }
  return data;
}

// Raw GPU readback of an rgba16float texture. No canvas, no 8-bit quantisation.
async function readRgba16F(device, gpuTexture, width, height) {
  const bytesPerRow = width * 8; // 64*8 = 512 (256-byte aligned)
  const buffer = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: gpuTexture },
      { buffer, bytesPerRow },
      { width, height },
    );
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const half = new Uint16Array(buffer.getMappedRange().slice(0));
    buffer.unmap();
    const out = new Float32Array(width * height * 4);
    for (let i = 0; i < out.length; i++) out[i] = halfToFloat(half[i]);
    return out;
  } finally {
    buffer.destroy();
  }
}

function noiseMetric(data, width, height) {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = (y * width + x) * 4;
      const p = i - 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(data[i + c] - data[p + c]);
      n += 3;
    }
  }
  return sum / n;
}

async function run() {
  // ---- Capability probe and provider selection (honest, fail-closed) --------
  const caps = await reconstruction.getReconstructionCapabilities();
  assert(caps.status === 'EXPERIMENTAL' && caps.browserWebGpu === true,
    'all six browser reconstruction modules resolved');
  assert(Array.isArray(caps.availableModules) && caps.availableModules.length === 6,
    'six reconstruction modules reported available');
  assert(typeof caps.tzaUrl === 'string' && caps.tzaUrl.includes('vendor/reconstruction/tzas'),
    'same-origin OIDN weight URL reported');
  assert(Array.isArray(caps.nativeProviders) && caps.nativeProviders.length === 2 &&
    caps.nativeProviders.every((p) => p.available === false && p.failClosed === true),
    'native NVIDIA/AMD providers fail closed by default');
  note('CAPABILITIES|status=' + caps.status + '|modules=' + caps.availableModules.length +
    '|nativeFailClosed=' + caps.nativeProviders.every((p) => p.failClosed));
  results.capabilities = {
    status: caps.status,
    browserWebGpu: caps.browserWebGpu,
    modules: caps.availableModules.slice(),
    tzaUrl: caps.tzaUrl,
    nativeFailClosed: caps.nativeProviders.every((p) => p.available === false && p.failClosed === true),
  };

  const auto = await reconstruction.selectReconstructionProvider('auto');
  assert(auto.kind === 'browser-webgpu' && auto.available === true,
    'auto selection resolves to browser WebGPU');
  for (const kind of ['nvidia', 'amd']) {
    let denied = null;
    try { await reconstruction.selectReconstructionProvider(kind); } catch (e) { denied = e; }
    assert(denied && codeOf(denied) === 'PROVIDER_UNAVAILABLE',
      kind + ' native provider denies selection without explicit opt-in');
    const adapter = { kind, label: 'fixture-adapter', available: true, reason: 'explicit test opt-in' };
    const accepted = await reconstruction.selectReconstructionProvider(kind, {
      allowNative: true, nativeAdapters: [adapter],
    });
    assert(accepted.kind === kind && accepted.available === true && accepted.failClosed === false,
      kind + ' native adapter accepted only with allowNative + available adapter');
  }
  results.autoProvider = auto.kind;

  // ---- Genuine-buffer validation and reset reasoning -----------------------
  let e = null;
  try { reconstruction.validateBuffers({ color: {}, width: 64, height: 64 }, { temporal: true }); }
  catch (err) { e = err; }
  assert(e && e.name === 'TemporalInputError' && e.missing === 'depth',
    'temporal validation requires depth first (no fabricated buffers)');
  e = null;
  try { reconstruction.validateBuffers({ color: {}, width: 64, height: 64, depth: {} }, { temporal: true }); }
  catch (err) { e = err; }
  assert(e && e.missing === 'motionVectors', 'temporal validation requires genuine motion vectors');
  e = null;
  try {
    reconstruction.validateBuffers(
      { color: {}, width: 64, height: 64, depth: {}, motionVectors: {} }, { temporal: true });
  } catch (err) { e = err; }
  assert(e && e.missing === 'cameraJitter', 'temporal validation requires genuine camera jitter');
  reconstruction.validateBuffers({
    color: {}, width: 64, height: 64, depth: {}, motionVectors: {}, cameraJitter: [0.1, -0.2],
  }, { temporal: true });
  note('BUFFER_VALIDATION|temporal inputs enforced|no spatial fallback');

  assert(reconstruction.historyResetReason(
    { width: 64, height: 64, cameraJitter: [0, 0] },
    { width: 128, height: 128, cameraJitter: [0, 0] }) === 'resolution-change',
    'resolution change is a history reset reason');
  assert(reconstruction.historyResetReason(
    { width: 64, height: 64, cameraJitter: [0.1, 0.1] },
    { width: 64, height: 64, cameraJitter: [0.9, 0.1] }) === 'camera-cut',
    'large jitter jump is a camera cut');
  assert(reconstruction.historyResetReason(
    { width: 64, height: 64, cameraJitter: [0.1, 0.1] },
    { width: 64, height: 64, cameraJitter: [0.2, 0.1] }) === null,
    'sub-pixel jitter continuity keeps history');
  assert(reconstruction.estimateTextureBytes(64, 64) === 32768,
    'RGBA16F texture byte estimate is 8 bytes/texel');

  // ---- Single shared device / single renderer -------------------------------
  const deviceResolution = await rendering.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'WebGPU device resolved');
  const canvas = document.createElement('canvas');
  const rendererHandle = await rendering.createThreeRenderer({
    canvas, device: deviceResolution.device,
  });
  const renderer = rendererHandle.renderer;
  const device = rendererHandle.device;
  assert(renderer && renderer.backend && renderer.backend.device === device,
    'underlying WebGPURenderer shares the exact resolved device');
  rendererHandle.setSize(128, 128);
  rendererHandle.setPixelRatio(1);
  results.deviceBackend = deviceResolution.backend;
  note('SHARED_DEVICE|backend=' + deviceResolution.backend + '|display=128x128|render=64x64');

  // ---- Unified reconstruction factory (useAux=false -> rt_hdr_small) --------
  const rec = await reconstruction.createReconstruction(renderer, {
    useAux: false,
    quality: 'balanced',
    denoiseQuality: 'fast',
  });
  assert(rec.status === 'EXPERIMENTAL' && rec.provider.kind === 'browser-webgpu',
    'reconstruction created on the browser WebGPU provider');
  assert(typeof rec.denoiserPass.init === 'function' && typeof rec.upscalerPass.init === 'function',
    'real upstream DenoiserPass and UpscalerPass adapters are live');

  const SIZE = 64;
  const noisyHalf = makeNoisyHdr(SIZE, 0x51f15e);
  const source = new THREE.StorageTexture(SIZE, SIZE);
  source.type = THREE.HalfFloatType;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.generateMipmaps = false;
  source.name = 'noisy-hdr-source';
  renderer.initTexture(source);
  const gpuSource = getGPUTexture(renderer, source);
  device.queue.writeTexture(
    { texture: gpuSource },
    noisyHalf,
    { bytesPerRow: SIZE * 8, rowsPerImage: SIZE },
    { width: SIZE, height: SIZE },
  );

  // ---- Denoise off / on with real GPU readback ------------------------------
  rec.setEnabled('denoise', false);
  const off = await rec.denoise(source);
  assert(off === null, 'denoise disabled returns null without GPU work');
  rec.setEnabled('denoise', true);
  const denoised = await rec.denoise(source);
  assert(denoised && denoised.image && denoised.image.width === SIZE &&
    denoised.image.height === SIZE, 'denoise produced a full-resolution HDR texture');
  assert(rec.denoiserPass.modelName === 'rt_hdr_small',
    'OIDN fast/no-aux model selected: ' + rec.denoiserPass.modelName);
  assert(rec.getTelemetry().lastDenoiseMs > 0,
    'denoise measured real GPU cost: ' + rec.getTelemetry().lastDenoiseMs.toFixed(3) + ' ms');

  // Each readRgba16F() performs one real copyTextureToBuffer + mapAsync readback.
  // Account for each operation separately so the telemetry mirrors actual GPU work.
  const noisyPixels = await readRgba16F(device, gpuSource, SIZE, SIZE);
  rec.recordCopy(SIZE * SIZE * 8);
  rec.recordReadback(SIZE * SIZE * 8);
  const denoisedGpu = getGPUTexture(renderer, denoised);
  const denoisedPixels = await readRgba16F(device, denoisedGpu, SIZE, SIZE);
  rec.recordCopy(SIZE * SIZE * 8);
  rec.recordReadback(SIZE * SIZE * 8);
  const noiseBefore = noiseMetric(noisyPixels, SIZE, SIZE);
  const noiseAfter = noiseMetric(denoisedPixels, SIZE, SIZE);
  assert(Number.isFinite(noiseBefore) && noiseBefore > 0.05,
    'deterministic source has measurable neighbour noise: ' + noiseBefore.toFixed(4));
  assert(noiseAfter < noiseBefore,
    'OIDN denoise reduced neighbour noise: ' + noiseBefore.toFixed(4) + ' -> ' + noiseAfter.toFixed(4));
  note('DENOISE_RESULT|model=' + rec.denoiserPass.modelName +
    '|noiseBefore=' + noiseBefore.toFixed(4) + '|noiseAfter=' + noiseAfter.toFixed(4) +
    '|lastDenoiseMs=' + rec.getTelemetry().lastDenoiseMs.toFixed(3));
  results.denoise = {
    model: rec.denoiserPass.modelName,
    noiseBefore, noiseAfter,
    lastDenoiseMs: rec.getTelemetry().lastDenoiseMs,
  };

  // ---- Spatial / bilinear upscale at configurable render resolution --------
  // Upscaler.prepare() compiles/warms the selected path asynchronously; wait for
  // it before the synchronous dispatch so the 128x128 outputTexture is real.
  rec.setUpscalePath('bilinear');
  await rec.prepare(source, rendererHandle.camera);
  const bilinear = rec.upscale(source, rendererHandle.camera);
  assert(bilinear && bilinear.image && bilinear.image.width === 128 && bilinear.image.height === 128,
    'bilinear upscale resolves the 64x64 source to the 128x128 display');
  rec.setQuality('balanced'); // QUALITY_MAP -> spatial
  await rec.prepare(source, rendererHandle.camera);
  const spatial = rec.upscale(source, rendererHandle.camera);
  assert(spatial && spatial.image && spatial.image.width === 128 && spatial.image.height === 128,
    'spatial upscale resolves the 64x64 source to the 128x128 display');
  assert(rec.getTelemetry().upscaleCalls >= 2, 'two upscale dispatches counted');
  note('UPSCALE_RESULT|source=64x64|display=128x128|bilinear=true|spatial=true');
  results.upscale = { source: '64x64', display: '128x128', bilinear: true, spatial: true };

  // ---- Temporal: refuse incomplete inputs, then run on genuine buffers -----
  let temporalError = null;
  try {
    await rec.temporal({ color: source, width: SIZE, height: SIZE }, rendererHandle.camera);
  } catch (err) { temporalError = err; }
  assert(temporalError && temporalError.name === 'TemporalInputError' &&
    temporalError.missing === 'depth',
    'temporal() refuses missing genuine depth instead of a spatial fallback');

  // MRT render target: [0]=output colour, [1]=velocity, FloatType depth.
  const rt = new THREE.RenderTarget(SIZE, SIZE, { count: 2, type: THREE.HalfFloatType });
  rt.textures[0].name = 'output';
  rt.textures[1].name = 'velocity';
  const depthTexture = new THREE.DepthTexture(SIZE, SIZE);
  depthTexture.type = THREE.FloatType;
  rt.depthTexture = depthTexture;
  const geometry = new THREE.BoxGeometry(2, 2, 0.2);
  const material = new THREE.MeshBasicMaterial({ color: 0x44aaff, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  rendererHandle.scene.add(mesh);
  rendererHandle.camera.position.set(0, 0, 4);
  rendererHandle.camera.lookAt(0, 0, 0);
  rendererHandle.camera.updateMatrixWorld(true);

  const prevMRT = renderer.getMRT();
  const prevTarget = renderer.getRenderTarget();
  let rendersInCallback = 0;
  const renderGenuineFrame = () => {
    renderer.setMRT(TSL.mrt({ output: TSL.output, velocity: TSL.velocity }));
    renderer.setRenderTarget(rt);
    renderer.render(rendererHandle.scene, rendererHandle.camera);
    rendersInCallback += 1;
    renderer.setMRT(prevMRT);
    renderer.setRenderTarget(prevTarget);
  };
  const temporalBuffers = {
    color: rt.textures[0],
    width: SIZE,
    height: SIZE,
    depth: depthTexture,
    motionVectors: rt.textures[1],
    cameraJitter: [0.25, 0.125],
  };
  const temporalOut = await rec.temporal(temporalBuffers, rendererHandle.camera, 1 / 60, renderGenuineFrame);
  assert(rendersInCallback === 1,
    'temporal render callback ran exactly once between beginFrame/endFrame');
  assert(rec.upscalerPass.temporalExecuted === true,
    'temporal dispatch executed on genuine colour/depth/velocity/jitter');
  assert(temporalOut && temporalOut.image && temporalOut.image.width === 128 &&
    temporalOut.image.height === 128, 'temporal output resolves to the 128x128 display');
  note('TEMPORAL_RESULT|mrtAttachments=2|depthType=FloatType|renderedInCallback=' + rendersInCallback +
    '|executed=' + rec.upscalerPass.temporalExecuted + '|output=128x128');
  results.temporal = {
    mrtAttachments: 2,
    depthType: 'FloatType',
    renderedInCallback: rendersInCallback,
    executed: rec.upscalerPass.temporalExecuted,
    output: '128x128',
  };
  rendererHandle.scene.remove(mesh);
  geometry.dispose();
  material.dispose();

  // ---- Path-tracer hooks / telemetry (progressive accumulation) ------------
  const ptStatus = await pathtracing.getPathTracingStatus();
  assert(ptStatus.status !== 'VERIFIED', 'path-tracing status is never VERIFIED');
  const ptInfo = { created: false, status: ptStatus.status, telemetry: null, renderInfo: null };
  let tracer = null;
  try {
    tracer = await pathtracing.createPathTracer(rendererHandle, { quality: 'low' });
  } catch (err) {
    note('PATH_TRACING_CREATE_ERROR|' + errText(err));
  }
  if (tracer) {
    ptInfo.created = true;
    const safeCall = (label, fn) => {
      try { fn(); note('PATH_TRACING_CALL_OK|' + label); }
      catch (err) { note('PATH_TRACING_CALL_ERR|' + label + '|' + errText(err)); }
    };
    safeCall('render-1', () => tracer.render());
    safeCall('render-2', () => tracer.render());
    safeCall('updateCamera', () => tracer.updateCamera());
    safeCall('setDenoiser', () => tracer.setDenoiser(rec.denoiserPass));
    safeCall('setUpscaler', () => tracer.setUpscaler(rec.upscalerPass));
    safeCall('noteReconstructionReset', () => tracer.noteReconstructionReset('camera-cut'));
    safeCall('getRenderInfo', () => { ptInfo.renderInfo = tracer.getRenderInfo(); });
    const t = tracer.getTransferTelemetry();
    ptInfo.telemetry = t;
    assert(t.renderCalls === 2 && t.cameraUpdates === 1,
      'two progressive renders and one camera update counted');
    assert(t.denoiseRequests === 1 && t.upscaleRequests === 1 &&
      t.denoiserAttachments === 1 && t.upscalerAttachments === 1,
      'denoiser/upscaler hooks attached exactly once each');
    assert(t.reconstructionResets === 1, 'domain-level reconstruction reset reported');
    assert(tracer.getStatus().status !== 'VERIFIED', 'constructed tracer stays non-VERIFIED');
    tracer.dispose();
    assert(tracer.getTransferTelemetry().disposeCalls === 1, 'tracer dispose counted once');
    note('PATH_TRACING_TELEMETRY|renders=' + t.renderCalls + '|cameraUpdates=' + t.cameraUpdates +
      '|denoiseRequests=' + t.denoiseRequests + '|upscaleRequests=' + t.upscaleRequests +
      '|reconstructionResets=' + t.reconstructionResets);
  } else {
    const last = typeof pathtracing.getLastCreatePathTracerStatus === 'function'
      ? pathtracing.getLastCreatePathTracerStatus() : null;
    assert(last && last.status !== 'VERIFIED',
      'no tracer fabricated; explicit non-VERIFIED status reported');
    note('PATH_TRACING_TELEMETRY|not-constructed|status=' + (last ? last.status : 'none'));
  }
  results.pathTracing = ptInfo;

  // ---- Reset, measured cost, accounting and disposal -----------------------
  rec.reset('camera-cut');
  const tel = rec.getTelemetry();
  assert(tel.denoiseCalls === 1, 'exactly one enabled denoise call counted');
  assert(tel.upscaleCalls >= 2 && tel.temporalCalls === 2,
    'upscale and temporal dispatches counted');
  assert(tel.resetCalls === 1 && tel.resetsByReason['camera-cut'] === 1,
    'reset recorded by reason');
  assert(tel.gpuBytesEstimated > 0 && tel.gpuCopies >= 1 && tel.gpuReadbacks >= 2,
    'GPU allocations, copies and readbacks accounted');
  assert(tel.totalDenoiseMs > 0 && tel.totalUpscaleMs > 0,
    'real denoise/upscale cost measured (not fabricated)');
  assert(Array.isArray(rec.getZeroCopyPaths()) && rec.getZeroCopyPaths().length === 0,
    'zero-copy path list stays empty until proven');
  note('RECON_ACCOUNTING|gpuBytes=' + tel.gpuBytesEstimated + '|copies=' + tel.gpuCopies +
    '|readbacks=' + tel.gpuReadbacks + '|denoiseMs=' + tel.totalDenoiseMs.toFixed(3) +
    '|upscaleMs=' + tel.totalUpscaleMs.toFixed(3) + '|zeroCopyPaths=0');
  results.reconstructionTelemetry = {
    denoiseCalls: tel.denoiseCalls,
    upscaleCalls: tel.upscaleCalls,
    temporalCalls: tel.temporalCalls,
    resetCalls: tel.resetCalls,
    gpuBytesEstimated: tel.gpuBytesEstimated,
    gpuCopies: tel.gpuCopies,
    gpuReadbacks: tel.gpuReadbacks,
    totalDenoiseMs: tel.totalDenoiseMs,
    totalUpscaleMs: tel.totalUpscaleMs,
    zeroCopyPaths: tel.zeroCopyPaths.length,
  };

  rec.dispose();
  let disposedError = null;
  try { await rec.denoise(source); } catch (err) { disposedError = err; }
  assert(disposedError && codeOf(disposedError) === 'RECONSTRUCTION_DISPOSED',
    'disposed reconstruction fails closed');
  rendererHandle.dispose();
}

run()
  .then(() => finish(PASS, null))
  .catch((error) => {
    note('FATAL|' + errText(error));
    finish(FAIL, error);
  });
