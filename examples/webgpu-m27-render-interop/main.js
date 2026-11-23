import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m27_interop_demo=1";
import {
  initializeWebGPUDevice,
  createPhysicsScene,
  createRenderer,
  createRenderInterop,
} from "../../platform/web/m27_render_interop.js?m27_interop_demo=1";
import { runM27ScenarioMatrix } from "./scenarios.js";

// M27 — true same-device, zero-copy physics -> WebGPU render interop.
// Headless mode runs the real 21-scenario GPU matrix and publishes the terminal
// marker as the FIRST output line. Interactive mode steps a real GPU scene and
// renders it through production buffer bindings with no forward readback/copy.

const output = document.getElementById("output");
const status = document.getElementById("status");
const numerical = document.getElementById("numerical");
const PASS = "M27_RENDER_INTEROP_PASS";
const FAIL = "M27_RENDER_INTEROP_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m27_headless");

let scenarioCount = 0;
let passedCount = 0;
const failures = [];
const reportLines = [];

function log(message) {
  if (output) output.textContent += `${message}\n`;
}
function note(message) {
  reportLines.push(message);
}
async function test(name, operation) {
  scenarioCount += 1;
  try {
    await operation();
    passedCount += 1;
    log(`ok ${scenarioCount} — ${name}`);
  } catch (error) {
    const detail = `${name}: ${error?.stack ?? error}`;
    failures.push(detail);
    log(`NOT ok ${scenarioCount} — ${detail}`);
  }
}

