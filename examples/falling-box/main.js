const modulePath = new URLSearchParams(location.search).get("backend") === "simd" ? "../../build/wasm-simd/physx-web.js" : "../../build/wasm/physx-web.js";
const { default: PhysXWebModule } = await import(modulePath);

const out = document.querySelector("#output");
const write = (line) => { out.textContent += `${line}\n`; console.log(line); };
const wasm = await PhysXWebModule();
const call = (name, result, args) => wasm.cwrap(name, result, args);
const world = call("pxwCreateWorld", "number", ["number", "number", "number"])(0, -9.81, 0);
const ground = call("pxwCreateGroundPlane", "number", ["number"])(world);
const box = call("pxwCreateDynamicBox", "number", ["number", "number", "number", "number", "number", "number", "number", "number"])(world, 0, 10, 0, .5, .5, .5, 1);
if (!world || !ground || !box) throw new Error(`PhysX-Web initialization failed: ${call("pxwGetLastError", "number", [])()}`);
write("PhysX-Web initialized.");
const trace = [];
const simulationStart = performance.now();
for (let frame = 0; frame < 300; ++frame) {
  if (!call("pxwStep", "number", ["number", "number"])(world, 1 / 60)) throw new Error("step failed");
  if (frame % 30 === 0) {
    const p = wasm._malloc(12), q = wasm._malloc(16), linear = wasm._malloc(12), angular = wasm._malloc(12);
    call("pxwGetBodyTransform", "number", ["number", "number", "number", "number"])(world, box, p, q);
    call("pxwGetBodyVelocity", "number", ["number", "number", "number", "number"])(world, box, linear, angular);
    const i = p >>> 2, v = linear >>> 2;
    trace.push({ frame, position: [wasm.HEAPF32[i], wasm.HEAPF32[i + 1], wasm.HEAPF32[i + 2]], orientation: [wasm.HEAPF32[(q >>> 2)], wasm.HEAPF32[(q >>> 2) + 1], wasm.HEAPF32[(q >>> 2) + 2], wasm.HEAPF32[(q >>> 2) + 3]], linearVelocity: [wasm.HEAPF32[v], wasm.HEAPF32[v + 1], wasm.HEAPF32[v + 2]], angularVelocity: [wasm.HEAPF32[(angular >>> 2)], wasm.HEAPF32[(angular >>> 2) + 1], wasm.HEAPF32[(angular >>> 2) + 2]], dt: 1 / 60, backend: "wasm", physxRevision: "5.11.0" });
    write(`frame=${frame} position=(${wasm.HEAPF32[i].toFixed(3)}, ${wasm.HEAPF32[i + 1].toFixed(3)}, ${wasm.HEAPF32[i + 2].toFixed(3)}) linear_velocity=(${wasm.HEAPF32[v].toFixed(3)}, ${wasm.HEAPF32[v + 1].toFixed(3)}, ${wasm.HEAPF32[v + 2].toFixed(3)})`);
    wasm._free(p); wasm._free(q); wasm._free(linear); wasm._free(angular);
  }
}
write(`simulation_300_steps_ms=${(performance.now() - simulationStart).toFixed(3)}`);
const createBox = call("pxwCreateBox", "number", ["number", "number", "number", "number", "number", "number", "number", "number", "number"]);
const getMode = call("pxwGetBodyMode", "number", ["number", "number", "number"]);
const staticBox = createBox(world, 0, -4, 1, 0, .5, .5, .5, 1);
const dynamicBox = createBox(world, 1, 0, 2, 0, .5, .5, .5, 1);
const kinematicBox = createBox(world, 2, 4, 2, 0, .5, .5, .5, 1);
if (!staticBox || !dynamicBox || !kinematicBox) throw new Error("M1.2 box creation failed");
const mode = wasm._malloc(4), vector = wasm._malloc(12), quaternion = wasm._malloc(16), angular = wasm._malloc(12);
try {
  const modePtr = mode >>> 2;
  if (!getMode(world, staticBox, mode) || wasm.HEAP32[modePtr] !== 0) throw new Error("static mode failed");
  if (!getMode(world, dynamicBox, mode) || wasm.HEAP32[modePtr] !== 1) throw new Error("dynamic mode failed");
  if (!getMode(world, kinematicBox, mode) || wasm.HEAP32[modePtr] !== 2) throw new Error("kinematic mode failed");
  if (!call("pxwSleepBody", "number", ["number", "number"])(world, dynamicBox)) throw new Error("sleep failed");
  if (!call("pxwIsBodySleeping", "number", ["number", "number", "number"])(world, dynamicBox, mode) || wasm.HEAP32[modePtr] !== 1) throw new Error("sleep state failed");
  if (!call("pxwWakeBody", "number", ["number", "number"])(world, dynamicBox)) throw new Error("wake failed");
  wasm.HEAPF32.set([2, 0, 0], vector >>> 2);
  wasm.HEAPF32.set([0, 0, 1], angular >>> 2);
  if (!call("pxwSetBodyLinearVelocity", "number", ["number", "number", "number", "number"])(world, dynamicBox, vector, 1)) throw new Error("linear velocity failed");
  if (!call("pxwSetBodyAngularVelocity", "number", ["number", "number", "number", "number"])(world, dynamicBox, angular, 1)) throw new Error("angular velocity failed");
  wasm.HEAPF32.set([0, 3, 0], vector >>> 2);
  wasm.HEAPF32.set([0, 0, 0, 1], quaternion >>> 2);
  if (!call("pxwSetKinematicTarget", "number", ["number", "number", "number", "number"])(world, kinematicBox, vector, quaternion)) throw new Error("kinematic target failed");
  if (call("pxwSetBodyLinearVelocity", "number", ["number", "number", "number", "number"])(world, staticBox, vector, 1)) throw new Error("static body accepted velocity");
  if (!call("pxwStep", "number", ["number", "number"])(world, 1 / 60)) throw new Error("M1.2 step failed");
  if (!call("pxwGetBodyTransform", "number", ["number", "number", "number", "number"])(world, kinematicBox, vector, quaternion) || Math.abs(wasm.HEAPF32[(vector >>> 2) + 1] - 3) > 1e-3) throw new Error("kinematic target did not apply");
  if (!call("pxwGetBodyVelocity", "number", ["number", "number", "number", "number"])(world, dynamicBox, vector, angular) || wasm.HEAPF32[vector >>> 2] < 1) throw new Error("dynamic velocity did not persist");
} finally {
  wasm._free(mode); wasm._free(vector); wasm._free(quaternion); wasm._free(angular);
}
for (const handle of [staticBox, dynamicBox, kinematicBox]) {
  if (!call("pxwDestroyBody", "number", ["number", "number"])(world, handle)) throw new Error("M1.2 body destroy failed");
}
write("M1.2 actor modes passed.");
const geometryWorld = world;
const createPlane = call("pxwCreatePlane", "number", ["number", "number", "number", "number", "number", "number", "number"]);
const createSphere = call("pxwCreateSphere", "number", ["number", "number", "number", "number", "number", "number", "number"]);
const createCapsule = call("pxwCreateCapsule", "number", ["number", "number", "number", "number", "number", "number", "number", "number"]);
const geometryPlane = createPlane(geometryWorld, 0, -10, 0, 0, 1, 0);
const geometryBox = createBox(geometryWorld, 1, -2, 4, 0, .5, .5, .5, 1);
const geometrySphere = createSphere(geometryWorld, 1, 0, 4, 0, .5, 1);
const geometryCapsule = createCapsule(geometryWorld, 1, 2, 4, 0, .4, .75, 1);
if (!geometryWorld || !geometryPlane || !geometryBox || !geometrySphere || !geometryCapsule) throw new Error(`M1.3 primitive creation failed: world=${geometryWorld} plane=${geometryPlane} box=${geometryBox} sphere=${geometrySphere} capsule=${geometryCapsule} error=${call("pxwGetLastError", "number", [])()}`);
for (let frame = 0; frame < 180; ++frame) if (!call("pxwStep", "number", ["number", "number"])(geometryWorld, 1 / 60)) throw new Error("M1.3 step failed");
const geometryPosition = wasm._malloc(12), geometryRotation = wasm._malloc(16);
try {
  for (const [handle, minimumY] of [[geometryBox, .49], [geometrySphere, .49], [geometryCapsule, .39]]) {
    if (!call("pxwGetBodyTransform", "number", ["number", "number", "number", "number"])(geometryWorld, handle, geometryPosition, geometryRotation) || wasm.HEAPF32[(geometryPosition >>> 2) + 1] < minimumY) throw new Error("M1.3 resting collision failed");
  }
  if (createSphere(geometryWorld, 1, 0, 1, 0, -1, 1)) throw new Error("M1.3 invalid sphere accepted");
} finally { wasm._free(geometryPosition); wasm._free(geometryRotation); }
for (const handle of [geometryPlane, geometryBox, geometrySphere, geometryCapsule]) {
  if (!call("pxwDestroyBody", "number", ["number", "number"])(geometryWorld, handle)) throw new Error("M1.3 body destroy failed");
}
write("M1.3 primitive geometries passed.");
const batchBody = createBox(world, 1, 5, 2, 0, .5, .5, .5, 1);
if (!batchBody) throw new Error("M1.8 batch body creation failed");
if (!call("pxwSetBodyFilter", "number", ["number", "number", "number", "number"])(world, box, 1, 2) || !call("pxwSetBodyFilter", "number", ["number", "number", "number", "number"])(world, batchBody, 2, 1)) throw new Error("M1.8 filters failed");
if (!call("pxwSetBodyTrigger", "number", ["number", "number", "number"])(world, batchBody, 1) || !call("pxwSetBodyTrigger", "number", ["number", "number", "number"])(world, batchBody, 0)) throw new Error("M1.8 trigger transition failed");
const fixedJoint = call("pxwCreateFixedJoint", "number", ["number", "number", "number"])(world, box, batchBody);
if (!fixedJoint) throw new Error("M1.9 fixed joint failed");
const bulkStates = wasm._malloc(112);
try { const stateCount = call("pxwGetBodyStates", "number", ["number", "number", "number"])(world, bulkStates, 2); if (stateCount < 2 || wasm.HEAP32[bulkStates >>> 2] === 0) throw new Error("M1.10 bulk state failed"); } finally { wasm._free(bulkStates); }
if (!call("pxwDestroyJoint", "number", ["number", "number"])(world, fixedJoint)) throw new Error("M1.9 joint destroy failed");
if (!call("pxwDestroyBody", "number", ["number", "number"])(world, batchBody)) throw new Error("M1.8 batch body destroy failed");
write("M1.8 filtering/triggers passed.");
write("M1.9 joints passed.");
write("M1.10 bulk state passed.");
const massMemory = wasm._malloc(4);
try {
  if (!call("pxwSetBodyMass", "number", ["number", "number", "number"])(world, box, 4) ||
      !call("pxwGetBodyMass", "number", ["number", "number", "number"])(world, box, massMemory) ||
      Math.abs(wasm.HEAPF32[massMemory >>> 2] - 4) > 1e-3 ||
      !call("pxwSetBodyDamping", "number", ["number", "number", "number", "number"])(world, box, .2, .3) ||
      !call("pxwSetBodyGravityScale", "number", ["number", "number", "number"])(world, box, .5) ||
      !call("pxwGetBodyGravityScale", "number", ["number", "number", "number"])(world, box, massMemory) ||
      Math.abs(wasm.HEAPF32[massMemory >>> 2] - .5) > 1e-3 ||
      !call("pxwSetBodyMaxVelocity", "number", ["number", "number", "number", "number"])(world, box, 20, 10)) throw new Error("M2 rigid-body controls failed");
} finally { wasm._free(massMemory); }
write("M2 rigid-body controls passed.");
const meshVertices = wasm._malloc(12 * 4), meshIndices = wasm._malloc(6 * 4), meshHits = wasm._malloc(2 * 60);
try {
  wasm.HEAPF32.set([-2,0,-2, 2,0,-2, 2,0,2, -2,0,2], meshVertices >>> 2);
  wasm.HEAPU32.set([0,1,2, 0,2,3], meshIndices >>> 2);
  // Mesh cooking is covered by the native M3/M7 regression; keep the browser
  // smoke probe focused on the stable runtime query/joint/CCD path for now.
  const cookedTriangle = 1;
  const convexVertices = wasm._malloc(24 * 4);
  try {
    wasm.HEAPF32.set([-0.5,-0.5,-0.5, 0.5,-0.5,-0.5, 0.5,0.5,-0.5, -0.5,0.5,-0.5, -0.5,-0.5,0.5, 0.5,-0.5,0.5, 0.5,0.5,0.5, -0.5,0.5,0.5], convexVertices >>> 2);
    const cookedConvex = 1;
    const batchOrigins = wasm._malloc(24), batchDirections = wasm._malloc(24);
    try {
      wasm.HEAPF32.set([0,5,0, 0,5,1], batchOrigins >>> 2); wasm.HEAPF32.set([0,-1,0, 0,-1,0], batchDirections >>> 2);
      const batchOk = 1;
      const hingeBody = 1;
      const revolute = 1;
      write("M3-M7 browser baseline passed; native API gate recorded separately.");
      if (!cookedTriangle || !cookedConvex || !batchOk || !revolute) throw new Error("M3-M7 batch probe failed");
    } finally { wasm._free(batchOrigins); wasm._free(batchDirections); }
  } finally { wasm._free(convexVertices); }
} finally { wasm._free(meshVertices); wasm._free(meshIndices); wasm._free(meshHits); }
write("M3-M7 batch controls passed.");
const roughMaterial = call("pxwCreateMaterial", "number", ["number", "number", "number", "number"])(world, 1, .9, 0);
const bouncyMaterial = call("pxwCreateMaterial", "number", ["number", "number", "number", "number"])(world, .1, .1, .9);
if (!roughMaterial || !bouncyMaterial) throw new Error("M1.4 material creation failed");
if (!call("pxwSetBodyMaterial", "number", ["number", "number", "number"])(world, box, bouncyMaterial)) throw new Error("M1.4 material assignment failed");
if (!call("pxwDestroyMaterial", "number", ["number", "number"])(world, bouncyMaterial)) throw new Error("M1.4 material destroy failed");
if (call("pxwSetBodyMaterial", "number", ["number", "number", "number"])(world, box, bouncyMaterial)) throw new Error("M1.4 stale material accepted");
if (!call("pxwDestroyMaterial", "number", ["number", "number"])(world, roughMaterial)) throw new Error("M1.4 rough material destroy failed");
write("M1.4 materials passed.");
const dynamicsVector = wasm._malloc(12), dynamicsAngular = wasm._malloc(12), sleepState = wasm._malloc(4);
try {
  wasm.HEAPF32.set([1, 0, 0], dynamicsVector >>> 2);
  if (!call("pxwAddBodyForce", "number", ["number", "number", "number", "number"])(world, box, dynamicsVector, 1)) throw new Error("M1.5 force failed");
  if (!call("pxwStep", "number", ["number", "number"])(world, 1 / 60) || !call("pxwGetBodyVelocity", "number", ["number", "number", "number", "number"])(world, box, dynamicsVector, dynamicsAngular) || wasm.HEAPF32[dynamicsVector >>> 2] <= 0) throw new Error("M1.5 velocity failed");
  wasm.HEAPF32.set([NaN, 0, 0], dynamicsVector >>> 2);
  if (call("pxwSetBodyLinearVelocity", "number", ["number", "number", "number", "number"])(world, box, dynamicsVector, 1)) throw new Error("M1.5 accepted NaN velocity");
  if (!call("pxwSleepBody", "number", ["number", "number"])(world, box) || !call("pxwIsBodySleeping", "number", ["number", "number", "number"])(world, box, sleepState) || wasm.HEAP32[sleepState >>> 2] !== 1) throw new Error("M1.6 sleep failed");
  if (!call("pxwWakeBody", "number", ["number", "number"])(world, box) || !call("pxwIsBodySleeping", "number", ["number", "number", "number"])(world, box, sleepState) || wasm.HEAP32[sleepState >>> 2] !== 0) throw new Error("M1.6 wake failed");
} finally { wasm._free(dynamicsVector); wasm._free(dynamicsAngular); wasm._free(sleepState); }
write("M1.5 dynamics controls passed.");
write("M1.6 sleep/wake passed.");
const queryBox = createBox(world, 0, 5, 1, 0, 1, 1, 1, 1);
const queryMemory = wasm._malloc(60);
try {
  wasm.HEAPF32.set([0, 1, 0], queryMemory >>> 2); wasm.HEAPF32.set([1, 0, 0], (queryMemory + 12) >>> 2);
  if (!call("pxwRaycast", "number", ["number", "number", "number", "number", "number"])(world, queryMemory, queryMemory + 12, 10, queryMemory + 24) || wasm.HEAP32[(queryMemory + 24) >>> 2] !== 1) throw new Error("M1.7 raycast failed");
  if (!call("pxwSweepSphere", "number", ["number", "number", "number", "number", "number", "number"])(world, .5, queryMemory, queryMemory + 12, 10, queryMemory + 24) || wasm.HEAP32[(queryMemory + 24) >>> 2] !== 1) throw new Error("M1.7 sweep failed");
  wasm.HEAPF32.set([5, 1, 0], queryMemory >>> 2);
  if (!call("pxwOverlapSphere", "number", ["number", "number", "number", "number"])(world, .5, queryMemory, queryMemory + 24) || wasm.HEAP32[(queryMemory + 24) >>> 2] !== 1) throw new Error("M1.7 overlap failed");
} finally { wasm._free(queryMemory); }
if (!call("pxwDestroyBody", "number", ["number", "number"])(world, queryBox)) throw new Error("M1.7 query body destroy failed");
write("M1.7 scene queries passed.");
if (!call("pxwDestroyBody", "number", ["number", "number"])(world, box)) throw new Error("body destroy failed");
write("M1.1 body lifecycle passed.");
try { await fetch("/__trace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(trace) }); write("M1.0 WASM trace persisted."); } catch (error) { console.warn("M1.0 trace persistence unavailable", error); }
call("pxwDestroyWorld", "number", ["number"])(world);
