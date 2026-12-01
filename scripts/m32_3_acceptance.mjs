// Serial, fail-closed LIGHTSPEED gates. No publication or driver changes.
import { spawnSync } from 'node:child_process';
const npm=process.platform==='win32'?'npm.cmd':'npm';
const env={...process.env,PHYSX_GATE_BELOW_NORMAL:'1'};
function run(label,command,args,cwd='.') {
  console.log(`\n--- ${label} ---`);
  const result=spawnSync(command,args,{cwd,env,stdio:'inherit',shell:process.platform==='win32' && command===npm});
  if(result.error) throw result.error;
  if(result.status!==0) throw Error(`${label} failed with ${result.status}`);
}
run('Strict TypeScript',npm,['run','typecheck'],'packages/physx-web');
run('Package build',npm,['run','build'],'packages/physx-web');
run('Package verification',npm,['run','verify'],'packages/physx-web');
run('Lossless delivery regression',process.execPath,['scripts/m32-lossless-delivery-selftest.mjs'],'packages/physx-web');
run('M29 provider regression',process.execPath,['scripts/m32-3-region-provider-selftest.mjs'],'packages/physx-web');
run('HTTP range recovery',process.execPath,['scripts/m32-3-resume-selftest.mjs'],'packages/physx-web');
run('Browser Zstandard, cache, update and recovery',process.execPath,['scripts/m32_3_cache_gate.mjs']);
run('GPU completion and equivalence',process.execPath,['scripts/m32_2_webgpu_equivalence.mjs']);
run('Fresh packaged playable comparison',process.execPath,['scripts/m32_3_play_gate.mjs']);
console.log('\nPHYSX_M32_LOSSLESS_DELIVERY_PASS');
console.log('PHYSX_M32_PROGRESSIVE_STREAMING_PASS');
