import { PhysX } from "physx-web";

const world = await PhysX.simple.createWorld({ backend: "wasm" });
try {
  await PhysX.simple.addGround(world);
  const ball = await PhysX.simple.addSphere(world, {
    position: [0, 3, 0], radius: 0.5, mass: 1,
  });
  for (let i = 0; i < 120; i += 1) await PhysX.simple.step(world, 1 / 60);
  const body = (await PhysX.simple.getBodies(world)).find((item) => item.id === ball.id);
  console.log(JSON.stringify({ backend: world.backend, body }));
} finally {
  await PhysX.simple.dispose(world);
}
