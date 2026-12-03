/** M31.A Lane B deterministic selftest — graphics presets, materials,
 *  reconstruction, universal assets, geometry colliders, visual BVH and the
 *  path-tracing reconstruction pipeline.
 *
 *  No real Three.js, WebGPU, browser, GPU or npm graphics dependency is used.
 *  The owned TypeScript sources are transpiled with the locally installed
 *  TypeScript into a temporary ESM package, then exercised through injected
 *  `load` stubs. Every assertion measures shipped code, not a re-implementation
 *  in this file. Nothing here promotes any route to VERIFIED: import/construct
 *  success is presence only, never a rendered frame.
 *
 *  Run: node scripts/m31-a-graphics-assets-selftest.mjs   (from packages/physx-web)
 */

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(scriptDir, "..");
const srcDir = path.join(pkgRoot, "src");
const require = createRequire(import.meta.url);
const ts = require("../node_modules/typescript/lib/typescript.js");

const MODULES = [
  "loader", "graphics-presets", "materials", "reconstruction", "assets",
  "bvh", "geometry", "pathtracing", "pathtracing-pipeline",
];
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m31-a-laneB-"));

function transpile() {
  for (const name of MODULES) {
    const input = fs.readFileSync(path.join(srcDir, `${name}.ts`), "utf8");
    const out = ts.transpileModule(input, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: false,
      },
      fileName: `${name}.ts`,
    });
    fs.writeFileSync(path.join(tmpDir, `${name}.js`), out.outputText, "utf8");
  }
  fs.writeFileSync(
    path.join(tmpDir, "package.json"),
    JSON.stringify({ type: "module", private: true }),
    "utf8",
  );
}
transpile();
const url = (name) => pathToFileURL(path.join(tmpDir, `${name}.js`)).href;
const [
  loader, presets, materials, reconstruction, assets, bvh, geometry, pathtracing, pipeline,
] = await Promise.all(MODULES.map((name) => import(url(name))));

