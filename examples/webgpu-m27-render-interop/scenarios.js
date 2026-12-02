import {
  initializeWebGPUDevice,
  getDeviceOwnership,
  createPhysicsScene,
  createRenderer,
  createRenderInterop,
  M27_FORMAT,
  M27_NORMALS_STRATEGY,
  M27_WGSL_SOURCES,
} from "../../platform/web/m27_render_interop.js?m27_scenarios=1";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m27_backend_probe=1";

// M27 acceptance matrix. Every observation below comes from a real WebGPU
// device: production physics buffers are bound directly as read-only WGSL
// storage on the SAME GPUDevice. The harness only builds descriptors, drives
// frames and checks counters/identities; it never mirrors physics on the CPU,
// never reads simulation state back on the forward path, and never performs a
// per-vertex sim->render copy.

const DT = 1 / 60;
const BASE = Object.freeze({
  timestep: DT, contactMode: "spheres", maxBodies: 32, maxContacts: 512,
  maxJoints: 16, solverIterations: 6, particleCapacity: 0, maxDeformables: 0,
  physicsMode: "deterministic", fixedTimeStep: true, seed: 0x1a2b3c4d,
});
const RICH = Object.freeze({
  ...BASE, gravity: [0, -6, 0],
  particleCapacity: 16, maxNeighborsPerParticle: 16, maxParticleConstraints: 64,
  gridDim: [8, 8, 8], cellSize: 0.1, particleDamping: 0.99, particleContactDistance: 0.02,
  maxDeformables: 4, contactOffset: 0.02,
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function rejects(fn, label, pattern) {
  let error;
  try { fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}
async function rejectsAsync(fn, label, pattern) {
  let error;
  try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}

function deformable(center = [2, 3, 0]) {
  const [x, y, z] = center;
  const vertex = (pos, vel) => ({ pos, vel, invMass: 1, flags: 2 });
  return {
    vertices: [
      vertex([x, y, z], [0, -1, 0]),
      vertex([x + 1, y, z], [0, 0, 0]),
      vertex([x, y + 1, z], [1, 0, 0]),
      vertex([x, y, z + 1], [0, 0, 1]),
    ],
    tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1], restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
    surfaceVertices: [
      vertex([x, y, z], [0, -1, 0]),
      vertex([x + 1, y, z], [0, 0, 0]),
      vertex([x, y + 1, z], [1, 0, 0]),
    ],
    surfaceTris: [{ indices: [0, 1, 2] }],
    collisionPlanes: [{ normal: [0, 1, 0], planeOffset: y - 0.5, restitution: 0.1, friction: 0.5 }],
    collisionSpheres: [{ center: [x + 0.5, y + 0.5, z], radius: 0.4, restitution: 0.2, friction: 0.5 }],
    collisionBoxes: [{ center: [x + 0.5, y + 0.5, z], half: [0.3, 0.3, 0.3], rot: [0, 0, 0, 1], restitution: 0.1, friction: 0.5 }],
    gravity: [0, 0, 0], damping: 0.99, contactDistance: 0.02,
  };
}

async function seedPhysics(physics) {
  const bodies = [];
  bodies.push(await physics.createBody({ mass: 0, position: [0, -6, 0],
    shape: { type: "plane", normal: [0, 1, 0] }, restitution: 0.2, staticFriction: 0.7, dynamicFriction: 0.6 }));
  bodies.push(await physics.createBody({ mass: 1, position: [-1.5, 2, 0],
    shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 }));
  bodies.push(await physics.createBody({ mass: 1, position: [0, 3, 0],
    shape: { type: "sphere", radius: 0.6 }, restitution: 0.4, staticFriction: 0.5, dynamicFriction: 0.4 }));
  physics.createJoint({ bodyA: bodies[1], bodyB: bodies[2], localA: [0, 0, 0], localB: [0, 0, 0], restLength: 2.2, beta: 0.2 });
  const particles = physics.spawnParticles([
    { position: [-0.5, 4, 0], velocity: [0.4, -0.2, 0], invMass: 1, radius: 0.12 },
    { position: [0.5, 4.5, 0], velocity: [-0.4, -0.2, 0], invMass: 1, radius: 0.12 },
  ]);
  const def = physics.addDeformable(deformable());
  return { bodies, particles, def };
}

function makeCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  return canvas;
}

async function makeFixture(device, gpuTelemetry = false) {
  const canvas = makeCanvas();
  const physics = await createPhysicsScene({ device, ...RICH });
  const seeded = await seedPhysics(physics);
  const renderer = createRenderer({ device, canvas, gpuTelemetry });
  const interop = createRenderInterop({ device, physics, renderer });
  return { canvas, physics, renderer, interop, seeded };
}

async function disposeFixture(fixture) {
  if (!fixture) return;
  try { fixture.interop.destroy(); } catch { /* best effort */ }
  try { fixture.renderer.destroy(); } catch { /* best effort */ }
  try { await fixture.physics.destroy(); } catch { /* best effort */ }
}

export async function runM27ScenarioMatrix(backend, { test, note }) {
  assert(M27_FORMAT.api === "m27-zero-copy-render-interop", `unexpected M27 format api: ${M27_FORMAT.api}`);

  let device = null;
  let shared = null;
  const scratch = [];

  // 1 — Device registration is exact and idempotent.
  await test("initializeWebGPUDevice registers the exact GPUDevice and is idempotent", async () => {
    device = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    assert(device && typeof device.createBuffer === "function", "no real GPUDevice returned");
    assert(typeof device.queue?.submit === "function", "GPUDevice.queue is unusable");
    const ownership = getDeviceOwnership(device);
    assert(ownership && Number.isInteger(ownership.token), "device was not registered");
    const again = await initializeWebGPUDevice({ device });
    assert(again === device, "initializeWebGPUDevice({device}) returned a different object");
    assert(getDeviceOwnership(device).token === ownership.token, "registration token changed");
    note(`device token=${ownership.token} vendor=${ownership.backendDeviceInfo?.vendor} arch=${ownership.backendDeviceInfo?.architecture}`);
  });

  // 2 — Ownership fails closed for forged and for real-but-unregistered devices.
  await test("foreign devices are rejected for scene, renderer and interop creation", async () => {
    const forged = { queue: {}, createBuffer() {}, pushErrorScope() {} };
    await rejectsAsync(() => initializeWebGPUDevice({ device: forged }), "forged device", /not owned by M27|GPUDevice/i);
    await rejectsAsync(() => createPhysicsScene({ device: forged }), "forged scene", /not owned by M27|GPUDevice/i);
    await rejectsAsync(() => createRenderer({ device: forged, canvas: makeCanvas() }), "forged renderer", /not owned by M27|GPUDevice/i);
    await rejectsAsync(() => createRenderInterop({ device: forged, physics: {}, renderer: {} }), "forged interop", /not owned by M27|GPUDevice/i);

    const otherBackend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    try {
      const otherDevice = otherBackend.gpuDevice;
      assert(otherDevice && otherDevice !== device, "second backend returned the identical GPUDevice object");
      await rejectsAsync(() => createPhysicsScene({ device: otherDevice }), "unregistered real device", /not owned by M27|initializeWebGPUDevice/i);
      await rejectsAsync(() => createRenderer({ device: otherDevice, canvas: makeCanvas() }), "unregistered real renderer", /not owned by M27|initializeWebGPUDevice/i);
    } finally {
      await otherBackend.destroy();
    }
    note("forged + real unregistered GPUDevice objects both rejected");
  });

  // 3 — The backend genuinely advertises the feature and exposes raw buffers.
  await test("production resource descriptors expose exact GPUBuffers and strides", async () => {
    shared = await makeFixture(device, true);
    const res = shared.physics.getRenderInteropResources();
    assert(res.device === device, "resources belong to a different device");
    assert(res.sceneGeneration === shared.physics.sceneGeneration, "resource generation mismatch");
    assert(res.rigid.buffer instanceof GPUBuffer, "rigid buffer is not a GPUBuffer");
    assert(res.rigid.strideBytes === 88 && res.rigid.positionWordOffset === 0, "unexpected rigid layout");
    assert(res.particles && res.particles.buffer instanceof GPUBuffer, "particle state buffer missing");
    assert(res.particles.strideBytes === 48 && res.particles.params.buffer instanceof GPUBuffer, "particle params buffer missing");
    assert(res.particles.params.strideBytes === 32, "unexpected particle params stride");
    assert(res.deformables.length === 1, `expected 1 deformable, got ${res.deformables.length}`);
    const d = res.deformables[0];
    for (const key of ["volumeVertices", "surfaceVertices", "tetIndices", "surfaceTriIndices"]) {
      assert(d[key].buffer instanceof GPUBuffer, `${key} buffer missing`);
    }
    for (const key of ["planes", "spheres", "boxes"]) {
      assert(d.collision[key].buffer instanceof GPUBuffer, `collision.${key} buffer missing`);
    }
    assert(d.volumeVertices.strideBytes === 36 && d.surfaceVertices.strideBytes === 36, "unexpected vertex strides");
    assert(d.surfaceTriIndices.elementCount > 0, "no surface topology produced");
    note(`rigid=${res.rigid.elementCount} particles=${res.particles.elementCount} volume=${d.volumeVertices.elementCount} surface=${d.surfaceVertices.elementCount} tris=${d.surfaceTriIndices.elementCount}`);
  });

  // 4 — Scene wrapper forwards real methods and adds step(dt) without a CPU mirror.
  await test("createPhysicsScene is device-owned and step(dt) forwards to real simulate()", async () => {
    const s = shared.physics;
    assert(s.gpuDevice === device, "scene exposes a different GPUDevice");
    assert(s.__m27Device === device, "scene ownership marker missing");
    assert(s.__m27RealScene && s.__m27RealScene !== s, "scene is not a thin wrapper");
    assert(typeof s.simulate === "function" && typeof s.step === "function", "scene methods missing");
    const before = s.frame;
    await s.step(DT);
    assert(s.frame === before + 1, `step did not advance frame: ${before} -> ${s.frame}`);
    await rejectsAsync(() => s.step(1 / 30), "variable timestep", /timestep is fixed/i);
    note(`frame advanced ${before} -> ${s.frame} through the real GPU scene`);
  });

  // 5 — Renderer is on the same device; only static renderer-owned uniforms are written.
  await test("renderer binds the same device and writes only static uniforms", async () => {
    const r = shared.renderer;
    assert(r.device === device, "renderer device differs from physics device");
    assert(r.context && r.format, "canvas context not configured");
    const writesBefore = r.counters.queueWriteBytes;
    const frame = await r.renderScene(shared.interop, { validation: true, flush: true, gpuTelemetry: true });
    const writesAfter = r.counters.queueWriteBytes;
    assert(writesAfter === writesBefore, `per-frame uniform writes detected: ${writesBefore} -> ${writesAfter}`);
    assert(writesAfter <= 512, `renderer static uploads implausibly large: ${writesAfter} B`);
    const telemetry = frame.telemetry;
    assert(telemetry.operation === "m27.render", "render telemetry operation label missing");
    assert(Number.isFinite(telemetry.gpuCompletionLatencyMs) && telemetry.gpuCompletionLatencyMs >= 0,
      `GPU completion latency missing: ${JSON.stringify(telemetry)}`);
    assert(telemetry.gpuOwnedBufferBytes > 0 && telemetry.gpuBufferCount > 0, "renderer GPU allocations were not measured");
    assert(telemetry.gpuUploadBytes >= 16 && telemetry.gpuReadbackBytes >= 16, "renderer transfer counters missing");
    if (device.features?.has?.("timestamp-query")) {
      assert(telemetry.gpuTimingSupported && Number.isFinite(telemetry.gpuExecutionMs) && telemetry.gpuExecutionMs >= 0,
        `timestamp-query supported but render GPU time is missing: ${JSON.stringify(telemetry)}`);
    } else {
      assert(!telemetry.gpuTimingSupported && telemetry.reason, "unsupported timestamp-query did not return a reason");
    }
    const latestTelemetry = r.getGpuTelemetry();
    assert(latestTelemetry.operation === telemetry.operation &&
      latestTelemetry.gpuExecutionMs === telemetry.gpuExecutionMs &&
      latestTelemetry.gpuCompletionLatencyMs === telemetry.gpuCompletionLatencyMs &&
      latestTelemetry.gpuOwnedBufferBytes === telemetry.gpuOwnedBufferBytes,
    "render telemetry snapshot differs from frame result");
    note(`staticUniformBytes=${writesAfter} gpuExecutionMs=${telemetry.gpuExecutionMs} completionMs=${telemetry.gpuCompletionLatencyMs} rendererBufferBytes=${telemetry.gpuOwnedBufferBytes}`);
  });

  await test("unified PhysX RAW renderInterop route reports GPU-completed render telemetry", async () => {
    const { PhysX } = await import("../../packages/physx-web/dist/index.js");
    const api = PhysX.raw.renderInterop;
    const sdkDevice = await api.initializeWebGPUDevice({ powerPreference: "high-performance" });
    const sdkPhysics = await api.createPhysicsScene({ device: sdkDevice, ...BASE });
    const sdkRenderer = await api.createRenderer({ device: sdkDevice, canvas: makeCanvas(), gpuTelemetry: true });
    const sdkInterop = await api.createRenderInterop({ device: sdkDevice, physics: sdkPhysics, renderer: sdkRenderer });
    try {
      await sdkPhysics.createBody({ mass: 1, position: [0, 1, 0], shape: { type: "sphere", radius: 0.5 } });
      await sdkPhysics.step(DT);
      const result = await sdkRenderer.renderScene(sdkInterop, { validation: true, flush: true, gpuTelemetry: true });
      const telemetry = result.telemetry;
      assert(telemetry.gpuCompletionLatencyMs >= 0, `completion latency missing: ${JSON.stringify(telemetry)}`);
      assert(telemetry.gpuOwnedBufferBytes > 0 && telemetry.gpuBufferCount > 0, "public facade did not report its owned GPU buffers");
      assert(telemetry.gpuReadbackBytes >= 16, "public facade did not report timestamp readback bytes");
      if (sdkDevice.features?.has?.("timestamp-query")) {
        assert(telemetry.gpuTimingSupported && telemetry.gpuExecutionMs >= 0,
          `public facade timestamp result missing: ${JSON.stringify(telemetry)}`);
      } else {
        assert(!telemetry.gpuTimingSupported && telemetry.reason, "public facade omitted an unsupported-query reason");
      }
      note(`PhysX.raw.renderInterop gpuExecutionMs=${telemetry.gpuExecutionMs} completionMs=${telemetry.gpuCompletionLatencyMs} bufferBytes=${telemetry.gpuOwnedBufferBytes}`);
    } finally {
      try { sdkInterop.destroy(); } catch { /* best effort */ }
      try { sdkRenderer.destroy(); } catch { /* best effort */ }
      try { await sdkPhysics.destroy(); } catch { /* best effort */ }
    }
  });

  // 6 — Direct path device-identity proof.
  await test("direct interop proves single-device identity and ownership", async () => {
    const p = shared.interop.validate();
    assert(p.deviceIdentity.sameDevice === true, "same-device proof is false");
    assert(p.deviceIdentity.ownershipValid === true, "ownership proof is false");
    assert(p.deviceIdentity.physicsToken === p.deviceIdentity.token, "token mismatch");
    assert(p.paths.used === "direct" && p.paths.zeroCopy === true, "verified path is not direct");
    assert(p.syncMethod.startsWith("none"), `unexpected sync method: ${p.syncMethod}`);
    note(`token=${p.deviceIdentity.token} sync=${p.syncMethod}`);
  });

  // 7 — Every production buffer is bound as the exact same GPUBuffer object.
  await test("direct path binds exact production GPU buffers (no duplicates)", async () => {
    const p = shared.interop.proof;
    assert(p.bufferIdentities.length >= 9, `too few buffer identities: ${p.bufferIdentities.length}`);
    for (const item of p.bufferIdentities) {
      assert(item.sameObject === true, `${item.label}: bound buffer is not the production buffer`);
      assert(item.boundIsStaging === false, `${item.label}: verified path used a staging buffer`);
    }
    for (const b of p.bindings) {
      if (b.label !== "view" && !b.label.startsWith("material-") && !b.label.startsWith("collision-counts-")) {
        assert(b.isProduction === true, `${b.label} not marked as a direct production binding`);
      }
    }
    note(`buffer identities verified: ${p.bufferIdentities.map((b) => b.label).join(", ")}`);
  });

  // 8 — Rigid transforms are read straight from the M20 production buffer.
  await test("rigid transform draw uses the production M20 buffer with 88-byte stride", async () => {
    const res = shared.physics.getRenderInteropResources();
    const draw = shared.interop.draws.find((d) => d.label === "rigid");
    assert(draw, "no rigid draw produced");
    assert(draw.buffer === res.rigid.buffer, "rigid draw bound a different buffer");
    assert(draw.instanceCount === res.rigid.elementCount, "rigid instance count mismatch");
    assert(draw.vertexCount === 6, "rigid quad vertex count mismatch");
    assert(M27_FORMAT.strideBytes.rigid === 88, "rigid stride contract changed");
    note(`rigid draw instances=${draw.instanceCount} buffer=${res.rigid.buffer.label || "production"}`);
  });

  // 9 — Particle state and params are both bound directly.
  await test("particle state and active flags are bound as production storage", async () => {
    const res = shared.physics.getRenderInteropResources();
    const draw = shared.interop.draws.find((d) => d.label === "particles");
    assert(draw, "no particle draw produced");
    assert(draw.buffer === res.particles.buffer, "particle draw bound a different state buffer");
    const records = shared.interop.bindingRecords.filter((r) => r.label === "particleState" || r.label === "particleParams");
    assert(records.length === 2, `expected 2 particle bindings, got ${records.length}`);
    assert(records.some((r) => r.buffer === res.particles.buffer), "particle state buffer not bound");
    assert(records.some((r) => r.buffer === res.particles.params.buffer), "particle params buffer not bound");
    note(`particle draw instances=${res.particles.elementCount} params stride=${res.particles.params.strideBytes}`);
  });

  // 10 — Deformable volume vertices and indexed surface topology are bound directly.
  await test("deformable volume vertices and surface indices are bound directly", async () => {
    const res = shared.physics.getRenderInteropResources();
    const d = res.deformables[0];
    const vol = shared.interop.draws.find((x) => x.label === `volume-${d.id}`);
    const surf = shared.interop.draws.find((x) => x.label === `surface-${d.id}`);
    assert(vol && vol.buffer === d.volumeVertices.buffer, "volume vertices not bound directly");
    assert(surf && surf.buffer === d.surfaceVertices.buffer, "surface vertices not bound directly");
    assert(surf.indexBuffer === d.surfaceTriIndices.buffer, "surface topology not bound directly");
    assert(surf.vertexCount === d.surfaceTriIndices.elementCount * 3, "surface vertex count does not match topology");
    note(`volume instances=${vol.instanceCount} surface vertices=${surf.vertexCount}`);
  });

  // 11 — Collision proxies are bound from the production M22 collision buffers.
  await test("collision sphere/box/plane buffers are bound from production", async () => {
    const res = shared.physics.getRenderInteropResources();
    const d = res.deformables[0];
    const draw = shared.interop.draws.find((x) => x.label === `collision-${d.id}`);
    assert(draw, "no collision draw produced");
    const names = [["collisionSpheres", "spheres"], ["collisionBoxes", "boxes"], ["collisionPlanes", "planes"]];
    for (const [label, key] of names) {
      const hit = shared.interop.bindingRecords.some((r) => r.label === `${label}-${d.id}` && r.buffer === d.collision[key].buffer);
      assert(hit, `${label} production buffer not bound`);
    }
    note(`collision instances=${draw.instanceCount}`);
  });

  // 12 — Deformation is observed by the GPU every frame without rebinding or upload.
  await test("dynamic deformation is visible with stable buffers and zero uploads", async () => {
    const r = shared.renderer;
    const before = await r.renderScene(shared.interop, { validation: true, flush: true, capturePixels: true });
    assert(before.pixels && before.pixels.checksum > 0, "baseline pixel readback produced no data");
    const writesBefore = r.counters.queueWriteBytes;
    const bindsBefore = r.counters.bindGroupRecreations;
    const buffersBefore = shared.interop.draws.map((d) => d.buffer);
    for (let i = 0; i < 6; i++) {
      await shared.physics.step(DT);
      await r.renderScene(shared.interop, { validation: true, flush: true });
    }
    const after = await r.renderScene(shared.interop, { validation: true, flush: true, capturePixels: true });
    assert(after.pixels.checksum !== before.pixels.checksum || after.pixels.nonClear !== before.pixels.nonClear,
      "rendered frame did not change after real simulation steps");
    assert(r.counters.queueWriteBytes === writesBefore, "per-frame uniform uploads detected");
    assert(r.counters.bindGroupRecreations === bindsBefore, "bind groups were recreated per frame");
    assert(shared.interop.draws.every((d, i) => d.buffer === buffersBefore[i]), "production buffer identity changed per frame");
    note(`pixel checksum ${before.pixels.checksum} -> ${after.pixels.checksum}; nonClear ${before.pixels.nonClear} -> ${after.pixels.nonClear}`);
  });

  // 13 — Generation invalidation is detected and rebuild is explicit.
  await test("scene generation invalidation is detected; rebuild restores validity", async () => {
    const fixture = await makeFixture(device);
    scratch.push(fixture);
    try {
      const validBefore = fixture.interop.validate().generation;
      assert(validBefore.valid === true, "fresh interop generation invalid");
      const cp = await fixture.physics.createCheckpoint();
      await fixture.physics.restoreCheckpoint(cp);
      fixture.physics.releaseCheckpoint(cp);
      const stale = fixture.interop.validate().generation;
      assert(stale.valid === false, "generation change was not detected");
      await rejectsAsync(() => fixture.renderer.renderScene(fixture.interop, { validation: true, flush: true }), "stale render", /stale generation/i);
      assert(fixture.interop.rebuild() === fixture.interop, "rebuild did not return the interop");
      assert(fixture.interop.validate().generation.valid === true, "rebuild did not restore generation validity");
      await fixture.renderer.renderScene(fixture.interop, { validation: true, flush: true });
      note(`generation ${validBefore.captured} -> ${stale.current} invalidated then rebuilt`);
    } finally {
      await disposeFixture(fixture);
      scratch.splice(scratch.indexOf(fixture), 1);
    }
  });

  // 14 — Cross-owner and destroyed-resource misuse fails closed.
  await test("cross-owner and destroyed-resource misuse is rejected", async () => {
    const foreign = await makeFixture(device);
    scratch.push(foreign);
    try {
      rejects(() => createRenderInterop({ device, physics: {}, renderer: shared.renderer }),
        "non-scene physics", /not owned by this device/i);
      const otherInterop = createRenderInterop({ device, physics: shared.physics, renderer: foreign.renderer });
      assert(otherInterop.__m27Renderer === foreign.renderer, "interop did not record its renderer");
      await rejectsAsync(() => shared.renderer.renderScene(otherInterop, { validation: true, flush: true }),
        "cross renderer", /not created by this renderer/i);
      otherInterop.destroy();
      await rejectsAsync(() => foreign.renderer.renderScene(otherInterop, { validation: true, flush: true }),
        "destroyed interop", /destroyed/i);
      foreign.renderer.destroy();
      assert(foreign.renderer.destroyed === true, "renderer destroy flag not set");
      await rejectsAsync(() => foreign.renderer.renderScene(foreign.interop, { validation: true, flush: true }),
        "destroyed renderer", /destroyed/i);
    } finally {
      await disposeFixture(foreign);
      scratch.splice(scratch.indexOf(foreign), 1);
    }
    note("ownership violations and destroyed resources all rejected");
  });

  // 15 — The copy fallback is explicit, counted and excluded from the verified path.
  await test("explicit GPU->GPU copy fallback is separated from the zero-copy path", async () => {
    const fixture = await makeFixture(device);
    scratch.push(fixture);
    try {
      const copy = createRenderInterop({ device, physics: fixture.physics, renderer: fixture.renderer, path: "copy" });
      let stagingAfterCopy, stagingBytes;
      try {
        const cp = copy.proof;
        assert(cp.paths.used === "copy" && cp.paths.zeroCopy === false, "copy path not reported");
        assert(cp.counters.stagingCopies > 0, "no staging copies recorded on fallback path");
        assert(cp.memory.stagingBytes > 0, "no staging memory recorded on fallback path");
        assert(cp.bufferIdentities.some((b) => b.boundIsStaging === true), "staging buffers not identified");
        stagingBytes = cp.memory.stagingBytes; // capture before destroy() clears stagingBuffers
        await fixture.renderer.renderScene(copy, { validation: true, flush: true });
        stagingAfterCopy = copy.proof.counters.stagingCopies;
        rejects(() => copy.rebuild("unknown"), "unknown path", /unknown interop path/i);
      } finally {
        // Destroy the fallback interop even if an assertion throws, otherwise
        // the device ownership registry leaks and the final drain scenario fails.
        copy.destroy();
      }

      const direct = fixture.interop.proof;
      assert(direct.paths.zeroCopy === true, "direct path lost after copy fallback");
      assert(direct.counters.hostReadbacks === 0 && direct.counters.simToRenderCopies === 0, "forward path counters polluted by fallback");
      assert(direct.counters.stagingCopies === 0, `direct path performed ${direct.counters.stagingCopies} staging copies`);
      note(`fallback staging copies=${stagingAfterCopy}, staging bytes=${stagingBytes}; direct path unchanged`);
    } finally {
      await disposeFixture(fixture);
      scratch.splice(scratch.indexOf(fixture), 1);
    }
  });

  // 16 — Sustained frames keep the zero-copy invariants intact.
  await test("sustained step+render frames keep host readbacks and copies at zero", async () => {
    const r = shared.renderer;
    const before = { ...r.counters };
    const binds = r.counters.bindGroupRecreations;
    for (let i = 0; i < 12; i++) {
      await shared.physics.step(DT);
      await r.renderScene(shared.interop, { validation: true, flush: true });
    }
    const proof = shared.interop.assertZeroCopy();
    assert(proof.counters.renderCalls - before.renderCalls === 12, "render call counter mismatch");
    assert(proof.counters.hostReadbacks - before.hostReadbacks === 0, "host readback appeared");
    assert(proof.counters.simToRenderCopies - before.simToRenderCopies === 0, "sim->render copy appeared");
    assert(proof.counters.stagingCopies - before.stagingCopies === 0, "staging copy appeared on direct path");
    assert(proof.counters.queueWriteBytes - before.queueWriteBytes === 0, "per-frame upload appeared");
    assert(r.counters.bindGroupRecreations === binds, "bind groups recreated during sustained frames");
    note(`12 frames: hostReadbacks=0 simToRenderCopies=0 stagingCopies=0 uploads=0`);
  });

  // 17 — Validation scopes wrap every render; pixel readback is separate.
  await test("validation scopes are clean and pixel readback is counted separately", async () => {
    const before = shared.renderer.counters.validationOnlyPixelReadbacks;
    const result = await shared.renderer.renderScene(shared.interop, { validation: true, flush: true, capturePixels: true });
    assert(result.pixels && result.pixels.total === 5, "pixel proof samples missing");
    const proof = shared.interop.proof;
    assert(proof.counters.validationErrors === 0, `validation errors: ${proof.counters.validationErrors}`);
    assert(proof.counters.validationOnlyPixelReadbacks === before + 1, "pixel readback counter did not increment");
    assert(proof.counters.hostReadbacks === 0, "pixel readback was counted as a forward host readback");
    note(`validationErrors=0 pixelReadbacks=${proof.counters.validationOnlyPixelReadbacks} forwardHostReadbacks=0`);
  });

  // 18 — WGSL derivative normals live only in fragment modules.
  await test("WGSL stage separation and screen-space normals strategy are enforced", async () => {
    const n = M27_NORMALS_STRATEGY;
    assert(n.derivedFromDeformedGpuPositions === true && n.recomputedEveryFrame === true, "normals are not derived from deformed GPU positions");
    assert(n.normalBufferTransportedSimToRender === false, "a normal buffer would have to be transported");
    assert(n.derivativeStage === "fragment-only", "derivatives are not fragment-only");
    for (const key of Object.keys(M27_WGSL_SOURCES.vertex)) {
      const vs = M27_WGSL_SOURCES.vertex[key];
      const fs = M27_WGSL_SOURCES.fragment[key];
      assert(vs.includes("@vertex") && !vs.includes("@fragment"), `${key}: vertex module contains a fragment stage`);
      assert(fs.includes("@fragment") && !fs.includes("@vertex"), `${key}: fragment module contains a vertex stage`);
      assert(!vs.includes("dpdx") && !vs.includes("dpdy"), `${key}: derivative builtin compiled into vertex stage`);
      if (key !== "collision") {
        assert(fs.includes("dpdx") && fs.includes("dpdy"), `${key}: derivative normals absent from fragment stage`);
      } else {
        assert(!fs.includes("dpdx") && !fs.includes("dpdy"), "collision proxies must stay unlit translucent");
      }
    }
    note(`pipelines=${Object.keys(M27_WGSL_SOURCES.vertex).join(",")}; normals=${n.method}`);
  });

  // 19 — Renderer memory stays bounded and allocation-free per frame.
  await test("renderer memory is bounded and no buffer is reallocated per frame", async () => {
    const proof = shared.interop.proof;
    assert(proof.memory.productionBytes > 0, "production buffer bytes are zero");
    assert(proof.memory.rendererOwnedBytes > 0 && proof.memory.rendererOwnedBytes < 4096,
      `renderer allocated ${proof.memory.rendererOwnedBytes} B (expected static-only)`);
    assert(proof.memory.stagingBytes === 0, "verified path has staging memory");
    assert(proof.memory.largestRendererAllocation <= proof.memory.rendererOwnedBytes, "oversized renderer allocation");
    assert(proof.zeroCopyAssertions.noCpuMirror === true, "renderer CPU mirror heuristic failed");
    note(`production=${proof.memory.productionBytes} B rendererOwned=${proof.memory.rendererOwnedBytes} B staging=0 B`);
  });

  // 20 — Real-hardware timing distribution with clean forward-path counters.
  await test("real-hardware step+render benchmark reports mean/P50/P95/P99", async () => {
    const stats = await shared.interop.benchmark({ frames: 60, dt: DT, validation: true });
    assert(stats.frames === 60, `benchmark ran ${stats.frames} frames`);
    for (const key of ["meanMs", "p50Ms", "p95Ms", "p99Ms", "minMs", "maxMs"]) {
      assert(Number.isFinite(stats[key]) && stats[key] >= 0, `${key} is not a finite timing: ${stats[key]}`);
    }
    assert(stats.p50Ms <= stats.p95Ms && stats.p95Ms <= stats.p99Ms, "percentiles are not ordered");
    // Timing percentiles must come from a verified real-hardware adapter: the
    // interop refuses fallback/software adapters and empty identities, and the
    // scenario re-checks both the verification flag and non-empty identity.
    assert(stats.hardwareVerified === true, "benchmark did not verify a real-hardware adapter");
    assert(stats.hardware && typeof stats.hardware.vendor === "string" &&
      stats.hardware.vendor.trim() !== "" && typeof stats.hardware.architecture === "string" &&
      stats.hardware.architecture.trim() !== "", "hardware identity missing or empty");
    assert(typeof stats.hardwareIdentity === "string" && stats.hardwareIdentity.includes("/"), "hardware identity string missing");
    assert(stats.counterDelta.hostReadbacks === 0, "benchmark performed host readbacks");
    assert(stats.counterDelta.simToRenderCopies === 0, "benchmark performed sim->render copies");
    assert(stats.counterDelta.stagingCopies === 0, "benchmark performed staging copies");
    note(`hardware=${stats.hardware.vendor}/${stats.hardware.architecture} mean=${stats.meanMs.toFixed(3)}ms p50=${stats.p50Ms.toFixed(3)}ms p95=${stats.p95Ms.toFixed(3)}ms p99=${stats.p99Ms.toFixed(3)}ms`);
  });

  // 21 — Cleanup drains the ownership registry deterministically.
  await test("destroying interop, renderer and scene drains device ownership", async () => {
    assert(shared && shared.interop && shared.renderer && shared.physics, "shared fixture missing");
    const pre = getDeviceOwnership(device);
    assert(pre.interopCount >= 1 && pre.rendererCount >= 1 && pre.sceneCount >= 1, "ownership registry was not populated");
    shared.interop.destroy();
    assert(shared.interop.destroyed === true, "interop destroy flag not set");
    shared.renderer.destroy();
    assert(shared.renderer.destroyed === true, "renderer destroy flag not set");
    await shared.physics.destroy();
    const post = getDeviceOwnership(device);
    assert(post.interopCount === 0 && post.rendererCount === 0 && post.sceneCount === 0,
      `registry not drained: ${JSON.stringify(post)}`);
    shared = null;
    note(`ownership drained from ${pre.sceneCount}/${pre.rendererCount}/${pre.interopCount} to 0/0/0`);
  });
}
