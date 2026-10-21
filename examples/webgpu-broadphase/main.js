import PhysXWebModule from "../../build/wasm/physx-web.js";
import { comparePairSets, cpuBroadphase, deterministicBounds, validateBounds } from "../../platform/web/broadphase_reference.js";
import { requestWebGPUBackend } from "../../platform/web/webgpu_backend.js";

const output = document.querySelector("#output");
const reports = [];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const box = (id, x0, y0, z0, x1, y1, z1, flags = 1) => ({ id, flags, minX: x0, minY: y0, minZ: z0, maxX: x1, maxY: y1, maxZ: z1 });

async function runCase(backend, name, bounds, { pairCapacity } = {}) {
  const cpuStart = performance.now();
  const expected = cpuBroadphase(bounds);
  const cpuReferenceMs = performance.now() - cpuStart;
  const actual = await backend.runBroadphase(bounds, { pairCapacity });
  const comparison = comparePairSets(expected, actual.pairs, actual.overflow);
  const record = { name, objects: bounds.length, expectedPairs: expected.length, actualPairs: actual.pairCount,
    outputPairs: actual.pairs.length, missing: comparison.missing.length, extra: comparison.extra.length,
    duplicates: comparison.duplicates, selfPairs: comparison.selfPairs, overflow: actual.overflow,
    pass: comparison.pass, cpuReferenceMs, webgpu: { dispatchWorkgroups: actual.dispatchWorkgroups,
      synchronized: actual.synchronized, timings: actual.timings } };
  reports.push(record);
  assert(comparison.pass === !actual.overflow, `${name}: differential result mismatch ${JSON.stringify(record)}`);
  return { expected, actual, comparison, record };
}

function createPhysXApi(module) {
  const wrap = (name, result, args) => module.cwrap(name, result, args);
  return {
    createWorld: wrap("pxwCreateWorld", "number", ["number", "number", "number"]),
    createBox: wrap("pxwCreateBox", "number", Array(9).fill("number")),
    setTransform: wrap("pxwSetBodyTransform", "number", ["number", "number", "number", "number", "number"]),
    step: wrap("pxwStep", "number", ["number", "number"]),
    boundsCount: wrap("pxwGetBroadphaseBoundsCount", "number", ["number"]),
    getBounds: wrap("pxwGetBroadphaseBounds", "number", ["number", "number", "number"]),
    destroyBody: wrap("pxwDestroyBody", "number", ["number", "number"]),
    destroyWorld: wrap("pxwDestroyWorld", "number", ["number"]),
    getError: wrap("pxwGetLastError", "number", []),
  };
}

function readPhysXBounds(module, api, world) {
  const extractionStart = performance.now();
  const count = api.boundsCount(world);
  assert(count >= 0, `PhysX bounds count failed, error=${api.getError()}`);
  const ptr = module._malloc(Math.max(32, count * 32));
  assert(ptr, "WASM bounds allocation failed");
  try {
    const written = api.getBounds(world, ptr, count);
    assert(written === count, `PhysX bounds copy failed: got ${written}, error=${api.getError()}`);
    const view = new DataView(module.HEAPU8.buffer, ptr, count * 32);
    const bounds = [];
    for (let i = 0; i < count; ++i) {
      const offset = i * 32;
      bounds.push({ id: view.getUint32(offset, true), flags: view.getUint32(offset + 4, true),
        minX: view.getFloat32(offset + 8, true), minY: view.getFloat32(offset + 12, true), minZ: view.getFloat32(offset + 16, true),
        maxX: view.getFloat32(offset + 20, true), maxY: view.getFloat32(offset + 24, true), maxZ: view.getFloat32(offset + 28, true) });
    }
    return { bounds: validateBounds(bounds), extractionMs: performance.now() - extractionStart };
  } finally { module._free(ptr); }
}

