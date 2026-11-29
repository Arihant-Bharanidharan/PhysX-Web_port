// M28 â€” User-Defined WGSL Physics Kernels.
//
// This module is the *only* place where third-party WGSL is compiled and
// dispatched. It is deliberately a capability-based extension layer: user
// kernels receive read-only authoritative physics views plus private staged
// contribution buffers, user uniforms and user-owned state. Trusted engine
// pipelines apply those staged contributions to the authoritative GPU buffers
// in a fixed registration order. No raw GPUBuffer or bind-group handle is ever
// returned to the kernel author.
//
// Trust model: this is NOT a secure sandbox. WGSL may consume GPU time and
// memory within the configured limits and may read the physics views it was
// granted. It cannot form pointers into the private backend buffers because
// those are never bound, and it cannot write them because the generated
// bindings are read-only. There is no termination guarantee.

import { m28sValidate } from "./m28_wgsl_structural.js";

const M28_ENGINE_FORMAT = "physx-web-m28-kernel-engine-v1";
const M28_ENGINE_VERSION = 1;

export const M28_PHASES = Object.freeze([
  "before-forces",
  "force-contributions",
  "post-solve",
  "post-step",
]);

// Public, versioned ABI descriptions. Offsets below are f32/u32 WORD indices
// inside the documented WGSL structs â€” they are part of the published kernel
// contract. Private backend byte offsets are never exposed to kernel authors.
export const M28_ABI_VERSION = M28_ENGINE_VERSION;
export const M28_ABI = Object.freeze({
  format: M28_ENGINE_FORMAT,
  version: M28_ABI_VERSION,
  wordBytes: 4,
  structs: Object.freeze({
    M28RigidBody: Object.freeze({ strideWords: 22, fields: Object.freeze({
      posX: 0, posY: 1, posZ: 2, rotX: 3, rotY: 4, rotZ: 5, rotW: 6,
      linVelX: 7, linVelY: 8, linVelZ: 9,
      angVelX: 10, angVelY: 11, angVelZ: 12,
      invMass: 13, invInertiaXX: 14, invInertiaYY: 15, invInertiaZZ: 16,
      // Material view: friction/restitution live in the rigid-body record.
      staticFriction: 17, dynamicFriction: 18, restitution: 19,
      flags: 20, pad: 21,
    }) }),
    M28Particle: Object.freeze({ strideWords: 12, fields: Object.freeze({
      posX: 0, posY: 1, posZ: 2, posPad: 3,
      prevPosX: 4, prevPosY: 5, prevPosZ: 6, prevPad: 7,
      velX: 8, velY: 9, velZ: 10, velPad: 11,
    }) }),
    M28Vertex: Object.freeze({ strideWords: 9, fields: Object.freeze({
      posX: 0, posY: 1, posZ: 2, velX: 3, velY: 4, velZ: 5,
      invMass: 6, flags: 7, pad: 8,
    }) }),
    M28Contact: Object.freeze({ strideWords: 10, fields: Object.freeze({
      posX: 0, posY: 1, posZ: 2, normalX: 3, normalY: 4, normalZ: 5,
      separation: 6, targetSeparation: 7, flags: 8, reserved: 9,
    }) }),
    M28Global: Object.freeze({ strideWords: 8, fields: Object.freeze({
      dt: 0, time: 1, frame: 2, phaseFlags: 3, count: 4,
      capacity: 5, mode: 6, reserved: 7,
    }) }),
    M28Params: Object.freeze({ strideWords: 1, fields: Object.freeze({ value: 0 }) }),
    M28State: Object.freeze({ strideWords: 1, fields: Object.freeze({ value: 0 }) }),
  }),
  resources: Object.freeze({
    "rigid-bodies": "read", "rigid-forces": "write", "rigid-torques": "write",
    "particles": "read", "particle-forces": "write",
    "deformable-vertices": "read", "deformable-forces": "write",
    "contacts": "read", "user-params": "read", "user-state": "read-write",
    "fluid-pressure": "read", "fluid-divergence": "read", "fluid-velocity": "read",
    "fluid-velocity-v": "read", "fluid-velocity-w": "read", "fluid-scalar": "read",
    "fluid-particles": "read", "fluid-particle-velocity": "read", "fluid-flags": "read",
    "fluid-force": "write", "fluid-particle-force": "write", "fluid-heat-source": "write",
    "fluid-smoke-source": "write", "fluid-fuel-source": "write", "fluid-viscosity": "write",
  }),
  materialView: Object.freeze({
    source: "M28RigidBody",
    fields: Object.freeze(["staticFriction", "dynamicFriction", "restitution"]),
  }),
});

/** Generate the versioned WGSL prelude for a set of *normalized* resources.
 *  This is the exact prelude the engine prepends to kernel source; exposing it
 *  lets tooling and the TS declarations stay in lockstep with runtime code. */
export function m28GenerateWgslPrelude(resources = [], options = {}) {
  return m28BuildPrelude(resources, { workgroup: { x: 64, y: 1, z: 1 }, ...options });
}

// Stages owned by the built-in solver are intentionally not user-programmable.
const RESERVED_PHASES = Object.freeze([
  "prediction", "collision", "collision-detection", "contact", "constraint",
  "solver", "solve", "integration", "integrate", "broadphase", "narrowphase",
]);

const RESOURCE_DEFS = Object.freeze({
  "rigid-bodies": { access: "read", capacity: "rigid", stride: 88, type: "uniform-array" },
  "rigid-forces": { access: "write", capacity: "rigid", stride: 16, type: "vec4-array" },
  "rigid-torques": { access: "write", capacity: "rigid", stride: 16, type: "vec4-array" },
  "particles": { access: "read", capacity: "particles", stride: 48, type: "uniform-array" },
  "particle-forces": { access: "write", capacity: "particles", stride: 16, type: "vec4-array" },
  "deformable-vertices": { access: "read", capacity: "vertices", stride: 36, type: "uniform-array", targetRequired: true },
  "deformable-forces": { access: "write", capacity: "vertices", stride: 16, type: "vec4-array", targetRequired: true },
  "contacts": { access: "read", capacity: "contacts", stride: 40, type: "uniform-array" },
  "user-params": { access: "read", capacity: "params", stride: 4, type: "f32-array" },
  "user-state": { access: "read-write", capacity: "state", stride: 4, type: "f32-array" },
  // M30 fluid views. Authoritative state is strictly read-only; user kernels
  // write only to private staged buffers, which M30 validates and folds into
  // authoritative state at a trusted boundary. No GPUBuffer handle ever
  // reaches the kernel author.
  "fluid-pressure": { access: "read", capacity: "fluid-cells", stride: 4, type: "f32-array" },
  "fluid-divergence": { access: "read", capacity: "fluid-cells", stride: 4, type: "f32-array" },
  "fluid-velocity": { access: "read", capacity: "fluid-u", stride: 4, type: "f32-array" },
  "fluid-velocity-v": { access: "read", capacity: "fluid-u", stride: 4, type: "f32-array" },
  "fluid-velocity-w": { access: "read", capacity: "fluid-u", stride: 4, type: "f32-array" },
  "fluid-scalar": { access: "read", capacity: "fluid-cells", stride: 16, type: "vec4-array" },
  "fluid-particles": { access: "read", capacity: "fluid-particles", stride: 16, type: "vec4-array" },
  "fluid-particle-velocity": { access: "read", capacity: "fluid-particles", stride: 16, type: "vec4-array" },
  "fluid-flags": { access: "read", capacity: "fluid-cells", stride: 4, type: "u32-array" },
  // Staged user-writable fluid channels. These are engine-private buffers;
  // M30 consumes them through fluid.acceptKernelBuffer().
  "fluid-force": { access: "write", capacity: "fluid-cells", stride: 16, type: "vec4-array" },
  "fluid-particle-force": { access: "write", capacity: "fluid-particles", stride: 16, type: "vec4-array" },
  "fluid-heat-source": { access: "write", capacity: "fluid-cells", stride: 16, type: "vec4-array" },
  "fluid-smoke-source": { access: "write", capacity: "fluid-cells", stride: 16, type: "vec4-array" },
  "fluid-fuel-source": { access: "write", capacity: "fluid-cells", stride: 16, type: "vec4-array" },
  "fluid-viscosity": { access: "write", capacity: "fluid-cells", stride: 16, type: "vec4-array" },
});

const CHANNEL_RESOURCE = Object.freeze({
  "rigid.linearForce": "rigid-forces",
  "rigid.angularForce": "rigid-torques",
  "particle.force": "particle-forces",
  // fluid.materialProperty is an alias for the same staged viscosity array.
  "fluid.force": "fluid-force",
  "fluid.particleForce": "fluid-particle-force",
  "fluid.heatSource": "fluid-heat-source",
  "fluid.smokeSource": "fluid-smoke-source",
  "fluid.fuelSource": "fluid-fuel-source",
  "fluid.viscosity": "fluid-viscosity",
  "fluid.materialProperty": "fluid-viscosity",
});

const FLUID_OUTPUT_CHANNELS = new Set(Object.keys(CHANNEL_RESOURCE).filter((c) => c.startsWith("fluid.")));

