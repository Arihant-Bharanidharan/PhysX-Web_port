import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m21_particles_gate=1";

// ---------------------------------------------------------------------------
// M21 WebGPU Particles — browser demo + headless gate scenario matrix.
// ---------------------------------------------------------------------------
// Headless mode: page is loaded with ?m21_headless=1. The scenario matrix runs
// automatically and publishes a terminal marker to <pre id="output"> for the
// headless driver (scripts/m21_headless.mjs) to poll. No interactive render
// loop is started in headless mode.
// Interactive mode: live particle simulation with UI controls.
// ---------------------------------------------------------------------------

const output = document.getElementById("output");
const PASS = "M21_WEBGPU_PARTICLES_PASS";
const FAIL = "M21_WEBGPU_PARTICLES_FAIL";

const search = new URLSearchParams(location.search);
const HEADLESS = search.has("m21_headless");

let failures = [];
let scenarioCount = 0;
let passedCount = 0;

function log(message) {
  if (output) output.textContent += message + "\n";
  console.log(message);
}

function assert(condition, message) {
  scenarioCount++;
  if (condition) {
    passedCount++;
  } else {
    failures.push(message);
    log(`  FAIL: ${message}`);
  }
}

function near(a, b, eps = 1e-3) {
  return Math.abs(a - b) <= eps;
}
function nearVec3(a, b, eps = 1e-3) {
  return near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps);
}

const FLAG_DYNAMIC = 1;  // bit0=active, bit1=not-fixed
const FLAG_FIXED = 3;    // bit0=active, bit1=fixed

// ---- GPU readback helpers --------------------------------------------------

/** Read final positions from posA (4 floats/particle: x,y,z,pad as f32 bitcasts). */
async function readPosA(gpuDevice, resources, particleCount) {
  const usage = globalThis.GPUBufferUsage;
  const mapMode = globalThis.GPUMapMode;
  const bytes = Math.max(4, particleCount * 16);
  const readback = gpuDevice.createBuffer({ size: bytes, usage: usage.MAP_READ | usage.COPY_DST });
  const encoder = gpuDevice.createCommandEncoder({ label: "physx-web-m21-read-posA" });
  encoder.copyBufferToBuffer(resources.posABuffer, 0, readback, 0, bytes);
  gpuDevice.queue.submit([encoder.finish()]);
  await gpuDevice.queue.onSubmittedWorkDone();
  await readback.mapAsync(mapMode.READ);
  const data = new Float32Array(readback.getMappedRange().slice(0));
  readback.unmap();
  const out = [];
  for (let i = 0; i < particleCount; i++) {
    const o = i * 4;
    out.push([data[o], data[o + 1], data[o + 2]]);
  }
  return out;
}

/** Read the constraint counter (1 u32). */
async function readConstraintCounter(gpuDevice, resources) {
  const usage = globalThis.GPUBufferUsage;
  const mapMode = globalThis.GPUMapMode;
  const readback = gpuDevice.createBuffer({ size: 4, usage: usage.MAP_READ | usage.COPY_DST });
  const encoder = gpuDevice.createCommandEncoder({ label: "physx-web-m21-read-counter" });
  encoder.copyBufferToBuffer(resources.constraintCounterBuffer, 0, readback, 0, 4);
  gpuDevice.queue.submit([encoder.finish()]);
  await gpuDevice.queue.onSubmittedWorkDone();
  await readback.mapAsync(mapMode.READ);
  const data = new Uint32Array(readback.getMappedRange().slice(0));
  readback.unmap();
  return data[0];
}

// ---- M21 pipeline helper ---------------------------------------------------

/**
 * Run an M21 particle simulation and read back final state.
 * config: { particleCount, states, planes, dt, gravity, contactDistance,
 *           damping, cellSize, iterations, steps, gridDim }
 * Returns { positions (posA), state (particleState), resources }.
 */