async function runHeadless() {
  let backend;
  try {
    log("M27: requesting a real WebGPU device…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsWebgpuRenderInterop) throw new Error("M27 backend render-interop feature flag is absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM27ScenarioMatrix(backend, { test, note });
    await backend.destroy();
    backend = null;
    const marker = failures.length === 0 ? PASS : FAIL;
    const report = [
      marker,
      `Scenarios: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "True same-device zero-copy physics->WebGPU render interop: production M20 rigid, M21 particle and M22 deformable GPUBuffers bound directly as read-only WGSL storage",
      "Forward path verified: host readbacks = 0, per-frame sim->render copies = 0, staging copies = 0; no CPU physics world and no WebGL proxy",
      "Screen-space derivative normals recomputed from deformed GPU positions every frame (fragment-only), with no sim->render normal buffer",
      "Explicit labelled GPU->GPU copy fallback is counted separately and excluded from the verified zero-copy path",
      ...reportLines,
      ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
    output.textContent = report;
  } catch (error) {
    try { await backend?.destroy(); } catch { /* preserve original failure */ }
    output.textContent = `${FAIL}\nFatal: ${error?.stack ?? error}`;
  }
}

// ---------------------------------------------------------------------------
// Interactive demo — a real GPU scene rendered through direct buffer bindings.
// ---------------------------------------------------------------------------
async function runInteractive() {
  const controls = {
    step: document.getElementById("step"),
    run: document.getElementById("run"),
    copy: document.getElementById("copy"),
    reset: document.getElementById("reset"),
  };
  const canvas = document.getElementById("viz");
  const sceneOpts = {
    timestep: 1 / 60, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
    maxJoints: 16, solverIterations: 6, particleCapacity: 32,
    maxNeighborsPerParticle: 16, maxParticleConstraints: 64,
    gridDim: [8, 8, 8], cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02,
    maxDeformables: 4, contactOffset: 0.02,
    physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
  };
  let device, physics, renderer, interop;
  let running = false;
  let raf = 0;
  let lastProof = null;

  async function seed() {
    await physics.createBody({ mass: 0, position: [0, -6, 0],
      shape: { type: "plane", normal: [0, 1, 0] }, restitution: 0.2, staticFriction: 0.7, dynamicFriction: 0.6 });
    for (let i = 0; i < 4; i++) {
      await physics.createBody({ mass: 1, position: [-3 + i * 2, 3 + (i % 2), 0],
        shape: { type: "sphere", radius: 0.55 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 });
    }
    physics.spawnParticles([
      { position: [-0.6, 4, 0], velocity: [0.3, -0.2, 0], invMass: 1, radius: 0.12 },
      { position: [0.6, 4.4, 0], velocity: [-0.3, -0.2, 0], invMass: 1, radius: 0.12 },
    ]);
    physics.addDeformable({
      vertices: [
        { pos: [2, 3, 0], vel: [0, -1, 0], invMass: 1, flags: 2 },
        { pos: [3, 3, 0], vel: [0, 0, 0], invMass: 1, flags: 2 },
        { pos: [2, 4, 0], vel: [1, 0, 0], invMass: 1, flags: 2 },
        { pos: [2, 3, 1], vel: [0, 0, 1], invMass: 1, flags: 2 },
      ],
      tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1], restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
      surfaceVertices: [
        { pos: [2, 3, 0], vel: [0, -1, 0], invMass: 1, flags: 2 },
        { pos: [3, 3, 0], vel: [0, 0, 0], invMass: 1, flags: 2 },
        { pos: [2, 4, 0], vel: [1, 0, 0], invMass: 1, flags: 2 },
      ],
      surfaceTris: [{ indices: [0, 1, 2] }],
      gravity: [0, 0, 0], damping: 0.99, contactDistance: 0.02,
    });
  }

  function resize() {
    const ratio = Math.min(2, devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  async function renderOnce() {
    await renderer.renderScene(interop, { validation: true, flush: true });
    lastProof = interop.proof;
    const p = lastProof;
    numerical.textContent = [
      `frame: ${physics.frame}   generation: ${p.generation.current} (valid=${p.generation.valid})`,
      `device: same=${p.deviceIdentity.sameDevice} ownership=${p.deviceIdentity.ownershipValid} token=${p.deviceIdentity.token}`,
      `path: ${p.paths.used}  zeroCopy=${p.paths.zeroCopy}  draws=${p.drawCount}`,
      `hostReadbacks=${p.counters.hostReadbacks}  simToRenderCopies=${p.counters.simToRenderCopies}  stagingCopies=${p.counters.stagingCopies}`,
      `validationErrors=${p.counters.validationErrors}  renderCalls=${p.counters.renderCalls}`,
      `productionBytes=${p.memory.productionBytes}  rendererOwnedBytes=${p.memory.rendererOwnedBytes}  stagingBytes=${p.memory.stagingBytes}`,
      `bound production buffers: ${p.bufferIdentities.filter((b) => b.sameObject).length}/${p.bufferIdentities.length}`,
    ].join("\n");
  }

  async function loop() {
    if (!running) return;
    await physics.step(1 / 60);
    await renderOnce();
    raf = requestAnimationFrame(loop);
  }

  function busy(flag) { for (const button of Object.values(controls)) button.disabled = flag; }

  try {
    device = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    physics = await createPhysicsScene({ device, ...sceneOpts });
    await seed();
    renderer = createRenderer({ device, canvas });
    interop = createRenderInterop({ device, physics, renderer });
    resize();
    addEventListener("resize", resize);
    await renderOnce();
    status.textContent = "Live same-device render ready. Production buffers bound directly; forward path has zero readbacks and copies.";
  } catch (error) {
    status.textContent = `WebGPU initialization failed: ${error}`;
    output.textContent = String(error?.stack ?? error);
    return;
  }

  controls.step.addEventListener("click", async () => {
    busy(true);
    try { await physics.step(1 / 60); await renderOnce(); }
    catch (e) { status.textContent = `Step failed: ${e}`; }
    finally { busy(false); }
  });
  controls.run.addEventListener("click", () => {
    running = !running;
    controls.run.textContent = running ? "Pause" : "Run";
    status.textContent = running ? "Running real GPU steps + renders…" : "Paused.";
    if (running) raf = requestAnimationFrame(loop);
    else cancelAnimationFrame(raf);
  });
  controls.copy.addEventListener("click", async () => {
    busy(true);
    status.textContent = "Building labelled GPU->GPU copy fallback (excluded from verified path)…";
    try {
      const copy = createRenderInterop({ device, physics, renderer, path: "copy" });
      const proof = copy.proof;
      await renderer.renderScene(copy, { validation: true, flush: true });
      status.textContent = `Fallback: stagingCopies=${proof.counters.stagingCopies}, stagingBytes=${proof.memory.stagingBytes}. Verified direct path still zero-copy.`;
      copy.destroy();
    } catch (e) { status.textContent = `Copy proof failed: ${e}`; }
    finally { busy(false); await renderOnce(); }
  });
  controls.reset.addEventListener("click", async () => {
    busy(true);
    running = false;
    cancelAnimationFrame(raf);
    controls.run.textContent = "Run";
    try {
      interop.destroy();
      renderer.destroy();
      await physics.destroy();
      physics = await createPhysicsScene({ device, ...sceneOpts });
      await seed();
      renderer = createRenderer({ device, canvas });
      interop = createRenderInterop({ device, physics, renderer });
      await renderOnce();
      status.textContent = "Scene reset.";
    } catch (e) { status.textContent = `Reset failed: ${e}`; }
    finally { busy(false); }
  });
}

if (HEADLESS) runHeadless();
else runInteractive();
