/** `physx-web/sdk` — OPERATION GENESIS unified development library,
 *  extended in OPERATION APEX (M31.A) with a complete nested namespace
 *  architecture and a declarative typed scene builder.
 *
 * ONE engine, ONE import:
 *
 *   import { PhysX } from "physx-web";
 *
 * The facade is a pure routing layer. Every method delegates to an existing,
 * independently gated production module; nothing here re-implements physics,
 * rendering or denoising. Third-party modules stay lazy: importing `physx-web`
 * never evaluates three.js, the path tracer, denoiser, CDP, or any native host.
 *
 * ACCESS TIERS
 *  - `PhysX.simple.*`    beginner-friendly, opinionated defaults.
 *  - `PhysX.<namespace>` advanced configuration, one namespace per subsystem.
 *  - `PhysX.raw.*`       documented lazy access to the real upstream public
 *                        APIs. Returns upstream objects owned by the caller's
 *                        handle; NEVER accepts or returns an arbitrary native
 *                        pointer into browser code.
 *
 * NESTED NAMESPACES (M31.A)
 *  Deep routes such as `PhysX.graphics.rendering`, `PhysX.physics.rigid` and
 *  `PhysX.animation.ik` are ALIASES of the same frozen functions reachable from
 *  the flat namespaces. They add discoverability and autocomplete only; they
 *  are never a second implementation or a competing manager. Flat legacy names
 *  remain intact as backward-compatible aliases, and every route keeps its
 *  precise inferred TypeScript type.
 *
 * The M31 named exports remain available from the same module (see index.ts).
 */

import { VERSION } from "./version.js";
import { discoverBackends, selectBackend } from "./discovery.js";
import { getCapabilities } from "./capabilities.js";
import { BackendUnavailableError, CapabilityError, StaleHandleError } from "./errors.js";
import { createPhysics } from "./session.js";
import { loadModule, VENDOR } from "./loader.js";
import { buildScene, validateScene, createSceneFromConfig } from "./scene-config.js";
import { NATIVE_AUTHORING_METHODS } from "./native-session.js";
import { chooseAdaptiveDelivery, selectAdaptiveRepresentations } from "./adaptive-delivery.js";
import { describeNativeDiscovery, discoverNativePhysics } from "./native-discovery.js";

import * as rendering from "./rendering.js";
import * as graphicsPresets from "./graphics-presets.js";
import * as materials from "./materials.js";
import * as lighting from "./lighting.js";
import * as pathtracing from "./pathtracing.js";
import * as pathtracingPipeline from "./pathtracing-pipeline.js";
import * as effects from "./effects.js";
import * as reconstruction from "./reconstruction.js";
import * as cinematic from "./cinematic.js";
import * as volumetricClouds from "./volumetric-clouds.js";
import * as atmosphericTransport from "./atmospheric-transport.js";
import * as contactShadows from "./contact-shadows.js";
import * as oidn from "./oidn-denoiser.js";
import * as geometry from "./geometry.js";
import * as bvh from "./bvh.js";
import * as navigation from "./navigation.js";
import * as animation from "./animation.js";
import * as audio from "./audio.js";
import * as audioBuses from "./audio-buses.js";
import * as acoustics from "./acoustics.js";
import * as assets from "./assets.js";
import * as editor from "./editor.js";
import * as project from "./project.js";
import * as chemistry from "./chemistry.js";

import type {
  CompoundBodyDesc, ConvexMeshDesc, JointHandle, JointPose, RevoluteJointConfig, MaterialHandle, NativeAuthoringHost, PhysicsMaterialDesc,
  PhysicsOptions, PhysicsSession, TriangleMeshDesc, Vec3,
} from "./types.js";

type AnyRecord = Record<string, any>;

/** Optional delivery code is fetched only when requested through PhysX. */
async function createProgressiveDelivery(
  manifest: import("./lossless-delivery.js").DeliveryManifest,
  options?: import("./lossless-delivery.js").DeliveryOptions,
): Promise<import("./lossless-delivery.js").ProgressiveDelivery> {
  const module = await import("./lossless-delivery.js");
  return module.createProgressiveDelivery(manifest, options);
}

async function createIndexedDBAssetCache(
  options?: import("./asset-cache.js").AssetCacheOptions,
): Promise<import("./asset-cache.js").AssetCache> {
  const module = await import("./asset-cache.js");
  return module.createIndexedDBAssetCache(options);
}

async function createBoundedTextureUploader(
  device: import('./gpu-upload.js').TextureUploadDevice,
  options?: import('./gpu-upload.js').TextureUploadOptions,
) {
  const module=await import('./gpu-upload.js');
  return module.createBoundedTextureUploader(device,options);
}

async function createDeliveryRegionProvider(
  delivery: import('./lossless-delivery.js').ProgressiveDelivery,
  regions: Readonly<Record<string, import('./delivery-region-provider.js').DeliveredRegion>>,
  options?: import('./delivery-region-provider.js').DeliveryRegionProviderOptions,
) {
  const module = await import('./delivery-region-provider.js');
  return module.createDeliveryRegionProvider(delivery, regions, options);
}

/** Lazy upstream module access. No module is evaluated until its loader is
 *  called; every loader is the same cached `loadModule` used by the M31 gates. */
