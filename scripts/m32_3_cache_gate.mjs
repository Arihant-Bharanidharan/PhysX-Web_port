import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { runBrowserGate } from './m31_browser_gate.mjs';
const gen=spawnSync(process.execPath,['scripts/m32_generate_delivery_fixture.mjs'],{stdio:'inherit'});
if (gen.status !== 0) throw new Error('fixture generation failed');
mkdirSync('build',{recursive:true});
const dir=mkdtempSync(resolve('build/m32-3-zstd-'));
const source=Buffer.alloc(49152);
for (let i=0;i<source.length;i++) source[i]=(i%16384)%251;
writeFileSync(join(dir,'source.bin'),source);
const fixture=basename(dir);
let python='python3', script=resolve('scripts/m32_3_zstd_pack.py'), linuxDir=dir, prefix=[];
if (process.platform==='win32') {
  const asLinux=(path) => {
    const converted=spawnSync('wsl.exe',['-d','Debian','--','wslpath','-a',path.replace(/\\/g,'/')],{encoding:'utf8'});
    if (converted.status!==0) throw new Error(`WSL path conversion failed: ${converted.stderr}`);
    return converted.stdout.trim();
  };
  python='wsl.exe'; prefix=['-d','Debian','--','python3'];
  script=asLinux(script); linuxDir=asLinux(dir);
}
const packed=spawnSync(python,[...prefix,script,'--output',`${linuxDir}/chunks`,'--chunk-bytes','16384',
  '--url-prefix',`/build/${fixture}/chunks`,`${linuxDir}/source.bin`],{stdio:'inherit'});
if (packed.status!==0) throw new Error('Zstandard fixture generation failed');
const result=await runBrowserGate({tag:'m32-3-cache',exampleRelPath:'examples/m32-3-cache',
  passMarker:'M32_3_IDB_CACHE_PASS',failMarker:'M32_3_IDB_CACHE_FAIL',timeoutMs:60000,query:`fixture=${fixture}`});
if (!result.passed) process.exitCode=1;