function makeLoader(map, reject = []) {
  const calls = [];
  return {
    calls,
    load: async (specifier) => {
      calls.push(specifier);
      if (reject.includes(specifier)) throw new Error(`stubbed module unavailable: ${specifier}`);
      if (!Object.prototype.hasOwnProperty.call(map, specifier)) {
        throw new Error(`stubbed module not found: ${specifier}`);
      }
      return map[specifier];
    },
  };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

/* ========================================================================= */
/* graphics-presets                                                           */
/* ========================================================================= */

test("graphics-presets: hardware detection reads real limits, never fabricates", () => {
  const none = presets.detectGraphicsHardware(null);
  assert.equal(none.detected, false);
  assert.equal(none.tier, "unknown");
  assert.equal(none.limits, null);
  assert.match(none.reason, /No GPUDevice.limits/);
  assert.equal(presets.detectGraphicsHardware({ info: { vendor: "x" } }).detected, false);

  const high = presets.detectGraphicsHardware({
    limits: {
      maxTextureDimension2D: 8192, maxBufferSize: 268435456,
      maxStorageBufferBindingSize: 134217728, maxComputeInvocationsPerWorkgroup: 256,
      maxComputeWorkgroupStorageSize: 16384, maxTextureArrayLayers: 256,
    },
    info: { vendor: "nvidia", architecture: "ada", device: "rtx" },
  });
  assert.equal(high.detected, true);
  assert.equal(high.tier, "high");
  assert.equal(high.vendor, "nvidia");
  assert.equal(high.limits.maxTextureDimension2D, 8192);

  const medium = presets.detectGraphicsHardware({
    limits: { maxTextureDimension2D: 4096, maxComputeInvocationsPerWorkgroup: 64 },
  });
  assert.equal(medium.tier, "medium");
  const low = presets.detectGraphicsHardware({
    limits: { maxTextureDimension2D: 2048, maxComputeInvocationsPerWorkgroup: 64 },
  });
  assert.equal(low.tier, "low");
});

test("graphics-presets: auto mapping is conservative on unmeasured hardware", () => {
  assert.equal(presets.autoGraphicsPreset({ tier: "high" }), "ultra");
  assert.equal(presets.autoGraphicsPreset({ tier: "medium" }), "high");
  assert.equal(presets.autoGraphicsPreset({ tier: "low" }), "balanced");
  assert.equal(presets.autoGraphicsPreset({ tier: "unknown" }), "balanced");
});

test("graphics-presets: overrides applied then clamped to universal ranges", () => {
  assert.equal(presets.GRAPHICS_PRESET_NAMES.length, 6);
  assert.equal(presets.GRAPHICS_SETTING_KEYS.length, 29);
  const hw = {
    detected: false, reason: "", vendor: "", architecture: "", device: "",
    limits: null, tier: "unknown",
  };
  assert.throws(() => presets.resolveGraphicsPreset("bogus", hw), RangeError);

  const r = presets.resolveGraphicsPreset("balanced", hw, {
    renderScale: 9, bloom: -2, vignette: 4, anisotropy: 99, shadowCascades: 12,
  });
  assert.equal(r.status, "EXPERIMENTAL");
  assert.equal(r.simulationUntouched, true);
  assert.deepEqual(r.physicsParameterKeys, []);
  assert.equal(r.settings.renderScale, 1);
  assert.equal(r.settings.bloom, 0);
  assert.equal(r.settings.vignette, 1);
  assert.equal(r.settings.anisotropy, 16);
  assert.equal(r.settings.shadowCascades, 4);
  assert.deepEqual(r.overridesApplied, [
    "renderScale", "bloom", "vignette", "anisotropy", "shadowCascades",
  ]);
  for (const key of ["renderScale", "bloom", "vignette", "anisotropy", "shadowCascades"]) {
    assert.ok(r.clamped.some((c) => c.key === key), `missing clamp record for ${key}`);
  }

  const lo = presets.resolveGraphicsPreset("balanced", hw, {
    renderScale: -5, bloom: -5, vignette: -5, anisotropy: 0, shadowCascades: -5,
  });
  assert.equal(lo.settings.renderScale, 0.25);
  assert.equal(lo.settings.bloom, 0);
  assert.equal(lo.settings.vignette, 0);
  assert.equal(lo.settings.anisotropy, 1);
  assert.equal(lo.settings.shadowCascades, 0);
});

test("graphics-presets: device limits clamp shadow map size and DPR cap", () => {
  const hw = {
    detected: true, reason: "", vendor: "", architecture: "", device: "", tier: "medium",
    limits: {
      maxTextureDimension2D: 2048, maxBufferSize: 268435456,
      maxStorageBufferBindingSize: 0, maxComputeInvocationsPerWorkgroup: 64,
      maxComputeWorkgroupStorageSize: 0, maxTextureArrayLayers: 0,
    },
  };
  const cinematic = presets.resolveGraphicsPreset("cinematic", hw);
  const shadow = cinematic.clamped.find((c) => c.key === "shadowMapSize");
  assert.ok(shadow, "cinematic shadow map was not clamped to device limits");
  assert.equal(shadow.from, 4096);
  assert.equal(shadow.to, 2048);

  const dprHw = { ...hw, limits: { ...hw.limits, maxTextureDimension2D: 3840 } };
  const dpr = presets.resolveGraphicsPreset("balanced", dprHw, { dprCap: 9 });
  assert.equal(dpr.settings.dprCap, 2); // floor(3840 / 1920)
});

test("graphics-presets: FXAA is disabled only while reconstruction upscales", () => {
  const hw = { detected: false, tier: "unknown", limits: null };
  const upscaling = presets.resolveGraphicsPreset("balanced", hw, { fxaa: true });
  assert.equal(upscaling.settings.fxaa, false);
  assert.ok(upscaling.clamped.some((c) => c.key === "fxaa"));
  const native = presets.resolveGraphicsPreset("ultra", hw, { fxaa: true });
  assert.equal(native.settings.fxaa, true);
});

test("graphics-presets: descriptors are configuration, not rendered-frame claims", () => {
  assert.equal(presets.RESOLVED_GRAPHICS_FEATURES.length, 9);
  for (const feature of presets.RESOLVED_GRAPHICS_FEATURES) {
    assert.equal(feature.verified, false);
    assert.ok(feature.upstream && feature.api, `incomplete descriptor ${feature.name}`);
  }
  assert.deepEqual(
    presets.UNSUPPORTED_FEATURES.map((f) => f.name),
    ["hardware-ray-tracing", "native-dlss-ray-reconstruction", "amd-ray-regeneration"],
  );
  assert.equal(presets.CINEMATIC_PATH_TRACING.denoiseCadence, 0);
  assert.equal(presets.CINEMATIC_PATH_TRACING.denoise, true);
  assert.equal(Object.isFrozen(presets.GRAPHICS_PRESETS.ultra), true);
});

/* ========================================================================= */
/* materials                                                                  */
/* ========================================================================= */

function makeMaterialModules({
  three = true, webgpu = true, nodeCtor = true, tsl = true, tslEmpty = false,
} = {}) {
  class MeshPhysicalMaterial {
    constructor(params = {}) {
      this.setValuesCalls = 0;
      this.disposeCalls = 0;
      Object.assign(this, params);
    }
    setValues(values) { this.setValuesCalls += 1; Object.assign(this, values); }
    dispose() { this.disposeCalls += 1; }
  }
  class MeshPhysicalNodeMaterial extends MeshPhysicalMaterial {}
  const map = {
    three: three ? { MeshPhysicalMaterial } : {},
    "three/webgpu": webgpu
      ? { MeshPhysicalNodeMaterial: nodeCtor ? MeshPhysicalNodeMaterial : undefined }
      : {},
    "three/tsl": tsl ? (tslEmpty ? {} : { color: () => ({}), float: () => ({}) }) : {},
  };
  return { ...makeLoader(map), MeshPhysicalMaterial, MeshPhysicalNodeMaterial };
}

test("materials: physical material uses the real constructor and preset parameters", async () => {
  const stub = makeMaterialModules();
  const before = materials.getMaterialTelemetry().physicalMaterialsCreated;
  const handle = await materials.createMaterial("glass", { load: stub.load });
  assert.equal(handle.kind, "physical");
  assert.equal(handle.preset, "glass");
  assert.ok(handle.material instanceof stub.MeshPhysicalMaterial);
  assert.equal(handle.material.transmission, 1);
  assert.equal(handle.getStatus().verified, false);
  assert.equal(handle.getStatus().materialType, "MeshPhysicalMaterial");
  assert.equal(materials.getMaterialTelemetry().physicalMaterialsCreated, before + 1);

  const applied = handle.applyPreset("water");
  assert.equal(applied.preset, "water");
  assert.equal(handle.material.ior, 1.333);
  assert.equal(handle.material.setValuesCalls, 1);
  handle.dispose();
  assert.equal(handle.material.disposeCalls, 1);
  assert.equal(handle.getStatus().disposalCount, 1);
  assert.throws(() => handle.applyPreset("water"), (e) => e.code === "MATERIAL_DISPOSED");
});

test("materials: unknown presets and invalid specs produce typed errors", async () => {
  const stub = makeMaterialModules();
  await assert.rejects(
    () => materials.createMaterial("bogus", { load: stub.load }),
    (e) => e.name === "UnknownMaterialPresetError"
      && e.code === "UNKNOWN_MATERIAL_PRESET" && e.preset === "bogus",
  );
  await assert.rejects(
    () => materials.createPhysicalMaterial(null, { load: stub.load }),
    (e) => e.code === "INVALID_MATERIAL_SPEC",
  );
  await assert.rejects(
    () => materials.createPhysicalMaterial([], { load: stub.load }),
    (e) => e.code === "INVALID_MATERIAL_SPEC",
  );
  await assert.rejects(
    () => materials.createNodeMaterial(null, { load: stub.load }),
    (e) => e.code === "INVALID_MATERIAL_SPEC",
  );
});

test("materials: a missing physical constructor fails closed", async () => {
  const stub = makeMaterialModules({ three: false });
  await assert.rejects(
    () => materials.createMaterial("glass", { load: stub.load }),
    (e) => e.name === "OptionalModuleUnavailableError" && e.module === "three",
  );
});

test("materials: node material needs a real constructor and a non-empty TSL namespace", async () => {
  const stub = makeMaterialModules();
  const before = materials.getMaterialTelemetry().nodeMaterialsCreated;
  const { handle, tsl } = await materials.createNodeMaterial(
    { name: "nodeA", roughness: 0.2 },
    { load: stub.load },
  );
  assert.equal(handle.kind, "node");
  assert.equal(handle.name, "nodeA");
  assert.equal(handle.getStatus().verified, false);
  assert.ok(tsl.color);
  assert.equal(materials.getMaterialTelemetry().nodeMaterialsCreated, before + 1);
  handle.dispose();

  await assert.rejects(
    () => materials.createNodeMaterial({}, { load: makeMaterialModules({ webgpu: false }).load }),
    (e) => e.module === "three/webgpu",
  );
  await assert.rejects(
    () => materials.createNodeMaterial({}, { load: makeMaterialModules({ nodeCtor: false }).load }),
    (e) => e.module === "three/webgpu" && /MeshPhysicalNodeMaterial/.test(e.reason),
  );
  await assert.rejects(
    () => materials.createNodeMaterial({}, { load: makeMaterialModules({ tslEmpty: true }).load }),
    (e) => e.module === "three/tsl" && /TSL functions/.test(e.reason),
  );
});

test("materials: getTslAccess reports node availability honestly", async () => {
  const good = await materials.getTslAccess({ load: makeMaterialModules().load });
  assert.equal(good.nodeMaterialAvailable, true);
  assert.deepEqual(good.specifiers, materials.MATERIAL_MODULE_SPECIFIERS);
  const bad = await materials.getTslAccess({
    load: makeMaterialModules({ nodeCtor: false }).load,
  });
  assert.equal(bad.nodeMaterialAvailable, false);
  await assert.rejects(
    () => materials.getTslAccess({ load: makeLoader({}, ["three/tsl"]).load }),
    (e) => e.module === "three/tsl",
  );
});

/* ========================================================================= */
/* reconstruction                                                             */
/* ========================================================================= */

function makeDenoiserRenderer() {
  return {
    scene: { id: "scene" }, camera: { id: "camera" },
    initTexture() {},
    getRenderTarget() { return null; }, getMRT() { return null; },
    setRenderTarget() {}, setMRT() {}, render() {}, toneMapping: 0,
    getDrawingBufferSize(size) { size.x = 1920; size.y = 1080; },
  };
}

function makeReconstructionModules({ denoiseTexturesResult = true } = {}) {
  const events = { denoiseCalls: 0, upscaleDispatches: 0, configureCalls: 0, frames: [] };
  class StorageTexture {
    constructor(width, height) {
      this.image = { width, height };
      this.width = width;
      this.height = height;
    }
    dispose() {}
  }
  class Vector2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  }
  class Upscaler {
    constructor(opts) {
      this.opts = opts;
      this.settings = { sharpness: 0.8 };
      this.isReady = true;
      this.gpuTimings = new Map();
      this.outputTexture = { upscaled: true };
      this.unjitteredProjectionMatrix = {};
    }
    async init() {}
    async prepare() { this.isReady = true; }
    configure(config) { events.configureCalls += 1; this.config = config; }
    beginFrame() { events.frames.push("begin"); }
    endFrame() { events.frames.push("end"); }
    dispatch(input) { events.upscaleDispatches += 1; events.lastDispatch = input; }
    dispose() { events.disposed = true; }
  }
  const denoiserStub = {
    modelName: "oidn-test", quality: "fast",
    async denoiseTextures(input) {
      events.denoiseCalls += 1;
      this.lastInput = input;
      return denoiseTexturesResult;
    },
    abort() {},
  };
  const map = {
    "three/webgpu": {
      StorageTexture, Vector2, HalfFloatType: 1016, LinearSRGBColorSpace: "srgb-linear",
      NoToneMapping: 0,
      RenderTarget: class {
        constructor() { this.textures = [{ name: "albedo" }, { name: "normal" }]; }
        setSize() {} dispose() {}
      },
    },
    "three/tsl": {
      velocity: { setProjectionMatrix() {} }, mrt() {}, diffuseColor: {}, normalView: {},
    },
    denoiser: {},
    "denoiser/wgsl": { WgslRuntime: class { constructor(o) { this.o = o; } } },
    "denoiser/three": {
      createDenoiserForRenderer: async () => denoiserStub,
      getGPUTexture: (r, t) => t,
    },
    "@pmndrs/upscaler": { Upscaler },
  };
  return { ...makeLoader(map), events, denoiserStub, StorageTexture, Vector2 };
}

