import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m23_scene_queries_scenarios=1";
import { boundingRadius } from "./native_oracle.js";
import { PhysX } from "../../packages/physx-web/dist/index.js";

// M23 acceptance matrix. Expected values below are analytic fixtures or the
// synchronous native PhysX oracle; none of these functions participate in GPU
// query execution. Randomized queries avoid deliberately ambiguous grazing
// configurations, which have dedicated deterministic tests instead.

const Q_STATIC = 1;
const Q_DYNAMIC = 2;
const Q_ANY_HIT = 1 << 4;
const Q_NO_BLOCK = 1 << 5;
const Q_LEGACY = 1 << 6;
const IDENTITY = [0, 0, 0, 1];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected, eps, label) {
  assert(Number.isFinite(actual), `${label}: non-finite value ${actual}`);
  assert(Math.abs(actual - expected) <= eps,
    `${label}: ${actual} != ${expected} (error ${Math.abs(actual - expected)}, tolerance ${eps})`);
}

function vecNear(actual, expected, eps, label) {
  for (let i = 0; i < 3; i++) near(actual[i], expected[i], eps, `${label}[${i}]`);
}

function quatZ(angle) {
  return [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
}

function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function scale(v, s) { return [v[0] * s, v[1] * s, v[2] * s]; }

function randomUnit(rng) {
  const z = rng() * 2 - 1;
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), r * Math.sin(a), z];
}

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function expectReject(operation, label, pattern = null) {
  let error = null;
  try { await operation(); } catch (caught) { error = caught; }
  assert(error, `${label}: expected rejection`);
  if (pattern) assert(pattern.test(String(error.message ?? error)),
    `${label}: unexpected error: ${error.message ?? error}`);
}

function expectThrow(operation, label, pattern = null) {
  let error = null;
  try { operation(); } catch (caught) { error = caught; }
  assert(error, `${label}: expected exception`);
  if (pattern) assert(pattern.test(String(error.message ?? error)),
    `${label}: unexpected error: ${error.message ?? error}`);
}

function oneHit(result, label) {
  assert(result.hits.length === 1, `${label}: expected one hit, got ${result.hits.length}`);
  const hit = result.hits[0];
  assert(hit.version === 1, `${label}: bad hit-record version ${hit.version}`);
  return hit;
}

function noHit(result, label) {
  assert(result.hits.length === 0, `${label}: expected miss, got ${result.hits.length} hits`);
  assert(result.stats.missQueries === result.stats.queryCount, `${label}: miss counter mismatch`);
}

function actors(result, queryId = 0) {
  return result.hits.filter((hit) => hit.queryId === queryId).map((hit) => hit.actorId);
}

function compareNativeHit(native, hit, label, eps = {}) {
  const distanceEps = eps.distance ?? 3e-4;
  const positionEps = eps.position ?? 5e-4;
  const normalEps = eps.normal ?? 5e-4;
  assert(native.hit === Boolean(hit), `${label}: native hit=${native.hit}, GPU hits=${hit ? 1 : 0}`);
  if (!native.hit) return;
  assert(hit.actorId === native.actorId,
    `${label}: actor ${hit.actorId} != native ${native.actorId}`);
  near(hit.distance, native.distance, distanceEps, `${label} distance`);
  if (hit.hasPosition) vecNear(hit.position, native.position, positionEps, `${label} position`);
  if (hit.hasNormal) vecNear(hit.normal, native.normal, normalEps, `${label} normal`);
}

function groupHits(result, queryCount, label) {
  assert(result.stats.queryCount === queryCount, `${label}: query counter mismatch`);
  const groups = Array.from({ length: queryCount }, () => []);
  for (const hit of result.hits) {
    assert(hit.version === 1, `${label}: non-versioned hit record`);
    assert(Number.isInteger(hit.queryId) && hit.queryId >= 0 && hit.queryId < queryCount,
      `${label}: invalid queryId ${hit.queryId}`);
    groups[hit.queryId].push(hit);
  }
  return groups;
}

async function primitiveRaycasts(backend, oracle) {
  const world = oracle.createWorld();
  let scene;
  try {
    world.add({ type: "sphere", position: [0, 0, 0], radius: 1 });
    world.add({ type: "capsule", position: [0, 5, 0], radius: 0.75, halfHeight: 1.25 });
    world.add({ type: "box", position: [0, -5, 0], halfExtents: [1, 1.5, 1], rotation: quatZ(0.4) });
    world.add({ type: "plane", position: [0, -12, 0], normal: [0, 1, 0] });
    scene = backend.createM23Scene({ snapshot: world.snapshot(), hitCapacity: 64, pairCapacity: 64 });
    const queries = [
      { origin: [-6, 0, 0], direction: [2, 0, 0], maxDistance: 20 },
      { origin: [-6, 5, 0], direction: [1, 0, 0], maxDistance: 20 },
      { origin: [-6, -5, 0], direction: [1, 0, 0], maxDistance: 20 },
      { origin: [12, 0, 0], direction: [0, -1, 0], maxDistance: 20 },
      { origin: [0, 0, 0], direction: [1, 0, 0], maxDistance: 20 },
      { origin: [-6, 1, 0], direction: [1, 0, 0], maxDistance: 20 },
      { origin: [-6, 2.1, 0], direction: [1, 0, 0], maxDistance: 20 },
      { origin: [-6, 0, 0], direction: [1, 0, 0], maxDistance: 4 },
    ];
    const result = await backend.raycastBatch(scene, queries);
    const groups = groupHits(result, queries.length, "primitive raycasts");
    const analytic = [5, 4, null, 12, 0, 6, null, null];
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      const native = world.raycast(q.origin, q.direction, q.maxDistance);
      compareNativeHit(native, groups[i][0], `primitive ray ${i}`);
      if (analytic[i] !== null) near(groups[i][0]?.distance ?? NaN, analytic[i], 5e-4, `analytic ray ${i}`);
    }
    assert(groups[4][0].hasPosition && groups[4][0].hasNormal,
      "initial-inside sphere ray must expose the native position/normal policy");
    vecNear(groups[4][0].position, [0, 0, 0], 1e-6, "initial-inside ray position");
    vecNear(groups[4][0].normal, [-1, 0, 0], 1e-6, "initial-inside ray normal");
    vecNear(groups[5][0].position, [0, 1, 0], 7e-4, "tangent ray position");
    vecNear(groups[5][0].normal, [0, 1, 0], 7e-4, "tangent ray normal");
    const masked = await backend.raycast(scene, { ...queries[0], hitFlags: 0 });
    assert(masked.hits.length === 1 && !masked.hits[0].hasPosition && !masked.hits[0].hasNormal,
      "hitFlags=0 must mask position and normal validity");
  } finally {
    if (scene) backend.destroyM23Scene(scene);
    world.destroy();
  }
}

