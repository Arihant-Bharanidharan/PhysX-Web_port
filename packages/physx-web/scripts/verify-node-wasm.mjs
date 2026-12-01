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
import { PhysX } from "physx-web";

// Honesty guard: no environment override may be present in the clean consumer.
assert.equal(process.env.PHYSX_WASM_PATH, undefined,
  "PHYSX_WASM_PATH must be unset for the automatic-WASM claim");

const session = await PhysX.simple.createWorld({}); // default options: auto backend
const ground = await PhysX.simple.addGround(session);
const sphere = await PhysX.simple.addSphere(session, { position: [0, 5, 0], radius: 0.5, mass: 1 });

const initial = await PhysX.simple.getBodies(session);
const checkpoint = await session.createCheckpoint();
for (let i = 0; i < 120; i += 1) await PhysX.simple.step(session, 1 / 60);
const fallen = await PhysX.simple.getBodies(session);
await session.restoreCheckpoint(checkpoint);
const restored = await PhysX.simple.getBodies(session);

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
}) + "\\n");
`;

let consumerOut = "";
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
  return "bare specifier imported and physics exercised from installed package";
});

check("consumer ran real physics with no overrides", () => {
  const line = consumerOut.split("\n").find((l) => l.startsWith("RESULT_JSON:"));
  assert(line, `no RESULT_JSON in consumer output:\n${consumerOut}`);
  observations = JSON.parse(line.slice("RESULT_JSON:".length));
  return "observations captured";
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

const failed = results.filter((r) => !r.ok);
const allPass = failed.length === 0 && observations !== null;
const marker = allPass ? "PHYSX_NODE_AUTOMATIC_WASM_PASS" : "PHYSX_NODE_AUTOMATIC_WASM_FAIL";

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
process.exit(allPass ? 0 : 1);