const APPLY_WORD_OFFSETS = Object.freeze({
  "rigid-forces": { velWord: 7, stride: 22 },
  "rigid-torques": { velWord: 10, stride: 22 },
  "particle-forces": { velWord: 8, stride: 12 },
  "deformable-forces": { velWord: 3, stride: 9 },
});

const STRUCTS = {
  rigid: `
struct M28RigidBody {
  posX: f32, posY: f32, posZ: f32,
  rotX: f32, rotY: f32, rotZ: f32, rotW: f32,
  linVelX: f32, linVelY: f32, linVelZ: f32,
  angVelX: f32, angVelY: f32, angVelZ: f32,
  invMass: f32, invInertiaXX: f32, invInertiaYY: f32, invInertiaZZ: f32,
  staticFriction: f32, dynamicFriction: f32, restitution: f32,
  flags: u32, pad: u32,
};`,
  particles: `
struct M28Particle {
  posX: f32, posY: f32, posZ: f32, posPad: f32,
  prevPosX: f32, prevPosY: f32, prevPosZ: f32, prevPad: f32,
  velX: f32, velY: f32, velZ: f32, velPad: f32,
};`,
  vertex: `
struct M28Vertex {
  posX: f32, posY: f32, posZ: f32,
  velX: f32, velY: f32, velZ: f32,
  invMass: f32, flags: u32, pad: u32,
};`,
  contacts: `
struct M28Contact {
  posX: f32, posY: f32, posZ: f32,
  normalX: f32, normalY: f32, normalZ: f32,
  separation: f32, targetSeparation: f32,
  flags: u32, reserved: u32,
};`,
};

const APPLY_WGSL = `
struct M28ApplyMeta {
  capacity: u32,
  velWord: u32,
  stride: u32,
  scale: f32,
};
@group(0) @binding(0) var<storage, read_write> m28State: array<u32>;
@group(0) @binding(1) var<storage, read> m28Contribution: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> m28ApplyMeta: M28ApplyMeta;
@compute @workgroup_size(64)
fn m28Apply(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= m28ApplyMeta.capacity) { return; }
  let c = m28Contribution[i];
  let base = i * m28ApplyMeta.stride + m28ApplyMeta.velWord;
  let s = m28ApplyMeta.scale;
  m28State[base]      = bitcast<u32>(bitcast<f32>(m28State[base])      + c.x * s);
  m28State[base + 1u] = bitcast<u32>(bitcast<f32>(m28State[base + 1u]) + c.y * s);
  m28State[base + 2u] = bitcast<u32>(bitcast<f32>(m28State[base + 2u]) + c.z * s);
}`;

function m28HashSource(source) {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `sha1less:${(h >>> 0).toString(16).padStart(8, "0")}:${source.length}`;
}

function m28Fail(kind, message) {
  const e = new Error(`M28 ${kind}: ${message}`);
  e.name = "M28ValidationError";
  e.m28Kind = kind;
  return e;
}

