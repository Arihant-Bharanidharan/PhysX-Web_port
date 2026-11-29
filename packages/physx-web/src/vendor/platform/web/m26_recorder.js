// M26 — Full physics recorder / replay engine.
//
// This module extends the M24 checkpoint codec and the M25 canonical hashing /
// divergence facilities already present in webgpu_backend.js. It never implements
// physics of its own: every recorded frame is produced by the real WebGPU scene
// (`scene.simulate`) and every reconstruction uses the real scene lifecycle.
//
// Recording surface:
//   const recorder = scene.createRecorder({...});
//   await recorder.start();
//   await scene.simulate(1/60, inputs);   // intercepted, recorded in order
//   await recorder.stop();
//   const bytes = await recorder.export();
//
// Replay surface:
//   const replay = await scene.loadRecording(bytes);  (also backend.loadRecording)
//   await replay.seek(240); await replay.stepForward(); await replay.stepBackward();
//   await replay.play(); await replay.pause();
//   const branch = await replay.branchFrom(120);
//
// Container: versioned binary header + section directory + CRC32 over the whole
// payload. M24 checkpoint blobs are embedded verbatim (the M24 codec is reused,
// not duplicated). All encodings are bounded and bounds-checked.

const M26_MAGIC = 0x5236324d; // "M26R"
const M26_FORMAT_VERSION = 1;
const M26_ENGINE_VERSION = 0x00020006; // 2.6
const M26_BACKEND_IDENTIFIER = 0x50574755; // "PGWU" — same family as M24 backend id
const M26_HEADER_BYTES = 256;
const M26_MAX_SECTIONS = 8;

const M26_SECTION = Object.freeze({
  INITIAL_SCENE: 0,
  INITIAL_CHECKPOINT: 1,
  INPUT_EVENTS: 2,
  CHECKPOINT_INDEX: 3,
  CHECKPOINT_PAYLOADS: 4,
  STATE_HASHES: 5,
  DIAGNOSTICS: 6,
});
const M26_MODE = Object.freeze({ DETERMINISTIC: 0, STATE_PLAYBACK: 1 });

function m26Assert(condition, message) {
  if (!condition) throw new Error(message);
}

function m26StableStringify(value) {
  if (value === null || typeof value !== "object") {
    const s = JSON.stringify(value);
    return s === undefined ? "null" : s;
  }
  if (Array.isArray(value)) return "[" + value.map(m26StableStringify).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + m26StableStringify(value[k])).join(",") + "}";
}

const M26_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function m26Crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = M26_CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function m26Fnv1a(str) {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ (str.charCodeAt(i) & 0xff), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// Bounded little-endian writer (mirrors M24 m24Writer semantics).
function m26Writer(byteLength) {
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const w = {
    buffer, view, bytes, offset: 0, length: byteLength,
    u32(v) { if (w.offset + 4 > byteLength) throw new RangeError("M26 writer: u32 overflow"); view.setUint32(w.offset, v >>> 0, true); w.offset += 4; return w; },
    f64(v) { if (w.offset + 8 > byteLength) throw new RangeError("M26 writer: f64 overflow"); view.setFloat64(w.offset, v, true); w.offset += 8; return w; },
    raw(src) { if (w.offset + src.byteLength > byteLength) throw new RangeError("M26 writer: raw overflow"); bytes.set(src instanceof Uint8Array ? src : new Uint8Array(src), w.offset); w.offset += src.byteLength; return w; },
    zeros(n) { if (w.offset + n > byteLength) throw new RangeError("M26 writer: zeros overflow"); w.offset += n; return w; },
    seek(to) { if (to < 0 || to > byteLength) throw new RangeError("M26 writer: seek outside buffer"); w.offset = to; return w; },
    done() { return buffer; },
  };
  return w;
}
function m26Reader(buffer, label = "recording") {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let offset = 0;
  const need = (n) => {
    if (!Number.isInteger(offset) || offset < 0 || offset + n > buffer.byteLength) {
      throw new RangeError(`${label}: truncated read of ${n} byte(s) at ${offset} (buffer ${buffer.byteLength} B)`);
    }
  };
  return {
    get offset() { return offset; }, get length() { return buffer.byteLength; },
    seek(to) { if (!Number.isInteger(to) || to < 0 || to > buffer.byteLength) throw new RangeError(`${label}: seek outside buffer`); offset = to; return this; },
    u32() { need(4); const v = view.getUint32(offset, true); offset += 4; return v; },
    f64() { need(8); const v = view.getFloat64(offset, true); offset += 8; return v; },
    raw(n) { need(n); const v = bytes.slice(offset, offset + n); offset += n; return v; },
    sub(n) { need(n); const v = bytes.subarray(offset, offset + n); offset += n; return v; },
  };
}

// UTF-8 JSON record-list encoding: [u32 count][ per record: u32 len ][ utf8 bytes ].
const M26_TEXT = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
const M26_DECODE = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
function m26EncodeRecords(records) {
  const parts = records.map((r) => M26_TEXT.encode(m26StableStringify(r)));
  let total = 4;
  for (const p of parts) total += 4 + p.byteLength;
  const w = m26Writer(total);
  w.u32(parts.length);
  for (const p of parts) { w.u32(p.byteLength); w.raw(p); }
  return w.done();
}
function m26DecodeRecords(buffer, label) {
  const r = m26Reader(buffer, label);
  const count = r.u32();
  if (count > 20_000_000) throw new RangeError(`${label}: record count ${count} exceeds bounded limit`);
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const len = r.u32();
    if (len > 64 * 1024 * 1024) throw new RangeError(`${label}: record ${i} length ${len} exceeds bounded limit`);
    const text = M26_DECODE.decode(r.raw(len));
    try { out[i] = JSON.parse(text); } catch (e) { throw new RangeError(`${label}: record ${i} is not valid JSON: ${e.message}`); }
  }
  return out;
}

