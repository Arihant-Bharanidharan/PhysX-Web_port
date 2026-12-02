// Bounded REAL-browser qualification for two distinct surfaces, driven through
// the unified Genesis facade on ONE shared WebGPU device:
//   Section 1 - PhysX.oidn.capabilities / createDenoiser (real OIDNDenoiser).
//   Section 2 - PhysX.pathtracing.create / createPathTracingPipeline (real
//               WebGPUPathTracer + the working DenoiserPass).
//
// These are deliberately separate evidence sections. Section 2's pipeline uses
// `DenoiserPass` from reconstruction.ts, NOT the OIDN wrapper from Section 1,
// so a pass here must never be cited as proof of the other surface.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows on subsequent lines (m31_browser_gate matches the first
// line with startsWith).
const PASS = 'PHYSX_OIDN_WEBGPU_FRAME_PASS';
const FAIL = 'PHYSX_OIDN_WEBGPU_FRAME_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = {};
const SIZE = 64;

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

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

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

// Four constant quadrants plus deterministic +/-0.25 LCG noise: a genuine HDR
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

function meanChannel(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += data[i] + data[i + 1] + data[i + 2];
  }
  return sum / (data.length / 4 * 3);
}

// The upstream OIDNDenoiser allocates its raw output with STORAGE_BINDING |
// TEXTURE_BINDING only — it is NOT a COPY_SRC texture. A direct
// copyTextureToBuffer would be rejected by WebGPU and silently yield an
// all-zero buffer (a false "zero noise"). Copy through a REAL compute pass on
// the same device into a COPY_SRC texture, then read that back. No image is
// synthesised: this is a texel-for-texel GPU copy of the denoised output.
async function copyForReadback(device, source, width, height) {
  const dst = device.createTexture({
    size: [width, height],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  const module = device.createShaderModule({
    code: `
      @group(0) @binding(0) var src: texture_2d<f32>;
      @group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
      @compute @workgroup_size(8, 8)
      fn main(@builtin(global_invocation_id) gid: vec3u) {
        let dims = textureDimensions(dst);
        if (gid.x >= dims.x || gid.y >= dims.y) { return; }
        let xy = vec2i(gid.xy);
        textureStore(dst, xy, textureLoad(src, xy, 0));
      }
    `,
  });
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: source.createView() },
      { binding: 1, resource: dst.createView() },
    ],
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
  pass.end();
  device.queue.submit([encoder.finish()]);
  return dst;
}

