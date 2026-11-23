import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m28_demo_backend=1";
import {
  initializeWebGPUDevice,
  createPhysicsScene,
  createRenderer,
  createRenderInterop,
} from "../../platform/web/m27_render_interop.js?m28_demo_render=1";
import { runM28ScenarioMatrix } from "./scenarios.js";

// M28 — user-defined WGSL physics kernels. Headless mode runs the real 36-scenario
// GPU acceptance matrix and publishes the terminal marker as the FIRST output
// line. Interactive mode registers/edits/enables kernels on a live GPU scene and
// renders the custom-changed physics through real M27 zero-copy bindings.

const output = document.getElementById("output");
const status = document.getElementById("status");
const numerical = document.getElementById("numerical");
const statsEl = document.getElementById("stats");
const determinismEl = document.getElementById("determinism");
const PASS = "M28_USER_WGSL_PHYSICS_PASS";
const FAIL = "M28_USER_WGSL_PHYSICS_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m28_headless");

let scenarioCount = 0;
let passedCount = 0;
const failures = [];
const reportLines = [];

function log(message) {
  if (output) output.textContent += `${message}\n`;
}
function note(message) { reportLines.push(message); }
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
    log("M28: requesting a real WebGPU device…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsUserPhysicsKernels) throw new Error("M28 kernel feature flag is absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM28ScenarioMatrix(backend, { test, note });
    await backend.destroy();
    backend = null;
    const marker = failures.length === 0 ? PASS : FAIL;
    output.textContent = [
      marker,
      `Scenarios: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "Production-integrated user WGSL physics kernels operating on real M20 rigid, M21 particle and M22 deformable state",
      "Capability-based ABI: read-only authoritative views, private staged contributions, trusted fixed-order apply; no raw handles exposed",
      "Determinism classified structurally (phase, read-only views, fixed order, no atomics/barriers/pointers); manifest flags are never trusted",
      "M24 checkpoints, M25 deterministic replay, M26 recording/import/replay, M27 zero-copy render interop all exercised with real kernels",
      ...reportLines,
      ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
  } catch (error) {
    try { await backend?.destroy(); } catch { /* preserve original failure */ }
    output.textContent = `${FAIL}\nFatal: ${error?.stack ?? error}`;
  }
}

// ---------------------------------------------------------------------------
// Interactive demo
// ---------------------------------------------------------------------------
const SAMPLES = {
  gravity: {
    label: "Rigid gravity modifier",
    resources: [{ name: "rigid-bodies" }, { name: "rigid-forces" }],
    outputs: [{ channel: "rigid.linearForce" }],
    phase: "force-contributions",
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let b = m28RigidBodies[i];
  if (b.invMass <= 0.0) { return; }
  m28RigidForces[i] = vec4<f32>(0.0, -m28Params[0], 0.0, 0.0);
}`,
    paramsResource: true,
  },
  vortex: {
    label: "Rigid vortex / attractor",
    resources: [{ name: "rigid-bodies" }, { name: "rigid-torques" }],
    outputs: [{ channel: "rigid.angularForce" }],
    phase: "force-contributions",
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let b = m28RigidBodies[i];
  if (b.invMass <= 0.0) { return; }
  let rel = vec2<f32>(b.posX, b.posZ);
  let r2 = max(dot(rel, rel), 0.25);
  let swirl = vec2<f32>(-rel.y, rel.x) * (m28Params[0] / r2);
  m28RigidTorques[i] = vec4<f32>(0.0, 0.0, swirl.x + swirl.y, 0.0);
}`,
    paramsResource: true,
  },
  particle: {
    label: "Particle attractor / wind",
    resources: [{ name: "particles" }, { name: "particle-forces" }],
    outputs: [{ channel: "particle.force" }],
    phase: "force-contributions",
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let p = m28Particles[i];
  let d = vec3<f32>(0.0, 2.0, 0.0) - vec3<f32>(p.posX, p.posY, p.posZ);
  let len = max(length(d), 0.25);
  m28ParticleForces[i] = vec4<f32>(d / len * m28Params[0], 0.0);
}`,
    paramsResource: true,
  },
  fem: {
    label: "FEM deformable force",
    resources: null, // filled with the live deformable id at registration
    outputs: null,
    phase: "force-contributions",
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let v = m28Vertices[i];
  if (v.invMass <= 0.0) { return; }
  m28VertexForces[i] = vec4<f32>(v.posY * m28Params[0], m28Params[0] * 0.25, 0.0, 0.0);
}`,
    paramsResource: true,
  },
  diagnostic: {
    label: "Read-only diagnostic (post-step)",
    resources: [{ name: "rigid-bodies" }, { name: "user-state", as: "m28Diag" }],
    outputs: [],
    phase: "post-step",
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let b = m28RigidBodies[i];
  m28Diag[i] = b.invMass;
}`,
    paramsResource: false,
  },
};

