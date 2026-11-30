import { runBrowserGate } from './m31_browser_gate.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const generated = spawnSync(process.execPath, ['scripts/m32_generate_delivery_fixture.mjs'],
  { cwd: new URL('..', import.meta.url), encoding: 'utf8', windowsHide: true });
if (generated.status !== 0) throw new Error(`fixture generation failed: ${generated.stderr}`);
console.log(generated.stdout.trim());

const results = [];
for (const mode of ['eager', 'progressive']) {
  const result = await runBrowserGate({
    tag: `m32-delivery-${mode}`,
    exampleRelPath: 'examples/m32-delivery',
    passMarker: 'PHYSX_M32_BROWSER_DELIVERY_PASS',
    failMarker: 'PHYSX_M32_BROWSER_DELIVERY_FAIL',
    query: `mode=${mode}`,
    timeoutMs: 60000,
  });
  if (!result.passed) throw new Error(`${mode} browser gate failed`);
  results.push(JSON.parse(result.text.slice(result.text.indexOf('\n') + 1)));
}
const [eager, progressive] = results;
if (progressive.payloadBytes >= eager.payloadBytes || progressive.browserTransferBytes >= eager.browserTransferBytes
  || progressive.integrityFailures !== 0 || eager.integrityFailures !== 0) {
  throw new Error(`browser transfer/correctness comparison failed: ${JSON.stringify(results)}`);
}
console.log(JSON.stringify({ schema: 'physx-m32-browser-delivery-v1',
  sourceCommit: spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
  sourceDigest: createHash('sha256')
    .update(readFileSync(resolve('packages/physx-web/src/lossless-delivery.ts')))
    .update(readFileSync(resolve('packages/physx-web/src/sdk.ts')))
    .update(readFileSync(resolve('examples/m32-delivery/index.html'))).digest('hex'),
  manifestDigest: createHash('sha256').update(readFileSync(resolve('build/m32-delivery-fixture/manifest.json'))).digest('hex'),
  eager, progressive }));
console.log('PHYSX_M32_BROWSER_DELIVERY_COMPARISON_PASS');
