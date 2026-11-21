import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m24_rollback_scenarios=1";

// M24 acceptance matrix. Every asserted state transition is produced by real
// WebGPU WGSL compute kernels over production GPU buffers; the CPU-side code
// in this file only builds descriptors, crafts corrupt byte arrays and checks
// telemetry/readback. All scenes share one normalized configuration so their
// configHash values match and portable checkpoint bytes are cross-scene valid.

const DT = 1 / 60;
const HEADER_BYTES = 160;
const MAGIC = 0x4d323443;
const FORMAT_VERSION = 1;
const BACKEND_IDENTIFIER = 0x50574732;

// Header word offsets (u32 unless noted).
const H_MAGIC = 0;
const H_VERSION = 1;
const H_BACKEND = 2;
const H_SECTION_COUNT = 3;
const H_FRAME = 6;
const H_GENERATION = 7;
const H_TIMESTEP = 8;
const H_CONFIG_HASH = 9;
const H_BODY_COUNT = 10;
const H_PARTICLE_COUNT = 11;
const H_DEFORMABLE_COUNT = 12;
const H_JOINT_COUNT = 13;
const H_QUERY_COUNT = 14;
const H_MAX_CONTACTS = 15;
const H_PAYLOAD_SIZE = 16;
const H_CHECKSUM = 17;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected, eps, label) {
  assert(Number.isFinite(actual), `${label}: non-finite ${actual}`);
  assert(Math.abs(actual - expected) <= eps,
    `${label}: ${actual} != ${expected} (error ${Math.abs(actual - expected)}, tol ${eps})`);
}

function vecNear(actual, expected, eps, label) {
  assert(Array.isArray(actual) && actual.length === expected.length, `${label}: wrong vector shape`);
  for (let i = 0; i < expected.length; i++) near(actual[i], expected[i], eps, `${label}[${i}]`);
}

