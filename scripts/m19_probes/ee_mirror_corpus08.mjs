// ee_mirror_corpus08.mjs
// Exact f32 mirror of the WGSL m19EeRun (M19_CAPSULE_BOX_EE_CORE_WGSL) and of
// native GuPCMContactGenSphereCapsule.cpp generateEE, for the corner fixture
// (corpus-08-corner-capsule-box). Inputs are the bit-exact f32 values recorded
// in m19_pcm_trace.log so the mirror can be compared field by field.
//
// Purpose: find why the GPU emits capsule-axis witness y = 0.457130491733551
// where native emits 0.548608065.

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

// IEEE-754 f32 helpers: elementwise ops, no FMA contraction.
const V = {
  sub: (a, b) => ({ x: f(a.x - b.x), y: f(a.y - b.y), z: f(a.z - b.z) }),
  add: (a, b) => ({ x: f(a.x + b.x), y: f(a.y + b.y), z: f(a.z + b.z) }),
  mul: (a, s) => ({ x: f(a.x * s), y: f(a.y * s), z: f(a.z * s) }),
  madd: (a, b, c) => ({ x: f(f(a.x * b.x) + c.x), y: f(f(a.y * b.y) + c.y), z: f(f(a.z * b.z) + c.z) }),
  // V3ScaleAdd(a, t, b) = b + a*t  (a is a vector, t a scalar).
  scaleAdd: (a, t, b) => ({ x: f(f(a.x * t) + b.x), y: f(f(a.y * t) + b.y), z: f(f(a.z * t) + b.z) }),
  dot: (a, b) => f(f(f(a.x * b.x) + f(a.y * b.y)) + f(a.z * b.z)),
  cross: (a, b) => ({
    x: f(f(a.y * b.z) - f(a.z * b.y)),
    y: f(f(a.z * b.x) - f(a.x * b.z)),
    z: f(f(a.x * b.y) - f(a.y * b.x)),
  }),
};

const halfExtents = { x: 0.75, y: 0.75, z: 0.75 };
const normal = {
  x: fromBits('3f3505ce'), y: 0, z: fromBits('3f350417'),
};
const p = { x: fromBits('3f614802'), y: fromBits('3fd70a3e'), z: fromBits('3f6147ae') };
const q = { x: fromBits('3f6147fe'), y: fromBits('3da3d6f8'), z: fromBits('3f6147ae') };

const faceStarts = [0, 3, 2, 1, 1, 2, 6, 5, 5, 6, 7, 4, 4, 7, 3, 0, 3, 7, 6, 2, 4, 0, 1, 5];
const faceEnds = [1, 0, 3, 2, 5, 1, 2, 6, 4, 5, 6, 7, 0, 4, 7, 3, 2, 3, 7, 6, 5, 4, 0, 1];
const signs = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];

// Native trace values for cross-checking (m19_pcm_trace.log 729-787).
const TRACE = {
  0: { ab: [0, 0, 1.5], n: ['00000000', '3F87C45A', '00000000'], d: 'BF4BA687', np: '3FE416AC', nq: '3DADC80E', temp: '401138DD' },
  1: { ab: [0, -1.5, 0], n: ['BF87C311', '00000000', '3F87C45A'], d: 'BFCBA590', np: '37F50000', nq: '37F78000', temp: '40220186' },
  2: { ab: [0, 0, -1.5], n: ['00000000', 'BF87C45A', '00000000'], d: 'BF4BA687', np: 'BFE416AC', nq: 'BDADC80E', temp: 'BF33759E', npq: '3FD93A2B', segTValue: '3F14CCCC' },
  3: { ab: [0, 1.5, 0], n: ['3F87C311', '00000000', 'BF87C45A'], d: 'B7F68000', np: 'B7F50000', nq: 'B7F78000', temp: 'A8C00000', npq: 'B487C311', segTValue: '3F3505D0' },
};

const face = 1;
const capsuleRadiusAndContactDistance = f(0.400000006 + 0.0399999991);

console.log('inputs: normal.x=%s normal.z=%s', bits(normal.x), bits(normal.z));
console.log('p=%s,%s,%s  q=%s,%s,%s', bits(p.x), bits(p.y), bits(p.z), bits(q.x), bits(q.y), bits(q.z));
console.log('capsuleRadiusAndContactDistance=%s', bits(capsuleRadiusAndContactDistance));