test("reconstruction: capability probe is EXPERIMENTAL only when all modules resolve", async () => {
  const stub = makeReconstructionModules();
  const caps = await reconstruction.getReconstructionCapabilities({ load: stub.load });
  assert.equal(caps.status, "EXPERIMENTAL");
  assert.equal(caps.browserWebGpu, true);
  assert.deepEqual(caps.availableModules, [...reconstruction.RECONSTRUCTION_MODULES]);
  assert.equal(caps.blockers.length, 0);
  for (const p of caps.nativeProviders) {
    assert.equal(p.available, false);
    assert.equal(p.failClosed, true);
  }
  const blocked = await reconstruction.getReconstructionCapabilities({
    load: makeLoader({}, ["denoiser"]).load,
  });
  assert.equal(blocked.status, "BLOCKED");
  assert.equal(blocked.browserWebGpu, false);
  assert.ok(blocked.blockers.some((b) => b.includes("denoiser")));
});

test("reconstruction: native providers fail closed unless an adapter is supplied", async () => {
  const stub = makeReconstructionModules();
  const auto = await reconstruction.selectReconstructionProvider("auto", { load: stub.load });
  assert.equal(auto.kind, "browser-webgpu");
  assert.equal(auto.available, true);
  for (const kind of ["nvidia", "amd"]) {
    await assert.rejects(
      () => reconstruction.selectReconstructionProvider(kind, { load: stub.load }),
      (e) => e.name === "UnsupportedProviderError"
        && e.code === "PROVIDER_UNAVAILABLE" && e.kind === kind,
    );
    const accepted = await reconstruction.selectReconstructionProvider(kind, {
      load: stub.load,
      allowNative: true,
      nativeAdapters: [{ kind, label: "adapter", available: true, reason: "real GPU" }],
    });
    assert.equal(accepted.available, true);
    assert.equal(accepted.failClosed, false);
  }
  await assert.rejects(
    () => reconstruction.selectReconstructionProvider("auto", {
      load: makeLoader({}, ["denoiser"]).load,
    }),
    (e) => e.module === "browser-webgpu",
  );
});

