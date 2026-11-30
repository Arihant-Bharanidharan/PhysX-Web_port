// Bounded REAL-browser qualification for the M31 headless acoustics surface.
//
// Three honestly-labelled effects are distinguished, never conflated:
//   * "approximate" — free-field evaluation with NO geometry (no raycast);
//   * "dynamic"     — live THREE.Raycaster evaluation against real triangles;
//   * "baked"       — a real OfflineAudioContext.ConvolverNode render.
//
// `evaluate()` MUST remain headless: it constructs no AudioContext at all. The
// optional three-steam-audio dependency is probed as a capability only; its
// presence NEVER emits a PASS marker and no wave-equation solver is claimed.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows. Fatal browser errors are mirrored into <pre id="fatal">.
const PASS = 'PHYSX_ACOUSTIC_PROPAGATION_PASS';
const FAIL = 'PHYSX_ACOUSTIC_PROPAGATION_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = { modules: {} };

function note(line) { lines.push(String(line)); }
function assert(condition, message) {
  if (!condition) throw new Error('ASSERTION_FAILED: ' + message);
  note('ASSERT_OK|' + message);
}
function errText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function finish(status, error) {
  const payload = { status, results, checks: lines, fatal: error ? errText(error) : null };
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}
window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

// ---- Count context construction before any import (evaluate() must be silent) ----
const audioCounter = { n: 0 };
const offlineCounter = { n: 0 };
function installCountingConstructor(name, counter) {
  const Native = globalThis[name];
  if (typeof Native !== 'function') return false;
  class CountingContext extends Native {
    constructor(...args) { super(...args); counter.n += 1; }
  }
  globalThis[name] = CountingContext;
  return true;
}
results.constructorPatch = {
  audioContext: installCountingConstructor('AudioContext', audioCounter),
  offlineAudioContext: installCountingConstructor('OfflineAudioContext', offlineCounter),
};
results.contextCreations = { afterImport: null, afterEvaluate: null, afterBake: null };

async function load(label, specifier) {
  try {
    const module = await import(specifier);
    results.modules[label] = { specifier, ok: true };
    note('MODULE_OK|' + label + '|' + specifier);
    return module;
  } catch (error) {
    results.modules[label] = { specifier, ok: false, error: errText(error) };
    note('MODULE_FAIL|' + label + '|' + specifier + '|' + errText(error));
    throw new Error(`BLOCKER: ${label} (${specifier}) could not be loaded: ${errText(error)}`);
  }
}

