import fs from 'node:fs';
import { runBrowserGate } from './m31_browser_gate.mjs';

const fixture = process.argv[2] ?? 'm32-3-play-JYJdYQ';
process.env.PHYSX_M31_B_BYTES_PER_SECOND = '2000000';
process.env.PHYSX_M31_B_LATENCY_MS = '40';
const result = await runBrowserGate({
  tag: 'm31-b-counterbalanced-completion',
  exampleRelPath: `build/${fixture}/example`,
  passMarker: 'M32_3_PLAY_INTEGRATION_PASS',
  failMarker: 'M32_3_PLAY_INTEGRATION_FAIL',
  timeoutMs: 180000,
  query: `fixture=${fixture}&test=1&order=progressive-first`,
});
if (!result.passed) throw new Error(result.text.slice(-3000));
const marker = result.text.lastIndexOf('M32_3_PLAY_INTEGRATION_PASS');
const data = JSON.parse(result.text.slice(marker + 'M32_3_PLAY_INTEGRATION_PASS'.length).trim());
const evidencePath = `build/${fixture}/counterbalanced-completion.json`;
fs.writeFileSync(evidencePath, JSON.stringify(data, null, 2));
process.stdout.write(JSON.stringify({ evidencePath, firstPlayableMs:{progressive:data.progressive.firstPlayableMs,
  eager:data.eager.firstPlayableMs,warm:data.warm.firstPlayableMs},
  assetBytesBeforePlay:{progressive:data.progressive.startupBytes,eager:data.eager.startupBytes,warm:data.warm.startupBytes},
  frameDigest:data.progressive.frameDigest,trajectoryFrames:data.progressive.scenarioFrames,
  modes: Object.keys(data) }, null, 2) + '\n');
