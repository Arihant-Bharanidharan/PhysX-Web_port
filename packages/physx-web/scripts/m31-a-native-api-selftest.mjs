/** M31.A Lane-A deterministic self-test: native authoring delegation.
 *
 *  This is a PROTOCOL test, not a physics test. It transpiles the two owned
 *  TypeScript modules (native-session.ts + errors.ts) with the locally
 *  installed TypeScript compiler and loads them from a temp dir. A deterministic
 *  host "test double" records calls and returns canned handles; it performs no
 *  physics. The assertions verify that the public PhysicsSession routes
 *  delegate to an injected native host, fail closed when a method is absent,
 *  validate handles, probe capabilities, and guard disposal — WITHOUT any JS
 *  physics fallback and without claiming a real native/CUDA verification.
 *
 *  Run: `node scripts/m31-a-native-api-selftest.mjs` from packages/physx-web/.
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
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

const tmp = mkdtempSync(join(tmpdir(), "m31-a-native-"));
writeFileSync(join(tmp, "package.json"), JSON.stringify({ type: "module" }));
for (const file of ["errors.ts", "native-session.ts"]) {
  writeFileSync(join(tmp, file.replace(/\.ts$/, ".js")), transpile(file));
}
const modUrl = (name) => pathToFileURL(join(tmp, name)).href;
const ns = await import(modUrl("native-session.js"));
const errs = await import(modUrl("errors.js"));

let failures = 0;
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}

const BODY = (id) => ({ id, generation: 1, kind: "dynamic" });
const CHECKPOINT = (id) => ({ id, generation: 1 });
const DETAIL = { kind: "native-cuda", available: false, selection: "native" };

/** Deterministic host double: records calls, returns canned values, no physics. */
function makeHost(overrides = {}) {
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const host = {
    kind: "native-cuda",
    getCapabilities: async () => { calls.push(["getCapabilities"]); return { backend: "native-cuda", maxBodies: 4096 }; },
    createWorld: async (opts) => { calls.push(["createWorld", opts]); return 7; },
    step: async (w, dt) => { calls.push(["step", w, dt]); },
    destroyWorld: async (w) => { calls.push(["destroyWorld", w]); },
    raycast: (w, from, to) => { calls.push(["raycast", w, from, to]); return { hit: true, body: 1, position: [0, 0, 0], normal: [0, 1, 0], distance: 1 }; },
    getBodies: (w) => { calls.push(["getBodies", w]); return [BODY(1)]; },
    addBox: (w, d) => { calls.push(["addBox", w, d]); return BODY(2); },
    addSphere: (w, d) => { calls.push(["addSphere", w, d]); return BODY(3); },
    addCapsule: (w, d) => { calls.push(["addCapsule", w, d]); return BODY(4); },
    addGroundPlane: (w, d) => { calls.push(["addGroundPlane", w, d]); return BODY(5); },
    removeBody: (w, h) => { calls.push(["removeBody", w, h]); },
    setVelocity: (w, h, v) => { calls.push(["setVelocity", w, h, v]); },
    createCheckpoint: (w) => { calls.push(["createCheckpoint", w]); return CHECKPOINT(9); },
    restoreCheckpoint: (w, c) => { calls.push(["restoreCheckpoint", w, c]); },
    serialize: async (w) => { calls.push(["serialize", w]); return new Uint8Array([1, 2, 3]); },
    ...overrides,
  };
  return { host, calls };
}

// ---- host validation / fail-closed ----------------------------------------
await check("createNativeSession: missing / wrong-kind host => BackendUnavailableError", async () => {
  let e1 = null, e2 = null;
  try { await ns.createNativeSession(DETAIL, {}); } catch (e) { e1 = e; }
  try { await ns.createNativeSession(DETAIL, { nativeHost: { kind: "cpu-wasm" } }); } catch (e) { e2 = e; }
  assert(e1 instanceof errs.BackendUnavailableError, `missing host: ${e1 && e1.name}`);
  assert(e2 instanceof errs.BackendUnavailableError, `wrong kind: ${e2 && e2.name}`);
  assert(e1.selection === "native" && e2.selection === "native", "selection not 'native'");
  return `both threw ${e1.name} selection=${e1.selection}`;
});

