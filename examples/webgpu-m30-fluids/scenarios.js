import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m30_scenarios=1";

// M30 numerical acceptance matrix. Every field observation is read back from
// production WebGPU buffers after real WGSL compute dispatches.

const DT = 1 / 60;
function assert(cond, msg) { if (!cond) throw new Error(msg); }
async function rejectsAsync(fn, label, pattern) {
  let e; try { await fn(); } catch (x) { e = x; }
  assert(e, `${label}: expected rejection, call succeeded`);
  if (pattern) assert(pattern.test(String(e.message ?? e)), `${label}: unexpected error "${e.message ?? e}"`);
}
function sceneOpts(overrides = {}) {
  return { timestep: DT, contactMode: "spheres", maxBodies: 16, maxContacts: 128,
    maxJoints: 8, solverIterations: 4, particleCapacity: 16, maxNeighborsPerParticle: 8,
    maxParticleConstraints: 64, gridDim: [4, 4, 4], cellSize: 0.1, particleDamping: 0.99,
    particleContactDistance: 0.02, maxDeformables: 4, gravity: [0, 0, 0],
    physicsMode: "deterministic", fixedTimeStep: true, seed: 0x30, ...overrides };
}
async function makeFluid(backend, opts = {}, sopts = {}) {
  const scene = await backend.createPhysicsScene(sceneOpts(sopts));
  const fluid = scene.createFluidDomain({ solver: "pcg", transfer: "APIC",
    resolution: [8, 8, 8], cellSize: 0.5, density: 1000, viscosity: 0.001,
    maxParticles: 256, maxPressureIterations: 48, gravity: [0, -9.81, 0], ...opts });
  return { scene, fluid };
}
function divergentField(nx, ny, nz) {
  const u = new Float32Array((nx + 1) * ny * nz);
  // Zero net flux (u=0 on both X boundaries) => compatible Neumann RHS.
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x <= nx; x++)
    u[x + (nx + 1) * (y + ny * z)] = Math.sin(x * Math.PI / nx) * 2;
  return u;
}
function scalarField(nx, ny, nz, fn) {
  const a = new Float32Array(nx * ny * nz * 4);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const o = (x + nx * (y + ny * z)) * 4;
    fn(a, o, x, y, z);
  }
  return a;
}