const pq = V.sub(q, p);
let count = 0;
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
  const temp = f(f(np - d) * f(nq - d));
  console.log('\n--- WGSL edge %d  (startVertex=%d endVertex=%d a=%s,%s,%s)', edgeOrdinal, startVertex, endVertex,
    a.x, a.y, a.z);
  console.log('  ab=%s,%s,%s', bits(ab.x), bits(ab.y), bits(ab.z));
  console.log('  n =%s,%s,%s', bits(n.x), bits(n.y), bits(n.z));
  console.log('  d =%s  np=%s nq=%s  temp=%s', bits(d), bits(np), bits(nq), bits(temp));
  const t = TRACE[edgeOrdinal];
  console.log('  native d=%s np=%s nq=%s temp=%s', t.d, t.np, t.nq, t.temp);
  console.log('  native n=%s,%s,%s', t.n[0], t.n[1], t.n[2]);

  if (temp > 0) { console.log('  REJECT (temp>0)'); continue; }
  const npq = V.dot(n, pq);
  console.log('  npq=%s (native %s)', bits(npq), t.npq ?? '-');
  if (npq === 0) { console.log('  REJECT (npq==0)'); continue; }
  const segmentT = f(f(d - np) / npq);
  const localPointA = V.scaleAdd(pq, segmentT, p);
  console.log('  segmentT=%s  localPointA=%s,%s,%s', bits(segmentT), bits(localPointA.x), bits(localPointA.y), bits(localPointA.z));
  console.log('  native segTValue=%s  localPointA=(0.880004823,0.548608065,0.879999995)', t.segTValue ?? '-');
  const perNormal = V.cross(normal, pq);
  const ap = V.sub(localPointA, a);
  const edgeDenominator = V.dot(perNormal, ab);
  const nom = V.dot(perNormal, ap);
  const edgeT = f(nom / edgeDenominator);
  console.log('  perNormal=%s,%s,%s', bits(perNormal.x), bits(perNormal.y), bits(perNormal.z));
  console.log('  ap=%s,%s,%s', bits(ap.x), bits(ap.y), bits(ap.z));
  console.log('  edgeDenominator=%s nom=%s edgeT=%s', bits(edgeDenominator), bits(nom), bits(edgeT));
  if (edgeT < -0.005 || edgeT > 1.005) { console.log('  REJECT (band)'); continue; }
  const v = V.sub(ap, V.mul(ab, edgeT));
  const signedDistance = V.dot(v, normal);
  console.log('  v=%s,%s,%s signedDistance=%s', bits(v.x), bits(v.y), bits(v.z), bits(signedDistance));
  console.log('  native v=(0.130004823,0.0883899927,0.129999995) signedDist=0x3E3C437A' + (edgeOrdinal === 3 ? '' : ' / ' + (edgeOrdinal === 2 ? '0x3E3C4380' : '')));
  if (signedDistance > capsuleRadiusAndContactDistance) { console.log('  REJECT (inflatedRadius)'); continue; }
  const pointB = V.sub(localPointA, v);
  console.log('  ACCEPT localPointA=(%s,%s,%s) pointB=(%s,%s,%s)',
    bits(localPointA.x), bits(localPointA.y), bits(localPointA.z),
    bits(pointB.x), bits(pointB.y), bits(pointB.z));
  console.log('  native witnessA=(-0.33139196,2.00996553e-08,0) witnessB=(0.75,0.460218072,0.75)' + (edgeOrdinal === 2 ? '(ee0: A=-0.129999951,-1.54972e-8,0 B=0.75,0.75,0.74999994)' : ''));
  count++;
}
console.log('\ncount=%d (native ee_summary candidate_count=2)', count);

// Back out what the gate actually saw: gpu world y = 0.457130491733551.
const capsuleCenterBoxLocal = { x: fromBits('3f614800'), y: fromBits('3f6147ae'), z: fromBits('3f6147ae') };
console.log('\ncapsule center box-local = %s,%s,%s', bits(capsuleCenterBoxLocal.x), bits(capsuleCenterBoxLocal.y), bits(capsuleCenterBoxLocal.z));
console.log('gpu world y 0.457130491733551 -> localPointA.y (box local, box at origin) = %s', bits(0.457130491733551));
console.log('native localPointA.y = 0.548608065 -> axis parameter T = %s',
  bits(f((1.68000007 - 0.548608065) / -1.60000021)));
console.log('gpu    localPointA.y -> axis parameter T = %s',
  bits(f((1.68000007 - 0.457130491733551) / -1.60000021)));
console.log('native traced segTValue             = %s', '3F3505D0');
