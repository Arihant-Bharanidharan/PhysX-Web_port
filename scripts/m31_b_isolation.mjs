import fs from 'node:fs';
import { runBrowserGate } from './m31_browser_gate.mjs';

const fixture = process.argv[2] ?? 'm32-3-play-JYJdYQ';
const exampleRelPath = `build/${fixture}/example`;
const outputDir = `build/${fixture}/isolation`;
fs.mkdirSync(outputDir, { recursive: true });
const allResults = {};
const rounds = process.env.ISOLATION_CONDITIONS
  ? [['selected', process.env.ISOLATION_CONDITIONS.split(',').filter(Boolean)]]
  : process.env.ISOLATION_ROUND === 'reverse'
  ? [['reverse', ['D', 'C', 'B', 'A']]]
  : [['forward', ['A', 'B', 'C', 'D']], ['reverse', ['D', 'C', 'B', 'A']]];
for (const [round, order] of rounds) {
const results = [];
const conditions = process.env.ISOLATION_CONDITIONS?.split(',').filter(Boolean) ?? order;
for (const isolation of conditions) {
  const result = await runBrowserGate({
    tag: `m31-b-isolation-${isolation}`,
    exampleRelPath,
    passMarker: 'M31_B_ISOLATION_PASS',
    failMarker: 'M32_3_PLAY_INTEGRATION_FAIL',
    timeoutMs: 180000,
    query: `fixture=${fixture}&test=1&isolation=${isolation}&isolationConcurrency=${process.env.ISOLATION_CONCURRENCY ?? '2'}&testBandwidth=2000000&testLatency=80`,
  });
  if (!result.passed) throw new Error(`condition ${isolation} failed: ${result.text.slice(-3000)}`);
  const marker = result.text.lastIndexOf('M31_B_ISOLATION_PASS');
  const payload = result.text.slice(marker + 'M31_B_ISOLATION_PASS'.length).trim().replace(/^\\n/, '');
  const parsed = JSON.parse(payload);
  if (['C', 'D'].includes(isolation)) {
    const telemetry=parsed.telemetry;
    if (!telemetry || telemetry.workerDecodes < 1 || telemetry.workerDecodedBytes < 1 ||
        telemetry.workerBufferBytesInFlight !== 0 || telemetry.workerBufferBytesPeak < 1) {
      throw new Error(`condition ${isolation} did not prove bounded worker decoding: ${JSON.stringify(telemetry)}`);
    }
    if (isolation === 'C' && parsed.backgroundDecode?.assetCount < 1) {
      throw new Error('condition C did not decode its background assets');
    }
  }
  results.push(parsed);
  fs.writeFileSync(`${outputDir}/${round}-${isolation}.json`, JSON.stringify(parsed, null, 2));
  process.stdout.write(JSON.stringify({ condition: isolation, frames: parsed.scenarioFrames,
    trajectoryDigest: parsed.trajectoryDigest, frameDigest: parsed.frameDigest,
    raf: { median: parsed.rafIntervalMedianMs, p95: parsed.rafIntervalP95Ms,
      max: parsed.largestRafIntervalMs, over50: parsed.streamingIntervalsOver50Ms },
    phase: parsed.framePhaseSummary, longTasks: parsed.longTaskSummary,
    backgroundDurationMs: parsed.backgroundDurationMs, gpuFenceCount: parsed.gpuCompletionFenceCount,
    gpuFenceP95Ms: parsed.gpuCompletionFenceLatencyMs?.slice().sort((a,b)=>a-b)[Math.floor((parsed.gpuCompletionFenceLatencyMs.length-1)*.95)] ?? null,
    gpuFenceMaxMs: Math.max(0,...(parsed.gpuCompletionFenceLatencyMs??[])),
    downloads: parsed.backgroundDownload, decodes: parsed.backgroundDecode,
    decoderTelemetry: {workers:parsed.telemetry.workerDecodes,main:parsed.telemetry.mainThreadDecodes,
      decompressionMs:parsed.telemetry.decompressionMs,hashMs:parsed.telemetry.hashMs,
      persistentCacheMs:parsed.telemetry.persistentCacheMs},
    assetProcessingSummary: parsed.assetProcessingSummary }, null, 2) + '\n');
}
const trajectory = new Set(results.map(result => result.trajectoryDigest));
const rendered = new Set(results.map(result => result.frameDigest));
if (trajectory.size !== 1) throw new Error(`trajectory differs across conditions: ${[...trajectory]}`);
if (rendered.size !== 1) throw new Error(`initial rendered frame differs across conditions: ${[...rendered]}`);
allResults[round] = results;
}
fs.writeFileSync(`${outputDir}/summary.json`, JSON.stringify(allResults, null, 2));