const rawModules = Object.freeze({
  backend: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.webgpuBackend),
  renderInterop: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.renderInterop),
  wasmGlue: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.wasmGlue),
  chemistry: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.chemistry),
  recorder: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.recorder),
  kernelEngine: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.kernelEngine),
  wgslStructural: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.wgslStructural),
  streamingWorld: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.streamingWorld),
  networkProvider: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.networkProvider),
  femPartition: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.femPartition),
  sparseFluid: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.sparseFluid),
  fluidEngine: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.fluidEngine),
  numericsReference: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.numericsReference),
  broadphaseReference: (): Promise<AnyRecord> => loadModule<AnyRecord>(VENDOR.broadphaseReference),
  three: (): Promise<AnyRecord> => loadModule<AnyRecord>("three"),
  threeWebGPU: (): Promise<AnyRecord> => loadModule<AnyRecord>("three/webgpu"),
  threeTSL: (): Promise<AnyRecord> => loadModule<AnyRecord>("three/tsl"),
  pathTracer: (): Promise<AnyRecord> => loadModule<AnyRecord>("three-gpu-pathtracer/webgpu"),
  meshBVH: (): Promise<AnyRecord> => loadModule<AnyRecord>("three-mesh-bvh"),
  xatlas: (): Promise<AnyRecord> => loadModule<AnyRecord>("xatlas-web"),
  upscaler: (): Promise<AnyRecord> => loadModule<AnyRecord>("@pmndrs/upscaler"),
  denoiser: (): Promise<AnyRecord> => loadModule<AnyRecord>("denoiser"),
  oidnRuntime: (): Promise<AnyRecord> => loadModule<AnyRecord>("oidn-webgpu/dist/oidn.js"),
  manifold: (): Promise<AnyRecord> => loadModule<AnyRecord>("manifold-3d"),
  meshoptimizer: (): Promise<AnyRecord> => loadModule<AnyRecord>("meshoptimizer"),
  draco: (): Promise<AnyRecord> => loadModule<AnyRecord>("draco3d"),
  ktxParse: (): Promise<AnyRecord> => loadModule<AnyRecord>("ktx-parse"),
  /** Optional M31 acoustics probe. Only capability detection is attempted by
   *  the production path; convolution/hybrid reflection effects are reported
   *  as unsupported upstream and dependency presence is NEVER a PASS. */
  steamAudio: (): Promise<AnyRecord> => loadModule<AnyRecord>("three-steam-audio"),
  /** Optional M31 character state-machine runtime (MIT). Loaded only by the
   *  advanced animation controller, never by the SIMPLE entry point. */
  xstate: (): Promise<AnyRecord> => loadModule<AnyRecord>("xstate"),
  recastCore: (): Promise<AnyRecord> => loadModule<AnyRecord>("@recast-navigation/core"),
  recastGenerators: (): Promise<AnyRecord> => loadModule<AnyRecord>("@recast-navigation/generators"),
  /** Web Audio is a browser global, not an installable module. Returning the
   *  real constructors keeps RAW access honest and avoids an invented specifier. */
  webAudio: async (): Promise<AnyRecord> => {
    const scope = globalThis as AnyRecord;
    return {
      AudioContext: scope.AudioContext,
      AudioListener: scope.AudioListener,
      PannerNode: scope.PannerNode,
      available: typeof scope.AudioContext === "function",
    };
  },
});

/** Call an upstream subsystem method through its lazy module, preserving the
 *  caller's argument order and returning the upstream result unchanged. */
async function callSubsystem(
  module: () => Promise<AnyRecord>,
  method: string,
  ...args: unknown[]
): Promise<any> {
  const mod = await module();
  const fn = mod?.[method];
  if (typeof fn !== "function") {
    throw new CapabilityError(method, `upstream module does not expose ${method}()`);
  }
  return fn.apply(mod, args);
}

/** Backend-scoped advanced scene creation on a single registered GPUDevice. */
async function createAdvancedScene(options: AnyRecord = {}): Promise<any> {
  const m27 = await rawModules.renderInterop();
  const device = options.device != null
    ? await m27.initializeWebGPUDevice({ device: options.device })
    : await m27.initializeWebGPUDevice({});
  const rest: AnyRecord = { ...options };
  delete rest.device;
  delete rest.backend;
  return m27.createPhysicsScene({ device, ...rest });
}

async function requestWebGPUBackend(options: AnyRecord = {}): Promise<any> {
  return callSubsystem(rawModules.backend, "requestWebGPUBackend", options);
}

async function createStreamingWorld(options: AnyRecord = {}): Promise<any> {
  const backend = options.backend ?? (await requestWebGPUBackend(options));
  const rest: AnyRecord = { ...options };
  delete rest.device;
  delete rest.backend;
  return callSubsystem(rawModules.streamingWorld, "m29CreateStreamingWorld", backend, rest);
}

async function createSparseFluidWorld(options: AnyRecord = {}): Promise<any> {
  const m27 = await rawModules.renderInterop();
  const device = options.device != null
    ? await m27.initializeWebGPUDevice({ device: options.device })
    : await m27.initializeWebGPUDevice({});
  const rest: AnyRecord = { ...options };
  delete rest.device;
  delete rest.backend;
  return callSubsystem(rawModules.sparseFluid, "m30CreateSparseWorld", device, rest);
}

async function loadRecording(bytes: Uint8Array, options: AnyRecord = {}): Promise<any> {
  const backend = options.backend ?? (await requestWebGPUBackend(options));
  const rest: AnyRecord = { ...options };
  delete rest.backend;
  return callSubsystem(rawModules.recorder, "m26LoadRecording", backend, bytes, rest);
}

/* ----------------------------------------------------------- ROUTE GROUPS --
 * Each namespace is defined once as a frozen const with a precise inferred
 * type. Nested M31.A routes reference these SAME consts, so they are pure
 * aliases — never a second implementation, never an empty namespace. */

const simpleChemistryRoutes = Object.freeze({
  native: Object.freeze({
    backends: chemistry.nativeTChemBackends,
    createModel: chemistry.createNativeTChemModel,
  }),
  surface: Object.freeze({
    capabilitiesFor: chemistry.surfaceCapabilitiesFor,
    createCantera: chemistry.createSurfaceKinetics,
    createTChem: chemistry.createNativeTChemSurface,
  }),
});