async function runPhysXScene(backend, module) {
  const api = createPhysXApi(module);
  const world = api.createWorld(0, 0, 0);
  assert(world, "PhysX WASM world creation failed");
  const bodies = [];
  try {
    const create = (mode, x) => {
      const body = api.createBox(world, mode, x, 0, 0, 1, 1, 1, 1);
      assert(body, `PhysX box creation failed, error=${api.getError()}`);
      bodies.push(body);
      return body;
    };
    const fixed = create(0, 0);
    const dynamic = create(1, 1.5);
    const moving = create(1, 10);
    const initialSnapshot = readPhysXBounds(module, api, world);
    const initialBounds = initialSnapshot.bounds;
    assert(initialBounds.length === 3 && initialBounds.some((b) => b.id === fixed && b.flags === 0) &&
      initialBounds.some((b) => b.id === dynamic && b.flags === 1), "PhysX body handles/mobility flags missing from bounds snapshot");
    const first = await runCase(backend, "physx-wasm-scene-frame-0", initialBounds);
    const position = module._malloc(12), rotation = module._malloc(16);
    try {
      new Float32Array(module.HEAPU8.buffer, position, 3).set([0, 0, 0]);
      new Float32Array(module.HEAPU8.buffer, rotation, 4).set([0, 0, 0, 1]);
      assert(api.setTransform(world, moving, position, rotation, 1), "PhysX transform update failed");
      assert(api.step(world, 1 / 60), "PhysX simulation step failed");
    } finally { module._free(position); module._free(rotation); }
    const movedSnapshot = readPhysXBounds(module, api, world);
    const movedBounds = movedSnapshot.bounds;
    const moved = await runCase(backend, "physx-wasm-scene-frame-1", movedBounds);
    const pairKey = ([a, b]) => `${a}:${b}`;
    const firstPairSet = new Set(first.expected.map(pairKey));
    const movedPairSet = new Set(moved.expected.map(pairKey));
    const pairSetChanged = firstPairSet.size !== movedPairSet.size || [...firstPairSet].some((pair) => !movedPairSet.has(pair));
    const movingBefore = initialBounds.find((entry) => entry.id === moving);
    const movingAfter = movedBounds.find((entry) => entry.id === moving);
    assert(pairSetChanged && movingBefore && movingAfter && movingBefore.minX !== movingAfter.minX,
      "moving PhysX scene did not produce updated actor bounds and a changed pair set");
    assert(bodies.every((id) => movedBounds.some((entry) => entry.id === id)), "stable PhysX handle ids changed during frame");
    for (const body of bodies) assert(api.destroyBody(world, body), `PhysX body destroy failed (${body})`);
    reports.push({ name: "physx-wasm-moving-scene", objects: 3, frames: 2, actorBoundsFromPhysX: true,
      pairsBefore: firstPairSet.size, pairsAfter: movedPairSet.size, extractionMs: [initialSnapshot.extractionMs, movedSnapshot.extractionMs],
      movingBoundsChangedPairSet: true, stableActorHandles: true, pass: true });
  } finally { api.destroyWorld(world); }
}

function runWasmCpuFallbackSmoke(module) {
  const api = createPhysXApi(module);
  const world = api.createWorld(0, 0, 0);
  assert(world, "WASM fallback world creation failed");
  try {
    const a = api.createBox(world, 0, 0, 0, 0, 1, 1, 1, 1);
    const b = api.createBox(world, 1, 5, 0, 0, 1, 1, 1, 1);
    assert(a && b, "WASM fallback actors could not be created");
    for (let frame = 0; frame < 3; ++frame) assert(api.step(world, 1 / 60), `WASM CPU fallback step ${frame} failed`);
    const snapshot = readPhysXBounds(module, api, world);
    const pairs = cpuBroadphase(snapshot.bounds);
    assert(snapshot.bounds.length === 2 && Number.isFinite(snapshot.bounds[0].minX) && pairs.length === 0,
      "WASM CPU fallback did not preserve a finite, separated scene");
    return { pass: true, backend: "physx-wasm-cpu", steps: 3, objects: snapshot.bounds.length,
      pairs: pairs.length, extractionMs: snapshot.extractionMs };
  } finally { api.destroyWorld(world); }
}