function m28IsIdentifier(value) {
  return typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

function m28ValidateDispatch(dispatch, limits) {
  if (dispatch === "capacity") return { mode: "capacity", value: "capacity" };
  if (typeof dispatch === "number") {
    if (!Number.isInteger(dispatch) || dispatch < 0 || dispatch > limits.maxDispatchAxis) {
      throw m28Fail("dispatch limit", `dispatch ${dispatch} must be an integer in 0..${limits.maxDispatchAxis}`);
    }
    return { mode: "fixed", value: dispatch };
  }
  if (!Array.isArray(dispatch) || dispatch.length !== 3) throw m28Fail("manifest", "dispatch must be 'capacity', a number, or [x,y,z]");
  if (!dispatch.every((n) => Number.isInteger(n) && n >= 1)) throw m28Fail("manifest", "dispatch axes must be positive integers");
  if (dispatch.some((n) => n > limits.maxDispatchAxis)) throw m28Fail("dispatch limit", `axis ${dispatch.find((n) => n > limits.maxDispatchAxis)} exceeds limit ${limits.maxDispatchAxis}`);
  return { mode: "fixed", value: dispatch };
}

function m28DetectFeatures(source) {
  const blocked = [
    [/atomic\s*</, "atomic operations"],
    [/workgroupBarrier\s*\(/, "workgroup barriers"],
    [/texture\w*\s*<|textureSample|textureLoad/, "texture sampling"],
    [/\bf16\b/, "f16 type"],
    [/\bf64\b/, "f64 type"],
    [/subgroup\w*/, "subgroup operations"],
    [/\bvar\s*<\s*workgroup\b/, "workgroup address-space variables"],
    [/\bworkgroupUniformLoad\b/, "workgroup memory loads"],
    [/^\s*enable\s+/m, "WGSL enable directive"],
    [/^\s*requires\s+/m, "WGSL requires directive"],
    [/ptr\s*</, "pointer parameters"],
  ];
  for (const [re, label] of blocked) if (re.test(source)) throw m28Fail("unsupported feature", `${label} are not permitted in M28 kernels`);
}

/**
 * Structural bounded-execution validator for RESTRICTED_BOUNDED_WGSL.
 * This is NOT a full WGSL parser: it validates a conservative syntactic subset
 * whose loops have statically visible bounds and whose control flow is simple.
 * Established compilers (Naga/Tint) are not available in this repository/build
 * environment; their absence is recorded as a platform constraint, not hidden
 * by claiming a general termination guarantee. Only bounded algorithmic work
 * for this subset is asserted.
 */
function m28ValidateBounded(source, limits = {}) {
  const maxLoopBound = Number.isInteger(limits.maxBoundedLoop) ? limits.maxBoundedLoop : 4096;
  const issues = [];
  // Unbounded while/loop constructs are rejected in the restricted subset.
  if (/\bwhile\s*\(/.test(source)) issues.push("while loops are not in the restricted subset");
  if (/\bloop\s*\{/.test(source)) issues.push("loop constructs are not in the restricted subset");
  // For loops must have a literal/const upper bound (no runtime dispatch sizes).
  const forRe = /\bfor\s*\([^)]*?;\s*[^;]*?<\s*([0-9]+)[a-z0-9_]*u?\s*;/g;
  let m;
  const allFor = (source.match(/\bfor\s*\(/g) ?? []).length;
  let bounded = 0;
  while ((m = forRe.exec(source)) !== null) {
    bounded++;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n > maxLoopBound) issues.push(`loop bound ${n} exceeds ${maxLoopBound}`);
  }
  if (bounded !== allFor) issues.push(`${allFor - bounded} for-loop(s) lack a static literal bound`);
  if (/\bdiscard\b/.test(source)) issues.push("discard is not supported");
  if (/\bbreak\s+if\b/.test(source)) issues.push("break-if is not in the restricted subset");
  if (issues.length) throw m28Fail("bounded execution", issues.join("; "));
  return { loops: bounded, maxLoopBound };
}

function m28ValidateBindings(source, resources) {
  const declared = new Set([0]);
  for (const r of resources) declared.add(r.binding);
  const re = /@group\s*\(\s*(\d+)\s*\)\s*@binding\s*\(\s*(\d+)\s*\)/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    const group = Number(match[1]);
    const binding = Number(match[2]);
    if (group !== 0) throw m28Fail("binding", `group ${group} is not exposed; kernels may only use group 0`);
    if (!declared.has(binding)) throw m28Fail("binding", `binding ${binding} is not declared by the manifest`);
  }
  const known = new Set(resources.map((r) => r.name));
  for (const name of Object.keys(RESOURCE_DEFS)) {
    // Detect references to an authoritative/contribution variable the manifest
    // did not grant. The generated prelude is the only source of these names.
    const escaped = name.replace(/[-]/g, "\\-");
    const nameVar = {
      "rigid-bodies": "m28RigidBodies", "rigid-forces": "m28RigidForces",
      "rigid-torques": "m28RigidTorques", "particles": "m28Particles",
      "particle-forces": "m28ParticleForces", "deformable-vertices": "m28Vertices",
      "deformable-forces": "m28VertexForces", "contacts": "m28Contacts",
      "fluid-pressure": "m28FluidPressure", "fluid-divergence": "m28FluidDivergence",
      "fluid-velocity": "m28FluidVelocity", "fluid-velocity-v": "m28FluidVelocityV",
      "fluid-velocity-w": "m28FluidVelocityW", "fluid-scalar": "m28FluidScalar",
      "fluid-particles": "m28FluidParticles", "fluid-particle-velocity": "m28FluidParticleVelocity",
      "fluid-flags": "m28FluidFlags", "fluid-force": "m28FluidForce",
      "fluid-particle-force": "m28FluidParticleForce", "fluid-heat-source": "m28FluidHeatSource",
      "fluid-smoke-source": "m28FluidSmokeSource", "fluid-fuel-source": "m28FluidFuelSource",
      "fluid-viscosity": "m28FluidViscosity",
      "user-params": "m28Params", "user-state": "m28State",
    }[name];
    if (known.has(name) || !nameVar) continue;
    if (new RegExp(`\\b${nameVar}\\b`).test(source)) throw m28Fail("binding", `${nameVar} requires the '${escaped}' resource in the manifest`);
  }
}

function m28BuildPrelude(resources, params) {
  const lines = [`const M28_WORKGROUP: u32 = ${Math.max(1, params.workgroup.x)}u;`,
    `struct M28Global { dt: f32, time: f32, frame: u32, phaseFlags: u32, count: u32, capacity: u32, mode: u32, reserved: u32, };`,
    `@group(0) @binding(0) var<uniform> m28Global: M28Global;`];
  const structs = new Set();
  for (const r of resources) {
    const name = r.as;
    const def = RESOURCE_DEFS[r.name];
    if (r.name === "rigid-bodies") {
      structs.add("rigid");
      lines.push(`@group(0) @binding(${r.binding}) var<storage, read> ${name}: array<M28RigidBody>;`);
    } else if (r.name === "particles") {
      structs.add("particles");
      lines.push(`@group(0) @binding(${r.binding}) var<storage, read> ${name}: array<M28Particle>;`);
    } else if (r.name === "deformable-vertices") {
      structs.add("vertex");
      lines.push(`@group(0) @binding(${r.binding}) var<storage, read> ${name}: array<M28Vertex>;`);
    } else if (r.name === "contacts") {
      structs.add("contacts");
      lines.push(`@group(0) @binding(${r.binding}) var<storage, read> ${name}: array<M28Contact>;`);
    } else if (def.type === "vec4-array" || def.type === "u32-array" || def.type === "f32-array") {
      const element = def.type === "vec4-array" ? "vec4<f32>" : def.type === "u32-array" ? "u32" : "f32";
      const access = def.access === "read" ? "read" : "read_write";
      lines.push(`@group(0) @binding(${r.binding}) var<storage, ${access}> ${name}: array<${element}>;`);
    } else {
      lines.push(`@group(0) @binding(${r.binding}) var<storage, ${def.access === "read" ? "read" : "read_write"}> ${name}: array<f32>;`);
    }
  }
  return `${[...structs].map((k) => STRUCTS[k]).join("\n")}\n${lines.join("\n")}\n`;
}

function m28DefaultLimits(deviceLimits = {}) {
  const axisCap = deviceLimits.maxComputeWorkgroupsPerDimension ?? 65535;
  return {
    maxKernels: 32,
    maxDispatchAxis: Math.min(65535, axisCap),
    maxInvocations: Math.min(1 << 22, (deviceLimits.maxComputeInvocationsPerWorkgroup ?? 256) * axisCap),
    workgroupX: Math.min(256, deviceLimits.maxComputeWorkgroupSizeX ?? 256),
    workgroupY: Math.min(256, deviceLimits.maxComputeWorkgroupSizeY ?? 256),
    workgroupZ: Math.min(64, deviceLimits.maxComputeWorkgroupSizeZ ?? 64),
    maxUserStateBytes: 1 << 20,
    maxParamCount: 256,
    maxBufferBytes: deviceLimits.maxStorageBufferBindingSize ?? (1 << 27),
    maxSourceChars: 1 << 18,
    maxPhases: M28_PHASES.length,
  };
}

function m28SortKernels(kernels) {
  // Stable topological order (registration order is the tie-breaker). Cycles
  // are rejected by throwing. Dependencies on kernels that are not currently
  // present (e.g. a disabled or not-yet-registered kernel) are skipped so that
  // enable/disable remains isolated; ordering among present kernels is stable.
  const byId = new Map(kernels.map((k) => [k.id, k]));
  const state = new Map();
  const out = [];
  const stack = [];
  const visit = (k) => {
    if (state.get(k.id) === 2) return;
    if (state.get(k.id) === 1) throw m28Fail("dependency", `dependency cycle: ${[...stack, k.id].join(" -> ")}`);
    state.set(k.id, 1);
    stack.push(k.id);
    const deps = k.dependencies ?? k.manifest?.dependencies ?? [];
    for (const dep of deps) if (byId.has(dep)) visit(byId.get(dep));
    stack.pop();
    state.set(k.id, 2);
    out.push(k);
  };
  for (const k of kernels) visit(k);
  return out;
}

function m28CheckCycles(nodes) {
  // `nodes` maps id -> dependency id array. Detects cycles across all nodes,
  // including the proposed kernel, ignoring references to unknown ids.
  const state = new Map();
  const stack = [];
  const visit = (id) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) throw m28Fail("dependency", `dependency cycle: ${[...stack, id].join(" -> ")}`);
    state.set(id, 1);
    stack.push(id);
    for (const dep of nodes.get(id) ?? []) if (nodes.has(dep)) visit(dep);
    stack.pop();
    state.set(id, 2);
  };
  for (const id of nodes.keys()) visit(id);
}

export function m28CreateKernelEngine({ device, getContext, onEvent = () => {}, limits = {} }) {
  if (!device || typeof device.createComputePipeline !== "function") throw m28Fail("device", "a real GPUDevice is required");
  if (typeof getContext !== "function") throw m28Fail("context", "getContext() callback is required");
  const devLimits = device.limits ?? {};
  const cfgLimits = { ...m28DefaultLimits(devLimits), ...limits };
  const usage = globalThis.GPUBufferUsage;
  const kernels = new Map();
  const pipelineCache = new Map();
  const applyCache = new Map();
  const stats = {
    registered: 0, unregistered: 0, compiled: 0, cacheHits: 0, dispatches: 0,
    contributions: 0, skippedMissingTarget: 0, rejections: 0, compileMs: 0,
    dispatchMs: 0, deterministicRejections: 0, snapshots: 0, restores: 0,
  };
  let eventSink = null;
  let simulationMode = "fast";
  let destroyed = false;
  let sequence = 0;
  const events = [];

  const globalBuffer = device.createBuffer({
    label: "physx-web-m28-global", size: 32,
    usage: usage.UNIFORM | usage.COPY_DST,
  });
  const globalData = new ArrayBuffer(32);
  const globalF = new Float32Array(globalData);
  const globalU = new Uint32Array(globalData);

  function emit(action, detail) {
    // Deep-copy detail so curated event consumers cannot mutate live kernel
    // config/determinism objects through a shallow events slice.
    let safe = {};
    if (detail && typeof detail === "object") {
      try { safe = JSON.parse(JSON.stringify(detail)); } catch { safe = { ...detail }; }
    }
    const event = { type: "m28:kernel", sequence: sequence++, frame: getContext().frame ?? 0,
      action, ...safe };
    events.push(event);
    if (events.length > 4096) events.shift();
    try { eventSink?.(event); } catch { /* sinks must not break physics */ }
    try { onEvent(event); } catch { /* sinks must not break physics */ }
    return event;
  }

  function assertLive() {
    if (destroyed) throw m28Fail("lifecycle", "kernel engine has been destroyed");
  }

  function writeGlobal(ctx, phase, k) {
    const caps = ctx.capacities ?? {};
    // `count`/`capacity` describe the kernel's *first* resource so a guarded
    // kernel iterates exactly the live elements of the physics view it declared.
    const capName = RESOURCE_DEFS[k?.manifest?.resources?.[0]?.name]?.capacity ?? "rigid";
    const count = capName === "rigid" ? (ctx.counts?.rigid ?? caps.rigid ?? 0)
      : (resolveCapacity(capName, ctx) || 0);
    globalF[0] = ctx.dt ?? 0;
    globalF[1] = ctx.time ?? 0;
    globalU[2] = ctx.frame ?? 0;
    globalU[3] = M28_PHASES.indexOf(phase) + 1;
    globalU[4] = count;
    globalU[5] = Math.max(1, resolveCapacity(capName, ctx));
    globalU[6] = simulationMode === "deterministic" ? 1 : 0;
    globalU[7] = 0;
    device.queue.writeBuffer(globalBuffer, 0, globalData);
  }

  async function compileWithScope(label, module, entryPoint, pipelineLayout) {
    device.pushErrorScope("validation");
    let pipeline;
    let thrown = null;
    try {
      pipeline = device.createComputePipeline({
        label,
        layout: pipelineLayout,
        compute: { module, entryPoint },
      });
    } catch (e) { thrown = e; }
    const validation = await device.popErrorScope();
    if (validation || thrown) throw m28Fail("entry point", `${label}: ${validation?.message ?? thrown?.message ?? "unknown pipeline validation error"}`);
    return pipeline;
  }

  function normalizeManifest(incoming) {
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) throw m28Fail("manifest", "manifest must be an object");
    const { id, version, source, entryPoint, phase, phases, resources, outputs, dependencies, workgroupSize, dispatch } = incoming;
    if (!m28IsIdentifier(id)) throw m28Fail("manifest", "id must be a WGSL-style identifier");
    if (!Number.isInteger(version) || version < 1) throw m28Fail("manifest", "version must be a positive integer");
    if (typeof source !== "string" || source.length === 0) throw m28Fail("manifest", "source must be a non-empty string");
    if (source.length > cfgLimits.maxSourceChars) throw m28Fail("allocation limit", `source length ${source.length} exceeds ${cfgLimits.maxSourceChars}`);
    if (!m28IsIdentifier(entryPoint)) throw m28Fail("manifest", "entryPoint must be a WGSL-style identifier");
    const phaseList = Array.isArray(phases) ? phases : [phase];
    if (!phaseList.length || phaseList.length > cfgLimits.maxPhases) throw m28Fail("manifest", "at least one phase is required");
    for (const p of phaseList) {
      if (RESERVED_PHASES.includes(p)) throw m28Fail("phase", `${p} is reserved for the built-in solver`);
      if (!M28_PHASES.includes(p)) throw m28Fail("phase", `unsupported phase ${p}`);
    }
    if (new Set(phaseList).size !== phaseList.length) throw m28Fail("manifest", "duplicate phase");
    if (!Array.isArray(resources)) throw m28Fail("manifest", "resources must be an array");
    if (resources.length + 1 > 8) throw m28Fail("binding", "at most 7 kernel resources are supported");
    const usedNames = new Set();
    const usedVars = new Set(["m28Global"]);
    const normalized = resources.map((r, i) => {
      if (!r || typeof r !== "object") throw m28Fail("manifest", `resource ${i} must be an object`);
      const def = RESOURCE_DEFS[r.name];
      if (!def) throw m28Fail("resource permission", `unknown resource '${r.name}'`);
      if (usedNames.has(r.name)) throw m28Fail("resource permission", `duplicate resource '${r.name}'`);
      usedNames.add(r.name);
      const as = r.as ?? ({
        "rigid-bodies": "m28RigidBodies", "rigid-forces": "m28RigidForces",
        "rigid-torques": "m28RigidTorques", "particles": "m28Particles",
        "particle-forces": "m28ParticleForces", "deformable-vertices": "m28Vertices",
        "deformable-forces": "m28VertexForces", "contacts": "m28Contacts",
        "fluid-pressure": "m28FluidPressure", "fluid-divergence": "m28FluidDivergence",
        "fluid-velocity": "m28FluidVelocity", "fluid-velocity-v": "m28FluidVelocityV",
        "fluid-velocity-w": "m28FluidVelocityW", "fluid-scalar": "m28FluidScalar",
        "fluid-particles": "m28FluidParticles",
        "fluid-particle-velocity": "m28FluidParticleVelocity", "fluid-flags": "m28FluidFlags",
        "fluid-force": "m28FluidForce", "fluid-particle-force": "m28FluidParticleForce",
        "fluid-heat-source": "m28FluidHeatSource", "fluid-smoke-source": "m28FluidSmokeSource",
        "fluid-fuel-source": "m28FluidFuelSource", "fluid-viscosity": "m28FluidViscosity",
        "user-params": "m28Params", "user-state": "m28State",
      }[r.name]);
      if (!m28IsIdentifier(as)) throw m28Fail("resource permission", `invalid 'as' identifier for ${r.name}`);
      if (usedVars.has(as)) throw m28Fail("resource permission", `duplicate WGSL variable name ${as}`);
      usedVars.add(as);
      if (def.targetRequired && (typeof r.target !== "number" || r.target < 0)) {
        throw m28Fail("resource permission", `${r.name} requires an explicit numeric deformable target`);
      }
      return { name: r.name, as, target: r.target, binding: i + 1, access: def.access };
    });
    if (!Array.isArray(outputs)) throw m28Fail("manifest", "outputs must be an array");
    const out = outputs.map((o, i) => {
      if (!o || typeof o !== "object" || typeof o.channel !== "string") throw m28Fail("manifest", `output ${i} requires a channel`);
      const expected = CHANNEL_RESOURCE[o.channel] ?? (o.channel.startsWith("deformable.force.") ? "deformable-forces" : null);
      if (!expected) throw m28Fail("resource permission", `unknown output channel '${o.channel}'`);
      const res = normalized.find((r) => r.name === expected && (expected !== "deformable-forces" || r.target === o.target));
      if (!res) throw m28Fail("resource permission", `output ${o.channel} requires the '${expected}' resource${o.target !== undefined ? ` for target ${o.target}` : ""}`);
      return { channel: o.channel, target: o.target, resource: expected };
    });
    for (const r of normalized) {
      if ((r.name === "rigid-bodies" || r.name === "particles" || r.name === "deformable-vertices") && out.some((o) => o.resource === r.name)) {
        throw m28Fail("resource permission", "authoritative physics views are read-only and cannot be output channels");
      }
    }
    if (phaseList.includes("post-step") && out.length > 0) {
      throw m28Fail("phase", "post-step is a read-only observation phase and cannot declare output channels");
    }
    // M30 fluid writes are acceleration-stage contributions: they must be
    // staged before the fluid projection and are rejected at post-solve /
    // post-step where mutating authoritative velocity would break incompressibility.
    const fluidOutputs = out.filter((o) => FLUID_OUTPUT_CHANNELS.has(o.channel));
    if (fluidOutputs.length && phaseList.some((p) => p === "post-solve" || p === "post-step")) {
      throw m28Fail("phase", "fluid output channels are only valid in before-forces / force-contributions phases");
    }
    const deps = dependencies ?? [];
    if (!Array.isArray(deps) || !deps.every((d) => typeof d === "string")) throw m28Fail("manifest", "dependencies must be an array of kernel ids");
    if (deps.includes(id)) throw m28Fail("dependency", `kernel ${id} cannot depend on itself`);
    const wg = Array.isArray(workgroupSize) ? workgroupSize : [Number(workgroupSize) || 64];
    const w = [wg[0] ?? 64, wg[1] ?? 1, wg[2] ?? 1];
    if (!w.every((n) => Number.isInteger(n) && n >= 1)) throw m28Fail("workgroup size", "workgroup dimensions must be positive integers");
    if (w[0] > cfgLimits.workgroupX || w[1] > cfgLimits.workgroupY || w[2] > cfgLimits.workgroupZ) {
      throw m28Fail("workgroup size", `[${w}] exceeds device workgroup dimension limits`);
    }
    const invocations = w[0] * w[1] * w[2];
    if (invocations > (devLimits.maxComputeInvocationsPerWorkgroup ?? 256)) {
      throw m28Fail("workgroup size", `${invocations} invocations exceed device limit`);
    }
    const d = m28ValidateDispatch(dispatch ?? 0, cfgLimits);
    if (d.mode === "fixed" && typeof d.value === "number" && d.value > cfgLimits.maxDispatchAxis) {
      throw m28Fail("dispatch limit", `dispatch ${d.value} exceeds limit ${cfgLimits.maxDispatchAxis}`);
    }
    const paramCount = incoming.paramCount ?? 16;
    if (!Number.isInteger(paramCount) || paramCount < 0 || paramCount > cfgLimits.maxParamCount) {
      throw m28Fail("allocation limit", `paramCount ${paramCount} is outside 0..${cfgLimits.maxParamCount}`);
    }
    const stateBytes = incoming.stateBytes ?? 256;
    if (!Number.isInteger(stateBytes) || stateBytes < 0 || stateBytes > cfgLimits.maxUserStateBytes || stateBytes % 4 !== 0) {
      throw m28Fail("allocation limit", `stateBytes ${stateBytes} is invalid`);
    }
    if (paramCount > 0 && !normalized.some((r) => r.name === "user-params")) {
      // Params are accepted even if not read by the kernel; they live in the
      // engine-owned uniform region and can be updated for recording.
    }
    m28DetectFeatures(source);
    if (incoming.executionProfile === "RESTRICTED_BOUNDED_WGSL") {
      incoming.__boundedCheck = m28ValidateBounded(source, cfgLimits);
    }
    if (incoming.executionProfile === "DETERMINISTIC_WGSL" &&
        incoming.determinismPolicy === "fast-only") {
      throw m28Fail("deterministic mode", "DETERMINISTIC_WGSL cannot declare a fast-only policy");
    }
    m28ValidateBindings(source, normalized);
    // Structural bounded-profile validation is strictly additive: it rejects
    // the documented unsupported constructs but never replaces the GPU
    // compiler (authoritative for full WGSL validity) and never preempts the
    // feature / bounded-execution / binding diagnostics above. Native trusted
    // sources get the feature-only subset so invalid WGSL still reaches the
    // compiler; bounded profiles get the full structural subset.
    incoming.__structuralCheck = incoming.executionProfile === "RESTRICTED_BOUNDED_WGSL"
      ? m28sValidate(source, {
          maxBoundedLoop: cfgLimits.maxBoundedLoop,
          maxInvocations: devLimits.maxComputeInvocationsPerWorkgroup ?? 256,
        })
      : m28sValidate(source, { checks: ["forbidden"] });
    // Identity must cover the whole capability manifest, not just source text:
    // two kernels sharing source but declaring different phases/outputs/policy
    // must not be interchangeable across replays or checkpoints.
    const identity = [
      id, version, entryPoint,
      phaseList.slice().sort().join("|"),
      normalized.map((r) => `${r.name}:${r.as}:${r.target ?? ""}`).join("|"),
      out.map((o) => `${o.channel}:${o.target ?? ""}`).join("|"),
      deps.slice().sort().join("|"),
      `${w[0]}x${w[1]}x${w[2]}`,
      `${d.mode}:${JSON.stringify(d.value)}`,
      String(paramCount), String(stateBytes),
      incoming.determinismPolicy === "fast-only" ? "fast-only" : "deterministic-compatible",
    ].join("~");
    const digest = m28HashSource(`${source}\u0000${identity}`);
    return {
      id, version, source, entryPoint, phases: phaseList, resources: normalized,
      outputs: out, dependencies: deps, workgroup: { x: w[0], y: w[1], z: w[2] },
      dispatch: d, paramCount, stateBytes, digest,
      paramNames: Array.isArray(incoming.paramNames) ? incoming.paramNames.slice(0, paramCount) : null,
      config: incoming.config && typeof incoming.config === "object" ? { ...incoming.config } : {},
      claimDeterministic: incoming.deterministic === true,
      boundedCheck: incoming.__boundedCheck ?? null,
      structuralCheck: incoming.__structuralCheck ?? null,
      determinismPolicy: incoming.determinismPolicy === "fast-only" ? "fast-only" : "deterministic-compatible",
      executionProfile: ["TRUSTED_NATIVE_WGSL", "RESTRICTED_BOUNDED_WGSL", "DETERMINISTIC_WGSL"]
        .includes(incoming.executionProfile) ? incoming.executionProfile : "TRUSTED_NATIVE_WGSL",
      description: typeof incoming.description === "string" ? incoming.description : "",
    };
  }

  function classifyDeterminism(manifest) {
    // The manifest's `deterministic` flag is recorded for provenance but NEVER
    // trusted. Classification is structural: registration already rejected
    // atomics, barriers, textures, pointers, f16/f64, subgroup ops, undeclared
    // bindings, solver-stage execution and writes to authoritative views.
    // A kernel that declares a fast-only policy is incompatible with
    // deterministic mode. Read-only diagnostics and kernels whose staged
    // contributions are applied in fixed registration order are compatible.
    const reasons = [];
    if (manifest.determinismPolicy === "fast-only") reasons.push("declares fast-only policy");
    // Fluid staged writes pass through a GPU finite-validation readback whose
    // accept/drop branch is not part of the deterministic replay contract;
    // they are rejected in deterministic scene mode (fast mode is unaffected).
    if (manifest.outputs?.some((o) => FLUID_OUTPUT_CHANNELS.has(o.channel))) {
      reasons.push("fluid staged writes are not deterministic-replay compatible");
    }
    const deterministic = reasons.length === 0;
    return { deterministic, reasons, claimed: manifest.claimDeterministic,
      policy: manifest.determinismPolicy, basis: "STRUCTURAL_PHASE_READONLY_FIXED_ORDER" };
  }

  function canonicalChannel(channel) {
    // fluid.materialProperty and fluid.viscosity stage into the same array, so
    // they share a single-writer slot.
    return channel === "fluid.materialProperty" ? "fluid.viscosity" : channel;
  }

  function checkConflict(manifest, ignoreId = null) {
    for (const phase of manifest.phases) {
      for (const o of manifest.outputs) {
        const channel = canonicalChannel(o.channel);
        for (const [id, k] of kernels) {
          if (id === ignoreId || !k.enabled || !k.phases.includes(phase)) continue;
          for (const other of k.outputs) {
            if (canonicalChannel(other.channel) === channel && other.target === o.target) {
              throw m28Fail("conflict", `${phase}: ${id} already writes ${o.channel}${o.target !== undefined ? `[${o.target}]` : ""}`);
            }
          }
        }
      }
    }
  }

  async function ensurePipeline(manifest, ctx) {
    const key = `${manifest.digest}|${manifest.entryPoint}|${manifest.resources.map((r) => `${r.name}:${r.as}:${r.access}`).join(",")}`;
    if (pipelineCache.has(key)) { stats.cacheHits += 1; return pipelineCache.get(key); }
    const prelude = m28BuildPrelude(manifest.resources, manifest);
    const module = device.createShaderModule({ label: `physx-web-m28-${manifest.id}`, code: `${prelude}\n${manifest.source}` });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter((m) => m.type === "error");
    if (errors.length) throw m28Fail("WGSL compilation", errors.map((e) => `${e.lineNum}:${e.linePos} ${e.message}`).join("; "));
    const entries = [
      { binding: 0, visibility: globalThis.GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
    ];
    for (const r of manifest.resources) {
      entries.push({ binding: r.binding, visibility: globalThis.GPUShaderStage.COMPUTE,
        buffer: { type: r.access === "read" ? "read-only-storage" : "storage" } });
    }
    const layout = device.createBindGroupLayout({ label: `physx-web-m28-layout-${manifest.id}`, entries });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const started = performance.now();
    const pipeline = await compileWithScope(`physx-web-m28-${manifest.id}-pipeline`, module, manifest.entryPoint, pipelineLayout);
    stats.compileMs += performance.now() - started;
    stats.compiled += 1;
    const result = { pipeline, layout, prelude };
    pipelineCache.set(key, result);
    return result;
  }

  // Pipelines/bind-group layouts are cached by source+capability key. Evict any
  // entry no live kernel references so hot-reload loops don't accumulate GPU
  // pipeline objects indefinitely (per-kernel buffers are already destroyed).
  function prunePipelineCache() {
    const live = new Set();
    for (const k of kernels.values()) {
      const m = k.manifest;
      live.add(`${m.digest}|${m.entryPoint}|${m.resources.map((r) => `${r.name}:${r.as}:${r.access}`).join(",")}`);
    }
    for (const key of pipelineCache.keys()) if (!live.has(key)) pipelineCache.delete(key);
  }

  function getApplyPipeline(resource) {
    if (applyCache.has(resource)) return applyCache.get(resource);
    const stateLayout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: globalThis.GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 1, visibility: globalThis.GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: globalThis.GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
    ] });
    const pl = device.createPipelineLayout({ bindGroupLayouts: [stateLayout] });
    const pipeline = device.createComputePipeline({ label: `physx-web-m28-apply-${resource}`, layout: pl,
      compute: { module: device.createShaderModule({ code: APPLY_WGSL }), entryPoint: "m28Apply" } });
    const meta = device.createBuffer({ label: `physx-web-m28-apply-meta-${resource}`, size: 16, usage: usage.UNIFORM | usage.COPY_DST });
    const result = { pipeline, layout: stateLayout, meta };
    applyCache.set(resource, result);
    return result;
  }

  function resolveCapacity(name, ctx) {
    const caps = ctx.capacities ?? {};
    if (name === "rigid") return ctx.counts?.rigid ?? caps.rigid ?? 0;
    if (name === "particles") return caps.particles ?? 0;
    if (name === "vertices") return caps.vertices ?? 0;
    if (name === "contacts") return caps.contacts ?? 0;
    if (name === "fluid-cells" || name === "fluid-u" || name === "fluid-particles") {
      // M30's authoritative capacities are the source of truth when its
      // kernelResources() delegate is present; the backend-level numbers are a
      // fallback for older callers.
      const fluidCaps = ctx.buffers?.fluid?.capacities ?? {};
      return fluidCaps[name] ?? caps[name] ?? 0;
    }
    if (name === "params") return caps.params ?? 0;
    if (name === "state") return caps.state ?? 0;
    return 0;
  }

  function resourceKey(name, target) { return `${name}:${target ?? ""}`; }

  function contribCapacity(name, target, ctx) {
    const caps = ctx.capacities ?? {};
    const fluidCaps = ctx.buffers?.fluid?.capacities ?? {};
    if (name === "rigid-forces" || name === "rigid-torques") return Math.max(1, ctx.counts?.rigid ?? caps.rigid ?? 1);
    if (name === "particle-forces") return Math.max(1, caps.particles ?? 1);
    if (name === "deformable-forces") {
      const d = (ctx.buffers?.deformables ?? []).find((x) => x.id === target);
      return Math.max(1, d?.vertexCount ?? caps.vertices ?? 1);
    }
    if (name === "fluid-particle-force") return Math.max(1, fluidCaps["fluid-particles"] ?? caps["fluid-particles"] ?? 1);
    if (name.startsWith("fluid-")) return Math.max(1, fluidCaps["fluid-cells"] ?? caps["fluid-cells"] ?? 1);
    return 1;
  }

  function isStagedWrite(r) {
    // Only *writable* vec4 channels are staged. Fluid read views such as
    // fluid-scalar / fluid-particles / fluid-particle-velocity are also
    // vec4-array but are authoritative READ buffers and must never be replaced
    // by a private contribution buffer.
    const def = RESOURCE_DEFS[r.name];
    return def?.type === "vec4-array" && def.access === "write";
  }

  function ensureContribBuffers(k, ctx) {
    for (const r of k.manifest.resources) {
      // user-params / user-state are engine-owned per-kernel buffers; fluid
      // read views are bound directly from M30. Only writable vec4 staging.
      if (!isStagedWrite(r)) continue;
      const key = resourceKey(r.name, r.target);
      const cap = contribCapacity(r.name, r.target, ctx);
      const existing = k.contribBuffers.get(key);
      if (existing && existing.cap >= cap) continue;
      if (existing) { try { existing.buffer.destroy(); } catch { /* gone */ } }
      const buffer = device.createBuffer({
        label: `physx-web-m28-contrib-${k.id}-${key}`, size: Math.max(16, cap * 16),
        usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC,
      });
      k.contribBuffers.set(key, { buffer, cap });
    }
  }

  // Authoritative views / staged contribution buffers for BINDING.
  function resolveBuffer(resource, ctx, k) {
    // Writable vec4 channels bind the engine-private staged buffer; read-only
    // vec4 views (fluid-scalar etc.) bind M30's authoritative GPU buffer.
    if (isStagedWrite(resource)) return k?.contribBuffers.get(resourceKey(resource.name, resource.target))?.buffer ?? null;
    const buffers = ctx.buffers ?? {};
    if (resource.name === "rigid-bodies") return buffers.rigid ?? null;
    if (resource.name === "particles") return buffers.particles ?? null;
    if (resource.name === "deformable-vertices") return (buffers.deformables ?? []).find((d) => d.id === resource.target)?.vertexBuffer ?? null;
    if (resource.name === "contacts") return buffers.contacts ?? null;
    const fluidMap = {
      "fluid-pressure": "pressure", "fluid-divergence": "divergence",
      "fluid-velocity": "velocity", "fluid-velocity-v": "velocityV",
      "fluid-velocity-w": "velocityW", "fluid-scalar": "scalar",
      "fluid-particles": "particles", "fluid-particle-velocity": "particleVelocity",
      "fluid-flags": "flags",
    };
    if (fluidMap[resource.name]) return buffers.fluid?.[fluidMap[resource.name]] ?? null;
    return null;
  }

  // The engine-owned buffer a staged contribution is applied INTO.
  function authoritativeBuffer(resource, ctx) {
    if (resource.name === "rigid-forces" || resource.name === "rigid-torques") return ctx.buffers?.rigid ?? null;
    if (resource.name === "particle-forces") return ctx.buffers?.particles ?? null;
    if (resource.name === "deformable-forces") return (ctx.buffers?.deformables ?? []).find((d) => d.id === resource.target)?.vertexBuffer ?? null;
    return null;
  }

  async function dispatchKernel(k, phase, ctx) {
    ensureContribBuffers(k, ctx);
    let entry;
    try {
      entry = await ensurePipeline(k.manifest, ctx);
    } catch (error) {
      stats.rejections += 1;
      if (simulationMode === "deterministic") {
        k.enabled = false;
        stats.deterministicRejections += 1;
        emit("disable", { id: k.id, version: k.version, digest: k.digest, reason: "deterministic-invalid", detail: String(error.message ?? error) });
      }
      throw error;
    }
    const bindings = [{ binding: 0, resource: { buffer: globalBuffer } }];
    for (const r of k.manifest.resources) {
      let buffer = null;
      if (r.name === "user-params") buffer = k.paramsBuffer;
      else if (r.name === "user-state") buffer = k.stateBuffer;
      else buffer = resolveBuffer(r, ctx, k);
      if (!buffer) {
        stats.skippedMissingTarget += 1;
        return;
      }
      bindings.push({ binding: r.binding, resource: { buffer } });
    }
    const group = device.createBindGroup({ layout: entry.layout, entries: bindings });
    const capName = RESOURCE_DEFS[k.manifest.resources[0]?.name]?.capacity ?? "rigid";
    const capacity = Math.max(1, resolveCapacity(capName, ctx));
    if (capacity * 16 > cfgLimits.maxBufferBytes) throw m28Fail("dispatch limit", `capacity ${capacity} exceeds buffer binding limit`);
    const d = k.manifest.dispatch;
    let groups;
    if (d.mode === "capacity") {
      groups = [Math.max(1, Math.ceil(capacity / k.manifest.workgroup.x)), 1, 1];
    } else if (typeof d.value === "number") {
      groups = [Math.max(1, Math.ceil(d.value / k.manifest.workgroup.x)), 1, 1];
    } else {
      groups = d.value;
    }
    if (groups.some((n) => n > cfgLimits.maxDispatchAxis)) throw m28Fail("dispatch limit", `dispatch ${groups} exceeds axis limit`);
    const invocations = groups[0] * groups[1] * groups[2] * k.manifest.workgroup.x * k.manifest.workgroup.y * k.manifest.workgroup.z;
    if (invocations > cfgLimits.maxInvocations) throw m28Fail("dispatch limit", `${invocations} invocations exceed engine limit`);
    writeGlobal(ctx, phase, k);
    const enc = device.createCommandEncoder({ label: `physx-web-m28-${k.id}-${phase}` });
    const pass = enc.beginComputePass({ label: `physx-web-m28-${k.id}-${phase}` });
    pass.setPipeline(entry.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(groups[0], groups[1], groups[2]);
    pass.end();
    const started = performance.now();
    device.queue.submit([enc.finish()]);
    stats.dispatchMs += performance.now() - started;
    stats.dispatches += 1;
    if (k.manifest.outputs.length === 0) return;
    for (const o of k.manifest.outputs) {
      const res = k.manifest.resources.find((r) => r.name === o.resource && (o.resource !== "deformable-forces" || r.target === o.target));
      if (!res) continue;
      const contribution = resolveBuffer(res, ctx, k);
      if (!contribution) { stats.skippedMissingTarget += 1; continue; }
      const cap = contribCapacity(res.name, res.target, ctx);
      if (FLUID_OUTPUT_CHANNELS.has(o.channel)) {
        // Fluid staged writes are consumed only by M30, at a trusted boundary:
        // M30 validates the GPU buffer, runs a GPU finite check and folds the
        // contribution into authoritative fluid state before projection. M28
        // never applies a fluid channel directly and never exposes the buffer
        // handle to the kernel author.
        const fluid = ctx.buffers?.fluid;
        if (!fluid || typeof fluid.acceptKernelBuffer !== "function") {
          stats.skippedMissingTarget += 1;
          continue;
        }
        let result;
        try {
          result = fluid.acceptKernelBuffer(o.channel, contribution, cap, fluid.generation);
        } catch (error) {
          stats.rejections += 1;
          emit("fluid-write-rejected", { id: k.id, version: k.version, channel: o.channel,
            reason: String(error?.message ?? error) });
          continue;
        }
        if (result?.accepted === true) {
          stats.contributions += 1;
          emit("fluid-write-accepted", { id: k.id, version: k.version, channel: o.channel,
            generation: result.generation, count: result.count });
        } else {
          stats.rejections += 1;
          emit("fluid-write-rejected", { id: k.id, version: k.version, channel: o.channel,
            reason: result?.reason ?? "rejected by M30" });
        }
        continue;
      }
      const authoritative = authoritativeBuffer(res, ctx);
      if (!authoritative) { stats.skippedMissingTarget += 1; continue; }
      const apply = getApplyPipeline(res.name);
      const offsets = APPLY_WORD_OFFSETS[res.name];
      const metaAb = new ArrayBuffer(16);
      const mu = new Uint32Array(metaAb), mf = new Float32Array(metaAb);
      mu[0] = cap; mu[1] = offsets.velWord; mu[2] = offsets.stride;
      // Force-style phases treat the staged vec4 as an acceleration and
      // integrate it over dt. post-solve applies an instantaneous delta.
      mf[3] = (phase === "before-forces" || phase === "force-contributions") ? (ctx.dt ?? 0) : 1;
      device.queue.writeBuffer(apply.meta, 0, metaAb);
      const applyGroup = device.createBindGroup({ layout: apply.layout, entries: [
        { binding: 0, resource: { buffer: authoritative } },
        { binding: 1, resource: { buffer: contribution } },
        { binding: 2, resource: { buffer: apply.meta } },
      ] });
      const applyEnc = device.createCommandEncoder({ label: `physx-web-m28-apply-${k.id}-${o.channel}` });
      // Contribution staging was cleared before the user dispatch and is
      // consumed here. The clear for the next frame happens in clearContributions.
      const applyPass = applyEnc.beginComputePass();
      applyPass.setPipeline(apply.pipeline);
      applyPass.setBindGroup(0, applyGroup);
      applyPass.dispatchWorkgroups(Math.max(1, Math.ceil(cap / 64)));
      applyPass.end();
      device.queue.submit([applyEnc.finish()]);
      stats.contributions += 1;
    }
  }

  function clearContributions(k, ctx) {
    ensureContribBuffers(k, ctx);
    for (const r of k.manifest.resources) {
      if (!isStagedWrite(r)) continue;
      const entry = k.contribBuffers.get(resourceKey(r.name, r.target));
      if (!entry) continue;
      device.queue.writeBuffer(entry.buffer, 0, new Uint8Array(entry.cap * 16));
    }
  }

  async function runPhase(phase) {
    assertLive();
    if (!M28_PHASES.includes(phase)) throw m28Fail("phase", `unsupported phase ${phase}`);
    const ctx = getContext();
    const active = m28SortKernels([...kernels.values()].filter((k) => k.enabled && k.phases.includes(phase)));
    for (const k of active) clearContributions(k, ctx);
    for (const k of active) await dispatchKernel(k, phase, ctx);
    return active.length;
  }

  async function readKernelBuffer(k, which) {
    const buffer = which === "params" ? k.paramsBuffer : k.stateBuffer;
    const bytes = which === "params" ? k.manifest.paramCount * 4 : k.manifest.stateBytes;
    if (bytes === 0) return [];
    const staging = device.createBuffer({ size: Math.max(4, bytes), usage: usage.COPY_DST | usage.MAP_READ });
    const enc = device.createCommandEncoder({ label: `physx-web-m28-read-${which}` });
    enc.copyBufferToBuffer(buffer, 0, staging, 0, bytes);
    device.queue.submit([enc.finish()]);
    await staging.mapAsync(globalThis.GPUMapMode.READ);
    const values = Array.from(new Float32Array(staging.getMappedRange(0, bytes).slice(0)));
    staging.unmap();
    staging.destroy();
    return values;
  }

  const engine = {
    __m28KernelEngine: true,
    format: M28_ENGINE_FORMAT,
    version: M28_ENGINE_VERSION,
    phases: M28_PHASES,
    limits: { ...cfgLimits },

    setSimulationMode(mode) {
      if (mode !== "fast" && mode !== "deterministic") throw m28Fail("mode", `unknown simulation mode ${mode}`);
      simulationMode = mode;
      const invalid = [...kernels.values()].filter((k) => k.enabled && !k.determinism.deterministic);
      if (mode === "deterministic" && invalid.length) {
        for (const k of invalid) {
          k.enabled = false;
          stats.deterministicRejections += 1;
          emit("disable", { id: k.id, version: k.version, digest: k.digest, reason: "deterministic-mode-incompatible" });
        }
        throw m28Fail("deterministic mode", `non-conforming kernels disabled: ${invalid.map((k) => k.id).join(", ")}`);
      }
      return { mode: simulationMode, activeKernels: [...kernels.values()].filter((k) => k.enabled).length };
    },

    getSimulationMode() { return simulationMode; },

    setEventSink(fn) {
      if (fn !== null && typeof fn !== "function") throw m28Fail("event", "event sink must be a function or null");
      eventSink = fn;
    },
    getEvents() { return events.slice(); },
    clearEvents() { events.length = 0; },

    async registerPhysicsKernel(manifest, options = {}) {
      assertLive();
      if (kernels.size >= cfgLimits.maxKernels) throw m28Fail("allocation limit", `kernel limit ${cfgLimits.maxKernels} reached`);
      const m = normalizeManifest(manifest);
      if (kernels.has(m.id) && !options.replace) throw m28Fail("identity", `${m.id} is already registered; use replacePhysicsKernel for explicit replacement`);
      // Validate replacement identity BEFORE allocating any GPU resources: a
      // rejected same-version reload must have no allocation side effects.
      const oldKernel = options.replace ? kernels.get(m.id) : null;
      if (options.replace && oldKernel && oldKernel.version === m.version) {
        throw m28Fail("identity", `replacement must change version (currently ${m.version})`);
      }
      const graph = new Map();
      for (const [id, existing] of kernels) graph.set(id, existing.manifest.dependencies);
      graph.set(m.id, m.dependencies);
      m28CheckCycles(graph);
      // A transactional replacement supersedes the old kernel's writes; it must
      // not be blocked by a conflict with itself.
      checkConflict(m, options.replace ? m.id : null);
      if (simulationMode === "deterministic" && !classifyDeterminism(m).deterministic) {
        stats.deterministicRejections += 1;
        throw m28Fail("deterministic mode", `${m.id} is not deterministic-compatible`);
      }
      const det = classifyDeterminism(m);
      const stateBuffer = device.createBuffer({ label: `physx-web-m28-state-${m.id}`,
        size: Math.max(4, m.stateBytes), usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC });
      const paramsBuffer = device.createBuffer({ label: `physx-web-m28-params-${m.id}`,
        size: Math.max(4, m.paramCount * 4), usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC });
      const ctx = getContext();
      const k = {
        id: m.id, version: m.version, digest: m.digest, manifest: m,
        phases: m.phases, outputs: m.outputs, dependencies: m.dependencies,
        determinism: det, enabled: options.enable !== false,
        stateBuffer, paramsBuffer, contribBuffers: new Map(), registeredAt: performance.now(),
      };
      try {
        ensureContribBuffers(k, ctx);
        await ensurePipeline(k.manifest, ctx);
      } catch (error) {
        stateBuffer.destroy(); paramsBuffer.destroy();
        for (const entry of k.contribBuffers.values()) { try { entry.buffer.destroy(); } catch { /* gone */ } }
        throw error;
      }
      if (oldKernel) {
        oldKernel.stateBuffer.destroy(); oldKernel.paramsBuffer.destroy();
        for (const entry of oldKernel.contribBuffers.values()) { try { entry.buffer.destroy(); } catch { /* gone */ } }
        oldKernel.contribBuffers.clear();
      }
      kernels.set(m.id, k);
      prunePipelineCache();
      stats.registered += 1;
      emit(options.replace ? "replace" : "register", { id: m.id, version: m.version, digest: m.digest,
        phases: m.phases.slice(), determinism: det, config: m.config,
        paramNames: m.paramNames, stateBytes: m.stateBytes });
      return { id: m.id, version: m.version, digest: m.digest, phases: m.phases.slice(),
        deterministic: det.deterministic, determinismBasis: det.basis, stateful: m.stateBytes > 0 };
    },

    async replacePhysicsKernel(id, manifest) {
      assertLive();
      if (!kernels.has(id)) throw m28Fail("identity", `${id} is not registered`);
      if (!manifest || manifest.id !== id) {
        throw m28Fail("identity", `replacement manifest id must match ${id}`);
      }
      return engine.registerPhysicsKernel(manifest, { replace: true });
    },

    configurePhysicsKernel(id, config) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      if (!config || typeof config !== "object") throw m28Fail("manifest", "config must be an object");
      k.manifest.config = { ...config };
      emit("configure", { id, version: k.version, digest: k.digest, config: k.manifest.config });
      return { id, version: k.version, config: { ...k.manifest.config } };
    },

    enablePhysicsKernel(id) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      if (k.enabled) return { id, enabled: true };
      if (simulationMode === "deterministic" && !k.determinism.deterministic) {
        throw m28Fail("deterministic mode", `${id} is not deterministic-compatible`);
      }
      // Registration only checks conflicts against *enabled* kernels, so two
      // kernels registered while disabled can become conflicting later. Re-check
      // at enable time to preserve the single-writer-per-channel invariant.
      checkConflict(k.manifest, k.id);
      k.enabled = true;
      emit("enable", { id, version: k.version, digest: k.digest });
      return { id, enabled: true };
    },

    disablePhysicsKernel(id) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      if (!k.enabled) return { id, enabled: false };
      k.enabled = false;
      emit("disable", { id, version: k.version, digest: k.digest, reason: "explicit" });
      return { id, enabled: false };
    },

    updatePhysicsKernelParams(id, params) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      const n = k.manifest.paramCount;
      let values;
      if (Array.isArray(params)) values = params;
      else if (params && typeof params === "object" && k.manifest.paramNames) {
        values = k.manifest.paramNames.map((name) => params[name] ?? 0);
      } else throw m28Fail("params", "params must be an array or a named object when paramNames are declared");
      if (values.length > n) throw m28Fail("params", `${values.length} parameters exceed declared count ${n}`);
      if (!values.every((x) => Number.isFinite(x))) throw m28Fail("params", "all parameters must be finite numbers");
      const data = new Float32Array(Math.max(1, n));
      values.forEach((v, i) => { data[i] = Math.fround(v); });
      device.queue.writeBuffer(k.paramsBuffer, 0, data);
      emit("params", { id, version: k.version, digest: k.digest, params: Array.from(data) });
      return { id, count: values.length };
    },

    async setKernelState(id, values) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      if (!Array.isArray(values) || values.length * 4 > k.manifest.stateBytes) throw m28Fail("state", "state exceeds declared stateBytes");
      if (!values.every((x) => Number.isFinite(x))) throw m28Fail("state", "state values must be finite numbers");
      const data = new Float32Array(Math.max(1, k.manifest.stateBytes / 4));
      values.forEach((v, i) => { data[i] = Math.fround(v); });
      device.queue.writeBuffer(k.stateBuffer, 0, data);
      emit("state", { id, version: k.version, digest: k.digest, state: Array.from(data) });
      return { id, words: values.length };
    },

    async getKernelState(id) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      return readKernelBuffer(k, "state");
    },
    async getKernelParams(id) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      return readKernelBuffer(k, "params");
    },

    unregisterPhysicsKernel(id) {
      assertLive();
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      // Removing a prerequisite silently would leave dependents believing their
      // ordering constraint still holds. Reject while dependents are registered.
      const dependents = [...kernels.values()].filter((other) => other.id !== id && other.dependencies.includes(id));
      if (dependents.length) {
        throw m28Fail("dependency", `${id} is required by ${dependents.map((d) => d.id).join(", ")}`);
      }
      k.stateBuffer.destroy(); k.paramsBuffer.destroy();
      for (const entry of k.contribBuffers.values()) { try { entry.buffer.destroy(); } catch { /* gone */ } }
      k.contribBuffers.clear();
      kernels.delete(id);
      prunePipelineCache();
      stats.unregistered += 1;
      emit("unregister", { id, version: k.version, digest: k.digest });
      return { id, removed: true };
    },

    listPhysicsKernels() {
      return [...kernels.values()].map((k) => ({
        id: k.id, version: k.version, digest: k.digest, phases: k.manifest.phases.slice(),
        enabled: k.enabled, deterministic: k.determinism.deterministic,
        determinismBasis: k.determinism.basis, stateful: k.manifest.stateBytes > 0,
        outputs: k.manifest.outputs.map((o) => ({ ...o })),
        dependencies: k.manifest.dependencies.slice(), description: k.manifest.description,
      }));
    },

    inspectPhysicsKernel(id) {
      const k = kernels.get(id);
      if (!k) throw m28Fail("identity", `${id} is not registered`);
      return {
        id: k.id, version: k.version, digest: k.digest, phases: k.manifest.phases.slice(),
        enabled: k.enabled, determinism: { ...k.determinism },
        claimedDeterministic: k.manifest.claimDeterministic,
        resources: k.manifest.resources.map((r) => ({ name: r.name, as: r.as, binding: r.binding, access: r.access, target: r.target })),
        outputs: k.manifest.outputs.map((o) => ({ ...o })),
        entryPoint: k.manifest.entryPoint, workgroupSize: [k.manifest.workgroup.x, k.manifest.workgroup.y, k.manifest.workgroup.z],
        dispatch: k.manifest.dispatch.mode === "capacity" ? "capacity" : k.manifest.dispatch.value,
        paramCount: k.manifest.paramCount, stateBytes: k.manifest.stateBytes,
        config: { ...k.manifest.config }, dependencies: k.manifest.dependencies.slice(),
      };
    },

    getKernelStats() { return { ...stats, registeredNow: kernels.size, events: events.length }; },

    getDiagnostics() {
      return {
        format: M28_ENGINE_FORMAT, mode: simulationMode, limits: { ...cfgLimits },
        kernels: engine.listPhysicsKernels(), stats: { ...stats },
        trustModel: "CAPABILITY_BASED_NOT_SECURE_SANDBOX",
        pipelineContract: M28_PHASES.slice(),
        reservedPhases: RESERVED_PHASES.slice(),
      };
    },

    runPhase,

    // Fast-path guard: true only when at least one enabled kernel targets the
    // phase. The backend calls this before touching M28 so the FAST path stays
    // byte-identical when no kernels are enabled.
    hasActiveKernels(phase) {
      if (!M28_PHASES.includes(phase)) return false;
      for (const k of kernels.values()) if (k.enabled && k.phases.includes(phase)) return true;
      return false;
    },

    async snapshotState() {
      assertLive();
      stats.snapshots += 1;
      const list = [];
      for (const k of kernels.values()) {
        list.push({
          id: k.id, version: k.version, digest: k.digest, enabled: k.enabled,
          phases: k.manifest.phases.slice(), config: { ...k.manifest.config },
          determinism: k.determinism,
          params: k.manifest.paramCount ? await readKernelBuffer(k, "params") : [],
          state: k.manifest.stateBytes ? await readKernelBuffer(k, "state") : [],
        });
      }
      return { format: M28_ENGINE_FORMAT, version: M28_ENGINE_VERSION, kernels: list };
    },

    async restoreState(snapshot) {
      assertLive();
      if (!snapshot || snapshot.format !== M28_ENGINE_FORMAT || snapshot.version !== M28_ENGINE_VERSION) {
        throw m28Fail("checkpoint", "incompatible M28 kernel state snapshot");
      }
      if (!Array.isArray(snapshot.kernels)) throw m28Fail("checkpoint", "snapshot kernels must be an array");
      // Validate the ENTIRE snapshot before mutating any live kernel state, so a
      // rejected checkpoint changes nothing (the backend also rolls back GPU state).
      const staged = [];
      for (const item of snapshot.kernels) {
        const k = kernels.get(item?.id);
        if (!k) throw m28Fail("checkpoint", `kernel ${item?.id} from snapshot is not registered`);
        if (k.version !== item.version || k.digest !== item.digest) {
          throw m28Fail("checkpoint", `kernel ${item.id} identity/version/digest mismatch â€” incompatible checkpoint rejected`);
        }
        // A checkpoint must never enable a non-conforming kernel in a
        // deterministic scene: restore must honour the same policy as enable().
        if (item.enabled === true && simulationMode === "deterministic" && !k.determinism.deterministic) {
          throw m28Fail("deterministic mode", `checkpoint would enable non-deterministic kernel ${item.id}`);
        }
        const params = item.params ?? [];
        const state = item.state ?? [];
        for (const v of params.slice(0, k.manifest.paramCount)) {
          if (!Number.isFinite(v)) throw m28Fail("checkpoint", `${item.id}: non-finite recorded parameter`);
        }
        for (const v of state.slice(0, Math.ceil(k.manifest.stateBytes / 4))) {
          if (!Number.isFinite(v)) throw m28Fail("checkpoint", `${item.id}: non-finite recorded state word`);
        }
        staged.push({ k, item });
      }
      for (const { k, item } of staged) {
        k.enabled = item.enabled === true;
        k.manifest.config = { ...(item.config ?? {}) };
        if (k.manifest.paramCount) {
          const data = new Float32Array(Math.max(1, k.manifest.paramCount));
          (item.params ?? []).slice(0, k.manifest.paramCount).forEach((v, i) => { if (Number.isFinite(v)) data[i] = Math.fround(v); });
          device.queue.writeBuffer(k.paramsBuffer, 0, data);
        }
        if (k.manifest.stateBytes) {
          const data = new Float32Array(Math.max(1, k.manifest.stateBytes / 4));
          (item.state ?? []).slice(0, data.length).forEach((v, i) => { if (Number.isFinite(v)) data[i] = Math.fround(v); });
          device.queue.writeBuffer(k.stateBuffer, 0, data);
        }
      }
      // Restored enablement must still satisfy the single-writer invariant.
      for (const k of kernels.values()) if (k.enabled) checkConflict(k.manifest, k.id);
      stats.restores += 1;
      emit("restore", { ids: snapshot.kernels.map((k) => k.id) });
      return { restored: snapshot.kernels.length };
    },

    applyRecordedEvents(recorded) {
      assertLive();
      if (!Array.isArray(recorded)) throw m28Fail("replay", "recorded kernel events must be an array");
      for (const ev of recorded) {
        if (!ev || ev.action === undefined) throw m28Fail("replay", "malformed kernel event");
        if ("source" in ev || "code" in ev || "wgsl" in ev) {
          throw m28Fail("replay", "untrusted imported shader source rejected");
        }
        if (typeof ev.id !== "string") throw m28Fail("replay", "kernel event is missing an id");
        const k = kernels.get(ev.id);
        if (!k) throw m28Fail("replay", `strict replay requires a pre-registered trusted kernel ${ev.id}`);
        if (!Number.isInteger(ev.version) || ev.version !== k.version) {
          throw m28Fail("replay", `${ev.id}: missing or mismatched recorded version`);
        }
        if (typeof ev.digest !== "string" || ev.digest !== k.digest) {
          throw m28Fail("replay", `${ev.id}: missing or mismatched recorded source digest`);
        }
        if (ev.action === "register" || ev.action === "replace") continue; // identity verified above
        if (ev.action === "enable") engine.enablePhysicsKernel(ev.id);
        else if (ev.action === "disable") engine.disablePhysicsKernel(ev.id);
        else if (ev.action === "configure") engine.configurePhysicsKernel(ev.id, ev.config ?? {});
        else if (ev.action === "params") {
          const count = k.manifest.paramCount;
          const values = (ev.params ?? []).slice(0, count);
          if (!values.every(Number.isFinite)) throw m28Fail("replay", `${ev.id}: non-finite recorded parameter`);
          const data = new Float32Array(Math.max(1, count));
          values.forEach((v, i) => { data[i] = Math.fround(v); });
          device.queue.writeBuffer(k.paramsBuffer, 0, data);
        } else if (ev.action === "state") {
          const values = (ev.state ?? []).slice(0, Math.ceil(k.manifest.stateBytes / 4));
          if (!values.every(Number.isFinite)) throw m28Fail("replay", `${ev.id}: non-finite recorded state word`);
          const data = new Float32Array(Math.max(1, k.manifest.stateBytes / 4));
          values.forEach((v, i) => { data[i] = Math.fround(v); });
          device.queue.writeBuffer(k.stateBuffer, 0, data);
        } else if (ev.action === "unregister") engine.unregisterPhysicsKernel(ev.id);
        else throw m28Fail("replay", `unknown kernel event action ${ev.action}`);
      }
      return { applied: recorded.length };
    },

    onDeviceLost() {
      destroyed = true;
      for (const k of kernels.values()) {
        try { k.stateBuffer.destroy(); k.paramsBuffer.destroy(); } catch { /* already gone */ }
        for (const entry of k.contribBuffers.values()) { try { entry.buffer.destroy(); } catch { /* gone */ } }
        k.contribBuffers.clear();
      }
      kernels.clear();
      pipelineCache.clear();
      applyCache.clear();
      // destroy() short-circuits once `destroyed` is set, so release the shared
      // uniform buffer here too (idempotent via try/catch).
      try { globalBuffer.destroy(); } catch { /* already gone */ }
    },

    destroy() {
      if (destroyed) return;
      engine.onDeviceLost();
      try { globalBuffer.destroy(); } catch { /* already gone */ }
    },
  };

  return engine;
}
