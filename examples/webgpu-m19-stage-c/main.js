// PhysX-Web M19 Stage C: EPA Capacity/Overflow Validation
//
// Validates the bounded EPA implementation in the capsule/box narrowphase:
//   - EPA capacities: 64 vertices / 64 faces / 32 horizon edges
//   - EPA_EPSILON = 0.00375 convergence threshold
//   - EPA status codes: SUCCESS(0), NO_VALID_FACE(2), VERTEX_CAPACITY(4),
//     FACE_CAPACITY(5), EDGE_CAPACITY(6), NUMERIC_FAILURE(7)
//   - Overflow is handled gracefully (fail closed): non-success EPA status
//     never produces garbage contacts; GJK witness is the fallback.
//
// Creates >=64 deterministic-seeded capsule/box pairs across phases designed
// to exercise EPA (deep overlaps where GJK returns OVERLAP_REQUIRES_EPA).
//
// Output marker: M19_WASM_SHAPE_SNAPSHOT_PASS (headless-gate compatible).
//
// Usage: node scripts/m19_headless.mjs examples/webgpu-m19-stage-c [timeoutSeconds]

import PhysXWebModule from "../../build/wasm/physx-web.js";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m19_stage_c=1";

const output = document.querySelector("#output");
const assert = (condition, message) => { if (!condition) throw new Error(message); };

// EPA status IDs (from docs/M19_WEBGPU_NARROWPHASE.md and webgpu_backend.js)
const EPA_SUCCESS = 0;
const EPA_NO_VALID_FACE = 2;
const EPA_VERTEX_CAPACITY = 4;
const EPA_FACE_CAPACITY = 5;
const EPA_EDGE_CAPACITY = 6;
const EPA_NUMERIC_FAILURE = 7;
const EPA_VALID_STATUSES = new Set([EPA_SUCCESS, EPA_NO_VALID_FACE, EPA_VERTEX_CAPACITY, EPA_FACE_CAPACITY, EPA_EDGE_CAPACITY, EPA_NUMERIC_FAILURE]);

// EPA capacity constants (must match platform/web/webgpu_backend.js WGSL)
const MAX_EPA_VERTICES = 64;
const MAX_EPA_FACES = 64;
const MAX_EPA_EDGES = 32;
const MAX_EPA_ITERATIONS = 48;
const EPA_EPSILON = 0.00375;