async function hitModesAndFiltering(backend) {
  const shapes = [
    { type: "sphere", actorId: 11, position: [0, 0, 0], radius: 1, queryFilter: [1, 0, 0, 0] },
    { type: "sphere", actorId: 0xdeadbeec, actorType: "dynamic", position: [4, 0, 0], radius: 1, queryFilter: [2, 0, 0, 0] },
    { type: "sphere", actorId: 33, position: [8, 0, 0], radius: 1, queryFilter: [1, 0, 0, 0] },
  ];
  const scene = backend.createM23Scene({ shapes, hitCapacity: 128, pairCapacity: 128 });
  const base = { origin: [-5, 0, 0], direction: [1, 0, 0], maxDistance: 30 };
  try {
    const closest = await backend.raycast(scene, base);
    const hit = oneHit(closest, "closest raycast");
    assert(hit.actorId === 11 && hit.shapeId === 0 && hit.hitType === 2,
      "closest hit identity/block classification mismatch");
    near(hit.distance, 4, 1e-6, "closest distance");

    const multi = await backend.raycast(scene, { ...base, maxHits: 3 });
    assert(JSON.stringify(actors(multi)) === JSON.stringify([11, 0xdeadbeec, 33]),
      `multi-hit order/identity mismatch: ${actors(multi)}`);
    assert(multi.hits.every((h) => h.hitType === 1), "multi-hit records must be touches");
    assert(multi.hits.every((h, i) => h.distance === [4, 8, 12][i]), "multi-hit distances are not sorted");

    const any = await backend.raycast(scene, { ...base, maxHits: 3, queryFlags: Q_STATIC | Q_DYNAMIC | Q_ANY_HIT });
    assert(any.hits.length === 1 && any.hits[0].actorId === 11 && any.hits[0].hitType === 2,
      "any-hit must return one valid blocking hit");
    assert(any.requiredHitCount === 3 && any.stats.returnedHitCount === 1,
      "any-hit compaction counters mismatch");

    const noBlock = await backend.raycast(scene, { ...base, queryFlags: Q_STATIC | Q_DYNAMIC | Q_NO_BLOCK });
    assert(noBlock.hits.length === 1 && noBlock.hits[0].hitType === 1, "eNO_BLOCK classification mismatch");
    const staticOnly = await backend.raycast(scene, { ...base, maxHits: 3, queryFlags: Q_STATIC });
    assert(JSON.stringify(actors(staticOnly)) === JSON.stringify([11, 33]), "static-only filtering failed");
    const dynamicOnly = await backend.raycast(scene, { ...base, maxHits: 3, queryFlags: Q_DYNAMIC });
    assert(JSON.stringify(actors(dynamicOnly)) === JSON.stringify([0xdeadbeec]), "dynamic-only filtering failed");
    const words = await backend.raycast(scene, { ...base, maxHits: 3, filterWords: [2, 0, 0, 0] });
    assert(JSON.stringify(actors(words)) === JSON.stringify([0xdeadbeec]), "query filter-word equation failed");
    const legacy = await backend.raycast(scene, { ...base, maxHits: 3, filterWords: [8, 0, 0, 0], queryFlags: Q_STATIC | Q_DYNAMIC | Q_LEGACY });
    assert(legacy.hits.length === 3, "legacy filter-equation bypass failed");
    const ignored = await backend.raycast(scene, { ...base, maxHits: 3, ignoreActorId: 11 });
    assert(JSON.stringify(actors(ignored)) === JSON.stringify([0xdeadbeec, 33]), "ignoreActorId failed");

    backend.updateM23Scene(scene, { shapes: shapes.map((shape, i) => ({ ...shape, queryEnabled: i === 1 })) });
    const disabled = await backend.raycast(scene, { ...base, maxHits: 3 });
    assert(JSON.stringify(actors(disabled)) === JSON.stringify([0xdeadbeec]), "queryEnabled=false was not honored");
  } finally {
    backend.destroyM23Scene(scene);
  }
}

async function analyticSweeps(backend) {
  const targets = [
    { type: "sphere", actorId: 101, position: [0, 0, 0], radius: 1 },
    { type: "capsule", actorId: 102, position: [0, 10, 0], radius: 0.75, halfHeight: 1 },
    { type: "box", actorId: 103, position: [0, 20, 0], halfExtents: [1, 1, 1] },
  ];
  const scene = backend.createM23Scene({ shapes: targets, hitCapacity: 64, pairCapacity: 64 });
  const planeScene = backend.createM23Scene({
    shapes: [{ type: "plane", actorId: 104, position: [0, 0, 0], rotation: quatZ(Math.PI) }],
    hitCapacity: 16, pairCapacity: 16,
  });
  try {
    const queryShapes = [
      { geom: "sphere", radius: 0.5 },
      { geom: "capsule", radius: 0.5, halfHeight: 1 },
      { geom: "box", halfExtents: [0.5, 0.75, 0.25] },
    ];
    const expected = [[6.5, 5.5, 6.5], [5.75, 4.75, 5.75], [6.5, 5.5, 6.5]];
    const descriptors = [];
    for (let t = 0; t < targets.length; t++) {
      for (const queryShape of queryShapes) {
        descriptors.push({ ...queryShape, origin: [-8, targets[t].position[1], 0], direction: [1, 0, 0], maxDistance: 20 });
      }
    }
    const result = await backend.sweepBatch(scene, descriptors);
    const groups = groupHits(result, descriptors.length, "analytic sweeps");
    for (let i = 0; i < descriptors.length; i++) {
      const targetIndex = Math.floor(i / 3);
      const queryIndex = i % 3;
      const hit = oneHit({ ...result, hits: groups[i] }, `sweep ${targetIndex}/${queryIndex}`);
      assert(hit.actorId === 101 + targetIndex, `sweep ${i}: wrong target identity`);
      near(hit.distance, expected[targetIndex][queryIndex], 0.002, `analytic sweep ${i} TOI`);
      vecNear(hit.normal, [-1, 0, 0], 0.002, `analytic sweep ${i} normal`);
      assert(hit.hasPosition && hit.hasNormal, `sweep ${i}: missing output validity`);
    }

    const planeQueries = queryShapes.map((queryShape) => ({
      ...queryShape, origin: [-8, 0, 0], direction: [1, 0, 0], maxDistance: 20,
    }));
    const planeResult = await backend.sweepBatch(planeScene, planeQueries);
    const planeGroups = groupHits(planeResult, 3, "plane sweeps");
    [7.5, 6.5, 7.5].forEach((distance, i) => {
      near(planeGroups[i][0]?.distance ?? NaN, distance, 0.002, `plane sweep ${i}`);
      vecNear(planeGroups[i][0].normal, [-1, 0, 0], 0.002, `plane sweep ${i} normal`);
    });

    const initial = await backend.sweepBatch(scene, queryShapes.map((queryShape) => ({
      ...queryShape, origin: [0, 0, 0], direction: [1, 0, 0], maxDistance: 20,
    })));
    for (const hit of initial.hits) {
      if (hit.actorId !== 101) continue;
      near(hit.distance, 0, 1e-6, "initial-overlap sweep distance");
      assert(!hit.hasPosition && hit.hasNormal && hit.status === 1,
        "initial-overlap sweep must have normal-only output and status 1");
      vecNear(hit.normal, [-1, 0, 0], 1e-6, "initial-overlap sweep normal");
    }

    const fast = await backend.sweep(scene, {
      geom: "sphere", radius: 0.25, origin: [-1000, 0, 0], direction: [1, 0, 0], maxDistance: 2000,
    });
    near(oneHit(fast, "high-speed sweep").distance, 998.75, 0.005, "high-speed sweep TOI");
    const tangent = await backend.sweep(scene, {
      geom: "sphere", radius: 0.5, origin: [-8, 1.5, 0], direction: [1, 0, 0], maxDistance: 20,
    });
    near(oneHit(tangent, "tangent sweep").distance, 8, 0.003, "tangent sweep TOI");
  } finally {
    backend.destroyM23Scene(scene);
    backend.destroyM23Scene(planeScene);
  }
}

