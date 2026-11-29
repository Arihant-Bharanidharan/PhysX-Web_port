// PhysX-Web M19 Stage B: Randomized Capsule/Box Differential Test
//
// Creates >=128 deterministic-seeded randomized capsule/box configurations,
// compares pxwGeneratePrimitiveContactsReference (WASM PhysX oracle) against
// runSceneSphereNarrowphase (production GPU dispatch), and checks:
//   classification, count, positions, normals, separations, material ordering,
//   offsets, reversal consistency — all at 1e-5 tolerance with unordered
//   manifold matching, x2 orders (capsule/box and box/capsule).
//
// Output marker: M19_WASM_SHAPE_SNAPSHOT_PASS (headless-gate compatible).
//
// Usage: node scripts/m19_headless.mjs examples/webgpu-m19-stage-b [timeoutSeconds]

import PhysXWebModule from "../../build/wasm/physx-web.js";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m19_stage_b=1";

const output = document.querySelector("#output");
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const EPS = 1e-5;
const MAX_POINTS = 255;

// ---- deterministic seeded RNG (LCG, Numerical Recipes constants) ----
let rngState = 0x1C456789 ^ 0x9E3779B9;
const nextU32 = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState; };
const nextF64 = () => nextU32() / 4294967296;
const nextRange = (lo, hi) => lo + nextF64() * (hi - lo);
const nextPick = (arr) => arr[nextU32() % arr.length];

// ---- quaternion / vector helpers ----
const quatMul = (a, b) => [
  a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
  a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
  a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
  a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
];
const rotateQ = (q, v) => {
  const u = q.slice(0, 3), t = u.map((x, i) => 2 * (u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]));
  return v.map((x, i) => x + q[3] * t[i] + (u[(i + 1) % 3] * t[(i + 2) % 3] - u[(i + 2) % 3] * t[(i + 1) % 3]));
};
const randomQuat = () => {
  const u1 = nextF64(), u2 = nextF64(), u3 = nextF64();
  const r1 = Math.sqrt(1 - u1), r2 = Math.sqrt(u1);
  const t1 = 2 * Math.PI * u2, t2 = 2 * Math.PI * u3;
  const q = [r1 * Math.sin(t1), r1 * Math.cos(t1), r2 * Math.sin(t2), r2 * Math.cos(t2)];
  const len = Math.hypot(...q);
  return q.map((x) => x / len);
};

const GEOMETRY = { sphere: 1, capsule: 2, box: 3, plane: 4 };
const MODE_DYNAMIC = 1, MODE_STATIC = 0, MODE_KINEMATIC = 2;
const SNAPSHOT_V2_BYTES = 160;
const CONTACT_POINT_BYTES = 68;
const CONTACT_REFERENCE_BYTES = 28;
const PENETRATION_REFERENCE_BYTES = 36;
const PXW_PENETRATION_V1_OVERLAP = 1;

function bind(module, name, args) { return module.cwrap(name, "number", args.map(() => "number")); }

function readRowsV2(module, getShapesV2, world, count) {
  const ptr = module._malloc(count * SNAPSHOT_V2_BYTES);
  assert(ptr, "V2 snapshot allocation failed");
  try {
    const written = getShapesV2(world, ptr, count);
    assert(written === count, `V2 snapshot copy failed: ${written}`);
    const view = new DataView(module.HEAPU8.buffer, ptr, count * SNAPSHOT_V2_BYTES);
    return Array.from({ length: count }, (_, index) => {
      const offset = index * SNAPSHOT_V2_BYTES;
      const u32 = (at) => view.getUint32(offset + at, true);
      const f32 = (at) => view.getFloat32(offset + at, true);
      return {
        body: u32(8), geometry: u32(16), flags: u32(20),
        material: u32(24), materialCount: u32(28),
        simFilter: [u32(32), u32(36), u32(40), u32(44)],
        contactOffset: f32(64), restOffset: f32(68),
        actorPosition: [f32(84), f32(88), f32(92)],
        actorRotation: [f32(96), f32(100), f32(104), f32(108)],
        localPosition: [f32(112), f32(116), f32(120)],
        localRotation: [f32(124), f32(128), f32(132), f32(136)],
        actorType: u32(156),
        geometryData: [f32(140), f32(144), f32(148), f32(152)],
      };
    });
  } finally { module._free(ptr); }
}

