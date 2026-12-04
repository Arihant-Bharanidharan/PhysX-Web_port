/** `physx-web` — SIMPLE entry point.
 *
 * Five-minute API: discover backends, create one session, add bodies, step.
 * Every backend is real (WebGPU / scalar WASM / injected native host); there is
 * no JavaScript physics fallback anywhere in this package.
 *
 * OPERATION GENESIS: `PhysX` is the one unified handle for the complete engine.
 * The original M31 named exports below are preserved unchanged — importing
 * `createPhysics`, `discoverBackends` and friends still works exactly as before.
 */

export { VERSION as version } from "./version.js";
export { discoverBackends } from "./discovery.js";
export { getCapabilities } from "./capabilities.js";
export { BackendUnavailableError, CapabilityError, StaleHandleError } from "./errors.js";
export { createPhysics } from "./session.js";
export { PhysX } from "./sdk.js";
export type { PhysXSDK } from "./sdk.js";
export {
  createNativeTChemModel, createNativeTChemSurface, loadNativeTChemAddon,
  nativeTChemBackends, TCHEM_DEVICE_BUFFER_KIND,
} from "./native-chemistry.js";
export type {
  NativeChemistryAddon, NativeChemistryBackend, NativeChemistryDeviceDescriptor,
  NativeTChemModelOptions, NativeTChemSurfaceOptions, NativeTChemCapabilities,
  NativeTChemModel, NativeTChemDeviceBuffer, NativeTChemSurfaceCapabilities,
  NativeTChemSurfaceRates, NativeTChemSurfaceAdvance, NativeTChemSurfaceHandle,
} from "./native-chemistry.js";
export { discoverNativePhysics, describeNativeDiscovery } from "./native-discovery.js";
export type { NativeDiscoveryOptions, NativeDiscoveryReport, NativeArtifact, NvidiaSmiProbe } from "./native-discovery.js";
export type * from "./types.js";
export type {
  DeliveryAsset, DeliveryRegion, DeliveryManifest, DeliveryOptions,
  DeliveryTelemetry, VerifiedRegion, ProgressiveDelivery, DeliverySchedule,
  DeliveryFrameMetrics, DeliveryResourceProfile,
} from "./lossless-delivery.js";
export type { AssetCache, AssetCacheOptions } from "./asset-cache.js";
export type { AdaptiveAsset, AdaptiveDeliveryInputs, AdaptiveDeliveryDecision, LosslessRepresentations } from "./adaptive-delivery.js";
export type { TextureUploadDevice, TextureUploadOptions, TextureUploadRequest } from "./gpu-upload.js";
export type { DeliveredRegion, DeliveryRegionProviderOptions } from "./delivery-region-provider.js";

// OPERATION APEX (M31.A): declarative typed scene configuration. This is a thin
// front-end over the single existing createPhysics session, not a second manager.
export {
  validateScene, buildScene, createSceneFromConfig,
} from "./scene-config.js";
export type {
  BoxShape, SphereShape, CapsuleShape, GroundShape, SceneShape,
  SceneEntity, DeclarativeScene, BuiltScene,
} from "./scene-config.js";

// Real upstream cinematic + OIDN routes. Explicit named exports avoid the
// `LoadFn` type-export collision between the two lazy-injection modules.
export {
  CINEMATIC_DESCRIPTORS, CINEMATIC_FEATURES,
  createCinematicPass, getCinematicCapabilities,
  createCascadedShadows, createCascadedShadowNode,
  createReflectionProbe, applyLightmap, createProceduralSky,
  CinematicModuleError, MissingCinematicInputError,
} from "./cinematic.js";
export type {
  CinematicDeps, CinematicDescriptor, CinematicFeatureName,
  CinematicPassOptions, CinematicPassResult,
  CinematicCapability, CinematicCapabilities,
  CsmOptions, CsmHandle, ReflectionProbeOptions, ReflectionProbeHandle,
  LightmapOptions, LightmapResult, SkyOptions, SkyHandle,
} from "./cinematic.js";

export {
  OIDN_MODULE_SPECIFIERS, OIDN_WEIGHTS, OIDN_WEIGHT_NAMES, OIDN_WEIGHTS_URL,
  oidnWeightUrl, allOidnWeightUrls, getOidnCapabilities, createOidnDenoiser,
  OidnUnavailableError, OidnInitError,
} from "./oidn-denoiser.js";
export type {
  OidnDeps, OidnModuleSpecifiers, OidnWeightName, OidnMode, OidnWeightUrls,
  OidnCapabilities, OidnTelemetry, OidnStatus, OidnDenoiserHandle, OidnOptions,
} from "./oidn-denoiser.js";

