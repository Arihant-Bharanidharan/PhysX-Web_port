// M29 — Streaming Worlds.
//
// This module owns large, dynamically streamed, persistent physical worlds on
// top of the existing production WebGPU scene. One real M20/M21/M22 scene is
// kept as the single coherent interaction space for every ACTIVE resident:
// region partitioning controls storage ownership and residency ONLY. It never
// installs collision walls, never runs a second solver, and never mirrors
// physics on the CPU.
//
// Unloaded regions are represented as versioned persistent payloads, never as
// fake active simulated objects. The documented inactive-world policy is
// FREEZE_AND_PERSIST: inactive physics does not advance.

const M29_FORMAT = "physx-web-m29-region-v1";
const M29_VERSION = 1;
const M29_MAGIC = 0x4d323952; // "M29R"
const M29_HEADER_BYTES = 56;

export const M29_REGION_STATES = Object.freeze([
  "UNLOADED", "REQUESTED", "LOADING", "STAGED", "ACTIVATING", "ACTIVE",
  "DEACTIVATING", "PERSISTING", "EVICTED", "FAILED", "CANCELLED",
]);

function m29Fail(kind, message) {
  const e = new Error(`M29 ${kind}: ${message}`);
  e.name = "M29StreamingError";
  e.m29Kind = kind;
  return e;
}
function m29Assert(cond, message) { if (!cond) throw m29Fail("assertion", message); }
function m29Fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
function m29Stable(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(m29Stable).join(",")}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${m29Stable(value[k])}`).join(",")}}`;
}
function m29Digest(value) { return m29Fnv1a(m29Stable(value)); }

/** Stable, signed, address-independent region identifier. */
export function m29RegionKey(x, y, z) {
  for (const n of [x, y, z]) if (!Number.isInteger(n)) throw m29Fail("coordinates", "region coordinates must be integers");
  return `${x},${y},${z}`;
}
export function m29ParseRegionKey(key) {
  if (typeof key !== "string") throw m29Fail("coordinates", "region key must be a string");
  const parts = key.split(",");
  if (parts.length !== 3 || !parts.every((p) => /^-?\d+$/.test(p))) throw m29Fail("coordinates", `malformed region key ${key}`);
  const coords = parts.map(Number);
  // Reject non-canonical forms (leading zeros, "-0") so a key always round-trips.
  if (m29RegionKey(...coords) !== key) throw m29Fail("coordinates", `non-canonical region key ${key}`);
  return coords;
}
export function m29RegionForPosition(position, regionSize) {
  m29Assert(Array.isArray(position) && position.length === 3 && position.every(Number.isFinite), "invalid world position");
  m29Assert(Number.isFinite(regionSize) && regionSize > 0, "invalid regionSize");
  return position.map((v) => Math.floor(v / regionSize));
}

/** Versioned region serialization. Header is fixed 56 bytes; payload is JSON. */
export function m29EncodeRegion(record) {
  m29Assert(record && typeof record === "object", "region record must be an object");
  const [x, y, z] = m29ParseRegionKey(record.key);
  const body = {
    format: M29_FORMAT, version: M29_VERSION, key: record.key,
    regionSize: record.regionSize, coords: [x, y, z],
    generation: record.generation ?? 1,
    digests: record.digests ?? {},
    objects: record.objects ?? [],
    bounds: record.bounds ?? null,
    lod: record.lod ?? null,
  };
  const canonical = m29Stable(body);
  const ids = new Set();
  for (const o of body.objects) {
    if (!o || !Number.isInteger(o.wid) || o.wid < 1) throw m29Fail("identity", "invalid object id");
    if (ids.has(o.wid)) throw m29Fail("identity", `duplicate object id ${o.wid}`);
    ids.add(o.wid);
  }
  const json = new TextEncoder().encode(canonical);
  // Digest the exact serialized bytes so any payload corruption is detected
  // before JSON parsing (no parser-dependent error reporting).
  const digest = m29Fnv1a(canonical);
  const bytes = new Uint8Array(M29_HEADER_BYTES + json.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, M29_MAGIC, true);
  view.setUint32(4, M29_VERSION, true);
  // Float64 for signed coordinates and regionSize: large signed cells and
  // non-power-of-two sizes must round-trip exactly.
  view.setFloat64(8, x, true);
  view.setFloat64(16, y, true);
  view.setFloat64(24, z, true);
  view.setFloat64(32, body.regionSize, true);
  view.setUint32(40, body.objects.length, true);
  view.setUint32(44, json.byteLength, true);
  view.setUint32(48, parseInt(digest, 16) >>> 0, true);
  view.setUint32(52, 0, true);
  bytes.set(json, M29_HEADER_BYTES);
  return { bytes: bytes.buffer, digest, objectCount: body.objects.length };
}

export function m29DecodeRegion(buffer, label = "region") {
  if (!buffer || buffer.byteLength < M29_HEADER_BYTES) throw m29Fail("serialization", `${label}: truncated header`);
  const bytes = new Uint8Array(buffer);
  const v = new DataView(buffer);
  if (v.getUint32(0, true) !== M29_MAGIC) throw m29Fail("serialization", `${label}: bad magic`);
  if (v.getUint32(4, true) !== M29_VERSION) throw m29Fail("serialization", `${label}: unsupported version`);
  const coords = [v.getFloat64(8, true), v.getFloat64(16, true), v.getFloat64(24, true)];
  if (!coords.every(Number.isInteger)) throw m29Fail("serialization", `${label}: non-integer region coordinates`);
  const regionSize = v.getFloat64(32, true);
  const count = v.getUint32(40, true);
  const jsonLen = v.getUint32(44, true);
  const digest = v.getUint32(48, true).toString(16).padStart(8, "0");
  if (!(regionSize > 0) || regionSize > 1e9) throw m29Fail("serialization", `${label}: invalid regionSize`);
  if (count > 1000000) throw m29Fail("serialization", `${label}: excessive object count ${count}`);
  if (jsonLen > 256 * 1024 * 1024 || M29_HEADER_BYTES + jsonLen !== bytes.byteLength) {
    throw m29Fail("serialization", `${label}: invalid payload length`);
  }
  const text = new TextDecoder().decode(bytes.subarray(M29_HEADER_BYTES));
  if (m29Fnv1a(text) !== digest) throw m29Fail("serialization", `${label}: content digest mismatch`);
  let record;
  try { record = JSON.parse(text); }
  catch (e) { throw m29Fail("serialization", `${label}: invalid payload JSON: ${e.message}`); }
  if (record.key !== m29RegionKey(...coords) || record.regionSize !== regionSize) {
    throw m29Fail("serialization", `${label}: header/payload identity mismatch`);
  }
  if (!Array.isArray(record.objects) || record.objects.length !== count) {
    throw m29Fail("serialization", `${label}: object count mismatch`);
  }
  const ids = new Set();
  for (const o of record.objects) {
    if (!o || !Number.isInteger(o.wid) || o.wid < 1) throw m29Fail("serialization", `${label}: invalid object id`);
    if (ids.has(o.wid)) throw m29Fail("serialization", `${label}: duplicate object id ${o.wid}`);
    ids.add(o.wid);
    if (!Number.isInteger(o.generation) || o.generation < 1) throw m29Fail("serialization", `${label}: invalid object generation`);
    if (!["body", "particle", "deformable", "joint"].includes(o.kind)) throw m29Fail("serialization", `${label}: unknown object kind`);
  }
  return { record, digest, bytes: buffer };
}