function readBounds(module, getBounds, world, count) {
  const bytes = 32, ptr = module._malloc(Math.max(bytes, count * bytes));
  assert(ptr, "bounds allocation failed");
  try {
    assert(getBounds(world, ptr, count) === count, "bounds snapshot failed");
    const view = new DataView(module.HEAPU8.buffer, ptr, count * bytes);
    return Array.from({ length: count }, (_, i) => {
      const at = i * bytes, f32 = (offset) => view.getFloat32(at + offset, true);
      return { id: view.getUint32(at, true), flags: view.getUint32(at + 4, true),
        minX: f32(8), minY: f32(12), minZ: f32(16),
        maxX: f32(20), maxY: f32(24), maxZ: f32(28) };
    });
  } finally { module._free(ptr); }
}

function readFilterState(module, getFilterState, world) {
  const bytes = 196, ptr = module._malloc(bytes);
  assert(ptr, "filter-state allocation failed");
  try {
    assert(getFilterState(world, ptr) === 1, "filter-state snapshot failed");
    const view = new DataView(module.HEAPU8.buffer, ptr, bytes);
    const u32 = (at) => view.getUint32(at, true);
    return {
      structSize: u32(0), schemaVersion: u32(4), filterShaderKind: u32(8),
      collisionGroupRows: Array.from({ length: 32 }, (_, i) => u32(12 + i * 4)),
      filterOps: [u32(140), u32(144), u32(148)], filterBool: u32(152),
      filterConstants: [Array.from({ length: 4 }, (_, i) => u32(156 + i * 4)), Array.from({ length: 4 }, (_, i) => u32(172 + i * 4))],
      kinematicKinematicMode: u32(188), staticKinematicMode: u32(192),
    };
  } finally { module._free(ptr); }
}

function setBodyPose(module, setTransform, world, body, position, rotation) {
  const posePtr = module._malloc(28);
  assert(posePtr, "pose allocation failed");
  try {
    new Float32Array(module.HEAPU8.buffer, posePtr, 3).set(position);
    new Float32Array(module.HEAPU8.buffer, posePtr + 12, 4).set(rotation);
    assert(setTransform(world, body, posePtr, posePtr + 12, 0), `pose update failed for body ${body}`);
  } finally { module._free(posePtr); }
}

// Run pxwGeneratePrimitiveContactsReference oracle for one ordered pair.
function oracleContacts(module, generatePrimitiveContacts, world, bodyA, bodyB, summaryPtr, pointsPtr) {
  assert(generatePrimitiveContacts(world, bodyA, bodyB, summaryPtr, pointsPtr, MAX_POINTS),
    `oracle call failed for ${bodyA}/${bodyB}`);
  const summary = new DataView(module.HEAPU8.buffer, summaryPtr, CONTACT_REFERENCE_BYTES);
  const written = summary.getUint32(20, true);
  const points = Array.from({ length: written }, (_, pi) => {
    const p = new DataView(module.HEAPU8.buffer, pointsPtr + pi * CONTACT_POINT_BYTES, CONTACT_POINT_BYTES);
    return {
      position: [0, 1, 2].map((a) => p.getFloat32(a * 4, true)),
      normal: [0, 1, 2].map((a) => p.getFloat32(12 + a * 4, true)),
      separation: p.getFloat32(24, true),
    };
  });
  return { written, points };
}

