// Four serial fresh-profile observations on the same packaged fixture.
import { writeFileSync, existsSync } from 'node:fs';
import { runBrowserGate } from './m31_browser_gate.mjs';
const fixture=process.argv[2];
const sync=process.argv.includes('--sync');
const whole=process.argv.includes('--whole');
if(!/^m32-3-play-[A-Za-z0-9]+$/.test(fixture??'')) throw Error('pass an existing packaged fixture name');
if(!existsSync(`build/${fixture}/example/index.html`)) throw Error('fixture has no frozen benchmark driver; create a fresh fixture');
process.env.PHYSX_M32_ISOLATE='1';
const observations=[];
for(const order of ['progressive-first','eager-first','eager-first','progressive-first']) {
  const result=await runBrowserGate({tag:`m31-b-${order}`,exampleRelPath:`build/${fixture}/example`,
    passMarker:'M32_3_PLAY_INTEGRATION_PASS',failMarker:'M32_3_PLAY_INTEGRATION_FAIL',timeoutMs:180000,
    query:`fixture=${fixture}&test=1&order=${order}${sync?'&sync=1':''}${whole?'&whole=1':''}`});
  if(!result.passed) throw Error(`${order} benchmark failed`);
  observations.push({order,results:JSON.parse(result.text.slice(result.text.indexOf('\n')+1))});
}
const output=`build/${fixture}/counterbalanced${sync?'-sync':''}${whole?'-whole':'-striped'}.json`;
writeFileSync(output,JSON.stringify({observations},null,2));
console.log(`Counterbalanced results: ${output}`);
