/** M31.1 deterministic Lane-C self-test: path tracing status + visual BVH.
 *
 *  No npm graphics dependencies are installed. The owned TypeScript files are
 *  transpiled on the fly with the locally installed TypeScript and loaded from
 *  a temporary directory; every third-party module is supplied by a stubbed
 *  `load` function injected into the factories.
 *
 *  Asserts:
 *    - getPathTracingStatus() is never VERIFIED under stubs (import != proof);
 *      all-imports-resolved => EXPERIMENTAL, a rejected dep => BLOCKED;
 *    - createPathTracer() delegates render/quality/dispose and stays
 *      EXPERIMENTAL; unavailable deps => null plus an explicit status;
 *    - buildVisualBVH() raycast/refit/serialize/deserialize call order and
 *      exact numeric hits from a stubbed three-mesh-bvh; typed failure when the
 *      dependency rejects.
 *
 *  Run: `node scripts/m31-1-bvh-selftest.mjs` from packages/physx-web/.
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

const tmp = mkdtempSync(join(tmpdir(), "m31-1-bvh-"));
// The emitted .js files use ESM syntax; scope them as modules so Node loads
// them as such without requiring a package.json change in the owned tree.
writeFileSync(join(tmp, "package.json"), JSON.stringify({ type: "module" }));
const emitted = ["loader.ts", "pathtracing.ts", "bvh.ts"];
for (const file of emitted) {
  writeFileSync(join(tmp, file.replace(/\.ts$/, ".js")), transpile(file));
}

const modUrl = (name) => pathToFileURL(join(tmp, name)).href;
const pt = await import(modUrl("pathtracing.js"));
const bvhmod = await import(modUrl("bvh.js"));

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

// ---- getPathTracingStatus -------------------------------------------------
await check("status: all imports resolved => EXPERIMENTAL, never VERIFIED", async () => {
  const seen = [];
  const load = async (spec) => { seen.push(spec); return {}; };
  const status = await pt.getPathTracingStatus({ load });
  assert(status.status === "EXPERIMENTAL", `status=${status.status}`);
  assert(status.status !== "VERIFIED", "an import probe returned VERIFIED");
  assert(status.blockers.length === 0, `blockers=${JSON.stringify(status.blockers)}`);
  for (const spec of pt.PATH_TRACING_MODULES) {
    assert(seen.includes(spec), `did not probe ${spec}`);
  }
  assert(seen.includes("three-gpu-pathtracer/webgpu"), "did not probe the one real WebGPU path tracer");
  assert(status.reasons.some((r) => r.includes("import resolved")), "missing import-only reason");
  assert(status.reasons.some((r) => /VERIFIED|CDP|qualified/.test(r)), "missing qualification reason");
  return `status=${status.status}, probed=${seen.length} modules, reasons=${status.reasons.length}`;
});

await check("status: rejected dependency => BLOCKED, never VERIFIED", async () => {
  const load = async (spec) => {
    if (spec === "xatlas-web") throw new Error("stub: xatlas-web missing");
    return {};
  };
  const status = await pt.getPathTracingStatus({ load });
  assert(status.status === "BLOCKED", `status=${status.status}`);
  assert(status.status !== "VERIFIED", "blocked status returned VERIFIED");
  assert(status.blockers.some((b) => b.includes("xatlas-web")), `blockers=${JSON.stringify(status.blockers)}`);
  return `status=${status.status}, blocker=${status.blockers[0]}`;
});

await check("status: default load (no graphics deps installed) never VERIFIED", async () => {
  const status = await pt.getPathTracingStatus();
  assert(status.status !== "VERIFIED", `default probe returned VERIFIED: ${JSON.stringify(status)}`);
  return `status=${status.status}, blockers=${status.blockers.length}`;
});

// ---- createPathTracer -----------------------------------------------------
await check("createPathTracer: real WebGPUPathTracer wrapper, stays EXPERIMENTAL", async () => {
  const calls = [];
  let instance = null;
  const RENDERER = {
    name: "laneA-renderer",
    scene: { id: "scene" },
    camera: { id: "camera" },
    importPath: "three/webgpu",
  };
  class StubWebGPUPathTracer {
    constructor(renderer) {
      instance = this;
      calls.push(["constructor", renderer === RENDERER]);
      this.maxSamples = 0;
      this.maxBounces = 0;
      this.disposeCount = 0;
    }
    setScene(scene, camera) {
      calls.push(["setScene", scene === RENDERER.scene && camera === RENDERER.camera]);
    }
    renderSample() { calls.push(["renderSample"]); }
    updateCamera() { calls.push(["updateCamera"]); }
    reset() { calls.push(["reset"]); }
    dispose() { calls.push(["dispose"]); this.disposeCount += 1; }
  }
  const load = async (spec) => (spec === pt.PATH_TRACING_MODULE
    ? { WebGPUPathTracer: StubWebGPUPathTracer }
    : {});
  const statuses = [];
  const tracer = await pt.createPathTracer(
    RENDERER,
    { quality: "high", onStatus: (s) => statuses.push(s) },
    { load },
  );
  assert(tracer !== null, "createPathTracer returned null despite stubs");
  assert(tracer.module === "three-gpu-pathtracer/webgpu", `module=${tracer.module}`);
  assert(tracer.getStatus().status === "EXPERIMENTAL", `status=${tracer.getStatus().status}`);
  assert(tracer.getStatus().status !== "VERIFIED", "getStatus returned VERIFIED");
  assert(instance.maxSamples === 32 && instance.maxBounces === 4,
    `high budgets=${instance.maxSamples}/${instance.maxBounces}`);
  assert(calls.some((c) => c[0] === "constructor" && c[1] === true), "renderer was not passed through");
  assert(calls.some((c) => c[0] === "setScene" && c[1] === true), "scene/camera not forwarded");

  tracer.setQuality("ultra");
  assert(instance.maxSamples === 64 && instance.maxBounces === 6,
    `ultra budgets=${instance.maxSamples}/${instance.maxBounces}`);
  tracer.updateCamera();
  tracer.render();
  tracer.render();
  tracer.reset();
  tracer.dispose();
  tracer.dispose();

  const telemetry = tracer.getTransferTelemetry();
  assert(telemetry.renderCalls === 2, `renderCalls=${telemetry.renderCalls}`);
  assert(telemetry.qualityChanges === 2, `qualityChanges=${telemetry.qualityChanges}`);
  assert(telemetry.cameraUpdates === 1, `cameraUpdates=${telemetry.cameraUpdates}`);
  assert(telemetry.resetCalls === 3, `resetCalls=${telemetry.resetCalls}`);
  assert(telemetry.disposeCalls === 1, `disposeCalls=${telemetry.disposeCalls}`);
  assert(tracer.getZeroCopyPaths().length === 0, "zero-copy paths must be empty by default");
  assert(calls.filter((c) => c[0] === "renderSample").length === 2, "underlying renderSample not called twice");
  assert(calls.filter((c) => c[0] === "updateCamera").length === 1, "underlying updateCamera not called once");
  assert(calls.filter((c) => c[0] === "dispose").length === 1, "underlying dispose not idempotent");
  assert(statuses.length === 1 && statuses[0].status === "EXPERIMENTAL", `onStatus=${JSON.stringify(statuses)}`);
  return `renderCalls=${telemetry.renderCalls}, disposeCalls=${telemetry.disposeCalls}, status=EXPERIMENTAL`;
});

await check("createPathTracer: unavailable deps => null + explicit status", async () => {
  let reported = null;
  const load = async (spec) => {
    if (spec === "xatlas-web") throw new Error("stub: xatlas-web missing");
    return {};
  };
  const tracer = await pt.createPathTracer({}, { onStatus: (s) => { reported = s; } }, { load });
  assert(tracer === null, "expected null when a dependency is unavailable");
  assert(reported !== null, "onStatus was not called on the null path");
  assert(reported.status === "BLOCKED", `reported.status=${reported.status}`);
  assert(reported.blockers.some((b) => b.includes("xatlas-web")), `blockers=${JSON.stringify(reported.blockers)}`);
  const last = pt.getLastCreatePathTracerStatus();
  assert(last && last.status === "BLOCKED", `lastCreateStatus=${JSON.stringify(last)}`);
  return `null + status=${reported.status}`;
});

// ---- buildVisualBVH -------------------------------------------------------
await check("buildVisualBVH: raycast/refit/serialize/deserialize order + numeric hits", async () => {
  const log = [];
  const rayArgs = [];
  class StubMeshBVH {
    constructor(geometry) {
      this.geometry = geometry;
      this.nodeCount = 2;
      this.depth = 1;
      log.push("construct");
    }
    raycast(ray, side) {
      log.push("raycast");
      rayArgs.push({ origin: ray.origin, direction: ray.direction, side });
      return [{ distance: 2.5, point: { x: 1, y: 2, z: 3 }, faceIndex: 7 }];
    }
    refit() { log.push("refit"); }
    serialize() { log.push("serialize"); return { blob: "stub-payload" }; }
    static deserialize(payload, target) {
      log.push("deserialize");
      target.restored = payload;
      return target;
    }
  }
  const load = async (spec) => {
    assert(spec === "three-mesh-bvh", `unexpected specifier ${spec}`);
    return { MeshBVH: StubMeshBVH };
  };
  const mesh = { geometry: { index: { count: 9 }, attributes: { position: { count: 3 } } } };
  const visual = await bvhmod.buildVisualBVH(mesh, { load });

  const hits = visual.raycast({ origin: [0, 0, 0], direction: [0, 0, -1] }, 2);
  assert(hits.length === 1, `hits.length=${hits.length}`);
  assert(hits[0].distance === 2.5, `distance=${hits[0].distance}`);
  assert(JSON.stringify(hits[0].point) === "[1,2,3]", `point=${JSON.stringify(hits[0].point)}`);
  assert(hits[0].faceIndex === 7, `faceIndex=${hits[0].faceIndex}`);
  assert(JSON.stringify(rayArgs[0].origin) === JSON.stringify({ x: 0, y: 0, z: 0 }), "origin not normalised");
  assert(JSON.stringify(rayArgs[0].direction) === JSON.stringify({ x: 0, y: 0, z: -1 }), "direction not normalised");
  assert(rayArgs[0].side === 2, `side=${rayArgs[0].side}`);

  visual.refit();
  const serialized = visual.serialize();
  assert(serialized.format === "m31-1-visual-bvh", `format=${serialized.format}`);
  assert(serialized.version === 1, `version=${serialized.version}`);
  assert(JSON.stringify(serialized.payload) === JSON.stringify({ blob: "stub-payload" }), "payload lost");
  visual.deserialize(serialized);

  const expected = ["construct", "raycast", "refit", "serialize", "deserialize"];
  assert(JSON.stringify(log) === JSON.stringify(expected), `call order ${JSON.stringify(log)} != ${JSON.stringify(expected)}`);

  const stats = visual.getStats();
  assert(stats.triangles === 3, `triangles=${stats.triangles}`);
  assert(stats.nodes === 2, `nodes=${stats.nodes}`);
  assert(stats.depth === 1, `depth=${stats.depth}`);
  assert(stats.generatedBy === "three-mesh-bvh" && stats.advisoryOnly === true, "missing advisory-only markers");

  const telemetry = visual.getQueryTelemetry();
  assert(telemetry.raycastCalls === 1, `raycastCalls=${telemetry.raycastCalls}`);
  assert(telemetry.refitCalls === 1, `refitCalls=${telemetry.refitCalls}`);
  assert(telemetry.serializeCalls === 1, `serializeCalls=${telemetry.serializeCalls}`);
  assert(telemetry.deserializeCalls === 1, `deserializeCalls=${telemetry.deserializeCalls}`);

  let rejectedEnvelope = false;
  try { visual.deserialize({ format: "bogus", version: 9 }); } catch { rejectedEnvelope = true; }
  assert(rejectedEnvelope, "invalid envelope was accepted");
  return `hits=${hits.length} distance=${hits[0].distance} callOrder=${log.join(">")}`;
});

await check("getStats: aggregates real getBVHExtremes(), never invents counts", async () => {
  const extremes = [
    { nodeCount: 3, depth: { max: 2 } },
    { nodeCount: 4, depth: { max: 5 } },
  ];
  class StubBVH {
    constructor(geometry) { this.geometry = geometry; }
    raycast() { return []; }
    refit() {}
    serialize() { return {}; }
    static deserialize(_payload, target) { return target; }
  }
  const load = async (spec) => {
    if (spec === "three-mesh-bvh") return { MeshBVH: StubBVH, getBVHExtremes: () => extremes };
    return {};
  };
  const mesh = { geometry: { index: { count: 9 }, attributes: { position: { count: 3 } } } };
  const visual = await bvhmod.buildVisualBVH(mesh, { load });
  const stats = visual.getStats();
  assert(stats.triangles === 3, `triangles=${stats.triangles}`);
  assert(stats.nodes === 7, `nodes=${stats.nodes}`);
  assert(stats.depth === 5, `depth=${stats.depth}`);
  assert(stats.generatedBy === "three-mesh-bvh" && stats.advisoryOnly === true, "missing advisory markers");
  return `triangles=${stats.triangles} nodes=${stats.nodes} depth=${stats.depth}`;
});

await check("buildVisualBVH: missing dependency throws typed error", async () => {
  const mesh = { geometry: {} };
  let thrown = null;
  try {
    await bvhmod.buildVisualBVH(mesh, { load: async () => { throw new Error("stub: no three-mesh-bvh"); } });
  } catch (error) {
    thrown = error;
  }
  assert(thrown !== null, "buildVisualBVH did not throw");
  assert(thrown.name === "OptionalModuleUnavailableError", `name=${thrown.name}`);
  assert(thrown.code === "OPTIONAL_MODULE_UNAVAILABLE", `code=${thrown.code}`);
  assert(thrown.module === "three-mesh-bvh", `module=${thrown.module}`);
  return `${thrown.name} code=${thrown.code} module=${thrown.module}`;
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\nm31-1-bvh-selftest: ${failures === 0 ? "PASS" : "FAIL"} (${failures} failure(s)).`);
if (failures > 0) process.exit(1);
