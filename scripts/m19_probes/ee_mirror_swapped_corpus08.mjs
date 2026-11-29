// ee_mirror_swapped_corpus08.mjs
// Ordering check for the M19 live-scene corner failure.
//
// WGSL m19CapsuleBoxManifold (webgpu_backend.js:2152) calls m19EeRun with
//   p0 = segment.pointA = center - axis*halfHeight   (-halfHeight)
//   p1 = segment.pointB = center + axis*halfHeight   (+halfHeight)
// while native GuPCMContactGenSphereCapsule.cpp generateEE is fed
//   p = p0 = +halfHeight, q = p1 = -halfHeight
// (trace: capsule_segment_p0_bits=3f614802,3fd70a3e,3f6147ae).
//
// The WGSL arithmetic was already proven bit-exact vs native with the native
// ordering (scripts/m19_probes/ee_mirror_corpus08.mjs: d/np/nq/npq/segmentT all
// match the trace hex). This probe re-runs the same f32 code with the
// production WGSL ordering to see whether the witness it produces is the one
// the gate observed (gpu world y = 0.457130491733551).

const f = Math.fround;

function fromBits(hex) {
  const u = new Uint32Array([parseInt(hex, 16)]);
  return new Float32Array(u.buffer)[0];
}
function bits(x) {
  const u = new Uint32Array(1);
  new Float32Array(u.buffer)[0] = f(x);
  return '0x' + u[0].toString(16).toUpperCase().padStart(8, '0');
}

const V = {
  sub: (a, b) => ({ x: f(a.x - b.x), y: f(a.y - b.y), z: f(a.z - b.z) }),
  add: (a, b) => ({ x: f(a.x + b.x), y: f(a.y + b.y), z: f(a.z + b.z) }),
  mul: (a, s) => ({ x: f(a.x * s), y: f(a.y * s), z: f(a.z * s) }),
  madd: (v, s_, c) => ({ x: f(f(v.x * s_) + c.x), y: f(f(v.y * s_) + c.y), z: f(f(v.z * s_) + c.z) }),
  dot: (a, b) => f(f(f(a.x * b.x) + f(a.y * b.y)) + f(a.z * b.z)),
  cross: (a, b) => ({
    x: f(f(a.y * b.z) - f(a.z * b.y)),
    y: f(f(a.z * b.x) - f(a.x * b.z)),
    z: f(f(a.x * b.y) - f(a.y * b.x)),
  }),
};

const halfExtents = { x: 0.75, y: 0.75, z: 0.75 };
const normal = { x: fromBits('3f3505ce'), y: 0, z: fromBits('3f350417') };

// Trace capsule_segment_p0 (+halfHeight) and p1 (-halfHeight).
const nativeP = { x: fromBits('3f614802'), y: fromBits('3fd70a3e'), z: fromBits('3f6147ae') };
const nativeQ = { x: fromBits('3f6147fe'), y: fromBits('3da3d6f8'), z: fromBits('3f6147ae') };

const faceStarts = [0, 3, 2, 1, 1, 2, 6, 5, 5, 6, 7, 4, 4, 7, 3, 0, 3, 7, 6, 2, 4, 0, 1, 5];
const faceEnds = [1, 0, 3, 2, 5, 1, 2, 6, 4, 5, 6, 7, 0, 4, 7, 3, 2, 3, 7, 6, 5, 4, 0, 1];
const signs = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];

const face = 1;
const capsuleRadiusAndContactDistance = f(0.400000006 + 0.0399999991);

// Native generateEE semantics: witnessA is capsule-LOCAL (box-local point
// projected onto the axis, expressed relative to the capsule centre), and is
// reported relative to the segment it was handed. Under the native ordering
// witnessA = +axisCoordinateAlong(pq); under the swapped ordering the same
// kernel emits the mirror-signed coordinate, i.e. the GATE-SEEN value.