test("reconstruction: buffers are validated without fabrication or silent fallback", () => {
  const base = { color: {}, width: 64, height: 64 };
  assert.doesNotThrow(() => reconstruction.validateBuffers(base));
  assert.throws(
    () => reconstruction.validateBuffers({ ...base, color: null }),
    (e) => e.buffer === "color",
  );
  assert.throws(
    () => reconstruction.validateBuffers({ ...base, width: 0 }),
    (e) => e.buffer === "width/height",
  );
  const temporal = { ...base, depth: {}, motionVectors: {}, cameraJitter: [0.1, -0.2] };
  assert.doesNotThrow(() => reconstruction.validateBuffers(temporal, { temporal: true }));
  assert.throws(
    () => reconstruction.validateBuffers({ ...temporal, depth: undefined }, { temporal: true }),
    (e) => e.name === "TemporalInputError" && e.missing === "depth",
  );
  assert.throws(
    () => reconstruction.validateBuffers({ ...temporal, motionVectors: undefined }, { temporal: true }),
    (e) => e.missing === "motionVectors",
  );
  assert.throws(
    () => reconstruction.validateBuffers({ ...temporal, cameraJitter: undefined }, { temporal: true }),
    (e) => e.missing === "cameraJitter",
  );
  const guided = { ...base, albedo: {}, normal: {} };
  assert.doesNotThrow(() => reconstruction.validateBuffers(guided, { guides: true }));
  assert.throws(
    () => reconstruction.validateBuffers({ ...guided, albedo: undefined }, { guides: true }),
    (e) => e.buffer === "albedo",
  );
  assert.throws(
    () => reconstruction.validateBuffers({ ...guided, normal: undefined }, { guides: true }),
    (e) => e.buffer === "normal",
  );
});

test("reconstruction: byte estimates and history-reset decisions are deterministic", () => {
  assert.equal(reconstruction.estimateTextureBytes(1920, 1080), 1920 * 1080 * 8);
  assert.equal(reconstruction.estimateTextureBytes(1920, 1080, 4), 1920 * 1080 * 4);
  assert.equal(reconstruction.estimateTextureBytes(-5, 10), 0);
  const a = { color: {}, width: 64, height: 64, cameraJitter: [0, 0] };
  assert.equal(reconstruction.historyResetReason(a, { ...a }), null);
  assert.equal(reconstruction.historyResetReason(a, { ...a, width: 128 }), "resolution-change");
  assert.equal(reconstruction.historyResetReason(a, { ...a, cameraJitter: [0.8, 0] }), "camera-cut");
  assert.equal(reconstruction.QUALITY_RENDER_SCALE["native-aa"], 1);
  assert.equal(reconstruction.QUALITY_RENDER_SCALE.performance, 0.5);
  assert.ok(Math.abs(reconstruction.QUALITY_RENDER_SCALE["ultra-performance"] - 1 / 3) < 1e-9);
});

test("reconstruction: DenoiserPass runs genuine HDR through injected modules", async () => {
  const stub = makeReconstructionModules();
  const pass = new reconstruction.DenoiserPass(stub.denoiserStub, {
    load: stub.load, useAux: false,
  });
  const seen = [];
  const listener = (e) => seen.push(e.type);
  pass.addEventListener("init", listener);
  pass.addEventListener("progress", listener);
  await pass.init(makeDenoiserRenderer());
  assert.equal(pass.complete, false);
  assert.equal(pass.modelName, "oidn-test");
  assert.ok(seen.includes("init"));

  await assert.rejects(() => pass.run({ image: {} }), /no valid width\/height/);
  const out = await pass.run({ image: { width: 64, height: 64 } });
  assert.ok(out);
  assert.equal(out.image.width, 64);
  assert.equal(pass.complete, true);
  assert.equal(stub.events.denoiseCalls, 1);
  assert.ok(seen.includes("progress"));
  assert.ok(pass.lastMs >= 0);
  assert.equal(pass.coldMs.size, 1);
  assert.equal(pass.modelKey(64, 64), "fast|false|64x64");
  pass.reset();
  assert.equal(pass.complete, false);
  assert.equal(pass.texture, null);
  pass.removeEventListener("progress", listener);
  pass.dispose();
});

test("reconstruction: UpscalerPass spatial path and genuine temporal dispatch", async () => {
  const stub = makeReconstructionModules();
  const pass = new reconstruction.UpscalerPass({ load: stub.load, quality: "native-aa" });
  assert.equal(pass.path, "bilinear");
  await pass.init(makeDenoiserRenderer());
  assert.equal(pass.isReady, true);

  const src = { image: { width: 64, height: 64 } };
  pass.configure(1920, 1080, 64, 64, "spatial");
  assert.equal(pass.path, "spatial");
  assert.deepEqual(pass.upscale(src, { id: "camera" }), { upscaled: true });
  assert.ok(stub.events.upscaleDispatches >= 1);

  pass.setPath("temporal");
  assert.throws(() => pass.upscale(src, {}), (e) => e.name === "TemporalInputError");

  stub.events.frames.length = 0;
  const buffers = { color: src, width: 64, height: 64, depth: {}, motionVectors: {}, cameraJitter: [0.1, 0.2] };
  let rendered = false;
  const result = await pass.temporal(buffers, { id: "camera" }, 1 / 60, () => { rendered = true; });
  assert.equal(pass.temporalExecuted, true);
  assert.equal(rendered, true);
  assert.deepEqual(stub.events.frames, ["begin", "end"]);
  assert.ok(result && result.upscaled);
  assert.equal(stub.events.lastDispatch.deltaTime, 1 / 60);
  assert.ok(stub.events.lastDispatch.depth && stub.events.lastDispatch.velocity);
  await assert.rejects(
    () => pass.temporal({ ...buffers, depth: undefined }, {}, 1 / 60),
    (e) => e.name === "TemporalInputError",
  );
  pass.dispose();
  assert.equal(stub.events.disposed, true);
});