async function expectReject(operation, label, pattern) {
  let error = null;
  try {
    await operation();
  } catch (caught) {
    error = caught;
  }
  assert(error, `${label}: expected rejection, but operation succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
  return error;
}

function expectThrow(operation, label, pattern) {
  let error = null;
  try {
    operation();
  } catch (caught) {
    error = caught;
  }
  assert(error, `${label}: expected throw, but operation succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
  return error;
}

// One identical option object for every scene in the matrix: this keeps the
// FNV-1a configHash stable so checkpoint bytes can be restored cross-scene.
function sceneOptions() {
  return {
    timestep: DT,
    gravity: [0, -2, 0],
    contactMode: "spheres",
    maxBodies: 32,
    maxContacts: 512,
    maxJoints: 16,
    maxRecords: 64,
    contactOffset: 0.02,
    solverIterations: 6,
    biasCoefficient: 0.2,
    bounceThreshold: 1,
    particleCapacity: 32,
    maxNeighborsPerParticle: 16,
    maxParticleConstraints: 64,
    maxPlanes: 8,
    gridDim: [8, 8, 8],
    maxDeformables: 4,
    pairCapacity: 1024,
    hitCapacity: 1024,
    particleDamping: 0.99,
    particleContactDistance: 0.02,
    cellSize: 0.1,
  };
}

async function makeScene(backend) {
  const scene = await backend.createPhysicsScene(sceneOptions());
  assert(scene && scene.__m24Scene === true, "createPhysicsScene did not return an M24 scene");
  return scene;
}

async function seedBodies(scene, count = 2, options = {}) {
  const handles = [];
  for (let i = 0; i < count; i++) {
    handles.push(await scene.createBody({
      mass: options.mass ?? 1,
      position: [i * 4 - (count - 1) * 2, options.y ?? 5, 0],
      shape: { type: "sphere", radius: options.radius ?? 0.5 },
      restitution: options.restitution ?? 0,
      staticFriction: 0.4,
      dynamicFriction: 0.3,
    }));
  }
  return handles;
}

async function step(scene, n) {
  for (let i = 0; i < n; i++) await scene.simulate();
}

function headerView(bytes) {
  assert(bytes instanceof ArrayBuffer, "checkpoint bytes must be an ArrayBuffer");
  return { u32: new Uint32Array(bytes), f32: new Float32Array(bytes),
    f64: new Float64Array(bytes), bytes: new Uint8Array(bytes), view: new DataView(bytes) };
}

function crafted(scene, bytes, frame = 0) {
  return { __m24Checkpoint: true, bytes, frame, time: 0, released: false, owner: scene };
}

function cloneBytes(cp) {
  return cp.bytes.slice(0);
}

function maxBodyDelta(a, b) {
  assert(Array.isArray(a.bodies) && a.bodies.length > 0, "maxBodyDelta: left state has no bodies");
  assert(Array.isArray(b.bodies) && b.bodies.length > 0, "maxBodyDelta: right state has no bodies");
  assert(a.bodies.length === b.bodies.length,
    `maxBodyDelta: body count mismatch (${a.bodies.length} vs ${b.bodies.length})`);
  let max = 0;
  for (let i = 0; i < a.bodies.length; i++) {
    for (const key of ["posX", "posY", "posZ", "linVelX", "linVelY", "linVelZ"]) {
      max = Math.max(max, Math.abs((a.bodies[i][key] ?? 0) - (b.bodies[i][key] ?? 0)));
    }
  }
  return max;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// 1. Capability advertisement.
// ---------------------------------------------------------------------------
async function capabilities(backend, note) {
  assert(backend.backend === "webgpu" && backend.available === true, "backend is not an available WebGPU backend");
  assert(backend.supportsWebgpuRollback === true, "supportsWebgpuRollback missing");
  for (const flag of ["checkpoint-rollback", "versioned-binary-checkpoints", "gpu-state-snapshot-restore"]) {
    assert(backend.physicsFeatures.includes(flag), `physicsFeatures missing ${flag}`);
  }
  assert(Number.isFinite(backend.limits?.maxStorageBufferBindingSize), "limits not populated");
  note(`Capabilities: ${backend.device.vendor}/${backend.device.architecture}; rollback=${backend.supportsWebgpuRollback}`);
}

// ---------------------------------------------------------------------------
// 2. Fixed timestep enforcement.
// ---------------------------------------------------------------------------
async function fixedTimestep(backend) {
  const scene = await makeScene(backend);
  try {
    assert(scene.timestep === DT, `timestep is ${scene.timestep}, expected ${DT}`);
    const r = await scene.simulate(DT);
    assert(r.frame === 1, "simulate() did not advance exactly one frame");
    near(scene.time, DT, 1e-9, "scene.time after one step");
    await expectReject(() => scene.simulate(DT * 2), "changed dt", /fixed at|refusing/i);
    await expectReject(() => scene.simulate(0), "zero dt", /fixed at|refusing/i);
    await expectReject(() => scene.simulate(Number.POSITIVE_INFINITY), "infinite dt", /fixed at|refusing/i);
    assert(scene.frame === 1, "rejected dt calls must not advance the frame");
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 3. Versioned binary header + CRC32 + section bounds.
// ---------------------------------------------------------------------------
async function binaryFormat(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 2);
    await step(scene, 3);
    const cp = await scene.createCheckpoint();
    const h = headerView(cp.bytes);
    assert(h.bytes.byteLength > HEADER_BYTES, "checkpoint has no payload");
    assert(h.u32[H_MAGIC] === MAGIC, `bad magic 0x${h.u32[H_MAGIC].toString(16)}`);
    assert(h.u32[H_VERSION] === FORMAT_VERSION, `bad version ${h.u32[H_VERSION]}`);
    assert(h.u32[H_BACKEND] === BACKEND_IDENTIFIER, `bad backend 0x${h.u32[H_BACKEND].toString(16)}`);
    assert(h.u32[H_SECTION_COUNT] >= 1 && h.u32[H_SECTION_COUNT] <= 8, "invalid sectionCount");
    near(h.f64[2], scene.time, 1e-9, "header time");
    assert(h.u32[H_FRAME] === scene.frame, "header frame mismatch");
    assert(h.u32[H_GENERATION] === scene.sceneGeneration, "header generation mismatch");
    near(h.f32[H_TIMESTEP], DT, 1e-9, "header timestep");
    assert(h.u32[H_CONFIG_HASH] === scene.configHash, "header configHash mismatch");
    assert(h.u32[H_BODY_COUNT] === 2, "bodyCount mismatch");
    assert(h.u32[H_PAYLOAD_SIZE] === h.bytes.byteLength - HEADER_BYTES, "payloadSize mismatch");
    const computed = crc32(h.bytes.subarray(HEADER_BYTES));
    assert(computed === h.u32[H_CHECKSUM], `CRC32 mismatch: ${computed.toString(16)} != ${h.u32[H_CHECKSUM].toString(16)}`);
    // Section table: 8 (offset,size) pairs starting at byte 72. No raw pointers:
    // every offset must lie inside the snapshot itself.
    for (let i = 0; i < 8; i++) {
      const off = h.u32[18 + i * 2];
      const size = h.u32[19 + i * 2];
      if (off === 0 && size === 0) continue;
      assert(off >= HEADER_BYTES && off <= h.bytes.byteLength, `section ${i} offset outside snapshot`);
      assert(off + size <= h.bytes.byteLength, `section ${i} overruns snapshot`);
    }
    for (let w = 34; w < 40; w++) assert(h.u32[w] === 0, `reserved header word ${w} is non-zero`);
    note(`Binary: ${h.bytes.byteLength} B, ${h.u32[H_SECTION_COUNT]} sections, CRC32=0x${computed.toString(16)}, payload=${h.u32[H_PAYLOAD_SIZE]} B`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 4. Rigid-body gravity is computed on the GPU.
// ---------------------------------------------------------------------------
async function rigidBodyGravity(backend) {
  const scene = await makeScene(backend);
  try {
    const [handle] = await seedBodies(scene, 1, { y: 6 });
    const before = (await scene.getState()).bodies[0];
    near(before.linVelY, 0, 1e-6, "initial linVelY");
    await step(scene, 6);
    const after = (await scene.getState()).bodies[0];
    // gravity -2, 6 steps at 1/60 s: semi-implicit displacement ~= 0.0117.
    assert(after.posY < before.posY - 0.005, `body did not fall: ${before.posY} -> ${after.posY}`);
    near(after.linVelY, -2 * DT * 6, 0.02, "linVelY after 6 gravity steps");
    assert(after.invMass > 0, "dynamic body lost inverse mass");
    await scene.destroyBody(handle);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 5. Checkpoint telemetry and CPU-visible state.
// ---------------------------------------------------------------------------
async function checkpointTelemetry(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 3);
    const info = await scene.createCheckpoint();
    assert(info.frame === scene.frame && info.time === scene.time, "checkpoint frame/time mismatch");
    assert(info.released === false && info.owner === scene, "checkpoint handle invalid");
    const stats = scene.getCheckpointStats();
    assert(stats.captures === 1, `captures ${stats.captures}`);
    assert(stats.bytesCaptured >= info.bytes.byteLength, "bytesCaptured undercounted");
    assert(stats.peakMemoryBytes >= info.bytes.byteLength, "peakMemoryBytes undercounted");
    assert(Number.isFinite(stats.captureMs) && stats.captureMs >= 0, "captureMs invalid");
    const state = await scene.getState();
    assert(state.bodies.length === 3, "getState body count mismatch");
    for (const b of state.bodies) assert(Number.isFinite(b.posY) && Number.isFinite(b.linVelY), "non-finite body state");
    note(`Telemetry: captures=${stats.captures}, bytes=${stats.bytesCaptured}, captureMs=${stats.captureMs.toFixed(3)}`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 6. Frame-accurate restore (frame, time, generation, body bytes).
// ---------------------------------------------------------------------------
async function frameAccurateRestore(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 2);
    await step(scene, 5);
    const cp = await scene.createCheckpoint();
    const captured = await scene.getState();
    const oldGen = scene.sceneGeneration;
    await step(scene, 7);
    assert(scene.frame === 12, `expected frame 12, got ${scene.frame}`);
    const result = await scene.restoreCheckpoint(cp);
    assert(result.restored === true, "restore did not report restored");
    assert(result.frame === 5, `restored frame ${result.frame}, expected 5`);
    near(result.time, 5 * DT, 1e-6, "restored time");
    assert(result.sceneGeneration === oldGen + 1, "sceneGeneration did not advance on restore");
    const restored = await scene.getState();
    assert(maxBodyDelta(captured, restored) === 0, "restored body state differs from captured bytes");
    note(`Frame-accurate restore: frame 12 -> ${result.frame}, generation ${oldGen} -> ${result.sceneGeneration}, Δ=${maxBodyDelta(captured, restored)}`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 7. Sleep / wake state round-trips through checkpoint bytes.
// ---------------------------------------------------------------------------
async function sleepWakeRoundTrip(backend) {
  const scene = await makeScene(backend);
  try {
    const [handle] = await seedBodies(scene, 1);
    await step(scene, 4);
    scene.sleepBody(handle);
    const slept = (await scene.getState()).bodies[0];
    near(slept.linVelY, 0, 1e-6, "sleeping linVelY");
    near(slept.invMass, 0, 1e-6, "sleeping invMass");
    const cp = await scene.createCheckpoint();
    scene.wakeBody(handle);
    const awake = (await scene.getState()).bodies[0];
    assert(awake.invMass > 0, "wakeBody did not restore invMass");
    await scene.restoreCheckpoint(cp);
    const restored = (await scene.getState()).bodies[0];
    near(restored.invMass, 0, 1e-6, "restored sleeping invMass");
    near(restored.linVelY, 0, 1e-6, "restored sleeping linVelY");
    scene.wakeBody(handle);
    assert((await scene.getState()).bodies[0].invMass > 0, "wake after restore failed");
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 8. Kinematic flag round-trips through checkpoint bytes.
// ---------------------------------------------------------------------------
async function kinematicRoundTrip(backend) {
  const scene = await makeScene(backend);
  try {
    const [handle] = await seedBodies(scene, 1);
    const before = (await scene.getState()).bodies[0].flags;
    scene.setKinematic(handle, true);
    const kinematic = (await scene.getState()).bodies[0];
    assert(kinematic.flags !== before, "setKinematic did not change GPU flags");
    assert((kinematic.flags & 2) !== 0, "kinematic bit not set");
    const cp = await scene.createCheckpoint();
    await step(scene, 3);
    scene.setKinematic(handle, false);
    await scene.restoreCheckpoint(cp);
    const restored = (await scene.getState()).bodies[0];
    assert((restored.flags & 2) !== 0, "kinematic bit lost across restore");
    scene.setKinematic(handle, false);
    assert(((await scene.getState()).bodies[0].flags & 2) === 0, "clearing kinematic failed");
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 9. Destroy-and-recreate actor lifecycle across restore.
// ---------------------------------------------------------------------------
async function lifecycleAcrossRestore(backend) {
  const scene = await makeScene(backend);
  try {
    const a = await scene.createBody({ mass: 1, position: [-4, 5, 0], shape: { type: "sphere", radius: 0.4 } });
    const b = await scene.createBody({ mass: 1, position: [0, 5, 0], shape: { type: "sphere", radius: 0.4 } });
    const c = await scene.createBody({ mass: 1, position: [4, 5, 0], shape: { type: "sphere", radius: 0.4 } });
    await step(scene, 2);
    const cp = await scene.createCheckpoint();
    const captured = await scene.getState();
    await scene.destroyBody(b);
    const d = await scene.createBody({ mass: 1, position: [8, 5, 0], shape: { type: "sphere", radius: 0.4 } });
    assert((await scene.getState()).bodies.length === 3, "destroy/create bookkeeping wrong");
    await expectReject(() => scene.destroyBody(b), "stale body handle", /stale|foreign/i);
    await scene.restoreCheckpoint(cp);
    const restored = await scene.getState();
    assert(restored.bodies.length === 3, "restore did not recreate destroyed body");
    assert(maxBodyDelta(captured, restored) === 0, "lifecycle restore body bytes differ");
    await expectReject(() => scene.destroyBody(d), "handle from discarded branch", /stale|foreign/i);
    await scene.destroyBody(a);
    await scene.destroyBody(c);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 10. Joints are restored and remain solvable.
// ---------------------------------------------------------------------------
async function jointsAcrossRestore(backend) {
  const scene = await makeScene(backend);
  try {
    const a = await scene.createBody({ mass: 1, position: [-1, 4, 0], shape: { type: "sphere", radius: 0.4 } });
    const b = await scene.createBody({ mass: 1, position: [1, 4, 0], shape: { type: "sphere", radius: 0.4 } });
    const joint = scene.createJoint({ bodyA: a, bodyB: b, restLength: 2, beta: 0.2 });
    await step(scene, 4);
    assert((await scene.getState()).joints === 1, "joint count before capture");
    const cp = await scene.createCheckpoint();
    const captured = await scene.getState();
    scene.destroyJoint(joint);
    assert((await scene.getState()).joints === 0, "destroyJoint failed");
    await scene.restoreCheckpoint(cp);
    const restored = await scene.getState();
    assert(restored.joints === 1, "joint not restored");
    assert(maxBodyDelta(captured, restored) === 0, "joint restore body bytes differ");
    await step(scene, 4);
    assert(Number.isFinite((await scene.getState()).bodies[0].posY), "post-joint-restore simulation invalid");
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 11. Particles: spawn, despawn and restore.
// ---------------------------------------------------------------------------
async function particlesAcrossRestore(backend) {
  const scene = await makeScene(backend);
  try {
    const handles = scene.spawnParticles([
      { position: [-2, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 },
      { position: [0, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 },
      { position: [2, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 },
    ]);
    assert(handles.length === 3, "spawnParticles did not return 3 handles");
    await step(scene, 4);
    const cp = await scene.createCheckpoint();
    const captured = await scene.getState();
    const activeBefore = headerView(cp.bytes).u32[H_PARTICLE_COUNT];
    assert(activeBefore === 3, `checkpoint active particle count ${activeBefore}, expected 3`);
    // getState() exposes every capacity slot; only the first activeBefore are live.
    assert(captured.particles.length >= activeBefore, "captured particle slots missing");
    scene.despawnParticles(handles.slice(1));
    const afterDespawn = await scene.createCheckpoint();
    assert(headerView(afterDespawn.bytes).u32[H_PARTICLE_COUNT] === 1, "despawnParticles failed");
    const restoreResult = await scene.restoreCheckpoint(cp);
    assert(restoreResult.particleCount === 3, "particles not restored");
    const restored = await scene.getState();
    assert(restored.particles.length >= 3, "restored particle slots missing");
    for (let i = 0; i < 3; i++) {
      vecNear(restored.particles[i].pos, captured.particles[i].pos, 1e-5, `particle ${i} pos`);
    }
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 12. FEM deformables: add, remove and restore.
// ---------------------------------------------------------------------------
async function deformablesAcrossRestore(backend, note) {
  const scene = await makeScene(backend);
  try {
    const handle = scene.addDeformable({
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
    await step(scene, 3);
    assert((await scene.getState()).deformables.length === 1, "deformable count before capture");
    const cp = await scene.createCheckpoint();
    const captured = await scene.getState();
    scene.removeDeformable(handle);
    assert((await scene.getState()).deformables.length === 0, "removeDeformable failed");
    await scene.restoreCheckpoint(cp);
    const restored = await scene.getState();
    assert(restored.deformables.length === 1, "deformable not restored");
    assert(restored.deformables[0].vertices.length === 4, "deformable vertices not restored");
    for (let i = 0; i < 4; i++) {
      vecNear(restored.deformables[0].vertices[i].pos, captured.deformables[0].vertices[i].pos, 1e-4, `vertex ${i}`);
    }
    note(`Deformable restored: 4 vertices, Δpos=${Math.max(...restored.deformables[0].vertices.map((v, i) => Math.abs(v.pos[1] - captured.deformables[0].vertices[i].pos[1])))}`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 13. Query shapes survive restore and produce real GPU raycast hits.
// ---------------------------------------------------------------------------
async function queryShapesAcrossRestore(backend) {
  const scene = await makeScene(backend);
  try {
    const body = await scene.createBody({ mass: 0, position: [0, 2, 0], shape: { type: "sphere", radius: 1 } });
    const shape = scene.attachQueryShape({ body, type: "sphere", radius: 1, queryFilter: [1, 1, 1, 1] });
    await step(scene, 1);
    const hitBefore = await scene.raycast({ origin: [-4, 2, 0], direction: [1, 0, 0], maxDistance: 10 });
    assert(hitBefore?.hits?.length > 0, "raycast before capture did not hit the query shape");
    const cp = await scene.createCheckpoint();
    scene.removeQueryShape(shape);
    assert((await scene.getState()).queryShapes === 0, "removeQueryShape failed");
    await scene.restoreCheckpoint(cp);
    assert((await scene.getState()).queryShapes === 1, "query shape not restored");
    const hitAfter = await scene.raycast({ origin: [-4, 2, 0], direction: [1, 0, 0], maxDistance: 10 });
    assert(hitAfter?.hits?.length > 0, "raycast after restore did not hit the query shape");
    near(hitAfter.hits[0].distance, 3, 0.2, "restored raycast distance");
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 14. Branch / fork: independent scenes restored from identical bytes.
// ---------------------------------------------------------------------------
async function branchAndFork(backend, note) {
  const source = await makeScene(backend);
  let forkScene = null;
  try {
    await seedBodies(source, 3);
    await step(source, 8);
    const cp = await source.createCheckpoint();
    const fork = source.forkCheckpoint(cp);
    assert(fork.bytes instanceof ArrayBuffer, "fork bytes missing");
    assert(fork.configHash === source.configHash, "fork configHash mismatch");
    assert(fork.frame === 8, "fork frame mismatch");
    assert(fork.byteLength === cp.bytes.byteLength, "fork length mismatch");
    assert(fork.bytes !== cp.bytes, "fork bytes alias the source checkpoint");
    assert(new Uint8Array(fork.bytes).every((b, i) => b === new Uint8Array(cp.bytes)[i]),
      "fork bytes do not match the source checkpoint");
    // Fork bytes are independent: overwriting the source checkpoint bytes must
    // not corrupt the branch. Because fork.bytes is a distinct ArrayBuffer, the
    // branch restore below still uses the original bytes even if the source is
    // mutated after this point.
    new Uint8Array(cp.bytes)[HEADER_BYTES] ^= 0xff;

    forkScene = await makeScene(backend);
    const forkHandle = { ...fork, __m24Checkpoint: true, released: false, owner: forkScene };
    const restored = await forkScene.restoreCheckpoint(forkHandle);
    assert(restored.frame === 8, "fork restore frame mismatch");
    await step(source, 10);
    await step(forkScene, 10);
    const a = await source.getState();
    const b = await forkScene.getState();
    const delta = maxBodyDelta(a, b);
    assert(delta <= 0.02, `branch divergence too large: ${delta}`);
    note(`Branch: two scenes from fork bytes, 10 independent steps, Δ=${delta.toFixed(6)}`);
  } finally {
    await forkScene?.destroy();
    await source.destroy();
  }
}

// ---------------------------------------------------------------------------
// 15. Cross-scene restore rejects a checkpoint whose owner is another scene.
// ---------------------------------------------------------------------------
async function foreignHandleRejection(backend) {
  const a = await makeScene(backend);
  let b = null;
  try {
    await seedBodies(a, 1);
    const cp = await a.createCheckpoint();
    b = await makeScene(backend);
    await expectReject(() => b.restoreCheckpoint(cp), "foreign handle restore", /foreign|released|not created/i);
    await expectReject(() => b.forkCheckpoint(cp), "foreign handle fork", /foreign|released|not created/i);
    await expectReject(() => b.releaseCheckpoint(cp), "foreign handle release", /foreign|released|not created/i);
    // A second scene with a different config must also reject the raw bytes.
    const wrong = await backend.createPhysicsScene({ ...sceneOptions(), maxBodies: 64 });
    try {
      const forged = { ...cp, owner: wrong };
      await expectReject(() => wrong.restoreCheckpoint(forged), "configHash mismatch cross-scene", /configHash|incompatible/i);
    } finally {
      await wrong.destroy();
    }
  } finally {
    await b?.destroy();
    await a.destroy();
  }
}

// ---------------------------------------------------------------------------
// 16. rollbackToFrame selects the nearest checkpoint and replays steps.
// ---------------------------------------------------------------------------
async function rollbackToFrame(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 2);
    const cps = [];
    for (let i = 0; i < 4; i++) {
      await step(scene, 5);
      cps.push(await scene.createCheckpoint());
    }
    assert(scene.frame === 20, `expected frame 20, got ${scene.frame}`);
    const result = await scene.rollbackToFrame(12);
    assert(result.checkpointFrame === 10, `wrong checkpoint frame ${result.checkpointFrame}`);
    assert(result.targetFrame === 12 && result.steps === 2, `wrong replay steps ${result.steps}`);
    assert(scene.frame === 12, `rollbackToFrame ended at frame ${scene.frame}`);
    near(scene.time, 12 * DT, 1e-6, "rollback time");
    for (const cp of cps) scene.releaseCheckpoint(cp);
    note(`rollbackToFrame(12): checkpoint@${result.checkpointFrame} + ${result.steps} replayed steps`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 17. Ring buffer eviction + memory budget.
// ---------------------------------------------------------------------------
async function ringBufferAndBudget(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 1);
    const one = await scene.createCheckpoint();
    scene.setCheckpointMemoryBudget(one.bytes.byteLength * 2 + 16);
    const saved = [];
    for (let i = 0; i < 6; i++) {
      await step(scene, 2);
      saved.push(await scene.createCheckpoint());
    }
    const stats = scene.getCheckpointStats();
    assert(stats.ring.count <= 3, `ring count ${stats.ring.count} exceeds budget-derived bound`);
    assert(stats.ringEvictions > 0, "ring buffer did not evict any checkpoint");
    assert(stats.ring.budget === one.bytes.byteLength * 2 + 16, "memory budget not reported");
    assert(stats.bytesInUse <= stats.ring.budget, "ring bytes exceed budget");
    const nearest = scene.ringBuffer.findNearestCheckpoint(scene.frame + 50);
    assert(nearest && nearest.frame <= scene.frame, "ring nearest lookup failed");
    scene.setCheckpointMemoryBudget(0);
    assert(scene.getCheckpointStats().ring.count === 0, "zero budget did not clear ring");
    assert(scene.ringBuffer.findNearestCheckpoint(scene.frame) === null, "empty ring returned a checkpoint");
    note(`Ring: evictions=${stats.ringEvictions}, peak=${stats.peakMemoryBytes} B, budget enforced`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 18. Released handles are rejected; chain is not poisoned.
// ---------------------------------------------------------------------------
async function releasedHandleRejection(backend) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 1);
    const cp = await scene.createCheckpoint();
    const frame = scene.frame;
    const r = scene.releaseCheckpoint(cp);
    assert(r.released === true, "releaseCheckpoint result invalid");
    await expectReject(() => scene.restoreCheckpoint(cp), "released restore", /released/i);
    await expectReject(() => scene.forkCheckpoint(cp), "released fork", /released/i);
    const again = await scene.createCheckpoint();
    assert(again.frame === scene.frame && scene.frame === frame, "post-rejection scene advanced unexpectedly");
    await scene.restoreCheckpoint(again);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 19. Corrupt payload (CRC32) is rejected atomically.
// ---------------------------------------------------------------------------
async function corruptPayloadRejection(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 2);
    await step(scene, 3);
    const cp = await scene.createCheckpoint();
    const frameBefore = scene.frame;
    const stateBefore = await scene.getState();
    const bad = cloneBytes(cp);
    new Uint8Array(bad)[HEADER_BYTES + 4] ^= 0x5a;
    await expectReject(() => scene.restoreCheckpoint(crafted(scene, bad)), "CRC32 rejection", /checksum|corrupt/i);
    assert(scene.frame === frameBefore, "rejected restore advanced the frame");
    const stateAfter = await scene.getState();
    assert(maxBodyDelta(stateBefore, stateAfter) === 0, "rejected restore mutated GPU state");
    const stats = scene.getCheckpointStats();
    assert(stats.invalidRejections >= 1, "invalidRejections not recorded");
    // Scene remains usable (single-flight chain was not poisoned).
    await step(scene, 2);
    assert(scene.frame === frameBefore + 2, "scene unusable after rejected restore");
    note(`Corrupt payload rejected; state unchanged at frame ${frameBefore}; invalidRejections=${stats.invalidRejections}`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 20. Structural corruption (magic/version/backend/truncation) rejected.
// ---------------------------------------------------------------------------
async function structuralCorruptionRejection(backend) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 1);
    const cp = await scene.createCheckpoint();
    const mutate = (word, value) => { const b = cloneBytes(cp); new DataView(b).setUint32(word * 4, value, true); return b; };
    const cases = [
      [mutate(0, 0xdeadbeef), /bad magic/i],
      [mutate(1, 99), /formatVersion|unsupported/i],
      [mutate(2, 0x12345678), /backendIdentifier/i],
      [mutate(3, 99), /sectionCount/i],
      [mutate(9, (scene.configHash ^ 0x1) >>> 0), /configHash/i],
      [cp.bytes.slice(0, HEADER_BYTES - 8), /header|truncated/i],
      [cp.bytes.slice(0, cp.bytes.byteLength - 8), /payloadSize|truncated|checksum/i],
    ];
    for (const [bytes, pattern] of cases) {
      await expectReject(() => scene.restoreCheckpoint(crafted(scene, bytes)), "structural corruption", pattern);
    }
    await step(scene, 1);
    assert(scene.frame >= 1, "scene unusable after structural rejection storm");
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 21. configHash / timestep compatibility gate on fork + restore.
// ---------------------------------------------------------------------------
async function compatibilityGate(backend) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 1);
    const cp = await scene.createCheckpoint();
    const h = headerView(cp.bytes);
    assert(h.u32[H_CONFIG_HASH] === (scene.configHash >>> 0), "checkpoint configHash header mismatch");
    const badConfig = cloneBytes(cp);
    new DataView(badConfig).setUint32(H_TIMESTEP * 4, 0x3dcccccd, true); // 0.1f
    await expectReject(() => scene.restoreCheckpoint(crafted(scene, badConfig)), "timestep mismatch", /timestep/i);
    const badHash = cloneBytes(cp);
    new DataView(badHash).setUint32(H_CONFIG_HASH * 4, (scene.configHash ^ 0x55) >>> 0, true);
    await expectReject(() => scene.restoreCheckpoint(crafted(scene, badHash)), "configHash mismatch", /configHash/i);
    await expectReject(() => scene.forkCheckpoint(crafted(scene, badHash)), "fork configHash mismatch", /configHash/i);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 22. Inputs are separate from checkpoint state and validated atomically.
// ---------------------------------------------------------------------------
async function inputsSeparation(backend, note) {
  const scene = await makeScene(backend);
  try {
    const [handle] = await seedBodies(scene, 1);
    await step(scene, 3);
    const cp = await scene.createCheckpoint();
    const before = (await scene.getState()).bodies[0];
    await scene.simulate(DT, [{ body: handle, impulse: [0, 5, 0], angularImpulse: [0, 0, 0] }]);
    const pushed = (await scene.getState()).bodies[0];
    assert(pushed.linVelY > before.linVelY + 1, "impulse input was not applied on GPU");
    await scene.restoreCheckpoint(cp);
    const restored = (await scene.getState()).bodies[0];
    near(restored.linVelY, before.linVelY, 1e-5, "restored velocity excludes later input");
    await expectReject(() => scene.simulate(DT, [{ body: { id: 999999, generation: 1 }, impulse: [1, 0, 0] }]),
      "stale input body", /stale|unknown/i);
    await expectReject(() => scene.simulate(DT, [{ body: handle, impulse: [0, Number.NaN, 0] }]),
      "non-finite input", /finite/i);
    await step(scene, 1);
    note(`Inputs separated: impulse Δv=${(pushed.linVelY - before.linVelY).toFixed(4)}, restore removed it`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 23. Single-flight: concurrent steps do not interleave or lose frames.
// ---------------------------------------------------------------------------
async function singleFlight(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 2);
    const start = scene.frame;
    await Promise.all(Array.from({ length: 8 }, () => scene.simulate()));
    assert(scene.frame === start + 8, `single-flight frame ${scene.frame}, expected ${start + 8}`);
    near(scene.time, scene.frame * DT, 1e-6, "single-flight time");
    const state = await scene.getState();
    for (const b of state.bodies) assert(Number.isFinite(b.posY), "non-finite body after concurrent steps");
    note(`Single-flight: 8 concurrent simulate() calls produced exactly 8 frames`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 24. Forward simulation vs resimulate from a checkpoint (short horizon).
// ---------------------------------------------------------------------------
async function forwardVsResim(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 3);
    const cp = await scene.createCheckpoint();
    await step(scene, 60);
    const forward = await scene.getState();
    await scene.restoreCheckpoint(cp);
    await step(scene, 60);
    const resim = await scene.getState();
    const delta = maxBodyDelta(forward, resim);
    assert(delta <= 0.02, `60-step resim deviation ${delta} exceeds tolerance`);
    note(`Determinism (measured, 60 steps): max |Δ|=${delta.toExponential(3)} (no bitwise claim)`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 25. Long-horizon 240-step resim.
// ---------------------------------------------------------------------------
async function longHorizon240(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 2);
    const cp = await scene.createCheckpoint();
    await step(scene, 240);
    const forward = await scene.getState();
    const forwardFrame = scene.frame;
    await scene.restoreCheckpoint(cp);
    await step(scene, 240);
    const resim = await scene.getState();
    const delta = maxBodyDelta(forward, resim);
    assert(scene.frame === forwardFrame, "long-horizon resim frame mismatch");
    assert(delta <= 0.05, `240-step resim deviation ${delta} exceeds tolerance`);
    note(`Long horizon 240: frames=${scene.frame}, max |Δ|=${delta.toExponential(3)}`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 26. Long-horizon 600-step branch resim (stress).
// ---------------------------------------------------------------------------
async function longHorizon600(backend, note) {
  const source = await makeScene(backend);
  let branch = null;
  try {
    await seedBodies(source, 1, { y: 30 });
    const cp = await source.createCheckpoint();
    const fork = source.forkCheckpoint(cp);
    branch = await makeScene(backend);
    await branch.restoreCheckpoint({ ...fork, __m24Checkpoint: true, released: false, owner: branch });
    await step(source, 600);
    await step(branch, 600);
    const a = await source.getState();
    const b = await branch.getState();
    const delta = maxBodyDelta(a, b);
    assert(delta <= 0.05, `600-step branch deviation ${delta} exceeds tolerance`);
    note(`Long horizon 600: branch frames=${a.frame}/${b.frame}, max |Δ|=${delta.toExponential(3)}`);
  } finally {
    await branch?.destroy();
    await source.destroy();
  }
}

// ---------------------------------------------------------------------------
// 27. Stats/benchmarks are consistent and finite.
// ---------------------------------------------------------------------------
async function benchmarks(backend, note) {
  const scene = await makeScene(backend);
  try {
    await seedBodies(scene, 4);
    const before = scene.getCheckpointStats();
    const cps = [];
    for (let i = 0; i < 4; i++) {
      await step(scene, 3);
      cps.push(await scene.createCheckpoint());
    }
    for (const cp of cps) await scene.restoreCheckpoint(cp);
    const after = scene.getCheckpointStats();
    assert(after.captures === before.captures + 4, "capture counter mismatch");
    assert(after.restores === before.restores + 4, "restore counter mismatch");
    assert(after.bytesRestored >= after.bytesCaptured - cps[0].bytes.byteLength, "bytesRestored undercounted");
    for (const key of ["captureMs", "restoreMs", "copyMs", "peakMemoryBytes"]) {
      assert(Number.isFinite(after[key]) && after[key] >= 0, `${key} is invalid`);
    }
    note(`Benchmark: 4 captures / 4 restores, captureMs=${after.captureMs.toFixed(3)}, restoreMs=${after.restoreMs.toFixed(3)}, peak=${after.peakMemoryBytes} B`);
  } finally {
    await scene.destroy();
  }
}

// ---------------------------------------------------------------------------
// 28. Scene destruction is idempotent and rejects later work.
// ---------------------------------------------------------------------------
async function sceneLifecycle(backend) {
  const scene = await makeScene(backend);
  await seedBodies(scene, 1);
  const cp = await scene.createCheckpoint();
  const first = await scene.destroy();
  assert(first.destroyed === true, "destroy result invalid");
  const second = await scene.destroy();
  assert(second.destroyed === true, "destroy not idempotent");
  assert(scene.alive === false, "scene alive flag not cleared");
  await expectReject(() => scene.simulate(), "simulate on destroyed scene", /destroy|lost|dead/i);
  await expectReject(() => scene.createCheckpoint(), "checkpoint on destroyed scene", /destroy|lost|dead/i);
  await expectReject(() => scene.restoreCheckpoint(cp), "restore on destroyed scene", /destroy|lost|dead/i);
  const fresh = await makeScene(backend);
  assert(fresh.alive === true, "new scene after destroy is not alive");
  await fresh.destroy();
}

// ---------------------------------------------------------------------------
// 29. Device loss (LAST, on a second backend so nothing else is poisoned).
// ---------------------------------------------------------------------------
async function deviceLoss(note) {
  const second = await requestWebGPUBackend({ powerPreference: "high-performance" });
  assert(second.available === true, "device-loss backend unavailable");
  try {
    const scene = await second.createPhysicsScene(sceneOptions());
    await seedBodies(scene, 1);
    const cp = await scene.createCheckpoint();
    const lostPromise = second.gpuDevice.lost;
    second.gpuDevice.destroy();
    const info = await lostPromise;
    await expectReject(() => scene.simulate(), "post-loss simulate", /lost|unavailable/i);
    await expectReject(() => scene.restoreCheckpoint(cp), "post-loss restore", /lost|unavailable/i);
    await expectReject(() => second.createPhysicsScene(sceneOptions()), "post-loss scene creation", /lost/i);
    note(`Device loss: reason=${info.reason}; post-loss simulate/restore/scene creation rejected; message=${info.message}`);
  } finally {
    await second.destroy();
  }
}

// ---------------------------------------------------------------------------
// Matrix. Order matters: device loss is deliberately last.
// ---------------------------------------------------------------------------

export async function runM24ScenarioMatrix(backend, { test, note }) {
  await test("backend capability flags advertise real WebGPU rollback", () => capabilities(backend, note));
  await test("fixed timestep: exact dt accepted, any change rejected", () => fixedTimestep(backend));
  await test("versioned binary header, section bounds and CRC32", () => binaryFormat(backend, note));
  await test("rigid-body gravity runs in WGSL compute kernels", () => rigidBodyGravity(backend));
  await test("checkpoint telemetry and CPU-visible state", () => checkpointTelemetry(backend, note));
  await test("frame-accurate restore: frame, time, generation and body bytes", () => frameAccurateRestore(backend, note));
  await test("sleep/wake state round-trips through checkpoint bytes", () => sleepWakeRoundTrip(backend));
  await test("kinematic flag round-trips through checkpoint bytes", () => kinematicRoundTrip(backend));
  await test("destroy-and-recreate actor lifecycle across restore", () => lifecycleAcrossRestore(backend));
  await test("joints survive restore and remain solvable", () => jointsAcrossRestore(backend));
  await test("particles spawn/despawn and restore", () => particlesAcrossRestore(backend));
  await test("FEM deformables add/remove and restore", () => deformablesAcrossRestore(backend, note));
  await test("query shapes survive restore and raycast on GPU", () => queryShapesAcrossRestore(backend));
  await test("branch/fork: independent scenes from identical checkpoint bytes", () => branchAndFork(backend, note));
  await test("foreign handles and cross-config restores rejected", () => foreignHandleRejection(backend));
  await test("rollbackToFrame replays from nearest checkpoint", () => rollbackToFrame(backend, note));
  await test("ring buffer eviction and memory budget enforcement", () => ringBufferAndBudget(backend, note));
  await test("released checkpoint handles rejected without poisoning the scene", () => releasedHandleRejection(backend));
  await test("corrupt payload rejected atomically; scene remains usable", () => corruptPayloadRejection(backend, note));
  await test("structural corruption (magic/version/backend/sections) rejected", () => structuralCorruptionRejection(backend));
  await test("configHash and timestep compatibility gates", () => compatibilityGate(backend));
  await test("inputs are separate from checkpoint state", () => inputsSeparation(backend, note));
  await test("single-flight concurrent simulate calls are serialized", () => singleFlight(backend, note));
  await test("forward vs resim (60 steps) measured deviation", () => forwardVsResim(backend, note));
  await test("long-horizon 240-step resim", () => longHorizon240(backend, note));
  await test("long-horizon 600-step branch resim", () => longHorizon600(backend, note));
  await test("checkpoint stats and benchmark counters", () => benchmarks(backend, note));
  await test("scene destruction is idempotent and rejects later work", () => sceneLifecycle(backend));
  await test("device loss (LAST) rejects all subsequent GPU work", () => deviceLoss(note));
}
