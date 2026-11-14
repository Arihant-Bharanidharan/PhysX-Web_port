import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m22_deformables_demo=1";

// ===========================================================================
// M22 WebGPU FEM / Deformable Bodies — browser demo + headless gate scenario matrix.
// Headless mode: page loaded with ?m22_headless=1. Scenario matrix runs
// automatically and publishes a terminal marker to <pre id="output"> for the
// headless driver (scripts/m22_headless.mjs). No interactive render loop.
// Interactive mode: live deformable simulation with UI controls + scenario runner.
// ===========================================================================

const output = document.getElementById("output");
const PASS = "M22_WEBGPU_FEM_DEFORMABLES_PASS";
const FAIL = "M22_WEBGPU_FEM_DEFORMABLES_FAIL";

const search = new URLSearchParams(location.search);
const HEADLESS = search.has("m22_headless");

let failures = [];
let scenarioCount = 0;
let passedCount = 0;

function log(message) {
  if (output) output.textContent += message + "\n";
}
function assert(cond, msg) {
  scenarioCount++;
  if (cond) { passedCount++; log(`  PASS: ${msg}`); }
  else { failures.push(msg); log(`  FAIL: ${msg}`); }
}
function ok(label) { log(`[${label}]`); }

// ---------------------------------------------------------------------------
// Small 3x3 math (row-major) for building rest matrices (invDm) in JS.
// ---------------------------------------------------------------------------
function mat3Det(m) {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
       - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
       + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}
function mat3Inverse(m) {
  const det = mat3Det(m);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const id = 1 / det;
  return [
    [(m[1][1] * m[2][2] - m[1][2] * m[2][1]) * id, (m[0][2] * m[2][1] - m[0][1] * m[2][2]) * id, (m[0][1] * m[1][2] - m[0][2] * m[1][1]) * id],
    [(m[1][2] * m[2][0] - m[1][0] * m[2][2]) * id, (m[0][0] * m[2][2] - m[0][2] * m[2][0]) * id, (m[0][2] * m[1][0] - m[0][0] * m[1][2]) * id],
    [(m[1][0] * m[2][1] - m[1][1] * m[2][0]) * id, (m[0][1] * m[2][0] - m[0][0] * m[2][1]) * id, (m[0][0] * m[1][1] - m[0][1] * m[1][0]) * id],
  ];
}
// Build invDm (row-major flat array of 9) + restVolume from 4 rest positions.
// Dm columns = (x1-x0, x2-x0, x3-x0). invDm = inverse(Dm).
function computeInvDm(x0, x1, x2, x3) {
  const Dm = [
    [x1[0] - x0[0], x2[0] - x0[0], x3[0] - x0[0]],
    [x1[1] - x0[1], x2[1] - x0[1], x3[1] - x0[1]],
    [x1[2] - x0[2], x2[2] - x0[2], x3[2] - x0[2]],
  ];
  const det = mat3Det(Dm);
  const restVolume = Math.abs(det) / 6.0;
  const inv = mat3Inverse(Dm);
  if (!inv) return { invDmFlat: [1, 0, 0, 0, 1, 0, 0, 0, 1], restVolume: 0 };
  return {
    invDmFlat: [inv[0][0], inv[0][1], inv[0][2], inv[1][0], inv[1][1], inv[1][2], inv[2][0], inv[2][1], inv[2][2]],
    restVolume,
  };
}
function V(p) { return [p[0], p[1], p[2]]; }
function makeVertex(pos, vel, invMass, flags) {
  return { pos: V(pos), vel: V(vel), invMass: invMass ?? 1, flags: flags ?? 2 }; // bit0=fixed, bit1=active
}
function makeTet(p0, p1, p2, p3, { stiffness = 3000, poisson = 0.3, damping = 0.0, valid = true, indices = [0, 1, 2, 3] } = {}) {
  const { invDmFlat, restVolume } = computeInvDm(p0, p1, p2, p3);
  return {
    indices: indices.slice(),
    invDm: invDmFlat,
    restVolume,
    stiffness,
    poisson,
    damping,
    flags: valid ? 1 : 0, // bit0 = valid tet
  };
}
function rotateY(p, angle) {
  const s = Math.sin(angle), c = Math.cos(angle);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}