function runEdges(p, q, label) {
  const pq = V.sub(q, p);
  const out = [];
  console.log(`\n===== ${label}:  p=(%s,%s,%s)  q=(%s,%s,%s)`,
    bits(p.x), bits(p.y), bits(p.z), bits(q.x), bits(q.y), bits(q.z));
  for (let edgeOrdinal = 0; edgeOrdinal < 4; edgeOrdinal++) {
    const edgeIndex = face * 4 + edgeOrdinal;
    const startVertex = faceStarts[edgeIndex];
    const endVertex = faceEnds[edgeIndex];
    const a = {
      x: signs[startVertex][0] * halfExtents.x,
      y: signs[startVertex][1] * halfExtents.y,
      z: signs[startVertex][2] * halfExtents.z,
    };
    const b = {
      x: signs[endVertex][0] * halfExtents.x,
      y: signs[endVertex][1] * halfExtents.y,
      z: signs[endVertex][2] * halfExtents.z,
    };
    const ab = V.sub(b, a);
    const n = V.cross(ab, normal);
    const d = V.dot(n, a);
    const np = V.dot(n, p);
    const nq = V.dot(n, q);
    if (f(f(np - d) * f(nq - d)) > 0) { console.log(`  edge ${edgeOrdinal}: reject (segment does not cross plane)`); continue; }
    const npq = V.dot(n, pq);
    if (npq === 0) { console.log(`  edge ${edgeOrdinal}: reject (npq == 0)`); continue; }
    const segmentT = f(f(d - np) / npq);
    const localPointA = V.madd(pq, segmentT, p);
    const perNormal = V.cross(normal, pq);
    const ap = V.sub(localPointA, a);
    const edgeT = f(V.dot(perNormal, ap) / V.dot(perNormal, ab));
    if (edgeT < -0.005 || edgeT > 1.005) { console.log(`  edge ${edgeOrdinal}: reject (band), edgeT=${edgeT}`); continue; }
    const v = V.sub(ap, V.mul(ab, edgeT));
    const signedDistance = V.dot(v, normal);
    if (signedDistance > capsuleRadiusAndContactDistance) { console.log(`  edge ${edgeOrdinal}: reject (inflatedRadius), sd=${signedDistance}`); continue; }
    const pointB = V.sub(localPointA, v);
    out.push({ edgeOrdinal, localPointA, pointB, signedDistance, segmentT, edgeT, startVertex, endVertex });
    console.log(`  edge ${edgeOrdinal}: ACCEPT`);
    console.log(`     localPointA = (${bits(localPointA.x)}, ${bits(localPointA.y)}, ${bits(localPointA.z)})`);
    console.log(`     pointB      = (${bits(pointB.x)}, ${bits(pointB.y)}, ${bits(pointB.z)})`);
    console.log(`     signedDistance=${bits(signedDistance)}  segmentT=${bits(segmentT)}  edgeT=${bits(edgeT)}`);
  }
  return out;
}

const native = runEdges(nativeP, nativeQ, 'NATIVE ordering (p0 = +halfHeight)');
const swapped = runEdges(nativeQ, nativeP, 'WGSL production ordering (p0 = -halfHeight, webgpu_backend.js:2152)');

console.log('\n===== DECISION');
const gpuY = 0.457130491733551;
const nativeY = 0.548608065;
const swappedYMatch = swapped.find((r) => Math.abs(r.localPointA.y - gpuY) < 1e-6);
const nativeYMatch = native.find((r) => Math.abs(r.localPointA.y - nativeY) < 1e-6);
console.log(`native   ordering contact whose localPointA.y ~= 0.548608065 (PhysX oracle): ${nativeYMatch ? `edge ${nativeYMatch.edgeOrdinal}` : 'NONE'}`);
console.log(`swapped  ordering contact whose localPointA.y ~= 0.457130491733551 (GPU gate): ${swappedYMatch ? `edge ${swappedYMatch.edgeOrdinal}` : 'NONE'}`);
console.log(`\ngate saw point 1 world y = 0.457130491733551 (bits ${bits(gpuY)})`);
console.log(`PhysX reference world y   = 0.5486079454421997 (bits ${bits(0.5486079454421997)})`);
console.log(`\nlocalPointA.y from swapped ordering, edge 3 = ${swapped[1] ? swapped[1].localPointA.y : 'n/a'} -> ${swapped[1] ? bits(swapped[1].localPointA.y) : ''}`);
