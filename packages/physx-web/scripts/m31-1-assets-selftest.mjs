/** Deterministic M31.1 Lane B selftest — assets / lighting / animation.
 *
 * No real Three.js, WebGPU, browser or GPU is involved. The owned TypeScript
 * sources are transpiled with the local `typescript` compiler into a temporary
 * ESM package, then exercised with injected `deps.load` stubs. Every assertion
 * therefore measures shipped code, not a re-implementation in this file.
 *
 * Run: node scripts/m31-1-assets-selftest.mjs   (from packages/physx-web)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(scriptDir, "..");
const srcDir = path.join(pkgRoot, "src");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m31-1-laneB-"));

const MODULES = ["loader", "assets", "lighting", "animation"];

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
const [loader, assets, lighting, animation] = await Promise.all(
  MODULES.map((name) => import(url(name))),
);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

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

function makeRenderer() {
  const scene = {
    children: [],
    background: undefined,
    environment: undefined,
    add(object) { this.children.push(object); },
    remove(object) {
      const i = this.children.indexOf(object);
      if (i >= 0) this.children.splice(i, 1);
    },
  };
  const camera = { isCamera: true, position: { set() {} }, updateMatrixWorld() {} };
  // Mirror the real RendererHandle: the pipeline lives on the single underlying
  // WebGPURenderer, while scene/camera live on the façade.
  const underlying = { scene, camera, shadowMap: { enabled: false }, toneMapping: null };
  return {
    scene,
    camera,
    renderer: underlying,
    underlying,
    shadowMap: underlying.shadowMap,
  };
}

/** Real-shaped module stubs for the RenderPipeline/TSL post graph. */
function makePostModules({ addons = true, renderPipeline = true, tsl = true } = {}) {
  const events = { pipelines: [] };
  class RenderPipelineStub {
    constructor(renderer, outputNode) {
      this.renderer = renderer;
      this.outputNode = outputNode;
      this.outputColorTransform = true;
      events.pipelines.push(this);
    }
    render() {}
  }
  const node = () => ({
    add() { return this; },
    mul() { return this; },
    getTextureNode() { return node(); },
    setMRT() {},
  });
  const map = {
    "three/webgpu": {
      RenderPipeline: renderPipeline ? RenderPipelineStub : undefined,
      ACESFilmicToneMapping: 4,
      NoToneMapping: 0,
      SRGBColorSpace: "srgb",
    },
    "three/tsl": tsl ? {
      pass: () => node(),
      mrt: () => ({}),
      renderOutput: (color, toneMapping, colorSpace) => ({ color, toneMapping, colorSpace }),
      output: { isNode: true },
      normalView: { isNode: true },
      add: (a, b) => ({ op: "add", a, b }),
      mul: (a, b) => ({ op: "mul", a, b }),
    } : {},
  };
  if (addons) {
    map["three/addons/tsl/display/SSAONode.js"] = { ssao: () => ({ isNode: true }) };
    map["three/addons/tsl/display/BloomNode.js"] = { bloom: () => ({ isNode: true }) };
    map["three/addons/tsl/display/FXAANode.js"] = { fxaa: () => ({ isNode: true }) };
  }
  return { ...makeLoader(map), events };
}

/** A three namespace whose lights are real named classes (status counts by
 *  constructor.name) and whose position/shadow setters are observable. */
function makeThreeLights() {
  const events = { constructed: [], disposed: [] };
  function init(self, kind, args) {
    self.kind = kind;
    self.args = args;
    self.position = { set: (...p) => { self.pos = p; } };
    self.shadow = { mapSize: { set: (...p) => { self.mapSize = p; } } };
    events.constructed.push(self);
  }
  class AmbientLight { constructor(...a) { init(this, "AmbientLight", a); } dispose() { events.disposed.push(this); } }
  class HemisphereLight { constructor(...a) { init(this, "HemisphereLight", a); } dispose() { events.disposed.push(this); } }
  class DirectionalLight { constructor(...a) { init(this, "DirectionalLight", a); } dispose() { events.disposed.push(this); } }
  class PointLight { constructor(...a) { init(this, "PointLight", a); } dispose() { events.disposed.push(this); } }
  return { events, namespace: { AmbientLight, HemisphereLight, DirectionalLight, PointLight } };
}

