import { spawnSync, execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { runBrowserGate } from './m31_browser_gate.mjs';

const fixture=mkdtempSync(resolve('build/m32-3-play-'));
const name=basename(fixture);
const tier=process.argv.includes('--large')?'large':process.argv.includes('--medium')?'medium':'small';
const autoMode=process.argv.includes('--auto')||process.argv.includes('--auto-fast');
const autoFast=process.argv.includes('--auto-fast');
if(process.argv.includes('--shaped')) {
  process.env.PHYSX_M31_B_BYTES_PER_SECOND='2000000';
  process.env.PHYSX_M31_B_LATENCY_MS='40';
}
if(process.argv.includes('--runtime-br')) process.env.PHYSX_M31_B_RUNTIME_BR='1';
if(process.argv.includes('--runtime-cache')) process.env.PHYSX_M31_B_RUNTIME_CACHE='1';
function run(command,args,options={}) {
  const result=spawnSync(command,args,{stdio:'inherit',shell:process.platform==='win32' && command==='npm',...options});
  if(result.status!==0) throw Error(`${command} failed (${result.status})`);
}
run('npm',['run','build'],{cwd:'packages/physx-web'});
run(process.execPath,['scripts/m32_3_play_fixture.mjs',join(fixture,'assets'),`/build/${name}/assets`,tier]);
run('npm',['pack','--silent','--ignore-scripts','--cache',resolve('build/npm-cache'),'--pack-destination',fixture],{cwd:'packages/physx-web'});
run('npm',['install','--prefix',fixture,'--offline','--ignore-scripts','--omit=optional',
  '--no-audit','--no-fund','--cache',resolve('build/npm-cache'),join(fixture,'physx-web-0.31.0.tgz')]);
mkdirSync(join(fixture,'node_modules'),{recursive:true});
cpSync(resolve('packages/physx-web/node_modules/three'),join(fixture,'node_modules/three'),{recursive:true});
cpSync(resolve('packages/physx-web/node_modules/meshoptimizer'),join(fixture,'node_modules/meshoptimizer'),{recursive:true});
// Freeze the benchmark driver with the package so later workspace edits cannot
// change a repeated trial halfway through its run.
cpSync(resolve('examples/m32-3-play'),join(fixture,'example'),{recursive:true});
process.env.PHYSX_M32_ISOLATE='1';
// Sample the working sets of this gate's own Chrome process tree. This is a
// sampled sum, not a GPU-driver allocation or an exact instantaneous peak;
// shared pages can be counted in more than one process.
let sampledWorkingSetBytes=0, workingSetSamples=0, sampling=false;
const sampleProcesses=()=>{
  if(process.platform!=='win32' || sampling) return;
  sampling=true;
  const command=`$p=@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'"); $ids=@($p | Where-Object ParentProcessId -eq ${process.pid} | ForEach-Object ProcessId); for($i=0;$i -lt $ids.Count;$i++){ $parentId=$ids[$i]; $ids+=@($p | Where-Object ParentProcessId -eq $parentId | ForEach-Object ProcessId) }; if($ids.Count){($p | Where-Object { $_.ProcessId -in $ids } | Measure-Object WorkingSetSize -Sum).Sum}`;
  execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{timeout:10000,windowsHide:true},(error,stdout)=>{
    sampling=false;
    const value=Number(stdout.trim());
    if(!error && Number.isFinite(value) && value>0) { sampledWorkingSetBytes=Math.max(sampledWorkingSetBytes,value); workingSetSamples++; }
  });
};
const timer=setInterval(sampleProcesses,2000);
let result;
try {
  result=await runBrowserGate({tag:'m32-3-play',exampleRelPath:`build/${name}/example`,
    passMarker:autoMode?'M31_B_AUTO_MODE_PASS':'M32_3_PLAY_INTEGRATION_PASS',failMarker:'M32_3_PLAY_INTEGRATION_FAIL',
    timeoutMs:180000,query:`fixture=${name}&test=1${autoMode?'&mode=auto&single=1':''}${autoFast?'&testBandwidth=100000000&testLatency=1':''}${process.argv.includes('--runtime-cache')?'&runtimeCache=1':''}${process.argv.includes('--gpu-profile')?'&gpuProfile=1':''}`});
} finally { clearInterval(timer); }
if(result.passed) {
  const measurements=JSON.parse(result.text.split('\n').slice(1).join('\n'));
  if(autoFast && (tier!=='small' || measurements.selectedMode!=='eager'))
    throw Error(`fast automatic mode did not select eager for the small tier: ${measurements.selectedMode}`);
  if(process.platform==='win32' && workingSetSamples===0) throw Error('Chrome process memory was not sampled');
  const memoryRows=autoMode?{auto:measurements}:measurements;
  for(const mode of (autoMode?['auto']:['progressive','eager','warm'])) {
    if(!Number.isFinite(memoryRows[mode]?.agentMemoryBytes)) throw Error(`user-agent memory unavailable for ${mode}`);
  }
  measurements.processMemory={sampledWorkingSetBytes,workingSetSamples,
    note:'Maximum sampled sum of this Chrome process tree working sets; shared pages may be counted more than once, and GPU driver memory is excluded.'};
  writeFileSync(join(fixture,'results.json'),JSON.stringify(measurements,null,2));
  console.log(`Chrome process memory: ${JSON.stringify(measurements.processMemory)}`);
  console.log(`Results: ${join(fixture,'results.json')}`);
}
if(!result.passed) process.exitCode=1;
