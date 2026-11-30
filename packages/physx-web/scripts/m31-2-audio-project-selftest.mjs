/** Deterministic M31.2 selftest for `audio.ts`, `project.ts` and the additive
 *  `editor.ts` helpers. No browser, no server, no network, no physics WASM.
 *  The TypeScript sources are transpiled in-process with the repo's installed
 *  compiler, then exercised against injected in-memory fakes. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
const repoRoot = path.resolve(here, "..", "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "physx-web-m31-2-"));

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
function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function expectReject(promise, ctor, code) {
  let caught;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught, `expected a rejection (${ctor?.name ?? "Error"})`);
  if (ctor) assert.ok(caught instanceof ctor, `expected ${ctor.name}, got ${caught.name}: ${caught.message}`);
  if (code) assert.equal(caught.code, code, `expected error code ${code}, got ${String(caught.code)}`);
  return caught;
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
transpile("audio.ts", "audio.js");
transpile("project.ts", "project.js");
transpile("editor.ts", "editor.js");

// Minimal compile-time-only companions for `editor.ts` (never a physics stub
// for the modules under test): the composer only calls serialize()/generation.
fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ type: "module" }));
fs.writeFileSync(path.join(tmp, "errors.js"), [
  "export class CapabilityError extends Error {",
  "  constructor(capability, detail) { super(`${capability}: ${detail}`); this.name = 'CapabilityError'; this.capability = capability; }",
  "}",
  "export class StaleHandleError extends Error {",
  "  constructor(id, expectedGeneration, actualGeneration, kind) {",
  "    super(`stale ${kind} handle ${id}`);",
  "    this.name = 'StaleHandleError'; this.id = id; this.expectedGeneration = expectedGeneration; this.actualGeneration = actualGeneration;",
  "  }",
  "}",
].join("\n"));
fs.writeFileSync(path.join(tmp, "handles.js"), "export class HandleTable {}\n");
fs.writeFileSync(path.join(tmp, "index.js"), [
  "export async function createPhysics() { throw new Error('selftest never creates a physics session'); }",
].join("\n"));

const mod = (name) => import(pathToFileURL(path.join(tmp, name)).href);
const audio = await mod("audio.js");
const project = await mod("project.js");
const editor = await mod("editor.js");

/* ------------------------------------------------------------- static gates */