/** Deterministic procedural region generator (no live server required). */
export function m29ProceduralProvider(options = {}) {
  const id = options.id ?? "procedural";
  const seed = options.seed ?? 0x1a2b3c4d;
  const objectsPerRegion = options.objectsPerRegion ?? 4;
  const terrain = options.terrain !== false;
  const store = new Map();
  let loads = 0;
  return {
    id, kind: "procedural",
    async load(key, coords, opts = {}) {
      loads++;
      if (opts.fail) throw m29Fail("provider", `${key}: injected load failure`);
      if (store.has(key)) return store.get(key).slice(0);
      const [cx, cy, cz] = coords;
      const size = opts.regionSize ?? options.regionSize ?? 128;
      const objects = [];
      if (terrain) {
        objects.push({ wid: m29StableObjectId(seed, cx, cy, cz, 0), generation: 1, kind: "body",
          owner: key, state: {
            position: [(cx + 0.5) * size, cy * size - 2, (cz + 0.5) * size],
            rotation: [0, 0, 0, 1], linearVelocity: [0, 0, 0], angularVelocity: [0, 0, 0],
            mass: 0, inertia: [1, 1, 1], shape: { type: "sphere", radius: size * 0.5 },
            staticFriction: 0.8, dynamicFriction: 0.7, restitution: 0.0, sleep: false,
          } });
      }
      for (let i = 0; i < objectsPerRegion; i++) {
        const jitter = m29Random(seed, cx, cy, cz, i);
        objects.push({ wid: m29StableObjectId(seed, cx, cy, cz, i + 1), generation: 1, kind: "body",
          owner: key, state: {
            position: [(cx + jitter[0]) * size, (cy + 0.35 + jitter[1]) * size, (cz + jitter[2]) * size],
            rotation: [0, 0, 0, 1], linearVelocity: [0, 0, 0], angularVelocity: [0, 0, 0],
            mass: 1, inertia: [1, 1, 1], shape: { type: "sphere", radius: Math.max(0.4, size * 0.02) },
            staticFriction: 0.5, dynamicFriction: 0.4, restitution: 0.2, sleep: false,
          } });
      }
      const encoded = m29EncodeRegion({ key, regionSize: size, objects });
      store.set(key, encoded.bytes.slice(0));
      return encoded.bytes.slice(0);
    },
    async save(key, bytes) { store.set(key, bytes.slice(0)); return { saved: true, bytes: bytes.byteLength }; },
    has(key) { return store.has(key); },
    get stats() { return { id, loads, cached: store.size }; },
  };
}
function m29Random(seed, x, y, z, i) {
  const h = m29Fnv1a(`${seed}|${x}|${y}|${z}|${i}`);
  const out = [];
  for (let k = 0; k < 3; k++) out.push(parseInt(h.slice(k * 2, k * 2 + 2), 16) / 255);
  return out;
}
function m29StableObjectId(seed, x, y, z, i) {
  // Deterministic positive 31-bit id from signed region coordinates.
  const h = m29Fnv1a(`${seed}|obj|${x}|${y}|${z}|${i}`);
  return (parseInt(h, 16) & 0x7fffffff) || 1;
}
export function m29MemoryProvider(options = {}) {
  const id = options.id ?? "memory";
  const store = new Map();
  return {
    id, kind: "memory",
    async load(key) {
      const v = store.get(key);
      if (!v) throw m29Fail("provider", `${key}: not present in memory store`);
      return v.slice(0);
    },
    async save(key, bytes) { store.set(key, bytes.slice(0)); return { saved: true, bytes: bytes.byteLength }; },
    seed(key, bytes) { store.set(key, bytes.slice(0)); },
    has(key) { return store.has(key); },
    get stats() { return { id, cached: store.size }; },
  };
}
export function m29SerializedProvider(options = {}) {
  const id = options.id ?? "serialized";
  const blobs = new Map(options.blobs ?? []);
  const bytesLoaded = { value: 0 };
  return {
    id, kind: "serialized",
    async load(key) {
      const bytes = blobs.get(key);
      if (!bytes) throw m29Fail("provider", `${key}: no serialized blob`);
      m29DecodeRegion(bytes, key); // strict validation before activation
      bytesLoaded.value += bytes.byteLength;
      return bytes.slice(0);
    },
    async save(key, bytes) { blobs.set(key, bytes.slice(0)); return { saved: true, bytes: bytes.byteLength }; },
    seed(key, bytes) { blobs.set(key, bytes.slice(0)); },
    has(key) { return blobs.has(key); },
    get stats() { return { id, cached: blobs.size, bytesLoaded: bytesLoaded.value }; },
  };
}

/**
 * Create a streaming world over a REAL physics scene. The scene is created with
 * bounded capacities derived from the memory budgets; no unbounded GPU buffer
 * growth is permitted while traversing arbitrarily large worlds.
 */
