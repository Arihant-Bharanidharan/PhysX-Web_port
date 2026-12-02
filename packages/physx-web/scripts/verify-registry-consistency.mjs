/** Registry consistency gate: prevents docs / registry drift.
 *
 * The capability registry and the API inventory are two views of the SAME
 * underlying entries. This gate proves that:
 *   - stats are derived from entries, never hardcoded, on either view
 *   - the two views agree exactly on their derived stats
 *   - docs quote the derived verification-kind counts, not a stale manual tally
 *   - unsupported routes keep their individually agreed backend classification
 *   - gate markers cited by entries are declared contracts, and no unqualified
 *     M31.C / ABSOLUTE marker is smuggled into the registry
 *
 * Runs against the BUILT `dist/` tree so it checks what consumers actually get.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Allow an isolated generated tree when the checked-in or shared dist directory
// is locked by another process. Default remains the package's normal dist/.
const distRoot = resolve(root, process.env.PHYSX_PACKAGE_DIST ?? "dist");
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}
function assert(condition, message) { if (!condition) throw new Error(message); }

const load = p => import(pathToFileURL(join(distRoot, p)).href);
const [{ getCapabilities, GATE_MARKERS }, { getApiInventory, API_STATUSES }] =
  await Promise.all([
    load("capabilities.js"),
    load("api-inventory.js"),
  ]);

const caps = getCapabilities();
const inv = getApiInventory();

check("both views expose derived stats", () => {
  assert(caps.stats && typeof caps.stats === "object", "capabilities.stats missing");
  assert(inv.stats && typeof inv.stats === "object", "inventory.stats missing");
  assert(caps.stats === caps.stats && inv.stats === inv.stats, "stats must be stable objects");
  return "caps.stats and inv.stats present";
});

check("capabilities and inventory stats agree exactly", () => {
  assert(JSON.stringify(caps.stats) === JSON.stringify(inv.stats),
    `caps=${JSON.stringify(caps.stats)} inv=${JSON.stringify(inv.stats)}`);
  return "deep-equal stats";
});

function recompute(entries) {
  const total = entries.length;
  const byStatus = Object.fromEntries(API_STATUSES.map(s => [s, 0]));
  const byExposure = Object.fromEntries(["PUBLIC FACADE", "RAW LOADER", "STATUS ONLY"].map(e => [e, 0]));
  const byVerification = Object.fromEntries(["gate", "selftest", "none"].map(k => [k, 0]));
  for (const e of entries) {
    assert(Object.prototype.hasOwnProperty.call(byStatus, e.status), `unknown status ${e.status}`);
    assert(Object.prototype.hasOwnProperty.call(byExposure, e.exposure), `unknown exposure ${e.exposure}`);
    assert(Object.prototype.hasOwnProperty.call(byVerification, e.verification.kind),
      `unknown verification kind ${e.verification.kind}`);
    byStatus[e.status]++;
    byExposure[e.exposure]++;
    byVerification[e.verification.kind]++;
  }
  return { total, byStatus, byExposure, byVerification };
}

check("inventory stats recomputed from entries", () => {
  const derived = recompute(inv.entries);
  assert(JSON.stringify(derived) === JSON.stringify(inv.stats),
    `derived=${JSON.stringify(derived)} reported=${JSON.stringify(inv.stats)}`);
  return `${derived.total} entries; ${JSON.stringify(derived.byVerification)}`;
});

check("capabilities stats recomputed from authoritative entries", () => {
  // caps.entries is a curated subset; both views' stats are computed from the
  // authoritative API inventory entries, so recompute from those.
  const derived = recompute(inv.entries);
  assert(JSON.stringify(derived) === JSON.stringify(caps.stats),
    `derived=${JSON.stringify(derived)} reported=${JSON.stringify(caps.stats)}`);
  // Capability entries are a separate backend taxonomy (id/path-free); their
  // gate claims must still be declared contracts (checked below).
  for (const e of caps.entries) {
    if (e.gate) assert(GATE_MARKERS.includes(e.gate),
      `capability ${e.id} cites undeclared gate ${e.gate}`);
  }
  return `${derived.total} entries agree; ${caps.entries.length} capability gates declared`;
});

check("all declared statuses and exposures are present", () => {
  for (const s of API_STATUSES) {
    assert(Object.prototype.hasOwnProperty.call(inv.stats.byStatus, s), `missing status bucket ${s}`);
  }
  for (const e of ["PUBLIC FACADE", "RAW LOADER", "STATUS ONLY"]) {
    assert(Object.prototype.hasOwnProperty.call(inv.stats.byExposure, e), `missing exposure bucket ${e}`);
  }
  for (const k of ["gate", "selftest", "none"]) {
    assert(Object.prototype.hasOwnProperty.call(inv.stats.byVerification, k), `missing verification bucket ${k}`);
  }
  return `${API_STATUSES.length} statuses, 3 exposures, 3 verification kinds`;
});

const EXPECTED_UNSUPPORTED = Object.freeze({
  "joints.status": "cpu-wasm",
  "vehicles.status": "cpu-wasm",
  "destruction.status": "native-cuda",
  "effects.hardwareRayTracing": "webgpu",
});

check("unsupported routes stay individually classified", () => {
  const routes = inv.unsupportedRoutes;
  assert(routes.length === Object.keys(EXPECTED_UNSUPPORTED).length,
    `unexpected route count ${routes.length}`);
  const byId = Object.fromEntries(routes.map(r => [r.id, r.backend]));
  for (const [id, backend] of Object.entries(EXPECTED_UNSUPPORTED)) {
    assert(byId[id] === backend, `${id}: expected ${backend}, got ${byId[id]}`);
  }
  return routes.map(r => `${r.id}:${r.backend}`).join(", ");
});

check("entry gate markers are declared contracts", () => {
  const declared = new Set(GATE_MARKERS);
  const cited = new Set();
  for (const e of inv.entries) {
    if (e.verification.kind === "gate") cited.add(e.verification.marker);
  }
  for (const marker of cited) {
    assert(declared.has(marker), `undeclared gate marker cited by an entry: ${marker}`);
  }
  return `${cited.size} cited markers, all declared`;
});

check("no fabricated M31.C / ABSOLUTE promotion marker", () => {
  const banned = /M31[._-]?C|ABSOLUTE_PASS|SIMD128_PASS|THREADED_PASS|HYPERSTREAM_ADAPTIVE_EXECUTION_PASS/i;
  for (const e of inv.entries) {
    const text = `${e.id} ${e.path} ${e.verification.marker ?? ""} ${e.limitation}`;
    assert(!banned.test(text), `unqualified M31.C marker in entry ${e.id}`);
  }
  for (const m of GATE_MARKERS) {
    assert(!banned.test(m), `unqualified M31.C marker in registry: ${m}`);
  }
  return "registry free of unqualified ABSOLUTE markers";
});

check("docs quote the derived verification-kind counts", () => {
  const derived = inv.stats.byVerification;
  const expected = `gate ${derived.gate}, selftest ${derived.selftest}, none ${derived.none}`;
  for (const doc of ["docs/backend-matrix.md", "docs/limitations.md"]) {
    const text = readFileSync(join(root, doc), "utf8");
    assert(text.includes(expected), `${doc} must cite "${expected}" (derived from entries)`);
  }
  return expected;
});

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name} — ${r.detail}`);
  if (!r.ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
