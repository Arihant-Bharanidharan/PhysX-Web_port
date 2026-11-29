// Deterministic M31.1 rendering-integration fixture.
// Emits a leading marker line followed by one JSON object into <pre id="output">.
// All assertions run against real modules in a real browser; no mocks, no physics fallback.
import * as THREE from 'three';
import * as rendering from 'physx-web/rendering';
import * as bvh from 'physx-web/bvh';
import * as pathtracing from 'physx-web/pathtracing';
import * as assets from 'physx-web/assets';
import * as lighting from 'physx-web/lighting';
import * as animation from 'physx-web/animation';

const PASS = 'PHYSX_M31_1_RENDERING_INTEGRATION_PASS';
const FAIL = 'PHYSX_M31_1_RENDERING_INTEGRATION_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = {};

function note(line) {
  lines.push(String(line));
}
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
  const payload = {
    status,
    results,
    checks: lines,
    fatal: error ? errText(error) : null,
  };
  // The gate matches with text.startsWith(passMarker), so the marker MUST be
  // the first line of textContent. The JSON payload follows on subsequent lines.
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}

window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

// Build a tiny deterministic GLB (one triangle, 36-byte BIN) using DataView.
function makeGlbBytes() {
  const vertexFloats = [-2, 0, -2, 2, 0, -2, 0, 0, 2];
  const bin = new Uint8Array(36);
  const binView = new DataView(bin.buffer);
  vertexFloats.forEach((value, i) => binView.setFloat32(i * 4, value, true));
  const gltf = {
    asset: { version: '2.0', generator: 'm31-1-deterministic-fixture' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength, target: 34962 }],
    accessors: [{ bufferView: 0, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3',
      min: [-2, 0, -2], max: [2, 0, 2] }],
  };
  let json = new TextEncoder().encode(JSON.stringify(gltf));
  const pad = (n) => (4 - (n % 4)) % 4;
  const jsonPad = pad(json.byteLength);
  if (jsonPad) {
    const padded = new Uint8Array(json.byteLength + jsonPad);
    padded.set(json);
    // GLB JSON-chunk padding must be ASCII space (0x20). Zero bytes are not
    // JSON whitespace and make GLTFLoader's JSON.parse reject the chunk.
    padded.fill(0x20, json.byteLength);
    json = padded;
  }
  const binPad = pad(bin.byteLength);
  const total = 12 + 8 + json.byteLength + 8 + bin.byteLength + binPad;
  const glb = new Uint8Array(total);
  const view = new DataView(glb.buffer);
  let offset = 0;
  view.setUint32(offset, 0x46546c67, true); offset += 4; // 'glTF'
  view.setUint32(offset, 2, true); offset += 4;
  view.setUint32(offset, total, true); offset += 4;
  view.setUint32(offset, json.byteLength, true); offset += 4;
  view.setUint32(offset, 0x4e4f534a, true); offset += 4; // 'JSON'
  glb.set(json, offset); offset += json.byteLength;
  view.setUint32(offset, bin.byteLength + binPad, true); offset += 4;
  view.setUint32(offset, 0x004e4942, true); offset += 4; // 'BIN\0'
  glb.set(bin, offset);
  return glb;
}

