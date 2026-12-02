// Focused real-WebGPU gate for the versioned chemistry GPUBuffer ABI.
// It runs the same numerical and transfer assertions as the full M30 chemistry
// gate, then returns before the long ignition trajectory cases.
import { runHeadlessGate } from "./lib_gate_supervisor.mjs";

runHeadlessGate({
  tag: "CHEMABI",
  label: "Chemistry device-buffer ABI",
  passMarker: "PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS",
  failMarker: "PHYSX_CHEM_DEVICE_BUFFER_ABI_FAIL",
  defaultExampleDir: "webgpu-m30-fluids",
  outputElementId: "out",
  legacyPort: 8102,
}).catch((error) => {
  process.stderr.write(`[chemabi-headless] WRAPPER ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