function makeAssetModules({ reject = [], exporterResult = null } = {}) {
  const events = { calls: [], pending: new Map(), exports: [] };
  class GLTFLoader {
    setDRACOLoader(loader) { this.draco = loader; }
    setKTX2Loader(loader) { this.ktx2 = loader; }
    setMeshoptDecoder(decoder) { this.meshopt = decoder; }
    load(url, onLoad, onProgress, onError) {
      events.calls.push(url);
      events.pending.set(url, { onLoad, onProgress, onError });
    }
  }
  class DRACOLoader { setDecoderPath(p) { this.path = p; } }
  class KTX2Loader { setTranscoderPath(p) { this.path = p; } detectSupport(r) { this.renderer = r; } }
  class GLTFExporter {
    parse(scene, onDone, onError, options) {
      events.exports.push({ scene, options });
      onDone(exporterResult === "arraybuffer"
        ? new Uint8Array([7, 8]).buffer
        : new Uint8Array([7, 8]));
    }
  }
  class RGBELoader { load(url, onLoad, _progress, onError) { onLoad({ hdr: url }); } }
  const map = {
    "three/examples/jsm/loaders/GLTFLoader.js": { GLTFLoader },
    "three/examples/jsm/loaders/DRACOLoader.js": { DRACOLoader },
    "three/examples/jsm/loaders/KTX2Loader.js": { KTX2Loader },
    "three/examples/jsm/libs/meshopt_decoder.module.js": { MeshoptDecoder: { decode: true } },
    "three/examples/jsm/exporters/GLTFExporter.js": { GLTFExporter },
    "three/examples/jsm/loaders/RGBELoader.js": { RGBELoader },
  };
  const stub = makeLoader(map, reject);
  return { ...stub, events, GLTFLoader };
}

function makeAnimationThree() {
  const events = { tracks: [], clips: [], actions: [], updates: [], setTime: [], stopped: [], uncached: [] };
  class NumberKeyframeTrack {
    constructor(name, times, values, interpolation) {
      Object.assign(this, { name, times, values, interpolation });
      events.tracks.push(this);
    }
  }
  class VectorKeyframeTrack extends NumberKeyframeTrack {}
  class QuaternionKeyframeTrack extends NumberKeyframeTrack {}
  class AnimationClip {
    constructor(name, duration, tracks) {
      Object.assign(this, { name, duration, tracks });
      events.clips.push(this);
    }
  }
  class Action {
    constructor(clip) { this.clip = clip; }
    setLoop(mode, repetitions) { this.loop = [mode, repetitions]; }
    play() { events.actions.push(["play", this]); }
    pause() { events.actions.push(["pause", this]); }
    stop() { events.actions.push(["stop", this]); }
    getClip() { return this.clip; }
  }
  class AnimationMixer {
    constructor(root) { this.root = root; this.timeScale = 1; }
    clipAction(clip) { return new Action(clip); }
    setTime(t) { events.setTime.push(t); }
    update(dt) { events.updates.push(dt); }
    stopAllAction() { events.stopped.push(true); }
    uncacheRoot(root) { events.uncached.push(root); }
  }
  const namespace = {
    AnimationMixer, AnimationClip, NumberKeyframeTrack,
    VectorKeyframeTrack, QuaternionKeyframeTrack,
    KeyframeTrack: NumberKeyframeTrack,
    LoopOnce: 2200, LoopRepeat: 2201, LoopPingPong: 2202,
  };
  return { events, namespace };
}

// ---------------------------------------------------------------------------
// assets
// ---------------------------------------------------------------------------

test("assets: missing gltfLoader is a typed error, no fabricated manager", async () => {
  const stub = makeAssetModules({ reject: [assets.ASSET_MODULE_SPECIFIERS.gltfLoader] });
  await assert.rejects(
    () => assets.createAssetManager(makeRenderer(), { load: stub.load }),
    (error) => error.code === "OPTIONAL_MODULE_UNAVAILABLE"
      && error.module === "gltfLoader"
      && stub.calls.includes(assets.ASSET_MODULE_SPECIFIERS.gltfLoader),
  );
});

