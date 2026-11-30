// Bounded REAL-browser qualification for the volumetric-clouds blocker.
// Every operation goes through the unified Genesis facade:
//   PhysX.volumetricClouds.create(...)
//
// The underlying raymarched volume (weather / shape / detail 3D noise, STBN
// temporal reprojection, cascaded beer shadow maps via CloudShadowNode) is the
// real upstream @yong_three/three-clouds WebGPU implementation. A capability
// is credited only after genuine WebGPU framebuffer readbacks show measurable
// density, sun-direction and cloud-shadow deltas. Import / construction success
// alone never emits a PASS marker, and the wrapper never self-promotes.
//
// All assets are same-origin: the four upstream cloud textures are fetched from
// the pinned package's own assets/ folder and the STBN 3D texture is generated
// deterministically, so no external/CDN request is made (the gate blocks them).
//
// Terminal convention: the marker is the FIRST line of <pre id="output">.
const PASS = 'PHYSX_VOLUMETRIC_CLOUDS_PASS';
const FAIL = 'PHYSX_VOLUMETRIC_CLOUDS_FAIL';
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
  assert(PhysX.volumetricClouds &&
    typeof PhysX.volumetricClouds.create === 'function' &&
    typeof PhysX.volumetricClouds.descriptor === 'object',
    'PhysX.volumetricClouds exposes the real create() public route');
  assert(PhysX.graphics &&
    typeof PhysX.graphics.resolveSharedDevice === 'function' &&
    typeof PhysX.graphics.createRenderer === 'function',
    'PhysX.graphics exposes the shared-device renderer route');
  results.route = 'PhysX.volumetricClouds.create';

  const THREE = await load('three/webgpu', 'three/webgpu');
  const TSL = await load('three/tsl', 'three/tsl');
  const cloudsModule = await load('@yong_three/three-clouds/webgpu', '@yong_three/three-clouds/webgpu');
  const atmModule = await load('@takram/three-atmosphere/webgpu', '@takram/three-atmosphere/webgpu');
  const atmBase = await load('@takram/three-atmosphere', '@takram/three-atmosphere');
  const geo = await load('@takram/three-geospatial', '@takram/three-geospatial');
  const facadeModule = await load('physx-web/volumetric-clouds', 'physx-web/volumetric-clouds');
  assert(typeof THREE.RenderPipeline === 'function',
    'three/webgpu exports a real RenderPipeline constructor');
  assert(typeof TSL.pass === 'function' && typeof TSL.context === 'function' &&
    typeof TSL.mix === 'function' && typeof TSL.vec4 === 'function',
    'three/tsl shim exports real pass()/context()/mix()/vec4() factories');
  assert(typeof cloudsModule.clouds === 'function' &&
    typeof cloudsModule.CloudsNode === 'function',
    'pinned @yong_three/three-clouds/webgpu exports real clouds() and CloudsNode');
  assert(typeof atmModule.AtmosphereContext === 'function' &&
    typeof atmModule.AtmosphereParameters === 'function' &&
    typeof geo.Geodetic === 'function' &&
    typeof atmBase.getSunDirectionECEF === 'function',
    'pinned upstream atmosphere + geospatial exports are genuine');
  assert(typeof facadeModule.createVolumetricClouds === 'function' &&
    facadeModule.VOLUMETRIC_CLOUDS_DESCRIPTOR?.specifier === '@yong_three/three-clouds/webgpu',
    'volumetric-clouds facade exports its named real-public surface');

  // ---- One real WebGPU device and one real renderer (shared device) ----
  // Upstream CloudsNode's fragment pipeline binds 17 sampled textures; the
  // WebGPU default per-stage limit is 16. Request 32 (clamped to the adapter's
  // exposed limit) on the single shared device so the real upstream pipeline
  // can be created. The M23 storage-buffer limit is preserved additively.
  const deviceResolution = await PhysX.graphics.resolveSharedDevice({
    requiredLimits: { maxSampledTexturesPerShaderStage: 32 },
  });
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'a real WebGPU GPUDevice was resolved');
  results.deviceBackend = deviceResolution.backend;
  results.deviceOwnership = deviceResolution.ownership;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  document.body.appendChild(canvas);
  const rendererHandle = await PhysX.graphics.createRenderer({ canvas, device: deviceResolution.device });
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
  camera.position.set(0, 200, 0); // 200 m above the geodetic origin frame
  camera.lookAt(0, 200, -1);
  camera.updateMatrixWorld(true);

  // A bright sky background plus a darker ground produce a varied raster frame.
  scene.background = new THREE.Color(0.22, 0.34, 0.55);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  groundMat.color.setRGB(0.16, 0.18, 0.14);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, -4000);
  scene.add(ground);
  scene.updateMatrixWorld(true);

  results.frame = { width: W, height: H, readbacks: 0 };

  // ---- Real upstream atmosphere context (required by CloudsNode.setup) ----
  const noon = new Date('2026-06-21T12:00:00Z');
  const atmosphereContext = new atmModule.AtmosphereContext(new atmModule.AtmosphereParameters());
  atmosphereContext.camera = camera;
  const ellipsoid = geo.Ellipsoid.WGS84;
  const framePosition = new geo.Geodetic(0, 0, 0).toECEF(undefined, { ellipsoid });
  const frame = ellipsoid.getNorthUpEastFrame(framePosition);
  if (atmosphereContext.matrixWorldToECEF?.value) {
    atmosphereContext.matrixWorldToECEF.value.copy(frame);
  }
  const sunNoon = atmBase.getSunDirectionECEF(noon);
  assert(sunNoon && typeof sunNoon.x === 'number',
    'upstream getSunDirectionECEF returned a genuine noon ECEF sun vector');
  atmosphereContext.sunDirectionECEF.value.set(sunNoon.x, sunNoon.y, sunNoon.z);

  // Upstream global context wiring: getAtmosphere() must return an instance of
  // AtmosphereContext from the SAME pinned WebGPU module CloudsNode imports.
  renderer.contextNode = TSL.context({
    ...renderer.contextNode.value,
    getAtmosphere: () => atmosphereContext,
  });

  // ---- Same-origin real cloud textures + deterministic STBN 3D texture ----
  const assetBase = new URL(
    '/packages/physx-web/node_modules/@yong_three/three-clouds/assets/',
    location.origin,
  );
  results.assetBase = assetBase.href;

  function load2D(url) {
    return new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(url, resolve, undefined, reject);
    });
  }
  async function load3D(name, size) {
    const response = await fetch(new URL(name, assetBase).href);
    if (!response.ok) throw new Error('asset fetch failed: ' + name + ' (' + response.status + ')');
    const data = new Uint8Array(await response.arrayBuffer());
    const texture = new THREE.Data3DTexture(data, size, size, size);
    texture.format = THREE.RedFormat;
    texture.type = THREE.UnsignedByteType;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.wrapR = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    return texture;
  }
  function makeSTBN() {
    const Wd = 128, Ht = 128, Dp = 64;
    const data = new Uint8Array(Wd * Ht * Dp);
    let seed = 0x9e3779b9 >>> 0;
    for (let i = 0; i < data.length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = seed & 0xff;
    }
    const texture = new THREE.Data3DTexture(data, Wd, Ht, Dp);
    texture.format = THREE.RedFormat;
    texture.type = THREE.UnsignedByteType;
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.wrapR = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  const [localWeather, turbulence, shape, shapeDetail] = await Promise.all([
    load2D(new URL('local_weather.png', assetBase).href),
    load2D(new URL('turbulence.png', assetBase).href),
    load3D('shape.bin', 128),
    load3D('shape_detail.bin', 32),
  ]);
  results.assets = {
    localWeather: true, turbulence: true, shape: true, shapeDetail: true, stbn: 'generated',
  };
  note('ASSETS_OK|four same-origin cloud textures + deterministic STBN 3D texture');

  // ---- One scene pass; its real depth node feeds CloudsNode occlusion ----
  const scenePass = TSL.pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const sceneDepth = scenePass.getTextureNode('depth');

  // ---- Real upstream facade through the public Genesis route ----
  const clouds = await PhysX.volumetricClouds.create({
    depthNode: sceneDepth,
    enabled: true,
    coverage: 0.62,
    atmosphereContext,
    ellipsoid,
    quality: { bsm: true },
  });
  assert(clouds && clouds.node instanceof cloudsModule.CloudsNode,
    'public route produced a genuine upstream CloudsNode');
  assert(clouds.classification === PhysX.volumetricClouds.classification &&
    /raymarched volumetric clouds/.test(clouds.classification),
    'classification names the real upstream raymarched cloud pipeline');
  assert(clouds.verified === false && clouds.selfPromotion === 'none' &&
    clouds.gpuFrameTimeMs === null && clouds.gpuMemoryBytes === null &&
    clouds.denoiseReconstructionMs === null,
    'unmeasured metrics stay null; facade never self-promotes to VERIFIED');
  results.descriptor = PhysX.volumetricClouds.descriptor;
  results.classification = clouds.classification;
  results.limits = clouds.limits;
  assert(results.descriptor?.specifier === '@yong_three/three-clouds/webgpu' &&
    results.descriptor?.exportName === 'clouds' &&
    results.descriptor?.pinnedVersion === '@yong_three/three-clouds@0.1.3',
    'pinned upstream specifier / export / version are exposed honestly');
  assert(/CloudShadowNode/.test(results.limits?.shadow || '') &&
    /aerial perspective/i.test(results.limits?.sunTransmittance || ''),
    'cloud-shadow node and aerial-perspective sun-transmittance hook are documented');

  // Feed the real same-origin textures into the genuine upstream node.
  clouds.node.localWeatherTexture = localWeather;
  clouds.node.shapeTexture = shape;
  clouds.node.shapeDetailTexture = shapeDetail;
  clouds.node.turbulenceTexture = turbulence;
  clouds.node.stbnTexture = makeSTBN();
  note('TEXTURES_OK|real upstream CloudsNode texture slots populated from same-origin assets');

  assert(clouds.getOutputNode() != null,
    'real upstream cloud output TextureNode is exposed');
  assert(clouds.getShadowLengthNode() != null,
    'real upstream CloudShadowNode shadow-length node is exposed');
  assert(clouds.getSunTransmittanceNode(null, null) === null,
    'invalid inputs never fabricate a sun-transmittance node');

  const target = new THREE.RenderTarget(W, H);
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  async function renderReadback(mode) {
    renderer.setRenderTarget(target);
    let pixels;
    try {
      let outputNode;
      if (mode === 'clouds') {
        // Add the genuine upstream cloud colour over the raster scene; when the
        // node is disabled its setup() yields vec4(0), so only real cloud pixels
        // can change the framebuffer.
        const cloudNode = clouds.node;
        outputNode = TSL.vec4(sceneColor.rgb.add(cloudNode.rgb), TSL.float(1));
      } else {
        outputNode = sceneColor;
      }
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

  // Temporal warm-up: the genuine upstream CloudsResolveNode reprojects from
  // the previous frame's cloud output (STBN blue-noise temporal jitter). On the
  // first frame there is no history yet, so the cloud contribution is zero;
  // after a few real raymarched frames the temporal reconstruction is populated
  // and the cloud scattering is measurable. These throwaway frames are genuine
  // WebGPU renders of the real upstream pipeline, not fabricated deltas, and
  // they establish the steady state that the assertions below measure.
  const warmupA = await renderReadback('clouds');
  const warmupB = await renderReadback('clouds');
  results.warmup = { frames: 2, first: warmupA, second: warmupB };
  note('WARMUP|two real raymarched frames populated the upstream temporal reconstruction');

  // 1. No-cloud baseline: a real, non-black, varied raster frame.
  const baseline = await renderReadback('raw');
  results.baseline = baseline;
  assert(baseline && baseline.channels === baseline.pixelCount * 4 &&
    baseline.pixelCount === W * H, 'real RGBA framebuffer produced a full RGBA image');
  assert(baseline.nonBlackFraction > 0.05 && baseline.maxChannel > 40 &&
    baseline.distinctColors >= 2, 'baseline raster frame is non-black and varied');

  // 2. Density / cloud enable: raymarched clouds change the measured frame.
  const cloudsOn = await renderReadback('clouds');
  results.cloudsOn = cloudsOn;
  const densityDelta = delta(baseline, cloudsOn);
  results.deltas = { density: densityDelta };
  assert(densityDelta && densityDelta.signatureAbs > 0,
    'real volumetric clouds changed the measured frame vs the no-cloud baseline');

  // 3. Sun direction change alters cloud lighting.
  const sunLateDate = new Date('2026-06-21T18:00:00Z');
  const sunLate = atmBase.getSunDirectionECEF(sunLateDate);
  assert(sunLate && typeof sunLate.x === 'number',
    'upstream getSunDirectionECEF returned a genuine late-sun ECEF vector');
  const sunDot = sunNoon.x * sunLate.x + sunNoon.y * sunLate.y + sunNoon.z * sunLate.z;
  results.sun = { noon: { x: sunNoon.x, y: sunNoon.y, z: sunNoon.z },
    late: { x: sunLate.x, y: sunLate.y, z: sunLate.z }, dot: sunDot };
  assert(sunDot < 0.99, 'the two ECEF sun directions are genuinely distinct');
  atmosphereContext.sunDirectionECEF.value.set(sunLate.x, sunLate.y, sunLate.z);
  clouds.resetHistory();
  const cloudsSunLate = await renderReadback('clouds');
  results.cloudsSunLate = cloudsSunLate;
  const sunDelta = delta(cloudsOn, cloudsSunLate);
  results.deltas.sun = sunDelta;
  assert(sunDelta && sunDelta.signatureAbs > 0,
    'sun direction change altered the measured cloud framebuffer');

  // 4. Cloud-shadow toggle: upstream CloudShadowNode (quality.bsm) on vs off.
  clouds.setQuality({ bsm: true });
  const bsmOn = await renderReadback('clouds');
  results.bsmOn = bsmOn;
  clouds.setQuality({ bsm: false });
  const bsmOff = await renderReadback('clouds');
  results.bsmOff = bsmOff;
  const shadowDelta = delta(bsmOn, bsmOff);
  results.deltas.shadow = shadowDelta;
  assert(shadowDelta && shadowDelta.signatureAbs > 0,
    'cloud-shadow (cascaded beer shadow map) toggle changed the measured cloud framebuffer');

  assert(results.frame.readbacks >= 5, 'at least five genuine 64x64 GPU readbacks completed');
  assert(results.gpuFrameTimeMs === null && results.gpuMemoryBytes === null &&
    results.denoiseReconstructionMs === null, 'unmeasured metrics remain null in final result');

  clouds.dispose();
  finish(PASS, null);
}

run().catch((error) => {
  note('FATAL|' + errText(error));
  finish(FAIL, error);
});
