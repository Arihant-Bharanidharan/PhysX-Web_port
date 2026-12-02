import assert from "node:assert/strict";
import { discoverNativePhysics } from "../dist/index.js";

const report = await discoverNativePhysics();
assert.equal(report.runtime, "node");
assert.equal(report.available, false, "driver enumeration alone must not enable native physics");
assert.ok(report.nvidiaSmi, "Node discovery should return an explicit driver-probe result");

const expectedModel = process.env.PHYSX_EXPECT_CUDA_MODEL;
if (expectedModel) {
  assert.ok(report.nvidiaSmi.available, `expected NVIDIA device ${expectedModel}, but nvidia-smi did not enumerate one`);
  assert.ok(report.nvidiaSmi.devices.some((device) => device.name.includes(expectedModel)),
    `nvidia-smi devices did not include ${expectedModel}: ${JSON.stringify(report.nvidiaSmi.devices)}`);
}

if (report.nvidiaSmi.available) {
  assert.ok(report.nvidiaSmi.driverVersion, "driver version should come from nvidia-smi");
  assert.ok(report.nvidiaSmi.devices.length > 0);
  assert.ok(report.nvidiaSmi.devices.every((device) => device.ordinal >= 0 && device.name.length > 0));
}

console.log("PHYSX_NATIVE_CUDA_DEVICE_DETECTION_PASS", JSON.stringify({
  hostInitialized: report.available,
  ...report.nvidiaSmi,
}));
