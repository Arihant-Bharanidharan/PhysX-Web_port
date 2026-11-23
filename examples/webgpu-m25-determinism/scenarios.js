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

// Reusable option sets for subsystem-capable deterministic scenes. Gravity is
// disabled so that any observed motion is attributable to the subsystem itself
// (PBD / FEM / coupling), not to the scene integrator.
const PARTICLE_OPTS = Object.freeze({ ...BASE, gravity: [0, 0, 0],
  particleCapacity: 32, maxNeighborsPerParticle: 16, maxParticleConstraints: 64,
  gridDim: [8, 8, 8], cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02 });
const FEM_OPTS = Object.freeze({ ...BASE, gravity: [0, 0, 0],
  particleCapacity: 0, maxDeformables: 4, contactOffset: 0.02 });
const MIXED_OPTS = Object.freeze({ ...PARTICLE_OPTS, maxDeformables: 4, contactOffset: 0.02 });
const FAST_PARTICLE_OPTS = Object.freeze({ ...PARTICLE_OPTS, physicsMode: "fast" });

// A single-tet tetrahedral deformable at `center`. The rest pose has an identity
// Dm matrix, so with a uniform initial velocity there is no initial FEM strain;
// any subsequent deformation comes from coupling or neighbour interaction.
function testDeformable(center = [0, 4, 0], velocity = [0, 0, 0], contactDistance = 0.02) {
  const [x, y, z] = center;
  const v = [...velocity];
  const vertex = (pos) => ({ pos, vel: [...v], invMass: 1, flags: 2 });
  return {
    vertices: [vertex([x, y, z]), vertex([x + 1, y, z]), vertex([x, y + 1, z]), vertex([x, y, z + 1])],
    tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1], restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
    surfaceVertices: [vertex([x, y, z]), vertex([x + 1, y, z]), vertex([x, y + 1, z])],
    surfaceTris: [{ indices: [0, 1, 2] }],
    gravity: [0, 0, 0], damping: 0.99, contactDistance,
  };
}

