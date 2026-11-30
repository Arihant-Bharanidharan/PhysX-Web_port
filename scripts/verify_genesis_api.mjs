/** OPERATION GENESIS — machine-readable API inventory + facade verifier.
 *
 * Runs against the built `dist/` tree. This is a STRUCTURAL / EXPOSURE gate, not
 * a functional browser gate: it never executes physics, rendering or a path
 * tracer, and it never upgrades an API status. It checks that:
 *
 *   1. the inventory parses and every entry uses an allowed status + exposure;
 *   2. verification is honestly separated from exposure —
 *        - `marker` is non-null ONLY when `kind === "gate"`;
 *        - gate markers are grounded in real repo source (never invented);
 *        - selftest / gate evidence cites a file that exists on disk;
 *        - RAW LOADER and STATUS ONLY entries never claim a passing gate;
 *        - VERIFIED CALLABLE is granted only to entries qualified by their OWN
 *          executed gate: the public path-tracing route, the graphics-surface
 *          frames route, the OIDN WebGPU frame route, and the existing M31
 *          showcase/reconstruction gates. The DIRECT upstream
 *          PHYSX_PATH_TRACING_REAL_FRAME_PASS promotes no public entry; every
 *          other path-tracing / effect entry stays honest and no unsupported
 *          namespace is promoted;
 *   3. the frozen facade exposes every PUBLIC FACADE path plus all access tiers;
 *   4. no facade key or parameter accepts an arbitrary native pointer;
 *   5. the M31 named exports still resolve from the primary entry.
 *
 * Marker grounding, not marker execution: a marker found in a driver/fixture is
 * evidence that the marker is a real terminal contract, NOT evidence that the
 * gate ran. Execution belongs to the independent drivers.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkgRoot = join(repoRoot, "packages", "physx-web");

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

// ---- load the built artifacts (no third-party module is evaluated here) -----
let inventory, facade, primary, caps;
try {
  const invMod = await import(pathToFileURL(join(pkgRoot, "dist", "api-inventory.js")).href);
  const sdkMod = await import(pathToFileURL(join(pkgRoot, "dist", "sdk.js")).href);
  primary = await import(pathToFileURL(join(pkgRoot, "dist", "index.js")).href);
  caps = await import(pathToFileURL(join(pkgRoot, "dist", "capabilities.js")).href);
  inventory = invMod.getApiInventory();
  facade = sdkMod.PhysX;
  check("dist artifacts import without Node-only side effects", () => "ESM import succeeded");
} catch (error) {
  check("dist artifacts import without Node-only side effects", () => { throw error; });
  // Nothing else can run meaningfully without the modules.
  console.log("FAIL  dist artifacts import without Node-only side effects — " + error.message);
  process.exit(1);
}

// ---- collect real terminal markers by grounding them in repo source ---------
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
const markerSources = [
  join(repoRoot, "scripts"), join(repoRoot, "examples"),
  join(pkgRoot, "src"), join(pkgRoot, "scripts"),
];
const grounded = new Set(caps.GATE_MARKERS || []);
for (const file of markerSources.flatMap((dir) => walk(dir))) {
  if (!/\.(?:mjs|js|ts)$/.test(file)) continue;
  let text;
  try { if (statSync(file).size > 2_000_000) continue; text = readFileSync(file, "utf8"); }
  catch { continue; }
  for (const match of text.matchAll(/\b[A-Z][A-Z0-9_]*_PASS\b/g)) grounded.add(match[0]);
}

// ---- inventory shape --------------------------------------------------------
check("inventory format and version", () => {
  assert(inventory.format === "physx-web-api-inventory-v1", `format=${inventory.format}`);
  const pkg = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8"));
  assert(inventory.version === pkg.version, `version=${inventory.version} pkg=${pkg.version}`);
  assert(Array.isArray(inventory.entries) && inventory.entries.length > 0, "empty entries");
  return `${inventory.entries.length} entries @ ${inventory.version}`;
});

const ALLOWED_STATUS = new Set([
  "VERIFIED CALLABLE", "AVAILABLE THROUGH RAW UPSTREAM API", "EXPERIMENTAL",
  "MISSING BINDING", "BACKEND UNSUPPORTED", "NOT INTEGRATED",
]);
const ALLOWED_EXPOSURE = new Set(["PUBLIC FACADE", "RAW LOADER", "STATUS ONLY"]);
const ALLOWED_VERIFICATION = new Set(["gate", "selftest", "none"]);

check("status / exposure / verification vocabularies are closed", () => {
  for (const s of inventory.statuses) assert(ALLOWED_STATUS.has(s), `unknown status ${s}`);
  for (const e of inventory.entries) {
    assert(ALLOWED_STATUS.has(e.status), `${e.id}: status ${e.status}`);
    assert(ALLOWED_EXPOSURE.has(e.exposure), `${e.id}: exposure ${e.exposure}`);
    assert(ALLOWED_VERIFICATION.has(e.verification?.kind), `${e.id}: kind ${e.verification?.kind}`);
    assert(typeof e.path === "string" && e.path.startsWith("PhysX."), `${e.id}: bad path ${e.path}`);
    assert(typeof e.namespace === "string" && e.namespace.length > 0, `${e.id}: bad namespace`);
    assert(typeof e.limitation === "string" && e.limitation.length > 0, `${e.id}: missing limitation`);
  }
  return `${inventory.statuses.length} statuses, ${inventory.entries.length} entries`;
});

check("verification marker is never fabricated or conflated", () => {
  for (const e of inventory.entries) {
    const v = e.verification;
    assert(typeof v.evidence === "string" && v.evidence.length > 0, `${e.id}: missing evidence`);
    if (v.kind === "gate") {
      assert(typeof v.marker === "string" && /_PASS$/.test(v.marker), `${e.id}: bad gate marker ${v.marker}`);
      assert(grounded.has(v.marker), `${e.id}: ungrounded gate marker ${v.marker}`);
    } else {
      assert(v.marker === null, `${e.id}: ${v.kind} entry carries a gate marker ${v.marker}`);
    }
  }
  return `${inventory.entries.filter(e => e.verification.kind === "gate").length} grounded gate markers`;
});

check("evidence citations resolve to real source files", () => {
  const resolveEvidence = (candidate) => {
    const file = candidate.split("#")[0];
    if (existsSync(join(pkgRoot, file)) || existsSync(join(repoRoot, file))) return true;
    return false;
  };
  for (const e of inventory.entries) assert(resolveEvidence(e.verification.evidence),
    `${e.id}: evidence file not found ${e.verification.evidence}`);
  return `${inventory.entries.length} citations resolve`;
});

check("RAW / STATUS entries never claim a passing gate", () => {
  for (const e of inventory.entries) {
    if (e.exposure !== "PUBLIC FACADE") {
      assert(e.verification.kind !== "gate", `${e.id}: ${e.exposure} claims gate ${e.verification.marker}`);
    }
  }
  return "exposure kept separate from verification";
});

check("honest statuses for deferred / unsupported surfaces", () => {
  const byId = Object.fromEntries(inventory.entries.map(e => [e.id, e]));
  const require = (id, status) => {
    const e = byId[id];
    assert(e, `missing inventory entry ${id}`);
    assert(e.status === status, `${id}=${e.status}, expected ${status}`);
  };
  // Twelve entries are VERIFIED CALLABLE, each promoted by its OWN exact real-frame
  // gate marker. The six promoting routes stay strictly separated:
  //   - graphics.pathtracing / pathtracing.create / pathtracing.status:
  //       PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS
  //   - cinematic.pass / cascadedShadows / reflectionProbe / applyLightmap:
  //       PHYSX_GRAPHICS_SURFACE_FRAMES_PASS
  //   - oidn.createDenoiser / pathtracing.createPipeline:
  //       PHYSX_OIDN_WEBGPU_FRAME_PASS
  //   - volumetricClouds.create: PHYSX_VOLUMETRIC_CLOUDS_PASS
  //   - atmosphericTransport.create: PHYSX_ATMOSPHERIC_TRANSPORT_PASS
  //   - contactShadows.create: PHYSX_CONTACT_SHADOWS_PASS
  // The DIRECT upstream gate PHYSX_PATH_TRACING_REAL_FRAME_PASS promotes none:
  // it drove WebGPUPathTracer without the facade.
  const PUBLIC_GATE = "PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS";
  const SURFACE_GATE = "PHYSX_GRAPHICS_SURFACE_FRAMES_PASS";
  const OIDN_GATE = "PHYSX_OIDN_WEBGPU_FRAME_PASS";
  const PROMOTED = {
    "graphics.pathtracing": PUBLIC_GATE,
    "pathtracing.create": PUBLIC_GATE,
    "pathtracing.status": PUBLIC_GATE,
    "cinematic.pass": SURFACE_GATE,
    "cinematic.cascadedShadows": SURFACE_GATE,
    "cinematic.reflectionProbe": SURFACE_GATE,
    "cinematic.applyLightmap": SURFACE_GATE,
    "oidn.createDenoiser": OIDN_GATE,
    "pathtracing.createPipeline": OIDN_GATE,
    "volumetricClouds.create": "PHYSX_VOLUMETRIC_CLOUDS_PASS",
    "atmosphericTransport.create": "PHYSX_ATMOSPHERIC_TRANSPORT_PASS",
    "contactShadows.create": "PHYSX_CONTACT_SHADOWS_PASS",
  };
  for (const [id, marker] of Object.entries(PROMOTED)) {
    const e = byId[id];
    assert(e, `missing promoted entry ${id}`);
    require(id, "VERIFIED CALLABLE");
    assert(e.verification.kind === "gate", `${id} lacks a gate verification`);
    assert(e.verification.marker === marker,
      `${id} marker ${e.verification.marker}, expected ${marker}`);
  }
  // Capability/probe and RAW loader entries never self-promote merely because a
  // sibling route was framed; resolution/availability is not a rendered frame.
  require("cinematic.capabilities", "EXPERIMENTAL");
  require("oidn.capabilities", "EXPERIMENTAL");
  require("oidn.raw", "AVAILABLE THROUGH RAW UPSTREAM API");
  require("graphics.resolvedFeatures", "EXPERIMENTAL");
  for (const id of ["cinematic.capabilities", "oidn.capabilities", "oidn.raw",
    "graphics.resolvedFeatures"]) {
    assert(byId[id].verification.kind !== "gate", `${id} claimed a gate marker`);
  }
  require("destruction.status", "BACKEND UNSUPPORTED");
  require("effects.hardwareRayTracing", "BACKEND UNSUPPORTED");
  require("joints.status", "MISSING BINDING");
  require("vehicles.status", "MISSING BINDING");
  // OPERATION PRISM: real upstream-backed effects are now exposed as
  // EXPERIMENTAL public-facade factories, not fabricated VERIFIED claims.
  require("effects.volumetricFog", "EXPERIMENTAL");
  require("effects.atmosphericScattering", "EXPERIMENTAL");
  require("effects.decals", "EXPERIMENTAL");
  for (const id of ["effects.createSky", "effects.createFog", "effects.createVolumetricFog",
    "effects.createDecal", "effects.capabilities"]) {
    require(id, "EXPERIMENTAL");
  }
  // Every effect entry stays an honest approximation: no VERIFIED status and no
  // gate marker may be attached to a decorative effect.
  for (const e of inventory.entries.filter(e => e.namespace === "effects")) {
    assert(e.status !== "VERIFIED CALLABLE", `effects ${e.id} claimed VERIFIED`);
    assert(e.verification.kind !== "gate", `effects ${e.id} claimed a gate marker`);
  }
  return "twelve entries promoted across six distinct real-frame routes; capability/RAW and effect entries stay honest; unsupported surfaces unchanged";
});

check("all agreed namespaces are inventoried", () => {
  const expected = [
    "simple", "physics", "rigid", "collision", "joints", "vehicles", "characters",
    "particles", "deformables", "destruction", "fluids", "chemistry", "graphics",
    "materials", "lighting", "effects", "pathtracing", "reconstruction", "geometry",
    "navigation", "animation", "audio", "assets", "streaming", "timeline", "editor",
    "kernels", "project", "diagnostics", "native", "raw", "access",
  ];
  const present = new Set(inventory.entries.map(e => e.namespace));
  for (const ns of expected) assert(present.has(ns), `namespace not inventoried: ${ns}`);
  return `${expected.length} namespaces covered`;
});

// ---- facade exposure --------------------------------------------------------
check("facade and core tiers are frozen", () => {
  assert(Object.isFrozen(facade), "PhysX is not frozen");
  for (const key of ["simple", "physics", "graphics", "raw", "native", "joints",
    "vehicles", "destruction", "effects", "pathtracing", "access"]) {
    assert(key in facade, `missing namespace ${key}`);
    assert(Object.isFrozen(facade[key]), `${key} is not frozen`);
  }
  for (const tier of ["simple", "advanced", "raw"]) assert(tier in facade.access, `missing tier access.${tier}`);
  return "top-level + core namespaces frozen; three tiers present";
});

check("every PUBLIC FACADE path resolves on the runtime facade", () => {
  let checked = 0;
  for (const e of inventory.entries.filter(e => e.exposure === "PUBLIC FACADE")) {
    assert(e.path.startsWith("PhysX."), `${e.id}: path must start with PhysX.`);
    const segments = e.path.split(".").slice(1);
    let node = facade;
    for (const seg of segments) {
      assert(node != null && (seg in node), `${e.id}: ${e.path} unresolved at .${seg}`);
      node = node[seg];
    }
    assert(node !== undefined && node !== null, `${e.id}: ${e.path} resolved to null`);
    checked += 1;
  }
  return `${checked} public paths resolve`;
});

function stripComments(text) {
  let out = "", state = "code";
  for (let i = 0; i < text.length;) {
    const c = text[i], n = text[i + 1];
    if (state === "code") {
      if (c === "/" && n === "/") { state = "line"; out += "  "; i += 2; continue; }
      if (c === "/" && n === "*") { state = "block"; out += "  "; i += 2; continue; }
      if (c === "'" || c === '"' || c === "`") state = c;
      out += c; i++; continue;
    }
    if (state === "line") { if (c === "\n") { state = "code"; out += "\n"; } else out += " "; i++; continue; }
    if (state === "block") {
      if (c === "*" && n === "/") { state = "code"; out += "  "; i += 2; continue; }
      out += c === "\n" ? "\n" : " "; i++; continue;
    }
    out += c;
    if (c === "\\") { out += n ?? ""; i += 2; continue; }
    if (c === state) state = "code";
    i++;
  }
  return out;
}

check("facade accepts no arbitrary native pointer", () => {
  const badKey = /(pointer|ptr|nativeptr|fromptr|wrapptr|address)/i;
  const badParam = /\b(ptr|ptrAddr|pointer|nativePtr|rawPtr|address|handleAddr)\b/;
  const seen = new Set();
  const walkNode = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 6 || seen.has(node)) return;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      assert(!badKey.test(key), `facade exposes pointer-like key: ${key}`);
      walkNode(value, depth + 1);
    }
  };
  walkNode(facade, 0);
  const code = stripComments(readFileSync(join(pkgRoot, "dist", "sdk.js"), "utf8"));
  const hit = code.match(badParam);
  assert(!hit, `facade declares pointer-like parameter: ${hit?.[0]}`);
  return "no pointer-like key or parameter on the facade";
});

check("M31 named exports are preserved", () => {
  for (const name of ["version", "discoverBackends", "getCapabilities", "createPhysics", "PhysX"]) {
    assert(name in primary, `primary entry lost export ${name}`);
  }
  assert(primary.createPhysics === facade.simple.createWorld, "createPhysics is not shared with facade");
  return "createPhysics / PhysX / core exports intact";
});

// ---- report -----------------------------------------------------------------
const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\nverify_genesis_api: ${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) process.exit(1);