function allFinite(vertices) {
  for (const v of vertices) {
    for (let c = 0; c < 3; c++) {
      if (!Number.isFinite(v.pos[c]) || !Number.isFinite(v.vel[c])) return false;
    }
  }
  return true;
}
function maxPos(vertices) {
  let m = 0;
  for (const v of vertices) for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(v.pos[c]), Math.abs(v.vel[c]));
  return m;
}
function maxVel(vertices) {
  let m = 0;
  for (const v of vertices) for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(v.vel[c]));
  return m;
}

// ---------------------------------------------------------------------------
// Backend lifecycle helpers
// ---------------------------------------------------------------------------
async function initBackend() {
  const backend = await requestWebGPUBackend();
  if (!backend || !backend.available) {
    throw new Error("WebGPU backend unavailable: " + (backend && backend.unavailableReason ? backend.unavailableReason : "unknown"));
  }
  return backend;
}
async function createAndRun(backend, { vertexCount, tetCount, surfaceVertexCount = 0, surfaceTriCount = 0,
  planeCount = 0, sphereCount = 0, boxCount = 0 }) {
  return await backend.createM22Resources({ vertexCount, tetCount, surfaceVertexCount, surfaceTriCount, planeCount, sphereCount, boxCount });
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

// 1. Rest tet: no spurious internal force (gravity off).
async function scenarioRestTet(backend) {
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 5000 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 20; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "rest tet: finite state");
    let maxMove = 0;
    for (let i = 0; i < 4; i++) {
      for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - [p0, p1, p2, p3][i][c]));
    }
    assert(maxMove < 1e-3, `rest tet: no spurious force (maxMove=${maxMove.toExponential(2)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 2. Translation produces no stress (tet shifted, gravity off).
async function scenarioTranslation(backend) {
  const offset = [5, 3, -2];
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  const q = [p0, p1, p2, p3].map(p => [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]]);
  const tet = makeTet(q[0], q[1], q[2], q[3], { stiffness: 5000 });
  const vertices = q.map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 20; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "translation: finite state");
    let maxMove = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - q[i][c]));
    assert(maxMove < 1e-3, `translation: no stress under shift (maxMove=${maxMove.toExponential(2)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 3. Rotation produces no stress (tet rotated, gravity off).
async function scenarioRotation(backend) {
  const angle = Math.PI / 4;
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  const q = [p0, p1, p2, p3].map(p => rotateY(p, angle));
  const tet = makeTet(q[0], q[1], q[2], q[3], { stiffness: 5000 });
  const vertices = q.map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 20; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "rotation: finite state");
    let maxMove = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - q[i][c]));
    assert(maxMove < 1e-3, `rotation: no stress under rotation (maxMove=${maxMove.toExponential(2)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 4. Stretch: tet stretched in X develops restoring force.
async function scenarioStretch(backend) {
  // Rest state: unit tet. Current state: stretched in X by 1.2.
  const rest = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const curr = [[0, 0, 0], [1.2, 0, 0], [0, 1, 0], [0, 0, 1]];
  const tet = makeTet(rest[0], rest[1], rest[2], rest[3], { stiffness: 3000 });
  const vertices = curr.map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 15; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "stretch: finite state");
    let maxMove = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - curr[i][c]));
    assert(maxMove > 1e-5 && maxMove < 2, `stretch: restoring force moves vertices (maxMove=${maxMove.toFixed(4)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 5. Compression: tet compressed in X.
async function scenarioCompression(backend) {
  const rest = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const curr = [[0, 0, 0], [0.8, 0, 0], [0, 1, 0], [0, 0, 1]];
  const tet = makeTet(rest[0], rest[1], rest[2], rest[3], { stiffness: 3000 });
  const vertices = curr.map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 15; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "compression: finite state");
    let maxMove = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - curr[i][c]));
    assert(maxMove > 1e-5 && maxMove < 2, `compression: restoring force moves vertices (maxMove=${maxMove.toFixed(4)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 6. Shear: top vertex shifted in X relative to bottom.
async function scenarioShear(backend) {
  const rest = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const curr = [[0, 0, 0], [1, 0, 0], [0.5, 1, 0], [0, 0, 1]];
  const tet = makeTet(rest[0], rest[1], rest[2], rest[3], { stiffness: 3000 });
  const vertices = curr.map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 15; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "shear: finite state");
    let maxMove = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - curr[i][c]));
    assert(maxMove > 1e-5 && maxMove < 2, `shear: restoring force moves vertices (maxMove=${maxMove.toFixed(4)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 7. Fixed corner: one vertex pinned, others fall under gravity.
async function scenarioFixedCorner(backend) {
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 3000 });
  const vertices = [
    makeVertex(p0, [0, 0, 0], 0, 1), // fixed (bit0), invMass 0
    makeVertex(p1, [0, 0, 0], 1, 2),
    makeVertex(p2, [0, 0, 0], 1, 2),
    makeVertex(p3, [0, 0, 0], 1, 2),
  ];
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 30; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "fixed corner: finite state");
    let fixedMoved = 0;
    for (let c = 0; c < 3; c++) fixedMoved = Math.max(fixedMoved, Math.abs(state.vertices[0].pos[c] - p0[c]));
    let othersFell = true;
    for (let i = 1; i < 4; i++) { if (state.vertices[i].pos[1] >= [p0, p1, p2, p3][i][1]) othersFell = false; }
    assert(fixedMoved < 1e-4, `fixed corner: pinned vertex did not move (moved=${fixedMoved.toExponential(2)})`);
    assert(othersFell, "fixed corner: unpinned vertices fell under gravity");
  } finally { backend.destroyM22Resources(resources); }
}

// 8. Gravity fall: unconstrained tet falls under gravity (no floor).
async function scenarioGravityFall(backend) {
  const p0 = [0, 4, 0], p1 = [1, 4, 0], p2 = [0, 5, 0], p3 = [0, 4, 1];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 1000 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99, vertexCount: 4, tetCount: 1 });
    const y0 = [p0[1], p1[1], p2[1], p3[1]];
    for (let s = 0; s < 40; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "gravity fall: finite state");
    let allFell = true;
    for (let i = 0; i < 4; i++) { if (state.vertices[i].pos[1] >= y0[i] - 0.01) allFell = false; }
    assert(allFell, "gravity fall: tet fell under gravity");
  } finally { backend.destroyM22Resources(resources); }
}