const dynamicSphere = (position, radius = 1, mass = 1) => ({ mass, position,
  shape: { type: "sphere", radius }, restitution: 0, staticFriction: 0.5, dynamicFriction: 0.5 });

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

  // Coupling probe: a dynamic sphere and a particle that overlaps it with an
  // approaching velocity. With gravity disabled, the ONLY source of body
  // velocity change is the M25 coupling reaction written back into the GPU body
  // buffer. Comparing against a no-particle control proves the transfer is
  // genuinely two-way, and hashing two identical scenes proves it is bitwise.
  const COUPLE_OPTS = Object.freeze({ ...BASE, gravity: [0, 0, 0], particleCapacity: 8,
    maxNeighborsPerParticle: 16, maxParticleConstraints: 64, gridDim: [8, 8, 8],
    cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02 });
  const makeCouplingScene = async () => {
    const scene = await backend.createPhysicsScene(COUPLE_OPTS);
    const sphere = await scene.createBody({ mass: 1, position: [0, 5, 0],
      shape: { type: "sphere", radius: 1 } });
    const [particle] = scene.spawnParticles([
      { position: [0.5, 5, 0], velocity: [-2, 0, 0], invMass: 1, radius: 0.1 },
    ]);
    return { scene, sphere, particle };
  };

  await test("deterministic profile runs genuine two-way rigid<->particle coupling (bitwise)", async () => {
    const a = await makeCouplingScene();
    const b = await makeCouplingScene();
    // Control: identical sphere, no particle -> body must stay at rest.
    const control = await backend.createPhysicsScene(COUPLE_OPTS);
    const controlSphere = await control.createBody({ mass: 1, position: [0, 5, 0], shape: { type: "sphere", radius: 1 } });
    try {
      await stepN(a.scene, 1);
      await stepN(b.scene, 1);
      await stepN(control, 1);
      const sa = await a.scene.getState();
      const sc = await control.getState();
      // The particle imparts a reaction impulse to the body (genuine two-way).
      assert(Number.isFinite(sc.bodies[0].linVelX), "control body velocity not finite");
      assert(Math.abs(sa.bodies[0].linVelX) > 1e-9, `body received no particle reaction: ${sa.bodies[0].linVelX}`);
      assert(Math.abs(sc.bodies[0].linVelX) < 1e-9, `control body moved without a particle: ${sc.bodies[0].linVelX}`);
      // The body imparts an impulse back to the particle.
      assert(sa.particles.length >= 1, "particle missing from state");
      assert(Math.abs(sa.particles[0].vel[0] - (-2)) > 1e-6, `particle received no body reaction: ${sa.particles[0].vel[0]}`);
      const ha = await hashOf(a.scene), hb = await hashOf(b.scene);
      assert(ha === hb, `coupling scene frames diverged bitwise: ${ha} != ${hb}`);
      note(`two-way coupling: body vX=${sa.bodies[0].linVelX.toExponential(3)} particle vX=${sa.particles[0].vel[0].toExponential(3)} hash=${ha}`);
    } finally {
      await a.scene.destroy(); await b.scene.destroy(); await control.destroy();
    }
  });

  await test("deterministic profile accepts deformables with active vertices", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene({ ...BASE, gravity: [0, 0, 0], maxDeformables: 4,
        particleCapacity: 0, contactOffset: 0.02 });
      s.addDeformable({
        vertices: [
          { pos: [0, 4, 0], vel: [0, 0, 0], invMass: 1, flags: 2 },
          { pos: [1, 4, 0], vel: [0, 0, 0], invMass: 1, flags: 2 },
          { pos: [0, 5, 0], vel: [0, 0, 0], invMass: 1, flags: 2 },
          { pos: [0, 4, 1], vel: [0, 0, 0], invMass: 1, flags: 2 },
        ],
        tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1], restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
        surfaceVertices: [{ pos: [0, 4, 0], vel: [0, 0, 0], invMass: 1, flags: 2 }],
        surfaceTris: [{ indices: [0, 0, 0] }],
        damping: 0.99,
      });
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      await stepN(a, 1);
      await stepN(b, 1);
      const ha = await hashOf(a), hb = await hashOf(b);
      assert(ha === hb, `deformable scenes diverged bitwise: ${ha} != ${hb}`);
      const h = await a.hashState();
      assert(h.femHash !== null, "femHash missing for deformable scene");
      note(`deformable det+coupling path: femHash=${h.femHash} total=${ha}`);
    } finally {
      await a.destroy(); await b.destroy();
    }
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

  // -------------------------------------------------------------------------
  // Expanded M25 coverage: mandatory particle / FEM / coupling / rollback /
  // stress bitwise scenarios. Every assertion below is over real WebGPU WGSL
  // state; identical blueprints are stepped in lockstep and compared bitwise.
  // -------------------------------------------------------------------------

  await test("capability reporting: genuine two-way coupling is advertised where implemented", async () => {
    const mixed = await backend.createPhysicsScene(MIXED_OPTS);
    const bare = await backend.createPhysicsScene(BASE);
    const fast = await backend.createPhysicsScene(FAST_PARTICLE_OPTS);
    try {
      const cm = mixed.getDeterminismCapabilities();
      assert(cm.subsystems.coupling === "DETERMINISTIC_TWO_WAY_FIXED_ORDER_GATHER", `mixed coupling: ${cm.subsystems.coupling}`);
      assert(cm.twoWayCoupling === true, "mixed twoWayCoupling must be true");
      assert(cm.subsystems.m21Particles === "DETERMINISTIC_FIXED_ORDER_GATHER", "m21 classification");
      assert(cm.subsystems.m22Deformables === "DETERMINISTIC_FIXED_ORDER_GATHER", "m22 classification");
      const cb = bare.getDeterminismCapabilities();
      assert(cb.subsystems.coupling === "NO_COUPLABLE_SUBSYSTEM_PRESENT", `bare coupling: ${cb.subsystems.coupling}`);
      assert(cb.twoWayCoupling === false, "bare twoWayCoupling must be false");
      const cf = fast.getDeterminismCapabilities();
      assert(cf.subsystems.coupling === "FAST_PROFILE_NOT_COUPLED", `fast coupling: ${cf.subsystems.coupling}`);
      assert(cf.twoWayCoupling === false, "fast twoWayCoupling must be false");
      note(`coupling capability: mixed=${cm.subsystems.coupling} bare=${cb.subsystems.coupling} fast=${cf.subsystems.coupling}`);
    } finally {
      await mixed.destroy(); await bare.destroy(); await fast.destroy();
    }
  });

  await test("M21 particles: bitwise-identical across frames 1/10/40", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      for (let i = 0; i < 8; i++) {
        s.spawnParticles([{ position: [i * 0.01, 0, 0], velocity: [0.2, 0, 0], invMass: 1, radius: 0.05, phase: 1 }]);
      }
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      for (const frame of [1, 10, 40]) {
        while (a.frame < frame) await a.simulate();
        while (b.frame < frame) await b.simulate();
        const ha = await hashOf(a), hb = await hashOf(b);
        assert(ha === hb, `particle divergence at frame ${frame}: ${ha} != ${hb}`);
        const h = await a.hashState();
        assert(h.particleHash !== null, `particleHash missing at frame ${frame}`);
        note(`M21 frame ${frame}: particleHash=${h.particleHash} total=${ha}`);
      }
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("M21 particles: PBD neighbour solve is non-vacuous (phase-dependent)", async () => {
    const mk = async (phaseB) => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      s.spawnParticles([
        { position: [0, 0, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1, phase: 1 },
        { position: [0.05, 0, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1, phase: phaseB },
      ]);
      return s;
    };
    const interacting = await mk(1), inert = await mk(2);
    try {
      await stepN(interacting, 10);
      await stepN(inert, 10);
      const si = await interacting.getState(), sn = await inert.getState();
      assert(Math.abs(si.particles[0].pos[0]) > 1e-6, "interacting particle did not move (PBD vacuous)");
      assert(Math.abs(sn.particles[0].pos[0]) < 1e-9, "control particle moved without a PBD interaction");
      const hi = (await interacting.hashState()).particleHash, hn = (await inert.hashState()).particleHash;
      assert(hi !== hn, `phase-compatible and phase-incompatible states identical: ${hi}`);
      note(`M21 PBD non-vacuous: interacting x=${si.particles[0].pos[0].toExponential(3)} hash=${hi} vs inert=${hn}`);
    } finally { await interacting.destroy(); await inert.destroy(); }
  });

  await test("M21 particles: interleaved spawn/step sequences are bitwise identical", async () => {
    const a = await backend.createPhysicsScene(PARTICLE_OPTS);
    const b = await backend.createPhysicsScene(PARTICLE_OPTS);
    try {
      for (const s of [a, b]) {
        s.spawnParticles([{ position: [0, 0, 0], velocity: [0.1, 0, 0], invMass: 1, radius: 0.05, phase: 1 }]);
        await s.simulate();
        s.spawnParticles([{ position: [0.02, 0, 0], velocity: [-0.1, 0, 0], invMass: 1, radius: 0.05, phase: 1 }]);
        await stepN(s, 3);
        s.spawnParticles([{ position: [0.01, 0.01, 0], velocity: [0, 0.1, 0], invMass: 1, radius: 0.05, phase: 1 }]);
        await stepN(s, 6);
      }
      const ha = await hashOf(a), hb = await hashOf(b);
      assert(ha === hb, `interleaved particle divergence: ${ha} != ${hb}`);
      note(`interleaved particle scenes equal at frame ${a.frame}: ${ha}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("M21 particles: checkpoint@20 -> 80 resim is bitwise identical", async () => {
    const scene = await backend.createPhysicsScene(PARTICLE_OPTS);
    try {
      for (let i = 0; i < 6; i++) {
        scene.spawnParticles([{ position: [i * 0.01, 0, 0], velocity: [0.1, 0, 0], invMass: 1, radius: 0.05, phase: 1 }]);
      }
      await stepN(scene, 20);
      const cp = await scene.createCheckpoint();
      assert(cp.frame === 20, `checkpoint frame ${cp.frame}`);
      await stepN(scene, 60);
      const hashA = await hashOf(scene);
      assert(scene.frame === 80, `forward frame ${scene.frame}`);
      await scene.restoreCheckpoint(cp);
      await stepN(scene, 60);
      const hashB = await hashOf(scene);
      assert(hashA === hashB, `particle resim mismatch: ${hashA} != ${hashB}`);
      assert((await scene.hashState()).particleHash !== null, "particleHash missing after resim");
      note(`particle checkpoint@20 resim 80: ${hashA} (bitwise equal)`);
    } finally { await scene.destroy(); }
  });

  await test("M21 particles: different initial states produce different particleHash", async () => {
    const mk = async (x) => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      s.spawnParticles([{ position: [x, 0, 0], velocity: [0.1, 0, 0], invMass: 1, radius: 0.1, phase: 1 }]);
      return s;
    };
    const a = await mk(0), b = await mk(0.05);
    try {
      await stepN(a, 5); await stepN(b, 5);
      const ha = (await a.hashState()).particleHash, hb = (await b.hashState()).particleHash;
      assert(ha && hb && ha !== hb, `particleHash did not reflect initial state: ${ha} / ${hb}`);
      note(`distinct particle init hashes: ${ha} != ${hb}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("M22 deformables: bitwise-identical across frames 1/10/30", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(FEM_OPTS);
      s.addDeformable(testDeformable([0, 4, 0], [0.1, 0, 0]));
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      for (const frame of [1, 10, 30]) {
        while (a.frame < frame) await a.simulate();
        while (b.frame < frame) await b.simulate();
        const ha = await hashOf(a), hb = await hashOf(b);
        assert(ha === hb, `FEM divergence at frame ${frame}: ${ha} != ${hb}`);
        const h = await a.hashState();
        assert(h.femHash !== null, `femHash missing at frame ${frame}`);
        note(`M22 frame ${frame}: femHash=${h.femHash} total=${ha}`);
      }
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("M22 deformables: vertex positions evolve from integrated velocity", async () => {
    const s = await backend.createPhysicsScene(FEM_OPTS);
    try {
      s.addDeformable(testDeformable([0, 4, 0], [0.5, 0, 0]));
      const before = (await s.getState()).deformables[0].vertices[0].pos[0];
      await stepN(s, 20);
      const st = await s.getState();
      assert(st.deformables.length >= 1, "deformable missing from state");
      const after = st.deformables[0].vertices[0].pos[0];
      assert(Math.abs(after - before) > 1e-6, `FEM vertex did not move: ${before} -> ${after}`);
      assert((await s.hashState()).femHash !== null, "femHash missing");
      note(`FEM vertex x: ${before.toExponential(3)} -> ${after.toExponential(3)}`);
    } finally { await s.destroy(); }
  });

  await test("M22 deformables: checkpoint resim is bitwise identical", async () => {
    const s = await backend.createPhysicsScene(FEM_OPTS);
    try {
      s.addDeformable(testDeformable([0, 4, 0], [0.2, 0, 0]));
      await stepN(s, 10);
      const cp = await s.createCheckpoint();
      await stepN(s, 20);
      const hashA = await hashOf(s);
      await s.restoreCheckpoint(cp);
      await stepN(s, 20);
      const hashB = await hashOf(s);
      assert(hashA === hashB, `FEM resim mismatch: ${hashA} != ${hashB}`);
      note(`FEM checkpoint@10 resim 30: ${hashA}`);
    } finally { await s.destroy(); }
  });

  await test("M22 deformables: different layouts produce different femHash", async () => {
    const mk = async (center) => {
      const s = await backend.createPhysicsScene(FEM_OPTS);
      s.addDeformable(testDeformable(center, [0.2, 0, 0]));
      return s;
    };
    const a = await mk([0, 4, 0]), b = await mk([0, 7, 0]);
    try {
      await stepN(a, 5); await stepN(b, 5);
      const ha = (await a.hashState()).femHash, hb = (await b.hashState()).femHash;
      assert(ha && hb && ha !== hb, `femHash did not reflect layout: ${ha} / ${hb}`);
      note(`distinct FEM layouts: ${ha} != ${hb}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("rigid<->particle coupling: bitwise over frames 1/5/20 with no-particle control", async () => {
    const mk = async (withParticle) => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      if (withParticle) s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-2, 0, 0], invMass: 1, radius: 0.1 }]);
      return s;
    };
    const a = await mk(true), b = await mk(true), control = await mk(false);
    try {
      for (const frame of [1, 5, 20]) {
        while (a.frame < frame) await a.simulate();
        while (b.frame < frame) await b.simulate();
        while (control.frame < frame) await control.simulate();
        assert(await hashOf(a) === await hashOf(b), `coupled particle divergence at frame ${frame}`);
      }
      const sa = await a.getState(), sc = await control.getState();
      assert(Math.abs(sa.bodies[0].linVelX) > 1e-9, "coupled body did not react to the particle");
      assert(Math.abs(sc.bodies[0].linVelX) < 1e-9, `control body moved without a particle: ${sc.bodies[0].linVelX}`);
      note(`coupled body vX=${sa.bodies[0].linVelX.toExponential(3)} control=${sc.bodies[0].linVelX.toExponential(3)}`);
    } finally { await a.destroy(); await b.destroy(); await control.destroy(); }
  });

  await test("rigid<->particle coupling: tangential friction produces body spin", async () => {
    const mk = async (vel) => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: vel, invMass: 1, radius: 0.1 }]);
      return s;
    };
    const spin = await mk([-1, 2, 0]), noSpin = await mk([-2, 0, 0]), spin2 = await mk([-1, 2, 0]);
    try {
      await stepN(spin, 1); await stepN(noSpin, 1); await stepN(spin2, 1);
      const ss = await spin.getState(), sn = await noSpin.getState();
      assert(Math.abs(ss.bodies[0].angVelZ) > 1e-9, `no tangential torque: angVelZ=${ss.bodies[0].angVelZ}`);
      assert(Math.abs(sn.bodies[0].angVelZ) < 1e-9, `unexpected torque with no tangential velocity: ${sn.bodies[0].angVelZ}`);
      assert(await hashOf(spin) === await hashOf(spin2), "spin scenes diverged bitwise");
      note(`tangential torque: angVelZ=${ss.bodies[0].angVelZ.toExponential(3)} vs no-spin=${sn.bodies[0].angVelZ.toExponential(3)}`);
    } finally { await spin.destroy(); await noSpin.destroy(); await spin2.destroy(); }
  });

  await test("rigid<->deformable coupling: two-way reaction with no-deformable control", async () => {
    const mk = async (withFem) => {
      const s = await backend.createPhysicsScene(MIXED_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      if (withFem) s.addDeformable(testDeformable([0.5, 5, 0], [-1, 0, 0], 0.02));
      return s;
    };
    const a = await mk(true), b = await mk(true), control = await mk(false);
    try {
      await stepN(a, 3); await stepN(b, 3); await stepN(control, 3);
      const sa = await a.getState(), sc = await control.getState();
      assert(Math.abs(sa.bodies[0].linVelX) > 1e-9, "deformable coupling did not move the body");
      assert(Math.abs(sc.bodies[0].linVelX) < 1e-9, "control body moved without a deformable");
      assert(await hashOf(a) === await hashOf(b), "coupled FEM scenes diverged");
      assert((await a.hashState()).femHash !== null, "femHash missing in coupled scene");
      note(`rigid<->deformable: body vX=${sa.bodies[0].linVelX.toExponential(3)}`);
    } finally { await a.destroy(); await b.destroy(); await control.destroy(); }
  });

  await test("coupling: two rigid colliders gather fixed-order and stay bitwise identical", async () => {
    // Two well-separated spheres, each with its own inward-moving particle, so
    // each collider receives an independent coupling reaction and the rigid
    // solver cannot mask it with a sphere/sphere contact between the colliders.
    const mk = async () => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      await s.createBody(dynamicSphere([-3, 5, 0], 1, 1));
      await s.createBody(dynamicSphere([3, 5, 0], 1, 1));
      s.spawnParticles([
        { position: [-2.5, 5, 0], velocity: [-2, 0, 0], invMass: 1, radius: 0.1 },
        { position: [2.5, 5, 0], velocity: [2, 0, 0], invMass: 1, radius: 0.1 },
      ]);
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      await stepN(a, 3); await stepN(b, 3);
      const sa = await a.getState();
      assert(Math.abs(sa.bodies[0].linVelX) > 1e-9 && Math.abs(sa.bodies[1].linVelX) > 1e-9,
        `both colliders should react: vX=[${sa.bodies[0].linVelX}, ${sa.bodies[1].linVelX}]`);
      assert(Math.sign(sa.bodies[0].linVelX) !== Math.sign(sa.bodies[1].linVelX), "reactions should be opposing");
      assert(await hashOf(a) === await hashOf(b), "two-collider coupling diverged");
      note(`two colliders: vX=[${sa.bodies[0].linVelX.toExponential(3)}, ${sa.bodies[1].linVelX.toExponential(3)}]`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("coupling: static sphere is immovable while a particle reacts", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 0));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-1, 0, 0], invMass: 1, radius: 0.1 }]);
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      const initial = (await a.getState()).particles[0].vel[0];
      await stepN(a, 3); await stepN(b, 3);
      const sa = await a.getState();
      assert(Math.abs(sa.bodies[0].linVelX) < 1e-9, `static body gained velocity: ${sa.bodies[0].linVelX}`);
      assert(Math.abs(sa.bodies[0].posX) < 1e-9, `static body translated: ${sa.bodies[0].posX}`);
      assert(Math.abs(sa.particles[0].vel[0] - initial) > 1e-6, "particle did not react to the static sphere");
      assert(await hashOf(a) === await hashOf(b), "static-sphere coupling diverged");
      note(`static sphere: body vX=${sa.bodies[0].linVelX.toExponential(3)} particle vX=${sa.particles[0].vel[0].toExponential(3)}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("M21 stress: >16 neighbours truncated deterministically", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      for (let i = 0; i < 24; i++) {
        s.spawnParticles([{ position: [(i % 6) * 0.01, Math.floor(i / 6) * 0.01, 0],
          velocity: [0.05, 0, 0], invMass: 1, radius: 0.05, phase: 1 }]);
      }
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      await stepN(a, 15); await stepN(b, 15);
      const ha = await hashOf(a), hb = await hashOf(b);
      assert(ha === hb, `dense-neighbour divergence: ${ha} != ${hb}`);
      assert((await a.hashState()).particleHash !== null, "particleHash missing");
      note(`dense-neighbour truncation (24 particles, maxN=16) bitwise equal: ${ha}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("M21 stress: 32 particles over 200 frames remain bitwise identical", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(PARTICLE_OPTS);
      for (let i = 0; i < 32; i++) {
        const x = (i % 8) * 0.02 - 0.07, y = Math.floor(i / 8) * 0.02 - 0.03;
        s.spawnParticles([{ position: [x, y, 0], velocity: [0.02 * (i % 3 - 1), 0, 0],
          invMass: 1, radius: 0.04, phase: 1 }]);
      }
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      await stepN(a, 200); await stepN(b, 200);
      assert(a.frame === 200 && b.frame === 200, "frame count mismatch");
      const ha = await hashOf(a), hb = await hashOf(b);
      assert(ha === hb, `32-particle 200-frame divergence: ${ha} != ${hb}`);
      note(`32-particle 200-frame bitwise equal: ${ha}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("mixed rigid+particle+FEM: bitwise identical over 120 frames", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(MIXED_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-1, 0, 0], invMass: 1, radius: 0.1 }]);
      s.addDeformable(testDeformable([0.5, 6, 0], [-0.5, 0, 0], 0.02));
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      await stepN(a, 120); await stepN(b, 120);
      const ha = await hashOf(a), hb = await hashOf(b);
      assert(ha === hb, `mixed scene diverged: ${ha} != ${hb}`);
      const h = await a.hashState();
      assert(h.particleHash !== null && h.femHash !== null, "particleHash/femHash missing in mixed scene");
      note(`mixed 120-frame: particleHash=${h.particleHash} femHash=${h.femHash} total=${ha}`);
    } finally { await a.destroy(); await b.destroy(); }
  });

  await test("coupled rollback: particle + deformable resim is bitwise identical", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(MIXED_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-1, 0, 0], invMass: 1, radius: 0.1 }]);
      s.addDeformable(testDeformable([0.5, 6, 0], [-0.5, 0, 0], 0.02));
      return s;
    };
    const s = await mk();
    try {
      await stepN(s, 20);
      const cp = await s.createCheckpoint();
      await stepN(s, 40);
      const hashA = await hashOf(s);
      await s.restoreCheckpoint(cp);
      await stepN(s, 40);
      const hashB = await hashOf(s);
      assert(hashA === hashB, `coupled resim mismatch: ${hashA} != ${hashB}`);
      note(`coupled checkpoint@20 resim 60: ${hashA}`);
    } finally { await s.destroy(); }
  });

  await test("coupled bisection: checkpoint resim across frames 20..60 is clean", async () => {
    const s = await backend.createPhysicsScene(MIXED_OPTS);
    try {
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-1, 0, 0], invMass: 1, radius: 0.1 }]);
      s.addDeformable(testDeformable([0.5, 6, 0], [-0.5, 0, 0], 0.02));
      await stepN(s, 20);
      const cp = await s.createCheckpoint();
      const expected = {};
      for (let f = 20; f <= 60; f++) { if (f > 20) await s.simulate(); expected[f] = await hashOf(s); }
      const r = await s.bisectFirstDivergence({ checkpoint: cp, startFrame: 20, endFrame: 60, expectedHashes: expected });
      assert(r.found === false, `coupled bisection found divergence: ${JSON.stringify(r)}`);
      note(`coupled bisection clean across ${r.framesChecked} frames`);
    } finally { await s.destroy(); }
  });

  await test("hashing: particleHash and femHash are present for mixed deterministic scenes", async () => {
    const s = await backend.createPhysicsScene(MIXED_OPTS);
    try {
      s.spawnParticles([{ position: [0, 0, 0], velocity: [0.1, 0, 0], invMass: 1, radius: 0.1, phase: 1 }]);
      s.addDeformable(testDeformable([0, 4, 0], [0.1, 0, 0]));
      await stepN(s, 3);
      const h = await s.hashState();
      const hx = /^[0-9a-f]{8}$/;
      assert(hx.test(h.totalStateHash), `bad totalStateHash: ${h.totalStateHash}`);
      assert(hx.test(h.particleHash), `bad particleHash: ${h.particleHash}`);
      assert(hx.test(h.femHash), `bad femHash: ${h.femHash}`);
      assert(h.rigidHash && h.constraintHash, "rigid/constraint hash missing");
      note(`hashes: total=${h.totalStateHash} rigid=${h.rigidHash} particle=${h.particleHash} fem=${h.femHash}`);
    } finally { await s.destroy(); }
  });

  await test("snapshot + divergence: particle/volume/surface rows are captured and inspectable", async () => {
    const s = await backend.createPhysicsScene(MIXED_OPTS);
    try {
      s.spawnParticles([{ position: [0, 0, 0], velocity: [0.1, 0, 0], invMass: 1, radius: 0.1, phase: 1 }]);
      s.addDeformable(testDeformable([0, 4, 0], [0.1, 0, 0]));
      await stepN(s, 3);
      const snap = await s.captureDeterminismSnapshot();
      assert(snap.hasParticles === true && snap.hasFem === true, "presence flags missing");
      assert(snap.bits.particles.length === 32, `particle rows ${snap.bits.particles.length}`);
      assert(snap.bits.volumes.length >= 4, `volume rows ${snap.bits.volumes.length}`);
      assert(snap.bits.surfaces.length >= 3, `surface rows ${snap.bits.surfaces.length}`);
      assert(snap.bits.particles[0].length === 12, "particle row width");
      assert(snap.bits.volumes[0].length === 9, "vertex row width");
      const clean = s.findFirstDivergence(snap, structuredClone(snap));
      assert(clean.found === false, `clean snapshots diverged: ${JSON.stringify(clean)}`);
      const mutated = structuredClone(snap);
      mutated.bits.particles[0][0] ^= 1;
      const diff = s.findFirstDivergence(snap, mutated);
      assert(diff.found === true && diff.subsystem === "particles", `particle divergence not detected: ${JSON.stringify(diff)}`);
      note(`snapshot rows: particles=${snap.bits.particles.length} volumes=${snap.bits.volumes.length} surfaces=${snap.bits.surfaces.length}; divergence=${diff.subsystem}/${diff.field}`);
    } finally { await s.destroy(); }
  });

  await test("FAST profile: particle/coupling reporting stays non-bitwise", async () => {
    const s = await backend.createPhysicsScene(FAST_PARTICLE_OPTS);
    try {
      s.spawnParticles([{ position: [0, 0, 0], velocity: [0.1, 0, 0], invMass: 1, radius: 0.1, phase: 1 }]);
      await stepN(s, 3);
      const c = s.getDeterminismCapabilities();
      assert(c.tiers.A_sameDeviceBitwise === "FAST_PROFILE_NOT_BITWISE", "FAST Tier A claim");
      assert(c.subsystems.m21Particles === "FAST", "FAST particle subsystem claim");
      assert(c.subsystems.coupling === "FAST_PROFILE_NOT_COUPLED", "FAST coupling claim");
      assert(c.twoWayCoupling === false, "FAST twoWayCoupling must be false");
      assert(Array.isArray(c.unsupportedReasons), "unsupportedReasons must be an array");
      note("FAST particle path advertises no bitwise/coupling guarantee");
    } finally { await s.destroy(); }
  });

  await test("coupled lifecycle: destroy/recreate reproduces identical hashes", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(MIXED_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-1, 0, 0], invMass: 1, radius: 0.1 }]);
      s.addDeformable(testDeformable([0.5, 6, 0], [-0.5, 0, 0], 0.02));
      return s;
    };
    let h1;
    {
      const s = await mk();
      await stepN(s, 20);
      h1 = await hashOf(s);
      await s.destroy();
    }
    const s2 = await mk();
    try {
      await stepN(s2, 20);
      const h2 = await hashOf(s2);
      assert(h1 === h2, `recreate divergence: ${h1} != ${h2}`);
      note(`coupled recreate: ${h1} == ${h2}`);
    } finally { await s2.destroy(); }
  });

  await test("mixed interleave: two scenes stepped interleaved stay bitwise identical", async () => {
    const mk = async () => {
      const s = await backend.createPhysicsScene(MIXED_OPTS);
      s.createBody(dynamicSphere([0, 5, 0], 1, 1));
      s.spawnParticles([{ position: [0.5, 5, 0], velocity: [-1, 0, 0], invMass: 1, radius: 0.1 }]);
      s.addDeformable(testDeformable([0.5, 6, 0], [-0.5, 0, 0], 0.02));
      return s;
    };
    const a = await mk(), b = await mk();
    try {
      for (let f = 0; f < 80; f++) {
        await a.simulate();
        await b.simulate();
        if (f === 9 || f === 39 || f === 79) {
          assert(await hashOf(a) === await hashOf(b), `interleaved mixed divergence at frame ${a.frame}`);
        }
      }
      assert(a.frame === 80 && b.frame === 80, "frame count mismatch");
      note(`interleaved mixed scenes equal at frame ${a.frame}: ${await hashOf(a)}`);
    } finally { await a.destroy(); await b.destroy(); }
  });
}