test("reconstruction: unified factory stays EXPERIMENTAL with honest telemetry", async () => {
  const stub = makeReconstructionModules();
  const r = await reconstruction.createReconstruction(makeDenoiserRenderer(), {
    load: stub.load, useAux: false,
  });
  assert.equal(r.module, "physx-web/reconstruction");
  assert.equal(r.status, "EXPERIMENTAL");
  assert.equal(r.provider.kind, "browser-webgpu");
  r.setQuality("performance");
  assert.equal(r.upscalerPass.path, "spatial");
  assert.throws(() => r.setQuality("bogus"), (e) => e.code === "INVALID_QUALITY");
  assert.throws(() => r.setEnabled("bogus", true), (e) => e.code === "UNSUPPORTED_EFFECT");
  r.setEnabled("denoise", false);
  r.reset("camera-cut");
  const tel = r.getTelemetry();
  assert.equal(tel.resetCalls, 1);
  assert.equal(tel.resetsByReason["camera-cut"], 1);
  assert.equal(tel.latestCompletedUpscaleGpuMs, null,
    "empty provider timings must stay null instead of becoming fabricated zero GPU time");
  r.upscalerPass.upscaler.gpuTimings.set("spatial-upscale", 1.25);
  r.upscalerPass.upscaler.gpuTimings.set("resolve", 0.75);
  const timed = r.getTelemetry();
  assert.equal(timed.latestCompletedUpscaleGpuMs, 2);
  assert.deepEqual(timed.latestCompletedUpscaleGpuPasses, {
    "spatial-upscale": 1.25, resolve: 0.75,
  });
  r.recordCopy(128);
  r.recordReadback(64);
  const tel2 = r.getTelemetry();
  assert.equal(tel2.gpuCopies, 1);
  assert.equal(tel2.gpuReadbacks, 1);
  assert.equal(tel2.gpuBytesEstimated, 128);
  assert.deepEqual(r.getZeroCopyPaths(), []);
  r.dispose();
  r.dispose();
  assert.throws(() => r.setQuality("quality"), (e) => e.code === "RECONSTRUCTION_DISPOSED");
});

/* ========================================================================= */
/* assets                                                                     */
/* ========================================================================= */

const LOADER_CTOR_NAMES = {
  fbxLoader: "FBXLoader", objLoader: "OBJLoader", mtlLoader: "MTLLoader",
  stlLoader: "STLLoader", plyLoader: "PLYLoader", colladaLoader: "ColladaLoader",
  threeMFLoader: "ThreeMFLoader", usdLoader: "USDLoader", usdzLoader: "USDZLoader",
  bvhLoader: "BVHLoader", vrmlLoader: "VRMLLoader",
  dracoLoader: "DRACOLoader", ktx2Loader: "KTX2Loader",
};

function makeAssetModules({ reject = [], gltfMissing = false } = {}) {
  const events = { loads: [], exportResults: [] };
  class GenericLoader {
    setDRACOLoader() {} setKTX2Loader() {} setMeshoptDecoder() {}
    setMaterials() {} setDecoderPath() {} setTranscoderPath() {} detectSupport() {}
    load(url, onLoad) { events.loads.push(url); onLoad({ url }); }
  }
  class GLTFExporter {
    parse(scene, onDone, onError, options) {
      events.exportResults.push({ kind: "gltf", options });
      if (options && options.binary === false) onDone({ asset: { version: "2.0" } });
      else onDone(new Uint8Array([7, 8]));
    }
  }
  class OBJExporter {
    parse() { events.exportResults.push({ kind: "obj" }); return "obj data"; }
  }
  class STLExporter {
    parse(scene, opts) {
      events.exportResults.push({ kind: "stl", opts });
      return opts && opts.binary ? new Uint8Array([3, 4]) : "solid";
    }
  }
  class PLYExporter {
    parse(scene, onDone, opts) {
      events.exportResults.push({ kind: "ply", opts });
      return new Uint8Array([5]);
    }
  }
  class USDZExporter {
    async parseAsync(scene, opts) {
      events.exportResults.push({ kind: "usdz", opts });
      return new Uint8Array([6]);
    }
  }
  const S = assets.ASSET_MODULE_SPECIFIERS;
  const map = {
    [S.gltfLoader]: gltfMissing ? {} : { GLTFLoader: GenericLoader },
    [S.gltfExporter]: { GLTFExporter },
    [S.objExporter]: { OBJExporter },
    [S.stlExporter]: { STLExporter },
    [S.plyExporter]: { PLYExporter },
    [S.usdzExporter]: { USDZExporter },
  };
  for (const [key, spec] of Object.entries(S)) {
    if (!map[spec]) {
      const ctorName = LOADER_CTOR_NAMES[key];
      map[spec] = ctorName ? { [ctorName]: GenericLoader } : {};
    }
  }
  return { ...makeLoader(map, reject), events };
}

test("assets: universal manager exposes 13 imports and 6 exports with honest status", async () => {
  const stub = makeAssetModules();
  const manager = await assets.createUniversalAssetManager({}, { load: stub.load });
  const formats = [...manager.supportedFormats()];
  const exportFormats = [...manager.supportedExportFormats()];
  assert.deepEqual(formats, [
    "gltf", "glb", "fbx", "obj", "mtl", "stl", "ply", "dae", "3mf", "usd", "usdz", "bvh", "vrml",
  ]);
  assert.deepEqual(exportFormats, ["glb", "gltf", "obj", "stl", "ply", "usdz"]);
  const status = manager.getStatus();
  assert.equal(Object.keys(status.formats).length, 13);
  assert.equal(Object.keys(status.exportFormats).length, 6);
  assert.equal(status.gltfLoader, "available");
});

test("assets: format detection sniffs extensions, query strings and aliases", async () => {
  const stub = makeAssetModules();
  const manager = await assets.createUniversalAssetManager({}, { load: stub.load });
  assert.equal(manager.detectFormat("https://x/a/model.GLB?token=1"), "glb");
  assert.equal(manager.detectFormat("/a/rig.wrl"), "vrml");
  assert.equal(manager.detectFormat("/a/scene.usda"), "usd");
  assert.equal(manager.detectFormat("/a/x.3mf"), "3mf");
  assert.equal(manager.detectFormat("/a/x.unknown", "obj"), "obj");
  assert.throws(() => manager.detectFormat("/a/noext"), TypeError);
  assert.throws(() => manager.detectFormat("/a/x.zzz"), TypeError);
  assert.throws(() => manager.detectFormat("/a/x.obj", "bogus"), TypeError);
});

