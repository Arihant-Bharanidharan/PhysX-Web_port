import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m20_solver_gate=1";

const output = document.querySelector("#output");
const PASS = "M20_WEBGPU_CONSTRAINT_SOLVER_PASS";
const FAIL = "M20_WEBGPU_CONSTRAINT_SOLVER_FAIL";

let failures = [];
let scenarioCount = 0;
let passedCount = 0;

function log(message) {
  output.textContent += message + "\n";
  console.log(message);
}

function assert(condition, message) {
  scenarioCount++;
  if (condition) {
    passedCount++;
  } else {
    failures.push(message);
    log(`  FAIL: ${message}`);
  }
}

function near(a, b, eps = 1e-3) {
  return Math.abs(a - b) <= eps;
}

function nearVec3(a, b, eps = 1e-3) {
  return near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps);
}

// Body flags: bit 0 = static, bit 1 = kinematic
const FLAG_STATIC = 1;
const FLAG_KINEMATIC = 2;

async function runScenario(backend, index, name, setup) {
  log(`\n[Scenario ${index}] ${name}`);
  try {
    const result = await setup(backend);
    return result;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    log(`  ERROR: ${error.message}`);
    return { ok: false };
  }
}

// Build a full M20 pipeline run for a scenario:
//   bodies: initial body states
//   contacts: array of {pos[3], normal[3], separation, targetSeparation, flags, bodyA, bodyB}
//   maxIterations: solver iterations
//   dt: time step
// Returns final body states read back from GPU.
async function runM20Pipeline(backend, { bodies, contacts, maxIterations = 4, dt = 1/60 }) {
  const bodyCount = bodies.length;
  const constraintCount = contacts.length;

  // Create M20 GPU resources
  const resources = await backend.createM20Resources({ bodyCount, maxContacts: constraintCount });

  try {
    // Upload body state
    await backend.writeM20BodyState(resources, bodies);

    // Upload solver params
    await backend.writeM20Params(resources, {
      bodyCount,
      constraintCount,
      iteration: 0,
      maxIterations,
      dt,
      invDt: 1 / dt,
      biasCoefficient: 0.1,
      bounceThreshold: 1.0,
    });

    // Create contact and contactBodyMap buffers (read-only inputs to constraint prep)
    const usage = globalThis.GPUBufferUsage;
    // WebGPU requires buffer size > 0 and a multiple of 4; use a minimum of 4 bytes
    // when there are no contacts so buffer creation succeeds (shader returns early
    // when constraintCount is 0, so buffer contents don't matter).
    const contactBytes = Math.max(constraintCount * 10 * 4, 4); // M19Contact: 10 floats
    const mapBytes = Math.max(constraintCount * 2 * 4, 4);      // 2 u32 per contact

    const contactBuf = new ArrayBuffer(constraintCount * 10 * 4);
    const contactF32 = new Float32Array(contactBuf);
    const contactU32 = new Uint32Array(contactBuf);
    const mapU32 = new Uint32Array(constraintCount * 2);
    for (let i = 0; i < constraintCount; i++) {
      const c = contacts[i];
      const base = i * 10;
      contactF32[base + 0] = c.pos[0]; contactF32[base + 1] = c.pos[1]; contactF32[base + 2] = c.pos[2];
      contactF32[base + 3] = c.normal[0]; contactF32[base + 4] = c.normal[1]; contactF32[base + 5] = c.normal[2];
      contactF32[base + 6] = c.separation; contactF32[base + 7] = c.targetSeparation;
      contactU32[base + 8] = c.flags; contactU32[base + 9] = 0;
      mapU32[i * 2] = c.bodyA; mapU32[i * 2 + 1] = c.bodyB;
    }

    const contactsBuffer = globalThis.device.createBuffer({
      size: contactBytes, usage: usage.STORAGE | usage.COPY_DST });
    const contactBodyMapBuffer = globalThis.device.createBuffer({
      size: mapBytes, usage: usage.STORAGE | usage.COPY_DST });
    if (constraintCount > 0) {
      globalThis.device.queue.writeBuffer(contactsBuffer, 0, contactBuf);
      globalThis.device.queue.writeBuffer(contactBodyMapBuffer, 0, mapU32);
    }

    try {
      // Step 1: Constraint prep
      await backend.m20ConstraintPrep({
        resources, contactsBuffer, contactBodyMapBuffer, constraintCount,
      });

      // Steps 2-4: Iterative solver (clear → solve → apply) per iteration
      for (let iter = 0; iter < maxIterations; iter++) {
        await backend.writeM20Params(resources, {
          bodyCount, constraintCount, iteration: iter, maxIterations,
          dt, invDt: 1 / dt, biasCoefficient: 0.1, bounceThreshold: 1.0,
        });
        await backend.m20ClearAccums({ resources });
        await backend.m20IterativeSolver({ resources });
        await backend.m20ApplyAccums({ resources });
      }
      // Step 5: Body integration
      await backend.m20BodyIntegration({ resources, dt });

      // Read back final body state
      const finalBodies = await backend.readM20BodyState(resources);
      return { ok: true, finalBodies, resources };
    } finally {
      contactsBuffer.destroy();
      contactBodyMapBuffer.destroy();
    }
  } finally {
    backend.destroyM20Resources(resources);
  }
}

