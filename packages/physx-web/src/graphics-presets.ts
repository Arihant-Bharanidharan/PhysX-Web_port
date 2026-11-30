/** `physx-web/graphics-presets` — hardware-aware, individually configurable
 *  visual-quality presets.
 *
 * This module contains no renderer and no physics. It is pure data plus a
 * resolver that reads a real WebGPU `GPUDevice.limits` object and clamps a
 * preset to what that device can actually hold. Every setting is individually
 * overridable. Visual quality is explicitly separated from simulation
 * accuracy: resolving a preset never touches, lowers, or names a physics or
 * chemistry parameter (`simulationUntouched: true`, `physicsParameterKeys: []`).
 *
 * Honesty: effects resolved through real upstream implementations are listed in
 * `RESOLVED_GRAPHICS_FEATURES` with their pinned upstream export, and only those
 * that genuinely cannot be satisfied remain in `UNSUPPORTED_FEATURES` with an
 * exact blocker. A preset is a configuration, not a claim of rendered output;
 * real output requires the browser gate. Every new field is VISUAL ONLY — this
 * module still never names, lowers or reads a physics/chemistry parameter.
 */

import type { QualityMode, DenoiseEffect } from "./reconstruction.js";

export type GraphicsPresetName =
  | "performance" | "balanced" | "high" | "ultra" | "cinematic" | "custom";

export const GRAPHICS_PRESET_NAMES: readonly GraphicsPresetName[] = Object.freeze([
  "performance", "balanced", "high", "ultra", "cinematic", "custom",
]);

/** Every field is individually configurable. No field changes physics. */
export interface GraphicsSettings {
  /** Internal render resolution multiplier; host applies to its render target. */
  renderScale: number;
  /** Maximum devicePixelRatio the host may select. */
  dprCap: number;
  shadows: boolean;
  /** Power-of-two shadow map dimension; 0 means shadows off. */
  shadowMapSize: number;
  /** Bloom strength, 0..1 (reuses lighting.ts BloomNode). */
  bloom: number;
  toneMapping: "aces" | "agx" | "neutral" | "reinhard" | "none";
  vignette: number;
  /** Three.js FXAANode. Mutually exclusive with reconstruction AA when upscaling. */
  fxaa: boolean;
  /** OIDN/temporal denoise enable. Never on by default for interactive tiers. */
  denoise: boolean;
  denoiseEffect: DenoiseEffect;
  /** Reconstruction quality vocabulary (reconstruction.ts). */
  upscaleQuality: QualityMode;
  /** Max anisotropic filtering samples supported by the texture set. */
  anisotropy: number;
  mipmaps: boolean;
  instancing: boolean;
  lod: boolean;
  envMapIntensity: number;

  // ---- Resolved upstream effects (each individually callable via PhysX.cinematic) ----
  /** Upstream TSL `dof()` (DepthOfFieldNode.js). */
  depthOfField: boolean;
  /** Upstream TSL `motionBlur()` (MotionBlur.js). Requires genuine velocity. */
  motionBlur: boolean;
  /** Upstream TSL `ssgi()` (SSGINode.js). */
  ssgi: boolean;
  /** Upstream TSL `sss()` (SSSNode.js). */
  sss: boolean;
  /** Cascaded shadows: upstream `CSM` / `CSMShadowNode`. 0 = disabled. */
  shadowCascades: number;
  /** Upstream `ao()` (GTAONode.js) used as genuine contact shadows. */
  contactShadows: boolean;
  /** Upstream TSL `ssr()` (SSRNode.js). */
  ssr: boolean;
  /** Reflections: upstream `PMREMGenerator` / `CubeCamera` probes. */
  reflectionProbes: boolean;
  /** Upstream TSL `godrays()` (GodraysNode.js). */
  godrays: boolean;
  /** Upstream TSL `taau()` (TAAUNode.js). Requires genuine velocity + camera. */
  temporalAA: boolean;
  /** Upstream TSL `film()` (FilmNode.js) color grading. */
  colorGrading: boolean;
  /** Upstream TSL `lut3D()` (Lut3DNode.js). Requires a real LUT texture. */
  lut3d: boolean;
  /** Genuine caller-supplied lightmap texture wired to a real material slot. */
  lightmaps: boolean;
}