const simpleRoutes = Object.freeze({
  createWorld: createPhysics,
  addBox: (session: PhysicsSession, desc: AnyRecord) => session.addBox(desc as any),
  addSphere: (session: PhysicsSession, desc: AnyRecord) => session.addSphere(desc as any),
  addCapsule: (session: PhysicsSession, desc: AnyRecord) => session.addCapsule(desc as any),
  addTriangleMesh: (session: PhysicsSession, desc: TriangleMeshDesc) => simpleFeature(session, "addTriangleMesh", desc),
  addConvexMesh: (session: PhysicsSession, desc: ConvexMeshDesc) => simpleFeature(session, "addConvexMesh", desc),
  addCompound: (session: PhysicsSession, desc: CompoundBodyDesc) => simpleFeature(session, "addCompound", desc),
  addGround: (session: PhysicsSession, desc: AnyRecord = {}) => session.addGroundPlane(desc as any),
  /** Backend-scoped controls call the real backend route when available and
   *  otherwise fail with a capability error; no JS physics fallback exists. */
  supported: (session: PhysicsSession): readonly string[] => SIMPLE_CONTROL_METHODS.filter(
    (name) => typeof (session as AnyRecord)[name] === "function",
  ),
  setTransform: (session: PhysicsSession, handle: AnyRecord, position: Vec3, rotation?: readonly [number, number, number, number]) =>
    simpleControl(session, "setTransform", handle, position, rotation),
  getTransform: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "getTransform", handle),
  setMass: (session: PhysicsSession, handle: AnyRecord, mass: number) => simpleControl(session, "setMass", handle, mass),
  getMass: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "getMass", handle),
  setDamping: (session: PhysicsSession, handle: AnyRecord, linear: number, angular: number) => simpleControl(session, "setDamping", handle, linear, angular),
  setGravityScale: (session: PhysicsSession, handle: AnyRecord, scale: number) => simpleControl(session, "setGravityScale", handle, scale),
  getGravityScale: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "getGravityScale", handle),
  setMaxVelocity: (session: PhysicsSession, handle: AnyRecord, linear: number, angular: number) => simpleControl(session, "setMaxVelocity", handle, linear, angular),
  addForce: (session: PhysicsSession, handle: AnyRecord, force: Vec3) => simpleControl(session, "addForce", handle, force),
  addImpulse: (session: PhysicsSession, handle: AnyRecord, impulse: Vec3) => simpleControl(session, "addImpulse", handle, impulse),
  addTorque: (session: PhysicsSession, handle: AnyRecord, torque: Vec3) => simpleControl(session, "addTorque", handle, torque),
  setAngularVelocity: (session: PhysicsSession, handle: AnyRecord, angular: Vec3) => simpleControl(session, "setAngularVelocity", handle, angular),
  getVelocity: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "getVelocity", handle),
  setKinematicTarget: (session: PhysicsSession, handle: AnyRecord, position: Vec3, rotation?: readonly [number, number, number, number]) =>
    simpleControl(session, "setKinematicTarget", handle, position, rotation),
  sleep: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "sleep", handle),
  wake: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "wake", handle),
  isSleeping: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "isSleeping", handle),
  setCCD: (session: PhysicsSession, handle: AnyRecord, enabled: boolean) => simpleControl(session, "setCCD", handle, enabled),
  getCCD: (session: PhysicsSession, handle: AnyRecord) => simpleControl(session, "getCCD", handle),
  getSceneCCD: (session: PhysicsSession) => simpleControl(session, "getSceneCCD"),
  setTrigger: (session: PhysicsSession, handle: AnyRecord, enabled: boolean) => simpleControl(session, "setTrigger", handle, enabled),
  setVelocity: (session: PhysicsSession, handle: Parameters<PhysicsSession["setVelocity"]>[0], velocity: Vec3) => session.setVelocity(handle, velocity),
  createMaterial: (session: PhysicsSession, desc: PhysicsMaterialDesc) => simpleFeature(session, "createMaterial", desc),
  destroyMaterial: (session: PhysicsSession, material: MaterialHandle) => simpleFeature(session, "destroyMaterial", material),
  setMaterial: (session: PhysicsSession, body: AnyRecord, material: MaterialHandle) => simpleFeature(session, "setMaterial", body, material),
  setCollisionFilter: (session: PhysicsSession, body: AnyRecord, group: number, mask: number) => simpleFeature(session, "setCollisionFilter", body, group, mask),
  overlapSphere: (session: PhysicsSession, center: Vec3, radius: number) => simpleFeature(session, "overlapSphere", center, radius),
  createFixedJoint: (session: PhysicsSession, first: AnyRecord, second: AnyRecord) => simpleFeature(session, "createFixedJoint", first, second),
  createRevoluteJoint: (session: PhysicsSession, first: AnyRecord, second: AnyRecord) => simpleFeature(session, "createRevoluteJoint", first, second),
  setJointLocalPose: (session: PhysicsSession, joint: JointHandle, actorIndex: 0 | 1, pose: JointPose) => simpleFeature(session, "setJointLocalPose", joint, actorIndex, pose),
  getJointLocalPose: (session: PhysicsSession, joint: JointHandle, actorIndex: 0 | 1) => simpleFeature(session, "getJointLocalPose", joint, actorIndex),
  configureRevoluteJoint: (session: PhysicsSession, joint: JointHandle, config: RevoluteJointConfig) => simpleFeature(session, "configureRevoluteJoint", joint, config),
  getRevoluteJointState: (session: PhysicsSession, joint: JointHandle) => simpleFeature(session, "getRevoluteJointState", joint),
  destroyJoint: (session: PhysicsSession, joint: JointHandle) => simpleFeature(session, "destroyJoint", joint),
  step: (session: PhysicsSession, dt?: number) => session.step(dt),
  getBodies: (session: PhysicsSession) => session.getBodies(),
  raycast: (session: PhysicsSession, from: Vec3, to: Vec3) => session.raycast(from, to),
  raycastBatch: (session: PhysicsSession, origins: readonly Vec3[], directions: readonly Vec3[], maxDistance: number) => simpleFeature(session, "raycastBatch", origins, directions, maxDistance),
  sweepSphere: (session: PhysicsSession, origin: Vec3, direction: Vec3, maxDistance: number, radius: number) => simpleFeature(session, "sweepSphere", origin, direction, maxDistance, radius),
  gpuTelemetry: (session: PhysicsSession) => session.getGpuTelemetry?.() ?? {
    backend: session.backend, operation: null, gpuTimingSupported: false,
    gpuExecutionMs: null, gpuCompletionLatencyMs: null, gpuOwnedBufferBytes: null,
    gpuBufferCount: null, gpuUploadBytes: null, gpuReadbackBytes: null,
    reason: "this session does not expose GPU telemetry",
  },
  dispose: (session: PhysicsSession) => session.dispose(),
  /** Resolve the one shared device and create a Three.js WebGPURenderer. */
  async render(canvas: HTMLCanvasElement, device?: unknown) {
    const resolved = await rendering.resolveSharedDevice(device ? { device } : {});
    return rendering.createThreeRenderer({ canvas, device: resolved.device });
  },
  material: materials.createMaterial,
  chemistry: simpleChemistryRoutes,
  lighting: lighting.configureLighting,
  graphics: Object.freeze({
    presetNames: graphicsPresets.GRAPHICS_PRESET_NAMES,
    unsupported: graphicsPresets.UNSUPPORTED_FEATURES,
    detect: graphicsPresets.detectGraphicsHardware,
    auto: graphicsPresets.autoGraphicsPreset,
    resolve: graphicsPresets.resolveGraphicsPreset,
  }),
});