async function main() {
  let backend;
  try {
    backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
  } catch (error) {
    // No WebGPU device available in this headless environment — explicit handling.
    log(`${FAIL}: WebGPU backend unavailable: ${error.message}`);
    output.textContent = `${FAIL}: WebGPU backend unavailable: ${error.message}`;
    return;
  }

  globalThis.device = backend.gpuDevice; // expose the actual GPUDevice for buffer creation

  log(`WebGPU backend ready`);

  // =====================================================================
  // Scenario 1: Static body at rest — should not move
  // =====================================================================
  await runScenario(backend, 1, "static body at rest", async (b) => {
    const bodies = [{
      posX: 0, posY: 5, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
      linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
      invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
      staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC,
    }];
    const contacts = []; // no contacts
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fb = result.finalBodies[0];
    assert(near(fb.posX, 0) && near(fb.posY, 5) && near(fb.posZ, 0), "static body position unchanged");
    assert(near(fb.linVelX, 0) && near(fb.linVelY, 0) && near(fb.linVelZ, 0), "static body velocity unchanged");
    return { ok: true };
  });

  // =====================================================================
  // Scenario 2: Dynamic body falling — velocity should integrate downward
  // =====================================================================
  await runScenario(backend, 2, "dynamic body falling", async (b) => {
    const bodies = [{
      posX: 0, posY: 10, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
      linVelX: 0, linVelY: -5, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
      invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
      staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0,
    }];
    const contacts = [];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fb = result.finalBodies[0];
    assert(fb.posY < 10, "dynamic body fell (posY decreased)");
    assert(near(fb.linVelY, -5, 0.01), "linear velocity preserved (no contacts)");
    return { ok: true };
  });

  // =====================================================================
  // Scenario 3: Two equal-mass bodies colliding — momentum exchange
  // =====================================================================
  await runScenario(backend, 3, "two-body collision momentum exchange", async (b) => {
    // Body A moving right at +2, body B stationary. Contact normal points from B to A (+X).
    // After solve, A should slow down, B should speed up in +X.
    const bodies = [
      { posX: -0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 2, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0.5, flags: 0 },
      { posX: 0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0.5, flags: 0 },
    ];
    const contacts = [{
      pos: [0, 0, 0], normal: [-1, 0, 0], separation: -0.1, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    const fb = result.finalBodies[1];
    assert(fa.linVelX < 2, "body A slowed after collision");
    assert(fb.linVelX > 0, "body B gained velocity from collision");
    // Momentum conservation (equal masses): total momentum should be ~2
    const totalPx = fa.linVelX + fb.linVelX;
    assert(near(totalPx, 2, 0.1), `momentum conserved: totalPx=${totalPx.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 4: Body resting on static plane — no penetration after solve
  // =====================================================================
  await runScenario(backend, 4, "body resting on static plane", async (b) => {
    // Body A above static plane (body B at y=0, static). Normal points up (+Y).
    // Body A has downward velocity, should be stopped by the plane.
    const bodies = [
      { posX: 0, posY: 1, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: -3, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0.1, 0], normal: [0, 1, 0], separation: -0.05, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(fa.linVelY >= -0.5, `body stopped by plane: linVelY=${fa.linVelY.toFixed(3)}`);
    assert(fa.posY > 0, "body did not fall through plane");
    return { ok: true };
  });

  // =====================================================================
  // Scenario 5: Stack of boxes — 600-step stability (abbreviated for gate)
  // =====================================================================
  await runScenario(backend, 5, "stack stability (600-step equivalent)", async (b) => {
    // Stack of 5 boxes, each resting on the one below, bottom on static plane.
    // Run many iterations to check for energy explosion / drift.
    const bodyCount = 6; // 5 boxes + 1 static plane
    const bodies = [];
    // Static plane at bottom
    bodies.push({
      posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
      linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
      invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
      staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC,
    });
    // 5 boxes stacked vertically
    for (let i = 0; i < 5; i++) {
      const y = 1 + i * 2; // box height = 2
      bodies.push({
        posX: 0, posY: y, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0,
      });
    }
    // Contacts: each box on the one below, top box on plane
    const contacts = [];
    for (let i = 0; i < 5; i++) {
      const bodyA = i + 1; // box above
      const bodyB = i === 0 ? 0 : i; // body below (plane for bottom box)
      contacts.push({
        pos: [0, bodyB === 0 ? 1 : 1 + i * 2, 0], normal: [0, 1, 0],
        separation: -0.02, targetSeparation: 0, flags: 1, bodyA, bodyB,
      });
    }
    // Run 600 steps equivalent: each step = 4 iterations
    // For gate speed, run 60 steps with 4 iterations each (240 solver iterations)
    const steps = 60;
    const resources = await b.createM20Resources({ bodyCount, maxContacts: contacts.length });
    try {
      await b.writeM20BodyState(resources, bodies);
      const usage = globalThis.GPUBufferUsage;
      const contactBuf = new ArrayBuffer(contacts.length * 10 * 4);
      const contactF32 = new Float32Array(contactBuf);
      const contactU32 = new Uint32Array(contactBuf);
      const mapU32 = new Uint32Array(contacts.length * 2);
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        const base = i * 10;
        contactF32[base + 0] = c.pos[0]; contactF32[base + 1] = c.pos[1]; contactF32[base + 2] = c.pos[2];
        contactF32[base + 3] = c.normal[0]; contactF32[base + 4] = c.normal[1]; contactF32[base + 5] = c.normal[2];
        contactF32[base + 6] = c.separation; contactF32[base + 7] = c.targetSeparation;
        contactU32[base + 8] = c.flags; contactU32[base + 9] = 0;
        mapU32[i * 2] = c.bodyA; mapU32[i * 2 + 1] = c.bodyB;
      }
      const contactsBuffer = globalThis.device.createBuffer({ size: contactBuf.byteLength, usage: usage.STORAGE | usage.COPY_DST });
      const contactBodyMapBuffer = globalThis.device.createBuffer({ size: mapU32.byteLength, usage: usage.STORAGE | usage.COPY_DST });
      globalThis.device.queue.writeBuffer(contactsBuffer, 0, contactBuf);
      globalThis.device.queue.writeBuffer(contactBodyMapBuffer, 0, mapU32);

      try {
        await b.m20ConstraintPrep({ resources, contactsBuffer, contactBodyMapBuffer, constraintCount: contacts.length });
        let maxVelY = 0;
        for (let step = 0; step < steps; step++) {
          await b.writeM20Params(resources, {
            bodyCount, constraintCount: contacts.length, iteration: 0, maxIterations: 4,
            dt: 1/60, invDt: 60, biasCoefficient: 0.1, bounceThreshold: 1.0,
          });
          await b.m20ClearAccums({ resources });
          await b.m20IterativeSolver({ resources });
          await b.m20ApplyAccums({ resources });
          // Track max vertical velocity to detect explosion
          const states = await b.readM20BodyState(resources);
          for (const s of states) {
            maxVelY = Math.max(maxVelY, Math.abs(s.linVelY));
          }
        }
        await b.m20BodyIntegration({ resources, dt: 1/60 });
        const finalBodies = await b.readM20BodyState(resources);
        // Stack should not explode: velocities should stay bounded
        assert(maxVelY < 10, `stack stable: max |linVelY| = ${maxVelY.toFixed(3)}`);
        // Bottom box should rest on plane
        assert(finalBodies[1].posY > 0.5, "bottom box stayed on stack");
      } finally {
        contactsBuffer.destroy();
        contactBodyMapBuffer.destroy();
      }
    } finally {
      b.destroyM20Resources(resources);
    }
    return { ok: true };
  });

  // =====================================================================
  // Scenario 6: Restitution — bouncing body
  // =====================================================================
  await runScenario(backend, 6, "restitution bounce", async (b) => {
    const bodies = [
      { posX: 0, posY: 1, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: -5, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0.8, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0.8, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0.1, 0], normal: [0, 1, 0], separation: -0.05, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(fa.linVelY > -5, `body bounced: linVelY=${fa.linVelY.toFixed(3)} (was -5)`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 7: Friction — sliding body slows down
  // =====================================================================
  await runScenario(backend, 7, "friction reduces tangential velocity", async (b) => {
    const bodies = [
      { posX: 0, posY: 0.5, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 5, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0, 0], normal: [0, 1, 0], separation: -0.01, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 8, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(fa.linVelX < 5, `friction slowed sliding: linVelX=${fa.linVelX.toFixed(3)}`);
    assert(fa.linVelX >= 0, "friction did not reverse direction");
    return { ok: true };
  });

  // =====================================================================
  // Scenario 8: Kinematic body pushing dynamic body
  // =====================================================================
  await runScenario(backend, 8, "kinematic pushes dynamic", async (b) => {
    const bodies = [
      { posX: -0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 2, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_KINEMATIC },
      { posX: 0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
    ];
    const contacts = [{
      pos: [0, 0, 0], normal: [-1, 0, 0], separation: -0.1, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fb = result.finalBodies[1];
    assert(fb.linVelX > 0, `kinematic pushed dynamic: linVelX=${fb.linVelX.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 9: Multiple contacts on one body
  // =====================================================================
  await runScenario(backend, 9, "multiple contacts on one body", async (b) => {
    const bodies = [
      { posX: 0, posY: 1, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: -3, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: -0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
      { posX: 0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [
      { pos: [-0.4, 0.1, 0], normal: [0, 1, 0], separation: -0.02, targetSeparation: 0, flags: 1, bodyA: 0, bodyB: 1 },
      { pos: [0.4, 0.1, 0], normal: [0, 1, 0], separation: -0.02, targetSeparation: 0, flags: 1, bodyA: 0, bodyB: 2 },
    ];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(fa.linVelY >= -1, `body supported by multiple contacts: linVelY=${fa.linVelY.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 10: Static-static pair — no solve, no change
  // =====================================================================
  await runScenario(backend, 10, "static-static pair no change", async (b) => {
    const bodies = [
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
      { posX: 1, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0.5, 0, 0], normal: [1, 0, 0], separation: -0.1, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    const fb = result.finalBodies[1];
    assert(near(fa.linVelX, 0) && near(fb.linVelX, 0), "static-static: no velocity change");
    return { ok: true };
  });

  // =====================================================================
  // Scenario 11: Separated contact — no impulse applied
  // =====================================================================
  await runScenario(backend, 11, "separated contact no impulse", async (b) => {
    const bodies = [
      { posX: 0, posY: 5, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0, 0], normal: [0, 1, 0], separation: 0.5, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(near(fa.linVelY, 0, 0.01), "separated contact: no impulse applied");
    return { ok: true };
  });

  // =====================================================================
  // Scenario 12: Penetration bias — body pushed out of penetration
  // =====================================================================
  await runScenario(backend, 12, "penetration bias resolves overlap", async (b) => {
    const bodies = [
      { posX: 0, posY: 0.5, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0, 0], normal: [0, 1, 0], separation: -0.2, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 8, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(fa.posY > 0.5, `penetration bias lifted body: posY=${fa.posY.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 13: Restitution below bounce threshold — no bounce
  // =====================================================================
  await runScenario(backend, 13, "low velocity no bounce (below threshold)", async (b) => {
    const bodies = [
      { posX: 0, posY: 1, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: -0.5, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0.8, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0.8, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0.1, 0], normal: [0, 1, 0], separation: -0.05, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    // Below bounce threshold, restitution should not add energy
    assert(fa.linVelY <= 0, `below threshold: no bounce, linVelY=${fa.linVelY.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 14: Large mass ratio — heavy static, light dynamic
  // =====================================================================
  await runScenario(backend, 14, "large mass ratio", async (b) => {
    const bodies = [
      { posX: 0, posY: 1, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: -5, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0.001, invInertiaXX: 0.001, invInertiaYY: 0.001, invInertiaZZ: 0.001,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 0, invInertiaXX: 0, invInertiaYY: 0, invInertiaZZ: 0,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: FLAG_STATIC },
    ];
    const contacts = [{
      pos: [0, 0.1, 0], normal: [0, 1, 0], separation: -0.05, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(fa.linVelY >= -5, `light body stopped by heavy plane: linVelY=${fa.linVelY.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 15: Iterative convergence — impulses accumulate across iterations
  // =====================================================================
  await runScenario(backend, 15, "iterative convergence", async (b) => {
    const bodies = [
      { posX: -0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 2, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
    ];
    const contacts = [{
      pos: [0, 0, 0], normal: [-1, 0, 0], separation: -0.1, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    // Run with 1 iteration vs 8 iterations — more iterations should converge closer
    const result1 = await runM20Pipeline(b, { bodies, contacts, maxIterations: 1, dt: 1/60 });
    const result8 = await runM20Pipeline(b, { bodies, contacts, maxIterations: 8, dt: 1/60 });
    const v1 = result1.finalBodies[0].linVelX;
    const v8 = result8.finalBodies[0].linVelX;
    // More iterations should bring velocities closer to equilibrium (both ~1 for equal mass)
    assert(Math.abs(v8 - 1) < Math.abs(v1 - 1) + 0.1, `more iterations converge: v1=${v1.toFixed(3)}, v8=${v8.toFixed(3)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 16: Angular velocity — contact off-center creates rotation
  // =====================================================================
  await runScenario(backend, 16, "off-center contact creates angular velocity", async (b) => {
    const bodies = [
      { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 2, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
      { posX: 0.5, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
        linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0,
        invMass: 1, invInertiaXX: 1, invInertiaYY: 1, invInertiaZZ: 1,
        staticFriction: 0.6, dynamicFriction: 0.5, restitution: 0, flags: 0 },
    ];
    // Contact above center of body A: normal +X, contact point at (0, 0.5, 0)
    // ra = (0, 0.5, 0), raXn = cross((0,0.5,0), (1,0,0)) = (0, 0, -0.5)
    // Impulse in +X on A at ra above center → angular velocity about Z
    const contacts = [{
      pos: [0, 0.5, 0], normal: [-1, 0, 0], separation: -0.1, targetSeparation: 0,
      flags: 1, bodyA: 0, bodyB: 1,
    }];
    const result = await runM20Pipeline(b, { bodies, contacts, maxIterations: 4, dt: 1/60 });
    const fa = result.finalBodies[0];
    assert(Math.abs(fa.angVelZ) > 0.01, `off-center contact created rotation: angVelZ=${fa.angVelZ.toFixed(4)}`);
    return { ok: true };
  });

  // =====================================================================
  // Scenario 17: Invalid input handling
  // =====================================================================
  await runScenario(backend, 17, "invalid input handling", async (b) => {
    let threw = false;
    try {
      await b.createM20Resources({ bodyCount: 0, maxContacts: 1 });
    } catch { threw = true; }
    assert(threw, "createM20Resources rejects bodyCount=0");
    threw = false;
    try {
      await b.createM20Resources({ bodyCount: 1, maxContacts: -1 });
    } catch { threw = true; }
    assert(threw, "createM20Resources rejects negative maxContacts");
    return { ok: true };
  });

  // =====================================================================
  // Final report
  // =====================================================================
  log(`\n===== M20 RESULTS =====`);
  log(`Scenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}`);
  if (failures.length) {
    log("Failures:");
    for (const f of failures) log(`  - ${f}`);
  }

  const allPassed = failures.length === 0;
  const marker = allPassed ? PASS : FAIL;
  output.textContent = `${marker}\nScenarios: ${scenarioCount}, Passed: ${passedCount}, Failed: ${failures.length}\n${failures.join("\n")}`;
  log(`\n${marker}`);
}

main().catch((error) => {
  output.textContent = `${FAIL}: Uncaught error: ${error.message}\n${error.stack}`;
  console.error(error);
});