async function nativeSweepFixtures(backend, oracle) {
  const world = oracle.createWorld();
  let scene;
  try {
    world.add({ type: "sphere", position: [0, 0, 0], radius: 1 });
    world.add({ type: "box", position: [0, 6, 0], halfExtents: [1, 1.5, 1], rotation: quatZ(0.35) });
    world.add({ type: "capsule", position: [0, -6, 0], radius: 0.75, halfHeight: 1.25, rotation: quatZ(Math.PI / 2) });
    scene = backend.createM23Scene({ snapshot: world.snapshot(), hitCapacity: 64, pairCapacity: 64 });
    const queries = [
      { geom: "sphere", radius: 0.5, origin: [-8, 0, 0], direction: [1, 0, 0], maxDistance: 20 },
      { geom: "sphere", radius: 0.5, origin: [-8, 6, 0], direction: [1, 0, 0], maxDistance: 20 },
      { geom: "sphere", radius: 0.5, origin: [-8, -6, 0], direction: [1, 0, 0], maxDistance: 20 },
      { geom: "sphere", radius: 0.5, origin: [0, 0, 0], direction: [1, 0, 0], maxDistance: 20 },
      { geom: "sphere", radius: 0.5, origin: [-8, 1.5, 0], direction: [1, 0, 0], maxDistance: 20 },
      { geom: "sphere", radius: 0.5, origin: [-1000, 0, 0], direction: [1, 0, 0], maxDistance: 2000 },
    ];
    const result = await backend.sweepBatch(scene, queries);
    const groups = groupHits(result, queries.length, "native sweep fixtures");
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      const native = world.sweepSphere(q.radius, q.origin, q.direction, q.maxDistance);
      compareNativeHit(native, groups[i][0], `native sweep ${i}`,
        { distance: 0.004, position: 0.01, normal: 0.005 });
    }
  } finally {
    if (scene) backend.destroyM23Scene(scene);
    world.destroy();
  }
}

async function overlapFixtures(backend, oracle) {
  const world = oracle.createWorld();
  let scene;
  try {
    world.add({ type: "sphere", position: [0, 0, 0], radius: 1 });
    world.add({ type: "box", position: [0, 6, 0], halfExtents: [1, 1, 1], rotation: quatZ(0.3) });
    world.add({ type: "capsule", position: [0, -6, 0], radius: 0.75, halfHeight: 1.25 });
    world.add({ type: "plane", position: [0, -12, 0], normal: [0, 1, 0] });
    scene = backend.createM23Scene({ snapshot: world.snapshot(), hitCapacity: 128, pairCapacity: 128 });
    const queries = [
      { geom: "sphere", radius: 0.5, origin: [0, 0, 0], maxHits: 8 },
      { geom: "sphere", radius: 0.5, origin: [1.5, 0, 0], maxHits: 8 },
      { geom: "sphere", radius: 0.5, origin: [2, 0, 0], maxHits: 8 },
      { geom: "capsule", radius: 0.5, halfHeight: 1, origin: [2.5, 0, 0], maxHits: 8 },
      { geom: "capsule", radius: 0.5, halfHeight: 0, origin: [1.5, 0, 0], maxHits: 8 },
      { geom: "box", halfExtents: [0.5, 0.5, 0.5], origin: [1.5, 0, 0], maxHits: 8 },
      { geom: "box", halfExtents: [1, 1, 1], rotation: quatZ(Math.PI / 4), origin: [1.5, 6, 0], maxHits: 8 },
      { geom: "sphere", radius: 2, origin: [0, 6, 0], maxHits: 8 },
      { geom: "capsule", radius: 0.5, halfHeight: 0.75, origin: [0, -6, 0], maxHits: 8 },
      { geom: "sphere", radius: 1, origin: [0, -11.5, 0], maxHits: 8 },
      { geom: "sphere", radius: 1, origin: [0, -9.5, 0], maxHits: 8 },
      { geom: "sphere", radius: 0.25, origin: [20, 0, 0], maxHits: 8 },
    ];
    const result = await backend.overlapBatch(scene, queries);
    const groups = groupHits(result, queries.length, "overlap fixtures");
    for (let i = 0; i < queries.length; i++) {
      const native = world.overlapSphere(queries[i].radius ?? 0.5, queries[i].origin);
      // Only sphere-query rows are native-differential. Other rows exercise
      // analytic capsule/box policies and are checked below.
      if (queries[i].geom === "sphere") {
        assert(native.hit === (groups[i].length > 0),
          `native overlap ${i}: native=${native.hit}, GPU actors=${groups[i].map((h) => h.actorId)}`);
        if (native.hit) assert(groups[i].some((h) => h.actorId === native.actorId),
          `native overlap ${i}: native actor is absent from GPU overlap set`);
      }
      for (const hit of groups[i]) {
        assert(!hit.hasPosition && !hit.hasNormal && hit.distance === 0 && hit.hitType === 1,
          `overlap ${i}: invalid touch-record policy`);
      }
    }
    [0, 1, 3, 4, 5, 6, 7, 8, 9].forEach((i) => assert(groups[i].length > 0, `expected overlap fixture ${i}`));
    [2, 10, 11].forEach((i) => assert(groups[i].length === 0, `expected non-overlap fixture ${i}`));

    const large = backend.createM23Scene({
      shapes: [{ type: "sphere", actorId: 900, position: [10000, -8000, 5000], radius: 2 }],
      hitCapacity: 16, pairCapacity: 16,
    });
    try {
      const largeResult = await backend.overlapBatch(large, [
        { geom: "sphere", radius: 1, origin: [10003, -8000, 5000], maxHits: 2 },
        { geom: "sphere", radius: 1, origin: [10000, -8000, 5000], maxHits: 2 },
        { geom: "sphere", radius: 0.5, origin: [10004, -8000, 5000], maxHits: 2 },
      ]);
      assert(actors(largeResult, 0).includes(900) && actors(largeResult, 1).includes(900),
        "large-coordinate tangent/nested overlap failed");
      assert(actors(largeResult, 2).length === 0, "large-coordinate separated overlap false positive");
    } finally {
      backend.destroyM23Scene(large);
    }
  } finally {
    if (scene) backend.destroyM23Scene(scene);
    world.destroy();
  }
}

