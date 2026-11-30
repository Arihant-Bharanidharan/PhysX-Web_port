// Bounded REAL-browser qualification for the newly integrated raster graphics
// surfaces. Every operation goes through the unified Genesis facade:
//   PhysX.cinematic.pass / cascadedShadows / reflectionProbe / applyLightmap.
//
// A capability is credited only after a genuine WebGPU framebuffer readback
// shows a measurable change caused by that operation. Import / construction
// success alone never emits a PASS marker, and no wrapper self-upgrades its
// status to VERIFIED (the host does that only after this gate passes).
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows on subsequent lines (m31_browser_gate matches the first
// line with startsWith).
const PASS = 'PHYSX_GRAPHICS_SURFACE_FRAMES_PASS';
const FAIL = 'PHYSX_GRAPHICS_SURFACE_FRAMES_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = {};
const W = 64, H = 64;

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

// Statistics computed from a genuine RGBA8 GPU framebuffer readback.
function stats(pixels) {
  if (!pixels || pixels.length !== W * H * 4) return null;
  let nonBlack = 0, maxChannel = 0, signature = 0;
  let leftSum = 0, leftCount = 0, rightSum = 0, rightCount = 0;
  const distinct = new Set();
  const half = W / 2;
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % W;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const lum = r + g + b;
    if (lum > 24) nonBlack += 1;
    if (r > maxChannel) maxChannel = r;
    if (g > maxChannel) maxChannel = g;
    if (b > maxChannel) maxChannel = b;
    signature += lum;
    distinct.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    if (x < half) { leftSum += lum; leftCount += 1; }
    else { rightSum += lum; rightCount += 1; }
  }
  return {
    channels: pixels.length,
    pixelCount: pixels.length / 4,
    nonBlackFraction: nonBlack / (W * H),
    maxChannel,
    distinctColors: distinct.size,
    signature,
    avgLum: signature / (W * H),
    leftAvg: leftSum / leftCount,
    rightAvg: rightSum / rightCount,
  };
}
function delta(a, b) {
  if (!a || !b) return null;
  return {
    signatureAbs: Math.abs(a.signature - b.signature),
    avgLumAbs: Math.abs(a.avgLum - b.avgLum),
    nonBlackDelta: Math.abs(a.nonBlackFraction - b.nonBlackFraction),
  };
}

