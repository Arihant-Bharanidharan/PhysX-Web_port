// Deterministic Node self-test for physx-web/rendering (M31.1 Lane A).
// No three / GPUDevice / WebGPU runtime is installed: the Three.js runtime and
// the M27 render-interop module are replaced by observable stubs, and the two
// owned TypeScript sources are transpiled in-process with the locally installed
// typescript devDependency. Every assertion below executes shipped code.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(scriptDir, "..");
const tmpDir = path.join(scriptDir, ".m31-1-rendering-tmp");

let ts;
try {
  ts = (await import("typescript")).default;
} catch {
  console.error("FAIL: typescript is required to run this self-test (npm install --no-save typescript@5.6.3).");
  process.exitCode = 1;
  process.exit(1);
}

// --- Stubs -------------------------------------------------------------------

const calls = {
  initializeCalls: 0,
  initOptions: [],
  backendCalls: 0,
  ownershipCalls: 0,
  deviceDestroyCalls: 0,
  loadSpecifiers: [],
  sceneCount: 0,
  cameraCount: 0,
  rendererCtorCalls: 0,
  initCalls: 0,
  sizeCalls: [],
  ratioCalls: [],
  renderCalls: [],
  rendererDisposeCalls: 0,
};

let resolveLost;
const lostPromise = new Promise((resolve) => { resolveLost = resolve; });
let lostThenCalls = 0;
const rawThen = lostPromise.then.bind(lostPromise);
lostPromise.then = (...args) => {
  lostThenCalls += 1;
  return rawThen(...args);
};

const device = {
  queue: {},
  createBuffer() { return {}; },
  pushErrorScope() {},
  destroy() { calls.deviceDestroyCalls += 1; },
  lost: lostPromise,
};

const renderInterop = {
  async initializeWebGPUDevice(options) {
    calls.initializeCalls += 1;
    calls.initOptions.push(options);
    return device;
  },
  getDeviceBackend(seen) {
    calls.backendCalls += 1;
    assert.equal(seen, device);
    return { backend: "webgpu" };
  },
  getDeviceOwnership(seen) {
    calls.ownershipCalls += 1;
    assert.equal(seen, device);
    return { token: 7, sceneCount: 0, rendererCount: 0, interopCount: 0 };
  },
};

class SceneStub {
  constructor() { calls.sceneCount += 1; }
}
class CameraStub {
  constructor(...args) {
    this.args = args;
    calls.cameraCount += 1;
  }
  updateProjectionMatrix() {}
}
class WebGPURendererStub {
  constructor(params) {
    this.params = params;
    calls.rendererCtorCalls += 1;
  }
  async init() { calls.initCalls += 1; }
  setSize(w, h) { calls.sizeCalls.push([w, h]); }
  setPixelRatio(ratio) { calls.ratioCalls.push(ratio); }
  render(scene, camera) { calls.renderCalls.push([scene, camera]); }
  dispose() { calls.rendererDisposeCalls += 1; }
}
const threeWebGPU = {
  WebGPURenderer: WebGPURendererStub,
  Scene: SceneStub,
  PerspectiveCamera: CameraStub,
  OrthographicCamera: CameraStub,
};

// --- Transpile the two owned sources -----------------------------------------

