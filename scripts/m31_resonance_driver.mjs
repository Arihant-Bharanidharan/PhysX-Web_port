// M31 OPERATION RESONANCE LANE D — serial browser-gate driver.
//
// Runs the five bounded RESONANCE fixtures through the REAL browser gate,
// strictly one at a time (GPU-heavy gates never overlap). Every gate gets its
// own 300 s timeout. A fixture PASS marker is only the first line of its
// <pre id="output">; the JSON payload that follows is re-checked here with
// Node-side assertions. This driver never emits a fixture marker as its own
// verdict line, and it runs NO legacy suites. It reports a consolidated
// PASS/FAIL table and sets process.exitCode = 1 if any gate or assertion fails.
import { runBrowserGate } from './m31_browser_gate.mjs';

const TIMEOUT_MS = 300000;

function parsePayload(text) {
  const newline = text.indexOf('\n');
  if (newline < 0) throw new Error('fixture output had no JSON line after the marker');
  return JSON.parse(text.slice(newline + 1));
}

function checkCommon(payload, check) {
  check(payload.status && payload.status.startsWith('PHYSX_'),
    'fixture JSON status is a PHYSX terminal marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length >= 10,
    'fixture emitted a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no FATAL line');
  const modules = payload.results?.modules ?? {};
  const failed = Object.entries(modules).filter(([, value]) => value?.ok === false);
  check(failed.length === 0,
    'every production/dependency module resolved through the document import map');
}

