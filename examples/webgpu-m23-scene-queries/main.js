import PhysXWebModule from "../../build/wasm/physx-web.js";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m23_scene_queries_demo=1";
import { NativeQueryOracle } from "./native_oracle.js";
import { runM23ScenarioMatrix } from "./scenarios.js";

// M23 WebGPU Scene Queries. Headless mode executes the real GPU/native
// differential matrix and publishes its terminal marker as the FIRST output
// line. Interactive mode renders hit points and normals returned by the GPU,
// not a JavaScript scene-query imitation.

const output = document.getElementById("output");
const status = document.getElementById("status");
const numerical = document.getElementById("numerical");
const PASS = "M23_WEBGPU_SCENE_QUERIES_PASS";
const FAIL = "M23_WEBGPU_SCENE_QUERIES_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m23_headless");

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
  let oracle;
  try {
    log("M23: requesting a real WebGPU device and native PhysX WASM oracle…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsWebgpuSceneQueries) throw new Error("M23 backend feature flag is absent");
    const module = await PhysXWebModule({
      locateFile: (path) => new URL(`../../build/wasm/${path}`, import.meta.url).href,
    });
    oracle = new NativeQueryOracle(module);
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM23ScenarioMatrix(backend, oracle, { test, note });

    // Cleanup is part of the gate: a failure here must not leave a PASS marker.
    oracle.close();
    oracle = null;
    await backend.destroy();
    backend = null;

    const marker = failures.length === 0 ? PASS : FAIL;
    const report = [
      marker,
      `Scenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}`,
      "Raycasts/Sweeps/Overlaps: real WebGPU WGSL kernels; native oracle: synchronous PhysX WASM",
      "Convex/mesh/heightfield target rows: explicitly classified unsupported, not counted as geometry parity",
      ...reportLines,
      ...failures.map((failure) => `FAILURE: ${failure}`),
    ].join("\n");
    output.textContent = report;
  } catch (error) {
    try { oracle?.close(); } catch { /* preserve the original failure */ }
    try { await backend?.destroy(); } catch { /* preserve the original failure */ }
    output.textContent = `${FAIL}\nFatal: ${error?.stack ?? error}`;
  }
}

// ---------------------------------------------------------------------------
// Interactive demo: every red hit and yellow normal below comes directly from
// the versioned M23 hit records read back from WebGPU.
// ---------------------------------------------------------------------------