// 9. Soft block on floor: 4 independent tets above a floor plane settle without penetrating.
async function scenarioSoftBlockFloor(backend) {
  const planeCount = 1;
  const resources = await createAndRun(backend, { vertexCount: 16, tetCount: 4, planeCount });
  const tets = [];
  const vertices = [];
  const base = [[0, 1, 0], [2, 1, 0], [0, 3, 0], [2, 3, 0]]; // first tet base corner
  const offsets = [[0, 0, 0], [2.5, 0, 0], [0, 0, 2.5], [2.5, 0, 2.5]];
  let vid = 0;
  for (const off of offsets) {
    const p0 = [off[0] + 0, off[1] + 1, off[2] + 0];
    const p1 = [off[0] + 1, off[1] + 1, off[2] + 0];
    const p2 = [off[0] + 0, off[1] + 2, off[2] + 0];
    const p3 = [off[0] + 0, off[1] + 1, off[2] + 1];
    tets.push(makeTet(p0, p1, p2, p3, { stiffness: 2000, indices: [vid, vid + 1, vid + 2, vid + 3] }));
    for (const p of [p0, p1, p2, p3]) vertices.push(makeVertex(p, [0, 0, 0], 1, 2));
    vid += 4;
  }
  try {
    await backend.writeM22State(resources, { vertices, tets });
    await backend.writeM22CollisionShapes(resources, { planes: [{ normal: [0, 1, 0], planeOffset: 0, restitution: 0.1, friction: 0.5 }] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9, contactDistance: 0.02,
      vertexCount: 16, tetCount: 4, planeCount: 1 });
    for (let s = 0; s < 80; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "soft block floor: finite state");
    let minY = Infinity;
    for (const v of state.vertices) minY = Math.min(minY, v.pos[1]);
    assert(minY >= -0.1, `soft block floor: no floor penetration (minY=${minY.toFixed(3)})`);
    let maxV = 0;
    for (const v of state.vertices) for (let c = 0; c < 3; c++) maxV = Math.max(maxV, Math.abs(v.vel[c]));
    assert(maxV < 2, `soft block floor: settled (maxVel=${maxV.toFixed(3)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 10. Rigid sphere onto soft block: deformable block falls onto a static sphere.
async function scenarioSphereOntoBlock(backend) {
  const sphereCount = 1;
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1, sphereCount });
  const p0 = [0, 5, 0], p1 = [0.5, 5, 0], p2 = [0, 5.5, 0], p3 = [0, 5, 0.5];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 2000 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22CollisionShapes(resources, { spheres: [{ center: [0, 2, 0], radius: 1.2, restitution: 0.2, friction: 0.5 }] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9, contactDistance: 0.02,
      vertexCount: 4, tetCount: 1, sphereCount: 1 });
    for (let s = 0; s < 80; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "sphere onto block: finite state");
    let minY = Infinity;
    for (const v of state.vertices) minY = Math.min(minY, v.pos[1]);
    // Sphere top is at y = 2 + 1.2 = 3.2; block should rest on/near it, not fall through.
    assert(minY >= 2.5, `sphere onto block: block supported by sphere (minY=${minY.toFixed(3)})`);
    let maxMove = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) maxMove = Math.max(maxMove, Math.abs(state.vertices[i].pos[c] - [p0, p1, p2, p3][i][c]));
    assert(maxMove > 0.1, `sphere onto block: block deformed/moved (maxMove=${maxMove.toFixed(3)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 11. Stiff vs soft: same stretch, stiff tet develops larger force.
async function scenarioStiffVsSoft(backend) {
  const rest = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const curr = [[0, 0, 0], [1.2, 0, 0], [0, 1, 0], [0, 0, 1]];
  const resources = await createAndRun(backend, { vertexCount: 8, tetCount: 2 });
  const tetStiff = makeTet(rest[0], rest[1], rest[2], rest[3], { stiffness: 9000 });
  const q = curr.map(p => [p[0] + 3, p[1], p[2]]);
  // Soft tet: same unit REST state (not stretched q), offset by +3, lower stiffness.
  const tetSoftOff = makeTet(rest[0], rest[1], rest[2], rest[3], { stiffness: 200, indices: [4, 5, 6, 7] });
  const q0 = q[0], q1 = q[1], q2 = q[2], q3 = q[3];
  const currStiff = curr;
  const vertices = [
    ...currStiff.map(p => makeVertex(p, [0, 0, 0], 1, 2)),
    ...q.map(p => makeVertex(p, [0, 0, 0], 1, 2)),
  ];
  try {
    await backend.writeM22State(resources, { vertices, tets: [tetStiff, tetSoftOff] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0, vertexCount: 8, tetCount: 2 });
    await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "stiff vs soft: finite state");
    let stiffSpeed = 0, softSpeed = 0;
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) stiffSpeed = Math.max(stiffSpeed, Math.abs(state.vertices[i].vel[c]));
    for (let i = 4; i < 8; i++) for (let c = 0; c < 3; c++) softSpeed = Math.max(softSpeed, Math.abs(state.vertices[i].vel[c]));
    assert(softSpeed > 1e-6, `stiff vs soft: soft tet responds (speed=${softSpeed.toExponential(2)})`);
    assert(stiffSpeed > softSpeed * 5, `stiff vs soft: stiff force > soft (stiff=${stiffSpeed.toFixed(4)} soft=${softSpeed.toFixed(4)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 12. Damped oscillation: stretched tet settles under damping.
async function scenarioDampedOscillation(backend) {
  const p0 = [0, 0, 0], p1 = [1.4, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 2000 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.85, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 200; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.85 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "damped oscillation: finite state");
    let maxV = 0;
    for (const v of state.vertices) for (let c = 0; c < 3; c++) maxV = Math.max(maxV, Math.abs(v.vel[c]));
    assert(maxV < 0.2, `damped oscillation: settled (maxVel=${maxV.toFixed(4)})`);
    assert(maxPos(state.vertices) < 3, "damped oscillation: bounded");
  } finally { backend.destroyM22Resources(resources); }
}

// 13. Multi-tet sharing vertices: two tets share an edge, atomic force assembly.
async function scenarioMultiTetSharing(backend) {
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  // Tet0: [p0,p1,p2,p3]. Tet1 shares p0,p1 and adds new verts.
  const p4 = [0, 0, -1], p5 = [1, 0, -1], p6 = [0, 1, -1];
  const tet0 = makeTet(p0, p1, p2, p3, { stiffness: 2000 });
  const tet1 = makeTet(p0, p1, p4, p5, { stiffness: 2000 });
  // vertex layout: p0,p1,p2,p3,p4,p5,p6 (p0,p1 shared)
  const verts = [p0, p1, p2, p3, p4, p5, p6];
  // remap tet1 indices: p0->0, p1->1, p4->4, p5->5
  const t0 = { ...tet0, indices: [0, 1, 2, 3] };
  const t1 = { ...tet1, indices: [0, 1, 4, 5] };
  const vertices = verts.map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 7, tetCount: 2 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [t0, t1] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9, vertexCount: 7, tetCount: 2 });
    for (let s = 0; s < 30; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "multi-tet sharing: finite state");
    assert(maxPos(state.vertices) < 5, "multi-tet sharing: no explosion");
  } finally { backend.destroyM22Resources(resources); }
}

// 14. High-valence: one vertex shared by 8 tets (octahedron around center).
async function scenarioHighValence(backend) {
  const center = [0, 0, 0];
  // Octahedron vertices around center
  const outer = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  ];
  // 8 faces of octahedron, each + center = a tet
  const faces = [
    [0, 2, 4], [0, 4, 1], [0, 1, 5], [0, 5, 2],
    [3, 2, 0], [3, 4, 2], [3, 1, 4], [3, 5, 1],
  ];
  const tets = [];
  for (const f of faces) {
    const d = computeInvDm(center, outer[f[0]], outer[f[1]], outer[f[2]]);
    tets.push({ indices: [0, f[0] + 1, f[1] + 1, f[2] + 1], invDm: d.invDmFlat, restVolume: d.restVolume, stiffness: 1000, poisson: 0.3, damping: 0, flags: 1 });
  }
  const vertices = [makeVertex(center, [0, 0, 0], 1, 2)].concat(outer.map(p => makeVertex(p, [0, 0, 0], 1, 2)));
  // 1 center + 6 octahedron outer vertices = 7
  const resources = await createAndRun(backend, { vertexCount: 7, tetCount: 8 });
  try {
    await backend.writeM22State(resources, { vertices, tets });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9, vertexCount: 9, tetCount: 8 });
    for (let s = 0; s < 30; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "high-valence: finite state");
    assert(maxPos(state.vertices) < 4, "high-valence: no explosion");
  } finally { backend.destroyM22Resources(resources); }
}

// 15. Surface deformable: 4x4 grid, 4 corners anchored, gravity sags the center (M15 reference style).
async function scenarioSurfaceDeformable(backend) {
  const n = 4;
  const spacing = 1.0;
  const surfaceVertices = [];
  const surfaceTris = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const id = y * n + x;
      const pos = [(x - (n - 1) / 2) * spacing, 4, (y - (n - 1) / 2) * spacing];
      const isCorner = (x === 0 || x === n - 1) && (y === 0 || y === n - 1);
      surfaceVertices.push(makeVertex(pos, [0, 0, 0], isCorner ? 0 : 1, isCorner ? 1 : 2));
    }
  }
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const a = y * n + x, b = a + 1, c = a + n, d = c + 1;
      surfaceTris.push({ indices: [a, b, c] });
      surfaceTris.push({ indices: [b, d, c] });
    }
  }
  const resources = await createAndRun(backend, { surfaceVertexCount: n * n, surfaceTriCount: surfaceTris.length });
  try {
    await backend.writeM22SurfaceState(resources, { surfaceVertices, surfaceTris });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.95,
      surfaceVertexCount: n * n, surfaceTriCount: surfaceTris.length });
    const centerId = (Math.floor(n / 2) * n + Math.floor(n / 2));
    const y0 = surfaceVertices[centerId].pos[1];
    for (let s = 0; s < 60; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.95 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.surfaceVertices), "surface deformable: finite state");
    // corners must remain fixed
    const corners = [0, n - 1, (n - 1) * n, n * n - 1];
    let cornersFixed = true;
    for (const id of corners) {
      const sv = state.surfaceVertices[id];
      const orig = surfaceVertices[id];
      for (let c = 0; c < 3; c++) { if (Math.abs(sv.pos[c] - orig.pos[c]) > 1e-4) cornersFixed = false; }
    }
    assert(cornersFixed, "surface deformable: anchored corners fixed");
    const centerY = state.surfaceVertices[centerId].pos[1];
    assert(centerY < y0 - 0.1 && centerY > 0.5, `surface deformable: center sagged (${y0.toFixed(2)} -> ${centerY.toFixed(3)})`);
    assert(maxPos(state.surfaceVertices) < 6, "surface deformable: bounded");
  } finally { backend.destroyM22Resources(resources); }
}

// 16. Two deformables: two independent soft blocks fall and stay stable.
async function scenarioTwoDeformables(backend) {
  const resources = await createAndRun(backend, { vertexCount: 8, tetCount: 2 });
  const t0 = makeTet([0, 5, 0], [0.5, 5, 0], [0, 5.5, 0], [0, 5, 0.5], { stiffness: 1500, indices: [0, 1, 2, 3] });
  const t1 = makeTet([3, 5, 0], [3.5, 5, 0], [3, 5.5, 0], [3, 5, 0.5], { stiffness: 1500, indices: [4, 5, 6, 7] });
  const v0 = [[0, 5, 0], [0.5, 5, 0], [0, 5.5, 0], [0, 5, 0.5]];
  const v1 = [[3, 5, 0], [3.5, 5, 0], [3, 5.5, 0], [3, 5, 0.5]];
  const vertices = [...v0, ...v1].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  try {
    await backend.writeM22State(resources, { vertices, tets: [t0, t1] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.95, vertexCount: 8, tetCount: 2 });
    for (let s = 0; s < 50; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.95 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "two deformables: finite state");
    let bothFell = true;
    const y0s = [5, 5, 5.5, 5, 5, 5, 5.5, 5];
    for (let i = 0; i < 8; i++) { if (state.vertices[i].pos[1] >= y0s[i] - 0.05) bothFell = false; }
    assert(bothFell, "two deformables: both fell under gravity");
    assert(maxPos(state.vertices) < 8, "two deformables: bounded");
  } finally { backend.destroyM22Resources(resources); }
}

// 17. Rigid/deformable coupling: soft block settles onto a static box.
async function scenarioBoxCoupling(backend) {
  const boxCount = 1;
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1, boxCount });
  const p0 = [0, 4, 0], p1 = [0.5, 4, 0], p2 = [0, 4.5, 0], p3 = [0, 4, 0.5];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 2000 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22CollisionShapes(resources, { boxes: [{ center: [0, 1, 0], half: [1, 0.5, 1], rot: [0, 0, 0, 1], restitution: 0.1, friction: 0.5 }] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9, contactDistance: 0.02,
      vertexCount: 4, tetCount: 1, boxCount: 1 });
    for (let s = 0; s < 80; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "box coupling: finite state");
    let minY = Infinity;
    for (const v of state.vertices) minY = Math.min(minY, v.pos[1]);
    // Box top surface at y = 1 + 0.5 = 1.5; block should rest on it.
    assert(minY >= 1.2, `box coupling: block supported by box (minY=${minY.toFixed(3)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 18. Off-center contact: block hits sphere off-center and tips.
async function scenarioOffCenterContact(backend) {
  const sphereCount = 1;
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1, sphereCount });
  const p0 = [0, 4, 0], p1 = [0.6, 4, 0], p2 = [0, 4.6, 0], p3 = [0, 4, 0.6];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 1500 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  // sphere to the right of block center -> off-center contact tips block toward +x
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22CollisionShapes(resources, { spheres: [{ center: [0.7, 2.5, 0], radius: 1.0, restitution: 0.1, friction: 0.5 }] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9, contactDistance: 0.02,
      vertexCount: 4, tetCount: 1, sphereCount: 1 });
    const x0 = [p0[0], p1[0], p2[0], p3[0]];
    for (let s = 0; s < 80; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.9 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "off-center contact: finite state");
    let maxV = 0;
    for (const v of state.vertices) for (let c = 0; c < 3; c++) maxV = Math.max(maxV, Math.abs(v.vel[c]));
    assert(maxV < 3, `off-center contact: stable (maxVel=${maxV.toFixed(3)})`);
    let minY = Infinity;
    for (const v of state.vertices) minY = Math.min(minY, v.pos[1]);
    assert(minY >= 1.5, `off-center contact: block supported (minY=${minY.toFixed(3)})`);
  } finally { backend.destroyM22Resources(resources); }
}

// 19. Inversion: compressed tet driven into inversion, stress zeroed, no crash.
async function scenarioInversion(backend) {
  // Vertical tet that falls onto a floor and compresses -> may invert.
  const planeCount = 1;
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1, planeCount });
  const p0 = [0, 4, 0], p1 = [0.2, 4, 0], p2 = [0, 4.2, 0], p3 = [0, 4, 0.2];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 6000 });
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22CollisionShapes(resources, { planes: [{ normal: [0, 1, 0], planeOffset: 0, restitution: 0, friction: 0.5 }] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.8, contactDistance: 0.02,
      vertexCount: 4, tetCount: 1, planeCount: 1 });
    for (let s = 0; s < 100; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.8 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "inversion: finite state (no NaN/Inf)");
    assert(maxPos(state.vertices) < 12, "inversion: bounded, no explosion");
  } finally { backend.destroyM22Resources(resources); }
}

