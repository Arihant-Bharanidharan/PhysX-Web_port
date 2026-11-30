/** `physx-web/sdk` — OPERATION GENESIS unified development library.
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
 * The M31 named exports remain available from the same module (see index.ts).
 */

import { discoverBackends, selectBackend } from "./discovery.js";
import { getCapabilities } from "./capabilities.js";
import { BackendUnavailableError, CapabilityError, StaleHandleError } from "./errors.js";
import { createPhysics } from "./session.js";
import { loadModule, VENDOR } from "./loader.js";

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

import type { PhysicsOptions, PhysicsSession, Vec3 } from "./types.js";

type AnyRecord = Record<string, any>;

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

/** The complete engine. Frozen so consumer code cannot silently replace a
 *  subsystem and invalidate the shared-device/ownership invariants. */
export const PhysX = Object.freeze({
  version: "0.31.0",

  // ---------------------------------------------------------------- SIMPLE --
  simple: Object.freeze({
    /** One real backend session (auto → webgpu → wasm). */
    createWorld: createPhysics,
    addBox: (session: PhysicsSession, desc: AnyRecord) => session.addBox(desc as any),
    addSphere: (session: PhysicsSession, desc: AnyRecord) => session.addSphere(desc as any),
    addGround: (session: PhysicsSession, desc: AnyRecord = {}) => session.addGroundPlane(desc as any),
    step: (session: PhysicsSession, dt?: number) => session.step(dt),
    getBodies: (session: PhysicsSession) => session.getBodies(),
    raycast: (session: PhysicsSession, from: Vec3, to: Vec3) => session.raycast(from, to),
    dispose: (session: PhysicsSession) => session.dispose(),

    /** Resolve the one shared device and create a Three.js WebGPURenderer. */
    async render(canvas: HTMLCanvasElement, device?: unknown) {
      const resolved = await rendering.resolveSharedDevice(device ? { device } : {});
      return rendering.createThreeRenderer({ canvas, device: resolved.device });
    },
    /** Create one of the seven PBR presets through the real materials module. */
    material: materials.createMaterial,
    /** Configure a named upstream lighting preset on a RendererHandle. */
    lighting: lighting.configureLighting,
    /** Hardware-aware graphics preset helpers (applied settings, never a
     *  physics/chemistry mutation). Pass a real GPUDevice to `detect`. */
    graphics: Object.freeze({
      presetNames: graphicsPresets.GRAPHICS_PRESET_NAMES,
      unsupported: graphicsPresets.UNSUPPORTED_FEATURES,
      detect: graphicsPresets.detectGraphicsHardware,
      auto: graphicsPresets.autoGraphicsPreset,
      resolve: graphicsPresets.resolveGraphicsPreset,
    }),
  }),

  // ---------------------------------------------------------- PHYSICS CORE --
  physics: Object.freeze({
    create: createPhysics,
    discoverBackends,
    selectBackend,
    getCapabilities,
    requestBackend: requestWebGPUBackend,
    createAdvancedScene,
    errors: Object.freeze({ BackendUnavailableError, CapabilityError, StaleHandleError }),
  }),

  rigid: Object.freeze({
    addBox: (session: PhysicsSession, desc: AnyRecord) => session.addBox(desc as any),
    addSphere: (session: PhysicsSession, desc: AnyRecord) => session.addSphere(desc as any),
    addCapsule: (session: PhysicsSession, desc: AnyRecord) => session.addCapsule(desc as any),
    addGround: (session: PhysicsSession, desc: AnyRecord = {}) => session.addGroundPlane(desc as any),
    remove: (session: PhysicsSession, handle: Parameters<PhysicsSession["removeBody"]>[0]) =>
      session.removeBody(handle),
    setVelocity: (session: PhysicsSession, handle: Parameters<PhysicsSession["setVelocity"]>[0], v: Vec3) =>
      session.setVelocity(handle, v),
    getBodies: (session: PhysicsSession) => session.getBodies(),
    step: (session: PhysicsSession, dt?: number) => session.step(dt),
  }),

  collision: Object.freeze({
    raycast: (session: PhysicsSession, from: Vec3, to: Vec3) => session.raycast(from, to),
    broadphaseReference: (): Promise<AnyRecord> => rawModules.broadphaseReference(),
  }),

  joints: Object.freeze({
    // Upstream joint construction lives in the real physics backend; no safe
    // browser binding is exposed yet. RAW access is the documented route.
    backend: (): Promise<AnyRecord> => rawModules.backend(),
    status: Object.freeze({ classification: "MISSING BINDING" as const }),
  }),

  vehicles: Object.freeze({
    backend: (): Promise<AnyRecord> => rawModules.backend(),
    status: Object.freeze({ classification: "MISSING BINDING" as const }),
  }),

  characters: Object.freeze({
    navigation: navigation.createNavigation,
    /** OPERATION RESONANCE: ADVANCED tier. One shared advanced controller with
     *  IK / XState state machine / retarget / explicit transform ownership; the
     *  physics body remains authoritative. No separate character app. */
    createAdvancedController: animation.createAdvancedAnimationController,
    status: Object.freeze({ classification: "AVAILABLE THROUGH RAW UPSTREAM API" as const }),
  }),

  particles: Object.freeze({
    createSparseWorld: createSparseFluidWorld,
    fluidEngine: (): Promise<AnyRecord> => rawModules.fluidEngine(),
    backend: (): Promise<AnyRecord> => rawModules.backend(),
  }),

  deformables: Object.freeze({
    femPartition: (): Promise<AnyRecord> => rawModules.femPartition(),
    geometry: geometry.createGeometryEngine,
  }),

  destruction: Object.freeze({
    // Blast is a native SDK; the browser port has no verified destruction gate.
    status: Object.freeze({ classification: "BACKEND UNSUPPORTED" as const }),
  }),

  fluids: Object.freeze({
    createSparseWorld: createSparseFluidWorld,
    engine: (): Promise<AnyRecord> => rawModules.fluidEngine(),
    numericsReference: (): Promise<AnyRecord> => rawModules.numericsReference(),
  }),

  chemistry: Object.freeze({
    create: chemistry.createChemistry,
    capabilitiesFor: chemistry.capabilitiesFor,
    assertCapability: chemistry.assertCapability,
    status: chemistry.chemistryStatus,
    advanced: (): Promise<AnyRecord> => rawModules.chemistry(),
  }),

  // -------------------------------------------------------------- GRAPHICS --
  graphics: Object.freeze({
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
    /** Public path-tracing route. The same production wrapper as
     *  `PhysX.pathtracing`, exposed under graphics for the unified graphics
     *  surface; still EXPERIMENTAL until a frame qualifies THIS route. */
    pathtracing: Object.freeze({
      create: pathtracing.createPathTracer,
      status: pathtracing.getPathTracingStatus,
      lastStatus: pathtracing.getLastCreatePathTracerStatus,
      module: pathtracing.PATH_TRACING_MODULE,
      createPipeline: pathtracingPipeline.createPathTracingPipeline,
    }),
    /** Cinematic still/accumulation path-tracing settings. Visual only: this
     *  constant never names a physics or chemistry parameter. */
    cinematicPathTracing: graphicsPresets.CINEMATIC_PATH_TRACING,
  }),

  /** Real upstream cinematic lighting / atmosphere / post FX. Every `pass()`
   *  loads one pinned upstream export and forwards genuine caller inputs;
   *  missing modules or missing real inputs fail closed. Exposure is not proof
   *  of a rendered frame — individual ops stay EXPERIMENTAL until a browser
   *  gate qualifies them. */
  cinematic: Object.freeze({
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
  }),

  /** Real raymarched volumetric clouds from the pinned upstream
   *  `@yong_three/three-clouds@0.1.3` WebGPU `clouds()` node graph. Exposure is
   *  NOT a rendered-frame claim: `verified` stays false until a browser gate
   *  qualifies the route. No JavaScript cloud/physics fallback exists. */
  volumetricClouds: Object.freeze({
    create: volumetricClouds.createVolumetricClouds,
    descriptor: volumetricClouds.VOLUMETRIC_CLOUDS_DESCRIPTOR,
    classification: volumetricClouds.VOLUMETRIC_CLOUDS_CLASSIFICATION,
    limits: volumetricClouds.VOLUMETRIC_CLOUDS_LIMITS,
    capabilities: volumetricClouds.getVolumetricCloudsCapabilities,
  }),

  /** Real Bruneton-style atmospheric transport from the pinned upstream
   *  `@takram/three-atmosphere@0.19.1` WebGPU `aerialPerspective()` node. The
   *  numerical approximations (680/550/440 nm tri-band, not unrestricted
   *  spectral transport) are exposed verbatim; `verified` stays false until a
   *  real browser frame qualifies the route. */
  atmosphericTransport: Object.freeze({
    create: atmosphericTransport.createAtmosphericTransport,
    descriptor: atmosphericTransport.ATMOSPHERIC_TRANSPORT_DESCRIPTOR,
    classification: atmosphericTransport.ATMOSPHERIC_TRANSPORT_CLASSIFICATION,
    approximations: atmosphericTransport.ATMOSPHERIC_TRANSPORT_APPROXIMATIONS,
    capabilities: atmosphericTransport.getAtmosphericTransportCapabilities,
  }),

  /** Dedicated contact shadows: a real depth RenderTarget convolved by the
   *  pinned upstream `three/addons/tsl/display/GaussianBlurNode.js#gaussianBlur`.
   *  This is NOT GTAO/SSAO/CSM. `verified` stays false until a browser frame
   *  qualifies the route. */
  contactShadows: Object.freeze({
    create: contactShadows.createContactShadows,
    descriptor: contactShadows.CONTACT_SHADOWS_DESCRIPTOR,
    classification: contactShadows.CONTACT_SHADOWS_CLASSIFICATION,
    specifier: contactShadows.CONTACT_SHADOWS_SPECIFIER,
    exportName: contactShadows.CONTACT_SHADOWS_EXPORT,
  }),

  /** Real upstream `OIDNDenoiser` (three-gpu-pathtracer/webgpu) driven by the
   *  bundled oidn-webgpu@0.6.1 runtime and vendored `.tza` weights. The working
   *  `DenoiserPass` from `PhysX.reconstruction` is preserved unchanged. */
  oidn: Object.freeze({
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
  }),

  materials: Object.freeze({
    create: materials.createMaterial,
    createPhysical: materials.createPhysicalMaterial,
    createNode: materials.createNodeMaterial,
    presets: materials.MATERIAL_PRESET_NAMES,
    tsl: materials.getTslAccess,
    telemetry: materials.getMaterialTelemetry,
  }),

  lighting: Object.freeze({
    configure: lighting.configureLighting,
    postProcessing: lighting.applyPostProcessing,
    presets: lighting.LIGHTING_PRESET_NAMES,
  }),

  /** Post-processing, volumetrics and environmental effects. The legacy status
   *  marker objects are preserved for backward compatibility, but each now maps
   *  to a real upstream-backed factory through its `create` field. Presence of a
   *  factory is EXPOSURE, not proof of a rendered effect; the classification on
   *  every marker stays honest (decorative approximation, not full transport). */
  effects: Object.freeze({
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
    proceduralSky: Object.freeze({ classification: "AVAILABLE THROUGH RAW UPSTREAM API" as const, loader: rawModules.three }),
    water: Object.freeze({
      classification: "AVAILABLE THROUGH RAW UPSTREAM API" as const,
      loader: rawModules.three,
      materialPreset: "water",
    }),
    decals: Object.freeze({
      classification: "EXPERIMENTAL" as const, loader: rawModules.three,
      create: effects.createDecal,
      approximation: false,
    }),
    vegetationInstancing: Object.freeze({
      classification: "AVAILABLE THROUGH RAW UPSTREAM API" as const, loader: rawModules.three,
    }),
    particles: Object.freeze({ classification: "AVAILABLE THROUGH RAW UPSTREAM API" as const, loader: rawModules.backend }),
    hardwareRayTracing: Object.freeze({ classification: "BACKEND UNSUPPORTED" as const }),
  }),

  pathtracing: Object.freeze({
    create: pathtracing.createPathTracer,
    status: pathtracing.getPathTracingStatus,
    lastStatus: pathtracing.getLastCreatePathTracerStatus,
    module: pathtracing.PATH_TRACING_MODULE,
    /** Explicit path tracer -> HDR -> OIDN -> optional upscale pipeline. The
     *  pipeline never denoises per interactive sample; invocation is explicit. */
    createPipeline: pathtracingPipeline.createPathTracingPipeline,
  }),

  reconstruction: Object.freeze({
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
  }),

  // ------------------------------------------------------------- ASSETS --
  geometry: Object.freeze({
    createEngine: geometry.createGeometryEngine,
    buildVisualBVH: bvh.buildVisualBVH,
    manifold: (): Promise<AnyRecord> => rawModules.manifold(),
  }),

  navigation: Object.freeze({
    create: navigation.createNavigation,
    recast: (): Promise<AnyRecord> => rawModules.recastCore(),
    generators: (): Promise<AnyRecord> => rawModules.recastGenerators(),
  }),

  animation: Object.freeze({
    createController: animation.createAnimationController,
    sampleClipDescriptor: animation.sampleClipDescriptor,
    /** OPERATION RESONANCE: ADVANCED tier — real CCDIKSolver/XState/SkeletonUtils
     *  controller with measurable IK error, state machine, retarget and explicit
     *  transform ownership. No separate animation app. */
    createAdvancedController: animation.createAdvancedAnimationController,
  }),

  audio: Object.freeze({
    createSpatial: audio.createSpatialAudio,
    /** OPERATION RESONANCE: ADVANCED alias of the same real spatial route
     *  (HRTF/cone/distance-model/rate/pooling). No AudioContext is forced. */
    advancedSpatial: audio.createSpatialAudio,
    /** OPERATION RESONANCE: native Web Audio mixer buses (EQ/compressor/
     *  dry-wet convolver send), no replacement mixer. */
    createMixerBus: audioBuses.createMixerBus,
    browserContext: (): Promise<AnyRecord> => rawModules.webAudio(),
  }),

  /** OPERATION RESONANCE: headless geometry-dependent acoustic propagation with
   *  real OfflineAudioContext ConvolverNode rendering. Every effect is labeled
   *  physical/approximate/baked/dynamic/unsupported; no wave-equation claim. */
  acoustics: Object.freeze({
    createPropagator: acoustics.createAcousticPropagator,
    materialPresets: acoustics.ACOUSTIC_MATERIAL_PRESETS,
  }),

  assets: Object.freeze({
    createManager: assets.createAssetManager,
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
  }),

  streaming: Object.freeze({
    createWorld: createStreamingWorld,
    networkProvider: (): Promise<AnyRecord> => rawModules.networkProvider(),
    loadRecording,
  }),

  timeline: Object.freeze({
    createController: animation.createAnimationController,
    sample: animation.sampleClipDescriptor,
    checkpoint: (session: PhysicsSession) => session.createCheckpoint(),
    restore: (session: PhysicsSession, handle: Parameters<PhysicsSession["restoreCheckpoint"]>[0]) =>
      session.restoreCheckpoint(handle),
  }),

  editor: Object.freeze({
    create: editor.createEditor,
    composeEntity: editor.createEntityComposer,
  }),

  kernels: Object.freeze({
    engine: (): Promise<AnyRecord> => rawModules.kernelEngine(),
    wgslStructural: (): Promise<AnyRecord> => rawModules.wgslStructural(),
  }),

  project: Object.freeze({
    createStore: project.createProjectStore,
  }),

  diagnostics: Object.freeze({
    capabilities: getCapabilities,
    materialTelemetry: materials.getMaterialTelemetry,
    reconstructionCapabilities: reconstruction.getReconstructionCapabilities,
    pathTracingStatus: pathtracing.getPathTracingStatus,
    sharedDeviceGeneration: rendering.getSharedDeviceGeneration,
    formats: (): Promise<AnyRecord> => rawModules.renderInterop(),
  }),

  native: Object.freeze({
    // Documented RAW upstream access, always owned by a caller-created handle.
    // No arbitrary native pointer is accepted anywhere in this namespace.
    createSession: (options: PhysicsOptions) => createPhysics({ ...options, backend: "native" }),
    renderInterop: Object.freeze({
      initializeWebGPUDevice: (options: AnyRecord = {}) =>
        callSubsystem(rawModules.renderInterop, "initializeWebGPUDevice", options),
      createRenderInterop: (args: AnyRecord) =>
        callSubsystem(rawModules.renderInterop, "createRenderInterop", args),
      getDeviceOwnership: (device: unknown) =>
        callSubsystem(rawModules.renderInterop, "getDeviceOwnership", device),
      getDeviceBackend: (device: unknown) =>
        callSubsystem(rawModules.renderInterop, "getDeviceBackend", device),
    }),
    modules: rawModules,
  }),

  // ------------------------------------------------------------ RAW TIER --
  raw: Object.freeze({
    modules: rawModules,
    /** Call a named method on a lazy upstream module. Arguments are passed
     *  through unchanged; the returned object is owned by the caller. */
    call: callSubsystem,
    /** Backend identity/ownership, never a raw pointer. */
    backendIdentity: async (device: unknown) => {
      const m27 = await rawModules.renderInterop();
      return {
        backend: await m27.getDeviceBackend(device),
        ownership: await m27.getDeviceOwnership(device),
      };
    },
  }),

  /** Access-tier entry points. `advanced` and `simple` are aliases of the
   *  namespaces above, not separate implementations. */
  access: Object.freeze({
    simple: {
      createWorld: createPhysics,
      render: (canvas: HTMLCanvasElement, device?: unknown) =>
        rendering.createThreeRenderer({ canvas, device: device as any }),
      material: materials.createMaterial,
    },
    advanced: {
      physics: createPhysics,
      graphics: rendering.createThreeRenderer,
      geometry: geometry.createGeometryEngine,
    },
    raw: rawModules,
  }),
});

export type PhysXSDK = typeof PhysX;