function quatZ(angle) {
  return [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
}

async function runInteractive() {
  const button = document.getElementById("run");
  const canvas = document.getElementById("viz");
  const context = canvas.getContext("2d");
  button.disabled = true;
  let backend;
  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
  } catch (error) {
    status.textContent = `WebGPU initialization failed: ${error}`;
    output.textContent = String(error?.stack ?? error);
    return;
  }

  const shapes = [
    { type: "box", actorId: 11, position: [0, 0, 0], halfExtents: [1.2, 2, 1] },
    { type: "sphere", actorId: 12, actorType: "dynamic", position: [6, 1, 0], radius: 1.5 },
    { type: "capsule", actorId: 13, position: [-6, -0.5, 0], radius: 0.75, halfHeight: 1.5 },
    { type: "box", actorId: 14, position: [3, 6, 0], rotation: quatZ(Math.PI / 4), halfExtents: [1.5, 0.6, 1] },
    { type: "plane", actorId: 15, position: [0, -5, 0], rotation: quatZ(Math.PI / 2) },
  ];
  const scene = backend.createM23Scene({ shapes, hitCapacity: 256, pairCapacity: 4096 });
  const rayQueries = Array.from({ length: 10 }, (_, i) => ({
    origin: [-13, -4 + i * 1.25, 0], direction: [1, 0, 0], maxDistance: 28,
  }));
  const sweepQuery = {
    origin: [-11, 8, 0], direction: [1, -0.22, 0], maxDistance: 25,
    geom: "sphere", radius: 0.65,
  };
  const overlapQueries = [
    { origin: [0, 0, 0], geom: "sphere", radius: 2.5, maxHits: 8 },
    { origin: [6, 1, 0], geom: "box", halfExtents: [2, 2, 2], rotation: quatZ(0.3), maxHits: 8 },
  ];
  let latest = null;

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
    const scale = Math.min(width / 32, height / 22);
    const project = (p) => [width * 0.5 + p[0] * scale, height * 0.52 - p[1] * scale];
    context.lineWidth = 1.25;
    context.strokeStyle = "#475569";
    context.beginPath();
    for (let x = -15; x <= 15; x += 5) {
      const a = project([x, -8]), b = project([x, 11]);
      context.moveTo(...a); context.lineTo(...b);
    }
    for (let y = -5; y <= 10; y += 5) {
      const a = project([-16, y]), b = project([16, y]);
      context.moveTo(...a); context.lineTo(...b);
    }
    context.stroke();

    // Static target rendering is only scene context; query hits are drawn from
    // `latest` below and are never inferred from these canvas primitives.
    for (const shape of shapes) {
      const p = project(shape.position);
      context.strokeStyle = shape.actorType === "dynamic" ? "#4ade80" : "#94a3b8";
      context.fillStyle = "rgb(148 163 184 / 10%)";
      context.beginPath();
      if (shape.type === "sphere") {
        context.arc(p[0], p[1], shape.radius * scale, 0, Math.PI * 2);
      } else if (shape.type === "box") {
        context.rect(p[0] - shape.halfExtents[0] * scale, p[1] - shape.halfExtents[1] * scale,
          2 * shape.halfExtents[0] * scale, 2 * shape.halfExtents[1] * scale);
      } else if (shape.type === "capsule") {
        context.roundRect(p[0] - (shape.halfHeight + shape.radius) * scale,
          p[1] - shape.radius * scale, 2 * (shape.halfHeight + shape.radius) * scale,
          2 * shape.radius * scale, shape.radius * scale);
      } else {
        const a = project([-16, shape.position[1]]), b = project([16, shape.position[1]]);
        context.moveTo(...a); context.lineTo(...b);
      }
      context.fill(); context.stroke();
    }

    context.strokeStyle = "#38bdf8";
    context.fillStyle = "#38bdf8";
    for (const query of rayQueries) {
      const a = project(query.origin), b = project([query.origin[0] + query.maxDistance, query.origin[1]]);
      context.globalAlpha = 0.22;
      context.beginPath(); context.moveTo(...a); context.lineTo(...b); context.stroke();
      context.globalAlpha = 1;
    }
    context.strokeStyle = "#60a5fa";
    for (const query of overlapQueries) {
      const p = project(query.origin);
      context.globalAlpha = 0.45;
      context.beginPath();
      if (query.geom === "sphere") context.arc(p[0], p[1], query.radius * scale, 0, Math.PI * 2);
      else context.rect(p[0] - query.halfExtents[0] * scale, p[1] - query.halfExtents[1] * scale,
        2 * query.halfExtents[0] * scale, 2 * query.halfExtents[1] * scale);
      context.stroke();
      context.globalAlpha = 1;
    }

    if (latest) {
      const allHits = [...latest.rays.hits, ...latest.sweep.hits, ...latest.overlaps.hits];
      for (const hit of allHits) {
        if (!hit.hasPosition) continue;
        const p = project(hit.position);
        context.fillStyle = "#ef4444";
        context.beginPath(); context.arc(p[0], p[1], 4, 0, Math.PI * 2); context.fill();
        if (hit.hasNormal) {
          const n = project([hit.position[0] + hit.normal[0] * 1.25, hit.position[1] + hit.normal[1] * 1.25]);
          context.strokeStyle = "#facc15";
          context.beginPath(); context.moveTo(...p); context.lineTo(...n); context.stroke();
        }
      }
    }
  }

  async function execute() {
    button.disabled = true;
    status.textContent = "GPU queries in flight…";
    try {
      const [rays, sweep, overlaps] = await Promise.all([
        backend.raycastBatch(scene, rayQueries),
        backend.sweep(scene, sweepQuery),
        backend.overlapBatch(scene, overlapQueries),
      ]);
      latest = { rays, sweep, overlaps };
      const total = rays.hits.length + sweep.hits.length + overlaps.hits.length;
      status.textContent = `PASS: ${total} real GPU hit records rendered.\nAsync WebGPU; no JavaScript narrowphase.`;
      numerical.textContent = [
        `raycastBatch: ${rays.stats.hitQueries}/${rays.stats.queryCount} queries hit`,
        `sweep: ${sweep.hits.length} hit, TOI=${sweep.hits[0]?.distance.toFixed(5) ?? "miss"}`,
        `overlapBatch: ${overlaps.hits.length} hits`,
        `candidates: ${rays.candidates + sweep.candidates + overlaps.candidates}`,
        `GPU dispatches: ${rays.dispatches + sweep.dispatches + overlaps.dispatches}`,
        `total latency: ${(rays.timings.totalMs + sweep.timings.totalMs + overlaps.timings.totalMs).toFixed(2)} ms`,
      ].join("\n");
      output.textContent = "M23 interactive query run complete. Red points/yellow normals are GPU readback.";
      draw();
    } catch (error) {
      status.textContent = `Query failed: ${error}`;
      output.textContent = String(error?.stack ?? error);
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener("click", execute);
  addEventListener("resize", resize);
  resize();
  button.disabled = false;
  status.textContent = "WebGPU ready. Run the queries to draw GPU hit output.";
  await execute();
}

if (HEADLESS) {
  runHeadless();
} else {
  runInteractive();
}
