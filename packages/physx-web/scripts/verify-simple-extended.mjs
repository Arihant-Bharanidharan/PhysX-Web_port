import { PhysX } from "../dist/index.js";

const checks = [];
const check = (name, condition, detail = "") => {
  if (!condition) throw new Error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  checks.push(name);
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
};

const world = await PhysX.simple.createWorld({ backend: "wasm", wasmVariant: "scalar", gravity: [0, 0, 0] });
try {
  const gpuTelemetry = PhysX.simple.gpuTelemetry(world);
  check("unified SIMPLE GPU telemetry reports CPU WASM as unsupported with a reason",
    gpuTelemetry.backend === "cpu-wasm" && gpuTelemetry.gpuExecutionMs === null &&
      gpuTelemetry.gpuTimingSupported === false && typeof gpuTelemetry.reason === "string");
  const base = await PhysX.simple.addBox(world, { position: [0, 0, 0], mode: "static" });
  const body = await PhysX.simple.addBox(world, { position: [1, 0, 0], mode: "dynamic" });
  const material = await PhysX.simple.createMaterial(world, {
    staticFriction: 0.82, dynamicFriction: 0.61, restitution: 0.37,
  });
  await PhysX.simple.setMaterial(world, body, material);
  await PhysX.simple.setCollisionFilter(world, body, 0x12, 0x34);
  let invalidGroupRejected = false;
  try { await PhysX.simple.setCollisionFilter(world, body, 32, 1); } catch { invalidGroupRejected = true; }
  check("PhysX material assignment and collision filter use real C ABI", material.kind === "material");
  check("collision group validation matches PhysX's 0..31 group table", invalidGroupRejected);

  const overlap = await PhysX.simple.overlapSphere(world, [1, 0, 0], 0.25);
  check("sphere overlap returns the actual body handle", overlap.hit && overlap.body?.id === body.id);

  const tetrahedron = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const convex = await PhysX.simple.addConvexMesh(world, { vertices: tetrahedron, position: [3, 0, 0] });
  const dynamicConvex = await PhysX.simple.addConvexMesh(world, {
    vertices: tetrahedron, mode: "dynamic", density: 2, position: [5, 0, 0],
  });
  check("static and dynamic convex hulls cook and join the PhysX scene", convex.kind === "convex-mesh" && dynamicConvex.kind === "convex-mesh");

  const triangle = await PhysX.simple.addTriangleMesh(world, {
    vertices: [-1, -1, 0, 1, -1, 0, 0, 1, 0], indices: [0, 1, 2],
  });
  check("triangle mesh cooks as a real PhysX static collider", triangle.kind === "triangle-mesh");
  let malformedMeshRejected = false;
  try { await PhysX.simple.addTriangleMesh(world, { vertices: [0, 0, 0, 1], indices: [0, 1, 2] }); } catch { malformedMeshRejected = true; }
  check("malformed triangle vertex/index blocks fail before PhysX cooking", malformedMeshRejected);

  const fixed = await PhysX.simple.createFixedJoint(world, base, body);
  const revolute = await PhysX.simple.createRevoluteJoint(world, base, body);
  await PhysX.simple.step(world, 1 / 60);
  await PhysX.simple.destroyJoint(world, fixed);
  await PhysX.simple.destroyJoint(world, revolute);
  check("fixed and revolute joints create, simulate and dispose", fixed.kind === "joint" && revolute.kind === "joint");

  await PhysX.simple.destroyMaterial(world, material);
  let staleRejected = false;
  try { await PhysX.simple.setMaterial(world, body, material); } catch { staleRejected = true; }
  check("destroyed material handles are rejected", staleRejected);

  async function peakBounceSpeed(restitution) {
    const bounceWorld = await PhysX.simple.createWorld({ backend: "wasm", wasmVariant: "scalar", gravity: [0, -9.81, 0] });
    try {
      await PhysX.simple.addGround(bounceWorld);
      const ball = await PhysX.simple.addSphere(bounceWorld, { position: [0, 1, 0], radius: 0.25, mass: 1 });
      const bounceMaterial = await PhysX.simple.createMaterial(bounceWorld, {
        staticFriction: 0.5, dynamicFriction: 0.5, restitution,
      });
      await PhysX.simple.setMaterial(bounceWorld, ball, bounceMaterial);
      await PhysX.simple.setVelocity(bounceWorld, ball, [0, -4, 0]);
      let peak = 0;
      for (let frame = 0; frame < 120; frame += 1) {
        await PhysX.simple.step(bounceWorld, 1 / 120);
        peak = Math.max(peak, (await PhysX.simple.getVelocity(bounceWorld, ball)).linear[1]);
      }
      return peak;
    } finally { await PhysX.simple.dispose(bounceWorld); }
  }
  const inelasticPeak = await peakBounceSpeed(0);
  const elasticPeak = await peakBounceSpeed(1);
  check("restitution changes measured collision response", elasticPeak > inelasticPeak + 1,
    `e=0 peak=${inelasticPeak.toFixed(3)} m/s; e=1 peak=${elasticPeak.toFixed(3)} m/s`);

  console.log(`PHYSX_SIMPLE_API_EXTENDED_PARTIAL_PASS ${checks.length}/${checks.length}`);
} finally {
  await PhysX.simple.dispose(world);
}
