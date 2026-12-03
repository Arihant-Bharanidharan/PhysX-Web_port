/** Clean packaged-consumer gate for Node automatic WASM initialization.
 *
 * Exercises the published tarball exactly as an unrelated Node project would:
 *   - `npm pack` this package and install the tarball into a clean directory
 *   - import the bare specifier `physx-web` (no relative path, no source tree)
 *   - create a world with default options on Node, with NO wasmFactory,
 *     wasmBinary or PHYSX_WASM_PATH override
 *   - assert real upstream physics: falling body, checkpoint restore, raycast,
 *     serialization — not imports, wrappers or marker declarations
 *
 * Emits `PHYSX_NODE_AUTOMATIC_WASM_PASS` only when every assertion holds. The
 * machine-readable evidence is written separately from this console marker.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const evidenceDir = process.env.PHYSX_EVIDENCE_DIR ?? join(tmpdir(), "physx-web-evidence");
const work = mkdtempSync(join(process.env.PHYSX_VERIFY_TMP ?? tmpdir(), "physx-web-node-wasm-"));

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail ?? "" });
  } catch (error) {
    results.push({ name, ok: false, detail: error?.message ?? String(error) });
  }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
function close(a, b, tol) { return Math.abs(a - b) <= tol; }

/** Run a command synchronously, surfacing stderr on failure. */
function run(cmd, args, cwd, env) {
  // npm.cmd is a batch file on Windows and needs a command interpreter.
  const out = spawnSync(cmd, args, { cwd, env, encoding: "utf8", windowsHide: true,
    shell: process.platform === "win32" });
  if (out.error) throw out.error;
  if (out.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed (exit ${out.status}):\n${out.stderr || out.stdout}`);
  }
  return out.stdout;
}

const CHILD_TEST = `
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PhysX } from "physx-web";

// Honesty guard: no environment override may be present in the clean consumer.
assert.equal(process.env.PHYSX_WASM_PATH, undefined,
  "PHYSX_WASM_PATH must be unset for the automatic-WASM claim");
const adaptiveBase = {bandwidthBytesPerSecond:1_000_000,latencyMs:20,
  availableMemoryBytes:100_000_000,maxConcurrent:2};
const adaptiveSmall = PhysX.assets.chooseAdaptiveDelivery({...adaptiveBase,assets:[
  {id:"start",canonicalBytes:1000,requiredForStart:true},{id:"later",canonicalBytes:1000}]});
const adaptiveLarge = PhysX.streaming.chooseAdaptiveDelivery({...adaptiveBase,assets:[
  {id:"start",canonicalBytes:1000,requiredForStart:true},
  {id:"large",canonicalBytes:20_000_000,compressedBytes:10_000_000,decodeBytesPerSecond:100_000_000}]});
assert.equal(adaptiveSmall.mode,"eager");
assert.equal(adaptiveLarge.mode,"progressive");
const workerOnly = await PhysX.assets.createProgressiveDelivery({version:1,regions:[],assets:[{
  id:"worker-only",url:"worker-only",sha256:"0".repeat(64),byteLength:1,encodedByteLength:1,encoding:"zstd"}]},
  {fetcher:async()=>new Response(new Uint8Array([0])),zstdMode:"worker"});
await assert.rejects(()=>workerOnly.load("worker-only"),/zstd worker decoding is unavailable/);

// Exercise developer delivery controls through the installed public facade.
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const encodedHold = Uint8Array.from({length:512}, (_,i) => (i*17)&255);
const payloads = { hold: encodedHold, low: new TextEncoder().encode("low-priority"),
  high: new TextEncoder().encode("urgent-priority") };
const assets = Object.entries(payloads).map(([id,bytes]) => ({ id, url:id, sha256:digest(bytes),
  byteLength:bytes.length, encoding:"identity", ...(id==="hold"?{encodedByteLength:bytes.length}:{}) }));
const manifest = {version:1,assets,regions:[]};
const cacheRows = new Map();
const persistentCache = {
  async get(hash) { return cacheRows.get(hash)?.slice() ?? null; },
  async has(hash) { return cacheRows.has(hash); },
  async put(hash,bytes) { cacheRows.set(hash,bytes.slice()); },
  async delete(hash) { cacheRows.delete(hash); },
  async clear() { cacheRows.clear(); },
  async inspect() { return {entries:cacheRows.size,bytes:[...cacheRows.values()].reduce((n,b)=>n+b.length,0),budgetBytes:4096}; },
  close() {},
};
let releaseHold, holdStarted;
const holdRunning = new Promise(resolve => { holdStarted=resolve; });
const fetchOrder = [];
const fetcher = async (url,init) => {
  fetchOrder.push(init.headers?.Range ? url + ":range" : url);
  if(url==="hold" && !init.headers?.Range) {
    holdStarted();
    return new Response(new ReadableStream({start(controller) {
      controller.enqueue(encodedHold.subarray(0,64));
      releaseHold=()=>controller.error(init.signal.reason);
      init.signal.addEventListener("abort",releaseHold,{once:true});
    }}));
  }
  if(url==="hold") {
    const start=Number(init.headers.Range.match(/bytes=(\\d+)-/)[1]);
    return new Response(encodedHold.subarray(start),{status:206,headers:{"Content-Range":"bytes "+start+"-"+(encodedHold.length-1)+"/"+encodedHold.length}});
  }
  return new Response(payloads[url]);
};
const configured = await PhysX.assets.createProgressiveDelivery(manifest,{fetcher,maxConcurrent:1,maxPending:4,
  cacheBudgetBytes:4096,transientBudgetBytes:1<<20,maxAssetBytes:4096,persistentCache,
  zstdMode:"main",meshoptMode:"main",downloadRetries:2});
const holdLoad = configured.load("hold",undefined,{priority:0});
await holdRunning;
const lowLoad = configured.load("low",undefined,{priority:1});
const urgentLoad = configured.load("high",undefined,{priority:10,urgent:true});
await Promise.all([holdLoad,lowLoad,urgentLoad]);
assert.deepEqual(fetchOrder,["hold","high","low","hold:range"]);
const controlsTelemetry = configured.getTelemetry();
assert.equal(controlsTelemetry.preemptedDownloads,1);
assert.equal(controlsTelemetry.resumedDownloads,1);
assert.equal(controlsTelemetry.integrityFailures,0);
assert.equal(controlsTelemetry.transientBudgetBytes,1<<20);
const regionProvider = await PhysX.streaming.createDeliveryRegionProvider(configured,{
  "r":{chunks:["hold"],sha256:assets[0].sha256,byteLength:encodedHold.length}},
  {id:"public-controls",snapshotBudgetBytes:2048});
assert.deepEqual(new Uint8Array(await regionProvider.load("r")),encodedHold);
let forbiddenFetches=0;
const warm = await PhysX.streaming.createProgressiveDelivery(manifest,{fetcher:async()=>{
  forbiddenFetches++; throw new Error("persistent cache should satisfy the request");
},persistentCache,cacheBudgetBytes:4096,transientBudgetBytes:1<<20,maxAssetBytes:4096});
assert.deepEqual(await warm.load("hold"),encodedHold);
assert.equal(forbiddenFetches,0);
assert.equal(warm.getTelemetry().persistentHits,1);
warm.clearCache();
assert.equal(warm.getTelemetry().cacheBytes,0);
await persistentCache.clear();
assert.equal((await persistentCache.inspect()).entries,0);

const session = await PhysX.simple.createWorld({}); // default options: auto backend
const nativeDiscovery = await PhysX.native.discover();
const ground = await PhysX.simple.addGround(session);
const sphere = await PhysX.simple.addSphere(session, { position: [0, 5, 0], radius: 0.5, mass: 1 });

const initial = await PhysX.simple.getBodies(session);
const checkpoint = await session.createCheckpoint();
for (let i = 0; i < 120; i += 1) await PhysX.simple.step(session, 1 / 60);
const fallen = await PhysX.simple.getBodies(session);
await session.restoreCheckpoint(checkpoint);
const restored = await PhysX.simple.getBodies(session);

// Exercise the expanded SIMPLE controls through the installed tarball. These
// operations cross the real PhysX C ABI; unsupported backends fail closed.
const supportedControls = PhysX.simple.supported(session);
await PhysX.simple.setTransform(session, sphere, [0, 5, 0]);
const transform = await PhysX.simple.getTransform(session, sphere);
await PhysX.simple.setMass(session, sphere, 2);
const mass = await PhysX.simple.getMass(session, sphere);
await PhysX.simple.setGravityScale(session, sphere, 0);
const gravityScale = await PhysX.simple.getGravityScale(session, sphere);
await PhysX.simple.setDamping(session, sphere, 0.05, 0.05);
await PhysX.simple.setMaxVelocity(session, sphere, 100, 100);
await PhysX.simple.addForce(session, sphere, [2, 0, 0]);
await PhysX.simple.addImpulse(session, sphere, [2, 0, 0]);
await PhysX.simple.setAngularVelocity(session, sphere, [0, 0.25, 0]);
await PhysX.simple.addTorque(session, sphere, [0, 0, 0]);
await PhysX.simple.setCCD(session, sphere, true);
const ccd = await PhysX.simple.getCCD(session, sphere);
const sceneCcd = await PhysX.simple.getSceneCCD(session);
await PhysX.simple.setTrigger(session, sphere, false);
const kinematic = await PhysX.simple.addBox(session, { position: [6, 4, 0], mode: "kinematic" });
await PhysX.simple.setKinematicTarget(session, kinematic, [7, 4, 0]);
await PhysX.simple.step(session, 1 / 60);
const kinematicTransform = await PhysX.simple.getTransform(session, kinematic);
const gravityScaleTransform = await PhysX.simple.getTransform(session, sphere);
const impulseVelocity = await PhysX.simple.getVelocity(session, sphere);
await PhysX.simple.sleep(session, sphere);
const sleeping = await PhysX.simple.isSleeping(session, sphere);
await PhysX.simple.wake(session, sphere);
const woke = !(await PhysX.simple.isSleeping(session, sphere));
const removed = await PhysX.simple.addSphere(session, { position: [20, 20, 0], radius: 0.25 });
await session.removeBody(removed);
const removedAbsent = !(await session.getBodies()).some((body) => body.id === removed.id);

const hit = await PhysX.simple.raycast(session, [0, 10, 0], [0, -10, 0]);
const bytes = await session.serialize();
await PhysX.simple.dispose(session);

process.stdout.write("RESULT_JSON:" + JSON.stringify({
  backend: session.backend,
  backendDetail: session.backendDetail,
  groundKind: ground.kind,
  sphereKind: sphere.kind,
  sphereId: sphere.id,
  initialY: initial.find((b) => b.id === sphere.id).position[1],
  fallenY: fallen.find((b) => b.id === sphere.id).position[1],
  restoredY: restored.find((b) => b.id === sphere.id).position[1],
  ray: hit,
  serializedBytes: bytes.byteLength,
  serializedType: bytes.constructor.name,
  simple: { supportedControls, transform, mass, gravityScale, gravityScaleTransform, impulseVelocity, ccd, sceneCcd, sleeping, woke,
    kinematicTransform, removedAbsent },
  nativeDiscovery,
  streamingControls: {fetchOrder, telemetry:controlsTelemetry, regionProvider:regionProvider.id,
    warmPersistentHits:warm.getTelemetry().persistentHits, cacheEntriesAfterClear:(await persistentCache.inspect()).entries,
    adaptiveModes:[adaptiveSmall.mode,adaptiveLarge.mode],workerOverrideRejectedWithoutWorker:true},
}) + "\\n");
`;

let consumerOut = "";
let examplesOut = "";
let tarball = "";
let observations = null;

check("npm pack produces a tarball", () => {
  const out = run(npm, ["pack", "--pack-destination", work, "--json"], root, process.env);
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  assert(start >= 0 && end > start, `no JSON array in npm pack output:\n${out}`);
  const json = JSON.parse(out.slice(start, end + 1));
  tarball = json[0]?.filename ?? "";
  assert(/\.tgz$/.test(tarball), `unexpected tarball ${tarball}`);
  const full = join(work, tarball);
  assert(existsSync(full), `tarball missing: ${full}`);
  return tarball;
});

check("clean consumer installs the tarball offline", () => {
  const consumer = join(work, "consumer");
  mkdirSync(consumer, { recursive: true });
  writeFileSync(join(consumer, "package.json"),
    JSON.stringify({ name: "node-wasm-clean-consumer", version: "1.0.0", private: true, type: "module" }, null, 2) + "\n");
  const env = { ...process.env };
  delete env.PHYSX_WASM_PATH; // prove no override is required
  run(npm, ["install", join(work, tarball), "--offline", "--no-audit", "--no-fund", "--ignore-scripts"], consumer, env);
  writeFileSync(join(consumer, "test.mjs"), CHILD_TEST);
  consumerOut = run(process.execPath, ["test.mjs"], consumer, env);
  const quickstart = run(process.execPath,
    ["node_modules/physx-web/examples/node-wasm-quickstart.mjs"], consumer, env);
  const capabilities = run(process.execPath,
    ["node_modules/physx-web/examples/capabilities.mjs"], consumer, env);
  examplesOut = quickstart + "\n" + capabilities;
  return "bare specifier imported and physics exercised from installed package";
});

check("documented package examples run from clean consumer", () => {
  assert(examplesOut.includes('"backend":"cpu-wasm"'), `WASM quickstart output missing: ${examplesOut}`);
  assert(examplesOut.includes('"m31C"'), `capability example output missing: ${examplesOut}`);
  return "WASM quickstart and capability report executed from installed tarball";
});

check("consumer ran real physics with no overrides", () => {
  const line = consumerOut.split("\n").find((l) => l.startsWith("RESULT_JSON:"));
  assert(line, `no RESULT_JSON in consumer output:\n${consumerOut}`);
  observations = JSON.parse(line.slice("RESULT_JSON:".length));
  return "observations captured";
});

check("public streaming controls work through the installed package", () => {
  const controls=observations?.streamingControls;
  assert(controls, "streaming controls were not reported by the clean consumer");
  assert(controls.telemetry.preemptedDownloads===1 && controls.telemetry.resumedDownloads===1,
    `preemption/resume=${controls.telemetry.preemptedDownloads}/${controls.telemetry.resumedDownloads}`);
  assert(controls.warmPersistentHits===1 && controls.cacheEntriesAfterClear===0,
    `persistent cache hit/entries=${controls.warmPersistentHits}/${controls.cacheEntriesAfterClear}`);
  assert(controls.regionProvider==="public-controls", `provider=${controls.regionProvider}`);
  assert(JSON.stringify(controls.adaptiveModes)==JSON.stringify(["eager","progressive"]),
    `adaptive=${JSON.stringify(controls.adaptiveModes)}`);
  assert(controls.workerOverrideRejectedWithoutWorker===true, "explicit worker override did not fail closed");
  return `urgent preemption and Range resume; adaptive=${controls.adaptiveModes.join("/")}; telemetry/cache/provider verified`;
});

check("auto backend selected WASM on Node", () => {
  assert(observations.backend === "cpu-wasm", `backend=${observations.backend}`);
  assert(observations.backendDetail?.selection === "wasm", `selection=${observations.backendDetail?.selection}`);
  assert(observations.backendDetail?.available === true, "backend reported unavailable");
  return `backend=${observations.backend} selection=${observations.backendDetail.selection}`;
});

check("real physics: ground, sphere and falling under gravity", () => {
  assert(observations.groundKind === "plane", `ground=${observations.groundKind}`);
  assert(observations.sphereKind === "sphere", `sphere=${observations.sphereKind}`);
  assert(close(observations.initialY, 5, 1e-6), `initialY=${observations.initialY}`);
  assert(close(observations.fallenY, 0.5, 2e-2), `fallenY=${observations.fallenY}`);
  return `initialY=${observations.initialY} fallenY=${observations.fallenY}`;
});

check("checkpoint restore returns the body to its captured state", () => {
  assert(close(observations.restoredY, 5, 1e-6), `restoredY=${observations.restoredY}`);
  return `restoredY=${observations.restoredY}`;
});

check("raycast hits the sphere through the real C ABI", () => {
  const hit = observations.ray;
  assert(hit?.hit === true, "raycast missed");
  assert(hit.body === observations.sphereId, `hit body=${hit.body} expected=${observations.sphereId}`);
  // Ray starts at y=10, pointing down; the restored sphere (radius 0.5) has its
  // top surface at restoredY + 0.5, so the hit distance is 10 - (restoredY + 0.5).
  const expected = 10 - (observations.restoredY + 0.5);
  assert(close(hit.distance, expected, 1e-2), `distance=${hit.distance} expected=${expected}`);
  return `body=${hit.body} distance=${hit.distance}`;
});

check("serialization returns real bytes", () => {
  assert(observations.serializedType === "Uint8Array", `type=${observations.serializedType}`);
  assert(observations.serializedBytes > 0, `bytes=${observations.serializedBytes}`);
  return `${observations.serializedBytes} bytes`;
});

check("SIMPLE controls execute real PhysX C ABI operations", () => {
  const simple = observations.simple;
  for (const name of ["setTransform", "getTransform", "setMass", "getMass", "setDamping", "setGravityScale", "getGravityScale", "setMaxVelocity", "addForce", "addImpulse", "addTorque", "setAngularVelocity", "getVelocity", "setCCD", "getCCD", "getSceneCCD", "sleep", "wake", "isSleeping", "setKinematicTarget", "setTrigger"]) {
    assert(simple.supportedControls.includes(name), `missing control ${name}`);
  }
  assert(close(simple.transform.position[1], 5, 1e-6), `transform=${JSON.stringify(simple.transform)}`);
  assert(close(simple.mass, 2, 1e-6), `mass=${simple.mass}`);
  assert(close(simple.gravityScale, 0, 1e-6), `gravityScale=${simple.gravityScale}`);
  assert(close(simple.gravityScaleTransform.position[1], 5, 1e-4), `gravity scale zero moved body to ${simple.gravityScaleTransform.position[1]}`);
  assert(simple.impulseVelocity.linear[0] > 1.0, `force + impulse velocity=${simple.impulseVelocity.linear[0]}`);
  assert(simple.ccd === true, `body CCD=${simple.ccd}`);
  assert(typeof simple.sceneCcd === "boolean", `scene CCD=${simple.sceneCcd}`);
  assert(simple.sleeping === true && simple.woke === true, `sleep/wake=${simple.sleeping}/${simple.woke}`);
  assert(close(simple.kinematicTransform.position[0], 7, 2e-2), `kinematic target=${simple.kinematicTransform.position}`);
  assert(simple.removedAbsent === true, "removed body remains in the session");
  return `controls=${simple.supportedControls.length} mass=${simple.mass} impulseVx=${simple.impulseVelocity.linear[0]} CCD=${simple.ccd} kinematicX=${simple.kinematicTransform.position[0]}`;
});

check("public native discovery does not invent device availability", () => {
  assert(observations.nativeDiscovery.runtime === "node", `runtime=${observations.nativeDiscovery.runtime}`);
  assert(observations.nativeDiscovery.hostInjected === false, "unexpected native host injection");
  assert(observations.nativeDiscovery.available === false, "device became available without a native host");
  assert(observations.nativeDiscovery.reasons.some((reason) => reason.includes("no native artifact at")),
    "missing actionable packaged-native artifact limitation");
  return `runtime=${observations.nativeDiscovery.runtime} artifacts=${observations.nativeDiscovery.artifacts.length} available=${observations.nativeDiscovery.available}`;
});

const failed = results.filter((r) => !r.ok);
const allPass = failed.length === 0 && observations !== null;
const marker = allPass ? "PHYSX_NODE_AUTOMATIC_WASM_PASS" : "PHYSX_NODE_AUTOMATIC_WASM_FAIL";
const simpleControlsPass = results.find((result) => result.name === "SIMPLE controls execute real PhysX C ABI operations")?.ok === true;

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\nverify-node-wasm: ${results.length - failed.length}/${results.length} checks passed.`);

rmSync(work, { recursive: true, force: true });
try {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, "node-wasm-results.json"),
    JSON.stringify({ marker, allPass, generatedAt: new Date().toISOString(), tarball,
      checks: results, observations }, null, 2) + "\n");
  console.log(`evidence: ${join(evidenceDir, "node-wasm-results.json")}`);
} catch (error) {
  console.log(`evidence write failed: ${error.message}`);
}
console.log(`\n${marker}`);
console.log(`\n${simpleControlsPass ? "PHYSX_WASM_SIMPLE_CONTROLS_PASS" : "PHYSX_WASM_SIMPLE_CONTROLS_FAIL"}`);
process.exit(allPass ? 0 : 1);