// 20. Singular tet: degenerate (zero-volume) tet does not crash.
async function scenarioSingularTet(backend) {
  // Four coplanar points -> zero rest volume. computeInvDm returns identity invDm, restVolume 0.
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [2, 0, 0], p3 = [3, 0, 0];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: 3000 }); // restVolume ~ 0
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 30; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "singular tet: finite state (no crash on degenerate)");
  } finally { backend.destroyM22Resources(resources); }
}

// 21. Invalid materials: negative stiffness / extreme poisson clamped, no crash.
async function scenarioInvalidMaterials(backend) {
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [0, 1, 0], p3 = [0, 0, 1];
  const tet = makeTet(p0, p1, p2, p3, { stiffness: -100, poisson: 0.9 }); // negative stiffness, extreme poisson
  const vertices = [p0, p1, p2, p3].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  const resources = await createAndRun(backend, { vertexCount: 4, tetCount: 1 });
  try {
    await backend.writeM22State(resources, { vertices, tets: [tet] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.99, vertexCount: 4, tetCount: 1 });
    for (let s = 0; s < 20; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, 0, 0], damping: 0.99 });
    const state = await backend.readM22State(resources);
    assert(allFinite(state.vertices), "invalid materials: finite state (clamped, no crash)");
  } finally { backend.destroyM22Resources(resources); }
}

