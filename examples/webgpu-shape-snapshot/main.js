import PhysXWebModule from "../../build/wasm/physx-web.js";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m19_pcm_support_gjk_epa_diagnostic=14";
import { cpuBroadphase, comparePairSets } from "../../platform/web/broadphase_reference.js";
import { M19_CAPSULE_BOX_PCM_ORACLE } from "../../tests/gpu/reference/m19_capsule_box_pcm_oracle.js";
import { M19_CAPSULE_BOX_REDUCTION_ORACLE } from "../../tests/gpu/reference/m19_capsule_box_reduction_oracle.js";
import { M19_CAPSULE_BOX_SAT_ORACLE } from "../../tests/gpu/reference/m19_capsule_box_sat_oracle.js";

const output = document.querySelector("#output");
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const normalize3 = (v) => { const length = Math.hypot(...v); return v.map((x) => Math.fround(x / length)); };
const quatMul = (a, b) => [a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1], a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0], a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3], a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2]];
const rotateQ = (q, v) => { const u = q.slice(0, 3), t = u.map((x, i) => 2 * (u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3])); return v.map((x, i) => x + q[3] * t[i] + (u[(i + 1) % 3] * t[(i + 2) % 3] - u[(i + 2) % 3] * t[(i + 1) % 3])); };
const composePose = (pose) => ({ position: pose.actorPosition.map((x, i) => x + rotateQ(pose.actorRotation, pose.localPosition)[i]), rotation: quatMul(pose.actorRotation, pose.localRotation) });
const inverseRotateQ = (q, v) => rotateQ([-q[0], -q[1], -q[2], q[3]], v);
const boxPointToCapsuleLocal = (pointBoxLocal, capsulePose, boxPose) => {
  const boxOffsetWorld = rotateQ(boxPose.rotation, pointBoxLocal);
  const world = boxPose.position.map((value, axis) => value + boxOffsetWorld[axis]);
  return inverseRotateQ(capsulePose.rotation, world.map((value, axis) => value - capsulePose.position[axis]));
};
const SNAPSHOT_V1_BYTES = 156;
const SNAPSHOT_BYTES = 160;
const FLAGS = { simulation: 1, trigger: 2, query: 4, dynamic: 16, kinematic: 32, supported: 64 };
const GEOMETRY = { sphere: 1, capsule: 2, box: 3, plane: 4 };

function bind(module, name, args) { return module.cwrap(name, "number", args.map(() => "number")); }
function readRows(module, getShapes, world, count, recordBytes = SNAPSHOT_BYTES) {
  const ptr = module._malloc(Math.max(recordBytes, count * recordBytes));
  assert(ptr, "WASM shape-row allocation failed");
  try {
    const written = getShapes(world, ptr, count);
    assert(written === count, `shape snapshot copy failed: ${written}`);
    const view = new DataView(module.HEAPU8.buffer, ptr, count * recordBytes);
    return Array.from({ length: count }, (_, index) => {
      const offset = index * recordBytes;
      const u32 = (at) => view.getUint32(offset + at, true);
      const f32 = (at) => view.getFloat32(offset + at, true);
      return { structSize: u32(0), version: u32(4), body: u32(8), shape: u32(12), geometry: u32(16), flags: u32(20),
        material: u32(24), materialCount: u32(28), simFilter: [u32(32), u32(36), u32(40), u32(44)],
        contactOffset: f32(64), restOffset: f32(68), staticFriction: f32(72), dynamicFriction: f32(76), restitution: f32(80),
        actorPosition: [f32(84), f32(88), f32(92)], actorRotation: [f32(96), f32(100), f32(104), f32(108)],
        localPosition: [f32(112), f32(116), f32(120)], localRotation: [f32(124), f32(128), f32(132), f32(136)],
        geometryData: [f32(140), f32(144), f32(148), f32(152)], actorType: recordBytes >= SNAPSHOT_BYTES ? u32(156) : 0 };
    });
  } finally { module._free(ptr); }
}

function readFilterState(module, getFilterState, world) {
  const bytes = 196, ptr = module._malloc(bytes);
  assert(ptr, "WASM filter-state allocation failed");
  try {
    assert(getFilterState(world, ptr) === 1, "filter-state snapshot failed");
    const view = new DataView(module.HEAPU8.buffer, ptr, bytes);
    const u32 = (at) => view.getUint32(at, true);
    return { structSize: u32(0), schemaVersion: u32(4), filterShaderKind: u32(8),
      collisionGroupRows: Array.from({ length: 32 }, (_, i) => u32(12 + i * 4)),
      filterOps: [u32(140), u32(144), u32(148)], filterBool: u32(152),
      filterConstants: [Array.from({ length: 4 }, (_, i) => u32(156 + i * 4)), Array.from({ length: 4 }, (_, i) => u32(172 + i * 4))],
      kinematicKinematicMode: u32(188), staticKinematicMode: u32(192) };
  } finally { module._free(ptr); }
}

function readBounds(module, getBounds, world, count) {
  const bytes = 32, ptr = module._malloc(Math.max(bytes, count * bytes));
  assert(ptr, "WASM bounds allocation failed");
  try {
    assert(getBounds(world, ptr, count) === count, "PxScene bounds snapshot failed");
    const view = new DataView(module.HEAPU8.buffer, ptr, count * bytes);
    return Array.from({ length: count }, (_, i) => {
      const at = i * bytes, f32 = (offset) => view.getFloat32(at + offset, true);
      return { id: view.getUint32(at, true), flags: view.getUint32(at + 4, true), minX: f32(8), minY: f32(12), minZ: f32(16),
        maxX: f32(20), maxY: f32(24), maxZ: f32(28) };
    });
  } finally { module._free(ptr); }
}

function cpuDefaultFilter(rows, state, pairs) {
  const byBody = new Map(rows.map((row) => [row.body, row]));
  const apply = (op, a, b) => a.map((value, lane) => {
    switch (op) {
      case 0: return value & b[lane];
      case 1: return value | b[lane];
      case 2: return value ^ b[lane];
      case 3: return (~(value & b[lane])) & 0xffff;
      case 4: return (~(value | b[lane])) & 0xffff;
      case 5: return (~(value ^ b[lane])) & 0xffff;
      case 6: return value & b[[2, 3, 0, 1][lane]];
      default: throw new Error(`unsupported PhysX filter operation ${op}`);
    }
  });
  return pairs.map(([bodyA, bodyB]) => {
    const a = byBody.get(bodyA), b = byBody.get(bodyB);
    assert(a && b, "CPU filter received a pair with no shape snapshot row");
    const triggerA = (a.flags & FLAGS.trigger) !== 0, triggerB = (b.flags & FLAGS.trigger) !== 0;
    const simulatedA = (a.flags & (FLAGS.simulation | FLAGS.trigger)) !== 0;
    const simulatedB = (b.flags & (FLAGS.simulation | FLAGS.trigger)) !== 0;
    if (!simulatedA || !simulatedB || (a.actorType === 1 && b.actorType === 1)) return 0;
    if (!(triggerA || triggerB)) {
      const ak = (a.flags & FLAGS.kinematic) !== 0, bk = (b.flags & FLAGS.kinematic) !== 0;
      if (((a.actorType === 1 && bk) || (b.actorType === 1 && ak)) && state.staticKinematicMode !== 0) return 0;
      if (ak && bk && state.kinematicKinematicMode !== 0) return 0;
    }
    if (triggerA || triggerB) return 2;
    const groupA = a.simFilter[0], groupB = b.simFilter[0];
    if (groupA >= 32 || groupB >= 32 || ((state.collisionGroupRows[groupA] >>> groupB) & 1) === 0) return 0;
    const toMask = (row) => [row.simFilter[2] & 0xffff, row.simFilter[2] >>> 16,
      row.simFilter[3] & 0xffff, row.simFilter[3] >>> 16];
    const left = apply(state.filterOps[0], toMask(a), state.filterConstants[0]);
    const right = apply(state.filterOps[1], toMask(b), state.filterConstants[1]);
    const combined = apply(state.filterOps[2], left, right);
    return combined.some((lane) => lane !== 0) === (state.filterBool !== 0) ? 1 : 0;
  });
}

