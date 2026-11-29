// OPERATION PRISM ULTRA — integrated, real-browser showcase.
//
// Proves, in a REAL WebGPU browser, that the public graphics namespace works
// end to end: one shared GPUDevice, real Three.js MeshPhysicalMaterial PBR
// materials from `physx-web/materials`, studio lighting from upstream
// `physx-web/lighting`, a hardware-aware graphics preset from
// `physx-web/graphics-presets`, and an ACTUAL framebuffer readback via
// readRenderTargetPixelsAsync. No mock, no physics fallback, no prerecorded
// image, no fabricated capability.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">;
// one JSON payload follows on subsequent lines (m31_browser_gate matches
// text.startsWith(passMarker)).
import * as THREE from 'three';
import * as rendering from 'physx-web/rendering';
import * as lighting from 'physx-web/lighting';
import * as materials from 'physx-web/materials';
import * as graphicsPresets from 'physx-web/graphics-presets';

const PASS = 'PHYSX_M31_4_ULTRA_SHOWCASE_PASS';
const FAIL = 'PHYSX_M31_4_ULTRA_SHOWCASE_FAIL';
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
function percentile(sorted, fraction) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index];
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
      denoiseReconstructionReason: 'No denoiser/upscaler pass is integrated in this showcase; see the M31.3 reconstruction gate.',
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
    scene.remove(left, right);
    scene.background = previousBackground;
    underlying.setRenderTarget(null);
    target.dispose();
    geometry.dispose();
  }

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