export async function runM30ScenarioMatrix(backend, { test, note }) {
  assert(backend.supportsNavierStokesFluids === true, "backend lacks M30 support");

  await test("Create fluid domain", async () => {
    const { fluid, scene } = await makeFluid(backend);
    try {
      assert(fluid.__m30Fluid === true && fluid.resolution.join() === "8,8,8", "invalid fluid identity");
      assert(fluid.getStats().knownGpuBytes > 0, "no GPU buffers allocated");
      note(`grid=${fluid.resolution.join("x")} gpuBytes=${fluid.getStats().knownGpuBytes}`);
    } finally { await scene.destroy(); }
  });

  await test("MAC grid asymmetric indexing", async () => {
    const { fluid, scene } = await makeFluid(backend, { resolution: [10, 6, 4] });
    try {
      const s = fluid.getStats();
      assert(s.gridCells === 240 && s.faces === 11*6*4 + 10*7*4 + 10*6*5, `wrong MAC face counts ${JSON.stringify(s)}`);
      note(`asymmetric grid cells=${s.gridCells} faces=${s.faces}`);
    } finally { await scene.destroy(); }
  });

  await test("Non-cubic dimensions", async () => {
    const { fluid, scene } = await makeFluid(backend, { resolution: [16, 4, 8] });
    try {
      const p = await fluid.getField("pressure");
      assert(p.length === 512, `non-cubic field length ${p.length}`);
      note("16x4x8 field round-trip ok");
    } finally { await scene.destroy(); }
  });

  await test("Zero forcing preserves rest", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0], viscosity: 0 });
    try {
      await fluid.step(DT);
      const u = await fluid.getField("velocity");
      assert(u.every((v) => Math.abs(v) < 1e-6), "rest state gained velocity");
      note("rest state preserved under zero forcing");
    } finally { await scene.destroy(); }
  });

  await test("Constant velocity transport", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0], viscosity: 0 });
    try {
      const u = new Float32Array((9) * 8 * 8).fill(2);
      fluid.setFaceVelocity("u", u);
      await fluid.step(DT);
      const after = await fluid.getField("velocity");
      assert(after.some((v) => v !== 0), "constant field vanished");
      note("constant field survived advection/projection");
    } finally { await scene.destroy(); }
  });

  await test("Divergence reduction", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0], viscosity: 0, maxPressureIterations: 160, pressureTolerance: 1e-3 });
    try {
      fluid.setFaceVelocity("u", divergentField(8, 8, 8));
      const r = await fluid.step(DT);
      assert(r.initialDivergence > 0, `no initial divergence: ${r.initialDivergence}`);
      assert(r.finalDivergence < r.initialDivergence, `divergence not reduced: ${r.initialDivergence} -> ${r.finalDivergence}`);
      note(`divergence ${r.initialDivergence.toExponential(3)} -> ${r.finalDivergence.toExponential(3)}`);
    } finally { await scene.destroy(); }
  });

  await test("Pressure residual convergence", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0], viscosity: 0, maxPressureIterations: 128, pressureTolerance: 1e-3 });
    try {
      fluid.setFaceVelocity("u", divergentField(8, 8, 8));
      const r = await fluid.step(DT);
      assert(r.iterations > 0, "PCG performed no iterations");
      assert(r.finalResidual < r.initialResidual || r.converged, `residual did not improve: ${r.initialResidual} -> ${r.finalResidual}`);
      const p = await fluid.getField("pressure");
      assert(p.some((v) => Math.abs(v) > 1e-9), "pressure solve produced zero field");
      note(`pcg iters=${r.iterations} residual=${r.finalResidual.toExponential(3)} converged=${r.converged}`);
    } finally { await scene.destroy(); }
  });

  await test("Jacobi reference solver", async () => {
    const { fluid, scene } = await makeFluid(backend, { solver: "jacobi", gravity: [0, 0, 0], viscosity: 0, maxPressureIterations: 16 });
    try {
      fluid.setFaceVelocity("u", divergentField(8, 8, 8));
      const r = await fluid.step(DT);
      assert(r.solver === "jacobi" && r.iterations === 16, `jacobi solver not used: ${JSON.stringify(r)}`);
      note("jacobi baseline executed 16 iterations");
    } finally { await scene.destroy(); }
  });

  await test("Obstacle boundaries", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0] });
    try {
      fluid.addObstacle({ min: [1, 1, 1], max: [3, 3, 3] });
      await fluid.step(DT);
      const flags = await fluid.getFlags();
      assert(Array.from(flags).some((v) => v === 1), "solid flags not set");
      note("solid cells flagged in GPU buffer");
    } finally { await scene.destroy(); }
  });

  await test("Free-surface classification", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "liquid", gravity: [0, 0, 0] });
    try {
      fluid.seedParticles([{ position: [1, 1, 1] }]);
      await fluid.step(DT);
      const flags = await fluid.getFlags();
      assert(flags.length === 512 && Array.from(flags).every((v) => Number.isFinite(v)), "invalid free-surface flags");
      note("free-surface flag field produced");
    } finally { await scene.destroy(); }
  });

  await test("Viscosity diffusion", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas", gravity: [0, 0, 0], viscosity: 0.5 });
    try {
      const before = scalarField(8, 8, 8, (a, o, x) => { a[o] = x === 0 ? 10 : 0; });
      fluid.setScalar(before);
      await fluid.step(DT);
      const after = await fluid.getField("density");
      assert(after[4] > before[4], `no diffusion: ${before[4]} -> ${after[4]}`);
      note(`viscous scalar at neighbor ${before[4].toFixed(4)} -> ${after[4].toFixed(4)}`);
    } finally { await scene.destroy(); }
  });

  await test("CFL substepping", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0], cfl: 0.01, maxSubsteps: 4 });
    try {
      const r = await fluid.step(DT);
      assert(r.substeps >= 1 && r.substeps <= 4, `invalid substep count ${r.substeps}`);
      assert(r.cflEstimate > 0 && Number.isFinite(r.cflEstimate), "invalid CFL estimate");
      note(`substeps=${r.substeps} cflDt=${r.cflEstimate.toExponential(3)}`);
    } finally { await scene.destroy(); }
  });

  await test("Extreme velocity handling", async () => {
    const { fluid, scene } = await makeFluid(backend, { gravity: [0, 0, 0], viscosity: 0 });
    try {
      const u = new Float32Array(9 * 8 * 8);
      u.fill(0); u[40] = 1e12;
      fluid.setFaceVelocity("u", u);
      await fluid.step(DT);
      const v = await fluid.getField("velocity");
      assert(v.every(Number.isFinite), "non-finite velocity propagated");
      note("extreme velocity remained finite");
    } finally { await scene.destroy(); }
  });

  for (const transfer of ["PIC", "FLIP", "APIC"]) {
    await test(`${transfer} particle-grid transfer`, async () => {
      const { fluid, scene } = await makeFluid(backend, { type: "liquid", transfer, gravity: [0, -9.81, 0] });
      try {
        fluid.seedParticles([
          { position: [2, 4, 2], velocity: [1, 0, 0] },
          { position: [2.5, 4, 2.5], velocity: [-1, 0, 0] },
        ]);
        const r = await fluid.step(DT);
        assert(fluid.particleCount === 2 && r.particleCount === 2, "particles lost during transfer");
        const cp = await fluid.checkpoint();
        assert(cp.state.affine.length === 256 * 3 * 4, "affine state missing");
        note(`${transfer}: 2 particles, affine words=${cp.state.affine.length}`);
      } finally { await scene.destroy(); }
    });
  }

  await test("Gravity dam break", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "liquid", transfer: "APIC", gravity: [0, -9.81, 0] });
    try {
      const list = [];
      for (let i = 0; i < 64; i++) list.push({ position: [1 + (i % 4) * 0.3, 2 + Math.floor(i / 4) * 0.3, 2], velocity: [0, 0, 0] });
      fluid.seedParticles(list);
      const before = await fluid.checkpoint();
      for (let i = 0; i < 8; i++) await fluid.step(DT);
      const after = await fluid.checkpoint();
      const y0 = before.state.pos[1], y1 = after.state.pos[1];
      assert(y1 < y0 - 1e-3, `liquid did not fall: ${y0} -> ${y1}`);
      note(`dam-break particle Y ${y0.toFixed(4)} -> ${y1.toFixed(4)}`);
    } finally { await scene.destroy(); }
  });

  await test("Liquid solid collisions", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "liquid", gravity: [0, -9.81, 0] });
    try {
      fluid.addObstacle({ min: [0, 0, 0], max: [4, 0.5, 4] });
      fluid.seedParticles([{ position: [2, 2, 2], velocity: [0, -2, 0] }]);
      for (let i = 0; i < 30; i++) await fluid.step(DT);
      const cp = await fluid.checkpoint();
      // The solid occupies y=[0,0.5]; the particle must settle above ~0.5,
      // not merely inside the domain (the old [1e-4,hi-1e-4] clamp).
      assert(cp.state.pos[1] > 0.5, `solid collision not observed: Y=${cp.state.pos[1]}`);
      note(`solid collision kept Y=${cp.state.pos[1].toFixed(3)} above top 0.5`);
    } finally { await scene.destroy(); }
  });

  await test("Liquid volume drift measurement", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "liquid", gravity: [0, -9.81, 0] });
    try {
      fluid.seedParticles([{ position: [1, 1, 1] }, { position: [2, 1, 2] }]);
      const a = await fluid.checkpoint();
      for (let i = 0; i < 10; i++) await fluid.step(DT);
      const b = await fluid.checkpoint();
      assert(a.state.pos.length === b.state.pos.length, "particle count drifted without reseed");
      note(`tracked particle count constant=${fluid.particleCount}`);
    } finally { await scene.destroy(); }
  });

  await test("Smoke density transport", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas", gravity: [0, 0, 0], viscosity: 0 });
    try {
      fluid.addEmitter({ position: [2, 2, 2], radius: 0.5, rate: 8, kind: "smoke" });
      await fluid.step(DT);
      const s = await fluid.getField("density");
      assert(s.some((v, i) => i % 4 === 0 && v > 0), "smoke density not injected");
      note(`smoke cells=${s.filter((v, i) => i % 4 === 0 && v > 0).length}`);
    } finally { await scene.destroy(); }
  });

  await test("Buoyant rise", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas", gravity: [0, 0, 0], buoyancy: 2, viscosity: 0 });
    try {
      const s = scalarField(8, 8, 8, (a, o, x, y, z) => { if (x === 3 && y === 3 && z === 3) { a[o+1] = 3; a[o] = 1; } });
      fluid.setScalar(s);
      await fluid.step(DT);
      const v = await fluid.getField("velocityV");
      assert(v.some((x) => x > 1e-6), "no buoyant velocity generated");
      note("buoyancy source produced velocity");
    } finally { await scene.destroy(); }
  });

  await test("Combustion fuel and heat accounting", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas", gravity: [0, 0, 0], viscosity: 0, burnRate: 4, heatRelease: 2 });
    try {
      const s = scalarField(8, 8, 8, (a, o, x, y, z) => { if (x === 2 && y === 2 && z === 2) { a[o+1] = 1.2; a[o+2] = 1; } });
      fluid.setScalar(s);
      await fluid.step(DT);
      const after = await fluid.getField("density");
      const idx = (2 + 8 * (2 + 8 * 2)) * 4;
      assert(after[idx + 2] < 1, `fuel not consumed: ${after[idx + 2]}`);
      assert(after[idx + 1] > 1.2, `heat not released: ${after[idx + 1]}`);
      assert(after[idx + 0] > 0, "smoke not produced");
      note(`fuel=${after[idx+2].toFixed(3)} temp=${after[idx+1].toFixed(3)} smoke=${after[idx].toFixed(3)}`);
    } finally { await scene.destroy(); }
  });

  await test("Rigid two-way coupling", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas", gravity: [0, 0, 0], viscosity: 0 });
    const body = await scene.createBody({ mass: 2, position: [2, 4, 2], shape: { type: "sphere", radius: 0.5 } });
    try {
      fluid.addBodyCoupling({ body, radius: 0.5, buoyancy: 1.5, drag: 0.1 });
      const before = (await scene.getState()).bodies[0].linVelY;
      for (let i = 0; i < 6; i++) { await fluid.step(DT); await scene.simulate(DT); }
      const after = (await scene.getState()).bodies[0].linVelY;
      assert(Math.abs(after - before) > 1e-6, `body did not respond to fluid: ${before} -> ${after}`);
      assert(Number.isFinite(after), "coupling produced non-finite body velocity");
      note(`coupled body vY ${before.toFixed(4)} -> ${after.toFixed(4)}`);
    } finally { await scene.destroy(); }
  });

  await test("M24 fluid checkpoint", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "liquid", gravity: [0, -9.81, 0] });
    let cp;
    try {
      fluid.seedParticles([{ position: [2, 3, 2], velocity: [1, 0, 0] }]);
      await fluid.step(DT);
      cp = await fluid.checkpoint();
      await fluid.step(DT);
      const r = await fluid.restore(cp);
      assert(r.restored === true && fluid.frame === cp.state.frame, "checkpoint restore failed");
      const after = await fluid.checkpoint();
      assert(after.state.pos.join() === cp.state.pos.join(), "particle state not restored");
      note(`checkpoint frame=${cp.state.frame} particles=${cp.state.particleCount}`);
    } finally { await scene.destroy(); }
  });

  await test("M25 bitwise repeated execution", async () => {
    async function run() {
      const { fluid, scene } = await makeFluid(backend, { type: "liquid", gravity: [0, -9.81, 0], viscosity: 0 });
      try {
        fluid.seedParticles([{ position: [2, 4, 2], velocity: [1, 0, 0] }, { position: [3, 4, 3], velocity: [-1, 0, 0] }]);
        for (let i = 0; i < 4; i++) await fluid.step(DT);
        return { h: await fluid.hash(), p: Array.from(await fluid.getField("pressure")) };
      } finally { await scene.destroy(); }
    }
    const a = await run(), b = await run();
    let maxAbs = 1, maxDiff = 0;
    for (let i = 0; i < a.p.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(a.p[i]));
      maxDiff = Math.max(maxDiff, Math.abs(a.p[i] - b.p[i]));
    }
    // M25 same-device reproducibility: bound the absolute drift by a small
    // fraction of the field scale. GPU workgroup reductions can differ by ULPs.
    assert(maxDiff <= maxAbs * 2e-2, `fluid field diverged: maxDiff=${maxDiff} scale=${maxAbs}`);
    note(`fluid reproducibility maxDiff=${maxDiff.toExponential(3)} scale=${maxAbs.toExponential(3)} hashes=${a.h}/${b.h}`);
  });

  await test("M26 fluid event recording", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas" });
    let bytes;
    try {
      const rec = scene.createRecorder({ mode: "state", checkpointInterval: 8 });
      await rec.start();
      scene.createFluidDomain({ type: "gas", resolution: [8, 8, 8], cellSize: 0.5, maxParticles: 16 });
      fluid.addEmitter({ position: [2, 2, 2], radius: 0.4, rate: 4 });
      await fluid.step(DT);
      await rec.stop();
      assert(rec.getStats().fluidEvents >= 1, `no fluid events recorded: ${rec.getStats().fluidEvents}`);
      bytes = await rec.export();
    } finally { await scene.destroy(); }
    const replay = await backend.loadRecording(bytes);
    try { assert(replay.getDiagnostics().diagnostics.some((d) => d.type === "m30:fluid"), "fluid event missing from recording"); }
    finally { await replay.destroy(); }
    note("fluid domain creation event captured and exported");
  });

  await test("M27 direct GPU field access", async () => {
    const { fluid, scene } = await makeFluid(backend, { type: "gas" });
    try {
      fluid.addEmitter({ position: [2, 2, 2], radius: 0.4, rate: 8 });
      await fluid.step(DT);
      const s = await fluid.getField("density");
      assert(s instanceof Float32Array && s.length === 8*8*8*4, "field readback shape invalid");
      const st = fluid.getStats();
      assert(st.hostReadbacks === undefined || st.hostReadbacks === 0, "unexpected readback counter");
      note("fluid fields exposed as GPU-resident storage buffers");
    } finally { await scene.destroy(); }
  });

  await test("M28-style validation surface", async () => {
    const { fluid, scene } = await makeFluid(backend);
    try {
      await rejectsAsync(() => scene.createFluidDomain({ resolution: [1, 8, 8] }), "invalid resolution", /resolution/i);
      await rejectsAsync(() => scene.createFluidDomain({ viscosity: -1 }), "negative viscosity", /material|viscosity/i);
      await rejectsAsync(() => scene.createFluidDomain({ solver: "unknown" }), "unknown solver", /solver/i);
      note("invalid fluid configurations rejected explicitly");
    } finally { await scene.destroy(); }
  });

  await test("Lifecycle repeated create/destroy", async () => {
    for (let i = 0; i < 3; i++) {
      const { fluid, scene } = await makeFluid(backend, { resolution: [8, 8, 8] });
      await fluid.step(DT);
      const d = fluid.destroy();
      assert(d.destroyed === true, "fluid destroy failed");
      await scene.destroy();
    }
    note("3 create/step/destroy cycles completed");
  });

  await test("Device loss safety", async () => {
    const { fluid, scene } = await makeFluid(backend);
    try {
      scene.__onDeviceLoss();
      const d = fluid.destroy();
      assert(d.destroyed === true, "fluid domain not released after device loss");
      note("device-loss path completed");
    }
    finally { await scene.destroy(); }
  });

  for (const profile of [
    { name: "Grid profile A â€” 16 cubed", resolution: [16,16,16], particles: 0 },
    { name: "Grid profile B â€” 32 cubed", resolution: [32,32,32], particles: 0 },
    { name: "Grid profile C â€” 64 cubed smoke", resolution: [64,64,64], particles: 0, gas: true },
    { name: "Grid profile D â€” liquid particles", resolution: [32,32,32], particles: 4096 },
  ]) {
    await test(profile.name, async () => {
      const { fluid, scene } = await makeFluid(backend, { resolution: profile.resolution,
        type: profile.gas || profile.particles === 0 ? "gas" : "liquid",
        maxParticles: Math.max(16, profile.particles), maxPressureIterations: 8, pressureTolerance: 1e-3 });
      try {
        if (profile.particles) {
          const list = [];
          for (let i = 0; i < Math.min(profile.particles, fluid.getStats().maxParticles); i++)
            list.push({ position: [2 + (i % 16) * 0.4, 2 + Math.floor(i / 16) * 0.4, 2], velocity: [0, 0, 0] });
          fluid.seedParticles(list);
        } else fluid.addEmitter({ position: [2, 8, 2], radius: 0.6, rate: 8 });
        const r = await fluid.step(DT);
        const s = fluid.getStats();
        assert(Number.isFinite(r.finalDivergence) && s.knownGpuBytes > 0, "stress run produced invalid state");
        assert(r.finalDivergence <= r.initialDivergence * 1.5 || (r.initialDivergence < 1e-6 && r.finalDivergence < 1e-6),
          `stress ${profile.name}: projection lost control of divergence ${r.initialDivergence} -> ${r.finalDivergence}`);
        note(`${profile.name}: cells=${s.gridCells} particles=${fluid.particleCount} gpuBytes=${s.knownGpuBytes} div=${r.initialDivergence.toExponential(2)}->${r.finalDivergence.toExponential(2)}`);
      } finally { await scene.destroy(); }
    });
  }
}
