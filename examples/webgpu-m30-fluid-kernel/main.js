// Real-WebGPU acceptance test for user-authored WGSL fluid staged writes.
// Every assertion below observes state read back from production GPU buffers
// after actual compute dispatches. There is no JavaScript physics fallback.
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m30_fluid_kernel=1";

const PASS_MARKER = "FLUID_KERNEL_WGSL_PASS";
const FAIL_MARKER = "FLUID_KERNEL_WGSL_FAIL";

const DT = 1 / 60;
const RESOLUTION = [8, 8, 8];
const [NX, NY, NZ] = RESOLUTION;
const CELLS = NX * NY * NZ;
const PARTICLES = 256;
const SMOKE = 0;
const HEAT = 1;
const FUEL = 2;
const SCALAR_STRIDE = 4;

const output = document.getElementById("output");
output.textContent = "loading...";

function fatal(message) {
  output.textContent = `${FAIL_MARKER}\nFatal: ${message}\n`;
  throw new Error(message);
}
function assert(condition, message) {
  if (!condition) fatal(message);
}
async function rejectsAsync(fn, label, pattern) {
  let error;
  try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, call succeeded`);
  assert(pattern.test(String(error && error.message ? error.message : error)),
    `${label}: unexpected error "${error && error.message ? error.message : error}"`);
}
function maxDelta(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}
function maxAbs(a) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
}
function scalarComponent(field, component) {
  const out = new Float32Array(CELLS);
  for (let c = 0; c < CELLS; c++) out[c] = field[c * SCALAR_STRIDE + component];
  return out;
}

function sceneOptions(overrides = {}) {
  return {
    timestep: DT, contactMode: "spheres", maxBodies: 8, maxContacts: 128,
    maxJoints: 4, solverIterations: 4, particleCapacity: 8,
    maxNeighborsPerParticle: 8, maxParticleConstraints: 32,
    gridDim: [4, 4, 4], cellSize: 0.2, particleDamping: 0.999,
    particleContactDistance: 0.02, maxDeformables: 2, contactOffset: 0.02,
    gravity: [0, 0, 0], physicsMode: "fast", fixedTimeStep: true,
    seed: 0x1a2b3c4d, ...overrides,
  };
}
async function makeScene(overrides = {}) {
  // `particles` is a test-only seed list, not a scene option; P2G only runs
  // when a liquid domain has particles, so particle-force tests must seed some.
  const { particles, ...sceneOverrides } = overrides;
  const scene = await backend.createPhysicsScene(sceneOptions(sceneOverrides));
  const fluid = scene.createFluidDomain({
    solver: "pcg", transfer: "APIC", resolution: RESOLUTION, cellSize: 0.5,
    density: 1000, viscosity: 0, maxParticles: PARTICLES,
    maxPressureIterations: 48, gravity: [0, 0, 0],
  });
  // Zero authoritative state so every observed change is attributable to the
  // kernel's staged contribution rather than an emitter or initial condition.
  fluid.setScalar(new Float32Array(CELLS * SCALAR_STRIDE));
  fluid.setFaceVelocity("u", new Float32Array((NX + 1) * NY * NZ));
  fluid.setFaceVelocity("v", new Float32Array(NX * (NY + 1) * NZ));
  fluid.setFaceVelocity("w", new Float32Array(NX * NY * (NZ + 1)));
  if (Array.isArray(particles) && particles.length) fluid.seedParticles(particles);
  return { scene, fluid };
}
const LIQUID_SEEDS = [
  { position: [2, 2, 2], velocity: [0, 0, 0] },
  { position: [3, 3, 3], velocity: [0, 0, 0] },
  { position: [4, 4, 4], velocity: [0, 0, 0] },
];

// M28 owns the private staging buffers; the manifest names the logical channel
// and M28 resolves it to the curated resource plus its read-only ABI views.
const GUARD = `  let i = gid.x;
  if (i >= m28Global.count) { return; }`;
function writeManifest(id, channel, resource, alias, body) {
  return {
    id, version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
    resources: [{ name: resource, as: alias }, { name: "user-params", as: "m28Params" }],
    outputs: [{ channel }],
    workgroupSize: [64], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
${GUARD}
  ${body}
}`,
    description: `user WGSL writes ${channel} into a kernel-private GPU buffer`,
  };
}
function forceManifest() {
  return writeManifest("fluidForceWrite", "fluid.force", "fluid-force", "m28FluidForce",
    "m28FluidForce[i] = vec4<f32>(9.0, 0.0, 0.0, 0.0);");
}
function particleForceManifest() {
  return writeManifest("fluidParticleForceWrite", "fluid.particleForce",
    "fluid-particle-force", "m28FluidParticleForce",
    "m28FluidParticleForce[i] = vec4<f32>(7.0, 0.0, 0.0, 0.0);");
}
function heatManifest(nonFinite = false) {
  // A literal bitcast to f32 is constant-folded to a NaN literal, which Tint
  // rejects at shader-compile time. Derive the non-finite value at runtime from
  // the bound user-params uniform so the kernel compiles and the GPU finite
  // validator is the component that actually drops the contribution.
  const value = nonFinite
    ? "bitcast<f32>(0x7f800000u | bitcast<u32>(m28Params[0]))"
    : "0.35";
  return writeManifest("fluidHeatWrite", "fluid.heatSource", "fluid-heat-source",
    "m28FluidHeatSource", `m28FluidHeatSource[i] = vec4<f32>(0.0, ${value}, 0.0, 0.0);`);
}
function smokeManifest() {
  return writeManifest("fluidSmokeWrite", "fluid.smokeSource", "fluid-smoke-source",
    "m28FluidSmokeSource", "m28FluidSmokeSource[i] = vec4<f32>(0.42, 0.0, 0.0, 0.0);");
}
function fuelManifest() {
  return writeManifest("fluidFuelWrite", "fluid.fuelSource", "fluid-fuel-source",
    "m28FluidFuelSource", "m28FluidFuelSource[i] = vec4<f32>(0.0, 0.0, 0.37, 0.0);");
}
function viscosityManifest(channel = "fluid.viscosity") {
  const resource = channel === "fluid.materialProperty" ? "fluid-viscosity" : "fluid-viscosity";
  return writeManifest("fluidViscosityWrite", channel, resource, "m28FluidViscosity",
    "m28FluidViscosity[i] = vec4<f32>(3.0, 0.0, 0.0, 0.0);");
}
function unauthorizedManifest() {
  return {
    id: "badFluidPressureWrite", version: 1, entryPoint: "m28Main",
    phases: ["force-contributions"],
    resources: [{ name: "fluid-pressure", as: "m28FluidPressure" },
      { name: "user-params", as: "m28Params" }],
    outputs: [{ channel: "fluid.pressure" }],
    workgroupSize: [64], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
${GUARD}
  m28FluidPressure[i] = vec4<f32>(1.0);
}`,
    description: "attempt to write an authoritative fluid field",
  };
}
function diagnosticManifest() {
  return {
    id: "fluidDiagnostic", version: 1, entryPoint: "m28Main", phases: ["post-step"],
    resources: [{ name: "fluid-velocity", as: "m28FluidVelocity" },
      { name: "user-state", as: "m28Diag" }],
    outputs: [], workgroupSize: [64], dispatch: "capacity",
    paramCount: 4, stateBytes: 4096,
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
${GUARD}
  m28Diag[i] = m28FluidVelocity[i];
}`,
    description: "determinism-compatible read-only fluid diagnostic",
  };
}

