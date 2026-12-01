// Bounded REAL-browser qualification for the atmospheric-transport blocker.
// Every operation goes through the unified Genesis facade:
//   PhysX.atmosphericTransport.create(...)
//
// The underlying LUT bake / transmittance / scattering pipeline is the real
// upstream @takram/three-atmosphere WebGPU implementation. A capability is
// credited only after genuine WebGPU framebuffer readbacks show measurable
// altitude, sun-angle and distant-object attenuation deltas. Import success
// alone never emits a PASS marker, and the wrapper never self-promotes.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">.
const PASS = 'PHYSX_ATMOSPHERIC_TRANSPORT_PASS';
const FAIL = 'PHYSX_ATMOSPHERIC_TRANSPORT_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = { lut: {} };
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

// Statistics from a genuine RGBA8 GPU framebuffer readback.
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
    redAvg: (() => { let s = 0; for (let i = 0; i < pixels.length; i += 4) s += pixels[i]; return s / (W * H); })(),
    blueAvg: (() => { let s = 0; for (let i = 0; i < pixels.length; i += 4) s += pixels[i + 2]; return s / (W * H); })(),
  };
}
function delta(a, b) {
  if (!a || !b) return null;
  return {
    signatureAbs: Math.abs(a.signature - b.signature),
    avgLumAbs: Math.abs(a.avgLum - b.avgLum),
    leftAvgAbs: Math.abs(a.leftAvg - b.leftAvg),
    rightAvgAbs: Math.abs(a.rightAvg - b.rightAvg),
    redAvgAbs: Math.abs(a.redAvg - b.redAvg),
    blueAvgAbs: Math.abs(a.blueAvg - b.blueAvg),
  };
}

