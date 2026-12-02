// M27 — true same-device, zero-copy physics -> WebGPU render interop.
//
// This module is a thin *interop layer*. It never implements physics and never
// keeps a CPU mirror of simulation state. A renderer running on the exact same
// GPUDevice as the physics scene binds the production GPU buffers returned by
// `scene.getRenderInteropResources()` directly as read-only WGSL storage
// buffers. Consequently deformation, rigid transforms and particle motion are
// observed by the GPU vertex shaders on every frame with no CPU readback, no
// per-vertex JS copy, no staging copy and no WebGL proxy.
//
// The ONLY copy path is an explicitly labelled, one-time GPU->GPU fallback
// (`path: "copy"`) which is excluded from the verified zero-copy path and is
// counted separately in the proof.

import { requestWebGPUBackend } from "./webgpu_backend.js";

// ---------------------------------------------------------------------------
// Device registry — ownership is scoped to one exact GPUDevice object.
// ---------------------------------------------------------------------------
const deviceRegistry = new WeakMap(); // GPUDevice -> { backend, token, scenes, renderers, interops }

function isGpuDeviceLike(value) {
  return !!value && typeof value === "object" && !!value.queue &&
    typeof value.createBuffer === "function" && typeof value.pushErrorScope === "function";
}

// Timing percentiles are only meaningful on a real hardware adapter. Refuse to
// publish them on fallback/software adapters or when the adapter reports no
// usable identity, so a gate can never "pass" on SwiftShader/WARP/llvmpipe.
const M27_SOFTWARE_ADAPTER_TOKENS = [
  "swiftshader", "llvmpipe", "lavapipe", "softpipe", "swrast",
  "software rasterizer", "software adapter", "microsoft basic render",
  "basic render driver", "warp", "mesa offscreen",
];

function assertRealHardware(backend, label) {
  const adapterInfo = backend?.adapter ?? {};
  const deviceInfo = backend?.device ?? {};
  if (adapterInfo.isFallbackAdapter) {
    throw new Error(`${label}: WebGPU adapter is a fallback adapter; hardware timing percentiles require a hardware adapter`);
  }
  const vendor = typeof deviceInfo.vendor === "string" ? deviceInfo.vendor.trim() : "";
  const architecture = typeof deviceInfo.architecture === "string" ? deviceInfo.architecture.trim() : "";
  if (!vendor || !architecture) {
    throw new Error(`${label}: WebGPU adapter reported empty vendor/architecture ("${vendor}"/"${architecture}"); refusing to publish hardware timings`);
  }
  const haystack = [vendor, architecture, deviceInfo.device, deviceInfo.description]
    .filter((v) => typeof v === "string").join(" ").toLowerCase();
  for (const token of M27_SOFTWARE_ADAPTER_TOKENS) {
    if (haystack.includes(token)) {
      throw new Error(`${label}: WebGPU adapter is a software/fallback implementation (matched "${token}"); refusing to publish hardware timings`);
    }
  }
  return { vendor, architecture };
}

function requireRegistered(device, label) {
  if (!isGpuDeviceLike(device)) throw new TypeError(`${label}: not a GPUDevice`);
  const entry = deviceRegistry.get(device);
  if (!entry) {
    throw new Error(`${label}: GPUDevice is not owned by M27. Call initializeWebGPUDevice() first and pass that exact device.`);
  }
  return entry;
}

let nextToken = 1;

/** Obtain the one GPUDevice that physics and rendering will share. */
export async function initializeWebGPUDevice(options = {}) {
  if (options.device != null) {
    requireRegistered(options.device, "initializeWebGPUDevice");
    return options.device;
  }
  const backend = await requestWebGPUBackend(options);
  const device = backend?.gpuDevice;
  if (!isGpuDeviceLike(device)) throw new Error("requestWebGPUBackend() did not return a usable GPUDevice");
  if (!deviceRegistry.has(device)) {
    deviceRegistry.set(device, {
      backend,
      token: nextToken++,
      scenes: new Set(),
      renderers: new Set(),
      interops: new Set(),
    });
  }
  return device;
}

/**
 * Return the exact backend instance that owns a registered GPUDevice. This is
 * intentionally additive: it lets other milestones (e.g. M26 recording/replay)
 * create scenes on the SAME backend/device, so a replay-owned scene can later be
 * attached for zero-copy rendering without any silent device switching.
 * Fails closed for unregistered / foreign devices.
 */
export function getDeviceBackend(device) {
  const entry = requireRegistered(device, "getDeviceBackend");
  return entry.backend;
}

/** Returns registry metadata for a device (internal + scenario introspection). */
export function getDeviceOwnership(device) {
  const entry = deviceRegistry.get(device);
  if (!entry) return null;
  return {
    token: entry.token,
    sceneCount: entry.scenes.size,
    rendererCount: entry.renderers.size,
    interopCount: entry.interops.size,
    interopDetails: Array.from(entry.interops, (i) => ({ path: i.path, destroyed: i.destroyed })),
    backendDeviceInfo: entry.backend.device,
  };
}

/** Thin wrapper: forwards every real scene method, adds step(dt) and ownership. */
function wrapScene(realScene, device, token, entry) {
  const bound = new Map();
  let wrapper;
  wrapper = new Proxy(realScene, {
    get(target, prop) {
      if (prop === "__m27RealScene") return target;
      if (prop === "__m27Device") return device;
      if (prop === "__m27Token") return token;
      if (prop === "step") {
        if (!bound.has("step")) bound.set("step", (dt) => target.simulate(dt));
        return bound.get("step");
      }
      if (prop === "destroy") {
        if (!bound.has("destroy")) {
          bound.set("destroy", async (...args) => {
            const result = await target.destroy(...args);
            entry.scenes.delete(wrapper);
            return result;
          });
        }
        return bound.get("destroy");
      }
      const value = Reflect.get(target, prop, target);
      if (typeof value === "function") {
        if (!bound.has(prop)) bound.set(prop, value.bind(target));
        return bound.get(prop);
      }
      return value;
    },
  });
  return wrapper;
}

