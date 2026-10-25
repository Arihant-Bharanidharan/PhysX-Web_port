// compute-generateEE.mjs
// Deterministic Node.js script computing generateEE arithmetic for corpus-08 capsule/box geometry

function f32(x) {
  return Math.fround(x);
}

function fma(a, b, c) {
  // Model FMA as Math.fround(a * b + c) since Math.fma unavailable in Node v22.4.0
  return Math.fround(Math.fround(a * b) + c);
}

function toHex(f) {
  // Get raw IEEE-754 uint32 bits (big-endian)
  const dv = new DataView(new Float32Array([f]).buffer);
  return '0x' + dv.getUint32(0, false).toString(16).toUpperCase().padStart(8, '0');
}

function print(label, val) {
  console.log(`${label}=${toHex(val)} ${val}`);
}

function vec3(x, y, z) {
  return { x: f32(x), y: f32(y), z: f32(z) };
}

function dot(u, v) {
  return fma(u.x, v.x, fma(u.y, v.y, f32(u.z * v.z)));
}

function sub(u, v) {
  return vec3(f32(u.x - v.x), f32(u.y - v.y), f32(u.z - v.z));
}

function add(u, v) {
  return vec3(f32(u.x + v.x), f32(u.y + v.y), f32(u.z + v.z));
}

function mul(u, s) {
  return vec3(f32(u.x * s), f32(u.y * s), f32(u.z * s));
}

function cross(u, v) {
  return vec3(
    fma(u.y, v.z, -f32(u.z * v.y)),
    fma(u.z, v.x, -f32(u.x * v.z)),
    fma(u.x, v.y, -f32(u.y * v.x))
  );
}

function length2(v) {
  return fma(v.x, v.x, fma(v.y, v.y, f32(v.z * v.z)));
}

function length(v) {
  return f32(Math.sqrt(length2(v)));
}

function normalize(v) {
  const len = length(v);
  if (len === 0) return vec3(0, 0, 0);
  return vec3(f32(v.x / len), f32(v.y / len), f32(v.z / len));
}

// ============================================================
// GEOMETRY FROM FIXTURE corner/capsule/box-corner
// ============================================================

// Capsule in world space
const capsuleCenter = vec3(0.88, 0.88, 0.88);
const capsuleRadius = f32(0.4);
const capsuleHalfHeight = f32(0.8);

// Capsule rotation: q45 = [0, 0, sin(45°), cos(45°)] = [0, 0, 0.70710678, 0.70710678]
// This is 90° around Z axis
// Local Y-axis (0,1,0) rotated by q45:
const q45 = { x: 0, y: 0, z: f32(0.70710678), w: f32(0.70710678) };

// Rotate local Y-axis (0,1,0) by quaternion q45
// For 90° around Z: (0,1,0) -> (-1, 0, 0)
const capsuleAxis = vec3(-1, 0, 0);

// Capsule endpoints in world space
const p_world = sub(capsuleCenter, mul(capsuleAxis, capsuleHalfHeight));
const q_world = add(capsuleCenter, mul(capsuleAxis, capsuleHalfHeight));

print('capsuleCenter.x', capsuleCenter.x);
print('capsuleCenter.y', capsuleCenter.y);
print('capsuleCenter.z', capsuleCenter.z);
print('capsuleRadius', capsuleRadius);
print('capsuleHalfHeight', capsuleHalfHeight);
print('capsuleAxis.x', capsuleAxis.x);
print('capsuleAxis.y', capsuleAxis.y);
print('capsuleAxis.z', capsuleAxis.z);
print('p_world.x', p_world.x);
print('p_world.y', p_world.y);
print('p_world.z', p_world.z);
print('q_world.x', q_world.x);
print('q_world.y', q_world.y);
print('q_world.z', q_world.z);

// Box at origin, identity rotation, halfExtents [0.75, 0.75, 0.75]
const boxHalfExtents = vec3(0.75, 0.75, 0.75);

// Box vertices in local space (same as world since box at origin, identity rotation)
// Vertex 5 = [0.75, -0.75, 0.75], Vertex 6 = [0.75, 0.75, 0.75]
const a = vec3(0.75, -0.75, 0.75);  // hullVertexStart = 5
const b = vec3(0.75, 0.75, 0.75);   // hullVertexEnd = 6

print('a.x', a.x);
print('a.y', a.y);
print('a.z', a.z);
print('b.x', b.x);
print('b.y', b.y);
print('b.z', b.z);

// Edge ab = b - a
const ab = sub(b, a);
print('ab.x', ab.x);
print('ab.y', ab.y);
print('ab.z', ab.z);

// Capsule segment pq = q - p
const pq = sub(q_world, p_world);
print('pq.x', pq.x);
print('pq.y', pq.y);
print('pq.z', pq.z);

