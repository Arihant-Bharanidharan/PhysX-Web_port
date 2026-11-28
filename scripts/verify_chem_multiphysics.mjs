// OPERATION CHEM — functional, headless verification of reactive multiphysics
// coupling on real browser WebGPU. The terminal PASS marker is emitted by the
// page only after the production generated-WGSL chemistry engine passes the
// Cantera oracle and the dedicated chemistry↔fluid coupling checks pass.
//
// Gate pass/fail is decided ONLY by the PHYSX_CHEMISTRY_MULTIPHYSICS marker.
// Usage: node scripts/verify_chem_multiphysics.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        PHYSX_GATE_INJECT_FAIL=1 (verification-only controlled failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "CHEMMULTI",
  label: "Chemistry reactive multiphysics (OPERATION CHEM)",
  passMarker: "PHYSX_CHEMISTRY_MULTIPHYSICS_PASS",
  failMarker: "PHYSX_CHEMISTRY_MULTIPHYSICS_FAIL",
  defaultExampleDir: "examples/webgpu-chemistry-multiphysics",
  outputElementId: "out",
  legacyPort: 8111,
}).catch((error) => {
  process.stderr.write(`[chemulti-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
