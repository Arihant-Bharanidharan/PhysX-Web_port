import { runBrowserGate } from './m31_browser_gate.mjs';
const result = await runBrowserGate({ tag:'m32-2-webgpu-profile', exampleRelPath:'examples/m32-2-webgpu-profile',
  passMarker:'M32_2_WEBGPU_PROFILE_PASS', failMarker:'M32_2_WEBGPU_PROFILE_FAIL', timeoutMs:120000 });
if (!result.passed) process.exitCode = 1;