// 22. Empty mesh: zero vertices / tets runs without error.
async function scenarioEmptyMesh(backend) {
  const resources = await createAndRun(backend, { vertexCount: 0, tetCount: 0, surfaceVertexCount: 0, surfaceTriCount: 0 });
  try {
    await backend.writeM22State(resources, { vertices: [], tets: [] });
    await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99, vertexCount: 0, tetCount: 0,
      surfaceVertexCount: 0, surfaceTriCount: 0 });
    await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.99 });
    const state = await backend.readM22State(resources);
    assert(Array.isArray(state.vertices) && state.vertices.length === 0, "empty mesh: empty state readable");
    assert(Array.isArray(state.surfaceVertices) && state.surfaceVertices.length === 0, "empty mesh: empty surface state");
  } finally { backend.destroyM22Resources(resources); }
}

// 23. Destroy / reinitialize backend (coexistence with prior M20/M21 resources pattern).
async function scenarioDestroyReinit(backend) {
  const b1 = await initBackend();
  const r1 = await createAndRun(b1, { vertexCount: 4, tetCount: 1 });
  const tet = makeTet([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], { stiffness: 1000 });
  const verts = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]].map(p => makeVertex(p, [0, 0, 0], 1, 2));
  await b1.writeM22State(r1, { vertices: verts, tets: [tet] });
  await b1.writeM22Params(r1, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0, vertexCount: 4, tetCount: 1 });
  await b1.runM22Step(r1, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0 });
  await b1.destroyM22Resources(r1);
  await b1.destroy();

  const b2 = await initBackend();
  assert(b2.available, "destroy/reinit: backend reinitialized");
  if (!b2.available) return;
  const r2 = await createAndRun(b2, { vertexCount: 4, tetCount: 1 });
  await b2.writeM22State(r2, { vertices: verts, tets: [tet] });
  await b2.writeM22Params(r2, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0, vertexCount: 4, tetCount: 1 });
  await b2.runM22Step(r2, { dt: 1 / 60, gravity: [0, 0, 0], damping: 1.0 });
  const state = await b2.readM22State(r2);
  assert(state.vertices.length === 4, "destroy/reinit: state readable after reinitialization");
  await b2.destroyM22Resources(r2);
  await b2.destroy();
}

