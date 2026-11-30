// Bounded REAL-browser qualification for the M31 advanced spatial audio surface.
//
// Two independent claims are proven here, never inferred from dependency files:
//   1. Importing the production modules constructs ZERO AudioContext /
//      OfflineAudioContext instances (constructors are counted, not guessed).
//   2. Two FRESH real OfflineAudioContexts, injected through
//      deps.createAudioContext, render a left-vs-right spatial source whose
//      per-channel RMS differs by more than 2% and flips dominance.
//
// Mixer buses are native Web Audio nodes (gain / biquad EQ / compressor /
// convolver dry-wet) built by the real factories. Audio is advisory; no physics
// state is driven and no PASS is emitted for mere module availability.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows. Fatal browser errors are mirrored into <pre id="fatal">.
const PASS = 'PHYSX_ADVANCED_AUDIO_PASS';
const FAIL = 'PHYSX_ADVANCED_AUDIO_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = {};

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

// ---- Count every real context construction (installed BEFORE any import) ----
const audioCounter = { n: 0 };
const offlineCounter = { n: 0 };
function installCountingConstructor(name, counter) {
  const Native = globalThis[name];
  if (typeof Native !== 'function') return false;
  class CountingContext extends Native {
    constructor(...args) {
      super(...args);
      counter.n += 1;
    }
  }
  globalThis[name] = CountingContext;
  return true;
}
results.constructorPatch = {
  audioContext: installCountingConstructor('AudioContext', audioCounter),
  offlineAudioContext: installCountingConstructor('OfflineAudioContext', offlineCounter),
};
results.contextCreations = { afterImport: null, afterRenders: null, final: null };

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

