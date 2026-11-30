/** M31.A Lane C functional selftest — real operations, no symbol-only checks.
 *
 * Covers: audio mixer-bus wiring, project save/restore round-trip, animation
 * descriptor sampling + real controller operations over an injected three
 * fixture, advisory composer generation/transaction consistency, and the
 * acoustic approximate / dynamic / baked distinction with honest capability
 * reporting. No browser, server, network or physics WASM is used. The owned
 * TypeScript is transpiled in-process with the repo compiler and exercised
 * through injected structural fixtures; every assertion inspects real output
 * produced by the module under test.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, "..", "src");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "physx-web-m31a-c-"));

let checks = 0;
function ok(label, body) {
  body();
  checks += 1;
  console.log(`[ok] ${label}`);
}
async function okAsync(label, body) {
  await body();
  checks += 1;
  console.log(`[ok] ${label}`);
}

/* ------------------------------------------------------------------ compile */

function transpile(file, outName) {
  const source = fs.readFileSync(path.join(srcDir, file), "utf8");
  const result = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  assert.equal(result.diagnostics?.length ?? 0, 0,
    `${file} transpile diagnostics: ${JSON.stringify(result.diagnostics ?? [])}`);
  fs.writeFileSync(path.join(tmp, outName), result.outputText);
}
for (const [file, out] of [
  ["audio.ts", "audio.js"],
  ["audio-buses.ts", "audio-buses.js"],
  ["acoustics.ts", "acoustics.js"],
  ["animation.ts", "animation.js"],
  ["project.ts", "project.js"],
  ["editor.ts", "editor.js"],
]) transpile(file, out);

// Compile-time-only companions. They never substitute for the modules under
// test; they only satisfy runtime imports of the transpiled entry points.
fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ type: "module" }));
fs.writeFileSync(path.join(tmp, "errors.js"), [
  "export class CapabilityError extends Error { constructor(c,d){ super(`${c}: ${d}`); this.name='CapabilityError'; this.code=c; } }",
  "export class StaleHandleError extends Error { constructor(id,e,a,k){ super(`stale ${k} handle ${id}`); this.name='StaleHandleError'; this.id=id; this.expectedGeneration=e; this.actualGeneration=a; } }",
].join("\n"));
fs.writeFileSync(path.join(tmp, "handles.js"), "export class HandleTable {}\n");
fs.writeFileSync(path.join(tmp, "index.js"),
  "export async function createPhysics() { throw new Error(' Lane C selftest does not create a physics session'); }\n");
fs.writeFileSync(path.join(tmp, "loader.js"),
  "export async function loadModule() { throw new Error('Lane C selftest injects deps.load; default loader is not used'); }\n");

const mod = (name) => import(pathToFileURL(path.join(tmp, name)).href);
const audio = await mod("audio.js");
const buses = await mod("audio-buses.js");
const acoustics = await mod("acoustics.js");
const animation = await mod("animation.js");
const project = await mod("project.js");
const editor = await mod("editor.js");

/* -------------------------------------------------------------- audio fakes */