const SIMPLE_CONTROL_METHODS = Object.freeze([
  "setTransform", "getTransform", "setMass", "getMass", "setDamping", "setGravityScale",
  "getGravityScale", "setMaxVelocity", "addForce", "addImpulse", "addTorque",
  "setAngularVelocity", "getVelocity", "setKinematicTarget", "sleep", "wake", "isSleeping",
  "setCCD", "getCCD", "getSceneCCD", "setTrigger",
] as const);

function simpleControl(session: PhysicsSession, name: typeof SIMPLE_CONTROL_METHODS[number], ...args: unknown[]): Promise<any> {
  const method = (session as AnyRecord)[name];
  if (typeof method !== "function") {
    throw new CapabilityError(`simple.${name}`, `${session.backend} does not implement this control operation`);
  }
  return method.apply(session, args);
}

function simpleFeature(session: PhysicsSession, name: keyof PhysicsSession, ...args: unknown[]): Promise<any> {
  const method = session[name];
  if (typeof method !== "function") {
    throw new CapabilityError(`simple.${String(name)}`, `${session.backend} does not implement this operation`);
  }
  return (method as (...values: unknown[]) => Promise<unknown>).apply(session, args);
}

const rigidRoutes = Object.freeze({
  addBox: (session: PhysicsSession, desc: AnyRecord) => session.addBox(desc as any),
  addSphere: (session: PhysicsSession, desc: AnyRecord) => session.addSphere(desc as any),
  addCapsule: (session: PhysicsSession, desc: AnyRecord) => session.addCapsule(desc as any),
  addTriangleMesh: (session: PhysicsSession, desc: TriangleMeshDesc) => simpleFeature(session, "addTriangleMesh", desc),
  addConvexMesh: (session: PhysicsSession, desc: ConvexMeshDesc) => simpleFeature(session, "addConvexMesh", desc),
  addCompound: (session: PhysicsSession, desc: CompoundBodyDesc) => simpleFeature(session, "addCompound", desc),
  addGround: (session: PhysicsSession, desc: AnyRecord = {}) => session.addGroundPlane(desc as any),
  remove: (session: PhysicsSession, handle: Parameters<PhysicsSession["removeBody"]>[0]) =>
    session.removeBody(handle),
  setVelocity: (session: PhysicsSession, handle: Parameters<PhysicsSession["setVelocity"]>[0], v: Vec3) =>
    session.setVelocity(handle, v),
  createFixedJoint: (session: PhysicsSession, first: AnyRecord, second: AnyRecord) => simpleFeature(session, "createFixedJoint", first, second),
  createRevoluteJoint: (session: PhysicsSession, first: AnyRecord, second: AnyRecord) => simpleFeature(session, "createRevoluteJoint", first, second),
  setJointLocalPose: (session: PhysicsSession, joint: JointHandle, actorIndex: 0 | 1, pose: JointPose) => simpleFeature(session, "setJointLocalPose", joint, actorIndex, pose),
  getJointLocalPose: (session: PhysicsSession, joint: JointHandle, actorIndex: 0 | 1) => simpleFeature(session, "getJointLocalPose", joint, actorIndex),
  configureRevoluteJoint: (session: PhysicsSession, joint: JointHandle, config: RevoluteJointConfig) => simpleFeature(session, "configureRevoluteJoint", joint, config),
  getRevoluteJointState: (session: PhysicsSession, joint: JointHandle) => simpleFeature(session, "getRevoluteJointState", joint),
  destroyJoint: (session: PhysicsSession, joint: JointHandle) => simpleFeature(session, "destroyJoint", joint),
  getBodies: (session: PhysicsSession) => session.getBodies(),
  step: (session: PhysicsSession, dt?: number) => session.step(dt),
});

const collisionRoutes = Object.freeze({
  raycast: (session: PhysicsSession, from: Vec3, to: Vec3) => session.raycast(from, to),
  raycastBatch: (session: PhysicsSession, origins: readonly Vec3[], directions: readonly Vec3[], maxDistance: number) => simpleFeature(session, "raycastBatch", origins, directions, maxDistance),
  sweepSphere: (session: PhysicsSession, origin: Vec3, direction: Vec3, maxDistance: number, radius: number) => simpleFeature(session, "sweepSphere", origin, direction, maxDistance, radius),
  broadphaseReference: (): Promise<AnyRecord> => rawModules.broadphaseReference(),
});