// Vector from capsule start to box edge start: ap = a - p
const ap = sub(a, p_world);
print('ap.x', ap.x);
print('ap.y', ap.y);
print('ap.z', ap.z);

// ============================================================
// GENERATE EE MATH SEQUENCE
// ============================================================

// Compute cross product of segment directions: ab x pq
const abxpq = cross(ab, pq);
print('abxpq.x', abxpq.x);
print('abxpq.y', abxpq.y);
print('abxpq.z', abxpq.z);

const abxpq_len2 = length2(abxpq);
print('abxpq_len2', abxpq_len2);

const abxpq_len = length(abxpq);
print('abxpq_len', abxpq_len);

// If segments are parallel (abxpq_len ~ 0), handle differently
// For now assume not parallel

// Normalize cross product to get potential separating axis
const n = normalize(abxpq);
print('n.x', n.x);
print('n.y', n.y);
print('n.z', n.z);

// Oracle normal from VF stage (given)
// normal = [0.707119823, 0, 0.707093656]
const oracleNormal = vec3(0.707119823, 0, 0.707093656);
print('oracleNormal.x', oracleNormal.x);
print('oracleNormal.y', oracleNormal.y);
print('oracleNormal.z', oracleNormal.z);

// Check if EE candidate normal aligns with oracle normal
const n_dot_oracle = dot(n, oracleNormal);
print('n_dot_oracle', n_dot_oracle);

// Compute closest points on two segments
// Standard segment-segment distance algorithm

// Let's compute the parameters s and t for closest points
// p + s * pq  and  a + t * ab

const pq_len2 = length2(pq);
print('pq_len2', pq_len2);

const ab_len2 = length2(ab);
print('ab_len2', ab_len2);

const pq_dot_ab = dot(pq, ab);
print('pq_dot_ab', pq_dot_ab);

const ap_dot_pq = dot(ap, pq);
print('ap_dot_pq', ap_dot_pq);

const ap_dot_ab = dot(ap, ab);
print('ap_dot_ab', ap_dot_ab);

// Denominator
const denom = fma(pq_len2, ab_len2, -f32(pq_dot_ab * pq_dot_ab));
print('denom', denom);

let s, t;

if (denom !== 0) {
  s = f32((fma(ap_dot_pq, ab_len2, -f32(ap_dot_ab * pq_dot_ab))) / denom);
  t = f32((fma(pq_len2, ap_dot_ab, -f32(ap_dot_pq * pq_dot_ab))) / denom);
} else {
  // Parallel case
  s = f32(0);
  t = f32(ap_dot_ab / ab_len2);
}

print('s', s);
print('t', t);

// Clamp to segment ranges [0, 1]
const s_clamped = f32(Math.max(0, Math.min(1, s)));
const t_clamped = f32(Math.max(0, Math.min(1, t)));
print('s_clamped', s_clamped);
print('t_clamped', t_clamped);

// Witness points
const witnessA = add(p_world, mul(pq, s_clamped));
const witnessB = add(a, mul(ab, t_clamped));

print('witnessA.x', witnessA.x);
print('witnessA.y', witnessA.y);
print('witnessA.z', witnessA.z);
print('witnessB.x', witnessB.x);
print('witnessB.y', witnessB.y);
print('witnessB.z', witnessB.z);

// Vector between witnesses
const w = sub(witnessB, witnessA);
print('w.x', w.x);
print('w.y', w.y);
print('w.z', w.z);

const w_len2 = length2(w);
print('w_len2', w_len2);

const w_len = length(w);
print('w_len', w_len);

// Penetration = radius - distance
const penetration = f32(capsuleRadius - w_len);
print('penetration', penetration);

// Candidate accepted if penetration > 0
const candidateAccepted = penetration > 0;
console.log(`candidateAccepted=${candidateAccepted}`);

if (candidateAccepted) {
  // Normal direction from capsule to box (witnessB - witnessA)
  const contactNormal = w_len > 0 ? normalize(w) : oracleNormal;
  print('contactNormal.x', contactNormal.x);
  print('contactNormal.y', contactNormal.y);
  print('contactNormal.z', contactNormal.z);
  
  // Verify against oracle normal
  const align = dot(contactNormal, oracleNormal);
  print('alignment_with_oracle', align);
}

console.log('\n=== SUMMARY ===');
console.log(`Candidate accepted: ${candidateAccepted}`);
if (candidateAccepted) {
  console.log(`Witness A (on capsule): [${witnessA.x}, ${witnessA.y}, ${witnessA.z}]`);
  console.log(`Witness B (on box edge): [${witnessB.x}, ${witnessB.y}, ${witnessB.z}]`);
  console.log(`Normal: [${oracleNormal.x}, ${oracleNormal.y}, ${oracleNormal.z}]`);
  console.log(`Penetration: ${penetration}`);
}