// ---- Real triangle-soup geometry (WYSIWYG, placed at identity) -------------
function roomGeometry(half) {
  const s = half;
  const vertices = [];
  const indices = [];
  const quad = (a, b, c, d) => {
    const base = vertices.length / 3;
    vertices.push(...a, ...b, ...c, ...d);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // All six walls are wound so their front faces point INTO the room, so real
  // rays cast from an interior source intersect them with THREE.Raycaster.
  quad([-s, -s, -s], [-s, -s, s], [s, -s, s], [s, -s, -s]); // floor: +Y
  quad([-s, s, s], [-s, s, -s], [s, s, -s], [s, s, s]);     // ceiling: -Y
  quad([-s, -s, s], [-s, -s, -s], [-s, s, -s], [-s, s, s]); // x=-s: +X
  quad([s, -s, -s], [s, -s, s], [s, s, s], [s, s, -s]);     // x=+s: -X
  quad([-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s]); // z=-s: +Z
  quad([s, -s, s], [-s, -s, s], [-s, s, s], [s, s, s]);     // z=+s: -Z
  return [{ id: 'room', vertices, indices, material: 'concrete' }];
}
function wallGeometry() {
  // Single pane between source and listener; front face normal points -X so a
  // ray travelling +X from the source hits it directly.
  return [{
    id: 'blocker',
    vertices: [0, -2, -2, 0, -2, 2, 0, 2, 2, 0, 2, -2],
    indices: [0, 1, 2, 0, 2, 3],
    material: 'concrete',
  }];
}
function bandRms(bands) {
  const values = [bands.low, bands.mid, bands.high];
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
}
function evaluationView(evaluation) {
  return {
    effect: evaluation.effect,
    backend: evaluation.backend,
    model: evaluation.model,
    distance: evaluation.distance,
    occlusion: evaluation.occlusion,
    directRms: bandRms(evaluation.directBands),
    reflectedRms: bandRms(evaluation.reflectedBands),
    totalRms: bandRms(evaluation.totalBands),
    rayCount: evaluation.rayCount,
    hitCount: evaluation.hitCount,
    reflectionCount: evaluation.reflectionCount,
    firstDelaySeconds: evaluation.reflections[0]?.delaySeconds ?? null,
    occluderCount: evaluation.occluderCount,
    materialName: evaluation.materialName,
    note: evaluation.note,
  };
}

const QUERY = { source: [-2, 0, 0], listener: [2, 0, 0], rays: 48 };
const BAKE = { irDuration: 0.25, sampleRate: 44100, stimulusDuration: 0.01 };

async function run() {
  results.claim =
    'Headless geometric ray approximation + a real ConvolverNode probe; no wave-equation solve, no measured IR, no physics authority.';
  results.bounds = { rays: QUERY.rays, rayLimit: 512, irSeconds: BAKE.irDuration, irLimit: 1 };

  const acoustics = await load('physx-web/acoustics', 'physx-web/acoustics');
  const facadeModule = await load('physx-web', 'physx-web');
  results.contextCreations.afterImport = {
    audioContext: audioCounter.n, offlineAudioContext: offlineCounter.n,
  };
  assert(audioCounter.n === 0 && offlineCounter.n === 0,
    'importing the acoustics modules constructed zero AudioContext/OfflineAudioContext instances');
  assert(typeof acoustics.createAcousticPropagator === 'function',
    'physx-web/acoustics exports the real createAcousticPropagator factory');
  assert(typeof acoustics.AcousticCapabilityError === 'function',
    'a typed AcousticCapabilityError is exported for missing platform capabilities');
  assert(typeof facadeModule.PhysX.acoustics.createPropagator === 'function'
    && typeof facadeModule.PhysX.acoustics.materialPresets === 'object',
  'the production PhysX.acoustics facade exposes createPropagator / materialPresets');
  const presets = facadeModule.PhysX.acoustics.materialPresets;
  assert(['concrete', 'glass', 'metal', 'wood', 'generic'].every(
    (name) => presets[name]?.bands?.absorption?.length === 3
      && presets[name]?.bands?.scattering?.length === 3
      && presets[name]?.bands?.transmission?.length === 3),
  'all five documented per-band material presets carry real three-band coefficients');
  assert(QUERY.rays <= 512 && BAKE.irDuration <= 1,
    'the fixture stays within its bounded ray (<=512) and IR (<=1 s) envelopes');
  assert(results.constructorPatch.offlineAudioContext,
    'a real OfflineAudioContext constructor exists for the bounded baked probe');

  // ---- Three propagators: free-field, closed room, direct blocker -----------
  const free = acoustics.createAcousticPropagator({ rays: QUERY.rays });
  const room = acoustics.createAcousticPropagator({
    geometry: roomGeometry(6), rays: QUERY.rays, maxReflections: 8, roomVolume: 216,
  });
  const blocked = acoustics.createAcousticPropagator({
    geometry: wallGeometry(), rays: QUERY.rays, maxReflections: 8,
  });
  assert(typeof free.evaluate === 'function' && typeof room.renderOffline === 'function'
    && typeof room.detectCapabilities === 'function' && typeof room.getStatus === 'function',
  'the propagator exposes evaluate/renderOffline/detectCapabilities/getStatus');

  const freeEval = await free.evaluate(QUERY);
  const roomEval = await room.evaluate(QUERY);
  const blockedEval = await blocked.evaluate(QUERY);
  results.contextCreations.afterEvaluate = {
    audioContext: audioCounter.n, offlineAudioContext: offlineCounter.n,
  };
  assert(audioCounter.n === 0 && offlineCounter.n === 0,
    'headless evaluate() constructed no AudioContext and no OfflineAudioContext');
  results.evaluation = {
    freeField: evaluationView(freeEval),
    room: evaluationView(roomEval),
    blocked: evaluationView(blockedEval),
  };

  // ~ free-field is explicitly approximate and has no reflections.
  assert(freeEval.effect === 'approximate' && freeEval.backend === 'free-field (no geometry)',
    'geometry-free evaluation is honestly labelled "approximate"');
  assert(freeEval.occlusion === 0 && freeEval.reflectionCount === 0
    && bandRms(freeEval.reflectedBands) === 0,
  'free-field evaluation has zero occlusion and zero reflected energy');

  // ~ the closed room is genuinely raycast by real THREE.Raycaster.
  assert(roomEval.effect === 'dynamic' && roomEval.backend === 'three.Raycaster',
    'geometry-backed evaluation is genuinely labelled "dynamic" via three.Raycaster');
  assert(roomEval.hitCount > 0 && roomEval.reflectionCount > 0
    && roomEval.reflections.length > 0,
  'real raycasts hit room triangles and produced first-order reflection paths');
  assert(roomEval.rayCount >= 2 && roomEval.rayCount <= 512,
    'the reported ray count is bounded and real');
  assert(roomEval.reflections.every((path) => Number.isFinite(path.delaySeconds)
    && path.delaySeconds > 0),
  'every reflection path carries a real positive propagation delay');
  assert(Number.isFinite(roomEval.rt60Seconds) && roomEval.rt60Seconds > 0,
    'a finite Sabine RT60 estimate was derived from real room bounds/area');

  // ~ a real occluder between source and listener flips binary occlusion.
  assert(blockedEval.effect === 'dynamic' && blockedEval.occlusion === 1,
    'the direct blocker set binary occlusion to 1 via a real ray intersection');
  assert(bandRms(blockedEval.directBands) < bandRms(freeEval.directBands),
    'the concrete blocker attenuated the direct band energy below free-field');

  // ~ derived early/late RMS are positive and differ from direct-only.
  const earlyRms = bandRms(roomEval.directBands);
  const lateRms = bandRms(roomEval.reflectedBands);
  const directOnlyRms = bandRms(freeEval.totalBands);
  results.derived = { earlyRms, lateRms, directOnlyRms, totalWithRoomRms: bandRms(roomEval.totalBands) };
  assert(earlyRms > 0 && lateRms > 0,
    'derived early and late RMS are both strictly positive');
  assert(lateRms !== bandRms(freeEval.reflectedBands)
    && bandRms(roomEval.totalBands) > directOnlyRms,
  'room total energy differs from (exceeds) the direct-only free-field case');
  results.effects = { approximate: freeEval.effect, dynamic: roomEval.effect, baked: null };

  // ---- Capabilities: dependencies are reported, never promoted --------------
  const capabilities = await room.detectCapabilities();
  results.capabilities = capabilities;
  assert(capabilities.three === true && capabilities.raycaster === true,
    'the lazily resolved three module exposes a real Raycaster');
  assert(capabilities.offlineAudio === true && capabilities.convolver === true,
    'a real OfflineAudioContext / ConvolverNode capability was detected');
  assert(capabilities.convolutionSupportedUpstream === false
    && capabilities.hybridReflectionSupportedUpstream === false,
  'steam-audio convolution/hybrid reflection are reported unsupported upstream');
  assert(capabilities.waveEquationSolver === false && capabilities.successMarker === false,
    'no wave-equation solver is claimed and dependency presence emits no success marker');
  results.steamAudio = {
    moduleResolved: capabilities.steamAudioModule,
    reason: capabilities.steamAudioReason,
    treatedAsPass: false,
  };

  // ---- Baked probe: a real OfflineAudioContext ConvolverNode render ---------
  const probe = await room.renderOffline(QUERY, BAKE);
  results.contextCreations.afterBake = {
    audioContext: audioCounter.n, offlineAudioContext: offlineCounter.n,
  };
  results.bakedProbe = probe;
  results.effects.baked = probe.effect;
  assert(probe.effect === 'baked' && probe.backend === 'OfflineAudioContext.ConvolverNode',
    'the rendered probe is honestly labelled "baked" and backed by a real ConvolverNode');
  assert(probe.rms > 0 && probe.peak > 0 && probe.length > 0,
    'the offline render produced real non-zero samples');
  assert(probe.sampleRate === 44100 && probe.durationSeconds <= 0.5
    && probe.irDurationSeconds <= 0.5,
  'the baked render is bounded to the requested 0.25 s IR at 44100 Hz');
  assert(probe.pathCount >= 1 && probe.waveEquationSolver === false,
    'the impulse response is derived from real paths, not a wave-equation solve');
  assert(offlineCounter.n >= 2,
    'renderOffline constructed real (counted) OfflineAudioContext instances');
  assert(audioCounter.n === 0,
    'no real-time AudioContext was constructed anywhere in the acoustic gate');

  // ---- Facade status --------------------------------------------------------
  const status = room.getStatus();
  results.status = status;
  // roomGeometry(6) builds one real occluder MESH of six inward-facing walls;
  // the API counts occluder objects (1), not the triangle faces inside it.
  assert(status.occluderCount === results.evaluation.room.occluderCount
    && status.occluderCount >= 1 && status.threeLoaded === true
    && status.offlineRenders >= 1,
  'status reflects the real evaluated occluder count, lazy three load and offline render count');
  assert(status.speedOfSound === 343 && status.rayCount === QUERY.rays
    && status.maxReflections === 8,
  'status reports the configured, bounded scene parameters');
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