test("assets: exportAsset dispatches six real exporters and fails closed", async () => {
  const stub = makeAssetModules();
  const glb = await assets.exportAsset({ id: "s" }, "glb", { load: stub.load });
  assert.ok(glb instanceof Uint8Array);
  assert.deepEqual([...glb], [7, 8]);
  const gltf = await assets.exportAsset({ id: "s" }, "gltf", { load: stub.load });
  assert.equal(typeof gltf, "string");
  assert.match(gltf, /2\.0/);
  assert.equal(await assets.exportAsset({}, "obj", { load: stub.load }), "obj data");
  assert.deepEqual(
    [...await assets.exportAsset({}, "stl", { load: stub.load, options: { binary: true } })],
    [3, 4],
  );
  assert.deepEqual([...await assets.exportAsset({}, "ply", { load: stub.load })], [5]);
  assert.deepEqual([...await assets.exportAsset({}, "usdz", { load: stub.load })], [6]);

  let done = null;
  await assets.exportAsset({}, "obj", { load: stub.load, options: { onDone: (d) => { done = d; } } });
  assert.equal(done, "obj data");
  await assert.rejects(() => assets.exportAsset({}, "bogus", { load: stub.load }), TypeError);
  await assert.rejects(
    () => assets.exportAsset({}, "obj", {
      load: makeLoader({}, [assets.ASSET_MODULE_SPECIFIERS.objExporter]).load,
    }),
    (e) => e.name === "OptionalModuleUnavailableError" && e.module === "objExporter",
  );
});

test("assets: cookAssetColliders cooks real triangles through a caller cooker", async () => {
  const stub = makeAssetModules();
  const position = {
    count: 3,
    getX: (i) => [0, 1, 0][i], getY: (i) => [0, 0, 1][i], getZ: (i) => [0, 0, 0][i],
  };
  const mesh = {
    isMesh: true,
    geometry: { attributes: { position }, index: { count: 3, getX: (i) => i } },
    updateWorldMatrix() {},
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
  };
  const seen = [];
  const body = { id: 7, generation: 1, kind: "static" };
  const cooker = { addTriangleMesh(desc) { seen.push(desc); return body; } };
  const colliders = await assets.cookAssetColliders(mesh, cooker, { load: stub.load });
  assert.equal(colliders.length, 1);
  assert.equal(colliders[0].kind, "cooked-triangle-mesh");
  assert.strictEqual(colliders[0].body, body);
  assert.equal(colliders[0].backend, "physx-cpu-wasm");
  assert.equal(colliders[0].vertexCount, 3);
  assert.equal(colliders[0].triangleCount, 1);
  assert.equal(colliders[0].staticOnly, true);
  assert.ok(seen[0].vertices instanceof Float32Array);
  assert.ok(seen[0].indices instanceof Uint32Array);
  assert.deepEqual([...seen[0].indices], [0, 1, 2]);

  await assert.rejects(
    () => assets.cookAssetColliders(mesh, null, { load: stub.load }),
    (e) => e.code === "GEOMETRY_UNAVAILABLE" && e.module === "physx-cooking",
  );
  await assert.rejects(
    () => assets.cookAssetColliders({}, cooker, { load: stub.load }),
    (e) => e.code === "GEOMETRY_UNAVAILABLE" && e.module === "asset-geometry",
  );
});

test("assets: universal manager fails closed when GLTFLoader is missing", async () => {
  const stub = makeAssetModules({ gltfMissing: true });
  await assert.rejects(
    () => assets.createUniversalAssetManager({}, { load: stub.load }),
    (e) => e.name === "OptionalModuleUnavailableError" && e.module === "gltfLoader",
  );
});

/* ========================================================================= */
/* geometry                                                                   */
/* ========================================================================= */

function makeGeometryModules({ brokenStatus = false } = {}) {
  const events = { factories: 0, setups: 0, ops: [] };
  function makeInstance(tag) {
    return {
      tag,
      volume: () => 10,
      surfaceArea: () => 20,
      status: () => (brokenStatus ? "TopologyError" : "NoError"),
      getMesh: () => ({
        vertProperties: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        triVerts: new Uint32Array([0, 1, 2]),
      }),
      add() { events.ops.push("add"); return makeInstance("result"); },
      subtract() { events.ops.push("subtract"); return makeInstance("result"); },
      intersect() { events.ops.push("intersect"); return makeInstance("result"); },
      delete() {},
    };
  }
  const factory = async () => {
    events.factories += 1;
    return {
      // The real Emscripten module exposes the Manifold object at load time;
      // setup() attaches the static ofMesh()/cube() methods to it.
      Manifold: {},
      setup() {
        events.setups += 1;
        this.Manifold.ofMesh = () => makeInstance("left");
      },
    };
  };
  return { ...makeLoader({ "manifold-3d": { default: factory } }), events };
}

test("geometry: manifold loaded once, setup before ofMesh, real boolean results", async () => {
  const stub = makeGeometryModules();
  const engine = await geometry.createGeometryEngine({ load: stub.load });
  assert.equal(stub.events.factories, 0); // factory creation does not load Manifold
  const a = {
    vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
  };
  const u = await engine.union(a, a);
  assert.equal(u.valid, true);
  assert.equal(u.status, "NoError");
  assert.equal(u.volume, 10);
  assert.equal(u.surfaceArea, 20);
  assert.ok(u.vertices instanceof Float32Array);
  assert.ok(u.indices instanceof Uint32Array);
  await engine.subtract(a, a);
  await engine.intersect(a, a);
  assert.deepEqual(stub.events.ops, ["add", "subtract", "intersect"]);
  assert.equal(await engine.volume(a), 10);
  assert.equal(await engine.surfaceArea(a), 20);
  assert.deepEqual(await engine.validate(a), { valid: true, status: "NoError" });
  assert.equal(stub.events.setups, 1);
  assert.equal(stub.events.factories, 1);
  assert.equal(stub.calls.filter((c) => c === "manifold-3d").length, 1);
});

test("geometry: a non-NoError status or missing module fails closed", async () => {
  const broken = makeGeometryModules({ brokenStatus: true });
  const engine = await geometry.createGeometryEngine({ load: broken.load });
  const mesh = { vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] };
  await assert.rejects(
    () => engine.union(mesh, mesh),
    (e) => e.code === "GEOMETRY_UNAVAILABLE" && e.module === "manifold-3d" && /status/.test(e.reason),
  );
  const missing = await geometry.createGeometryEngine({
    load: makeLoader({}, ["manifold-3d"]).load,
  });
  await assert.rejects(
    () => missing.volume(mesh),
    (e) => e.code === "GEOMETRY_UNAVAILABLE" && e.module === "manifold-3d",
  );
});

