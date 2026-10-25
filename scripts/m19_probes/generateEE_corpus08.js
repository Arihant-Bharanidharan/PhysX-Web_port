"use strict";

/**
 * generateEE computation for corpus-08 geometry
 * Replicates the CUDA kernel logic in Node.js with float32 precision
 * Prints decimal + uint32 hex for every intermediate value using DataView
 */

// Float32Array for precise float32 arithmetic
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const view = new DataView(f32.buffer);

/**
 * Convert a JS number to float32 and return its bits as uint32 hex
 */
function f32bits(val) {
    f32[0] = val;
    return "0x" + u32[0].toString(16).padStart(8, '0').toUpperCase();
}

/**
 * Print a scalar value: decimal + uint32 hex
 */
function printFloat(name, val) {
    f32[0] = val;
    console.log(`${name}=${val} ${f32bits(val)}`);
}

/**
 * Print a 3-component vector: decimal + uint32 hex for each component
 */
function printVec3(name, x, y, z) {
    f32[0] = x; console.log(`${name}_x=${x} ${f32bits(x)}`);
    f32[0] = y; console.log(`${name}_y=${y} ${f32bits(y)}`);
    f32[0] = z; console.log(`${name}_z=${z} ${f32bits(z)}`);
}

/**
 * Float32 dot product
 */
function dot(ax, ay, az, bx, by, bz) {
    f32[0] = ax * bx + ay * by + az * bz;
    return f32[0];
}

/**
 * Float32 cross product
 */
function cross(ax, ay, az, bx, by, bz) {
    f32[0] = ay * bz - az * by;
    const cx = f32[0];
    f32[0] = az * bx - ax * bz;
    const cy = f32[0];
    f32[0] = ax * by - ay * bx;
    const cz = f32[0];
    return [cx, cy, cz];
}

/**
 * Float32 vector subtraction
 */
function sub(ax, ay, az, bx, by, bz) {
    f32[0] = ax - bx; const x = f32[0];
    f32[0] = ay - by; const y = f32[0];
    f32[0] = az - bz; const z = f32[0];
    return [x, y, z];
}

/**
 * Float32 vector addition
 */
function add(ax, ay, az, bx, by, bz) {
    f32[0] = ax + bx; const x = f32[0];
    f32[0] = ay + by; const y = f32[0];
    f32[0] = az + bz; const z = f32[0];
    return [x, y, z];
}

/**
 * Float32 vector scale
 */
function scale(ax, ay, az, s) {
    f32[0] = ax * s; const x = f32[0];
    f32[0] = ay * s; const y = f32[0];
    f32[0] = az * s; const z = f32[0];
    return [x, y, z];
}

/**
 * Float32 mad: a + b * s
 */
function mad(ax, ay, az, bx, by, bz, s) {
    f32[0] = ax + bx * s; const x = f32[0];
    f32[0] = ay + by * s; const y = f32[0];
    f32[0] = az + bz * s; const z = f32[0];
    return [x, y, z];
}

/**
 * V3NegScaleSub equivalent: v = ap - ab * tValue
 */
function negScaleSub(abx, aby, abz, tValue, apx, apy, apz) {
    f32[0] = apx - abx * tValue; const x = f32[0];
    f32[0] = apy - aby * tValue; const y = f32[0];
    f32[0] = apz - abz * tValue; const z = f32[0];
    return [x, y, z];
}

// ============================================================
// CORPUS-08 GEOMETRY PARAMETERS (user-specified)
// ============================================================

// Capsule segment endpoints in box local space (user specified)
// Note: user gave p=[1.68,0.88,0.88] q=[0.08,0.88,0.88]
// But CUDA kernel oracle uses different values (transformed to box local space)
// Using USER-SPECIFIED values as requested:
const px = 1.68;
const py = 0.88;
const pz = 0.88;

const qx = 0.08;
const qy = 0.88;
const qz = 0.88;

// Box edge vertices
const ax = 0.75;
const ay = -0.75;
const az = 0.75;

const bx = 0.75;
const by = 0.75;
const bz = 0.75;

// Contact normal from VF/GJK
const nx = 0.707119823;
const ny = 0.0;
const nz = 0.707093656;

// Inflated radius = capsuleRadius (0.4) + boxRadius/contactDist (0.04)
const inflatedRadius = 0.44;

console.log("=== GENERATE_EE CORPUS-08 ===");
console.log("Input geometry (user-specified):");
printVec3("input_p", px, py, pz);
printVec3("input_q", qx, qy, qz);
printVec3("input_a", ax, ay, az);
printVec3("input_b", bx, by, bz);
printVec3("input_normal", nx, ny, nz);
printFloat("input_inflatedRadius", inflatedRadius);