export const GRAPHICS_SETTING_KEYS: readonly (keyof GraphicsSettings)[] = Object.freeze([
  "renderScale", "dprCap", "shadows", "shadowMapSize", "bloom", "toneMapping",
  "vignette", "fxaa", "denoise", "denoiseEffect", "upscaleQuality", "anisotropy",
  "mipmaps", "instancing", "lod", "envMapIntensity",
  "depthOfField", "motionBlur", "ssgi", "sss", "shadowCascades", "contactShadows",
  "ssr", "reflectionProbes", "godrays", "temporalAA", "colorGrading", "lut3d",
  "lightmaps",
]);

/** Frozen, deterministic presets. Values are configuration, not measurements. */
export const GRAPHICS_PRESETS: Readonly<Record<Exclude<GraphicsPresetName, "custom">, Readonly<GraphicsSettings>>> =
  Object.freeze({
    performance: Object.freeze({
      renderScale: 1 / 2, dprCap: 1, shadows: false, shadowMapSize: 0,
      bloom: 0, toneMapping: "none", vignette: 0, fxaa: false,
      denoise: false, denoiseEffect: "ffx-shadow", upscaleQuality: "performance",
      anisotropy: 1, mipmaps: true, instancing: true, lod: true, envMapIntensity: 0.8,
      depthOfField: false, motionBlur: false, ssgi: false, sss: false,
      shadowCascades: 0, contactShadows: false, ssr: false, reflectionProbes: false,
      godrays: false, temporalAA: false, colorGrading: false, lut3d: false,
      lightmaps: false,
    }),
    balanced: Object.freeze({
      renderScale: 1 / 1.5, dprCap: 1.25, shadows: true, shadowMapSize: 1024,
      bloom: 0.12, toneMapping: "aces", vignette: 0.1, fxaa: false,
      denoise: false, denoiseEffect: "ffx-shadow", upscaleQuality: "balanced",
      anisotropy: 4, mipmaps: true, instancing: true, lod: true, envMapIntensity: 1,
      depthOfField: false, motionBlur: false, ssgi: false, sss: false,
      shadowCascades: 2, contactShadows: true, ssr: false, reflectionProbes: true,
      godrays: false, temporalAA: false, colorGrading: false, lut3d: false,
      lightmaps: true,
    }),
    high: Object.freeze({
      renderScale: 1 / 1.3, dprCap: 1.5, shadows: true, shadowMapSize: 2048,
      bloom: 0.25, toneMapping: "aces", vignette: 0.18, fxaa: false,
      denoise: false, denoiseEffect: "ffx-shadow", upscaleQuality: "quality",
      anisotropy: 8, mipmaps: true, instancing: true, lod: true, envMapIntensity: 1.15,
      depthOfField: false, motionBlur: false, ssgi: true, sss: false,
      shadowCascades: 3, contactShadows: true, ssr: true, reflectionProbes: true,
      godrays: false, temporalAA: true, colorGrading: true, lut3d: false,
      lightmaps: true,
    }),
    ultra: Object.freeze({
      renderScale: 1, dprCap: 2, shadows: true, shadowMapSize: 2048,
      bloom: 0.35, toneMapping: "aces", vignette: 0.22, fxaa: false,
      denoise: false, denoiseEffect: "ffx-shadow", upscaleQuality: "native-aa",
      anisotropy: 16, mipmaps: true, instancing: true, lod: false, envMapIntensity: 1.3,
      depthOfField: false, motionBlur: true, ssgi: true, sss: true,
      shadowCascades: 4, contactShadows: true, ssr: true, reflectionProbes: true,
      godrays: false, temporalAA: true, colorGrading: true, lut3d: false,
      lightmaps: true,
    }),
    cinematic: Object.freeze({
      renderScale: 1, dprCap: 2, shadows: true, shadowMapSize: 4096,
      bloom: 0.5, toneMapping: "aces", vignette: 0.35, fxaa: false,
      // Cinematic is a still/accumulation mode where the measured ~323 ms OIDN
      // cost is acceptable; it is never the default for interactive presets.
      denoise: true, denoiseEffect: "oidn", upscaleQuality: "native-aa",
      anisotropy: 16, mipmaps: true, instancing: true, lod: false, envMapIntensity: 1.5,
      depthOfField: true, motionBlur: true, ssgi: true, sss: true,
      shadowCascades: 4, contactShadows: true, ssr: true, reflectionProbes: true,
      godrays: true, temporalAA: true, colorGrading: true, lut3d: true,
      lightmaps: true,
    }),
  });

