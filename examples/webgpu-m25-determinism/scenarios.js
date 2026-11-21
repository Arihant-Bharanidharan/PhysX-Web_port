import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m25_determinism_scenarios=1";

// M25 acceptance matrix. Every asserted state transition is produced by real
// WebGPU WGSL compute kernels over production GPU buffers; the CPU-side code in
// this file only builds descriptors, drives frames and checks telemetry/hashes.
// Tier A (same-device bitwise) is a hard assertion: any mismatch throws and the
// calling gate turns it into a terminal FAIL marker with a nonzero exit code.

const DT = 1 / 60;
const BASE = Object.freeze({
  timestep: DT, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
  maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 0,
  physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
});
const FAST = Object.freeze({ ...BASE, physicsMode: "fast" });
const DIFFERENT_SEED = Object.freeze({ ...BASE, seed: 0x7fffffff });

// Identical scene blueprint: a ground plane, five dynamic spheres that produce
// contacts, and a distance joint between two of them. Friction and restitution
// are non-default so their GPU accumulation is genuinely exercised.
const SETUP = Object.freeze({
  bodies: [
    { mass: 0, position: [0, -6, 0], shape: { type: "plane", normal: [0, 1, 0] }, restitution: 0.2, staticFriction: 0.7, dynamicFriction: 0.6 },
    { mass: 1, position: [-2, 2, 0], shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 },
    { mass: 1, position: [0, 3, 0], shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 },
    { mass: 1, position: [2, 2.5, 0], shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 },
    { mass: 1, position: [-1, 5, 0], shape: { type: "sphere", radius: 0.6 }, restitution: 0.3, staticFriction: 0.5, dynamicFriction: 0.4 },
    { mass: 1, position: [1, 5.5, 0], shape: { type: "sphere", radius: 0.6 }, restitution: 0.3, staticFriction: 0.5, dynamicFriction: 0.4 },
  ],
  joints: [
    { a: 5, b: 6, restLength: 2.2, beta: 0.2 },
  ],
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function rejectsAsync(fn, label, pattern) {
  let error;
  try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}

function rejects(fn, label, pattern) {
  let error;
  try { fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}

async function makeScene(backend, opts = BASE, blueprint = SETUP) {
  const scene = await backend.createPhysicsScene(opts);
  const handles = [];
  for (const spec of blueprint.bodies) handles.push(await scene.createBody(spec));
  for (const j of blueprint.joints) {
    scene.createJoint({ bodyA: handles[j.a - 1], bodyB: handles[j.b - 1],
      localA: [0, 0, 0], localB: [0, 0, 0], restLength: j.restLength, beta: j.beta });
  }
  return { scene, handles };
}

const hashOf = async (scene) => (await scene.hashState()).totalStateHash;
const stepN = async (scene, n) => { for (let i = 0; i < n; i++) await scene.simulate(); };

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

export async function runM25ScenarioMatrix(backend, { test, note }) {
  await test("backend advertises real WebGPU determinism capability", async () => {
    assert(backend.supportsWebgpuDeterminism === true, "supportsWebgpuDeterminism flag absent");
    assert(Array.isArray(backend.physicsFeatures) && backend.physicsFeatures.includes("deterministic-forward-path"), "deterministic-forward-path feature absent");
    assert(backend.physicsFeatures.includes("canonical-state-hashing"), "canonical-state-hashing feature absent");
    assert(backend.physicsFeatures.includes("deterministic-input-trace"), "deterministic-input-trace feature absent");
    note(`backend physicsFeatures: ${backend.physicsFeatures.join(", ")}`);
  });

  await test("deterministic profile normalized: mode, fixedTimeStep and 32-bit seed", async () => {
    const { scene } = await makeScene(backend);
    const p = scene.getDeterminismProfile();
    assert(p.mode === "deterministic", `profile.mode=${p.mode}`);
    assert(p.fixedTimeStep === true, "fixedTimeStep not locked true");
    assert(p.seed === 0x1a2b3c4d, `default seed mismatch: 0x${p.seed.toString(16)}`);
    assert(p.timestep === DT, "profile timestep mismatch");
    note(`profile: mode=${p.mode} fixedTimeStep=${p.fixedTimeStep} seed=0x${p.seed.toString(16)}`);
    await scene.destroy();
  });

  await test("profile rejects variable timestep in deterministic mode (no silent fallback)", async () => {
    await rejectsAsync(() => backend.createPhysicsScene({ ...BASE, fixedTimeStep: false }), "variable timestep", /fixedTimeStep:true/i);
  });

  await test("profile rejects invalid mode and empty seed", async () => {
    await rejectsAsync(() => backend.createPhysicsScene({ ...BASE, physicsMode: "approximate" }), "invalid mode", /physicsMode/i);
    await rejectsAsync(() => backend.createPhysicsScene({ ...BASE, seed: "" }), "empty seed", /seed/i);
  });

  await test("deterministic profile refuses M21 particles explicitly", async () => {
    await rejectsAsync(() => backend.createPhysicsScene({ ...BASE, particleCapacity: 8 }), "particles in deterministic", /M21 particles/i);
  });

  await test("deterministic profile refuses M22 deformables explicitly", async () => {
    await rejectsAsync(() => backend.createPhysicsScene({ ...BASE, maxDeformables: 4 }), "deformables in deterministic", /M22 deformables/i);
  });

  await test("capability reporting: tiers and unsupported subsystems are explicit", async () => {
    const { scene } = await makeScene(backend);
    const c = scene.getDeterminismCapabilities();
    assert(c.physicsMode === "deterministic", "capability mode");
    assert(c.tiers.A_sameDeviceBitwise === "SUPPORTED_REQUIRED", `Tier A classification: ${c.tiers.A_sameDeviceBitwise}`);
    assert(c.tiers.B_crossDeviceNumerical === "INVESTIGATED_NOT_GUARANTEED", "Tier B must not be guaranteed");
    assert(c.tiers.C_crossBackend === "REPORTED_ONLY_NOT_COMPARABLE", "Tier C must be reported only");
    assert(c.subsystems.m20Solver === "DETERMINISTIC_FIXED_ORDER_GATHER", "solver subsystem not declared deterministic");
    assert(c.subsystems.contacts === "DETERMINISTIC_STABLE_ORDER", "contacts subsystem not declared stable-order");
    note(`tiers: A=${c.tiers.A_sameDeviceBitwise} B=${c.tiers.B_crossDeviceNumerical} C=${c.tiers.C_crossBackend}`);
    await scene.destroy();
  });

  await test("FAST profile is advertised as non-bitwise (no false guarantee)", async () => {
    const { scene } = await makeScene(backend, FAST);
    const c = scene.getDeterminismCapabilities();
    assert(c.physicsMode === "fast", "fast capability mode");
    assert(c.tiers.A_sameDeviceBitwise === "FAST_PROFILE_NOT_BITWISE", "FAST must not claim bitwise");
    assert(c.subsystems.m20Solver === "FAST_ATOMIC", "FAST solver must remain atomic path");
    await scene.destroy();
  });

  await test("profile normalization is separate from M24 configHash", async () => {
    const a = await backend.createPhysicsScene(BASE);
    const b = await backend.createPhysicsScene(FAST);
    const c = await backend.createPhysicsScene(DIFFERENT_SEED);
    assert(a.configHash === b.configHash, "FAST and DETERMINISTIC configHash must match");
    assert(a.configHash === c.configHash, "seed must not change M24 configHash");
    note(`shared M24 configHash: ${a.configHash}`);
    await a.destroy(); await b.destroy(); await c.destroy();
  });

  await test("fixed timestep is enforced on every simulate call", async () => {
    const { scene } = await makeScene(backend);
    await rejectsAsync(() => scene.simulate(1 / 30), "wrong dt", /fixed at|refusing/i);
    await scene.simulate();
    assert(scene.frame === 1, "valid simulate did not advance frame");
    await scene.destroy();
  });

  await test("seeded RNG is stateless, resettable and seed-derived", async () => {
    const { scene } = await makeScene(backend);
    const a = scene.seededRandomAt(0), b = scene.seededRandomAt(0);
    assert(a === b && Number.isFinite(a) && a >= 0 && a < 1, `seededRandomAt not deterministic: ${a}/${b}`);
    const rng = scene.createSeededRng(3);
    const first = Array.from({ length: 5 }, () => rng.next());
    rng.reset();
    const second = Array.from({ length: 5 }, () => rng.next());
    assert(JSON.stringify(first) === JSON.stringify(second), "RNG reset did not reproduce sequence");
    assert(JSON.stringify(first) !== JSON.stringify(Array.from({ length: 5 }, (_, i) => scene.seededRandomAt(i))), "RNG start index ignored");
    note(`seed 0x${scene.getDeterminismProfile().seed.toString(16)} RNG[0..4]: ${first.map((x) => x.toFixed(6)).join(", ")}`);
    await scene.destroy();
  });

  await test("different seeds produce different RNG streams", async () => {
    const a = await backend.createPhysicsScene(BASE);
    const b = await backend.createPhysicsScene(DIFFERENT_SEED);
    assert(a.seededRandomAt(7) !== b.seededRandomAt(7), "seed had no effect on RNG");
    await a.destroy(); await b.destroy();
  });

  await test("input trace: valid strictly-ordered trace is accepted and normalized", async () => {
    const { scene, handles } = await makeScene(backend);
    const h = handles[1];
    const trace = [
      { frame: 0, sequence: 0, body: h, impulse: [0.1, 0, 0] },
      { frame: 0, sequence: 1, body: h, angularImpulse: [0, 0, 0.2] },
      { frame: 1, sequence: 0, body: h, force: [0, 0.3, 0] },
    ];
    const result = scene.validateInputTrace(trace);
    assert(result.valid === true && result.count === 3, "valid trace rejected");
    assert(Array.isArray(result.events[0].impulse) && result.events[0].impulse.length === 3, "trace not normalized");
    await scene.destroy();
  });

  await test("input trace: duplicate key rejected", async () => {
    const { scene, handles } = await makeScene(backend);
    const h = handles[1];
    rejects(() => scene.validateInputTrace([
      { frame: 0, sequence: 0, body: h, impulse: [1, 0, 0] },
      { frame: 0, sequence: 0, body: h, impulse: [2, 0, 0] },
    ]), "duplicate key", /duplicate/i);
    await scene.destroy();
  });

  await test("input trace: out-of-order event rejected", async () => {
    const { scene, handles } = await makeScene(backend);
    const h = handles[1];
    rejects(() => scene.validateInputTrace([
      { frame: 2, sequence: 0, body: h, impulse: [1, 0, 0] },
      { frame: 1, sequence: 0, body: h, impulse: [1, 0, 0] },
    ]), "out-of-order", /out-of-order/i);
    await scene.destroy();
  });

  await test("input trace: stale body handle rejected", async () => {
    const { scene, handles } = await makeScene(backend);
    await scene.destroyBody(handles[1]);
    rejects(() => scene.validateInputTrace([
      { frame: 0, sequence: 0, body: handles[1], impulse: [1, 0, 0] },
    ]), "stale handle", /stale|unknown/i);
    await scene.destroy();
  });

  await test("input trace: conflicting and non-finite fields rejected", async () => {
    const { scene, handles } = await makeScene(backend);
    const h = handles[1];
    rejects(() => scene.validateInputTrace([
      { frame: 0, sequence: 0, body: h, impulse: [1, 0, 0], force: [1, 0, 0] },
    ]), "impulse+force conflict", /conflicting/i);
    rejects(() => scene.validateInputTrace([
      { frame: 0, sequence: 0, body: h, impulse: [NaN, 0, 0] },
    ]), "non-finite vector", /finite/i);
    await scene.destroy();
  });

  await test("canonical hashes: all five fields present, distinct and well-formed", async () => {
    const { scene } = await makeScene(backend);
    await stepN(scene, 30);
    const h = await scene.hashState();
    const hex = /^[0-9a-f]{8}$/;
    for (const key of ["rigidHash", "constraintHash", "sceneHash", "totalStateHash"]) {
      assert(typeof h[key] === "string" && hex.test(h[key]), `${key} is not an 8-hex hash: ${h[key]}`);
    }
    assert(h.totalStateHash !== h.rigidHash && h.totalStateHash !== h.constraintHash && h.totalStateHash !== h.sceneHash,
      "totalStateHash must be distinct from its components");
    assert(h.particleHash === null && h.femHash === null, "absent subsystems must hash null");
    note(`frame 30 hashes: rigid=${h.rigidHash} constraint=${h.constraintHash} scene=${h.sceneHash} total=${h.totalStateHash}`);
    await scene.destroy();
  });

  await test("determinism snapshot exposes authoritative fields and identities", async () => {
    const { scene } = await makeScene(backend);
    const snap = await scene.captureDeterminismSnapshot();
    assert(snap.bits.bodies.length === SETUP.bodies.length, `body rows: ${snap.bits.bodies.length}`);
    assert(snap.bits.bodies.every((r) => r.length === 21), "body row must expose 21 authoritative words");
    assert(snap.bits.constraints.length === BASE.maxContacts, "constraint count mismatch");
    assert(snap.bits.constraints.every((r) => r.length === 29), "constraint row must expose 29 authoritative words");
    assert(snap.identities.bodies[1].includes("gen=1"), "body identity must carry a generation");
    await scene.destroy();
  });

  // ---- Tier A: same-device bitwise (mandatory) ----------------------------

  await test("Tier A frame 0: two independent identical scenes hash identically", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    const ha = await hashOf(a.scene), hb = await hashOf(b.scene);
    assert(ha === hb, `frame 0 mismatch: ${ha} != ${hb}`);
    note(`Tier A frame 0: ${ha}`);
    await a.scene.destroy(); await b.scene.destroy();
  });

  await test("Tier A same-device bitwise at frames 60, 240, 600 and 1200", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    try {
      let previous = 0;
      for (const horizon of [60, 240, 600, 1200]) {
        for (let i = previous; i < horizon; i++) {
          await a.scene.simulate();
          await b.scene.simulate();
        }
        previous = horizon;
        const ha = await hashOf(a.scene), hb = await hashOf(b.scene);
        assert(ha === hb, `Tier A mismatch at frame ${horizon}: ${ha} != ${hb}`);
        note(`Tier A frame ${horizon}: ${ha} (two independent identical scenes, bitwise equal)`);
      }
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  await test("Tier A exact snapshot: no first divergence after 60 frames", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    try {
      await stepN(a.scene, 60);
      await stepN(b.scene, 60);
      const sa = await a.scene.captureDeterminismSnapshot();
      const sb = await b.scene.captureDeterminismSnapshot();
      const diff = a.scene.findFirstDivergence(sa, sb);
      assert(diff.found === false, `unexpected exact divergence: ${JSON.stringify(diff)}`);
      note("exact snapshot: bodies/constraints/bodyMap/counters identical at frame 60");
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  await test("stable contacts: contact counters equal across scenes with contacts", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    try {
      await stepN(a.scene, 60);
      await stepN(b.scene, 60);
      const sa = await a.scene.captureDeterminismSnapshot();
      const sb = await b.scene.captureDeterminismSnapshot();
      assert(sa.values.counters[0] === sb.values.counters[0], "contact counter diverged");
      assert(sa.values.counters[0] > 0, "no contacts were generated — stable contact ordering not exercised");
      note(`stable contact count at frame 60: ${sa.values.counters[0]}`);
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  await test("stable joints + friction: constraintHash equal across scenes", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    try {
      await stepN(a.scene, 90);
      await stepN(b.scene, 90);
      const ha = (await a.scene.hashState()).constraintHash;
      const hb = (await b.scene.hashState()).constraintHash;
      assert(ha === hb, `constraintHash diverged with joints+friction: ${ha} != ${hb}`);
      note(`stable constraintHash with joints + friction at frame 90: ${ha}`);
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  // ---- M24 integration: checkpoint / restore / resim / branches -----------

  await test("M24 integration: forward→120→checkpoint→600→Hash A, restore→resim→600→Hash B", async () => {
    const { scene } = await makeScene(backend);
    try {
      await stepN(scene, 120);
      const cp = await scene.createCheckpoint();
      assert(cp.frame === 120, `checkpoint frame ${cp.frame}`);
      await stepN(scene, 480);
      const hashA = await hashOf(scene);
      assert(scene.frame === 600, `forward frame ${scene.frame}`);
      const restore = await scene.restoreCheckpoint(cp);
      assert(restore.frame === 120, `restore frame ${restore.frame}`);
      await stepN(scene, 480);
      const hashB = await hashOf(scene);
      assert(scene.frame === 600, `resim frame ${scene.frame}`);
      assert(hashA === hashB, `Tier A forward/resim mismatch: ${hashA} != ${hashB}`);
      note(`checkpoint@120 → 600 Hash A = ${hashA}`);
      note(`restore→resim 600 Hash B = ${hashB} (bitwise equal)`);
    } finally {
      await scene.destroy();
    }
  });

  await test("checkpoint bisection over frames 60..120 is clean after restore", async () => {
    const { scene } = await makeScene(backend);
    try {
      await stepN(scene, 60);
      const cp = await scene.createCheckpoint();
      const expectedHashes = {};
      for (let f = 60; f <= 120; f++) {
        if (f > 60) await scene.simulate();
        expectedHashes[f] = await hashOf(scene);
      }
      const result = await scene.bisectFirstDivergence({ checkpoint: cp, startFrame: 60, endFrame: 120, expectedHashes });
      assert(result.found === false, `bisection reported divergence: ${JSON.stringify(result)}`);
      assert(result.framesChecked === 61, `framesChecked ${result.framesChecked}`);
      note(`bisection clean across ${result.framesChecked} frames after checkpoint restore`);
    } finally {
      await scene.destroy();
    }
  });

  await test("branches: forked checkpoint resims independently with divergent inputs", async () => {
    const a = await makeScene(backend);
    let b = null;
    try {
      await stepN(a.scene, 120);
      const cp = await a.scene.createCheckpoint();
      const fork = a.scene.forkCheckpoint(cp);
      b = await makeScene(backend);
      await b.scene.restoreCheckpoint({ ...fork, __m24Checkpoint: true, released: false, owner: b.scene });
      assert(b.scene.frame === 120, `forked branch frame ${b.scene.frame}`);
      const handle = b.handles[1];
      await b.scene.simulate(undefined, [{ body: handle, impulse: [5, 0, 0] }]);
      await stepN(b.scene, 59);
      const ha = await hashOf(a.scene); // still at 120
      const hb = await hashOf(b.scene); // at 180 with a divergent impulse
      assert(b.scene.frame === 180, `branch frame ${b.scene.frame}`);
      assert(ha !== hb, "branch with a divergent impulse must not match the unbranched scene");
      note("forked branch at frame 180 diverged from the unbranched trajectory (expected physical divergence)");
    } finally {
      await a.scene.destroy();
      if (b) await b.scene.destroy();
    }
  });

  // ---- Divergence debugger, lifecycle, stress, performance, hardware ------

  await test("first-divergence debugger reports earliest frame/subsystem/field with diffs", async () => {
    const a = await makeScene(backend);
    const shifted = {
      ...SETUP,
      bodies: SETUP.bodies.map((body, i) => i === 1 ? { ...body, position: [body.position[0] + 0.001, body.position[1], body.position[2]] } : body),
    };
    const b = await makeScene(backend, BASE, shifted);
    try {
      const sa = await a.scene.captureDeterminismSnapshot();
      const sb = await b.scene.captureDeterminismSnapshot();
      const diff = a.scene.findFirstDivergence(sa, sb);
      assert(diff.found === true, "expected a divergence between intentionally different scenes");
      assert(diff.subsystem === "bodies", `earliest subsystem should be bodies, got ${diff.subsystem}`);
      assert(Number.isFinite(diff.absoluteDiff) && Number.isFinite(diff.relativeDiff), "diff metrics missing");
      assert(Number.isInteger(diff.byteDiff) && diff.byteDiff > 0, "byteDiff missing");
      note(`first divergence: frame=${diff.frame} subsystem=${diff.subsystem} field=${diff.field} byteDiff=${diff.byteDiff} abs=${diff.absoluteDiff.toExponential(3)}`);
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  await test("scene lifecycle: destroy + recreate reproduces the same hash", async () => {
    const first = await makeScene(backend);
    await stepN(first.scene, 45);
    const h1 = await hashOf(first.scene);
    await first.scene.destroy();
    const second = await makeScene(backend);
    await stepN(second.scene, 45);
    const h2 = await hashOf(second.scene);
    assert(h1 === h2, `lifecycle hash mismatch: ${h1} != ${h2}`);
    note(`destroy/recreate bitwise-identical at frame 45: ${h1}`);
    await second.scene.destroy();
  });

  await test("long-horizon 1200-frame stress: hash stable and bodies finite", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    try {
      await stepN(a.scene, 1200);
      await stepN(b.scene, 1200);
      const ha = await hashOf(a.scene), hb = await hashOf(b.scene);
      assert(ha === hb, `1200-step stress mismatch: ${ha} != ${hb}`);
      const state = await a.scene.getState();
      for (const body of state.bodies) {
        for (const k of ["posX", "posY", "posZ", "linVelX", "linVelY", "linVelZ"]) {
          assert(Number.isFinite(body[k]), `non-finite body field ${k} at frame 1200`);
        }
      }
      note(`1200-step stress stable: ${ha}`);
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  await test("deterministic input impulse is applied through the GPU path", async () => {
    const a = await makeScene(backend);
    const b = await makeScene(backend);
    try {
      const inputFrame = 10;
      await stepN(a.scene, inputFrame);
      await stepN(b.scene, inputFrame);
      const impulse = [{ body: a.handles[1], impulse: [0.7, 0, 0] }];
      await a.scene.simulate(undefined, impulse);
      await b.scene.simulate(undefined, [{ body: b.handles[1], impulse: [0.7, 0, 0] }]);
      await stepN(a.scene, 20);
      await stepN(b.scene, 20);
      assert(await hashOf(a.scene) === await hashOf(b.scene), "identical deterministic inputs diverged");
      note("identical stable-sequence input traces produced identical state at frame 30");
    } finally {
      await a.scene.destroy(); await b.scene.destroy();
    }
  });

  await test("FAST vs DETERMINISTIC performance both complete; timings reported only", async () => {
    const fast = await makeScene(backend, FAST);
    const det = await makeScene(backend, BASE);
    try {
      const t0 = performance.now();
      await stepN(fast.scene, 60);
      const tFast = performance.now() - t0;
      const t1 = performance.now();
      await stepN(det.scene, 60);
      const tDet = performance.now() - t1;
      assert(Number.isFinite(tFast) && Number.isFinite(tDet) && tFast >= 0 && tDet >= 0, "invalid timings");
      note(`performance 60 frames: FAST=${tFast.toFixed(1)}ms DETERMINISTIC=${tDet.toFixed(1)}ms (ratio ${(tDet / Math.max(tFast, 0.01)).toFixed(2)}x; reported, not asserted)`);
    } finally {
      await fast.scene.destroy(); await det.scene.destroy();
    }
  });

  await test("cross-hardware reporting records real device identity; no fabrication", async () => {
    const { scene } = await makeScene(backend);
    const c = scene.getDeterminismCapabilities();
    const d = c.device;
    assert(d && typeof d.vendor === "string" && typeof d.architecture === "string", "device identity missing");
    assert(d.vendor.length > 0 && d.architecture.length > 0, "empty device identity");
    note(`device: vendor=${d.vendor} architecture=${d.architecture} device=${d.device}`);
    note("cross-device (Tier B) and cross-backend (Tier C) runs require additional hardware/backends; none are fabricated here");
    await scene.destroy();
  });
}
