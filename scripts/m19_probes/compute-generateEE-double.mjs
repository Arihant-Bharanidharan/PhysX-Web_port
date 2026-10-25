// compute-generateEE-double.mjs
// Deterministic Node.js script computing generateEE arithmetic for corpus-08 capsule/box geometry
// Using double precision (JS number), printing decimal + uint64 hex (high/low 32-bit) for every intermediate

function toHex64(x) {
  // Get IEEE-754 double precision bits as two uint32 (high, low)
  const dv = new DataView(new Float64Array([x]).buffer);
  const high = dv.getUint32(0, false);  // high 32 bits
  const low = dv.getUint32(4, false);   // low 32 bits
  return '0x' + high.toString(16).toUpperCase().padStart(8, '0') + '_' + low.toString(16).toUpperCase().padStart(8, '0');
}

function print(label, val) {
  console.log(`${label}=${toHex64(val)} ${val}`);
}

function vec3(x, y, z) {
  return { x, y, z };
}

function dot(u, v) {
  return u.x * v.x + u.y * v.y + u.z * v.z;
}

function sub(u, v) {
  return vec3(u.x - v.x, u.y - v.y, u.z - v.z);
}

function add(u, v) {
  return vec3(u.x + v.x, u.y + v.y, u.z + v.z);
}

function mul(u, s) {
  return vec3(u.x * s, u.y * s, u.z * s);
}

function cross(u, v) {
  return vec3(
    u.y * v.z - u.z * v.y,
    u.z * v.x - u.x * v.z,
    u.x * v.y - u.y * v.x
  );
}

function negScaleSub(ab, t, ap) {
  // v = -ab * t + ap  = ap - ab * t
  return vec3(
    ap.x - ab.x * t,
    ap.y - ab.y * t,
    ap.z - ab.z * t
  );
}

function scaleAdd(v, s, u) {
  // v * s + u
  return vec3(v.x * s + u.x, v.y * s + u.y, v.z * s + u.z);
}

// ============================================================
// GEOMETRY FROM FIXTURE corpus-08-corner-capsule-box
// ============================================================

// Capsule endpoints in box-local space (from oracle)
const p = vec3(
  0.8800050020217896,
  0.0799998790025711,
  0.8799999952316284
);

const q = vec3(
  0.8800047636032104,
  1.6800000667572021,
  0.8799999952316284
);

// Box edge vertices (face 4, edge ordinal 3: hullVertexStart=5, hullVertexEnd=6)
// Vertex 5 = [0.75, -0.75, 0.75], Vertex 6 = [0.75, 0.75, 0.75]
const a = vec3(0.75, -0.75, 0.75);
const b = vec3(0.75, 0.75, 0.75);

// Oracle normal from VF stage
const normal = vec3(
  0.707119823,
  0,
  0.707093656
);

// Inflated radius (capsule radius + contactDist)
// From oracle: capsule radius = 0.4, contactDist = 0.04
const inflatedRadius = 0.4000000059604645 + 0.03999999910593033; // 0.4400000050663948

console.log('=== INPUT GEOMETRY ===');
print('p.x', p.x);
print('p.y', p.y);
print('p.z', p.z);
print('q.x', q.x);
print('q.y', q.y);
print('q.z', q.z);
print('a.x', a.x);
print('a.y', a.y);
print('a.z', a.z);
print('b.x', b.x);
print('b.y', b.y);
print('b.z', b.z);
print('normal.x', normal.x);
print('normal.y', normal.y);
print('normal.z', normal.z);
print('inflatedRadius', inflatedRadius);

console.log('\n=== GENERATE EE MATH SEQUENCE ===');

// ab = b - a
const ab = sub(b, a);
print('ab.x', ab.x);
print('ab.y', ab.y);
print('ab.z', ab.z);

// n = cross(ab, normal)
const n = cross(ab, normal);
print('n.x', n.x);
print('n.y', n.y);
print('n.z', n.z);

// d = dot(n, a)
const d = dot(n, a);
print('d', d);

// np = dot(n, p)
const np = dot(n, p);
print('np', np);

// nq = dot(n, q)
const nq = dot(n, q);
print('nq', nq);

// signP = np - d
const signP = np - d;
print('signP', signP);

// signQ = nq - d
const signQ = nq - d;
print('signQ', signQ);

// temp = signP * signQ
const temp = signP * signQ;
print('temp', temp);

// Early-out: if temp > 0, both points on same side of plane
const earlySameSide = temp > 0;
console.log(`earlySameSide=${earlySameSide}`);