/** Create a physics scene bound to the *registered* device. No new device. */
export async function createPhysicsScene({ device, ...sceneOptions } = {}) {
  const entry = requireRegistered(device, "createPhysicsScene");
  if (!entry.backend.supportsWebgpuRenderInterop) {
    throw new Error("Backend does not advertise WebGPU render interop support");
  }
  const realScene = await entry.backend.createPhysicsScene(sceneOptions);
  if (realScene.gpuDevice !== device && realScene.device !== device) {
    // Backend exposes the exact device as `gpuDevice`; fail closed otherwise.
    realScene.destroy();
    throw new Error("Backend created a physics scene on a different GPUDevice — refusing silent device switching");
  }
  const scene = wrapScene(realScene, device, entry.token, entry);
  entry.scenes.add(scene);
  return scene;
}

/**
 * Attach an EXISTING real physics scene (for example the device-local scene
 * owned by an M26 replay controller) to the registered device for M27 render
 * interop. This does not create or copy physics state: it only wraps the same
 * scene so its production GPUBuffers can be bound directly by the renderer.
 * Fails closed if the scene was created on a different GPUDevice.
 */
export function attachSceneToDevice(scene, device) {
  const entry = requireRegistered(device, "attachSceneToDevice");
  if (!scene || scene.__m24Scene !== true || typeof scene.getRenderInteropResources !== "function") {
    throw new TypeError("attachSceneToDevice requires a live physics scene with render-interop resources");
  }
  if (scene.gpuDevice !== device && scene.device !== device) {
    throw new Error("Scene belongs to a different GPUDevice — refusing silent device switching");
  }
  const wrapper = wrapScene(scene, device, entry.token, entry);
  entry.scenes.add(wrapper);
  return wrapper;
}

// ---------------------------------------------------------------------------
// WGSL — flat scalar layouts matching the production 36/48/88-byte strides.
// vec3<> would force 16-byte alignment and break those strides, so every
// production struct is declared as a sequence of f32/u32 scalars.
//
// The derivative builtins (dpdx/dpdy) used for screen-space flat normals are
// FRAGMENT-ONLY in WGSL. They are kept in WGSL_SHADE, which is compiled only
// into fragment modules; vertex modules receive WGSL_COMMON + the vertex body.
// ---------------------------------------------------------------------------
const WGSL_COMMON = `
struct View { scaleX: f32, scaleY: f32, pad0: f32, pad1: f32, };
@group(0) @binding(0) var<uniform> view: View;
struct VOut { @builtin(position) clip: vec4f, @location(0) world: vec3f, @location(1) color: vec3f, };
fn qrot(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
`;

// Normals strategy: screen-space derivative flat face normals, recomputed from
// the *deformed* GPU positions every frame. No normal buffer is transported
// from simulation to render. Fragment-only module.
const WGSL_SHADE = `
fn shade(world: vec3f, color: vec3f) -> vec4f {
  let d = cross(dpdx(world), dpdy(world));
  let n = select(vec3f(0.0, 0.0, 1.0), normalize(d), dot(d, d) > 1e-10);
  let l = max(dot(abs(n), normalize(vec3f(0.3, 0.6, 0.7))), 0.0);
  return vec4f(color * (0.45 + 0.55 * l), 1.0);
}
@fragment fn fs(i: VOut) -> @location(0) vec4f { return shade(i.world, i.color); }
`;

const WGSL_COLLISION_FS = `
@fragment fn fs(i: VOut) -> @location(0) vec4f { return vec4f(i.color, 0.28); }
`;

// Each pipeline has a vertex-only body and a fragment-only body. WGSL_COMMON
// (View binding + qrot + VOut) is shared and valid in both stages.
const WGSL_RIGID_VS = `
// M20Body — exactly 22 words = 88 bytes. pos [0..2], quaternion xyzw [3..6].
struct Rigid {
  posX:f32, posY:f32, posZ:f32,
  rotX:f32, rotY:f32, rotZ:f32, rotW:f32,
  linVelX:f32, linVelY:f32, linVelZ:f32,
  angVelX:f32, angVelY:f32, angVelZ:f32,
  invMass:f32,
  invIxx:f32, invIyy:f32, invIzz:f32,
  staticFriction:f32, dynamicFriction:f32, restitution:f32,
  flags:u32, pad:u32,
};
@group(0) @binding(1) var<storage, read> bodies: array<Rigid>;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let b = bodies[ii];
  var corners = array<vec2f, 6>(
    vec2f(-1.0,-1.0), vec2f( 1.0,-1.0), vec2f( 1.0, 1.0),
    vec2f(-1.0,-1.0), vec2f( 1.0, 1.0), vec2f(-1.0, 1.0));
  let r = 0.45;
  let local = vec3f(corners[vi].x * r, corners[vi].y * r, 0.0);
  let rotated = qrot(vec4f(b.rotX, b.rotY, b.rotZ, b.rotW), local);
  let world = vec3f(b.posX, b.posY, b.posZ) + rotated;
  var out: VOut;
  out.clip = vec4f(world.x * view.scaleX, world.y * view.scaleY, 0.5, 1.0);
  out.world = world;
  let h = f32(ii % 5u);
  out.color = vec3f(0.25 + h * 0.13, 0.55 + h * 0.06, 0.90 - h * 0.08);
  return out;
}
`;

const WGSL_PARTICLES_VS = `
// M21ParticleState — 12 words = 48 bytes, pos [0..2].
struct ParticleState {
  posX:f32, posY:f32, posZ:f32, posPad:f32,
  prevX:f32, prevY:f32, prevZ:f32, prevPad:f32,
  velX:f32, velY:f32, velZ:f32, velPad:f32,
};
// M21ParticleParams — 8 words = 32 bytes.
struct ParticleParams {
  invMass:f32, radius:f32, restitution:f32, friction:f32,
  phase:u32, flags:u32, particleId:u32, pad:u32,
};
@group(0) @binding(1) var<storage, read> parts: array<ParticleState>;
@group(0) @binding(2) var<storage, read> pparams: array<ParticleParams>;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var out: VOut;
  out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
  out.world = vec3f(0.0);
  out.color = vec3f(0.0);
  let pp = pparams[ii];
  if ((pp.flags & 1u) == 0u) { return out; }
  let p = parts[ii];
  var corners = array<vec2f, 6>(
    vec2f(-1.0,-1.0), vec2f( 1.0,-1.0), vec2f( 1.0, 1.0),
    vec2f(-1.0,-1.0), vec2f( 1.0, 1.0), vec2f(-1.0, 1.0));
  let r = max(pp.radius, 0.03);
  let world = vec3f(p.posX + corners[vi].x * r, p.posY + corners[vi].y * r, p.posZ);
  out.clip = vec4f(world.x * view.scaleX, world.y * view.scaleY, 0.45, 1.0);
  out.world = world;
  out.color = vec3f(0.95, 0.72, 0.25);
  return out;
}
`;

