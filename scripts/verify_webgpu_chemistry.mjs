// OPERATION CHEM / lane C — functional, headless verification of REAL browser
// WebGPU detailed chemistry (generated WGSL compute, thermo + forward/reverse
// rates + net production + genuine time integration) against the Cantera oracle.
//
// This is NOT a status reporter. The terminal PASS marker is emitted by the
// page only after real WebGPU chemistry executes, every independent Cantera
// comparison passes, and the lane-C adversarial cases pass.
//
// Process ownership, unique ports/profiles, CDP cleanup, WebGPU adapter check
// and bounded diagnostics live in lib_gate_supervisor.mjs. Gate pass/fail is
// decided ONLY by the PHYSX_WEBGPU_CHEMISTRY terminal marker.
// Usage: node scripts/verify_webgpu_chemistry.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        PHYSX_GATE_INJECT_FAIL=1 (verification-only controlled failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "WEBGPUCHEM",
  label: "WebGPU detailed chemistry (lane C)",
  passMarker: "PHYSX_WEBGPU_CHEMISTRY_PASS",
  failMarker: "PHYSX_WEBGPU_CHEMISTRY_FAIL",
  defaultExampleDir: "webgpu-chemistry",
  outputElementId: "out",
  legacyPort: 8107,
}).catch((error) => {
  process.stderr.write(`[webgpuchem-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
