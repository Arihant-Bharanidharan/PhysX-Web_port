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
  assert(assetStatusBefore.meshopt === 'unavailable', 'meshopt decoder honestly unavailable');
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
  assert(post && post.preset === 'studio' && post.applied === false && post.verified === false && !!post.reason,
    'post-processing reports applied=false, verified=false with reason');
  note('POST_PROCESSING|' + post.reason);
  results.lightingStatus = lightStatus;
  results.postProcessing = post;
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