async function contrast(manifest, steps, observe, overrides = {}) {
  const enabled = await makeScene(overrides);
  const control = await makeScene(overrides);
  try {
    await enabled.scene.registerPhysicsKernel(manifest);
    enabled.scene.enablePhysicsKernel(manifest.id);
    for (let i = 0; i < steps; i++) {
      await enabled.scene.simulate(DT);
      await control.scene.simulate(DT);
    }
    return {
      enabled: await observe(enabled.fluid),
      control: await observe(control.fluid),
      stats: enabled.fluid.getStats().kernel,
    };
  } finally {
    await enabled.scene.destroy();
    await control.scene.destroy();
  }
}

const backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
assert(backend && backend.supportsUserPhysicsKernels === true, "backend lacks M28 kernel support");
assert(backend.supportsNavierStokesFluids === true, "backend lacks M30 fluid support");

const lines = [];
const record = (tag, detail) => lines.push(`${tag} ${detail}`);

// 1 — volume force reaches velocity before projection.
{
  const r = await contrast(forceManifest(), 1, async (f) => f.getField("velocityU"));
  const delta = maxDelta(r.enabled, r.control);
  record("FORCE", `deltaU=${delta.toFixed(6)} applied=${r.stats.applied}`);
  assert(r.stats.applied > 0, "fluid.force staging was not applied");
  assert(delta > 1e-4, "fluid.force did not physically change GPU velocity");
  assert(maxAbs(r.control) < 1e-6, "control velocity changed without a kernel");
}