class Param {
  constructor(value = 0) { this.value = value; this.writes = []; }
  setValueAtTime(value, time) { this.value = value; this.writes.push([value, time]); }
}
class Node {
  constructor() { this.connections = []; this.disconnected = false; }
  connect(destination) { this.connections.push(destination); return destination; }
  disconnect() { this.disconnected = true; this.connections.length = 0; }
}
class Gain extends Node { constructor() { super(); this.gain = new Param(1); } }
class Panner extends Node {
  constructor() {
    super();
    this.positionX = new Param(); this.positionY = new Param(); this.positionZ = new Param();
    this.orientationX = new Param(); this.orientationY = new Param(); this.orientationZ = new Param();
    this.panningModel = "HRTF"; this.distanceModel = "inverse";
    this.coneInnerAngle = 360; this.coneOuterAngle = 360; this.coneOuterGain = 0;
  }
}
class Source extends Node {
  constructor() {
    super(); this.playbackRate = new Param(1);
    this.startCalls = []; this.stopCalls = []; this.onended = null;
  }
  start(when = 0, offset = 0) { this.startCalls.push([when, offset]); }
  stop(when = 0) { this.stopCalls.push(when); }
}
class Biquad extends Node {
  constructor() { super(); this.type = ""; this.frequency = new Param(350); this.Q = new Param(1); this.gain = new Param(0); }
}
class Compressor extends Node {
  constructor() {
    super();
    for (const key of ["threshold", "knee", "ratio", "attack", "release"]) this[key] = new Param(0);
  }
}
class Convolver extends Node { constructor() { super(); this.buffer = null; this.normalize = true; } }
function audioBuffer(length, sampleRate = 48000) {
  const data = new Float32Array(length);
  return {
    duration: length / sampleRate, length, sampleRate, numberOfChannels: 1,
    getChannelData() { return data; },
  };
}
function makeAudioContext() {
  const ctx = {
    state: "running", currentTime: 0, sampleRate: 48000, destination: new Node(),
    gains: [], panners: [], sources: [], biquads: [], compressors: [], convolvers: [],
    createGain() { const n = new Gain(); this.gains.push(n); return n; },
    createPanner() { const n = new Panner(); this.panners.push(n); return n; },
    createBufferSource() { const n = new Source(); this.sources.push(n); return n; },
    createBiquadFilter() { const n = new Biquad(); this.biquads.push(n); return n; },
    createDynamicsCompressor() { const n = new Compressor(); this.compressors.push(n); return n; },
    createConvolver() { const n = new Convolver(); this.convolvers.push(n); return n; },
    createBuffer(channels, length, rate) {
      const b = audioBuffer(length, rate);
      Object.defineProperty(b, "numberOfChannels", { value: channels });
      this.buffers.push(b); return b;
    },
    buffers: [],
    async resume() { this.state = "running"; },
    async suspend() { this.state = "suspended"; },
    async close() { this.state = "closed"; },
    listener: {
      positionX: new Param(), positionY: new Param(), positionZ: new Param(),
      forwardX: new Param(), forwardY: new Param(), forwardZ: new Param(),
      upX: new Param(), upY: new Param(), upZ: new Param(),
    },
  };
  return ctx;
}

/* -------------------------------------------------------------- audio + bus */

await okAsync("audio bus wiring routes a source gain into a named bus and the bus into master", async () => {
  const ctx = makeAudioContext();
  const spatial = await audio.createSpatialAudio(
    { masterVolume: 0.9, sounds: { ping: audioBuffer(4800) } },
    { createAudioContext: async () => ctx },
  );
  const master = ctx.gains[0];
  assert.ok(master.connections.includes(ctx.destination));
  const bus = spatial.createBus("ambient", {
    gain: 0.5, eq: { low: 2, mid: 0, high: -1 },
    compression: { threshold: -12 }, dryWet: { dry: 1, wet: 0 },
  });
  assert.equal(spatial.getStatus().busCount, 1);
  assert.equal(spatial.getStatus().busNames[0], "ambient");
  const gainBeforeSource = ctx.gains.length;
  const handle = spatial.addSource({ id: "ping-src", soundId: "ping", position: [1, 2, 3], bus: "ambient" });
  const sourceGain = ctx.gains[gainBeforeSource];
  assert.ok(sourceGain.connections.includes(bus.input), "source gain must feed bus.input");
  assert.ok(bus.output.connections.includes(master), "bus output must feed master by default");
  spatial.setBusGain("ambient", 0.75);
  assert.equal(bus.getStatus().gain, 0.75);
  assert.equal(bus.output.gain.value, 0.75);
  const music = spatial.createBus("music");
  spatial.setSourceBus(handle, "music");
  assert.ok(sourceGain.connections.includes(music.input), "setSourceBus must rewire to the new bus");
  const status = bus.getStatus();
  assert.equal(status.capabilities.eq, true);
  assert.equal(status.capabilities.compression, true);
  assert.equal(status.capabilities.convolver, true);
  assert.equal(status.capabilities.bufferCreation, true);
});

ok("standalone createMixerBus performs real EQ/compression/send/dry-wet/dispose operations", () => {
  const ctx = makeAudioContext();
  const a = buses.createMixerBus(ctx, "a", { gain: 0.4, eq: { low: 3 }, compression: { ratio: 8 }, dryWet: { dry: 0.8, wet: 0 } });
  const b = buses.createMixerBus(ctx, "b");
  assert.equal(a.getStatus().gain, 0.4);
  assert.equal(a.getStatus().eq.low, 3);
  assert.equal(a.getStatus().compression.ratio, 8);
  a.setSend(b, 0.25);
  assert.equal(a.getStatus().sendCount, 1);
  a.setDryWet(0.5, 0.3);
  assert.equal(a.getStatus().wet, 0.3);
  assert.equal(a.getStatus().hasIR, true, "fallback IR must be created on a real AudioBuffer");
  a.dispose();
  assert.equal(a.getStatus().disposed, true);
  assert.throws(() => a.setGain(1), (e) => e.name === "MixerBusStateError");
});

