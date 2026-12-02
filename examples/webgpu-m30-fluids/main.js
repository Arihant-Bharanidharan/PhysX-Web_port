import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m30_main=1";
import { runM30ScenarioMatrix } from "./scenarios.js";
import { runChemistryGate } from "./chem_check.js?m30_chem=1";

const output = document.getElementById("out");
const status = document.getElementById("status");
const telemetry = document.getElementById("tele");
const CHEM_HEADLESS = new URLSearchParams(location.search).has("chem_headless");
const CHEM_DEVICE_BUFFER_ONLY = new URLSearchParams(location.search).has("chemabi_headless");
const PASS = CHEM_DEVICE_BUFFER_ONLY ? "PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS" :
  CHEM_HEADLESS ? "PHYSX_M30_GPU_CHEMISTRY_PASS" : "M30_NAVIER_STOKES_FLUIDS_PASS";
const FAIL = CHEM_DEVICE_BUFFER_ONLY ? "PHYSX_CHEM_DEVICE_BUFFER_ABI_FAIL" :
  CHEM_HEADLESS ? "PHYSX_M30_GPU_CHEMISTRY_FAIL" : "M30_NAVIER_STOKES_FLUIDS_FAIL";
const HEADLESS = CHEM_HEADLESS || CHEM_DEVICE_BUFFER_ONLY || new URLSearchParams(location.search).has("m30_headless");
let count = 0, passed = 0;
const failures = [], notes = [];
function log(m) { if (output) output.textContent += `${m}\n`; }
function note(m) { notes.push(m); }
async function test(name, op) {
  count++;
  try { await op(); passed++; log(`ok ${count} — ${name}`); }
  catch (e) { failures.push(`${name}: ${e?.stack ?? e}`); log(`NOT ok ${count} — ${name}: ${e?.message ?? e}`); }
}
async function runHeadless() {
  let backend;
  if (output) output.textContent = "";
  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    if (!backend.supportsNavierStokesFluids) throw new Error("M30 feature flag absent");
    note(`GPU: ${backend.device.vendor}/${backend.device.architecture} ${backend.device.description || backend.device.device}`);
    await runM30ScenarioMatrix(backend, { test, note });
    await backend.destroy(); backend = null;
    output.textContent = [
      failures.length ? FAIL : PASS,
      `Scenarios: ${count} / Passed: ${passed} / Failed: ${failures.length}`,
      "Production WGSL Navier-Stokes: MAC grid, PCG pressure projection, FLIP/APIC liquids, smoke, combustion, two-way rigid coupling",
      ...notes, ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
  } catch (e) {
    try { await backend?.destroy(); } catch { /* preserve */ }
    output.textContent = `${FAIL}\nFatal: ${e?.stack ?? e}`;
  }
}

async function runChemHeadless() {
  let backend;
  if (output) output.textContent = "";
  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    await runChemistryGate(backend, { test, note, deviceBufferOnly: CHEM_DEVICE_BUFFER_ONLY });
    await backend.destroy(); backend = null;
    output.textContent = [
      failures.length ? FAIL : PASS,
      `Chemistry checks: ${count} / Passed: ${passed} / Failed: ${failures.length}`,
      "Production DETAILED_GPU chemistry: Cantera-generated GRI-Mech 3.0, independent T/Y/u/Z/heat oracle comparison, sparse active cells, authoritative fluid coupling, generation guard, replay determinism",
      ...notes, ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
  } catch (e) {
    try { await backend?.destroy(); } catch { /* preserve */ }
    output.textContent = `${FAIL}\nFatal: ${e?.stack ?? e}`;
  }
}

async function runInteractive() {
  const backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
  const scene = await backend.createPhysicsScene({ timestep: 1/60, contactMode: "spheres",
    maxBodies: 16, maxContacts: 128, maxJoints: 8, solverIterations: 4,
    particleCapacity: 16, maxNeighborsPerParticle: 8, maxParticleConstraints: 64,
    gridDim: [4,4,4], cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02,
    maxDeformables: 4, gravity: [0, -9.81, 0], physicsMode: "deterministic", fixedTimeStep: true, seed: 0x30 });
  const fluid = scene.createFluidDomain({ type: "liquid", transfer: "APIC", solver: "pcg",
    resolution: [32,32,32], cellSize: 0.2, density: 1000, viscosity: 0.001,
    gravity: [0, -9.81, 0], maxParticles: 4096, maxPressureIterations: 40 });
  fluid.addEmitter({ position: [3, 5, 3], radius: 0.5, rate: 48, velocity: [0, 0, 0] });
  let running = false, raf = 0;
  document.getElementById("run").onclick = () => {
    running = !running;
    document.getElementById("run").textContent = running ? "Pause" : "Run";
    if (running) raf = requestAnimationFrame(loop);
    else cancelAnimationFrame(raf);
  };
  document.getElementById("step").onclick = async () => { const r = await fluid.step(1/60); render(r); };
  document.getElementById("reset").onclick = async () => { fluid.reset(); fluid.addEmitter({ position: [3,5,3], radius: 0.5, rate: 48 }); render(fluid.getDiagnostics()); };
  function render(r) {
    status.textContent = `frame ${fluid.frame} · ${fluid.particleCount} particles · ${fluid.getStats().gridCells} cells`;
    telemetry.textContent = `divergence ${r?.initialDivergence?.toExponential(3) ?? "n/a"} -> ${r?.finalDivergence?.toExponential(3) ?? "n/a"}\nresidual ${r?.finalResidual?.toExponential(3) ?? "n/a"} · iterations ${r?.iterations ?? 0}\nconverged ${r?.converged ?? false} · substeps ${r?.substeps ?? 0}\nGPU buffers ${(fluid.getStats().knownGpuBytes/1024).toFixed(1)} KiB`;
  }
  async function loop() { if (!running) return; const r = await fluid.step(1/60); await scene.simulate(1/60); render(r); raf = requestAnimationFrame(loop); }
  try { await fluid.step(1/60); render(fluid.getDiagnostics()); }
  catch (e) { status.textContent = `Init failed: ${e}`; }
}
if (CHEM_HEADLESS || CHEM_DEVICE_BUFFER_ONLY) runChemHeadless(); else if (HEADLESS) runHeadless(); else runInteractive();
