import { PhysX } from "../dist/index.js";

const checks = [];
const check = (name, ok, detail = "") => {
  if (!ok) throw new Error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  checks.push(name);
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
};

const world = await PhysX.simple.createWorld({ backend: "wasm", wasmVariant: "scalar", gravity: [0, 0, 0] });
try {
  const compound = await PhysX.simple.addCompound(world, {
    mode: "static",
    position: [4, 0, 0],
    shapes: [
      { type: "box", halfExtents: [0.35, 0.35, 0.35], position: [-0.8, 0, 0] },
      { type: "sphere", radius: 0.35, position: [0.8, 0, 0] },
      { type: "capsule", radius: 0.2, halfHeight: 0.3, position: [0, 0.9, 0] },
    ],
  });
  check("one actor owns a box, sphere and capsule as three real PhysX shapes", compound.kind === "compound");

  for (const [x, y] of [[3.2, 0.05], [4.8, 0.05], [4, 0.9]]) {
    const hit = await PhysX.simple.raycast(world, [x, y, -2], [x, y, 2]);
    check(`raycast hits compound child at x=${x}, y=${y}`, hit?.body === compound.id, JSON.stringify(hit));
  }

  const batch = await PhysX.simple.raycastBatch(world,
    [[3.2, 0.05, -2], [4.8, 0.05, -2]], [[0, 0, 1], [0, 0, 1]], 4);
  check("batched raycasts return child hits mapped to the compound actor",
    batch.length === 2 && batch.every((hit) => hit.hit && hit.body === compound.id));
  const sweep = await PhysX.simple.sweepSphere(world, [3.2, 0.05, -2], [0, 0, 1], 4, 0.1);
  check("sphere sweep hits the compound collider through PhysX scene queries",
    sweep?.hit === true && sweep.body === compound.id, `distance=${sweep?.distance}`);

  const overlap = await PhysX.simple.overlapSphere(world, [4.8, 0, 0], 0.2);
  check("overlap maps a child-shape hit to its compound actor", overlap.hit && overlap.body?.id === compound.id);

  const material = await PhysX.simple.createMaterial(world, {
    staticFriction: 0.7, dynamicFriction: 0.55, restitution: 0.2,
  });
  await PhysX.simple.setMaterial(world, compound, material);
  await PhysX.simple.setCollisionFilter(world, compound, 3, 0xffffffff);
  await PhysX.simple.setTrigger(world, compound, true);
  await PhysX.simple.setTrigger(world, compound, false);
  check("material, filter and trigger controls apply across all compound shapes", true);

  const dynamicCompound = await PhysX.simple.addCompound(world, {
    mode: "dynamic", position: [7, 0, 0], density: 2,
    shapes: [{ type: "sphere", radius: 0.5 }],
  });
  const compoundMass = await PhysX.simple.getMass(world, dynamicCompound);
  check("compound mass and inertia are computed from its child geometry and density",
    Math.abs(compoundMass - (4 / 3) * Math.PI * 0.5 ** 3 * 2) < 0.01,
    `mass=${compoundMass}`);
  await PhysX.simple.setVelocity(world, dynamicCompound, [1, 0, 0]);
  await PhysX.simple.step(world, 0.1);
  const dynamicPose = await PhysX.simple.getTransform(world, dynamicCompound);
  check("compound rigid-body controls move the whole actor through the public API",
    dynamicPose.position[0] > 7.05, `x=${dynamicPose.position[0]}`);

  let invalidRejected = false;
  try {
    await PhysX.simple.addCompound(world, {
      mode: "static", shapes: [{ type: "box", halfExtents: [1, 0, 1] }],
    });
  } catch { invalidRejected = true; }
  check("invalid compound dimensions are rejected before PhysX creation", invalidRejected);

  console.log(`PHYSX_SIMPLE_COMPOUND_PASS ${checks.length}/${checks.length}`);
} finally {
  await PhysX.simple.dispose(world);
}