ok("headless sources contain no fetch() or absolute dev paths", () => {
  for (const file of ["audio.ts", "project.ts"]) {
    const source = fs.readFileSync(path.join(srcDir, file), "utf8");
    assert.ok(!/\bfetch\s*\(/.test(source), `${file} must not fetch()`);
    assert.ok(!/[A-Za-z]:\\/.test(source), `${file} must not contain an absolute dev path`);
  }
});

/* The M31.2 additive composition block is now COMMITTED in HEAD (c06e9e7), so
 * this selftest must not assume it is an uncommitted working-copy append. The
 * old logic sliced the current file at `HEAD.length`; with head == current the
 * "appended" suffix was empty and line 107 failed spuriously. Instead, split
 * BOTH HEAD and the working copy at the stable additive marker, require the
 * PRE-ADDITIVE base to be byte-for-byte verbatim, and require the current
 * additive suffix to be an append-only extension of the committed additive
 * block. All original invariants are preserved and the append-only relation is
 * now checked against the committed block rather than an empty string. */
const ADDITIVE_MARKER = "/* ---- Additive M31.2";
const originalEditor = execFileSync(
  "git", ["-C", repoRoot, "show", "HEAD:packages/physx-web/src/editor.ts"],
  { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
);
const currentEditor = fs.readFileSync(path.join(srcDir, "editor.ts"), "utf8");
const nl = (s) => s.replace(/\r\n/g, "\n");

function splitAtAdditiveMarker(text, label) {
  const first = text.indexOf(ADDITIVE_MARKER);
  assert.ok(first >= 0, `${label} must contain the additive marker`);
  assert.equal(text.indexOf(ADDITIVE_MARKER, first + 1), -1,
    `${label} must contain the additive marker exactly once`);
  return { base: text.slice(0, first), additive: text.slice(first) };
}
const head = splitAtAdditiveMarker(nl(originalEditor), "HEAD editor.ts");
const current = splitAtAdditiveMarker(nl(currentEditor), "working-copy editor.ts");
const committedAdditive = head.additive;

ok("editor.ts pre-additive bytes are verbatim; additive block is append-only", () => {
  assert.ok(committedAdditive.length > 0, "HEAD must already contain the committed additive block");
  assert.equal(current.base, head.base, "pre-additive editor.ts bytes drifted from HEAD");
  assert.ok(current.additive.startsWith(committedAdditive),
    "working-copy additive block must be an append-only extension of the committed additive block");
  assert.ok(!/\bimport\s/.test(current.additive), "additive block must not add imports");
});

ok("all pre-existing editor export lines are unchanged and ordered", () => {
  const exportLines = (text) => text.split("\n").filter((line) => /^export\s/.test(line));
  const before = exportLines(head.base);
  const after = exportLines(current.base);
  assert.ok(before.length > 0, "HEAD must contain exports");
  assert.equal(before.length, after.length, "pre-additive export count changed");
  before.forEach((line, i) => assert.equal(after[i], line, `pre-additive export line ${i} changed`));
});

const addedExports = [
  "EntityAudioMetadata", "EntityNavMetadata", "EntityVisualMetadata", "EntityMetadata",
  "ComposedEntity", "EntityComposerStatus", "EntityComposer", "createEntityComposer",
];
ok("new additive editor exports exist at runtime", () => {
  for (const name of addedExports) {
    assert.ok(new RegExp(`export (interface|type|class|const|function) ${name}\\b`).test(current.additive), `${name} declaration missing`);
    if (name === "createEntityComposer") assert.equal(typeof editor[name], "function", `${name} must be a runtime export`);
  }
});

/* ------------------------------------------------------------------- audio */

function makeParam(initial = 0) {
  return {
    value: initial,
    writes: [],
    setValueAtTime(value, time) { this.value = value; this.writes.push([value, time]); },
  };
}
class FakeNode {
  constructor() { this.connections = []; this.disconnected = false; }
  connect(destination) { this.connections.push(destination); return destination; }
  disconnect() { this.disconnected = true; this.connections.length = 0; }
}
class FakeGain extends FakeNode { constructor() { super(); this.gain = makeParam(1); } }
class FakePanner extends FakeNode {
  constructor() {
    super();
    this.positionX = makeParam(0); this.positionY = makeParam(0); this.positionZ = makeParam(0);
  }
}
class FakeBufferSource extends FakeNode {
  constructor() {
    super();
    this.playbackRate = makeParam(1);
    this.startCalls = []; this.stopCalls = []; this.onended = null;
  }
  start(when) { this.startCalls.push(when); }
  stop(when) { this.stopCalls.push(when); if (this.onended) this.onended(); }
}
function makeContext(legacyListener = false) {
  const ctx = {
    state: "running", currentTime: 0, sampleRate: 48000,
    destination: new FakeNode(), gains: [], panners: [], sources: [],
    createGain() { const node = new FakeGain(); this.gains.push(node); return node; },
    createPanner() { const node = new FakePanner(); this.panners.push(node); return node; },
    createBufferSource() { const node = new FakeBufferSource(); this.sources.push(node); return node; },
    async resume() { this.state = "running"; },
    async suspend() { this.state = "suspended"; },
    async close() { this.state = "closed"; },
  };
  if (legacyListener) {
    ctx.listener = {
      calls: [],
      setPosition(x, y, z) { this.calls.push(["position", x, y, z]); },
      setOrientation(fx, fy, fz, ux, uy, uz) { this.calls.push(["orientation", fx, fy, fz, ux, uy, uz]); },
    };
  } else {
    ctx.listener = {
      positionX: makeParam(), positionY: makeParam(), positionZ: makeParam(),
      forwardX: makeParam(), forwardY: makeParam(), forwardZ: makeParam(),
      upX: makeParam(), upY: makeParam(), upZ: makeParam(),
    };
  }
  return ctx;
}
const buffer = { duration: 1, numberOfChannels: 1, sampleRate: 48000 };

await okAsync("audio fails closed when no AudioContext is injectable or global", async () => {
  const saved = { AudioContext: globalThis.AudioContext, webkitAudioContext: globalThis.webkitAudioContext };
  try {
    delete globalThis.AudioContext;
    delete globalThis.webkitAudioContext;
    const error = await expectReject(audio.createSpatialAudio(), audio.AudioCapabilityError, "AUDIO_CAPABILITY");
    assert.equal(error.capability, "AudioContext");
  } finally {
    if (saved.AudioContext !== undefined) globalThis.AudioContext = saved.AudioContext;
    if (saved.webkitAudioContext !== undefined) globalThis.webkitAudioContext = saved.webkitAudioContext;
  }
});

const ctx = makeContext();
const spatial = await audio.createSpatialAudio(
  { masterVolume: 0.8, sounds: { bell: buffer }, listenerPosition: [1, 2, 3] },
  { createAudioContext: async () => ctx },
);

ok("audio graph routes master -> source gain -> panner and applies listener state", () => {
  const master = ctx.gains[0];
  assert.equal(master.gain.value, 0.8);
  assert.ok(master.connections.includes(ctx.destination));
  assert.deepEqual(spatial.getStatus().listenerPosition, [1, 2, 3]);
  assert.equal(ctx.listener.positionX.value, 1);
  assert.equal(ctx.listener.positionY.value, 2);
  assert.equal(ctx.listener.positionZ.value, 3);
  assert.equal(spatial.getStatus().sourceCount, 0);
  assert.equal(spatial.getStatus().soundCount, 1);
});

const handle = spatial.addSource({ id: "bell-source", soundId: "bell", position: [4, 5, 6], volume: 0.5, loop: true });
ok("source lifecycle owns opaque generation-checked handles", () => {
  assert.deepEqual({ ...handle }, { id: 1, generation: 1, kind: "spatial-source" });
  const panner = ctx.panners[0];
  const gain = ctx.gains[1];
  assert.equal(panner.positionX.value, 4);
  assert.equal(panner.positionY.value, 5);
  assert.equal(panner.positionZ.value, 6);
  assert.equal(gain.gain.value, 0.5);
  assert.equal(panner.panningModel, "HRTF");
  assert.ok(panner.connections.includes(gain), "panner must feed its source gain");
  assert.ok(gain.connections.includes(ctx.gains[0]), "source gain must feed master");
  spatial.setSourcePosition(handle, [7, 8, 9]);
  spatial.setSourceVolume(handle, 0.25);
  assert.equal(panner.positionZ.value, 9);
  assert.equal(gain.gain.value, 0.25);
  spatial.setListenerOrientation([0, 0, -1], [0, 1, 0]);
  assert.equal(ctx.listener.forwardZ.value, -1);
  assert.equal(ctx.listener.upY.value, 1);
  spatial.setMasterVolume(0.6);
  assert.equal(ctx.gains[0].gain.value, 0.6);
});

ok("event mapping and voice lifecycle are fully observable", () => {
  spatial.mapEvent("impact", "bell");
  assert.equal(spatial.getStatus().eventMappingCount, 1);
  const voice = spatial.emitEvent("impact");
  assert.equal(voice, 1);
  assert.equal(spatial.getStatus().activeVoices, 1);
  const node = ctx.sources[0];
  assert.equal(node.buffer, buffer);
  assert.equal(node.loop, true);
  assert.ok(node.connect.length === 1 && node.connections.includes(ctx.panners[0]));
  assert.equal(node.startCalls[0], 0);
  assert.equal(spatial.emitEvent("unmapped"), null);
  assert.equal(spatial.getStatus().droppedEvents, 1);
  node.onended();
  assert.equal(spatial.getStatus().activeVoices, 0);
  const voice2 = spatial.play(handle);
  assert.equal(voice2, 2);
  assert.equal(spatial.stop(voice2), true);
  assert.equal(spatial.stop(voice2), false);
  assert.equal(ctx.sources[1].stopCalls.length, 1);
  spatial.mapEvent("impact", null);
  assert.equal(spatial.getStatus().eventMappingCount, 0);
});

await okAsync("audio validation, stale handles and closed state fail loudly", async () => {
  assert.throws(() => spatial.setMasterVolume(-1), RangeError);
  assert.throws(() => spatial.setSourcePosition(handle, [1, 2]), TypeError);
  assert.throws(() => spatial.registerSound("bad", {}), audio.AudioCapabilityError);
  assert.equal(spatial.removeSource(handle), true);
  assert.equal(spatial.removeSource(handle), false);
  assert.throws(() => spatial.setSourcePosition(handle, [1, 2, 3]), audio.AudioStateError);
  await spatial.suspend();
  assert.equal(spatial.getStatus().state, "suspended");
  await spatial.resume();
  assert.equal(spatial.getStatus().state, "running");
  await spatial.close();
  await spatial.close();
  assert.equal(spatial.getStatus().state, "closed");
  assert.throws(() => spatial.play(handle), audio.AudioStateError);
  const closedCtx = makeContext();
  await closedCtx.close();
  await expectReject(audio.createSpatialAudio({}, { createAudioContext: () => closedCtx }), audio.AudioStateError, "AUDIO_STATE");
});

await okAsync("legacy listener setters are supported when AudioParams are absent", async () => {
  const legacyCtx = makeContext(true);
  await audio.createSpatialAudio({
    listenerPosition: [1, 2, 3],
    listenerOrientation: { forward: [0, 0, -1], up: [0, 1, 0] },
  }, { createAudioContext: () => legacyCtx });
  assert.deepEqual(legacyCtx.listener.calls[0], ["position", 1, 2, 3]);
  assert.deepEqual(legacyCtx.listener.calls[1], ["orientation", 0, 0, -1, 0, 1, 0]);
});

/* ----------------------------------------------------------------- project */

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
    async *entries() {
      for (const [name, data] of [...files]) yield [name, { getFile: async () => file(data) }];
    },
  };
  return { files, platform: { navigator: { storage: { getDirectory: async () => directory } } } };
}

