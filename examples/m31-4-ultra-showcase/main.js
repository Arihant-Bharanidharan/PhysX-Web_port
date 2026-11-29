// OPERATION PRISM ULTRA — integrated, real-browser showcase.
//
// Proves, in a REAL WebGPU browser, that the public graphics namespace works
// end to end on ONE shared GPUDevice / ONE WebGPURenderer / ONE scene:
//   - raster PBR materials, studio lighting and a hardware-aware preset,
//   - the full production call surface of the upstream WebGPUPathTracer,
//   - an explicit path-tracer -> HDR -> OIDN reconstruction pipeline,
//   - upstream sky / TSL fog / volumetric approximation / projected decals,
//     a dynamic light and an animated-transform object.
//
// Every PRISM marker is emitted only AFTER the corresponding real operation
// succeeded; no import probe, prerecorded image or fabricated capability can
// emit one. Unmeasured quantities stay null. All promoted surfaces remain
// EXPERIMENTAL — nothing here upgrades a wrapper to VERIFIED.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">;
// one JSON payload follows on subsequent lines (m31_browser_gate matches
// text.startsWith(passMarker)).
import * as THREE from 'three';
import * as rendering from 'physx-web/rendering';
import * as lighting from 'physx-web/lighting';
import * as materials from 'physx-web/materials';
import * as graphicsPresets from 'physx-web/graphics-presets';
import * as pathtracing from 'physx-web/pathtracing';
import * as pathtracingPipeline from 'physx-web/pathtracing-pipeline';
import * as effects from 'physx-web/effects';

const PASS = 'PHYSX_M31_4_ULTRA_SHOWCASE_PASS';
const FAIL = 'PHYSX_M31_4_ULTRA_SHOWCASE_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = { prismMarkers: [] };

function note(line) { lines.push(String(line)); }
function assert(condition, message) {
  if (!condition) throw new Error('ASSERTION_FAILED: ' + message);
  note('ASSERT_OK|' + message);
}
function errText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function percentile(sorted, fraction) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index];
}
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** A PRISM marker is terminal evidence: only call this after real operations. */
function emitPrismMarker(name, evidence) {
  results.prismMarkers.push({ name, evidence });
  note('PRISM_MARKER|' + name + '|' + JSON.stringify(evidence));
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

// Statistics from a genuine RGBA8 framebuffer read back from the GPU.
function frameStats(pixels, width, height) {
  let nonBlack = 0;
  let maxChannel = 0;
  let signature = 0;
  let leftSum = 0, leftCount = 0, rightSum = 0, rightCount = 0;
  const distinct = new Set();
  const half = width / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const lum = r + g + b;
      if (lum > 32) nonBlack += 1;
      if (r > maxChannel) maxChannel = r;
      if (g > maxChannel) maxChannel = g;
      if (b > maxChannel) maxChannel = b;
      signature += lum;
      distinct.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      if (x < half) { leftSum += lum; leftCount += 1; }
      else { rightSum += lum; rightCount += 1; }
    }
  }
  return {
    width, height,
    channels: pixels.length,
    pixelCount: pixels.length / 4,
    nonBlackFraction: nonBlack / (width * height),
    maxChannel,
    distinctColors: distinct.size,
    signature,
    leftAvg: leftSum / leftCount,
    rightAvg: rightSum / rightCount,
  };
}