await fs.rm(tmpDir, { recursive: true, force: true });
await fs.mkdir(tmpDir, { recursive: true });
try {
  for (const name of ["loader.ts", "rendering.ts"]) {
    const source = await fs.readFile(path.join(pkgRoot, "src", name), "utf8");
    const output = ts.transpileModule(source, {
      fileName: name,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
      },
    }).outputText;
    await fs.writeFile(path.join(tmpDir, name.replace(/\.ts$/, ".js")), output, "utf8");
  }

  const loaderUrl = pathToFileURL(path.join(tmpDir, "loader.js")).href;
  const renderingUrl = pathToFileURL(path.join(tmpDir, "rendering.js")).href;
  const { VENDOR } = await import(loaderUrl);
  const rendering = await import(renderingUrl);

  const load = async (specifier) => {
    calls.loadSpecifiers.push(specifier);
    if (specifier === VENDOR.renderInterop) return renderInterop;
    if (specifier === "three/webgpu" || specifier === "three") return threeWebGPU;
    throw new Error(`unexpected specifier: ${specifier}`);
  };

  // --- 1. shared device: initialize once, reuse, generation stable -----------

  assert.equal(rendering.getSharedDeviceGeneration(), 0, "generation starts at 0");
  const first = await rendering.resolveSharedDevice({ load });
  assert.equal(first.device, device, "resolved device is the stub device");
  assert.equal(first.backend, "webgpu", "backend comes from M27 getDeviceBackend");
  assert.equal(first.ownership, "m27:token=7", "ownership comes from M27 getDeviceOwnership");
  assert.equal(calls.initializeCalls, 1, "initializeWebGPUDevice called once");
  assert.equal(rendering.getSharedDeviceGeneration(), 1, "generation is 1 after first resolution");

  const reused = await rendering.resolveSharedDevice({ device, load });
  assert.equal(reused.device, device, "supplied device is reused");
  assert.equal(calls.initializeCalls, 1, "NO second initializeWebGPUDevice call on reuse");
  assert.equal(rendering.getSharedDeviceGeneration(), 1, "generation stable on reuse");

  const reusedAgain = await rendering.resolveSharedDevice({ load });
  assert.equal(reusedAgain.device, device, "device stays cached when no device supplied");
  assert.equal(calls.initializeCalls, 1, "still no second initializeWebGPUDevice call");
  assert.equal(rendering.getSharedDeviceGeneration(), 1, "generation still stable");

  const foreign = { queue: {}, createBuffer() {}, lost: Promise.resolve({ reason: "foreign" }) };
  await assert.rejects(
    () => rendering.resolveSharedDevice({ device: foreign, load }),
    (error) => error.code === "SECOND_DEVICE_REJECTED",
    "a second, different device is refused",
  );
  console.log("PASS device: initialize-once / reuse / generation-stable / second-device-refused");

  // --- 2. renderer: imports, telemetry, zero-copy, device loss, dispose ------

  await assert.rejects(
    () => rendering.loadThreeRuntime({ load: async () => { throw new Error("offline"); } }),
    (error) => error.name === "OptionalModuleUnavailableError" && error.module === "three/webgpu",
    "missing Three.js fails closed with a typed error",
  );

  const handle = await rendering.createThreeRenderer({
    canvas: {}, quality: "high", shadows: true, load,
  });
  assert.equal(handle.device, device, "renderer uses the shared device");
  assert.equal(handle.importPath, "three/webgpu", "honest import path reported");
  assert.equal(calls.sceneCount, 1, "exactly one Scene");
  assert.equal(calls.cameraCount, 1, "exactly one camera");
  assert.equal(calls.rendererCtorCalls, 1, "exactly one renderer");
  assert.equal(handle.renderer.params.device, device, "renderer constructed on shared device");
  assert.equal(handle.renderer.params.antialias, true, "high quality enables antialias");
  assert.equal(handle.renderer.params.shadows, true, "shadows flag forwarded");
  assert.equal(calls.initCalls, 1, "WebGPURenderer.init() called once");
  assert.equal(handle.scene instanceof SceneStub, true, "scene is the stub Scene");
  assert.equal(handle.camera instanceof CameraStub, true, "camera is the stub PerspectiveCamera");

  assert.deepEqual(handle.getZeroCopyPaths(), [], "zero-copy paths empty by default");
  assert.equal(Object.isFrozen(handle.getZeroCopyPaths()), true, "zero-copy list is frozen");

  let t0 = handle.getTransferTelemetry();
  assert.equal(t0.transformUploads, 0, "no uploads recorded before sync");
  assert.equal(t0.transformBytesUploaded, 0, "no upload bytes before sync");

  const matrix = new Float32Array(16);
  handle.syncBodyTransform(42, matrix);
  handle.syncBodyTransform(43, matrix);
  const t1 = handle.getTransferTelemetry();
  assert.equal(t1.transformUploads, 2, "syncBodyTransform increments upload counter");
  assert.equal(t1.transformBytesUploaded, 128, "2 x 64 bytes recorded");
  t1.transformUploads = 999;
  assert.equal(handle.getTransferTelemetry().transformUploads, 2, "telemetry is a defensive copy");

  handle.setSize(800, 600);
  handle.setPixelRatio(2);
  handle.render();
  const t2 = handle.getTransferTelemetry();
  assert.equal(t2.resizeCalls, 1, "setSize counted");
  assert.equal(t2.pixelRatioCalls, 1, "setPixelRatio counted");
  assert.equal(t2.renderCalls, 1, "render counted");
  assert.deepEqual(calls.sizeCalls, [[800, 600]], "setSize forwarded to renderer");
  assert.deepEqual(calls.ratioCalls, [2], "setPixelRatio forwarded to renderer");
  assert.equal(calls.renderCalls.length, 1, "render forwarded once");

  // A real RenderPipeline attached by lighting.applyPostProcessing must drive
  // render(); the raw renderer.render() must NOT be called in that case.
  let pipelineRenderCalls = 0;
  handle.renderer.__physxRenderPipeline = { render() { pipelineRenderCalls += 1; } };
  handle.render();
  assert.equal(pipelineRenderCalls, 1, "attached RenderPipeline.render() was called");
  assert.equal(calls.renderCalls.length, 1, "raw renderer.render() bypassed while pipeline attached");
  assert.equal(handle.getTransferTelemetry().renderCalls, 2, "pipeline render still counted in telemetry");
  delete handle.renderer.__physxRenderPipeline;

  await assert.rejects(
    () => rendering.createThreeRenderer({ canvas: {}, load }),
    (error) => error.code === "SECOND_RENDERER_REJECTED",
    "second simultaneous renderer refused",
  );

  assert.equal(lostThenCalls, 1, "device.lost handler registered exactly once");
  assert.equal(calls.deviceDestroyCalls, 0, "device.lost registration does not destroy device");
  resolveLost({ reason: "destroyed", message: "selftest" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handle.getTransferTelemetry().deviceLossEvents, 1, "device loss counted");
  assert.equal(calls.deviceDestroyCalls, 0, "device loss does not destroy device");

  handle.dispose();
  handle.dispose();
  assert.equal(calls.rendererDisposeCalls, 1, "dispose is idempotent");
  assert.equal(handle.getTransferTelemetry().disposeCalls, 1, "dispose counted once");
  assert.equal(calls.deviceDestroyCalls, 0, "dispose does not destroy the shared device");
  assert.throws(
    () => handle.render(),
    (error) => error.code === "RENDERER_DISPOSED",
    "render after dispose fails closed",
  );
  console.log("PASS renderer: one scene/camera/renderer / telemetry / [] zero-copy / loss-handler / idempotent-dispose");

  // --- 3. camera wrappers and honest fallback import path -------------------

  const fallbackLoad = async (specifier) => {
    if (specifier === "three/webgpu") throw new Error("no webgpu entry point");
    if (specifier === "three") return threeWebGPU;
    if (specifier === VENDOR.renderInterop) return renderInterop;
    throw new Error(`unexpected specifier: ${specifier}`);
  };
  const fallbackRuntime = await rendering.loadThreeRuntime({ load: fallbackLoad });
  assert.equal(fallbackRuntime.importPath, "three", "fallback to 'three' is reported honestly");
  const perspective = await rendering.createPerspectiveCamera({
    fov: 70, aspect: 2, near: 0.5, far: 500, load: fallbackLoad,
  });
  assert.deepEqual(perspective.args, [70, 2, 0.5, 500], "perspective args forwarded");
  const orthographic = await rendering.createOrthographicCamera({
    left: -2, right: 2, top: 3, bottom: -3, near: 0.2, far: 200, load: fallbackLoad,
  });
  assert.deepEqual(orthographic.args, [-2, 2, 3, -3, 0.2, 200], "orthographic args forwarded");
  console.log("PASS cameras: perspective/orthographic wrappers + honest 'three' fallback path");

  console.log("ALL M31.1 RENDERING SELFTESTS PASSED");
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