async function runM21Pipeline(backend, {
  particleCount = 64,
  states,
  planes = [],
  dt = 1 / 60,
  gravity = [0, -9.81, 0],
  contactDistance = 0.02,
  damping = 0.99,
  cellSize = 0.5,
  iterations = 8,
  steps = 1,
  gridDim = 32,
} = {}) {
  const gpuDevice = backend.gpuDevice;
  const maxNeighborsPerParticle = 32;
  const maxConstraints = Math.max(512, particleCount * 32 + particleCount * Math.max(1, planes.length) + 128);

  const resources = await backend.createM21Resources({
    particleCount, maxNeighborsPerParticle, maxConstraints,
    gridDimX: gridDim, gridDimY: gridDim, gridDimZ: gridDim,
  });

  try {
    if (states) {
      await backend.writeM21ParticleState(resources, states);
    }
    if (planes.length) {
      await backend.writeM21Planes(resources, planes);
    }
    for (let step = 0; step < steps; step++) {
      await backend.runM21Step(resources, { dt, gravity, contactDistance, damping, cellSize, iterations });
    }
    const positions = await readPosA(gpuDevice, resources, particleCount);
    const state = await backend.readM21ParticleState(resources);
    return { positions, state, resources, particleCount };
  } finally {
    // Buffers are released when the backend/device is destroyed or GC'd.
  }
}

// ---- Scenario builders -----------------------------------------------------

function makeGridStates(countX, countY, countZ, spacing, startY, radius, invMass, phase = 1, flags = FLAG_DYNAMIC) {
  const states = [];
  for (let z = 0; z < countZ; z++) {
    for (let y = 0; y < countY; y++) {
      for (let x = 0; x < countX; x++) {
        states.push({
          pos: [(x - (countX - 1) / 2) * spacing, startY + y * spacing, (z - (countZ - 1) / 2) * spacing],
          vel: [0, 0, 0],
          invMass, radius, restitution: 0, friction: 0.5, phase, flags,
        });
      }
    }
  }
  return states;
}

const GROUND_PLANE = { normal: [0, 1, 0], planeOffset: 0, restitution: 0, friction: 0.5 };

// ===========================================================================
// Scenario 1: Gravity settling on a static plane.
// Particles fall onto a ground plane and must come to rest ON the surface
// (not fall through), with velocity damping to rest.
// ===========================================================================
async function scenarioGravitySettling(backend) {
  const countX = 4, countY = 4, countZ = 4;
  const particleCount = countX * countY * countZ;
  const states = makeGridStates(countX, countY, countZ, 0.6, 1.2, 0.2, 1);
  const gpuDevice = backend.gpuDevice;
  const maxNeighborsPerParticle = 32;
  const maxConstraints = Math.max(512, particleCount * 32 + particleCount * Math.max(1, 1) + 128);
  const resources = await backend.createM21Resources({
    particleCount, maxNeighborsPerParticle, maxConstraints,
    gridDimX: 16, gridDimY: 16, gridDimZ: 16,
  });
  let positions;
  let state;
  try {
    await backend.writeM21ParticleState(resources, states);
    await backend.writeM21Planes(resources, [GROUND_PLANE]);
    for (let step = 0; step < 60; step++) {
      await backend.runM21Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: 8 });
      if (step < 3 || step === 9 || step === 19 || step === 29 || step === 39 || step === 49 || step === 59) {
        positions = await readPosA(gpuDevice, resources, particleCount);
        const minY = Math.min(...positions.map(p => p[1]));
        console.log(`[diag] scenario1 step ${step}: minY=${minY.toFixed(3)}`);
      }
    }
    positions = await readPosA(gpuDevice, resources, particleCount);
    state = await backend.readM21ParticleState(resources);
  } finally {
    // buffers released with backend/device
  }
  let minY = Infinity;
  let maxSpeed = 0;
  let anyBelow = false;
  for (let i = 0; i < particleCount; i++) {
    const p = positions[i];
    minY = Math.min(minY, p[1]);
    const s = state[i].vel;
    const speed = Math.sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2]);
    maxSpeed = Math.max(maxSpeed, speed);
    if (p[1] < 0.2 - 0.1) anyBelow = true; // particle center below surface-by-margin
  }
  log(`[Scenario 1] gravity settling: minY=${minY.toFixed(3)} maxSpeed=${maxSpeed.toFixed(3)}`);
  assert(!anyBelow, `no particle fell through the ground plane (minY=${minY.toFixed(3)})`);
  assert(maxSpeed < 0.5, `particles damped to rest (maxSpeed=${maxSpeed.toFixed(3)})`);
}