function m26BuildHeader(fields, sections) {
  const w = m26Writer(M26_HEADER_BYTES);
  w.u32(M26_MAGIC);
  w.u32(M26_FORMAT_VERSION);
  w.u32(M26_ENGINE_VERSION);
  w.u32(M26_BACKEND_IDENTIFIER);
  w.u32(fields.configHash);
  w.u32(fields.profileHash);
  w.u32(fields.mode);
  w.u32(fields.checkpointInterval);
  w.u32(fields.hashInterval);
  w.u32(fields.initialFrame);
  w.u32(fields.finalFrame);
  w.f64(fields.timestep);
  w.u32(fields.sectionCount);
  w.u32(fields.payloadSize);
  w.u32(fields.integrityCrc);
  // Header integrity: bytes 64..67 carry a CRC32 over the ENTIRE 256-byte
  // header with this slot zeroed. This authenticates the metadata fields that
  // the payload CRC does not cover (profileHash, initialFrame, finalFrame,
  // timestep, hashInterval, checkpointInterval, section directory, ...).
  w.u32(0); // headerCrc placeholder at offset 64
  w.zeros(28); // reserved (offset 68..95)
  for (let i = 0; i < M26_MAX_SECTIONS; i++) {
    const s = sections[i];
    w.u32(s && s.offset > 0 ? s.offset : 0);
    w.u32(s && s.offset > 0 ? s.size : 0);
  }
  w.zeros(96); // reserved to 256
  const buffer = w.done();
  const headerBytes = new Uint8Array(buffer);
  const headerCrc = m26Crc32(headerBytes); // placeholder at 64..67 is still 0
  new DataView(buffer).setUint32(64, headerCrc, true);
  return buffer;
}

function m26ParseRecording(bytes, label = "recording") {
  m26Assert(bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes), `${label}: expected ArrayBuffer or typed-array view`);
  const buffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (buffer.byteLength < M26_HEADER_BYTES) throw new RangeError(`${label}: ${buffer.byteLength} B < ${M26_HEADER_BYTES} B header`);
  const r = m26Reader(buffer, label);
  const magic = r.u32();
  if (magic !== M26_MAGIC) throw new RangeError(`${label}: bad magic 0x${magic.toString(16)}`);
  const formatVersion = r.u32();
  if (formatVersion !== M26_FORMAT_VERSION) throw new RangeError(`${label}: unsupported formatVersion ${formatVersion} (supported ${M26_FORMAT_VERSION})`);
  const engineVersion = r.u32();
  const backendIdentifier = r.u32();
  if (backendIdentifier !== M26_BACKEND_IDENTIFIER) throw new RangeError(`${label}: backendIdentifier 0x${backendIdentifier.toString(16)} is not a PhysX-Web GPU backend`);
  const configHash = r.u32();
  const profileHash = r.u32();
  const mode = r.u32();
  const checkpointInterval = r.u32();
  const hashInterval = r.u32();
  const initialFrame = r.u32();
  const finalFrame = r.u32();
  const timestep = r.f64();
  const sectionCount = r.u32();
  const payloadSize = r.u32();
  const integrityCrc = r.u32();
  if (mode !== M26_MODE.DETERMINISTIC && mode !== M26_MODE.STATE_PLAYBACK) throw new RangeError(`${label}: invalid playback mode ${mode}`);
  if (checkpointInterval < 1 || hashInterval < 1) throw new RangeError(`${label}: invalid intervals ${checkpointInterval}/${hashInterval}`);
  if (finalFrame < initialFrame) throw new RangeError(`${label}: finalFrame < initialFrame`);
  if (!Number.isFinite(timestep) || timestep <= 0) throw new RangeError(`${label}: invalid timestep ${timestep}`);
  if (sectionCount < 1 || sectionCount > M26_MAX_SECTIONS) throw new RangeError(`${label}: sectionCount ${sectionCount} outside 1..${M26_MAX_SECTIONS}`);
  if (payloadSize !== buffer.byteLength - M26_HEADER_BYTES) throw new RangeError(`${label}: payloadSize ${payloadSize} does not match buffer length`);
  r.seek(64); r.raw(32);
  const sections = [];
  let seen = 0;
  for (let i = 0; i < M26_MAX_SECTIONS; i++) {
    const offset = r.u32(), size = r.u32();
    if (offset === 0 && size === 0) { sections.push(null); continue; }
    if (offset < M26_HEADER_BYTES) throw new RangeError(`${label}: section ${i} offset inside header`);
    if (size > buffer.byteLength - offset) throw new RangeError(`${label}: section ${i} exceeds buffer`);
    sections.push({ offset, size });
    seen++;
  }
  if (seen !== sectionCount) throw new RangeError(`${label}: section directory count mismatch (${seen} vs ${sectionCount})`);
  const payload = new Uint8Array(buffer, M26_HEADER_BYTES, payloadSize);
  const crc = m26Crc32(payload);
  if (crc !== integrityCrc) throw new RangeError(`${label}: integrity CRC mismatch (computed 0x${crc.toString(16)}, stored 0x${integrityCrc.toString(16)}) — corrupt or truncated recording`);
  // Authenticate header metadata not covered by the payload CRC. Performed
  // last so the specific structural checks above still report their precise
  // reason (bad magic, bad version, invalid intervals, etc.).
  const headerBytes = new Uint8Array(buffer.slice(0, M26_HEADER_BYTES));
  const headerCrcStored = new DataView(headerBytes.buffer).getUint32(64, true);
  headerBytes.fill(0, 64, 68);
  const headerCrc = m26Crc32(headerBytes);
  if (headerCrc !== headerCrcStored) {
    throw new RangeError(`${label}: header CRC mismatch (computed 0x${headerCrc.toString(16)}, stored 0x${headerCrcStored.toString(16)}) — corrupt header metadata`);
  }
  const sectionBuffer = (id) => {
    const s = sections[id];
    if (!s) throw new RangeError(`${label}: missing section ${id}`);
    return buffer.slice(s.offset, s.offset + s.size);
  };
  return {
    buffer, formatVersion, engineVersion, backendIdentifier, configHash, profileHash,
    mode, checkpointInterval, hashInterval, initialFrame, finalFrame, timestep,
    sectionCount, payloadSize, integrityCrc, sections, sectionBuffer, payload,
  };
}

