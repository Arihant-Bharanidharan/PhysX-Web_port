// Headless-Chrome driver for the M28 user-defined WGSL physics kernel gate.
// All process ownership, unique ports/profiles, CDP cleanup, WebGPU adapter
// check and bounded diagnostics live in lib_gate_supervisor.mjs.
// Gate pass/fail is still decided ONLY by the M28 terminal marker.
// Usage: node scripts/m28_headless.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        PHYSX_GATE_INJECT_FAIL=1 (verification-only controlled failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "M28",
  label: "M28 User-WGSL physics kernels",
  passMarker: "M28_USER_WGSL_PHYSICS_PASS",
  failMarker: "M28_USER_WGSL_PHYSICS_FAIL",
  defaultExampleDir: "webgpu-m28-custom-kernels",
  outputElementId: "output",
  legacyPort: 8096,
}).catch((error) => {
  process.stderr.write(`[m28-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