async function movingAndRepeatedFrames(backend, oracle, note) {
  const world = oracle.createWorld();
  let scene;
  try {
    const moving = world.add({ type: "sphere", actorType: "dynamic", position: [0, 0, 0], radius: 1 });
    const box = world.add({ type: "box", position: [5, 0, 0], halfExtents: [1, 1, 1] });
    scene = backend.createM23Scene({ snapshot: world.snapshot(), hitCapacity: 64, pairCapacity: 64 });
    const query = { origin: [-6, 0, 0], direction: [1, 0, 0], maxDistance: 40 };
    const updateTimes = [];
    const positions = [[0, 0, 0], [2, 0, 0], [20, 0, 0], [-2, 0, 0]];
    for (let frame = 0; frame < positions.length; frame++) {
      world.move(moving, positions[frame]);
      if (frame === 3) world.move(box, [5, 0, 0], quatZ(0.25));
      const snapshot = world.snapshot();
      const start = performance.now();
      backend.updateM23Scene(scene, { snapshot });
      await backend.gpuDevice.queue.onSubmittedWorkDone();
      updateTimes.push(performance.now() - start);
      const gpu = await backend.raycast(scene, query);
      const native = world.raycast(query.origin, query.direction, query.maxDistance);
      compareNativeHit(native, gpu.hits[0], `moving frame ${frame}`);
      const repeated = await backend.raycastBatch(scene, [query, query, query]);
      const signature = (hits) => hits.map((h) => [h.queryId, h.actorId, h.shapeId, h.distance, ...h.position, ...h.normal]);
      const canonical = repeated.hits.map((h) => ({ ...h, queryId: 0 }));
      for (let i = 0; i < 3; i++) {
        const current = canonical.filter((h) => repeated.hits[canonical.indexOf(h)]?.queryId === i);
        assert(current.length === 1, `repeated frame ${frame}: missing query ${i}`);
        near(current[0].distance, native.distance, 3e-4, `repeated frame ${frame}/${i}`);
        assert(current[0].actorId === native.actorId, `repeated frame ${frame}/${i}: unstable identity`);
      }
      assert(signature(repeated.hits).length === 3, "repeated-frame hit versioning failed");
    }
    note(`Moving/repeated frames: 4 updates + 12 repeated rays; update total=${updateTimes.reduce((a, b) => a + b, 0).toFixed(3)} ms, mean=${(updateTimes.reduce((a, b) => a + b, 0) / updateTimes.length).toFixed(3)} ms`);
  } finally {
    if (scene) backend.destroyM23Scene(scene);
    world.destroy();
  }
}

async function capacityAndBatching(backend) {
  const shapes = [0, 1, 2].map((i) => ({ type: "sphere", actorId: 50 + i, position: [0, 0, 0], radius: 1 }));
  const query = { origin: [-5, 0, 0], direction: [1, 0, 0], maxDistance: 20, maxHits: 3 };

  const empty = backend.createM23Scene({ shapes: [], pairCapacity: 4, hitCapacity: 4 });
  try {
    const zero = await backend.raycastBatch(empty, []);
    assert(zero.hits.length === 0 && zero.chunks === 0 && zero.dispatches === 0 && zero.stats.queryCount === 0,
      "empty batch must be a no-op with complete result counters");
    const miss = await backend.raycast(empty, query);
    noHit(miss, "empty scene");
    assert(miss.candidates === 0 && miss.dispatches === 5, "empty-scene GPU execution counters mismatch");
  } finally {
    backend.destroyM23Scene(empty);
  }

  const dense = backend.createM23Scene({ shapes, hitCapacity: 64, pairCapacity: 3 });
  try {
    const result = await backend.raycastBatch(dense, Array.from({ length: 5 }, () => ({ ...query })));
    assert(result.chunks === 5 && result.dispatches === 25, `chunking mismatch: ${result.chunks}/${result.dispatches}`);
    assert(result.hits.length === 15 && result.requiredHitCount === 15 && !result.hitOverflow && !result.pairOverflow,
      "chunked compaction/hit-base accounting failed");
    const groups = groupHits(result, 5, "chunked batches");
    for (const group of groups) {
      assert(group.length === 3, "chunked multi-hit truncation failed");
      assert(group.every((h) => h.actorId >= 50 && h.actorId <= 52), "chunked hit identity failed");
    }
  } finally {
    backend.destroyM23Scene(dense);
  }

  const hitLimited = backend.createM23Scene({ shapes, hitCapacity: 1, pairCapacity: 16 });
  try {
    const result = await backend.raycast(hitLimited, query);
    assert(result.requiredHitCount === 3 && result.writtenHitCount === 1 && result.hitOverflow,
      `hit overflow counters mismatch: ${JSON.stringify(result.stats)}`);
    assert(result.hits.length === 1 && result.stats.returnedHitCount === 1, "hit overflow truncation failed");
  } finally {
    backend.destroyM23Scene(hitLimited);
  }

  const pairLimited = backend.createM23Scene({ shapes, hitCapacity: 16, pairCapacity: 1 });
  try {
    const result = await backend.raycast(pairLimited, query);
    assert(result.pairOverflow && result.candidates === 1, "pair overflow was not reported exactly");
  } finally {
    backend.destroyM23Scene(pairLimited);
  }
}

async function unsupportedSnapshots(backend) {
  const bytes = new Uint8Array(3 * 160);
  const view = new DataView(bytes.buffer);
  for (let row = 0; row < 3; row++) {
    const o = row * 160;
    view.setUint32(o + 0, 160, true);
    view.setUint32(o + 4, 2, true);
    view.setUint32(o + 8, 700 + row, true);
    view.setUint32(o + 16, 5 + row, true); // convex / triangle mesh / heightfield
    view.setUint32(o + 20, 4 | 64, true);
    view.setFloat32(o + 84, row * 2, true);
    view.setFloat32(o + 108, 1, true); // actor quaternion w
    view.setFloat32(o + 136, 1, true); // local quaternion w
    view.setFloat32(o + 140, 1, true);
    view.setUint32(o + 156, 1, true);
  }
  const scene = backend.createM23Scene({ snapshot: bytes, pairCapacity: 16, hitCapacity: 16 });
  try {
    assert(scene.unsupportedShapeCount === 3, "unsupported snapshot classification count mismatch");
    const result = await backend.raycast(scene, { origin: [-5, 0, 0], direction: [1, 0, 0], maxDistance: 30, maxHits: 8 });
    noHit(result, "unsupported geometries");
    assert(result.unsupportedShapeCount === 3 && result.candidates === 0,
      "unsupported rows must never become geometry-parity candidates");
  } finally {
    backend.destroyM23Scene(scene);
  }
}

