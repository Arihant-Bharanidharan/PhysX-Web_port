import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m28_backend=1";
import {
  initializeWebGPUDevice,
  createPhysicsScene as createRenderScene,
  createRenderer,
  createRenderInterop,
} from "../../platform/web/m27_render_interop.js?m28_render=1";

// M28 acceptance matrix. Every observation below is produced by a real WebGPU
// device running the production M20/M21/M22/M25/M24/M26/M27 pipelines. The
// harness never mirrors physics on the CPU: it registers WGSL kernels through
// the first-class scene API, drives real frames and checks authoritative GPU
// state (or rendered pixels) for numerically visible effects.

const DT = 1 / 60;
const WG = 64;
const BASE = Object.freeze({
  timestep: DT, contactMode: "spheres", maxBodies: 8, maxContacts: 128,
  maxJoints: 4, solverIterations: 4, particleCapacity: 8,
  maxNeighborsPerParticle: 8, maxParticleConstraints: 32,
  gridDim: [4, 4, 4], cellSize: 0.2, particleDamping: 0.999,
  particleContactDistance: 0.02, maxDeformables: 2, contactOffset: 0.02,
  gravity: [0, 0, 0], physicsMode: "fast", fixedTimeStep: true, seed: 0x1a2b3c4d,
});
const DET = Object.freeze({ ...BASE, physicsMode: "deterministic" });
const RICH = Object.freeze({
  ...BASE, maxBodies: 16, maxContacts: 256, particleCapacity: 16,
  maxDeformables: 4, gravity: [0, 0, 0],
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function rejects(fn, label, pattern) {
  let error;
  try { fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but the call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}
async function rejectsAsync(fn, label, pattern) {
  let error;
  try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but the call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}

// ---- WGSL source / manifest builders ---------------------------------------
function bodyMain(expression, extra = "") {
  return `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let b = m28RigidBodies[i];
  if (b.invMass <= 0.0) { return; }
  ${extra}
  ${expression}
}`;
}
function particleMain(expression) {
  return `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let p = m28Particles[i];
  ${expression}
}`;
}
function vertexMain(expression) {
  return `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let v = m28Vertices[i];
  if (v.invMass <= 0.0) { return; }
  ${expression}
}`;
}

function rigidGravity(id = "gravityModifier", version = 1, magnitude = 20) {
  return {
    id, version, entryPoint: "m28Main", phases: ["force-contributions"],
    resources: [{ name: "rigid-bodies" }, { name: "rigid-forces" }],
    outputs: [{ channel: "rigid.linearForce" }],
    workgroupSize: [WG], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: bodyMain(`m28RigidForces[i] = vec4<f32>(0.0, -${magnitude}.0, 0.0, 0.0);`),
    description: "M20 rigid-body custom gravity modifier",
  };
}
function rigidVortex(id = "vortex") {
  return {
    id, version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
    resources: [{ name: "rigid-bodies" }, { name: "rigid-torques" }],
    outputs: [{ channel: "rigid.angularForce" }],
    workgroupSize: [WG], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: bodyMain(`let rel = vec2<f32>(b.posX, b.posZ);
  let r2 = max(dot(rel, rel), 0.25);
  let swirl = vec2<f32>(-rel.y, rel.x) * (12.0 / r2);
  m28RigidTorques[i] = vec4<f32>(0.0, 0.0, swirl.x + swirl.y, 0.0);`),
    description: "M20 rigid-body vortex / swirl torque",
  };
}
function rigidDamping() {
  return {
    id: "damping", version: 1, entryPoint: "m28Main", phases: ["post-solve"],
    resources: [{ name: "rigid-bodies" }, { name: "rigid-forces" }],
    outputs: [{ channel: "rigid.linearForce" }],
    workgroupSize: [WG], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: bodyMain(`m28RigidForces[i] = vec4<f32>(-b.linVelX * 6.0, -b.linVelY * 6.0, -b.linVelZ * 6.0, 0.0);`),
    description: "M20 rigid damping (post-solve instantaneous delta)",
  };
}
function paramGravity(id = "paramGravity") {
  return {
    id, version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
    resources: [{ name: "rigid-bodies" }, { name: "rigid-forces" }, { name: "user-params" }],
    outputs: [{ channel: "rigid.linearForce" }],
    workgroupSize: [WG], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: bodyMain(`let mag = m28Params[0];
  m28RigidForces[i] = vec4<f32>(0.0, -mag, 0.0, 0.0);`),
    description: "M20 gravity modifier driven by user params",
  };
}
function particleForce(id, expression) {
  return {
    id, version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
    resources: [{ name: "particles" }, { name: "particle-forces" }],
    outputs: [{ channel: "particle.force" }],
    workgroupSize: [WG], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: particleMain(expression),
    description: `M21 particle kernel ${id}`,
  };
}
function femForce(target, expression) {
  return {
    id: "femForce", version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
    resources: [
      { name: "deformable-vertices", target },
      { name: "deformable-forces", target },
    ],
    outputs: [{ channel: `deformable.force.${target}`, target }],
    workgroupSize: [WG], dispatch: "capacity", paramCount: 4, stateBytes: 64,
    source: vertexMain(expression),
    description: "M22 FEM spatial force deforming volume",
  };
}
function diagnosticKernel() {
  return {
    id: "readbackDiag", version: 1, entryPoint: "m28Main", phases: ["post-step"],
    resources: [{ name: "rigid-bodies" }, { name: "user-state", as: "m28Diag" }],
    outputs: [], workgroupSize: [WG], dispatch: "capacity",
    paramCount: 0, stateBytes: 256,
    source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let b = m28RigidBodies[i];
  m28Diag[i] = b.invMass;
}`,
    description: "Read-only post-step diagnostic writing private user state",
  };
}

// ---- scene / state helpers --------------------------------------------------
function makeSceneOpts(overrides = {}) { return { ...BASE, ...overrides }; }
async function makeScene(backend, overrides = {}) {
  return backend.createPhysicsScene({ ...BASE, ...overrides });
}
async function seedRigid(scene, position = [0, 3, 0]) {
  return scene.createBody({ mass: 1, position, shape: { type: "sphere", radius: 0.5 },
    restitution: 0, staticFriction: 0.5, dynamicFriction: 0.5 });
}
async function step(scene, frames = 1) {
  for (let i = 0; i < frames; i++) await scene.simulate(DT);
  return scene.getState();
}
function deformableDesc() {
  const v = (pos, vel) => ({ pos, vel, invMass: 1, flags: 2 });
  return {
    vertices: [v([2, 3, 0], [0, 0, 0]), v([3, 3, 0], [0, 0, 0]),
      v([2, 4, 0], [0, 0, 0]), v([2, 3, 1], [0, 0, 0])],
    tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
    surfaceVertices: [v([2, 3, 0], [0, 0, 0]), v([3, 3, 0], [0, 0, 0]), v([2, 4, 0], [0, 0, 0])],
    surfaceTris: [{ indices: [0, 1, 2] }],
    gravity: [0, 0, 0], damping: 1, contactDistance: 0.02,
  };
}
function canvas() {
  const c = document.createElement("canvas");
  c.width = 320; c.height = 240;
  return c;
}

// ---- the 36 named acceptance scenarios -------------------------------------
export async function runM28ScenarioMatrix(backend, { test, note }) {
  assert(backend.supportsUserPhysicsKernels === true, "backend does not advertise M28 kernel support");

  // 1 — No registered kernels: FAST path remains inert and byte-identical.
  await test("No registered kernels", async () => {
    const scene = await makeScene(backend);
    try {
      assert(scene.getKernelStats().registeredNow === 0, "scene starts with registered kernels");
      assert(scene.listPhysicsKernels().length === 0, "kernel list is not empty");
      for (const p of scene.__m28.phases) {
        assert(scene.__m28.hasActiveKernels(p) === false, `kernel active on ${p} with none registered`);
      }
      const seed = await seedRigid(scene);
      const a = await step(scene, 6);
      const h1 = (await scene.hashState()).totalStateHash;
      const b = await makeScene(backend);
      try {
        await seedRigid(b);
        const s2 = await step(b, 6);
        const h2 = (await b.hashState()).totalStateHash;
        assert(h1 === h2, "empty-kernel FAST path diverged from an identical scene");
        assert(Math.abs(a.bodies[0].posY - s2.bodies[0].posY) < 1e-12, "empty-kernel FAST path body state diverged");
        note(`empty path hash=${h1} bodyY=${a.bodies[0].posY.toFixed(6)} (${seed.id !== undefined})`);
      } finally { await b.destroy(); }
    } finally { await scene.destroy(); }
  });

  // 2 — Valid shader compiles, registers and exposes curated identity.
  await test("Valid shader", async () => {
    const scene = await makeScene(backend);
    try {
      const result = await scene.registerPhysicsKernel(rigidGravity());
      assert(result.digest && result.digest.startsWith("sha1less:"), "missing source digest");
      assert(result.deterministic === true, "valid kernel should classify structurally deterministic");
      assert(result.determinismBasis === "STRUCTURAL_PHASE_READONLY_FIXED_ORDER", "unexpected determinism basis");
      const list = scene.listPhysicsKernels();
      assert(list.length === 1 && list[0].id === "gravityModifier", "kernel not listed");
      const info = scene.inspectPhysicsKernel("gravityModifier");
      assert(info.entryPoint === "m28Main" && info.dispatch === "capacity", "inspection lost identity");
      // Versioned read-only contacts ABI (M28Contact, 10 words / 40 bytes).
      const contactReader = {
        id: "contactReader", version: 1, entryPoint: "m28Main", phases: ["post-step"],
        resources: [{ name: "contacts" }, { name: "user-state", as: "m28Diag" }],
        outputs: [], workgroupSize: [WG], dispatch: "capacity", paramCount: 0, stateBytes: 256,
        source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count || i >= 64u) { return; }
  let c = m28Contacts[i];
  m28Diag[i] = c.separation;
}`,
      };
      const cr = await scene.registerPhysicsKernel(contactReader);
      assert(cr.digest, "contacts ABI kernel failed to register");
      await step(scene, 1);
      note(`registered digest=${result.digest}; contacts ABI digest=${cr.digest}`);
    } finally { await scene.destroy(); }
  });

  // 3 — Invalid WGSL is rejected by real shader compilation.
  await test("Invalid WGSL", async () => {
    const scene = await makeScene(backend);
    try {
      const m = rigidGravity();
      m.source = m.source.replace("fn m28Main", "fn m28Main(");
      await rejectsAsync(() => scene.registerPhysicsKernel(m), "invalid WGSL", /WGSL compilation|compilation/i);
      assert(scene.getKernelStats().registeredNow === 0, "invalid kernel leaked registration");
    } finally { await scene.destroy(); }
  });

  // 4 — Missing entry point fails real pipeline creation.
  await test("Missing entry point", async () => {
    const scene = await makeScene(backend);
    try {
      const m = rigidGravity();
      m.entryPoint = "doesNotExist";
      await rejectsAsync(() => scene.registerPhysicsKernel(m), "missing entry point", /entry point/i);
    } finally { await scene.destroy(); }
  });

  // 5 — A variable that requires an undeclared resource is rejected.
  await test("Wrong bindings", async () => {
    const scene = await makeScene(backend);
    try {
      const m = rigidGravity();
      m.source = bodyMain(`m28ParticleForces[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);`);
      await rejectsAsync(() => scene.registerPhysicsKernel(m), "undeclared binding", /binding|particle-forces/i);
      const g = rigidGravity();
      g.source = `@group(1) @binding(0) var<storage, read_write> illegalBinding: array<f32>;\n${g.source}`;
      await rejectsAsync(() => scene.registerPhysicsKernel(g), "group 1 binding", /group|binding/i);
    } finally { await scene.destroy(); }
  });

  // 6 — Workgroup size beyond the device limit is rejected.
  await test("Invalid workgroup size", async () => {
    const scene = await makeScene(backend);
    try {
      const m = rigidGravity();
      m.workgroupSize = [4096, 1, 1];
      await rejectsAsync(() => scene.registerPhysicsKernel(m), "oversized workgroup", /workgroup|limit/i);
      const z = rigidGravity();
      z.workgroupSize = [0, 1, 1];
      await rejectsAsync(() => scene.registerPhysicsKernel(z), "zero workgroup", /workgroup/i);
    } finally { await scene.destroy(); }
  });

  // 7 — Blocked WGSL features (atomics, barriers, f16, subgroup) are rejected.
  await test("Unsupported feature", async () => {
    const scene = await makeScene(backend);
    try {
      const samples = [
        "var<workgroup> wg: atomic<u32>;",
        "workgroupBarrier();",
        "let x = f16(1.0);",
        "subgroupAdd(1u);",
        "enable f16;",
        "var<workgroup> wg: array<f32, 64>;", // unsynchronised workgroup memory
      ];
      for (const line of samples) {
        const m = rigidGravity();
        m.source = `${line}\n${m.source}`;
        await rejectsAsync(() => scene.registerPhysicsKernel(m), `feature: ${line}`, /unsupported feature|not permitted/i);
      }
    } finally { await scene.destroy(); }
  });

  // 8 — Dispatch beyond configured axis limits is rejected.
  await test("Excessive dispatch", async () => {
    const scene = await makeScene(backend, { m28Limits: { maxDispatchAxis: 4 } });
    try {
      const m = rigidGravity();
      m.dispatch = 64;
      await rejectsAsync(() => scene.registerPhysicsKernel(m), "excessive dispatch", /dispatch|axis|allocation/i);
      const nan = rigidGravity();
      nan.dispatch = NaN;
      await rejectsAsync(() => scene.registerPhysicsKernel(nan), "NaN dispatch", /dispatch/i);
      const negative = rigidGravity();
      negative.dispatch = -4;
      await rejectsAsync(() => scene.registerPhysicsKernel(negative), "negative dispatch", /dispatch/i);
    } finally { await scene.destroy(); }
  });

  // 9 — State/parameter allocation limits reject excessive requests.
  await test("Excessive allocation", async () => {
    const scene = await makeScene(backend, { m28Limits: { maxUserStateBytes: 256, maxParamCount: 8 } });
    try {
      const a = rigidGravity();
      a.stateBytes = 1 << 20;
      await rejectsAsync(() => scene.registerPhysicsKernel(a), "excessive state", /allocation|state/i);
      const b = rigidGravity();
      b.paramCount = 512;
      await rejectsAsync(() => scene.registerPhysicsKernel(b), "excessive params", /allocation|param/i);
      assert(scene.getKernelStats().registeredNow === 0, "failed allocations leaked kernels");
    } finally { await scene.destroy(); }
  });

  // 10 — Rigid gravity modifier produces numerically visible downward motion.
  await test("Rigid gravity modifier", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene);
      const baseline = await step(scene, 8);
      const y0 = baseline.bodies[0].posY;
      const a = await scene.registerPhysicsKernel(rigidGravity());
      assert(a.stateful === true, "stateful kernel not reported as stateful");
      const custom = await step(scene, 8);
      const y1 = custom.bodies[0].posY;
      assert(y0 - y1 > 1e-3, `custom gravity not visible: ${y0} -> ${y1}`);
      note(`rigid gravity: y ${y0.toFixed(5)} -> ${y1.toFixed(5)} (${(y0 - y1).toFixed(5)} m)`);
    } finally { await scene.destroy(); }
  });

  // 11 — Rigid vortex applies a real tangential torque.
  await test("Rigid vortex", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene, [2, 3, 0]);
      await scene.registerPhysicsKernel(rigidVortex());
      const s = await step(scene, 10);
      const b = s.bodies[0];
      const spin = Math.abs(b.angVelZ) + Math.hypot(b.linVelX, b.linVelZ);
      assert(spin > 1e-4, `vortex produced no tangential motion: ${JSON.stringify(b)}`);
      note(`vortex: angVelZ=${b.angVelZ.toExponential(3)} linVelXZ=${Math.hypot(b.linVelX, b.linVelZ).toExponential(3)}`);
    } finally { await scene.destroy(); }
  });

  // 12 — M21 particle attractor pulls particles toward a target.
  await test("Particle attractor", async () => {
    const scene = await makeScene(backend);
    try {
      scene.spawnParticles([
        { position: [-1, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 },
        { position: [1, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 },
      ]);
      const before = await scene.getState();
      await scene.registerPhysicsKernel(particleForce("particleAttractor", `let d = vec3<f32>(0.0, 3.0, 0.0) - vec3<f32>(p.posX, p.posY, p.posZ);
  let len = max(length(d), 0.25);
  m28ParticleForces[i] = vec4<f32>(d / len * 12.0, 0.0);`));
      const after = await step(scene, 12);
      const bx = Math.abs(before.particles[0].pos[0]);
      const ax = Math.abs(after.particles[0].pos[0]);
      assert(ax < bx - 1e-4, `attractor did not converge particle: |x| ${bx} -> ${ax}`);
      note(`particle attractor: |x| ${bx.toFixed(4)} -> ${ax.toFixed(4)}`);
    } finally { await scene.destroy(); }
  });

  // 13 — M21 particle wind applies a constant lateral force.
  await test("Particle wind", async () => {
    const scene = await makeScene(backend);
    try {
      scene.spawnParticles([{ position: [0, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 }]);
      await scene.registerPhysicsKernel(particleForce("particleWind", `m28ParticleForces[i] = vec4<f32>(15.0, 0.0, 0.0, 0.0);`));
      const s = await step(scene, 10);
      assert(s.particles[0].pos[0] > 1e-3, `wind did not push particle: ${s.particles[0].pos[0]}`);
      note(`particle wind: x=${s.particles[0].pos[0].toExponential(3)}`);
    } finally { await scene.destroy(); }
  });

  // 14 — M22 FEM spatial force deforms the real deformable volume.
  await test("FEM custom force", async () => {
    const scene = await makeScene(backend);
    try {
      const def = scene.addDeformable(deformableDesc());
      const before = await scene.getState();
      const m = femForce(def.id, `let push = vec3<f32>(v.posY * 8.0, 0.0, 0.0);
  m28VertexForces[i] = vec4<f32>(push.x, push.y, push.z, 0.0);`);
      await scene.registerPhysicsKernel(m);
      const after = await step(scene, 10);
      const v0 = before.deformables[0].vertices[0].pos[0];
      const v1 = after.deformables[0].vertices[0].pos[0];
      assert(v1 - v0 > 1e-4, `FEM force not visible: ${v0} -> ${v1}`);
      const spread = Math.abs(after.deformables[0].vertices[2].pos[0] - after.deformables[0].vertices[0].pos[0]);
      note(`FEM force: vertexX ${v0.toFixed(5)} -> ${v1.toFixed(5)}, spread=${spread.toFixed(5)} (target=${def.id})`);
    } finally { await scene.destroy(); }
  });

  // 15 — Multiple kernels coexist and both contribute.
  await test("Multiple kernels", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene, [2, 3, 0]);
      await scene.registerPhysicsKernel(rigidGravity());
      await scene.registerPhysicsKernel(rigidVortex());
      assert(scene.getKernelStats().registeredNow === 2, "two kernels not registered");
      const s = await step(scene, 8);
      assert(s.bodies[0].posY < 3 && Math.abs(s.bodies[0].angVelZ) > 1e-6, "both kernels did not contribute");
      note(`two kernels: y=${s.bodies[0].posY.toFixed(4)} spin=${s.bodies[0].angVelZ.toExponential(2)}`);
    } finally { await scene.destroy(); }
  });

  // 16 — Stable ordering: identical deterministic scenes produce identical hashes.
  await test("Stable ordering", async () => {
    async function run() {
      const s = await makeScene(backend, { physicsMode: "deterministic" });
      try {
        await seedRigid(s, [2, 3, 0]);
        await s.registerPhysicsKernel(rigidGravity());
        await s.registerPhysicsKernel(rigidVortex());
        await step(s, 10);
        return (await s.hashState()).totalStateHash;
      } finally { await s.destroy(); }
    }
    const h1 = await run();
    const h2 = await run();
    assert(h1 === h2, `multi-kernel deterministic order unstable: ${h1} vs ${h2}`);
    note(`stable ordering hash=${h1}`);
  });

  // 17 — Dependency cycles are rejected explicitly.
  await test("Dependency cycle", async () => {
    const scene = await makeScene(backend);
    try {
      const a = rigidGravity(); a.id = "cycleA"; a.dependencies = ["cycleB"];
      const b = rigidGravity(); b.id = "cycleB"; b.dependencies = ["cycleA"];
      await scene.registerPhysicsKernel(a);
      await rejectsAsync(() => scene.registerPhysicsKernel(b), "dependency cycle", /cycle|dependency/i);
      assert(scene.getKernelStats().registeredNow === 1, "cycle attempt changed registration set");
    } finally { await scene.destroy(); }
  });

  // 18 — Conflicting writes to the same channel/phase are rejected.
  await test("Conflicting writes", async () => {
    const scene = await makeScene(backend);
    try {
      await scene.registerPhysicsKernel(rigidGravity());
      const second = rigidGravity("secondGravity");
      await rejectsAsync(() => scene.registerPhysicsKernel(second), "conflicting channel", /conflict/i);
      assert(scene.getKernelStats().registeredNow === 1, "conflicting kernel was registered");
    } finally { await scene.destroy(); }
  });

  // 19 — Enable/disable isolates kernel execution without unregistration.
  await test("Enable/disable", async () => {
    const scene = await makeScene(backend);
    try {
      // Two kernels registered while disabled may not both become enabled if
      // they target the same authoritative channel in the same phase.
      await scene.registerPhysicsKernel(rigidGravity("conflictA"), { enable: false });
      await scene.registerPhysicsKernel(rigidGravity("conflictB"), { enable: false });
      scene.enablePhysicsKernel("conflictA");
      let conflictRejected = false;
      try { scene.enablePhysicsKernel("conflictB"); } catch { conflictRejected = true; }
      assert(conflictRejected, "enabling a conflicting kernel was allowed");
      scene.disablePhysicsKernel("conflictA");
      scene.unregisterPhysicsKernel("conflictA");
      scene.unregisterPhysicsKernel("conflictB");

      await seedRigid(scene);
      await scene.registerPhysicsKernel(rigidGravity(), { enable: false });
      assert(scene.__m28.hasActiveKernels("force-contributions") === false, "disabled kernel active");
      const off = await step(scene, 6);
      assert(Math.abs(off.bodies[0].posY - 3) < 1e-6, "disabled kernel changed physics");
      scene.enablePhysicsKernel("gravityModifier");
      assert(scene.__m28.hasActiveKernels("force-contributions") === true, "enabled kernel inactive");
      const on = await step(scene, 6);
      assert(on.bodies[0].posY < 2.99, "enabled kernel had no effect");
      scene.disablePhysicsKernel("gravityModifier");
      const off2 = await step(scene, 6);
      const vBefore = on.bodies[0].linVelY;
      assert(off2.bodies[0].linVelY >= vBefore - 1e-6, "disabled kernel kept changing velocity");
      assert(scene.listPhysicsKernels()[0].enabled === false, "disabled flag not reflected");
    } finally { await scene.destroy(); }
  });

  // 20 — Parameter updates are reflected in authoritative params and physics.
  await test("Parameter update", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene);
      await scene.registerPhysicsKernel(paramGravity());
      await scene.updatePhysicsKernelParams("paramGravity", [10]);
      const p1 = await scene.getKernelParams("paramGravity");
      assert(p1[0] === 10, `params not stored: ${p1[0]}`);
      const s1 = await step(scene, 6);
      const v1 = Math.abs(s1.bodies[0].linVelY);
      await scene.updatePhysicsKernelParams("paramGravity", [40]);
      const p2 = await scene.getKernelParams("paramGravity");
      assert(p2[0] === 40, `params not updated: ${p2[0]}`);
      const s2 = await step(scene, 6);
      const v2 = Math.abs(s2.bodies[0].linVelY);
      assert(v2 > v1 * 2, `param change not visible in physics: ${v1} -> ${v2}`);
      note(`params: |vY| ${v1.toFixed(4)} -> ${v2.toFixed(4)}`);
    } finally { await scene.destroy(); }
  });

  // 21 — Hot reload replaces a kernel with a new version and digest.
  await test("Hot reload", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene);
      const v1 = await scene.registerPhysicsKernel(rigidGravity("hotReload", 1, 10));
      const wrongId = rigidGravity("someOtherId", 9, 10);
      await rejectsAsync(() => scene.replacePhysicsKernel("hotReload", wrongId), "replacement id mismatch", /identity|id/i);
      const before = await step(scene, 6);
      const v2 = await scene.replacePhysicsKernel("hotReload", rigidGravity("hotReload", 2, 40));
      assert(v2.digest !== v1.digest, "replacement digest did not change");
      assert(scene.inspectPhysicsKernel("hotReload").version === 2, "replacement version not applied");
      const after = await step(scene, 6);
      const dBefore = 3 - before.bodies[0].posY;
      const dAfter = before.bodies[0].posY - after.bodies[0].posY;
      assert(dAfter > dBefore * 2, `reload effect not stronger: ${dBefore} -> ${dAfter}`);
      note(`hot reload: ${v1.digest} -> ${v2.digest}`);
    } finally { await scene.destroy(); }
  });

  // 22 — Failed hot reload keeps the previous kernel fully functional.
  await test("Invalid hot reload", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene);
      const v1 = await scene.registerPhysicsKernel(rigidGravity("survivor", 1, 10));
      const bad = rigidGravity("survivor", 2, 10);
      bad.source = bad.source.replace("fn m28Main", "fn m28Main(");
      await rejectsAsync(() => scene.replacePhysicsKernel("survivor", bad), "invalid reload", /WGSL compilation|compilation/i);
      const info = scene.inspectPhysicsKernel("survivor");
      assert(info.version === 1 && info.digest === v1.digest, "old kernel was lost on failed reload");
      assert(info.enabled === true, "old kernel was disabled on failed reload");
      const s = await step(scene, 6);
      assert(s.bodies[0].posY < 3, "surviving kernel stopped working");
    } finally { await scene.destroy(); }
  });

  // 23 — Unregister cleans up and the id can be reused.
  await test("Kernel removal", async () => {
    const scene = await makeScene(backend);
    try {
      await scene.registerPhysicsKernel(rigidGravity());
      const r = scene.unregisterPhysicsKernel("gravityModifier");
      assert(r.removed === true, "unregister did not report removal");
      assert(scene.getKernelStats().registeredNow === 0, "kernel still registered after removal");
      const again = await scene.registerPhysicsKernel(rigidGravity());
      assert(again.id === "gravityModifier", "id could not be reused after removal");
      assert(scene.getKernelStats().unregistered >= 1, "unregister counter did not advance");
    } finally { await scene.destroy(); }
  });

  // 24 — Repeated register/unregister cycles are leak-free and stable.
  await test("Repeated lifecycle", async () => {
    const scene = await makeScene(backend);
    try {
      for (let i = 0; i < 6; i++) {
        await scene.registerPhysicsKernel(rigidGravity("cycle", i + 1));
        assert(scene.getKernelStats().registeredNow === 1, `cycle ${i} registration missing`);
        scene.unregisterPhysicsKernel("cycle");
        assert(scene.getKernelStats().registeredNow === 0, `cycle ${i} left a kernel`);
      }
      const stats = scene.getKernelStats();
      assert(stats.registered >= 6 && stats.unregistered >= 6, "lifecycle counters inconsistent");
      note(`lifecycle: registered=${stats.registered} unregistered=${stats.unregistered}`);
    } finally { await scene.destroy(); }
  });

  // 25 — M24 checkpoint preserves kernel identity/version/digest/config/params/state.
  await test("M24 checkpoint", async () => {
    const source = await makeScene(backend, { physicsMode: "deterministic" });
    let cp;
    try {
      await seedRigid(source);
      await source.registerPhysicsKernel(paramGravity());
      await source.updatePhysicsKernelParams("paramGravity", [18]);
      await source.setKernelState("paramGravity", [7, 9]);
      await step(source, 3);
      cp = await source.createCheckpoint();
    } finally { /* keep source alive until restore succeeds */ }
    const target = await makeScene(backend, { physicsMode: "deterministic" });
    try {
      await target.registerPhysicsKernel(paramGravity());
      // Checkpoint handles are owner-bound; rebind the immutable bytes to the
      // fork scene exactly as M24's fork workflow documents.
      await target.restoreCheckpoint({ ...cp, owner: target, released: false });
      const info = target.inspectPhysicsKernel("paramGravity");
      assert(info.enabled === true && info.version === 1, "checkpoint did not restore enablement/version");
      const p = await target.getKernelParams("paramGravity");
      const st = await target.getKernelState("paramGravity");
      assert(p[0] === 18, `checkpoint params not restored: ${p[0]}`);
      assert(st[0] === 7 && st[1] === 9, `checkpoint state not restored: ${st}`);
      // Incompatible identity must be rejected explicitly, not silently applied.
      const wrong = await makeScene(backend, { physicsMode: "deterministic" });
      try {
        const wrongVersion = paramGravity("paramGravity");
        wrongVersion.version = 2;
        await wrong.registerPhysicsKernel(wrongVersion);
        await rejectsAsync(() => wrong.restoreCheckpoint({ ...cp, owner: wrong, released: false }),
          "incompatible checkpoint", /mismatch|incompatible|identity/i);
      } finally { await wrong.destroy(); }
      note(`checkpoint: params=${p[0]} state=[${st[0]},${st[1]}]`);
    } finally {
      await target.destroy();
      await source.destroy();
    }
  });

  // 26 — M25 deterministic mode rejects non-conforming kernels; no FAST fallback.
  await test("M25 deterministic mode", async () => {
    const scene = await makeScene(backend, { physicsMode: "deterministic" });
    try {
      assert(scene.getDeterminismProfile().mode === "deterministic", "scene is not deterministic");
      let downgradeRejected = false;
      try { scene.__m28.setSimulationMode("fast"); } catch { downgradeRejected = true; }
      assert(downgradeRejected, "kernel engine mode could be downgraded away from the deterministic profile");
      assert(scene.getDeterminismProfile().mode === "deterministic", "profile changed after rejected mode downgrade");
      const fake = paramGravity("lyingFlag");
      fake.deterministic = true;         // claimed flag must NOT be trusted
      fake.determinismPolicy = "fast-only";
      await rejectsAsync(() => scene.registerPhysicsKernel(fake), "claimed-deterministic kernel", /deterministic/i);
      assert(scene.getKernelStats().deterministicRejections > 0, "rejection was not counted");
      const conforming = paramGravity("conforming");
      const ok = await scene.registerPhysicsKernel(conforming);
      assert(ok.deterministic === true, "structural kernel classified non-deterministic");
      assert(scene.__m28.phases.length === 4, "pipeline contract changed");
      for (const reserved of ["solver", "prediction", "collision", "integration"]) {
        const m = paramGravity("reserved"); m.phase = reserved; m.phases = [reserved];
        await rejectsAsync(() => scene.registerPhysicsKernel(m), `reserved phase ${reserved}`, /reserved|phase/i);
      }
      assert(scene.getDeterminismProfile().mode === "deterministic", "silently fell back to FAST");
      note(`deterministic rejections=${scene.getKernelStats().deterministicRejections}`);
    } finally { await scene.destroy(); }
  });

  // 27 — M25 deterministic replay reproduces hashes with a real custom kernel.
  await test("M25 custom replay", async () => {
    const scene = await makeScene(backend, { physicsMode: "deterministic" });
    const manifest = rigidGravity("replayGravity");
    let bytes;
    try {
      await seedRigid(scene);
      // Register before capture so the initial checkpoint carries the M28
      // kernel section (identity/version/digest/enablement/params/state).
      await scene.registerPhysicsKernel(manifest);
      const rec = scene.createRecorder({ mode: "deterministic", checkpointInterval: 1, hashInterval: 1 });
      await rec.start();
      for (let i = 0; i < 6; i++) await scene.simulate(DT);
      await rec.stop();
      bytes = await rec.export();
    } finally { await scene.destroy(); }
    const replay = await backend.loadRecording(bytes, { trustedKernels: [manifest] });
    try {
      assert(replay.scene.getKernelStats().registeredNow === 1, "trusted kernel not pre-registered on replay");
      const verdict = await replay.verifyDeterministic(replay.initialFrame, replay.finalFrame);
      assert(verdict.found === false, `custom kernel replay diverged: ${JSON.stringify(verdict)}`);
      note(`custom replay verified ${verdict.framesVerified} frames`);
    } finally { await replay.destroy(); }
  });

  // 28 — M26 recording captures kernel lifecycle events as diagnostics.
  await test("M26 recording", async () => {
    const scene = await makeScene(backend);
    let bytes;
    try {
      const rec = scene.createRecorder({ mode: "state", checkpointInterval: 2 });
      await rec.start();
      await scene.registerPhysicsKernel(paramGravity("recorded"), { enable: false });
      scene.enablePhysicsKernel("recorded");
      await scene.updatePhysicsKernelParams("recorded", [25]);
      for (let i = 0; i < 5; i++) await scene.simulate(DT);
      await rec.stop();
      const stats = rec.getStats();
      assert(stats.kernelEvents >= 3, `recorder captured too few kernel events: ${stats.kernelEvents}`);
      bytes = await rec.export();
    } finally { await scene.destroy(); }
    const replay = await backend.loadRecording(bytes, { trustedKernels: [paramGravity("recorded")] });
    try {
      const events = replay.getKernelEvents();
      assert(events.length >= 3, `replay extracted too few kernel events: ${events.length}`);
      assert(events.every((e) => !("source" in e) && !("code" in e) && !("wgsl" in e)), "recording carried shader source");
      assert(events.some((e) => e.action === "params"), "param-change event was not captured");
      note(`recorded kernel events=${events.length} actions=${events.map((e) => e.action).join(",")}`);
    } finally { await replay.destroy(); }
  });

  // 29 — M26 import/export applies strict recorded events to trusted kernels.
  await test("M26 import/export", async () => {
    const scene = await makeScene(backend);
    const manifest = paramGravity("imported");
    let bytes;
    try {
      const rec = scene.createRecorder({ mode: "state", checkpointInterval: 4 });
      await rec.start();
      await scene.registerPhysicsKernel(manifest, { enable: false });
      await scene.updatePhysicsKernelParams("imported", [33]);
      scene.enablePhysicsKernel("imported");
      await scene.simulate(DT);
      await rec.stop();
      bytes = await rec.export();
    } finally { await scene.destroy(); }
    const replay = await backend.loadRecording(bytes, { trustedKernels: [manifest] });
    try {
      const applied = replay.applyRecordedEvents();
      assert(applied.applied >= 3, `recorded events not applied: ${applied.applied}`);
      const p = await replay.scene.getKernelParams("imported");
      assert(p[0] === 33, `recorded params not applied on replay: ${p[0]}`);
      assert(replay.scene.listPhysicsKernels()[0].enabled === true, "recorded enablement not applied");
      // Forged source must be rejected even with matching identity.
      const forged = replay.getKernelEvents().map((e) => ({ ...e, wgsl: "fn evil(){}" }));
      let forgedRejected = false;
      try { replay.applyRecordedEvents(forged); } catch { forgedRejected = true; }
      assert(forgedRejected, "strict replay accepted a source-bearing event");
      const nonFinite = replay.getKernelEvents().map((e) => e.action === "params" ? { ...e, params: [NaN, 0, 0, 0] } : e);
      let nonFiniteRejected = false;
      try { replay.applyRecordedEvents(nonFinite); } catch { nonFiniteRejected = true; }
      assert(nonFiniteRejected, "strict replay accepted a non-finite recorded parameter");
      const branch = await replay.branchFrom(replay.initialFrame);
      try { assert(branch.getKernelEvents().length === replay.getKernelEvents().length, "branch lost kernel events"); }
      finally { await branch.destroy(); }
      note(`import/export applied=${applied.applied} params=${p[0]}`);
    } finally { await replay.destroy(); }
  });

  // 30 — M27: custom-changed physics is visible through real rendering, zero-copy.
  await test("M27 render interop", async () => {
    const gpu = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    const scene = await createRenderScene({ device: gpu, ...RICH });
    let renderer, interop;
    try {
      await scene.createBody({ mass: 0, position: [0, -6, 0],
        shape: { type: "plane", normal: [0, 1, 0] } });
      for (let i = 0; i < 3; i++) {
        await scene.createBody({ mass: 1, position: [-2 + i * 2, 3 + i, 0],
          shape: { type: "sphere", radius: 0.55 }, restitution: 0.4 });
      }
      scene.spawnParticles([{ position: [0, 4, 0], velocity: [0.2, -0.1, 0], invMass: 1, radius: 0.12 }]);
      const def = scene.addDeformable(deformableDesc());
      renderer = createRenderer({ device: gpu, canvas: canvas() });
      interop = createRenderInterop({ device: gpu, physics: scene, renderer });
      const before = await renderer.renderScene(interop, { validation: true, flush: true, capturePixels: true });
      assert(before.pixels?.checksum > 0, "baseline pixel capture failed");
      await scene.registerPhysicsKernel(rigidGravity());
      await scene.registerPhysicsKernel(femForce(def.id, `m28VertexForces[i] = vec4<f32>(8.0, 6.0, 0.0, 0.0);`));
      for (let i = 0; i < 8; i++) {
        await scene.step(DT);
        await renderer.renderScene(interop, { validation: true, flush: true });
      }
      const after = await renderer.renderScene(interop, { validation: true, flush: true, capturePixels: true });
      assert(after.pixels.checksum !== before.pixels.checksum || after.pixels.nonClear !== before.pixels.nonClear,
        "custom kernel changes were not visible in rendered pixels");
      const c = interop.proof.counters;
      assert(c.hostReadbacks === 0 && c.simToRenderCopies === 0 && c.stagingCopies === 0,
        `M27 zero-copy invariant broken: ${JSON.stringify(c)}`);
      note(`render pixels ${before.pixels.checksum} -> ${after.pixels.checksum}; readbacks=${c.hostReadbacks} copies=${c.simToRenderCopies}/${c.stagingCopies}`);
    } finally {
      try { interop?.destroy(); } catch { /* best effort */ }
      try { renderer?.destroy(); } catch { /* best effort */ }
      await scene.destroy();
    }
  });

  // 31 — Simulated device loss cleans up kernel resources idempotently.
  await test("Device loss", async () => {
    const scene = await makeScene(backend);
    try {
      await scene.registerPhysicsKernel(rigidGravity());
      assert(scene.getKernelStats().registeredNow === 1, "kernel missing before device-loss simulation");
      scene.__onDeviceLoss();
      assert(scene.listPhysicsKernels().length === 0, "kernel resources survived device loss");
      scene.__onDeviceLoss();  // idempotent
    } finally {
      await scene.destroy();  // must not throw after loss
    }
  });

  // 32 — Scene destroy tears down the kernel engine without leaking.
  await test("Scene destroy", async () => {
    const scene = await makeScene(backend);
    await scene.registerPhysicsKernel(rigidGravity());
    assert(scene.getKernelStats().registeredNow === 1, "kernel missing before destroy");
    await scene.destroy();
    const again = await scene.destroy();
    assert(again.destroyed === true, "double destroy did not report destroyed");
  });

  // 33 — Malformed manifests are rejected at every validation stage.
  await test("Malformed manifest", async () => {
    const scene = await makeScene(backend);
    try {
      await rejectsAsync(() => scene.registerPhysicsKernel(null), "null manifest", /manifest/i);
      await rejectsAsync(() => scene.registerPhysicsKernel([]), "array manifest", /manifest/i);
      const bad1 = rigidGravity(); bad1.id = "9bad";
      await rejectsAsync(() => scene.registerPhysicsKernel(bad1), "bad id", /identifier|id/i);
      const bad2 = rigidGravity(); bad2.version = 0;
      await rejectsAsync(() => scene.registerPhysicsKernel(bad2), "bad version", /version/i);
      const bad3 = rigidGravity(); bad3.source = "";
      await rejectsAsync(() => scene.registerPhysicsKernel(bad3), "empty source", /source/i);
      const bad4 = rigidGravity(); bad4.resources = [{ name: "authoritative-secret" }];
      await rejectsAsync(() => scene.registerPhysicsKernel(bad4), "unknown resource", /resource|permission/i);
      const bad5 = rigidGravity(); bad5.outputs = [{ channel: "rigid-bodies" }];
      await rejectsAsync(() => scene.registerPhysicsKernel(bad5), "authoritative output", /read-only|output|permission/i);
      const bad6 = rigidGravity(); bad6.phase = "post-step"; bad6.phases = ["post-step"];
      await rejectsAsync(() => scene.registerPhysicsKernel(bad6), "post-step output", /read-only|phase|output/i);
      assert(scene.getKernelStats().registeredNow === 0, "malformed manifest leaked a kernel");
    } finally { await scene.destroy(); }
  });

  // 34 — Empty dispatch: guarded kernel runs with zero live bodies safely.
  await test("Empty dispatch", async () => {
    const scene = await makeScene(backend, { maxBodies: 1 });
    try {
      const m = rigidGravity(); m.dispatch = 0;
      const r = await scene.registerPhysicsKernel(m);
      assert(r.digest, "empty-dispatch kernel failed to register");
      await step(scene, 3);
      assert(scene.getKernelStats().dispatches >= 3, "empty dispatch was not executed");
      const s = await scene.getState();
      assert(s.bodies.length === 0, "unexpected bodies in empty scene");
      note(`empty dispatch executed=${scene.getKernelStats().dispatches}`);
    } finally { await scene.destroy(); }
  });

  // 35 — Large valid dispatch dispatches the full capacity without error.
  await test("Large valid dispatch", async () => {
    const scene = await makeScene(backend, { maxBodies: 64 });
    try {
      for (let i = 0; i < 20; i++) await seedRigid(scene, [i * 0.1, 3 + i * 0.1, 0]);
      const m = rigidGravity(); m.dispatch = 4096;
      await scene.registerPhysicsKernel(m);
      const s = await step(scene, 2);
      assert(s.bodies.length === 20 && s.bodies[0].posY < 3, "large dispatch did not move bodies");
      note(`large dispatch bodies=${s.bodies.length} dispatches=${scene.getKernelStats().dispatches}`);
    } finally { await scene.destroy(); }
  });

  // 36 — One scene drives rigid + M21 particle + M22 deformable kernels together.
  await test("Multiple physics subsystems", async () => {
    const scene = await makeScene(backend);
    try {
      await seedRigid(scene);
      scene.spawnParticles([{ position: [0, 3, 0], velocity: [0, 0, 0], invMass: 1, radius: 0.1 }]);
      const def = scene.addDeformable(deformableDesc());
      await scene.registerPhysicsKernel(rigidGravity());
      await scene.registerPhysicsKernel(particleForce("subParticle", `m28ParticleForces[i] = vec4<f32>(12.0, 0.0, 0.0, 0.0);`));
      await scene.registerPhysicsKernel(femForce(def.id, `m28VertexForces[i] = vec4<f32>(0.0, 12.0, 0.0, 0.0);`));
      assert(scene.getKernelStats().registeredNow === 3, "three subsystem kernels not registered");
      const s = await step(scene, 10);
      assert(s.bodies[0].posY < 3, "rigid subsystem unaffected");
      assert(s.particles[0].pos[0] > 1e-4, "particle subsystem unaffected");
      assert(s.deformables[0].vertices[0].pos[1] > 3 + 1e-4, "deformable subsystem unaffected");
      note(`subsystems: bodyY=${s.bodies[0].posY.toFixed(4)} particleX=${s.particles[0].pos[0].toExponential(2)} vertexY=${s.deformables[0].vertices[0].pos[1].toFixed(4)}`);
    } finally { await scene.destroy(); }
  });

  // A1 — bounded execution profiles.
  await test("Bounded WGSL execution profile", async () => {
    const scene = await backend.createPhysicsScene(makeSceneOpts());
    try {
      const good = rigidGravity("boundedOk");
      good.executionProfile = "RESTRICTED_BOUNDED_WGSL";
      good.source = `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  var acc = 0.0;
  for (var k = 0u; k < 4u; k = k + 1u) { acc = acc + 1.0; }
  m28RigidForces[i] = vec4<f32>(0.0, -acc, 0.0, 0.0);
}`;
      const r = await scene.registerPhysicsKernel(good);
      assert(r.digest, "bounded kernel rejected");
      const bad = rigidGravity("boundedBad");
      bad.executionProfile = "RESTRICTED_BOUNDED_WGSL";
      bad.source = `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  var i = 0u;
  while (i < m28Global.count) { i = i + 1u; }
}`;
      await rejectsAsync(() => scene.registerPhysicsKernel(bad), "unbounded while", /bounded execution|while/i);
      const dyn = rigidGravity("boundedDynamic");
      dyn.executionProfile = "RESTRICTED_BOUNDED_WGSL";
      dyn.source = `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  for (var k = 0u; k < m28Global.count; k = k + 1u) { }
}`;
      await rejectsAsync(() => scene.registerPhysicsKernel(dyn), "dynamic loop bound", /static literal bound/i);
      const det = rigidGravity("detProfile");
      det.executionProfile = "DETERMINISTIC_WGSL";
      det.determinismPolicy = "fast-only";
      await rejectsAsync(() => scene.registerPhysicsKernel(det), "deterministic profile with fast-only", /fast-only|deterministic/i);
      note(`bounded profiles: accepted=1 rejected=3`);
    } finally { await scene.destroy(); }
  });
}