// Three remaining non-V2 graphics blockers, each a real pinned upstream route.
// Explicit named exports (and an alias for the shared ATMOSPHERE_WEBGPU specifier)
// avoid the `LoadFn` / specifier-constant collisions between these modules.
export {
  CLOUDS_WEBGPU,
  ATMOSPHERE_WEBGPU as CLOUDS_ATMOSPHERE_SPECIFIER,
  VOLUMETRIC_CLOUDS_CLASSIFICATION, VOLUMETRIC_CLOUDS_DESCRIPTOR,
  VOLUMETRIC_CLOUDS_LIMITS,
  createVolumetricClouds, getVolumetricCloudsCapabilities,
} from "./volumetric-clouds.js";
export type {
  VolumetricCloudsDeps, VolumetricCloudsOptions, VolumetricCloudsHandle,
} from "./volumetric-clouds.js";

export {
  ATMOSPHERE_WEBGPU, GEOSPATIAL, GEOSPATIAL_WEBGPU,
  ATMOSPHERIC_TRANSPORT_CLASSIFICATION, ATMOSPHERIC_TRANSPORT_DESCRIPTOR,
  ATMOSPHERIC_TRANSPORT_APPROXIMATIONS,
  createAtmosphericTransport, getAtmosphericTransportCapabilities,
} from "./atmospheric-transport.js";
export type {
  AtmosphericTransportDeps, AtmosphericTransportOptions, AtmosphericTransportHandle,
  AtmosphereDensityLayer, AtmosphericNumericalParameters, AtmosphericLutResolution,
} from "./atmospheric-transport.js";

export {
  CONTACT_SHADOWS_SPECIFIER, CONTACT_SHADOWS_EXPORT,
  CONTACT_SHADOWS_CLASSIFICATION, CONTACT_SHADOWS_DESCRIPTOR,
  createContactShadows,
} from "./contact-shadows.js";
export type {
  ContactShadowsDeps, ContactShadowsOptions, ContactShadowsHandle,
} from "./contact-shadows.js";

export {
  RESOLVED_GRAPHICS_FEATURES, UNSUPPORTED_FEATURES,
} from "./graphics-presets.js";

// OPERATION RESONANCE (M31): native Web Audio, headless acoustics, universal
// asset I/O and advanced character animation. Named exports mirror the PhysX
// facade; namespace routes (`PhysX.audio`, `PhysX.acoustics`, `PhysX.assets`,
// `PhysX.animation`, `PhysX.characters`, `PhysX.raw`) remain the single source
// of truth. No dependency presence promotes a gate marker.
export {
  createSpatialAudio, AudioCapabilityError, AudioStateError,
} from "./audio.js";
export type {
  AudioVec3, SpatialDistanceModel, SpatialSourceCone, SpatialSourceOrientation,
  SpatialSourceDesc, SpatialAudioOptions, SpatialAudioStatus, AudioSourceHandle,
} from "./audio.js";

export {
  createMixerBus, MixerBusCapabilityError, MixerBusStateError,
} from "./audio-buses.js";
export type {
  BusEQ, BusCompression, BusDryWet, BusOptions, MixerBusStatus, MixerBus,
} from "./audio-buses.js";

export {
  createAcousticPropagator, ACOUSTIC_MATERIAL_PRESETS,
} from "./acoustics.js";

export {
  createUniversalAssetManager, exportAsset, cookAssetColliders,
  ASSET_MODULE_SPECIFIERS, ASSET_DECODER_PATHS,
  AssetLoadCancelledError,
  // Both `assets.ts` and `animation.ts` export these names; alias the asset
  // side so direct named imports stay unambiguous.
  OptionalModuleUnavailableError as AssetModuleUnavailableError,
  ModuleLoader as AssetModuleLoader,
} from "./assets.js";
export type {
  AssetFormat, ExportFormat, UniversalLoadOptions, UniversalAssetStatus,
  UniversalAssetManager,
} from "./assets.js";

export {
  createAdvancedAnimationController,
  UnknownClipError, IKConfigurationError,
  // Aliased counterparts of the shared names exported above from `assets.ts`.
  OptionalModuleUnavailableError as AnimationModuleUnavailableError,
  ModuleLoader as AnimationModuleLoader,
} from "./animation.js";
export type {
  TransformOwner, CharacterState, IKChainDesc, IKResult, RetargetResult,
  IKHandle, CharacterStateMachine, AdvancedAnimationController,
} from "./animation.js";
