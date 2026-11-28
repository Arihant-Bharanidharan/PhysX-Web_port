// OPERATION CHEM / lane C page driver. Headless mode is selected by the
// supervisor via ?webgpuchem_headless=1 (derived from wrapper tag WEBGPUCHEM).
// The terminal PASS marker is emitted ONLY after runWebGpuChemistryGate()
// resolves with zero failed checks.

import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?lc_backend=1";
import { runWebGpuChemistryGate } from "./chem_lc_check.js?lc_check=1";

const output = document.getElementById("out");
const HEADLESS = new URLSearchParams(location.search).has("webgpuchem_headless");
const PASS = "PHYSX_WEBGPU_CHEMISTRY_PASS";
const FAIL = "PHYSX_WEBGPU_CHEMISTRY_FAIL";

let count = 0, passed = 0;
const failures = [], notes = [];
function log(m) { if (output) output.textContent += (output.textContent.startsWith("initializing") ? "" : "\n") + m; }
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
    if (!backend.gpuDevice || typeof backend.gpuDevice.createBuffer !== "function")
      throw new Error("no real WebGPU GPUDevice");
    note(`adapter: ${backend.device?.vendor ?? "?"}/${backend.device?.architecture ?? "?"} ` +
         `${backend.device?.description ?? backend.device?.device ?? ""}`);
    await runWebGpuChemistryGate(backend, { test, note });
    await backend.destroy(); backend = null;
    output.textContent = [
      failures.length ? FAIL : PASS,
      `WebGPU chemistry checks: ${count} / Passed: ${passed} / Failed: ${failures.length}`,
      "Generated WGSL compute: GRI-Mech 3.0 thermo, forward/reverse rates, net production, stiff time integration, Cantera oracle validation, adversarial cases",
      ...notes, ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
  } catch (e) {
    try { await backend?.destroy(); } catch { /* preserve original error */ }
    output.textContent = `${FAIL}\nFatal: ${e?.stack ?? e}`;
  }
}

if (HEADLESS) runHeadless();
else if (output) output.textContent =
  "Headless verification only. Load with ?webgpuchem_headless=1 (or run scripts/verify_webgpu_chemistry.mjs).";