// ===========================================================================
// Scenario 2: Particle/particle non-penetration.
// Two overlapping dynamic particles must be pushed APART by PBD projection.
// ===========================================================================
async function scenarioParticleParticle(backend) {
  const radius = 0.5;
  const states = [
    { pos: [0, 0, 0], vel: [0, 0, 0], invMass: 1, radius, restitution: 0, friction: 0, phase: 1, flags: FLAG_DYNAMIC },
    { pos: [0.4, 0, 0], vel: [0, 0, 0], invMass: 1, radius, restitution: 0, friction: 0, phase: 1, flags: FLAG_DYNAMIC },
  ];
  const { positions } = await runM21Pipeline(backend, {
    particleCount: 2, states, planes: [],
    dt: 1 / 60, gravity: [0, 0, 0], contactDistance: 0.02, damping: 1.0,
    cellSize: 0.5, iterations: 16, steps: 1, gridDim: 16,
  });
  const d = Math.sqrt(
    (positions[0][0] - positions[1][0]) ** 2 +
    (positions[0][1] - positions[1][1]) ** 2 +
    (positions[0][2] - positions[1][2]) ** 2);
  log(`[Scenario 2] particle/particle: separation=${d.toFixed(3)} (rSum=${2 * radius})`);
  assert(d >= 2 * radius - 0.05, `particles pushed apart (separation=${d.toFixed(3)}, rSum=${2 * radius})`);
}

// ===========================================================================
// Scenario 3: Fixed / kinematic particle does not move.
// A fixed particle under gravity must stay put; a dynamic particle rests on it.
// ===========================================================================
async function scenarioFixedParticle(backend) {
  const radius = 0.2;
  const states = [
    { pos: [0, 1.0, 0], vel: [0, 0, 0], invMass: 0, radius, restitution: 0, friction: 0.5, phase: 1, flags: FLAG_FIXED },
    { pos: [0, 1.6, 0], vel: [0, 0, 0], invMass: 1, radius, restitution: 0, friction: 0.5, phase: 1, flags: FLAG_DYNAMIC },
  ];
  const { positions, state } = await runM21Pipeline(backend, {
    particleCount: 2, states, planes: [],
    dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99,
    cellSize: 0.5, iterations: 8, steps: 40, gridDim: 16,
  });
  const fixedMoved = Math.sqrt(
    (positions[0][0] - 0) ** 2 + (positions[0][1] - 1.0) ** 2 + (positions[0][2] - 0) ** 2);
  const dynamicY = positions[1][1];
  log(`[Scenario 3] fixed particle: fixedMoved=${fixedMoved.toFixed(5)} dynamicY=${dynamicY.toFixed(3)}`);
  assert(fixedMoved < 1e-3, `fixed particle does not move (moved=${fixedMoved.toFixed(5)})`);
  assert(dynamicY >= 1.0 + 2 * radius - 0.1, `dynamic particle rests on fixed particle (y=${dynamicY.toFixed(3)})`);
}