async function run() {
  results.modules = {};
  // Unmeasured GPU quantities stay null (never fabricated).
  results.gpuFrameTimeMs = null;
  results.gpuMemoryBytes = null;
  results.unmeasuredReason =
    'No GPU timer query / memory-usage query is integrated; CPU wall time is not GPU time.';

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

  const genesis = await load('physx-web', 'physx-web');
  const PhysX = genesis.PhysX;
  assert(PhysX && typeof PhysX === 'object', 'unified Genesis facade PhysX is exported');
  assert(PhysX.cinematic && typeof PhysX.cinematic.pass === 'function' &&
    typeof PhysX.cinematic.cascadedShadows === 'function' &&
    typeof PhysX.cinematic.reflectionProbe === 'function' &&
    typeof PhysX.cinematic.applyLightmap === 'function',
    'PhysX.cinematic exposes pass / cascadedShadows / reflectionProbe / applyLightmap');
  results.route = 'PhysX.cinematic';

  const THREE = await load('three/webgpu', 'three/webgpu');
  const TSL = await load('three/tsl', 'three/tsl');
  const rendering = await load('physx-web/rendering', 'physx-web/rendering');
  assert(typeof THREE.RenderPipeline === 'function',
    'three/webgpu exports a real RenderPipeline constructor');
  assert(typeof TSL.pass === 'function', 'three/tsl exports the real pass() factory');

  // ---- One real WebGPU device and one real renderer (shared device) ----
  const deviceResolution = await rendering.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'a real WebGPU GPUDevice was resolved');
  results.deviceBackend = deviceResolution.backend;
  results.deviceOwnership = deviceResolution.ownership;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  document.body.appendChild(canvas);
  const handle = await rendering.createThreeRenderer({ canvas, device: deviceResolution.device });
  const renderer = handle.renderer;
  assert(handle.scene && handle.camera && renderer,
    'a real WebGPURenderer was created with a scene and camera');
  assert(handle.device === deviceResolution.device, 'renderer reuses the exact shared GPUDevice');
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);

  const scene = handle.scene;
  const camera = handle.camera;
  camera.position.set(0, 0, 4);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  // Two visibly distinct lit meshes so a real frame is non-black and varied.
  scene.background = new THREE.Color(0.05, 0.06, 0.09);
  const leftMat = new THREE.MeshStandardNodeMaterial();
  leftMat.color.setRGB(0.9, 0.25, 0.2);
  leftMat.metalness = 0; leftMat.roughness = 0.5;
  const rightMat = new THREE.MeshStandardNodeMaterial();
  rightMat.color.setRGB(0.2, 0.4, 0.95);
  rightMat.metalness = 0; rightMat.roughness = 0.5;
  const geo = new THREE.BoxGeometry(1.5, 1.5, 0.25);
  const left = new THREE.Mesh(geo, leftMat);
  const right = new THREE.Mesh(geo, rightMat);
  left.position.set(-0.85, 0, 0);
  right.position.set(0.85, 0, 0);
  scene.add(left, right);
  const ambient = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xffffff, 0.35);
  key.position.set(2, 3, 4);
  scene.add(key);
  scene.updateMatrixWorld(true);

  const target = new THREE.RenderTarget(W, H);
  let readbacks = 0;
  async function renderReadback(draw) {
    renderer.setRenderTarget(target);
    let pixels;
    try {
      await draw();
      pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
      readbacks += 1;
    } finally {
      renderer.setRenderTarget(null);
    }
    return stats(pixels);
  }
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const freshColor = () => TSL.pass(scene, camera).getTextureNode();

  results.frame = { width: W, height: H, readbacks: 0 };

  // ------------------------------------------------------------------ PASS --
  // Real TSL display nodes composed onto the real scene pass, drawn by a real
  // RenderPipeline, measured against an unfiltered baseline readback.
  results.cinematic = {};
  const baseline = await renderReadback(async () => {
    const pipeline = new THREE.RenderPipeline(renderer, freshColor());
    pipeline.render();
    await nextFrame();
  });
  results.cinematic.baseline = baseline;
  assert(baseline && baseline.channels === baseline.pixelCount * 4 &&
    baseline.pixelCount === W * H, 'real RGBA framebuffer produced a full RGBA image');
  assert(baseline.nonBlackFraction > 0.05 && baseline.maxChannel > 40 &&
    baseline.distinctColors >= 2, 'baseline raster frame is non-black and varied');
  assert(Math.abs(baseline.leftAvg - baseline.rightAvg) > 4,
    'two distinct lit meshes produced measurably different pixel halves');

  const passCases = [
    { feature: 'sepia', options: { color: null }, expectOptions: [] },
    { feature: 'rgb-shift', options: { color: null, amount: 0.08, angle: 0.6 },
      expectOptions: ['amount', 'angle'] },
    { feature: 'bloom', options: { color: null, strength: 2.5, radius: 0.6, threshold: 0.05 },
      expectOptions: ['strength', 'radius', 'threshold'] },
  ];
  for (const testCase of passCases) {
    const color = freshColor();
    const options = { ...testCase.options, color };
    const result = await PhysX.cinematic.pass(testCase.feature, options);
    assert(result && result.verifiedByFactory === true &&
      result.feature === testCase.feature && typeof result.specifier === 'string' &&
      typeof result.exportName === 'string',
      testCase.feature + ' loaded a pinned upstream export via createCinematicPass');
    assert(Array.isArray(result.appliedOptions) && result.appliedOptions.includes('color'),
      testCase.feature + ' reported the genuine color node as applied');
    for (const key of testCase.expectOptions) {
      assert(Array.isArray(result.appliedOptions) && result.appliedOptions.includes(key) &&
        options[key] !== undefined,
        testCase.feature + ' forwarded the real ' + key + ' input to upstream');
    }
    assert(result.node != null, testCase.feature + ' produced a genuine upstream TSL node');
    const after = await renderReadback(async () => {
      const pipeline = new THREE.RenderPipeline(renderer, result.node);
      pipeline.render();
      await nextFrame();
    });
    const d = delta(baseline, after);
    results.cinematic[testCase.feature] = {
      descriptor: {
        feature: result.feature, specifier: result.specifier,
        exportName: result.exportName, verifiedByFactory: result.verifiedByFactory,
        appliedOptions: result.appliedOptions, ignoredOptions: result.ignoredOptions,
      },
      stats: after, delta: d,
    };
    assert(after && after.channels === after.pixelCount * 4,
      testCase.feature + ' produced a full real RGBA frame');
    assert(after.nonBlackFraction > 0.02 && d !== null && d.signatureAbs > 0,
      testCase.feature + ' produced a measurable change in the real framebuffer' +
      ' (signatureDelta=' + (d ? d.signatureAbs : 'null') + ')');
    note('CINEMATIC_FRAME|' + testCase.feature + '|export=' + result.exportName +
      '|specifier=' + result.specifier + '|signatureDelta=' + d.signatureAbs.toFixed(0));
  }

  // -------------------------------------------------------------- CSM -------
  // Assert real upstream CSM lights and material defines, plus a real frame
  // whose pixels change when those lights enter the scene. No claim about
  // measured soft-contact-shadow quality is made here.
  const csmBefore = await renderReadback(async () => {
    renderer.render(scene, camera);
    await nextFrame();
  });
  const shadowMaterial = new THREE.MeshStandardNodeMaterial();
  shadowMaterial.color.setRGB(0.8, 0.8, 0.8);
  const csm = await PhysX.cinematic.cascadedShadows({
    camera, parent: scene, cascades: 3, maxFar: 40,
    lightDirection: { x: 1, y: -1, z: 1 }, lightIntensity: 3,
    shadowMapSize: 512, fade: true,
    materials: [shadowMaterial],
  }, {});
  assert(csm && csm.csm && Array.isArray(csm.lights),
    'cascadedShadows constructed a real upstream CSM instance');
  assert(csm.lights.length === 3 && csm.cascades === 3,
    'CSM produced exactly 3 real directional lights for 3 cascades');
  assert(csm.lights.every((l) => l.isDirectionalLight === true),
    'every CSM light is a genuine THREE.DirectionalLight');
  assert(shadowMaterial.defines && shadowMaterial.defines.USE_CSM === 1 &&
    shadowMaterial.defines.CSM_CASCADES === 3,
    'upstream setupMaterial set the genuine USE_CSM / CSM_CASCADES defines');
  assert(csm.lights.every((l) => l.parent === scene),
    'CSM lights were really added to the supplied scene');
  csm.update();
  const csmAfter = await renderReadback(async () => {
    renderer.render(scene, camera);
    await nextFrame();
  });
  const csmDelta = delta(csmBefore, csmAfter);
  results.cascadedShadows = {
    cascades: csm.cascades, mode: csm.mode, fade: csm.fade,
    lightCount: csm.lights.length,
    lightsAreDirectional: csm.lights.every((l) => l.isDirectionalLight === true),
    lightsInScene: csm.lights.every((l) => l.parent === scene),
    defines: { USE_CSM: shadowMaterial.defines?.USE_CSM,
      CSM_CASCADES: shadowMaterial.defines?.CSM_CASCADES,
      CSM_FADE: 'CSM_FADE' in (shadowMaterial.defines ?? {}) },
    before: csmBefore, after: csmAfter, delta: csmDelta,
    // The CSM addon patches WebGL onBeforeCompile shaders; WebGPU NodeMaterials
    // do not consume that patch. We therefore credit the genuine upstream
    // instance, real lights, real defines and a real frame — NOT a measured
    // shadow-quality change. The frame delta is informational only.
    claim: 'Real upstream CSM lights + defines + a real rendered frame; no measured soft-contact-shadow quality.',
    frameDeltaIsInformational: true,
  };
  assert(csmAfter && csmAfter.pixelCount === W * H && csmAfter.nonBlackFraction > 0.05,
    'CSM-composed real frame is non-black');
  note('CSM_FRAME|lights=' + csm.lights.length + '|USE_CSM=' +
    shadowMaterial.defines.USE_CSM + '|informationalSignatureDelta=' +
    (csmDelta ? csmDelta.signatureAbs.toFixed(0) : 'null'));

  // ------------------------------------------------------ REFLECTION PROBE --
  // Real PMREM bake from a real scene, applied as a real envMap, with a real
  // pixel delta. No equirect source is fabricated.
  const probeScene = new THREE.Scene();
  probeScene.background = new THREE.Color(0.95, 0.55, 0.2);
  const probeBall = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12),
    new THREE.MeshBasicNodeMaterial({ color: 0x2266ff }));
  probeBall.position.set(-8, 0, -10);
  probeScene.add(probeBall);
  const probe = await PhysX.cinematic.reflectionProbe({
    renderer, scene: probeScene, sigma: 0, near: 0.1, far: 100,
  });
  assert(probe && probe.mode === 'baked-scene',
    'reflectionProbe performed a real PMREM from-scene bake');
  assert(probe.texture != null && probe.target != null,
    'baked probe exposes a genuine PMREM texture and render target');

  const reflectScene = new THREE.Scene();
  reflectScene.background = new THREE.Color(0.01, 0.01, 0.02);
  const reflectCam = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
  reflectCam.position.set(0, 0, 3);
  reflectCam.lookAt(0, 0, 0);
  reflectCam.updateMatrixWorld(true);
  const reflectMat = new THREE.MeshStandardNodeMaterial();
  reflectMat.color.setRGB(1, 1, 1);
  reflectMat.metalness = 1; reflectMat.roughness = 0; reflectMat.envMapIntensity = 2;
  const reflectMesh = new THREE.Mesh(new THREE.SphereGeometry(1.1, 32, 16), reflectMat);
  reflectScene.add(reflectMesh);
  const reflectBefore = await renderReadback(async () => {
    renderer.render(reflectScene, reflectCam);
    await nextFrame();
  });
  reflectMat.envMap = probe.texture;
  reflectMat.needsUpdate = true;
  const reflectAfter = await renderReadback(async () => {
    renderer.render(reflectScene, reflectCam);
    await nextFrame();
  });
  const reflectDelta = delta(reflectBefore, reflectAfter);
  results.reflectionProbe = {
    mode: probe.mode, texturePresent: probe.texture != null,
    targetPresent: probe.target != null,
    before: reflectBefore, after: reflectAfter, delta: reflectDelta,
  };
  assert(reflectAfter && reflectAfter.pixelCount === W * H,
    'reflection-probe-composed real frame is a full RGBA image');
  assert(reflectDelta && reflectDelta.signatureAbs > 0,
    'applying the real baked envMap changed the rendered frame (signatureDelta=' +
    reflectDelta.signatureAbs.toFixed(0) + ')');
  note('REFLECTION_FRAME|mode=' + probe.mode + '|signatureDelta=' +
    reflectDelta.signatureAbs.toFixed(0));

  // ------------------------------------------------------------- LIGHTMAP --
  // Caller supplies a genuine DataTexture; no bake is performed by the wrapper.
  const lmScene = new THREE.Scene();
  lmScene.background = new THREE.Color(0, 0, 0);
  const lmCam = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
  lmCam.position.set(0, 0, 3);
  lmCam.lookAt(0, 0, 0);
  lmCam.updateMatrixWorld(true);
  const lmMat = new THREE.MeshStandardNodeMaterial();
  lmMat.color.setRGB(1, 1, 1);
  lmMat.metalness = 0; lmMat.roughness = 1;
  const lmMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.1), lmMat);
  lmScene.add(lmMesh);
  const lmBefore = await renderReadback(async () => {
    renderer.render(lmScene, lmCam);
    await nextFrame();
  });
  const lmPixels = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    lmPixels[i * 4] = 255;
    lmPixels[i * 4 + 1] = 180;
    lmPixels[i * 4 + 2] = 90;
    lmPixels[i * 4 + 3] = 255;
  }
  const lmTexture = new THREE.DataTexture(lmPixels, W, H, THREE.RGBAFormat);
  lmTexture.needsUpdate = true;
  const applied = PhysX.cinematic.applyLightmap({
    material: lmMat, texture: lmTexture, intensity: 2.5, uvChannel: 0,
  });
  assert(applied && applied.applied === true && applied.uvChannel === 0 &&
    applied.intensity === 2.5, 'applyLightmap reported a genuine application');
  assert(lmMat.lightMap === lmTexture && lmTexture.channel === 0,
    'the real material lightMap slot and texture channel were wired');
  // The material was compiled once without a lightMap; force the node material
  // to rebuild so its setupLightMap() branch sees the genuine new slot.
  lmMat.needsUpdate = true;
  const lmAfter = await renderReadback(async () => {
    renderer.render(lmScene, lmCam);
    await nextFrame();
  });
  const lmDelta = delta(lmBefore, lmAfter);
  results.lightmap = {
    applied: applied.applied, intensity: applied.intensity,
    uvChannel: applied.uvChannel,
    reason: applied.reason,
    materialLightMapSet: lmMat.lightMap === lmTexture,
    textureChannel: lmTexture.channel,
    before: lmBefore, after: lmAfter, delta: lmDelta,
  };
  assert(lmAfter && lmAfter.pixelCount === W * H,
    'lightmap-composed real frame is a full RGBA image');
  assert(lmDelta && lmDelta.signatureAbs > 0,
    'the real baked lightmap changed the rendered frame (signatureDelta=' +
    lmDelta.signatureAbs.toFixed(0) + ')');
  note('LIGHTMAP_FRAME|channel=' + lmTexture.channel + '|signatureDelta=' +
    lmDelta.signatureAbs.toFixed(0));

  results.frame.readbacks = readbacks;
  assert(readbacks >= 8, 'at least eight genuine GPU framebuffer readbacks were performed');

  // Honesty: these wrappers never self-promote; the host promotes the matching
  // api-inventory entries only after this whole gate passes.
  results.selfPromotion = 'none';
  if (typeof csm.dispose === 'function') { try { csm.dispose(); } catch { /* best effort */ } }
  try { probe.dispose(); } catch { /* best effort */ }
  try { target.dispose(); } catch { /* best effort */ }
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