const sceneRoutes = Object.freeze({
  /** Declarative, fully typed scene builder over the single real session. */
  build: buildScene,
  fromConfig: createSceneFromConfig,
  validate: validateScene,
});

const physicsRoutes = Object.freeze({
  create: createPhysics,
  discoverBackends,
  selectBackend,
  getCapabilities,
  requestBackend: requestWebGPUBackend,
  createAdvancedScene,
  errors: Object.freeze({ BackendUnavailableError, CapabilityError, StaleHandleError }),
  /** M31.A nested aliases — the same frozen routes, no new implementation. */
  rigid: rigidRoutes,
  collision: collisionRoutes,
  scene: sceneRoutes,
});

const jointsRoutes = Object.freeze({
  // Upstream joint construction lives in the real physics backend; no safe
  // browser binding is exposed yet. RAW access is the documented route.
  backend: (): Promise<AnyRecord> => rawModules.backend(),
  status: Object.freeze({ classification: "MISSING BINDING" as const }),
});

const vehiclesRoutes = Object.freeze({
  backend: (): Promise<AnyRecord> => rawModules.backend(),
  status: Object.freeze({ classification: "MISSING BINDING" as const }),
});

const charactersRoutes = Object.freeze({
  navigation: navigation.createNavigation,
  /** OPERATION RESONANCE: ADVANCED tier. One shared advanced controller with
   *  IK / XState state machine / retarget / explicit transform ownership; the
   *  physics body remains authoritative. No separate character app. */
  createAdvancedController: animation.createAdvancedAnimationController,
  status: Object.freeze({ classification: "RAW UPSTREAM ACCESS" as const }),
});

const particlesRoutes = Object.freeze({
  createSparseWorld: createSparseFluidWorld,
  fluidEngine: (): Promise<AnyRecord> => rawModules.fluidEngine(),
  backend: (): Promise<AnyRecord> => rawModules.backend(),
});

const deformablesRoutes = Object.freeze({
  femPartition: (): Promise<AnyRecord> => rawModules.femPartition(),
  geometry: geometry.createGeometryEngine,
});

const destructionRoutes = Object.freeze({
  // Blast is a native SDK; the browser port has no verified destruction gate.
  status: Object.freeze({ classification: "BACKEND UNSUPPORTED" as const }),
});

const fluidsRoutes = Object.freeze({
  createSparseWorld: createSparseFluidWorld,
  engine: (): Promise<AnyRecord> => rawModules.fluidEngine(),
  numericsReference: (): Promise<AnyRecord> => rawModules.numericsReference(),
});

const chemistryRoutes = Object.freeze({
  create: chemistry.createChemistry,
  deviceBuffersV1: chemistry.chemistryDeviceBufferAbiV1,
  advanceDeviceBuffersV1: chemistry.advanceChemistryDeviceBuffersV1,
  capabilitiesFor: chemistry.capabilitiesFor,
  assertCapability: chemistry.assertCapability,
  status: chemistry.chemistryStatus,
  advanced: (): Promise<AnyRecord> => rawModules.chemistry(),
  surface: Object.freeze({
    capabilitiesFor: chemistry.surfaceCapabilitiesFor,
    create: chemistry.createSurfaceKinetics,
    createTChem: chemistry.createNativeTChemSurface,
  }),
  native: chemistry.nativeTChem,
  cantera: Object.freeze({
    create: chemistry.createChemistry,
    capabilitiesFor: chemistry.capabilitiesFor,
    assertCapability: chemistry.assertCapability,
    surface: Object.freeze({
      capabilitiesFor: chemistry.surfaceCapabilitiesFor,
      create: chemistry.createSurfaceKinetics,
    }),
  }),
});

const pathtracingRoutes = Object.freeze({
  create: pathtracing.createPathTracer,
  status: pathtracing.getPathTracingStatus,
  lastStatus: pathtracing.getLastCreatePathTracerStatus,
  module: pathtracing.PATH_TRACING_MODULE,
  /** Explicit path tracer -> HDR -> OIDN -> optional upscale pipeline. The
   *  pipeline never denoises per interactive sample; invocation is explicit. */
  createPipeline: pathtracingPipeline.createPathTracingPipeline,
});

const oidnRoutes = Object.freeze({
  createDenoiser: oidn.createOidnDenoiser,
  capabilities: oidn.getOidnCapabilities,
  weightUrl: oidn.oidnWeightUrl,
  weightUrls: oidn.allOidnWeightUrls,
  weights: oidn.OIDN_WEIGHTS,
  weightNames: oidn.OIDN_WEIGHT_NAMES,
  module: oidn.OIDN_MODULE_SPECIFIERS,
  raw: (): Promise<AnyRecord> => rawModules.oidnRuntime(),
  errors: Object.freeze({
    OidnUnavailableError: oidn.OidnUnavailableError,
    OidnInitError: oidn.OidnInitError,
  }),
});

const reconstructionRoutes = Object.freeze({
  create: reconstruction.createReconstruction,
  capabilities: reconstruction.getReconstructionCapabilities,
  selectProvider: reconstruction.selectReconstructionProvider,
  denoiserPass: reconstruction.DenoiserPass,
  upscalerPass: reconstruction.UpscalerPass,
  validateBuffers: reconstruction.validateBuffers,
  estimateTextureBytes: reconstruction.estimateTextureBytes,
  historyResetReason: reconstruction.historyResetReason,
  qualityRenderScale: reconstruction.QUALITY_RENDER_SCALE,
  nativeProviders: reconstruction.NATIVE_PROVIDERS,
});