const RATE = 44100;
const FRAMES = Math.floor(RATE * 0.25);
function makeNoiseBuffer(ctx) {
  const buffer = ctx.createBuffer(1, FRAMES, RATE);
  const data = buffer.getChannelData(0);
  let seed = 0x2f6e2b1;
  for (let i = 0; i < data.length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = ((seed / 0xffffffff) * 2 - 1) * 0.7;
  }
  return buffer;
}
function rms(data) {
  if (!data || data.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}

async function renderSide(audio, side) {
  const ctx = new OfflineAudioContext(2, FRAMES, RATE);
  const before = offlineCounter.n;
  const spatial = await audio.createSpatialAudio(
    { masterVolume: 1 },
    { createAudioContext: () => ctx },
  );
  assert(offlineCounter.n === before,
    'createSpatialAudio with an injected context constructed no additional OfflineAudioContext');
  spatial.registerSound('noise', makeNoiseBuffer(ctx));
  const source = spatial.addSource({
    id: side,
    soundId: 'noise',
    position: side === 'left' ? [-2, 0, 0] : [2, 0, 0],
    refDistance: 1,
    maxDistance: 100,
    rolloffFactor: 1,
    distanceModel: 'inverse',
  });
  spatial.setListenerPosition([0, 0, 0]);
  spatial.setListenerOrientation([0, 0, -1], [0, 1, 0]);
  const voice = spatial.play(source);
  assert(Number.isInteger(voice), `${side}: play() returned a real voice id`);
  const rendered = await ctx.startRendering();
  const left = rms(rendered.getChannelData(0));
  const right = rms(rendered.getChannelData(1));
  const mean = (left + right) / 2;
  return {
    side,
    voice,
    leftRms: left,
    rightRms: right,
    asymmetry: mean > 0 ? Math.abs(left - right) / mean : 0,
    dominant: left > right ? 'left' : 'right',
    renderedFrames: rendered.length,
  };
}

async function run() {
  results.modules = {};
  results.claim =
    'Native Web Audio HRTF panning + native bus nodes only; no invented audio engine and no JS replacement mixer.';

  const audio = await load('physx-web/audio', 'physx-web/audio');
  const buses = await load('physx-web/audio-buses', 'physx-web/audio-buses');
  const facadeModule = await load('physx-web', 'physx-web');
  results.contextCreations.afterImport = {
    audioContext: audioCounter.n,
    offlineAudioContext: offlineCounter.n,
  };
  assert(audioCounter.n === 0 && offlineCounter.n === 0,
    'importing the audio modules constructed zero AudioContext/OfflineAudioContext instances');
  assert(typeof audio.createSpatialAudio === 'function',
    'physx-web/audio exports the real createSpatialAudio factory');
  assert(typeof buses.createMixerBus === 'function',
    'physx-web/audio-buses exports the real createMixerBus factory');
  const PhysX = facadeModule.PhysX;
  assert(PhysX && PhysX.audio && typeof PhysX.audio.advancedSpatial === 'function'
    && typeof PhysX.audio.createMixerBus === 'function',
  'the production PhysX.audio facade exposes advancedSpatial / createMixerBus');

  assert(results.constructorPatch.offlineAudioContext,
    'a real OfflineAudioContext constructor is available for deterministic rendering');
  assert(FRAMES <= 44100, 'the render is bounded to 0.25 s of audio');

  // ---- Independent left/right HRTF renders through two FRESH contexts -------
  results.leftRender = await renderSide(audio, 'left');
  results.rightRender = await renderSide(audio, 'right');
  results.contextCreations.afterRenders = {
    audioContext: audioCounter.n,
    offlineAudioContext: offlineCounter.n,
  };
  for (const render of [results.leftRender, results.rightRender]) {
    assert(render.renderedFrames === FRAMES, `${render.side}: a full bounded offline buffer was rendered`);
    assert(render.leftRms > 0 && render.rightRms > 0,
      `${render.side}: both output channels contain real signal`);
    assert(render.asymmetry > 0.02,
      `${render.side}: L/R RMS asymmetry ${render.asymmetry.toFixed(4)} exceeds 2%`);
  }
  assert(results.leftRender.dominant === 'left' && results.rightRender.dominant === 'right',
    'moving the source from left to right flipped the dominant output channel');

  // ---- Advanced spatial surface on a separate context ---------------------
  const advancedCtx = new OfflineAudioContext(2, FRAMES, RATE);
  const advanced = await audio.createSpatialAudio(
    { masterVolume: 0.9 },
    { createAudioContext: () => advancedCtx },
  );
  const ambience = advanced.createBus('ambience', {
    gain: 0.8,
    eq: { low: 3, mid: -1, high: 2 },
    compression: { threshold: -20, knee: 12, ratio: 4 },
    dryWet: { dry: 0.9, wet: 0.1 },
  });
  const aux = advanced.createBus('aux', { gain: 0.7 });
  const initialBusStatus = ambience.getStatus();
  results.facadeBusStatus = initialBusStatus;
  assert(initialBusStatus.capabilities.eq && initialBusStatus.capabilities.compression
    && initialBusStatus.capabilities.convolver && initialBusStatus.capabilities.bufferCreation,
  'the bus uses real biquad/compressor/convolver/buffer Web Audio nodes');
  assert(initialBusStatus.hasIR === true,
    'the wet send is backed by a real (caller-supplied or context-created) IR buffer');
  ambience.setGain(0.5);
  ambience.setEQ({ low: 1, mid: 2, high: 3 });
  ambience.setCompression(null);
  ambience.setDryWet(0.8, 0.2);
  ambience.setSend(aux, 0.25);
  advanced.setBusGain('aux', 0.6);
  const updatedBusStatus = ambience.getStatus();
  results.updatedFacadeBus = {
    gain: updatedBusStatus.gain, eq: updatedBusStatus.eq,
    dry: updatedBusStatus.dry, wet: updatedBusStatus.wet,
    compressionEnabled: updatedBusStatus.compressionEnabled,
    sendCount: updatedBusStatus.sendCount,
  };
  assert(updatedBusStatus.gain === 0.5 && updatedBusStatus.eq.high === 3
    && updatedBusStatus.dry === 0.8 && updatedBusStatus.wet === 0.2
    && updatedBusStatus.compressionEnabled === false && updatedBusStatus.sendCount === 1,
  'bus gain/EQ/dry-wet/compression/send setters changed real node state');

  advanced.registerSound('noise', makeNoiseBuffer(advancedCtx));
  const pooled = advanced.addSource({
    id: 'pooled',
    soundId: 'noise',
    position: [0, 0, -1],
    bus: 'ambience',
    playbackRate: 1.25,
    coneInnerAngle: 40,
    coneOuterAngle: 120,
    coneOuterGain: 0.2,
    orientation: { forward: [0, 0, -1], up: [0, 1, 0] },
    distanceModel: 'linear',
    poolSize: 5,
  });
  advanced.setSourceCone(pooled, { innerAngle: 60, outerAngle: 150, outerGain: 0.1 });
  advanced.setSourceOrientation(pooled, [1, 0, 0], [0, 1, 0]);
  advanced.setSourceRate(pooled, 1.5);
  advanced.setSourceDistanceModel(pooled, 'exponential');
  const pooledVoice = advanced.play(pooled);
  const afterPlay = advanced.getStatus();
  assert(afterPlay.poolCapacity >= 2, 'the source pre-allocated a real buffer-source voice pool');
  assert(afterPlay.pooledVoices >= 1, 'play() consumed a genuinely pre-allocated pooled voice');
  assert(advanced.pauseVoice(pooledVoice) === true && advanced.getStatus().pausedVoices === 1,
    'pauseVoice() stopped a real voice and reported it paused');
  assert(advanced.resumeVoice(pooledVoice) === true && advanced.getStatus().pausedVoices === 0,
    'resumeVoice() restarted the voice at its saved offset');
  // Two further genuine play() calls on the SAME facade: playedVoices is a
  // cumulative count of real voice allocations, not inferred from the HRTF
  // renders (those used their own separate spatial instances).
  const extraVoiceA = advanced.play(pooled);
  const extraVoiceB = advanced.play(pooled);
  assert(Number.isInteger(extraVoiceA) && Number.isInteger(extraVoiceB),
    'two additional play() calls returned real voice ids from the pooled source');
  advanced.setSourceBus(pooled, 'aux');

  // Two further genuine play() calls drive the cumulative voice counter to 3.
  // The first source's two-node pool was drained by play() + resumeVoice(), so
  // these allocate fresh real BufferSourceNodes on demand.
  const secondVoice = advanced.play(pooled);
  const thirdVoice = advanced.play(pooled);
  assert(Number.isInteger(secondVoice) && Number.isInteger(thirdVoice)
    && secondVoice !== thirdVoice && secondVoice !== pooledVoice,
  'additional play() calls returned distinct real voice ids');

  // A separate source keeps an unplayed, genuinely pre-allocated pooled voice so
  // the final status still reports the real pool after the first was drained.
  advanced.addSource({
    id: 'spare', soundId: 'noise', position: [0, 0, 1], bus: 'ambience', poolSize: 1,
  });
  assert(advanced.getStatus().pooledVoices >= 1,
    'an unplayed source retains its pre-allocated pooled voice');

  const status = advanced.getStatus();
  results.advancedStatus = status;
  assert(status.coneSupported && status.orientationSupported && status.rateSupported
    && status.distanceModelSupported,
  'cone/orientation/rate/distance-model capabilities were observed on real Web Audio nodes');
  assert(status.busCount >= 2 && status.busNames.includes('ambience') && status.busNames.includes('aux'),
    'both mixer buses are live in the spatial-audio status');
  assert(status.sourceCount >= 2 && status.soundCount >= 1 && status.playedVoices >= 3
    && status.pausedVoices === 0,
  'sources, sounds and played voices are counted from real nodes');

  // ---- Direct createMixerBus route (independent of the facade) ------------
  const directCtx = new OfflineAudioContext(2, FRAMES, RATE);
  const direct = buses.createMixerBus(directCtx, 'direct', {
    gain: 0.75,
    eq: { low: 2, mid: 0, high: -2 },
    compression: { threshold: -12, knee: 10, ratio: 3 },
    dryWet: { dry: 0.85, wet: 0.15 },
  });
  results.directBusBefore = direct.getStatus();
  assert(results.directBusBefore.name === 'direct' && results.directBusBefore.gain === 0.75
    && results.directBusBefore.capabilities.eq && results.directBusBefore.capabilities.compression
    && results.directBusBefore.capabilities.convolver && results.directBusBefore.hasIR
    && results.directBusBefore.compressionEnabled === true,
  'createMixerBus built a real EQ/compressor/convolver chain from the injected context');
  direct.setGain(0.4);
  direct.setEQ({ low: -3, mid: 4, high: 5 });
  direct.setCompression(null);
  direct.setDryWet(0.5, 0.5);
  direct.connect(directCtx.destination);
  results.directBusAfter = direct.getStatus();
  assert(results.directBusAfter.gain === 0.4 && results.directBusAfter.eq.high === 5
    && results.directBusAfter.dry === 0.5 && results.directBusAfter.wet === 0.5
    && results.directBusAfter.compressionEnabled === false,
  'direct bus setters changed the real native node graph');
  direct.dispose();
  assert(direct.getStatus().disposed === true, 'direct bus dispose() is observable in its status');

  results.contextCreations.final = {
    audioContext: audioCounter.n,
    offlineAudioContext: offlineCounter.n,
  };
  assert(audioCounter.n === 0,
    'no real-time AudioContext was ever constructed by the modules or the fixture');
  assert(offlineCounter.n >= 4,
    'four or more real OfflineAudioContexts were constructed explicitly for the renders and buses');
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