await check("createNativeSession: getCapabilities/createWorld failures stay typed", async () => {
  let e1 = null, e2 = null;
  const h1 = makeHost({ getCapabilities: async () => { throw new Error("probe boom"); } });
  const h2 = makeHost({ createWorld: () => Number.NaN });
  try { await ns.createNativeSession(DETAIL, { nativeHost: h1.host }); } catch (e) { e1 = e; }
  try { await ns.createNativeSession(DETAIL, { nativeHost: h2.host }); } catch (e) { e2 = e; }
  assert(e1 instanceof errs.BackendUnavailableError, `probe: ${e1 && e1.name}`);
  assert(e2 instanceof errs.BackendUnavailableError, `non-finite world: ${e2 && e2.name}`);
  return `${e1.name} / ${e2.name}`;
});

await check("createNativeSession: probes capabilities and marks backend available", async () => {
  const { host, calls } = makeHost();
  const session = await ns.createNativeSession(DETAIL, { nativeHost: host, gravity: [0, -1, 0] });
  assert(session.backend === "native-cuda", `backend=${session.backend}`);
  assert(session.backendDetail.available === true, "backendDetail.available not set true");
  assert(session.backendDetail.capabilities.maxBodies === 4096, "capabilities not merged from probe");
  assert(calls.some((c) => c[0] === "getCapabilities"), "getCapabilities not called");
  const cw = calls.find((c) => c[0] === "createWorld");
  assert(cw && JSON.stringify(cw[1].gravity) === "[0,-1,0]", `gravity not forwarded: ${JSON.stringify(cw)}`);
  return `capabilities.maxBodies=${session.backendDetail.capabilities.maxBodies}`;
});

// ---- delegation of every authoring route ----------------------------------
await check("delegation: all authoring/serialization routes forward to host", async () => {
  const { host, calls } = makeHost();
  const session = await ns.createNativeSession(DETAIL, { nativeHost: host });
  const desc = { halfExtents: [1, 1, 1], mode: "dynamic" };
  assert((await session.addBox(desc)).id === 2, "addBox handle");
  assert((await session.addSphere(desc)).id === 3, "addSphere handle");
  assert((await session.addCapsule(desc)).id === 4, "addCapsule handle");
  assert((await session.addGroundPlane()).id === 5, "addGroundPlane handle");
  await session.removeBody(BODY(2));
  await session.setVelocity(BODY(2), [1, 2, 3]);
  assert((await session.createCheckpoint()).id === 9, "createCheckpoint handle");
  await session.restoreCheckpoint(CHECKPOINT(9));
  assert(JSON.stringify(Array.from(await session.serialize())) === "[1,2,3]", "serialize bytes");
  await session.step(1 / 30);
  assert((await session.getBodies()).length === 1, "getBodies");
  assert((await session.raycast([0, 0, 0], [0, 0, 1])).hit === true, "raycast");
  for (const name of ["addBox", "addSphere", "addCapsule", "addGroundPlane", "removeBody",
    "setVelocity", "createCheckpoint", "restoreCheckpoint", "serialize", "step",
    "getBodies", "raycast"]) {
    assert(calls.some((c) => c[0] === name), `route ${name} did not reach host`);
  }
  const vel = calls.find((c) => c[0] === "setVelocity");
  assert(JSON.stringify(vel[3]) === "[1,2,3]", "setVelocity vector not forwarded");
  return `${calls.length} host calls covering 12 routes`;
});