const gates = [
  {
    name: 'Advanced spatial audio',
    tag: 'm31-resonance-audio',
    exampleRelPath: 'examples/m31-resonance-audio',
    pass: 'PHYSX_ADVANCED_AUDIO_PASS',
    fail: 'PHYSX_ADVANCED_AUDIO_FAIL',
    verify(payload, check) {
      const r = payload.results ?? {};
      const c = r.contextCreations ?? {};
      check(c.afterImport?.audioContext === 0 && c.afterImport?.offlineAudioContext === 0,
        'importing the audio modules constructed zero audio contexts');
      check(r.constructorPatch?.offlineAudioContext === true,
        'a real OfflineAudioContext constructor was counted for deterministic renders');
      const left = r.leftRender ?? {};
      const right = r.rightRender ?? {};
      check(left.renderedFrames > 0 && right.renderedFrames > 0,
        'two fresh offline contexts each rendered a full bounded buffer');
      check(left.leftRms > 0 && left.rightRms > 0 && right.leftRms > 0 && right.rightRms > 0,
        'all four rendered channels contain real signal');
      check(left.asymmetry > 0.02 && right.asymmetry > 0.02,
        'both renders exceed the 2% L/R RMS asymmetry threshold');
      check(left.dominant === 'left' && right.dominant === 'right',
        'moving the source from left to right flipped the dominant channel');
      const caps = r.facadeBusStatus?.capabilities ?? {};
      check(caps.eq && caps.compression && caps.convolver && caps.bufferCreation
        && r.facadeBusStatus?.hasIR === true,
      'the facade bus drives real EQ/compressor/convolver nodes with a real IR');
      const status = r.advancedStatus ?? {};
      check(status.busCount >= 2 && status.busNames?.includes('ambience')
        && status.busNames?.includes('aux'),
      'both mixer buses are live in the real spatial-audio status');
      check(status.playedVoices >= 3 && status.pooledVoices >= 1
        && status.pausedVoices === 0,
      'pooled voices were played, paused and resumed on real Web Audio nodes');
      check(r.directBusBefore?.compressionEnabled === true
        && r.directBusAfter?.gain === 0.4 && r.directBusAfter?.compressionEnabled === false,
      'the direct createMixerBus route changed real native node state');
      check(c.final?.audioContext === 0 && c.final?.offlineAudioContext >= 4,
        'no realtime context was ever constructed; offline contexts were explicit');
      check(/no JS replacement mixer/.test(String(r.claim ?? '')),
        'the claim explicitly excludes a JavaScript replacement mixer');
    },
  },
  {
    name: 'Acoustic propagation',
    tag: 'm31-resonance-acoustics',
    exampleRelPath: 'examples/m31-resonance-acoustics',
    pass: 'PHYSX_ACOUSTIC_PROPAGATION_PASS',
    fail: 'PHYSX_ACOUSTIC_PROPAGATION_FAIL',
    verify(payload, check) {
      const r = payload.results ?? {};
      const c = r.contextCreations ?? {};
      check(c.afterImport?.audioContext === 0 && c.afterImport?.offlineAudioContext === 0
        && c.afterEvaluate?.audioContext === 0 && c.afterEvaluate?.offlineAudioContext === 0,
      'headless evaluate() and module import constructed zero audio contexts');
      check(c.afterBake?.audioContext === 0,
        'the bounded baked render constructed no realtime AudioContext');
      const e = r.evaluation ?? {};
      check(e.freeField?.effect === 'approximate' && e.freeField?.occlusion === 0,
        'the geometry-free case is honestly labelled approximate with zero occlusion');
      check(e.room?.effect === 'dynamic' && e.room?.backend === 'three.Raycaster'
        && e.room?.hitCount > 0,
      'the room case is a real dynamic three.Raycaster evaluation');
      check(e.room?.rayCount > 0 && e.room?.rayCount <= 512,
        'the reported ray count is real and within the <=512 bound');
      check(e.blocked?.occlusion === 1
        && e.blocked?.directRms < e.freeField?.directRms,
      'a real occluder flipped binary occlusion and attenuated direct energy');
      check(r.derived?.earlyRms > 0 && r.derived?.lateRms > 0
        && r.derived?.totalWithRoomRms > r.derived?.directOnlyRms,
      'derived early/late RMS are positive and room energy exceeds direct-only');
      check(r.capabilities?.raycaster === true && r.capabilities?.offlineAudio === true
        && r.capabilities?.convolver === true,
      'real raycasting and offline convolver capabilities were detected');
      check(r.capabilities?.waveEquationSolver === false
        && r.capabilities?.successMarker === false && r.steamAudio?.treatedAsPass === false,
      'no wave-equation solver is claimed and dependency presence never emits PASS');
      check(r.effects?.baked === 'baked' && r.bakedProbe?.rms > 0
        && r.bakedProbe?.pathCount >= 1 && r.bakedProbe?.waveEquationSolver === false,
      'the baked probe is a real ConvolverNode render derived from paths');
      check(r.bounds?.rayLimit === 512 && r.bounds?.irLimit === 1,
        'the fixture declares the bounded <=512-ray / <=1s-IR envelope');
    },
  },
  {
    name: 'Universal asset formats',
    tag: 'm31-resonance-assets',
    exampleRelPath: 'examples/m31-resonance-assets',
    pass: 'PHYSX_ASSET_FORMATS_PASS',
    fail: 'PHYSX_ASSET_FORMATS_FAIL',
    verify(payload, check) {
      const r = payload.results ?? {};
      const loads = r.loads ?? {};
      for (const format of ['glb', 'obj', 'stl', 'gltf']) {
        const view = loads[format] ?? {};
        check(view.objects > 0 && view.meshes > 0 && view.vertices > 0 && view.triangles > 0,
          `${format} re-imported with real non-zero objects/vertices/triangles`);
      }
      check(r.statusAfterLoads?.loads === 4 && r.statusAfterLoads?.cacheSize === 4,
        'four distinct real byte payloads were loaded and cached');
      check(r.cache?.find((entry) => entry.url === './fixtures/fixture.glb')?.refcount === 2,
        'the cached GLB refcount incremented on a repeated real load');
      check(/AssetLoadCancelledError/.test(String(r.directCancel?.error ?? ''))
        && /AssetLoadCancelledError/.test(String(r.signalCancel?.error ?? '')),
      'direct cancel and AbortSignal cancel both rejected with the typed error');
      for (const format of ['glb', 'gltf', 'obj', 'stl', 'ply']) {
        check(r.exports?.[format]?.bytes > 0,
          `exportAsset(..., "${format}") produced real non-empty output`);
      }
      check(r.roundTrip?.meshes > 0 && r.roundTrip?.vertices > 0,
        'exported GLB bytes were re-imported from a blob URL with real geometry');
      check(r.telemetry?.gpuReadbacks === 0 && r.telemetry?.gpuUploads === 0
        && Array.isArray(r.telemetry?.zeroCopyPaths)
        && r.telemetry.zeroCopyPaths.length === 0,
      'transfer telemetry reports no fabricated GPU/zero-copy paths');
      const cooks = r.cookFailClosed ?? [];
      check(cooks.length === 2 && cooks.every((a) => /real TriangleMeshCooker/.test(String(a.error ?? ''))),
        'cookColliders failed closed for both cookers without fabricating a collider');
      check(r.dispose?.removed === r.dispose?.before && r.dispose?.after === 0,
        'dispose() released every cached asset and cleared the cache');
    },
  },
  {
    name: 'Character animation',
    tag: 'm31-resonance-animation',
    exampleRelPath: 'examples/m31-resonance-animation',
    pass: 'PHYSX_CHARACTER_ANIMATION_PASS',
    fail: 'PHYSX_CHARACTER_ANIMATION_FAIL',
    verify(payload, check) {
      const r = payload.results ?? {};
      check(r.controller?.ownsSingleMixer === true && r.controller?.advisory === true,
        'a single real AnimationMixer controller was created as advisory');
      check(r.captureAfterUpdate?.time === 0.25
        && r.captureAfterUpdate?.joints?.length === 5,
      'captureFrame() reported the real mixer clock and all skeleton bones');
      check(r.baked?.times === 11 && r.baked?.trackValues === 33,
        'bakeToClip() deterministically sampled the bounded real clip');
      check(JSON.stringify(r.stateSequence)
        === JSON.stringify(['Idle', 'Walk', 'Run', 'Jump', 'Land', 'Idle']),
      'the real XState machine followed the expected transition sequence');
      check(r.invalidTransition === 'Idle',
        'an invalid event was rejected by the real state machine');
      const own = r.ownership ?? {};
      check(Array.isArray(own.physicsPosition)
        && own.physicsPosition.length === 3
        && own.physicsPosition.every((n) => n === 6)
        && own.animationPosition?.[0] > 0,
      'the physics-owned transform was unchanged while the animation-owned one moved');
      const gpu = r.gpuProbe ?? {};
      check(['measured', 'unsupported'].includes(gpu.status)
        && gpu.width === 64 && gpu.height === 64,
      'the optional GPU probe ended in a labelled 64x64 state');
      check(/physics bodies stay authoritative/.test(String(r.claim ?? '')),
        'the claim explicitly preserves physics authority');
    },
  },
  {
    name: 'IK and retarget',
    tag: 'm31-resonance-ik-retarget',
    exampleRelPath: 'examples/m31-resonance-ik-retarget',
    pass: 'PHYSX_ANIMATION_IK_RETARGET_PASS',
    fail: 'PHYSX_ANIMATION_IK_RETARGET_FAIL',
    verify(payload, check) {
      const r = payload.results ?? {};
      check(r.ikHandle?.hasSolver === true,
        'createIK() built a real CCDIKSolver with an update() method');
      const solve = r.ikSolve ?? {};
      check(Number.isFinite(solve.beforeError) && Number.isFinite(solve.afterError)
        && solve.beforeError > solve.afterError,
      'the real IK solve reduced a finite measured end-effector error');
      check(solve.afterError < 0.05 && solve.solved === true && solve.iterations === 40,
        'the real IK solve converged below 0.05 in the requested iterations');
      const rt = r.retarget ?? {};
      check(rt.sourceJointCount === 5 && rt.targetJointCount === 5
        && rt.jointError >= 0 && rt.trackCount > 0,
      'retargeting counted both real rigs and measured a finite joint error');
      const own = r.ownership ?? {};
      check(Array.isArray(own.lockedBone) && own.lockedBone[0] === 4
        && own.lockedBone[1] === 0 && own.lockedBone[2] === 0
        && own.freeBone?.[0] > 0,
      'the physics-owned bone was unchanged while the animation-owned bone moved');
      check(r.frame?.jointCount >= 10 && Array.isArray(r.frame?.names)
        && r.frame.names.every((name) => typeof name === 'string'),
      'captureFrame() read the named world joints of both skeletons');
      check(Number.isFinite(r.frame?.bounds?.min?.[0])
        && Number.isFinite(r.frame?.bounds?.max?.[0]),
      'captureFrame() produced real finite bounds');
    },
  },
];