async function runM18() {
try {
  const physxModule = await PhysXWebModule({ locateFile: (path) => new URL(`../../build/wasm/${path}`, import.meta.url).href });
  const backend = await requestWebGPUBackend();
  if (!backend.available) {
    const fallback = runWasmCpuFallbackSmoke(physxModule);
    output.textContent = ["WEBGPU_UNAVAILABLE_WASM_CPU_FALLBACK_PASS", `reason=${backend.unavailableReason}`,
      `fallback=${JSON.stringify(fallback)}`, "M18_STATUS=PARTIAL (WebGPU is unavailable on this adapter/browser)"].join("\n");
    return;
  }
  const phase0 = await backend.runTrivialCompute(41);
  assert(phase0.output === 42 && phase0.synchronized, `Phase 0 smoke failed: ${JSON.stringify(phase0)}`);

  await runCase(backend, "empty", []);
  await runCase(backend, "one-object", [box(9, 0, 0, 0, 1, 1, 1)]);
  await runCase(backend, "two-separated", [box(8, 0, 0, 0, 1, 1, 1), box(3, 2, 0, 0, 3, 1, 1)]);
  await runCase(backend, "one-overlap", [box(8, 0, 0, 0, 1, 1, 1), box(3, 0.5, 0, 0, 2, 1, 1)]);
  await runCase(backend, "touching-inclusive", [box(10, -1, 0, 0, 0, 1, 1), box(11, 0, 0, 0, 1, 1, 1)]);
  await runCase(backend, "independent-overlaps", [box(20, 0, 0, 0, 1, 1, 1), box(21, 0.5, 0, 0, 1.5, 1, 1), box(22, 5, 0, 0, 6, 1, 1), box(23, 5.5, 0, 0, 6.5, 1, 1)]);
  const mixed = await runCase(backend, "mixed-static-dynamic-unfiltered-spatial-candidates", [
    box(31, 0, 0, 0, 1, 1, 1, 0), box(32, 0.25, 0, 0, 1.25, 1, 1, 0),
    box(33, 0.5, 0, 0, 1.5, 1, 1, 1), box(34, 5, 0, 0, 6, 1, 1, 1),
  ]);
  assert(mixed.expected.length === 3, "broadphase spatial candidates must not apply static/static contact filtering");
  const dense = await runCase(backend, "all-overlapping-8", Array.from({ length: 8 }, (_, i) => box(i + 1, -1, -1, -1, 1, 1, 1, i & 1)));
  assert(dense.expected.length === 8 * 7 / 2, "dense complete-pair formula failed");
  const overflow = await runCase(backend, "deliberate-overflow", Array.from({ length: 4 }, (_, i) => box(i + 1, 0, 0, 0, 1, 1, 1)), { pairCapacity: 2 });
  assert(overflow.actual.overflow && overflow.actual.pairCount === 6 && overflow.actual.pairs.length === 2, "overflow did not report full count and bounded output");
  reports[reports.length - 1].pass = true; // Expected explicit overflow is itself a passing safety check.
  const zeroCapacityOverflow = await runCase(backend, "zero-capacity-overflow", Array.from({ length: 4 }, (_, i) => box(i + 11, 0, 0, 0, 1, 1, 1)), { pairCapacity: 0 });
  assert(zeroCapacityOverflow.actual.overflow && zeroCapacityOverflow.actual.pairCount === 6 && zeroCapacityOverflow.actual.pairs.length === 0,
    "zero-capacity output did not fail safely");
  reports[reports.length - 1].pass = true;

  const adversarial = [box(101, -1e20, -1e20, -1e20, -1e20, -1e20, -1e20),
    box(102, -1e20, -1e20, -1e20, -1e20, -1e20, -1e20),
    box(103, -1e-7, 0, 0, 1e-7, 0, 0), box(104, 1.1e-7, 0, 0, 2e-7, 0, 0),
    box(105, -10, -2, 1, -8, 0, 3)];
  await runCase(backend, "adversarial-large-negative-zero-volume-small-gap", adversarial);
  const invalidInputs = [[box(1, NaN, 0, 0, 1, 1, 1)], [box(1, 1, 0, 0, 0, 1, 1)],
    [box(1, 0, 0, 0, 1, 1, 1), box(1, 0, 0, 0, 1, 1, 1)]];
  for (const invalid of invalidInputs) {
    let referenceRejected = false, gpuInputRejected = false;
    try { validateBounds(invalid); } catch { referenceRejected = true; }
    try { await backend.runBroadphase(invalid); } catch { gpuInputRejected = true; }
    assert(referenceRejected && gpuInputRejected, "CPU reference or WebGPU boundary accepted invalid bounds");
  }
  let capacityRejected = false; try { await backend.runBroadphase([box(1, 0, 0, 0, 1, 1, 1)], { pairCapacity: 1 }); } catch { capacityRejected = true; }
  assert(capacityRejected, "pair output capacity larger than the theoretical maximum was not rejected");
  reports.push({ name: "invalid-nan-inverted-duplicate-id", pass: true });

  for (const size of [8, 16, 32, 64, 128, 256]) {
    for (const seed of [0x18a11, 0x18b22, 0x18c33]) await runCase(backend, `random-n${size}-seed${seed.toString(16)}`, deterministicBounds(seed, size));
  }
  await runPhysXScene(backend, physxModule);

  const performanceRows = [];
  for (const size of [32, 64, 128, 256, 512, 1024]) {
    const record = (await runCase(backend, `performance-n${size}`, deterministicBounds(0x18f44 + size, size))).record;
    performanceRows.push({ objects: size, cpuReferenceMs: record.cpuReferenceMs, timings: record.webgpu.timings,
      pairs: record.expectedPairs, exactSetPass: record.pass });
  }

  const preLoss = [box(501, 0, 0, 0, 1, 1, 1), box(502, 0, 0, 0, 1, 1, 1)];
  const expectedBeforeLoss = cpuBroadphase(preLoss);
  const deviceLoss = await backend.destroy();
  let lostRejected = false;
  try { await backend.runBroadphase(preLoss); } catch { lostRejected = true; }
  const safeFallbackPairs = cpuBroadphase(preLoss);
  const fallbackCheck = comparePairSets(expectedBeforeLoss, safeFallbackPairs);
  const wasmFallback = runWasmCpuFallbackSmoke(physxModule);
  assert(deviceLoss?.reason === "destroyed" && lostRejected && fallbackCheck.pass && wasmFallback.pass,
    "device loss was not rejected cleanly or WASM CPU fallback validation failed");
  reports.push({ name: "destroyed-device-rejected-wasm-cpu-scene-continues", deviceLoss: deviceLoss.reason, wasmFallback, pass: true });

  const failures = reports.filter((report) => report.pass === false);
  assert(failures.length === 0, `${failures.length} differential cases failed`);
  output.textContent = ["M18_WEBGPU_BROADPHASE_DIFFERENTIAL_PASS", `adapter=${JSON.stringify(backend.adapter)}`,
    `phase0=${JSON.stringify(phase0)}`, `scenes=${reports.length}`, `randomized=${reports.filter((r) => r.name.startsWith("random-")).length}`,
    `performance=${JSON.stringify(performanceRows)}`,
    `largestRandomObjects=256`, `sceneIntegration=PhysX WASM actor AABBs from PxShapeExt::getWorldBounds`,
    `staticDynamicPolicy=all eligible body actor AABBs; broadphase does not filter static-static/contact eligibility`,
    `boundarySemantics=inclusive touching is overlap`, `overflow=explicit atomic count+flag; tested`,
    `supportsWebgpuBroadphase=${backend.supportsWebgpuBroadphase}`, `report=${JSON.stringify(reports)}`,
    `M18_STATUS=PASS (validated PhysX-WASM scene-bound-fed AABB candidate generation; normal PxScene.simulate retains its CPU broadphase)`].join("\n");
  console.log("M18_WEBGPU_BROADPHASE_DIFFERENTIAL_PASS", { reports });
} catch (error) {
  output.textContent = `M18_WEBGPU_BROADPHASE_FAIL\n${error?.stack ?? error}\n${JSON.stringify(reports)}`;
  console.error("M18_WEBGPU_BROADPHASE_FAIL", error);
}
}

runM18();