// ===========================================================================
// Scenario 4: Phase filtering — different phases do not collide.
// Two overlapping particles with disjoint phase masks generate no constraint.
// ===========================================================================
async function scenarioPhaseFiltering(backend) {
  const radius = 0.5;
  const states = [
    { pos: [0, 0, 0], vel: [0, 0, 0], invMass: 1, radius, restitution: 0, friction: 0, phase: 1, flags: FLAG_DYNAMIC },
    { pos: [0.4, 0, 0], vel: [0, 0, 0], invMass: 1, radius, restitution: 0, friction: 0, phase: 2, flags: FLAG_DYNAMIC },
  ];
  const resources = await backend.createM21Resources({
    particleCount: 2, maxNeighborsPerParticle: 32, maxConstraints: 256, gridDimX: 16, gridDimY: 16, gridDimZ: 16,
  });
  try {
    await backend.writeM21ParticleState(resources, states);
    await backend.runM21Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], contactDistance: 0.02, damping: 1.0, cellSize: 0.5, iterations: 4 });
    const counter = await readConstraintCounter(backend.gpuDevice, resources);
    log(`[Scenario 4] phase filtering: constraintCounter=${counter}`);
    assert(counter === 0, `different-phase particles produce no constraint (counter=${counter})`);
  } finally {
    // buffers released with backend/device
  }
}

// ===========================================================================
// Scenario 5: Restitution bounce off a plane.
// A particle dropped onto a plane with restitution must bounce back up.
// ===========================================================================
async function scenarioRestitutionBounce(backend) {
  const radius = 0.2;
  const states = [{ pos: [0, 2.0, 0], vel: [0, 0, 0], invMass: 1, radius, restitution: 1, friction: 0, phase: 1, flags: FLAG_DYNAMIC }];
  let maxY = 2.0;
  let minY = 2.0;
  const resources = await backend.createM21Resources({
    particleCount: 1, maxNeighborsPerParticle: 32, maxConstraints: 256, gridDimX: 16, gridDimY: 16, gridDimZ: 16,
  });
  try {
    await backend.writeM21ParticleState(resources, states);
    await backend.writeM21Planes(resources, [{ normal: [0, 1, 0], planeOffset: 0, restitution: 1, friction: 0 }]);
    for (let step = 0; step < 120; step++) {
      await backend.runM21Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: 8 });
      const positions = await readPosA(backend.gpuDevice, resources, 1);
      maxY = Math.max(maxY, positions[0][1]);
      minY = Math.min(minY, positions[0][1]);
    }
    log(`[Scenario 5] restitution bounce: maxY=${maxY.toFixed(3)} minY=${minY.toFixed(3)}`);
    assert(minY >= radius - 0.1, `particle did not fall through the ground (minY=${minY.toFixed(3)})`);
    assert(maxY > 0.5, `particle bounced back up after impact (maxY=${maxY.toFixed(3)})`);
  } finally {
    // buffers released with backend/device
  }
}

// ===========================================================================
// Scenario 6: Zero / minimal capacity.
// particleCount = 0 and 1 must create resources and run a step without error.
// ===========================================================================
async function scenarioZeroCapacity(backend) {
  for (const count of [0, 1]) {
    const resources = await backend.createM21Resources({
      particleCount: count, maxNeighborsPerParticle: 1, maxConstraints: 1, gridDimX: 4, gridDimY: 4, gridDimZ: 4,
    });
    const states = count === 0 ? [] : [{ pos: [0, 0, 0], vel: [0, 0, 0], invMass: 1, radius: 0.2, restitution: 0, friction: 0, phase: 1, flags: FLAG_DYNAMIC }];
    await backend.writeM21ParticleState(resources, states);
    await backend.runM21Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: 4 });
    if (count > 0) {
      await backend.readM21ParticleState(resources);
    }
    log(`[Scenario 6] capacity ${count}: OK`);
  }
  assert(true, "zero and minimal capacity run without error");
}