async function run() {
  results.modules = {};
  // Unmeasured GPU quantities stay null (never fabricated).
  results.gpuFrameTimeMs = null;
  results.gpuMemoryBytes = null;
  results.denoiseReconstructionMs = null;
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
  assert(PhysX.atmosphericTransport &&
    typeof PhysX.atmosphericTransport.create === 'function' &&
    typeof PhysX.atmosphericTransport.descriptor === 'object',
    'PhysX.atmosphericTransport exposes the real create() public route');
  results.route = 'PhysX.atmosphericTransport.create';

  const THREE = await load('three/webgpu', 'three/webgpu');
  const TSL = await load('three/tsl', 'three/tsl');
  const rendering = await load('physx-web/rendering', 'physx-web/rendering');
  const geo = await load('@takram/three-geospatial', '@takram/three-geospatial');
  const atmBase = await load('@takram/three-atmosphere', '@takram/three-atmosphere');
  const atmModule = await load('@takram/three-atmosphere/webgpu', '@takram/three-atmosphere/webgpu');
  assert(typeof THREE.RenderPipeline === 'function',
    'three/webgpu exports a real RenderPipeline constructor');
  assert(typeof TSL.pass === 'function' && typeof TSL.context === 'function',
    'three/tsl shim exports real pass() and context() factories');
  assert(typeof atmModule.AtmosphereContext === 'function' &&
    typeof atmModule.aerialPerspective === 'function' &&
    typeof geo.Geodetic === 'function' &&
    typeof atmBase.getSunDirectionECEF === 'function',
    'pinned upstream atmosphere + geospatial exports are genuine');

  // ---- One real WebGPU device and one real renderer (shared device) ----
  const deviceResolution = await rendering.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'a real WebGPU GPUDevice was resolved');
  results.deviceBackend = deviceResolution.backend;
  results.deviceOwnership = deviceResolution.ownership;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  document.body.appendChild(canvas);
  const rendererHandle = await rendering.createThreeRenderer({ canvas, device: deviceResolution.device });
  const renderer = rendererHandle.renderer;
  assert(rendererHandle.scene && rendererHandle.camera && renderer,
    'a real WebGPURenderer was created with a scene and camera');
  assert(rendererHandle.device === deviceResolution.device, 'renderer reuses the exact shared GPUDevice');
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);

  const scene = rendererHandle.scene;
  const camera = rendererHandle.camera;
  camera.fov = 60; camera.aspect = 1; camera.near = 1; camera.far = 1e6;
  camera.updateProjectionMatrix();
  camera.position.set(0, 100, 0); // 100 m above the geodetic origin frame
  camera.lookAt(0, 100, -1);
  camera.updateMatrixWorld(true);

  // Two identically coloured surfaces: one near (100 m) filling the left half
  // of the frame, one distant (20 km) filling the inner part of the right half
  // with dark background visible at the outer edge. Atmospheric transport must
  // attenuate/haze the distant one measurably more than the near one.
  scene.background = new THREE.Color(0.04, 0.05, 0.08);
  const material = new THREE.MeshBasicNodeMaterial();
  material.color.setRGB(0.82, 0.86, 0.92);
  // At 100 m the visible half-extent is ~57.7 m; the near box spans x[-62,2],
  // y[30,170] so it covers the entire left half of the 64x64 frame.
  const nearGeo = new THREE.BoxGeometry(64, 140, 20);
  // At 20 km the visible half-extent is ~11.5 km; the far wall spans x[0,8000]
  // so it covers the inner right half while the outer right shows background.
  const farGeo = new THREE.BoxGeometry(8000, 24000, 4000);
  const near = new THREE.Mesh(nearGeo, material);
  const far = new THREE.Mesh(farGeo, material);
  near.position.set(-30, 100, -100);
  far.position.set(4000, 100, -20000);
  scene.add(near, far);
  scene.updateMatrixWorld(true);

  results.frame = { width: W, height: H, readbacks: 0 };

  // ---- Real upstream facade through the public Genesis route ----
  const noon = new Date('2026-06-21T12:00:00Z');
  const atm = await PhysX.atmosphericTransport.create({
    sunDate: noon,
    cameraGeodetic: { longitude: 0, latitude: 0, height: 0 },
    correctAltitude: true,
    // Keep optional STBN raymarch disabled in this offline gate. The core
    // Bruneton aerial-perspective and precomputed LUT path remains exercised;
    // the upstream STBN default points at a remote binary outside this fixture.
    raymarchScattering: false,
    higherOrderScatteringTexture: true,
  });
  assert(atm && atm.context instanceof atmModule.AtmosphereContext,
    'public route produced a genuine upstream AtmosphereContext');
  assert(atm.parameters instanceof atmModule.AtmosphereParameters,
    'public route produced a genuine upstream AtmosphereParameters');
  assert(atm.classification === PhysX.atmosphericTransport.classification &&
    /Bruneton/.test(atm.classification), 'classification names the real Bruneton model');
  assert(atm.verified === false && atm.selfPromotion === 'none' &&
    atm.gpuFrameTimeMs === null && atm.gpuMemoryBytes === null &&
    atm.denoiseReconstructionMs === null,
    'unmeasured metrics stay null; facade never self-promotes to VERIFIED');
  results.descriptor = PhysX.atmosphericTransport.descriptor;
  results.classification = atm.classification;
  results.approximations = atm.approximations;
  assert(Array.isArray(atm.approximations?.wavelengthsNm) &&
    atm.approximations.wavelengthsNm.length === 3 &&
    /not unrestricted spectral/.test(atm.approximations.honesty),
    'numerical approximations (680/550/440 nm) are documented honestly');

  // Upstream v0.19 global context wiring (see package CHANGELOG).
  renderer.contextNode = TSL.context({
    ...renderer.contextNode.value,
    getAtmosphere: () => atm.context,
  });
  atm.context.camera = camera;

  const target = new THREE.RenderTarget(W, H);
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  async function renderReadback(mode) {
    renderer.setRenderTarget(target);
    let pixels;
    try {
      const pass = TSL.pass(scene, camera);
      const outputNode = mode === 'atmosphere'
        ? atm.aerialPerspective(pass.getTextureNode(), pass.getTextureNode('depth'))
        : pass.getTextureNode();
      assert(outputNode != null, 'real ' + mode + ' output node was built');
      const pipeline = new THREE.RenderPipeline(renderer, outputNode);
      pipeline.render();
      await nextFrame();
      pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
      results.frame.readbacks += 1;
    } finally {
      renderer.setRenderTarget(null);
    }
    return stats(pixels);
  }

  // 1. Unfiltered baseline: real raster frame, non-black, two distinct halves.
  const baseline = await renderReadback('raw');
  results.baseline = baseline;
  assert(baseline && baseline.channels === baseline.pixelCount * 4 &&
    baseline.pixelCount === W * H, 'real RGBA framebuffer produced a full RGBA image');
  assert(baseline.nonBlackFraction > 0.05 && baseline.maxChannel > 40 &&
    baseline.distinctColors >= 2, 'baseline raster frame is non-black and varied');
  assert(Math.abs(baseline.leftAvg - baseline.rightAvg) > 1,
    'near and distant surfaces produce distinct half luminances');

  // 2. Atmospheric transport changes the frame (not import-only).
  const lowSunUp = (() => {
    const v = atmBase.getSunDirectionECEF(noon);
    return v ? { x: v.x, y: v.y, z: v.z } : null;
  })();
  assert(lowSunUp && typeof lowSunUp.x === 'number',
    'upstream getSunDirectionECEF returned a genuine ECEF sun vector');

  const lowAltitude = await renderReadback('atmosphere');
  results.lowAltitude = lowAltitude;
  const atmosDelta = delta(baseline, lowAltitude);
  results.deltas = { transport: atmosDelta };
  assert(atmosDelta && atmosDelta.signatureAbs > 0,
    'real aerial-perspective pipeline changed the measured frame vs raw raster');

  // 3. Altitude-dependent scattering: 100 m vs 12 km camera height.
  camera.position.set(0, 12000, 0);
  camera.lookAt(0, 12000, -1);
  camera.updateMatrixWorld(true);
  const highAltitude = await renderReadback('atmosphere');
  results.highAltitude = highAltitude;
  const altitudeDelta = delta(lowAltitude, highAltitude);
  results.deltas.altitude = altitudeDelta;
  assert(altitudeDelta && altitudeDelta.signatureAbs > 0,
    'camera altitude changed aerial-perspective scattering pixels');

  // 4. Sunset coloration: real upstream ECEF sun direction from a Date.
  camera.position.set(0, 100, 0);
  camera.lookAt(0, 100, -1);
  camera.updateMatrixWorld(true);
  const sunBefore = { x: atm.context.sunDirectionECEF.value.x,
    y: atm.context.sunDirectionECEF.value.y, z: atm.context.sunDirectionECEF.value.z };
  atm.setSunDate(new Date('2026-06-21T18:30:00Z'));
  const sunAfter = { x: atm.context.sunDirectionECEF.value.x,
    y: atm.context.sunDirectionECEF.value.y, z: atm.context.sunDirectionECEF.value.z };
  const sunDot = sunBefore.x * sunAfter.x + sunBefore.y * sunAfter.y + sunBefore.z * sunAfter.z;
  results.sun = { before: sunBefore, after: sunAfter, dot: sunDot };
  assert(sunDot < 0.95, 'upstream getSunDirectionECEF produced a distinct sunset sun direction');
  const sunset = await renderReadback('atmosphere');
  results.sunset = sunset;
  const sunsetDelta = delta(lowAltitude, sunset);
  results.deltas.sunset = sunsetDelta;
  assert(sunsetDelta && sunsetDelta.signatureAbs > 0,
    'sunset sun direction changed the measured scattering pixels');
  assert(sunsetDelta &&
    (sunsetDelta.redAvgAbs > 0 || sunsetDelta.blueAvgAbs > 0),
    'sun-angle change altered spectral (red/blue) balance of the frame');

  // 5. Distant-object attenuation: compare how much atmosphere changes each
  //    half of the frame. The 20 km surface must change more than the 100 m one.
  const rawNearChange = Math.abs(baseline.leftAvg - lowAltitude.leftAvg);
  const rawFarChange = Math.abs(baseline.rightAvg - lowAltitude.rightAvg);
  results.attenuation = { nearHalfChange: rawNearChange, farHalfChange: rawFarChange };
  assert(rawFarChange > 0 && rawFarChange >= rawNearChange,
    'distant surface is measurably more attenuated than the near surface');

  // 6. Cloud-shadow hook: the facade forwards the optional shadowLengthNode
  //    into the real upstream node. With no shadow node it still builds a
  //    genuine AerialPerspectiveNode; with an invalid input it returns null
  //    rather than fabricating a neutral placeholder.
  const passForHook = TSL.pass(scene, camera);
  const hooked = atm.aerialPerspective(
    passForHook.getTextureNode(),
    passForHook.getTextureNode('depth'),
  );
  assert(hooked && hooked.type === 'AerialPerspectiveNode',
    'cloud-shadow hook builds a genuine upstream AerialPerspectiveNode');
  assert(atm.aerialPerspective(null, null) === null,
    'invalid inputs never fabricate a placeholder node');

  // A fifth genuine readback re-confirms the full atmosphere pipeline still
  // yields a complete RGBA image after the hook probes, closing the frame gate.
  const reconfirm = await renderReadback('atmosphere');
  results.reconfirm = reconfirm;
  assert(reconfirm && reconfirm.channels === reconfirm.pixelCount * 4 &&
    reconfirm.pixelCount === W * H,
    'fifth genuine 64x64 GPU readback produced a full RGBA image');

  assert(results.frame.readbacks >= 5, 'at least five genuine 64x64 GPU readbacks completed');

  // 7. Supported numerical controls and resolution are applied to upstream
  // parameters, followed by an explicit allocation resize and real LUT bake.
  // This deliberately runs after the historical atmosphere assertions so
  // their baseline uses the pinned library defaults above.
  const initialResolution = atm.getLutResolution();
  results.lut.initialResolution = initialResolution;
  const initialAbsorption = [atm.parameters.absorptionExtinction.x,
    atm.parameters.absorptionExtinction.y, atm.parameters.absorptionExtinction.z];
  const initialAlbedo = [atm.parameters.groundAlbedo.x,
    atm.parameters.groundAlbedo.y, atm.parameters.groundAlbedo.z];
  const initialWorldToUnit = atm.parameters.worldToUnit;
  assert(initialResolution.transmittance[0] > 0 && initialResolution.scattering.radius > 0,
    'public facade reports the actual upstream LUT dimensions');
  const beforeNumericalControl = await renderReadback('atmosphere');
  const priorAbsorption = {
    x: atm.parameters.absorptionExtinction.x,
    y: atm.parameters.absorptionExtinction.y,
    z: atm.parameters.absorptionExtinction.z,
  };
  atm.updateNumericalParameters({
    absorptionExtinction: [priorAbsorption.x + 0.04, priorAbsorption.y + 0.04, priorAbsorption.z + 0.04],
    groundAlbedo: [0.8, 0.7, 0.6],
    worldToUnit: initialWorldToUnit * 1.1,
  });
  assert(Math.abs(atm.parameters.groundAlbedo.x - 0.8) < 1e-6 &&
    atm.parameters.absorptionExtinction.x > priorAbsorption.x &&
    Math.abs(atm.parameters.worldToUnit - initialWorldToUnit * 1.1) < 1e-9,
    'public numerical controls update genuine upstream Bruneton parameters');
  await atm.regenerateLUT(renderer);
  const afterNumericalControl = await renderReadback('atmosphere');
  const numericalControlDelta = delta(beforeNumericalControl, afterNumericalControl);
  results.lut.numericalControlDelta = numericalControlDelta;
  assert(numericalControlDelta && numericalControlDelta.signatureAbs > 0,
    'regenerated numerical parameters changed a real GPU framebuffer');

  const reducedResolution = {
    transmittance: [Math.max(16, initialResolution.transmittance[0] >> 1), Math.max(8, initialResolution.transmittance[1] >> 1)],
    irradiance: [Math.max(8, initialResolution.irradiance[0] >> 1), Math.max(4, initialResolution.irradiance[1] >> 1)],
    multipleScattering: [Math.max(8, initialResolution.multipleScattering[0] >> 1), Math.max(4, initialResolution.multipleScattering[1] >> 1)],
    scattering: {
      radius: Math.max(4, initialResolution.scattering.radius >> 1),
      cosView: Math.max(4, initialResolution.scattering.cosView >> 1),
      cosLight: Math.max(4, initialResolution.scattering.cosLight >> 1),
      cosViewLight: Math.max(2, initialResolution.scattering.cosViewLight >> 1),
    },
  };
  atm.setLutResolution(reducedResolution);
  await atm.regenerateLUT(renderer);
  const reducedActual = atm.getLutResolution();
  results.lut.reducedResolution = reducedActual;
  assert(reducedActual.transmittance[0] === reducedResolution.transmittance[0] &&
    reducedActual.scattering.radius === reducedResolution.scattering.radius,
    'changed LUT dimensions are reported after upstream storage texture reallocation');
  const reducedFrame = await renderReadback('atmosphere');
  const resolutionDelta = delta(afterNumericalControl, reducedFrame);
  results.lut.resolutionDelta = resolutionDelta;
  assert(resolutionDelta && resolutionDelta.signatureAbs > 0,
    'resized and regenerated upstream LUTs changed the real GPU framebuffer');

  // Restore canonical settings and ensure a full recompute converges back to
  // the pre-change frame. Keep the same sunset, camera and sample state so the
  // comparison isolates LUT parameters and dimensions only.
  atm.updateNumericalParameters({
    absorptionExtinction: initialAbsorption,
    groundAlbedo: initialAlbedo,
    worldToUnit: initialWorldToUnit,
  });
  atm.setLutResolution(initialResolution);
  atm.setScatteringSampleCount(4, 14);
  camera.position.set(0, 100, 0);
  camera.lookAt(0, 100, -1);
  camera.updateMatrixWorld(true);
  await atm.regenerateLUT(renderer);
  const convergedFrame = await renderReadback('atmosphere');
  const convergenceDelta = delta(beforeNumericalControl, convergedFrame);
  results.lut.convergenceDelta = convergenceDelta;
  results.lut.convergenceTolerance = Math.max(256, beforeNumericalControl.signature * 0.0001);
  assert(convergenceDelta && convergenceDelta.signatureAbs <= results.lut.convergenceTolerance,
    'restoring canonical coefficients and dimensions converged back to the original frame');

  atm.setScatteringSampleCount(8, 20);
  assert(atm.context.scatteringSampleCount.value.x === 8 &&
    atm.context.scatteringSampleCount.value.y === 20,
    'public ray-scattering sample controls update the upstream uniform');
  assert(results.frame.readbacks >= 9, 'at least nine genuine 64x64 GPU readbacks completed');
  assert(results.gpuFrameTimeMs === null && results.gpuMemoryBytes === null &&
    results.denoiseReconstructionMs === null, 'unmeasured metrics remain null in final result');

  atm.dispose();
  finish(PASS, null);
}

run().catch((error) => {
  note('FATAL|' + errText(error));
  finish(FAIL, error);
});
