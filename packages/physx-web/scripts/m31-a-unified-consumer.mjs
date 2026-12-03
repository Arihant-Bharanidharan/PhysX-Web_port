// M31.A OPERATION APEX — clean-consumer demo (Lane D).
//
// This file has two phases:
//   1. PARENT (this process): create a fresh temp project, install the canonical
//      tarball with npm, write the consumer below into that project, and spawn
//      it as a child process. The parent uses Node builtins only.
//   2. CHILD (generated consumer.mjs): a single public import of PhysX and Node
//      builtins only. It exercises real, headless-callable routes through flat
//      public paths and prints PASS / FAIL / NOT-DEMONSTRABLE lines.
//
// Two phases are required: ESM bare imports resolve relative to the importing
// file, so a bare "physx-web" import only works after the file lives inside the
// fresh consumer project (with node_modules present).
//
// Usage: node packages/physx-web/scripts/m31-a-unified-consumer.mjs
// Optional env: PHYSX_TARBALL (default build/npm/physx-web-0.1.0.tgz),
//               M31A_APEX_TMP (default D:\TEMP\opencode\apex).
// One GPU-heavy process max; PHYSX_GATE_BELOW_NORMAL=1 is set for every child.

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

function runParent() {
  // ------------------------------------------------------------------ PARENT
  const base = process.env.M31A_APEX_TMP || join("D:\\TEMP", "opencode", "apex");
  mkdirSync(base, { recursive: true });
  const workspace = mkdtempSync(join(base, "consumer-"));
  const tarball = process.env.PHYSX_TARBALL
    || resolve(dirname(SELF), "..", "..", "..", "build", "npm", "physx-web-0.1.0.tgz");
  const env = { ...process.env, PHYSX_GATE_BELOW_NORMAL: "1" };
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";

  writeFileSync(
    join(workspace, "package.json"),
    JSON.stringify({ name: "m31-a-unified-consumer", version: "1.0.0", private: true, type: "module" }, null, 2) + "\n",
  );
  console.log("[parent] workspace " + workspace);
  console.log("[parent] tarball  " + tarball);

  // On Windows, npm.cmd needs shell:true; normalize the tarball path so the
  // shell does not mangle backslashes.
  const installTarball = tarball.replace(/\\/g, "/");
  const install = spawnSync(
    npm,
    ["install", installTarball, "--no-audit", "--no-fund", "--loglevel=error"],
    { cwd: workspace, env, encoding: "utf8", windowsHide: true, shell: process.platform === "win32" },
  );
  if (install.stdout) process.stdout.write("[npm] " + String(install.stdout).trim() + "\n");
  if (install.stderr) process.stderr.write("[npm] " + String(install.stderr).trim() + "\n");
  console.log("[parent] npm install exit " + install.status);
  if (install.error) console.error("[parent] npm install error " + String(install.error));
  if (install.status !== 0) process.exit(install.status ?? 1);

  const consumerPath = join(workspace, "consumer.mjs");
  writeFileSync(consumerPath, CONSUMER_SOURCE);
  const run = spawnSync(process.execPath, ["consumer.mjs"], {
    cwd: workspace,
    env: { ...env, M31A_UNIFIED_CONSUMER_CHILD: "1" },
    stdio: "inherit",
    windowsHide: true,
  });
  console.log("[parent] child exit " + run.status);
  process.exit(run.status ?? 1);
}

