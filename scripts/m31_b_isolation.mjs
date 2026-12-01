import fs from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { runBrowserGate } from './m31_browser_gate.mjs';

const fixture = process.argv[2] ?? 'm32-3-play-JYJdYQ';
const exampleRelPath = `build/${fixture}/example`;
const policyName=process.env.ISOLATION_POLICY??'adaptive';
const outputDir = `build/${fixture}/isolation-${policyName}`;
fs.mkdirSync(outputDir, { recursive: true });
const allResults = {};
const powershell = (script) => new Promise((resolve) => execFile('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script],
  {timeout:10000,windowsHide:true}, (error,stdout) => resolve(error?null:stdout.trim())));
const existingChromePids = async () => {
  if(process.platform!=='win32') return [];
  const output=await powershell('(Get-Process chrome -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id) -join ","');
  return output?output.split(',').map(Number).filter(Number.isSafeInteger):[];
};
const sampleProcessCpu = async (excludedPids) => {
  if (process.platform !== 'win32') return null;
  const skip=excludedPids.length?excludedPids.join(','):'-1';
  const script = `$skip=@(${skip}); $p=@(Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.Id }); $cpu=($p | Measure-Object CPU -Sum).Sum; $ws=($p | Measure-Object WorkingSet64 -Sum).Sum; @{cpuSeconds=[double]$cpu;workingSetBytes=[double]$ws;processCount=$p.Count;processIds=@($p | ForEach-Object Id)} | ConvertTo-Json -Compress`;
  const output=await powershell(script);
  if(!output) return null;
  try { return JSON.parse(output); } catch { return null; }
};
const rounds = process.env.ISOLATION_CONDITIONS
  ? [['selected', process.env.ISOLATION_CONDITIONS.split(',').filter(Boolean)]]
  : process.env.ISOLATION_ROUND === 'reverse'
  ? [['reverse', ['D', 'C', 'B', 'A']]]
  : [['forward', ['A', 'B', 'C', 'D']], ['reverse', ['D', 'C', 'B', 'A']]];