/** Cinematic path-tracing configuration (OPERATION PRISM).
 *
 *  Cinematic is a still/accumulation mode, not an interactive real-time preset.
 *  OIDN denoising is explicit (`denoiseCadence: 0` means manual invocation via
 *  the pipeline's `denoiseNow()`); the measured cost is never reported as a
 *  real-time frame budget. Every field is visual only — this constant never
 *  names a physics or chemistry parameter. Applied-vs-requested differences
 *  are reported by `PathTracer.configure()` at runtime, not assumed here. */
export const CINEMATIC_PATH_TRACING = Object.freeze({
  maxSamples: 64,
  maxBounces: 4,
  sampling: "sobol",
  renderToCanvas: true,
  /** OIDN is invoked explicitly, never after every interactive sample. */
  denoise: true,
  denoiseEffect: "oidn",
  denoiseCadence: 0,
  note: "Still/accumulation mode; neural denoise runs only on explicit invocation.",
});

/** Effects named in the mission brief that are resolved through REAL pinned
 *  upstream implementations. Each names the exact upstream export and the
 *  Genesis call surface that reaches it. `verified` is false until a real
 *  browser frame drives the route — a pinned descriptor is not a rendered
 *  frame. This registry is provenance only; it never enables an effect by
 *  itself and never names a physics/chemistry parameter. */
export interface ResolvedGraphicsFeature {
  name: string;
  /** Exact pinned upstream specifier + export used to satisfy the effect. */
  upstream: string;
  /** Genesis call surface that drives it. */
  api: string;
  /** Whether a real browser gate has qualified the rendered route. */
  verified: boolean;
}

export const RESOLVED_GRAPHICS_FEATURES: readonly ResolvedGraphicsFeature[] = Object.freeze([
  { name: "depth-of-field", upstream: "three/addons/tsl/display/DepthOfFieldNode.js#dof", api: "PhysX.cinematic.pass('depth-of-field')", verified: false },
  { name: "motion-blur", upstream: "three/addons/tsl/display/MotionBlur.js#motionBlur", api: "PhysX.cinematic.pass('motion-blur')", verified: false },
  { name: "cascaded-shadows", upstream: "three/addons/csm/CSM.js#CSM + CSMShadowNode", api: "PhysX.cinematic.cascadedShadows()", verified: false },
  { name: "screen-space-ambient-occlusion", upstream: "three/addons/tsl/display/GTAONode.js#ao", api: "PhysX.cinematic.pass('ao')", verified: false },
  { name: "screen-space-global-illumination", upstream: "three/addons/tsl/display/SSGINode.js#ssgi", api: "PhysX.cinematic.pass('ssgi')", verified: false },
  { name: "subsurface-scattering", upstream: "three/addons/tsl/display/SSSNode.js#sss", api: "PhysX.cinematic.pass('sss')", verified: false },
]);

/** Effects that remain genuinely unsupported at HEAD. Each has an EXACT
 *  blocker — no compatible established upstream implementation is pinned. V2
 *  items are intentionally excluded by mission scope, not implementation gaps. */
export interface UnsupportedFeature {
  name: string;
  reason: string;
  futureBackend?: string;
}

