import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js";

const output = document.querySelector("#output");
try {
  const backend = await requestWebGPUBackend();
  if (!backend.available) {
    output.textContent = `WEBGPU_UNAVAILABLE\n${backend.unavailableReason}`;
    console.warn(backend.unavailableReason);
  } else {
    const validationScope = await backend.probeValidationErrorScope();
    const result = await backend.runTrivialCompute(41);
    if (result.output !== 42 || !result.synchronized) {
      throw new Error(`Unexpected compute result: ${JSON.stringify(result)}`);
    }
    const deviceLoss = await backend.destroy();
    if (deviceLoss?.reason !== "destroyed") {
      throw new Error(`Unexpected WebGPU device-loss result: ${JSON.stringify(deviceLoss)}`);
    }
    output.textContent = [
      "WEBGPU_PHASE0_PASS",
      `backend=${backend.backend}`,
      `physicsFeatures=${JSON.stringify(backend.physicsFeatures)}`,
      `computeFeatures=${backend.computeFeatures.join(",")}`,
      `adapter=${JSON.stringify(backend.adapter)}`,
      `compute=${JSON.stringify(result)}`,
      `validationScope=${JSON.stringify(validationScope)}`,
      `deviceLoss=${JSON.stringify(deviceLoss)}`,
    ].join("\n");
    console.log("WEBGPU_PHASE0_PASS", { adapter: backend.adapter, result });
  }
} catch (error) {
  output.textContent = `WEBGPU_PHASE0_FAIL\n${error?.stack ?? error}`;
  console.error("WEBGPU_PHASE0_FAIL", error);
}
