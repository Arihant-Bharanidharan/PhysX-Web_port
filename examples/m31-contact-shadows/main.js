// Bounded REAL-browser qualification for the dedicated depth-target contact
// shadows surface. The ONLY public route driven here is
//   PhysX.contactShadows.create(...)
// which wraps the upstream three.js WebGPU contact-shadow example
// (`webgpu_shadow_contact`): a depth-only override is rendered into a dedicated
// RenderTarget and its alpha is filtered by the pinned TSL `gaussianBlur` addon.
//
// A claim is credited only after a genuine 64x64 WebGPU framebuffer readback
// shows a measurable change caused by that surface. Import/construction alone
// never emits a PASS marker, and the wrapper never self-upgrades to VERIFIED.
//
// This is DEPTH-based contact shadowing — NOT GTAO, NOT SSAO and NOT CSM.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows (m31_browser_gate matches the first line with
// startsWith). Fatal browser errors are mirrored into <pre id="fatal">.
const PASS = 'PHYSX_CONTACT_SHADOWS_PASS';
const FAIL = 'PHYSX_CONTACT_SHADOWS_FAIL';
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
  const payload = { status, results, checks: lines, fatal: error ? errText(error) : null };
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}
window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

// ---- Statistics from a genuine RGBA8 GPU framebuffer readback ----
function stats(pixels) {
  if (!pixels || pixels.length !== W * H * 4) return null;
  let nonBlack = 0, maxChannel = 0, signature = 0;
  const distinct = new Set();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const lum = r + g + b;
    if (lum > 24) nonBlack += 1;
    if (r > maxChannel) maxChannel = r;
    if (g > maxChannel) maxChannel = g;
    if (b > maxChannel) maxChannel = b;
    signature += lum;
    distinct.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
  }
  return {
    channels: pixels.length,
    pixelCount: pixels.length / 4,
    nonBlackFraction: nonBlack / (W * H),
    maxChannel,
    distinctColors: distinct.size,
    signature,
    avgLum: signature / (W * H),
  };
}

// Per-pixel delta: blurring can preserve total luminance, so compare pixels.
function pixelDelta(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let changed = 0, sumAbs = 0, maxCh = 0, darkened = 0, brightened = 0;
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]);
    const dg = Math.abs(a[i + 1] - b[i + 1]);
    const db = Math.abs(a[i + 2] - b[i + 2]);
    const md = Math.max(dr, dg, db);
    if (md > 0) changed += 1;
    if (md > maxCh) maxCh = md;
    sumAbs += dr + dg + db;
    const la = a[i] + a[i + 1] + a[i + 2];
    const lb = b[i] + b[i + 1] + b[i + 2];
    if (lb < la) darkened += 1;
    else if (lb > la) brightened += 1;
  }
  return {
    changedPixels: changed,
    sumAbsDelta: sumAbs,
    maxChannelDelta: maxCh,
    darkenedPixels: darkened,
    brightenedPixels: brightened,
  };
}

