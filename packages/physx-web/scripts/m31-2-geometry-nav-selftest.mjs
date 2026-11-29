/** Deterministic self-test for the optional ./geometry and ./navigation entries.
 *
 * No network, no installed manifold-3d / Recast packages, no dist/ build. The
 * three owned TypeScript sources are transpiled with the local `typescript`
 * devDependency into a temp dir as .mjs (rewriting ./loader.js -> ./loader.mjs)
 * and driven through injected stub loaders. Every assertion is printed with a
 * real PASS/FAIL line so the output can be pasted into the relay.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.dirname(scriptDir);

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) {
    passed++;
    console.log(`  PASS ${label}`);
  } else {
    failed++;
    console.error(`  FAIL ${label}`);
  }
}
function eq(actual, expected, label) {
  ok(Object.is(actual, expected), `${label} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}
function deep(actual, expected, label) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), `${label} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}
function throws(fn, label, check) {
  try {
    fn();
    ok(false, `${label} (expected a throw)`);
  } catch (error) {
    ok(check ? check(error) : true, label);
    return error;
  }
  return undefined;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "m31-2-geonav-"));
try {
  console.log("== transpile owned sources ==");
  const owned = ["geometry.ts", "navigation.ts", "loader.ts"];
  for (const file of owned) {
    const source = fs.readFileSync(path.join(pkgRoot, "src", file), "utf8");
    const out = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: file,
    }).outputText.replace(/\.\/loader\.js/g, "./loader.mjs");
    fs.writeFileSync(path.join(tmp, file.replace(/\.ts$/, ".mjs")), out, "utf8");
  }
  ok(true, "transpiled geometry.ts / navigation.ts / loader.ts to temp .mjs");

  const geoText = fs.readFileSync(path.join(tmp, "geometry.mjs"), "utf8");
  const navText = fs.readFileSync(path.join(tmp, "navigation.mjs"), "utf8");
  ok(!/from\s+["']manifold-3d["']/.test(geoText), "geometry.mjs has no static manifold-3d import");
  ok(!/from\s+["']@recast-navigation\//.test(navText), "navigation.mjs has no static recast import");
  ok(geoText.includes("./loader.mjs") && navText.includes("./loader.mjs"), "both wrappers route through loader.mjs");

  const geometryMod = await import(pathToFileURL(path.join(tmp, "geometry.mjs")).href);
  const navigationMod = await import(pathToFileURL(path.join(tmp, "navigation.mjs")).href);
  const { createGeometryEngine, GeometryUnavailableError } = geometryMod;
  const { createNavigation, NavigationUnavailableError } = navigationMod;
  ok(typeof createGeometryEngine === "function" && typeof createNavigation === "function", "factories imported");

  /* ---------------- geometry ---------------- */
  console.log("\n== geometry ==");
  const geoLoadCalls = [];
  const callOrder = [];
  let deletedCount = 0;
  let setupCount = 0;

  function makeManifold(v, area) {
    const inst = {
      v,
      area,
      add(o) { callOrder.push("add"); return makeManifold(this.v + o.v, this.area + o.area); },
      subtract(o) { callOrder.push("subtract"); return makeManifold(this.v - o.v, this.area - o.area); },
      intersect(o) { callOrder.push("intersect"); return makeManifold(this.v * o.v, this.area * o.area); },
      volume() { return this.v; },
      surfaceArea() { return this.area; },
      status() { return "NoError"; },
      getMesh() {
        return {
          numProp: 3,
          vertProperties: Float32Array.from([this.v, this.area, 0]),
          triVerts: Uint32Array.from([0, 1, 2]),
        };
      },
      delete() { deletedCount++; },
    };
    return inst;
  }
  const manifoldModule = {
    setup() { setupCount++; },
    Manifold: {
      ofMesh(mesh) { return makeManifold(mesh.vertProperties[0], mesh.vertProperties[1]); },
    },
  };
  const geoLoad = async (spec) => {
    geoLoadCalls.push(spec);
    if (spec === "manifold-3d") return { default: async () => manifoldModule };
    throw new Error(`unexpected specifier ${spec}`);
  };

  const geo = await createGeometryEngine({ load: geoLoad });
  eq(geoLoadCalls.length, 0, "geometry load is lazy (no call after createGeometryEngine)");

  // First vertex encodes (volume, area) for the stub; remaining two vertices
  // make indices [0,1,2] a valid single triangle for createCollider.
  const a = { vertices: [10, 30, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] };
  const b = { vertices: [4, 12, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] };

  const u = await geo.union(a, b);
  eq(u.valid, true, "union valid");
  eq(u.status, "NoError", "union status");
  eq(u.volume, 14, "union volume 10+4");
  eq(u.surfaceArea, 42, "union area 30+12");
  eq(u.vertices[0], 14, "union result vertices carry volume");
  eq(u.indices.length, 3, "union result indices length");

  const s = await geo.subtract(a, b);
  eq(s.volume, 6, "subtract volume 10-4");
  eq(s.surfaceArea, 18, "subtract area 30-12");

  const i = await geo.intersect(a, b);
  eq(i.volume, 40, "intersect volume 10*4");
  eq(i.surfaceArea, 360, "intersect area 30*12");

  deep(callOrder, ["add", "subtract", "intersect"], "boolean-op call order add/subtract/intersect");
  eq(geoLoadCalls.length, 1, "manifold-3d loaded exactly once");
  eq(geoLoadCalls[0], "manifold-3d", "geometry specifier is manifold-3d");
  eq(setupCount, 1, "manifold setup() called once");

  eq(await geo.volume(a), 10, "volume(a) = 10");
  eq(await geo.surfaceArea(a), 30, "surfaceArea(a) = 30");
  deep(await geo.validate(a), { valid: true, status: "NoError" }, "validate(a)");

  // A structural stand-in for WasmSession.addTriangleMesh(). It records the
  // real triangle-soup data it was fed and returns a genuine body-handle shape.
  const cookedInputs = [];
  const cooker = {
    async addTriangleMesh(d) {
      cookedInputs.push(d);
      return { id: 7, generation: 1, kind: "triangle-mesh" };
    },
  };
  const collider = await geo.createCollider(a, cooker);
  eq(collider.kind, "cooked-triangle-mesh", "collider is a cooked shape, not a descriptor");
  eq(collider.body.id, 7, "collider carries the real cooked body handle id");
  eq(collider.body.kind, "triangle-mesh", "collider body kind is triangle-mesh");
  eq(collider.vertexCount, 3, "collider vertexCount");
  eq(collider.triangleCount, 1, "collider triangleCount");
  eq(collider.staticOnly, true, "collider is marked static-only");
  eq(cookedInputs.length, 1, "cooker.addTriangleMesh called exactly once");
  ok(cookedInputs[0].vertices instanceof Float32Array && cookedInputs[0].indices instanceof Uint32Array,
    "real typed triangle soup handed to the PhysX cooker");
  await geo.createCollider({ vertices: [1, 2], indices: [0, 1, 2] }, cooker).then(
    () => ok(false, "createCollider rejects non-triple vertices (expected a throw)"),
    (e) => ok(e instanceof Error, "createCollider rejects non-triple vertices"),
  );
  await geo.createCollider({ vertices: [1, 2, 3], indices: [0, 1, 9] }, cooker).then(
    () => ok(false, "createCollider rejects out-of-range index (expected a throw)"),
    (e) => ok(e instanceof Error, "createCollider rejects out-of-range index"),
  );
  await geo.createCollider(a, null).then(
    () => ok(false, "createCollider rejects a missing cooker (expected a throw)"),
    (e) => ok(e instanceof Error, "createCollider rejects a missing cooker"),
  );
  ok(deletedCount > 0, `manifold instances released (deletedCount=${deletedCount})`);

  const badGeoLoad = async () => { throw new Error("wasm-not-found"); };
  const badGeo = await createGeometryEngine({ load: badGeoLoad });
  const geoErr = await badGeo.volume(a).then(() => undefined, (e) => e);
  ok(geoErr instanceof GeometryUnavailableError, "rejected dep -> GeometryUnavailableError");
  eq(geoErr?.name, "GeometryUnavailableError", "geometry error name");
  eq(geoErr?.code, "GEOMETRY_UNAVAILABLE", "geometry error code");
  eq(geoErr?.module, "manifold-3d", "geometry error module");
  ok(String(geoErr?.reason).includes("wasm-not-found"), "geometry error reason propagated");

  /* ---------------- navigation ---------------- */
  console.log("\n== navigation ==");
  const navLoadCalls = [];
  const genCalls = [];
  const crowdUpdateCalls = [];
  const queryDestroyCount = [];
  let meshSeq = 0;
  const newNavMesh = (tag) => ({ id: ++meshSeq, tag });

  class NavMeshQuery {
    constructor(navMesh) { this.navMesh = navMesh; }
    computePath(start, end) {
      return {
        success: true,
        path: [
          { x: start.x, y: start.y, z: start.z },
          { x: 0.5, y: 0.5, z: 0.5 },
          { x: end.x, y: end.y, z: end.z },
        ],
      };
    }
    findClosestPoint(position) {
      return { success: true, status: 0, polyRef: 42, point: { ...position }, isPointOverPoly: true };
    }
    destroy() { queryDestroyCount.push(this.navMesh.id); }
  }
  class Crowd {
    constructor(navMesh, params) { this.navMesh = navMesh; this.params = params; this.agents = []; }
    addAgent(position, params) {
      const agent = {
        pos: { x: position.x, y: position.y, z: position.z },
        params,
        requestMoveTarget(p) { this.target = { ...p }; return true; },
        position() { return { ...this.pos }; },
      };
      this.agents.push(agent);
      return agent;
    }
    update(dt, timeSinceLastCalled, maxSubSteps) {
      crowdUpdateCalls.push({ dt, timeSinceLastCalled, maxSubSteps });
    }
    removeAgent(agent) {
      const idx = this.agents.indexOf(agent);
      if (idx >= 0) this.agents.splice(idx, 1);
    }
    destroy() {}
  }
  const core = {
    NavMeshQuery,
    Crowd,
    exportNavMesh(navMesh) { return Uint8Array.from([1, 2, 3, navMesh.id]); },
    importNavMesh() { return { navMesh: newNavMesh("imported") }; },
  };
  const generators = {
    generateSoloNavMesh(positions, indices, config) {
      genCalls.push({ positions, indices, config });
      return { success: true, navMesh: newNavMesh("built") };
    },
  };
  const navLoad = async (spec) => {
    navLoadCalls.push(spec);
    if (spec === "@recast-navigation/core") return core;
    if (spec === "@recast-navigation/generators") return generators;
    throw new Error(`unexpected specifier ${spec}`);
  };

  const nav = await createNavigation({ load: navLoad });
  eq(navLoadCalls.length, 0, "navigation load is lazy (no call after createNavigation)");

  const mesh = await nav.build({ positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1, 2] });
  eq(mesh.__kind, "navmesh", "build returns navmesh handle");
  eq(navLoadCalls.length, 1, "only generators loaded by build");
  eq(navLoadCalls[0], "@recast-navigation/generators", "build specifier");
  eq(genCalls.length, 1, "generateSoloNavMesh called once");

  const p1 = await nav.findPath(mesh, [0, 0, 0], [1, 1, 1]);
  const p2 = await nav.findPath(mesh, [0, 0, 0], [1, 1, 1]);
  eq(p1.success, true, "findPath success");
  deep(p1.path, [[0, 0, 0], [0.5, 0.5, 0.5], [1, 1, 1]], "findPath path tuples");
  deep(p1, p2, "two identical findPath calls are deep-equal (deterministic)");
  ok(navLoadCalls.includes("@recast-navigation/core"), "core loaded by findPath");

  const np = await nav.nearestPoint(mesh, [0.25, 0, 0.75]);
  eq(np.success, true, "nearestPoint success");
  eq(np.status, 0, "nearestPoint status");
  eq(np.polyRef, 42, "nearestPoint polyRef");
  eq(np.isPointOverPoly, true, "nearestPoint isPointOverPoly");
  deep(np.point, [0.25, 0, 0.75], "nearestPoint point tuple");
  eq(queryDestroyCount.length, 3, "NavMeshQuery destroyed after each query (2 paths + 1 nearest)");

  const crowd = await nav.crowd({ maxAgents: 8, maxAgentRadius: 0.5 });
  eq(crowd.__kind, "crowd", "crowd returns crowd handle");
  const agent = nav.addAgent(crowd, [0, 0, 0], { radius: 0.5, maxSpeed: 2 });
  eq(agent.__kind, "agent", "addAgent returns agent handle");
  nav.update(crowd, 0.016, 0, 1);
  deep(crowdUpdateCalls[crowdUpdateCalls.length - 1], { dt: 0.016, timeSinceLastCalled: 0, maxSubSteps: 1 }, "nav.update forwards dt/tslc/maxSubSteps");
  nav.removeAgent(crowd, agent);

  const adapter = nav.createAdapter(crowd);
  const handle = await adapter.addAgent(7, [1, 2, 3]);
  eq(handle.__kind, "agent", "adapter.addAgent returns agent handle");
  deep(adapter.getAgentHandle(7), handle, "adapter.getAgentHandle maps entity -> handle");
  deep(adapter.getPosition(7), [1, 2, 3], "adapter.getPosition maps entity -> tuple");
  eq(adapter.size, 1, "adapter size after add");
  adapter.update(0.2);
  deep(crowdUpdateCalls[crowdUpdateCalls.length - 1], { dt: 0.2, timeSinceLastCalled: undefined, maxSubSteps: undefined }, "adapter.update uses resolved crowd");
  eq(adapter.removeAgent(7), true, "adapter.removeAgent removes mapping");
  eq(adapter.size, 0, "adapter size after remove");
  eq(adapter.removeAgent(7), false, "adapter.removeAgent on unknown entity is false");

  const lazyAdapter = nav.createAdapter();
  throws(
    () => lazyAdapter.update(0.1),
    "adapter.update throws before crowd resolved",
    (e) => e instanceof NavigationUnavailableError,
  );
  await lazyAdapter.addAgent(9, [0, 0, 0]);
  lazyAdapter.update(0.1);
  ok(true, "adapter.update works after lazy crowd resolved by addAgent");

  const bytes = await nav.serialize(mesh);
  ok(bytes instanceof Uint8Array, "serialize returns Uint8Array");
  const mesh2 = await nav.deserialize(bytes);
  eq(mesh2.__kind, "navmesh", "deserialize returns navmesh handle");
  ok(mesh2.id !== mesh.id, "deserialize produces a distinct navmesh");

  const stale = { id: mesh.id + 999, generation: 1, __kind: "navmesh" };
  const staleErr = await nav.findPath(stale, [0, 0, 0], [1, 1, 1]).then(() => undefined, (e) => e);
  ok(staleErr instanceof NavigationUnavailableError, "foreign navmesh handle throws typed error");

  const badNavLoad = async () => { throw new Error("recast-no-wasm"); };
  const badNav = await createNavigation({ load: badNavLoad });
  const navErr = await badNav.build({ positions: [], indices: [] }).then(() => undefined, (e) => e);
  ok(navErr instanceof NavigationUnavailableError, "rejected nav dep -> NavigationUnavailableError");
  eq(navErr?.name, "NavigationUnavailableError", "navigation error name");
  eq(navErr?.code, "NAVIGATION_UNAVAILABLE", "navigation error code");
  eq(navErr?.module, "@recast-navigation/generators", "navigation error module");
  ok(String(navErr?.reason).includes("recast-no-wasm"), "navigation error reason propagated");

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