// ============================================================
// EXACT generateEE MATH SEQUENCE
// ============================================================

// ab = b - a
let [abx, aby, abz] = sub(bx, by, bz, ax, ay, az);
printVec3("ab", abx, aby, abz);

// n = cross(ab, normal)
let [nx_n, ny_n, nz_n] = cross(abx, aby, abz, nx, ny, nz);
printVec3("n", nx_n, ny_n, nz_n);

// d = dot(n, a)
let d = dot(nx_n, ny_n, nz_n, ax, ay, az);
printFloat("d", d);

// np = dot(n, p)
let np = dot(nx_n, ny_n, nz_n, px, py, pz);
printFloat("np", np);

// nq = dot(n, q)
let nq = dot(nx_n, ny_n, nz_n, qx, qy, qz);
printFloat("nq", nq);

// signP = np - d, signQ = nq - d
f32[0] = np - d; const signP = f32[0];
f32[0] = nq - d; const signQ = f32[0];
printFloat("signP", signP);
printFloat("signQ", signQ);

// temp = signP * signQ, early-out if temp > 0
f32[0] = signP * signQ; const temp = f32[0];
printFloat("temp", temp);
if (temp > 0.0) {
    console.log("EARLY_OUT=same_side");
    process.exit(0);
}

// pq = q - p
let [pqx, pqy, pqz] = sub(qx, qy, qz, px, py, pz);
printVec3("pq", pqx, pqy, pqz);

// npq = dot(n, pq), early-out if npq == 0
let npq = dot(nx_n, ny_n, nz_n, pqx, pqy, pqz);
printFloat("npq", npq);
if (npq === 0.0) {
    console.log("EARLY_OUT=parallel");
    process.exit(0);
}

// segTValue = (d - np) / npq
f32[0] = (d - np) / npq; const segTValue = f32[0];
printFloat("segTValue", segTValue);

// localPointA = p + segTValue * pq
let [lpaX, lpaY, lpaZ] = mad(px, py, pz, pqx, pqy, pqz, segTValue);
printVec3("localPointA", lpaX, lpaY, lpaZ);

// perNormal = cross(normal, pq)
let [pnX, pnY, pnZ] = cross(nx, ny, nz, pqx, pqy, pqz);
printVec3("perNormal", pnX, pnY, pnZ);

// ap = localPointA - a
let [apx, apy, apz] = sub(lpaX, lpaY, lpaZ, ax, ay, az);
printVec3("ap", apx, apy, apz);

// nom = dot(perNormal, ap)
let nom = dot(pnX, pnY, pnZ, apx, apy, apz);
printFloat("nom", nom);

// denom = dot(perNormal, ab)
let denom = dot(pnX, pnY, pnZ, abx, aby, abz);
printFloat("denom", denom);

// tValue = nom / denom
f32[0] = nom / denom; const tValue = f32[0];
printFloat("tValue", tValue);

// Band test: tValue in [-0.005, 1.005]
const expandedRatio = 0.005;
f32[0] = 1.0 + expandedRatio; const max = f32[0];
f32[0] = -expandedRatio; const min = f32[0];
printFloat("bandTest_max", max);
printFloat("bandTest_min", min);
const bandTestFail = (tValue > max) || (min > tValue);
console.log(`bandTest=${bandTestFail ? "FAIL" : "PASS"}`);
if (bandTestFail) {
    console.log("EARLY_OUT=edge_band");
    process.exit(0);
}

// v = ap - tValue * ab (V3NegScaleSub)
let [vx, vy, vz] = negScaleSub(abx, aby, abz, tValue, apx, apy, apz);
printVec3("v", vx, vy, vz);

// signedDist = dot(v, normal)
let signedDist = dot(vx, vy, vz, nx, ny, nz);
printFloat("signedDist", signedDist);

// inflatedRadius test
printFloat("inflatedRadius", inflatedRadius);
const radiusTestPass = (inflatedRadius >= signedDist);
console.log(`inflatedRadiusTest=${radiusTestPass ? "PASS" : "FAIL"}`);

if (radiusTestPass) {
    // localPointB = localPointA - v
    let [lpbX, lpbY, lpbZ] = sub(lpaX, lpaY, lpaZ, vx, vy, vz);
    printVec3("localPointB", lpbX, lpbY, lpbZ);

    // witnessA = localPointA (aToB is identity in box local space)
    // witnessB = localPointB
    printVec3("witnessA", lpaX, lpaY, lpaZ);
    printVec3("witnessB", lpbX, lpbY, lpbZ);
    printVec3("output_normal", nx, ny, nz);
    printFloat("penetration", signedDist);
    printFloat("edgeT", tValue);
}

console.log("=== END GENERATE_EE ===");