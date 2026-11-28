// Functional, headless verification of the production M30 detailed-chemistry
// backend. This is NOT a status reporter: the terminal PASS marker is emitted
// by the page only after real WebGPU chemistry executes and every independent
// Cantera numerical comparison passes.
//
// All process ownership, unique ports/profiles, CDP cleanup, WebGPU adapter
// check and bounded diagnostics live in lib_gate_supervisor.mjs.
// Gate pass/fail is decided ONLY by the PHYSX_M30_GPU_CHEMISTRY terminal marker.
// Usage: node scripts/verify_chemistry_backend.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        PHYSX_GATE_INJECT_FAIL=1 (verification-only controlled failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "CHEM",
  label: "M30 GPU chemistry backend",
  passMarker: "PHYSX_M30_GPU_CHEMISTRY_PASS",
  failMarker: "PHYSX_M30_GPU_CHEMISTRY_FAIL",
  defaultExampleDir: "webgpu-m30-fluids",
  outputElementId: "out",
  legacyPort: 8101,
}).catch((error) => {
  process.stderr.write(`[chem-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