async function run() {
  // ---- Unified Genesis facade + single shared device ------------------------
  const genesis = await import('physx-web');
  const PhysX = genesis.PhysX;
  const THREE = await import('three/webgpu');
  const { getGPUTexture } = await import('denoiser/three');

  assert(PhysX && PhysX.oidn && typeof PhysX.oidn.createDenoiser === 'function',
    'genesis facade exposes the real OIDN createDenoiser route');
  assert(PhysX.pathtracing && typeof PhysX.pathtracing.create === 'function' &&
    typeof PhysX.pathtracing.createPipeline === 'function',
    'genesis facade exposes real path-tracing create + createPipeline routes');

  const deviceResolution = await PhysX.graphics.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'WebGPU device resolved');
  const canvas = document.createElement('canvas');
  const rendererHandle = await PhysX.graphics.createRenderer({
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

  // ==========================================================================
  // SECTION 1 — real upstream OIDNDenoiser through PhysX.oidn
  // ==========================================================================
  const caps = await PhysX.oidn.capabilities({ useAuxiliaryBuffers: false });
  assert(caps.available === true, 'OIDN capabilities resolved: ' +
    (caps.blockers.length ? caps.blockers.join('; ') : 'no blockers'));
  assert(caps.mode === 'color-only',
    'color-only mode selected when no albedo/normal guides are requested');
  assert(typeof PhysX.oidn.weightUrl === 'function',
    'same-origin OIDN weight URL builder is exposed');
  assert(Array.isArray(PhysX.oidn.weightNames) && PhysX.oidn.weightNames.length === 4,
    'all four vendored .tza weights are pinned');
  note('OIDN_CAPABILITIES|available=' + caps.available + '|mode=' + caps.mode +
    '|exports=' + Object.keys(caps.exports).length + '|weights=4');
  results.oidnCapabilities = {
    available: caps.available,
    mode: caps.mode,
    exports: caps.exports,
    weightUrls: caps.weightUrls,
    blockers: caps.blockers,
  };

  const denoiser = await PhysX.oidn.createDenoiser({
    useAuxiliaryBuffers: false,
    gpuCompletionTelemetry: true,
  });
  assert(denoiser && typeof denoiser.init === 'function' &&
    typeof denoiser.denoise === 'function',
    'real upstream OIDNDenoiser wrapper constructed (not a stub)');
  assert(await denoiser.init(renderer) === true,
    'OIDN denoiser initialized on the shared WebGPU renderer');

  const noisyHalf = makeNoisyHdr(SIZE, 0x51f15e);
  const source = new THREE.StorageTexture(SIZE, SIZE);
  source.type = THREE.HalfFloatType;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.generateMipmaps = false;
  source.name = 'oidn-noisy-hdr-source';
  renderer.initTexture(source);
  const gpuSource = getGPUTexture(renderer, source);
  device.queue.writeTexture(
    { texture: gpuSource },
    noisyHalf,
    { bytesPerRow: SIZE * 8, rowsPerImage: SIZE },
    { width: SIZE, height: SIZE },
  );

  // Upstream denoise() returns after STARTING the pass; the tiles complete on
  // animation frames. Never fabricate completion — wait for the genuine event.
  await denoiser.denoise(source);
  let waitedFrames = 0;
  while (!denoiser.complete && waitedFrames < 600) {
    await nextFrame();
    waitedFrames += 1;
  }
  assert(denoiser.complete === true,
    'OIDN pass genuinely completed after ' + waitedFrames + ' yielded frames');
  assert(denoiser.texture && denoiser.texture.isExternalTexture === true &&
    denoiser.texture.sourceTexture instanceof GPUTexture,
    'denoised output exposes the raw upstream GPUTexture');

  const oidnStatus = denoiser.getStatus();
  const oidnTelemetry = oidnStatus.telemetry;
  assert(oidnStatus.status === 'EXPERIMENTAL',
    'OIDN wrapper never self-promotes to VERIFIED');
  assert(oidnTelemetry.progressEvents > 0,
    'genuine upstream progress events observed: ' + oidnTelemetry.progressEvents);
  assert(oidnTelemetry.errorEvents === 0,
    'no upstream OIDN error events: ' + (oidnTelemetry.lastError ?? 'none'));
  assert(oidnTelemetry.lastProgress === 1,
    'last genuine progress reached 1.0: ' + oidnTelemetry.lastProgress);
  assert(Number.isFinite(oidnTelemetry.lastDenoiseMs) && oidnTelemetry.lastDenoiseMs > 0,
    'denoise wall time measured from a real call: ' + oidnTelemetry.lastDenoiseMs.toFixed(3) + ' ms');
  assert(Number.isFinite(oidnTelemetry.lastOperationToQueueCompletionMs) &&
    oidnTelemetry.lastOperationToQueueCompletionMs >= oidnTelemetry.lastDenoiseMs &&
    Number.isFinite(oidnTelemetry.lastQueueDrainMs) && oidnTelemetry.lastQueueDrainMs >= 0 &&
    oidnTelemetry.queueCompletionUnavailableReason === null,
    'opt-in WebGPU queue completion measured after genuine OIDN work');
  assert(oidnTelemetry.gpuExecutionMs === null &&
    /command encoder/.test(oidnTelemetry.gpuExecutionUnavailableReason),
    'GPU execution time stays null with the upstream encoder limitation stated');
  assert(Number.isFinite(oidnTelemetry.lastCompleteMs) && oidnTelemetry.lastCompleteMs > 0,
    'completion time measured from genuine progress: ' + oidnTelemetry.lastCompleteMs.toFixed(3) + ' ms');
  assert(oidnTelemetry.colorOnlyFallbacks === 1 && oidnTelemetry.auxInputsUsed === 0,
    'color-only fallback counted; no auxiliary guides were fabricated');

  const noisyPixels = await readRgba16F(device, gpuSource, SIZE, SIZE);
  const denoisedRaw = denoiser.texture.sourceTexture;
  const copyable = await copyForReadback(device, denoisedRaw, SIZE, SIZE);
  const denoisedPixels = await readRgba16F(device, copyable, SIZE, SIZE);
  copyable.destroy();
  const noiseBefore = noiseMetric(noisyPixels, SIZE, SIZE);
  const noiseAfter = noiseMetric(denoisedPixels, SIZE, SIZE);
  const denoisedMean = meanChannel(denoisedPixels);
  assert(Number.isFinite(noiseBefore) && noiseBefore > 0.05,
    'deterministic source has measurable neighbour noise: ' + noiseBefore.toFixed(4));
  assert(Number.isFinite(denoisedMean) && denoisedMean > 0.1,
    'denoised readback contains genuine HDR texels (not a failed all-zero copy): ' +
      denoisedMean.toFixed(4));
  assert(noiseAfter < noiseBefore,
    'real OIDN denoise reduced neighbour noise: ' + noiseBefore.toFixed(4) +
      ' -> ' + noiseAfter.toFixed(4));
  note('OIDN_FRAME|mode=' + oidnStatus.mode + '|model=' + oidnStatus.model +
    '|progressEvents=' + oidnTelemetry.progressEvents +
    '|lastDenoiseMs=' + oidnTelemetry.lastDenoiseMs.toFixed(3) +
    '|operationToQueueCompletionMs=' + oidnTelemetry.lastOperationToQueueCompletionMs.toFixed(3) +
    '|queueDrainMs=' + oidnTelemetry.lastQueueDrainMs.toFixed(3) +
    '|lastCompleteMs=' + oidnTelemetry.lastCompleteMs.toFixed(3) +
    '|noiseBefore=' + noiseBefore.toFixed(4) + '|noiseAfter=' + noiseAfter.toFixed(4) +
    '|denoisedMean=' + denoisedMean.toFixed(4));
  results.oidn = {
    mode: oidnStatus.mode,
    model: oidnStatus.model,
    status: oidnStatus.status,
    complete: oidnStatus.complete,
    telemetry: oidnTelemetry,
    noiseBefore,
    noiseAfter,
    denoisedMean,
    waitedFrames,
  };
  denoiser.dispose();

  // ==========================================================================
  // SECTION 2 — explicit createPathTracingPipeline through PhysX.pathtracing
  // ==========================================================================
  const tracer = await PhysX.pathtracing.create(rendererHandle, { quality: 'low' });
  assert(tracer && typeof tracer.render === 'function' &&
    typeof tracer.getHDRTexture === 'function',
    'public create returned a live tracer bound to the shared renderer');

  const geometry = new THREE.BoxGeometry(2, 2, 0.2);
  const material = new THREE.MeshBasicMaterial({ color: 0x44aaff, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  rendererHandle.scene.add(mesh);
  rendererHandle.camera.position.set(0, 0, 4);
  rendererHandle.camera.lookAt(0, 0, 0);
  rendererHandle.camera.updateMatrixWorld(true);

  const applied = tracer.configure({
    maxSamples: 6, maxBounces: 2, width: SIZE, height: SIZE,
    renderScale: 1, renderToCanvas: true, denoiseCadence: 0,
  });
  assert(applied.applied && applied.applied.width === SIZE &&
    applied.applied.denoiseCadence === 0,
    'real tracer accepted finite budgets and explicit denoise cadence');
  assert(tracer.changeCamera(rendererHandle.camera) === true,
    'camera rebound to the single upstream tracer');
  assert(tracer.updateScene(rendererHandle.scene, rendererHandle.camera) === true,
    'scene rebound on the shared tracer');

  const pipeline = PhysX.pathtracing.createPipeline({
    tracer,
    renderer: rendererHandle,
    scene: rendererHandle.scene,
    camera: rendererHandle.camera,
    useAux: false,
    denoiserQuality: 'fast',
    denoiseCadence: 0,
  });
  await pipeline.init();
  assert(pipeline.ready === true, 'pipeline denoiser initialized on the shared device');
  assert(pipeline.getModelName() === 'rt_ldr_small',
    'no implicit HDR denoise ran before the explicit request: ' + pipeline.getModelName());

  tracer.reset();
  for (let i = 0; i < 3; i += 1) {
    pipeline.renderSample();
    await nextFrame();
  }
  assert(pipeline.getModelName() === 'rt_ldr_small',
    'interactive samples did not trigger an implicit OIDN pass: ' + pipeline.getModelName());

  const counts = await tracer.getSampleCountsAsync();
  assert(counts && Number.isFinite(counts.min) && counts.min > 0,
    'real GPU sample-count readback with min > 0');
  const hdr = tracer.getHDRTexture();
  assert(hdr && hdr.image && hdr.image.width === SIZE && hdr.image.height === SIZE,
    'genuine accumulated HDR target exposed at 64x64');

  const denoised = await pipeline.denoiseNow();
  assert(denoised && denoised.image && denoised.image.width === SIZE &&
    denoised.image.height === SIZE,
    'denoiseNow() produced a full-resolution texture from the real HDR target');
  assert(pipeline.getModelName() === 'rt_hdr_small',
    'OIDN fast/no-aux HDR model selected by the real denoise: ' + pipeline.getModelName());

  const timings = pipeline.getTimings();
  assert(Number.isFinite(timings.initMs) && timings.initMs >= 0,
    'pipeline init time measured from a real denoiser init');
  assert(Number.isFinite(timings.shaderCompileMs) && Number.isFinite(timings.firstFrameMs),
    'first-frame / shader-compile timing recorded separately');
  assert(Number.isFinite(timings.steadySampleMs),
    'steady-state sample timing measured after the first frame');
  assert(Number.isFinite(timings.denoiseMs) && timings.denoiseMs >= 0,
    'OIDN denoise wall time measured');
  assert(timings.reconstructionMs === null,
    'no upscaler attached; reconstruction timing stays null, not fabricated');
  note('PIPELINE_FRAME|model=' + pipeline.getModelName() +
    '|samplesMin=' + counts.min + '|renderTimeMs=' +
    (tracer.getRenderTime() === null ? 'null' : tracer.getRenderTime().toFixed(3)) +
    '|initMs=' + timings.initMs.toFixed(3) +
    '|shaderCompileMs=' + timings.shaderCompileMs.toFixed(3) +
    '|firstFrameMs=' + timings.firstFrameMs.toFixed(3) +
    '|steadySampleMs=' + timings.steadySampleMs.toFixed(3) +
    '|denoiseMs=' + timings.denoiseMs.toFixed(3) +
    '|reconstructionMs=null');
  results.pipeline = {
    modelName: pipeline.getModelName(),
    denoisedSize: [denoised.image.width, denoised.image.height],
    sampleCounts: counts,
    renderTimeMs: tracer.getRenderTime(),
    timings,
  };

  pipeline.dispose();
  tracer.dispose();
  rendererHandle.scene.remove(mesh);
  geometry.dispose();
  material.dispose();
  rendererHandle.dispose();
}

run()
  .then(() => finish(PASS, null))
  .catch((error) => {
    note('FATAL|' + errText(error));
    finish(FAIL, error);
  });