// 2 — particle force reaches particle velocity before P2G.
{
  const r = await contrast(particleForceManifest(), 1,
    async (f) => f.getField("velocityU"), { particles: LIQUID_SEEDS });
  const delta = maxDelta(r.enabled, r.control);
  record("PARTICLE_FORCE", `deltaU=${delta.toFixed(6)} applied=${r.stats.applied}`);
  assert(r.stats.applied > 0, "fluid.particleForce staging was not applied");
  assert(delta > 1e-4, `fluid.particleForce did not change grid velocity via P2G (delta=${delta.toFixed(8)}, applied=${r.stats.applied}, maxEnabled=${maxAbs(r.enabled).toFixed(8)}, maxControl=${maxAbs(r.control).toFixed(8)})`);
}

// 3 — each scalar source lands in its own component of the staged scalar field.
{
  const cases = [
    ["HEAT", heatManifest(), HEAT],
    ["SMOKE", smokeManifest(), SMOKE],
    ["FUEL", fuelManifest(), FUEL],
  ];
  for (const [tag, manifest, component] of cases) {
    const r = await contrast(manifest, 1,
      async (f) => scalarComponent(await f.getField("density"), component));
    const delta = maxDelta(r.enabled, r.control);
    record(tag, `delta=${delta.toFixed(6)} applied=${r.stats.applied}`);
    assert(r.stats.applied > 0, `${manifest.id} staging was not applied`);
    assert(delta > 1e-4, `${manifest.id} did not change its scalar component`);
  }
}

// 4 — heat written by the kernel produces buoyancy on a subsequent step.
{
  const r = await contrast(heatManifest(), 2, async (f) => f.getField("velocityV"));
  const delta = maxDelta(r.enabled, r.control);
  record("BUOYANCY", `deltaV=${delta.toFixed(6)}`);
  assert(delta > 1e-5, "kernel heat did not produce buoyant velocity");
}

// 5 — kinematic viscosity diffuses a sheared velocity field.
{
  const observe = async (f) => f.getField("velocityU");
  const enabled = await makeScene();
  const control = await makeScene();
  try {
    // Identical shear on both faces: u varies with y, zero elsewhere.
    const shear = new Float32Array((NX + 1) * NY * NZ);
    for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x <= NX; x++)
      shear[x + (NX + 1) * (y + NY * z)] = Math.sin(y * Math.PI / NY);
    for (const s of [enabled, control]) {
      s.fluid.setFaceVelocity("u", shear);
      s.fluid.setScalar(new Float32Array(CELLS * SCALAR_STRIDE));
    }
    await enabled.scene.registerPhysicsKernel(viscosityManifest());
    enabled.scene.enablePhysicsKernel("fluidViscosityWrite");
    await enabled.scene.simulate(DT);
    await control.scene.simulate(DT);
    const a = await observe(enabled.fluid);
    const b = await observe(control.fluid);
    const delta = maxDelta(a, b);
    record("VISCOSITY", `deltaU=${delta.toFixed(6)} applied=${enabled.fluid.getStats().kernel.applied}`);
    assert(enabled.fluid.getStats().kernel.applied > 0, "viscosity staging was not applied");
    assert(delta > 1e-5, "fluid.viscosity did not diffuse the velocity field");
  } finally {
    await enabled.scene.destroy();
    await control.scene.destroy();
  }
}

// 5b — fluid.materialProperty canonicalizes to fluid.viscosity for the single-writer rule.
{
  const s = await makeScene();
  try {
    const visc = viscosityManifest("fluid.viscosity");
    visc.id = "viscosityWriter";
    const alias = viscosityManifest("fluid.materialProperty");
    alias.id = "materialPropertyWriter";
    await s.scene.registerPhysicsKernel(visc, { enable: false });
    await s.scene.registerPhysicsKernel(alias, { enable: false });
    s.scene.enablePhysicsKernel("viscosityWriter");
    let conflictRejected = false;
    try { s.scene.enablePhysicsKernel("materialPropertyWriter"); } catch { conflictRejected = true; }
    record("ALIAS", `materialPropertyConflictRejected=${conflictRejected}`);
    assert(conflictRejected, "fluid.materialProperty did not conflict with fluid.viscosity");
  } finally { await s.scene.destroy(); }
}

// 6 — authoritative channels and unsupported phases are rejected at registration.
{
  const s = await makeScene();
  try {
    await rejectsAsync(() => s.scene.registerPhysicsKernel(unauthorizedManifest()),
      "authoritative fluid write", /unknown output channel 'fluid\.pressure'/);
    const badPhase = writeManifest("badPhase", "fluid.force", "fluid-force",
      "m28FluidForce", "m28FluidForce[i] = vec4<f32>(1.0);");
    badPhase.phases = ["post-step"];
    await rejectsAsync(() => s.scene.registerPhysicsKernel(badPhase),
      "fluid write in post-step", /fluid output channels are only valid|phase/i);
  } finally { await s.scene.destroy(); }
}