/* ------------------------------------------------------------------ project */

function makeOpfsPlatform() {
  const files = new Map();
  const file = (data) => ({ arrayBuffer: async () => data.slice().buffer });
  const directory = {
    async getFileHandle(name, options = {}) {
      if (!files.has(name)) {
        if (!options.create) throw new Error(`NotFound: ${name}`);
        files.set(name, new Uint8Array(0));
      }
      return {
        getFile: async () => file(files.get(name)),
        createWritable: async () => ({
          async write(data) {
            files.set(name, data instanceof Uint8Array ? data.slice() : new TextEncoder().encode(String(data)));
          },
          async close() {},
        }),
      };
    },
    async removeEntry(name) { if (!files.delete(name)) throw new Error("NotFound"); },
    async *entries() { for (const [name, data] of [...files]) yield [name, { getFile: async () => file(data) }]; },
  };
  return { files, platform: { navigator: { storage: { getDirectory: async () => directory } } } };
}

await okAsync("project save/load/list/delete round-trip and integrity failure", async () => {
  const opfs = makeOpfsPlatform();
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const store = await project.createProjectStore({ digest, platform: opfs.platform });
  assert.equal(store.getStatus().backend, "opfs");
  const saved = await store.save("scene.tiny", { b: 2, a: [1, null] });
  const loaded = await store.load("scene.tiny");
  assert.equal(saved.version, 1);
  assert.equal(loaded.digest, saved.digest);
  assert.deepEqual(loaded.json(), { a: [1, null], b: 2 });
  assert.equal(loaded.text(), '{"a":[1,null],"b":2}');
  assert.deepEqual((await store.list()).map((e) => e.name), ["scene.tiny"]);
  const key = "scene.tiny.project.json";
  const envelope = JSON.parse(new TextDecoder().decode(opfs.files.get(key)));
  envelope.data = Buffer.from("tampered").toString("base64");
  opfs.files.set(key, new TextEncoder().encode(JSON.stringify(envelope)));
  await assert.rejects(store.load("scene.tiny"), (e) => e.code === "PROJECT_INTEGRITY");
  assert.equal(await store.delete("scene.tiny"), true);
  await assert.rejects(store.load("scene.tiny"), (e) => e.code === "PROJECT_NOT_FOUND");
});

/* --------------------------------------------------------------- animation */

ok("sampleClipDescriptor produces deterministic linear and step samples", () => {
  const baked = animation.sampleClipDescriptor({
    name: "walk", duration: 1,
    tracks: [{ name: "x", times: [0, 1], values: [0, 10], interpolation: "linear" }],
  }, { sampleRate: 2, decimals: 3 });
  assert.deepEqual(baked.times, [0, 0.5, 1]);
  assert.deepEqual(baked.tracks[0].values, [0, 5, 10]);
  const stepped = animation.sampleClipDescriptor({
    name: "step", duration: 1,
    tracks: [{ name: "v", times: [0, 0.5, 1], values: [0, 1, 2], interpolation: "step" }],
  }, { sampleRate: 2, decimals: 2 });
  assert.deepEqual(stepped.tracks[0].values, [0, 1, 2]);
  assert.throws(() => animation.sampleClipDescriptor({ name: "x", duration: 1, tracks: [] }, { sampleRate: 0 }), RangeError);
});

function makeThreeFixture() {
  class Track {
    constructor(name, times, values, interpolation) {
      this.name = name; this.times = times; this.values = values; this.interpolation = interpolation;
    }
  }
  class Clip {
    constructor(name, duration, tracks) { this.name = name; this.duration = duration; this.tracks = tracks; }
  }
  class Mixer {
    constructor(root) { this.root = root; this.timeScale = 1; this.actions = []; this.updated = 0; }
    clipAction(clip) {
      const action = {
        clip, time: 0, paused: false, clampWhenFinished: false, played: false, stopped: false,
        setLoop() { return this; }, play() { this.played = true; },
        pause() { this.paused = true; }, stop() { this.stopped = true; }, getClip() { return clip; },
      };
      this.actions.push(action);
      return action;
    }
    setTime(t) { this.setTimeCalled = t; }
    update(dt) { this.updated += dt; }
    stopAllAction() { this.stoppedAll = true; }
    uncacheRoot() { this.uncached = true; }
  }
  return {
    AnimationMixer: Mixer, AnimationClip: Clip,
    NumberKeyframeTrack: Track, VectorKeyframeTrack: Track,
    QuaternionKeyframeTrack: Track, KeyframeTrack: Track,
    LoopOnce: 2200, LoopRepeat: 2201, LoopPingPong: 2202,
  };
}

