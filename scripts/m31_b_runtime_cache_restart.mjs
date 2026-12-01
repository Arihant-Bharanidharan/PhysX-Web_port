import { spawnSync } from 'node:child_process';
import { GateSession, findChrome } from './lib_gate_runner.mjs';
const fixture=process.argv[2];
if(!/^m32-3-play-[A-Za-z0-9]+$/.test(fixture??'')) throw Error('pass a packaged fixture name');
const session=new GateSession('m31-b-runtime-restart');
try {
  const port=await session.port(), profile=session.profile(), chrome=findChrome();
  if(!chrome) throw Error('Chrome unavailable');
  const env={...process.env,PHYSX_M31_B_RUNTIME_CACHE:'1',PHYSX_M31_B_RUNTIME_BR:'1'};
  const server=session.spawn(process.execPath,['scripts/m19_local_server.js','.',String(port)],{env,stdio:['ignore','pipe','pipe']});
  let text='';
  await Promise.race([new Promise((resolve,reject)=>{
    server.stdout.on('data',data=>{text+=data.toString(); if(text.includes(`:${port}`)) resolve();});
    server.once('exit',()=>reject(Error('server exited')));
  }),new Promise((_,reject)=>setTimeout(()=>reject(Error('server timeout')),10000))]);
  const url=`http://127.0.0.1:${port}/examples/m31-b-runtime-cache/?fixture=${fixture}`;
  const observations=[];
  for(let i=0;i<2;i++) {
    const result=spawnSync(chrome,['--headless=new','--no-sandbox','--disable-gpu','--no-first-run',
      `--user-data-dir=${profile}`,'--virtual-time-budget=10000','--dump-dom',url],
      {encoding:'utf8',timeout:60000,windowsHide:true});
    if(result.status!==0) throw Error(`Chrome exited ${result.status}: ${result.stderr?.slice(-1000)}`);
    const match=/RUNTIME_CACHE_RESTART_PASS (\{[^<]+\})/.exec(result.stdout);
    if(!match) throw Error(`missing browser result: ${result.stdout.slice(-1000)}`);
    observations.push(JSON.parse(match[1]));
  }
  if(observations[0].transferBytes<=0 || observations[1].hits===0 ||
    observations[1].transferBytes>=observations[0].transferBytes) throw Error(`runtime cache not reused: ${JSON.stringify(observations)}`);
  console.log('M31_B_RUNTIME_RESTART_CACHE_PASS',JSON.stringify(observations));
} finally { session.cleanup(); }