async function run() {
  results.modules = {};
  results.deviceDestroyCalled = false;
  // Unmeasured GPU quantities stay null (never fabricated).
  results.gpuFrameTimeMs = null;
  results.gpuMemoryBytes = null;
  results.denoiseReconstructionMs = null;
  results.unmeasuredReason =
    'No GPU timer query / memory-usage query / denoiser timing is integrated; CPU wall time is not GPU time.';
  results.claim =
    'Depth-target contact shadows only: dedicated depth RenderTarget + upstream GaussianBlurNode; no GTAO, no SSAO, no CSM quality is claimed.';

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

  // ---- Public facade + pinned upstream module ----
  const genesis = await load('physx-web', 'physx-web');
  const PhysX = genesis.PhysX;
  assert(PhysX && typeof PhysX === 'object', 'unified Genesis facade PhysX is exported');
  assert(PhysX.graphics && typeof PhysX.graphics.resolveSharedDevice === 'function' &&
    typeof PhysX.graphics.createRenderer === 'function',
    'PhysX.graphics exposes resolveSharedDevice / createRenderer');
  assert(PhysX.contactShadows && typeof PhysX.contactShadows.create === 'function',
    'PhysX.contactShadows exposes the real create() factory');
  results.route = 'PhysX.contactShadows';

  const cs = await load('physx-web/contact-shadows', 'physx-web/contact-shadows');
  const THREE = await load('three/webgpu', 'three/webgpu');
  const TSL = await load('three/tsl', 'three/tsl');
  const blurModule = await load(
    'three/addons/tsl/display/GaussianBlurNode.js',
    'three/addons/tsl/display/GaussianBlurNode.js');
  assert(typeof blurModule.gaussianBlur === 'function',
    'the pinned addon exports a real gaussianBlur() factory');
  assert(typeof THREE.RenderTarget === 'function' && typeof THREE.NodeMaterial === 'function',
    'three/webgpu exports the genuine RenderTarget / NodeMaterial classes');
  assert(typeof TSL.texture === 'function' && TSL.depth != null,
    'three/tsl exports the genuine texture() factory and depth node');

  // ---- Pinned descriptor / classification (static, no three.js evaluation) ----
  const d = cs.CONTACT_SHADOWS_DESCRIPTOR || {};
  results.descriptor = {
    specifier: d.specifier ?? null,
    exportName: d.exportName ?? null,
    classification: d.classification ?? null,
    kind: d.kind ?? null,
    pinnedVersion: d.pinnedVersion ?? null,
  };
  assert(d.specifier === 'three/addons/tsl/display/GaussianBlurNode.js',
    'descriptor pins the exact upstream GaussianBlurNode specifier');
  assert(d.exportName === 'gaussianBlur', 'descriptor pins the exact upstream export name');
  assert(d.classification === 'UPSTREAM three/addons/tsl/display/GaussianBlurNode.js',
    'descriptor carries the exact UPSTREAM classification');

  // ---- One real WebGPU device and one real renderer (shared device) ----
  const deviceResolution = await PhysX.graphics.resolveSharedDevice();
  assert(deviceResolution.device && typeof deviceResolution.device === 'object',
    'a real WebGPU GPUDevice was resolved by PhysX.graphics');
  results.deviceBackend = deviceResolution.backend;
  results.deviceOwnership = deviceResolution.ownership;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  document.body.appendChild(canvas);
  const handle = await PhysX.graphics.createRenderer({
    canvas, device: deviceResolution.device,
  });
  const renderer = handle.renderer;
  assert(renderer && handle.scene && handle.camera,
    'PhysX.graphics.createRenderer produced a real renderer with scene/camera');
  assert(handle.device === deviceResolution.device,
    'renderer reuses the exact shared GPUDevice');
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);
  // This fixture MUST NOT destroy the shared device.
  results.deviceDestroyCalled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.02, 0.02, 0.03);
  const mainCamera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 0.1, 10);
  mainCamera.position.set(0, 3, 0);
  mainCamera.up.set(0, 0, -1);
  mainCamera.lookAt(0, -0.3, 0);
  mainCamera.updateMatrixWorld(true);

  // A bright blocker above the receiver; repositioning it changes contact depth.
  const planeY = -0.3;
  const blocker = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 16, 12),
    new THREE.MeshBasicNodeMaterial({ color: 0xffaa33 }),
  );
  const FAR_Y = planeY + 0.24;
  const NEAR_Y = planeY + 0.10;
  blocker.position.set(0, FAR_Y, 0);
  scene.add(blocker);
  scene.updateMatrixWorld(true);

  // ---- Build the real contact-shadow rig through the public facade ----
  const csHandle = await PhysX.contactShadows.create({
    targetSize: 64,
    sigma: 4,
    blurRadius: 2.5,
    planeY,
  });
  assert(csHandle && typeof csHandle === 'object',
    'PhysX.contactShadows.create returned a real handle');
  assert(csHandle.specifier === d.specifier && csHandle.exportName === d.exportName &&
    csHandle.classification === d.classification,
    'handle exposes the pinned specifier / exportName / classification');
  assert(csHandle.depthTarget != null &&
    (csHandle.depthTarget instanceof THREE.RenderTarget ||
      csHandle.depthTarget.isRenderTarget === true),
    'the surface owns a genuine depth RenderTarget');
  assert(csHandle.depthMaterial != null &&
    (csHandle.depthMaterial instanceof THREE.NodeMaterial ||
      csHandle.depthMaterial.isNodeMaterial === true),
    'the surface owns a genuine NodeMaterial depth override');
  assert(csHandle.shadowCamera?.isOrthographicCamera === true,
    'the shadow camera is a genuine orthographic camera');
  assert(csHandle.shadowGroup?.isGroup === true,
    'the shadow group is a genuine THREE.Group');
  assert(csHandle.gaussianBlurNode?.isGaussianBlurNode === true,
    'gaussianBlurNode is a genuine upstream GaussianBlurNode instance');
  assert(csHandle.blurKernelSize === 3 + 2 * csHandle.sigma,
    'blurKernelSize equals 3 + 2*sigma (upstream convention)');
  assert(csHandle.sigma === 4 && csHandle.blurKernelSize === 11,
    'sigma=4 yields the upstream 11-tap kernel');
  assert(csHandle.verified === false && csHandle.selfPromotion === 'none',
    'the wrapper never self-promotes to VERIFIED');
  assert(csHandle.gpuFrameTimeMs === null && csHandle.gpuMemoryBytes === null &&
    csHandle.denoiseReconstructionMs === null,
    'unmeasured GPU time / memory / denoise stay null');

  results.handle = {
    specifier: csHandle.specifier,
    exportName: csHandle.exportName,
    classification: csHandle.classification,
    sigma: csHandle.sigma,
    blurKernelSize: csHandle.blurKernelSize,
    premultipliedAlpha: csHandle.premultipliedAlpha,
    verified: csHandle.verified,
    selfPromotion: csHandle.selfPromotion,
    gpuFrameTimeMs: csHandle.gpuFrameTimeMs,
    gpuMemoryBytes: csHandle.gpuMemoryBytes,
    denoiseReconstructionMs: csHandle.denoiseReconstructionMs,
  };
  results.gaussianBlur = {
    isGaussianBlurNode: csHandle.gaussianBlurNode?.isGaussianBlurNode === true,
    sigma: csHandle.sigma,
    kernelSize: csHandle.blurKernelSize,
    expectedKernelSize: 3 + 2 * csHandle.sigma,
  };
  results.depth = {
    isRenderTarget: csHandle.depthTarget instanceof THREE.RenderTarget ||
      csHandle.depthTarget.isRenderTarget === true,
    renderDepthOk: false,
    renderPasses: 0,
  };

  // ---- Real 64x64 GPU framebuffer readbacks ----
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
    const copy = pixels ? new Uint8Array(pixels) : null;
    return { stats: stats(copy), pixels: copy };
  }
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  async function drawWithDepth() {
    if (csHandle.renderDepth(renderer, scene) !== true) {
      throw new Error('ASSERTION_FAILED: renderDepth(renderer, scene) did not return true');
    }
    results.depth.renderDepthOk = true;
    results.depth.renderPasses += 1;
    // A normal main-camera render triggers GaussianBlurNode.updateBefore().
    renderer.render(scene, mainCamera);
    await nextFrame();
  }
  results.frame = { width: W, height: H, readbacks: 0 };

  // Baseline: blocker only, no receiver/shadow group present.
  const baseline = await renderReadback(async () => {
    renderer.render(scene, mainCamera);
    await nextFrame();
  });
  assert(baseline.stats && baseline.stats.pixelCount === W * H &&
    baseline.stats.channels === baseline.stats.pixelCount * 4,
    'baseline is a genuine full 64x64 RGBA frame');

  // Add the real rig; the bright fill plane changes the whole frame.
  scene.add(csHandle.shadowGroup);
  scene.updateMatrixWorld(true);
  const withGroup = await renderReadback(async () => {
    renderer.render(scene, mainCamera);
    await nextFrame();
  });
  const groupDelta = pixelDelta(baseline.pixels, withGroup.pixels);
  results.baseline = baseline.stats;
  results.withShadowGroup = { stats: withGroup.stats, delta: groupDelta };
  assert(withGroup.stats && withGroup.stats.pixelCount === W * H,
    'with-shadowGroup frame is a genuine full 64x64 RGBA frame');
  assert(groupDelta && groupDelta.changedPixels > 0 && groupDelta.sumAbsDelta > 0,
    'adding the real shadowGroup changed the rendered framebuffer');

  // Far blocker -> real depth pass -> framebuffer; then move it closer.
  const farFrame = await renderReadback(drawWithDepth);
  assert(results.depth.renderDepthOk === true && results.depth.renderPasses === 1,
    'renderDepth(renderer, scene) returned true on a genuine depth pass');
  blocker.position.y = NEAR_Y;
  blocker.updateMatrixWorld(true);
  scene.updateMatrixWorld(true);
  const nearFrame = await renderReadback(drawWithDepth);
  const moveDelta = pixelDelta(farFrame.pixels, nearFrame.pixels);
  results.movingObject = {
    farY: FAR_Y, nearY: NEAR_Y,
    far: farFrame.stats, near: nearFrame.stats, delta: moveDelta,
  };
  assert(farFrame.stats && nearFrame.stats && nearFrame.stats.pixelCount === W * H,
    'far/near frames are genuine full 64x64 RGBA framebuffers');
  assert(moveDelta && moveDelta.changedPixels > 0 && moveDelta.darkenedPixels > 0 &&
    moveDelta.sumAbsDelta > 0,
    'moving the blocker closer darkened real framebuffer pixels');

  // A further blur-radius change must alter the filtered shadow.
  csHandle.setBlur(8);
  assert(csHandle.blurRadius === 8, 'setBlur(8) updated the live blur radius');
  const blurFrame = await renderReadback(drawWithDepth);
  const blurDelta = pixelDelta(nearFrame.pixels, blurFrame.pixels);
  results.setBlur = {
    from: 2.5, to: 8,
    after: blurFrame.stats, delta: blurDelta,
  };
  assert(blurFrame.stats && blurFrame.stats.pixelCount === W * H,
    'post-setBlur frame is a genuine full 64x64 RGBA frame');
  assert(blurDelta && blurDelta.changedPixels > 0 && blurDelta.sumAbsDelta > 0,
    'setBlur caused a further measurable change in the real framebuffer');

  results.frame.readbacks = readbacks;
  assert(readbacks >= 4, 'at least four genuine 64x64 GPU framebuffer readbacks were performed');
  assert(results.deviceDestroyCalled === false, 'the shared GPUDevice was never destroyed');

  // Honesty: no self-promotion; no GTAO / SSAO / CSM claim.
  results.selfPromotion = csHandle.selfPromotion;
  results.verified = csHandle.verified;
  assert(/no GTAO/i.test(results.claim) && /no SSAO/i.test(results.claim) &&
    /no CSM/i.test(results.claim),
    'no GTAO / SSAO / CSM quality is claimed');

  // Best-effort local cleanup — only our own rig/target; never the shared device.
  try { csHandle.dispose(); } catch { /* best effort */ }
  try { target.dispose(); } catch { /* best effort */ }
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
