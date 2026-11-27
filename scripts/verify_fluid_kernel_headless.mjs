// Headless-Chrome driver for the M30 fluid user-WGSL kernel gate.
// All process ownership, unique ports/profiles, CDP cleanup, WebGPU adapter
// check and bounded diagnostics live in lib_gate_supervisor.mjs. Gate pass/fail
// is still decided ONLY by the terminal marker (plus exit code 0).
// Usage: node scripts/verify_fluid_kernel_headless.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        CHROME_PATH, PHYSX_GATE_INJECT_FAIL=1 (verification-only failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "FLUIDKERNEL",
  label: "M30 fluid user-WGSL staged writes",
  passMarker: "FLUID_KERNEL_WGSL_PASS",
  failMarker: "FLUID_KERNEL_WGSL_FAIL",
  defaultExampleDir: "webgpu-m30-fluid-kernel",
  outputElementId: "output",
  legacyPort: 8096,
}).catch((error) => {
  process.stderr.write(`[fluid-kernel-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