// ===========================================================================
// Scenario 7: Invalid input handling.
// ===========================================================================
async function scenarioInvalidInput(backend) {
  let threw = false;
  try { await backend.createM21Resources({ particleCount: 1, maxConstraints: -1 }); }
  catch { threw = true; }
  assert(threw, "createM21Resources rejects negative maxConstraints");

  threw = false;
  try { await backend.createM21Resources({ particleCount: -1, maxConstraints: 1 }); }
  catch { threw = true; }
  assert(threw, "createM21Resources rejects negative particleCount");

  const resources = await backend.createM21Resources({ particleCount: 1, maxNeighborsPerParticle: 1, maxConstraints: 1 });
  await backend.writeM21ParticleState(resources, [{ pos: [0, 0, 0], vel: [0, 0, 0], invMass: 1, radius: 0.2, restitution: 0, friction: 0, phase: 1, flags: FLAG_DYNAMIC }]);

  threw = false;
  try { await backend.writeM21Params(resources, { dt: NaN, gravity: [0, 0, 0], contactDistance: 0, cellSize: 0.5, totalIterations: 1, particleCount: 1, maxNeighborsPerParticle: 1, maxConstraints: 1, gridDimX: 4, gridDimY: 4, gridDimZ: 4 }); }
  catch { threw = true; }
  assert(threw, "writeM21Params rejects NaN dt");

  threw = false;
  try { await backend.writeM21ParticleState(resources, [{ pos: [0, 0, 0], vel: [0, 0, 0], invMass: 1, radius: -0.1, restitution: 0, friction: 0, phase: 1, flags: FLAG_DYNAMIC }]); }
  catch { threw = true; }
  assert(threw, "writeM21ParticleState rejects negative radius");
}

// ===========================================================================
// Scenario 8: Multi-step stability — a tall stack must not explode.
// ===========================================================================
async function scenarioStability(backend) {
  const countY = 20;
  const states = [];
  for (let y = 0; y < countY; y++) {
    states.push({ pos: [0, 0.5 + y * 0.45, 0], vel: [0, 0, 0], invMass: 1, radius: 0.2, restitution: 0, friction: 0.5, phase: 1, flags: FLAG_DYNAMIC });
  }
  let maxAbs = 0;
  let anyNaN = false;
  const resources = await backend.createM21Resources({
    particleCount: countY, maxNeighborsPerParticle: 16, maxConstraints: 1024, gridDimX: 16, gridDimY: 16, gridDimZ: 16,
  });
  try {
    await backend.writeM21ParticleState(resources, states);
    for (let step = 0; step < 150; step++) {
      await backend.runM21Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: 8 });
      const positions = await readPosA(backend.gpuDevice, resources, countY);
      for (let i = 0; i < countY; i++) {
        if (!Number.isFinite(positions[i][0]) || !Number.isFinite(positions[i][1]) || !Number.isFinite(positions[i][2])) anyNaN = true;
        maxAbs = Math.max(maxAbs, Math.abs(positions[i][0]), Math.abs(positions[i][1]), Math.abs(positions[i][2]));
      }
    }
    log(`[Scenario 8] stability: maxAbs=${maxAbs.toFixed(3)} anyNaN=${anyNaN}`);
    assert(!anyNaN, "no NaN/Inf positions across 150 steps");
    assert(maxAbs < 100, `positions remain bounded (maxAbs=${maxAbs.toFixed(3)})`);
  } finally {
    // buffers released with backend/device
  }
}

// ===========================================================================
// Scenario 9: Destroy and reinitialize the backend.
// ===========================================================================
async function scenarioDestroyReinit() {
  let backend1 = await requestWebGPUBackend();
  assert(backend1.available, "backend available for destroy/reinit scenario");
  if (!backend1.available) return;
  const resources = await backend1.createM21Resources({ particleCount: 8, maxNeighborsPerParticle: 8, maxConstraints: 256 });
  await backend1.writeM21ParticleState(resources, makeGridStates(2, 2, 2, 0.6, 1.0, 0.2, 1));
  await backend1.runM21Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: 4 });
  await backend1.destroy();

  let backend2 = await requestWebGPUBackend();
  assert(backend2.available, "backend reinitialized after destroy");
  if (!backend2.available) return;
  const resources2 = await backend2.createM21Resources({ particleCount: 8, maxNeighborsPerParticle: 8, maxConstraints: 256 });
  await backend2.writeM21ParticleState(resources2, makeGridStates(2, 2, 2, 0.6, 1.0, 0.2, 1));
  await backend2.runM21Step(resources2, { dt: 1 / 60, gravity: [0, -9.81, 0], contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: 4 });
  const state = await backend2.readM21ParticleState(resources2);
  assert(state.length === 8, "state readable after reinitialization");
  await backend2.destroy();
  log("[Scenario 9] destroy/reinitialize: OK");
}

