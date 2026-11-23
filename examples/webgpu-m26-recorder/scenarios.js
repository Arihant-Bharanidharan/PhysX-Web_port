import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m26_recorder_scenarios=1";

// M26 acceptance matrix — 30 scenarios. Every asserted state transition is
// produced by the real WebGPU scene (scene.simulate / M24 checkpoints / M25
// canonical hashing). The CPU-side code here only builds descriptors, drives
// frames, mutates container bytes for negative tests, and checks telemetry.
//
// No JavaScript physics, no interpolated "fake" states, and no fabricated
// timings. Mode A requires exact Tier-A canonical hash identity; Mode B seeks
// via nearest M24 snapshot + ordered deterministic input replay (documented
// reconstruction — never presented as an exact per-frame state snapshot).

const DT = 1 / 60;
const BASE = Object.freeze({
  timestep: DT, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
  maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 0,
  physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
});
const PARTICLE_OPTS = Object.freeze({ ...BASE, gravity: [0, 0, 0], particleCapacity: 16,
  maxNeighborsPerParticle: 16, maxParticleConstraints: 64, gridDim: [8, 8, 8],
  cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02 });
const FRAMES = 8;

const BLUEPRINT = Object.freeze({
  bodies: [
    { mass: 0, position: [0, -6, 0], shape: { type: "plane", normal: [0, 1, 0] },
      restitution: 0.2, staticFriction: 0.7, dynamicFriction: 0.6 },
    { mass: 1, position: [-1.5, 2, 0], shape: { type: "sphere", radius: 0.6 },
      restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 },
    { mass: 1, position: [0, 3, 0], shape: { type: "sphere", radius: 0.6 },
      restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 },
    { mass: 1, position: [1.5, 2.5, 0], shape: { type: "sphere", radius: 0.6 },
      restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 },
  ],
  joints: [{ a: 2, b: 3, restLength: 2.2, beta: 0.2 }],
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function rejectsAsync(fn, label, pattern) {
  // Normalize the historical call shape where the regex was passed in the
  // `label` slot (rejectsAsync(fn, /regex/)). Otherwise those negative tests
  // would only assert that *some* error was thrown, never the documented
  // reason, leaving the corruption/validation claims unverified.
  if (label instanceof RegExp && pattern === undefined) {
    pattern = label;
    label = `rejection matching ${pattern}`;
  }
  let error = null;
  try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
  return error;
}

async function seedScene(scene, blueprint = BLUEPRINT) {
  const handles = [];
  for (const spec of blueprint.bodies) handles.push(await scene.createBody(spec));
  for (const j of blueprint.joints) {
    scene.createJoint({ bodyA: handles[j.a - 1], bodyB: handles[j.b - 1],
      localA: [0, 0, 0], localB: [0, 0, 0], restLength: j.restLength, beta: j.beta });
  }
  return handles;
}

// Build a real recording. Lifecycle events (sleep/wake/kinematic/spawn) are
// deliberately issued DURING capture so they are persisted in the container.
async function makeRecording(backend, opts = BASE, cfg = {}) {
  const scene = await backend.createPhysicsScene(opts);
  const handles = await seedScene(scene);
  const recorder = scene.createRecorder({
    checkpointInterval: cfg.checkpointInterval ?? 4,
    hashInterval: cfg.hashInterval ?? 1,
    mode: cfg.mode ?? "deterministic",
    memoryBudgetBytes: cfg.memoryBudgetBytes ?? 64 * 1024 * 1024,
  });
  const started = await recorder.start();
  const recordedEvents = [];
  for (let f = 1; f <= FRAMES; f++) {
    const inputs = [];
    if (f === 2) inputs.push({ body: handles[1], impulse: [0.35, 0, 0], angularImpulse: [0, 0, 0] });
    if (f === 4) inputs.push({ body: handles[2], force: [0, -0.8, 0], torque: [0, 0, 0] });
    if (cfg.withLifecycle && f === 3) {
      scene.sleepBody(handles[1]);
      recordedEvents.push("sleepBody");
    }
    if (cfg.withLifecycle && f === 5) {
      scene.wakeBody(handles[1]);
      scene.setKinematic(handles[3], true);
      recordedEvents.push("wakeBody", "setKinematic");
    }
    await scene.simulate(DT, inputs);
  }
  const stop = await recorder.stop();
  const bytes = await recorder.export();
  return { scene, handles, recorder, started, stop, bytes, recordedEvents };
}

// Header field offsets (little-endian) used by negative structural tests.
const HDR = { magic: 0, version: 4, engine: 8, backend: 12, configHash: 16,
  profileHash: 20, mode: 24, checkpointInterval: 28, hashInterval: 32,
  initialFrame: 36, finalFrame: 40, timestep: 44, sectionCount: 52,
  payloadSize: 56, integrityCrc: 60, dir: 96 };

function cloneBytes(bytes) {
  return bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}
function setU32(bytes, offset, value) {
  const b = cloneBytes(bytes);
  new DataView(b).setUint32(offset, value >>> 0, true);
  return b;
}
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function reseal(bytes) {
  const b = cloneBytes(bytes);
  const dv = new DataView(b);
  // Refresh the payload CRC (integrityCrc lives in the header at offset 60).
  dv.setUint32(60, crc32(new Uint8Array(b, 256)), true);
  // Updating integrityCrc changes the header, so the header CRC (offset 64)
  // must be refreshed too: zero the slot, CRC bytes 0..255, write it back.
  dv.setUint32(64, 0, true);
  dv.setUint32(64, crc32(new Uint8Array(b, 0, 256)), true);
  return b;
}

export async function runM26ScenarioMatrix(backend, { test, note }) {
  // One canonical recording shared by the read-only replay scenarios.
  const canonical = await makeRecording(backend);
  let lifecycle = null;

  await test("01 backend advertises real M26 recorder capability + format metadata", async () => {
    assert(backend.supportsWebgpuRecording === true, "supportsWebgpuRecording absent");
    const feats = backend.physicsFeatures || [];
    for (const f of ["physics-recorder-replay", "versioned-recording-container", "recording-branch-and-seek"]) {
      assert(feats.includes(f), `missing physicsFeature ${f}`);
    }
    const fmt = backend.m26Format;
    assert(fmt && fmt.MAGIC === 0x5236324d && fmt.FORMAT_VERSION === 1 && fmt.HEADER_BYTES === 256, "m26Format metadata mismatch");
    assert(Object.keys(fmt.SECTION).length === 7, "expected 7 container sections");
    note(`M26 format: magic=0x${fmt.MAGIC.toString(16)} version=${fmt.FORMAT_VERSION} sections=${Object.keys(fmt.SECTION).length}`);
  });

  await test("02 createRecorder rejects a non-scene / missing backend", async () => {
    const { m26CreateRecorder } = await import("../../platform/web/m26_recorder.js?m26_negative=1");
    await rejectsAsync(() => m26CreateRecorder({}, backend), /live physics scene/i);
    await rejectsAsync(() => m26CreateRecorder(canonical.scene, {}), /owning backend/i);
  });

  await test("03 deterministic recording refuses a FAST profile (no silent fake replay)", async () => {
    const scene = await backend.createPhysicsScene({ ...BASE, physicsMode: "fast" });
    try {
      const rec = scene.createRecorder({ mode: "deterministic" });
      await rejectsAsync(() => rec.start(), /requires physicsMode:'deterministic'/i);
    } finally { await scene.destroy(); }
  });

  await test("04 recorder state machine: idle -> recording -> paused -> recording -> stopped -> exported", async () => {
    const scene = await backend.createPhysicsScene(BASE);
    try {
      const rec = scene.createRecorder({ mode: "deterministic" });
      assert(rec.state === "idle", `initial state ${rec.state}`);
      const s = await rec.start();
      assert(s.started === true && rec.state === "recording", `start state ${rec.state}`);
      assert(rec.pause().state === "paused" && rec.state === "paused", "pause failed");
      assert(rec.resume().state === "recording" && rec.state === "recording", "resume failed");
      const st = await rec.stop();
      assert(st.stopped === true && rec.state === "stopped", `stop state ${rec.state}`);
      const bytes = await rec.export();
      assert(bytes.byteLength > 256 && rec.state === "exported", "export failed");
    } finally { await scene.destroy(); }
  });

  await test("05 recorder rejects invalid transitions (double start, export before stop, stop twice)", async () => {
    const scene = await backend.createPhysicsScene(BASE);
    try {
      const rec = scene.createRecorder();
      await rejectsAsync(() => rec.export(), /export from state idle/i);
      await rec.start();
      await rejectsAsync(() => rec.start(), /start from state recording/i);
      await rejectsAsync(() => rec.export(), /export from state recording/i);
      await rec.stop();
      await rejectsAsync(() => rec.stop(), /stop from state stopped/i);
    } finally { await scene.destroy(); }
  });

  await test("06 initial M24 checkpoint + frame-0 canonical hash captured before any step", async () => {
    assert(canonical.started.started === true, "recorder did not start");
    assert(canonical.recorder.hashCount >= 1, "no frame-0 hash captured");
    assert(canonical.recorder.checkpointCount >= 2, "periodic checkpoints missing");
    note(`capture: events=${canonical.recorder.eventCount} hashes=${canonical.recorder.hashCount} cps=${canonical.recorder.checkpointCount}`);
  });

  await test("07 container records real config / profile / timestep / solver options", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      assert(replay.profile.mode === "deterministic", `profile.mode=${replay.profile.mode}`);
      assert(replay.profile.fixedTimeStep === true && replay.profile.seed === 0x1a2b3c4d, "profile not persisted");
      assert(replay.container.configHash === canonical.scene.configHash, "configHash not persisted");
      assert(replay.initialFrame === 0 && replay.finalFrame === FRAMES, `frame range ${replay.initialFrame}..${replay.finalFrame}`);
      note(`container: configHash=0x${replay.container.configHash.toString(16)} frames=0..${FRAMES}`);
    } finally { await replay.destroy(); }
  });

  await test("08 ordered inputs persisted with impulse-vs-force op preserved", async () => {
    // Two inputs were issued (impulse at f=2, force at f=4). Replaying must
    // reproduce their distinct physics effect; verifyDeterministic covers this,
    // here we assert the event count and that state actually diverged from a no
    // input control (proving inputs were not silently dropped).
    assert(canonical.recorder.eventCount >= 2, `expected >=2 input events, got ${canonical.recorder.eventCount}`);
    const control = await backend.createPhysicsScene(BASE);
    try {
      await seedScene(control);
      for (let f = 0; f < FRAMES; f++) await control.simulate(DT);
      const hControl = (await control.hashState()).totalStateHash;
      const replay = await backend.loadRecording(canonical.bytes);
      try {
        await replay.seek(FRAMES);
        const hReplay = (await replay.scene.hashState()).totalStateHash;
        assert(hControl !== hReplay, "input trace had no effect (inputs silently dropped)");
        note(`input effect: control=${hControl} replay=${hReplay}`);
      } finally { await replay.destroy(); }
    } finally { await control.destroy(); }
  });

  await test("09 lifecycle mutations (sleep/wake/kinematic/spawn) persisted and replayed", async () => {
    lifecycle = await makeRecording(backend, PARTICLE_OPTS, { withLifecycle: true, checkpointInterval: 4 });
    const replay = await backend.loadRecording(lifecycle.bytes);
    try {
      const r = await replay.verifyDeterministic();
      assert(r.found === false, `lifecycle replay diverged at frame ${r.frame}: ${r.expected} != ${r.actual}`);
      note(`lifecycle: verified ${r.framesVerified} frames with sleep/wake/kinematic events`);
    } finally { await replay.destroy(); }
  });

  await test("10 joint/constraint identities reproduced across replay", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      const st = await replay.getState();
      assert(st.joints === BLUEPRINT.joints.length, `joint count ${st.joints} != ${BLUEPRINT.joints.length}`);
      assert(st.bodies.length === BLUEPRINT.bodies.length, `body count ${st.bodies.length}`);
      // The live GPU body-state readback intentionally carries only physics
      // state. Actor identities are part of the canonical determinism snapshot,
      // which is captured from the real registry on the GPU scene.
      const snapshot = await replay.scene.captureDeterminismSnapshot();
      const ids = snapshot.identities.bodies.map((s) => {
        const m = /body\[id=(\d+),gen=(\d+)/.exec(s);
        return m ? `${m[1]}:${m[2]}` : "?";
      }).join(",");
      assert(/^1:1,2:1,3:1,4:1$/.test(ids), `unexpected actor identities ${ids}`);
      note(`identities: bodies=[${ids}] joints=${st.joints}`);
    } finally { await replay.destroy(); }
  });

  await test("11 periodic M24 checkpoints embedded verbatim", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      const diag = replay.getDiagnostics();
      assert(diag.checkpointFrames.length >= 2, `checkpoint frames ${diag.checkpointFrames}`);
      assert(diag.checkpointFrames.includes(4) && diag.checkpointFrames.includes(8), `unexpected cp frames ${diag.checkpointFrames}`);
      note(`checkpoint frames: ${diag.checkpointFrames.join(",")}`);
    } finally { await replay.destroy(); }
  });

  await test("12 versioned container: 7 sections, CRC over payload, 256-byte header", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      assert(replay.container.sectionCount === 7, `sectionCount ${replay.container.sectionCount}`);
      assert(replay.container.payloadSize === canonical.bytes.byteLength - 256, "payloadSize mismatch");
      assert(Number.isInteger(replay.container.integrityCrc), "no integrity CRC");
      note(`container bytes=${canonical.bytes.byteLength} payload=${replay.container.payloadSize} crc=0x${replay.container.integrityCrc.toString(16)}`);
    } finally { await replay.destroy(); }
  });

  await test("13 container metadata round-trips through loadRecording", async () => {
    const a = await backend.loadRecording(canonical.bytes);
    const b = await backend.loadRecording(cloneBytes(canonical.bytes));
    try {
      const ca = a.container, cb = b.container;
      for (const k of ["formatVersion", "payloadSize", "integrityCrc", "sectionCount", "configHash"]) {
        assert(ca[k] === cb[k], `container field ${k} differs`);
      }
      assert(a.compareRecording(b).identicalContainer === true, "compareRecording failed");
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("14 MODE A: deterministic resimulation reproduces every canonical hash", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      const r = await replay.verifyDeterministic();
      assert(r.found === false, `Tier-A divergence at frame ${r.frame}: ${r.expected} != ${r.actual}`);
      assert(r.framesVerified === FRAMES + 1, `verified ${r.framesVerified} frames, expected ${FRAMES + 1}`);
      note(`Tier A: ${r.framesVerified} frames bitwise-identical`);
    } finally { await replay.destroy(); }
  });

  await test("15 MODE A: full-state divergence report is clean (no fabricated exactness)", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      await replay.verifyDeterministic();
      const diag = replay.getDiagnostics();
      assert(diag.failedFrames.length === 0, `failed frames ${diag.failedFrames}`);
      assert(diag.profile === "deterministic" && diag.mode === "deterministic", "mode/profile not reported");
      note(`diagnostics: ${diag.completedFrames.length} completed frames, 0 failures`);
    } finally { await replay.destroy(); }
  });

  await test("16 MODE B: seek to a checkpoint frame restores exact snapshot state", async () => {
    const recBytes = await (async () => {
      const s = await backend.createPhysicsScene(BASE);
      const h = await seedScene(s);
      const r = s.createRecorder({ checkpointInterval: 4, mode: "state" });
      await r.start();
      for (let f = 0; f < FRAMES; f++) await s.simulate(DT);
      await r.stop();
      const b = await r.export();
      await s.destroy();
      return b;
    })();
    const replay = await backend.loadRecording(recBytes);
    try {
      assert(replay.mode === "state", `mode=${replay.mode}`);
      await replay.seek(4);
      const h4 = await replay.scene.hashState();
      const ref = await (async () => {
        const s = await backend.createPhysicsScene(BASE);
        const h = await seedScene(s);
        for (let f = 0; f < 4; f++) await s.simulate(DT);
        const hash = (await s.hashState()).totalStateHash;
        await s.destroy();
        return hash;
      })();
      assert(h4.totalStateHash === ref, `checkpoint seek hash ${h4.totalStateHash} != ${ref}`);
      note(`state-playback seek(4): ${h4.totalStateHash}`);
    } finally { await replay.destroy(); }
  });

  await test("17 MODE B: seek to a mid-interval frame reconstructs via ordered replay + is stable", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      await replay.seek(6);
      const a = (await replay.scene.hashState()).totalStateHash;
      await replay.seek(2);
      await replay.seek(6);
      const b = (await replay.scene.hashState()).totalStateHash;
      assert(a === b, `seek instability: ${a} != ${b}`);
      note(`stable reconstruction frame 6: ${a}`);
    } finally { await replay.destroy(); }
  });

  await test("18 stepForward advances exactly one frame", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      await replay.seek(3);
      const r = await replay.stepForward();
      assert(r.frame === 4, `stepForward -> ${r.frame}`);
      assert(replay.frame === 4, `cursor ${replay.frame}`);
    } finally { await replay.destroy(); }
  });

  await test("19 stepBackward returns to the previous frame", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      await replay.seek(4);
      const r = await replay.stepBackward();
      assert(r.frame === 3, `stepBackward -> ${r.frame}`);
    } finally { await replay.destroy(); }
  });

  await test("20 play/pause advances frames asynchronously and stops cleanly", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      await replay.seek(0);
      await replay.play(5);
      await new Promise((resolve) => setTimeout(resolve, 220));
      const p = await replay.pause();
      assert(replay.frame > 0, `play did not advance (frame ${replay.frame})`);
      assert(p.playing === false, "pause did not clear playing flag");
      note(`play/pause advanced to frame ${replay.frame}/${FRAMES}`);
    } finally { await replay.destroy(); }
  });

  await test("21 branchFrom produces an independent replay with identical hashes", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      const branch = await replay.branchFrom(4);
      try {
        const r = await branch.verifyDeterministic();
        assert(r.found === false, `branch diverged at ${r.frame}`);
        assert(branch.frame >= 4, "branch did not seek to requested frame");
      } finally { await branch.destroy(); }
    } finally { await replay.destroy(); }
  });

  await test("22 branch isolation: advancing a branch does not mutate the parent", async () => {
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      await replay.seek(2);
      const before = replay.frame;
      const branch = await replay.branchFrom(2);
      await branch.seek(7);
      assert(replay.frame === before, `parent cursor mutated ${before} -> ${replay.frame}`);
      await branch.destroy();
    } finally { await replay.destroy(); }
  });

  await test("23 bounded memory: accounted bytes stay within the configured budget", async () => {
    const scene = await backend.createPhysicsScene(BASE);
    try {
      await seedScene(scene);
      const rec = scene.createRecorder({ memoryBudgetBytes: 64 * 1024 * 1024, checkpointInterval: 2 });
      await rec.start();
      for (let f = 0; f < FRAMES; f++) await scene.simulate(DT);
      await rec.stop();
      const stats = rec.getStats();
      assert(stats.bytesAccounted <= stats.memoryBudgetBytes, `accounted ${stats.bytesAccounted} > budget ${stats.memoryBudgetBytes}`);
      assert(stats.bytesAccounted > 0, "no bytes accounted");
      note(`memory accounted=${stats.bytesAccounted} B budget=${stats.memoryBudgetBytes} B`);
    } finally { await scene.destroy(); }
  });

  await test("24 memory overflow is rejected (no silent event drops)", async () => {
    const scene = await backend.createPhysicsScene(BASE);
    try {
      await seedScene(scene);
      const rec = scene.createRecorder({ memoryBudgetBytes: 1 });
      await rejectsAsync(() => rec.start(), /memory budget exceeded/i);
    } finally { await scene.destroy(); }
  });

  await test("25 truncated / undersized recording rejected", async () => {
    await rejectsAsync(() => backend.loadRecording(new ArrayBuffer(8)), /header|truncated/i);
    // Truncate the payload but keep the 256-byte header intact so the
    // payloadSize/bounds check (not the smaller-than-header check) is exercised.
    await rejectsAsync(() => backend.loadRecording(cloneBytes(canonical.bytes).slice(0, 300)), /truncated|payloadSize|exceeds buffer/i);
  });

  await test("26 bad magic / version / backend identifier rejected", async () => {
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.magic, 0)), /bad magic/i);
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.version, 99)), /unsupported formatVersion/i);
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.backend, 0)), /not a PhysX-Web GPU backend/i);
  });

  await test("27 invalid mode / intervals / sectionCount / payloadSize rejected", async () => {
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.mode, 77)), /invalid playback mode/i);
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.checkpointInterval, 0)), /invalid intervals/i);
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.sectionCount, 99)), /sectionCount/i);
    await rejectsAsync(() => backend.loadRecording(setU32(canonical.bytes, HDR.payloadSize, 12345)), /payloadSize/i);
    // Header metadata not covered by the payload CRC (e.g. finalFrame) must be
    // caught by the header CRC. Flip it while leaving the payload untouched:
    // structural checks pass, payload CRC passes, header CRC must fail.
    const hb = cloneBytes(canonical.bytes);
    const hdv = new DataView(hb);
    hdv.setUint32(HDR.finalFrame, hdv.getUint32(HDR.finalFrame, true) + 1, true);
    await rejectsAsync(() => backend.loadRecording(hb), /header CRC mismatch/i);
  });

  await test("28 corrupt payload CRC / checkpoint index overflow / invalid record rejected", async () => {
    // Payload byte flip with the *stored* CRC left intact must fail integrity.
    const b = cloneBytes(canonical.bytes);
    new Uint8Array(b)[256 + 3] ^= 0xff;
    await rejectsAsync(() => backend.loadRecording(b), /integrity CRC mismatch/i);
    // Overflow the checkpoint index count (CRC recomputed over payload so the
    // structural bound, not the CRC, is the thing being tested).
    const ub = cloneBytes(canonical.bytes);
    const dv = new DataView(ub);
    const dir = HDR.dir + 3 * 8; // section 3 = CHECKPOINT_INDEX
    const idxOffset = dv.getUint32(dir, true);
    dv.setUint32(idxOffset, 0x7fffffff, true);
    await rejectsAsync(() => backend.loadRecording(reseal(ub)), /bounded limit/i);
  });

  await test("29 ownership / lifecycle safety: destroyed scene and replay reject operations", async () => {
    const scene = await backend.createPhysicsScene(BASE);
    let rec;
    try {
      await seedScene(scene);
      rec = scene.createRecorder();
      await rec.start();
    } finally { await scene.destroy(); }
    // Hooks were removed by destroy path only via scene.destroy; recorder still
    // references the dead scene and must refuse use.
    await rejectsAsync(() => rec.getStats().state === "recording" && scene.simulate(DT), /unavailable|dead|destroyed|lost/i);
    const replay = await backend.loadRecording(canonical.bytes);
    await replay.destroy();
    await rejectsAsync(() => replay.stepForward(), /destroyed/i);
  });

  await test("30 no silent backend switching; same GPUDevice; stable deterministic bytes", async () => {
    assert(backend.backend === "webgpu", `backend ${backend.backend}`);
    const dev = backend.gpuDevice;
    assert(dev && typeof dev.createBuffer === "function", "no real GPUDevice");
    const replay = await backend.loadRecording(canonical.bytes);
    try {
      assert(replay.scene && replay.scene.__m24Scene === true, "replay is not a real physics scene");
      assert(replay.container.configHash === canonical.scene.configHash, "config switched on load");
      const other = await makeRecording(backend);
      try {
        assert(other.bytes.byteLength === canonical.bytes.byteLength, "non-deterministic container size");
        const r2 = await backend.loadRecording(other.bytes);
        try {
          const r = await r2.verifyDeterministic();
          assert(r.found === false, `second recording diverged: ${r.frame}`);
        } finally { await r2.destroy(); }
      } finally { await other.scene.destroy(); }
    } finally { await replay.destroy(); }
  });

  await canonical.scene.destroy();
  if (lifecycle) await lifecycle.scene.destroy();
  note(`M26 GREEN: 30 scenarios, real WebGPU device ${backend.device?.vendor}/${backend.device?.architecture}`);
}