test("geometry: createCollider cooks a real static triangle mesh without Manifold", async () => {
  const stub = makeGeometryModules();
  const engine = await geometry.createGeometryEngine({ load: stub.load });
  const mesh = {
    vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  const seen = [];
  const body = { id: 11, generation: 2, kind: "static-triangle-mesh" };
  const cooker = { addTriangleMesh(desc) { seen.push(desc); return body; } };
  const collider = await engine.createCollider(mesh, cooker);
  assert.equal(stub.calls.length, 0); // Manifold is never loaded on the collider path
  assert.equal(collider.kind, "cooked-triangle-mesh");
  assert.strictEqual(collider.body, body);
  assert.equal(collider.backend, "physx-cpu-wasm");
  assert.equal(collider.vertexCount, 4);
  assert.equal(collider.triangleCount, 2);
  assert.equal(collider.staticOnly, true);
  assert.ok(seen[0].vertices instanceof Float32Array);
  assert.ok(seen[0].indices instanceof Uint32Array);
  assert.deepEqual([...seen[0].indices], [0, 1, 2, 0, 2, 3]);

  await assert.rejects(
    () => engine.createCollider(mesh, null),
    (e) => e.module === "physx-cooking",
  );
  await assert.rejects(
    () => engine.createCollider({ vertices: [0, 0], indices: [0] }, cooker),
    /flat xyz/,
  );
  await assert.rejects(
    () => engine.createCollider({ vertices: [0, 0, 0], indices: [0, 1, 2] }, cooker),
    /out of range/,
  );
  await assert.rejects(
    () => engine.createCollider(mesh, { addTriangleMesh() { return null; } }),
    (e) => e.module === "physx-cooking",
  );
});

/* ========================================================================= */
/* bvh (visual only)                                                          */
/* ========================================================================= */

test("bvh: visual-only BVH forwards queries and aggregates real extremes", async () => {
  const log = [];
  class StubMeshBVH {
    constructor(geometry) { this.geometry = geometry; this.nodeCount = 2; this.depth = 1; log.push("construct"); }
    raycast(ray, side) {
      log.push("raycast");
      this.lastRay = { origin: ray.origin, direction: ray.direction, side };
      return [{ distance: 2.5, point: { x: 1, y: 2, z: 3 }, faceIndex: 7 }];
    }
    refit() { log.push("refit"); }
    serialize() { log.push("serialize"); return { blob: "p" }; }
    static deserialize(payload, target) { log.push("deserialize"); target.restored = payload; return target; }
  }
  const load = makeLoader({
    "three-mesh-bvh": {
      MeshBVH: StubMeshBVH,
      getBVHExtremes: () => [{ nodeCount: 3, depth: { max: 5 } }],
    },
  }).load;
  const mesh = { geometry: { index: { count: 9 }, attributes: { position: { count: 3 } } } };
  const visual = await bvh.buildVisualBVH(mesh, { load });
  const hits = visual.raycast({ origin: [0, 0, 0], direction: [0, 0, -1] }, 2);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].distance, 2.5);
  assert.deepEqual(hits[0].point, [1, 2, 3]);
  assert.equal(hits[0].faceIndex, 7);
  visual.refit();
  const ser = visual.serialize();
  assert.equal(ser.format, "m31-1-visual-bvh");
  assert.equal(ser.version, 1);
  visual.deserialize(ser);
  assert.deepEqual(log, ["construct", "raycast", "refit", "serialize", "deserialize"]);
  const stats = visual.getStats();
  assert.equal(stats.triangles, 3);
  assert.equal(stats.nodes, 3);
  assert.equal(stats.depth, 5);
  assert.equal(stats.generatedBy, "three-mesh-bvh");
  assert.equal(stats.advisoryOnly, true);
  const tel = visual.getQueryTelemetry();
  assert.equal(tel.raycastCalls, 1);
  assert.equal(tel.refitCalls, 1);
  assert.equal(tel.serializeCalls, 1);
  assert.equal(tel.deserializeCalls, 1);
  assert.throws(
    () => visual.deserialize({ format: "bogus", version: 9 }),
    /Unsupported VisualBVH envelope/,
  );
});

test("bvh: a missing three-mesh-bvh is a typed failure, never a fake BVH", async () => {
  await assert.rejects(
    () => bvh.buildVisualBVH({ geometry: {} }, {
      load: makeLoader({}, ["three-mesh-bvh"]).load,
    }),
    (e) => e.name === "OptionalModuleUnavailableError"
      && e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three-mesh-bvh",
  );
});

/* ========================================================================= */
/* pathtracing-pipeline                                                       */
/* ========================================================================= */

function makePipelineTracer() {
  const calls = { render: 0, configure: [] };
  const hdr = { image: { width: 64, height: 64 } };
  const tracer = {
    module: "three-gpu-pathtracer/webgpu",
    configure(config) {
      calls.configure.push(config);
      return { applied: { ...config }, rejected: [], denoiseCadence: config.denoiseCadence ?? 0 };
    },
    render() { calls.render += 1; },
    renderSamples(n) { calls.render += n; return n; },
    getHDRTexture() { return hdr; },
    async getSampleCountsAsync() {
      return { min: 1, max: 2, avg: 1.5, samplesPerSecond: 30 };
    },
    getRenderTime() { return 12.5; },
    setQuality() {}, changeCamera() { return true; }, updateCamera() {},
    updateScene() { return true; }, reset() {}, pause() { return true; },
    resume() { return true; }, cancel() { return true; }, setDenoiser() {}, setUpscaler() {},
    getRenderInfo() { return { width: 64, height: 64, samples: 1 }; },
    inspect() { return { width: 64, height: 64, samples: 1 }; },
    setBVHWorker() { return false; }, async setSceneAsync() { return false; },
    updateEnvironment() {}, updateLights() {}, setRenderScale() { return 1; },
    setPaused() { return true; }, async exportImage() { return null; }, setSize() {},
    noteReconstructionReset() {}, dispose() {},
    getStatus() { return { status: "EXPERIMENTAL", blockers: [], reasons: [] }; },
    getTransferTelemetry() { return {}; }, getZeroCopyPaths() { return []; },
  };
  return { tracer, calls, hdr };
}