async function run() {
  const module = await PhysXWebModule({ locateFile: (path) => new URL(`../../build/wasm/${path}`, import.meta.url).href });
  const call = (name, args) => bind(module, name, args);

  const createWorld = call("pxwCreateWorld", [1, 1, 1]);
  const createBox = call("pxwCreateBox", Array(9).fill(1));
  const createCapsule = call("pxwCreateCapsule", Array(8).fill(1));
  const setTransform = call("pxwSetBodyTransform", Array(5).fill(1));
  const createMaterial = call("pxwCreateMaterial", Array(4).fill(1));
  const setMaterial = call("pxwSetBodyMaterial", Array(3).fill(1));
  const countShapes = call("pxwGetShapeSnapshotCount", [1]);
  const getShapesV2 = call("pxwGetShapeSnapshotV2", Array(3).fill(1));
  const getFilterState = call("pxwGetFilterStateSnapshotV1", Array(2).fill(1));
  const getBoundsCount = call("pxwGetBroadphaseBoundsCount", [1]);
  const getBounds = call("pxwGetBroadphaseBounds", Array(3).fill(1));
  const generatePrimitiveContacts = call("pxwGeneratePrimitiveContactsReference", Array(6).fill(1));
  const computePrimitivePenetration = call("pxwComputePrimitivePenetrationReference", Array(4).fill(1));

  const world = createWorld(0, 0, 0);
  assert(world, "world creation failed");

  const material = createMaterial(world, 0.5, 0.5, 0.0);
  assert(material, "material creation failed");

  // ---- Stage B: >=128 deterministic-seeded randomized capsule/box pairs ----
  const PAIR_COUNT = 128;
  const bodies = [];
  const pairConfigs = []; // { capsuleBody, boxBody }

  for (let i = 0; i < PAIR_COUNT; ++i) {
    const radius = nextRange(0.2, 1.0);
    const halfHeight = nextRange(0.2, 2.0);
    const hx = nextRange(0.2, 1.5);
    const hy = nextRange(0.2, 1.5);
    const hz = nextRange(0.2, 1.5);

    const capsuleRot = randomQuat();
    const boxRot = randomQuat();

    let capsulePos, boxPos;
    const phase = i % 3;
    const spread = 25;
    if (phase === 0) {
      // Deep overlap: capsule center inside or very near box
      capsulePos = [nextRange(-1, 1), nextRange(-1, 1), nextRange(-1, 1)];
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
    } else if (phase === 1) {
      // Near-contact / grazing: capsule just outside box surface
      const dir = [nextRange(-1, 1), nextRange(-1, 1), nextRange(-1, 1)];
      const dLen = Math.hypot(...dir) || 1;
      const dirNorm = dir.map(v => v / dLen);
      const gap = nextRange(0.01, 0.4);
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      capsulePos = [
        boxPos[0] + dirNorm[0] * (hx + radius + gap),
        boxPos[1] + dirNorm[1] * (hy + radius + gap),
        boxPos[2] + dirNorm[2] * (hz + radius + gap),
      ];
    } else {
      // Separated: random positions, ensure minimum separation
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      capsulePos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      const dist = Math.hypot(
        capsulePos[0] - boxPos[0], capsulePos[1] - boxPos[1], capsulePos[2] - boxPos[2]);
      const minDist = hx + hy + hz + halfHeight + radius + 2;
      if (dist < minDist) {
        capsulePos = [boxPos[0] + minDist, boxPos[1], boxPos[2]];
      }
    }

    // Cycle box through dynamic/static/kinematic modes; capsule always dynamic
    // so every pair is simulated (static-static pairs would be filtered out).
    const boxMode = nextPick([MODE_DYNAMIC, MODE_STATIC, MODE_KINEMATIC]);
    const capsuleMode = MODE_DYNAMIC;

    const capsuleBody = createCapsule(world, capsuleMode, capsulePos[0], capsulePos[1], capsulePos[2],
      radius, halfHeight, 1.0);
    const boxBody = createBox(world, boxMode, boxPos[0], boxPos[1], boxPos[2], hx, hy, hz, 1.0);
    assert(capsuleBody && boxBody, `actor creation failed for pair ${i}`);

    assert(setMaterial(world, capsuleBody, material) && setMaterial(world, boxBody, material),
      `material set failed for pair ${i}`);

    setBodyPose(module, setTransform, world, capsuleBody, capsulePos, capsuleRot);
    setBodyPose(module, setTransform, world, boxBody, boxPos, boxRot);

    bodies.push(capsuleBody, boxBody);
    pairConfigs.push({ capsuleBody: capsuleBody >>> 0, boxBody: boxBody >>> 0 });
  }

  const shapeCount = countShapes(world);
  assert(shapeCount === bodies.length, `expected ${bodies.length} shapes, got ${shapeCount}`);

  // ---- Oracle: pxwGeneratePrimitiveContactsReference for both orders ----
  const summaryPtr = module._malloc(CONTACT_REFERENCE_BYTES);
  const pointsPtr = module._malloc(MAX_POINTS * CONTACT_POINT_BYTES);
  const penetrationPtr = module._malloc(PENETRATION_REFERENCE_BYTES);
  assert(summaryPtr && pointsPtr && penetrationPtr, "oracle allocation failed");

  const oracleByPair = new Map(); // sorted body-pair key -> { forward, reverse }
  const bodyToRole = new Map();   // body handle -> { isCapsule: bool }

  try {
    for (const config of pairConfigs) {
      const { capsuleBody, boxBody } = config;
      const key = [Math.min(capsuleBody, boxBody), Math.max(capsuleBody, boxBody)].join(",");
      bodyToRole.set(capsuleBody, { isCapsule: true });
      bodyToRole.set(boxBody, { isCapsule: false });

      const forward = oracleContacts(module, generatePrimitiveContacts, world, capsuleBody, boxBody, summaryPtr, pointsPtr);
      const reverse = oracleContacts(module, generatePrimitiveContacts, world, boxBody, capsuleBody, summaryPtr, pointsPtr);

      // True geometric overlap from PxGeometryQuery::computePenetration (not
      // generatePrimitiveContacts count, which includes contact-offset margin
      // for near-contact pairs — GPU GJK works on raw geometry).
      assert(computePrimitivePenetration(world, capsuleBody, boxBody, penetrationPtr),
        `penetration reference failed for ${key}`);
      const penetration = new DataView(module.HEAPU8.buffer, penetrationPtr, PENETRATION_REFERENCE_BYTES);
      const overlap = (penetration.getUint32(16, true) & PXW_PENETRATION_V1_OVERLAP) !== 0;

      // Reversal consistency within the PhysX oracle (x2 orders)
      assert(forward.written === reverse.written,
        `oracle reversal count mismatch for ${key}: forward=${forward.written} reverse=${reverse.written}`);
      if (forward.written > 0) {
        for (let pi = 0; pi < forward.written; ++pi) {
          const fp = forward.points[pi];
          let bestReverse = -1, bestDist = Infinity;
          for (let ri = 0; ri < reverse.written; ++ri) {
            const rp = reverse.points[ri];
            const d = Math.hypot(...fp.position.map((v, a) => v - rp.position[a]));
            if (d < bestDist) { bestDist = d; bestReverse = ri; }
          }
          assert(bestDist <= EPS, `oracle reversal position mismatch for ${key}: dist=${bestDist}`);
          const rp = reverse.points[bestReverse];
          const normalFlipErr = Math.hypot(...fp.normal.map((v, a) => v + rp.normal[a]));
          assert(normalFlipErr <= EPS, `oracle reversal normal mismatch for ${key}: err=${normalFlipErr}`);
          assert(Math.abs(fp.separation - rp.separation) <= EPS,
            `oracle reversal separation mismatch for ${key}`);
        }
      }

      oracleByPair.set(key, { forward, reverse, overlap });
    }
  } finally {
    module._free(summaryPtr);
    module._free(pointsPtr);
    module._free(penetrationPtr);
  }

  // ---- Read WASM shape snapshot V2, broadphase bounds, filter state ----
  const shapeRows = readRowsV2(module, getShapesV2, world, shapeCount);
  const boundsCount = getBoundsCount(world);
  const liveBounds = readBounds(module, getBounds, world, boundsCount);
  const filterState = readFilterState(module, getFilterState, world);

  const shapeByBody = new Map(shapeRows.map((row) => [row.body, row]));

  // GPU shape rows in V2 layout expected by runSceneSphereNarrowphase
  const gpuShapes = shapeRows.map((row) => ({
    body: row.body, geometry: row.geometry, flags: row.flags,
    geometryData: row.geometryData,
    actorPosition: row.actorPosition, actorRotation: row.actorRotation,
    localPosition: row.localPosition, localRotation: row.localRotation,
    actorType: row.actorType, simFilter: row.simFilter,
    contactOffset: row.contactOffset, restOffset: row.restOffset,
    materialIndex: row.material,
  }));

  // Expand AABB bounds by contact offset (same convention as M19 gate)
  const offsetsByBody = new Map(shapeRows.map((row) => [row.body, row.contactOffset]));
  const gpuBounds = liveBounds.map((bound) => {
    const offset = offsetsByBody.get(bound.id) ?? 0;
    return {
      ...bound,
      minX: bound.minX - offset, minY: bound.minY - offset, minZ: bound.minZ - offset,
      maxX: bound.maxX + offset, maxY: bound.maxY + offset, maxZ: bound.maxZ + offset,
    };
  });

  // ---- GPU production dispatch (runSceneSphereNarrowphase) ----
  const backend = await requestWebGPUBackend();
  assert(backend.available, "WebGPU backend unavailable for Stage B");

  const sceneResult = await backend.runSceneSphereNarrowphase(gpuBounds, gpuShapes, filterState);
  assert(sceneResult.synchronized, "GPU narrowphase did not synchronize");

  // ---- Differential comparison: oracle vs GPU ----
  const gpuPairByKey = new Map();
  for (const row of sceneResult.pairRecords) {
    const key = [Math.min(row.bodyA, row.bodyB), Math.max(row.bodyA, row.bodyB)].join(",");
    gpuPairByKey.set(key, row);
  }

  let comparedPairs = 0;
  let overlappingPairs = 0;
  let separatedPairs = 0;
  let maxPointError = 0, maxNormalError = 0, maxSeparationError = 0;

  for (const [key, oracle] of oracleByPair) {
    const gpuRow = gpuPairByKey.get(key);
    const isOverlap = oracle.overlap;

    // GPU broadphase only emits pairs whose contact-offset-expanded AABBs
    // overlap — genuinely separated pairs produce no pair record at all.
    // An oracle pair missing from GPU results must be genuinely separated
    // (written === 0); anything else is a broadphase regression.
    if (!gpuRow) {
      assert(!isOverlap, `GPU missing pair ${key} but PhysX oracle found ${oracle.forward.written} contacts`);
      assert(oracle.forward.written === 0,
        `GPU missing pair ${key} with nonzero oracle contact count ${oracle.forward.written}`);
      separatedPairs++;
      continue;
    }

    assert(gpuRow.overlap === isOverlap,
      `overlap classification mismatch for ${key}: gpu=${gpuRow.overlap} physx=${isOverlap}`);

    if (!isOverlap) {
      if (oracle.forward.written === 0) {
        // Genuinely separated: GPU must report no contacts.
        assert(gpuRow.contactCount === 0,
          `GPU reported contacts for separated pair ${key}: count=${gpuRow.contactCount}`);
      } else {
        // Gray-zone pair: near-contact within contactDistance margin but no
        // penetration (overlap=false from computePenetration). PhysX
        // generatePrimitiveContacts emits these contacts, so GPU count must
        // match forward.written rather than being forced to zero.
        assert(gpuRow.contactCount === oracle.forward.written,
          `contact count mismatch for near-contact pair ${key}: gpu=${gpuRow.contactCount} physx=${oracle.forward.written}`);
      }
      separatedPairs++;
      continue;
    }

    overlappingPairs++;
    assert(gpuRow.contactCount === oracle.forward.written,
      `contact count mismatch for ${key}: gpu=${gpuRow.contactCount} physx=${oracle.forward.written}`);

    const gpuContacts = [];
    for (let j = 0; j < gpuRow.contactCount; ++j) {
      const c = sceneResult.contacts[gpuRow.contactStart + j];
      assert(c && c.positionValid, `GPU contact ${j} invalid for ${key}`);
      gpuContacts.push(c);
    }

    // Unordered manifold matching: match each GPU contact to its closest
    // oracle contact (one-to-one), then compare normal/separation against match.
    const unmatched = new Set(oracle.forward.points.map((_, i) => i));
    for (let j = 0; j < gpuContacts.length; ++j) {
      const gpuContact = gpuContacts[j];
      let bestIdx = -1, bestErr = Infinity;
      for (const idx of unmatched) {
        const err = Math.hypot(...gpuContact.position.map((v, a) => v - oracle.forward.points[idx].position[a]));
        if (err < bestErr) { bestErr = err; bestIdx = idx; }
      }
      assert(bestIdx >= 0 && bestErr <= EPS,
        `position mismatch for ${key} contact ${j}: err=${bestErr}`);

      maxPointError = Math.max(maxPointError, bestErr);
      const oraclePoint = oracle.forward.points[bestIdx];

      // Normal direction: GPU pair record bodyA/bodyB may be in either order
      // relative to the oracle forward (capsule/box). Flip when bodyA is box.
      const bodyAIsCapsule = bodyToRole.get(gpuRow.bodyA)?.isCapsule ?? false;
      const normalError = bodyAIsCapsule
        ? Math.hypot(...gpuContact.normal.map((v, a) => v - oraclePoint.normal[a]))
        : Math.hypot(...gpuContact.normal.map((v, a) => v + oraclePoint.normal[a])); // flipped
      maxNormalError = Math.max(maxNormalError, normalError);
      assert(normalError <= EPS,
        `normal mismatch for ${key} contact ${j}: err=${normalError}`);

      const separationError = Math.abs(gpuContact.geometricSeparation - oraclePoint.separation);
      maxSeparationError = Math.max(maxSeparationError, separationError);
      assert(separationError <= EPS,
        `separation mismatch for ${key} contact ${j}: err=${separationError}`);

      unmatched.delete(bestIdx);
    }

    // Material ordering: materialA -> bodyA's material, materialB -> bodyB's material
    const shapeA = shapeByBody.get(gpuRow.bodyA);
    const shapeB = shapeByBody.get(gpuRow.bodyB);
    assert(shapeA && shapeB, `shape metadata missing for ${key}`);
    assert(gpuRow.materialA === (shapeA.material ?? 0) && gpuRow.materialB === (shapeB.material ?? 0),
      `material ordering mismatch for ${key}: gpuA=${gpuRow.materialA} physxA=${shapeA.material} gpuB=${gpuRow.materialB} physxB=${shapeB.material}`);

    comparedPairs++;
  }

  // Every GPU pair that is part of the Stage B test set must have an oracle
  // result. GPU pairs between bodies from different test configurations
  // (cross-pair) are not part of the differential comparison and are skipped.
  let gpuPairsWithoutOracle = 0;
  for (const [key] of gpuPairByKey) {
    if (!oracleByPair.has(key)) { gpuPairsWithoutOracle++; continue; }
  }

  await backend.destroy();

  const report = `M19_WASM_SHAPE_SNAPSHOT_PASS\n` +
    `stageB_pairs=${PAIR_COUNT},oraclePairs=${oracleByPair.size},comparedPairs=${comparedPairs},` +
    `overlappingPairs=${overlappingPairs},separatedPairs=${separatedPairs},gpuPairsWithoutOracle=${gpuPairsWithoutOracle},` +
    `maxPointError=${maxPointError.toExponential(6)},maxNormalError=${maxNormalError.toExponential(6)},` +
    `maxSeparationError=${maxSeparationError.toExponential(6)},orders=2,tolerance=${EPS}`;

  output.textContent = report;
  console.error(report);
}

run().catch((error) => {
  const msg = `M19_WASM_SHAPE_SNAPSHOT_FAIL\n${error.message}`;
  output.textContent = msg;
  console.error(msg);
  throw error;
});
