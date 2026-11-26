// Headless-Chrome driver for the M29 streaming-worlds gate.
// All process ownership, unique ports/profiles, CDP cleanup, WebGPU adapter
// check and bounded diagnostics live in lib_gate_supervisor.mjs.
// Gate pass/fail is still decided ONLY by the M29 terminal marker.
// Usage: node scripts/m29_headless.mjs [exampleDir] [timeoutSeconds]
// Env:   PHYSX_GATE_PORT, PHYSX_GATE_PROFILE, PHYSX_GATE_PIDFILE,
//        PHYSX_GATE_INJECT_FAIL=1 (verification-only controlled failure).

import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "M29",
  label: "M29 Streaming worlds",
  passMarker: "M29_STREAMING_WORLDS_PASS",
  failMarker: "M29_STREAMING_WORLDS_FAIL",
  defaultExampleDir: "webgpu-m29-streaming-world",
  outputElementId: "output",
  legacyPort: 8097,
}).catch((error) => {
  process.stderr.write(`[m29-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
