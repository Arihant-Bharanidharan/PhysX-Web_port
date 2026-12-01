import { runBrowserGate } from './m31_browser_gate.mjs';
const result=await runBrowserGate({tag:'m31-b-fluid',exampleRelPath:'examples/m31-b-fluid-regression',
  passMarker:'M31_B_DEFERRED_FLUID_REGRESSION_PASS',failMarker:'M31_B_DEFERRED_FLUID_REGRESSION_FAIL',timeoutMs:120000});
if(!result.passed) process.exitCode=1;
