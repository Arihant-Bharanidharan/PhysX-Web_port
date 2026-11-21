import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m25_determinism_demo=1";
import { runM25ScenarioMatrix } from "./scenarios.js";

// M25 Deterministic-Oriented Physics Backend. Headless mode executes the real
// GPU scenario matrix and publishes its terminal marker as the FIRST output
// line. Interactive mode drives a real deterministic scene: every frame is
// computed by WebGPU WGSL kernels on the race-free scatter/gather path; the
// canvas only visualises GPU state read back from the scene. No JavaScript
// physics, no CPU fallback, no precision-only substitute.

const output = document.getElementById("output");
const status = document.getElementById("status");
const numerical = document.getElementById("numerical");
const PASS = "M25_WEBGPU_DETERMINISM_PASS";
const FAIL = "M25_WEBGPU_DETERMINISM_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m25_headless");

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
    log("M25: requesting a real WebGPU device…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsWebgpuDeterminism) throw new Error("M25 backend determinism feature flag is absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM25ScenarioMatrix(backend, { test, note });

    // Cleanup is part of the gate: a failure here must not leave a PASS marker.
    await backend.destroy();
    backend = null;

    const marker = failures.length === 0 ? PASS : FAIL;
    const report = [
      marker,
      `Scenarios: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "Real WebGPU WGSL deterministic forward path: uniquely-owned contribution records + fixed-order gather; no CPU/JS physics fallback, no precision-only substitute, no disabled physics, no dropped contacts",
      "Tier A (same-device bitwise): MANDATORY and asserted — identical deterministic scenes produce identical canonical TotalStateHash; any mismatch fails this gate",
      "Tier B (cross-device numerical): investigated and measured, never guaranteed or fabricated",
      "Tier C (cross-backend): differences reported only, never conflated with bitwise/numerical/physical/stability claims",
      "Canonical state hashing excludes padding and scratch; exact hash is distinct from physical/numerical comparison",
      ...reportLines,
      ...failures.map((failure) => `FAILURE: ${failure}`),
    ].join("\n");
    output.textContent = report;
  } catch (error) {
    try { await backend?.destroy(); } catch { /* preserve the original failure */ }
    output.textContent = `${FAIL}\nFatal: ${error?.stack ?? error}`;
  }
}

// ---------------------------------------------------------------------------
// Interactive demo: a real deterministic scene with falling bodies. The canvas
// only visualises GPU state read back from the scene.
// ---------------------------------------------------------------------------

async function runInteractive() {
  const controls = {
    run: document.getElementById("run"),
    hash: document.getElementById("hash"),
    checkpoint: document.getElementById("checkpoint"),
    resim: document.getElementById("resim"),
    reset: document.getElementById("reset"),
  };
  const canvas = document.getElementById("viz");
  const context = canvas.getContext("2d");
  let backend;
  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
  } catch (error) {
    status.textContent = `WebGPU initialization failed: ${error}`;
    output.textContent = String(error?.stack ?? error);
    return;
  }

  const sceneOpts = {
    timestep: 1 / 60, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
    maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 0,
    physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
  };
  let scene = await backend.createPhysicsScene(sceneOpts);
  const ground = await scene.createBody({
    mass: 0, position: [0, -8, 0], shape: { type: "plane", normal: [0, 1, 0] },
  });
  const balls = [];
  let latest = null;
  let checkpoint = null;

  async function seed() {
    for (const h of balls.splice(0)) await scene.destroyBody(h);
    for (let i = 0; i < 7; i++) {
      const rng = scene.createSeededRng(i * 4);
      balls.push(await scene.createBody({
        mass: 1, position: [-6 + i * 2, 6 + (i % 3) * 2 + rng.next() * 0.001, 0],
        shape: { type: "sphere", radius: 0.55 },
        restitution: 0.35, staticFriction: 0.4, dynamicFriction: 0.3,
      }));
    }
  }
  await seed();

  function resize() {
    const ratio = devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }

  function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    context.clearRect(0, 0, width, height);
    const scale = Math.min(width / 20, height / 20);
    const project = (p) => [width * 0.5 + p[0] * scale, height * 0.52 - p[1] * scale];
    context.strokeStyle = "#475569";
    context.lineWidth = 1;
    context.beginPath();
    const g = project([0, -8]);
    context.moveTo(0, g[1]); context.lineTo(width, g[1]); context.stroke();
    if (!latest) return;
    for (const b of latest.bodies) {
      const p = project([b.posX, b.posY]);
      context.fillStyle = "#38bdf8";
      context.beginPath(); context.arc(p[0], p[1], 0.55 * scale, 0, Math.PI * 2); context.fill();
    }
  }

  async function refresh() {
    latest = await scene.getState();
    draw();
    const h = await scene.hashState();
    numerical.textContent = [
      `frame: ${scene.frame}  time: ${scene.time.toFixed(3)} s  generation: ${scene.sceneGeneration}`,
      `bodies: ${latest.bodies.length}  joints: ${latest.joints}`,
      `mode: ${h.physicsMode ?? scene.getDeterminismProfile().mode}  seed: 0x${scene.getDeterminismProfile().seed.toString(16)}`,
      `totalStateHash: ${h.totalStateHash}`,
      `rigidHash: ${h.rigidHash}`,
      `constraintHash: ${h.constraintHash}`,
      `sceneHash: ${h.sceneHash}`,
    ].join("\n");
  }

  function busy(flag) {
    for (const button of Object.values(controls)) button.disabled = flag;
  }

  async function step(n) {
    busy(true);
    status.textContent = `Simulating ${n} frames on GPU…`;
    try {
      for (let i = 0; i < n; i++) await scene.simulate();
      await refresh();
      status.textContent = `Advanced to frame ${scene.frame}.`;
    } catch (error) {
      status.textContent = `Step failed: ${error}`;
    } finally {
      busy(false);
    }
  }

  controls.run.addEventListener("click", () => step(60));
  controls.hash.addEventListener("click", async () => {
    await refresh();
    status.textContent = "Canonical state hash refreshed.";
  });
  controls.checkpoint.addEventListener("click", async () => {
    busy(true);
    try {
      checkpoint = await scene.createCheckpoint();
      status.textContent = `Captured frame ${checkpoint.frame} (${checkpoint.bytes.byteLength} B).`;
      await refresh();
    } catch (error) {
      status.textContent = `Checkpoint failed: ${error}`;
    } finally {
      busy(false);
    }
  });
  controls.resim.addEventListener("click", async () => {
    busy(true);
    try {
      if (!checkpoint) throw new Error("no checkpoint yet");
      const target = scene.frame;
      const hashA = (await scene.hashState()).totalStateHash;
      await scene.restoreCheckpoint(checkpoint);
      for (let i = checkpoint.frame; i < target; i++) await scene.simulate();
      const hashB = (await scene.hashState()).totalStateHash;
      status.textContent = `Hash A ${hashA} / B ${hashB} / ${hashA === hashB ? "BITWISE MATCH" : "MISMATCH"}.`;
      await refresh();
    } catch (error) {
      status.textContent = `Resim failed: ${error}`;
    } finally {
      busy(false);
    }
  });
  controls.reset.addEventListener("click", async () => {
    busy(true);
    try {
      await scene.destroy();
      scene = await backend.createPhysicsScene(sceneOpts);
      await seed();
      checkpoint = null;
      status.textContent = "Scene reset.";
      await refresh();
    } catch (error) {
      status.textContent = `Reset failed: ${error}`;
    } finally {
      busy(false);
    }
  });

  addEventListener("resize", resize);
  resize();
  await refresh();
  status.textContent = "WebGPU deterministic path ready. Step, checkpoint, then restore + resim.";
  await step(30);
}

if (HEADLESS) {
  runHeadless();
} else {
  runInteractive();
}