const DIFF_SHAPES = [
  { type: "sphere", position: [-4, 0, 0], radius: 1 },
  { type: "box", actorType: "dynamic", position: [0, 0, 0], halfExtents: [1, 1.2, 0.8], rotation: quatZ(0.25) },
  { type: "capsule", position: [4, 0, 0], radius: 0.7, halfHeight: 1.1, rotation: quatZ(Math.PI / 2) },
  { type: "sphere", actorType: "dynamic", position: [-3, 5, 1], radius: 1.2 },
  { type: "box", position: [2, 5, -1], halfExtents: [1.4, 0.8, 1], rotation: quatZ(-0.4) },
  { type: "capsule", actorType: "dynamic", position: [-4, -5, 0], radius: 0.8, halfHeight: 1.3, rotation: quatZ(0.7) },
  { type: "sphere", position: [1, -5, 1], radius: 1 },
  { type: "box", actorType: "dynamic", position: [6, 5, 2], halfExtents: [1, 1, 1], rotation: quatZ(0.5) },
];

function randomRays(records, rng, count) {
  return Array.from({ length: count }, (_, i) => {
    const record = records[(rng() * records.length) | 0];
    const br = boundingRadius(record);
    const aim = add(record.position, scale(randomUnit(rng), br * 0.22 * rng()));
    const direction = randomUnit(rng);
    const standoff = br + 4 + 8 * rng();
    const maxDistance = i % 5 === 0 ? Math.max(0.5, standoff - br * 0.75) : standoff + br + 2;
    return { origin: sub(aim, scale(direction, standoff)), direction, maxDistance };
  });
}

function randomSweeps(records, rng, count) {
  return Array.from({ length: count }, (_, i) => {
    const record = records[(rng() * records.length) | 0];
    const br = boundingRadius(record);
    const radius = 0.25 + 0.45 * rng();
    const aim = add(record.position, scale(randomUnit(rng), br * 0.15 * rng()));
    const direction = randomUnit(rng);
    const standoff = br + radius + 4 + 8 * rng();
    const maxDistance = i % 5 === 0 ? Math.max(0.5, standoff - (br + radius) * 0.65) : standoff + br + radius + 2;
    return { geom: "sphere", radius, origin: sub(aim, scale(direction, standoff)), direction, maxDistance };
  });
}

function randomOverlaps(records, rng, count) {
  return Array.from({ length: count }, (_, i) => {
    const record = records[(rng() * records.length) | 0];
    const br = boundingRadius(record);
    const radius = 0.25 + 0.75 * rng();
    const direction = randomUnit(rng);
    let distance;
    if (i % 4 === 0) distance = 0;
    else if (i % 4 === 1) distance = br + radius + 1 + 3 * rng();
    else if (i % 4 === 2) distance = (br + radius) * (0.55 + 0.65 * rng());
    else distance = br * 0.6 * rng();
    return { geom: "sphere", radius, origin: add(record.position, scale(direction, distance)), maxHits: 16 };
  });
}

function newDiffStats() {
  return {
    count: 0, nativeHits: 0, gpuHitQueries: 0, errors: 0, mismatchQueries: new Set(), examples: [],
    mismatches: { hit: 0, actorId: 0, distance: 0, position: 0, normal: 0, membership: 0 },
    maxError: { distance: 0, position: 0, normal: 0 },
  };
}

function diffError(stats, field, queryId, detail) {
  stats.mismatches[field] += 1;
  stats.mismatchQueries.add(queryId);
  if (stats.examples.length < 6) stats.examples.push(`q${queryId} ${field}: ${detail}`);
}

function vectorError(a, b) {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i])));
}

function compareFullDifferential(native, gpuHits, stats, queryId, tolerances) {
  stats.count += 1;
  if (native.hit) stats.nativeHits += 1;
  if (gpuHits.length) stats.gpuHitQueries += 1;
  if (native.hit !== (gpuHits.length > 0)) {
    diffError(stats, "hit", queryId, `native=${native.hit}, GPU=${gpuHits.length > 0}`);
    return;
  }
  if (!native.hit) return;
  assert(gpuHits.length === 1, `differential q${queryId}: closest-hit query returned ${gpuHits.length} hits`);
  const gpu = gpuHits[0];
  if (gpu.actorId !== native.actorId) diffError(stats, "actorId", queryId, `${gpu.actorId} != ${native.actorId}`);
  const de = Math.abs(gpu.distance - native.distance);
  stats.maxError.distance = Math.max(stats.maxError.distance, de);
  if (!(de <= tolerances.distance)) diffError(stats, "distance", queryId, `${gpu.distance} != ${native.distance} (${de})`);
  if (gpu.hasPosition) {
    const pe = vectorError(gpu.position, native.position);
    stats.maxError.position = Math.max(stats.maxError.position, pe);
    if (!(pe <= tolerances.position)) diffError(stats, "position", queryId, `${gpu.position} != ${native.position} (${pe})`);
  }
  if (gpu.hasNormal) {
    const ne = vectorError(gpu.normal, native.normal);
    stats.maxError.normal = Math.max(stats.maxError.normal, ne);
    if (!(ne <= tolerances.normal)) diffError(stats, "normal", queryId, `${gpu.normal} != ${native.normal} (${ne})`);
  }
}

function compareOverlapDifferential(native, gpuHits, stats, queryId) {
  stats.count += 1;
  if (native.hit) stats.nativeHits += 1;
  if (gpuHits.length) stats.gpuHitQueries += 1;
  if (native.hit !== (gpuHits.length > 0)) {
    diffError(stats, "hit", queryId, `native=${native.hit}, GPU actors=${gpuHits.map((h) => h.actorId)}`);
    return;
  }
  if (native.hit && !gpuHits.some((hit) => hit.actorId === native.actorId)) {
    diffError(stats, "membership", queryId, `native actor ${native.actorId} absent from [${gpuHits.map((h) => h.actorId)}]`);
  }
}

function reportDiff(label, stats, note) {
  const mismatchTotal = Object.values(stats.mismatches).reduce((a, b) => a + b, 0);
  const summary = `${label}: n=${stats.count}, nativeHits=${stats.nativeHits}, gpuHitQueries=${stats.gpuHitQueries}, errors=${stats.errors}, mismatchQueries=${stats.mismatchQueries.size}, fields=${JSON.stringify(stats.mismatches)}, maxAbsError=${JSON.stringify(stats.maxError)}`;
  note(summary);
  assert(stats.errors === 0 && mismatchTotal === 0 && stats.mismatchQueries.size === 0,
    `${label}: differential failure; ${summary}; ${stats.examples.join("; ")}`);
}

