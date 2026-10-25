// M19 EE Probe - float32 generateEE replication for corpus-08 corner/capsule/box
// Using EXACT native inputs from trace log (box-local capsule segment endpoints)

function f32(x) { return Math.fround(x); }
function toHex(f) { return new DataView(new Float32Array([f]).buffer).getUint32(0, false).toString(16).padStart(8, '0'); }
function v3(x, y, z) { return [f32(x), f32(y), f32(z)]; }
function dot(a, b) { return f32(a[0]*b[0] + a[1]*b[1] + a[2]*b[2]); }
function cross(a, b) { return v3(f32(a[1]*b[2] - a[2]*b[1]), f32(a[2]*b[0] - a[0]*b[2]), f32(a[0]*b[1] - a[1]*b[0])); }
function sub(a, b) { return v3(f32(a[0]-b[0]), f32(a[1]-b[1]), f32(a[2]-b[2])); }
function add(a, b) { return v3(f32(a[0]+b[0]), f32(a[1]+b[1]), f32(a[2]+b[2])); }
function scale(v, s) { return v3(f32(v[0]*s), f32(v[1]*s), f32(v[2]*s)); }
function scaleAdd(v, s, a) { return v3(f32(v[0]*s + a[0]), f32(v[1]*s + a[1]), f32(v[2]*s + a[2])); }
function negScaleSub(v, s, a) { return v3(f32(a[0] - v[0]*s), f32(a[1] - v[1]*s), f32(a[2] - v[2]*s)); }
function print(name, v) {
  if (Array.isArray(v)) {
    console.log(`${name}=[${v.map(x => `0x${toHex(x)} ${x}`).join(', ')}]`);
  } else {
    console.log(`${name}=0x${toHex(v)} ${v}`);
  }
}

// EXACT INPUTS from native trace (box-local space)
// capsule_segment_p0_space=BOX_LOCAL|capsule_segment_p0=(0.880005002,1.68000007,0.879999995)
// capsule_segment_p1_space=BOX_LOCAL|capsule_segment_p1=(0.880004764,0.0799998641,0.879999995)
const p = v3(0.880005002, 1.68000007, 0.879999995);
const q = v3(0.880004764, 0.0799998641, 0.879999995);

// Box edge for EE candidate 1 (edge_ordinal=3): hull_vertex_start=5, hull_vertex_end=6
// Box vertices: v5=[0.75,-0.75,0.75], v6=[0.75,0.75,0.75]
const a = v3(0.75, -0.75, 0.75);
const b = v3(0.75, 0.75, 0.75);

// GJK witness normal from native trace
const normal = v3(0.707119823, 0, 0.707093656);

const capsuleRadius = f32(0.4);
const contactDist = f32(0.0);
const inflatedRadius = f32(capsuleRadius + contactDist);

console.log('=== INPUTS (from native trace) ===');
print('p', p);
print('q', q);
print('a', a);
print('b', b);
print('normal', normal);
print('capsuleRadius', capsuleRadius);
print('inflatedRadius', inflatedRadius);

console.log('\n=== generateEE sequence ===');

// Line 320: ab = V3Sub(b, a)
const ab = sub(b, a);
print('ab', ab);

// Line 321: n = V3Cross(ab, normal)
const n = cross(ab, normal);
print('n', n);

// Line 322: d = V3Dot(n, a)
const d = dot(n, a);
print('d', d);

// Line 323: np = V3Dot(n, p)
const np = dot(n, p);
print('np', np);

// Line 324: nq = V3Dot(n, q)
const nq = dot(n, q);
print('nq', nq);

// Line 325: signP = FSub(np, d)
const signP = f32(np - d);
print('signP', signP);

// Line 326: signQ = FSub(nq, d)
const signQ = f32(nq - d);
print('signQ', signQ);

// Line 327: temp = FMul(signP, signQ)
const temp = f32(signP * signQ);
print('temp', temp);

