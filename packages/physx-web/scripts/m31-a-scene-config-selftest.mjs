/** M31.A deterministic self-test: declarative scene configuration.
 *
 *  This is a PROTOCOL test, not a physics test. It transpiles `scene-config.ts`
 *  with the locally installed TypeScript compiler into a temp dir and injects a
 *  deterministic `createPhysics` test double through a stub `session.js`. The
 *  double records calls and returns canned handles; it performs no physics. The
 *  assertions verify validation, shape routing, descriptor projection, handle
 *  views, velocity application, fail-closed cleanup and alias identity — WITHOUT
 *  loading a backend and WITHOUT claiming a real WebGPU/WASM/native frame.
 *
 *  Run: `node scripts/m31-a-scene-config-selftest.mjs` from packages/physx-web/.
 */

import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const ts = require("../node_modules/typescript/lib/typescript.js");

function transpile(file) {
  const source = readFileSync(join(root, "src", file), "utf8");
  return ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const tmp = mkdtempSync(join(tmpdir(), "m31-a-scene-"));
writeFileSync(join(tmp, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(join(tmp, "scene-config.js"), transpile("scene-config.ts"));
// Injection seam: the production module imports createPhysics from ./session.js.
// The test double is supplied per-check by the driver, never by production code.
writeFileSync(join(tmp, "session.js"), `
export async function createPhysics(options) {
  const factory = globalThis.__M31_A_SCENE_SESSION_FACTORY__;
  if (!factory) throw new Error("no injected session double");
  return factory(options);
}
`);
const mod = await import(pathToFileURL(join(tmp, "scene-config.js")).href);

let failures = 0;
function assert(condition, message) { if (!condition) throw new Error(message); }
async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}

const HANDLE = (n) => ({ id: n, generation: 1, kind: "dynamic" });

/** Recording session double: no physics is executed. */
function makeSession() {
  const calls = [];
  let n = 0;
  const add = (kind) => async (desc) => {
    calls.push([kind, desc]);
    n += 1;
    return HANDLE(n);
  };
  const session = {
    calls,
    addBox: add("addBox"),
    addSphere: add("addSphere"),
    addCapsule: add("addCapsule"),
    addGroundPlane: add("addGroundPlane"),
    setVelocity: async (h, v) => { calls.push(["setVelocity", h, v]); },
    dispose: async () => { calls.push(["dispose"]); },
  };
  return session;
}

function inject(options, session) {
  const seen = [];
  globalThis.__M31_A_SCENE_SESSION_FACTORY__ = (opts) => { seen.push(opts); return session; };
  return seen;
}
function clearInject() { delete globalThis.__M31_A_SCENE_SESSION_FACTORY__; }

const valid = {
  gravity: [0, -9.81, 0],
  backend: "scalar-wasm",
  entities: [
    { id: "box", shape: { kind: "box", halfExtents: [1, 2, 3] }, position: [0, 1, 0], mode: "dynamic", mass: 4, velocity: [1, 0, 0] },
    { id: "ball", shape: { kind: "sphere", radius: 0.5 }, rotation: [0, 0, 0, 1] },
    { shape: { kind: "capsule", radius: 0.25, halfHeight: 1 } },
    { id: "floor", shape: { kind: "ground" } },
  ],
};

// ---- pure validation -------------------------------------------------------
await check("validateScene: valid config returns a frozen empty problem list", () => {
  const result = mod.validateScene(valid);
  assert(Array.isArray(result), "result is not an array");
  assert(result.length === 0, `unexpected problems: ${JSON.stringify(result)}`);
  assert(Object.isFrozen(result), "problem list is not frozen");
  return "0 problems, frozen";
});

await check("validateScene: rejects malformed configs without creating a session", async () => {
  const bad = [
    null,
    { entities: "nope" },
    { gravity: [0, Number.NaN, 0], entities: [] },
    { entities: [{ shape: { kind: "box", halfExtents: [0, 1, 1] } }] },
    { entities: [{ shape: { kind: "sphere", radius: -1 } }] },
    { entities: [{ shape: { kind: "capsule", radius: 1, halfHeight: -1 } }] },
    { entities: [{ shape: { kind: "cone", radius: 1 } }] },
    { entities: [{ id: "x", shape: { kind: "ground" } }, { id: "x", shape: { kind: "ground" } }] },
    { entities: [{ shape: { kind: "ground" }, position: [1, 2] }] },
    { entities: [{ shape: { kind: "ground" }, rotation: [0, 0, 0] }] },
    { entities: [{ shape: { kind: "ground" }, mass: 0 }] },
    { entities: [{ shape: { kind: "ground" }, velocity: [1, 2] }] },
  ];
  const session = makeSession();
  const seen = inject({}, session);
  for (const config of bad) {
    const problems = mod.validateScene(config);
    assert(problems.length > 0, `accepted invalid config: ${JSON.stringify(config)}`);
  }
  let thrown = null;
  try { await mod.buildScene(bad[0]); } catch (e) { thrown = e; }
  assert(thrown instanceof TypeError, `buildScene invalid config threw ${thrown && thrown.name}`);
  assert(seen.length === 0, "createPhysics called for an invalid config");
  clearInject();
  return `${bad.length} rejected; createPhysics not called`;
});

// ---- session construction / options forwarding -----------------------------
await check("buildScene: creates exactly one session and forwards typed options", async () => {
  const session = makeSession();
  const opts = inject({}, session);
  const device = { fake: "device" };
  const nativeHost = { kind: "native-cuda" };
  const wasmFactory = () => {};
  const built = await mod.buildScene({ ...valid, device, nativeHost, wasmFactory });
  clearInject();
  assert(opts.length === 1, `createPhysics called ${opts.length} times`);
  assert(opts[0].backend === "scalar-wasm" && JSON.stringify(opts[0].gravity) === "[0,-9.81,0]",
    `options not forwarded: ${JSON.stringify(opts[0])}`);
  assert(opts[0].device === device && opts[0].nativeHost === nativeHost && opts[0].wasmFactory === wasmFactory,
    "device / nativeHost / wasmFactory not forwarded");
  assert(built.session === session, "BuiltScene.session is not the injected session");
  return "one createPhysics call; all options forwarded";
});

// ---- shape routing / descriptor projection ---------------------------------
await check("buildScene: routes each shape through its real session method", async () => {
  const session = makeSession();
  inject({}, session);
  await mod.buildScene(valid);
  clearInject();
  const byKind = (k) => session.calls.filter((c) => c[0] === k);
  assert(byKind("addBox").length === 1 && byKind("addSphere").length === 1
    && byKind("addCapsule").length === 1 && byKind("addGroundPlane").length === 1,
    `shape routing wrong: ${JSON.stringify(session.calls.map((c) => c[0]))}`);
  const box = byKind("addBox")[0][1];
  assert(JSON.stringify(box.halfExtents) === "[1,2,3]" && JSON.stringify(box.position) === "[0,1,0]"
    && box.mode === "dynamic" && box.mass === 4, `box descriptor: ${JSON.stringify(box)}`);
  const sphere = byKind("addSphere")[0][1];
  assert(sphere.radius === 0.5 && JSON.stringify(sphere.rotation) === "[0,0,0,1]",
    `sphere descriptor: ${JSON.stringify(sphere)}`);
  const capsule = byKind("addCapsule")[0][1];
  assert(capsule.radius === 0.25 && capsule.halfHeight === 1, `capsule descriptor: ${JSON.stringify(capsule)}`);
  for (const [, desc] of session.calls.filter((c) => c.length === 2 && c[0].startsWith("add"))) {
    assert(!("metadata" in desc), "advisory metadata leaked into a body descriptor");
  }
  return "box/sphere/capsule/ground routed once each; metadata not authoritative";
});

// ---- handle views / velocity / dispose -------------------------------------
await check("buildScene: frozen handle views, velocity, idempotent dispose delegation", async () => {
  const session = makeSession();
  inject({}, session);
  const built = await mod.buildScene(valid);
  clearInject();
  assert(Object.isFrozen(built.handles) && Object.isFrozen(built.byIndex), "handle views are not frozen");
  assert(built.byIndex.length === 4, `byIndex length ${built.byIndex.length}`);
  assert(Object.keys(built.handles).join(",") === "box,ball,floor", "named handle map wrong");
  assert(built.handles.box === built.byIndex[0] && built.handles.ball === built.byIndex[1]
    && built.handles.floor === built.byIndex[3], "handle views diverged from session handles");
  const vel = session.calls.find((c) => c[0] === "setVelocity");
  assert(vel && vel[1] === built.handles.box && JSON.stringify(vel[2]) === "[1,0,0]",
    `velocity not applied: ${JSON.stringify(vel)}`);
  await built.dispose();
  assert(session.calls.filter((c) => c[0] === "dispose").length === 1, "dispose not delegated once");
  return "handles keyed by id, velocity via setVelocity, dispose delegated";
});

// ---- failure cleanup -------------------------------------------------------
await check("buildScene: a failing add disposes the session and propagates", async () => {
  const session = makeSession();
  session.addSphere = async () => { throw new Error("add boom"); };
  inject({}, session);
  let thrown = null;
  try { await mod.buildScene(valid); } catch (e) { thrown = e; }
  clearInject();
  assert(thrown && thrown.message === "add boom", `error not propagated: ${thrown && thrown.message}`);
  assert(session.calls.filter((c) => c[0] === "dispose").length === 1, "failed build leaked its session");
  return "session disposed exactly once on failure";
});

// ---- alias identity --------------------------------------------------------
await check("createSceneFromConfig is the same buildScene route", () => {
  assert(mod.createSceneFromConfig === mod.buildScene, "alias diverged from buildScene");
  assert(typeof mod.validateScene === "function", "validateScene is not callable");
  return "alias identity holds; no second scene manager";
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\nm31-a-scene-config-selftest: ${failures === 0 ? "PASS" : "FAIL"} (${failures} failure(s)).`);
if (failures > 0) process.exit(1);