const report = [];
for (let index = 0; index < gates.length; index += 1) {
  const gate = gates[index];
  process.stdout.write(`\n=== [${index + 1}/${gates.length}] ${gate.name} — real browser gate ===\n`);
  let result;
  try {
    // Awaited serially: at most one (potentially GPU-heavy) gate is live.
    result = await runBrowserGate({
      tag: gate.tag,
      exampleRelPath: gate.exampleRelPath,
      passMarker: gate.pass,
      failMarker: gate.fail,
      timeoutMs: TIMEOUT_MS,
      query: 'm31_headless=1',
    });
  } catch (error) {
    result = {
      passed: false, timedOut: false, text: '', consoleLines: [], elapsed: '0.0',
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
    process.stdout.write(`[${gate.tag}] gate threw: ${result.error}\n`);
  }

  const problems = [];
  const check = (condition, message) => {
    if (condition) {
      process.stdout.write(`DRIVER_ASSERT_OK|${gate.tag}|${message}\n`);
    } else {
      problems.push(message);
      process.stdout.write(`DRIVER_ASSERT_FAIL|${gate.tag}|${message}\n`);
    }
  };

  if (result.error) problems.push(`browser gate threw: ${result.error}`);
  const text = String(result.text ?? '');
  check(result.passed === true, 'browser gate reported passed=true');
  check(result.timedOut === false, 'browser gate did not time out');
  check(text.startsWith(gate.pass), 'fixture textContent starts with the expected PASS marker');

  let checksRun = 3;
  if (result.passed) {
    let payload = null;
    try {
      payload = parsePayload(text);
      check(true, 'fixture emitted parseable JSON after the leading marker line');
    } catch (error) {
      problems.push(`fixture JSON could not be parsed: ${error.message}`);
      check(false, 'fixture emitted parseable JSON after the leading marker line');
    }
    checksRun += 1;
    if (payload) {
      checkCommon(payload, check);
      gate.verify(payload, check);
      checksRun += payload.checks?.length ?? 0;
    }
  }
  if (result.consoleLines?.length) {
    const external = result.consoleLines.filter((line) => line.includes('[external-blocked]'));
    check(external.length === 0,
      'no fixture request needed a blocked external/CDN resource');
  }

  const verdict = result.passed && problems.length === 0 ? 'PASS' : 'FAIL';
  report.push({
    gate: gate.name, marker: gate.pass, verdict,
    gatePassed: result.passed, timedOut: result.timedOut,
    driverProblems: problems.length, assertions: checksRun, elapsed: result.elapsed,
  });
}

process.stdout.write('\n=== M31 RESONANCE LANE D CONSOLIDATED REPORT ===\n');
for (const [index, row] of report.entries()) {
  process.stdout.write(
    `${index + 1}. ${row.verdict.padEnd(4)} | ${row.gate} | ${row.marker} | `
    + `gate=${row.gatePassed ? 'PASS' : row.timedOut ? 'TIMEOUT' : 'FAIL'} `
    + `driverProblems=${row.driverProblems} asserts=${row.assertions} elapsed=${row.elapsed}s\n`,
  );
}
const passedCount = report.filter((row) => row.verdict === 'PASS').length;
const problemCount = report.reduce((sum, row) => sum + row.driverProblems, 0);
const overall = passedCount === gates.length && problemCount === 0 ? 'PASS' : 'FAIL';
process.stdout.write(
  `OVERALL ${overall} — ${passedCount}/${gates.length} gates passed, `
  + `${problemCount} driver assertion problem(s)\n`,
);
// Sixth terminal marker. This is an AGGREGATE verdict, emitted only after all
// five real-browser gates emitted their own production-SDK markers over built
// physx-web dist modules and every Node-side assertion passed. Dependency or
// source presence alone never emits it; it is not a fixture marker.
if (overall === 'PASS') {
  process.stdout.write(
    'PHYSX_M31_RESONANCE_PASS\n'
    + JSON.stringify({
      status: 'PHYSX_M31_RESONANCE_PASS',
      gates: report.map((row) => ({
        gate: row.gate, marker: row.marker, verdict: row.verdict, elapsed: row.elapsed,
      })),
      passedCount,
      totalGates: gates.length,
      problemCount,
      evidence: 'five serial real-browser gates over built physx-web dist modules',
    }) + '\n',
  );
} else {
  process.stdout.write('PHYSX_M31_RESONANCE_FAIL\n');
}
if (overall !== 'PASS') process.exitCode = 1;
