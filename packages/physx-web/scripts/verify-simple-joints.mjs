import { PhysX } from "../dist/index.js";

const checks = [];
const check = (name, condition, detail = "") => {
  if (!condition) throw new Error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  checks.push(name);
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
};

const world = await PhysX.simple.createWorld({ backend: "wasm", wasmVariant: "scalar", gravity: [0, 0, 0] });
try {
  const anchor = await PhysX.simple.addBox(world, { mode: "static", position: [0, 0, 0] });
  const arm = await PhysX.simple.addBox(world, { mode: "dynamic", position: [0, 0, 1] });
  const revolute = await PhysX.simple.createRevoluteJoint(world, anchor, arm);
  const anchorFrame = { position: [0, 0, 1], rotation: [0, 0, 0, 1] };
  const armFrame = { position: [0, 0, -1], rotation: [0, 0, 0, 1] };
  await PhysX.simple.setJointLocalPose(world, revolute, 0, anchorFrame);
  await PhysX.simple.setJointLocalPose(world, revolute, 1, armFrame);
  const readAnchor = await PhysX.simple.getJointLocalPose(world, revolute, 0);
  const readArm = await PhysX.simple.getJointLocalPose(world, revolute, 1);
  check("joint actor-local frames round-trip through the public SIMPLE facade",
    Math.abs(readAnchor.position[2] - 1) < 1e-5 && Math.abs(readArm.position[2] + 1) < 1e-5);

  await PhysX.simple.configureRevoluteJoint(world, revolute, {
    lowerAngle: -0.4, upperAngle: 0.4, limitEnabled: true,
    driveVelocity: 2, driveForceLimit: 100, driveGearRatio: 1, driveEnabled: true,
  });
  let peakVelocity = 0;
  for (let i = 0; i < 90; i += 1) {
    await PhysX.simple.step(world, 1 / 60);
    peakVelocity = Math.max(peakVelocity, Math.abs((await PhysX.simple.getRevoluteJointState(world, revolute)).velocity));
  }
  const state = await PhysX.simple.getRevoluteJointState(world, revolute);
  check("revolute motor drives real PhysX joint motion within its angular limits",
    peakVelocity > 0.05 && Math.abs(state.angle) <= 0.45,
    `peakVelocity=${peakVelocity.toFixed(3)} rad/s finalAngle=${state.angle.toFixed(3)} rad`);

  let invalidRangeRejected = false;
  try {
    await PhysX.simple.configureRevoluteJoint(world, revolute, {
      lowerAngle: 1, upperAngle: -1, limitEnabled: true,
      driveVelocity: 0, driveForceLimit: 1, driveGearRatio: 1, driveEnabled: false,
    });
  } catch { invalidRangeRejected = true; }
  check("invalid revolute limit ranges fail before native execution", invalidRangeRejected);

  const fixed = await PhysX.simple.createFixedJoint(world, anchor, arm);
  await PhysX.simple.setJointLocalPose(world, fixed, 0, { position: [0.25, 0, 0], rotation: [0, 0, 0, 1] });
  const fixedFrame = await PhysX.simple.getJointLocalPose(world, fixed, 0);
  check("fixed joint frames use the same checked PhysX frame ABI", Math.abs(fixedFrame.position[0] - 0.25) < 1e-5);
  let wrongTypeRejected = false;
  try {
    await PhysX.simple.configureRevoluteJoint(world, fixed, {
      lowerAngle: -1, upperAngle: 1, limitEnabled: true,
      driveVelocity: 0, driveForceLimit: 1, driveGearRatio: 1, driveEnabled: false,
    });
  } catch { wrongTypeRejected = true; }
  check("revolute-only controls reject fixed joint handles", wrongTypeRejected);

  await PhysX.simple.destroyJoint(world, fixed);
  await PhysX.simple.destroyJoint(world, revolute);
  console.log(`PHYSX_SIMPLE_JOINTS_PASS ${checks.length}/${checks.length}`);
} finally {
  await PhysX.simple.dispose(world);
}