const materialsRoutes = Object.freeze({
  create: materials.createMaterial,
  createPhysical: materials.createPhysicalMaterial,
  createNode: materials.createNodeMaterial,
  presets: materials.MATERIAL_PRESET_NAMES,
  tsl: materials.getTslAccess,
  telemetry: materials.getMaterialTelemetry,
});

const lightingRoutes = Object.freeze({
  configure: lighting.configureLighting,
  postProcessing: lighting.applyPostProcessing,
  presets: lighting.LIGHTING_PRESET_NAMES,
});

const cinematicRoutes = Object.freeze({
  pass: cinematic.createCinematicPass,
  capabilities: cinematic.getCinematicCapabilities,
  features: cinematic.CINEMATIC_FEATURES,
  descriptors: cinematic.CINEMATIC_DESCRIPTORS,
  cascadedShadows: cinematic.createCascadedShadows,
  cascadedShadowNode: cinematic.createCascadedShadowNode,
  reflectionProbe: cinematic.createReflectionProbe,
  applyLightmap: cinematic.applyLightmap,
  proceduralSky: cinematic.createProceduralSky,
  errors: Object.freeze({
    CinematicModuleError: cinematic.CinematicModuleError,
    MissingCinematicInputError: cinematic.MissingCinematicInputError,
  }),
});

const volumetricCloudsRoutes = Object.freeze({
  create: volumetricClouds.createVolumetricClouds,
  descriptor: volumetricClouds.VOLUMETRIC_CLOUDS_DESCRIPTOR,
  classification: volumetricClouds.VOLUMETRIC_CLOUDS_CLASSIFICATION,
  limits: volumetricClouds.VOLUMETRIC_CLOUDS_LIMITS,
  capabilities: volumetricClouds.getVolumetricCloudsCapabilities,
});

const atmosphericTransportRoutes = Object.freeze({
  create: atmosphericTransport.createAtmosphericTransport,
  descriptor: atmosphericTransport.ATMOSPHERIC_TRANSPORT_DESCRIPTOR,
  classification: atmosphericTransport.ATMOSPHERIC_TRANSPORT_CLASSIFICATION,
  approximations: atmosphericTransport.ATMOSPHERIC_TRANSPORT_APPROXIMATIONS,
  capabilities: atmosphericTransport.getAtmosphericTransportCapabilities,
});

const contactShadowsRoutes = Object.freeze({
  create: contactShadows.createContactShadows,
  descriptor: contactShadows.CONTACT_SHADOWS_DESCRIPTOR,
  classification: contactShadows.CONTACT_SHADOWS_CLASSIFICATION,
  specifier: contactShadows.CONTACT_SHADOWS_SPECIFIER,
  exportName: contactShadows.CONTACT_SHADOWS_EXPORT,
});

const effectsRoutes = Object.freeze({
  postProcessing: lighting.applyPostProcessing,
  /** Real factories (OPERATION PRISM). Every one loads an upstream module
   *  lazily and returns null when that module is unavailable. */
  createSky: effects.createSky,
  createFog: effects.createFog,
  createVolumetricFog: effects.createVolumetricFog,
  createDecal: effects.createDecal,
  capabilities: effects.getEffectsCapabilities,
  volumetricFog: Object.freeze({
    classification: "EXPERIMENTAL" as const, loader: rawModules.threeTSL,
    create: effects.createVolumetricFog,
    approximation: true,
  }),
  atmosphericScattering: Object.freeze({
    classification: "EXPERIMENTAL" as const, loader: rawModules.threeTSL,
    create: effects.createSky,
    approximation: true,
  }),
  proceduralSky: Object.freeze({ classification: "RAW UPSTREAM ACCESS" as const, loader: rawModules.three }),
  water: Object.freeze({
    classification: "RAW UPSTREAM ACCESS" as const,
    loader: rawModules.three,
    materialPreset: "water",
  }),
  decals: Object.freeze({
    classification: "EXPERIMENTAL" as const, loader: rawModules.three,
    create: effects.createDecal,
    approximation: false,
  }),
  vegetationInstancing: Object.freeze({
    classification: "RAW UPSTREAM ACCESS" as const, loader: rawModules.three,
  }),
  particles: Object.freeze({ classification: "RAW UPSTREAM ACCESS" as const, loader: rawModules.backend }),
  hardwareRayTracing: Object.freeze({ classification: "BACKEND UNSUPPORTED" as const }),
});