test("assets: decoder availability is explicit (disabled / available)", async () => {
  const stub = makeAssetModules();
  const manager = await assets.createAssetManager(makeRenderer(), {
    load: stub.load,
    options: { dracoDecoderPath: null, ktx2TranscoderPath: null, meshoptDecoderSpecifier: null },
  });
  const status = manager.getStatus();
  assert.equal(status.gltfLoader, "available");
  assert.equal(status.draco, "disabled");
  assert.equal(status.ktx2, "disabled");
  assert.equal(status.meshopt, "disabled");
  assert.equal(status.reasons.draco, "disabled by options");

  const full = await assets.createAssetManager(makeRenderer(), { load: makeAssetModules().load });
  const fullStatus = full.getStatus();
  assert.equal(fullStatus.draco, "available");
  assert.equal(fullStatus.ktx2, "available");
  assert.equal(fullStatus.meshopt, "available");
});

test("assets: refcounts, in-flight joins, cache hits and disposals are counted", async () => {
  const stub = makeAssetModules();
  const manager = await assets.createAssetManager(makeRenderer(), {
    load: stub.load,
    options: { dracoDecoderPath: null, ktx2TranscoderPath: null, meshoptDecoderSpecifier: null },
  });
  const rootDisposed = [];
  const childDisposed = [];
  const value = {
    dispose: () => rootDisposed.push(true),
    traverse: (cb) => cb({ dispose: () => childDisposed.push(true) }),
  };

  const p1 = manager.load("u1");
  const p2 = manager.loadAsync("u1");
  assert.equal(manager.getStatus().inFlight, 1);
  assert.equal(manager.getStatus().cacheHits, 1);
  assert.equal(stub.events.calls.filter((c) => c === "u1").length, 1);

  stub.events.pending.get("u1").onLoad(value);
  assert.strictEqual(await p1, value);
  assert.strictEqual(await p2, value);
  assert.equal(manager.getStatus().loads, 1);
  assert.equal(manager.getStatus().cacheSize, 1);
  assert.equal(manager.getCache()[0].refcount, 2);

  await manager.load("u1");
  assert.equal(manager.getStatus().cacheHits, 2);
  assert.equal(manager.getCache()[0].refcount, 3);
  assert.equal(manager.dispose("u1"), 0);
  assert.equal(manager.dispose("u1"), 0);
  assert.equal(manager.getCache()[0].refcount, 1);
  assert.equal(manager.dispose("u1"), 1);
  assert.equal(manager.getStatus().disposals, 1);
  assert.equal(manager.getStatus().cacheSize, 0);
  assert.equal(rootDisposed.length, 1);
  assert.equal(childDisposed.length, 1);
});

test("assets: cancel rejects with typed error and increments telemetry", async () => {
  const stub = makeAssetModules();
  const manager = await assets.createAssetManager(makeRenderer(), {
    load: stub.load,
    options: { dracoDecoderPath: null, ktx2TranscoderPath: null, meshoptDecoderSpecifier: null },
  });
  const pendingPromise = manager.load("u2");
  const rejection = pendingPromise.then(() => null, (e) => e);
  assert.equal(manager.cancel("u2"), 1);
  const error = await rejection;
  assert.equal(error.code, "ASSET_LOAD_CANCELLED");
  assert.equal(error.url, "u2");
  assert.equal(manager.getStatus().cancels, 1);
  assert.equal(manager.getStatus().inFlight, 0);
  const telemetry = manager.getTransferTelemetry();
  assert.equal(telemetry.loads, 0);
  assert.equal(telemetry.cancels, 1);
  assert.equal(telemetry.gpuReadbacks, 0);
  assert.equal(telemetry.gpuUploads, 0);
  assert.deepEqual(telemetry.zeroCopyPaths, []);
});