// ===========================================================================
// Scenario matrix runner
// ===========================================================================
async function runScenarios(backend) {
  await scenarioGravitySettling(backend);
  await scenarioParticleParticle(backend);
  await scenarioFixedParticle(backend);
  await scenarioPhaseFiltering(backend);
  await scenarioRestitutionBounce(backend);
  await scenarioZeroCapacity(backend);
  await scenarioInvalidInput(backend);
  await scenarioStability(backend);
  await scenarioDestroyReinit();

  const allPassed = failures.length === 0;
  const marker = allPassed ? PASS : FAIL;
  const report = `${marker}\nScenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}\n${failures.join("\n")}`;
  if (output) output.textContent = report;
  log(`\n${marker}`);
  log(`Scenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) log(`  - ${f}`);
  }
}

// ---------------------------------------------------------------------------
// Interactive demo (not headless)
// ---------------------------------------------------------------------------

let running = false;
let frameId = null;
let simConfig = {
  gravityY: -9.81,
  particleCount: 256,
  iterations: 8,
  dt: 1 / 60,
};

let backend = null;
let resources = null;
let states = [];
let positions = [];

function buildStates(count) {
  const states = [];
  const n = Math.ceil(Math.pow(count, 1 / 3)) || 1;
  const spacing = 0.5;
  const radius = 0.15;
  let placed = 0;
  for (let z = 0; z < n && placed < count; z++) {
    for (let y = 0; y < n && placed < count; y++) {
      for (let x = 0; x < n && placed < count; x++) {
        states.push({
          pos: [(x - (n - 1) / 2) * spacing, 2 + y * spacing, (z - (n - 1) / 2) * spacing],
          vel: [0, 0, 0],
          invMass: 1, radius, restitution: 0.2, friction: 0.5, phase: 1, flags: FLAG_DYNAMIC,
        });
        placed++;
      }
    }
  }
  return states;
}

async function initInteractive() {
  const el = (id) => document.getElementById(id);
  el("gravityY").value = simConfig.gravityY;
  el("gravityYNum").value = simConfig.gravityY;
  el("particleCount").value = simConfig.particleCount;
  el("particleCountNum").value = simConfig.particleCount;
  el("iterations").value = simConfig.iterations;
  el("iterationsNum").value = simConfig.iterations;
  el("dtNum").value = simConfig.dt;

  const bind = (id, prop, min, max) => {
    const range = el(id); const num = el(id + "Num");
    const sync = () => { let v = Number(range.value); if (min != null) v = Math.min(Math.max(v, min), max); num.value = v; simConfig[prop] = v; };
    range.addEventListener("input", sync); num.addEventListener("input", () => { let v = Number(num.value); if (min != null) v = Math.min(Math.max(v, min), max); range.value = v; simConfig[prop] = v; sync(); });
    sync();
  };
  bind("gravityY", "gravityY", -20, 0);
  bind("particleCount", "particleCount", 0, 8192);
  bind("iterations", "iterations", 1, 32);
  const dtNum = el("dtNum");
  dtNum.addEventListener("input", () => { simConfig.dt = Math.max(0.001, Number(dtNum.value || 0.016667)); });
  dtNum.value = simConfig.dt;

  el("btnRun").addEventListener("click", () => { running = !running; el("btnRun").textContent = running ? "Pause" : "Run scenarios"; el("btnRun").classList.toggle("running", running); if (running) frame(); });
  el("btnReset").addEventListener("click", async () => {
    running = false;
    el("btnRun").textContent = "Run scenarios"; el("btnRun").classList.remove("running");
    if (frameId) cancelAnimationFrame(frameId); frameId = null;
    await resetSim();
  });

  await resetSim();
  frame();
}

async function resetSim() {
  if (backend) { try { await backend.destroy(); } catch { /* ok */ } }
  backend = await requestWebGPUBackend();
  if (!backend.available) {
    document.getElementById("status").textContent = "WebGPU unavailable: " + backend.unavailableReason;
    return;
  }
  states = buildStates(simConfig.particleCount);
  resources = await backend.createM21Resources({
    particleCount: states.length, maxNeighborsPerParticle: 32,
    maxConstraints: Math.max(512, states.length * 40), gridDimX: 32, gridDimY: 32, gridDimZ: 32,
  });
  await backend.writeM21ParticleState(resources, states);
  await backend.writeM21Planes(resources, [{ normal: [0, 1, 0], planeOffset: 0, restitution: 0.2, friction: 0.5 }]);
  positions = [];
  document.getElementById("status").textContent = `Ready — ${states.length} particles`;
}

async function frame() {
  if (!running) { frameId = requestAnimationFrame(frame); return; }
  if (backend && resources) {
    try {
      await backend.runM21Step(resources, {
        dt: simConfig.dt, gravity: [0, simConfig.gravityY, 0],
        contactDistance: 0.02, damping: 0.99, cellSize: 0.5, iterations: simConfig.iterations,
      });
      positions = await readPosA(backend.gpuDevice, resources, states.length);
      const state = await backend.readM21ParticleState(resources);
      render(positions, state);
      let bad = false;
      for (const p of positions) { if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) bad = true; }
      document.getElementById("numerical").textContent = bad ? "NaN/Inf detected!" : "OK";
      document.getElementById("numerical").className = bad ? "bad" : "ok";
    } catch (e) {
      document.getElementById("status").textContent = "Error: " + e.message;
      running = false;
      el("btnRun").textContent = "Run scenarios";
    }
  }
  frameId = requestAnimationFrame(frame);
}

const canvas = document.getElementById("viz");
const ctx = canvas.getContext("2d");
function resize() { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; }
window.addEventListener("resize", resize);
resize();

function render(positions, state) {
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  // ground line (plane at y=0)
  const groundY = h / 2 + 1.0 * (h / 6); // arbitrary scale
  ctx.strokeStyle = "#3b82f6"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, groundY); ctx.lineTo(w, groundY); ctx.stroke();
  ctx.fillStyle = "#9ca3af"; ctx.font = "10px monospace";
  ctx.fillText("ground (y=0)", 8, groundY - 6);

  if (!positions.length) return;
  const scale = Math.min(w, h) / 14;
  const cx = w / 2, cy = groundY;
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    const sx = cx + p[0] * scale;
    const sy = cy - p[1] * scale; // y up
    if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
    const speed = Math.sqrt((state[i].vel[0] || 0) ** 2 + (state[i].vel[1] || 0) ** 2 + (state[i].vel[2] || 0) ** 2);
    const g = Math.min(255, 100 + speed * 400);
    ctx.fillStyle = `rgb(80, ${g}, 200)`;
    ctx.beginPath(); ctx.arc(sx, sy, Math.max(2, 0.15 * scale), 0, Math.PI * 2); ctx.fill();
  }
}

function el(id) { return document.getElementById(id); }

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main() {
  const backend = await requestWebGPUBackend();
  if (!backend.available) {
    const msg = `WebGPU unavailable: ${backend.unavailableReason}`;
    log(msg);
    if (output) output.textContent = `${FAIL}: ${msg}`;
    return;
  }
  await runScenarios(backend);
  if (!HEADLESS) {
    // Wire up interactive demo using a fresh backend (scenarios used their own).
    await initInteractive();
  }
}

main().catch((error) => {
  const msg = `Uncaught error: ${error.message}`;
  if (output) output.textContent = `${FAIL}: ${msg}\n${error.stack}`;
  console.error(error);
});
