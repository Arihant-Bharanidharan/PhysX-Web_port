import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { runBrowserGate } from './m31_browser_gate.mjs';

const fixture=mkdtempSync(resolve('build/m32-3-play-'));
const name=basename(fixture);
function run(command,args,options={}) {
  const result=spawnSync(command,args,{stdio:'inherit',shell:process.platform==='win32' && command==='npm',...options});
  if(result.status!==0) throw Error(`${command} failed (${result.status})`);
}
run('npm',['run','build'],{cwd:'packages/physx-web'});
run(process.execPath,['scripts/m32_3_play_fixture.mjs',join(fixture,'assets'),`/build/${name}/assets`]);
run('npm',['pack','--silent','--ignore-scripts','--cache',resolve('build/npm-cache'),'--pack-destination',fixture],{cwd:'packages/physx-web'});
run('npm',['install','--prefix',fixture,'--offline','--ignore-scripts','--omit=optional',
  '--no-audit','--no-fund','--cache',resolve('build/npm-cache'),join(fixture,'physx-web-0.31.0.tgz')]);
mkdirSync(join(fixture,'node_modules'),{recursive:true});
cpSync(resolve('packages/physx-web/node_modules/three'),join(fixture,'node_modules/three'),{recursive:true});
process.env.PHYSX_M32_ISOLATE='1';
const result=await runBrowserGate({tag:'m32-3-play',exampleRelPath:'examples/m32-3-play',
  passMarker:'M32_3_PLAY_INTEGRATION_PASS',failMarker:'M32_3_PLAY_INTEGRATION_FAIL',
  timeoutMs:180000,query:`fixture=${name}&test=1`});
if(result.passed) {
  writeFileSync(join(fixture,'results.json'),JSON.stringify(JSON.parse(result.text.split('\n').slice(1).join('\n')),null,2));
  console.log(`Results: ${join(fixture,'results.json')}`);
}
if(!result.passed) process.exitCode=1;