test("assets: exportGLB copies into a Uint8Array, exporter absence is typed", async () => {
  const stub = makeAssetModules();
  const bytes = await assets.exportGLB({ id: "scene" }, { load: stub.load });
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes], [7, 8]);
  assert.equal(stub.events.exports.length, 1);
  assert.equal(stub.events.exports[0].options.binary, true);
  const ab = await assets.exportGLB({ id: "scene" }, {
    load: makeAssetModules({ exporterResult: "arraybuffer" }).load,
  });
  assert.deepEqual([...ab], [7, 8]);
  await assert.rejects(
    () => assets.exportGLB({}, { load: makeAssetModules({ reject: [assets.ASSET_MODULE_SPECIFIERS.gltfExporter] }).load }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "gltfExporter",
  );
});

// ---------------------------------------------------------------------------
// lighting
// ---------------------------------------------------------------------------

test("lighting: studio preset builds real lights on the existing scene", async () => {
  const { events, namespace } = makeThreeLights();
  const renderer = makeRenderer();
  const load = makeLoader({ three: namespace }).load;
  const handle = await lighting.configureLighting(renderer, "studio", { load });
  const status = handle.getStatus();
  assert.equal(status.preset, "studio");
  assert.deepEqual(
    [status.ambientCount, status.hemisphereCount, status.directionalCount, status.pointCount, status.lights],
    [1, 1, 1, 2, 5],
  );
  assert.equal(status.shadowsRequested, true);
  assert.equal(status.shadowMapEnabled, true);
  assert.equal(renderer.scene.children.length, 5);
  const directional = events.constructed.find((l) => l.kind === "DirectionalLight");
  assert.deepEqual(directional.pos, [4, 7, 5]);
  assert.equal(directional.castShadow, true);
  assert.deepEqual(directional.mapSize, [2048, 2048]);
  assert.equal(renderer.scene.background, 0x20242b);
  handle.dispose();
  assert.equal(renderer.scene.children.length, 0);
  assert.equal(events.disposed.length, 5);
  handle.dispose(); // idempotent
  assert.equal(events.disposed.length, 5);
});

test("lighting: environment is provided / unavailable, never invented", async () => {
  const { namespace } = makeThreeLights();
  const renderer = makeRenderer();
  const texture = { isTexture: true };
  const withTexture = await lighting.configureLighting(renderer, "neutral", { load: makeLoader({ three: namespace }).load }, { envTexture: texture, keepBackground: true });
  assert.equal(withTexture.getStatus().environment, "provided");
  assert.strictEqual(renderer.scene.environment, texture);
  assert.equal(renderer.scene.background, undefined); // keepBackground honoured
  assert.equal(withTexture.getStatus().shadowMapEnabled, false);
  withTexture.dispose();

  const missing = makeLoader({ three: namespace }, [lighting.LIGHTING_MODULE_SPECIFIERS.rgbeLoader]);
  const withUrl = await lighting.configureLighting(makeRenderer(), "neutral", { load: missing.load }, { envUrl: "sky.hdr" });
  assert.equal(withUrl.getStatus().environment, "unavailable");
  assert.match(withUrl.getStatus().environmentReason, /stubbed module unavailable/);
});

test("lighting: post preset builds a real RenderPipeline/TSL graph, verified:false", async () => {
  const stub = makePostModules();
  const renderer = makeRenderer();
  const status = await lighting.applyPostProcessing(renderer, "night", { load: stub.load });
  assert.deepEqual(status.nodes, ["pass", "mrt", "ao", "bloom", "renderOutput", "fxaa"]);
  assert.equal(status.applied, true);
  assert.equal(status.verified, false);
  assert.equal(status.preset, "night");
  assert.match(status.reason, /RenderPipeline/);
  const pipeline = renderer.underlying.__physxRenderPipeline;
  assert.ok(pipeline, "no RenderPipeline was attached to the underlying renderer");
  assert.strictEqual(pipeline.renderer, renderer.underlying, "pipeline uses the single underlying renderer");
  assert.equal(pipeline.outputColorTransform, false, "no second output colour transform");
  assert.equal(renderer.underlying.toneMapping, 4, "ACES tone mapping forwarded");
  assert.equal(stub.events.pipelines.length, 1, "exactly one pipeline constructed");
  assert.deepEqual(status.nodes.filter((n) => ["pass", "mrt", "ao", "bloom", "renderOutput", "fxaa"].includes(n)), status.nodes,
    "every reported node is a real upstream node name");
});