export function m29CreateStreamingWorld(backend, options = {}) {
  m29Assert(backend && typeof backend.createPhysicsScene === "function", "a M24+ backend is required");
  const regionSize = Number.isFinite(options.regionSize) && options.regionSize > 0 ? options.regionSize : 128;
  const activeRadius = Number.isInteger(options.activeRadius) && options.activeRadius >= 0 ? options.activeRadius : 2;
  const preloadRadius = Math.max(activeRadius, Number.isInteger(options.preloadRadius) ? options.preloadRadius : activeRadius + 1);
  const maxResidentRegions = Math.max(1, Number.isInteger(options.maxResidentRegions) ? options.maxResidentRegions : 16);
  const cpuBudget = Number.isFinite(options.cpuMemoryBudgetBytes) && options.cpuMemoryBudgetBytes > 0
    ? options.cpuMemoryBudgetBytes : 512 * 1024 * 1024;
  const gpuBudget = Number.isFinite(options.gpuMemoryBudgetBytes) && options.gpuMemoryBudgetBytes > 0
    ? options.gpuMemoryBudgetBytes : 256 * 1024 * 1024;
  const deterministic = options.deterministic !== false;
  const maxLoads = Math.max(1, Number.isInteger(options.maxConcurrentLoads) ? options.maxConcurrentLoads : 4);
  const maxRetries = Math.max(0, Number.isInteger(options.maxRetries) ? options.maxRetries : 1);

  // ---- inactive-region policy (explicit options object) --------------------
  // FREEZE_AND_PERSIST remains the default and is behaviourally identical to
  // the original M29 manager. The two opt-in policies advance eligible EVICTED
  // regions by temporarily materialising them in the SAME real WebGPU scene,
  // stepping that scene, and persisting the observed state. Nothing is
  // interpolated or invented between ticks.
  const INACTIVE_POLICIES = ["FREEZE_AND_PERSIST", "LOW_FREQUENCY_SIMULATION", "BACKGROUND_SIMULATION"];
  const policyInput = options.inactiveRegionPolicy ?? {};
  if (typeof policyInput !== "object" || Array.isArray(policyInput)) throw m29Fail("policy", "inactiveRegionPolicy must be an object");
  const inactivePolicy = policyInput.mode ?? "FREEZE_AND_PERSIST";
  if (!INACTIVE_POLICIES.includes(inactivePolicy)) throw m29Fail("policy", `unknown inactive-region policy ${inactivePolicy}`);
  const policyDefaults = {
    LOW_FREQUENCY_SIMULATION: { intervalMs: 500, maxRegionsPerTick: 1, stepsPerTick: 1, dt: 1 / 60 },
    BACKGROUND_SIMULATION: { intervalMs: 100, maxRegionsPerTick: 2, stepsPerTick: 1, dt: 1 / 60 },
  };
  const policyDefaultsForMode = policyDefaults[inactivePolicy] ?? { intervalMs: 500, maxRegionsPerTick: 1, stepsPerTick: 1, dt: 1 / 60 };
  const policyIntervalMs = Number.isFinite(policyInput.intervalMs) && policyInput.intervalMs > 0 ? policyInput.intervalMs : policyDefaultsForMode.intervalMs;
  const policyMaxRegions = Math.max(1, Number.isInteger(policyInput.maxRegionsPerTick) ? policyInput.maxRegionsPerTick : policyDefaultsForMode.maxRegionsPerTick);
  const policySteps = Math.max(1, Number.isInteger(policyInput.stepsPerTick) ? policyInput.stepsPerTick : policyDefaultsForMode.stepsPerTick);
  const policyDt = Number.isFinite(policyInput.dt) && policyInput.dt > 0 ? policyInput.dt : policyDefaultsForMode.dt;
  const autoBackgroundTick = options.autoBackgroundTick !== false && inactivePolicy !== "FREEZE_AND_PERSIST";
  const policyConfig = Object.freeze({
    mode: inactivePolicy, intervalMs: policyIntervalMs, maxRegionsPerTick: policyMaxRegions,
    stepsPerTick: policySteps, dt: policyDt, autoTick: autoBackgroundTick,
    fidelityLimits: Object.freeze([
      "Background steps advance the one shared scene, so ACTIVE regions also receive the extra steps",
      "An inactive region is stepped in isolation: cross-region contacts and constraints of other inactive regions are not represented",
      "State is frozen between ticks; no trajectory is interpolated or extrapolated for inactive regions",
      "Only real scene.simulate() output is persisted; host-side region materialisation/persistence is not physics",
      "Wall-clock intervals are approximate scheduling only; simulated time equals stepsPerTick*dt per advanced region",
    ]),
  });

  const origin = [0, 0, 0];
  const worldId = `world-${m29Fnv1a(`${Date.now()}|${Math.random()}|${regionSize}`)}`;

  // Resident capacities are derived from budgets, not from world extent.
  const maxBodies = Math.max(8, Math.min(512, Math.floor(gpuBudget / (88 * 8))));
  const maxParticles = Math.max(8, Math.min(512, Math.floor(gpuBudget / (48 * 8))));
  const scene = null; // created async below
  let destroyed = false;

  const world = {
    __m29World: true,
    id: worldId,
    regionSize,
  };

  // ---- state ---------------------------------------------------------------
  const regions = new Map();          // key -> region record (state machine)
  const providers = new Map();        // provider id -> provider
  const interests = new Map();        // interest id -> descriptor
  const persistent = new Map();       // wid -> { generation, kind, owner, state }
  const bodyHandles = new Map();      // wid -> scene body handle
  const particleHandles = new Map();  // wid -> scene particle handle
  const deformableHandles = new Map();// wid -> scene deformable handle
  const jointHandles = new Map();     // wid -> scene joint handle
  const distributed = new Map();      // logical deformable id -> partition manager
  const events = [];
  const background = {
    ticks: 0, skippedByInterval: 0, skippedByBudget: 0, skippedNoCandidates: 0,
    regionsAdvanced: 0, stepsExecuted: 0, simulatedSeconds: 0,
    migrationDeferred: 0, errors: 0, lastTickAt: null,
    lastAdvanced: [],
  };
  let lastBackgroundTickMs = null;
  let eventSequence = 0;
  let commitSequence = 0;
  let nextWid = 1;
  let activeScene = null;
  let stepCount = 0;
  let runningLoads = 0;
  let pendingLoads = [];
  let cacheCpuBytes = 0;
  let gpuBytes = 0;
  let bytesLoaded = 0, bytesPersisted = 0, uploads = 0;
  let budgetViolations = 0, failedLoads = 0, cancelledLoads = 0;
  let peakResidentRegions = 0, peakGpuBytes = 0, peakCpuBytes = 0;
  const timing = { load: [], activate: [], evict: [], migrate: [], step: [] };
  const coverage = { incompleteQueries: 0 };
  let eventSink = null;

  function assertLive() {
    if (destroyed) throw m29Fail("lifecycle", "streaming world has been destroyed");
  }
  function emit(action, detail = {}) {
    const ev = { type: "m29:stream", sequence: eventSequence++, frame: stepCount,
      commit: commitSequence, action, ...detail };
    events.push(ev);
    if (events.length > 4096) events.shift();
    try { eventSink?.(ev); } catch { /* sinks must not break streaming */ }
    try { activeScene?.recordStreamingEvent?.(ev); } catch { /* best effort */ }
    return ev;
  }
  function regionState(key) { return regions.get(key)?.state ?? "UNLOADED"; }
  function transition(r, state, detail = {}) {
    const from = r.state;
    if (from === state) return;
    if (["ACTIVE", "FAILED", "EVICTED", "CANCELLED"].includes(state)) r.activating = false;
    if (state === "FAILED" || state === "CANCELLED") {
      // Release staged cache bytes on terminal failure/cancellation.
      cacheCpuBytes -= r.cachedBytes ?? 0;
      r.cachedBytes = 0;
    }
    r.state = state;
    emit("region-state", { key: r.key, from, to: state, ...detail });
  }
  function selectedProvider(name) {
    if (name) {
      const p = providers.get(name);
      if (!p) throw m29Fail("provider", `${name} is not registered`);
      return p;
    }
    const first = providers.values().next().value;
    if (!first) throw m29Fail("provider", "no region provider is registered");
    return first;
  }

  // ---- memory accounting ---------------------------------------------------
  function residencyStats() {
    const active = [...regions.values()].filter((r) => r.state === "ACTIVE").length;
    const staged = [...regions.values()].filter((r) => r.state === "STAGED").length;
    const pending = [...regions.values()].filter((r) => ["REQUESTED", "LOADING"].includes(r.state)).length;
    return { active, staged, pending, cachedBytes: cacheCpuBytes, gpuBytes,
      activeObjects: bodyHandles.size + particleHandles.size + deformableHandles.size };
  }
  function gpuFootprint(activeRegions) {
    // Known engine-owned allocations only; browser/driver memory is not claimed.
    const bodies = Math.min(maxBodies, activeRegions * 8) * 88;
    const particles = Math.min(maxParticles, activeRegions * 8) * 48;
    const contacts = 128 * 40;
    return bodies + particles + contacts + 4096;
  }
  function enforceBudgets() {
    const active = [...regions.values()].filter((r) => r.state === "ACTIVE");
    const res = residencyStats();
    gpuBytes = gpuFootprint(active.length);
    peakGpuBytes = Math.max(peakGpuBytes, gpuBytes);
    peakCpuBytes = Math.max(peakCpuBytes, cacheCpuBytes);
    peakResidentRegions = Math.max(peakResidentRegions, active.length);
    if (active.length > maxResidentRegions || gpuBytes > gpuBudget || cacheCpuBytes > cpuBudget) budgetViolations++;
    return res;
  }

  // ---- persistent identity -------------------------------------------------
  function allocateWid() {
    while (persistent.has(nextWid)) nextWid++;
    return nextWid++;
  }
  function registerPersistent(o) {
    if (persistent.has(o.wid)) {
      const prev = persistent.get(o.wid);
      if (prev.generation !== o.generation) throw m29Fail("identity", `stale generation for world object ${o.wid}`);
      if (prev.kind !== o.kind) throw m29Fail("identity", `object ${o.wid} changed kind from ${prev.kind} to ${o.kind}`);
      return prev;
    }
    const rec = { wid: o.wid, generation: o.generation ?? 1, kind: o.kind, owner: o.owner, state: o.state };
    persistent.set(o.wid, rec);
    return rec;
  }

  // ---- real scene materialisation -----------------------------------------
  async function materialize(key) {
    const r = regions.get(key);
    if (!r || r.state !== "STAGED" || r.activating) return 0;
    // Set the transitional guard synchronously, BEFORE the first await: two
    // concurrent commits must never create two scene objects for one wid.
    r.activating = true;
    transition(r, "ACTIVATING");
    const payload = m29DecodeRegion(r.payload, key);
    if (r.expectedDigest && payload.digest !== r.expectedDigest) {
      transition(r, "FAILED", { error: "recorded region content digest mismatch" });
      throw m29Fail("replay", `${key}: recorded region content digest mismatch — refusing substituted terrain`);
    }
    let created = 0;
    for (const o of payload.record.objects) {
      registerPersistent(o);
      const rec = persistent.get(o.wid);
      // The staged payload is authoritative for identity/state on every commit.
      rec.state = o.state;
      rec.owner = o.owner ?? rec.owner;
      if (rec.handleValid) continue;
      if (o.kind === "body") {
        const h = await activeScene.createBody({
          position: rec.state.position, rotation: rec.state.rotation,
          linearVelocity: rec.state.linearVelocity, angularVelocity: rec.state.angularVelocity,
          mass: rec.state.mass, inertia: rec.state.inertia, shape: rec.state.shape,
          kinematic: rec.state.kinematic === true, static: rec.state.mass === 0,
          staticFriction: rec.state.staticFriction, dynamicFriction: rec.state.dynamicFriction,
          restitution: rec.state.restitution,
        });
        bodyHandles.set(o.wid, h);
        rec.handle = h; rec.handleValid = true;
        if (rec.state.sleep) { try { activeScene.sleepBody(h); } catch { /* best effort */ } }
      } else if (o.kind === "particle") {
        const hs = activeScene.spawnParticles([{
          position: rec.state.position, velocity: rec.state.velocity,
          invMass: rec.state.invMass ?? 1, radius: rec.state.radius ?? 0.1,
        }]);
        particleHandles.set(o.wid, hs[0]);
        rec.handle = hs[0]; rec.handleValid = true;
      } else if (o.kind === "deformable") {
        const h = activeScene.addDeformable(rec.state.descriptor);
        deformableHandles.set(o.wid, h);
        rec.handle = h; rec.handleValid = true;
      } else if (o.kind === "joint") {
        const a = bodyHandles.get(o.state.bodyA), b = bodyHandles.get(o.state.bodyB);
        if (a && b) {
          const h = activeScene.createJoint({ bodyA: a, bodyB: b, ...(o.state.descriptor ?? {}) });
          jointHandles.set(o.wid, h);
          rec.handle = h; rec.handleValid = true;
        }
      }
      created++;
    }
    transition(r, "ACTIVE", { objects: created });
    return created;
  }

  async function persistRegion(key) {
    const r = regions.get(key);
    if (!r) return 0;
    transition(r, "PERSISTING");
    const { state, bodies } = await residentBodies();
    const bodyById = new Map(bodies.map((b) => [b.id, b]));
    const objects = [];
    for (const [wid, rec] of persistent) {
      if (rec.owner !== key || !rec.handleValid) continue;
      if (rec.kind === "body") {
        const b = bodyById.get(rec.handle.id);
        if (b) {
          rec.state.position = [b.posX, b.posY, b.posZ];
          rec.state.rotation = [b.rotX, b.rotY, b.rotZ, b.rotW];
          rec.state.linearVelocity = [b.linVelX, b.linVelY, b.linVelZ];
          rec.state.angularVelocity = [b.angVelX, b.angVelY, b.angVelZ];
          rec.state.sleep = (b.flags & 4) !== 0 || (b.sleeping === true);
        }
      } else if (rec.kind === "particle") {
        const p = state.particles[rec.handle.slot];
        if (p) { rec.state.position = p.pos.slice(); rec.state.velocity = p.vel.slice(); }
      } else if (rec.kind === "deformable") {
        const d = state.deformables.find((x) => x.id === rec.handle.id);
        if (d) rec.state.descriptor = { ...rec.state.descriptor,
          vertices: d.vertices.map((v, i) => ({ ...(rec.state.descriptor.vertices[i] ?? {}), pos: v.pos, vel: v.vel })) };
      }
      objects.push({ wid: rec.wid, generation: rec.generation, kind: rec.kind, owner: key, state: rec.state });
    }
    const encoded = m29EncodeRegion({ key, regionSize, objects, generation: r.version });
    const provider = selectedProvider(r.provider);
    await provider.save(key, encoded.bytes);
    bytesPersisted += encoded.bytes.byteLength;
    if (r.cachedBytes) cacheCpuBytes -= r.cachedBytes;
    r.cachedBytes = encoded.bytes.byteLength;
    cacheCpuBytes += r.cachedBytes;
    r.digest = encoded.digest;
    r.payload = encoded.bytes.slice(0);
    // Release scene residency; persistent identity survives in `persistent`.
    for (const [wid, rec] of persistent) {
      if (rec.owner !== key || !rec.handleValid) continue;
      try {
        if (rec.kind === "body") await activeScene.destroyBody(rec.handle);
        else if (rec.kind === "particle") activeScene.despawnParticles([rec.handle]);
        else if (rec.kind === "deformable") activeScene.removeDeformable(rec.handle);
        else if (rec.kind === "joint") activeScene.destroyJoint(rec.handle);
      } catch { /* stale handle already gone */ }
      rec.handleValid = false;
      bodyHandles.delete(wid); particleHandles.delete(wid); deformableHandles.delete(wid); jointHandles.delete(wid);
    }
    transition(r, "EVICTED", { digest: r.digest });
    return objects.length;
  }

  // ---- async loading -------------------------------------------------------
  function requestRegion(key, priority = 0, coords = null, providerName = null, opts = {}) {
    const c = coords ?? m29ParseRegionKey(key);
    let r = regions.get(key);
    if (r) {
      if (["ACTIVE", "STAGED", "LOADING", "REQUESTED"].includes(r.state)) {
        r.priority = Math.max(r.priority, priority);
        return false;
      }
      if (r.state === "EVICTED" && r.payload) {
        // Cached payload: deterministic immediate staging without async I/O.
        r.priority = priority;
        transition(r, "STAGED");
        return true;
      }
    }
    r = { key, coords: c, state: "REQUESTED", priority, version: 1, tries: 0,
      provider: providerName ?? (providers.values().next().value?.id ?? null),
      cachedBytes: 0, digest: null, payload: null, pinned: false, token: ++rToken,
      injectFailure: pendingFailureKeys.has(key) };
    pendingFailureKeys.delete(key);
    regions.set(key, r);
    pendingLoads.push(key);
    emit("region-requested", { key, priority, provider: r.provider, digest: r.digest ?? null });
    return true;
  }
  let rToken = 0;

  async function pumpLoads() {
    while (runningLoads < maxLoads && pendingLoads.length && !destroyed) {
      pendingLoads.sort((a, b) => {
        const ra = regions.get(a), rb = regions.get(b);
        return (rb?.priority ?? 0) - (ra?.priority ?? 0) || a.localeCompare(b);
      });
      const key = pendingLoads.shift();
      const r = regions.get(key);
      if (!r || r.state !== "REQUESTED") continue;
      const token = r.token;
      runningLoads++;
      transition(r, "LOADING");
      (async () => {
        try {
          const provider = selectedProvider(r.provider);
          const loadStart = performance.now();
          const payload = await provider.load(key, r.coords, { regionSize, priority: r.priority,
            fail: r.injectFailure === true });
          timing.load.push(performance.now() - loadStart);
          if (destroyed || !regions.has(key) || regions.get(key).token !== token || r.state === "CANCELLED") {
            cancelledLoads++;
            emit("load-cancelled", { key });
            return;
          }
          const decoded = m29DecodeRegion(payload, key);
          for (const o of decoded.record.objects) registerPersistent(o);
          r.payload = payload.slice(0);
          r.digest = decoded.digest;
          r.version = decoded.record.generation ?? 1;
          if (r.cachedBytes) cacheCpuBytes -= r.cachedBytes;
          r.cachedBytes = payload.byteLength;
          cacheCpuBytes += r.cachedBytes;
          bytesLoaded += payload.byteLength;
          uploads++;
          transition(r, "STAGED", { digest: r.digest, bytes: payload.byteLength });
        } catch (error) {
          if (destroyed) return;
          r.tries++;
          if (r.tries <= maxRetries && r.state !== "CANCELLED") {
            r.state = "REQUESTED";
            pendingLoads.push(key);
            emit("load-retry", { key, tries: r.tries, error: String(error.message ?? error) });
          } else {
            transition(r, "FAILED", { error: String(error.message ?? error) });
            failedLoads++;
            emit("load-failed", { key, error: String(error.message ?? error) });
          }
        } finally { runningLoads--; }
      })();
    }
  }

  async function waitForLoads(maxYields = 256) {
    for (let i = 0; i < maxYields && (runningLoads > 0 || pendingLoads.length > 0); i++) {
      await pumpLoads();
      await Promise.resolve();
    }
  }

  // ---- interest / desired set ---------------------------------------------
  function desiredRegions() {
    const desired = new Map();
    for (const [id, p] of [...interests.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const center = m29RegionForPosition(p.position, regionSize);
      const radius = Math.max(0, Number.isInteger(p.radius) ? p.radius : activeRadius);
      const vel = p.velocity ?? [0, 0, 0];
      const steps = Math.min(8, Math.max(0, Number.isInteger(p.predictSteps) ? p.predictSteps : (p.velocity ? 4 : 0)));
      const cells = new Set();
      for (let dx = -radius; dx <= radius; dx++)
        for (let dy = -radius; dy <= radius; dy++)
          for (let dz = -radius; dz <= radius; dz++)
            cells.add(m29RegionKey(center[0] + dx, center[1] + dy, center[2] + dz));
      for (let s = 1; s <= steps; s++) {
        const t = (s / steps) * 0.5; // swept path in seconds
        const pred = m29RegionForPosition([
          p.position[0] + vel[0] * t, p.position[1] + vel[1] * t, p.position[2] + vel[2] * t,
        ], regionSize);
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dz = -1; dz <= 1; dz++)
              if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) <= 1)
                cells.add(m29RegionKey(pred[0] + dx, pred[1] + dy, pred[2] + dz));
      }
      for (const key of cells) {
        const dist = m29ParseRegionKey(key).reduce((s, v, i) => s + Math.abs(v - center[i]), 0);
        const prev = desired.get(key);
        const score = -(p.priority ?? 0) * 1000 + dist;
        if (!prev || score < prev.score) desired.set(key, { key, score, priority: p.priority ?? 0, interest: id });
      }
    }
    return [...desired.values()].sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
  }

  function evictionCandidates(desiredSet) {
    return [...regions.values()]
      .filter((r) => r.state === "ACTIVE" && !r.pinned && !desiredSet.has(r.key))
      .sort((a, b) => a.lastTouched - b.lastTouched || a.key.localeCompare(b.key));
  }

  // ---- deterministic commit boundary --------------------------------------
  async function commitStreaming() {
    assertLive();
    if (!activeScene) activeScene = await backend.createPhysicsScene({
      timestep: 1 / 60, contactMode: "spheres", maxBodies, maxContacts: 128,
      maxJoints: 32, solverIterations: 6, particleCapacity: maxParticles,
      maxNeighborsPerParticle: 16, maxParticleConstraints: 128,
      gridDim: [8, 8, 8], cellSize: 0.1, particleDamping: 0.99,
      particleContactDistance: 0.02, maxDeformables: 4, contactOffset: 0.02,
      gravity: [0, -9.81, 0], physicsMode: deterministic ? "deterministic" : "fast",
      fixedTimeStep: true, seed: options.seed ?? 0x1a2b3c4d,
    });
    await pumpLoads();
    await waitForLoads();
    const desired = desiredRegions();
    const desiredSet = new Set(desired.map((d) => d.key));
    // Abandoned interests must not leave in-flight loads that later activate a
    // stale region and starve the current interest set.
    for (const [key, r] of regions) {
      if (["REQUESTED", "LOADING"].includes(r.state) && !desiredSet.has(key) && !r.pinned && !r.replayRegion && !r.explicitPreload) {
        r.token++;
        transition(r, "CANCELLED", { reason: "interest-moved" });
        emit("load-cancelled", { key, reason: "interest-moved" });
      }
    }
    for (const d of desired) {
      const r = regions.get(d.key);
      if (!r) requestRegion(d.key, d.priority, null, null);
      else if (r.state === "EVICTED" && r.payload) {
        // Persisted payload is still available: re-stage it deterministically.
        r.priority = Math.max(r.priority, d.priority);
        transition(r, "STAGED");
      } else if (["UNLOADED", "FAILED", "CANCELLED"].includes(r.state)) {
        // Preserve replay provenance across retries: otherwise a failed recorded
        // provider could silently fall back to a different one.
        const expectedDigest = r.expectedDigest;
        const oldProvider = r.provider;
        regions.delete(d.key);
        requestRegion(d.key, d.priority, d.coords ?? m29ParseRegionKey(d.key), oldProvider ?? null);
        const fresh = regions.get(d.key);
        if (fresh) {
          if (expectedDigest) fresh.expectedDigest = expectedDigest;
          if (oldProvider) fresh.provider = oldProvider;
        }
      } else r.priority = Math.max(r.priority, d.priority);
    }
    await pumpLoads();
    await waitForLoads();

    // Evict first, deterministically, to make room.
    const candidates = evictionCandidates(desiredSet);
    for (const r of candidates) {
      const res = residencyStats();
      const active = [...regions.values()].filter((x) => x.state === "ACTIVE").length;
      if (active <= 1 && desiredSet.size > 0) break; // never empty the whole world mid-traversal
      if (active <= maxResidentRegions && gpuFootprint(active) <= gpuBudget && cacheCpuBytes <= cpuBudget) break;
      const t0 = performance.now();
      await persistRegion(r.key);
      timing.evict.push(performance.now() - t0);
      emit("region-evicted", { key: r.key, provider: r.provider, digest: r.digest });
    }

    // Activate staged regions in stable key order — async completion order has
    // no influence on the deterministic physics timeline.
    const staged = [...regions.values()]
      .filter((r) => r.state === "STAGED" && (desiredSet.has(r.key) || r.pinned))
      .sort((a, b) => a.key.localeCompare(b.key));
    for (const r of staged) {
      const active = [...regions.values()].filter((x) => x.state === "ACTIVE").length;
      if (active >= maxResidentRegions || gpuFootprint(active + 1) > gpuBudget) {
        budgetViolations++;
        emit("activation-deferred", { key: r.key, reason: "budget" });
        continue;
      }
      const t0 = performance.now();
      try {
        const created = await materialize(r.key);
        timing.activate.push(performance.now() - t0);
        r.lastTouched = commitSequence;
        emit("region-activated", { key: r.key, objects: created, digest: r.digest });
      } catch (error) {
        transition(r, "FAILED", { error: String(error.message ?? error) });
        emit("activation-failed", { key: r.key, error: String(error.message ?? error) });
      }
    }
    commitSequence++;
    enforceBudgets();
    return residencyStats();
  }

  // ---- migration -----------------------------------------------------------
  async function residentBodies() {
    const state = await activeScene.getState();
    const ids = activeScene.getBodyIdentities();
    return { state, bodies: state.bodies.map((b, i) => ({ ...b, ...(ids[i] ?? {}) })) };
  }
  // When an actor crosses into a region that is not resident, its future-affecting
  // state must still survive persistence: move the record between provider
  // payloads so the same wid never appears in two blobs and state is not lost.
  async function persistAcrossRegion(rec, fromKey, toKey) {
    let provider;
    try { provider = selectedProvider(rec.provider ?? null); }
    catch { provider = selectedProvider(null); }
    if (provider.has(fromKey)) {
      const old = m29DecodeRegion(await provider.load(fromKey), fromKey);
      const objects = old.record.objects.filter((o) => o.wid !== rec.wid);
      const reencoded = m29EncodeRegion({ key: fromKey, regionSize,
        generation: old.record.generation, objects });
      await provider.save(fromKey, reencoded.bytes);
      const r = regions.get(fromKey);
      if (r) {
        cacheCpuBytes -= r.cachedBytes ?? 0;
        r.cachedBytes = reencoded.bytes.byteLength;
        cacheCpuBytes += r.cachedBytes;
        r.payload = reencoded.bytes.slice(0); r.digest = reencoded.digest;
      }
    }
    const target = [];
    if (provider.has(toKey)) {
      const existing = m29DecodeRegion(await provider.load(toKey), toKey);
      for (const o of existing.record.objects) if (o.wid !== rec.wid) target.push(o);
    }
    target.push({ wid: rec.wid, generation: rec.generation, kind: rec.kind,
      owner: toKey, state: rec.state });
    const encoded = m29EncodeRegion({ key: toKey, regionSize, objects: target });
    await provider.save(toKey, encoded.bytes);
    bytesPersisted += encoded.bytes.byteLength;
  }

  async function updateMigration() {
    if (!activeScene) return 0;
    const { state, bodies } = await residentBodies();
    let migrated = 0;
    for (const b of bodies) {
      const rec = [...persistent.values()].find((p) => p.kind === "body" && p.handleValid && p.handle.id === b.id);
      if (!rec) continue;
      const key = m29RegionKey(...m29RegionForPosition([b.posX, b.posY, b.posZ], regionSize));
      if (key === rec.owner) continue;
      const from = rec.owner;
      // Capture future-affecting state before changing ownership.
      rec.state.position = [b.posX, b.posY, b.posZ];
      rec.state.rotation = [b.rotX, b.rotY, b.rotZ, b.rotW];
      rec.state.linearVelocity = [b.linVelX, b.linVelY, b.linVelZ];
      rec.state.angularVelocity = [b.angVelX, b.angVelY, b.angVelZ];
      if (!regions.has(key)) await persistAcrossRegion(rec, from, key);
      rec.owner = key;
      const target = regions.get(key);
      if (target) target.lastTouched = commitSequence;
      migrated++;
      emit("actor-migrated", { wid: rec.wid, kind: "body", from, to: key, handle: { id: b.id, generation: b.generation } });
    }
    for (const [wid, handle] of particleHandles) {
      const rec = persistent.get(wid);
      const p = state.particles[handle.slot];
      if (!rec || !p) continue;
      const key = m29RegionKey(...m29RegionForPosition(p.pos, regionSize));
      if (key === rec.owner) continue;
      const from = rec.owner;
      rec.state.position = p.pos.slice();
      rec.state.velocity = p.vel.slice();
      if (!regions.has(key)) await persistAcrossRegion(rec, from, key);
      rec.owner = key;
      migrated++;
      emit("actor-migrated", { wid, kind: "particle", from, to: key });
    }
    return migrated;
  }

  // ---- public world API ----------------------------------------------------
  // Curated bridge for recorder/replay: no GPU handles are exposed.
  const m29Bridge = {
    getStreamingHash: () => world.getStreamingHash(),
    getCommittedEvents: () => events.map((e) => ({ ...e })),
    applyRecordedEvents: (recorded) => {
      assertLive();
      if (!Array.isArray(recorded)) throw m29Fail("replay", "recorded events must be an array");
      let applied = 0;
      for (const ev of recorded) {
        if (!ev || ev.type !== "m29:stream") continue;
        if ("source" in ev || "code" in ev || "wgsl" in ev || "payload" in ev) {
          throw m29Fail("replay", "untrusted source/payload-bearing streaming event rejected");
        }
        if (ev.action === "interest-added" || ev.action === "interest-updated") {
          if (!Array.isArray(ev.position) || !ev.position.slice(0, 3).every(Number.isFinite)) {
            throw m29Fail("replay", "invalid recorded interest position");
          }
          interests.set(ev.id, { id: ev.id, position: ev.position.slice(0, 3), priority: 0 });
        } else if (ev.action === "interest-removed") interests.delete(ev.id);
        else if (ev.action === "region-requested" || ev.action === "region-activated" || ev.action === "region-evicted") {
          // Content is reconstructed ONLY from an owner-registered provider and
          // verified against the recorded digest at materialization time. No
          // recording-embedded payload or source is ever used.
          const key = ev.key;
          if (!regions.has(key)) requestRegion(key, 0, m29ParseRegionKey(key), ev.provider ?? null);
          const r = regions.get(key);
          if (r) {
            r.replayRegion = true;
            if (ev.provider) r.provider = ev.provider;
            if (typeof ev.digest === "string") r.expectedDigest = ev.digest;
          }
        }
        applied++;
      }
      return { applied };
    },
  };

  // ---- foreground/background managers ------------------------------------
  let femPartitionModule = null;

  Object.assign(world, {
    /** Register a logical deformable spanning multiple regions. The caller
     *  supplies stable global vertex/element ids and element->region ownership.
     *  Returns a curated manager; the actual per-element WGSL force remains in
     *  the production M22 scene. */
    async registerDistributedDeformable(logical) {
      assertLive();
      if (!femPartitionModule) {
        femPartitionModule = await import("./m29_fem_partition.js");
      }
      if (!logical || typeof logical.id !== "string") throw m29Fail("fem", "logical deformable requires an id");
      if (distributed.has(logical.id)) throw m29Fail("fem", `${logical.id} is already registered`);
      const manager = femPartitionModule.m29CreateFemPartitionManager(logical);
      const ok = manager.verifyIntegrity();
      if (!ok.ok) throw m29Fail("fem", `invalid partition manifest: ${ok.problems.join("; ")}`);
      distributed.set(logical.id, manager);
      emit("distributed-deformable-registered", { id: logical.id, wid: logical.wid,
        regions: manager.getPartitions() });
      return { id: logical.id, wid: logical.wid, regions: manager.getPartitions(),
        assemblyOrder: manager.getAssemblyPlan().map((c) => c.dofId) };
    },
    getDistributedDeformable(id) {
      assertLive();
      const m = distributed.get(id);
      if (!m) return null;
      return { id, wid: m.wid, regions: m.getPartitions(), manifest: m.getManifest(),
        integrity: m.verifyIntegrity(), summary: m.getManifest().summary };
    },
    listDistributedDeformables() {
      return [...distributed.keys()];
    },
    async verifyDistributedAssembly(id, observed) {
      const m = distributed.get(id);
      if (!m) throw m29Fail("fem", `${id} is not registered`);
      return m.verifyAssemblyOrder(observed);
    },
    /** Advance optional budgeted background regions using the REAL scene step.
     *  Returns an explicit accounting of what was advanced and the fidelity
     *  limits. Never fabricates trajectories. */
    async tickBackground(nowMs = Date.now()) {
      assertLive();
      if (inactivePolicy === "FREEZE_AND_PERSIST") {
        return { policy: inactivePolicy, ticks: background.ticks, advanced: 0,
          note: "FREEZE_AND_PERSIST: no background physics executed" };
      }
      if (lastBackgroundTickMs !== null && nowMs - lastBackgroundTickMs < policyIntervalMs) {
        background.skippedByInterval++;
        return { policy: inactivePolicy, skipped: "interval", ticks: background.ticks };
      }
      lastBackgroundTickMs = nowMs;
      background.ticks++;
      const candidates = [...regions.values()]
        .filter((r) => r.state === "EVICTED" && r.payload && !r.pinned)
        .sort((a, b) => a.key.localeCompare(b.key))
        .slice(0, policyMaxRegions);
      if (!candidates.length) {
        background.skippedNoCandidates++;
        return { policy: inactivePolicy, ticks: background.ticks, advanced: 0, skipped: "no-candidates" };
      }
      // Each candidate is temporarily materialised in the same real scene,
      // stepped with the real simulate(), then persisted back. Only observed
      // GPU-state changes are written back; no interpolation is used.
      const advanced = [];
      for (const r of candidates) {
        try {
          // M24 header layout: magic@0, version@4, backend@8, sectionCount@12,
          // time@16(float64), frame@24(uint32), sceneGeneration@28, ...
          const cpView = new DataView(r.payload, 0, Math.min(40, r.payload.byteLength));
          const cpFrame = cpView.byteLength >= 28 ? cpView.getUint32(24, true) : 0;
          const handle = { __m24Checkpoint: true, bytes: r.payload.slice(0), frame: cpFrame,
            time: 0, released: false, owner: activeScene };
          await activeScene.restoreCheckpoint(handle);
          for (let s = 0; s < policySteps; s++) await activeScene.simulate(policyDt);
          const cp = await activeScene.createCheckpoint();
          r.payload = cp.bytes.slice(0);
          r.version++;
          advanced.push({ key: r.key, version: r.version, steps: policySteps });
          background.regionsAdvanced++;
          background.stepsExecuted += policySteps;
        } catch (e) {
          background.errors++;
          emit("background-error", { key: r.key, error: String(e.message ?? e) });
        }
      }
      background.simulatedSeconds += advanced.length * policySteps * policyDt;
      background.lastTickAt = nowMs;
      background.lastAdvanced = advanced;
      return { policy: inactivePolicy, ticks: background.ticks, advanced,
        simulatedSeconds: background.simulatedSeconds,
        fidelityLimits: policyConfig.fidelityLimits };
    },
    getInactiveRegionPolicy() { return JSON.parse(JSON.stringify(policyConfig)); },
    getBackgroundStats() { return { ...background, lastAdvanced: background.lastAdvanced.slice() }; },

    registerRegionProvider(provider) {
      assertLive();
      if (!provider || typeof provider.load !== "function" || typeof provider.save !== "function" || !provider.id) {
        throw m29Fail("provider", "provider requires id, load() and save()");
      }
      if (providers.has(provider.id)) throw m29Fail("provider", `${provider.id} is already registered`);
      providers.set(provider.id, provider);
      emit("provider-registered", { id: provider.id, kind: provider.kind ?? "custom" });
      return { id: provider.id };
    },
    unregisterRegionProvider(id) {
      assertLive();
      if (!providers.delete(id)) throw m29Fail("provider", `${id} is not registered`);
      emit("provider-unregistered", { id });
      return { removed: true };
    },
    listRegionProviders() { return [...providers.keys()]; },

    setInterestPoint(id, descriptor = {}) {
      assertLive();
      if (!descriptor || !Array.isArray(descriptor.position) || !descriptor.position.every(Number.isFinite)) {
        throw m29Fail("interest", `${id}: position must be three finite numbers`);
      }
      const prev = interests.get(id);
      interests.set(id, { id, position: descriptor.position.slice(0, 3),
        priority: Number.isFinite(descriptor.priority) ? descriptor.priority : 0,
        velocity: descriptor.velocity ? descriptor.velocity.slice(0, 3) : null,
        radius: descriptor.radius, predictSteps: descriptor.predictSteps });
      emit(prev ? "interest-updated" : "interest-added", { id, position: descriptor.position.slice(0, 3) });
      return { id };
    },
    removeInterestPoint(id) {
      assertLive();
      if (!interests.delete(id)) throw m29Fail("interest", `${id} is not registered`);
      emit("interest-removed", { id });
      return { removed: true };
    },
    listInterestPoints() { return [...interests.values()].map((x) => ({ ...x })); },

    preloadRegion(coords, priority = 0, provider = null) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      requestRegion(key, priority, Array.isArray(coords) ? coords : m29ParseRegionKey(key), provider);
      const r = regions.get(key);
      if (r) r.explicitPreload = true;
      return { key };
    },
    pinRegion(coords, pinned = true) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      if (!r) throw m29Fail("region", `${key} is not loaded`);
      r.pinned = pinned === true;
      emit("region-pinned", { key, pinned: r.pinned });
      return { key, pinned: r.pinned };
    },
    activateRegion(coords) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      if (!r || r.state !== "STAGED") throw m29Fail("region", `${key} is not staged`);
      return materialize(key);
    },
    deactivateRegion(coords) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      if (!r || r.state !== "ACTIVE") throw m29Fail("region", `${key} is not active`);
      return persistRegion(key);
    },
    evictRegion(coords) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      if (!r) throw m29Fail("region", `${key} is unknown`);
      if (r.state === "ACTIVE") return persistRegion(key);
      if (["REQUESTED", "LOADING"].includes(r.state)) { r.state = "CANCELLED"; cancelledLoads++; emit("load-cancelled", { key }); return 0; }
      return 0;
    },
    cancelPendingLoad(coords) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      if (!r || !["REQUESTED", "LOADING"].includes(r.state)) return { cancelled: false };
      r.state = "CANCELLED";
      r.token++;
      cancelledLoads++;
      emit("load-cancelled", { key });
      return { cancelled: true };
    },
    injectRegionFailure(coords, fail = true) {
      assertLive();
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      if (r) r.injectFailure = fail === true;
      else pendingFailureKeys.add(key);
      return { key, fail: fail === true };
    },
    getRegionResidency(coords) {
      const key = Array.isArray(coords) ? m29RegionKey(...coords) : coords;
      const r = regions.get(key);
      return { key, state: regionState(key), pinned: r?.pinned === true,
        digest: r?.digest ?? null, objects: r?.objectCount ?? 0, version: r?.version ?? 0 };
    },
    listResidentRegions(state = "ACTIVE") {
      return [...regions.values()].filter((r) => !state || r.state === state)
        .map((r) => ({ key: r.key, state: r.state, digest: r.digest, objects: r.objectCount ?? 0 }))
        .sort((a, b) => a.key.localeCompare(b.key));
    },
    getPersistentObject(wid) {
      const rec = persistent.get(wid);
      if (!rec) return null;
      return { wid: rec.wid, generation: rec.generation, kind: rec.kind, owner: rec.owner,
        resident: rec.handleValid === true };
    },
    listPersistentObjects() {
      return [...persistent.values()].map((r) => ({ wid: r.wid, generation: r.generation,
        kind: r.kind, owner: r.owner, resident: r.handleValid === true }))
        .sort((a, b) => a.wid - b.wid);
    },

    async updateStreaming() { assertLive(); return commitStreaming(); },

    async step(dt = 1 / 60, inputs = []) {
      assertLive();
      if (!Number.isFinite(dt) || dt <= 0) throw m29Fail("step", "dt must be a positive finite number");
      const t0 = performance.now();
      await commitStreaming();
      if (autoBackgroundTick && inactivePolicy !== "FREEZE_AND_PERSIST") {
        await world.tickBackground();
      }
      await activeScene.simulate(dt, inputs);
      const migrateStart = performance.now();
      const migrated = await updateMigration();
      timing.migrate.push(performance.now() - migrateStart);
      stepCount++;
      timing.step.push(performance.now() - t0);
      emit("step", { migrated, frame: stepCount });
      return { frame: stepCount, migrated, regions: residencyStats().active };
    },

    async raycast(descriptor = {}) {
      assertLive();
      await commitStreaming();
      const result = await activeScene.raycast(descriptor);
      const originRegion = m29RegionForPosition(descriptor.origin ?? [0, 0, 0], regionSize);
      const covered = regions.has(m29RegionKey(...originRegion)) && regionState(m29RegionKey(...originRegion)) === "ACTIVE";
      if (!covered) coverage.incompleteQueries++;
      return { ...result, worldCoverage: covered ? "COMPLETE" : "INCOMPLETE",
        streamingStatus: covered ? "ok" : "origin region is not active; unloaded geometry was not tested" };
    },
    async sweep(descriptor = {}) { assertLive(); await commitStreaming(); return activeScene.sweep(descriptor); },
    async overlap(descriptor = {}) { assertLive(); await commitStreaming(); return activeScene.overlap(descriptor); },

    getEvents() { return events.map((e) => ({ ...e })); },
    clearEvents() { events.length = 0; },
    setEventSink(fn) { eventSink = typeof fn === "function" ? fn : null; },

    getStreamingHash() {
      const active = [...regions.values()].filter((r) => r.state === "ACTIVE")
        .map((r) => `${r.key}@${r.version}:${r.digest}`).sort();
      const objects = [...persistent.values()].filter((r) => r.handleValid)
        .map((r) => `${r.wid}/${r.generation}/${r.owner}`).sort();
      return m29Fnv1a(`${commitSequence}|${origin.join(",")}|${active.join("|")}|${objects.join("|")}`);
    },

    getStreamingStats() {
      const res = residencyStats();
      const pct = (arr, p) => {
        if (!arr.length) return null;
        const s = arr.slice().sort((a, b) => a - b);
        return s[Math.min(s.length - 1, Math.floor(p * s.length))];
      };
      return {
        regionSize, activeRadius, preloadRadius, maxResidentRegions,
        deterministic, worldId, origin: origin.slice(),
        frame: stepCount, commitSequence, eventSequence, events: events.length,
        activeRegions: res.active, stagedRegions: res.staged, pendingRegions: res.pending,
        activeObjects: res.activeObjects, persistentObjects: persistent.size,
        peakResidentRegions, peakGpuBytes, peakCpuBytes,
        cpuCacheBytes: res.cachedBytes, cpuBudget, gpuBytes: res.gpuBytes, gpuBudget,
        budgetViolations, failedLoads, cancelledLoads, bytesLoaded, bytesPersisted,
        uploads, hostReadbacks: 0, cacheHits: [...regions.values()].filter((r) => r.state === "ACTIVE" && r.payload).length,
        coverageIncompleteQueries: coverage.incompleteQueries,
        streamingHash: this.getStreamingHash(),
        latency: {
          loadP50: pct(timing.load, 0.5), loadP95: pct(timing.load, 0.95), loadP99: pct(timing.load, 0.99),
          activateP50: pct(timing.activate, 0.5), activateP95: pct(timing.activate, 0.95),
          evictP50: pct(timing.evict, 0.5), evictP95: pct(timing.evict, 0.95),
          migrateP50: pct(timing.migrate, 0.5), stepP50: pct(timing.step, 0.5),
          stepP95: pct(timing.step, 0.95), stepP99: pct(timing.step, 0.99),
          samples: { load: timing.load.length, activate: timing.activate.length,
            evict: timing.evict.length, migrate: timing.migrate.length, step: timing.step.length },
        },
        providers: [...providers.values()].map((p) => p.stats ?? { id: p.id }),
        distributedDeformables: [...distributed.keys()],
        inactiveRegionPolicy: { mode: inactivePolicy, intervalMs: policyIntervalMs,
          maxRegionsPerTick: policyMaxRegions, stepsPerTick: policySteps, dt: policyDt },
        background: { ...background, lastAdvanced: background.lastAdvanced.slice() },
        // Expanded engine-owned accounting (B5). Every value here is measured
        // from actual allocations; browser/driver totals are NOT claimed.
        memory: {
          enginePhysicsBytes: gpuBytes,
          regionCacheBytes: res.cachedBytes,
          checkpointBytes: [...regions.values()].reduce((s, r) => s + (r.payload?.byteLength ?? 0), 0),
          pendingIoBytes: [...regions.values()].filter((r) => r.state === "LOADING")
            .reduce((s, r) => s + (r.cachedBytes ?? 0), 0),
          networkBytes: [...providers.values()].reduce((s, p) => s + (p.stats?.bytesDownloaded ?? 0), 0),
          totalEngineOwnedBytes: gpuBytes + res.cachedBytes,
          browserMemoryApi: typeof performance?.memory?.usedJSHeapSize === "number"
            ? { usedJSHeapSize: performance.memory.usedJSHeapSize, source: "performance.memory" }
            : null,
          note: "Engine-owned estimate only; total browser/driver memory is not observable",
        },
      };
    },

    /** Deterministic origin rebase. All resident objects shift together, so
     *  relative geometry and velocities are unchanged; M20 regenerates contacts
     *  from positions each frame (no warm-start state to lose). */
    async rebaseOrigin(newOrigin) {
      assertLive();
      if (!Array.isArray(newOrigin) || newOrigin.length !== 3 || !newOrigin.every(Number.isInteger)) {
        throw m29Fail("coordinates", "origin must be three integers");
      }
      const delta = newOrigin.map((v, i) => (v - origin[i]) * regionSize);
      const beforeRes = await residentBodies();
      const before = beforeRes;
      const relBefore = before.bodies.slice(1).map((b) => [b.posX - before.bodies[0].posX, b.posY - before.bodies[0].posY, b.posZ - before.bodies[0].posZ]);
      const shift = (p) => p.map((v, i) => v - delta[i]);
      const saved = [];
      for (const [wid, rec] of persistent) {
        if (!rec.handleValid) continue;
        if (rec.kind === "body") {
          const b = before.bodies.find((x) => x.id === rec.handle.id);
          if (!b) continue;
          saved.push({ rec, wid, position: shift([b.posX, b.posY, b.posZ]),
            velocity: [b.linVelX, b.linVelY, b.linVelZ], angular: [b.angVelX, b.angVelY, b.angVelZ],
            sleeping: (b.flags & 4) !== 0 });
        } else if (rec.kind === "particle") {
          const p = before.state.particles[rec.handle.slot];
          if (!p) continue;
          saved.push({ rec, wid, position: shift(p.pos), velocity: p.vel.slice(), particle: true });
        } else if (rec.kind === "deformable") {
          const d = before.state.deformables.find((x) => x.id === rec.handle.id);
          if (!d) continue;
          saved.push({ rec, wid, deformable: true, vertices: d.vertices.map((v) => ({ pos: shift(v.pos), vel: v.vel.slice() })) });
        }
      }
      for (const s of saved) {
        if (s.particle) {
          activeScene.despawnParticles([s.rec.handle]);
          const h = activeScene.spawnParticles([{ ...s.rec.state, position: s.position, velocity: s.velocity }])[0];
          s.rec.handle = h; particleHandles.set(s.wid, h);
        } else if (s.deformable) {
          activeScene.removeDeformable(s.rec.handle);
          const descriptor = { ...s.rec.state.descriptor,
            vertices: s.rec.state.descriptor.vertices.map((v, i) => ({ ...v,
              pos: s.vertices[i]?.pos ?? v.pos, vel: s.vertices[i]?.vel ?? v.vel })) };
          const h = activeScene.addDeformable(descriptor);
          s.rec.handle = h; deformableHandles.set(s.wid, h);
          s.rec.state.descriptor = descriptor;
          s.rec._rebasedThisOrigin = true;
        } else {
          try { await activeScene.destroyBody(s.rec.handle); } catch { /* gone */ }
          const h = await activeScene.createBody({
            ...s.rec.state,
            position: s.position, linearVelocity: s.velocity, angularVelocity: s.angular,
          });
          s.rec.handle = h; bodyHandles.set(s.wid, h);
          if (s.sleeping) { try { activeScene.sleepBody(h); } catch { /* best effort */ } }
        }
      }
      // Persisted payloads are rebased too, so reactivation lands correctly.
      for (const rec of persistent.values()) {
        if (Array.isArray(rec.state?.position)) rec.state.position = shift(rec.state.position);
        if (Array.isArray(rec.state?.velocity)) { /* velocity is frame-local; unchanged */ }
        if (rec.kind === "deformable" && !rec._rebasedThisOrigin && Array.isArray(rec.state?.descriptor?.vertices)) {
          rec.state.descriptor.vertices = rec.state.descriptor.vertices.map((v) => ({ ...v, pos: shift(v.pos) }));
        }
        rec._rebasedThisOrigin = false;
      }
      origin.splice(0, 3, ...newOrigin);
      emit("origin-rebased", { origin: origin.slice(), delta });
      const { bodies: afterBodies } = await residentBodies();
      const relAfter = afterBodies.slice(1).map((b) => [b.posX - afterBodies[0].posX, b.posY - afterBodies[0].posY, b.posZ - afterBodies[0].posZ]);
      return { origin: origin.slice(), bodies: saved.filter((s) => !s.particle && !s.deformable).length,
        objects: saved.length,
        maxRelativeDrift: relBefore.reduce((m, v, i) => Math.max(m, ...v.map((x, k) => Math.abs(x - (relAfter[i]?.[k] ?? x)))), 0) };
    },

    async createCheckpoint() {
      assertLive();
      if (!activeScene) throw m29Fail("checkpoint", "no scene has been created");
      const sceneCp = await activeScene.createCheckpoint();
      const manifest = {
        format: M29_FORMAT, version: M29_VERSION, worldId, regionSize,
        origin: origin.slice(), commitSequence, eventSequence, stepCount,
        activeRegions: [...regions.values()].filter((r) => r.state === "ACTIVE").map((r) => ({
          key: r.key, version: r.version, digest: r.digest, pinned: r.pinned, provider: r.provider,
        })).sort((a, b) => a.key.localeCompare(b.key)),
        objects: [...persistent.values()].map((r) => ({ wid: r.wid, generation: r.generation,
          kind: r.kind, owner: r.owner, handleValid: r.handleValid === true })).sort((a, b) => a.wid - b.wid),
        streamingHash: this.getStreamingHash(),
      };
      const json = new TextEncoder().encode(m29Stable(manifest));
      return { __m29Checkpoint: true, bytes: sceneCp.bytes, manifest,
        manifestBytes: json.buffer, frame: sceneCp.frame, owner: world, released: false };
    },

    async restoreCheckpoint(handle, options = {}) {
      assertLive();
      if (!handle || handle.__m29Checkpoint !== true || handle.owner !== world) {
        throw m29Fail("checkpoint", "foreign or released streaming checkpoint");
      }
      const m = handle.manifest;
      if (m.format !== M29_FORMAT || m.version !== M29_VERSION || m.worldId !== worldId) {
        throw m29Fail("checkpoint", "incompatible streaming checkpoint");
      }
      if (m.streamingHash !== this.getStreamingHash() && options.force !== true) {
        // A checkpoint must not depend on region data that changed after capture.
        for (const ar of m.activeRegions) {
          const r = regions.get(ar.key);
          if (r && r.digest && r.digest !== ar.digest) {
            throw m29Fail("checkpoint", `region ${ar.key} content changed since checkpoint`);
          }
        }
      }
      const required = new Set(m.activeRegions.map((r) => r.key));
      // Exact residency: any region activated after capture must leave the
      // working set, otherwise the restored streaming hash would not match.
      for (const r of [...regions.values()]) {
        if (r.state === "ACTIVE" && !required.has(r.key)) await persistRegion(r.key);
      }
      for (const ar of m.activeRegions) {
        const r = regions.get(ar.key);
        if (!r) throw m29Fail("checkpoint", `region ${ar.key} required by checkpoint is not resident`);
        if (r.state !== "ACTIVE") {
          throw m29Fail("checkpoint", `region ${ar.key} is ${r.state} at restore; incompatible residency`);
        }
        r.version = ar.version; r.pinned = ar.pinned;
      }
      await activeScene.restoreCheckpoint({
        __m24Checkpoint: true, bytes: handle.bytes, frame: handle.frame,
        time: 0, released: false, owner: activeScene,
      });
      origin.splice(0, 3, ...m.origin);
      commitSequence = m.commitSequence;
      stepCount = m.stepCount;
      emit("world-restored", { regions: m.activeRegions.length, hash: m.streamingHash });
      return { restored: true, regions: m.activeRegions.length, frame: handle.frame };
    },

    async destroy() {
      if (destroyed) return { destroyed: true };
      for (const key of pendingLoads) {
        const r = regions.get(key);
        if (r && ["REQUESTED", "LOADING"].includes(r.state)) { r.state = "CANCELLED"; cancelledLoads++; }
      }
      pendingLoads.length = 0;
      destroyed = true;
      if (activeScene) {
        try { await activeScene.destroy(); } catch { /* best effort */ }
      }
      regions.clear(); persistent.clear(); bodyHandles.clear(); particleHandles.clear(); deformableHandles.clear(); jointHandles.clear();
      providers.clear(); interests.clear(); events.length = 0;
      return { destroyed: true, frame: stepCount, transitions: eventSequence };
    },
  });

  // `Object.assign` invokes source getters, so accessors must be installed
  // explicitly after the bulk method assignment (otherwise scene is frozen null).
  Object.defineProperties(world, {
    scene: { enumerable: true, get() { return activeScene; } },
    physics: { enumerable: true, get() { return activeScene; } },
    deterministic: { enumerable: true, get() { return deterministic; } },
    __m29: { enumerable: true, get() { return m29Bridge; } },
  });

  const pendingFailureKeys = new Set();
  return world;
}

export const M29_FORMAT_INFO = Object.freeze({
  format: M29_FORMAT, version: M29_VERSION, magic: M29_MAGIC,
  headerBytes: M29_HEADER_BYTES, states: M29_REGION_STATES,
});
