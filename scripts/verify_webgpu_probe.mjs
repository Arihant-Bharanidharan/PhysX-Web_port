// Temporary lane-C probe: measure real GPUDevice-loss behaviour before writing
// the adversarial gate assertion. Not part of the final gate.
import { runHeadlessGate } from "./lib_gate_supervisor.mjs";
runHeadlessGate({
  tag: "WEBGPUPROBE",
  label: "WebGPU device-loss probe (lane C)",
  passMarker: "PHYSX_WEBGPU_PROBE_PASS",
  failMarker: "PHYSX_WEBGPU_PROBE_FAIL",
  defaultExampleDir: "webgpu-chemistry-probe",
  outputElementId: "out",
  legacyPort: 8108,
}).catch((error) => { process.stderr.write(`WRAPPER ERROR: ${error?.stack ?? error}\n`); process.exitCode = 1; });