// ---------------------------------------------------------------------------
// Recorder — observes a live scene through the documented public API.
// ---------------------------------------------------------------------------
const LIFECYCLE_METHODS = [
  "createBody", "destroyBody", "sleepBody", "wakeBody", "setKinematic",
  "createJoint", "destroyJoint", "spawnParticles", "despawnParticles",
  "addDeformable", "removeDeformable", "setPlanes", "attachQueryShape", "removeQueryShape",
];

export function m26CreateRecorder(scene, backend, incoming = {}) {
  m26Assert(scene && scene.__m24Scene === true, "M26 createRecorder requires a live physics scene");
  m26Assert(backend && typeof backend.createPhysicsScene === "function", "M26 createRecorder requires its owning backend");
  const checkpointInterval = Number.isInteger(incoming.checkpointInterval) && incoming.checkpointInterval >= 1
    ? incoming.checkpointInterval : 60;
  const hashInterval = Number.isInteger(incoming.hashInterval) && incoming.hashInterval >= 1
    ? incoming.hashInterval : 1;
  const mode = incoming.mode === "state" || incoming.mode === "state-playback"
    ? M26_MODE.STATE_PLAYBACK : M26_MODE.DETERMINISTIC;
  const memoryBudgetBytes = Number.isInteger(incoming.memoryBudgetBytes) && incoming.memoryBudgetBytes > 0
    ? incoming.memoryBudgetBytes : 256 * 1024 * 1024;
  const maxFrames = Number.isInteger(incoming.maxFrames) && incoming.maxFrames > 0
    ? incoming.maxFrames : 1_000_000;
  const snapshotInterval = Number.isInteger(incoming.snapshotInterval) && incoming.snapshotInterval >= 1
    ? incoming.snapshotInterval : checkpointInterval;
  const opts = Object.freeze({ checkpointInterval, hashInterval, snapshotInterval, mode, memoryBudgetBytes, maxFrames });

  const cfg = scene.options;
  const profile = scene.getDeterminismProfile();
  const events = [];
  const hashes = [];
  const checkpoints = []; // { frame, bytes: ArrayBuffer }
  const diagnostics = [];
  let initialCheckpoint = null;
  let state = "idle"; // idle | recording | paused | stopped | exported
  let sequence = 0;
  let initialFrame = scene.frame;
  let finalFrame = scene.frame;
  let bytesAccounted = 0;
  const originals = new Map();

  function assertRecording() {
    if (state !== "recording" && state !== "paused") {
      throw new Error(`M26 recorder is ${state}; expected recording or paused`);
    }
    if (scene.dead || !scene.alive) throw new Error("M26 recorder: scene was destroyed or lost");
  }
  function account(bytes) {
    bytesAccounted += bytes;
    if (bytesAccounted > memoryBudgetBytes) {
      throw new RangeError(`M26 memory budget exceeded (${bytesAccounted} > ${memoryBudgetBytes} bytes); no events were dropped`);
    }
  }
  function sanitize(value) {
    if (value === undefined) return null;
    if (value === null || typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.map(sanitize);
    if (typeof value === "object") {
      if ("id" in value && "generation" in value && !Array.isArray(value.id)) {
        return { id: value.id, generation: value.generation };
      }
      const out = {};
      for (const k of Object.keys(value)) out[k] = sanitize(value[k]);
      return out;
    }
    return null;
  }
  function pushEvent(kind, args, result) {
    account(128);
    if (events.length > maxFrames * 8) throw new RangeError("M26 event capacity exceeded");
    // Lifecycle mutations are labelled with the frame they will affect: the
    // upcoming simulate() moves scene.frame from F to F+1, so a mutation issued
    // while scene.frame===F is recorded as frame F+1. This makes event replay
    // identical to the original call order for physics purposes.
    events.push({ frame: scene.frame + 1, sequence: sequence++, kind,
      args: sanitize(args), result: sanitize(result) });
    diagnostics.push({ frame: scene.frame + 1, type: kind, detail: result });
    if (diagnostics.length > maxFrames * 8) throw new RangeError("M26 diagnostics capacity exceeded");
  }
  // Normalize M25 hashState() into M26's stable record shape. All hash strings
  // are produced by the real M25 canonical hashing routine on GPU state.
  function normalizeHash(live) {
    return {
      total: live.totalStateHash, rigid: live.rigidHash,
      constraint: live.constraintHash, scene: live.sceneHash,
      particle: live.particleHash, fem: live.femHash,
    };
  }
  async function captureHashRecord(withSnapshot) {
    const live = normalizeHash(await scene.hashState());
    const record = { frame: scene.frame, time: scene.time, ...live, snapshot: null };
    if (withSnapshot) {
      account(64 * 1024); // bounded upper estimate for one GPU-state snapshot
      record.snapshot = await scene.captureDeterminismSnapshot();
    }
    hashes.push(record);
    return record;
  }

  function installHooks() {
    // simulate: record the ordered input trace and canonical hash for the frame
    // that was just produced. The hash uses M25's authoritative-state routine.
    const originalSimulate = scene.simulate;
    originals.set("simulate", originalSimulate);
    scene.simulate = async (dtOverride, inputs = []) => {
      const result = await originalSimulate(dtOverride, inputs);
      if (state !== "recording") return result;
      const normalized = (inputs || []).map((inp) => ({
        body: inp?.body ? { id: inp.body.id, generation: inp.body.generation } : null,
        // Preserve the op: impulse/angularImpulse => op 0, force/torque => op 1.
        // stepLocked distinguishes these (force is scaled by dt), so collapsing
        // them would silently change physics on replay.
        op: (inp?.impulse !== undefined || inp?.angularImpulse !== undefined) ? 0 : 1,
        impulse: inp?.impulse ?? inp?.force ?? [0, 0, 0],
        angularImpulse: inp?.angularImpulse ?? inp?.torque ?? [0, 0, 0],
      }));
      for (const inp of normalized) {
        account(160);
        events.push({ frame: result.frame, sequence: sequence++, kind: "input",
          args: [inp], result: null });
      }
      finalFrame = Math.max(finalFrame, scene.frame);
      if (scene.frame % hashInterval === 0 || scene.frame % snapshotInterval === 0) {
        account(96);
        await captureHashRecord(scene.frame % snapshotInterval === 0);
      }
      if (scene.frame % checkpointInterval === 0) {
        const cp = await scene.createCheckpoint();
        const bytes = cp.bytes.slice(0);
        account(bytes.byteLength);
        checkpoints.push({ frame: cp.frame, bytes });
        diagnostics.push({ frame: cp.frame, type: "checkpoint", detail: { bytes: bytes.byteLength } });
      }
      return result;
    };
    for (const name of LIFECYCLE_METHODS) {
      const original = scene[name];
      if (typeof original !== "function") continue;
      originals.set(name, original);
      scene[name] = async (...args) => {
        const result = await original.apply(scene, args);
        if (state === "recording") pushEvent(name, args, result);
        return result;
      };
    }
  }
  function removeHooks() {
    for (const [name, original] of originals) scene[name] = original;
    originals.clear();
  }

  const recorder = {
    __m26Recorder: true,
    get state() { return state; },
    get options() { return opts; },
    get frame() { return scene.frame; },
    get eventCount() { return events.length; },
    get checkpointCount() { return checkpoints.length; },
    get hashCount() { return hashes.length; },
    get bytesAccounted() { return bytesAccounted; },

    async start() {
      if (state !== "idle") throw new Error(`M26 recorder cannot start from state ${state}`);
      if (scene.dead || !scene.alive) throw new Error("M26 recorder: scene was destroyed or lost");
      // A deterministic recording requires a compatible strict profile.
      if (mode === M26_MODE.DETERMINISTIC && profile.mode !== "deterministic") {
        throw new RangeError("M26 deterministic recording requires physicsMode:'deterministic'; refusing to fake bitwise replay on a FAST scene");
      }
      initialFrame = scene.frame;
      finalFrame = scene.frame;
      const cp = await scene.createCheckpoint();
      initialCheckpoint = cp.bytes.slice(0);
      account(initialCheckpoint.byteLength);
      account(96);
      await captureHashRecord(true); // frame-0 hash + snapshot for divergence reports
      installHooks();
      state = "recording";
      return { started: true, frame: initialFrame, profile: profile.mode, mode };
    },

    pause() {
      if (state !== "recording") throw new Error(`M26 recorder cannot pause from state ${state}`);
      state = "paused";
      return { state };
    },
    resume() {
      if (state !== "paused") throw new Error(`M26 recorder cannot resume from state ${state}`);
      state = "recording";
      return { state };
    },

    async stop() {
      if (state !== "recording" && state !== "paused") throw new Error(`M26 recorder cannot stop from state ${state}`);
      state = "stopped";
      removeHooks();
      finalFrame = scene.frame;
      return { stopped: true, initialFrame, finalFrame, events: events.length,
        checkpoints: checkpoints.length, hashes: hashes.length, bytes: bytesAccounted };
    },

    async export() {
      if (state !== "stopped") throw new Error(`M26 recorder cannot export from state ${state}`);
      const initialScene = {
        config: cfg,
        profile,
        device: scene.deviceInfo ? { ...scene.deviceInfo } : null,
        engine: "physx-web",
        configHash: scene.configHash,
        timestep: scene.timestep,
        options: opts,
      };
      const initialSceneBytes = M26_TEXT.encode(m26StableStringify(initialScene));
      const inputEventsBytes = m26EncodeRecords(events);
      // checkpoint index: [u32 count][ per: u32 frame, u32 byteLength ]
      // Storing each blob's exact byte length avoids re-parsing the M24 header
      // at load time and keeps checkpoint payload slicing fully bounded.
      const idxW = m26Writer(4 + checkpoints.length * 8);
      idxW.u32(checkpoints.length);
      checkpoints.forEach((cp) => { idxW.u32(cp.frame); idxW.u32(cp.bytes.byteLength); });
      const checkpointIndexBytes = idxW.done();
      const payloadSize = checkpoints.reduce((s, c) => s + c.bytes.byteLength, 0);
      const payloadW = m26Writer(Math.max(4, payloadSize));
      for (const cp of checkpoints) payloadW.raw(new Uint8Array(cp.bytes));
      if (checkpoints.length === 0) payloadW.zeros(4);
      const hashBytes = m26EncodeRecords(hashes);
      const diagBytes = m26EncodeRecords(diagnostics);

      const parts = [
        initialSceneBytes, initialCheckpoint, inputEventsBytes, checkpointIndexBytes,
        payloadW.done(), hashBytes, diagBytes,
      ];
      const sections = [];
      let offset = M26_HEADER_BYTES;
      const all = [];
      parts.forEach((p, i) => {
        const u8 = p instanceof ArrayBuffer ? new Uint8Array(p) : p;
        sections[i] = { offset, size: u8.byteLength };
        all.push(u8);
        offset += u8.byteLength;
      });
      const payloadBytes = offset - M26_HEADER_BYTES;
      const combined = new Uint8Array(payloadBytes);
      let q = 0;
      for (const u8 of all) { combined.set(u8, q); q += u8.byteLength; }
      const integrityCrc = m26Crc32(combined);
      const header = m26BuildHeader({
        configHash: scene.configHash, profileHash: m26Fnv1a(profile.mode),
        mode, checkpointInterval, hashInterval, initialFrame, finalFrame,
        timestep: scene.timestep, sectionCount: parts.length, payloadSize: payloadBytes,
        integrityCrc,
      }, sections);
      const bytes = new Uint8Array(M26_HEADER_BYTES + payloadBytes);
      bytes.set(new Uint8Array(header), 0);
      bytes.set(combined, M26_HEADER_BYTES);
      state = "exported";
      return bytes.buffer;
    },

    // M28: capture kernel lifecycle events as capability-scoped diagnostics.
    // Only identity, version, source digest and lifecycle details are retained —
    // executable WGSL source is NEVER persisted into a recording. The engine's
    // event shape is { type:'m28:kernel', sequence, frame, action, id, version,
    // digest, ...detail }. 'restore' events carry ids[] (not a single id) and
    // are reconstructed from the checkpoint, so they are not recorded here.
    recordKernelEvent(ev) {
      if (!ev || ev.type !== "m28:kernel") return;
      if (scene.dead || !scene.alive) return;
      if ("source" in ev || "code" in ev || "wgsl" in ev) {
        throw new RangeError("M26 recordKernelEvent refuses to persist untrusted shader source");
      }
      if (typeof ev.id !== "string") return;
      const clean = sanitize(ev);
      account(256);
      if (diagnostics.length > maxFrames * 16) {
        throw new RangeError("M26 kernel-event diagnostics capacity exceeded");
      }
      diagnostics.push({ frame: scene.frame, type: "m28:kernel", detail: clean });
    },

    // M30: fluid configuration transitions are captured as diagnostics.
    recordFluidEvent(ev) {
      if (!ev || ev.type !== "m30:fluid") return;
      if (scene.dead || !scene.alive) return;
      if ("source" in ev || "code" in ev || "wgsl" in ev || "payload" in ev) {
        throw new RangeError("M26 recordFluidEvent refuses source/payload-bearing events");
      }
      const clean = sanitize(ev);
      account(256);
      diagnostics.push({ frame: scene.frame, type: "m30:fluid", detail: clean });
    },

    // M29: streaming transitions are captured as capability-scoped diagnostics,
    // with no embedded payload data and no raw handles.
    recordStreamingEvent(ev) {
      if (!ev || ev.type !== "m29:stream") return;
      if (scene.dead || !scene.alive) return;
      if ("source" in ev || "code" in ev || "wgsl" in ev || "payload" in ev) {
        throw new RangeError("M26 recordStreamingEvent refuses source/payload-bearing events");
      }
      const clean = sanitize(ev);
      account(256);
      if (diagnostics.length > maxFrames * 20) {
        throw new RangeError("M26 streaming-event diagnostics capacity exceeded");
      }
      diagnostics.push({ frame: scene.frame, type: "m29:stream", detail: clean });
    },

    getStats() {
      return { state, options: opts, initialFrame, finalFrame, events: events.length,
        checkpoints: checkpoints.length, hashes: hashes.length, bytesAccounted,
        kernelEvents: diagnostics.filter((d) => d.type === "m28:kernel").length,
        streamingEvents: diagnostics.filter((d) => d.type === "m29:stream").length,
        fluidEvents: diagnostics.filter((d) => d.type === "m30:fluid").length,
        memoryBudgetBytes };
    },
  };
  return recorder;
}

// ---------------------------------------------------------------------------
// Replay controller — owns a fresh scene restored from the recording.
// ---------------------------------------------------------------------------
export async function m26LoadRecording(backend, bytes, options = {}) {
  m26Assert(backend && typeof backend.createPhysicsScene === "function", "M26 loadRecording requires a backend");
  const parsed = m26ParseRecording(bytes);
  const initial = JSON.parse(M26_DECODE.decode(parsed.sectionBuffer(M26_SECTION.INITIAL_SCENE)));
  const events = m26DecodeRecords(parsed.sectionBuffer(M26_SECTION.INPUT_EVENTS), "input events");
  const hashes = m26DecodeRecords(parsed.sectionBuffer(M26_SECTION.STATE_HASHES), "state hashes");
  const diagnostics = m26DecodeRecords(parsed.sectionBuffer(M26_SECTION.DIAGNOSTICS), "diagnostics");
  const indexBuf = m26Reader(parsed.sectionBuffer(M26_SECTION.CHECKPOINT_INDEX), "checkpoint index");
  const cpCount = indexBuf.u32();
  if (cpCount > 20_000_000) throw new RangeError("checkpoint index count exceeds bounded limit");
  const payload = new Uint8Array(parsed.sectionBuffer(M26_SECTION.CHECKPOINT_PAYLOADS));
  const checkpointEntries = [];
  let payloadOffset = 0;
  for (let i = 0; i < cpCount; i++) {
    const frame = indexBuf.u32();
    const length = indexBuf.u32();
    if (length < 160 || length > payload.byteLength - payloadOffset) {
      throw new RangeError(`M26 checkpoint ${i} length ${length} is invalid or exceeds the payload section`);
    }
    const bytes = payload.slice(payloadOffset, payloadOffset + length).buffer;
    checkpointEntries.push({ frame, bytes });
    payloadOffset += length;
  }
  if (payloadOffset !== payload.byteLength) {
    // A recording with no checkpoints still carries a 4-byte zero-filled
    // payload section (the writer's bounded minimum). Accept exactly that
    // shape; any other trailing bytes remain a structural violation.
    const trailing = payload.subarray(payloadOffset);
    const benignEmpty = cpCount === 0 && trailing.byteLength === 4 && trailing.every((b) => b === 0);
    if (!benignEmpty) {
      throw new RangeError(`M26 checkpoint payload has ${payload.byteLength - payloadOffset} trailing byte(s)`);
    }
  }
  const initialCheckpointBytes = parsed.sectionBuffer(M26_SECTION.INITIAL_CHECKPOINT);

  if (parsed.configHash !== initial.configHash) {
    throw new RangeError("M26 recording configHash disagrees with its initialScene section");
  }
  const replayOpts = { ...initial.config, ...initial.profile,
    physicsMode: initial.profile.mode, fixedTimeStep: initial.profile.fixedTimeStep,
    seed: initial.profile.seed };

  // Deterministic replay must reject unsupported / incompatible strict configs.
  if (parsed.mode === M26_MODE.DETERMINISTIC && initial.profile.mode !== "deterministic") {
    throw new RangeError("M26 recording declares deterministic mode but has a non-deterministic profile; rejecting strict replay");
  }

  const expectedHashes = new Map(hashes.map((h) => [h.frame, h]));

  // M28: extract kernel lifecycle events from diagnostics. The recording NEVER
  // carries executable WGSL — only identity/version/digest/lifecycle details.
  // Strict replay rejects any event that still contains source-like fields.
  const kernelEvents = diagnostics
    .filter((d) => d && d.type === "m28:kernel" && d.detail && typeof d.detail === "object")
    .map((d) => d.detail)
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  for (const ev of kernelEvents) {
    if ("source" in ev || "code" in ev || "wgsl" in ev) {
      throw new RangeError("M26 replay: recording contains untrusted shader source; refusing to import");
    }
  }
  // Trusted kernel manifests are supplied ONLY by the owner/verifier, never by
  // the recording. They are compiled into a fresh scene before any checkpoint
  // restore so that the M28 checkpoint section can validate identity/digest.
  const trustedKernels = Array.isArray(options.trustedKernels) ? options.trustedKernels : [];
  // M29: streaming transitions are recorded as diagnostics. They are inert
  // metadata on replay: region content always comes from owner-registered
  // providers and is verified by digest, never from the recording.
  const streamingEvents = diagnostics
    .filter((d) => d && d.type === "m29:stream" && d.detail && typeof d.detail === "object")
    .map((d) => d.detail)
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

  async function makeScene() {
    const scene = await backend.createPhysicsScene(replayOpts);
    for (const manifest of trustedKernels) {
      if (!manifest || typeof manifest !== "object") {
        throw new RangeError("M26 replay: trustedKernels entries must be manifests");
      }
      // Re-register with the exact owner-provided source so the engine recomputes
      // the same digest; leave enablement to the checkpoint / recorded events.
      await scene.registerPhysicsKernel({ ...manifest }, { enable: false });
    }
    const handle = { __m24Checkpoint: true, bytes: initialCheckpointBytes.slice(0),
      frame: parsed.initialFrame, time: 0, released: false, owner: scene };
    await scene.restoreCheckpoint(handle);
    return scene;
  }

  let scene = await makeScene();
  let cursor = scene.frame;
  let playing = false;
  let playTimer = null;
  const completed = new Set();
  const failed = [];
  let destroyed = false;
  const profile = initial.profile;

  function assertLive() {
    if (destroyed) throw new Error("M26 replay has been destroyed");
    if (scene.dead || !scene.alive) throw new Error("M26 replay scene was lost or destroyed");
  }
  const eventsByFrame = new Map();
  for (const ev of events) {
    if (!eventsByFrame.has(ev.frame)) eventsByFrame.set(ev.frame, []);
    eventsByFrame.get(ev.frame).push(ev);
  }
  for (const list of eventsByFrame.values()) list.sort((a, b) => a.sequence - b.sequence);
  // M28: kernel lifecycle events are recorded with the frame at which they were
  // emitted. Index them so replay can reproduce param/enable changes at the
  // correct frame instead of collapsing them all into one manual call.
  const kernelEventsByFrame = new Map();
  for (const ev of kernelEvents) {
    if (!Number.isInteger(ev.frame)) continue;
    if (!kernelEventsByFrame.has(ev.frame)) kernelEventsByFrame.set(ev.frame, []);
    kernelEventsByFrame.get(ev.frame).push(ev);
  }
  for (const list of kernelEventsByFrame.values()) list.sort((a, b) => a.sequence - b.sequence);

  function handleFor(h) {
    return h && h.id !== undefined && h.generation !== undefined ? { id: h.id, generation: h.generation } : h;
  }
  async function applyEvent(ev) {
    const args = (ev.args || []).map((a) => {
      if (a && typeof a === "object" && "id" in a && "generation" in a && !Array.isArray(a.id)) return handleFor(a);
      return a;
    });
    const fn = scene[ev.kind];
    if (typeof fn !== "function") throw new Error(`M26 replay: unknown scene mutation '${ev.kind}'`);
    await fn.apply(scene, args);
  }
  // Apply all events that affect `frame` and return the inputs (in recorded
  // order). Lifecycle mutations are applied first; the caller then performs
  // exactly ONE simulate() with the returned inputs, mirroring the original
  // frame. No interpolation: every frame is a real deterministic step.
  async function applyEventsAt(frame) {
    const list = eventsByFrame.get(frame) ?? [];
    const inputs = [];
    for (const ev of list) {
      if (ev.kind === "input") {
        const inp = ev.args?.[0];
        if (!inp) continue;
        const body = handleFor(inp.body);
        inputs.push(inp.op === 1
          ? { body, force: inp.impulse, torque: inp.angularImpulse }
          : { body, impulse: inp.impulse, angularImpulse: inp.angularImpulse });
      } else {
        await applyEvent(ev);
      }
    }
    // Apply kernel lifecycle events belonging to this frame, in recorded order.
    // Strict identity/version/digest and source rejection are enforced by the
    // engine; frame-0 events are covered by the initial checkpoint / an explicit
    // applyRecordedEvents() call.
    const kList = kernelEventsByFrame.get(frame);
    if (kList && kList.length && scene.__m28?.applyRecordedEvents) {
      scene.__m28.applyRecordedEvents(kList);
    }
    return inputs;
  }
  // Advance the replay scene by one frame, applying the events that target the
  // newly produced frame. Returns the new cursor frame.
  async function stepTo(nextFrame) {
    const inputs = await applyEventsAt(nextFrame);
    await scene.simulate(scene.timestep, inputs);
    cursor = scene.frame;
    return cursor;
  }
  function nearestCheckpoint(frame) {
    let best = null;
    for (const cp of checkpointEntries) {
      if (cp.frame <= frame && (!best || cp.frame > best.frame)) best = cp;
    }
    // Never fall back to a *future* checkpoint: doing so would place the scene
    // past the requested frame. reconstruct() handles the no-checkpoint case by
    // rebuilding the initial scene from the INITIAL_CHECKPOINT section.
    return best;
  }
  async function restoreCheckpointEntry(entry) {
    const handle = { __m24Checkpoint: true, bytes: entry.bytes.slice(0),
      frame: entry.frame, time: 0, released: false, owner: scene };
    await scene.restoreCheckpoint(handle);
    cursor = scene.frame;
  }

  // Rebuild state at `frame` using the nearest checkpoint + ordered inputs. No
  // interpolation is used: every intervening frame is a real deterministic
  // simulation step. This is the documented reconstruction for both modes.
  async function reconstruct(frame) {
    assertLive();
    if (!Number.isInteger(frame) || frame < parsed.initialFrame || frame > parsed.finalFrame) {
      throw new RangeError(`M26 frame ${frame} outside recording [${parsed.initialFrame}, ${parsed.finalFrame}]`);
    }
    const cp = nearestCheckpoint(frame);
    if (cp && cp.frame !== cursor) await restoreCheckpointEntry(cp);
    if (!cp && cursor !== parsed.initialFrame) {
      // No checkpoint retained: restore the initial checkpoint via fresh scene.
      const fresh = await makeScene();
      try { scene.destroy(); } catch { /* best effort */ }
      scene = fresh; cursor = scene.frame;
    }
    while (cursor < frame) await stepTo(cursor + 1);
    return frame;
  }

  const replay = {
    __m26Replay: true,
    get frame() { return cursor; },
    get scene() { return scene; },
    get mode() { return parsed.mode === M26_MODE.DETERMINISTIC ? "deterministic" : "state"; },
    get initialFrame() { return parsed.initialFrame; },
    get finalFrame() { return parsed.finalFrame; },
    get eventCount() { return events.length; },
    get checkpointCount() { return checkpointEntries.length; },
    get profile() { return { ...profile }; },
    get container() {
      return { formatVersion: parsed.formatVersion, engineVersion: parsed.engineVersion,
        payloadSize: parsed.payloadSize, integrityCrc: parsed.integrityCrc,
        sectionCount: parsed.sectionCount, configHash: parsed.configHash };
    },

    async seek(frame) {
      assertLive();
      if (playing) await replay.pause();
      await reconstruct(frame);
      return { frame: cursor };
    },
    async stepForward() {
      assertLive();
      if (cursor >= parsed.finalFrame) throw new RangeError("M26 replay is at the final frame");
      await stepTo(cursor + 1);
      completed.add(cursor);
      return { frame: cursor };
    },
    async stepBackward() {
      assertLive();
      if (cursor <= parsed.initialFrame) throw new RangeError("M26 replay is at the initial frame");
      await reconstruct(cursor - 1);
      completed.add(cursor);
      return { frame: cursor };
    },
    async restart() { return replay.seek(parsed.initialFrame); },
    async play(intervalMs = 0) {
      assertLive();
      if (playing) return { playing: true };
      playing = true;
      const tick = async () => {
        if (!playing || destroyed) return;
        try {
          if (cursor >= parsed.finalFrame) { await replay.pause(); return; }
          await replay.stepForward();
        } catch (e) { failed.push(String(e)); await replay.pause(); return; }
        if (playing) playTimer = setTimeout(tick, Math.max(0, intervalMs));
      };
      playTimer = setTimeout(tick, 0);
      return { playing: true };
    },
    async pause() {
      playing = false;
      if (playTimer) { clearTimeout(playTimer); playTimer = null; }
      return { playing: false, frame: cursor };
    },
    async branchFrom(frame) {
      assertLive();
      // A branch is an independent replay over the same immutable recording.
      // Owner-supplied trusted kernels travel with the branch (never the source
      // embedded in the recording).
      const branch = await m26LoadRecording(backend, parsed.buffer.slice(0),
        { trustedKernels: trustedKernels.map((m) => ({ ...m })) });
      await branch.seek(frame);
      return branch;
    },

    // Mode A verification: deterministic resimulation must reproduce every
    // recorded canonical hash exactly (Tier A identity). Returns the first
    // divergent frame or a clean result. Non-deterministic profiles are rejected.
    async verifyDeterministic(startFrame = parsed.initialFrame, endFrame = parsed.finalFrame) {
      assertLive();
      if (parsed.mode !== M26_MODE.DETERMINISTIC) {
        throw new RangeError("M26 verifyDeterministic requires a deterministic-mode recording");
      }
      if (profile.mode !== "deterministic") {
        throw new RangeError("M26 verifyDeterministic requires a deterministic physics profile");
      }
      if (backend.destroyed) throw new Error("M26 backend was destroyed");
      await reconstruct(startFrame);
      for (let f = startFrame; f <= endFrame; f++) {
        while (cursor < f) await stepTo(cursor + 1);
        const expected = expectedHashes.get(f);
        const actual = await scene.hashState();
        completed.add(f);
        if (!expected) continue;
        if (expected.total !== actual.totalStateHash) {
          failed.push(`frame ${f}: expected ${expected.total}, observed ${actual.totalStateHash}`);
          let first = { found: true, frame: f, expected: expected.total, actual: actual.totalStateHash };
          try {
            const expectedSnapshot = expected.snapshot;
            if (expectedSnapshot) {
              const observedSnapshot = await scene.captureDeterminismSnapshot();
              // sceneGeneration is a handle-safety nonce, not physics state: the
              // canonical hash deliberately excludes it, and the replay scene is
              // freshly created (so it differs by construction). Neutralize it in
              // a shallow copy before the exact bitwise comparison.
              let compared = expectedSnapshot;
              if (expectedSnapshot.bits && observedSnapshot.bits) {
                compared = { ...expectedSnapshot,
                  bits: { ...expectedSnapshot.bits, scene: expectedSnapshot.bits.scene.slice() } };
                compared.bits.scene[2] = observedSnapshot.bits.scene[2] >>> 0;
                compared.sceneGeneration = observedSnapshot.sceneGeneration;
              }
              const div = scene.findFirstDivergence(compared, observedSnapshot);
              if (div && div.found) first = { ...first, divergence: div };
            }
          } catch { /* hash-level divergence is still reported */ }
          return first;
        }
      }
      return { found: false, framesVerified: endFrame - startFrame + 1 };
    },

    compareRecording(other) {
      const result = {
        identicalContainer: other?.container?.integrityCrc === parsed.integrityCrc
          && other?.container?.configHash === parsed.configHash,
        expected: parsed.integrityCrc, observed: other?.container?.integrityCrc ?? null,
      };
      return result;
    },

    getDiagnostics() {
      return { completedFrames: [...completed].sort((a, b) => a - b),
        failedFrames: failed.slice(), eventCount: events.length,
        hashFrames: hashes.map((h) => h.frame), checkpointFrames: checkpointEntries.map((c) => c.frame),
        profile: profile.mode, mode: replay.mode,
        diagnostics: diagnostics.slice(0, 200) };
    },

    async hashAtFrame(frame) {
      await replay.seek(frame);
      return (await scene.hashState()).totalStateHash;
    },
    getState() { assertLive(); return scene.getState(); },

    // M28: curated kernel-event access. `getKernelEvents()` returns a defensive
    // copy of the recorded lifecycle events (no source, no raw handles).
    getKernelEvents() { return kernelEvents.map((e) => ({ ...e })); },
    getStreamingEvents() { return streamingEvents.map((e) => ({ ...e })); },

    // Replay the recorded kernel lifecycle onto the pre-registered trusted
    // kernels. The engine enforces strict identity/version/digest validation and
    // rejects any source-bearing or mismatched event.
    applyRecordedEvents(events = kernelEvents) {
      assertLive();
      if (!scene.__m28 || typeof scene.__m28.applyRecordedEvents !== "function") {
        throw new Error("M26 replay scene does not expose the M28 replay bridge");
      }
      return scene.__m28.applyRecordedEvents(events.map((e) => ({ ...e })));
    },

    async destroy() {
      if (destroyed) return { destroyed: true };
      await replay.pause();
      destroyed = true;
      try { scene.destroy(); } catch { /* best effort */ }
      return { destroyed: true, frame: cursor };
    },
  };
  return replay;
}

export const M26_FORMAT = Object.freeze({
  MAGIC: M26_MAGIC, FORMAT_VERSION: M26_FORMAT_VERSION, HEADER_BYTES: M26_HEADER_BYTES,
  MAX_SECTIONS: M26_MAX_SECTIONS, SECTION: M26_SECTION, MODE: M26_MODE,
});
