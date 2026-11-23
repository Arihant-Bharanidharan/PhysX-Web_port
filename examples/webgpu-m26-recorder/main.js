import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m26_recorder_demo=1";
import { runM26ScenarioMatrix } from "./scenarios.js";

// M26 Full Physics Recorder / Replay. Headless mode runs the real 30-scenario
// GPU matrix and publishes the terminal marker as the FIRST output line.
// Interactive mode records a real deterministic scene, verifies Tier-A replay
// identity, and visualises replay state read back from the GPU scene.

const output = document.getElementById("output");
const status = document.getElementById("status");
const numerical = document.getElementById("numerical");
const PASS = "M26_PHYSICS_RECORDER_REPLAY_PASS";
const FAIL = "M26_PHYSICS_RECORDER_REPLAY_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m26_headless");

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
    log("M26: requesting a real WebGPU device…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsWebgpuRecording) throw new Error("M26 backend recording feature flag is absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM26ScenarioMatrix(backend, { test, note });
    await backend.destroy();
    backend = null;
    const marker = failures.length === 0 ? PASS : FAIL;
    const report = [
      marker,
      `Scenarios: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "Real WebGPU physics recorder/replay: versioned binary container, M24 checkpoint reuse, M25 canonical hashing; every replayed frame is a real deterministic step (no interpolation, no fabricated exact state)",
      "Mode A (deterministic): exact Tier-A canonical hash identity is a hard assertion; incompatible strict configs are explicitly rejected",
      "Mode B (state playback): nearest snapshot + ordered deterministic input replay with documented reconstruction; no fake interpolation",
      "Bounded memory, valid state transitions, stable frames, branch isolation, corruption/bounds/overflow validation, ownership/cleanup safety",
      "No JavaScript physics, no CPU duplicate world, no silent backend switching, no GPU readback on the recorded forward path",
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
// Interactive demo — a real deterministic scene, recorded and replayed on GPU.
// ---------------------------------------------------------------------------
async function runInteractive() {
  const controls = {
    record: document.getElementById("record"),
    verify: document.getElementById("verify"),
    seek: document.getElementById("seek"),
    branch: document.getElementById("branch"),
    reset: document.getElementById("reset"),
  };
  const canvas = document.getElementById("viz");
  const context = canvas.getContext("2d");
  const sceneOpts = {
    timestep: 1 / 60, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
    maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 0,
    physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
  };
  let backend, scene, replay, recording, handles = [];
  let latest = null;

  async function seed() {
    handles = [];
    handles.push(await scene.createBody({ mass: 0, position: [0, -6, 0],
      shape: { type: "plane", normal: [0, 1, 0] } }));
    for (let i = 0; i < 5; i++) {
      handles.push(await scene.createBody({ mass: 1,
        position: [-4 + i * 2, 4 + (i % 2), 0],
        shape: { type: "sphere", radius: 0.55 }, restitution: 0.35,
        staticFriction: 0.4, dynamicFriction: 0.3 }));
    }
  }
  function resize() {
    const ratio = devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    context.clearRect(0, 0, w, h);
    const scale = Math.min(w / 20, h / 20);
    const project = (p) => [w * 0.5 + p[0] * scale, h * 0.55 - p[1] * scale];
    context.strokeStyle = "#475569"; context.lineWidth = 1;
    const g = project([0, -6]);
    context.beginPath(); context.moveTo(0, g[1]); context.lineTo(w, g[1]); context.stroke();
    if (!latest) return;
    for (const b of latest.bodies) {
      const p = project([b.posX, b.posY]);
      context.fillStyle = replay ? "#34d399" : "#38bdf8";
      context.beginPath(); context.arc(p[0], p[1], 0.55 * scale, 0, Math.PI * 2); context.fill();
    }
  }
  async function refresh() {
    const owner = replay ? replay.scene : scene;
    latest = await owner.getState();
    draw();
    const h = await owner.hashState();
    numerical.textContent = [
      `source: ${replay ? "REPLAY" : "LIVE"}  frame: ${replay ? replay.frame : scene.frame}`,
      `totalStateHash: ${h.totalStateHash}`,
      `bodies: ${latest.bodies.length}  joints: ${latest.joints}`,
      recording ? `recording: events=${recording.eventCount} cps=${recording.checkpointCount} bytes=${recording.bytesAccounted}` : "",
    ].filter(Boolean).join("\n");
  }
  function busy(flag) { for (const b of Object.values(controls)) b.disabled = flag; }

  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
  } catch (error) {
    status.textContent = `WebGPU initialization failed: ${error}`;
    output.textContent = String(error?.stack ?? error);
    return;
  }
  scene = await backend.createPhysicsScene(sceneOpts);
  await seed();
  addEventListener("resize", resize);
  resize();
  await refresh();
  status.textContent = "WebGPU recorder ready. Record a session, verify Tier A, then seek/branch.";

  controls.record.addEventListener("click", async () => {
    busy(true); status.textContent = "Recording 120 real GPU frames…";
    try {
      recording = scene.createRecorder({ checkpointInterval: 30, hashInterval: 1, mode: "deterministic" });
      await recording.start();
      for (let f = 0; f < 120; f++) {
        const inputs = f % 10 === 0 ? [{ body: handles[1 + (f / 10) % 5], impulse: [0.2, 0, 0], angularImpulse: [0, 0, 0] }] : [];
        await scene.simulate(1 / 60, inputs);
      }
      await recording.stop();
      recording.bytes = await recording.export();
      status.textContent = `Recorded ${recording.bytes.byteLength} B; ${recording.eventCount} events.`;
    } catch (e) { status.textContent = `Record failed: ${e}`; }
    finally { busy(false); await refresh(); }
  });
  controls.verify.addEventListener("click", async () => {
    busy(true); status.textContent = "Re-simulating and comparing canonical hashes…";
    try {
      if (!recording?.bytes) throw new Error("record first");
      replay = await backend.loadRecording(recording.bytes);
      const r = await replay.verifyDeterministic();
      status.textContent = r.found ? `DIVERGED at frame ${r.frame}` : `Tier A PASS: ${r.framesVerified} frames bitwise-identical`;
    } catch (e) { status.textContent = `Verify failed: ${e}`; }
    finally { busy(false); await refresh(); }
  });
  controls.seek.addEventListener("click", async () => {
    busy(true);
    try {
      if (!replay) throw new Error("verify first to create a replay");
      await replay.seek(Math.min(120, replay.finalFrame));
      status.textContent = `Seeked to frame ${replay.frame}.`;
    } catch (e) { status.textContent = `Seek failed: ${e}`; }
    finally { busy(false); await refresh(); }
  });
  controls.branch.addEventListener("click", async () => {
    busy(true);
    try {
      if (!replay) throw new Error("verify first to create a replay");
      const b = await replay.branchFrom(60);
      status.textContent = `Branch at frame ${b.frame} (independent scene).`;
      await b.destroy();
    } catch (e) { status.textContent = `Branch failed: ${e}`; }
    finally { busy(false); }
  });
  controls.reset.addEventListener("click", async () => {
    busy(true);
    try {
      if (replay) { await replay.destroy(); replay = null; }
      await scene.destroy();
      recording = null;
      scene = await backend.createPhysicsScene(sceneOpts);
      await seed();
      status.textContent = "Scene reset.";
    } catch (e) { status.textContent = `Reset failed: ${e}`; }
    finally { busy(false); await refresh(); }
  });
}

if (HEADLESS) runHeadless();
else runInteractive();