async function run() {
  // ---- One shared WebGPU device and one real WebGPURenderer ----
  const deviceResolution = await rendering.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'a real WebGPU GPUDevice was resolved');
  assert(typeof deviceResolution.backend === 'string' && deviceResolution.backend.length > 0,
    'real backend reported: ' + deviceResolution.backend);
  results.deviceBackend = deviceResolution.backend;
  results.deviceOwnership = deviceResolution.ownership;

  const canvas = document.createElement('canvas');
  const rendererHandle = await rendering.createThreeRenderer({ canvas, device: deviceResolution.device });
  assert(rendererHandle.scene && rendererHandle.camera && rendererHandle.renderer,
    'WebGPURenderer created with a real scene and camera');
  assert(rendererHandle.device === deviceResolution.device,
    'renderer reuses the exact shared GPUDevice');
  results.threeImportPath = rendererHandle.importPath;
  rendererHandle.setSize(64, 64);
  rendererHandle.setPixelRatio(1);

  // ---- Hardware-aware graphics preset: REAL device limits, no fabrication ----
  const hardware = graphicsPresets.detectGraphicsHardware(deviceResolution.device);
  assert(hardware.detected === true && hardware.limits &&
    hardware.limits.maxTextureDimension2D > 0,
    'graphics hardware detected from the real GPUDevice.limits');
  const selected = graphicsPresets.autoGraphicsPreset(hardware);
  const resolved = graphicsPresets.resolveGraphicsPreset(selected, hardware);
  assert(graphicsPresets.GRAPHICS_PRESET_NAMES.includes(selected),
    'auto-selected preset is one of the six public slots: ' + selected);
  assert(resolved.name === selected && resolved.settings && resolved.hardware.detected === true,
    'preset resolved against the detected device');
  assert(resolved.simulationUntouched === true &&
    Array.isArray(resolved.physicsParameterKeys) && resolved.physicsParameterKeys.length === 0,
    'graphics preset explicitly changes no physics/chemistry parameter');
  assert(resolved.status === 'EXPERIMENTAL',
    'graphics preset status is EXPERIMENTAL, never VERIFIED');
  assert(graphicsPresets.UNSUPPORTED_FEATURES.some(
    (f) => f.name === 'hardware-ray-tracing' && f.futureBackend === 'hardware-rt'),
    'unimplemented hardware effects are listed honestly');
  note('GRAPHICS_PRESET|selected=' + selected + '|tier=' + hardware.tier +
    '|maxTexture2D=' + hardware.limits.maxTextureDimension2D +
    '|simulationUntouched=true|status=' + resolved.status);
  results.graphics = { selected, tier: hardware.tier, limits: hardware.limits, resolved };

  // Upstream studio lighting: real three light objects, no invented renderer.
  const lightHandle = await lighting.configureLighting(rendererHandle, 'studio');
  assert(lightHandle.preset === 'studio' && lightHandle.lights.length > 0 &&
    lightHandle.getStatus().ambientCount >= 1,
    'upstream studio lighting produced real light objects');
  results.lighting = lightHandle.getStatus();

  // ---- Real PBR materials from the public materials namespace ----
  const materialNames = ['concrete', 'skin', 'polished-metal', 'rubber', 'glass', 'water'];
  const materialHandles = [];
  for (const name of materialNames) {
    const handle = await materials.createMaterial(name);
    const status = handle.getStatus();
    assert(handle.material instanceof THREE.MeshPhysicalMaterial &&
      status.materialType === 'MeshPhysicalMaterial' && status.kind === 'physical',
      'preset ' + name + ' constructed a genuine MeshPhysicalMaterial');
    assert(status.verified === false && status.parameterCount >= 3,
      'preset ' + name + ' carries real physical parameters and reports verified:false');
    materialHandles.push(handle);
  }
  assert(materials.getMaterialTelemetry().physicalMaterialsCreated >= materialNames.length,
    'material telemetry counted only real constructions');
  results.materialStatuses = materialHandles.map((h) => h.getStatus());

  const nodeAccess = await materials.getTslAccess();
  assert(nodeAccess.nodeMaterialAvailable === true &&
    typeof nodeAccess.tsl.vec3 === 'function' &&
    nodeAccess.specifiers.tsl === 'three/tsl',
    'real MeshPhysicalNodeMaterial and three/tsl namespace are reachable');
  results.tslAccess = {
    nodeMaterialAvailable: nodeAccess.nodeMaterialAvailable,
    specifiers: nodeAccess.specifiers,
    tslFunctionProbe: 'vec3',
  };

  // Two real PBR meshes, left/right, lit by the studio lights. The left stays
  // `concrete`; the right starts as `skin` and is later switched to `water`
  // through applyPreset, so any framebuffer change comes from real setValues.
  // These meshes stay alive in the scene for the path-traced and effects views.
  const geometry = new THREE.BoxGeometry(2.9, 2.9, 0.25);
  const left = new THREE.Mesh(geometry, materialHandles[0].material);
  const right = new THREE.Mesh(geometry, materialHandles[1].material);
  left.position.set(-0.95, 0, 0);
  right.position.set(0.95, 0, 0);
  const scene = rendererHandle.scene;
  const previousBackground = scene.background;
  scene.add(left, right);
  rendererHandle.camera.position.set(0, 0, 4.2);
  rendererHandle.camera.lookAt(0, 0, 0);
  rendererHandle.camera.updateMatrixWorld(true);

  const width = 64, height = 64;
  const target = new THREE.RenderTarget(width, height);
  const underlying = rendererHandle.renderer;
  const cpuTimes = [];
  let readbackCount = 0;
  let lastReadbackMs = null;

  async function renderProbe() {
    underlying.setRenderTarget(target);
    let pixels;
    try {
      // CPU wall time around the real renderer call. WebGPU execution is
      // asynchronous; no GPU timer query is integrated, so GPU time is NOT
      // claimed (honesty note recorded below).
      const t0 = performance.now();
      rendererHandle.render();
      cpuTimes.push(performance.now() - t0);
      const rb0 = performance.now();
      pixels = await underlying.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      lastReadbackMs = performance.now() - rb0;
      readbackCount += 1;
    } finally {
      underlying.setRenderTarget(null);
    }
    return frameStats(pixels, width, height);
  }

  try {
    scene.background = new THREE.Color(0x10131c);
    const frameA = await renderProbe();
    assert(frameA.channels === frameA.pixelCount * 4 && frameA.pixelCount === width * height,
      'real WebGPU framebuffer produced a full RGBA image');
    assert(frameA.nonBlackFraction > 0.25 && frameA.maxChannel > 80 && frameA.distinctColors >= 2,
      'real PBR render is non-black and varied under real lighting');
    assert(Math.abs(frameA.leftAvg - frameA.rightAvg) > 12,
      'two distinct real PBR presets produced measurably different pixels');

    // 24 real frames for a small CPU-frame-time distribution (resource-conscious).
    for (let i = 0; i < 24; i += 1) {
      underlying.setRenderTarget(target);
      const t0 = performance.now();
      rendererHandle.render();
      cpuTimes.push(performance.now() - t0);
      underlying.setRenderTarget(null);
    }
    const sorted = cpuTimes.slice().sort((a, b) => a - b);
    const timing = {
      frames: cpuTimes.length,
      resolution: [width, height],
      cpuFrameMsP50: percentile(sorted, 0.5),
      cpuFrameMsP95: percentile(sorted, 0.95),
      cpuFrameMsMin: sorted[0],
      cpuFrameMsMax: sorted[sorted.length - 1],
      readbackCount,
      lastReadbackMs,
      gpuFrameTimeMs: null,
      gpuFrameTimeReason: 'No GPU timer query is integrated; CPU wall time is not GPU time.',
      denoiseReconstructionMs: null,
      denoiseReconstructionReason: 'Raster section has no denoiser; see the explicit PRISM pipeline timings below.',
      gpuMemoryBytes: null,
      gpuMemoryReason: 'WebGPU exposes no GPU memory-usage query; real device limits are recorded instead.',
      meshCount: 2,
      triangleCount: geometry.index.count / 3,
      externalTextures: 0,
    };
    assert(timing.frames >= 25 && Number.isFinite(timing.cpuFrameMsP50) &&
      Number.isFinite(timing.cpuFrameMsP95) && timing.cpuFrameMsP95 >= timing.cpuFrameMsP50,
      'CPU frame-time P50/P95 computed from real renderer calls');
    assert(readbackCount >= 1 && Number.isFinite(lastReadbackMs) && lastReadbackMs >= 0,
      'readback cost measured from a real readRenderTargetPixelsAsync call');

    // applyPreset mutates the genuine material; the next real readback must
    // change the right half of the framebuffer.
    const rightStatus = materialHandles[1].applyPreset('water');
    assert(rightStatus.preset === 'water' && materialHandles[1].material === right.material &&
      right.material.color.getHex() === 0x88ccee,
      'applyPreset changed the genuine water color on the live mesh material');
    const frameB = await renderProbe();
    assert(frameB.pixelCount === width * height && frameB.nonBlackFraction > 0.25,
      'second real PBR frame after applyPreset is still non-black');
    const rightDelta = Math.abs(frameB.rightAvg - frameA.rightAvg);
    assert(rightDelta > 10,
      'real applyPreset produced a measurable change in the rendered right half (delta=' +
      rightDelta.toFixed(2) + ')');

    // Publish timing AFTER both genuine framebuffer readbacks (frameA + frameB)
    // have completed, so the snapshot reports the real readback count/cost.
    timing.readbackCount = readbackCount;
    timing.lastReadbackMs = lastReadbackMs;
    results.timing = timing;
    note('FRAME_TIMING|frames=' + timing.frames + '|cpuP50ms=' + timing.cpuFrameMsP50.toFixed(3) +
      '|cpuP95ms=' + timing.cpuFrameMsP95.toFixed(3) + '|readbackMs=' + timing.lastReadbackMs.toFixed(3) +
      '|readbacks=' + timing.readbackCount);

    results.frameA = frameA;
    results.frameB = frameB;
    results.rightHalfDelta = rightDelta;
    note('MATERIAL_DIFF|leftAvgA=' + frameA.leftAvg.toFixed(1) +
      '|rightAvgA=' + frameA.rightAvg.toFixed(1) +
      '|rightAvgB=' + frameB.rightAvg.toFixed(1) +
      '|rightDelta=' + rightDelta.toFixed(2));
    note('RENDERED_OUTPUT|nonBlackFraction=' + frameA.nonBlackFraction.toFixed(3) +
      '|maxChannel=' + frameA.maxChannel + '|distinctColors=' + frameA.distinctColors);
  } finally {
    // Deliberately keep the two meshes, their geometry and the dark background
    // in the shared scene: the path-traced and effects views use the SAME scene
    // and camera. Only reset the render target; disposal happens at the end.
    underlying.setRenderTarget(null);
  }

  // ---- PUBLIC PATH TRACING: genuine upstream WebGPUPathTracer operations ----
  const ptStatus = await pathtracing.getPathTracingStatus();
  assert(ptStatus.status !== 'VERIFIED', 'path-tracing status probe never claims VERIFIED');
  let createStatus = null;
  const tracer = await pathtracing.createPathTracer(rendererHandle, {
    quality: 'low',
    onStatus: (s) => { createStatus = s.status; },
  });
  assert(tracer !== null && createStatus !== null,
    'public createPathTracer returned a live tracer bound to the shared renderer');
  assert(tracer.getStatus().status !== 'VERIFIED', 'constructed tracer stays non-VERIFIED');

  const requested = {
    maxSamples: 6, maxBounces: 2, width: 64, height: 64,
    renderScale: 1, renderToCanvas: true, denoiseCadence: 0,
  };
  const applied = tracer.configure(requested);
  assert(applied.applied && typeof applied.applied === 'object' &&
    Array.isArray(applied.rejected),
    'configure() returned an honest applied-vs-rejected report');
  assert(applied.applied.maxSamples === 6 && applied.applied.maxBounces === 2 &&
    applied.applied.width === 64 && applied.applied.renderToCanvas === true &&
    applied.applied.denoiseCadence === 0,
    'all requested finite budgets/cadence were applied to the real upstream tracer');

  assert(tracer.changeCamera(rendererHandle.camera) === true,
    'changeCamera() forwarded to the single upstream tracer');
  assert(tracer.updateScene(scene, rendererHandle.camera) === true,
    'updateScene() rebound scene, environment and lights on the shared tracer');

  // Six genuine progressive samples: one batched call plus four single calls,
  // yielding to the browser between accumulation rounds.
  const executedBatch = tracer.renderSamples(2);
  assert(executedBatch === 2, 'renderSamples(2) executed two real upstream samples');
  for (let i = 0; i < 4; i += 1) {
    tracer.render();
    await nextFrame();
  }

  const info = tracer.inspect();
  assert(Number.isFinite(info.width) && info.width > 0 && Number.isFinite(info.height),
    'inspect() reports a real finite render size');
  const counts = await tracer.getSampleCountsAsync();
  assert(counts && Number.isFinite(counts.min) && counts.min > 0,
    'getSampleCountsAsync() performed a real GPU readback with min > 0');
  assert(counts.max >= counts.min, 'sample-count max is finite and >= min');
  const renderTimeMs = tracer.getRenderTime();
  assert(renderTimeMs === null || Number.isFinite(renderTimeMs),
    'getRenderTime() is finite or honestly null');
  const hdr = tracer.getHDRTexture();
  assert(hdr && hdr.image && hdr.image.width === 64 && hdr.image.height === 64,
    'getHDRTexture() exposes the genuine accumulated 64x64 HDR target');

  const exportUrl = await tracer.exportImage();
  results.pathTracing = {
    status: ptStatus.status,
    createStatus,
    requested,
    applied,
    inspect: info,
    sampleCounts: counts,
    renderTimeMs,
    hdrSize: [hdr.image.width, hdr.image.height],
    exportImage: exportUrl
      ? { ok: true, prefix: String(exportUrl).slice(0, 22), length: String(exportUrl).length }
      : { ok: false, reason: 'canvas.toDataURL() produced no image on the WebGPU canvas; no image fabricated.' },
  };
  note('PATH_TRACING_SAMPLES|min=' + counts.min + '|max=' + counts.max +
    '|avg=' + counts.avg + '|renderTimeMs=' + (renderTimeMs === null ? 'null' : renderTimeMs.toFixed(3)) +
    '|hdr=' + hdr.image.width + 'x' + hdr.image.height);
  note('PATH_TRACING_EXPORT|ok=' + Boolean(exportUrl));

  assert(tracer.pause() === true, 'pause() forwards to the genuine upstream pause hook');
  assert(tracer.resume() === true, 'resume() clears the genuine upstream pause hook');
  tracer.reset();
  assert(tracer.cancel() === true, 'cancel() maps to genuine pause + reset hooks');
  assert(tracer.resume() === true, 'resume() restores accumulation after cancel');
  const ptTelemetry = tracer.getTransferTelemetry();
  assert(ptTelemetry.configureCalls === 1 && ptTelemetry.renderSamplesCalls === 1 &&
    ptTelemetry.renderCalls >= 6 && ptTelemetry.cameraChanges === 1 &&
    ptTelemetry.sceneUpdates === 1 && ptTelemetry.sampleCountReads >= 1,
    'production-call telemetry counts only genuine wrapper operations');
  results.pathTracing.telemetry = ptTelemetry;

  emitPrismMarker('PHYSX_PUBLIC_PATH_TRACING_PASS', {
    backend: deviceResolution.backend,
    requested, applied, inspect: info, sampleCounts: counts, renderTimeMs,
    hdrSize: results.pathTracing.hdrSize,
    telemetry: ptTelemetry,
    honesty: 'Full production call surface executed on the single shared WebGPUPathTracer; status remains EXPERIMENTAL.',
  });

  // ---- EXPLICIT PIPELINE: path trace -> HDR -> OIDN -> (no upscale) ----
  const pipeline = pathtracingPipeline.createPathTracingPipeline({
    tracer,
    renderer: rendererHandle,
    scene,
    camera: rendererHandle.camera,
    useAux: false,
    denoiserQuality: 'fast',
    denoiseCadence: 0,
  });
  await pipeline.init();
  assert(pipeline.ready === true, 'pipeline denoiser initialized on the shared device');
  // denoiser.create() eagerly loads the default LDR model; the HDR variant is
  // selected lazily by the first denoiseTextures({hdr:true}) call. Reading the
  // model BEFORE any explicit denoise therefore proves no implicit per-sample
  // OIDN ran during init/renderSample (denoiseCadence=0).
  assert(pipeline.getModelName() === 'rt_ldr_small',
    'no implicit HDR denoise ran before the explicit request: ' + pipeline.getModelName());

  tracer.reset();
  for (let i = 0; i < 3; i += 1) {
    pipeline.renderSample();
    await nextFrame();
  }
  assert(pipeline.getModelName() === 'rt_ldr_small',
    'interactive samples did not trigger an implicit OIDN pass: ' + pipeline.getModelName());
  const denoised = await pipeline.denoiseNow();
  assert(denoised && denoised.image && denoised.image.width === 64 &&
    denoised.image.height === 64,
    'denoiseNow() produced a full-resolution denoised texture from the real HDR target');
  // Only after a genuine denoiseTextures({hdr:true}) does OIDN swap to the HDR
  // model; this mirrors the passing M31-3 reconstruction fixture's evidence.
  assert(pipeline.getModelName() === 'rt_hdr_small',
    'OIDN fast/no-aux HDR model selected by the real denoise: ' + pipeline.getModelName());

  const pipelineTimings = pipeline.getTimings();
  assert(Number.isFinite(pipelineTimings.initMs) && pipelineTimings.initMs >= 0,
    'pipeline init time measured from a real denoiser init');
  assert(Number.isFinite(pipelineTimings.shaderCompileMs) &&
    Number.isFinite(pipelineTimings.firstFrameMs),
    'first-frame / shader-compile timing recorded separately');
  assert(Number.isFinite(pipelineTimings.steadySampleMs),
    'steady-state sample timing measured after the first frame');
  assert(Number.isFinite(pipelineTimings.denoiseMs) && pipelineTimings.denoiseMs >= 0,
    'OIDN denoise wall time measured');
  assert(pipelineTimings.reconstructionMs === null,
    'no upscaler was attached; reconstruction timing stays null, not fabricated');
  results.pipeline = {
    modelName: pipeline.getModelName(),
    denoisedSize: [denoised.image.width, denoised.image.height],
    timings: pipelineTimings,
  };
  note('PIPELINE_TIMINGS|initMs=' + pipelineTimings.initMs.toFixed(3) +
    '|shaderCompileMs=' + pipelineTimings.shaderCompileMs.toFixed(3) +
    '|firstFrameMs=' + pipelineTimings.firstFrameMs.toFixed(3) +
    '|steadySampleMs=' + pipelineTimings.steadySampleMs.toFixed(3) +
    '|denoiseMs=' + pipelineTimings.denoiseMs.toFixed(3) +
    '|reconstructionMs=null');

  emitPrismMarker('PHYSX_PATH_TRACING_DENOISE_PASS', {
    modelName: pipeline.getModelName(),
    denoisedSize: results.pipeline.denoisedSize,
    timings: pipelineTimings,
    honesty: 'Denoise was explicit (denoiseCadence=0); OIDN consumed the genuine path-traced HDR target. No real-time claim.',
  });
  pipeline.dispose();

  // ---- ATMOSPHERIC / VOLUMETRIC / DECAL EFFECTS + DYNAMIC LIGHT ----
  const capabilities = await effects.getEffectsCapabilities();
  assert(capabilities.atmosphericSky.available === true, 'upstream SkyMesh resolved');
  assert(capabilities.fog.available === true, 'upstream TSL fog nodes resolved');
  assert(capabilities.decals.available === true, 'upstream DecalGeometry resolved');

  const WEBGPU = await import('three/webgpu');
  const TSL = await import('three/tsl');

  const sky = await effects.createSky({
    turbidity: 4, rayleigh: 1.2, mieCoefficient: 0.005,
    elevation: 8, azimuth: 180, showSunDisc: true,
  });
  assert(sky && sky.classification === 'UPSTREAM SKYMESH',
    'real upstream SkyMesh constructed');
  assert(sky.addToScene(scene) === true, 'sky mesh added to the shared scene');
  sky.setSun(12, 160);

  const fog = await effects.createFog({
    model: 'density', density: 0.02, color: 0xbcd2e6,
  });
  assert(fog && fog.classification === 'TSL FOG APPROXIMATION' && fog.node,
    'real TSL density-fog node constructed');
  assert(fog.apply(scene) === true && scene.fogNode === fog.node,
    'TSL fog node assigned to scene.fogNode');

  // A dynamic directional light from three/webgpu plus one animated-transform
  // object. The motion is scripted, NOT a PhysX simulation (stated honestly).
  const sun = new WEBGPU.DirectionalLight(0xffe6c0, 2.5);
  sun.position.set(4, 3, 5);
  scene.add(sun);
  const animated = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), materialHandles[4].material);
  animated.position.set(0, 1.4, 0);
  scene.add(animated);
  scene.updateMatrixWorld(true);

  // Godrays/shafts: construct the genuine upstream node when a viewport depth
  // texture is available. Full shadow/depth post-process compositing is a
  // separate step; if the node cannot be built, the null result is recorded.
  let volumetric;
  try {
    volumetric = await effects.createVolumetricFog({
      density: 0.02, height: 2, color: 0xc9d8e8,
      godrays: (typeof TSL.viewportDepthTexture === 'function')
        ? { depthNode: TSL.viewportDepthTexture(), camera: rendererHandle.camera, light: sun }
        : undefined,
    });
  } catch (error) {
    note('VOLUMETRIC_GODRAYS_ERROR|' + errText(error));
    volumetric = await effects.createVolumetricFog({ density: 0.02, height: 2, color: 0xc9d8e8 });
  }
  assert(volumetric && volumetric.classification === 'TSL VOLUMETRIC APPROXIMATION',
    'real TSL height-fog volumetric approximation constructed');
  assert(volumetric.apply(scene) === true && scene.fogNode === volumetric.fog.node,
    'volumetric height-fog node applied to scene.fogNode (overrides density fog)');

  const decal = await effects.createDecal(left, {
    position: { x: -0.95, y: 0, z: 0.13 },
    rotation: { x: 0, y: 0, z: 0 },
    size: { x: 1.1, y: 1.1, z: 0.6 },
  });
  assert(decal && decal.classification === 'UPSTREAM DECALGEOMETRY',
    'real projected DecalGeometry constructed against a live mesh');
  assert(decal.addToScene(scene) === true, 'decal mesh added to the shared scene');

  const effectsBefore = await renderProbe();
  sun.position.set(-4, 2, 3);
  sun.updateMatrixWorld(true);
  animated.position.set(0.6, 1.1, 0.3);
  animated.updateMatrixWorld(true);
  for (let i = 0; i < 3; i += 1) {
    await nextFrame();
    await renderProbe();
  }
  const effectsAfter = await renderProbe();
  assert(effectsAfter.pixelCount === width * height && effectsAfter.nonBlackFraction > 0.1,
    'effects-composed real frame is non-black after dynamic light and decal');
  const lightDelta = Math.abs(effectsAfter.signature - effectsBefore.signature);
  assert(lightDelta > 0, 'moving the real dynamic light produced a measurable rendered change');
  results.effects = {
    capabilities,
    sky: { classification: sky.classification, sun: [12, 160] },
    fog: { classification: fog.classification, appliedToScene: true },
    volumetric: {
      classification: volumetric.classification,
      godraysNode: Boolean(volumetric.getGodraysNode()),
      note: 'TSL height fog; godrays requires a full shadow/depth post-process composite, not wired here.',
    },
    decal: { classification: decal.classification, projectedAgainst: 'left' },
    dynamicLight: { from: [4, 3, 5], to: [-4, 2, 3], signatureDelta: lightDelta },
    animatedObject: { physicsSimulation: false, note: 'scripted transform; not a PhysX-simulated body' },
    frames: { before: effectsBefore, after: effectsAfter },
    honesty: 'Analytic SkyMesh; TSL fog/height-fog/godrays are decorative approximations, not full atmospheric transport or raymarched participating media.',
  };
  note('EFFECTS_FRAME|nonBlack=' + effectsAfter.nonBlackFraction.toFixed(3) +
    '|signatureDelta=' + lightDelta + '|godraysNode=' + Boolean(volumetric.getGodraysNode()) +
    '|physicsSimulation=false');

  emitPrismMarker('PHYSX_PRISM_ULTRA_FUNCTIONAL_PASS', {
    sky: results.effects.sky,
    fog: results.effects.fog,
    volumetric: results.effects.volumetric,
    decal: results.effects.decal,
    dynamicLight: results.effects.dynamicLight,
    finalFrame: effectsAfter,
    honesty: results.effects.honesty,
  });

  // ---- Tear down only objects this fixture created ----
  decal.dispose();
  volumetric.dispose();
  fog.dispose();
  sky.dispose();
  scene.remove(animated, sun);
  animated.geometry.dispose();
  scene.remove(left, right);
  scene.background = previousBackground;
  target.dispose();
  geometry.dispose();
  tracer.dispose();
  lightHandle.dispose();
  for (const handle of materialHandles) handle.dispose();
  assert(materials.getMaterialTelemetry().materialsDisposed >= materialNames.length,
    'all real PBR materials were disposed exactly once');
  results.materialTelemetry = materials.getMaterialTelemetry();
  rendererHandle.dispose();
}

run()
  .then(() => finish(PASS, null))
  .catch((error) => {
    note('FATAL|' + errText(error));
    finish(FAIL, error);
  });