// Render the real WebGPU renderer into an offscreen target and read the pixels
// back. No stub, mock or fabricated image: the numbers below come from an
// actual GPU framebuffer produced by rendererHandle.render().
async function captureRenderedPixels(rendererHandle, THREE) {
  const scene = rendererHandle.scene;
  const camera = rendererHandle.camera;
  const underlying = rendererHandle.renderer;
  const previousBackground = scene.background;
  const added = [];
  // Two large, distinctly colored quads facing the camera. They fill well over
  // a quarter of the frame so a real, non-black/varied framebuffer is provable
  // without relying on a bright background.
  const geometry = new THREE.BoxGeometry(2.8, 2.8, 0.3);
  try {
    scene.background = new THREE.Color(0x0a0e1a);
    [0xff4422, 0x2277ff].forEach((color, i) => {
      const material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
      const object = new THREE.Mesh(geometry, material);
      object.position.set(i === 0 ? -0.9 : 0.9, 0, 0);
      scene.add(object);
      added.push({ object, material });
    });
    camera.position.set(0, 0, 4);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    const width = 64;
    const height = 64;
    const target = new THREE.RenderTarget(width, height);
    let pixels;
    try {
      underlying.setRenderTarget(target);
      rendererHandle.render();
      pixels = await underlying.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    } finally {
      underlying.setRenderTarget(null);
      target.dispose();
    }
    let nonBlack = 0;
    let maxChannel = 0;
    const distinct = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      if (r + g + b > 32) nonBlack += 1;
      if (r > maxChannel) maxChannel = r;
      if (g > maxChannel) maxChannel = g;
      if (b > maxChannel) maxChannel = b;
      distinct.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
    return {
      width, height,
      channels: pixels.length,
      pixelCount: pixels.length / 4,
      nonBlackFraction: nonBlack / (width * height),
      maxChannel,
      distinctColors: distinct.size,
    };
  } finally {
    for (const entry of added) {
      scene.remove(entry.object);
      entry.material.dispose();
    }
    geometry.dispose();
    scene.background = previousBackground;
  }
}