const graphicsRoutes = Object.freeze({
  resolveSharedDevice: rendering.resolveSharedDevice,
  createRenderer: rendering.createThreeRenderer,
  perspectiveCamera: rendering.createPerspectiveCamera,
  orthographicCamera: rendering.createOrthographicCamera,
  loadThreeRuntime: rendering.loadThreeRuntime,
  getSharedDeviceGeneration: rendering.getSharedDeviceGeneration,
  detectHardware: graphicsPresets.detectGraphicsHardware,
  autoPreset: graphicsPresets.autoGraphicsPreset,
  resolvePreset: graphicsPresets.resolveGraphicsPreset,
  presetNames: graphicsPresets.GRAPHICS_PRESET_NAMES,
  supportedPresetKeys: graphicsPresets.GRAPHICS_SETTING_KEYS,
  unsupportedFeatures: graphicsPresets.UNSUPPORTED_FEATURES,
  /** Effects resolved through real pinned upstream implementations. Each
   *  entry names its exact export and Genesis route; `verified` flips only
   *  when a real browser frame drives that route (see api-inventory). */
  resolvedFeatures: graphicsPresets.RESOLVED_GRAPHICS_FEATURES,
  /** Public path-tracing route, also reachable as `PhysX.pathtracing`. */
  pathtracing: pathtracingRoutes,
  /** Cinematic still/accumulation path-tracing settings. Visual only. */
  cinematicPathTracing: graphicsPresets.CINEMATIC_PATH_TRACING,
  // ------------------------------------------------ M31.A nested aliases --
  /** Device/renderer/camera creation. */
  rendering: Object.freeze({
    resolveSharedDevice: rendering.resolveSharedDevice,
    createRenderer: rendering.createThreeRenderer,
    perspectiveCamera: rendering.createPerspectiveCamera,
    orthographicCamera: rendering.createOrthographicCamera,
    loadThreeRuntime: rendering.loadThreeRuntime,
    getSharedDeviceGeneration: rendering.getSharedDeviceGeneration,
  }),
  lighting: lightingRoutes,
  shadows: Object.freeze({
    cascaded: cinematic.createCascadedShadows,
    contact: contactShadows.createContactShadows,
  }),
  atmosphere: atmosphericTransportRoutes,
  clouds: volumetricCloudsRoutes,
  cinematic: cinematicRoutes,
  denoising: Object.freeze({ oidn: oidnRoutes, reconstruction: reconstructionRoutes }),
  reconstruction: reconstructionRoutes,
  materials: materialsRoutes,
  presets: Object.freeze({
    names: graphicsPresets.GRAPHICS_PRESET_NAMES,
    keys: graphicsPresets.GRAPHICS_SETTING_KEYS,
    resolve: graphicsPresets.resolveGraphicsPreset,
    auto: graphicsPresets.autoGraphicsPreset,
  }),
});

const geometryRoutes = Object.freeze({
  createEngine: geometry.createGeometryEngine,
  buildVisualBVH: bvh.buildVisualBVH,
  manifold: (): Promise<AnyRecord> => rawModules.manifold(),
});

const navigationRoutes = Object.freeze({
  create: navigation.createNavigation,
  recast: (): Promise<AnyRecord> => rawModules.recastCore(),
  generators: (): Promise<AnyRecord> => rawModules.recastGenerators(),
});

const advancedAnimationController = animation.createAdvancedAnimationController;
const animationRoutes = Object.freeze({
  createController: animation.createAnimationController,
  sampleClipDescriptor: animation.sampleClipDescriptor,
  /** OPERATION RESONANCE: ADVANCED tier — real CCDIKSolver/XState/SkeletonUtils
   *  controller with measurable IK error, state machine, retarget and explicit
   *  transform ownership. No separate animation app. */
  createAdvancedController: advancedAnimationController,
  /** M31.A nested aliases: one shared advanced controller backs every facet. */
  skeleton: Object.freeze({ create: advancedAnimationController }),
  ik: Object.freeze({ create: advancedAnimationController }),
  retargeting: Object.freeze({ create: advancedAnimationController }),
  stateMachine: Object.freeze({ create: advancedAnimationController }),
  clip: Object.freeze({
    createController: animation.createAnimationController,
    sample: animation.sampleClipDescriptor,
  }),
});

const audioRoutes = Object.freeze({
  createSpatial: audio.createSpatialAudio,
  /** OPERATION RESONANCE: ADVANCED alias of the same real spatial route
   *  (HRTF/cone/distance-model/rate/pooling). No AudioContext is forced. */
  advancedSpatial: audio.createSpatialAudio,
  /** OPERATION RESONANCE: native Web Audio mixer buses (EQ/compressor/
   *  dry-wet convolver send), no replacement mixer. */
  createMixerBus: audioBuses.createMixerBus,
  browserContext: (): Promise<AnyRecord> => rawModules.webAudio(),
  /** M31.A nested aliases. */
  spatial: Object.freeze({ create: audio.createSpatialAudio }),
  buses: Object.freeze({ create: audioBuses.createMixerBus }),
});

const acousticsRoutes = Object.freeze({
  createPropagator: acoustics.createAcousticPropagator,
  materialPresets: acoustics.ACOUSTIC_MATERIAL_PRESETS,
});

const assetsRoutes = Object.freeze({
  createManager: assets.createAssetManager,
  createProgressiveDelivery,
  createIndexedDBAssetCache,
  createBoundedTextureUploader,
  chooseAdaptiveDelivery,
  selectAdaptiveRepresentations,
  /** OPERATION RESONANCE: universal async loader/exporter with progress,
   *  cancel, relative resolution, refcount, lazy load and disposal. */
  createUniversalManager: assets.createUniversalAssetManager,
  exportGLB: assets.exportGLB,
  exportAsset: assets.exportAsset,
  cookColliders: assets.cookAssetColliders,
  decoders: assets.ASSET_DECODER_PATHS,
  meshoptimizer: (): Promise<AnyRecord> => rawModules.meshoptimizer(),
  draco: (): Promise<AnyRecord> => rawModules.draco(),
  ktxParse: (): Promise<AnyRecord> => rawModules.ktxParse(),
});

const streamingRoutes = Object.freeze({
  createWorld: createStreamingWorld,
  createProgressiveDelivery,
  chooseAdaptiveDelivery,
  selectAdaptiveRepresentations,
  createDeliveryRegionProvider,
  networkProvider: (): Promise<AnyRecord> => rawModules.networkProvider(),
  loadRecording,
});

const timelineRoutes = Object.freeze({
  createController: animation.createAnimationController,
  sample: animation.sampleClipDescriptor,
  checkpoint: (session: PhysicsSession) => session.createCheckpoint(),
  restore: (session: PhysicsSession, handle: Parameters<PhysicsSession["restoreCheckpoint"]>[0]) =>
    session.restoreCheckpoint(handle),
});

const entityRoutes = Object.freeze({
  compose: editor.createEntityComposer,
});

const editorRoutes = Object.freeze({
  create: editor.createEditor,
  composeEntity: editor.createEntityComposer,
  entities: entityRoutes,
});

const kernelsRoutes = Object.freeze({
  engine: (): Promise<AnyRecord> => rawModules.kernelEngine(),
  wgslStructural: (): Promise<AnyRecord> => rawModules.wgslStructural(),
});

