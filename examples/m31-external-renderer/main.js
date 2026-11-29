// M31 external-renderer interop example.
//
// This is an INTEGRATION example, not a new renderer and not a physics engine.
// It creates exactly one WebGPU device through the public SDK helper, creates a
// physics scene on that SAME device, creates the SDK renderer, and binds them
// with path: "direct" (the verified zero-copy path). Nothing falls back, and
// any device mismatch is a hard error.
//
// No repository-internal imports; no gate was run to produce this file.

import { createAdvancedScene, renderInterop } from "physx-web/advanced";

const log = document.getElementById("log");
const canvas = document.getElementById("view");

let device = null;
let backend = null;
let physics = null;
let boundPhysics = null;
let renderer = null;
let interop = null;

function say(text) { log.textContent += `${text}\n`; }
function json(value) {
  return JSON.stringify(value, (_key, item) => {
    if (typeof item === "bigint") return `${item}n`;
    return item;
  }, 2);
}

function fail(message) {
  log.textContent = `FAILED CLOSED: ${message}\n`;
  throw new Error(message);
}

// Fail-closed device identity assertion. If a public helper does not expose a
// GPUDevice field, we rely on its own ownership validation rather than guessing.
function assertSameDevice(observed, expected, label) {
  if (observed == null) return;
  if (observed !== expected) {
    fail(`${label}: GPUDevice mismatch — refusing silent device switching.`);
  }
}

function resize() {
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
}

async function seedScene(scene) {
  if (typeof scene.createBody !== "function") {
    say("Note: advanced scene exposes no createBody(); rendering an empty frame.");
    return;
  }
  await scene.createBody({
    mass: 0, position: [0, -6, 0],
    shape: { type: "plane", normal: [0, 1, 0] },
    restitution: 0.2, staticFriction: 0.7, dynamicFriction: 0.6,
  });
  for (let i = 0; i < 4; i += 1) {
    await scene.createBody({
      mass: 1, position: [-3 + i * 2, 3 + (i % 2), 0],
      shape: { type: "sphere", radius: 0.55 },
      restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4,
    });
  }
}

async function renderFrame(step) {
  if (!interop || !renderer || !boundPhysics) fail("Interop is not initialized.");
  if (step && typeof boundPhysics.step === "function") await boundPhysics.step(1 / 60);
  await renderer.renderScene(interop, { validation: true, flush: true });
  const summary = { path: "direct", stepRequested: step, ownership: await renderInterop.getDeviceOwnership(device) };
  if (interop && interop.proof) {
    summary.proof = {
      sameDevice: interop.proof.deviceIdentity?.sameDevice,
      path: interop.proof.paths?.used,
      zeroCopy: interop.proof.paths?.zeroCopy,
      draws: interop.proof.drawCount,
      validationErrors: interop.proof.counters?.validationErrors,
    };
  }
  say(`Frame rendered: ${json(summary)}`);
}

async function init() {
  log.textContent = "";

  // WebGPU requires a secure context and an actual implementation.
  if (!globalThis.isSecureContext) {
    fail("WebGPU requires a secure context (https:// or http://localhost).");
  }
  if (!globalThis.navigator?.gpu) {
    fail("navigator.gpu is unavailable; this example does not downgrade to another renderer.");
  }

  // The ONE device shared by physics and rendering. Raw requestDevice() would
  // not be registered with the interop layer and would be rejected below.
  device = await renderInterop.initializeWebGPUDevice({ powerPreference: "high-performance" });
  backend = await renderInterop.getDeviceBackend(device);
  assertSameDevice(backend?.gpuDevice, device, "registered backend device");
  const ownership = await renderInterop.getDeviceOwnership(device);
  if (!ownership) fail("getDeviceOwnership() returned no registration for the device.");
  say(`Device registered: ${json(ownership)}`);

  // Physics scene on that same device. createAdvancedScene receives the exact
  // device object; attachSceneToDevice re-validates the binding and fails closed.
  physics = await createAdvancedScene({
    device,
    timestep: 1 / 60, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
    maxJoints: 16, solverIterations: 6, particleCapacity: 32,
    maxNeighborsPerParticle: 16, maxParticleConstraints: 64,
    gridDim: [8, 8, 8], cellSize: 0.1,
    maxDeformables: 4, contactOffset: 0.02,
    physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
  });
  assertSameDevice(physics?.gpuDevice, device, "physics scene device");
  boundPhysics = await renderInterop.attachSceneToDevice(physics, device);
  assertSameDevice(boundPhysics?.gpuDevice, device, "device-bound scene");

  await seedScene(boundPhysics);

  // Renderer and interop binding; "direct" is the verified zero-copy path.
  renderer = await renderInterop.createRenderer({ device, canvas });
  interop = await renderInterop.createRenderInterop({
    device, physics: boundPhysics, renderer, path: "direct",
  });

  resize();
  addEventListener("resize", resize);
  say("Initialized: one shared GPUDevice; physics and renderer bound with path: \"direct\".");
  await renderFrame(false);
}

function report(error) {
  const detail = `Initialization/render FAILED: ${error?.name ?? "Error"}: ${error?.message ?? String(error)}`;
  if (log.textContent.startsWith("FAILED CLOSED:")) return; // fail() already wrote it
  log.textContent = detail;
}

document.getElementById("render").addEventListener("click", async () => {
  try { await renderFrame(false); } catch (error) { report(error); }
});
document.getElementById("step-render").addEventListener("click", async () => {
  try { await renderFrame(true); } catch (error) { report(error); }
});
document.getElementById("check-binding").addEventListener("click", async () => {
  try {
    if (!device) fail("No registered device.");
    const current = await renderInterop.getDeviceBackend(device);
    assertSameDevice(current?.gpuDevice, device, "current backend device");
    const ownership = await renderInterop.getDeviceOwnership(device);
    if (!ownership) fail("Device registration was lost.");
    if (interop?.proof?.deviceIdentity?.sameDevice === false) fail("Interop proof reports a device mismatch.");
    say(`Binding check ok: ${json({ ownership, path: "direct" })}`);
  } catch (error) { report(error); }
});
document.getElementById("dispose").addEventListener("click", async () => {
  try {
    if (renderer?.destroy) await renderer.destroy();
    if (physics?.destroy) await physics.destroy();
    say("Disposed physics/renderer resources created by this example.");
  } catch (error) { report(error); }
});

init().catch(report);