if (!earlySameSide) {
  // pq = q - p
  const pq = sub(q, p);
  print('pq.x', pq.x);
  print('pq.y', pq.y);
  print('pq.z', pq.z);

  // npq = dot(n, pq)
  const npq = dot(n, pq);
  print('npq', npq);

  // Early-out: if npq == 0, segment parallel to plane
  const earlyParallel = npq === 0;
  console.log(`earlyParallel=${earlyParallel}`);

  if (!earlyParallel) {
    // segT = (d - np) / npq
    const segT = (d - np) / npq;
    print('segT', segT);

    // localPointA = p + pq * segT
    const localPointA = scaleAdd(pq, segT, p);
    print('localPointA.x', localPointA.x);
    print('localPointA.y', localPointA.y);
    print('localPointA.z', localPointA.z);

    // perNormal = cross(normal, pq)
    const perNormal = cross(normal, pq);
    print('perNormal.x', perNormal.x);
    print('perNormal.y', perNormal.y);
    print('perNormal.z', perNormal.z);

    // ap = localPointA - a
    const ap = sub(localPointA, a);
    print('ap.x', ap.x);
    print('ap.y', ap.y);
    print('ap.z', ap.z);

    // nom = dot(perNormal, ap)
    const nom = dot(perNormal, ap);
    print('nom', nom);

    // denom = dot(perNormal, ab)
    const denom = dot(perNormal, ab);
    print('denom', denom);

    // edgeT = nom / denom
    const edgeT = nom / denom;
    print('edgeT', edgeT);

    // Band test: edgeT in [-0.005, 1.005]
    const expandedRatio = 0.005;
    const max = 1.0 + expandedRatio;
    const min = 0.0 - expandedRatio;
    print('max', max);
    print('min', min);
    
    const bandTest1 = edgeT > max;
    const bandTest2 = min > edgeT;
    const bandTest = bandTest1 || bandTest2;
    console.log(`bandTest1 (edgeT > max)=${bandTest1}`);
    console.log(`bandTest2 (min > edgeT)=${bandTest2}`);
    console.log(`bandTest=${bandTest}`);

    if (!bandTest) {
      // v = ap - ab * edgeT
      const v = negScaleSub(ab, edgeT, ap);
      print('v.x', v.x);
      print('v.y', v.y);
      print('v.z', v.z);

      // signedDist = dot(v, normal)
      const signedDist = dot(v, normal);
      print('signedDist', signedDist);

      // Radius test: inflatedRadius >= signedDist
      const radiusTest = inflatedRadius >= signedDist;
      console.log(`radiusTest (inflatedRadius >= signedDist)=${radiusTest}`);

      if (radiusTest) {
        // localPointB = localPointA - v
        const localPointB = sub(localPointA, v);
        print('localPointB.x', localPointB.x);
        print('localPointB.y', localPointB.y);
        print('localPointB.z', localPointB.z);

        // witnessA = aToB.transformInv(localPointA) - but aToB is identity for this fixture
        // witnessB = localPointB
        const witnessA = localPointA;
        const witnessB = localPointB;
        
        print('witnessA.x', witnessA.x);
        print('witnessA.y', witnessA.y);
        print('witnessA.z', witnessA.z);
        print('witnessB.x', witnessB.x);
        print('witnessB.y', witnessB.y);
        print('witnessB.z', witnessB.z);
        print('normal.x (output)', normal.x);
        print('normal.y (output)', normal.y);
        print('normal.z (output)', normal.z);
        print('penetration (signedDist)', signedDist);

        console.log('\n=== CANDIDATE ACCEPTED ===');
        console.log(`Witness A (on capsule): [${witnessA.x}, ${witnessA.y}, ${witnessA.z}]`);
        console.log(`Witness B (on box edge): [${witnessB.x}, ${witnessB.y}, ${witnessB.z}]`);
        console.log(`Normal: [${normal.x}, ${normal.y}, ${normal.z}]`);
        console.log(`Penetration: ${signedDist}`);
        console.log(`edgeT: ${edgeT}`);
      } else {
        console.log('\n=== CANDIDATE REJECTED: radius test failed ===');
      }
    } else {
      console.log('\n=== CANDIDATE REJECTED: edge band test failed ===');
    }
  } else {
    console.log('\n=== CANDIDATE REJECTED: parallel early-out ===');
  }
} else {
  console.log('\n=== CANDIDATE REJECTED: same-side early-out ===');
}

console.log('\n=== ORACLE TARGET ===');
console.log('Oracle pointB (EE candidate 1, edgeOrdinal 3): [0.75, 0.460218072, 0.75]');
console.log('Oracle edgeT = 0.460218072 - (-0.75) / 1.5 = 0.806812048');
console.log('Oracle penetration: 0.183851153');