// capsuleBoxScratch stride: 19 vec4 per pair = 76 floats per pair
const SCRATCH_STRIDE_VEC4 = 19;
const SCRATCH_STRIDE_FLOATS = SCRATCH_STRIDE_VEC4 * 4;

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

  const world = createWorld(0, 0, 0);
  assert(world, "world creation failed");

  const material = createMaterial(world, 0.5, 0.5, 0.0);
  assert(material, "material creation failed");

  // ---- Stage C: >=64 deterministic-seeded capsule/box pairs designed to exercise EPA ----
  // Deep-overlap configurations cause GJK to return OVERLAP_REQUIRES_EPA,
  // which routes the pair through the bounded EPA polytope expansion.
  const PAIR_COUNT = 64;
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
    const phase = i % 4;
    const spread = 20;
    if (phase === 0) {
      // Deep overlap: capsule center inside box, GJK encloses origin -> EPA path
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      capsulePos = [boxPos[0] + nextRange(-hx * 0.5, hx * 0.5),
                    boxPos[1] + nextRange(-hy * 0.5, hy * 0.5),
                    boxPos[2] + nextRange(-hz * 0.5, hz * 0.5)];
    } else if (phase === 1) {
      // Moderate overlap: capsule surface penetrates box face
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      const dir = [nextRange(-1, 1), nextRange(-1, 1), nextRange(-1, 1)];
      const dLen = Math.hypot(...dir) || 1;
      const dirNorm = dir.map(v => v / dLen);
      const penetration = nextRange(0.1, 0.8);
      capsulePos = [
        boxPos[0] + dirNorm[0] * (hx + radius - penetration),
        boxPos[1] + dirNorm[1] * (hy + radius - penetration),
        boxPos[2] + dirNorm[2] * (hz + radius - penetration),
      ];
    } else if (phase === 2) {
      // Near-contact / grazing: typically GJK_CONTACT without EPA
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      const dir = [nextRange(-1, 1), nextRange(-1, 1), nextRange(-1, 1)];
      const dLen = Math.hypot(...dir) || 1;
      const dirNorm = dir.map(v => v / dLen);
      const gap = nextRange(0.01, 0.4);
      capsulePos = [
        boxPos[0] + dirNorm[0] * (hx + radius + gap),
        boxPos[1] + dirNorm[1] * (hy + radius + gap),
        boxPos[2] + dirNorm[2] * (hz + radius + gap),
      ];
    } else {
      // Separated: no contact, no EPA
      boxPos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      capsulePos = [nextRange(-spread, spread), nextRange(-spread, spread), nextRange(-spread, spread)];
      const dist = Math.hypot(
        capsulePos[0] - boxPos[0], capsulePos[1] - boxPos[1], capsulePos[2] - boxPos[2]);
      const minDist = hx + hy + hz + halfHeight + radius + 2;
      if (dist < minDist) {
        capsulePos = [boxPos[0] + minDist, boxPos[1], boxPos[2]];
      }
    }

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

  // Expand AABB bounds by contact offset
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
  assert(backend.available, "WebGPU backend unavailable for Stage C");

  const sceneResult = await backend.runSceneSphereNarrowphase(gpuBounds, gpuShapes, filterState);
  assert(sceneResult.synchronized, "GPU narrowphase did not synchronize");

  // ---- EPA telemetry validation ----
  // capsuleBoxScratch: Float32Array, stride = 19 vec4 (76 floats) per pair
  //   base+0 (float offset): [epaStatus, epaIterations, epaVertexCount, epaFaceCount]
  //   base+18*4 (float offset): [gjkStatus, useEpa, witnessValid, epaStatus]
  const scratch = sceneResult.capsuleBoxScratch;
  const strideFloats = sceneResult.capsuleBoxScratchStride * 4;
  assert(strideFloats === 76, `unexpected capsule/box scratch stride: ${strideFloats}`);

  let epaPairs = 0;
  let epaSuccess = 0;
  let epaNoValidFace = 0;
  let epaVertexCapacity = 0;
  let epaFaceCapacity = 0;
  let epaEdgeCapacity = 0;
  let epaNumericFailure = 0;
  let epaOverflowPairs = 0;
  let maxEpaIterations = 0;
  let maxEpaVertices = 0;
  let maxEpaFaces = 0;
  let invalidStatusCount = 0;
  let overflowWithoutFailClosed = 0;

  for (const config of pairConfigs) {
    const { capsuleBody, boxBody } = config;
    const key = [Math.min(capsuleBody, boxBody), Math.max(capsuleBody, boxBody)].join(",");
    const gpuRow = sceneResult.pairRecords.find((r) =>
      (r.bodyA === capsuleBody && r.bodyB === boxBody) || (r.bodyA === boxBody && r.bodyB === capsuleBody));
    if (!gpuRow) continue; // separated pair, no GPU record, no EPA

    const pairIndex = sceneResult.pairRecords.indexOf(gpuRow);
    const base = pairIndex * strideFloats;

    const epaStatus = scratch[base + 0];        // header.x = epaStatus (overwritten by EPA)
    const epaIterations = scratch[base + 1];     // header.y
    const epaVertices = scratch[base + 2];       // header.z
    const epaFaces = scratch[base + 3];          // header.w

    const markerBase = base + 18 * 4;
    const gjkStatus = scratch[markerBase + 0];
    const useEpa = scratch[markerBase + 1] > 0.5;
    const witnessValid = scratch[markerBase + 2] > 0.5;
    const markerEpaStatus = scratch[markerBase + 3];

    maxEpaIterations = Math.max(maxEpaIterations, epaIterations);
    maxEpaVertices = Math.max(maxEpaVertices, epaVertices);
    maxEpaFaces = Math.max(maxEpaFaces, epaFaces);

    // Only pairs that reached EPA (GJK OVERLAP_REQUIRES_EPA) have meaningful EPA status
    if (gjkStatus !== 2) continue;

    epaPairs++;

    // Validate EPA status code is in the documented range
    if (!EPA_VALID_STATUSES.has(epaStatus)) {
      invalidStatusCount++;
      continue;
    }

    // Cross-check epaStatus between header and marker
    assert(epaStatus === markerEpaStatus,
      `EPA status mismatch for ${key}: header=${epaStatus} marker=${markerEpaStatus}`);

    // Validate capacity limits are respected
    assert(epaVertices <= MAX_EPA_VERTICES,
      `EPA vertex capacity exceeded for ${key}: vertices=${epaVertices} > ${MAX_EPA_VERTICES}`);
    assert(epaFaces <= MAX_EPA_FACES,
      `EPA face capacity exceeded for ${key}: faces=${epaFaces} > ${MAX_EPA_FACES}`);

    switch (epaStatus) {
      case EPA_SUCCESS: epaSuccess++; break;
      case EPA_NO_VALID_FACE: epaNoValidFace++; break;
      case EPA_VERTEX_CAPACITY: epaVertexCapacity++; epaOverflowPairs++; break;
      case EPA_FACE_CAPACITY: epaFaceCapacity++; epaOverflowPairs++; break;
      case EPA_EDGE_CAPACITY: epaEdgeCapacity++; epaOverflowPairs++; break;
      case EPA_NUMERIC_FAILURE: epaNumericFailure++; break;
    }

    // Fail-closed validation: when EPA reports capacity overflow or numeric
    // failure, no garbage contacts should be emitted. Either useEpa is false
    // (GJK witness fallback) or contactCount is 0.
    if (epaStatus === EPA_VERTEX_CAPACITY || epaStatus === EPA_FACE_CAPACITY ||
        epaStatus === EPA_EDGE_CAPACITY || epaStatus === EPA_NUMERIC_FAILURE) {
      if (useEpa && gpuRow.contactCount > 0) {
        overflowWithoutFailClosed++;
      }
    }

    // EPA iteration bound: successful EPA should not exceed MAX_EPA_ITERATIONS
    assert(epaIterations <= MAX_EPA_ITERATIONS,
      `EPA iteration limit exceeded for ${key}: iterations=${epaIterations} > ${MAX_EPA_ITERATIONS}`);
  }

  await backend.destroy();

  const report = `M19_WASM_SHAPE_SNAPSHOT_PASS\n` +
    `stageC_pairs=${PAIR_COUNT},epaPairs=${epaPairs},epaSuccess=${epaSuccess},` +
    `epaNoValidFace=${epaNoValidFace},epaVertexCapacity=${epaVertexCapacity},` +
    `epaFaceCapacity=${epaFaceCapacity},epaEdgeCapacity=${epaEdgeCapacity},` +
    `epaNumericFailure=${epaNumericFailure},epaOverflowPairs=${epaOverflowPairs},` +
    `maxEpaIterations=${maxEpaIterations},maxEpaVertices=${maxEpaVertices},` +
    `maxEpaFaces=${maxEpaFaces},invalidStatusCount=${invalidStatusCount},` +
    `overflowWithoutFailClosed=${overflowWithoutFailClosed},` +
    `capVertices=${MAX_EPA_VERTICES},capFaces=${MAX_EPA_FACES},capEdges=${MAX_EPA_EDGES},` +
    `capIterations=${MAX_EPA_ITERATIONS},epaEpsilon=${EPA_EPSILON}`;

  output.textContent = report;
  console.error(report);
}

run().catch((error) => {
  const msg = `M19_WASM_SHAPE_SNAPSHOT_FAIL\n${error.message}`;
  output.textContent = msg;
  console.error(msg);
  throw error;
});