async function run() {
  // ---- Rendering: one shared WebGPU device, one WebGPURenderer ----
  const deviceResolution = await rendering.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object', 'WebGPU device resolved');
  assert(typeof deviceResolution.backend === 'string' && deviceResolution.backend.length > 0, 'backend reported');
  note('RENDER_BACKEND|' + deviceResolution.backend + '|ownership=' + deviceResolution.ownership);
  results.deviceBackend = deviceResolution.backend;
  results.deviceOwnership = deviceResolution.ownership;

  const fakeDevice = { lost: new Promise(() => {}) };
  let secondDeviceError = null;
  try { await rendering.resolveSharedDevice({ device: fakeDevice }); }
  catch (error) { secondDeviceError = error; }
  assert(codeOf(secondDeviceError) === 'SECOND_DEVICE_REJECTED', 'second device rejected (SECOND_DEVICE_REJECTED)');

  const canvas = document.createElement('canvas');
  const rendererHandle = await rendering.createThreeRenderer({ canvas, device: deviceResolution.device });
  assert(rendererHandle && rendererHandle.scene && rendererHandle.camera && rendererHandle.renderer,
    'WebGPURenderer created with scene and camera');
  assert(rendererHandle.device === deviceResolution.device, 'renderer reuses the exact shared GPUDevice');
  assert(typeof rendererHandle.importPath === 'string' && rendererHandle.importPath.length > 0,
    'real three import path reported: ' + rendererHandle.importPath);
  results.threeImportPath = rendererHandle.importPath;
  let secondRendererError = null;
  try {
    await rendering.createThreeRenderer({ canvas: document.createElement('canvas'), device: deviceResolution.device });
  } catch (error) { secondRendererError = error; }
  assert(codeOf(secondRendererError) === 'SECOND_RENDERER_REJECTED', 'second renderer rejected (SECOND_RENDERER_REJECTED)');

  rendererHandle.setSize(320, 200);
  rendererHandle.setPixelRatio(1);
  rendererHandle.render();
  const beforeTransform = rendererHandle.getTransferTelemetry();
  assert(beforeTransform.transformUploads === 0 && beforeTransform.transformBytesUploaded === 0,
    'no transform uploads before syncBodyTransform');
  const matrix = new Float32Array(new THREE.Matrix4().makeTranslation(1, 2, 3).elements);
  rendererHandle.syncBodyTransform(7, matrix);
  const renderTelemetry = rendererHandle.getTransferTelemetry();
  assert(renderTelemetry.transformUploads === 1, 'syncBodyTransform counted exactly one logical upload');
  assert(renderTelemetry.transformBytesUploaded === 64, '16 float32 matrix bytes accounted (64)');
  assert(renderTelemetry.renderCalls >= 1 && renderTelemetry.resizeCalls === 1 && renderTelemetry.pixelRatioCalls === 1,
    'render/resize/pixel-ratio calls counted');
  assert(Array.isArray(rendererHandle.getZeroCopyPaths()) && rendererHandle.getZeroCopyPaths().length === 0,
    'zero-copy path list explicitly empty (no direct GPU buffer proven)');
  note('RENDER_ACCOUNTING|deviceShared=true|jsTransformUploads=' + renderTelemetry.transformUploads +
    '|transformBytes=' + renderTelemetry.transformBytesUploaded + '|zeroCopyPaths=0' +
    '|gpuReadbacks=0|gpuUploads=0');
  results.renderTelemetry = renderTelemetry;

  // ---- Real rendered output (direct renderer path) ----
  const directFrame = await captureRenderedPixels(rendererHandle, THREE);
  assert(directFrame.channels === directFrame.pixelCount * 4 && directFrame.pixelCount === 64 * 64,
    'direct WebGPU render produced a full RGBA framebuffer');
  assert(directFrame.nonBlackFraction > 0.25 && directFrame.maxChannel > 80 && directFrame.distinctColors >= 2,
    'direct WebGPU render produced non-black, varied output');
  note('RENDERED_OUTPUT|path=direct|nonBlackFraction=' + directFrame.nonBlackFraction.toFixed(3) +
    '|maxChannel=' + directFrame.maxChannel + '|distinctColors=' + directFrame.distinctColors);
  results.directRenderedOutput = directFrame;

  // ---- Visual BVH over a real three-mesh-bvh structure ----
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-2, 0, -2, 2, 0, -2, 0, 0, 2], 3));
  geometry.setIndex([0, 1, 2]);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  const visualBvh = await bvh.buildVisualBVH(mesh);
  assert(visualBvh && typeof visualBvh.raycast === 'function', 'visual BVH built from real mesh');
  const ray = { origin: [0, 5, 0], direction: [0, -1, 0] };
  // The single test triangle is wound with its normal pointing down (-Y), so a
  // downward ray approaches its back face. three-mesh-bvh front-side culls
  // that by default; use THREE.DoubleSide to probe both faces explicitly.
  const hits = visualBvh.raycast(ray, THREE.DoubleSide);
  assert(Array.isArray(hits) && hits.length > 0 && Number.isFinite(hits[0].distance), 'BVH raycast returned a real hit');
  const misses = visualBvh.raycast({ origin: [10, 5, 10], direction: [0, -1, 0] });
  assert(Array.isArray(misses) && misses.length === 0, 'BVH raycast miss returned empty array');
  visualBvh.refit();
  const envelope = visualBvh.serialize();
  assert(envelope && envelope.format === 'm31-1-visual-bvh' && envelope.version === 1 && envelope.payload != null,
    'BVH serialized into versioned envelope');
  visualBvh.deserialize(envelope);
  const hitsAfterRoundTrip = visualBvh.raycast(ray, THREE.DoubleSide);
  assert(Array.isArray(hitsAfterRoundTrip) && hitsAfterRoundTrip.length > 0, 'BVH still raycasts after serialize/deserialize');
  const bvhStats = visualBvh.getStats();
  assert(bvhStats.generatedBy === 'three-mesh-bvh' && bvhStats.advisoryOnly === true,
    'BVH stats identify three-mesh-bvh and advisoryOnly=true');
  const bvhTelemetry = visualBvh.getQueryTelemetry();
  assert(bvhTelemetry.raycastCalls >= 3 && bvhTelemetry.refitCalls === 1 && bvhTelemetry.serializeCalls === 1 &&
    bvhTelemetry.deserializeCalls === 1, 'BVH query telemetry counted operations');
  note('BVH_STATS|triangles=' + bvhStats.triangles + '|nodes=' + bvhStats.nodes + '|depth=' + bvhStats.depth +
    '|generatedBy=' + bvhStats.generatedBy + '|advisoryOnly=' + bvhStats.advisoryOnly);
  results.bvhStats = bvhStats;
  results.bvhTelemetry = bvhTelemetry;

  // ---- Path tracing: honest BLOCKED / EXPERIMENTAL, never VERIFIED ----
  const ptStatus = await pathtracing.getPathTracingStatus();
  assert(ptStatus && typeof ptStatus.status === 'string' && Array.isArray(ptStatus.blockers) && Array.isArray(ptStatus.reasons),
    'path-tracing status shape returned');
  assert(ptStatus.status !== 'VERIFIED', 'path tracing never claims VERIFIED (import-only probe)');
  let ptReportedStatus = null;
  let tracer = null;
  try {
    tracer = await pathtracing.createPathTracer(rendererHandle, {
      quality: 'low',
      onStatus: (status) => { ptReportedStatus = status; },
    });
  } catch (error) {
    note('PATH_TRACING_CREATE_ERROR|' + errText(error));
  }
  if (tracer) {
    const liveStatus = tracer.getStatus();
    assert(liveStatus.status !== 'VERIFIED', 'constructed tracer still does not claim VERIFIED');
    note('PATH_TRACING_LIVE_STATUS|' + liveStatus.status);
    tracer.dispose();
  } else {
    assert(ptReportedStatus && ptReportedStatus.status !== 'VERIFIED',
      'createPathTracer returned null with explicit non-VERIFIED status');
    note('PATH_TRACING_REPORTED_STATUS|' + (ptReportedStatus ? ptReportedStatus.status : 'none'));
  }
  const optionalDeps = ['oidn-webgpu', '@pmndrs/upscaler'];
  for (const dep of optionalDeps) {
    try {
      await import(dep);
      note('PATH_TRACING_OPTIONAL_DEP|' + dep + '|resolved');
    } catch (error) {
      note('PATH_TRACING_OPTIONAL_DEP|' + dep + '|unavailable|' + errText(error).slice(0, 180));
    }
  }
  note('PATH_TRACING_STATUS|' + ptStatus.status + '|blockers=' + JSON.stringify(ptStatus.blockers));
  note('PATH_TRACING_REASONS|' + JSON.stringify(ptStatus.reasons));
  results.pathTracingStatus = ptStatus.status;
  results.pathTracingBlockers = ptStatus.blockers;
  results.pathTracingVerifiedClaimed = false;

  // ---- Assets: deterministic GLB through real GLTFLoader + GLTFExporter ----
  const assetManager = await assets.createAssetManager(rendererHandle);
  const assetStatusBefore = assetManager.getStatus();
  assert(assetStatusBefore.gltfLoader === 'available', 'real GLTFLoader available');
  assert(assetStatusBefore.meshopt === 'available', 'real meshopt decoder available (no CDN required)');
  const glb = makeGlbBytes();
  const blobUrl = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  const loaded = await assetManager.loadAsync(blobUrl);
  assert(loaded && typeof loaded === 'object', 'GLB loaded into a real Object3D');
  assert(assetManager.get(blobUrl) === loaded, 'cache get() returns the loaded object');
  assert(assetManager.getCache().some((entry) => entry.url === blobUrl), 'cache view lists the loaded URL');
  const assetStatus = assetManager.getStatus();
  assert(assetStatus.loads === 1 && assetStatus.cacheSize === 1, 'asset status reports one real load');
  const exported = await assets.exportGLB(loaded);
  assert(exported instanceof Uint8Array && exported.byteLength > 0, 'GLB export produced real bytes');
  const assetTelemetry = assetManager.getTransferTelemetry();
  assert(assetTelemetry.gpuReadbacks === 0 && assetTelemetry.gpuUploads === 0 &&
    Array.isArray(assetTelemetry.zeroCopyPaths) && assetTelemetry.zeroCopyPaths.length === 0,
    'asset transfer accounting: zero GPU readbacks/uploads, no zero-copy claims');
  note('ASSET_ACCOUNTING|inputBytes=' + glb.byteLength + '|binBytes=36' +
    '|exportBytes=' + exported.byteLength +
    '|jsCopy=true|gpuReadbacks=0|gpuUploads=0|zeroCopyPaths=0');
  results.assetStatus = assetStatus;
  results.assetBytes = { input: glb.byteLength, bin: 36, exported: exported.byteLength };
  const disposedCount = assetManager.dispose(blobUrl);
  assert(disposedCount === 1 && assetManager.get(blobUrl) === undefined, 'asset dispose released the cached URL');
  URL.revokeObjectURL(blobUrl);

  // ---- Lighting: real three light objects, post-processing unverified ----
  const lightHandle = await lighting.configureLighting(rendererHandle, 'studio');
  assert(lightHandle.preset === 'studio' && Array.isArray(lightHandle.lights) && lightHandle.lights.length > 0,
    'studio lighting produced real light objects');
  const lightStatus = lightHandle.getStatus();
  assert(lightStatus.lights === lightHandle.lights.length && lightStatus.ambientCount >= 1,
    'lighting status matches created lights');
  const post = await lighting.applyPostProcessing(rendererHandle, 'studio');
  assert(post && post.preset === 'studio' && post.applied === true && post.verified === false && !!post.reason,
    'post-processing reports applied=true, verified=false with reason');
  assert(Array.isArray(post.nodes) && post.nodes.includes('pass') && post.nodes.includes('renderOutput'),
    'post-processing graph contains real pass and renderOutput nodes');
  note('POST_PROCESSING|' + post.reason + '|nodes=' + JSON.stringify(post.nodes));
  results.lightingStatus = lightStatus;
  results.postProcessing = post;
  // The real RenderPipeline is now attached to the single WebGPURenderer, so
  // rendererHandle.render() drives it. Read back its post-processed output.
  const pipelineFrame = await captureRenderedPixels(rendererHandle, THREE);
  assert(pipelineFrame.channels === pipelineFrame.pixelCount * 4 && pipelineFrame.pixelCount === 64 * 64,
    'RenderPipeline produced a full RGBA post-processed framebuffer');
  assert(pipelineFrame.nonBlackFraction > 0.25 && pipelineFrame.maxChannel > 80 && pipelineFrame.distinctColors >= 2,
    'real RenderPipeline produced non-black, varied post-processed output');
  note('RENDERED_OUTPUT|path=pipeline|nonBlackFraction=' + pipelineFrame.nonBlackFraction.toFixed(3) +
    '|maxChannel=' + pipelineFrame.maxChannel + '|distinctColors=' + pipelineFrame.distinctColors);
  results.pipelineRenderedOutput = pipelineFrame;
  lightHandle.dispose();

  // ---- Animation: real AnimationMixer from three ----
  const controller = await animation.createAnimationController(rendererHandle);
  const descriptor = {
    name: 'm31.1-clip',
    duration: 1,
    // three.PropertyBinding requires a leading dot before the binding; a bare
    // "position[y]" throws "Cannot parse trackName" in three 0.187.0.
    tracks: [{ name: '.position[y]', times: [0, 0.5, 1], values: [0, 1, 0], interpolation: 'linear' }],
  };
  controller.registerClip('m31.1-clip', descriptor);
  controller.play('m31.1-clip', { loop: 'once' });
  controller.update(0.25);
  const animStatus = controller.getStatus();
  assert(animStatus.mixerAvailable === true && animStatus.clipCount === 1 &&
    animStatus.clips.includes('m31.1-clip') && animStatus.activeActions.includes('m31.1-clip'),
    'real AnimationMixer registered and is playing the clip');
  const baked = controller.bakeToClip('m31.1-clip', { duration: 1, sampleRate: 10 });
  assert(baked && Array.isArray(baked.times) && baked.times.length > 1 && baked.tracks.length === 1,
    'bakeToClip produced sampled track data');
  note('ANIMATION_STATUS|mixerAvailable=' + animStatus.mixerAvailable + '|clips=' +
    JSON.stringify(animStatus.clips) + '|time=' + animStatus.time);
  results.animationStatus = animStatus;
  results.animationBakedSamples = baked.times.length;
  controller.dispose();
  rendererHandle.dispose();
  const finalTelemetry = rendererHandle.getTransferTelemetry();
  assert(finalTelemetry.disposeCalls === 1, 'renderer dispose counted once');
}

run()
  .then(() => finish(PASS, null))
  .catch((error) => {
    note('FATAL|' + errText(error));
    finish(FAIL, error);
  });