// Early-out: if (FAllGrtr(temp, zero)) return
if (temp > 0) {
  console.log('EARLY OUT: temp > 0');
  process.exit(0);
}

// Line 331: pq = V3Sub(q, p)
const pq = sub(q, p);
print('pq', pq);

// Line 332: npq = V3Dot(n, pq)
const npq = dot(n, pq);
print('npq', npq);

// Early-out: if (FAllEq(npq, zero)) return
if (npq === 0) {
  console.log('EARLY OUT: npq == 0');
  process.exit(0);
}

// Line 336: segTValue = FDiv(FSub(d, np), npq)
const segTValue = f32((d - np) / npq);
print('segTValue', segTValue);

// Line 337: localPointA = V3ScaleAdd(pq, segTValue, p)
const localPointA = scaleAdd(pq, segTValue, p);
print('localPointA', localPointA);

// Line 341: perNormal = V3Cross(normal, pq)
const perNormal = cross(normal, pq);
print('perNormal', perNormal);

// Line 342: ap = V3Sub(localPointA, a)
const ap = sub(localPointA, a);
print('ap', ap);

// Line 343: nom = V3Dot(perNormal, ap)
const nom = dot(perNormal, ap);
print('nom', nom);

// Line 344: denom = V3Dot(perNormal, ab)
const denom = dot(perNormal, ab);
print('denom', denom);

// Line 346: tValue = FDiv(nom, denom)
const tValue = f32(nom / denom);
print('tValue', tValue);

// Line 348-350: band test
const expandedRatio = f32(0.005);
const max = f32(1.0 + expandedRatio);
const min = f32(0.0 - expandedRatio);
const bandFail = (tValue > max) || (min > tValue);
print('bandFail', bandFail);
print('max', max);
print('min', min);

if (bandFail) {
  console.log('EARLY OUT: tValue out of band');
  process.exit(0);
}

// Line 353: v = V3NegScaleSub(ab, tValue, ap)
const v = negScaleSub(ab, tValue, ap);
print('v', v);

// Line 354: signedDist = V3Dot(v, normal)
const signedDist = dot(v, normal);
print('signedDist', signedDist);

// Line 355: if (FAllGrtrOrEq(inflatedRadius, signedDist))
const accept = inflatedRadius >= signedDist;
print('accept', accept);
print('inflatedRadius >= signedDist', accept);

if (accept) {
  // Line 357: localPointB = V3Sub(localPointA, v)
  const localPointB = sub(localPointA, v);
  print('localPointB (witnessB)', localPointB);
  print('localPointA (witnessA)', localPointA);
  print('normal', normal);
  print('penetration (signedDist)', signedDist);
}

console.log('\n=== NATIVE TRACE COMPARISON (edge_ordinal=3) ===');
console.log('Native ab:        [0, 1.5, 0]');
console.log('Native n:         [1.06064045, 0, -1.06067967]');
console.log('Native d:         -2.93850899e-05');
console.log('Native np:        -2.92062759e-05');
console.log('Native nq:        -2.95042992e-05');
console.log('Native temp:      -2.13162821e-14');
console.log('Native npq:       -2.5287639e-07');
console.log('Native segTValue: 0.707119942');
console.log('Native localPointA: [0.880004823, 0.548608065, 0.879999995]');
console.log('Native perNormal: [1.13134992, -1.68584265e-07, -1.13139176]');
console.log('Native ap:        [0.130004823, 1.29860806, 0.129999995]');
console.log('Native nom:       -2.04023721e-07');
console.log('Native denom:     -2.5287639e-07');
console.log('Native tValue:    0.806812048');
console.log('Native bandTest:  false');
console.log('Native v:         [0.130004823, 0.0883899927, 0.129999995]');
console.log('Native signedDist: 0.183851153');
console.log('Native accept:    true');
console.log('Native witnessA:  [-0.33139196, 2.00996553e-08, 0]');
console.log('Native witnessB:  [0.75, 0.460218072, 0.75]');