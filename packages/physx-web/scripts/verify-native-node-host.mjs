import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const entry = process.env.PHYSX_TEST_PACKAGE_ENTRY;
const expectedBackend = process.env.PHYSX_EXPECT_NATIVE_BACKEND ?? "native-cpu";
const sdk = await import(entry ? pathToFileURL(resolve(entry)).href : "../dist/index.js");
const { createPhysics } = sdk;

// This is intentionally an uninjected public consumer: package resolution
// must load the co-located Node-API addon and exercise the upstream C ABI.
const session = await createPhysics({ backend: "native", gravity: [0, -9.81, 0] });
try {
  assert.equal(session.backend, expectedBackend);
  assert.equal(session.backendDetail.capabilities?.backend, expectedBackend);
  await session.addGroundPlane();
  const body = await session.addBox({ position: [0, 3, 0], halfExtents: [0.5, 0.5, 0.5], mass: 1 });
  for (let i = 0; i < 240; i++) await session.step(1 / 60);
  const state = (await session.getBodies()).find((candidate) => candidate.id === body.id);
  assert.ok(state, "native body state must be readable");
  assert.ok(state.position[1] >= 0.45 && state.position[1] <= 0.6,
    `upstream PhysX box should settle on the plane, y=${state.position[1]}`);
  const checkpoint = await session.createCheckpoint();
  await session.setVelocity(body, [1, 0, 0]);
  await session.step(1 / 60);
  await session.restoreCheckpoint(checkpoint);
  const restored = (await session.getBodies()).find((candidate) => candidate.id === body.id);
  assert.ok(restored);
  assert.ok(Math.abs(restored.position[0] - state.position[0]) <= 1e-5);
  assert.ok(Math.abs(restored.position[1] - state.position[1]) <= 1e-5);
  console.log(JSON.stringify({ gate: "PHYSX_NATIVE_NODE_SDK_PASS", backend: session.backend,
    bodyY: state.position[1], bodyCount: (await session.getBodies()).length }));
} finally {
  await session.dispose();
}