async function run() {
  const module = await PhysXWebModule({ locateFile: (path) => new URL(`../../build/wasm/${path}`, import.meta.url).href });
  const call = (name, args) => bind(module, name, args);
  const createWorld = call("pxwCreateWorld", [1, 1, 1]);
  const createBox = call("pxwCreateBox", Array(9).fill(1));
  const createSphere = call("pxwCreateSphere", Array(7).fill(1));
  const createCapsule = call("pxwCreateCapsule", Array(8).fill(1));
  const createPlane = call("pxwCreatePlane", Array(7).fill(1));
  const setTransform = call("pxwSetBodyTransform", Array(5).fill(1));
  const createMaterial = call("pxwCreateMaterial", Array(4).fill(1));
  const setMaterial = call("pxwSetBodyMaterial", Array(3).fill(1));
  const setFilter = call("pxwSetBodyFilter", Array(4).fill(1));
  const setRawFilter = call("pxwSetBodySimulationFilterDataRaw", Array(6).fill(1));
  const setGroupCollision = call("pxwSetGroupCollisionFlag", Array(3).fill(1));
  const setMaskPolicy = call("pxwSetDefaultFilterMaskPolicy", Array(6).fill(1));
  const setTrigger = call("pxwSetBodyTrigger", Array(3).fill(1));
  const countShapes = call("pxwGetShapeSnapshotCount", [1]);
  const getShapes = call("pxwGetShapeSnapshot", Array(3).fill(1));
  const getShapesV2 = call("pxwGetShapeSnapshotV2", Array(3).fill(1));
  const getFilterState = call("pxwGetFilterStateSnapshotV1", Array(2).fill(1));
  const evaluateFilterReference = call("pxwEvaluateDefaultFilterReference", Array(4).fill(1));
  const getBoundsCount = call("pxwGetBroadphaseBoundsCount", [1]);
  const getBounds = call("pxwGetBroadphaseBounds", Array(3).fill(1));
  const stepWorld = call("pxwStep", Array(2).fill(1));
  const destroyBody = call("pxwDestroyBody", Array(2).fill(1));
  const destroyWorld = call("pxwDestroyWorld", [1]);
  const lastError = call("pxwGetLastError", []);
  const version = call("pxwGetShapeSnapshotVersion", []);
  const computePenetration = call("pxwComputeSpherePenetrationReference", Array(4).fill(1));
  const computePrimitivePenetration = call("pxwComputePrimitivePenetrationReference", Array(4).fill(1));
  const generatePrimitiveContacts = call("pxwGeneratePrimitiveContactsReference", Array(6).fill(1));
  let wasmContactReferenceReport = "", corpusReport = "m19Corpus=not-run", satFallbackReport = "m19SatFallback=not-run";
  const world = createWorld(0, 0, 0);
  assert(world && version() === 1, "shape snapshot world/version initialization failed");
  const bodies = [];
  try {
    const box = createBox(world, 0, 3, -2, 7, 1, 2, 3, 1);
    const sphere = createSphere(world, 1, -4, 1, 2, 0.75, 1);
    const capsule = createCapsule(world, 2, 0, 5, -1, 0.5, 1.25, 1);
    const plane = createPlane(world, 0, -3, 0, 0, 1, 0);
    bodies.push(box, sphere, capsule, plane);
    assert(bodies.every(Boolean), `shape actor creation failed: ${lastError()}`);
    const material = createMaterial(world, 0.3, 0.4, 0.2);
    assert(material && setMaterial(world, box, material) && setFilter(world, box, 0x12, 0x34) && setTrigger(world, box, 1),
      `shape material/filter/trigger setup failed: ${lastError()}`);
    const position = module._malloc(12), rotation = module._malloc(16);
    try {
      new Float32Array(module.HEAPU8.buffer, position, 3).set([3, -2, 7]);
      new Float32Array(module.HEAPU8.buffer, rotation, 4).set([0, 0, Math.SQRT1_2, Math.SQRT1_2]);
      assert(setTransform(world, box, position, rotation, 0), `rotated actor pose setup failed: ${lastError()}`);
    } finally { module._free(position); module._free(rotation); }

    const count = countShapes(world);
    assert(count === 4, `expected four shape rows, got ${count} (error=${lastError()})`);
    const tooSmall = module._malloc(SNAPSHOT_V1_BYTES);
    try {
      assert(getShapes(world, tooSmall, 1) === -1 && lastError() === 5, "undersized output did not report PXW_BUFFER_TOO_SMALL");
    } finally { module._free(tooSmall); }
    const rows = readRows(module, getShapes, world, count, SNAPSHOT_V1_BYTES);
    const row = (body) => rows.find((entry) => entry.body === body);
    const b = row(box), s = row(sphere), c = row(capsule), p = row(plane);
    assert(b && s && c && p, "body/shape IDs were missing or unstable");
    assert(rows.every((entry) => entry.structSize === SNAPSHOT_V1_BYTES && entry.version === 1 && entry.shape === entry.body),
      "V1 record size/version or one-shape identity contract mismatch");
    assert(b.geometry === GEOMETRY.box && (b.flags & FLAGS.supported) && (b.flags & FLAGS.trigger) &&
      !(b.flags & FLAGS.simulation) && (b.flags & FLAGS.query) && b.material === material && b.materialCount === 1 &&
      b.simFilter[0] === 0x12 && b.simFilter[1] === 0x34 && near(b.staticFriction, 0.3) &&
      near(b.dynamicFriction, 0.4) && near(b.restitution, 0.2) && near(b.actorPosition[0], 3) &&
      near(b.actorRotation[2], Math.SQRT1_2) && near(b.localPosition[0], 0) && near(b.localRotation[3], 1) &&
      near(b.geometryData[0], 1) && near(b.geometryData[1], 2) && near(b.geometryData[2], 3), "box metadata mismatch");
    assert(s.geometry === GEOMETRY.sphere && (s.flags & FLAGS.supported) && (s.flags & FLAGS.dynamic) &&
      s.material === 0 && near(s.geometryData[0], 0.75), "sphere metadata mismatch");
    assert(c.geometry === GEOMETRY.capsule && (c.flags & FLAGS.supported) && (c.flags & FLAGS.dynamic) &&
      (c.flags & FLAGS.kinematic) && near(c.geometryData[0], 0.5) && near(c.geometryData[1], 1.25), "capsule metadata mismatch");
    assert(p.geometry === GEOMETRY.plane && !(p.flags & FLAGS.supported) && p.geometryData.every((v) => v === 0),
      "unsupported plane was not explicitly identified without a pointer payload");

    assert(destroyBody(world, sphere), "body destruction failed");
    const replacement = createSphere(world, 0, 9, 0, 0, 2, 1);
    assert(replacement && replacement !== sphere, "generation did not change on body-slot reuse");
    const contactA = createSphere(world, 0, 100, 0, 0, 0.5, 1);
    const contactB = createSphere(world, 0, 100.5, 0, 0, 0.5, 1);
      const offsetWithin = createSphere(world, 0, 130, 0, 0, 0.5, 1);
      const offsetBoundary = createSphere(world, 0, 0, 0, 0, 0.5, 1);
    const offsetBeyond = createSphere(world, 0, 153, 0, 0, 0.5, 1);
    assert(contactA && contactB && offsetWithin && offsetBoundary && offsetBeyond, "WASM PhysX contact-reference actors failed to initialize");
    bodies.push(contactA, contactB, offsetWithin, offsetBoundary, offsetBeyond);
    const contactSummary = module._malloc(28), contactArray = module._malloc(255 * 68);
    assert(contactSummary && contactArray, "WASM contact-reference output allocation failed");
    try {
      assert(generatePrimitiveContacts(world, contactA, contactB, contactSummary, contactArray, 255),
        `PxGenerateContacts WASM reference failed: ${lastError()}`);
      const summary = new DataView(module.HEAPU8.buffer, contactSummary, 28);
      const total = summary.getUint32(16, true), written = summary.getUint32(20, true), contactFlags = summary.getUint32(24, true);
      const point = new DataView(module.HEAPU8.buffer, contactArray, 68);
      const normal = [point.getFloat32(12, true), point.getFloat32(16, true), point.getFloat32(20, true)];
      assert(summary.getUint32(0, true) === 28 && summary.getUint32(4, true) === 1 &&
        summary.getUint32(8, true) === contactA && summary.getUint32(12, true) === contactB &&
        total > 0 && written === total && (contactFlags & 2) !== 0 && near(Math.hypot(...normal), 1) &&
        point.getFloat32(24, true) < 0 && [0, 4, 8, 12, 16, 20, 24].every((at) => Number.isFinite(point.getFloat32(at, true))),
        "PxGenerateContacts returned malformed sphere contact points in WASM");
      assert(generatePrimitiveContacts(world, contactA, contactB, contactSummary, 0, 0), "zero-capacity contact query failed");
      const truncated = new DataView(module.HEAPU8.buffer, contactSummary, 28);
      assert(truncated.getUint32(16, true) === total && truncated.getUint32(20, true) === 0 &&
        (truncated.getUint32(24, true) & 1) !== 0, "PxGenerateContacts truncation status/count mismatch");
      assert(generatePrimitiveContacts(world, contactA, replacement, contactSummary, 0, 0), "separated contact query failed");
      const separated = new DataView(module.HEAPU8.buffer, contactSummary, 28);
      assert(separated.getUint32(16, true) === 0 && (separated.getUint32(24, true) & 2) !== 0,
        "PxGenerateContacts fabricated contacts for separated spheres");
      const offsetPairs = [[offsetWithin, createSphere(world, 0, 131.03, 0, 0, 0.5, 1), "within"],
        [offsetBoundary, createSphere(world, 0, 1.04, 0, 0, 0.5, 1), "boundary"],
        [offsetBeyond, createSphere(world, 0, 154.0501, 0, 0, 0.5, 1), "beyond"]];
      for (const [bodyA, bodyB, label] of offsetPairs) {
        assert(bodyB, `WASM ${label}-contactOffset actor failed to initialize`); bodies.push(bodyB);
        assert(generatePrimitiveContacts(world, bodyA, bodyB, contactSummary, contactArray, 255),
          `PxGenerateContacts ${label}-contactOffset reference failed: ${lastError()}`);
        const offsetView = new DataView(module.HEAPU8.buffer, contactSummary, 28);
        const points = offsetView.getUint32(16, true);
        assert((label === "within" ? points > 0 : points === 0),
          `PxGenerateContacts contactOffset gate mismatch at ${label}: ${points} points`);
        if (label === "within") {
          const separation = new DataView(module.HEAPU8.buffer, contactArray, 68).getFloat32(24, true);
          assert(separation > 0 && Math.abs(separation - 0.03) < 2e-4,
            `PxGenerateContacts lost geometric separation at ${label}: ${separation}`);
        }
      }
      const primitiveSpecs = [
        ["sphere", "sphere", [0, 0, 0], [0.5, 0, 0]], ["sphere", "box", [0, 0, 0], [0.2, 0, 0]],
        ["box", "sphere", [0, 0, 0], [0.2, 0, 0]], ["box", "box", [0, 0, 0], [0.5, 0, 0]],
        ["sphere", "capsule", [0, 0, 0], [0.2, 0, 0]], ["capsule", "sphere", [0, 0, 0], [0.2, 0, 0]],
        ["capsule", "capsule", [0, 0, 0], [0, 0.4, 0]], ["capsule", "box", [0, 0, 0], [0.2, 0, 0]],
        ["box", "capsule", [0, 0, 0], [0.2, 0, 0]],
      ];
      const createPrimitive = (type, x, y, z) => type === "sphere" ? createSphere(world, 0, x, y, z, 0.5, 1) :
        type === "capsule" ? createCapsule(world, 0, x, y, z, 0.4, 0.8, 1) : createBox(world, 0, x, y, z, 0.75, 0.75, 0.75, 1);
      const primitiveBodies = [];
      try {
        for (const [index, [typeA, typeB, offsetA, offsetB]] of primitiveSpecs.entries()) {
          const origin = 200 + index * 10;
          const bodyA = createPrimitive(typeA, origin + offsetA[0], offsetA[1], offsetA[2]);
          const bodyB = createPrimitive(typeB, origin + offsetB[0], offsetB[1], offsetB[2]);
          assert(bodyA && bodyB, `PxGenerateContacts WASM fixture creation failed for ${typeA}/${typeB}`);
          primitiveBodies.push(bodyA, bodyB);
          assert(generatePrimitiveContacts(world, bodyA, bodyB, contactSummary, contactArray, 255),
            `PxGenerateContacts WASM pair failed for ${typeA}/${typeB}: ${lastError()}`);
          const pairSummary = new DataView(module.HEAPU8.buffer, contactSummary, 28);
          const pairPoints = pairSummary.getUint32(16, true), pairWritten = pairSummary.getUint32(20, true);
          assert(pairPoints > 0 && pairWritten === pairPoints && (pairSummary.getUint32(24, true) & 2) !== 0,
            `PxGenerateContacts returned no bounded contact points for ${typeA}/${typeB}`);
          const pairPoint = new DataView(module.HEAPU8.buffer, contactArray, 68);
          const pairNormal = [pairPoint.getFloat32(12, true), pairPoint.getFloat32(16, true), pairPoint.getFloat32(20, true)];
          assert(near(Math.hypot(...pairNormal), 1, 1e-3) && Number.isFinite(pairPoint.getFloat32(24, true)),
            `PxGenerateContacts returned malformed ${typeA}/${typeB} contact data`);
        }
      } finally { for (const body of primitiveBodies) destroyBody(world, body); }
      wasmContactReferenceReport = `WASM_PxGenerateContacts=pass,spherePoints:${total},orderedPrimitivePairs:9,zeroCapacityTruncation:pass,separated:pass,contactOffset=within,equal-excluded,beyond:pass`;
    } finally { module._free(contactArray); module._free(contactSummary); }
    assert(destroyBody(world, contactA) && destroyBody(world, contactB), "WASM contact-reference actors did not clean up");
    const reusedRows = readRows(module, getShapes, world, countShapes(world), SNAPSHOT_V1_BYTES);
    assert(!reusedRows.some((entry) => entry.body === sphere) && reusedRows.some((entry) => entry.body === replacement),
      "snapshot retained a stale body/shape ID after slot reuse");
    assert(destroyBody(world, replacement), "replacement actor destruction failed");
    bodies.push(replacement);

    let penetrationReport = "";
    let supportMappingReport = "";
    let gjkDiagnosticReport = "";
    let epaDiagnosticReport = "";
    let featureSelectionReport = "";
    // Reuse the existing world: the scalar WASM ABI intentionally exposes a
    // single live-world slot, so a second world would test pool limits instead.
    const contactWorld = world;
    const contactBodies = [];
    let backend;
    try {
      const a = createSphere(contactWorld, 0, 0, 0, 0, 1, 1);
      const b = createSphere(contactWorld, 0, 1.25, 0, 0, 1, 1);
      const touching = createSphere(contactWorld, 0, 2, 0, 0, 1, 1);
      const far = createSphere(contactWorld, 0, 5, 0, 0, 0.5, 1);
      const unsupportedBox = createBox(contactWorld, 0, 0, 0, 0, 1, 1, 1, 1);
      const filterDynamic = createSphere(contactWorld, 1, -15, 0, 0, 0.5, 1);
      const filterDynamic2 = createSphere(contactWorld, 1, -18, 0, 0, 0.5, 1);
      const triggerDynamic = createSphere(contactWorld, 1, -12, 0, 0, 0.5, 1);
      const filterBox = createBox(contactWorld, 1, -22, 0, 0, 1, 1, 1, 1);
      const filterCapsule = createCapsule(contactWorld, 1, -25, 0, 0, 0.4, 0.8, 1);
      const capsuleBox = createBox(contactWorld, 1, -28, 0, 0, 0.75, 0.75, 0.75, 1);
      const sceneContactSphereA = createSphere(contactWorld, 1, 400, 0, 0, 0.5, 1);
      const sceneContactSphereB = createSphere(contactWorld, 0, 400.5, 0, 0, 0.5, 1);
      contactBodies.push(a, b, touching, far, unsupportedBox, filterDynamic, filterDynamic2, triggerDynamic,
        filterBox, filterCapsule, capsuleBox, sceneContactSphereA, sceneContactSphereB);
      bodies.push(...contactBodies);
      assert(contactBodies.every(Boolean) && setTrigger(contactWorld, triggerDynamic, 1), "M19 reference actor creation failed");
      const contactCount = countShapes(contactWorld);
      const contactShapes = readRows(module, getShapes, contactWorld, contactCount, SNAPSHOT_V1_BYTES);
      const pairs = [[a, b], [a, touching], [a, far], [b, touching], [touching, far], [unsupportedBox, a]];
      const cpuReferences = [];
      const refPtr = module._malloc(36);
      assert(refPtr, "penetration reference allocation failed");
      try {
        for (const [bodyA, bodyB] of pairs) {
          const ok = computePenetration(contactWorld, bodyA, bodyB, refPtr);
          if (!ok) {
            assert(lastError() === 6, `unsupported native reference pair returned ${lastError()}, not PXW_UNSUPPORTED_FEATURE`);
            cpuReferences.push({ bodyA, bodyB, supported: false });
            continue;
          }
          const view = new DataView(module.HEAPU8.buffer, refPtr, 36);
          cpuReferences.push({ bodyA: view.getUint32(8, true), bodyB: view.getUint32(12, true), supported: true,
            overlap: (view.getUint32(16, true) & 1) !== 0,
            depenetration: [view.getFloat32(20, true), view.getFloat32(24, true), view.getFloat32(28, true)],
            penetrationDepth: view.getFloat32(32, true) });
        }
      } finally { module._free(refPtr); }

      backend = await requestWebGPUBackend();
      assert(backend.available, `WebGPU unavailable for M19 differential: ${backend.unavailableReason}`);
      const liveCapsuleSegment = [[1.29999995, 0.5, 0], [-0.300000012, 0.5, 0]];
      const liveBoxHalfExtents = [0.75, 0.75, 0.75];
      const supportDirections = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) supportDirections.push(normalize3([x, y, z]));
      supportDirections.push(...[[1, 1e-5, 0], [-1, 1e-5, 0], [1e-5, 1, 0], [-1e-5, 1, 0]].map(normalize3));
      const supportGpu = await backend.runCapsuleBoxSupportDiagnostic({
        capsuleSegment: liveCapsuleSegment, boxHalfExtents: liveBoxHalfExtents, directions: supportDirections,
      });
      const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const supportCpu = supportDirections.map((direction) => ({
        capsuleCoreSupport: dot3(liveCapsuleSegment[0], direction) > dot3(liveCapsuleSegment[1], direction)
          ? liveCapsuleSegment[0] : liveCapsuleSegment[1],
        boxCoreSupport: liveBoxHalfExtents.map((extent, axis) => direction[axis] > 0 ? extent : -extent),
      }));
      let maximumSupportError = 0;
      for (let i = 0; i < supportCpu.length; ++i) for (const key of ["capsuleCoreSupport", "boxCoreSupport"]) {
        const error = Math.hypot(...supportCpu[i][key].map((value, axis) => value - supportGpu.outputs[i][key][axis]));
        maximumSupportError = Math.max(maximumSupportError, error);
      }
      assert(supportGpu.outputs.length === supportDirections.length && supportGpu.synchronized && maximumSupportError <= 1e-6,
        `M19 support-map GPU/CPU mismatch: n=${supportGpu.outputs.length}/${supportDirections.length} max=${maximumSupportError}`);
      supportMappingReport = `capsuleBoxSupportMapping=pass,directions:${supportDirections.length},space:${supportGpu.coordinateSpace},capsuleCoreOnly:true,maxPointError:${maximumSupportError}`;
      output.textContent = `M19_SUPPORT_MAPPING_PASS\n${supportMappingReport}\nM19_GJK_RUNNING`;
      const liveGjk = await backend.runCapsuleBoxGjkDiagnostic({
        capsuleSegment: liveCapsuleSegment, boxHalfExtents: liveBoxHalfExtents,
        initialSearchDirection: [-299.5, 0.5, 0], capsuleRadius: 0.4, contactDistance: 0.04, maxIterations: 32,
      });
      assert(liveGjk.status === "OVERLAP_REQUIRES_EPA" && liveGjk.epaRequired && liveGjk.iterations <= 32 &&
        liveGjk.simplexSize === 4 && liveGjk.finalDirection.every(Number.isFinite),
        `M19 live GJK gate failed: ${JSON.stringify(liveGjk)}`);
      let maxSimplexDecompositionError = 0;
      liveGjk.simplexVertices.forEach((vertex, index) => {
        const reconstructed = vertex.supportA.map((value, axis) => value - vertex.supportB[axis]);
        maxSimplexDecompositionError = Math.max(maxSimplexDecompositionError, Math.hypot(...reconstructed.map((value, axis) => value - vertex.minkowski[axis])));
        assert(vertex.coordinateSpace === "GJK_RELATIVE_SUPPORT_SPACE (live fixture: BOX_LOCAL)", `GJK simplex vertex ${index} missing coordinate-space label`);
      });
      assert(maxSimplexDecompositionError <= 1e-5, `GJK support-pair reconstruction failed: ${maxSimplexDecompositionError}`);
      gjkDiagnosticReport = `capsuleBoxGjkDiagnostic=pass,status:${liveGjk.status},iterations:${liveGjk.iterations},simplex:${liveGjk.simplexSize},epaRequired:${liveGjk.epaRequired},directionSpace:${liveGjk.directionSpace},seedSource:${liveGjk.seedSource},maxMminusAminusB:${maxSimplexDecompositionError},simplexVertices:${JSON.stringify(liveGjk.simplexVertices)}`;
      output.textContent = `M19_SUPPORT_MAPPING_PASS\n${supportMappingReport}\nM19_GJK_PASS\n${gjkDiagnosticReport}\nM19_EPA_RUNNING`;
      const liveEpa = await backend.runCapsuleBoxEpaDiagnostic({
        capsuleSegment: liveCapsuleSegment, boxHalfExtents: liveBoxHalfExtents, gjk: liveGjk, maxIterations: 48,
      });
      const epaTargetA = [-0.145161271, 0.5, 0], epaTargetB = [-0.14516142, 0.75, 8.94069672e-8];
      const epaTargetNormal = [0, 1, 0], epaTargetPenetration = -0.25;
      const witnessAError = Math.hypot(...liveEpa.witnessA.map((value, axis) => value - epaTargetA[axis]));
      const witnessBError = Math.hypot(...liveEpa.witnessB.map((value, axis) => value - epaTargetB[axis]));
      const normalVectorError = Math.hypot(...liveEpa.normal.map((value, axis) => value - epaTargetNormal[axis]));
      const normalDot = Math.max(-1, Math.min(1, liveEpa.normal.reduce((sum, value, axis) => sum + value * epaTargetNormal[axis], 0)));
      const normalAngleDegrees = Math.acos(normalDot) * 180 / Math.PI;
      const penetrationError = Math.abs(liveEpa.signedPenetration - epaTargetPenetration);
      assert(liveEpa.status === "EPA_SUCCESS", `M19 live EPA did not converge: ${JSON.stringify(liveEpa)}`);
      assert(witnessAError <= 1e-5 && witnessBError <= 1e-5 && normalVectorError <= 1e-5 && normalAngleDegrees <= 0.1 && penetrationError <= 1e-5,
        `M19 live EPA PhysX parity failed: A=${witnessAError},B=${witnessBError},N=${normalVectorError}/${normalAngleDegrees}deg,D=${penetrationError} result=${JSON.stringify(liveEpa)}`);
      epaDiagnosticReport = `capsuleBoxEpaDiagnostic=pass,status:${liveEpa.status},iterations:${liveEpa.iterations},vertices:${liveEpa.finalVertexCount},faces:${liveEpa.finalFaceCount},face:${JSON.stringify(liveEpa.closestFace)},barycentrics:${JSON.stringify(liveEpa.barycentrics)},barycentricSum:${liveEpa.barycentricSum},witnessA:${JSON.stringify(liveEpa.witnessA)},witnessAError:${witnessAError},witnessB:${JSON.stringify(liveEpa.witnessB)},witnessBError:${witnessBError},normal:${JSON.stringify(liveEpa.normal)},internalMinkowskiNormal:${JSON.stringify(liveEpa.closestFace.minkowskiOutwardNormal)},normalVectorError:${normalVectorError},normalAngleDegrees:${normalAngleDegrees},penetration:${liveEpa.signedPenetration},penetrationError:${penetrationError},space:${liveEpa.coordinateSpace},epsilon:${liveEpa.epsilon},limits:${JSON.stringify(liveEpa.limits)},duplicate:${liveEpa.duplicateSupportHandling},iterationLog:${JSON.stringify(liveEpa.iterationLog)}`;
      const liveFeature = await backend.runCapsuleBoxReferenceFeatureDiagnostic({
        boxHalfExtents: liveBoxHalfExtents, witnessBox: liveEpa.witnessB,
        penetrationNormal: liveEpa.normal, tolerance: 0.05,
      });
      assert(liveFeature.featureIndex === 4 && liveFeature.firstPassFace === 4 &&
        Math.abs(liveFeature.minimumEligiblePlaneDistance) <= 1e-5 &&
        liveFeature.selectedBoxLocalNormal.every((value, axis) => Math.abs(value - [0, 1, 0][axis]) <= 1e-6),
        `M19 native reference-feature selection mismatch: ${JSON.stringify(liveFeature)}`);
      featureSelectionReport = `capsuleBoxReferenceFeature=pass,algorithm:${liveFeature.algorithm},face:${liveFeature.featureIndex},firstPass:${liveFeature.firstPassFace},normal:${JSON.stringify(liveFeature.selectedBoxLocalNormal)},witness:${JSON.stringify(liveEpa.witnessB)},planeDistances:${JSON.stringify(liveFeature.planeDistanceByNativeFace)}`;
      const liveFaceContacts = await backend.runCapsuleBoxFaceContactDiagnostic({ capsuleSegment: liveCapsuleSegment,
        boxHalfExtents: liveBoxHalfExtents, contactNormal: liveEpa.normal, faceIndex: liveFeature.featureIndex,
        capsuleRadius: 0.4, contactDistance: 0.04 });
      const liveFaceExpected = { pointA: [-0.3, 0.5, 0], pointB: [-0.3, 0.75, 0], normal: [0, 1, 0], penetration: -0.25, endpointIndex: 1 };
      assert(liveFaceContacts.count === 1 && liveFaceContacts.contacts.length === 1 &&
        Math.hypot(...liveFaceContacts.contacts[0].pointABoxLocal.map((value, axis) => value - liveFaceExpected.pointA[axis])) <= 1e-5 &&
        Math.hypot(...liveFaceContacts.contacts[0].pointBBoxLocal.map((value, axis) => value - liveFaceExpected.pointB[axis])) <= 1e-5 &&
        Math.hypot(...liveFaceContacts.contacts[0].normalBoxLocal.map((value, axis) => value - liveFaceExpected.normal[axis])) <= 1e-6 &&
        Math.abs(liveFaceContacts.contacts[0].penetration - liveFaceExpected.penetration) <= 1e-5 &&
        liveFaceContacts.contacts[0].endpointIndex === liveFaceExpected.endpointIndex,
        `M19 PhysX VF reference-face candidate mismatch: ${JSON.stringify(liveFaceContacts)}`);
      featureSelectionReport += `,vfFaceCandidates:${liveFaceContacts.count},vfCandidate:${JSON.stringify(liveFaceContacts.contacts[0])}`;
      const liveEdgeContacts = await backend.runCapsuleBoxEdgeContactDiagnostic({ capsuleSegment: liveCapsuleSegment,
        boxHalfExtents: liveBoxHalfExtents, contactNormal: liveEpa.normal, faceIndex: liveFeature.featureIndex,
        capsuleRadius: 0.4, contactDistance: 0.04 });
      const liveEdgeExpected = { pointA: [0.75, 0.5, 0], pointB: [0.75, 0.75, 0], normal: [0, 1, 0], penetration: -0.25,
        edgeOrdinal: 3, hullVertexStart: 2, hullVertexEnd: 6 };
      assert(liveEdgeContacts.count === 1 && liveEdgeContacts.contacts.length === 1 &&
        Math.hypot(...liveEdgeContacts.contacts[0].pointABoxLocal.map((value, axis) => value - liveEdgeExpected.pointA[axis])) <= 1e-5 &&
        Math.hypot(...liveEdgeContacts.contacts[0].pointBBoxLocal.map((value, axis) => value - liveEdgeExpected.pointB[axis])) <= 1e-5 &&
        Math.hypot(...liveEdgeContacts.contacts[0].normalBoxLocal.map((value, axis) => value - liveEdgeExpected.normal[axis])) <= 1e-6 &&
        Math.abs(liveEdgeContacts.contacts[0].penetration - liveEdgeExpected.penetration) <= 1e-5 &&
        liveEdgeContacts.contacts[0].edgeOrdinal === liveEdgeExpected.edgeOrdinal &&
        liveEdgeContacts.contacts[0].hullVertexStart === liveEdgeExpected.hullVertexStart &&
        liveEdgeContacts.contacts[0].hullVertexEnd === liveEdgeExpected.hullVertexEnd,
        `M19 PhysX EE edge candidate mismatch: ${JSON.stringify(liveEdgeContacts)}`);
      featureSelectionReport += `,eeFaceEdges:${liveEdgeContacts.count},eeCandidate:${JSON.stringify(liveEdgeContacts.contacts[0])}`;
      const filterPairs = [[filterDynamic, unsupportedBox], [filterDynamic, box], [box, unsupportedBox], [capsule, unsupportedBox],
        [filterDynamic, filterDynamic2], [filterDynamic, capsule], [triggerDynamic, filterDynamic], [triggerDynamic, box]];
      const referencePointer = module._malloc(20);
      const policyC0 = module._malloc(16), policyC1 = module._malloc(16);
      assert(referencePointer && policyC0 && policyC1, "filter snapshot/reference allocation failed");
      const readFilterStateNow = () => readFilterState(module, getFilterState, contactWorld);
      const writeMaskPolicy = (state) => {
        new Uint32Array(module.HEAPU8.buffer, policyC0, 4).set(state.filterConstants[0]);
        new Uint32Array(module.HEAPU8.buffer, policyC1, 4).set(state.filterConstants[1]);
        assert(setMaskPolicy(...[...state.filterOps, state.filterBool, policyC0, policyC1]), "PhysX filter-policy setter failed");
      };
      const compareFilterRun = async (label, pairsForRun = filterPairs) => {
        const filterRows = readRows(module, getShapesV2, contactWorld, countShapes(contactWorld));
        assert(filterRows.every((row) => row.structSize === SNAPSHOT_BYTES && row.version === 2 && [1, 2].includes(row.actorType)),
          "v2 shape snapshot layout/actor type mismatch");
        const state = readFilterStateNow();
        assert(state.structSize === 196 && state.schemaVersion === 1 && state.filterShaderKind === 1,
          "default filter state v1 layout or shader classification mismatch");
        const cpu = cpuDefaultFilter(filterRows, state, pairsForRun);
        const native = [];
        for (const [bodyA, bodyB] of pairsForRun) {
          assert(evaluateFilterReference(contactWorld, bodyA, bodyB, referencePointer), `PhysX filter oracle failed in ${label}`);
          native.push(new DataView(module.HEAPU8.buffer, referencePointer, 20).getUint32(8, true));
        }
        assert(cpu.every((value, i) => value === native[i]), `snapshot CPU filter differs from PxDefaultSimulationFilterShader in ${label}: ${cpu}/${native}`);
        const gpuShapes = filterRows.map((row) => ({ ...row, simulationFilter: row.simFilter }));
        const gpu = await backend.runDefaultFilter(gpuShapes, state, pairsForRun);
        assert(gpu.synchronized && gpu.classifications.length === pairsForRun.length, `WebGPU filter failed to synchronize in ${label}`);
        assert(gpu.classifications.every((row, i) => row.bodyA === pairsForRun[i][0] && row.bodyB === pairsForRun[i][1] && row.classification === cpu[i]),
          `WebGPU filter differs from CPU/native reference in ${label}: ${gpu.classifications.map((r) => r.classification)}/${cpu}`);
        if (label.startsWith("filter-op-")) return { label, classifications: cpu };
        const expected = label === "groups-mask-accept" ? [1, 2, 0, 0, 0, 0, 2, 2] :
          label === "group-pair-disabled" ? [0, 2, 0, 0, 0, 0, 2, 2] :
          label === "groups-mask-reject" ? [0, 2, 0, 0, 1, 1, 2, 2] : [1, 2, 0, 0, 1, 1, 2, 2];
        assert(cpu.every((value, i) => value === expected[i]), `filter fixture classification changed in ${label}: ${cpu}/${expected}`);
        return { label, classifications: cpu };
      };
      const setBodyPose = (body, position, rotation = [0, 0, 0, 1]) => {
        const posePtr = module._malloc(28);
        assert(posePtr, "filter/narrowphase pose allocation failed");
        try {
          new Float32Array(module.HEAPU8.buffer, posePtr, 3).set(position);
          new Float32Array(module.HEAPU8.buffer, posePtr + 12, 4).set(rotation);
          assert(setTransform(contactWorld, body, posePtr, posePtr + 12, 0), "filter/narrowphase pose update failed");
        } finally { module._free(posePtr); }
      };
      let filterDiffs;
      const originalFilterState = readFilterStateNow();
      try {
        assert(originalFilterState.filterOps.every((op) => op === 0) && originalFilterState.filterBool === 0 &&
          originalFilterState.filterConstants.flat().every((value) => value === 0), "unexpected initial PxDefaultSimulationFilterShader globals");
        assert(setRawFilter(contactWorld, filterDynamic, 1, 0x12345678, 0, 0) && setRawFilter(contactWorld, unsupportedBox, 0, 0xabcdef01, 0, 0),
          "raw filter-word setup failed");
        filterDiffs = [await compareFilterRun("default")];
        assert(setGroupCollision(1, 0, 0), "group-pair disable failed");
        filterDiffs.push(await compareFilterRun("group-pair-disabled"));
        assert(setGroupCollision(1, 0, 1), "group-pair enable failed");
        assert(setRawFilter(contactWorld, filterDynamic, 1, 0x12345678, 1, 0) && setRawFilter(contactWorld, unsupportedBox, 0, 0xabcdef01, 1, 0),
          "group-mask filter-word setup failed");
        const rejectedMaskState = { ...originalFilterState, filterConstants: [[1, 0, 0, 0], [1, 0, 0, 0]] };
        new Uint32Array(module.HEAPU8.buffer, policyC0, 4).set(rejectedMaskState.filterConstants[0]);
        new Uint32Array(module.HEAPU8.buffer, policyC1, 4).set(rejectedMaskState.filterConstants[1]);
        assert(setMaskPolicy(0, 0, 0, 0, policyC0, policyC1), "mask reject policy setup failed");
        filterDiffs.push(await compareFilterRun("groups-mask-reject"));
        assert(setMaskPolicy(0, 0, 0, 1, policyC0, policyC1), "mask accept policy setup failed");
        filterDiffs.push(await compareFilterRun("groups-mask-accept"));

        // Exercise each upstream PxFilterOp in each of its three positions,
        // including SWAP_AND and reversed pair order against PhysX itself.
        const opC0 = [3, 2, 1, 4], opC1 = [5, 1, 4, 2];
        assert(setRawFilter(contactWorld, filterDynamic, 1, 0x12345678, 0x00030005, 0x00070009) &&
          setRawFilter(contactWorld, unsupportedBox, 0, 0xabcdef01, 0x00010007, 0x0009000b), "filter-op data setup failed");
        new Uint32Array(module.HEAPU8.buffer, policyC0, 4).set(opC0);
        new Uint32Array(module.HEAPU8.buffer, policyC1, 4).set(opC1);
        for (let slot = 0; slot < 3; ++slot) for (let op = 0; op <= 6; ++op) {
          const ops = [0, 0, 0]; ops[slot] = op;
          assert(setMaskPolicy(...[...ops, 0, policyC0, policyC1]), `filter operation setup failed: slot=${slot} op=${op}`);
          filterDiffs.push(await compareFilterRun(`filter-op-${slot}-${op}`, [[filterDynamic, unsupportedBox], [unsupportedBox, filterDynamic]]));
        }

        // Cross-stage gate: a geometrically overlapping pair rejected by
        // PhysX filtering must never reach sphere narrowphase.
        writeMaskPolicy(originalFilterState);
        assert(setRawFilter(contactWorld, filterDynamic, 1, 0, 0, 0) &&
          setRawFilter(contactWorld, filterDynamic2, 0, 0, 0, 0), "cross-stage raw filter setup failed");
        setBodyPose(filterDynamic, [0, 0, 0]); setBodyPose(filterDynamic2, [0.5, 0, 0]);
        assert(setGroupCollision(1, 0, 0), "cross-stage group disable failed");
        const crossRowsV2 = readRows(module, getShapesV2, contactWorld, countShapes(contactWorld));
        const crossState = readFilterStateNow();
        const crossGpuFilter = await backend.runDefaultFilter(crossRowsV2.map((row) => ({ ...row, simulationFilter: row.simFilter })), crossState, [[filterDynamic, filterDynamic2]]);
        assert(crossGpuFilter.classifications[0].classification === 0, "overlapping filtered pair was not rejected before narrowphase");
        const crossRowsV1 = readRows(module, getShapes, contactWorld, countShapes(contactWorld), SNAPSHOT_V1_BYTES);
        const filteredGeometry = await backend.runSphereNarrowphase(crossRowsV1, []);
        assert(filteredGeometry.contacts.length === 0, "filtered overlap reached narrowphase output");

        assert(setGroupCollision(1, 0, 1), "cross-stage group enable failed");
        setBodyPose(filterDynamic2, [3, 0, 0]);
        const acceptedSeparatedFilter = await backend.runDefaultFilter(
          readRows(module, getShapesV2, contactWorld, countShapes(contactWorld)).map((row) => ({ ...row, simulationFilter: row.simFilter })),
          readFilterStateNow(), [[filterDynamic, filterDynamic2]]);
        assert(acceptedSeparatedFilter.classifications[0].classification === 1, "separated pair was not accepted by filtering");
        const separatedGeometry = await backend.runSphereNarrowphase(
          readRows(module, getShapes, contactWorld, countShapes(contactWorld), SNAPSHOT_V1_BYTES), [[filterDynamic, filterDynamic2]]);
        assert(separatedGeometry.contacts.length === 1 && !separatedGeometry.contacts[0].overlap,
          "accepted separated pair incorrectly produced a contact");

        setBodyPose(filterDynamic2, [0.5, 0, 0]);
        const acceptedOverlapFilter = await backend.runDefaultFilter(
          readRows(module, getShapesV2, contactWorld, countShapes(contactWorld)).map((row) => ({ ...row, simulationFilter: row.simFilter })),
          readFilterStateNow(), [[filterDynamic, filterDynamic2]]);
        assert(acceptedOverlapFilter.classifications[0].classification === 1, "overlapping pair was not accepted by filtering");
        const overlapGeometry = await backend.runSphereNarrowphase(
          readRows(module, getShapes, contactWorld, countShapes(contactWorld), SNAPSHOT_V1_BYTES), [[filterDynamic, filterDynamic2]]);
        assert(overlapGeometry.contacts.length === 1 && overlapGeometry.contacts[0].overlap,
          "accepted overlapping pair did not reach narrowphase");
        const penetrationPtr = module._malloc(36);
        try {
          assert(computePenetration(contactWorld, filterDynamic, filterDynamic2, penetrationPtr), "cross-stage PhysX penetration reference failed");
          const expectedDepth = new DataView(module.HEAPU8.buffer, penetrationPtr, 36).getFloat32(32, true);
          assert(near(overlapGeometry.contacts[0].penetrationDepth, expectedDepth, 1e-5), "cross-stage contact differs from PhysX penetration reference");
        } finally { module._free(penetrationPtr); }
        filterDiffs.push({ label: "filter-before-narrowphase", filteredOverlap: "no-narrowphase-output",
          acceptedSeparated: "no-contact", acceptedOverlap: "PhysX-depth-match" });
      } finally {
        setGroupCollision(1, 0, (originalFilterState.collisionGroupRows[1] >>> 0) & 1);
        writeMaskPolicy(originalFilterState);
        setRawFilter(contactWorld, filterDynamic, 0, 0, 0, 0); setRawFilter(contactWorld, unsupportedBox, 0, 0, 0, 0);
        module._free(policyC1); module._free(policyC0); module._free(referencePointer);
      }
      const emptyProbe = await backend.runSphereNarrowphase(contactShapes, []);
      assert(emptyProbe.synchronized && emptyProbe.contacts.length === 0, "M19 empty-pair input did not synchronize as an empty result");
      let invalidPairRejected = false;
      try { await backend.runSphereNarrowphase(contactShapes, [[a, 0xffffffff]]); }
      catch (error) { invalidPairRejected = error instanceof TypeError; }
      assert(invalidPairRejected, "M19 invalid body handle was not rejected before dispatch");
      const gpu = await backend.runSphereNarrowphase(contactShapes, pairs);
      assert(gpu.synchronized && gpu.contacts.length === pairs.length, "M19 GPU output did not synchronize or cover candidate pairs");
      const contactDiffs = [];
      for (let i = 0; i < pairs.length; ++i) {
        const expected = cpuReferences[i], actual = gpu.contacts[i];
        assert(actual.bodyA === pairs[i][0] && actual.bodyB === pairs[i][1], `M19 output IDs changed at pair ${i}`);
        assert(actual.supported === expected.supported, `M19 support classification differs at pair ${i}`);
        if (!expected.supported) continue;
        assert(actual.overlap === expected.overlap, `M19 overlap differs from PxGeometryQuery at pair ${i}: GPU=${actual.overlap} PhysX=${expected.overlap} depth=${expected.penetrationDepth}`);
        if (expected.overlap) {
          const normalError = Math.hypot(...actual.depenetration.map((value, axis) => value - expected.depenetration[axis]));
          const depthError = Math.abs(actual.penetrationDepth - expected.penetrationDepth);
          assert(normalError <= 1e-5 && depthError <= 1e-5, `M19 PhysX reference mismatch at pair ${i}: n=${normalError} depth=${depthError}`);
          contactDiffs.push({ pair: pairs[i], depth: actual.penetrationDepth, normalError, depthError });
        }
      }
      setBodyPose(filterDynamic, [100, 0, 0]); setBodyPose(filterDynamic2, [101.5, 0, 0]);
      assert(stepWorld(contactWorld, 1 / 60), "live PhysX scene step before M18/M19 failed");
      setBodyPose(filterDynamic, [201.25, 0, 0]); setBodyPose(unsupportedBox, [200, 0, 0]); setBodyPose(filterBox, [200.5, 0, 0]);
      setBodyPose(filterDynamic2, [300.5, 0.75, 0]); setBodyPose(capsule, [300, 0, 0]);
      setBodyPose(filterCapsule, [300.5, 0.5, 0]); setBodyPose(capsuleBox, [300, 0, 0]);
      const randomScenePairs = [], randomScenePairKeys = new Set();
      let randomSeed = 0x19c0ffee;
      const randomUnit = () => { randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0; return randomSeed / 0x100000000; };
      for (let i = 0; i < 32; ++i) {
        const radiusA = 0.2 + randomUnit() * 0.8, radiusB = 0.2 + randomUnit() * 0.8;
        let direction = [randomUnit() * 2 - 1, randomUnit() * 2 - 1, randomUnit() * 2 - 1];
        let directionLength = Math.hypot(...direction);
        while (directionLength < 0.1) { direction = [randomUnit() * 2 - 1, randomUnit() * 2 - 1, randomUnit() * 2 - 1]; directionLength = Math.hypot(...direction); }
        direction = direction.map((value) => value / directionLength);
        const distance = (radiusA + radiusB) * (0.35 + randomUnit() * 0.5), origin = 1000 + i * 5;
        const bodyA = createSphere(contactWorld, 1, origin, 0, 0, radiusA, 1);
        const bodyB = createSphere(contactWorld, 0, origin + direction[0] * distance, direction[1] * distance, direction[2] * distance, radiusB, 1);
        assert(bodyA && bodyB, `random sphere contact fixture ${i} failed to initialize`);
        contactBodies.push(bodyA, bodyB); randomScenePairs.push([bodyA, bodyB]);
        randomScenePairKeys.add([bodyA, bodyB].sort((a, b) => a - b).join(":"));
      }
      const reverseContactCapsule = createCapsule(contactWorld, 1, 500, 0, 0, 0.4, 0.8, 1);
      const reverseContactSphere = createSphere(contactWorld, 0, 500.5, 0.75, 0, 0.5, 1);
      assert(reverseContactCapsule && reverseContactSphere, "reverse-order capsule/sphere fixtures failed to initialize");
      contactBodies.push(reverseContactCapsule, reverseContactSphere);
      const offsetSphereA = createSphere(contactWorld, 1, 600, 0, 0, 0.5, 1);
      const offsetSphereB = createSphere(contactWorld, 0, 601.03, 0, 0, 0.5, 1);
      assert(offsetSphereA && offsetSphereB, "contactOffset sphere fixtures failed to initialize");
      contactBodies.push(offsetSphereA, offsetSphereB);
      const interiorSphereBoxCases = [
        { name: "center", center: [700, 0, 0], sphere: [700, 0, 0], radius: 0.2, rotation: [0, 0, 0, 1] },
        { name: "near-face", center: [710, 0, 0], sphere: [710, 0.95, 0], radius: 0.2, rotation: [0, 0, 0, 1] },
        { name: "near-edge", center: [720, 0, 0], sphere: [720, 0.95, 0.95], radius: 0.2, rotation: [0, 0, 0, 1] },
        { name: "near-corner", center: [730, 0, 0], sphere: [730, 0.95, 0.95, 0.95], radius: 0.2, rotation: [0, 0, 0, 1] },
        { name: "deep", center: [740, 0, 0], sphere: [740, 0, 0], radius: 0.4, rotation: [0, 0, 0, 1] },
        { name: "rotated", center: [750, 0, 0], sphere: [750.25, 0.1, -0.2], radius: 0.25,
          rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] },
      ];
      const interiorSphereBoxPairKeys = new Set();
      for (const fixture of interiorSphereBoxCases) {
        const [x, y, z] = fixture.sphere;
        const sphereBody = createSphere(contactWorld, 1, x, y, z, fixture.radius, 1);
        const boxBody = createBox(contactWorld, 0, ...fixture.center, 1, 1, 1, 1);
        assert(sphereBody && boxBody, `sphere/box ${fixture.name} reference fixtures failed to initialize`);
        setBodyPose(boxBody, fixture.center, fixture.rotation);
        contactBodies.push(sphereBody, boxBody); interiorSphereBoxPairKeys.add([sphereBody, boxBody].sort((a, b) => a - b).join(":"));
      }
      const offsetPrimitiveCases = [
        { name: "sphere/capsule", x: 800, a: createSphere(contactWorld, 1, 800, 0.93, 0, 0.5, 1),
          b: createCapsule(contactWorld, 0, 800, 0, 0, 0.4, 0.8, 1), separation: 0.03 },
        { name: "capsule/capsule", x: 820, a: createCapsule(contactWorld, 1, 820, 0, 0, 0.4, 0.8, 1),
          b: createCapsule(contactWorld, 0, 820, 0.83, 0, 0.4, 0.6, 1), separation: 0.03 },
        { name: "sphere/box", x: 840, a: createSphere(contactWorld, 1, 840, 1.03, 0, 0.5, 1),
          b: createBox(contactWorld, 0, 840, 0, 0, 0.5, 0.5, 0.5, 1), separation: 0.03 },
        { name: "box/box", x: 860, a: createBox(contactWorld, 1, 860, 1.03, 0, 0.5, 0.5, 0.5, 1),
          b: createBox(contactWorld, 0, 860, 0, 0, 0.5, 0.5, 0.5, 1), separation: 0.03 },
      ];
      assert(offsetPrimitiveCases.every((fixture) => fixture.a && fixture.b), "non-sphere contactOffset fixtures failed to initialize");
      for (const fixture of offsetPrimitiveCases) contactBodies.push(fixture.a, fixture.b);

      const capsuleAxisToY = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
      const quarterTurnAroundY = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
      const capsuleBoxOracleFixtures = [
        { name: "side-face", feature: "capsule-side/box-face", capsule: [0.98, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "parallel-face", feature: "capsule-axis-parallel-to-box-face", capsule: [0.98, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "endcap-face", feature: "capsule-endcap/box-face", capsule: [0, 1.47, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "near-perpendicular-face", feature: "capsule-axis-nearly-perpendicular-to-box-face", capsule: [0, 1.47, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "endcap-edge", feature: "capsule-endcap/box-edge", capsule: [0.98, 1.47, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "side-edge", feature: "capsule-side/box-edge", capsule: [0.98, 0.98, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "parallel-edge", feature: "capsule-axis-parallel-to-box-edge", capsule: [0.98, 0.98, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "near-parallel-edge", feature: "capsule-axis-near-parallel-to-box-edge", capsule: [0.98, 0.98, 0],
          rotation: [0, 0, Math.sin((Math.PI / 2 - 0.01) / 2), Math.cos((Math.PI / 2 - 0.01) / 2)], halfHeight: 0.8 },
        { name: "corner", feature: "capsule/box-corner", capsule: [0.88, 0.88, 0.88], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "crossing", feature: "capsule-crossing-box", capsule: [0, 0, 0], rotation: quarterTurnAroundY, halfHeight: 1.1 },
        { name: "centerline-inside", feature: "capsule-centerline-contained-by-box", capsule: [0, 0, 0], halfHeight: 0.1 },
        { name: "deep", feature: "deep-capsule-box-penetration", capsule: [0.1, 0, 0], halfHeight: 0.8 },
        { name: "shallow", feature: "shallow-capsule-box-penetration", capsule: [1.14, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "contact-offset", feature: "contactOffset-only", origin: 16, capsule: [1.18, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8, expectedGap: 0.03 },
        { name: "offset-below-boundary", feature: "contactOffset-just-below", origin: 24, capsule: [1.1899, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8, expectedGap: 0.0399 },
        { name: "offset-boundary", feature: "contactOffset-equality", origin: 32, capsule: [1.19, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8, expectedGap: 0.04 },
        { name: "offset-above-boundary", feature: "contactOffset-just-above", origin: 40, capsule: [1.1901, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8, expectedGap: 0.0401 },
        { name: "offset-beyond", feature: "contactOffset-beyond", origin: 48, capsule: [1.2, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "rotated-capsule", feature: "rotated-capsule/axis-aligned-box", capsule: [0.9, 0, 0], rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], halfHeight: 0.8 },
        { name: "rotated-box", feature: "capsule/rotated-box", capsule: [0.9, 0, 0], boxRotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], halfHeight: 0.8 },
        { name: "both-rotated", feature: "rotated-capsule/rotated-box", capsule: [0.9, 0, 0], rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], boxRotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], halfHeight: 0.8 },
        { name: "known-live-one-vs-two", feature: "primary-live-GPU-1-vs-PhysX-2-regression", origin: 300, reuseExisting: true,
          capsule: [0.5, 0.5, 0], halfHeight: 0.8 },
        { name: "separated", feature: "separated-capsule-box", capsule: [2, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        { name: "far-origin", feature: "translated-far-from-origin", origin: 131072, capsule: [0.98, 0, 0], rotation: capsuleAxisToY, halfHeight: 0.8 },
        ...M19_CAPSULE_BOX_SAT_ORACLE.map((fixture) => ({ name: fixture.name, feature: "PhysX overlap-SAT fallback", origin: 3000,
          capsule: fixture.capsule.offset, rotation: fixture.capsule.rotation, halfHeight: fixture.capsule.halfHeight })),
      ];
      const capsuleBoxOracle = [];
      let capsuleBoxOffsetReference, capsuleBoxSeparatedReference;
      const capsuleBoxSummaryPtr = module._malloc(28), capsuleBoxPointPtr = module._malloc(255 * 68);
      assert(capsuleBoxSummaryPtr && capsuleBoxPointPtr, "capsule/box oracle allocation failed");
      try {
        for (let i = 0; i < capsuleBoxOracleFixtures.length; ++i) {
          const fixture = capsuleBoxOracleFixtures[i], origin = fixture.origin ?? 1200 + i * 8;
          const capsuleBody = fixture.reuseExisting ? filterCapsule :
            createCapsule(contactWorld, 1, origin + fixture.capsule[0], fixture.capsule[1], fixture.capsule[2], 0.4, fixture.halfHeight, 1);
          const boxBody = fixture.reuseExisting ? capsuleBox : createBox(contactWorld, 0, origin, 0, 0, 0.75, 0.75, 0.75, 1);
          assert(capsuleBody && boxBody, `capsule/box oracle actors failed for ${fixture.name}`);
          setBodyPose(capsuleBody, [origin + fixture.capsule[0], fixture.capsule[1], fixture.capsule[2]], fixture.rotation);
          setBodyPose(boxBody, [origin, 0, 0], fixture.boxRotation);
          if (!fixture.reuseExisting) contactBodies.push(capsuleBody, boxBody);
          const pairOracleStart = capsuleBoxOracle.length;
          for (const reversed of [false, true]) {
            const bodyA = reversed ? boxBody : capsuleBody, bodyB = reversed ? capsuleBody : boxBody;
            assert(generatePrimitiveContacts(contactWorld, bodyA, bodyB, capsuleBoxSummaryPtr, capsuleBoxPointPtr, 255),
              `PxGenerateContacts capsule/box oracle failed for ${fixture.name} reversed=${reversed}: ${lastError()}`);
            const summary = new DataView(module.HEAPU8.buffer, capsuleBoxSummaryPtr, 28);
            const count = summary.getUint32(16, true);
            const points = Array.from({ length: count }, (_, pointIndex) => {
              const point = new DataView(module.HEAPU8.buffer, capsuleBoxPointPtr + pointIndex * 68, 68);
              return { position: [0, 1, 2].map((axis) => point.getFloat32(axis * 4, true)),
                normal: [0, 1, 2].map((axis) => point.getFloat32(12 + axis * 4, true)), separation: point.getFloat32(24, true) };
            });
          capsuleBoxOracle.push({ name: fixture.name, feature: fixture.feature, order: reversed ? "box/capsule" : "capsule/box",
            capsuleBody: capsuleBody >>> 0, boxBody: boxBody >>> 0, count, points });
          }
          const forward = capsuleBoxOracle[pairOracleStart], reverse = capsuleBoxOracle[pairOracleStart + 1];
          assert(forward.count === reverse.count, `PxGenerateContacts pair reversal changed count for ${fixture.name}`);
          const unmatchedReversePoints = new Set(reverse.points.map((_, index) => index));
          for (const point of forward.points) {
            let reverseIndex = -1, reverseDistance = Infinity;
            for (const index of unmatchedReversePoints) {
              const candidate = reverse.points[index];
              const distance = Math.hypot(...point.position.map((value, axis) => value - candidate.position[axis]));
              if (distance < reverseDistance) { reverseIndex = index; reverseDistance = distance; }
            }
            const reversePoint = reverse.points[reverseIndex];
            assert(Math.hypot(...point.position.map((value, axis) => value - reversePoint.position[axis])) < 1e-5 &&
              Math.hypot(...point.normal.map((value, axis) => value + reversePoint.normal[axis])) < 1e-5 &&
              Math.abs(point.separation - reversePoint.separation) < 1e-5,
              `PxGenerateContacts pair reversal changed point/normal/separation for ${fixture.name}`);
            unmatchedReversePoints.delete(reverseIndex);
          }
        }
        capsuleBoxOffsetReference = capsuleBoxOracle.find((row) => row.name === "contact-offset" && row.order === "capsule/box");
        capsuleBoxSeparatedReference = capsuleBoxOracle.find((row) => row.name === "separated" && row.order === "capsule/box");
        const capsuleBoxOffsetBelow = capsuleBoxOracle.find((row) => row.name === "offset-below-boundary" && row.order === "capsule/box");
        const capsuleBoxOffsetBoundary = capsuleBoxOracle.find((row) => row.name === "offset-boundary" && row.order === "capsule/box");
        const capsuleBoxOffsetAbove = capsuleBoxOracle.find((row) => row.name === "offset-above-boundary" && row.order === "capsule/box");
        const capsuleBoxOffsetBeyond = capsuleBoxOracle.find((row) => row.name === "offset-beyond" && row.order === "capsule/box");
        const knownLiveCapsuleBox = capsuleBoxOracle.find((row) => row.name === "known-live-one-vs-two" && row.order === "capsule/box");
        const knownLiveCapsuleBoxReverse = capsuleBoxOracle.find((row) => row.name === "known-live-one-vs-two" && row.order === "box/capsule");
        assert(capsuleBoxOffsetReference?.count > 0 && capsuleBoxOffsetReference.points.every((point) =>
          point.separation > 0 && point.separation < 0.04) && capsuleBoxSeparatedReference?.count === 0,
          "capsule/box PxGenerateContacts contactOffset-only or separated fixture did not match the intended classification");
        assert(capsuleBoxOffsetBelow?.count > 0 && capsuleBoxOffsetBoundary?.count > 0 &&
          capsuleBoxOffsetAbove?.count === 0 && capsuleBoxOffsetBeyond?.count === 0,
          `capsule/box PhysX contactOffset boundary semantics differ: below=${capsuleBoxOffsetBelow?.count},equal=${capsuleBoxOffsetBoundary?.count},above=${capsuleBoxOffsetAbove?.count},beyond=${capsuleBoxOffsetBeyond?.count}`);
        assert(knownLiveCapsuleBox?.count === 2 && knownLiveCapsuleBoxReverse?.count === 2,
          `primary live capsule/box 1-vs-2 PhysX fixture changed: ${JSON.stringify([knownLiveCapsuleBox, knownLiveCapsuleBoxReverse])}`);
      } finally { module._free(capsuleBoxPointPtr); module._free(capsuleBoxSummaryPtr); }
      const liveBounds = readBounds(module, getBounds, contactWorld, getBoundsCount(contactWorld));
      const liveShapeRows = readRows(module, getShapesV2, contactWorld, countShapes(contactWorld));
      const liveShapeByBody = new Map(liveShapeRows.map((row) => [row.body, row]));
      for (const oracleRow of capsuleBoxOracle) {
        const capsuleShape = liveShapeByBody.get(oracleRow.capsuleBody), boxShape = liveShapeByBody.get(oracleRow.boxBody);
        assert(capsuleShape && boxShape, `capsule/box oracle snapshot metadata missing for ${oracleRow.name}`);
        oracleRow.capsule = { pose: { actorPosition: capsuleShape.actorPosition, actorRotation: capsuleShape.actorRotation,
          localPosition: capsuleShape.localPosition, localRotation: capsuleShape.localRotation }, radius: capsuleShape.geometryData[0],
          halfHeight: capsuleShape.geometryData[1] };
        oracleRow.box = { pose: { actorPosition: boxShape.actorPosition, actorRotation: boxShape.actorRotation,
          localPosition: boxShape.localPosition, localRotation: boxShape.localRotation }, halfExtents: boxShape.geometryData.slice(0, 3) };
        oracleRow.contactOffsetSum = capsuleShape.contactOffset + boxShape.contactOffset;
        if (capsuleBoxOracleFixtures.find((fixture) => fixture.name === oracleRow.name)?.expectedGap !== undefined) {
          const fixture = capsuleBoxOracleFixtures.find((item) => item.name === oracleRow.name);
          oracleRow.intendedGap = fixture.expectedGap;
          oracleRow.computedAxisGap = Math.abs(capsuleShape.actorPosition[0] - boxShape.actorPosition[0]) -
            capsuleShape.geometryData[0] - boxShape.geometryData[0];
          assert(Math.abs(oracleRow.computedAxisGap - fixture.expectedGap) < 5e-6,
            `capsule/box controlled offset fixture geometry differs from target for ${oracleRow.name}: ${JSON.stringify(oracleRow)}`);
        }
        oracleRow.internalStage = "not instrumented by PxGenerateContacts recorder; output feature path is inferred from checked-in PCM source";
      }
      // M19 test-only corpus runner. Geometry is derived from the same captured
      // browser oracle poses; the status table is the freshly traced native
      // 48-row classification (both orders are canonicalized by PCM). The two
      // overlap-SAT fixtures are tested separately below with their own trace.
      window.__m19CorpusDiagnostic = { phase: "started" };
      const nativeCorpusStatus = ["GJK_CONTACT","GJK_CONTACT","EPA_CONTACT","EPA_CONTACT","GJK_CONTACT","GJK_CONTACT","GJK_CONTACT","GJK_CONTACT","GJK_CONTACT","EPA_CONTACT","EPA_CONTACT","EPA_CONTACT","GJK_CONTACT","GJK_CONTACT","GJK_CONTACT","GJK_CONTACT","GJK_NON_INTERSECT","GJK_NON_INTERSECT","EPA_CONTACT","EPA_CONTACT","EPA_CONTACT","EPA_CONTACT","GJK_NON_INTERSECT","GJK_CONTACT"];
      // Native Release trace, same 24 fixture IDs and both PxGenerateContacts
      // argument orders. Null face means PhysX exits before feature selection.
      const mapNativeToWgsl = { GJK_NON_INTERSECT: "SEPARATED", GJK_CONTACT: "CONTACT_NEAR", EPA_CONTACT: "OVERLAP_REQUIRES_EPA" };
      // One representative for each observed native→WGSL mismatch family plus
      // both deep EPA controls. This remains diagnostic-only.
      const traceCorpusCases = new Set(["side-face/capsule/box", "crossing/capsule/box", "crossing/box/capsule", "centerline-inside/capsule/box", "centerline-inside/box/capsule", "deep/capsule/box", "deep/box/capsule"]);
      const corpusResults = [];
      for (const oracleRow of capsuleBoxOracle.filter((row) => !M19_CAPSULE_BOX_SAT_ORACLE.some((fixture) => fixture.name === row.name))) {
        const fixtureIndex = capsuleBoxOracleFixtures.findIndex((fixture) => fixture.name === oracleRow.name);
        assert(fixtureIndex >= 0, `native corpus fixture ID missing for ${oracleRow.name}`);
        const nativeFixture = M19_CAPSULE_BOX_PCM_ORACLE[fixtureIndex];
        assert(nativeFixture?.index === fixtureIndex && nativeFixture.status === nativeCorpusStatus[fixtureIndex],
          `native PCM manifold fixture/status mapping failed for ${oracleRow.name}: ${JSON.stringify(nativeFixture)}`);
        const capsulePose = composePose(oracleRow.capsule.pose), boxPose = composePose(oracleRow.box.pose);
        const endpoints = [-oracleRow.capsule.halfHeight, oracleRow.capsule.halfHeight].map((x) => {
          const world = capsulePose.position.map((value, axis) => value + rotateQ(capsulePose.rotation, [x, 0, 0])[axis]);
          return inverseRotateQ(boxPose.rotation, world.map((value, axis) => value - boxPose.position[axis])).map(Math.fround);
        });
        const seed = endpoints[0].map((value, axis) => Math.fround((value + endpoints[1][axis]) * 0.5));
        const nativeStatus = nativeCorpusStatus[fixtureIndex];
        const traceKey = `${oracleRow.name}/${oracleRow.order}`;
        const gjk = await backend.runCapsuleBoxGjkDiagnostic({ capsuleSegment: endpoints, boxHalfExtents: oracleRow.box.halfExtents,
          initialSearchDirection: seed, capsuleRadius: oracleRow.capsule.radius, contactDistance: oracleRow.contactOffsetSum,
          maxIterations: 32, trace: traceCorpusCases.has(traceKey), fixtureId: traceKey });
        const relationError = Math.max(...gjk.simplexVertices.map((vertex) => Math.hypot(...vertex.minkowski.map((value, axis) => value - (vertex.supportA[axis] - vertex.supportB[axis])))), 0);
        const row = { fixtureId: fixtureIndex, fixture: oracleRow.name, order: oracleRow.order, nativeStatus, wgslStatus: gjk.status,
          gjkWitnessSource: gjk.witnessSource,
          gjkIterations: gjk.iterations, simplexSize: gjk.simplexSize, maxSimplexRelationError: relationError, gjkSimplex: gjk.simplexVertices,
          classificationMatch: gjk.status === mapNativeToWgsl[nativeStatus], epaAttempted: false, earliestDivergence: "NONE",
          gjkTrace: gjk.traceRecords };
        if (!row.classificationMatch) row.earliestDivergence = "GJK_CLASSIFICATION";
        if (nativeStatus === "GJK_CONTACT" && row.classificationMatch) {
          const nativeWitness = M19_CAPSULE_BOX_REDUCTION_ORACLE[fixtureIndex]?.preReduction?.[0];
          assert(gjk.witnessValid && nativeWitness, `${traceKey} GJK contact lacks a reconstructed GPU witness or native trace target: ${JSON.stringify(gjk)}`);
          const pointAError = Math.hypot(...boxPointToCapsuleLocal(gjk.witnessA, capsulePose, boxPose).map((value, axis) => value - nativeWitness.pointA[axis]));
          const pointBError = Math.hypot(...gjk.witnessB.map((value, axis) => value - nativeWitness.pointB[axis]));
          const normalError = Math.hypot(...gjk.normal.map((value, axis) => value - nativeWitness.normal[axis]));
          const distanceError = Math.abs(gjk.signedPenetrationOrDistance - nativeWitness.penetration);
          assert(pointAError <= 3e-4 && pointBError <= 3e-4 && normalError <= 2e-5 && distanceError <= 2e-4,
            `${traceKey} GJK witness/normal/distance mismatch: A=${pointAError},B=${pointBError},N=${normalError},D=${distanceError}; WGSL=${JSON.stringify(gjk)},PhysX=${JSON.stringify(nativeWitness)}`);
          row.gjkWitnessParity = true; row.gjkWitnessErrors = { pointAError, pointBError, normalError, distanceError };
        }
        if (nativeStatus === "EPA_CONTACT" && row.classificationMatch && relationError <= 1e-5 && (gjk.simplexSize === 3 || gjk.simplexSize === 4)) {
          const epa = await backend.runCapsuleBoxEpaDiagnostic({ capsuleSegment: endpoints, boxHalfExtents: oracleRow.box.halfExtents, gjk,
            maxIterations: 48, trace: traceCorpusCases.has(traceKey), fixtureId: traceKey });
          Object.assign(row, { epaAttempted: true, epaStatus: epa.status, epaIterations: epa.iterations, epaVertices: epa.finalVertexCount,
            epaFaces: epa.finalFaceCount, maxHorizonEdges: epa.maxHorizonEdges, duplicateSupport: epa.duplicateSupportEncountered,
            witnessA: epa.witnessA, witnessB: epa.witnessB, normal: epa.normal, signedPenetration: epa.signedPenetration,
            epaTrace: epa.iterationLog, epaBootstrap: epa.bootstrap, epaPostConvergenceFailure: epa.postConvergenceFailure,
            epaRawBarycentrics: epa.rawBarycentrics, epaRawBarycentricSum: epa.rawBarycentricSum,
            epaRawBarycentricDenominator: epa.rawBarycentricDenominator, epaProjectedMinkowskiPoint: epa.projectedMinkowskiPoint,
            epaFinalTriangle: epa.finalTriangle });
          if (epa.status !== "EPA_SUCCESS") row.earliestDivergence = "EPA_STATUS";
          else {
            const nativeWitness = M19_CAPSULE_BOX_REDUCTION_ORACLE[fixtureIndex]?.preReduction?.[0];
            assert(nativeWitness, `${traceKey} EPA contact lacks a native trace witness target`);
            const pointAError = Math.hypot(...boxPointToCapsuleLocal(epa.witnessA, capsulePose, boxPose).map((value, axis) => value - nativeWitness.pointA[axis]));
            const pointBError = Math.hypot(...epa.witnessB.map((value, axis) => value - nativeWitness.pointB[axis]));
            const normalError = Math.hypot(...epa.normal.map((value, axis) => value - nativeWitness.normal[axis]));
            const penetrationError = Math.abs(epa.signedPenetration - nativeWitness.penetration);
            assert(pointAError <= 3e-4 && pointBError <= 3e-4 && normalError <= 2e-5 && penetrationError <= 2e-4,
              `${traceKey} EPA witness/normal/penetration mismatch: A=${pointAError},B=${pointBError},N=${normalError},P=${penetrationError}; GPU=${JSON.stringify(epa)},PhysX=${JSON.stringify(nativeWitness)}`);
            row.epaWitnessParity = true; row.epaWitnessErrors = { pointAError, pointBError, normalError, penetrationError };
          }
        } else if (nativeStatus === "EPA_CONTACT" && row.classificationMatch) row.earliestDivergence = "GJK_SIMPLEX";
        if (row.classificationMatch && nativeFixture.face !== null &&
          ((nativeStatus === "EPA_CONTACT" && row.epaStatus === "EPA_SUCCESS") || nativeStatus === "GJK_CONTACT")) {
          // Both branches now use witnesses reconstructed by their GPU paths;
          // the native trace is a comparison target only.
          const featureWitness = nativeStatus === "EPA_CONTACT" ? row.witnessB : gjk.witnessB;
          const featureNormal = nativeStatus === "EPA_CONTACT" ? row.normal : gjk.normal;
          assert(featureWitness?.length === 3 && featureNormal?.length === 3,
            `native trace lacks feature-stage inputs for ${traceKey}`);
          const feature = await backend.runCapsuleBoxReferenceFeatureDiagnostic({ boxHalfExtents: oracleRow.box.halfExtents,
            witnessBox: featureWitness, penetrationNormal: featureNormal, tolerance: 0.05 });
          row.referenceFeature = feature; row.nativeReferenceFace = nativeFixture.face;
          row.referenceFeatureInput = nativeStatus === "EPA_CONTACT" ? "GPU_EPA" : "GPU_GJK";
          if (feature.featureIndex !== row.nativeReferenceFace) row.earliestDivergence = "REFERENCE_FEATURE";
          const vf = await backend.runCapsuleBoxFaceContactDiagnostic({ capsuleSegment: endpoints, boxHalfExtents: oracleRow.box.halfExtents,
            contactNormal: featureNormal, faceIndex: feature.featureIndex, capsuleRadius: oracleRow.capsule.radius,
            contactDistance: oracleRow.contactOffsetSum });
          const compareCandidates = (stage, actual, expected) => {
            assert(actual.count === expected.length && actual.contacts.length === expected.length,
              `${traceKey} ${stage} candidate-count mismatch: WGSL=${actual.count}, PhysX=${expected.length}`);
            for (let index = 0; index < expected.length; index++) {
              const got = actual.contacts[index], want = expected[index];
              const gotPointA = boxPointToCapsuleLocal(got.pointABoxLocal, capsulePose, boxPose);
              const pointAError = Math.hypot(...gotPointA.map((value, axis) => value - want.pointA[axis]));
              const pointBError = Math.hypot(...got.pointBBoxLocal.map((value, axis) => value - want.pointB[axis]));
              const normalError = Math.hypot(...got.normalBoxLocal.map((value, axis) => value - want.normal[axis]));
              const penetrationError = Math.abs(got.penetration - want.penetration);
              assert(pointAError <= 2e-4 && pointBError <= 2e-4 && normalError <= 2e-5 && penetrationError <= 2e-4,
                `${traceKey} ${stage} candidate ${index} mismatch: pointA=${pointAError},pointB=${pointBError},normal=${normalError},penetration=${penetrationError}; WGSL=${JSON.stringify(got)},PhysX=${JSON.stringify(want)}`);
              if (stage === "EE") assert(got.edgeOrdinal === want.edgeOrdinal && got.hullVertexStart === want.hullVertexStart && got.hullVertexEnd === want.hullVertexEnd,
                `${traceKey} EE candidate ${index} edge identity mismatch: WGSL=${JSON.stringify(got)},PhysX=${JSON.stringify(want)}`);
            }
          };
          compareCandidates("VF", vf, nativeFixture.vf);
          row.vfCandidates = vf; row.vfCandidateParity = true;
          if (vf.count < 2) {
            const ee = await backend.runCapsuleBoxEdgeContactDiagnostic({ capsuleSegment: endpoints, boxHalfExtents: oracleRow.box.halfExtents,
              contactNormal: featureNormal, faceIndex: feature.featureIndex, capsuleRadius: oracleRow.capsule.radius,
              contactDistance: oracleRow.contactOffsetSum });
            compareCandidates("EE", ee, nativeFixture.ee);
            row.eeCandidates = ee; row.eeCandidateParity = true;
          } else {
            assert(nativeFixture.ee.length === 0, `${traceKey} PhysX unexpectedly ran EE after two VF candidates`);
            row.eeCandidates = { count: 0, contacts: [] }; row.eeCandidateParity = true;
          }
          const reductionFixture = M19_CAPSULE_BOX_REDUCTION_ORACLE[fixtureIndex];
          assert(reductionFixture?.index === fixtureIndex && reductionFixture.status === nativeStatus,
            `${traceKey} native reduction fixture/status mapping failed`);
          const reducerInputs = [];
          if (!reductionFixture.discardedWitness) {
            assert(reductionFixture.preReduction.length > 0, `${traceKey} lacks the native witness fallback candidate`);
            reducerInputs.push(reductionFixture.preReduction[0]);
          }
          for (const candidate of [...vf.contacts, ...(row.eeCandidates?.contacts || [])]) {
            reducerInputs.push({ pointA: boxPointToCapsuleLocal(candidate.pointABoxLocal, capsulePose, boxPose), pointB: candidate.pointBBoxLocal,
              normal: candidate.normalBoxLocal, penetration: candidate.penetration });
          }
          assert(reducerInputs.length === reductionFixture.reducerInputCount,
            `${traceKey} reducer input count mismatch after native witness policy: WGSL=${reducerInputs.length},PhysX=${reductionFixture.reducerInputCount},discardedWitness=${reductionFixture.discardedWitness}`);
          const reduced = await backend.runCapsuleBoxReducerDiagnostic({ contacts: reducerInputs });
          assert(reduced.retained.length === reductionFixture.retained.length,
            `${traceKey} reducer retained-count mismatch: WGSL=${reduced.retained.length},PhysX=${reductionFixture.retained.length}`);
          for (let index = 0; index < reduced.retained.length; index++) {
            const got = reduced.retained[index], want = reductionFixture.retained[index];
            const pointAError = Math.hypot(...got.pointA.map((value, axis) => value - want.pointA[axis]));
            const pointBError = Math.hypot(...got.pointB.map((value, axis) => value - want.pointB[axis]));
            const normalError = Math.hypot(...got.normal.map((value, axis) => value - want.normal[axis]));
            const penetrationError = Math.abs(got.penetration - want.penetration);
            assert(pointAError <= 2e-4 && pointBError <= 2e-4 && normalError <= 2e-5 && penetrationError <= 2e-4,
              `${traceKey} reducer retained contact ${index} mismatch: pointA=${pointAError},pointB=${pointBError},normal=${normalError},penetration=${penetrationError}; WGSL=${JSON.stringify(got)},PhysX=${JSON.stringify(want)}`);
          }
          const finalContacts = reduced.retained.map((contact) => {
            const localPointWorld = rotateQ(capsulePose.rotation, contact.pointA);
            const normalWorld = rotateQ(boxPose.rotation, contact.normal);
            return { position: capsulePose.position.map((value, axis) => value + localPointWorld[axis] - normalWorld[axis] * oracleRow.capsule.radius),
              normal: normalWorld, separation: contact.penetration - oracleRow.capsule.radius };
          }).filter((contact) => contact.separation <= oracleRow.contactOffsetSum);
          assert(finalContacts.length === reductionFixture.final.length,
            `${traceKey} final projection/filter count mismatch: WGSL=${finalContacts.length},PhysX=${reductionFixture.final.length}`);
          for (let index = 0; index < finalContacts.length; index++) {
            const got = finalContacts[index], want = reductionFixture.final[index];
            const positionError = Math.hypot(...got.position.map((value, axis) => value - want.position[axis]));
            const normalError = Math.hypot(...got.normal.map((value, axis) => value - want.normal[axis]));
            const separationError = Math.abs(got.separation - want.separation);
            assert(positionError <= 3e-4 && normalError <= 2e-5 && separationError <= 2e-4,
              `${traceKey} final contact ${index} mismatch: position=${positionError},normal=${normalError},separation=${separationError}; WGSL=${JSON.stringify(got)},PhysX=${JSON.stringify(want)}`);
          }
          row.reducerInputCount = reducerInputs.length; row.reducerRetained = reduced.retained; row.reducerParity = true;
          row.finalContacts = finalContacts; row.finalContactParity = true;
        }
        corpusResults.push(row);
      }
      const satFallbackResults = [];
      for (const satOracle of M19_CAPSULE_BOX_SAT_ORACLE) {
        const fixture = capsuleBoxOracleFixtures.find((row) => row.name === satOracle.name);
        const nativeRows = capsuleBoxOracle.filter((row) => row.name === satOracle.name);
        assert(fixture && nativeRows.length === 2 && nativeRows.every((row) => row.count === satOracle.final.length),
          `${satOracle.name} native two-order PxGenerateContacts oracle is incomplete`);
        const capsulePose = { position: [3000 + fixture.capsule[0], fixture.capsule[1], fixture.capsule[2]], rotation: fixture.rotation };
        const boxPose = { position: [3000, 0, 0], rotation: [0, 0, 0, 1] };
        const endpoints = [-fixture.halfHeight, fixture.halfHeight].map((x) => {
          const world = capsulePose.position.map((value, axis) => value + rotateQ(capsulePose.rotation, [x, 0, 0])[axis]);
          return inverseRotateQ(boxPose.rotation, world.map((value, axis) => value - boxPose.position[axis])).map(Math.fround);
        });
        const sat = await backend.runCapsuleBoxSatDiagnostic({ capsuleSegment: endpoints, boxHalfExtents: satOracle.box.halfExtents,
          capsuleRadius: fixture.radius ?? 0.4, contactDistance: 0.04 });
        const axisError = Math.hypot(...sat.separatingAxis.map((value, axis) => value - satOracle.separatingAxis[axis]));
        assert(sat.overlap && sat.selectedFace === satOracle.face && Math.abs(sat.minimumOverlap - satOracle.minimumOverlap) <= 2e-5 && axisError <= 2e-5,
          `${satOracle.name} WGSL overlap-SAT mismatch: GPU=${JSON.stringify(sat)},PhysX=${JSON.stringify(satOracle)}`);
        const vf = await backend.runCapsuleBoxFaceContactDiagnostic({ capsuleSegment: endpoints, boxHalfExtents: satOracle.box.halfExtents,
          contactNormal: sat.separatingAxis, faceIndex: sat.selectedFace, capsuleRadius: fixture.radius ?? 0.4, contactDistance: 0.04 });
        assert(vf.count === satOracle.vf.length && vf.contacts.length === satOracle.vf.length,
          `${satOracle.name} SAT VF count mismatch: GPU=${vf.count},PhysX=${satOracle.vf.length}`);
        for (let index = 0; index < vf.contacts.length; index++) {
          const got = vf.contacts[index], want = satOracle.vf[index];
          const pointAError = Math.hypot(...boxPointToCapsuleLocal(got.pointABoxLocal, capsulePose, boxPose).map((value, axis) => value - want.pointA[axis]));
          const pointBError = Math.hypot(...got.pointBBoxLocal.map((value, axis) => value - want.pointB[axis]));
          const normalError = Math.hypot(...got.normalBoxLocal.map((value, axis) => value - want.normal[axis]));
          const penetrationError = Math.abs(got.penetration - want.penetration);
          assert(pointAError <= 2e-4 && pointBError <= 2e-4 && normalError <= 2e-5 && penetrationError <= 2e-4,
            `${satOracle.name} SAT VF candidate ${index} mismatch: A=${pointAError},B=${pointBError},N=${normalError},P=${penetrationError}; GPU=${JSON.stringify(got)},PhysX=${JSON.stringify(want)}`);
        }
        const reducerInputs = vf.contacts.map((candidate) => ({ pointA: boxPointToCapsuleLocal(candidate.pointABoxLocal, capsulePose, boxPose),
          pointB: candidate.pointBBoxLocal, normal: candidate.normalBoxLocal, penetration: candidate.penetration }));
        const reduced = await backend.runCapsuleBoxReducerDiagnostic({ contacts: reducerInputs });
        assert(reduced.retained.length === satOracle.retained.length, `${satOracle.name} SAT reducer count mismatch`);
        for (let index = 0; index < reduced.retained.length; index++) {
          const got = reduced.retained[index], want = satOracle.retained[index];
          const error = Math.max(...[got.pointA, got.pointB, got.normal].map((vector, vectorIndex) => Math.hypot(...vector.map((value, axis) => value - [want.pointA, want.pointB, want.normal][vectorIndex][axis]))),
            Math.abs(got.penetration - want.penetration));
          assert(error <= 2e-4, `${satOracle.name} SAT reducer contact ${index} mismatch ${error}: GPU=${JSON.stringify(got)},PhysX=${JSON.stringify(want)}`);
        }
        const finalContacts = reduced.retained.map((contact) => {
          const localPointWorld = rotateQ(capsulePose.rotation, contact.pointA), normalWorld = rotateQ(boxPose.rotation, contact.normal);
          return { position: capsulePose.position.map((value, axis) => value + localPointWorld[axis] - normalWorld[axis] * (fixture.radius ?? 0.4)),
            normal: normalWorld, separation: contact.penetration - (fixture.radius ?? 0.4) };
        });
        assert(finalContacts.length === satOracle.final.length, `${satOracle.name} SAT final-contact count mismatch`);
        for (let index = 0; index < finalContacts.length; index++) {
          const got = finalContacts[index], want = satOracle.final[index];
          const positionError = Math.hypot(...got.position.map((value, axis) => value - want.position[axis]));
          const normalError = Math.hypot(...got.normal.map((value, axis) => value - want.normal[axis]));
          assert(positionError <= 3e-4 && normalError <= 2e-5 && Math.abs(got.separation - want.separation) <= 2e-4,
            `${satOracle.name} SAT final contact ${index} mismatch: position=${positionError},normal=${normalError},separation=${got.separation - want.separation}`);
        }
        satFallbackResults.push({ fixture: satOracle.name, nativeGjkStatus: satOracle.nativeGjkStatus, nativeEpaStatus: satOracle.nativeEpaStatus,
          sat, vfCount: vf.count, reducerCount: reduced.retained.length, finalCount: finalContacts.length, bothNativeArgumentOrders: true });
      }
      assert(satFallbackResults.length === M19_CAPSULE_BOX_SAT_ORACLE.length && satFallbackResults.every((row) => row.finalCount === 2),
        `M19 overlap-SAT fixtures did not complete through final contact emission: ${JSON.stringify(satFallbackResults)}`);
      satFallbackReport = `M19_SAT_FALLBACK_DIAGNOSTIC_PASS\ncases:${satFallbackResults.length},orderedNativeCases:${satFallbackResults.length * 2},routes:${satFallbackResults.map((row) => row.nativeGjkStatus + (row.nativeEpaStatus !== "NOT_RUN" ? "/" + row.nativeEpaStatus : "")).join("+")},faces:${satFallbackResults.map((row) => row.sat.selectedFace).join(",")},overlapAxes:${satFallbackResults.map((row) => row.sat.minimumOverlap).join(",")},vf/reducer/final:2/2/2 per case`;
      window.__m19SatFallbackDiagnostic = satFallbackResults;
      const corpusGjkMatches = corpusResults.filter((row) => row.classificationMatch).length;
      const corpusWitnessParityRows = corpusResults.filter((row) => row.gjkWitnessParity || row.epaWitnessParity).length;
      const corpusEpaAttempts = corpusResults.filter((row) => row.epaAttempted).length;
      const corpusEpaSuccesses = corpusResults.filter((row) => row.epaStatus === "EPA_SUCCESS").length;
      const corpusReferenceFeatureRows = corpusResults.filter((row) => row.referenceFeature);
      const corpusReferenceFeatureMatches = corpusReferenceFeatureRows.filter((row) => row.referenceFeature.featureIndex === row.nativeReferenceFace).length;
      const corpusReferenceFeatureMismatches = corpusReferenceFeatureRows.filter((row) => row.referenceFeature.featureIndex !== row.nativeReferenceFace)
        .map((row) => `${row.fixture}/${row.order}:native=${row.nativeReferenceFace},wgsl=${row.referenceFeature.featureIndex}`).join(",");
      const corpusMismatches = corpusResults.filter((row) => !row.classificationMatch)
        .map((row) => `${row.fixture}/${row.order}:${row.nativeStatus}->${row.wgslStatus}`).join(",");
      const corpusEpaFailures = corpusResults.filter((row) => row.epaAttempted && row.epaStatus !== "EPA_SUCCESS")
        .map((row) => `${row.fixture}/${row.order}:${row.epaStatus}`).join(",");
      const corpusMaxGjkIterations = Math.max(...corpusResults.map((row) => row.gjkIterations));
      const corpusMaxEpaIterations = Math.max(...corpusResults.filter((row) => row.epaAttempted).map((row) => row.epaIterations), 0);
      const corpusMaxEpaVertices = Math.max(...corpusResults.filter((row) => row.epaAttempted).map((row) => row.epaVertices), 0);
      const corpusMaxEpaFaces = Math.max(...corpusResults.filter((row) => row.epaAttempted).map((row) => row.epaFaces), 0);
      const corpusMaxHorizonEdges = Math.max(...corpusResults.filter((row) => row.epaAttempted).map((row) => row.maxHorizonEdges), 0);
      const expectedFeatureRows = M19_CAPSULE_BOX_PCM_ORACLE.filter((fixture) => fixture.face !== null).length * 2;
      const expectedWitnessParityRows = M19_CAPSULE_BOX_PCM_ORACLE.filter((fixture) => fixture.status !== "GJK_NON_INTERSECT").length * 2;
      const corpusVfCandidateCount = corpusResults.reduce((sum, row) => sum + (row.vfCandidates?.count || 0), 0);
      const corpusEeCandidateCount = corpusResults.reduce((sum, row) => sum + (row.eeCandidates?.count || 0), 0);
      const expectedVfCandidateCount = M19_CAPSULE_BOX_PCM_ORACLE.reduce((sum, fixture) => sum + fixture.vf.length, 0) * 2;
      const expectedEeCandidateCount = M19_CAPSULE_BOX_PCM_ORACLE.reduce((sum, fixture) => sum + fixture.ee.length, 0) * 2;
      const candidateParityRows = corpusResults.filter((row) => row.vfCandidateParity && row.eeCandidateParity).length;
      const reducerParityRows = corpusResults.filter((row) => row.reducerParity && row.finalContactParity).length;
      const reducerInputCount = corpusResults.reduce((sum, row) => sum + (row.reducerInputCount || 0), 0);
      const expectedReducerInputCount = M19_CAPSULE_BOX_REDUCTION_ORACLE.reduce((sum, fixture) => sum + fixture.reducerInputCount, 0) * 2;
      const reducerRetainedCount = corpusResults.reduce((sum, row) => sum + (row.reducerRetained?.length || 0), 0);
      const expectedReducerRetainedCount = M19_CAPSULE_BOX_REDUCTION_ORACLE.reduce((sum, fixture) => sum + fixture.retained.length, 0) * 2;
      const finalContactCount = corpusResults.reduce((sum, row) => sum + (row.finalContacts?.length || 0), 0);
      const expectedFinalContactCount = M19_CAPSULE_BOX_REDUCTION_ORACLE.reduce((sum, fixture) => sum + fixture.final.length, 0) * 2;
      assert(corpusWitnessParityRows === expectedWitnessParityRows && corpusReferenceFeatureRows.length === expectedFeatureRows && corpusReferenceFeatureMatches === expectedFeatureRows &&
        candidateParityRows === expectedFeatureRows && corpusVfCandidateCount === expectedVfCandidateCount && corpusEeCandidateCount === expectedEeCandidateCount &&
        reducerParityRows === expectedFeatureRows && reducerInputCount === expectedReducerInputCount && reducerRetainedCount === expectedReducerRetainedCount && finalContactCount === expectedFinalContactCount,
        `M19 native capsule/box candidate-to-contact corpus mismatch: gpuWitness=${corpusWitnessParityRows}/${expectedWitnessParityRows},feature=${corpusReferenceFeatureMatches}/${expectedFeatureRows},candidateCases=${candidateParityRows}/${expectedFeatureRows},VF=${corpusVfCandidateCount}/${expectedVfCandidateCount},EE=${corpusEeCandidateCount}/${expectedEeCandidateCount},reducerCases=${reducerParityRows}/${expectedFeatureRows},reducerInput=${reducerInputCount}/${expectedReducerInputCount},retained=${reducerRetainedCount}/${expectedReducerRetainedCount},final=${finalContactCount}/${expectedFinalContactCount},faceMismatches=${corpusReferenceFeatureMismatches}`);
      const corpusTraceSummary = corpusResults.filter((row) => row.gjkTrace.length).map((row) => ({ fixture: `${row.fixture}/${row.order}`,
        status: row.wgslStatus, terminal: row.gjkTrace.at(-1)?.termination, iterations: row.gjkTrace.length,
        firstDot: row.gjkTrace[0]?.dotMinkowskiDirection, lastDot: row.gjkTrace.at(-1)?.dotMinkowskiDirection,
        decisions: row.gjkTrace.map((trace) => trace.simplexDecision), gjkSimplex: row.gjkSimplex,
        epa: (row.epaTrace || []).map((trace) => ({ iteration: trace.iteration, delta: trace.delta,
          face: trace.faceIndex, faceIndices: trace.closestFaceIndices, normal: trace.closestFaceNormal,
          visible: trace.visibleFaceCount, horizon: trace.horizonEdgesAfterCancellation,
          vertices: trace.vertexCountAfterInsertion, faces: trace.newFaceCount, duplicate: trace.duplicateSupport,
          status: trace.statusAtIteration })), epaFinal: row.epaStatus || null,
        epaBootstrap: row.epaBootstrap || null, epaPostConvergenceFailure: row.epaPostConvergenceFailure || null,
        epaRawBarycentrics: row.epaRawBarycentrics || null, epaRawBarycentricSum: row.epaRawBarycentricSum ?? null,
        epaRawBarycentricDenominator: row.epaRawBarycentricDenominator ?? null,
        epaProjectedMinkowskiPoint: row.epaProjectedMinkowskiPoint || null, epaFinalTriangle: row.epaFinalTriangle || null }));
      corpusReport = `M19_GJK_CORPUS_${corpusGjkMatches === 48 && corpusEpaSuccesses === 18 ? "PASS" : "FAIL"}\n` +
        `m19Corpus=cases:${corpusResults.length},gjkMatches:${corpusGjkMatches},epaExpected:18,epaAttempts:${corpusEpaAttempts},epaSuccess:${corpusEpaSuccesses},maxGjkIterations:${corpusMaxGjkIterations},maxEpaIterations:${corpusMaxEpaIterations},maxVertices:${corpusMaxEpaVertices},maxFaces:${corpusMaxEpaFaces},maxHorizonEdges:${corpusMaxHorizonEdges},limits:64/128/192/48\n` +
        `m19CorpusGjkMismatches=${corpusMismatches || "none"}\n` +
        `m19CorpusEpaFailures=${corpusEpaFailures || "none"}\n` +
        `m19ReferenceFeature=cases:${corpusReferenceFeatureRows.length},matches:${corpusReferenceFeatureMatches},mismatches:${corpusReferenceFeatureMismatches || "none"}\n` +
        `m19NarrowphaseWitness=cases:${corpusWitnessParityRows}/${expectedWitnessParityRows},gjkInput=gpu,epaInput=gpu\n` +
        `m19ManifoldCandidates=cases:${candidateParityRows},vf:${corpusVfCandidateCount}/${expectedVfCandidateCount},ee:${corpusEeCandidateCount}/${expectedEeCandidateCount},featureInput=gpu-witness\n` +
        satFallbackReport + "\n" +
        `m19ManifoldReduction=cases:${reducerParityRows},input:${reducerInputCount}/${expectedReducerInputCount},retained:${reducerRetainedCount}/${expectedReducerRetainedCount},final:${finalContactCount}/${expectedFinalContactCount}\n` +
        `m19GjkRepresentativeTrace=${JSON.stringify(corpusTraceSummary)}`;
      window.__m19CorpusDiagnostic = { statusMapping: mapNativeToWgsl, results: corpusResults };
      const liveFilterState = readFilterStateNow();
      const sceneResult = await backend.runSceneSphereNarrowphase(liveBounds, liveShapeRows, liveFilterState);
      const offsetSceneRecord = sceneResult.pairRecords.find((record) =>
        (record.bodyA === offsetSphereA && record.bodyB === offsetSphereB) ||
        (record.bodyA === offsetSphereB && record.bodyB === offsetSphereA));
      const offsetContact = offsetSceneRecord?.contactCount ? sceneResult.contacts[offsetSceneRecord.contactStart] : null;
      assert(offsetSceneRecord && !offsetSceneRecord.overlap && offsetSceneRecord.contactCount === 1 && offsetContact?.positionValid,
        `GPU sphere/sphere contactOffset eligibility failed for 0.03 units of geometric separation: record=${JSON.stringify(offsetSceneRecord)}, candidates=${sceneResult.candidatePairCount}, offsets=${liveShapeRows.find((row) => row.body === offsetSphereA)?.contactOffset}/${liveShapeRows.find((row) => row.body === offsetSphereB)?.contactOffset}, bounds=${JSON.stringify(liveBounds.filter((row) => row.id === offsetSphereA || row.id === offsetSphereB))}`);
      const offsetShapeA = liveShapeRows.find((row) => row.body === offsetSphereA), offsetShapeB = liveShapeRows.find((row) => row.body === offsetSphereB);
      assert(Math.abs(offsetContact.geometricSeparation - 0.03) < 5e-5 &&
        Math.abs(offsetContact.targetSeparation - (offsetContact.geometricSeparation - offsetShapeA.restOffset - offsetShapeB.restOffset)) < 1e-6,
        `M19 contact record did not preserve geometric and rest-offset target separation independently: contact=${JSON.stringify(offsetContact)} rest=${offsetShapeA.restOffset}/${offsetShapeB.restOffset}`);
      const offsetPrimitiveResults = [];
      for (const fixture of offsetPrimitiveCases) {
        const pair = sceneResult.pairRecords.find((record) => [record.bodyA, record.bodyB].includes(fixture.a) && [record.bodyA, record.bodyB].includes(fixture.b));
        const shapeA = liveShapeRows.find((row) => row.body === fixture.a), shapeB = liveShapeRows.find((row) => row.body === fixture.b);
        const separation = Math.fround(fixture.separation);
        assert(pair && !pair.overlap && pair.contactCount > 0,
          `contactOffset did not admit separated ${fixture.name} pair within the 0.04 combined offset: ${JSON.stringify(pair)}`);
        const firstContact = sceneResult.contacts[pair.contactStart];
        assert(Math.abs(firstContact.geometricSeparation - separation) < 5e-5 &&
          Math.abs(firstContact.targetSeparation - (firstContact.geometricSeparation - shapeA.restOffset - shapeB.restOffset)) < 1e-6,
          `contactOffset ${fixture.name} geometric/target separation mismatch: ${JSON.stringify(firstContact)}`);
        offsetPrimitiveResults.push(`${fixture.name}:${pair.contactCount}`);
      }
      const offsetsByBody = new Map(liveShapeRows.map((row) => [row.body, row.contactOffset]));
      const m19Bounds = liveBounds.map((bound) => {
        const offset = offsetsByBody.get(bound.id) ?? 0;
        return { ...bound, minX: bound.minX - offset, minY: bound.minY - offset, minZ: bound.minZ - offset,
          maxX: bound.maxX + offset, maxY: bound.maxY + offset, maxZ: bound.maxZ + offset };
      });
      const expectedCandidatePairs = cpuBroadphase(m19Bounds);
      const actualCandidatePairs = sceneResult.pairRecords.map((row) => [row.bodyA, row.bodyB]).sort((lhs, rhs) => lhs[0] - rhs[0] || lhs[1] - rhs[1]);
      const pairSet = comparePairSets(expectedCandidatePairs, actualCandidatePairs, sceneResult.overflow);
      assert(sceneResult.synchronized && !sceneResult.overflow && pairSet.pass,
        `GPU-resident M18/M19 pair set differs from CPU broadphase: ${JSON.stringify(pairSet)}`);
      const liveShapeById = new Map(liveShapeRows.map((row) => [row.body, row]));
      let sceneContactPairs = 0, sceneTriggerPairs = 0, sceneFilteredPairs = 0, scenePrimitivePairs = 0;
      let capsuleBoxPairs = 0;
      const primitivePairCounts = new Map();
      const validContactPointKinds = new Map();
      let maximumDepthError = 0;
      let sceneContactPointPairs = 0, randomContactPointPairs = 0, interiorSphereBoxPointPairs = 0, maximumContactPointError = 0;
      let maximumContactNormalError = 0, maximumContactSeparationError = 0;
      const sceneReferencePtr = module._malloc(20), scenePenetrationPtr = module._malloc(36);
      const sceneContactRefPtr = module._malloc(28), sceneContactPointsPtr = module._malloc(255 * 68);
      try {
        assert(sceneReferencePtr && scenePenetrationPtr && sceneContactRefPtr && sceneContactPointsPtr, "live scene reference allocation failed");
        for (const row of sceneResult.pairRecords) {
          const gpuContact = row.contactCount ? sceneResult.contacts[row.contactStart] : null;
          const gpuPosition = gpuContact?.position ?? [0, 0, 0];
          const gpuDepth = gpuContact ? Math.max(-gpuContact.geometricSeparation, 0) : 0;
          assert(row.materialA === (liveShapeById.get(row.bodyA)?.material ?? 0) &&
            row.materialB === (liveShapeById.get(row.bodyB)?.material ?? 0), "pair record material references do not resolve to versioned PhysX material handles");
          assert(evaluateFilterReference(contactWorld, row.bodyA, row.bodyB, sceneReferencePtr), "live PxScene filter reference failed");
          const expectedClass = new DataView(module.HEAPU8.buffer, sceneReferencePtr, 20).getUint32(8, true);
          assert(row.classification === expectedClass, `live GPU filter classification differs for ${row.bodyA}/${row.bodyB}`);
          if (row.classification === 0) { ++sceneFilteredPairs; assert(!row.supported && !row.overlap && row.contactCount === 0, "filtered pair reached narrowphase"); continue; }
          if (row.classification === 2) { ++sceneTriggerPairs; assert(!row.supported && !row.overlap && row.contactCount === 0, "trigger pair fabricated a contact"); continue; }
          ++sceneContactPairs;
          const shapeA = liveShapeById.get(row.bodyA), shapeB = liveShapeById.get(row.bodyB);
          const primitivePair = [shapeA.geometry, shapeB.geometry].sort((a, b) => a - b).join(":");
          const supportedPrimitivePairs = new Set([
            `${GEOMETRY.sphere}:${GEOMETRY.sphere}`,
            `${GEOMETRY.sphere}:${GEOMETRY.capsule}`,
            `${GEOMETRY.sphere}:${GEOMETRY.box}`,
            `${GEOMETRY.capsule}:${GEOMETRY.capsule}`,
            `${GEOMETRY.box}:${GEOMETRY.box}`,
          ]);
          const shouldSupport = supportedPrimitivePairs.has(primitivePair) &&
            (shapeA.flags & FLAGS.supported) && (shapeB.flags & FLAGS.supported);
          assert(row.supported === Boolean(shouldSupport), "live scene geometry support classification mismatch");
          if (primitivePair === `${GEOMETRY.capsule}:${GEOMETRY.box}`) ++capsuleBoxPairs;
          if (!shouldSupport) {
            continue;
          }
          ++scenePrimitivePairs;
          const pairName = [shapeA.geometry, shapeB.geometry].sort((a, b) => a - b)
            .map((type) => Object.keys(GEOMETRY).find((key) => GEOMETRY[key] === type)).join("/");
          primitivePairCounts.set(pairName, (primitivePairCounts.get(pairName) ?? 0) + 1);
          assert(computePrimitivePenetration(contactWorld, row.bodyA, row.bodyB, scenePenetrationPtr), "live PhysX primitive reference failed");
          const reference = new DataView(module.HEAPU8.buffer, scenePenetrationPtr, 36);
          const referenceOverlap = (reference.getUint32(16, true) & 1) !== 0;
          assert(row.overlap === referenceOverlap, "live primitive penetration classification differs from PhysX");
          let referencePointCount = 0;
          let referencePoints = [];
          assert(generatePrimitiveContacts(contactWorld, row.bodyA, row.bodyB, sceneContactRefPtr, sceneContactPointsPtr, 255),
            "live PxGenerateContacts point reference failed");
          const contactSummary = new DataView(module.HEAPU8.buffer, sceneContactRefPtr, 28);
          referencePointCount = contactSummary.getUint32(16, true);
          referencePoints = Array.from({ length: referencePointCount }, (_, pointIndex) => {
            const pointView = new DataView(module.HEAPU8.buffer, sceneContactPointsPtr + pointIndex * 68, 68);
            return { position: [0, 1, 2].map((axis) => pointView.getFloat32(axis * 4, true)),
              normal: [0, 1, 2].map((axis) => pointView.getFloat32(12 + axis * 4, true)), separation: pointView.getFloat32(24, true) };
          });
          if (shapeA.geometry === GEOMETRY.sphere && shapeB.geometry === GEOMETRY.sphere && referenceOverlap)
            assert(gpuContact?.positionValid, "overlapping sphere pair omitted its validated point");
          if (gpuContact?.positionValid) {
            assert(referencePointCount > 0, "GPU contact point has no PxGenerateContacts reference contact");
            ++sceneContactPointPairs;
            validContactPointKinds.set(pairName, (validContactPointKinds.get(pairName) ?? 0) + 1);
            if (shapeA.geometry === GEOMETRY.sphere && shapeB.geometry === GEOMETRY.sphere &&
                randomScenePairKeys.has([row.bodyA, row.bodyB].sort((a, b) => a - b).join(":"))) ++randomContactPointPairs;
            if (interiorSphereBoxPairKeys.has([row.bodyA, row.bodyB].sort((a, b) => a - b).join(":"))) ++interiorSphereBoxPointPairs;
          }
          assert(row.contactCount === referencePointCount, `live PhysX manifold count differs for ${shapeA.geometry}/${shapeB.geometry}: GPU=${row.contactCount} PxGenerateContacts=${referencePointCount} gpuContacts=${JSON.stringify(sceneResult.contacts.slice(row.contactStart, row.contactStart + row.contactCount))} points=${JSON.stringify(referencePoints)} pose=${JSON.stringify(shapeA.actorPosition)}/${JSON.stringify(shapeB.actorPosition)} geometry=${JSON.stringify(shapeA.geometryData)}/${JSON.stringify(shapeB.geometryData)} offset=${shapeA.contactOffset + shapeB.contactOffset}`);
          if (row.contactCount > 0) assert(gpuContact?.positionValid, `M19 emitted a counted contact without a valid position for ${shapeA.geometry}/${shapeB.geometry}`);
          const unmatchedReferencePoints = new Set(referencePoints.map((_, index) => index));
          for (let pointIndex = 0; pointIndex < row.contactCount; ++pointIndex) {
            const contact = sceneResult.contacts[row.contactStart + pointIndex];
            assert(contact?.positionValid && referencePoints[pointIndex], `M19 contact range omitted valid manifold point ${pointIndex} for ${shapeA.geometry}/${shapeB.geometry}`);
            let closestReference = -1, pointError = Infinity;
            for (const referenceIndex of unmatchedReferencePoints) {
              const error = Math.hypot(...contact.position.map((value, axis) => value - referencePoints[referenceIndex].position[axis]));
              if (error < pointError) { closestReference = referenceIndex; pointError = error; }
            }
            maximumContactPointError = Math.max(maximumContactPointError, pointError);
            assert(closestReference >= 0 && pointError <= 1e-5, `M19 manifold point ${pointIndex} differs from PxGenerateContacts for ${shapeA.geometry}/${shapeB.geometry}: GPU=${JSON.stringify(contact.position)} PhysX=${JSON.stringify(referencePoints)} error=${pointError}`);
            const referenceContact = referencePoints[closestReference];
            const normalError = Math.hypot(...contact.normal.map((value, axis) => value - referenceContact.normal[axis]));
            const separationError = Math.abs(contact.geometricSeparation - referenceContact.separation);
            maximumContactNormalError = Math.max(maximumContactNormalError, normalError);
            maximumContactSeparationError = Math.max(maximumContactSeparationError, separationError);
            assert(normalError <= 1e-5 && separationError <= 1e-5,
              `M19 contact normal/separation differs from PxGenerateContacts for ${shapeA.geometry}/${shapeB.geometry}: normalError=${normalError}, separationError=${separationError}, GPU=${JSON.stringify(contact)}, PhysX=${JSON.stringify(referenceContact)}`);
            unmatchedReferencePoints.delete(closestReference);
          }
          if (referenceOverlap) {
            const referenceDepth = reference.getFloat32(32, true);
            const depthError = Math.abs(gpuDepth - referenceDepth);
            maximumDepthError = Math.max(maximumDepthError, depthError);
            assert(depthError <= 1e-5,
              `live primitive separation differs from PhysX for ${shapeA.geometry}/${shapeB.geometry} ${row.bodyA}/${row.bodyB}: pose=${shapeA.actorPosition}/${shapeB.actorPosition} geo=${shapeA.geometryData}/${shapeB.geometryData} GPU=${gpuDepth} CPU=${referenceDepth} depth=${depthError}`);
          }
        }
      } finally { module._free(sceneContactPointsPtr); module._free(sceneContactRefPtr); module._free(scenePenetrationPtr); module._free(sceneReferencePtr); }
      assert(randomContactPointPairs === randomScenePairs.length, `randomized sphere contact differential covered ${randomContactPointPairs}/${randomScenePairs.length} cases`);
      assert(interiorSphereBoxPointPairs === interiorSphereBoxCases.length,
        `interior sphere/box point differential covered ${interiorSphereBoxPointPairs}/${interiorSphereBoxCases.length} cases`);
      assert(capsuleBoxPairs > 0, "live capsule/box unsupported classification was not exercised");
      const emptyScene = await backend.runSceneSphereNarrowphase([], [], liveFilterState);
      assert(emptyScene.candidatePairCount === 0 && !emptyScene.overflow && emptyScene.pairRecords.length === 0 && emptyScene.contacts.length === 0, "empty M18/M19 scene failed");
      let invalidSceneRejected = false;
      try { await backend.runSceneSphereNarrowphase(liveBounds, [{ ...liveShapeRows[0], actorPosition: [NaN, 0, 0] }], liveFilterState); }
      catch (error) { invalidSceneRejected = error instanceof TypeError; }
      assert(invalidSceneRejected, "invalid scene snapshot was not rejected before dispatch");
      let exactCapacityPass = true, overflowPass = true, contactCapacityPass = true;
      let oneSlotManifoldAtomicityPass = true, exactManifoldCapacityPass = true, zeroPairCapacityPass = true;
      let contactCapacityDetails = {};
      if (expectedCandidatePairs.length > 0) {
        const exact = await backend.runSceneSphereNarrowphase(liveBounds, liveShapeRows, liveFilterState, { pairCapacity: expectedCandidatePairs.length });
        exactCapacityPass = exact.candidatePairCount === expectedCandidatePairs.length && !exact.overflow && exact.pairRecords.length === expectedCandidatePairs.length;
        const truncated = await backend.runSceneSphereNarrowphase(liveBounds, liveShapeRows, liveFilterState, { pairCapacity: expectedCandidatePairs.length - 1 });
        overflowPass = truncated.candidatePairCount === expectedCandidatePairs.length && truncated.overflow &&
          truncated.pairRecords.length === expectedCandidatePairs.length - 1;
        const noContactCapacity = await backend.runSceneSphereNarrowphase(liveBounds, liveShapeRows, liveFilterState,
          { contactCapacity: 0 });
        contactCapacityDetails = { candidatePairCount: noContactCapacity.candidatePairCount, pairOverflow: noContactCapacity.pairOverflow,
          contactOverflow: noContactCapacity.contactOverflow, pairRecords: noContactCapacity.pairRecords.length,
          contacts: noContactCapacity.contacts.length, ranges: noContactCapacity.pairRecords.map((row) => [row.contactStart, row.contactCount]) };
        contactCapacityPass = noContactCapacity.candidatePairCount === expectedCandidatePairs.length &&
          !noContactCapacity.pairOverflow && noContactCapacity.contactOverflow &&
          noContactCapacity.pairRecords.length === expectedCandidatePairs.length && noContactCapacity.contacts.length === 0 &&
          noContactCapacity.pairRecords.every((row) => row.contactCount === 0 && row.contactStart === 0);

        const capsuleManifold = sceneResult.pairRecords.find((row) => row.contactCount === 2 &&
          liveShapeById.get(row.bodyA)?.geometry === GEOMETRY.capsule &&
          liveShapeById.get(row.bodyB)?.geometry === GEOMETRY.capsule);
        if (capsuleManifold) {
          const capsuleIds = new Set([capsuleManifold.bodyA, capsuleManifold.bodyB]);
          const capsuleBounds = liveBounds.filter((row) => capsuleIds.has(row.id));
          const capsuleShapes = liveShapeRows.filter((row) => capsuleIds.has(row.body));
          const oneSlot = await backend.runSceneSphereNarrowphase(capsuleBounds, capsuleShapes, liveFilterState,
            { pairCapacity: 1, contactCapacity: 1 });
          oneSlotManifoldAtomicityPass = oneSlot.pairRecords.length === 1 && oneSlot.contactOverflow &&
            oneSlot.pairRecords[0].contactCount === 0 && oneSlot.contacts.length === 1;
          const twoSlots = await backend.runSceneSphereNarrowphase(capsuleBounds, capsuleShapes, liveFilterState,
            { pairCapacity: 1, contactCapacity: 2 });
          exactManifoldCapacityPass = twoSlots.pairRecords.length === 1 && !twoSlots.overflow &&
            twoSlots.pairRecords[0].contactCount === 2 && twoSlots.contacts.length === 2 &&
            twoSlots.pairRecords[0].contactStart === 0 && twoSlots.contacts.every((contact) => contact.positionValid);
        } else {
          oneSlotManifoldAtomicityPass = false;
          exactManifoldCapacityPass = false;
        }

        const noPairCapacity = await backend.runSceneSphereNarrowphase(liveBounds, liveShapeRows, liveFilterState,
          { pairCapacity: 0, contactCapacity: 0 });
        zeroPairCapacityPass = noPairCapacity.candidatePairCount === expectedCandidatePairs.length &&
          noPairCapacity.pairOverflow && noPairCapacity.pairRecords.length === 0 && noPairCapacity.contacts.length === 0;
      }
      assert(exactCapacityPass && overflowPass && contactCapacityPass && zeroPairCapacityPass &&
        oneSlotManifoldAtomicityPass && exactManifoldCapacityPass,
        `independent pair/contact capacity or atomic-manifold behavior failed: exact=${exactCapacityPass},pairOverflow=${overflowPass},zeroContacts=${contactCapacityPass}(${JSON.stringify(contactCapacityDetails)}),zeroPairs=${zeroPairCapacityPass},oneSlot=${oneSlotManifoldAtomicityPass},twoSlots=${exactManifoldCapacityPass}`);
      const lossProbe = await requestWebGPUBackend();
      assert(lossProbe.available, "secondary WebGPU device unavailable for loss test");
      await lossProbe.destroy();
      let lostDeviceRejected = false;
      try { await lossProbe.runSceneSphereNarrowphase([], [], liveFilterState); }
      catch (error) { lostDeviceRejected = String(error?.message).includes("device lost"); }
      assert(lostDeviceRejected, "destroyed WebGPU device was reused by M19");
      penetrationReport = ["M19_WASM_WEBGPU_PRIMITIVE_NARROWPHASE_PASS", `adapter=${JSON.stringify(backend.adapter)}`,
        supportMappingReport, gjkDiagnosticReport, epaDiagnosticReport, "M19_REFERENCE_FEATURE_DIAGNOSTIC_PASS", "M19_VF_EE_DIAGNOSTIC_PASS", featureSelectionReport, satFallbackReport, corpusReport,
        `shapeSnapshotVersion=${version()}`, `shapeSnapshotV2Version=2`, `filterStateV1Version=1`,
        `m19RecordSchema=${sceneResult.recordSchemaVersion},pairRecordBytes=${sceneResult.pairRecordBytes},contactRecordBytes=${sceneResult.contactRecordBytes},contactCapacity=${sceneResult.contactCapacity}`,
        `shapeRecords=${contactShapes.length}`, `candidatePairs=${pairs.length}`,
        `physxOverlapPairs=${cpuReferences.filter((item) => item.supported && item.overlap).length}`,
        `filterCPUvsPhysXvsWebGPU=${JSON.stringify(filterDiffs)}`,
        `contactDiffs=${JSON.stringify(contactDiffs)}`, "tangent=zero-depth-contact,separated=no-contact",
        `livePxSceneCandidates=${sceneResult.candidatePairCount}`, `liveFilterClasses=contact:${sceneContactPairs},trigger:${sceneTriggerPairs},filtered:${sceneFilteredPairs}`,
        "pairAndContactCapacity=exact,truncated,contactCapacityZero-with-pairs-preserved,pass",
        `manifoldCapacity=one-of-two-atomic-reject:${oneSlotManifoldAtomicityPass},exact-two-accepted:${exactManifoldCapacityPass},zero-pair-capacity:${zeroPairCapacityPass}`,
        `liveSupportedPrimitivePairs=${scenePrimitivePairs}`, `livePrimitivePairMatrix=${JSON.stringify(Object.fromEntries(primitivePairCounts))}`,
        `maxDepthError=${maximumDepthError}`,
        `contactPointReferencePairs=${sceneContactPointPairs}`, `contactPointPairMatrix=${JSON.stringify(Object.fromEntries(validContactPointKinds))}`,
        `maxContactNormalError=${maximumContactNormalError}`, `maxContactSeparationError=${maximumContactSeparationError}`,
        "sphereContactOffset=0.03-gap,within-0.04-sum,matched-PxGenerateContacts",
        `primitiveContactOffset=${offsetPrimitiveResults.join(",")}`,
        `capsuleBoxPxGenerateContactsOracle=${JSON.stringify(capsuleBoxOracle)}`,
        `capsuleBoxOracleSummary=orderedCases:${capsuleBoxOracle.length},forwardContacts:${capsuleBoxOracle.filter((row) => row.order === "capsule/box").reduce((sum, row) => sum + row.count, 0)},reverseNormalAndPointSetParity=pass,contactOffsetOnly=${capsuleBoxOffsetReference.count},offsetBelow/equal/above/beyond=${["offset-below-boundary","offset-boundary","offset-above-boundary","offset-beyond"].map((name) => capsuleBoxOracle.find((row) => row.name === name && row.order === "capsule/box").count).join("/")},separated=${capsuleBoxSeparatedReference.count}`,
        `maxContactPointError=${maximumContactPointError}`,
        `randomizedSphereContactPairs=${randomContactPointPairs}`,
        `interiorSphereBoxPointCases=${interiorSphereBoxPointPairs}/${interiorSphereBoxCases.length}`,
        "M18ToM19GPUResidency=direct-same-command-buffer", `capacityExact=${exactCapacityPass},overflow=${overflowPass}`,
        "invalidSceneSnapshot=rejected", "destroyedDevice=rejected",
        "emptyPairs=pass", "invalidBodyPair=rejected-before-dispatch",
        `capsuleBoxUnsupportedPairs=${capsuleBoxPairs}`, "readback=synchronized", "fallback=PhysX WASM reference remains available",
        "M19_STATUS=ACTIVE (schema-v2 pair/contact ranges, five supported primitive pair types, tested capsule/capsule and box/box manifolds, and five pair-type offset fixtures pass; capsule/box and evolving PxScene checkpoints remain open)"].join("\n");
    } finally {
      if (backend) await backend.destroy();
    }
    output.textContent = ["M19_WASM_SHAPE_SNAPSHOT_PASS", `version=${version()}`, `v1RecordBytes=${SNAPSHOT_V1_BYTES}`,
      `v2RecordBytes=${SNAPSHOT_BYTES}`,
      `rows=${rows.length}`, "box=supported,rotated,material,filter,trigger", "sphere/capsule=geometry+mode metadata",
      "plane=explicit-unsupported", "capacity=guarded", "bodyReuse=generation-checked",
      wasmContactReferenceReport,
      penetrationReport,
      "M19_STATUS=ACTIVE (schema-v2 pair/contact ranges, five supported primitive pair types, tested capsule/capsule and box/box manifolds, and five pair-type offset fixtures pass; capsule/box and evolving PxScene checkpoints remain open)"].join("\n");
  } finally {
    for (const body of bodies) if (body) destroyBody(world, body);
    destroyWorld(world);
  }
}

run().catch((error) => { output.textContent = `M19_WASM_SHAPE_SNAPSHOT_FAIL\n${error?.stack ?? error}`; console.error(error); });