for (const [round, order] of rounds) {
const results = [];
const conditions = process.env.ISOLATION_CONDITIONS?.split(',').filter(Boolean) ?? order;
for (const isolation of conditions) {
  const processSamples=[];
  const excludedChromePids=await existingChromePids();
  let previousProcessSample=await sampleProcessCpu(excludedChromePids);
  if(previousProcessSample) previousProcessSample.at=Date.now();
  let sampling=false;
  const cpuTimer=setInterval(async()=>{
    if(sampling) return;
    sampling=true;
    try {
      const current=await sampleProcessCpu(excludedChromePids);
      if(!current) return;
      const now=Date.now();
      if(previousProcessSample) {
        const elapsedMs=now-previousProcessSample.at;
        const cpuMs=(current.cpuSeconds-previousProcessSample.cpuSeconds)*1000;
        const cores=os.cpus().length;
        processSamples.push({startEpochMs:previousProcessSample.at,endEpochMs:now,elapsedMs,cpuMs,cpuPercentOfCapacity:Math.max(0,100*cpuMs/(elapsedMs*cores)),
          cpuPercentOfOneCore:Math.max(0,100*cpuMs/elapsedMs),workingSetBytes:current.workingSetBytes,
          processCount:current.processCount,processNames:current.processIds??[]});
      }
      current.at=now;
      previousProcessSample=current;
    } finally { sampling=false; }
  },2000);
  cpuTimer.unref?.();
  let result;
  try { result = await runBrowserGate({
    tag: `m31-b-isolation-${isolation}`,
    exampleRelPath,
    passMarker: 'M31_B_ISOLATION_PASS',
    failMarker: 'M32_3_PLAY_INTEGRATION_FAIL',
    timeoutMs: 180000,
    query: `fixture=${fixture}&test=1&isolation=${isolation}&isolationConcurrency=${process.env.ISOLATION_CONCURRENCY ?? '2'}&testBandwidth=2000000&testLatency=80&backgroundPolicy=${process.env.ISOLATION_POLICY??'fixed'}&resourceProfile=${process.env.ISOLATION_PROFILE??'auto'}${process.env.ISOLATION_BACKGROUND_CONCURRENCY?`&backgroundConcurrency=${process.env.ISOLATION_BACKGROUND_CONCURRENCY}`:''}${process.env.ISOLATION_DECODE_MODE?`&decodeMode=${process.env.ISOLATION_DECODE_MODE}`:''}${process.env.ISOLATION_NO_IDB?'&profileDisableIdb=1':''}${process.env.ISOLATION_NO_GPU_UPLOADS?'&profileNoGpuUploads=1':''}`,
    traceFile: process.env.M31_TRACE_DIR ? path.resolve(process.env.M31_TRACE_DIR, `${policyName}-${round}-${isolation}.json`) : undefined,
  }); } finally {
    clearInterval(cpuTimer);
    while(sampling) await new Promise(resolve=>setTimeout(resolve,50));
  }
  if (!result.passed) throw new Error(`condition ${isolation} failed: ${result.text.slice(-3000)}`);
  const marker = result.text.lastIndexOf('M31_B_ISOLATION_PASS');
  const payload = result.text.slice(marker + 'M31_B_ISOLATION_PASS'.length).trim().replace(/^\\n/, '');
  const parsed = JSON.parse(payload);
  const cpuCapacity=processSamples.map(sample=>sample.cpuPercentOfCapacity);
  const backgroundSamples=processSamples.flatMap(sample=>{
    const overlap=Math.max(0,Math.min(sample.endEpochMs,parsed.backgroundFinishedEpochMs)-
      Math.max(sample.startEpochMs,parsed.backgroundStartEpochMs));
    if(!overlap || !sample.elapsedMs) return [];
    const scaledCpuMs=sample.cpuMs*overlap/sample.elapsedMs;
    return [{...sample,overlapMs:overlap,scaledCpuMs,
      cpuPercentOfCapacity:100*scaledCpuMs/(overlap*os.cpus().length)}];
  });
  const backgroundCpuCapacity=backgroundSamples.map(sample=>sample.cpuPercentOfCapacity);
  const backgroundCpuWallMs=backgroundSamples.reduce((sum,sample)=>sum+sample.overlapMs,0);
  const backgroundCpuMs=backgroundSamples.reduce((sum,sample)=>sum+sample.scaledCpuMs,0);
  parsed.processCpu=process.platform==='win32'?{
    samples:processSamples.length,
    averagePercentOfCapacity:cpuCapacity.length?cpuCapacity.reduce((sum,value)=>sum+value,0)/cpuCapacity.length:null,
    peakPercentOfCapacity:cpuCapacity.length?Math.max(...cpuCapacity):null,
    averagePercentOfOneCore:processSamples.length?processSamples.reduce((sum,sample)=>sum+sample.cpuPercentOfOneCore,0)/processSamples.length:null,
    peakWorkingSetBytes:processSamples.length?Math.max(...processSamples.map(sample=>sample.workingSetBytes)):null,
    sampledChromePids:[...new Set(processSamples.flatMap(sample=>sample.processNames))],
    backgroundSamples:backgroundSamples.length,
    backgroundAveragePercentOfCapacity:backgroundCpuWallMs?100*backgroundCpuMs/(backgroundCpuWallMs*os.cpus().length):null,
    backgroundPeakPercentOfCapacity:backgroundCpuCapacity.length?Math.max(...backgroundCpuCapacity):null,
    backgroundPeakWorkingSetBytes:backgroundSamples.length?Math.max(...backgroundSamples.map(sample=>sample.workingSetBytes)):null,
    sampleIntervalMs:2000,
    note:'Sampled owned Chrome/server process-tree CPU time and working set; CPU percentage is normalized across logical processors and excludes GPU-driver work.'
  }:{available:false,note:'Owned process-tree CPU telemetry is implemented only on Windows.'};
  parsed.workerUtilization={workerBusyMs:parsed.backgroundWorkerTelemetry.workerBusyMs,
    decodedBytes:parsed.backgroundWorkerTelemetry.workerDecodedBytes,
    decodeCount:parsed.backgroundWorkerTelemetry.workerDecodes,
    activePeak:parsed.backgroundWorkerTelemetry.activePeak,
    busyWorkerCoreEquivalent:parsed.backgroundDurationMs>0?parsed.backgroundWorkerTelemetry.workerBusyMs/parsed.backgroundDurationMs:null,
    note:'Summed worker wall-busy time divided by background wall time; this is concurrency utilization, not CPU utilization.'};
  if (['C', 'D'].includes(isolation)) {
    const telemetry=parsed.telemetry;
    if (!telemetry || telemetry.workerDecodes < 1 || telemetry.workerDecodedBytes < 1 ||
        telemetry.workerBufferBytesInFlight !== 0 || telemetry.workerBufferBytesPeak < 1) {
      throw new Error(`condition ${isolation} did not prove bounded worker decoding: ${JSON.stringify(telemetry)}`);
    }
    if (!(parsed.backgroundWorkerTelemetry?.workerDecodes>0) || !(parsed.backgroundWorkerTelemetry?.workerDecodedBytes>0)) {
      throw new Error(`condition ${isolation} did not prove worker decoding during its background phase`);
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
      workerBusyMs:parsed.telemetry.workerBusyMs,workerActivePeak:parsed.telemetry.workerDecodesInFlightPeak,
      decompressionMs:parsed.telemetry.decompressionMs,hashMs:parsed.telemetry.hashMs,
      persistentCacheMs:parsed.telemetry.persistentCacheMs},
    processCpu:parsed.processCpu,workerUtilization:parsed.workerUtilization,
    memory:{peakJsHeapBytes:parsed.peakJsHeap,userAgentBytes:parsed.agentMemoryBytes,
      runtimeResources:parsed.runtimeResources},
    adaptivePolicy:{profile:parsed.telemetry.resourceProfile,limit:parsed.telemetry.backgroundConcurrencyLimit,
      ceiling:parsed.telemetry.backgroundConcurrencyCeiling,backgroundBytesInFlight:parsed.telemetry.backgroundBytesInFlight,
      maxBackgroundBytesInFlight:parsed.telemetry.maxBackgroundBytesInFlight,deferredChecks:parsed.telemetry.backgroundDeferredChecks},
    assetProcessingSummary: parsed.assetProcessingSummary }, null, 2) + '\n');
}
const trajectory = new Set(results.map(result => result.trajectoryDigest));
const rendered = new Set(results.map(result => result.frameDigest));
if (trajectory.size !== 1) throw new Error(`trajectory differs across conditions: ${[...trajectory]}`);
if (rendered.size !== 1) throw new Error(`initial rendered frame differs across conditions: ${[...rendered]}`);
allResults[round] = results;
fs.writeFileSync(`${outputDir}/${round}-summary.json`, JSON.stringify({[round]:results}, null, 2));
}
fs.writeFileSync(`${outputDir}/summary.json`, JSON.stringify(allResults, null, 2));
