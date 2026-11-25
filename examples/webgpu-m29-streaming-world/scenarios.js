import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js?m29_backend=1";
import {
  initializeWebGPUDevice, getDeviceBackend, createRenderer, createRenderInterop, attachSceneToDevice,
} from "../../platform/web/m27_render_interop.js?m29_render=1";
import {
  m29ProceduralProvider, m29MemoryProvider, m29SerializedProvider,
  m29EncodeRegion, m29DecodeRegion, m29RegionKey, m29RegionForPosition,
} from "../../platform/web/m29_streaming_world.js?m29_module=1";

// M29 acceptance matrix. Every observation below comes from a real WebGPU
// scene owned by a streaming world. Regions are versioned persistent payloads;
// only the bounded active set is materialised as real M20/M21/M22 objects in
// ONE scene, so cross-region interactions use the real global broadphase.

const SIZE = 128;
const DT = 1 / 60;
function assert(cond, message) { if (!cond) throw new Error(message); }
function rejects(fn, label, pattern) {
  let error; try { fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}
async function rejectsAsync(fn, label, pattern) {
  let error; try { await fn(); } catch (e) { error = e; }
  assert(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert(pattern.test(String(error.message ?? error)), `${label}: unexpected error "${error.message ?? error}"`);
}
function body(wid, x, y, z, opts = {}, owner = m29RegionKey(...m29RegionForPosition([x, y, z], SIZE))) {
  return { wid, generation: 1, kind: "body", owner, state: {
    position: [x, y, z], rotation: [0, 0, 0, 1],
    linearVelocity: opts.velocity ?? [0, 0, 0], angularVelocity: [0, 0, 0],
    mass: opts.mass ?? 1, inertia: [1, 1, 1],
    shape: opts.shape ?? { type: "sphere", radius: 0.6 },
    staticFriction: 0.5, dynamicFriction: 0.4, restitution: opts.restitution ?? 0.2,
    sleep: opts.sleep ?? false, kinematic: opts.kinematic ?? false,
  } };
}
function particle(wid, x, y, z, velocity = [0, 0, 0], owner = m29RegionKey(...m29RegionForPosition([x, y, z], SIZE))) {
  return { wid, generation: 1, kind: "particle", owner,
    state: { position: [x, y, z], velocity, invMass: 1, radius: 0.15 } };
}
function encoded(key, objects) {
  return m29EncodeRegion({ key, regionSize: SIZE, objects }).bytes;
}
async function memoryWorld(backend, entries, opts = {}) {
  const provider = m29MemoryProvider({ id: `store-${opts.tag ?? "m"}` });
  for (const [key, objects] of entries) provider.seed(key, encoded(key, objects));
  const world = backend.createStreamingWorld({
    regionSize: SIZE, activeRadius: 0, preloadRadius: 0, maxResidentRegions: 8,
    deterministic: opts.deterministic !== false, maxConcurrentLoads: 4,
    ...opts,
  });
  world.registerRegionProvider(provider);
  return { world, provider };
}
function center(world, position, priority = 100) {
  world.setInterestPoint("player", { position, priority });
}
function canvas() { const c = document.createElement("canvas"); c.width = 320; c.height = 240; return c; }

export async function runM29ScenarioMatrix(backend, { test, note }) {
  assert(backend.supportsStreamingWorlds === true, "backend does not advertise M29 streaming");

  // 1 — Create streaming world.
  await test("Create streaming world", async () => {
    const { world } = await memoryWorld(backend, []);
    try {
      const s = world.getStreamingStats();
      assert(s.regionSize === SIZE && s.activeRegions === 0 && s.persistentObjects === 0, "invalid initial world state");
      assert(s.streamingHash && s.deterministic === true, "missing streaming identity");
      note(`world=${s.worldId} hash=${s.streamingHash}`);
    } finally { await world.destroy(); }
  });

  // 2 — Load single region.
  await test("Load single region", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0), body(2, 4, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]);
      await world.updateStreaming();
      assert(world.getRegionResidency([0, 0, 0]).state === "ACTIVE", "region did not activate");
      const st = await world.scene.getState();
      assert(st.bodies.length === 2, `expected 2 resident bodies, got ${st.bodies.length}`);
      note(`resident bodies=${st.bodies.length}`);
    } finally { await world.destroy(); }
  });

  // 3 — Load adjacent regions.
  await test("Load adjacent regions", async () => {
    const { world } = await memoryWorld(backend, [
      ["0,0,0", [body(1, 10, 1, 0)]], ["1,0,0", [body(2, 140, 1, 0)]],
    ], { activeRadius: 1 });
    try {
      center(world, [64, 0, 0]);
      await world.updateStreaming();
      assert(world.getRegionResidency([0, 0, 0]).state === "ACTIVE", "region 0 missing");
      assert(world.getRegionResidency([1, 0, 0]).state === "ACTIVE", "region 1 missing");
      note(`adjacent regions active=${world.getStreamingStats().activeRegions}`);
    } finally { await world.destroy(); }
  });

  // 4 — Load negative coordinates.
  await test("Load negative coordinates", async () => {
    const { world } = await memoryWorld(backend, [["-3,-2,-1", [body(7, -384, -256, -128)]]]);
    try {
      center(world, [-384, -256, -128]);
      await world.updateStreaming();
      assert(world.getRegionResidency([-3, -2, -1]).state === "ACTIVE", "negative region key failed");
      assert(world.listPersistentObjects()[0].wid === 7, "persistent id lost for negative region");
      note(`negative key=-3,-2,-1 wid=7`);
    } finally { await world.destroy(); }
  });

  // 5 — Repeated load/unload.
  await test("Repeated load/unload", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      for (let i = 0; i < 5; i++) {
        center(world, [0, 0, 0]); await world.updateStreaming();
        assert(world.getRegionResidency([0, 0, 0]).state === "ACTIVE", `cycle ${i} activation failed`);
        await world.evictRegion([0, 0, 0]);
        assert(world.getRegionResidency([0, 0, 0]).state === "EVICTED", `cycle ${i} eviction failed`);
      }
      assert(world.listPersistentObjects()[0].wid === 1, "persistent id corrupted by cycles");
      note("5 load/unload cycles preserved identity");
    } finally { await world.destroy(); }
  });

  // 6 — Concurrent load requests.
  await test("Concurrent load requests", async () => {
    const entries = [];
    for (let i = 0; i < 8; i++) entries.push([`${i},0,0`, [body(100 + i, i * SIZE + 10, 1, 0)]]);
    const { world } = await memoryWorld(backend, entries, { activeRadius: 1 });
    try {
      center(world, [SIZE * 3, 0, 0]);
      await world.updateStreaming();
      const resident = world.listResidentRegions("ACTIVE");
      assert(new Set(resident.map((r) => r.key)).size === resident.length, "duplicate region activation");
      assert(resident.length > 0 && resident.length <= 8, "unexpected resident count");
      note(`concurrent requests produced ${resident.length} unique active regions`);
    } finally { await world.destroy(); }
  });

  // 7 — Cancel pending load.
  await test("Cancel pending load", async () => {
    const { world } = await memoryWorld(backend, [["5,0,0", [body(1, 5 * SIZE, 1, 0)]]]);
    try {
      const c = await world.cancelPendingLoad([5, 0, 0]);
      assert(c.cancelled === false, "unknown region reported as cancelled");
      world.preloadRegion([5, 0, 0], 10);
      const c2 = await world.cancelPendingLoad([5, 0, 0]);
      assert(c2.cancelled === true || world.getRegionResidency([5, 0, 0]).state !== "REQUESTED", "pending load not cancelled");
      assert(world.getStreamingStats().cancelledLoads >= 1, "cancellation not counted");
      note(`cancelledLoads=${world.getStreamingStats().cancelledLoads}`);
    } finally { await world.destroy(); }
  });

  // 8 — Load failure.
  await test("Load failure", async () => {
    const provider = { id: "failing", async load(key) { throw new Error("simulated storage failure"); }, async save() { return { saved: true }; } };
    const world = backend.createStreamingWorld({ regionSize: SIZE, activeRadius: 0, preloadRadius: 0, maxRetries: 0 });
    try {
      world.registerRegionProvider(provider);
      world.preloadRegion([0, 0, 0]);
      await world.updateStreaming();
      assert(world.getRegionResidency([0, 0, 0]).state === "FAILED", "failed region not marked FAILED");
      assert(world.getStreamingStats().failedLoads >= 1, "failure not counted");
      note(`failedLoads=${world.getStreamingStats().failedLoads}`);
    } finally { await world.destroy(); }
  });

  // 9 — Corrupt region payload.
  await test("Corrupt region payload", async () => {
    const good = encoded("0,0,0", [body(1, 0, 1, 0)]);
    const bad = new Uint8Array(good.slice(0));
    bad[M29_MAGIC_OFFSET] ^= 0xff;
    rejects(() => m29DecodeRegion(bad.buffer), "bad magic", /magic/i);
    const truncated = good.slice(0, 12);
    rejects(() => m29DecodeRegion(truncated), "truncated header", /truncated/i);
    const mutated = new Uint8Array(good.slice(0));
    mutated[mutated.length - 1] ^= 0x01;
    rejects(() => m29DecodeRegion(mutated.buffer), "digest mismatch", /digest/i);
    note("magic/truncation/digest rejection verified");
  });

  // 10 — Duplicate IDs.
  await test("Duplicate IDs", async () => {
    rejects(() => encoded("0,0,0", [body(1, 0, 1, 0), body(1, 2, 1, 0)]), "duplicate id at encode", /duplicate/i);
    rejects(() => m29DecodeRegion(encoded("0,0,0", [body(1, 0, 1, 0), body(1, 2, 1, 0)])), "duplicate id at decode", /duplicate/i);
    note("duplicate persistent ids rejected at encode and decode");
  });

  // 11 — Memory-budget limit.
  await test("Memory-budget limit", async () => {
    const entries = [];
    for (let i = 0; i < 12; i++) entries.push([`${i},0,0`, [body(200 + i, i * SIZE + 10, 1, 0)]]);
    const { world } = await memoryWorld(backend, entries, { activeRadius: 1, maxResidentRegions: 2, gpuMemoryBudgetBytes: 4096 });
    try {
      center(world, [SIZE * 5, 0, 0]);
      await world.updateStreaming();
      const s = world.getStreamingStats();
      assert(s.activeRegions <= 2, `budget ignored: ${s.activeRegions} active regions`);
      assert(s.budgetViolations >= 1, "budget violation not reported");
      note(`active=${s.activeRegions} violations=${s.budgetViolations}`);
    } finally { await world.destroy(); }
  });

  // 12 — Eviction priority.
  await test("Eviction priority", async () => {
    const { world } = await memoryWorld(backend, [
      ["0,0,0", [body(1, 0, 1, 0)]], ["1,0,0", [body(2, SIZE + 10, 1, 0)]],
    ], { maxResidentRegions: 1 });
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      world.pinRegion([0, 0, 0], true);
      center(world, [SIZE + 10, 0, 0]); await world.updateStreaming();
      assert(world.getRegionResidency([0, 0, 0]).state === "ACTIVE", "pinned region was not protected");
      note("pinned region survived interest move");
    } finally { await world.destroy(); }
  });

  // 13 — Pinned region.
  await test("Pinned region", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]], ["9,0,0", [body(2, 9 * SIZE, 1, 0)]]], { maxResidentRegions: 1 });
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      world.pinRegion([0, 0, 0]);
      for (let i = 0; i < 3; i++) { center(world, [9 * SIZE, 0, 0]); await world.updateStreaming(); }
      assert(world.getRegionResidency([0, 0, 0]).state === "ACTIVE", "pinned region evicted");
      note("pin held across 3 commits");
    } finally { await world.destroy(); }
  });

  // 14 — Long traversal (logical, bounded active set).
  await test("Long traversal", async () => {
    const provider = m29ProceduralProvider({ id: "long", objectsPerRegion: 2, regionSize: SIZE, seed: 99 });
    const world = backend.createStreamingWorld({ regionSize: SIZE, activeRadius: 0, preloadRadius: 0, maxResidentRegions: 4 });
    try {
      world.registerRegionProvider(provider);
      for (let i = 0; i < 120; i++) {
        world.setInterestPoint("player", { position: [i * SIZE, 0, 0], priority: 100 });
        await world.updateStreaming();
      }
      const events = world.getEvents();
      const transitions = events.filter((e) => e.action === "region-activated").length;
      const requests = events.filter((e) => e.action === "region-requested").length;
      const s = world.getStreamingStats();
      assert(s.activeRegions <= 4 && s.peakResidentRegions <= 4, "traversal grew active set");
      assert(requests >= 100, `too few distinct region requests: ${requests} (activations=${transitions})`);
      note(`120 interest steps, ${requests} requests, ${transitions} activations, peak=${s.peakResidentRegions}`);
    } finally { await world.destroy(); }
  });

  // 15 — Rigid boundary collision across adjacent regions.
  await test("Rigid boundary collision", async () => {
    const { world } = await memoryWorld(backend, [
      ["0,0,0", [body(1, 6, 1, 0, { mass: 0, shape: { type: "sphere", radius: 8 }, restitution: 0.4 })]],
      ["-1,0,0", [body(2, -8, 1, 0, { velocity: [60, 0, 0] })]],
    ], { activeRadius: 1 });
    try {
      center(world, [-64, 0, 0]); await world.updateStreaming();
      const read = async () => {
        const st = await world.scene.getState();
        const ids = world.scene.getBodyIdentities();
        return st.bodies.map((b, i) => ({ ...b, ...ids[i] }));
      };
      const before = (await read()).find((b) => Math.abs(b.linVelX) > 1);
      for (let i = 0; i < 12; i++) await world.step(DT);
      const after = (await read()).find((b) => b.invMass > 0);
      assert(after.linVelX < before.linVelX - 1, `no cross-region contact impulse: ${before.linVelX} -> ${after.linVelX}`);
      note(`cross-region collision vX ${before.linVelX.toFixed(2)} -> ${after.linVelX.toFixed(2)}`);
    } finally { await world.destroy(); }
  });

  // 16 — Fast actor migration.
  await test("Fast actor migration", async () => {
    const { world } = await memoryWorld(backend, [["-1,0,0", [body(1, -5, 1, 0, { velocity: [900, 0, 0] })] ]]);
    try {
      center(world, [-64, 0, 0]); await world.updateStreaming();
      await world.step(DT);
      const obj = world.getPersistentObject(1);
      assert(obj.owner === "0,0,0" || obj.owner === "1,0,0", `fast actor did not migrate: ${obj.owner}`);
      const b = (await world.scene.getState()).bodies[0];
      assert(b && Number.isFinite(b.posX) && b.posX > -5, "fast actor was lost or reset");
      note(`fast migration owner=${obj.owner} x=${b.posX.toFixed(2)}`);
    } finally { await world.destroy(); }
  });

  // 17 — Multiple-region crossing.
  await test("Multiple-region crossing", async () => {
    const { world } = await memoryWorld(backend, [["-1,0,0", [body(1, -5, 1, 0, { velocity: [4000, 0, 0] })] ]]);
    try {
      center(world, [-64, 0, 0]); await world.updateStreaming();
      await world.step(DT); await world.step(DT);
      const obj = world.getPersistentObject(1);
      assert(obj.owner !== "-1,0,0", "actor did not leave origin region");
      const migrationEvents = world.getEvents().filter((e) => e.action === "actor-migrated");
      assert(migrationEvents.length >= 2, `expected multiple migrations, got ${migrationEvents.length}`);
      note(`migrations=${migrationEvents.length} final=${obj.owner}`);
    } finally { await world.destroy(); }
  });

  // 18 — Boundary oscillation.
  await test("Boundary oscillation", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, -2, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const handle = world.scene.getBodyIdentities()[0];
      for (let i = 0; i < 6; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        await world.step(DT, [{ body: handle, impulse: [dir * 900, 0, 0] }]);
      }
      const obj = world.getPersistentObject(1);
      assert(["-1,0,0", "0,0,0"].includes(obj.owner), `oscillation produced invalid owner ${obj.owner}`);
      const finalState = await world.scene.getState();
      assert(Array.isArray(finalState.bodies) && finalState.bodies.length === 1,
        `oscillation actor set invalid: ${JSON.stringify({ bodies: finalState.bodies?.length, state: Object.keys(finalState) })}`);
      note(`oscillation settled owner=${obj.owner} bodies=${finalState.bodies.length}`);
    } finally { await world.destroy(); }
  });

  // 19 — Sleeping actor migration.
  await test("Sleeping actor migration", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 10, 1, 0, { sleep: true })]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const st = await world.scene.getState();
      assert(st.bodies.length === 1, "sleeping actor not materialised");
      await world.evictRegion([0, 0, 0]);
      center(world, [0, 0, 0]); await world.updateStreaming();
      const after = await world.scene.getState();
      assert(after.bodies.length === 1 && Math.abs(after.bodies[0].posX - 10) < 1e-4, "sleep state/position not preserved across reload");
      note("sleeping actor state preserved through unload/reload");
    } finally { await world.destroy(); }
  });

  // 20 — Cross-region constraint.
  await test("Cross-region constraint", async () => {
    const joint = { wid: 3, generation: 1, kind: "joint", owner: "0,0,0",
      state: { bodyA: 1, bodyB: 2, descriptor: { localA: [0, 0, 0], localB: [0, 0, 0], restLength: 1.5, beta: 0.2 } } };
    const { world } = await memoryWorld(backend, [
      ["-1,0,0", [body(1, -5, 1, 0)]], ["0,0,0", [body(2, 5, 1, 0), joint]],
    ], { activeRadius: 1 });
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const st = await world.scene.getState();
      assert(st.joints === 1, `cross-region joint missing: joints=${st.joints}`);
      await world.step(DT);
      note("constraint between objects owned by different regions is active");
    } finally { await world.destroy(); }
  });

  // 21 — Particle migration.
  await test("Particle migration", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [particle(1, 100, 1, 0, [2000, 0, 0])]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      await world.step(DT);
      const obj = world.getPersistentObject(1);
      assert(obj.owner === "1,0,0", `particle did not migrate: ${obj.owner}`);
      const p = (await world.scene.getState()).particles[0];
      assert(p.pos[0] > 128, "particle lost at boundary");
      note(`particle migrated to ${obj.owner} x=${p.pos[0].toFixed(1)}`);
    } finally { await world.destroy(); }
  });

  // 22 — FEM spanning boundary.
  await test("FEM spanning boundary", async () => {
    const v = (x, y, z) => ({ pos: [x, y, z], vel: [0, 0, 0], invMass: 1, flags: 2 });
    const def = body(1, 0, 1, 0);
    const deformable = { wid: 2, generation: 1, kind: "deformable", owner: "-1,0,0", state: { descriptor: {
      vertices: [v(-10, 1, 0), v(10, 1, 0), v(-10, 1, 10), v(-10, 11, 0)],
      tets: [{ indices: [0, 1, 2, 3], invDm: [1, 0, 0, 0, 1, 0, 0, 0, 1], restVolume: 1 / 6, stiffness: 1000, poisson: 0.3, damping: 0.1, flags: 1 }],
      surfaceVertices: [v(-10, 1, 0), v(10, 1, 0), v(-10, 11, 0)], surfaceTris: [{ indices: [0, 1, 2] }],
      gravity: [0, 0, 0], damping: 1, contactDistance: 0.02,
    } } };
    const { world } = await memoryWorld(backend, [["-1,0,0", [deformable]], ["0,0,0", [body(1, 5, 1, 0)]]]);
    try {
      center(world, [-64, 0, 0]); await world.updateStreaming();
      const before = (await world.scene.getState()).deformables[0].vertices.map((x) => x.pos);
      for (let i = 0; i < 5; i++) await world.step(DT);
      const after = (await world.scene.getState()).deformables[0].vertices.map((x) => x.pos);
      assert(after.length === before.length && after.every((p) => p.every(Number.isFinite)), "deformable torn by region partition");
      const d0 = Math.hypot(...before[0].map((x, i) => after[0][i] - x));
      assert(d0 < 1, `deformable jumped across partition: ${d0}`);
      note(`FEM spanning boundary remained contiguous (drift=${d0.toExponential(2)})`);
    } finally { await world.destroy(); }
  });

  // 23 — Two-way coupling preserved in a streaming world.
  await test("Two-way coupling", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [
      body(1, 0, 1, 0, { mass: 2 }), particle(2, 0, 1.35, 0, [0, -0.2, 0]),
    ]]], { deterministic: true });
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      for (let i = 0; i < 6; i++) await world.step(DT);
      const b = (await world.scene.getState()).bodies[0];
      assert(Math.abs(b.linVelY) > 1e-6, `two-way coupling lost: vY=${b.linVelY}`);
      note(`coupled body vY=${b.linVelY.toExponential(3)}`);
    } finally { await world.destroy(); }
  });

  // 24 — Region reload restores persistent state.
  await test("Region reload", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0, { velocity: [30, 0, 0] })]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      await world.step(DT);
      const moved = (await world.scene.getState()).bodies[0].posX;
      await world.evictRegion([0, 0, 0]);
      const persistedDigest = world.getRegionResidency([0, 0, 0]).digest;
      assert(world.getRegionResidency([0, 0, 0]).state === "EVICTED", "region not evicted");
      center(world, [0, 0, 0]); await world.updateStreaming();
      const restored = (await world.scene.getState()).bodies[0].posX;
      assert(Math.abs(restored - moved) < 1e-3, `state lost across reload: ${moved} -> ${restored}`);
      assert(world.getRegionResidency([0, 0, 0]).digest === persistedDigest, "region digest changed on reload");
      note(`reload preserved x=${restored.toFixed(5)} digest=${persistedDigest}`);
    } finally { await world.destroy(); }
  });

  // 25 — Origin rebase.
  await test("Origin rebase", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0), body(2, 2, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const r = await world.rebaseOrigin([10, 0, 0]);
      assert(r.origin[0] === 10 && r.bodies === 2, "rebase did not relocate all bodies");
      assert(r.maxRelativeDrift < 1e-3, `rebase changed relative geometry: ${r.maxRelativeDrift}`);
      const st = await world.scene.getState();
      const rel = Math.abs(st.bodies[1].posX - st.bodies[0].posX);
      assert(Math.abs(rel - 2) < 1e-3, "relative distance changed after rebase");
      note(`rebase drift=${r.maxRelativeDrift.toExponential(2)} relative=${rel.toFixed(4)}`);
    } finally { await world.destroy(); }
  });

  // 26 — M23 raycast across active regions.
  await test("M23 raycast", async () => {
    const { world } = await memoryWorld(backend, [
      ["-1,0,0", [body(2, -70, 1, 0, { mass: 0 })]],
      ["0,0,0", [body(1, 0, 1, 0, { mass: 0, shape: { type: "sphere", radius: 4 } })]],
    ], { activeRadius: 1 });
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      world.scene.attachQueryShape({ type: "sphere", position: [0, 1, 0], radius: 4 });
      await world.step(DT); // rebuild M23 query shapes from the live scene
      const hit = await world.raycast({ origin: [-20, 1, 0], direction: [1, 0, 0], maxDistance: 60 });
      assert(hit.worldCoverage === "COMPLETE", "loaded region reported incomplete coverage");
      assert(hit.hit === true || (hit.hits && hit.hits.length > 0), `raycast missed loaded collider: ${JSON.stringify(hit).slice(0, 200)}`);
      note("raycast hit across active region with COMPLETE status");
    } finally { await world.destroy(); }
  });

  // 27 — Unloaded-region query reports incomplete coverage.
  await test("Unloaded-region query", async () => {
    const { world } = await memoryWorld(backend, [["5,0,0", [body(1, 5 * SIZE, 1, 0, { mass: 0 })]]]);
    try {
      center(world, [5 * SIZE, 0, 0]); await world.updateStreaming();
      const result = await world.raycast({ origin: [0, 1, 0], direction: [1, 0, 0], maxDistance: 10 });
      assert(result.worldCoverage === "INCOMPLETE", "unloaded region falsely reported authoritative coverage");
      assert(world.getStreamingStats().coverageIncompleteQueries >= 1, "incomplete query not counted");
      note("unloaded geometry query returned explicit INCOMPLETE status");
    } finally { await world.destroy(); }
  });

  // 28 — M24 rollback of streaming state.
  await test("M24 rollback", async () => {
    const entries = [["0,0,0", [body(1, 0, 1, 0)]], ["3,0,0", [body(2, 3 * SIZE, 1, 0)]]];
    const { world } = await memoryWorld(backend, entries);
    let cp;
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      cp = await world.createCheckpoint();
      center(world, [3 * SIZE, 0, 0]); await world.updateStreaming();
      await world.step(DT);
      await world.restoreCheckpoint(cp);
      const active = world.listResidentRegions("ACTIVE").map((r) => r.key);
      assert(active.includes("0,0,0"), `checkpoint region not restored: ${active}`);
      assert(world.getStreamingHash() === cp.manifest.streamingHash, "streaming hash not restored");
      note(`rollback restored regions=${active.join("|")}`);
    } finally { await world.destroy(); }
  });

  // 29 — M25 deterministic streaming hash identity.
  await test("M25 determinism", async () => {
    async function run() {
      const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0, { velocity: [5, 0, 0] })]]]);
      try {
        center(world, [0, 0, 0]);
        await world.updateStreaming();
        for (let i = 0; i < 5; i++) await world.step(DT);
        return { h: world.getStreamingHash(), scene: await world.scene.hashState() };
      } finally { await world.destroy(); }
    }
    const a = await run(), b = await run();
    assert(a.h === b.h, `streaming hash diverged: ${a.h} vs ${b.h}`);
    assert(a.scene.totalStateHash === b.scene.totalStateHash, "scene hash diverged under identical streaming schedule");
    note(`streaming hash=${a.h} scene hash=${a.scene.totalStateHash}`);
  });

  // 30 — M26 recording captures streaming transitions.
  await test("M26 recording", async () => {
    const { world } = await memoryWorld(backend, [
      ["0,0,0", [body(1, 0, 1, 0)]], ["1,0,0", [body(2, SIZE, 1, 0)]],
    ]);
    let bytes;
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const rec = world.scene.createRecorder({ mode: "state", checkpointInterval: 2 });
      await rec.start();
      for (const x of [0, SIZE, 0]) { center(world, [x, 0, 0]); await world.step(DT); }
      await rec.stop();
      assert(rec.getStats().streamingEvents >= 3, `too few streaming events: ${rec.getStats().streamingEvents}`);
      bytes = await rec.export();
    } finally { await world.destroy(); }
    const replay = await backend.loadRecording(bytes);
    try {
      const ev = replay.getStreamingEvents();
      assert(ev.length >= 3 && ev.some((e) => e.action === "region-activated" || e.action === "interest-updated"), "streaming events not extracted");
      assert(ev.every((e) => !("payload" in e) && !("wgsl" in e)), "recording carried payload/source");
      note(`recorded ${ev.length} streaming events`);
    } finally { await replay.destroy(); }
  });

  // 31 — M26 replay applies streaming events to a fresh world.
  await test("M26 replay", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    let bytes, events;
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const rec = world.scene.createRecorder({ mode: "state", checkpointInterval: 4 });
      await rec.start();
      center(world, [0, 0, 0]); await world.step(DT);
      await rec.stop(); bytes = await rec.export();
      const replay = await backend.loadRecording(bytes);
      events = replay.getStreamingEvents();
      await replay.destroy();
    } finally { await world.destroy(); }
    const { world: fresh } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      const result = fresh.__m29.applyRecordedEvents(events);
      assert(result.applied >= 1, "no streaming events applied on replay");
      const forged = events.map((e) => ({ ...e, wgsl: "fn evil(){}" }));
      let rejected = false;
      try { fresh.__m29.applyRecordedEvents(forged); } catch { rejected = true; }
      assert(rejected, "forged source-bearing streaming event was accepted");
      note(`replay applied=${result.applied} forged rejected`);
    } finally { await fresh.destroy(); }
  });

  // 32 — M27 rendering of live streaming scene.
  await test("M27 rendering", async () => {
    const device = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    const streamBackend = getDeviceBackend(device);
    assert(streamBackend.createStreamingWorld, "M27 device backend lacks M29 factory");
    const provider = m29MemoryProvider({ id: "render" });
    provider.seed("0,0,0", encoded("0,0,0", [
      body(1, 0, -6, 0, { mass: 0, shape: { type: "sphere", radius: 3 } }),
      body(2, -2, 3, 0, { velocity: [8, -2, 0] }),
      body(3, 0, 4, 0, { velocity: [-8, -2, 0] }),
      body(4, 2, 3, 0, { velocity: [4, -2, 0] }),
    ]));
    const world = streamBackend.createStreamingWorld({ regionSize: SIZE, activeRadius: 0, maxResidentRegions: 4 });
    let renderer, interop;
    try {
      world.registerRegionProvider(provider);
      world.setInterestPoint("player", { position: [0, 0, 0], priority: 100 });
      await world.updateStreaming();
      renderer = createRenderer({ device, canvas: canvas() });
      interop = createRenderInterop({ device, physics: attachSceneToDevice(world.scene, device), renderer });
      const before = await renderer.renderScene(interop, { validation: true, flush: true, capturePixels: true });
      for (let i = 0; i < 60; i++) { await world.step(DT); if (i % 10 === 0) await renderer.renderScene(interop, { validation: true, flush: true }); }
      const after = await renderer.renderScene(interop, { validation: true, flush: true, capturePixels: true });
      assert(before.pixels.checksum > 0 && (after.pixels.checksum !== before.pixels.checksum || after.pixels.nonClear !== before.pixels.nonClear),
        "streaming scene did not render changing physics");
      note(`render checksum ${before.pixels.checksum} -> ${after.pixels.checksum}`);
    } finally {
      try { interop?.destroy(); } catch { /* best effort */ }
      try { renderer?.destroy(); } catch { /* best effort */ }
      await world.destroy();
    }
  });

  // 33 — M27 zero-copy forward path preserved.
  await test("M27 zero-copy", async () => {
    const device = await initializeWebGPUDevice({ powerPreference: "high-performance" });
    const b = getDeviceBackend(device);
    const provider = m29ProceduralProvider({ id: "zero", objectsPerRegion: 1, regionSize: SIZE });
    const world = b.createStreamingWorld({ regionSize: SIZE, activeRadius: 0, maxResidentRegions: 2 });
    let renderer, interop;
    try {
      world.registerRegionProvider(provider);
      world.setInterestPoint("p", { position: [0, 0, 0], priority: 100 });
      await world.updateStreaming();
      renderer = createRenderer({ device, canvas: canvas() });
      interop = createRenderInterop({ device, physics: attachSceneToDevice(world.scene, device), renderer });
      for (let i = 0; i < 3; i++) { await world.step(DT); await renderer.renderScene(interop, { validation: true, flush: true }); }
      const c = interop.proof.counters;
      assert(c.hostReadbacks === 0 && c.simToRenderCopies === 0 && c.stagingCopies === 0 && c.validationErrors === 0,
        `zero-copy broken: ${JSON.stringify(c)}`);
      note(`readbacks=0 copies=0/0 validationErrors=0 uploads=${world.getStreamingStats().uploads}`);
    } finally {
      try { interop?.destroy(); } catch { /* best effort */ }
      try { renderer?.destroy(); } catch { /* best effort */ }
      await world.destroy();
    }
  });

  // 34 — M28 custom kernel on streamed objects.
  await test("M28 custom kernel", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      await world.scene.registerPhysicsKernel({
        id: "streamGravity", version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
        resources: [{ name: "rigid-bodies" }, { name: "rigid-forces" }],
        outputs: [{ channel: "rigid.linearForce" }], workgroupSize: [64], dispatch: "capacity",
        paramCount: 4, stateBytes: 64,
        source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  let b = m28RigidBodies[i];
  if (b.invMass <= 0.0) { return; }
  m28RigidForces[i] = vec4<f32>(0.0, -30.0, 0.0, 0.0);
}`,
      });
      const before = (await world.scene.getState()).bodies[0].posY;
      for (let i = 0; i < 6; i++) await world.step(DT);
      const after = (await world.scene.getState()).bodies[0].posY;
      assert(before - after > 1e-3, `kernel did not affect streamed body: ${before} -> ${after}`);
      note(`streamed kernel moved body Y ${before.toFixed(4)} -> ${after.toFixed(4)}`);
    } finally { await world.destroy(); }
  });

  // 35 — Kernel state survives unload/reload.
  await test("Kernel unload/reload", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      await world.scene.registerPhysicsKernel({
        id: "persistentKernel", version: 1, entryPoint: "m28Main", phases: ["force-contributions"],
        resources: [{ name: "rigid-bodies" }, { name: "user-params" }, { name: "rigid-forces" }],
        outputs: [{ channel: "rigid.linearForce" }], workgroupSize: [64], dispatch: "capacity",
        paramCount: 4, stateBytes: 64,
        source: `@compute @workgroup_size(64)
fn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28Global.count) { return; }
  m28RigidForces[i] = vec4<f32>(0.0, -m28Params[0], 0.0, 0.0);
}`,
      });
      await world.scene.updatePhysicsKernelParams("persistentKernel", [20]);
      await world.evictRegion([0, 0, 0]);
      center(world, [0, 0, 0]); await world.updateStreaming();
      const p = await world.scene.getKernelParams("persistentKernel");
      assert(p[0] === 20, `kernel params lost across region reload: ${p[0]}`);
      assert(world.scene.listPhysicsKernels().length === 1, "kernel registration lost");
      note(`kernel params preserved across unload/reload: ${p[0]}`);
    } finally { await world.destroy(); }
  });

  // 36 — Device loss safety.
  await test("Device loss", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      await world.scene.registerPhysicsKernel({
        id: "lossKernel", version: 1, entryPoint: "m28Main", phases: ["post-step"],
        resources: [{ name: "rigid-bodies" }], outputs: [], workgroupSize: [64], dispatch: "capacity",
        paramCount: 0, stateBytes: 64,
        source: `@compute @workgroup_size(64)\nfn m28Main(@builtin(global_invocation_id) gid: vec3<u32>) { let i = gid.x; if (i >= m28Global.count) { return; } let b = m28RigidBodies[i]; }`,
      });
      assert(world.scene.listPhysicsKernels().length === 1, "kernel not registered before loss");
      world.scene.__onDeviceLoss();
      assert(world.scene.listPhysicsKernels().length === 0, "kernel resources survived device loss");
      const r = await world.destroy();
      assert(r.destroyed === true, "world not released after device loss");
      note("device-loss path marked scene dead and released the world");
    } catch (e) { throw new Error(`device loss failed: ${e.message}`); }
  });

  // 37 — Scene destroy reclaims resources.
  await test("Scene destroy", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    center(world, [0, 0, 0]); await world.updateStreaming();
    const r = await world.destroy();
    assert(r.destroyed === true, "world destroy did not report destroyed");
    const r2 = await world.destroy();
    assert(r2.destroyed === true, "double destroy failed");
    note("world + scene destroyed idempotently");
  });

  // 38 — High-pressure streaming stays bounded.
  await test("High-pressure streaming", async () => {
    const provider = m29ProceduralProvider({ id: "pressure", objectsPerRegion: 6, regionSize: SIZE });
    const world = backend.createStreamingWorld({ regionSize: SIZE, activeRadius: 2, maxResidentRegions: 6, gpuMemoryBudgetBytes: 64 * 1024 * 1024 });
    try {
      world.registerRegionProvider(provider);
      for (let i = 0; i < 30; i++) {
        world.setInterestPoint("p", { position: [i * SIZE * 2, 0, 0], priority: 100 });
        await world.updateStreaming();
        const s = world.getStreamingStats();
        assert(s.activeRegions <= 6, `resident set grew to ${s.activeRegions}`);
        assert(s.gpuBytes <= s.gpuBudget, "GPU budget exceeded");
      }
      const s = world.getStreamingStats();
      note(`30 high-pressure commits, peak=${s.peakResidentRegions}, gpuBytes=${s.gpuBytes}, violations=${s.budgetViolations}`);
    } finally { await world.destroy(); }
  });

  // 39 — Clean restart has no stale references.
  await test("Clean restart", async () => {
    for (let i = 0; i < 3; i++) {
      const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]], { tag: `restart${i}` });
      center(world, [0, 0, 0]); await world.updateStreaming();
      await world.step(DT);
      assert(world.getPersistentObject(1).resident === true, `restart ${i} lost object`);
      await world.destroy();
    }
    note("3 create/stream/destroy cycles with no stale references");
  });

  // 40–43 — Stress profiles A–D.
  for (const profile of [
    { name: "Stress profile A — Small", regions: 16, radius: 1, resident: 8, steps: 8, perRegion: 4 },
    { name: "Stress profile B — Medium", regions: 256, radius: 1, resident: 16, steps: 12, perRegion: 5 },
    { name: "Stress profile C — Large", regions: 4096, radius: 0, resident: 8, steps: 4096, perRegion: 0, terrain: false },
    { name: "Stress profile D — Long traversal", regions: 1000, radius: 0, resident: 4, steps: 1000, perRegion: 2 },
  ]) {
    await test(profile.name, async () => {
      const provider = m29ProceduralProvider({ id: `stress-${profile.regions}`,
        objectsPerRegion: profile.perRegion, regionSize: SIZE, terrain: profile.terrain });
      const world = backend.createStreamingWorld({ regionSize: SIZE, activeRadius: profile.radius, maxResidentRegions: profile.resident });
      try {
        world.registerRegionProvider(provider);
        for (let i = 0; i < profile.steps; i++) {
          world.setInterestPoint("p", { position: [(i % profile.regions) * SIZE, 0, 0], priority: 100 });
          await world.updateStreaming();
        }
        const s = world.getStreamingStats();
        assert(s.activeRegions <= profile.resident, `stress ${profile.regions}: active set ${s.activeRegions} exceeded ${profile.resident}`);
        assert(s.peakResidentRegions <= profile.resident, "peak resident exceeded cap");
        assert(s.peakResidentRegions > 0 && !!s.streamingHash, "stress run produced no streaming state");
        assert(s.cpuCacheBytes <= s.cpuBudget && s.gpuBytes <= s.gpuBudget, "budget exceeded during stress");
        assert(s.commitSequence >= profile.steps, `expected ${profile.steps} commits, got ${s.commitSequence}`);
        note(`${profile.name}: addressable=${profile.regions} commits=${s.commitSequence} peak=${s.peakResidentRegions} bytes=${s.bytesLoaded} hash=${s.streamingHash}`);
      } finally { await world.destroy(); }
    });
  }

  // 44 — Serialization validation.
  await test("Serialization validation", async () => {
    const good = m29EncodeRegion({ key: "0,0,0", regionSize: SIZE, objects: [body(1, 0, 1, 0)] });
    const decoded = m29DecodeRegion(good.bytes);
    assert(decoded.record.objects[0].wid === 1 && decoded.digest === good.digest, "round-trip failed");
    const invalidVersion = new Uint8Array(good.bytes.slice(0)); new DataView(invalidVersion.buffer).setUint32(4, 99, true);
    rejects(() => m29DecodeRegion(invalidVersion.buffer), "unsupported version", /version/i);
    const mem = m29MemoryProvider({ id: "ser" }); mem.seed("0,0,0", good.bytes);
    assert(typeof (await mem.load("0,0,0")) === "object", "memory provider load failed");
    const ser = m29SerializedProvider({ id: "blob", blobs: [["0,0,0", good.bytes]] });
    await ser.load("0,0,0");
    note("versioned encode/decode, providers and validation verified");
  });

  // 45 — Provider interface and version compatibility.
  await test("Provider interface", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      assert(world.listRegionProviders().length === 1, "provider not listed");
      rejects(() => world.registerRegionProvider({ id: "bad" }), "invalid provider", /provider/i);
      rejects(() => world.registerRegionProvider(m29MemoryProvider({ id: "store-m" })), "duplicate provider", /already/i);
      world.unregisterRegionProvider("store-m");
      assert(world.listRegionProviders().length === 0, "provider not unregistered");
      note("provider register/list/unregister and validation verified");
    } finally { await world.destroy(); }
  });

  // 46 — Region version/generation rejection.
  await test("Region version/generation", async () => {
    const key = "0,0,0";
    const v1 = m29EncodeRegion({ key, regionSize: SIZE, generation: 1, objects: [body(1, 0, 1, 0)] });
    const v2 = m29EncodeRegion({ key, regionSize: SIZE, generation: 2, objects: [body(1, 0, 1, 0)] });
    assert(v1.digest !== v2.digest, "version change did not alter digest");
    const altered = new Uint8Array(v1.bytes.slice(0)); altered[altered.length - 1] ^= 0x40;
    rejects(() => m29DecodeRegion(altered.buffer), "tampered payload", /digest|JSON/i);
    note(`v1=${v1.digest} v2=${v2.digest}`);
  });

  // 47 — Predictive prefetch.
  await test("Interest predictive prefetch", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      world.setInterestPoint("p", { position: [0, 0, 0], velocity: [SIZE * 20, 0, 0], priority: 100, predictSteps: 4 });
      await world.updateStreaming();
      const requested = world.getEvents().filter((e) => e.action === "region-requested").map((e) => e.key);
      assert(requested.some((k) => k !== "0,0,0"), `no predictive regions requested: ${requested}`);
      note(`predictive requests=${requested.join("|")}`);
    } finally { await world.destroy(); }
  });

  // 48 — Streaming hash extension.
  await test("Streaming hash extension", async () => {
    const { world } = await memoryWorld(backend, [
      ["0,0,0", [body(1, 0, 1, 0)]], ["1,0,0", [body(2, SIZE, 1, 0)]],
    ]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const h1 = world.getStreamingHash();
      center(world, [SIZE, 0, 0]); await world.updateStreaming();
      const h2 = world.getStreamingHash();
      assert(h1 !== h2, "streaming hash ignored residency changes");
      await world.rebaseOrigin([4, 0, 0]);
      assert(world.getStreamingHash() !== h2, "streaming hash ignored origin rebase");
      note(`hash changed on residency and origin: ${h1} -> ${h2}`);
    } finally { await world.destroy(); }
  });

  // B2/B5 — network provider primitives and expanded memory accounting.
  await test("Network provider manifest and integrity", async () => {
    const mp = await import("../../platform/web/m29_network_provider.js?m29_net=1");
    const manifest = { format: "physx-web-m29-http-region-v1", version: 1,
      regions: { "0,0,0": { bytes: 4, digest: "sha256:test" } } };
    const parsed = mp.m29ParseManifest(JSON.stringify(manifest));
    assert(parsed.regions["0,0,0"].bytes === 4, "manifest parse failed");
    let rejected = false;
    try { mp.m29ParseManifest('{"format":"bad"}'); } catch { rejected = true; }
    assert(rejected, "invalid manifest accepted");
    const digest = await mp.m29ContentDigest(new Uint8Array([1, 2, 3, 4]).buffer);
    assert(digest.startsWith("sha256:") || digest.startsWith("fnv1a:"), `invalid digest ${digest}`);
    const provider = mp.m29CreateNetworkProvider({ id: "net", baseUrl: "/none", retries: 0 });
    assert(provider.kind === "network" && provider.stats.bytesDownloaded === 0, "invalid provider state");
    note(`network primitives: manifest ok digest=${digest.slice(0, 16)}`);
  });

  await test("Expanded engine-owned memory accounting", async () => {
    const { world } = await memoryWorld(backend, [["0,0,0", [body(1, 0, 1, 0)]]]);
    try {
      center(world, [0, 0, 0]); await world.updateStreaming();
      const s = world.getStreamingStats();
      const m = s.memory;
      assert(m && typeof m === "object", "memory accounting block missing");
      assert(Number.isFinite(m.enginePhysicsBytes) && Number.isFinite(m.regionCacheBytes) &&
        Number.isFinite(m.totalEngineOwnedBytes), `invalid memory numbers: ${JSON.stringify(m)}`);
      assert(m.totalEngineOwnedBytes === m.enginePhysicsBytes + m.regionCacheBytes, "accounting mismatch");
      assert(m.note.includes("not observable"), "browser/driver total falsely claimed");
      note(`memory: physics=${(m.enginePhysicsBytes/1024).toFixed(1)}KiB cache=${(m.regionCacheBytes/1024).toFixed(1)}KiB`);
    } finally { await world.destroy(); }
  });
}
const M29_MAGIC_OFFSET = 0;
