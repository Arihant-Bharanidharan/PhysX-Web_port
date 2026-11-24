import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m29_demo_backend=1";
import {
  initializeWebGPUDevice, getDeviceBackend, createRenderer, createRenderInterop, attachSceneToDevice,
} from "../../platform/web/m27_render_interop.js?m29_demo_render=1";
import { m29ProceduralProvider } from "../../platform/web/m29_streaming_world.js?m29_demo_world=1";
import { runM29ScenarioMatrix } from "./scenarios.js";

const output = document.getElementById("output");
const status = document.getElementById("status");
const residency = document.getElementById("residency");
const telemetry = document.getElementById("telemetry");
const PASS = "M29_STREAMING_WORLDS_PASS";
const FAIL = "M29_STREAMING_WORLDS_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m29_headless");

let scenarioCount = 0, passedCount = 0;
const failures = [];
const reportLines = [];
function log(m) { if (output) output.textContent += `${m}\n`; }
function note(m) { reportLines.push(m); }
async function test(name, operation) {
  scenarioCount++;
  try { await operation(); passedCount++; log(`ok ${scenarioCount} — ${name}`); }
  catch (error) { const d = `${name}: ${error?.stack ?? error}`; failures.push(d); log(`NOT ok ${scenarioCount} — ${d}`); }
}
async function runHeadless() {
  let backend;
  try {
    log("M29: requesting a real WebGPU device…");
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsStreamingWorlds) throw new Error("M29 streaming feature flag absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM29ScenarioMatrix(backend, { test, note });
    await backend.destroy(); backend = null;
    const marker = failures.length === 0 ? PASS : FAIL;
    output.textContent = [
      marker,
      `Scenarios: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "Real M29 streaming worlds: bounded active residency over one production M20/M21/M22 scene",
      "Inactive-world policy: FREEZE_AND_PERSIST; no fake active simulation for unloaded regions",
      "Async completions staged and committed in stable region-key order; M25 hash covers streaming state",
      "M23 queries report incomplete coverage for unloaded geometry; M27 zero-copy forward path preserved",
      ...reportLines,
      ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
  } catch (error) {
    try { await backend?.destroy(); } catch { /* preserve failure */ }
    output.textContent = `${FAIL}\nFatal: ${error?.stack ?? error}`;
  }
}

async function runInteractive() {
  const controls = {
    run: document.getElementById("run"), stress: document.getElementById("stress"),
    checkpoint: document.getElementById("checkpoint"), restore: document.getElementById("restore"),
    reset: document.getElementById("reset"), speed: document.getElementById("speed"),
  };
  const canvas = document.getElementById("viz");
  const device = await initializeWebGPUDevice({ powerPreference: "high-performance" });
  const backend = getDeviceBackend(device);
  const provider = m29ProceduralProvider({ id: "demo", objectsPerRegion: 5, regionSize: 128, seed: 0x29a });
  let world, renderer, interop;
  let running = false, raf = 0, t = 0, cp = null;

  function resize() {
    const ratio = Math.min(2, devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(r.width * ratio));
    canvas.height = Math.max(1, Math.round(r.height * ratio));
  }
  async function build() {
    if (world) await world.destroy();
    world = backend.createStreamingWorld({ regionSize: 128, activeRadius: 1, preloadRadius: 2,
      maxResidentRegions: 12, cpuMemoryBudgetBytes: 256 * 1024 * 1024,
      gpuMemoryBudgetBytes: 128 * 1024 * 1024, deterministic: true });
    world.registerRegionProvider(provider);
    t = 0;
    world.setInterestPoint("player", { position: [0, 0, 0], priority: 100 });
    await world.updateStreaming();
    renderer = createRenderer({ device, canvas });
    interop = createRenderInterop({ device, physics: attachSceneToDevice(world.scene, device), renderer });
    resize();
    addEventListener("resize", resize);
    await renderOnce();
  }
  async function renderOnce() {
    await renderer.renderScene(interop, { validation: true, flush: true });
    const s = world.getStreamingStats();
    const p = interop.proof;
    const active = world.listResidentRegions("ACTIVE");
    const recent = world.getEvents().slice(-8).reverse().map((e) => `${e.action}${e.key ? ` ${e.key}` : ""}`).join("\n");
    residency.textContent = [
      `frame=${s.frame} commit=${s.commitSequence} active=${s.activeRegions}/${s.maxResidentRegions} staged=${s.stagedRegions} pending=${s.pendingRegions}`,
      `persistent objects=${s.persistentObjects} resident=${s.activeObjects}`,
      `cpuCache=${(s.cpuCacheBytes / 1024).toFixed(1)}KiB/${(s.cpuBudget / 1024 / 1024).toFixed(0)}MiB`,
      `gpuKnown=${(s.gpuBytes / 1024).toFixed(1)}KiB peak=${s.peakResidentRegions} regions`,
      `violations=${s.budgetViolations} failed=${s.failedLoads} cancelled=${s.cancelledLoads}`,
      `streaming hash=${s.streamingHash}`,
      `active regions:\n${active.map((r) => `  ${r.key} ${r.digest ?? ""}`).join("\n")}`,
      `recent events:\n${recent}`,
    ].join("\n");
    telemetry.textContent = [
      `step P50=${s.latency.stepP50?.toFixed(3) ?? "n/a"}ms P95=${s.latency.stepP95?.toFixed(3) ?? "n/a"}ms`,
      `load P50=${s.latency.loadP50?.toFixed(3) ?? "n/a"}ms activate P50=${s.latency.activateP50?.toFixed(3) ?? "n/a"}ms`,
      `bytes loaded=${s.bytesLoaded} persisted=${s.bytesPersisted} uploads=${s.uploads}`,
      `hostReadbacks=${s.hostReadbacks} simToRenderCopies=${p.counters.simToRenderCopies} stagingCopies=${p.counters.stagingCopies}`,
      `validationErrors=${p.counters.validationErrors} draws=${p.drawCount}`,
    ].join("\n");
  }
  try {
    await build();
    status.textContent = "Streaming world ready. Run to traverse signed region coordinates.";
  } catch (e) { status.textContent = `Init failed: ${e}`; output.textContent = String(e?.stack ?? e); return; }

  async function loop() {
    if (!running) return;
    const speed = Number(controls.speed.value) || 40;
    t += speed / 60;
    world.setInterestPoint("player", { position: [t, Math.sin(t / 200) * 30, 0], priority: 100, velocity: [speed, 0, 0] });
    await world.step(1 / 60);
    await renderOnce();
    raf = requestAnimationFrame(loop);
  }
  controls.run.addEventListener("click", () => {
    running = !running; controls.run.textContent = running ? "Pause" : "Run";
    if (running) raf = requestAnimationFrame(loop); else cancelAnimationFrame(raf);
  });
  controls.stress.addEventListener("click", async () => {
    running = false; cancelAnimationFrame(raf); controls.run.textContent = "Run";
    status.textContent = "Stress traversal: 300 region transitions…";
    for (let i = 0; i < 300; i++) {
      world.setInterestPoint("player", { position: [i * 128, 0, 0], priority: 100 });
      await world.step(1 / 60);
    }
    await renderOnce();
    status.textContent = `Stress complete. ${world.getStreamingStats().peakResidentRegions} peak regions, hash ${world.getStreamingHash()}.`;
  });
  controls.checkpoint.addEventListener("click", async () => {
    try { cp = await world.createCheckpoint(); status.textContent = `Checkpoint captured (${cp.manifest.activeRegions.length} regions).`; }
    catch (e) { status.textContent = `Checkpoint failed: ${e}`; }
  });
  controls.restore.addEventListener("click", async () => {
    try { if (!cp) throw new Error("no checkpoint"); await world.restoreCheckpoint(cp); await renderOnce(); status.textContent = "World restored."; }
    catch (e) { status.textContent = `Restore failed: ${e}`; }
  });
  controls.reset.addEventListener("click", async () => {
    running = false; cancelAnimationFrame(raf); controls.run.textContent = "Run";
    try { await build(); status.textContent = "World reset."; }
    catch (e) { status.textContent = `Reset failed: ${e}`; }
  });
}
if (HEADLESS) runHeadless(); else runInteractive();
