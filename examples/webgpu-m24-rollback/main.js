import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m24_rollback_demo=1";
import { runM24ScenarioMatrix } from "./scenarios.js";

// M24 Full Physics State Rollback. Headless mode executes the real-GPU
// checkpoint/restore/resim/branch scenario matrix and publishes its terminal
// marker as the FIRST output line. Interactive mode drives a real rollback
// scene: every frame is computed by WebGPU WGSL kernels, and checkpoints are
// versioned binary snapshots of the full GPU state — no JavaScript physics.

const output = document.getElementById("output");
const status = document.getElementById("status");
const numerical = document.getElementById("numerical");
const PASS = "M24_WEBGPU_ROLLBACK_PASS";
const FAIL = "M24_WEBGPU_ROLLBACK_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m24_headless");

let scenarioCount = 0;
let passedCount = 0;
const failures = [];
const reportLines = [];

function log(message) {
  if (output) output.textContent += `${message}\n`;
}

function note(message) {
  reportLines.push(message);
  log(message);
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
    log("M24: requesting a real WebGPU device…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsWebgpuRollback) throw new Error("M24 backend rollback feature flag is absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM24ScenarioMatrix(backend, { test, note });

    // Cleanup is part of the gate: a failure here must not leave a PASS marker.
    await backend.destroy();
    backend = null;

    const marker = failures.length === 0 ? PASS : FAIL;
    const report = [
      marker,
      `Scenarios: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "Checkpoints/restore/resim/branch: real WebGPU WGSL kernels over production GPU buffers",
      "Determinism: measured forward-vs-resim deviations are reported; no bitwise-equality or M25 determinism claim is made",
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
// Interactive demo: a real rollback scene with falling bodies and a ring of
// checkpoints. The canvas only visualises GPU state read back from the scene.
// ---------------------------------------------------------------------------

async function runInteractive() {
  const controls = {
    run: document.getElementById("run"),
    checkpoint: document.getElementById("checkpoint"),
    restore: document.getElementById("restore"),
    branch: document.getElementById("branch"),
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

  const dt = 1 / 60;
  let scene = await backend.createPhysicsScene({
    timestep: dt, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
    maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 4,
  });
  const ground = await scene.createBody({
    mass: 0, position: [0, -8, 0], shape: { type: "plane", normal: [0, 1, 0] },
  });
  const balls = [];
  const bodies = [];
  let checkpoints = [];
  let latest = null;

  async function seed() {
    for (const h of balls.splice(0)) await scene.destroyBody(h);
    balls.length = 0;
    for (let i = 0; i < 7; i++) {
      balls.push(await scene.createBody({
        mass: 1, position: [-6 + i * 2, 6 + (i % 3) * 2, 0],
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
    const stats = scene.getCheckpointStats();
    numerical.textContent = [
      `frame: ${scene.frame}  time: ${scene.time.toFixed(3)} s  generation: ${scene.sceneGeneration}`,
      `bodies: ${latest.bodies.length}  joints: ${latest.joints}  particles: ${latest.particles.length}  deformables: ${latest.deformables.length}`,
      `checkpoints: ${stats.liveCheckpoints}  captures: ${stats.captures}  restores: ${stats.restores}  resimSteps: ${stats.resimSteps}`,
      `bytes captured: ${stats.bytesCaptured}  peak: ${stats.peakMemoryBytes}  ring: ${stats.ring.count}/${stats.ring.budget} B`,
      `captureMs: ${stats.captureMs.toFixed(3)}  restoreMs: ${stats.restoreMs.toFixed(3)}`,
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
  controls.checkpoint.addEventListener("click", async () => {
    busy(true);
    try {
      const cp = await scene.createCheckpoint();
      checkpoints.push(cp);
      status.textContent = `Captured frame ${cp.frame} (${cp.bytes.byteLength} B).`;
      await refresh();
    } catch (error) {
      status.textContent = `Checkpoint failed: ${error}`;
    } finally {
      busy(false);
    }
  });
  controls.restore.addEventListener("click", async () => {
    busy(true);
    try {
      const cp = checkpoints[checkpoints.length - 1];
      if (!cp) throw new Error("no checkpoint yet");
      const result = await scene.restoreCheckpoint(cp);
      status.textContent = `Restored to frame ${result.frame}, generation ${result.sceneGeneration}.`;
      await refresh();
    } catch (error) {
      status.textContent = `Restore failed: ${error}`;
    } finally {
      busy(false);
    }
  });
  controls.branch.addEventListener("click", async () => {
    busy(true);
    try {
      const cp = checkpoints[checkpoints.length - 1];
      if (!cp) throw new Error("no checkpoint yet");
      const fork = scene.forkCheckpoint(cp);
      const second = await backend.createPhysicsScene({
        timestep: dt, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
        maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 4,
      });
      const forked = { ...fork, __m24Checkpoint: true, released: false, owner: second };
      await second.restoreCheckpoint(forked);
      for (let i = 0; i < 30; i++) await second.simulate();
      const a = await scene.getState();
      const b = await second.getState();
      const dy = Math.abs((a.bodies[0]?.posY ?? 0) - (b.bodies[0]?.posY ?? 0));
      status.textContent = `Branched scene advanced 30 steps; ΔY=${dy.toFixed(5)}.`;
      await second.destroy();
      await refresh();
    } catch (error) {
      status.textContent = `Branch failed: ${error}`;
    } finally {
      busy(false);
    }
  });
  controls.reset.addEventListener("click", async () => {
    busy(true);
    try {
      await scene.destroy();
      scene = await backend.createPhysicsScene({
        timestep: dt, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
        maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 4,
      });
      checkpoints = [];
      await seed();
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
  status.textContent = "WebGPU ready. Step the scene, capture a checkpoint, then restore or fork it.";
  await step(30);
}

if (HEADLESS) {
  runHeadless();
} else {
  runInteractive();
}