test("lighting: post degrades gracefully when optional addons are unavailable", async () => {
  const stub = makePostModules({ addons: false });
  const renderer = makeRenderer();
  const status = await lighting.applyPostProcessing(renderer, "neutral", { load: stub.load });
  assert.deepEqual(status.nodes, ["pass", "renderOutput"]);
  assert.equal(status.applied, true);
  assert.equal(status.verified, false);
  assert.equal(renderer.underlying.toneMapping, 0, "NoToneMapping forwarded for neutral");
  assert.ok(renderer.underlying.__physxRenderPipeline, "pipeline still attached without addons");
});

test("lighting: post failures are typed and never fabricate a pipeline", async () => {
  const stub = makePostModules();
  const renderer = makeRenderer();
  await assert.rejects(
    () => lighting.applyPostProcessing(renderer, "bogus", { load: stub.load }),
    (e) => e.code === "UNKNOWN_LIGHTING_PRESET" && e.preset === "bogus",
  );
  const post = makePostModules();
  await assert.rejects(
    () => lighting.applyPostProcessing(renderer, "studio", {
      load: async (spec) => {
        if (spec === "three/tsl") throw new Error("stub: no tsl");
        return post.load(spec);
      },
    }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three/tsl",
  );
  await assert.rejects(
    () => lighting.applyPostProcessing(renderer, "studio", {
      load: makeLoader({ "three/tsl": { pass() {} } }, ["three/webgpu"]).load,
    }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three/webgpu",
  );
  await assert.rejects(
    () => lighting.applyPostProcessing(renderer, "studio", { load: makePostModules({ renderPipeline: false }).load }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three/webgpu" && /RenderPipeline/.test(e.reason),
  );
  await assert.rejects(
    () => lighting.applyPostProcessing(renderer, "studio", { load: makePostModules({ tsl: false }).load }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three/tsl" && /pass\(\)/.test(e.reason),
  );
  // No scene/camera is a hard failure: no pass or pipeline is fabricated.
  await assert.rejects(
    () => lighting.applyPostProcessing({}, "neutral", { load: stub.load }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three/webgpu" && /scene\/camera/.test(e.reason),
  );
  assert.equal(renderer.underlying.__physxRenderPipeline, undefined, "failed calls left no pipeline behind");
  await assert.rejects(
    () => lighting.configureLighting({}, "studio", { load: makeLoader({ three: makeThreeLights().namespace }).load }),
    (e) => e instanceof TypeError,
  );
});

// ---------------------------------------------------------------------------
// animation
// ---------------------------------------------------------------------------

test("animation: real mixer actions, ownership, time and typed clip errors", async () => {
  const { events, namespace } = makeAnimationThree();
  const renderer = makeRenderer();
  const load = makeLoader({ three: namespace }).load;
  const controller = await animation.createAnimationController(renderer, { load });
  assert.equal(controller.getStatus().mixerAvailable, true);
  assert.deepEqual(controller.getStatus().clips, []);
  assert.equal(controller.getStatus().advisory, true);

  const descriptor = {
    name: "pos",
    duration: 2,
    tracks: [{ name: "position", times: [0, 1, 2], values: [0, 1, 2] }],
  };
  controller.registerClip("pos", descriptor);
  assert.equal(events.tracks.length, 0); // materialised lazily on play
  assert.deepEqual(controller.getStatus().ownedClips, ["pos"]);
  const action = controller.play("pos", { loop: "once" });
  assert.equal(events.tracks.length, 1);
  assert.deepEqual([action.loop[0], action.loop[1]], [2200, 1]);
  assert.equal(events.clips.length, 1);
  assert.deepEqual(controller.getStatus().activeActions, ["pos"]);

  controller.update(0.5);
  assert.deepEqual(events.updates, [0.5]);
  assert.equal(controller.getStatus().time, 0.5);
  controller.setTimeScale(2);
  assert.equal(controller.getStatus().timeScale, 2);
  controller.seek(1.25, "pos");
  assert.equal(action.time, 1.25);
  assert.equal(action.paused, true);
  controller.pause("pos");
  controller.stop("pos");
  assert.deepEqual(controller.getStatus().activeActions, []);
  assert.equal(controller.unregisterClip("pos"), true);
  assert.throws(() => controller.play("pos"), (e) => e.code === "UNKNOWN_CLIP");

  controller.dispose();
  assert.equal(events.stopped.length, 1);
  assert.equal(events.uncached.length, 1);
  assert.equal(controller.getStatus().clipCount, 0);
  assert.throws(() => controller.registerClip("x", descriptor), /disposed/);
});

test("animation: bakeToClip is deterministic, step-aware and independent of the mixer", async () => {
  const { namespace } = makeAnimationThree();
  const controller = await animation.createAnimationController(makeRenderer(), {
    load: makeLoader({ three: namespace }).load,
    options: { sampleDecimals: 3 },
  });
  const descriptor = {
    name: "pos", duration: 2,
    tracks: [{ name: "position", times: [0, 1, 2], values: [0, 1, 2] }],
  };
  controller.registerClip("pos", descriptor);
  const options = { sampleRate: 2, duration: 2, decimals: 3 };
  const b1 = controller.bakeToClip("pos", options);
  const b2 = controller.bakeToClip("pos", options);
  assert.equal(JSON.stringify(b1), JSON.stringify(b2));
  assert.deepEqual(b1.times, [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(b1.tracks[0].values, [0, 0.5, 1, 1.5, 2]);
  assert.equal(JSON.stringify(b1), JSON.stringify(animation.sampleClipDescriptor(descriptor, options)));

  controller.registerClip("step", {
    name: "step", duration: 1,
    tracks: [{ name: "v", times: [0, 1], values: [5, 9], interpolation: "step" }],
  });
  assert.deepEqual(controller.bakeToClip("step", { sampleRate: 2 }).tracks[0].values, [5, 5, 9]);
  assert.throws(() => animation.sampleClipDescriptor(descriptor, { sampleRate: 0 }), RangeError);
  assert.throws(() => animation.sampleClipDescriptor(descriptor, { decimals: 13 }), RangeError);
});

test("animation: missing three module fails closed with a typed error", async () => {
  await assert.rejects(
    () => animation.createAnimationController(makeRenderer(), { load: makeLoader({}, ["three"]).load }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE" && e.module === "three",
  );
  await assert.rejects(
    () => animation.createAnimationController(null, { load: makeLoader({ three: makeAnimationThree().namespace }).load }),
    (e) => e instanceof TypeError,
  );
});

// ---------------------------------------------------------------------------
// structural guarantee: no static third-party imports
// ---------------------------------------------------------------------------

test("contract: no static three import, and loader cache is shared", async () => {
  for (const name of ["assets", "lighting", "animation"]) {
    const source = fs.readFileSync(path.join(srcDir, `${name}.ts`), "utf8");
    assert.equal(/\bfrom\s*["']three/.test(source), false, `${name}.ts statically imports three`);
    assert.equal(/\bimport\s*\(\s*["']three/.test(source), false, `${name}.ts directly imports three`);
    assert.match(source, /from ["']\.\/loader\.js["']/);
  }
  const [a, b] = await Promise.all([
    loader.loadModule("./assets.js"),
    loader.loadModule("./assets.js"),
  ]);
  assert.strictEqual(a, b); // shared in-flight cache, not a second evaluation
  await assert.rejects(() => loader.loadModule("./absent.js"), (e) => e != null);
});

// ---------------------------------------------------------------------------

let passed = 0;
try {
  for (const [name, fn] of tests) {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  }
  console.log(`ALL M31.1 LANE-B SELFTESTS PASSED (${passed}/${tests.length})`);
} catch (error) {
  console.error(`FAIL after ${passed}/${tests.length} checks`);
  console.error(error);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
}