async function randomizedDifferential(backend, oracle, note, { label, seed, moving }) {
  const world = oracle.createWorld();
  let scene;
  try {
    for (const shape of DIFF_SHAPES) world.add(shape);
    scene = backend.createM23Scene({ snapshot: world.snapshot(), pairCapacity: 8192, hitCapacity: 8192 });
    if (moving) {
      const moveRng = makeRandom(seed ^ 0xa5a5a5a5);
      for (const record of world.records) {
        if (record.actorType !== 2) continue;
        world.move(record, add(record.position, scale(randomUnit(moveRng), 0.35 + 0.65 * moveRng())), quatZ((moveRng() - 0.5) * 0.8));
      }
      const start = performance.now();
      backend.updateM23Scene(scene, { snapshot: world.snapshot() });
      await backend.gpuDevice.queue.onSubmittedWorkDone();
      note(`${label}: moving-snapshot update=${(performance.now() - start).toFixed(3)} ms`);
    }

    const rays = randomRays(world.records, makeRandom(seed ^ 0x11111111), 256);
    const sweeps = randomSweeps(world.records, makeRandom(seed ^ 0x22222222), 256);
    const overlaps = randomOverlaps(world.records, makeRandom(seed ^ 0x33333333), 256);
    const rayStats = newDiffStats();
    const sweepStats = newDiffStats();
    const overlapStats = newDiffStats();

    const rayResult = await backend.raycastBatch(scene, rays);
    const rayGroups = groupHits(rayResult, rays.length, `${label} rays`);
    assert(!rayResult.pairOverflow && !rayResult.hitOverflow, `${label}: ray differential overflowed`);
    for (let i = 0; i < rays.length; i++) {
      try {
        const q = rays[i];
        compareFullDifferential(world.raycast(q.origin, q.direction, q.maxDistance), rayGroups[i], rayStats, i,
          { distance: 0.0005, position: 0.001, normal: 0.001 });
      } catch (error) {
        rayStats.errors += 1;
        if (rayStats.examples.length < 6) rayStats.examples.push(`q${i} exception: ${error.message ?? error}`);
      }
    }
    reportDiff(`${label} raycasts seed=0x${((seed ^ 0x11111111) >>> 0).toString(16)}`, rayStats, note);

    const sweepResult = await backend.sweepBatch(scene, sweeps);
    const sweepGroups = groupHits(sweepResult, sweeps.length, `${label} sweeps`);
    assert(!sweepResult.pairOverflow && !sweepResult.hitOverflow, `${label}: sweep differential overflowed`);
    for (let i = 0; i < sweeps.length; i++) {
      try {
        const q = sweeps[i];
        compareFullDifferential(world.sweepSphere(q.radius, q.origin, q.direction, q.maxDistance), sweepGroups[i], sweepStats, i,
          { distance: 0.005, position: 0.015, normal: 0.008 });
      } catch (error) {
        sweepStats.errors += 1;
        if (sweepStats.examples.length < 6) sweepStats.examples.push(`q${i} exception: ${error.message ?? error}`);
      }
    }
    reportDiff(`${label} sphere sweeps seed=0x${((seed ^ 0x22222222) >>> 0).toString(16)}`, sweepStats, note);

    const overlapResult = await backend.overlapBatch(scene, overlaps);
    const overlapGroups = groupHits(overlapResult, overlaps.length, `${label} overlaps`);
    assert(!overlapResult.pairOverflow && !overlapResult.hitOverflow, `${label}: overlap differential overflowed`);
    for (let i = 0; i < overlaps.length; i++) {
      try {
        const q = overlaps[i];
        compareOverlapDifferential(world.overlapSphere(q.radius, q.origin), overlapGroups[i], overlapStats, i);
      } catch (error) {
        overlapStats.errors += 1;
        if (overlapStats.examples.length < 6) overlapStats.examples.push(`q${i} exception: ${error.message ?? error}`);
      }
    }
    reportDiff(`${label} sphere overlaps seed=0x${((seed ^ 0x33333333) >>> 0).toString(16)} (hit/miss + native-body membership)`, overlapStats, note);
  } finally {
    if (scene) backend.destroyM23Scene(scene);
    world.destroy();
  }
}

async function concurrentSharedScene(backend, oracle, note) {
  // Three batches issued simultaneously against ONE scene. The backend must
  // serialize them internally: the run-scoped counters, scan bases and hit
  // stream are shared, so interleaved dispatches/readbacks would corrupt the
  // results. Every query below is still differentially compared to PhysX.
  const world = oracle.createWorld();
  let scene;
  try {
    for (const shape of DIFF_SHAPES) world.add(shape);
    scene = backend.createM23Scene({ snapshot: world.snapshot(), pairCapacity: 8192, hitCapacity: 8192 });
    const rays = randomRays(world.records, makeRandom(0x23c0ffee), 64);
    const sweeps = randomSweeps(world.records, makeRandom(0x23d0ffee), 64);
    const overlaps = randomOverlaps(world.records, makeRandom(0x23e0ffee), 64);
    const [rayResult, sweepResult, overlapResult] = await Promise.all([
      backend.raycastBatch(scene, rays),
      backend.sweepBatch(scene, sweeps),
      backend.overlapBatch(scene, overlaps),
    ]);
    assert(!rayResult.pairOverflow && !rayResult.hitOverflow, "concurrent rays overflowed");
    assert(!sweepResult.pairOverflow && !sweepResult.hitOverflow, "concurrent sweeps overflowed");
    assert(!overlapResult.pairOverflow && !overlapResult.hitOverflow, "concurrent overlaps overflowed");

    const rayStats = newDiffStats();
    const rayGroups = groupHits(rayResult, rays.length, "concurrent rays");
    for (let i = 0; i < rays.length; i++) {
      try {
        const q = rays[i];
        compareFullDifferential(world.raycast(q.origin, q.direction, q.maxDistance), rayGroups[i], rayStats, i,
          { distance: 0.0005, position: 0.001, normal: 0.001 });
      } catch (error) {
        rayStats.errors += 1;
        if (rayStats.examples.length < 6) rayStats.examples.push(`q${i} exception: ${error.message ?? error}`);
      }
    }
    reportDiff("Concurrent shared-scene raycasts", rayStats, note);

    const sweepStats = newDiffStats();
    const sweepGroups = groupHits(sweepResult, sweeps.length, "concurrent sweeps");
    for (let i = 0; i < sweeps.length; i++) {
      try {
        const q = sweeps[i];
        compareFullDifferential(world.sweepSphere(q.radius, q.origin, q.direction, q.maxDistance), sweepGroups[i], sweepStats, i,
          { distance: 0.005, position: 0.015, normal: 0.008 });
      } catch (error) {
        sweepStats.errors += 1;
        if (sweepStats.examples.length < 6) sweepStats.examples.push(`q${i} exception: ${error.message ?? error}`);
      }
    }
    reportDiff("Concurrent shared-scene sphere sweeps", sweepStats, note);

    const overlapStats = newDiffStats();
    const overlapGroups = groupHits(overlapResult, overlaps.length, "concurrent overlaps");
    for (let i = 0; i < overlaps.length; i++) {
      try {
        compareOverlapDifferential(world.overlapSphere(overlaps[i].radius, overlaps[i].origin), overlapGroups[i], overlapStats, i);
      } catch (error) {
        overlapStats.errors += 1;
        if (overlapStats.examples.length < 6) overlapStats.examples.push(`q${i} exception: ${error.message ?? error}`);
      }
    }
    reportDiff("Concurrent shared-scene sphere overlaps", overlapStats, note);
    note(`Concurrent shared scene: 64 rays + 64 sweeps + 64 overlaps issued through Promise.all on one M23 scene (internally serialized)`);
  } finally {
    if (scene) backend.destroyM23Scene(scene);
    world.destroy();
  }
}