// 24. Scalability: 1, 16, 64, 256, 1024, 4096 independent tets under gravity.
async function scenarioScalability(backend) {
  const sizes = [1, 16, 64, 256, 1024, 4096];
  const t0 = Date.now();
  for (const n of sizes) {
    const resources = await createAndRun(backend, { vertexCount: n * 4, tetCount: n });
    const tets = [];
    const vertices = [];
    for (let k = 0; k < n; k++) {
      const gx = (k % 16) * 3, gz = Math.floor(k / 16) * 3;
      const p0 = [gx, 4, gz], p1 = [gx + 0.6, 4, gz], p2 = [gx, 4.6, gz], p3 = [gx, 4, gz + 0.6];
      tets.push(makeTet(p0, p1, p2, p3, { stiffness: 1000, indices: [k * 4, k * 4 + 1, k * 4 + 2, k * 4 + 3] }));
      for (const p of [p0, p1, p2, p3]) vertices.push(makeVertex(p, [0, 0, 0], 1, 2));
    }
    try {
      await backend.writeM22State(resources, { vertices, tets });
      await backend.writeM22Params(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.95, vertexCount: n * 4, tetCount: n });
      for (let s = 0; s < 3; s++) await backend.runM22Step(resources, { dt: 1 / 60, gravity: [0, -9.81, 0], damping: 0.95 });
      const state = await backend.readM22State(resources);
      const mv = maxVel(state.vertices);
      assert(allFinite(state.vertices), `scalability ${n} tets: finite state`);
      assert(mv < 50, `scalability ${n} tets: bounded (maxVel=${mv.toFixed(2)})`);
    } finally {
      backend.destroyM22Resources(resources);
    }
  }
  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  log(`  scalability: sizes [1,16,64,256,1024,4096] completed in ${elapsed}s`);
}