await okAsync("animation controller registers, plays, seeks, bakes and disposes over an injected three fixture", async () => {
  const three = makeThreeFixture();
  const controller = await animation.createAnimationController(
    { scene: { name: "root" } },
    { load: async (specifier) => { assert.equal(specifier, "three"); return three; }, options: { sampleDecimals: 3 } },
  );
  const descriptor = {
    name: "walk", duration: 1,
    tracks: [{ name: "x", times: [0, 1], values: [0, 10], interpolation: "linear" }],
  };
  controller.registerClip("walk", descriptor);
  const action = controller.play("walk", { loop: "once", clampWhenFinished: true });
  assert.equal(action.played, true);
  assert.equal(action.clampWhenFinished, true);
  controller.update(0.25);
  assert.equal(controller.getStatus().time, 0.25);
  controller.seek(0.5, "walk");
  assert.equal(controller.getStatus().time, 0.5);
  assert.equal(action.time, 0.5);
  const baked = controller.bakeToClip("walk", { sampleRate: 2 });
  assert.deepEqual(baked.tracks[0].values, [0, 5, 10]);
  assert.deepEqual(controller.getStatus().clips, ["walk"]);
  controller.stop("walk");
  assert.equal(action.stopped, true);
  controller.dispose();
  assert.equal(controller.getStatus().clipCount, 0);
});

await okAsync("animation controller fails closed without a real three.AnimationMixer", async () => {
  await assert.rejects(
    animation.createAnimationController({ scene: {} }, { load: async () => ({ notAnimationMixer: true }) }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE",
  );
  await assert.rejects(
    animation.createAnimationController({ scene: {} }, { load: async () => { throw new Error("no three"); } }),
    (e) => e.code === "OPTIONAL_MODULE_UNAVAILABLE",
  );
});

/* ------------------------------------------------------------- editor/entity */

ok("composer set/update/clear and generation-change invalidation preserve the registry contract", () => {
  let generation = 4;
  const handle = (id) => ({ id, generation, kind: "body" });
  const adapter = {
    get generation() { return generation; },
    serialize() {
      return {
        format: "physx-web-editor", version: 1, createdAt: "2026-01-01T00:00:00.000Z",
        scene: {
          generation,
          bodies: [
            { handle: handle(1), desc: { position: [1, 2, 3], rotation: [0, 0, 0, 1] }, shape: "sphere" },
            { handle: handle(2), desc: {}, shape: "box" },
          ],
        },
        timeline: { frame: 0, checkpointFrames: [] },
      };
    },
  };
  const composer = editor.createEntityComposer(adapter);
  const h1 = handle(1);
  composer.setMetadata(h1, { audio: { soundId: "ping", event: "hit" }, visual: { visible: true } });
  composer.updateMetadata(h1, { nav: { walkable: true }, audio: { volume: 0.3 } });
  const meta = composer.getMetadata(h1);
  assert.deepEqual(meta.audio, { soundId: "ping", event: "hit", volume: 0.3 });
  assert.deepEqual(meta.nav, { walkable: true });
  assert.equal(composer.getStatus().annotatedCount, 1);
  assert.equal(composer.list().length, 2);
  assert.deepEqual(composer.get(h1).position, [1, 2, 3]);
  // Transaction-like rollback: metadata must never be observed past the handle generation.
  composer.setMetadata(h1, { audio: { soundId: "rollback" } });
  generation = 5;
  assert.throws(() => composer.get(h1), (e) => e.name === "StaleHandleError");
  assert.deepEqual(composer.getMetadata(handle(1)), {});
  // clearMetadata validates the handle via requireBody, then deletes the stored entry by id
  // regardless of generation; it reports true because the stale gen-4 entry is still present.
  assert.equal(composer.clearMetadata(handle(1)), true);
  assert.equal(composer.getStatus().annotatedCount, 0);
});

/* ----------------------------------------------------------------- acoustics */

function makeThreeModule() {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    distanceTo(o) { return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); }
  }
  class BufferAttribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; }
  }
  class BufferGeometry { setAttribute() {} setIndex() {} computeBoundingSphere() {} computeVertexNormals() {} }
  class Mesh { constructor(geometry) { this.geometry = geometry; } updateMatrixWorld() {} }
  class Raycaster {
    constructor() { this.near = 0; this.far = 1e9; }
    set(origin, direction) { this.origin = origin; this.direction = direction; }
    intersectObjects() {
      // A real ray/geometry hit only for rays pointing away from the listener.
      if (!this.direction || this.direction.z <= 0.1) return [];
      return [{
        distance: 10, point: new Vector3(0, 0, 10),
        face: { normal: new Vector3(0, 0, -1) }, object: {},
      }];
    }
  }
  return { Vector3, Raycaster, BufferAttribute, BufferGeometry, Mesh };
}