// 7 — fluid-writing kernels are classified non-deterministic.
{
  const s = await makeScene({ physicsMode: "deterministic", seed: 0x5eed1234 });
  try {
    await rejectsAsync(() => s.scene.registerPhysicsKernel(forceManifest()),
      "fluid write in deterministic mode", /not deterministic-compatible/i);
  } finally { await s.scene.destroy(); }
}

// 8 — generation guard drops stale staged writes; reset/restore bump generation.
{
  const s = await makeScene();
  try {
    const gen0 = s.fluid.getStats().kernel.generation;
    const stale = s.fluid.kernelResources().acceptKernelBuffer("fluid.force", {}, 1, gen0 - 1);
    assert(stale && stale.accepted === false, "stale generation buffer was accepted");
    const afterStale = s.fluid.getStats().kernel;
    record("GENERATION", `staleDrops=${afterStale.staleDrops} gen0=${gen0}`);
    assert(afterStale.staleDrops > 0, "stale generation drop was not counted");
    await s.scene.registerPhysicsKernel(forceManifest());
    s.scene.enablePhysicsKernel("fluidForceWrite");
    await s.scene.simulate(DT);
    const gen1 = s.fluid.getStats().kernel.generation;
    // `applied` is cumulative across the domain, so compare a delta. Disable
    // before reset so no fresh contribution can be staged against the new
    // generation: any application after reset would be a resurrected write.
    const appliedBeforeReset = s.fluid.getStats().kernel.applied;
    s.scene.disablePhysicsKernel("fluidForceWrite");
    s.fluid.reset();
    const gen2 = s.fluid.getStats().kernel.generation;
    assert(gen2 > gen1, "reset did not bump kernel generation");
    await s.scene.simulate(DT);
    const afterReset = s.fluid.getStats().kernel;
    assert(afterReset.applied === appliedBeforeReset, "staged write survived reset");
    const checkpoint = await s.fluid.checkpoint();
    await s.fluid.restore(checkpoint);
    const gen3 = s.fluid.getStats().kernel.generation;
    assert(gen3 > gen2, "restore did not bump kernel generation");
    record("LIFECYCLE", `gen=${gen1}->${gen2}->${gen3} appliedAfterReset=${afterReset.applied - appliedBeforeReset}`);
  } finally { await s.scene.destroy(); }
}

// 9 — a non-finite staged value is rejected by GPU readback before application.
{
  const enabled = await makeScene();
  const control = await makeScene();
  try {
    const seeded = new Float32Array(CELLS * SCALAR_STRIDE);
    seeded[1 * SCALAR_STRIDE + HEAT] = 2;
    for (const s of [enabled, control]) s.fluid.setScalar(seeded);
    const before = enabled.fluid.getStats().kernel;
    await enabled.scene.registerPhysicsKernel(heatManifest(true));
    enabled.scene.enablePhysicsKernel("fluidHeatWrite");
    await enabled.scene.simulate(DT);
    await control.scene.simulate(DT);
    const after = enabled.fluid.getStats().kernel;
    record("NON_FINITE", `drops=${after.nonFiniteDrops - before.nonFiniteDrops} applied=${after.applied}`);
    assert(after.nonFiniteDrops > before.nonFiniteDrops, "non-finite staged value was not dropped");
    assert(after.applied === before.applied, "non-finite staged value was applied");
    const a = scalarComponent(await enabled.fluid.getField("density"), HEAT);
    const b = scalarComponent(await control.fluid.getField("density"), HEAT);
    assert(maxDelta(a, b) < 1e-6, "non-finite staged value changed authoritative state");
  } finally {
    await enabled.scene.destroy();
    await control.scene.destroy();
  }
}

// 10 — deterministic replay stays byte-identical with a read-only fluid kernel.
{
  async function replay() {
    const s = await makeScene({ physicsMode: "deterministic", seed: 0x5eed1234 });
    try {
      await s.scene.registerPhysicsKernel(diagnosticManifest());
      s.scene.enablePhysicsKernel("fluidDiagnostic");
      await s.scene.simulate(DT);
      return {
        u: await s.fluid.getField("velocityU"),
        scalar: await s.fluid.getField("density"),
      };
    } finally { await s.scene.destroy(); }
  }
  const a = await replay();
  const b = await replay();
  const du = maxDelta(a.u, b.u);
  const ds = maxDelta(a.scalar, b.scalar);
  record("DETERMINISTIC", `deltaU=${du.toFixed(6)} deltaScalar=${ds.toFixed(6)}`);
  assert(du === 0 && ds === 0, "deterministic fluid replay diverged");
}

output.textContent = `${PASS_MARKER}\n${lines.join("\n")}\n`;
