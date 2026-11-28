// OPERATION CHEM — reactive multiphysics closure gate.
//
// Real browser WebGPU run: detailed GRI-Mech 3.0 chemistry is coupled to the
// production Navier-Stokes fluid domain through authoritative fluid buffers.
// The terminal PASS marker is emitted only after:
//   * the production generated-WGSL chemistry engine passes its full Cantera
//     oracle comparison (runChemistryGate),
//   * chemistry heat release demonstrably drives the fluid scalar field only
//     on active cells, and
//   * the fluid generation guard rejects a stale chemistry binding.
// No CPU result is substituted for a GPU result; DETAILED_GPU is asserted.

import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?chemulti_gpu=1";
import { runChemistryGate } from "../webgpu-m30-fluids/chem_check.js?chemulti_base=1";
import {
  pxwChemCreate,
  PXW_CHEM_BACKEND,
  PXW_CHEM_CAPS,
} from "../../platform/web/pxw_chemistry.js?chemulti_api=1";

const PASS = "PHYSX_CHEMISTRY_MULTIPHYSICS_PASS";
const FAIL = "PHYSX_CHEMISTRY_MULTIPHYSICS_FAIL";
const output = document.getElementById("out");
let count = 0, passed = 0;
const failures = [], notes = [];

function assert(cond, msg) { if (!cond) throw new Error(msg); }
function log(m) { if (output) output.textContent += `${m}\n`; }
function note(m) { notes.push(m); }
async function test(name, op) {
  count++;
  try { await op(); passed++; log(`ok ${count} — ${name}`); }
  catch (e) {
    failures.push(`${name}: ${e?.stack ?? e}`);
    log(`NOT ok ${count} — ${name}: ${e?.message ?? e}`);
  }
}

async function readBuffer(device, buf) {
  const staging = device.createBuffer({ size: buf.size,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyBufferToBuffer(buf, 0, staging, 0, buf.size);
  device.queue.submit([enc.finish()]);
  await staging.mapAsync(GPUMapMode.READ);
  const copy = new Float32Array(staging.getMappedRange(0, buf.size).slice(0));
  staging.unmap(); staging.destroy();
  return copy;
}

async function makeFluid(backend) {
  const scene = await backend.createPhysicsScene({ timestep: 1/60, contactMode: "spheres",
    maxBodies: 16, maxContacts: 128, maxJoints: 8, solverIterations: 4,
    particleCapacity: 16, maxNeighborsPerParticle: 8, maxParticleConstraints: 64,
    gridDim: [4,4,4], cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02,
    maxDeformables: 4, gravity: [0,0,0], physicsMode: "deterministic", fixedTimeStep: true, seed: 0x30 });
  const fluid = scene.createFluidDomain({ solver: "pcg", transfer: "APIC",
    resolution: [8,8,8], cellSize: 0.5, density: 1000, viscosity: 0.001,
    maxParticles: 256, maxPressureIterations: 48, gravity: [0,-9.81,0] });
  return { scene, fluid };
}

function newChem(device, fluid) {
  const requiredCaps = PXW_CHEM_CAPS.GAS_MECHANISM | PXW_CHEM_CAPS.THERMO |
    PXW_CHEM_CAPS.NET_PRODUCTION | PXW_CHEM_CAPS.RATE_OF_PROGRESS |
    PXW_CHEM_CAPS.BATCH | PXW_CHEM_CAPS.ENERGY_EXCHANGE;
  return pxwChemCreate(PXW_CHEM_BACKEND.BROWSER_GPU, { device, fluid }, {
    profile: "DETAILED_GPU", requiredCaps, maxActiveCells: 256,
    substeps: 20000, maxStep: 2.5e-8,
  });
}

async function run() {
  let backend;
  if (output) output.textContent = "";
  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    await runChemistryGate(backend, { test, note });
    note("reused production Cantera-oracle chemistry gate (no second engine, no CPU substitution)");

    // Dedicated two-way coupling verification on a separate fluid domain.
    await test("detailed chemistry drives fluid scalars on active cells only and stale binding is rejected", async () => {
      const device = backend.gpuDevice;
      assert(device && typeof device.createBuffer === "function", "real GPUDevice required");
      const { fluid } = await makeFluid(backend);
      const c = newChem(device, fluid);
      const mechUrl = new URL("../../tools/chemistry/data/gri30.mechanism.json", import.meta.url);
      const mech = await (await fetch(mechUrl)).json();
      const cap = await c.initialize(mech);
      assert(cap.gpuResident === true && cap.profile === "DETAILED_GPU",
        `expected GPU-resident detailed chemistry, got ${cap.profile}/${cap.gpuResident}`);

      const active = [5];
      c.setActiveCells(active);
      // setCellState takes a SLOT index (0..activeCells.length-1), not the
      // world cell id. setActiveCells([5]) maps slot 0 -> cell 5 via cellToSlot,
      // so the coupling kernel still writes only to cell 5.
      c.setCellState(0, mech.referenceState.Y, mech.referenceState.T);
      const buffers = fluid.getChemistryBuffers();
      c.bindFluidBuffers(buffers);

      const before = await readBuffer(device, buffers.scalar);
      const r = await c.advance(2e-6);
      const after = await readBuffer(device, buffers.scalar);
      assert(r.activeCells === 1, `advance diagnostics activeCells=${r.activeCells}`);
      let changedActive = false, unexpected = [];
      for (let cell = 0; cell < buffers.cellCount; cell++) {
        const changed = [0,1,2,3].some((k) => before[cell*4+k] !== after[cell*4+k]);
        if (cell === active[0]) changedActive = changed;
        else if (changed) unexpected.push(cell);
      }
      assert(changedActive, "active cell fluid scalar was not driven by chemistry");
      assert(unexpected.length === 0,
        `inactive fluid cells changed: ${unexpected.join(",")}`);

      const s = await c.readState();
      assert(Number.isFinite(s.T[0]) && s.T[0] >= 200 && s.T[0] <= 6000,
        `chemistry temperature out of physical range: ${s.T[0]}`);
      assert(s.heat[0] >= 0, `unexpected heat release: ${s.heat[0]}`);
      note(`coupled cell ${active[0]}: T=${s.T[0].toFixed(2)}K heat=${s.heat[0].toExponential(3)}; ` +
        `inactive cells altered=${unexpected.length}`);

      // Authoritative fluid generation guard: a fluid reset invalidates the binding.
      fluid.reset();
      let staleErr;
      try { await c.advance(2e-6); } catch (e) { staleErr = e; }
      assert(staleErr && /generation mismatch|stale chemistry binding/i.test(String(staleErr.message)),
        `stale binding not rejected: ${staleErr?.message ?? staleErr}`);
      note("stale chemistry binding rejected after fluid generation increment");
      c.destroy();
    });

    await backend.destroy(); backend = null;
    output.textContent = [
      failures.length ? FAIL : PASS,
      `Multiphysics checks: ${count} / Passed: ${passed} / Failed: ${failures.length}`,
      "Production DETAILED_GPU chemistry coupled to Navier-Stokes fluid buffers on real WebGPU; Cantera oracle verified",
      ...notes, ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
  } catch (e) {
    try { await backend?.destroy(); } catch { /* preserve */ }
    output.textContent = `${FAIL}\nFatal: ${e?.stack ?? e}`;
  }
}

run();