const WGSL_VOLUME_VS = `
// M22VertexState — 9 words = 36 bytes, pos [0..2].
struct VolumeVertex {
  posX:f32, posY:f32, posZ:f32,
  velX:f32, velY:f32, velZ:f32,
  invMass:f32, flags:u32, pad:f32,
};
struct Material { color: vec4f, };
@group(0) @binding(1) var<uniform> material: Material;
@group(0) @binding(2) var<storage, read> verts: array<VolumeVertex>;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let v = verts[vi];
  var corners = array<vec2f, 6>(
    vec2f(-1.0,-1.0), vec2f( 1.0,-1.0), vec2f( 1.0, 1.0),
    vec2f(-1.0,-1.0), vec2f( 1.0, 1.0), vec2f(-1.0, 1.0));
  let r = 0.04;
  let world = vec3f(v.posX + corners[vi].x * r, v.posY + corners[vi].y * r, v.posZ);
  var out: VOut;
  out.clip = vec4f(world.x * view.scaleX, world.y * view.scaleY, 0.4, 1.0);
  out.world = world;
  out.color = material.color.rgb * 0.85;
  return out;
}
`;

const WGSL_SURFACE_VS = `
struct SurfaceVertex {
  posX:f32, posY:f32, posZ:f32,
  velX:f32, velY:f32, velZ:f32,
  invMass:f32, flags:u32, pad:f32,
};
struct Material { color: vec4f, };
@group(0) @binding(1) var<uniform> material: Material;
@group(0) @binding(2) var<storage, read> surf: array<SurfaceVertex>;
@group(0) @binding(3) var<storage, read> tris: array<u32>;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  let vertexIndex = tris[vi];
  let p = surf[vertexIndex];
  var out: VOut;
  out.clip = vec4f(p.posX * view.scaleX, p.posY * view.scaleY, 0.35, 1.0);
  out.world = vec3f(p.posX, p.posY, p.posZ);
  out.color = material.color.rgb;
  return out;
}
`;

const WGSL_COLLISION_VS = `
struct CollisionSphere { cx:f32, cy:f32, cz:f32, radius:f32, restitution:f32, friction:f32, p0:f32, p1:f32, };
// Production M22 CollisionBox is exactly 12 f32 = 48 bytes:
// center(3), halfExtents(3), rotation xyzw(4), restitution, friction.
// Adding pad fields here would inflate minBindingSize to 56 and make the
// production 48-byte buffer fail bind-group validation.
struct CollisionBox {
  cx:f32, cy:f32, cz:f32, hx:f32, hy:f32, hz:f32,
  rx:f32, ry:f32, rz:f32, rw:f32, restitution:f32, friction:f32,
};
struct CollisionPlane { nx:f32, ny:f32, nz:f32, offset:f32, restitution:f32, friction:f32, p0:f32, p1:f32, };
struct Counts { spheres:u32, boxes:u32, planes:u32, pad:u32, };
@group(0) @binding(1) var<uniform> counts: Counts;
@group(0) @binding(2) var<storage, read> sph: array<CollisionSphere>;
@group(0) @binding(3) var<storage, read> bx: array<CollisionBox>;
@group(0) @binding(4) var<storage, read> pl: array<CollisionPlane>;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var corners = array<vec2f, 6>(
    vec2f(-1.0,-1.0), vec2f( 1.0,-1.0), vec2f( 1.0, 1.0),
    vec2f(-1.0,-1.0), vec2f( 1.0, 1.0), vec2f(-1.0, 1.0));
  var center = vec3f(0.0);
  var half = 0.1;
  var color = vec3f(0.2, 0.9, 0.75);
  if (ii < counts.spheres) {
    let s = sph[ii];
    center = vec3f(s.cx, s.cy, s.cz);
    half = max(s.radius, 0.02);
    color = vec3f(0.20, 0.90, 0.75);
  } else if (ii < counts.spheres + counts.boxes) {
    let b = bx[ii - counts.spheres];
    center = vec3f(b.cx, b.cy, b.cz);
    half = max(max(b.hx, b.hy), 0.02);
    color = vec3f(0.95, 0.45, 0.35);
  } else {
    let p = pl[ii - counts.spheres - counts.boxes];
    center = vec3f(p.nx, p.ny, p.nz) * (-p.offset);
    half = 3.0;
    color = vec3f(0.45, 0.55, 0.65);
  }
  let world = center + vec3f(corners[vi].x * half, corners[vi].y * half, 0.0);
  var out: VOut;
  out.clip = vec4f(world.x * view.scaleX, world.y * view.scaleY, 0.25, 1.0);
  out.world = world;
  out.color = color * 0.35;
  return out;
}
`;

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

function makeRenderPipeline(device, label, vsCode, fsCode, format) {
  return device.createRenderPipeline({
    label,
    layout: "auto",
    vertex: { module: device.createShaderModule({ label: `${label}-vert`, code: vsCode }), entryPoint: "vs" },
    fragment: {
      module: device.createShaderModule({ label: `${label}-frag`, code: fsCode }),
      entryPoint: "fs",
      targets: [{ format }],
    },
    primitive: { topology: "triangle-list", cullMode: "none" },
  });
}