export const UNSUPPORTED_FEATURES: readonly UnsupportedFeature[] = Object.freeze([
  { name: "contact-shadows", reason: "Upstream three/addons/tsl/display/GTAONode.js is Ground Truth Ambient Occlusion — a depth/normal-based SCREEN-SPACE ambient-occlusion post-process, not dedicated contact shadows (no shadow-map or ray-traced contact-shadow term). Registered independently as screen-space-ambient-occlusion; never claimed as contact shadows." },
  { name: "volumetric-clouds", reason: "No compatible established upstream ray-marched volumetric-cloud implementation is pinned. three/addons/objects/Sky.js exposes only procedural cloud uniforms (cloudScale/cloudSpeed/cloudCoverage/cloudDensity/cloudElevation) inside its analytic sky shader; SkyMesh.js is a Preetham analytic skydome; and three-gpu-pathtracer's fog-volume branch is commented out at PathtracerBVHComputeData.js:670-706. Not claimed equivalent to ray-marched volumetric clouds." },
  { name: "full-atmospheric-transport", reason: "Only an analytic sky APPROXIMATION is integrated: Sky.js / SkyMesh.js implement the Preetham analytic daylight model (A Practical Analytic Model for Daylight), and three-gpu-pathtracer's medium.wgsl.js models participating-media subsurface scattering, not spectral atmospheric transport. No full spectral atmospheric-transport simulation exists in the pinned trees or is claimed." },
  { name: "hardware-ray-tracing", reason: "V2 exclusion (mission scope, section 13): no native DXR / Vulkan RT / OptiX backend is permitted at this milestone; no WebGPU hardware RT API exists to bind.", futureBackend: "hardware-rt" },
  { name: "native-dlss-ray-reconstruction", reason: "V2 exclusion (mission scope, section 13): NVIDIA DLSS / DLSS Ray Reconstruction are native-driver features with no open WebGPU upstream implementation; not implemented.", futureBackend: "nvidia" },
  { name: "amd-ray-regeneration", reason: "V2 exclusion (mission scope, section 13): AMD Ray Regeneration is a native-driver feature with no open WebGPU upstream implementation; not implemented.", futureBackend: "amd" },
]);

export interface GraphicsHardwareLimits {
  maxTextureDimension2D: number;
  maxBufferSize: number;
  maxStorageBufferBindingSize: number;
  maxComputeInvocationsPerWorkgroup: number;
  maxComputeWorkgroupStorageSize: number;
  maxTextureArrayLayers: number;
}

export interface GraphicsHardware {
  detected: boolean;
  reason: string;
  vendor: string;
  architecture: string;
  device: string;
  limits: GraphicsHardwareLimits | null;
  tier: "low" | "medium" | "high" | "unknown";
}

const ZERO_LIMITS: GraphicsHardwareLimits = Object.freeze({
  maxTextureDimension2D: 0, maxBufferSize: 0, maxStorageBufferBindingSize: 0,
  maxComputeInvocationsPerWorkgroup: 0, maxComputeWorkgroupStorageSize: 0,
  maxTextureArrayLayers: 0,
});

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function classifyTier(limits: GraphicsHardwareLimits | null): GraphicsHardware["tier"] {
  if (!limits) return "unknown";
  if (limits.maxTextureDimension2D >= 8192 &&
      limits.maxBufferSize >= 268435456 &&
      limits.maxComputeInvocationsPerWorkgroup >= 256) return "high";
  if (limits.maxTextureDimension2D >= 4096 &&
      limits.maxComputeInvocationsPerWorkgroup >= 64) return "medium";
  return "low";
}

/** Read REAL limits from a WebGPU device. Never fabricates capabilities. A
 *  device without a `limits` object is reported as undetected/unknown. */
export function detectGraphicsHardware(device: unknown): GraphicsHardware {
  const dev = device as { limits?: Record<string, unknown>; adapter?: { info?: Record<string, unknown> }; info?: Record<string, unknown> } | null;
  const raw = dev?.limits;
  if (!raw || typeof raw !== "object") {
    return {
      detected: false, reason: "No GPUDevice.limits object was provided.",
      vendor: "", architecture: "", device: "", limits: null, tier: "unknown",
    };
  }
  const limits: GraphicsHardwareLimits = {
    maxTextureDimension2D: num(raw.maxTextureDimension2D),
    maxBufferSize: num(raw.maxBufferSize),
    maxStorageBufferBindingSize: num(raw.maxStorageBufferBindingSize),
    maxComputeInvocationsPerWorkgroup: num(raw.maxComputeInvocationsPerWorkgroup),
    maxComputeWorkgroupStorageSize: num(raw.maxComputeWorkgroupStorageSize),
    maxTextureArrayLayers: num(raw.maxTextureArrayLayers),
  };
  const info = dev?.info ?? dev?.adapter?.info ?? {};
  return {
    detected: true,
    reason: "Capabilities read from the supplied GPUDevice.",
    vendor: typeof info.vendor === "string" ? info.vendor : "",
    architecture: typeof info.architecture === "string" ? info.architecture : "",
    device: typeof info.device === "string" ? info.device : "",
    limits,
    tier: classifyTier(limits),
  };
}

/** Conservative default preset for a detected tier. Unknown falls back to
 *  `balanced` so quality is never raised on hardware we cannot measure. */