function sceneMemoryBytes(scene) {
  let bytes = 0;
  for (const [key, value] of Object.entries(scene)) {
    if ((key.endsWith("Buffer") || key === "hitReadback" || key === "stateReadback") && value?.size) bytes += value.size;
  }
  return bytes;
}

async function scalability(backend, note) {
  const shapes = [];
  const rows = [-9, -3, 3, 9];
  const columns = [-12, -4, 4, 12];
  for (let row = 0; row < rows.length; row++) {
    for (let column = 0; column < columns.length; column++) {
      shapes.push({ type: "box", actorId: 1000 + row * 4 + column, position: [columns[column], rows[row], 0], halfExtents: [1, 1, 1] });
    }
  }
  const scene = backend.createM23Scene({ shapes, pairCapacity: 65536, hitCapacity: 65536 });
  try {
    for (const count of [1, 16, 128, 1024, 4096, 16384]) {
      const queries = Array.from({ length: count }, (_, i) => ({
        origin: [-20, rows[i % 4], 0], direction: [1, 0, 0], maxDistance: 40,
      }));
      const updateStart = performance.now();
      backend.updateM23Scene(scene, { shapes });
      await backend.gpuDevice.queue.onSubmittedWorkDone();
      const updateMs = performance.now() - updateStart;
      const result = await backend.raycastBatch(scene, queries);
      const expectedChunks = Math.ceil(count / 4096);
      assert(!result.pairOverflow && !result.hitOverflow, `scalability ${count}: overflow`);
      assert(result.candidates === count * 4 && result.requiredHitCount === count * 4,
        `scalability ${count}: candidates=${result.candidates}, required=${result.requiredHitCount}`);
      assert(result.hits.length === count && result.stats.rawHitCount === count * 4,
        `scalability ${count}: hit count ${result.hits.length}/${result.stats.rawHitCount}`);
      assert(result.chunks === expectedChunks && result.dispatches === expectedChunks * 5,
        `scalability ${count}: dispatch/chunk mismatch`);
      const gpuTelemetry = result.telemetry;
      assert(gpuTelemetry?.operation === "webgpu.m23-scene-query", "M23 GPU telemetry operation missing");
      assert(Number.isFinite(gpuTelemetry.gpuCompletionLatencyMs) && gpuTelemetry.gpuCompletionLatencyMs >= 0,
        "M23 GPU completion latency is invalid");
      assert(Number.isInteger(gpuTelemetry.gpuOwnedBufferBytes) && gpuTelemetry.gpuOwnedBufferBytes > 0 &&
        Number.isInteger(gpuTelemetry.gpuBufferCount) && gpuTelemetry.gpuBufferCount > 0,
      "M23 owned GPU buffer telemetry is invalid");
      assert(Number.isInteger(gpuTelemetry.gpuUploadBytes) && gpuTelemetry.gpuUploadBytes > 0 &&
        Number.isInteger(gpuTelemetry.gpuReadbackBytes) && gpuTelemetry.gpuReadbackBytes > 0,
      "M23 transfer telemetry is invalid");
      if (backend.gpuDevice.features?.has("timestamp-query")) {
        assert(gpuTelemetry.gpuTimingSupported === true && Number.isFinite(gpuTelemetry.gpuExecutionMs) &&
          gpuTelemetry.gpuExecutionMs >= 0, "timestamp-capable device did not return GPU execution timing");
        assert(gpuTelemetry.gpuTimingReason === null, "supported GPU timing reported an unavailable reason");
      } else {
        assert(gpuTelemetry.gpuTimingSupported === false && gpuTelemetry.gpuExecutionMs === null &&
          typeof gpuTelemetry.gpuTimingReason === "string", "unsupported GPU timing must be null with a reason");
      }
      for (let i = 0; i < result.hits.length; i++) {
        const hit = result.hits[i];
        assert(hit.queryId === i && hit.actorId === 1000 + (i % 4) * 4,
          `scalability ${count}: incorrect closest hit at query ${i}`);
      }
      const memoryBytes = sceneMemoryBytes(scene);
      note(`Scalability raycasts Q=${count}: candidates=${result.candidates}, rawHits=${result.stats.rawHitCount}, returnedHits=${result.hits.length}, chunks=${result.chunks}, dispatches=${result.dispatches}, sceneMemory=${memoryBytes} B (${(memoryBytes / 1048576).toFixed(3)} MiB), ownedGpuBuffers=${gpuTelemetry.gpuOwnedBufferBytes} B/${gpuTelemetry.gpuBufferCount}, transfers=${gpuTelemetry.gpuUploadBytes} B up/${gpuTelemetry.gpuReadbackBytes} B down, upload=${result.timings.uploadMs.toFixed(3)} ms, GPU execution=${gpuTelemetry.gpuExecutionMs === null ? `unavailable (${gpuTelemetry.gpuTimingReason})` : `${gpuTelemetry.gpuExecutionMs.toFixed(6)} ms`}, queue completion=${gpuTelemetry.gpuCompletionLatencyMs.toFixed(3)} ms, readback=${result.timings.readbackMs.toFixed(3)} ms, total=${result.timings.totalMs.toFixed(3)} ms, sceneUpdate=${updateMs.toFixed(3)} ms`);
    }
  } finally {
    backend.destroyM23Scene(scene);
  }
}

