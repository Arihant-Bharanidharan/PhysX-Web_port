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
export type * from "./types.js";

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

export {
  RESOLVED_GRAPHICS_FEATURES, UNSUPPORTED_FEATURES,
} from "./graphics-presets.js";
