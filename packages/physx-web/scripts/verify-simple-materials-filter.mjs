import { PhysX } from "../dist/index.js";

const checks = [];
const check = (name, condition, detail = "") => {
  if (!condition) throw new Error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  checks.push(name);
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
};

async function slidingSpeed(friction) {
  const world = await PhysX.simple.createWorld({ backend: "wasm", wasmVariant: "scalar", gravity: [0, -9.81, 0] });
  try {
    const ground = await PhysX.simple.addGround(world);
    const ball = await PhysX.simple.addSphere(world, { position: [0, 0.5, 0], radius: 0.5, mass: 1 });
    const material = await PhysX.simple.createMaterial(world, {
      staticFriction: friction, dynamicFriction: friction, restitution: 0,
    });
    await PhysX.simple.setMaterial(world, ground, material);
    await PhysX.simple.setMaterial(world, ball, material);
    await PhysX.simple.setVelocity(world, ball, [4, 0, 0]);
    for (let i = 0; i < 240; i += 1) await PhysX.simple.step(world, 1 / 120);
    return (await PhysX.simple.getVelocity(world, ball)).linear[0];
  } finally { await PhysX.simple.dispose(world); }
}

const noFrictionSpeed = await slidingSpeed(0);
const highFrictionSpeed = await slidingSpeed(1);
check("friction coefficients change measured rigid-body sliding response",
  noFrictionSpeed > 3.5 && highFrictionSpeed < noFrictionSpeed - 1,
  `mu=0 vx=${noFrictionSpeed.toFixed(3)} m/s; mu=1 vx=${highFrictionSpeed.toFixed(3)} m/s`);

async function filteredFall(mask) {
  const world = await PhysX.simple.createWorld({ backend: "wasm", wasmVariant: "scalar", gravity: [0, -9.81, 0] });
  try {
    await PhysX.simple.addGround(world);
    const body = await PhysX.simple.addSphere(world, { position: [0, 2, 0], radius: 0.25, mass: 1 });
    await PhysX.simple.setCollisionFilter(world, body, 1, mask);
    for (let i = 0; i < 120; i += 1) await PhysX.simple.step(world, 1 / 120);
    return (await PhysX.simple.getTransform(world, body)).position[1];
  } finally { await PhysX.simple.dispose(world); }
}

const collidingY = await filteredFall(0xffffffff);
const filteredY = await filteredFall(0);
check("collision group/mask changes actual contact response",
  collidingY > 0.15 && filteredY < -1,
  `mask=0xffffffff y=${collidingY.toFixed(3)} m; mask=0 y=${filteredY.toFixed(3)} m`);

console.log(`PHYSX_SIMPLE_MATERIALS_FILTER_PASS ${checks.length}/${checks.length}`);