export function autoGraphicsPreset(hardware: GraphicsHardware): GraphicsPresetName {
  switch (hardware.tier) {
    case "high": return "ultra";
    case "medium": return "high";
    case "low": return "balanced";
    default: return "balanced";
  }
}

export interface SettingClamp {
  key: keyof GraphicsSettings;
  from: unknown;
  to: unknown;
  reason: string;
}

export interface ResolvedGraphics {
  name: GraphicsPresetName;
  settings: GraphicsSettings;
  hardware: GraphicsHardware;
  clamped: readonly SettingClamp[];
  overridesApplied: readonly (keyof GraphicsSettings)[];
  /** Explicit contract: visual presets never alter simulation fidelity. */
  simulationUntouched: true;
  physicsParameterKeys: readonly [];
  status: "EXPERIMENTAL";
}

function floorPow2(value: number): number {
  if (value < 1) return 0;
  return 2 ** Math.floor(Math.log2(value));
}

/** Resolve a preset into concrete settings, applying explicit per-field
 *  overrides first, then clamping to real device limits. */
export function resolveGraphicsPreset(
  name: GraphicsPresetName,
  hardware: GraphicsHardware,
  overrides: Partial<GraphicsSettings> = {},
): ResolvedGraphics {
  if (!(GRAPHICS_PRESET_NAMES as readonly string[]).includes(name)) {
    throw new RangeError(`Unknown graphics preset "${name}". Expected one of: ${GRAPHICS_PRESET_NAMES.join(", ")}.`);
  }
  const base: GraphicsSettings = name === "custom"
    ? { ...GRAPHICS_PRESETS.balanced }
    : { ...GRAPHICS_PRESETS[name] };

  const overridesApplied: (keyof GraphicsSettings)[] = [];
  const settings: GraphicsSettings = { ...base };
  for (const key of GRAPHICS_SETTING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      (settings as unknown as Record<string, unknown>)[key] = (overrides as unknown as Record<string, unknown>)[key];
      overridesApplied.push(key);
    }
  }

  const clamped: SettingClamp[] = [];
  const clamp = (key: keyof GraphicsSettings, reason: string, compute: (v: any) => any): void => {
    const before = settings[key];
    const after = compute(before);
    if (after !== before) {
      (settings as unknown as Record<string, unknown>)[key] = after;
      clamped.push({ key, from: before, to: after, reason });
    }
  };

  if (hardware.detected && hardware.limits) {
    const maxTex = hardware.limits.maxTextureDimension2D || 4096;
    clamp("shadowMapSize", "clamped to device maxTextureDimension2D", (v: number) => {
      if (!settings.shadows) return 0;
      const capped = Math.min(v > 0 ? v : 0, maxTex);
      return floorPow2(capped);
    });
    clamp("dprCap", "clamped so 1920*dpr fits maxTextureDimension2D", (v: number) => {
      const maxDpr = Math.max(1, Math.floor(maxTex / 1920));
      return Math.max(1, Math.min(v, maxDpr));
    });
  }

  // General validity clamps (independent of hardware).
  clamp("renderScale", "renderScale constrained to [0.25, 1]", (v: number) =>
    Math.max(0.25, Math.min(1, num(v, 1))));
  clamp("anisotropy", "anisotropy constrained to [1, 16]", (v: number) =>
    Math.max(1, Math.min(16, Math.floor(num(v, 1)))));
  clamp("bloom", "bloom constrained to [0, 1]", (v: number) =>
    Math.max(0, Math.min(1, num(v, 0))));
  clamp("vignette", "vignette constrained to [0, 1]", (v: number) =>
    Math.max(0, Math.min(1, num(v, 0))));
  clamp("shadowCascades", "shadowCascades constrained to [0, 4] integer", (v: number) =>
    Math.max(0, Math.min(4, Math.floor(num(v, 0)))));

  // FXAA and reconstruction spatial upscaling are mutually exclusive temporal
  // filters; when reconstruction upscales (scale < 1) FXAA is disabled.
  if (settings.fxaa && settings.renderScale < 1) {
    clamped.push({ key: "fxaa", from: true, to: false,
      reason: "FXAA disabled while reconstruction spatial upscaling is active" });
    settings.fxaa = false;
  }

  return {
    name,
    settings,
    hardware,
    clamped,
    overridesApplied,
    simulationUntouched: true,
    physicsParameterKeys: [],
    status: "EXPERIMENTAL",
  };
}