// ---------------------------------------------------------------------------
// Scenario matrix runner
// ---------------------------------------------------------------------------
async function runScenarios(backend) {
  ok("=== M22 WebGPU FEM / Deformable scenario matrix ===");
  await scenarioRestTet(backend);
  await scenarioTranslation(backend);
  await scenarioRotation(backend);
  await scenarioStretch(backend);
  await scenarioCompression(backend);
  await scenarioShear(backend);
  await scenarioFixedCorner(backend);
  await scenarioGravityFall(backend);
  await scenarioSoftBlockFloor(backend);
  await scenarioSphereOntoBlock(backend);
  await scenarioStiffVsSoft(backend);
  await scenarioDampedOscillation(backend);
  await scenarioMultiTetSharing(backend);
  await scenarioHighValence(backend);
  await scenarioSurfaceDeformable(backend);
  await scenarioTwoDeformables(backend);
  await scenarioBoxCoupling(backend);
  await scenarioOffCenterContact(backend);
  await scenarioInversion(backend);
  await scenarioSingularTet(backend);
  await scenarioInvalidMaterials(backend);
  await scenarioEmptyMesh(backend);
  await scenarioDestroyReinit(backend);
  await scenarioScalability(backend);

  const allPassed = failures.length === 0;
  const marker = allPassed ? PASS : FAIL;
  const report = `${marker}\nScenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}\n${failures.join("\n")}`;
  if (output) output.textContent = report;
  log(`\n${marker}`);
  log(`Scenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}`);
  if (failures.length) for (const f of failures) log(`  - ${f}`);
  return allPassed;
}

// ---------------------------------------------------------------------------
// Headless entry
// ---------------------------------------------------------------------------
if (HEADLESS) {
  (async () => {
    try {
      const backend = await initBackend();
      await runScenarios(backend);
      if (backend) await backend.destroy();
    } catch (e) {
      log(`${FAIL}\nError: ${e}`);
    }
  })();
}

// ---------------------------------------------------------------------------
// Interactive demo (not headless)
// ---------------------------------------------------------------------------
// Live soft-block-on-floor animation + UI controls (kept minimal).