// ----------------------------------------------- CHILD SOURCE (generated file)
// Kept as a string so the parent can write it verbatim into the fresh consumer.
// The generated file contains exactly one public package import.
const CONSUMER_SOURCE = String.raw`// GENERATED — clean consumer. Single public import, flat routes only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { PhysX } from "physx-web";

// Resolve the real vendored WASM from the installed package root. The exports
// map intentionally omits ./dist/*, so derive asset paths from package.json.
const require = createRequire(import.meta.url);
const packageRoot = dirname(require.resolve("physx-web/package.json"));
const gluePath = join(packageRoot, "dist", "vendor", "wasm", "physx-web.js");
const wasmPath = join(packageRoot, "dist", "vendor", "wasm", "physx-web.wasm");
async function wasmFactory() {
  const glue = await import(pathToFileURL(gluePath).href);
  const wasmBinary = await readFile(wasmPath);
  return glue.default({ wasmBinary });
}

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log("PASS  " + name);
  } catch (error) {
    fail += 1;
    console.error("FAIL  " + name);
    console.error("      " + String(error && error.stack ? error.stack.split("\n").slice(0, 3).join(" | ") : error));
  }
}
async function refuses(name, fn, expectedName, pattern) {
  await check(name, async () => {
    let thrown;
    try { await fn(); } catch (error) { thrown = error; }
    assert.ok(thrown, "expected a rejection, none was thrown");
    assert.equal(thrown.name, expectedName, "expected " + expectedName + ", got " + thrown.name + ": " + thrown.message);
    if (pattern) assert.match(thrown.message, pattern);
  });
}
function notDemo(name, why) {
  console.log("NOT-DEMONSTRABLE  " + name + " — " + why);
}

// 1. Public facade shape (flat routes present in the canonical tarball).
await check("facade: version and flat public namespaces", () => {
  assert.equal(PhysX.version, "0.1.0");
  for (const ns of ["simple", "physics", "rigid", "collision", "geometry", "navigation", "chemistry", "project", "editor", "diagnostics", "raw", "access"]) {
    assert.ok(PhysX[ns] && typeof PhysX[ns] === "object", "missing namespace " + ns);
  }
  for (const route of [PhysX.simple.createWorld, PhysX.physics.create, PhysX.rigid.addSphere, PhysX.collision.raycast, PhysX.geometry.manifold, PhysX.navigation.generators, PhysX.chemistry.capabilitiesFor, PhysX.project.createStore, PhysX.editor.create, PhysX.raw.call]) {
    assert.equal(typeof route, "function");
  }
});

// 1b. M31.A nested alias identity — the published tarball must resolve the
// SAME frozen route objects through nested paths as through flat paths. This
// proves the full namespace architecture from a single public PhysX import;
// it is not a source-tree check, it runs against the freshly installed package.
await check("published tarball: nested alias identity + scene config routes", () => {
  assert.strictEqual(PhysX.physics.rigid, PhysX.rigid);
  assert.strictEqual(PhysX.physics.collision, PhysX.collision);
  assert.strictEqual(PhysX.graphics.lighting, PhysX.lighting);
  assert.strictEqual(PhysX.graphics.denoising.oidn, PhysX.oidn);
  assert.strictEqual(PhysX.animation.skeleton.create, PhysX.animation.createAdvancedController);
  assert.strictEqual(PhysX.audio.spatial.create, PhysX.audio.createSpatial);
  assert.strictEqual(PhysX.editor.entities, PhysX.entities);
  assert.strictEqual(PhysX.entities.compose, PhysX.editor.composeEntity);
  for (const route of ["build", "validate", "fromConfig"]) {
    assert.equal(typeof PhysX.physics.scene[route], "function", "scene." + route);
  }
});

// 2. Discovery + capability inventory (exposure separated from verification).
await check("discovery: three real backends, fail-closed reasons", async () => {
  const reports = await PhysX.physics.discoverBackends();
  assert.deepEqual(reports.map((r) => r.selection).sort(), ["native", "wasm", "webgpu"]);
  assert.equal(reports.find((r) => r.selection === "native").available, false);
  assert.equal(reports.find((r) => r.selection === "wasm").available, true);
  const caps = PhysX.diagnostics.capabilities();
  assert.equal(caps.format, "physx-web-capability-inventory-v1");
  assert.ok(caps.entries.length >= 30, "inventory has " + caps.entries.length + " entries");
  assert.ok(caps.gateMarkers.length > 0);
});
await refuses("explicit webgpu fails closed in Node (no silent CPU downgrade)",
  () => PhysX.physics.create({ backend: "webgpu", wasmFactory }),
  "BackendUnavailableError", /No silent downgrade/);
await refuses("explicit native without host fails closed",
  () => PhysX.physics.create({ backend: "native", wasmFactory }),
  "BackendUnavailableError", /nativeHost/);

// 3. Real WASM physics session through flat SIMPLE / RIGID / COLLISION routes.
let session;
await check("WASM session: bodies, gravity step, raycast, serialize", async () => {
  session = await PhysX.physics.create({ backend: "auto", wasmFactory });
  assert.equal(session.backend, "cpu-wasm");
  assert.equal(session.backendDetail.available, true);
  const ground = await PhysX.simple.addGround(session);
  const sphere = await PhysX.rigid.addSphere(session, { position: [0, 5, 0], radius: 1, mode: "dynamic", mass: 1 });
  const box = await PhysX.rigid.addBox(session, { position: [3, 2, 0], halfExtents: [0.5, 0.5, 0.5], mode: "dynamic" });
  assert.equal(ground.kind, "plane");
  assert.equal(sphere.kind, "sphere");
  assert.equal(box.kind, "box");
  const before = await PhysX.simple.getBodies(session);
  assert.equal(before.length, 3);
  const y0 = before.find((b) => b.kind === "sphere").position[1];
  for (let i = 0; i < 30; i += 1) await PhysX.simple.step(session);
  const y1 = (await PhysX.simple.getBodies(session)).find((b) => b.kind === "sphere").position[1];
  assert.ok(y1 < y0 - 0.01, "sphere did not fall: " + y0 + " -> " + y1);
  const hit = await PhysX.collision.raycast(session, [0, 10, 0], [0, -10, 0]);
  assert.ok(hit && hit.hit === true, "vertical ray should hit a body");
  const bytes = await session.serialize();
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0);
});
await refuses("removed body handle is stale (generation-checked)", async () => {
  const s = await PhysX.physics.create({ backend: "wasm", wasmFactory });
  const b = await PhysX.rigid.addSphere(s, { position: [0, 5, 0] });
  await s.removeBody(b);
  try { await PhysX.rigid.setVelocity(s, b, [0, 0, 0]); } finally { await s.dispose(); }
}, "StaleHandleError", /stale or foreign handle/);

// 4. Chemistry: verified masks exposed, unverified capabilities refused.
let chemCaps;
await check("chemistry: constants, verified masks, withheld NATIVE_GPU bits", async () => {
  const chem = await PhysX.chemistry.advanced();
  chemCaps = chem.PXW_CHEM_CAPS;
  assert.equal(chem.PXW_CHEM_BACKEND.NATIVE_GPU, 1);
  assert.equal(chem.PXW_CHEM_BACKEND.CANTERA_ORACLE, 4);
  const masks = PhysX.diagnostics.capabilities().chemistryMasks;
  assert.equal(masks.NATIVE_GPU, 0x280d);
  assert.equal(masks.CANTERA_ORACLE, 0x1fdf);
  const native = PhysX.chemistry.capabilitiesFor(1);
  assert.equal(native.caps, 0x280d);
  assert.ok((native.caps & chemCaps.DEVICE_BUFFER_ABI) === chemCaps.DEVICE_BUFFER_ABI);
  for (const name of ["THERMO", "JACOBIAN", "CONST_VOLUME_REACTOR", "SENSITIVITY", "ENERGY_EXCHANGE"]) {
    assert.ok(native.withheld.includes(name), "NATIVE_GPU must withhold " + name);
  }
  const oracle = PhysX.chemistry.capabilitiesFor(4);
  assert.equal(oracle.caps, 0x1fdf);
  assert.ok((oracle.caps & chemCaps.JACOBIAN) === chemCaps.JACOBIAN);
  assert.ok(PhysX.chemistry.status().includes("CANTERA_ORACLE"));
});
await refuses("chemistry refuses withheld NATIVE_GPU THERMO",
  () => PhysX.chemistry.assertCapability(1, chemCaps.THERMO),
  "CapabilityError", /THERMO/);
await refuses("chemistry create refuses withheld ENERGY_EXCHANGE",
  () => PhysX.chemistry.create({ backend: 1, requiredCaps: chemCaps.ENERGY_EXCHANGE, bridge: {} }),
  "CapabilityError", /ENERGY_EXCHANGE/);

// 5. Geometry: real manifold-3d unit cube (no JS physics/mesh fallback).
await check("geometry: real manifold-3d unit cube", async () => {
  assert.equal(typeof PhysX.geometry.createEngine, "function");
  const mod = await PhysX.geometry.manifold();
  const man = await (mod.default ?? mod)();
  man.setup();
  const V = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1];
  const I = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 3,7,6, 3,6,2, 1,2,6, 1,6,5, 0,4,7, 0,7,3];
  const cube = man.Manifold.ofMesh({ numProp: 3, vertProperties: Float32Array.from(V), triVerts: Uint32Array.from(I) });
  assert.equal(cube.status(), "NoError");
  assert.equal(cube.volume(), 1);
  assert.equal(cube.surfaceArea(), 6);
  const mesh = cube.getMesh();
  assert.equal(mesh.vertProperties.length / 3, 8);
  assert.equal(mesh.triVerts.length / 3, 12);
  cube.delete();
});

// 6. Navigation: real Recast navmesh builds and queries a walkable ground plane.
await check("navigation: real Recast navmesh build + query", async () => {
  assert.equal(typeof PhysX.navigation.create, "function");
  const core = await PhysX.navigation.recast();
  const gen = await PhysX.navigation.generators();
  await core.init();
  const positions = Float32Array.from([-5,0,-5, 5,0,-5, 5,0,5, -5,0,5]);
  const indices = Uint32Array.from([0,2,1, 0,3,2]);
  const cfg = { cs: 0.5, ch: 0.2, walkableHeight: 1, walkableClimb: 1, walkableRadius: 0.2, borderSize: 0 };
  const result = gen.generateSoloNavMesh(positions, indices, cfg);
  assert.equal(result.success, true, String(result.error));
  assert.ok(result.navMesh);
  const query = new core.NavMeshQuery(result.navMesh);
  const point = query.findClosestPoint({ x: 0, y: 0, z: 0 });
  assert.equal(point.success, true);
  assert.ok(Math.abs(point.point.x) < 0.5 && Math.abs(point.point.z) < 0.5);
  query.destroy();
});

// 7. Project store: injected OPFS + injected SHA-256 digest; fail-closed backend.
await check("project store: injected OPFS + digest round-trip", async () => {
  const files = new Map();
  const handleFor = (name) => ({
    getFile: async () => ({
      arrayBuffer: async () => {
        const bytes = files.get(name);
        const ab = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(ab).set(bytes);
        return ab;
      },
    }),
    createWritable: async () => ({
      write: async (data) => { files.set(name, new Uint8Array(data)); },
      close: async () => {},
    }),
  });
  const directory = {
    getFileHandle: async (name, options) => {
      if (!files.has(name) && !(options && options.create)) throw new Error("ENOENT " + name);
      if (!files.has(name)) files.set(name, new Uint8Array());
      return handleFor(name);
    },
    removeEntry: async (name) => { files.delete(name); },
    async *entries() { for (const name of Array.from(files.keys())) yield [name, handleFor(name)]; },
  };
  const digest = (bytes) => createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  const store = await PhysX.project.createStore({
    backend: "opfs",
    digest,
    platform: { navigator: { storage: { getDirectory: async () => directory } } },
  });
  const saved = await store.save("demo-project", { scene: { bodies: 2 } });
  assert.equal(saved.name, "demo-project");
  assert.match(saved.digest, /^[0-9a-f]{64}$/);
  const loaded = await store.load("demo-project");
  assert.equal(loaded.json().scene.bodies, 2);
  assert.equal((await store.list()).length, 1);
  assert.equal(store.getStatus().backend, "opfs");
  assert.equal(store.getStatus().opfsAvailable, true);
  assert.equal(await store.delete("demo-project"), true);
  assert.equal((await store.list()).length, 0);
});
await refuses("project store: explicit indexeddb fails closed when absent",
  () => PhysX.project.createStore({ backend: "indexeddb" }),
  "ProjectCapabilityError", /indexeddb/);

// 8. Editor: stable handles, transaction/undo/redo, timeline, versioned bake.
let editor;
await check("editor: handles, transaction, serialize, timeline, bake", async () => {
  editor = await PhysX.editor.create({ backend: "wasm", wasmFactory });
  assert.equal(typeof editor.createBody, "function");
  const h1 = editor.createBody({ position: [0, 5, 0], radius: 1 });
  assert.ok(Number.isSafeInteger(h1.generation) && h1.generation > 0, "handle generation is an opaque positive owner token");
  assert.equal(Object.isFrozen(h1), true);
  const g0 = editor.generation;
  editor.beginTransaction("add-box");
  const h2 = editor.createBody({ position: [3, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
  editor.commitTransaction();
  assert.ok(editor.generation > g0, "commit must bump generation");
  assert.equal(editor.document.scene.bodies.some((b) => b.handle.id === h2.id), true);
  editor.undo();
  assert.equal(editor.document.scene.bodies.some((b) => b.handle.id === h2.id), false);
  editor.redo();
  assert.equal(editor.document.scene.bodies.some((b) => b.handle.id === h2.id), true);
  const doc = editor.serialize();
  assert.equal(doc.format, "physx-web-editor");
  assert.equal(doc.version, 1);
  await editor.seek(2);
  assert.equal(editor.document.timeline.frame, 2);
  const bytes = await editor.bake(0, 2);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "PXWB");
});
await check("dispose: editor and WASM session refuse further work", async () => {
  await editor.dispose();
  await assert.rejects(() => editor.seek(0), (e) => e.name === "CapabilityError" && /disposed/.test(e.message));
  await PhysX.simple.dispose(session);
  await assert.rejects(() => PhysX.simple.step(session), (e) => e.name === "CapabilityError" && /disposed/.test(e.message));
});

// 9. Raw tier: a real lazy vendored module loads and a pure upstream method
// is invoked through the public facade (no GPU device needed).
await check("raw: lazy chemistry module + raw.call of pxwChemStatus", async () => {
  const mod = await PhysX.raw.modules.chemistry();
  assert.equal(typeof mod.pxwChemStatus, "function");
  const text = await PhysX.raw.call(PhysX.raw.modules.chemistry, "pxwChemStatus");
  assert.equal(typeof text, "string");
  assert.match(text, /CANTERA_ORACLE/);
  // The raw render-interop module also loads lazily and exposes the M27 device
  // entry point; we only assert exposure here, not a GPU-backed call.
  const interop = await PhysX.raw.modules.renderInterop();
  assert.equal(typeof interop.initializeWebGPUDevice, "function");
});

// 10. Honest boundaries: exposed but not demonstrable in headless Node.
notDemo("WebGPU rendering / graphics frames", "needs a real browser canvas + shared GPUDevice; Node has no WebGPU adapter");
notDemo("pathtracing / reconstruction / OIDN", "needs a WebGPU device and real rendered frames");
notDemo("volumetric clouds", "upstream three-clouds WebGPU node graph needs a rendered frame");
notDemo("atmospheric transport", "upstream three-atmosphere WebGPU node needs a rendered frame");
notDemo("contact shadows / cinematic passes", "need a real Three.js WebGPURenderer frame");
notDemo("audio spatial / mixer buses", "Web Audio AudioContext is a browser global absent in Node");
notDemo("acoustics propagation", "needs OfflineAudioContext ConvolverNode rendering");
notDemo("advanced animation IK / state machine", "needs a Three.js scene graph and real skeleton in a browser");
notDemo("chemical reactor (Cantera)", "Node-only bridge; no mechanism or reactor was executed here");
notDemo("native CUDA physics", "binary execution is covered by verify-native-node-host.mjs against a freshly built package; this non-native consumer fixture has no platform addon");
notDemo("joints / vehicles", "MISSING BINDING; RAW upstream access only");
notDemo("destruction (Blast)", "BACKEND UNSUPPORTED in the browser/WASM port");

console.log("");
console.log("m31-a-unified-consumer: " + pass + "/" + (pass + fail) + " checks passed (exit " + (fail ? 1 : 0) + ")");
process.exit(fail ? 1 : 0);
`;

if (process.env.M31A_UNIFIED_CONSUMER_CHILD !== "1") runParent();