test("pipeline: timings start null and separate first from steady samples", () => {
  const stub = makeReconstructionModules();
  const { tracer, calls } = makePipelineTracer();
  const p = pipeline.createPathTracingPipeline({
    tracer, renderer: makeDenoiserRenderer(), load: stub.load, useAux: false,
  });
  assert.equal(p.ready, false);
  const t0 = p.getTimings();
  for (const key of ["initMs", "shaderCompileMs", "firstFrameMs", "steadySampleMs", "denoiseMs", "reconstructionMs"]) {
    assert.equal(t0[key], null, `${key} was not null initially`);
  }
  p.renderSample();
  assert.ok(p.getTimings().firstFrameMs !== null);
  assert.ok(p.getTimings().shaderCompileMs !== null);
  assert.equal(p.getTimings().steadySampleMs, null);
  p.renderSample();
  assert.ok(p.getTimings().steadySampleMs !== null);
  assert.equal(calls.render, 2);
  p.dispose();
});

test("pipeline: configure forwards and denoise is explicit on real HDR", async () => {
  const stub = makeReconstructionModules();
  const { tracer, calls } = makePipelineTracer();
  const p = pipeline.createPathTracingPipeline({
    tracer, renderer: { renderer: makeDenoiserRenderer() }, load: stub.load, useAux: false,
  });
  const applied = p.configure({ denoiseCadence: 3, maxSamples: 8 });
  assert.equal(applied.denoiseCadence, 3);
  assert.deepEqual(calls.configure[0], { denoiseCadence: 3, maxSamples: 8 });
  assert.equal(p.ready, false);
  const out = await p.denoiseNow();
  assert.equal(p.ready, true);
  assert.ok(out);
  assert.equal(stub.events.denoiseCalls, 1);
  assert.ok(p.getTimings().denoiseMs !== null);
  assert.equal(p.getModelName(), "oidn-test");
  assert.ok(await p.denoiseNow());
  p.dispose();
  assert.equal(await p.denoiseNow(), null);
});

test("pipeline: upscaling is only available through an injected upscaler", async () => {
  const stub = makeReconstructionModules();
  const { tracer } = makePipelineTracer();
  const p = pipeline.createPathTracingPipeline({
    tracer, renderer: makeDenoiserRenderer(), load: stub.load, useAux: false,
  });
  assert.equal(await p.upscaleNow(), null);
  tracer.__upscaler = { upscale: async (input) => ({ upscaled: true, input }) };
  const out = await p.upscaleNow();
  assert.ok(out && out.upscaled);
  assert.ok(p.getTimings().reconstructionMs !== null);
  p.dispose();
  assert.equal(await p.upscaleNow(), null);
});

test("pipeline: sampleNow reports genuine readbacks and explicit denoise", async () => {
  const stub = makeReconstructionModules();
  const { tracer, calls } = makePipelineTracer();
  const p = pipeline.createPathTracingPipeline({
    tracer, renderer: makeDenoiserRenderer(), load: stub.load, useAux: false,
  });
  const result = await p.sampleNow(false);
  assert.deepEqual(result.counts, { min: 1, max: 2, avg: 1.5, samplesPerSecond: 30 });
  assert.equal(result.renderTimeMs, 12.5);
  assert.equal(result.denoised, null);
  assert.equal(calls.render, 1);
  assert.equal(stub.events.denoiseCalls, 0);
  const withDenoise = await p.sampleNow(true);
  assert.ok(withDenoise.denoised);
  assert.equal(stub.events.denoiseCalls, 1);
  p.dispose();
  const dead = await p.sampleNow(true);
  assert.equal(dead.counts, null);
  assert.equal(dead.renderTimeMs, null);
  assert.equal(dead.denoised, null);
});

test("pipeline: cadence triggers denoise at a boundary, not per sample", async () => {
  const stub = makeReconstructionModules();
  const { tracer } = makePipelineTracer();
  const p = pipeline.createPathTracingPipeline({
    tracer, renderer: makeDenoiserRenderer(), load: stub.load, useAux: false,
  });
  p.configure({ denoiseCadence: 2 });
  assert.equal(p.getTimings().denoiseMs, null);
  assert.equal(p.renderSamples(2), 2);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(p.getTimings().denoiseMs !== null);
  assert.equal(stub.events.denoiseCalls, 1);
  p.dispose();
});

/* ========================================================================= */
/* structural contract                                                        */
/* ========================================================================= */

test("contract: third-party code is resolved only through ./loader.js", () => {
  for (const name of MODULES.filter((n) => n !== "loader" && n !== "graphics-presets")) {
    const source = fs.readFileSync(path.join(srcDir, `${name}.ts`), "utf8");
    assert.equal(
      /\bfrom\s*["'](three|denoiser|manifold-3d|@pmndrs)/.test(source),
      false,
      `${name}.ts statically imports third-party code`,
    );
    assert.match(source, /from ["']\.\/loader\.js["']/, `${name}.ts bypasses the shared loader`);
  }
  const assetsSource = fs.readFileSync(path.join(srcDir, "assets.ts"), "utf8");
  assert.match(assetsSource, /import\(["']\.\/geometry\.js["']\)/);
  const loaderSource = fs.readFileSync(path.join(srcDir, "loader.ts"), "utf8");
  assert.match(loaderSource, /import type \{[^}]+\} from ["']\.\/types\.js["']/);
  const ptSource = fs.readFileSync(path.join(srcDir, "pathtracing.ts"), "utf8");
  assert.match(ptSource, /PATH_TRACING_MODULE = ["']three-gpu-pathtracer\/webgpu["']/);
  assert.equal(ptSource.includes("VERIFIED") && /===\s*["']VERIFIED["']/.test(ptSource), false,
    "pathtracing.ts self-promotes to VERIFIED");
});

test("contract: the shared loader caches in-flight loads and clears failures", async () => {
  const [a, b] = await Promise.all([
    loader.loadModule("./assets.js"),
    loader.loadModule("./assets.js"),
  ]);
  assert.strictEqual(a, b);
  await assert.rejects(() => loader.loadModule("./definitely-absent.js"));
});

/* ========================================================================= */

let passed = 0;
try {
  for (const [name, fn] of tests) {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  }
  console.log(`ALL M31.A GRAPHICS/ASSETS SELFTESTS PASSED (${passed}/${tests.length})`);
} catch (error) {
  console.error(`FAIL after ${passed}/${tests.length} checks`);
  console.error(error);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
}
