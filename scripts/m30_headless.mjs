// Headless-Chrome driver for the M30 Navier-Stokes fluids gate.
// All process ownership, unique ports/profiles, CDP cleanup, WebGPU adapter
// check and bounded diagnostics live in lib_gate_supervisor.mjs.
// Gate pass/fail is still decided ONLY by the M30 terminal marker.
// Usage: node scripts/m30_headless.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        PHYSX_GATE_INJECT_FAIL=1 (verification-only controlled failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "M30",
  label: "M30 Navier-Stokes fluids",
  passMarker: "M30_NAVIER_STOKES_FLUIDS_PASS",
  failMarker: "M30_NAVIER_STOKES_FLUIDS_FAIL",
  defaultExampleDir: "webgpu-m30-fluids",
  outputElementId: "out",
  legacyPort: 8099,
}).catch((error) => {
  process.stderr.write(`[m30-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
