import { runBrowserGate } from './m31_browser_gate.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const baseline=fileURLToPath(new URL('../packages/physx-web/dist/vendor/platform/web/m32-2-baseline.js', import.meta.url));
const source=execFileSync('git',['show','4f6cdd7:packages/physx-web/src/vendor/platform/web/webgpu_backend.js']);
writeFileSync(baseline,source,{flag:'wx'});
try {
  const result=await runBrowserGate({ tag:'m32-2-webgpu-equivalence', exampleRelPath:'examples/m32-2-webgpu-profile',
    passMarker:'M32_2_WEBGPU_EQUIVALENCE_PASS', failMarker:'M32_2_WEBGPU_EQUIVALENCE_FAIL',
    query:'comparison=1', timeoutMs:120000 });
  if (!result.passed) process.exitCode=1;
} finally { unlinkSync(baseline); }