async function publicFacadeTelemetry() {
  const session = await PhysX.simple.createWorld({ backend: "webgpu" });
  try {
    await PhysX.simple.addSphere(session, { position: [0, 0, 0], radius: 1, mode: "static" });
    const hit = await PhysX.simple.raycast(session, [-2, 0, 0], [2, 0, 0]);
    assert(hit?.hit === true, "public WebGPU facade raycast did not hit its PhysX body");
    const telemetry = PhysX.simple.gpuTelemetry(session);
    assert(telemetry.backend === "webgpu" && telemetry.operation === "webgpu.m23-scene-query",
      "public facade did not expose M23 WebGPU operation telemetry");
    assert(Number.isFinite(telemetry.gpuCompletionLatencyMs) && telemetry.gpuCompletionLatencyMs >= 0 &&
      Number.isInteger(telemetry.gpuOwnedBufferBytes) && telemetry.gpuOwnedBufferBytes > 0 &&
      Number.isInteger(telemetry.gpuUploadBytes) && telemetry.gpuUploadBytes > 0 &&
      Number.isInteger(telemetry.gpuReadbackBytes) && telemetry.gpuReadbackBytes > 0,
    "public facade returned invalid WebGPU timing or transfer metrics");
    if (telemetry.gpuTimingSupported) {
      assert(Number.isFinite(telemetry.gpuExecutionMs) && telemetry.gpuExecutionMs >= 0,
        "public facade returned invalid GPU timestamp timing");
    } else {
      assert(telemetry.gpuExecutionMs === null && typeof telemetry.reason === "string",
        "public facade must give an explicit reason when timestamp timing is unavailable");
    }
  } finally {
    await PhysX.simple.dispose(session);
  }
}

async function safetyAndLifecycle(backend) {
  expectThrow(() => backend.createM23Scene({ shapes: [{ type: "convexMesh", actorId: 1 }] }), "unsupported explicit shape", /unsupported geometry/);
  expectThrow(() => backend.createM23Scene({ shapes: [], pairCapacity: 0 }), "zero pair capacity", /pairCapacity/);
  expectThrow(() => backend.createM23Scene({}), "missing scene input", /requires/);
  const scene = backend.createM23Scene({ shapes: [{ type: "sphere", actorId: 1, position: [0, 0, 0], radius: 1 }] });
  try {
    await expectReject(() => backend.raycast(scene, { origin: [0, 0, 0], direction: [0, 0, 0] }), "zero ray direction", /non-zero/);
    await expectReject(() => backend.raycast(scene, { origin: [NaN, 0, 0], direction: [1, 0, 0] }), "non-finite origin", /finite/);
    await expectReject(() => backend.sweep(scene, { geom: "sphere", radius: -1, origin: [0, 0, 0], direction: [1, 0, 0] }), "negative sweep radius", /radius/);
    await expectReject(() => backend.overlap(scene, { geom: "plane", origin: [0, 0, 0] }), "plane query geometry", /geom/);
    await expectReject(() => backend.raycast(scene, { origin: [0, 0, 0], direction: [1, 0, 0], maxHits: 0 }), "zero maxHits", /maxHits/);
    await expectReject(() => backend.raycast(scene, { origin: [0, 0, 0], direction: [1, 0, 0], queryFlags: 4 }), "prefilter callback", /unsupported/);
    await expectReject(() => backend.raycast(scene, { origin: [0, 0, 0], direction: [1, 0, 0], queryFlags: 8 }), "postfilter callback", /unsupported/);
    await expectReject(() => backend.raycast({}, { origin: [0, 0, 0], direction: [1, 0, 0] }), "foreign scene", /foreign|live scene/);
    expectThrow(() => backend.destroyM23Scene({}), "foreign destroy", /foreign|created/);

    backend.updateM23Scene(scene, { shapes: [
      { type: "sphere", actorId: 1, position: [0, 0, 0], radius: 1 },
      { type: "box", actorId: 2, position: [4, 0, 0], halfExtents: [1, 1, 1] },
    ] });
    const grown = await backend.raycast(scene, { origin: [-4, 0, 0], direction: [1, 0, 0], maxDistance: 20, maxHits: 2 });
    assert(grown.hits.length === 2 && grown.hits[1].actorId === 2, "shape-buffer growth/update failed");
  } finally {
    backend.destroyM23Scene(scene);
  }
  assert(backend.destroyM23Scene(scene).destroyed, "repeated scene destroy must be idempotent");
  await expectReject(() => backend.raycast(scene, { origin: [0, 0, 0], direction: [1, 0, 0] }), "destroyed scene query", /destroyed|live scene/);
}

async function deviceLoss(note) {
  // This deliberately runs last and on a second backend so loss cannot poison
  // any of the correctness or performance measurements above.
  const second = await requestWebGPUBackend({ powerPreference: "high-performance" });
  if (!second.available) throw new Error("device-loss backend was unavailable");
  try {
    const scene = second.createM23Scene({ shapes: [{ type: "sphere", position: [0, 0, 0], radius: 1 }] });
    const lostPromise = second.gpuDevice.lost;
    second.gpuDevice.destroy();
    const info = await lostPromise;
    await expectReject(() => second.raycast(scene, { origin: [-2, 0, 0], direction: [1, 0, 0] }),
      "post-loss query", /device lost/i);
    expectThrow(() => second.createM23Scene({ shapes: [] }), "post-loss scene creation", /device lost/i);
    note(`Device loss: reason=${info.reason}; post-loss query and scene creation rejected; message=${info.message}`);
  } finally {
    await second.destroy();
  }
}

export async function runM23ScenarioMatrix(backend, oracle, { test, note }) {
  await test("raycasts: native primitives, rotated box, plane, tangent and initial-inside", () => primitiveRaycasts(backend, oracle));
  await test("raycasts: closest/any/multi-hit, filtering, identity and hit flags", () => hitModesAndFiltering(backend));
  await test("sweeps: analytic sphere/capsule/box against every supported target", () => analyticSweeps(backend));
  await test("sweeps: native fixtures, initial overlap, tangent and high speed", () => nativeSweepFixtures(backend, oracle));
  await test("overlaps: native sphere sets plus capsule/box/tangent/nested/large-coordinate policies", () => overlapFixtures(backend, oracle));
  await test("moving scenes: native snapshot updates and repeated-frame determinism", () => movingAndRepeatedFrames(backend, oracle, note));
  await test("concurrent ray/sweep/overlap batches share one scene without state races", () => concurrentSharedScene(backend, oracle, note));
  await test("empty/dense scenes, hit/pair overflow, chunking and zero batches", () => capacityAndBatching(backend));
  await test("convex/mesh/heightfield snapshot rows are explicitly unsupported", () => unsupportedSnapshots(backend));
  await test("randomized native differential: 256 rays + 256 sweeps + 256 overlaps, static", () => randomizedDifferential(backend, oracle, note,
    { label: "Static differential", seed: 0x23a11ce, moving: false }));
  await test("randomized native differential: 256 rays + 256 sweeps + 256 overlaps, moving", () => randomizedDifferential(backend, oracle, note,
    { label: "Moving differential", seed: 0x23b22df, moving: true }));
  await test("scalability and telemetry: 1/16/128/1024/4096/16384 queries", () => scalability(backend, note));
  await test("public PhysX SIMPLE facade exposes measured WebGPU query telemetry", publicFacadeTelemetry);
  await test("validation, scene growth, foreign handles and idempotent destruction", () => safetyAndLifecycle(backend));
  await test("device loss on a second backend rejects all subsequent GPU work", () => deviceLoss(note));
}