const projectRoutes = Object.freeze({
  createStore: project.createProjectStore,
});

const diagnosticsRoutes = Object.freeze({
  capabilities: getCapabilities,
  materialTelemetry: materials.getMaterialTelemetry,
  reconstructionCapabilities: reconstruction.getReconstructionCapabilities,
  pathTracingStatus: pathtracing.getPathTracingStatus,
  sharedDeviceGeneration: rendering.getSharedDeviceGeneration,
  formats: (): Promise<AnyRecord> => rawModules.renderInterop(),
});

const nativeRoutes = Object.freeze({
  /** Probe actual packaged artifacts on Node and accept backend capabilities
   *  only from a caller-supplied native host. This reports discovery state; it
   *  never loads a native library or claims a CUDA device is available. */
  discover: discoverNativePhysics,
  describeDiscovery: describeNativeDiscovery,
  // Documented RAW upstream access, always owned by a caller-created handle.
  // No arbitrary native pointer is accepted anywhere in this namespace.
  createSession: (options: PhysicsOptions) => createPhysics({ ...options, backend: "native" }),
  /** Honest capability introspection for the OPTIONAL host-side authoring
   *  protocol backing the standard PhysicsSession routes on the native backend.
   *  `methods` is the complete declared set; `supported(host)` reports only the
   *  subset an injected real host actually implements. No host is created here,
   *  no native pointer is accepted, and capability presence is never a PASS. */
  authoring: Object.freeze({
    methods: NATIVE_AUTHORING_METHODS,
    supported: (host: NativeAuthoringHost): readonly string[] =>
      NATIVE_AUTHORING_METHODS.filter((name) => typeof host[name as keyof NativeAuthoringHost] === "function"),
  }),
  modules: rawModules,
});

const rawChemistryRoutes = Object.freeze({
  nativeTChemBackends: chemistry.nativeTChemBackends,
  loadNativeTChemAddon: chemistry.loadNativeTChemAddon,
});

const rawRoutes = Object.freeze({
  modules: rawModules,
  chemistry: rawChemistryRoutes,
  /** Call a named method on a lazy upstream module. Arguments are passed
   *  through unchanged; the returned object is owned by the caller. */
  call: callSubsystem,
  renderInterop: Object.freeze({
    initializeWebGPUDevice: (options: AnyRecord = {}) =>
      callSubsystem(rawModules.renderInterop, "initializeWebGPUDevice", options),
    createPhysicsScene: (args: AnyRecord) =>
      callSubsystem(rawModules.renderInterop, "createPhysicsScene", args),
    createRenderer: (args: AnyRecord) =>
      callSubsystem(rawModules.renderInterop, "createRenderer", args),
    createRenderInterop: (args: AnyRecord) =>
      callSubsystem(rawModules.renderInterop, "createRenderInterop", args),
    getDeviceOwnership: (device: unknown) =>
      callSubsystem(rawModules.renderInterop, "getDeviceOwnership", device),
    getDeviceBackend: (device: unknown) =>
      callSubsystem(rawModules.renderInterop, "getDeviceBackend", device),
  }),
  /** Backend identity/ownership, never a raw pointer. */
  backendIdentity: async (device: unknown) => {
    const m27 = await rawModules.renderInterop();
    return {
      backend: await m27.getDeviceBackend(device),
      ownership: await m27.getDeviceOwnership(device),
    };
  },
});

const accessRoutes = Object.freeze({
  simple: {
    createWorld: createPhysics,
    render: (canvas: HTMLCanvasElement, device?: unknown) =>
      rendering.createThreeRenderer({ canvas, device: device as any }),
    material: materials.createMaterial,
    chemistry: simpleChemistryRoutes,
  },
  advanced: {
    physics: createPhysics,
    graphics: rendering.createThreeRenderer,
    geometry: geometry.createGeometryEngine,
    chemistry: chemistryRoutes,
  },
  raw: Object.freeze({ ...rawModules, chemistry: rawChemistryRoutes }),
});

/** The complete engine. Frozen so consumer code cannot silently replace a
 *  subsystem and invalidate the shared-device/ownership invariants. Every
 *  namespace is already frozen and every nested route is the same const, so
 *  this single shallow freeze covers the full public object graph. */
export const PhysX = Object.freeze({
  version: VERSION,

  simple: simpleRoutes,
  physics: physicsRoutes,
  rigid: rigidRoutes,
  collision: collisionRoutes,
  joints: jointsRoutes,
  vehicles: vehiclesRoutes,
  characters: charactersRoutes,
  particles: particlesRoutes,
  deformables: deformablesRoutes,
  destruction: destructionRoutes,
  fluids: fluidsRoutes,
  chemistry: chemistryRoutes,

  graphics: graphicsRoutes,
  cinematic: cinematicRoutes,
  volumetricClouds: volumetricCloudsRoutes,
  atmosphericTransport: atmosphericTransportRoutes,
  contactShadows: contactShadowsRoutes,
  oidn: oidnRoutes,
  materials: materialsRoutes,
  lighting: lightingRoutes,
  effects: effectsRoutes,
  pathtracing: pathtracingRoutes,
  reconstruction: reconstructionRoutes,

  geometry: geometryRoutes,
  navigation: navigationRoutes,
  animation: animationRoutes,
  audio: audioRoutes,
  acoustics: acousticsRoutes,
  assets: assetsRoutes,
  streaming: streamingRoutes,
  timeline: timelineRoutes,
  editor: editorRoutes,
  entities: entityRoutes,
  kernels: kernelsRoutes,
  project: projectRoutes,
  diagnostics: diagnosticsRoutes,
  native: nativeRoutes,
  raw: rawRoutes,
  access: accessRoutes,
});

export type PhysXSDK = typeof PhysX;