async function runInteractive() {
  const controls = {
    step: document.getElementById("step"), run: document.getElementById("run"), reset: document.getElementById("reset"),
    sample: document.getElementById("sample"), loadSample: document.getElementById("loadSample"),
    wgsl: document.getElementById("wgsl"), register: document.getElementById("register"),
    enable: document.getElementById("enable"), disable: document.getElementById("disable"),
    params: document.getElementById("params"), unregister: document.getElementById("unregister"),
    magnitude: document.getElementById("magnitude"),
  };
  const canvas = document.getElementById("viz");
  const sceneOpts = {
    timestep: 1 / 60, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
    maxJoints: 16, solverIterations: 6, particleCapacity: 16,
    maxNeighborsPerParticle: 16, maxParticleConstraints: 64,
    gridDim: [8, 8, 8], cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02,
    maxDeformables: 4, contactOffset: 0.02, gravity: [0, -9.81, 0],
    physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
  };
  let gpu, physics, renderer, interop, def;
  let running = false, raf = 0, version = 1, registeredId = null;
  let currentSample = "gravity";

  function deformableDesc() {
    const v = (pos, vel) => ({ pos, vel, invMass: 1, flags: 2 });
    return {
      vertices: [v([2, 3, 0], [0, -1, 0]), v([3, 3, 0], [0, 0, 0]),
        v([2, 4, 0], [1, 0, 0]), v([2, 3, 1], [0, 0, 1])],
      tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
      surfaceVertices: [v([2, 3, 0], [0, -1, 0]), v([3, 3, 0], [0, 0, 0]), v([2, 4, 0], [1, 0, 0])],
      surfaceTris: [{ indices: [0, 1, 2] }],
      gravity: [0, -2, 0], damping: 0.99, contactDistance: 0.02,
    };
  }
  async function seed() {
    await physics.createBody({ mass: 0, position: [0, -6, 0], shape: { type: "plane", normal: [0, 1, 0] } });
    for (let i = 0; i < 4; i++) {
      await physics.createBody({ mass: 1, position: [-3 + i * 2, 3 + (i % 2), 0],
        shape: { type: "sphere", radius: 0.55 }, restitution: 0.4 });
    }
    physics.spawnParticles([
      { position: [-0.6, 4, 0], velocity: [0.3, -0.2, 0], invMass: 1, radius: 0.12 },
      { position: [0.6, 4.4, 0], velocity: [-0.3, -0.2, 0], invMass: 1, radius: 0.12 },
    ]);
    def = physics.addDeformable(deformableDesc());
  }
  function resize() {
    const ratio = Math.min(2, devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }
  async function renderOnce() {
    await renderer.renderScene(interop, { validation: true, flush: true });
    const p = interop.proof;
    numerical.textContent = [
      `frame: ${physics.frame}   generation: ${p.generation.current} (valid=${p.generation.valid})`,
      `device: same=${p.deviceIdentity.sameDevice} ownership=${p.deviceIdentity.ownershipValid}`,
      `path: ${p.paths.used}  zeroCopy=${p.paths.zeroCopy}  draws=${p.drawCount}`,
      `hostReadbacks=${p.counters.hostReadbacks}  simToRenderCopies=${p.counters.simToRenderCopies}  stagingCopies=${p.counters.stagingCopies}`,
      `validationErrors=${p.counters.validationErrors}`,
    ].join("\n");
  }
  function refreshStats() {
    const s = physics.getKernelStats();
    const list = physics.listPhysicsKernels();
    statsEl.textContent = [
      `registered=${s.registeredNow} compiled=${s.compiled} cacheHits=${s.cacheHits}`,
      `dispatches=${s.dispatches} contributions=${s.contributions} rejections=${s.rejections}`,
      `deterministicRejections=${s.deterministicRejections} snapshots=${s.snapshots} restores=${s.restores}`,
      `compileMs=${s.compileMs.toFixed(2)} dispatchMs=${s.dispatchMs.toFixed(2)}`,
      ...list.map((k) => `  ${k.id} v${k.version} ${k.enabled ? "ON" : "off"} det=${k.deterministic} ${k.phases.join("+")}`),
    ].join("\n");
    const det = list.length && list.every((k) => k.deterministic);
    determinismEl.textContent = list.length === 0
      ? "no kernels registered — FAST/deterministic profile unchanged"
      : (det ? "STRUCTURAL_PHASE_READONLY_FIXED_ORDER — compatible" : "FAST-ONLY — rejects deterministic mode");
    determinismEl.className = list.length === 0 ? "" : (det ? "det-ok" : "det-bad");
  }
  function busy(flag) { for (const key of ["register", "enable", "disable", "params", "unregister"]) controls[key].disabled = flag; }
  function manifestFor(sample) {
    const cfg = SAMPLES[sample];
    let resources = cfg.resources.map((r) => ({ ...r }));
    let outputs = cfg.outputs.map((o) => ({ ...o }));
    if (sample === "fem") {
      resources = [{ name: "deformable-vertices", target: def.id }, { name: "deformable-forces", target: def.id }];
      outputs = [{ channel: `deformable.force.${def.id}`, target: def.id }];
    }
    if (cfg.paramsResource) resources.push({ name: "user-params" });
    return {
      id: "liveKernel", version, entryPoint: "m28Main", phase: cfg.phase,
      resources, outputs, workgroupSize: [64], dispatch: "capacity",
      paramCount: cfg.paramsResource ? 4 : 0, stateBytes: 256,
      source: controls.wgsl.value,
      description: cfg.label,
    };
  }
  function loadSample(name) {
    currentSample = name;
    controls.sample.value = name;
    controls.wgsl.value = SAMPLES[name].source;
    status.textContent = `Loaded sample: ${SAMPLES[name].label}. Press "Compile + Register".`;
  }

  try {
    gpu = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    physics = await createPhysicsScene({ device: gpu, ...sceneOpts });
    await seed();
    renderer = createRenderer({ device: gpu, canvas });
    interop = createRenderInterop({ device: gpu, physics, renderer });
    resize();
    addEventListener("resize", resize);
    await renderOnce();
    loadSample("gravity");
    refreshStats();
    status.textContent = "Live deterministic scene ready. Edit WGSL, compile, enable, and watch the render.";
  } catch (error) {
    status.textContent = `WebGPU initialization failed: ${error}`;
    output.textContent = String(error?.stack ?? error);
    return;
  }

  async function loop() {
    if (!running) return;
    await physics.step(1 / 60);
    await renderOnce();
    raf = requestAnimationFrame(loop);
  }
  controls.step.addEventListener("click", async () => {
    try { await physics.step(1 / 60); await renderOnce(); }
    catch (e) { status.textContent = `Step failed: ${e}`; }
  });
  controls.run.addEventListener("click", () => {
    running = !running;
    controls.run.textContent = running ? "Pause" : "Run";
    status.textContent = running ? "Running real GPU steps + renders…" : "Paused.";
    if (running) raf = requestAnimationFrame(loop); else cancelAnimationFrame(raf);
  });
  controls.loadSample.addEventListener("click", () => loadSample(controls.sample.value));
  controls.register.addEventListener("click", async () => {
    busy(true);
    try {
      await physics.registerPhysicsKernel(manifestFor(currentSample), { enable: false });
      registeredId = "liveKernel";
      status.textContent = `Registered ${SAMPLES[currentSample].label} v${version}. Click Enable.`;
    } catch (e) { status.textContent = `Compile/register failed: ${e.message ?? e}`; }
    finally { busy(false); refreshStats(); }
  });
  controls.enable.addEventListener("click", () => {
    try {
      if (!registeredId) { status.textContent = "Register a kernel first."; return; }
      physics.enablePhysicsKernel(registeredId);
      status.textContent = "Kernel enabled.";
    } catch (e) { status.textContent = `Enable failed: ${e.message ?? e}`; }
    finally { refreshStats(); }
  });
  controls.disable.addEventListener("click", () => {
    try { if (registeredId) physics.disablePhysicsKernel(registeredId); }
    catch (e) { status.textContent = `Disable failed: ${e.message ?? e}`; }
    finally { refreshStats(); }
  });
  controls.params.addEventListener("click", async () => {
    try {
      if (!registeredId) { status.textContent = "Register a kernel first."; return; }
      const mag = Number(controls.magnitude.value) || 0;
      physics.updatePhysicsKernelParams(registeredId, [mag, 0, 0, 0]);
      status.textContent = `Updated params[0]=${mag}.`;
    } catch (e) { status.textContent = `Param update failed: ${e.message ?? e}`; }
    finally { refreshStats(); }
  });
  controls.unregister.addEventListener("click", async () => {
    busy(true);
    try {
      if (registeredId) { physics.unregisterPhysicsKernel(registeredId); registeredId = null; version += 1; status.textContent = "Kernel unregistered."; }
    } catch (e) { status.textContent = `Unregister failed: ${e.message ?? e}`; }
    finally { busy(false); refreshStats(); }
  });
  controls.reset.addEventListener("click", async () => {
    running = false; cancelAnimationFrame(raf); controls.run.textContent = "Run";
    try {
      if (registeredId) { try { physics.unregisterPhysicsKernel(registeredId); } catch { /* gone */ } registeredId = null; }
      interop.destroy(); renderer.destroy(); await physics.destroy();
      gpu.unregisterDevice?.();
      gpu = await initializeWebGPUDevice({ powerPreference: "high-performance" });
      physics = await createPhysicsScene({ device: gpu, ...sceneOpts });
      await seed();
      renderer = createRenderer({ device: gpu, canvas });
      interop = createRenderInterop({ device: gpu, physics, renderer });
      await renderOnce();
      status.textContent = "Scene reset.";
    } catch (e) { status.textContent = `Reset failed: ${e}`; }
    finally { refreshStats(); }
  });
}

if (HEADLESS) runHeadless();
else runInteractive();