function makeIdbPlatform() {
  const records = new Map();
  const stores = new Set(["projects"]);
  const request = (result) => {
    const req = { result, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
    return req;
  };
  const store = {
    put(value) { records.set(value.name, value); return request(undefined); },
    get(key) { return request(records.get(key) ?? null); },
    delete(key) { records.delete(key); return request(undefined); },
    getAll() { return request([...records.values()]); },
  };
  const db = {
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore(name) { stores.add(name); return store; },
    transaction() { return { objectStore() { return store; } }; },
    close() {},
  };
  const factory = {
    open() {
      const req = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
  };
  return { records, platform: { indexedDB: factory } };
}

const digest = (bytes) => sha256Hex(bytes);
const opfs = makeOpfsPlatform();
const idb = makeIdbPlatform();
const both = { crypto: undefined, navigator: opfs.platform.navigator, indexedDB: idb.platform.indexedDB };
const store = await project.createProjectStore({ digest, platform: both });

await okAsync("project prefers OPFS and reports explicit capability status", async () => {
  const status = store.getStatus();
  assert.equal(status.backend, "opfs");
  assert.equal(status.opfsAvailable, true);
  assert.equal(status.indexeddbAvailable, true);
  assert.equal(status.digestAvailable, true);
  assert.equal(status.lastFailure, null);
});

await okAsync("project save/load is digest-stable for logically equal payloads", async () => {
  const first = await store.save("scene.one", { b: 2, a: [1, null] });
  const second = await store.save("scene.one", { a: [1, null], b: 2 });
  assert.equal(first.version, 1);
  assert.equal(first.backend, "opfs");
  assert.equal(first.digest, second.digest);
  assert.match(first.digest, /^[0-9a-f]{64}$/);
  const loaded = await store.load("scene.one");
  assert.deepEqual(loaded.json(), { a: [1, null], b: 2 });
  assert.equal(loaded.text(), '{"a":[1,null],"b":2}');
  assert.equal(loaded.digest, first.digest);
  assert.equal(loaded.bytesView.byteLength, loaded.text().length);
  await store.save("scene.text", "hello");
  assert.equal((await store.load("scene.text")).text(), "hello");
});

await okAsync("project rejects version, name and integrity violations", async () => {
  await expectReject(store.load("scene.one", { version: 2 }), project.ProjectVersionError, "PROJECT_VERSION");
  await expectReject(store.save("scene.one", {}, { version: 0 }), project.ProjectVersionError, "PROJECT_VERSION");
  await expectReject(store.save("../escape", {}), project.ProjectError, "PROJECT_NAME");
  await expectReject(store.save("bad/name", {}), project.ProjectError, "PROJECT_NAME");
  const key = "scene.one.project.json";
  const envelope = JSON.parse(new TextDecoder().decode(opfs.files.get(key)));
  envelope.data = Buffer.from("tampered").toString("base64");
  opfs.files.set(key, new TextEncoder().encode(JSON.stringify(envelope)));
  await expectReject(store.load("scene.one"), project.ProjectIntegrityError, "PROJECT_INTEGRITY");
});

await okAsync("project explicit backends never silently downgrade", async () => {
  await expectReject(
    project.createProjectStore({ digest, backend: "indexeddb", platform: { navigator: opfs.platform.navigator } }),
    project.ProjectCapabilityError, "PROJECT_CAPABILITY",
  );
  await expectReject(
    project.createProjectStore({ digest, backend: "opfs", platform: { indexedDB: idb.platform.indexedDB } }),
    project.ProjectCapabilityError, "PROJECT_CAPABILITY",
  );
  await expectReject(
    project.createProjectStore({ digest, platform: {} }),
    project.ProjectCapabilityError, "PROJECT_CAPABILITY",
  );
  await expectReject(
    project.createProjectStore({ platform: both }),
    project.ProjectCapabilityError, "PROJECT_CAPABILITY",
  );
});

await okAsync("IndexedDB fallback performs save/list/load/delete", async () => {
  const fallback = await project.createProjectStore({ digest, platform: { indexedDB: idb.platform.indexedDB } });
  assert.equal(fallback.getStatus().backend, "indexeddb");
  assert.equal(fallback.getStatus().opfsAvailable, false);
  const saved = await fallback.save("fallback.scene", { n: 7 });
  assert.equal(saved.backend, "indexeddb");
  assert.equal((await fallback.load("fallback.scene")).json().n, 7);
  assert.deepEqual((await fallback.list()).map((entry) => entry.name), ["fallback.scene"]);
  assert.equal(await fallback.delete("missing"), false);
  assert.equal(await fallback.delete("fallback.scene"), true);
  await expectReject(fallback.load("fallback.scene"), project.ProjectNotFoundError, "PROJECT_NOT_FOUND");
});

await okAsync("injected Web Crypto subtle.digest works without an injected digest function", async () => {
  const cryptoLike = {
    subtle: {
      async digest(algorithm, data) {
        assert.equal(algorithm, "SHA-256");
        return sha256Hex(new Uint8Array(data)).match(/../g).map((h) => parseInt(h, 16));
      },
    },
  };
  const cryptoStore = await project.createProjectStore({
    platform: { navigator: makeOpfsPlatform().platform.navigator, crypto: cryptoLike },
  });
  const raw = await cryptoStore.save("crypto.scene", "abc");
  assert.equal(raw.digest, sha256Hex(new TextEncoder().encode("abc")));
  assert.equal((await cryptoStore.load("crypto.scene")).text(), "abc");
});

/* ------------------------------------------------------------------ editor */

const bodyHandle = (id, generation = 1, kind = "body") => ({ id, generation, kind });
const adapter = {
  generation: 4,
  serialize() {
    return {
      format: "physx-web-editor", version: 1, createdAt: "2026-01-01T00:00:00.000Z",
      scene: {
        generation: 4,
        bodies: [
          { handle: bodyHandle(1), desc: { position: [1, 2, 3], rotation: [0, 0, 0, 1] }, shape: "sphere" },
          { handle: bodyHandle(2), desc: {}, shape: "box" },
        ],
      },
      timeline: { frame: 0, checkpointFrames: [] },
    };
  },
};
const composer = editor.createEntityComposer(adapter);

ok("entity composer annotates authoritative registry bodies only", () => {
  const set = composer.setMetadata(adapter.serialize().scene.bodies[0].handle, {
    audio: { soundId: "bell", event: "impact" }, visual: { visible: true, tint: [1, 0, 0] },
  });
  assert.equal(set.generation, 1);
  assert.deepEqual(set.position, [1, 2, 3]);
  assert.deepEqual(set.rotation, [0, 0, 0, 1]);
  assert.deepEqual(composer.getMetadata(bodyHandle(1)).audio, { soundId: "bell", event: "impact" });
  const patched = composer.updateMetadata(bodyHandle(1), { nav: { walkable: true }, audio: { volume: 0.5 } });
  assert.deepEqual(patched.metadata.audio, { soundId: "bell", event: "impact", volume: 0.5 });
  assert.deepEqual(patched.metadata.nav, { walkable: true });
  assert.equal(composer.list().length, 2);
  assert.equal(composer.getStatus().authoritative, "editor-registry");
  assert.equal(composer.getStatus().generation, 4);
  assert.equal(composer.getStatus().annotatedCount, 1);
  assert.equal(composer.clearMetadata(bodyHandle(1)), true);
  assert.equal(composer.clearMetadata(bodyHandle(1)), false);
});

ok("entity composer rejects stale/mismatched handles and invalid adapters", () => {
  assert.throws(() => composer.get(bodyHandle(1, 2)), (error) => error.name === "StaleHandleError");
  assert.throws(() => composer.get(bodyHandle(1, 1, "checkpoint")), (error) => error.name === "StaleHandleError");
  assert.throws(() => composer.get(bodyHandle(99)), (error) => error.name === "StaleHandleError");
  assert.throws(() => editor.createEntityComposer({}), TypeError);
});

console.log(`SELFTEST PASS (${checks} checks)`);