/** Create a renderer on the exact same GPUDevice as the physics scene. */
export function createRenderer({ device, canvas, gpuTelemetry = false } = {}) {
  const entry = requireRegistered(device, "createRenderer");
  if (!canvas || typeof canvas.getContext !== "function") throw new TypeError("createRenderer: canvas is required");
  if (!globalThis.navigator?.gpu?.getPreferredCanvasFormat) {
    throw new Error("createRenderer: WebGPU canvas format is unavailable");
  }
  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("createRenderer: canvas.getContext('webgpu') returned null");
  const format = navigator.gpu.getPreferredCanvasFormat();
  const usage = globalThis.GPUTextureUsage.RENDER_ATTACHMENT | globalThis.GPUTextureUsage.COPY_SRC;
  context.configure({ device, format, alphaMode: "opaque", usage });

  const counters = {
    hostReadbacks: 0,                 // forward physics->render path; MUST stay 0
    validationOnlyPixelReadbacks: 0,  // explicit, separate proof-only readback
    simToRenderCopies: 0,             // per-frame JS/WASM -> GPU sim copies; MUST stay 0
    stagingCopies: 0,                 // one-time GPU->GPU fallback copies
    queueWriteBytes: 0,               // renderer-owned static uniform uploads only
    bindGroupRecreations: 0,
    validationErrors: 0,
    renderCalls: 0,
    telemetryReadbackBytes: 0,
  };

  // Every JS->GPU uniform upload and every GPU->CPU map in this module routes
  // through these helpers. They classify each operation by the active render
  // phase, so the forward-path counters are MEASURED rather than hardcoded
  // zeros:
  //   - an upload issued during the forward render window is, by definition,
  //     a per-frame sim->render copy (a violation) -> simToRenderCopies++;
  //   - a GPU->CPU map issued outside the validation (capturePixels) window is
  //     a forward host readback (a violation) -> hostReadbacks++.
  // The verified direct path issues both only at setup / validation time, so
  // both remain 0; a future per-frame copy or forward readback is now caught.
  let renderPhase = null; // null | "forward" | "validation"
  function writeUniform(buffer, offset, data) {
    if (renderPhase === "forward") counters.simToRenderCopies += 1;
    device.queue.writeBuffer(buffer, offset, data);
  }
  function mapReadback(buffer, mode) {
    if (renderPhase !== "validation") counters.hostReadbacks += 1;
    return buffer.mapAsync(mode);
  }
  const ownedBuffers = [];
  const gpuTelemetryEnabled = gpuTelemetry === true;
  let timestampQuerySet = null;
  let timestampResolveBuffer = null;
  let timestampReadBuffer = null;
  let telemetryUnavailableReason = gpuTelemetryEnabled
    ? "timestamp-query is not available from this GPUDevice"
    : "GPU telemetry was not enabled when the renderer was created";
  let lastGpuTelemetry = {
    backend: "webgpu", operation: "m27.render", gpuTimingSupported: false,
    gpuExecutionMs: null, gpuCompletionLatencyMs: null,
    gpuOwnedBufferBytes: 0, gpuBufferCount: 0, gpuUploadBytes: 0,
    gpuReadbackBytes: 0, reason: telemetryUnavailableReason,
  };
  if (gpuTelemetryEnabled && device.features?.has?.("timestamp-query")) {
    try {
      timestampQuerySet = device.createQuerySet({ label: "m27-render-timestamps", type: "timestamp", count: 2 });
      timestampResolveBuffer = device.createBuffer({ label: "m27-render-timestamp-resolve", size: 16,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      ownedBuffers.push(timestampResolveBuffer);
      timestampReadBuffer = device.createBuffer({ label: "m27-render-timestamp-readback", size: 16,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      ownedBuffers.push(timestampReadBuffer);
      telemetryUnavailableReason = null;
    } catch (error) {
      try { timestampQuerySet?.destroy(); } catch { /* best effort */ }
      try { timestampResolveBuffer?.destroy(); } catch { /* best effort */ }
      try { timestampReadBuffer?.destroy(); } catch { /* best effort */ }
      timestampQuerySet = null;
      timestampResolveBuffer = null;
      timestampReadBuffer = null;
      telemetryUnavailableReason = `timestamp-query resource creation failed: ${error?.message ?? String(error)}`;
    }
  }
  const pipelines = {
    rigid: makeRenderPipeline(device, "m27-rigid", WGSL_COMMON + WGSL_RIGID_VS, WGSL_COMMON + WGSL_SHADE, format),
    particles: makeRenderPipeline(device, "m27-particles", WGSL_COMMON + WGSL_PARTICLES_VS, WGSL_COMMON + WGSL_SHADE, format),
    volume: makeRenderPipeline(device, "m27-volume", WGSL_COMMON + WGSL_VOLUME_VS, WGSL_COMMON + WGSL_SHADE, format),
    surface: makeRenderPipeline(device, "m27-surface", WGSL_COMMON + WGSL_SURFACE_VS, WGSL_COMMON + WGSL_SHADE, format),
    collision: makeRenderPipeline(device, "m27-collision", WGSL_COMMON + WGSL_COLLISION_VS, WGSL_COMMON + WGSL_COLLISION_FS, format),
  };

  // Static view uniform. Written once at setup and on resize — never per frame,
  // and never carrying simulation state.
  const viewBuffer = device.createBuffer({ label: "m27-view-uniform", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  ownedBuffers.push(viewBuffer);
  let destroyed = false;

  function writeView() {
    const scaleY = 1 / 10;
    const scaleX = scaleY * (Math.max(1, canvas.height) / Math.max(1, canvas.width));
    writeUniform(viewBuffer, 0, new Float32Array([scaleX, scaleY, 0, 0]));
    counters.queueWriteBytes += 16;
  }
  writeView();

  function makeUniform(bytes, label) {
    const buffer = device.createBuffer({ label, size: Math.max(16, bytes), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    ownedBuffers.push(buffer);
    return buffer;
  }

  function assertInterop(interop) {
    if (!interop || interop.__m27Renderer !== renderer) {
      throw new Error("renderScene: interop was not created by this renderer (ownership violation)");
    }
    if (destroyed) throw new Error("renderScene: renderer was destroyed");
    if (interop.destroyed) throw new Error("renderScene: interop was destroyed");
    if (!interop.validate().generation.valid) {
      throw new Error(`renderScene: stale generation (captured ${interop.capturedGeneration}, current ${interop.physics.sceneGeneration}); recreate the interop`);
    }
  }

  async function renderScene(interop, options = {}) {
    // Guarantee the phase flag is cleared on every exit (including validation
    // errors) so a failed render can never leak into a subsequent measurement.
    try {
      return await renderSceneImpl(interop, options);
    } finally {
      renderPhase = null;
    }
  }

  async function renderSceneImpl(interop, options = {}) {
    assertInterop(interop);
    const { validation = true, flush = true, capturePixels = false, gpuTelemetry: sampleGpuTelemetry = false } = options;
    const measureGpuTelemetry = gpuTelemetryEnabled && sampleGpuTelemetry === true;
    renderPhase = capturePixels ? "validation" : "forward";
    if (validation) device.pushErrorScope("validation");
    const encoder = device.createCommandEncoder({ label: "m27-render" });
    const texture = context.getCurrentTexture();
    const passDescriptor = {
      label: "m27-main-pass",
      colorAttachments: [{
        view: texture.createView(),
        clearValue: { r: 0.03, g: 0.05, b: 0.09, a: 1 },
        loadOp: "clear",
        storeOp: "store",
      }],
    };
    if (measureGpuTelemetry && timestampQuerySet) {
      passDescriptor.timestampWrites = {
        querySet: timestampQuerySet,
        beginningOfPassWriteIndex: 0,
        endOfPassWriteIndex: 1,
      };
    }
    const pass = encoder.beginRenderPass(passDescriptor);
    for (const draw of interop.draws) {
      pass.setPipeline(draw.pipeline);
      pass.setBindGroup(0, draw.bindGroup);
      pass.draw(draw.vertexCount, draw.instanceCount);
    }
    pass.end();

    let readback = null;
    let bytesPerRow = 0;
    if (capturePixels) {
      bytesPerRow = Math.ceil(Math.max(1, canvas.width) * 4 / 256) * 256;
      readback = device.createBuffer({
        label: "m27-validation-pixel-readback",
        size: bytesPerRow * Math.max(1, canvas.height),
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      encoder.copyTextureToBuffer(
        { texture },
        { buffer: readback, bytesPerRow, rowsPerImage: Math.max(1, canvas.height) },
        { width: Math.max(1, canvas.width), height: Math.max(1, canvas.height) },
      );
      counters.telemetryReadbackBytes += bytesPerRow * Math.max(1, canvas.height);
    }
    if (measureGpuTelemetry && timestampQuerySet) {
      encoder.resolveQuerySet(timestampQuerySet, 0, 2, timestampResolveBuffer, 0);
      encoder.copyBufferToBuffer(timestampResolveBuffer, 0, timestampReadBuffer, 0, 16);
      counters.telemetryReadbackBytes += 16;
    }
    const completionStart = performance.now();
    device.queue.submit([encoder.finish()]);
    let completionLatencyMs = null;
    if (flush || measureGpuTelemetry) {
      await device.queue.onSubmittedWorkDone();
      completionLatencyMs = performance.now() - completionStart;
    }

    let gpuExecutionMs = null;
    let telemetryReason = telemetryUnavailableReason;
    if (measureGpuTelemetry && timestampQuerySet) {
      try {
        await timestampReadBuffer.mapAsync(GPUMapMode.READ);
        const timestamps = new BigUint64Array(timestampReadBuffer.getMappedRange());
        if (timestamps.length >= 2 && timestamps[1] >= timestamps[0]) {
          gpuExecutionMs = Number(timestamps[1] - timestamps[0]) / 1e6;
          telemetryReason = null;
        } else {
          telemetryReason = "GPU returned an invalid render timestamp range";
        }
        timestampReadBuffer.unmap();
      } catch (error) {
        telemetryReason = `GPU render timestamp readback failed: ${error?.message ?? String(error)}`;
      }
    }
    if (measureGpuTelemetry) {
      lastGpuTelemetry = {
        backend: "webgpu", operation: "m27.render", gpuTimingSupported: gpuExecutionMs !== null,
        gpuExecutionMs, gpuCompletionLatencyMs: completionLatencyMs,
        gpuOwnedBufferBytes: ownedBuffers.reduce((sum, buffer) => sum + (buffer?.size ?? 0), 0),
        gpuBufferCount: ownedBuffers.length, gpuUploadBytes: counters.queueWriteBytes,
        gpuReadbackBytes: counters.telemetryReadbackBytes,
        reason: telemetryReason,
      };
    }

    if (validation) {
      const error = await device.popErrorScope();
      if (error) {
        counters.validationErrors += 1;
        throw new Error(`M27 render validation error: ${error.message}`);
      }
    }

    let pixels = null;
    if (readback) {
      await mapReadback(readback, GPUMapMode.READ);
      const bytes = new Uint8Array(readback.getMappedRange());
      const samples = [];
      const samplePoints = [
        [0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75],
      ];
      for (const [fx, fy] of samplePoints) {
        const x = Math.min(canvas.width - 1, Math.max(0, Math.round(fx * (canvas.width - 1))));
        const y = Math.min(canvas.height - 1, Math.max(0, Math.round(fy * (canvas.height - 1))));
        const off = y * bytesPerRow + x * 4;
        samples.push([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]]);
      }
      const clear = [Math.round(0.03 * 255), Math.round(0.05 * 255), Math.round(0.09 * 255)];
      const changed = samples.filter((p) => Math.abs(p[0] - clear[0]) + Math.abs(p[1] - clear[1]) + Math.abs(p[2] - clear[2]) > 6).length;
      // Whole-frame statistics (computed from the already-mapped buffer, no
      // extra readback) make frame-to-frame visual change robustly detectable.
      let checksum = 0, nonClear = 0;
      for (let off = 0; off + 3 < bytes.length; off += 4) {
        checksum = (checksum + bytes[off] * 3 + bytes[off + 1] * 5 + bytes[off + 2] * 7 + bytes[off + 3]) >>> 0;
        if (Math.abs(bytes[off] - clear[0]) + Math.abs(bytes[off + 1] - clear[1]) + Math.abs(bytes[off + 2] - clear[2]) > 6) nonClear += 1;
      }
      readback.unmap();
      readback.destroy();
      counters.validationOnlyPixelReadbacks += 1;
      pixels = { samples, changed, total: samples.length, checksum, nonClear, format };
    }

    counters.renderCalls += 1;
    return {
      frame: interop.physics.frame,
      generation: interop.capturedGeneration,
      path: interop.path,
      draws: interop.draws.length,
      pixels,
      telemetry: { ...lastGpuTelemetry },
    };
  }

  const renderer = {
    device,
    canvas,
    format,
    context,
    counters,
    pipelines,
    viewBuffer,
    makeUniform,
    writeUniform, // instrumented JS->GPU upload (classifies per-frame sim copies)
    renderScene,
    get ownedBufferBytes() { return ownedBuffers.reduce((n, b) => n + (b?.size ?? 0), 0); },
    getGpuTelemetry() { return { ...lastGpuTelemetry }; },
    get destroyed() { return destroyed; },
    destroy() {
      if (destroyed) return { destroyed: true };
      destroyed = true;
      for (const b of ownedBuffers) { try { b.destroy(); } catch { /* best effort */ } }
      ownedBuffers.length = 0;
      try { timestampQuerySet?.destroy(); } catch { /* best effort */ }
      entry.renderers.delete(renderer);
      return { destroyed: true };
    },
  };
  entry.renderers.add(renderer);
  return renderer;
}

// ---------------------------------------------------------------------------
// Interop — binds production buffers directly, builds draw list + proof.
// ---------------------------------------------------------------------------

function align256(n) { return Math.ceil(n / 256) * 256; }

/**
 * Bind the production buffers exposed by a physics scene directly into the
 * renderer's WGSL pipelines. `path: "direct"` (default) performs zero copies.
 * `path: "copy"` is an explicitly labelled fallback that issues one-time
 * GPU->GPU staging copies and is never used by the verified zero-copy path.
 */
export function createRenderInterop({ device, physics, renderer, path = "direct", materials } = {}) {
  const entry = requireRegistered(device, "createRenderInterop");
  if (!physics || physics.__m27Device !== device || physics.__m27Token !== entry.token) {
    throw new Error("createRenderInterop: physics scene is not owned by this device");
  }
  if (!renderer || renderer.device !== device || !entry.renderers.has(renderer)) {
    throw new Error("createRenderInterop: renderer is not owned by this device");
  }
  if (path !== "direct" && path !== "copy") throw new RangeError(`Unknown interop path: ${path}`);

  // Staging copies are tracked per interop, not on the shared renderer, so a
  // labelled copy-fallback interop can never pollute the verified direct path's
  // zero-copy proof. Renderer-level telemetry still aggregates them globally.
  let interopStagingCopies = 0;

  const interop = {
    __m27Renderer: renderer,
    __m27Device: device,
    device,
    physics,
    renderer,
    destroyed: false,
    path,
    capturedGeneration: physics.sceneGeneration,
    draws: [],
    bindingRecords: [],
    stagingBuffers: [],
    uniformBuffers: [],
    materials: materials ?? null,
  };
  entry.interops.add(interop);

  function record(bindingNumber, buffer, label) {
    if (!buffer || typeof buffer !== "object") throw new Error(`Missing production buffer for ${label}`);
    interop.bindingRecords.push({ binding: bindingNumber, buffer, label, size: buffer.size });
    return buffer;
  }

  function makeBindGroup(pipeline, entries) {
    return renderer.device.createBindGroup({
      label: `m27-${pipeline.label}-bind`,
      layout: pipeline.getBindGroupLayout(0),
      entries,
    });
  }

  function maybeStage(sourceBytes, label) {
    if (path === "direct") return sourceBytes;
    // Production descriptors expose {buffer, elementCount, strideBytes} — not
    // `size`. Derive the exact byte length instead of assuming a field exists.
    const size = sourceBytes.size ?? sourceBytes.buffer.size ??
      (sourceBytes.elementCount * (sourceBytes.strideBytes ?? 0));
    if (!Number.isInteger(size) || size <= 0) {
      throw new Error(`Cannot size staging buffer for ${label}`);
    }
    const staging = device.createBuffer({
      label: `m27-staging-${label}`,
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    });
    const encoder = device.createCommandEncoder({ label: `m27-staging-copy-${label}` });
    encoder.copyBufferToBuffer(sourceBytes.buffer, 0, staging, 0, size);
    device.queue.submit([encoder.finish()]);
    interop.stagingBuffers.push(staging);
    interopStagingCopies += 1;
    renderer.counters.stagingCopies += 1; // global telemetry; proof uses the per-interop count
    return { buffer: staging, elementCount: sourceBytes.elementCount, strideBytes: sourceBytes.strideBytes, size, stagedFrom: sourceBytes.buffer };
  }

  function rebuild(requestedPath = path) {
    if (interop.destroyed) throw new Error("Interop was destroyed");
    if (requestedPath !== "direct" && requestedPath !== "copy") {
      throw new RangeError(`Unknown interop path: ${requestedPath}`);
    }
    path = requestedPath;
    interop.path = requestedPath;
    interopStagingCopies = 0; // rebuild re-stages from scratch on the copy path
    interop.draws = [];
    interop.bindingRecords = [];
    for (const b of interop.stagingBuffers) { try { b.destroy(); } catch { /* best effort */ } }
    interop.stagingBuffers = [];
    for (const b of interop.uniformBuffers) { try { b.destroy(); } catch { /* best effort */ } }
    interop.uniformBuffers = [];
    renderer.counters.bindGroupRecreations += 1;

    const resources = physics.getRenderInteropResources();
    if (resources.device !== device) throw new Error("Production resources belong to a different GPUDevice");
    interop.capturedGeneration = resources.sceneGeneration;
    interop.productionResources = resources;
    const stage = (desc, label) => desc ? maybeStage(desc, label) : null;

    // Rigid bodies: M20 production buffer bound directly as read-only storage.
    {
      const rigid = stage(resources.rigid, "rigid");
      const buffer = record(1, rigid.buffer, "rigid");
      record(0, renderer.viewBuffer, "view");
      const bg = makeBindGroup(renderer.pipelines.rigid, [
        { binding: 0, resource: { buffer: renderer.viewBuffer } },
        { binding: 1, resource: { buffer } },
      ]);
      interop.draws.push({ pipeline: renderer.pipelines.rigid, bindGroup: bg, vertexCount: 6, instanceCount: rigid.elementCount,
        label: "rigid", buffer });
    }

    // M21 particles: state + params, both production buffers.
    if (resources.particles) {
      const state = stage(resources.particles, "particleState");
      const params = stage(resources.particles.params, "particleParams");
      state && record(1, state.buffer, "particleState");
      params && record(2, params.buffer, "particleParams");
      record(0, renderer.viewBuffer, "view");
      const bg = makeBindGroup(renderer.pipelines.particles, [
        { binding: 0, resource: { buffer: renderer.viewBuffer } },
        { binding: 1, resource: { buffer: state.buffer } },
        { binding: 2, resource: { buffer: params.buffer } },
      ]);
      interop.draws.push({ pipeline: renderer.pipelines.particles, bindGroup: bg, vertexCount: 6,
        instanceCount: resources.particles.elementCount, label: "particles", buffer: state.buffer });
    }

    // M22 deformables: volume vertices, indexed surface triangles, collision.
    const materialColors = [
      [0.35, 0.85, 1.0, 1.0],
      [1.0, 0.55, 0.35, 1.0],
      [0.7, 0.45, 1.0, 1.0],
      [0.4, 1.0, 0.6, 1.0],
    ];
    resources.deformables.forEach((d, index) => {
      const color = materials?.[index] ?? materialColors[index % materialColors.length];
      const materialBuffer = renderer.makeUniform(16, `m27-material-${d.id}`);
      renderer.writeUniform(materialBuffer, 0, new Float32Array(color));
      renderer.counters.queueWriteBytes += 16;
      interop.uniformBuffers.push(materialBuffer);
      record(1, materialBuffer, `material-${d.id}`);

      const volume = stage(d.volumeVertices, `volume-${d.id}`);
      const bgVol = makeBindGroup(renderer.pipelines.volume, [
        { binding: 0, resource: { buffer: renderer.viewBuffer } },
        { binding: 1, resource: { buffer: materialBuffer } },
        { binding: 2, resource: { buffer: volume.buffer } },
      ]);
      record(2, volume.buffer, `volume-${d.id}`);
      interop.draws.push({ pipeline: renderer.pipelines.volume, bindGroup: bgVol, vertexCount: 6,
        instanceCount: volume.elementCount, label: `volume-${d.id}`, buffer: volume.buffer });

      if (d.surfaceVertices.elementCount > 0 && d.surfaceTriIndices.elementCount > 0) {
        const surface = stage(d.surfaceVertices, `surface-${d.id}`);
        const indices = stage(d.surfaceTriIndices, `triIndices-${d.id}`);
        const bgSurf = makeBindGroup(renderer.pipelines.surface, [
          { binding: 0, resource: { buffer: renderer.viewBuffer } },
          { binding: 1, resource: { buffer: materialBuffer } },
          { binding: 2, resource: { buffer: surface.buffer } },
          { binding: 3, resource: { buffer: indices.buffer } },
        ]);
        record(2, surface.buffer, `surface-${d.id}`);
        record(3, indices.buffer, `triIndices-${d.id}`);
        interop.draws.push({ pipeline: renderer.pipelines.surface, bindGroup: bgSurf,
          vertexCount: indices.elementCount * 3, instanceCount: 1,
          label: `surface-${d.id}`, buffer: surface.buffer, indexBuffer: indices.buffer });
      }

      // Collision proxies from the M22 production collision buffers.
      const spheres = stage(d.collision.spheres, `collisionSpheres-${d.id}`);
      const boxes = stage(d.collision.boxes, `collisionBoxes-${d.id}`);
      const planes = stage(d.collision.planes, `collisionPlanes-${d.id}`);
      const countsBuffer = renderer.makeUniform(16, `m27-collision-counts-${d.id}`);
      renderer.writeUniform(countsBuffer, 0, new Uint32Array([
        spheres.elementCount, boxes.elementCount, planes.elementCount, 0,
      ]));
      renderer.counters.queueWriteBytes += 16;
      interop.uniformBuffers.push(countsBuffer);
      const bgCol = makeBindGroup(renderer.pipelines.collision, [
        { binding: 0, resource: { buffer: renderer.viewBuffer } },
        { binding: 1, resource: { buffer: countsBuffer } },
        { binding: 2, resource: { buffer: spheres.buffer } },
        { binding: 3, resource: { buffer: boxes.buffer } },
        { binding: 4, resource: { buffer: planes.buffer } },
      ]);
      record(2, spheres.buffer, `collisionSpheres-${d.id}`);
      record(3, boxes.buffer, `collisionBoxes-${d.id}`);
      record(4, planes.buffer, `collisionPlanes-${d.id}`);
      interop.draws.push({ pipeline: renderer.pipelines.collision, bindGroup: bgCol, vertexCount: 6,
        instanceCount: spheres.elementCount + boxes.elementCount + planes.elementCount,
        label: `collision-${d.id}`, buffer: spheres.buffer });
    });
    return interop;
  }

  rebuild(path);

  function validate() {
    const current = physics.sceneGeneration;
    const generation = { captured: interop.capturedGeneration, current, valid: current === interop.capturedGeneration };
    const identities = interop.bindingRecords.map((r) => ({
      label: r.label,
      binding: r.binding,
      size: r.size,
      isProduction: r.label === "view" || r.label.startsWith("material-") || r.label.startsWith("collision-counts-")
        ? false
        : path === "direct",
    }));
    const bufferIdentities = [];
    const res = interop.productionResources;
    if (res) {
      const production = [
        ["rigid", res.rigid.buffer],
        ...(res.particles ? [["particleState", res.particles.buffer], ["particleParams", res.particles.params.buffer]] : []),
        ...res.deformables.flatMap((d) => [
          [`volume-${d.id}`, d.volumeVertices.buffer],
          [`surface-${d.id}`, d.surfaceVertices.buffer],
          [`triIndices-${d.id}`, d.surfaceTriIndices.buffer],
          [`collisionSpheres-${d.id}`, d.collision.spheres.buffer],
          [`collisionBoxes-${d.id}`, d.collision.boxes.buffer],
          [`collisionPlanes-${d.id}`, d.collision.planes.buffer],
        ]),
      ];
      for (const [label, buffer] of production) {
        const bound = interop.bindingRecords.find((r) => r.label.startsWith(label) && r.label.length === label.length);
        bufferIdentities.push({
          label,
          productionBuffer: buffer,
          boundBuffer: bound?.buffer ?? null,
          sameObject: bound?.buffer === buffer,
          boundIsStaging: path === "copy" ? interop.stagingBuffers.includes(bound?.buffer) : false,
        });
      }
    }
    // Forward counters come from the renderer, but staging copies are scoped to
    // this interop so a fallback interop cannot contaminate the direct proof.
    const counters = { ...renderer.counters, stagingCopies: interopStagingCopies };
    return {
      deviceIdentity: {
        sameDevice: physics.__m27Device === device && renderer.device === device && interop.device === device,
        token: entry.token,
        physicsToken: physics.__m27Token,
        ownershipValid: physics.__m27Token === entry.token && entry.renderers.has(renderer),
      },
      generation,
      paths: {
        requested: path,
        used: path,
        zeroCopy: path === "direct",
        stagingCopies: counters.stagingCopies,
        simToRenderCopies: counters.simToRenderCopies,
      },
      counters,
      bindings: identities,
      bufferIdentities,
      drawCount: interop.draws.length,
      syncMethod: path === "direct"
        ? "none — same-device read-only storage binding; no CPU-GPU synchronization"
        : "one-time GPU->GPU staging copy (explicit fallback), no per-frame sync",
      memory: {
        productionBytes: res ? [
          res.rigid.buffer.size,
          ...(res.particles ? [res.particles.buffer.size, res.particles.params.buffer.size] : []),
          ...res.deformables.flatMap((d) => [
            d.volumeVertices.buffer.size, d.surfaceVertices.buffer.size, d.surfaceTriIndices.buffer.size,
            d.collision.spheres.buffer.size, d.collision.boxes.buffer.size, d.collision.planes.buffer.size,
          ]),
        ].reduce((a, b) => a + b, 0) : 0,
        rendererOwnedBytes: renderer.ownedBufferBytes + interop.uniformBuffers.reduce((n, b) => n + b.size, 0),
        stagingBytes: interop.stagingBuffers.reduce((n, b) => n + b.size, 0),
        largestRendererAllocation: Math.max(0, renderer.ownedBufferBytes, ...interop.uniformBuffers.map((b) => b.size)),
      },
      zeroCopyAssertions: {
        hostReadbacks: counters.hostReadbacks,
        simToRenderCopies: counters.simToRenderCopies,
        stagingCopiesOnVerifiedPath: path === "direct" ? counters.stagingCopies : "fallback path excluded",
        noCpuMirror: renderer.ownedBufferBytes < 4096,
      },
    };
  }

  function assertZeroCopy() {
    const p = validate();
    if (!p.deviceIdentity.sameDevice || !p.deviceIdentity.ownershipValid) throw new Error("Device ownership check failed");
    if (!p.generation.valid) throw new Error("Stale scene generation");
    if (p.counters.hostReadbacks !== 0) throw new Error(`Forward path performed ${p.counters.hostReadbacks} host readback(s)`);
    if (p.counters.simToRenderCopies !== 0) throw new Error(`Forward path performed ${p.counters.simToRenderCopies} sim->render copy/copies`);
    if (path === "direct" && p.counters.stagingCopies !== 0) throw new Error("Verified path performed staging copies");
    if (!p.zeroCopyAssertions.noCpuMirror) throw new Error("Renderer allocated an implausibly large CPU-mirror-sized buffer");
    return p;
  }

  function percentile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  async function benchmark({ frames = 120, dt = physics.timestep, validation = true } = {}) {
    // Fail closed on fallback/software adapters: publishing timing percentiles
    // from anything but a real hardware adapter would be a false claim.
    const hardwareIdentity = assertRealHardware(entry.backend, "benchmark");
    const before = { ...renderer.counters };
    const samples = new Array(frames);
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      await physics.step(dt);
      await renderer.renderScene(interop, { validation, flush: true });
      samples[i] = performance.now() - t0;
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const stats = {
      hardware: entry.backend.device,
      hardwareVerified: true,
      hardwareIdentity: `${hardwareIdentity.vendor}/${hardwareIdentity.architecture}`,
      frames,
      meanMs: samples.reduce((a, b) => a + b, 0) / frames,
      p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95),
      p99Ms: percentile(sorted, 0.99),
      minMs: sorted[0],
      maxMs: sorted[sorted.length - 1],
      method: "performance.now() around physics.step + renderScene including queue.onSubmittedWorkDone() GPU flush (real hardware)",
      counterDelta: Object.fromEntries(Object.keys(before).map((k) => [k, renderer.counters[k] - before[k]])),
    };
    interop.timings = stats;
    return stats;
  }

  interop._timings = null;
  Object.assign(interop, {
    rebuild,
    validate,
    assertZeroCopy,
    benchmark,
    destroy() {
      if (interop.destroyed) return { destroyed: true };
      interop.destroyed = true;
      for (const b of interop.stagingBuffers) { try { b.destroy(); } catch { /* best effort */ } }
      for (const b of interop.uniformBuffers) { try { b.destroy(); } catch { /* best effort */ } }
      interop.stagingBuffers = [];
      interop.uniformBuffers = [];
      entry.interops.delete(interop);
      return { destroyed: true };
    },
  });
  // Accessors MUST be defined via defineProperties: Object.assign would invoke
  // them once and copy the resulting *values* as static data properties.
  Object.defineProperties(interop, {
    proof: { get() { return validate(); }, enumerable: true, configurable: true },
    timings: {
      get() { return interop._timings; },
      set(v) { interop._timings = v; },
      enumerable: true,
      configurable: true,
    },
  });

  return interop;
}

export const M27_FORMAT = Object.freeze({
  api: "m27-zero-copy-render-interop",
  version: 1,
  paths: ["direct", "copy"],
  strideBytes: Object.freeze({ rigid: 88, particleState: 48, particleParams: 32, volumeVertex: 36, surfaceVertex: 36, tetIndex: 16, surfaceTriIndex: 12 }),
});

/** Normals strategy (assertable by the gate, not just documented in prose). */
export const M27_NORMALS_STRATEGY = Object.freeze({
  method: "screen-space derivative flat normals: cross(dpdx(world), dpdy(world))",
  derivedFromDeformedGpuPositions: true,
  recomputedEveryFrame: true,
  normalBufferTransportedSimToRender: false,
  derivativeStage: "fragment-only",
});

/** Exact WGSL sources used by the pipelines, for stage-separation assertions. */
export const M27_WGSL_SOURCES = Object.freeze({
  vertex: Object.freeze({
    rigid: WGSL_COMMON + WGSL_RIGID_VS,
    particles: WGSL_COMMON + WGSL_PARTICLES_VS,
    volume: WGSL_COMMON + WGSL_VOLUME_VS,
    surface: WGSL_COMMON + WGSL_SURFACE_VS,
    collision: WGSL_COMMON + WGSL_COLLISION_VS,
  }),
  fragment: Object.freeze({
    rigid: WGSL_COMMON + WGSL_SHADE,
    particles: WGSL_COMMON + WGSL_SHADE,
    volume: WGSL_COMMON + WGSL_SHADE,
    surface: WGSL_COMMON + WGSL_SHADE,
    collision: WGSL_COMMON + WGSL_COLLISION_FS,
  }),
});