function makeOfflineFactory() {
  return (channels, length, rate) => {
    const ctx = {
      sampleRate: rate, length, destination: {}, conv: null, src: null,
      createBuffer(c, l, r) {
        const data = Array.from({ length: c }, () => new Float32Array(l));
        return {
          duration: l / r, length: l, sampleRate: r, numberOfChannels: c,
          getChannelData: (i) => data[i ?? 0],
        };
      },
      createGain() { return { gain: { value: 1, setValueAtTime(v) { this.value = v; } }, connect() {} }; },
      createConvolver() { const n = { buffer: null, normalize: true, connect() {} }; ctx.conv = n; return n; },
      createBufferSource() { const n = { buffer: null, start() {}, connect() {} }; ctx.src = n; return n; },
      async startRendering() {
        const ir = ctx.conv?.buffer?.getChannelData?.(0) ?? new Float32Array(1);
        const stimulus = ctx.src?.buffer?.getChannelData?.(0) ?? new Float32Array(1);
        const out = new Float32Array(Math.max(1, stimulus.length + ir.length - 1));
        for (let i = 0; i < stimulus.length; i++) {
          if (stimulus[i]) for (let j = 0; j < ir.length; j++) out[i + j] += stimulus[i] * ir[j];
        }
        return {
          duration: out.length / rate, length: out.length, sampleRate: rate, numberOfChannels: 1,
          getChannelData: () => out,
        };
      },
    };
    return ctx;
  };
}

await okAsync("acoustics distinguishes free-field, dynamic raycast and baked offline propagation", async () => {
  const offlineQuery = { source: [0, 0, 0], listener: [0, 0, 3] };
  // Capability detection is intentionally PRESENCE-based: an injected factory
  // (even one that throws) is reported as "available". To assert the honest
  // no-capability path we inject none — Node has no global OfflineAudioContext,
  // so `defaultOfflineFactory()` yields undefined. renderOffline must still
  // fail closed with ACOUSTIC_CAPABILITY (asserted below).
  const offline = acoustics.createAcousticPropagator(
    {},
    { load: async () => { throw new Error("no vendor modules"); } },
  );
  const free = await offline.evaluate(offlineQuery);
  assert.equal(free.effect, "approximate");
  assert.equal(free.backend, "free-field (no geometry)");
  assert.equal(free.occluderCount, 0);
  assert.equal(free.rt60Seconds, null);
  const caps = await offline.detectCapabilities();
  assert.equal(caps.three, false);
  assert.equal(caps.offlineAudio, false);
  assert.equal(caps.convolutionSupportedUpstream, false);
  assert.equal(caps.hybridReflectionSupportedUpstream, false);
  assert.equal(caps.waveEquationSolver, false);
  assert.equal(caps.successMarker, false);
  await assert.rejects(offline.renderOffline(offlineQuery), (e) => e.code === "ACOUSTIC_CAPABILITY");

  const query = { source: [0, 0, 0], listener: [0, 0, -5] };
  const live = acoustics.createAcousticPropagator(
    {
      geometry: [{ id: "wall", vertices: [0, 0, -10, 1, 0, -10, 0, 1, -10], indices: [0, 1, 2], material: "concrete" }],
      rays: 8, maxReflections: 4, roomVolume: 100,
    },
    { load: async (name) => { assert.equal(name, "three"); return makeThreeModule(); }, createOfflineContext: makeOfflineFactory() },
  );
  const dynamic = await live.evaluate(query);
  assert.equal(dynamic.effect, "dynamic");
  assert.equal(dynamic.backend, "three.Raycaster");
  assert.ok(dynamic.rayCount > 0 && dynamic.reflectionCount > 0);
  assert.equal(dynamic.reflections[0].kind, "early-reflection");
  const baked = await live.renderOffline(query, { sampleRate: 8000, irDuration: 0.05, stimulusDuration: 0.01 });
  assert.equal(baked.effect, "baked");
  assert.match(baked.backend, /OfflineAudioContext/);
  assert.ok(baked.rms > 0 && baked.peak > 0);
  assert.equal(baked.waveEquationSolver, false);
  assert.equal(live.getStatus().offlineRenders, 1);
});

console.log(`SELFTEST PASS (${checks} checks)`);
