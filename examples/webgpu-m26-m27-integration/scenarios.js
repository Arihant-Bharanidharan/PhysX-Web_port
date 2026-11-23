import {
  initializeWebGPUDevice,
  getDeviceBackend,
  getDeviceOwnership,
  createRenderer,
  createRenderInterop,
  attachSceneToDevice,
} from "../../platform/web/m27_render_interop.js?m26m27_scenarios=1";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m26m27_backend_probe=1";

// M26 + M27 combined acceptance matrix — 10 integration checks.
//
// Every state transition below is produced by the real WebGPU scene and the
// real M26 recorder/replay. The harness only builds descriptors, drives frames,
// mutates container bytes for negative tests and checks telemetry. There is no
// JavaScript physics, no interpolated "fake" replay state, no CPU physics mirror
// and no forward-path host readback / sim->render copy.

const DT = 1 / 60;
const FRAMES = 8;
const RICH = Object.freeze({
  timestep: DT, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
  maxJoints: 16, solverIterations: 6, particleCapacity: 16,
  maxNeighborsPerParticle: 16, maxParticleConstraints: 64,
  gridDim: [8, 8, 8], cellSize: 0.1, particleDamping: 0.99,
  particleContactDistance: 0.02, maxDeformables: 4, contactOffset: 0.02,
  physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
  gravity: [0, -6, 0],
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function rejects(fn, label, pattern) {
  let error;
  try { fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
  return error;
}
async function rejectsAsync(fn, label, pattern) {
  let error;
  try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
  return error;
}

function deformable(center = [2, 3, 0]) {
  const [x, y, z] = center;
  const vertex = (pos, vel) => ({ pos, vel, invMass: 1, flags: 2 });
  return {
    vertices: [
      vertex([x, y, z], [0, -1, 0]),
      vertex([x + 1, y, z], [0, 0, 0]),
      vertex([x, y + 1, z], [1, 0, 0]),
      vertex([x, y, z + 1], [0, 0, 1]),
    ],
    tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
    surfaceVertices: [
      vertex([x, y, z], [0, -1, 0]),
      vertex([x + 1, y, z], [0, 0, 0]),
      vertex([x, y + 1, z], [1, 0, 0]),
    ],
    surfaceTris: [{ indices: [0, 1, 2] }],
    collisionPlanes: [{ normal: [0, 1, 0], planeOffset: y - 0.5, restitution: 0.1, friction: 0.5 }],
    collisionSpheres: [{ center: [x + 0.5, y + 0.5, z], radius: 0.4, restitution: 0.2, friction: 0.5 }],
    collisionBoxes: [{ center: [x + 0.5, y + 0.5, z], half: [0.3, 0.3, 0.3], rot: [0, 0, 0, 1], restitution: 0.1, friction: 0.5 }],
    gravity: [0, 0, 0], damping: 0.99, contactDistance: 0.02,
  };
}

// Seed ALL content before recorder.start(): M24 checkpoints do not persist the
// deformable / query-shape id counters, so creating them during capture would
// make replay reconstruction non-identical. During capture only simulate() and
// ordered inputs are issued.
async function seedPhysics(scene) {
  const bodies = [];
  bodies.push(await scene.createBody({ mass: 0, position: [0, -6, 0],
    shape: { type: "plane", normal: [0, 1, 0] }, restitution: 0.2, staticFriction: 0.7, dynamicFriction: 0.6 }));
  bodies.push(await scene.createBody({ mass: 1, position: [-1.5, 2, 0],
    shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 }));
  bodies.push(await scene.createBody({ mass: 1, position: [0, 3, 0],
    shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 }));
  scene.createJoint({ bodyA: bodies[1], bodyB: bodies[2], localA: [0, 0, 0], localB: [0, 0, 0], restLength: 2.2, beta: 0.2 });
  const particles = scene.spawnParticles([
    { position: [-0.5, 4, 0], velocity: [0.4, -0.2, 0], invMass: 1, radius: 0.12 },
    { position: [0.5, 4.5, 0], velocity: [-0.4, -0.2, 0], invMass: 1, radius: 0.12 },
  ]);
  const def = scene.addDeformable(deformable());
  return { bodies, particles, def };
}

function makeCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  return canvas;
}

function cloneBytes(bytes) {
  return bytes instanceof ArrayBuffer ? bytes.slice(0)
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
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
  new DataView(b).setUint32(60, crc32(new Uint8Array(b, 256)), true);
  return b;
}

// Attach a replay-owned real scene (no new device, no state copy) and build the
// direct zero-copy interop over it. Returns a fixture whose ownership can be
// drained explicitly via disposeRenderFixture.
async function makeReplayRenderFixture(device, replay) {
  const canvas = makeCanvas();
  await replay.seek(0); // cursor already 0: does not replace replay.scene
  const physics = attachSceneToDevice(replay.scene, device);
  const renderer = createRenderer({ device, canvas });
  const interop = createRenderInterop({ device, physics, renderer });
  return { canvas, physics, renderer, interop };
}
async function disposeRenderFixture(fixture) {
  if (!fixture) return;
  try { fixture.interop.destroy(); } catch { /* best effort */ }
  try { fixture.renderer.destroy(); } catch { /* best effort */ }
  try { await fixture.physics.destroy(); } catch { /* best effort */ }
}

export async function runCombinedScenarioMatrix({ test, note }) {
  let device = null;
  let backend = null;
  let combined = null; // the canonical recording + recorder stats (checks 2/9)
  const scratch = [];

  // 1 — Same GPUDevice identity, capability advertisement, no silent switching.
  await test("1 same GPUDevice identity + capability advertisement, no silent switching", async () => {
    device = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    assert(device && typeof device.createBuffer === "function", "no real GPUDevice returned");
    assert(typeof device.queue?.submit === "function", "GPUDevice.queue is unusable");
    backend = getDeviceBackend(device);
    assert(backend && backend.gpuDevice === device, "getDeviceBackend did not return the exact device owner");
    assert(backend.supportsWebgpuRecording === true, "backend does not advertise M26 recording");
    assert(backend.supportsWebgpuRenderInterop === true, "backend does not advertise M27 render interop");
    assert(backend.m26Format && backend.m26Format.FORMAT_VERSION === 1, "M26 format metadata missing");
    const ownership = getDeviceOwnership(device);
    assert(ownership && Number.isInteger(ownership.token), "device was not registered");
    const forged = { queue: {}, createBuffer() {}, pushErrorScope() {} };
    rejects(() => getDeviceBackend(forged), "forged device owner", /not owned by M27|GPUDevice/i);
    await rejectsAsync(() => initializeWebGPUDevice({ device: forged }), "forged registration", /not owned by M27|GPUDevice/i);
    rejects(() => createRenderInterop({ device: forged, physics: {}, renderer: {} }), "forged interop", /not owned by M27|GPUDevice/i);
    note(`device token=${ownership.token} vendor=${ownership.backendDeviceInfo?.vendor} arch=${ownership.backendDeviceInfo?.architecture}`);
  });

  // 2 — Real M26 recording of an M27-renderable production scene, versioned container.
  await test("2 real M26 recording from M27-renderable scene with versioned container + integrity", async () => {
    const scene = await backend.createPhysicsScene(RICH);
    try {
      const seeded = await seedPhysics(scene);
      const res = scene.getRenderInteropResources();
      assert(res.rigid.buffer instanceof GPUBuffer && res.particles.buffer instanceof GPUBuffer,
        "scene does not expose production render buffers");
      assert(res.deformables.length === 1, `expected 1 deformable before capture, got ${res.deformables.length}`);

      const recorder = scene.createRecorder({
        checkpointInterval: 4, hashInterval: 1, mode: "deterministic",
        memoryBudgetBytes: 64 * 1024 * 1024,
      });
      const started = await recorder.start();
      let inputsIssued = 0;
      for (let f = 1; f <= FRAMES; f++) {
        const inputs = [];
        if (f === 2) { inputs.push({ body: seeded.bodies[1], impulse: [0.35, 0, 0], angularImpulse: [0, 0, 0] }); inputsIssued++; }
        if (f === 4) { inputs.push({ body: seeded.bodies[2], force: [0, -0.8, 0], torque: [0, 0, 0] }); inputsIssued++; }
        await scene.simulate(DT, inputs);
      }
      const stop = await recorder.stop();
      const bytes = await recorder.export();
      const stats = recorder.getStats();
      assert(started.started === true && stop.stopped === true, "recorder lifecycle did not complete");
      assert(bytes.byteLength > 256, "export produced no container");
      assert(stats.hashes >= FRAMES + 1, `only ${stats.hashes} hashes captured`);
      assert(stats.checkpoints >= 2, `only ${stats.checkpoints} checkpoints captured`);
      assert(stats.events >= inputsIssued, `only ${stats.events} events for ${inputsIssued} inputs`);

      const view = new DataView(bytes);
      assert(view.getUint32(0, true) === backend.m26Format.MAGIC, "container magic mismatch");
      assert(view.getUint32(4, true) === backend.m26Format.FORMAT_VERSION, "container version mismatch");
      assert(view.getUint32(52, true) === 7, "container section count mismatch");
      assert(view.getUint32(56, true) === bytes.byteLength - 256, "container payloadSize mismatch");
      assert(view.getUint32(60, true) !== 0, "container integrity CRC missing");

      const replay = await backend.loadRecording(bytes);
      try {
        assert(replay.initialFrame === 0 && replay.finalFrame === FRAMES,
          `frame range ${replay.initialFrame}..${replay.finalFrame}`);
        assert(replay.container.sectionCount === 7 && replay.container.formatVersion === 1,
          "loaded container metadata mismatch");
        assert(replay.container.configHash === scene.configHash, "configHash not round-tripped");
        combined = { bytes: cloneBytes(bytes), stats, scene, recorder, inputsIssued };
        note(`container bytes=${bytes.byteLength} payload=${replay.container.payloadSize} crc=0x${replay.container.integrityCrc.toString(16)} frames=0..${FRAMES}`);
      } catch (e) { await replay.destroy(); throw e; }
    } catch (e) {
      if (!combined) { try { await scene.destroy(); } catch { /* best effort */ } }
      throw e;
    }
  });

  // 3 — Container integrity/corruption rejection + config reload.
  await test("3 container integrity/corruption rejection + config reload", async () => {
    assert(combined, "canonical recording missing");
    await rejectsAsync(() => backend.loadRecording(setU32(combined.bytes, 0, 0)), /bad magic/i);
    await rejectsAsync(() => backend.loadRecording(setU32(combined.bytes, 4, 99)), /unsupported formatVersion/i);
    await rejectsAsync(() => backend.loadRecording(cloneBytes(combined.bytes).slice(0, 200)), /truncated|payloadSize|exceeds buffer/i);
    const flipped = cloneBytes(combined.bytes);
    new Uint8Array(flipped)[300] ^= 0xff; // payload flip, stored CRC left intact
    await rejectsAsync(() => backend.loadRecording(flipped), /integrity CRC mismatch/i);
    await rejectsAsync(() => backend.loadRecording(reseal(setU32(combined.bytes, 52, 99))), /sectionCount/i);

    const a = await backend.loadRecording(combined.bytes);
    const b = await backend.loadRecording(cloneBytes(combined.bytes));
    try {
      assert(a.compareRecording(b).identicalContainer === true, "clean reload not identical");
      assert(a.profile.mode === "deterministic" && a.profile.fixedTimeStep === true &&
        a.profile.seed === 0x1a2b3c4d, "config/profile did not round-trip");
      assert(a.profile.timestep === DT || Math.abs(a.profile.timestep - DT) < 1e-9,
        `timestep did not round-trip: ${a.profile.timestep}`);
      assert(a.container.configHash === combined.scene.configHash, "configHash changed on reload");
      note(`corruption rejected; clean reload configHash=0x${a.container.configHash.toString(16)} seed=${a.profile.seed}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  // 4 — Mode A: exact Tier A canonical hash identity.
  await test("4 Mode A exact Tier A canonical hash identity via verifyDeterministic", async () => {
    const replay = await backend.loadRecording(combined.bytes);
    try {
      const r = await replay.verifyDeterministic();
      assert(r.found === false, `Tier A divergence at frame ${r.frame}: ${r.expected} != ${r.actual}`);
      assert(r.framesVerified === FRAMES + 1, `verified ${r.framesVerified} frames, expected ${FRAMES + 1}`);
      note(`Tier A: ${r.framesVerified} frames bitwise-identical including rigid, particle and deformable state`);
    } finally { await replay.destroy(); }
  });

  // 5 — Mode B: nearest-snapshot replay is deterministic and stable.
  await test("5 Mode B nearest-snapshot replay is deterministic and stable", async () => {
    const a = await backend.loadRecording(combined.bytes);
    const b = await backend.loadRecording(combined.bytes);
    const c = await backend.loadRecording(combined.bytes);
    try {
      await a.seek(6);
      await b.seek(6);
      const ha = (await a.scene.hashState()).totalStateHash;
      const hb = (await b.scene.hashState()).totalStateHash;
      assert(ha === hb, `unstable reconstruction: ${ha} != ${hb}`);
      // hashAtFrame returns the freshly recomputed canonical hash string of the
      // reconstructed scene (it does not return a hash-state object).
      const hc = await c.hashAtFrame(6);
      assert(hc === ha, `hashAtFrame diverged from seek: ${hc} != ${ha}`);
      const diag = a.getDiagnostics();
      assert(diag.checkpointFrames.includes(4) && diag.checkpointFrames.includes(8),
        `unexpected checkpoint frames ${diag.checkpointFrames}`);
      assert(diag.hashFrames.length === FRAMES + 1, `unexpected hash frames ${diag.hashFrames}`);
      note(`reconstruction stable: frame6=${ha} checkpoints=${diag.checkpointFrames.join(",")} (nearest snapshot + ordered inputs, no interpolation)`);
    } finally { await a.destroy(); await b.destroy(); await c.destroy(); }
  });

  // 6 — Full replay navigation API.
  await test("6 replay navigation API seek/stepForward/stepBackward/play/pause/branchFrom", async () => {
    const replay = await backend.loadRecording(combined.bytes);
    try {
      assert((await replay.seek(4)).frame === 4, "seek(4) failed");
      assert((await replay.stepForward()).frame === 5, "stepForward failed");
      assert((await replay.stepBackward()).frame === 4, "stepBackward failed");
      const playing = await replay.play();
      assert(playing.playing === true, "play() did not start");
      const paused = await replay.pause();
      assert(paused.playing === false, "pause() did not stop");
      const branch = await replay.branchFrom(2);
      try {
        assert(branch.frame === 2 && branch.initialFrame === 0 && branch.finalFrame === FRAMES,
          `branch frame ${branch.frame} out of range`);
        const br = await branch.verifyDeterministic();
        assert(br.found === false, `branch diverged at ${br.frame}`);
      } finally { await branch.destroy(); }
      note(`navigation: seek4 -> step5 -> back4 -> play/pause -> branch@2 (${paused.playing === false ? "stopped" : "running"})`);
    } finally { await replay.destroy(); }
  });

  // 7 — M27 zero-copy render of M26 replay frames on the same device.
  await test("7 M27 zero-copy render of M26 replay frames on the same device", async () => {
    const replay = await backend.loadRecording(combined.bytes);
    let fixture = null;
    try {
      fixture = await makeReplayRenderFixture(device, replay);
      scratch.push(fixture);
      const { physics, renderer, interop } = fixture;
      assert(physics.__m27Device === device && physics.gpuDevice === device,
        "replay scene was not attached to the exact device");
      const res = physics.getRenderInteropResources();
      assert(res.rigid.buffer instanceof GPUBuffer && res.particles.buffer instanceof GPUBuffer &&
        res.deformables.length === 1, "replay scene render resources incomplete");

      const before = await renderer.renderScene(interop, { validation: true, flush: true, capturePixels: true });
      assert(before.pixels && before.pixels.checksum > 0, "baseline pixel readback produced no data");
      const writesBefore = renderer.counters.queueWriteBytes;
      const bindsBefore = renderer.counters.bindGroupRecreations;
      const buffersBefore = interop.draws.map((d) => d.buffer);
      const hashes = [];
      for (let f = 1; f <= FRAMES; f++) {
        const r = await replay.stepForward();
        hashes.push(r.frame);
        await renderer.renderScene(interop, { validation: true, flush: true });
      }
      const after = await renderer.renderScene(interop, { validation: true, flush: true, capturePixels: true });
      assert(after.pixels.checksum !== before.pixels.checksum || after.pixels.nonClear !== before.pixels.nonClear,
        "replay frames did not change the rendered image");

      const proof = interop.proof;
      assert(proof.deviceIdentity.sameDevice === true && proof.deviceIdentity.ownershipValid === true,
        "same-device ownership proof failed");
      assert(proof.paths.used === "direct" && proof.paths.zeroCopy === true, "verified path is not direct");
      assert(proof.counters.hostReadbacks === 0, `forward host readbacks: ${proof.counters.hostReadbacks}`);
      assert(proof.counters.simToRenderCopies === 0, `sim->render copies: ${proof.counters.simToRenderCopies}`);
      assert(proof.counters.stagingCopies === 0, `staging copies on direct path: ${proof.counters.stagingCopies}`);
      assert(proof.counters.validationErrors === 0, `validation errors: ${proof.counters.validationErrors}`);
      assert(renderer.counters.queueWriteBytes === writesBefore, "per-frame uploads detected");
      assert(renderer.counters.bindGroupRecreations === bindsBefore, "bind groups recreated per frame");
      assert(proof.bufferIdentities.length >= 9 && proof.bufferIdentities.every((i) => i.sameObject === true),
        "production buffer identities were not bound directly");
      assert(proof.generation.valid === true, "replay interop generation invalid");
      note(`rendered ${FRAMES} replay frames ${hashes[0]}..${hashes[hashes.length - 1]}; pixels ${before.pixels.checksum} -> ${after.pixels.checksum}; direct zero-copy, buffers=${proof.bufferIdentities.length}`);
    } finally {
      if (fixture) { await disposeRenderFixture(fixture); scratch.splice(scratch.indexOf(fixture), 1); }
      await replay.destroy();
    }
  });

  // 8 — Generation / scene-loss invalidation is detected; rebuild is explicit.
  await test("8 generation/device-loss invalidation + explicit rebuild", async () => {
    const replay = await backend.loadRecording(combined.bytes);
    let fixture = null;
    try {
      fixture = await makeReplayRenderFixture(device, replay);
      scratch.push(fixture);
      const { physics, renderer, interop } = fixture;
      const validBefore = interop.validate().generation;
      assert(validBefore.valid === true, "fresh replay interop generation invalid");

      const cp = await physics.createCheckpoint();
      await physics.restoreCheckpoint(cp);
      physics.releaseCheckpoint(cp);
      const stale = interop.validate().generation;
      assert(stale.valid === false, "generation change was not detected");
      await rejectsAsync(() => renderer.renderScene(interop, { validation: true, flush: true }), "stale replay render", /stale generation/i);
      assert(interop.rebuild() === interop, "rebuild did not return the interop");
      assert(interop.validate().generation.valid === true, "rebuild did not restore validity");
      await renderer.renderScene(interop, { validation: true, flush: true });

      // Scene/device loss fails closed: rendering a destroyed scene is rejected.
      await physics.destroy();
      await rejectsAsync(() => renderer.renderScene(interop, { validation: true, flush: true }),
        "destroyed scene render", /lost|destroyed|dead|alive|generation|stale/i);
      note(`generation ${validBefore.captured} -> ${stale.current} invalidated then rebuilt; destroyed scene rejected`);
    } finally {
      if (fixture) { await disposeRenderFixture(fixture); scratch.splice(scratch.indexOf(fixture), 1); }
      await replay.destroy();
    }
  });

  // 9 — Bounded memory + explicitly counted GPU->GPU copy fallback.
  await test("9 bounded memory + separately counted copy fallback", async () => {
    const stats = combined.stats;
    assert(stats.bytesAccounted > 0 && stats.bytesAccounted <= stats.memoryBudgetBytes,
      `accounted ${stats.bytesAccounted} B outside budget ${stats.memoryBudgetBytes} B`);
    const overflowScene = await backend.createPhysicsScene(RICH);
    try {
      await seedPhysics(overflowScene);
      const rec = overflowScene.createRecorder({ memoryBudgetBytes: 1 });
      await rejectsAsync(() => rec.start(), /memory budget exceeded/i);
    } finally { await overflowScene.destroy(); }

    const replay = await backend.loadRecording(combined.bytes);
    let fixture = null;
    let copy = null;
    try {
      fixture = await makeReplayRenderFixture(device, replay);
      scratch.push(fixture);
      copy = createRenderInterop({ device, physics: fixture.physics, renderer: fixture.renderer, path: "copy" });
      const cp = copy.proof;
      assert(cp.paths.used === "copy" && cp.paths.zeroCopy === false, "copy path not reported");
      assert(cp.counters.stagingCopies > 0 && cp.memory.stagingBytes > 0, "no staging work recorded on fallback");
      assert(cp.bufferIdentities.some((b) => b.boundIsStaging === true), "staging buffers not identified");
      const stagingBytes = cp.memory.stagingBytes;
      const stagingCopies = cp.counters.stagingCopies;
      await fixture.renderer.renderScene(copy, { validation: true, flush: true });
      rejects(() => copy.rebuild("unknown"), "unknown path", /unknown interop path/i);
      const direct = fixture.interop.proof;
      assert(direct.paths.zeroCopy === true && direct.counters.stagingCopies === 0 &&
        direct.counters.hostReadbacks === 0 && direct.counters.simToRenderCopies === 0,
        "direct path polluted by fallback");
      note(`recorder ${stats.bytesAccounted}/${stats.memoryBudgetBytes} B; fallback staging copies=${stagingCopies} bytes=${stagingBytes}; direct path unchanged`);
    } finally {
      try { copy?.destroy(); } catch { /* best effort */ }
      if (fixture) { await disposeRenderFixture(fixture); scratch.splice(scratch.indexOf(fixture), 1); }
      await replay.destroy();
    }
  });

  // 10 — Cleanup drains ownership; foreign-device misuse fails closed.
  await test("10 cleanup/ownership drain + fail-closed", async () => {
    for (const fixture of scratch.splice(0)) {
      try { fixture.interop.destroy(); } catch { /* best */ }
      try { fixture.renderer.destroy(); } catch { /* best */ }
      try { await fixture.physics.destroy(); } catch { /* best */ }
    }
    if (combined) {
      combined.recorder.getStats();
      try { await combined.scene.destroy(); } catch { /* best */ }
      combined = null;
    }
    const post = getDeviceOwnership(device);
    assert(post.sceneCount === 0 && post.rendererCount === 0 && post.interopCount === 0,
      `registry not drained: ${JSON.stringify(post)}`);

    // Fail-closed: a scene created on another real GPUDevice cannot be attached.
    const otherBackend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    try {
      const otherDevice = otherBackend.gpuDevice;
      assert(otherDevice && otherDevice !== device, "second backend returned the identical GPUDevice");
      const otherScene = await otherBackend.createPhysicsScene(RICH);
      try {
        rejects(() => attachSceneToDevice(otherScene, device), "foreign scene attach", /different GPUDevice/i);
      } finally { await otherScene.destroy(); }
    } finally { await otherBackend.destroy(); }

    rejects(() => attachSceneToDevice({}, device), "non-scene attach", /live physics scene/i);
    rejects(() => createRenderInterop({ device, physics: {}, renderer: {} }), "non-scene interop", /not owned by this device/i);
    note(`ownership drained to ${post.sceneCount}/${post.rendererCount}/${post.interopCount}; foreign device + invalid owners rejected`);
  });
}