await check("supportedAuthoringMethods: only actually-present methods reported", async () => {
  const { host } = makeHost();
  const full = await ns.createNativeSession(DETAIL, { nativeHost: host });
  const listed = full.supportedAuthoringMethods();
  assert(listed.length === ns.NATIVE_AUTHORING_METHODS.length, `listed=${listed.length}`);
  const { host: partial } = makeHost({ addBox: undefined, serialize: undefined });
  const limited = await ns.createNativeSession(DETAIL, { nativeHost: partial });
  const listed2 = limited.supportedAuthoringMethods();
  assert(!listed2.includes("addBox") && !listed2.includes("serialize"), `unexpected: ${JSON.stringify(listed2)}`);
  return `full=${listed.length}, partial=${listed2.length}`;
});

// ---- fail-closed on absent optional methods (no JS fallback) ---------------
await check("fail-closed: each absent authoring method throws CapabilityError", async () => {
  const { host } = makeHost();
  for (const method of ns.NATIVE_AUTHORING_METHODS) {
    const { host: missing } = makeHost({ [method]: undefined });
    const session = await ns.createNativeSession(DETAIL, { nativeHost: missing });
    let thrown = null;
    try { await session[method]({ halfExtents: [1, 1, 1] }, [1, 2, 3]); } catch (e) { thrown = e; }
    assert(thrown instanceof errs.CapabilityError, `${method} did not fail closed: ${thrown && thrown.name}`);
    assert(typeof thrown.capability === "string" && thrown.capability.length > 0, `${method} missing capability`);
  }
  // Core optional routes too.
  for (const [method, args] of [["raycast", [[0, 0, 0], [0, 0, 1]]], ["getBodies", []]]) {
    const { host: missing } = makeHost({ [method]: undefined });
    const session = await ns.createNativeSession(DETAIL, { nativeHost: missing });
    let thrown = null;
    try { await session[method](...args); } catch (e) { thrown = e; }
    assert(thrown instanceof errs.CapabilityError, `${method} did not fail closed: ${thrown && thrown.name}`);
  }
  return `${ns.NATIVE_AUTHORING_METHODS.length + 2} routes threw CapabilityError, no JS fallback`;
});

await check("handle validation: invalid handles from host => CapabilityError", async () => {
  let e1 = null, e2 = null;
  const { host: badBody } = makeHost({ addBox: () => ({ id: Number.NaN, generation: 1, kind: "x" }) });
  const s1 = await ns.createNativeSession(DETAIL, { nativeHost: badBody });
  try { await s1.addBox({}); } catch (e) { e1 = e; }
  const { host: badCp } = makeHost({ createCheckpoint: () => ({ id: 1, generation: Number.NaN }) });
  const s2 = await ns.createNativeSession(DETAIL, { nativeHost: badCp });
  try { await s2.createCheckpoint(); } catch (e) { e2 = e; }
  assert(e1 instanceof errs.CapabilityError, `body: ${e1 && e1.name}`);
  assert(e2 instanceof errs.CapabilityError, `checkpoint: ${e2 && e2.name}`);
  return `${e1.name} / ${e2.name}`;
});

// ---- dispose guards -------------------------------------------------------
await check("dispose: destroyWorld once, idempotent, post-dispose routes throw", async () => {
  const { host, calls } = makeHost();
  const session = await ns.createNativeSession(DETAIL, { nativeHost: host });
  await session.dispose();
  await session.dispose();
  assert(calls.filter((c) => c[0] === "destroyWorld").length === 1, "destroyWorld not idempotent");
  let thrown = null;
  try { await session.step(); } catch (e) { thrown = e; }
  assert(thrown instanceof errs.CapabilityError, `post-dispose step: ${thrown && thrown.name}`);
  assert(thrown.capability === "native.session", `capability=${thrown.capability}`);
  return `destroyWorld x${calls.filter((c) => c[0] === "destroyWorld").length}, post-dispose step threw ${thrown.name}`;
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\nm31-a-native-api-selftest: ${failures === 0 ? "PASS" : "FAIL"} (${failures} failure(s)).`);
if (failures > 0) process.exit(1);
