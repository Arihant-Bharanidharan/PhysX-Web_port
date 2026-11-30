/** `physx-web/cinematic` — REAL upstream lighting / atmosphere / post FX.
 *
 * This module is a lazy ESM entry: importing it evaluates no three.js module.
 * Every upstream module is resolved at call time through `load` (default: the
 * shared cached `loadModule`). Callers can inject faithful doubles in Node
 * gates; on a real GPU the modules are the pinned versions declared in
 * `package.json` (three@0.187.0, three-gpu-pathtracer@0.0.28).
 *
 * HONESTY CONTRACT
 *  - Every effect is a real upstream class/factory. Nothing here implements a
 *    shader, a shadow algorithm, a sky model or a post-processing kernel.
 *  - Missing modules or missing genuine inputs fail closed with a typed error.
 *    No neutral node, blank texture or placeholder light is ever returned.
 *  - Returned telemetry describes APPLIED options (what the upstream object
 *    actually received), never requested-but-ignored options.
 *  - `/addons/` specifiers are the pinned `three@0.187.0` public export map;
 *    `three/tsl` is the pinned TSL entry. A future upstream version that
 *    renames an export is reported as a blocker, not silently degraded.
 */

import { loadModule } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

export interface CinematicDeps {
  load?: LoadFn;
}

/** A pinned specifier + exact export name. Drift is surfaced, never guessed. */
export interface CinematicDescriptor {
  readonly feature: CinematicFeatureName;
  readonly specifier: string;
  readonly exportName: string;
  readonly kind: "factory" | "class";
  /** Option keys that must carry real TSL nodes / objects before construction. */
  readonly requiredInputs: readonly string[];
  /** Option keys forwarded to the upstream factory when present. */
  readonly forwardedOptions: readonly string[];
}

export type CinematicFeatureName =
  | "depth-of-field"
  | "motion-blur"
  | "bloom"
  | "lut3d"
  | "color-grading"
  | "tone-mapping"
  | "taa"
  | "temporal-reprojection"
  | "recurrent-denoise"
  | "fxaa"
  | "smaa"
  | "sharpen"
  | "chromatic-aberration"
  | "rgb-shift"
  | "sepia"
  | "bleach-bypass"
  | "afterimage"
  | "ssgi"
  | "ssr"
  | "sss"
  | "ao"
  | "godrays"
  | "sky"
  | "decals";

const ADDON = "three/addons/tsl/display/";

/** The complete, pinned registry. Each entry was checked against the source
 *  of the installed version before being added. */
export const CINEMATIC_DESCRIPTORS: Readonly<Record<CinematicFeatureName, CinematicDescriptor>> = Object.freeze({
  "depth-of-field": { feature: "depth-of-field", specifier: `${ADDON}DepthOfFieldNode.js`, exportName: "dof", kind: "factory", requiredInputs: ["color", "viewZ"], forwardedOptions: ["focusDistance", "focalLength", "bokehScale"] },
  "motion-blur":     { feature: "motion-blur",     specifier: `${ADDON}MotionBlur.js`,      exportName: "motionBlur", kind: "factory", requiredInputs: ["color", "velocity"], forwardedOptions: ["numSamples"] },
  "bloom":           { feature: "bloom",           specifier: `${ADDON}BloomNode.js`,       exportName: "bloom", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["strength", "radius", "threshold"] },
  "lut3d":           { feature: "lut3d",           specifier: `${ADDON}Lut3DNode.js`,       exportName: "lut3D", kind: "factory", requiredInputs: ["color", "lut"], forwardedOptions: ["sizeLut", "intensity"] },
  "color-grading":   { feature: "color-grading",   specifier: `${ADDON}FilmNode.js`,        exportName: "film", kind: "factory", requiredInputs: ["color"], forwardedOptions: [] },
  "tone-mapping":    { feature: "tone-mapping",    specifier: "three/tsl",                 exportName: "toneMapping", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["mapping", "exposure"] },
  "taa":             { feature: "taa",             specifier: `${ADDON}TAAUNode.js`,        exportName: "taau", kind: "factory", requiredInputs: ["color", "depth", "velocity", "camera"], forwardedOptions: [] },
  "temporal-reprojection": { feature: "temporal-reprojection", specifier: `${ADDON}TemporalReprojectNode.js`, exportName: "temporalReproject", kind: "factory", requiredInputs: ["color", "depth", "normal", "velocity", "camera"], forwardedOptions: [] },
  "recurrent-denoise": { feature: "recurrent-denoise", specifier: `${ADDON}RecurrentDenoiseNode.js`, exportName: "recurrentDenoise", kind: "factory", requiredInputs: ["color", "camera"], forwardedOptions: [] },
  "fxaa":            { feature: "fxaa",            specifier: `${ADDON}FXAANode.js`,        exportName: "fxaa", kind: "factory", requiredInputs: ["color"], forwardedOptions: [] },
  "smaa":            { feature: "smaa",            specifier: `${ADDON}SMAANode.js`,        exportName: "smaa", kind: "factory", requiredInputs: ["color"], forwardedOptions: [] },
  "sharpen":         { feature: "sharpen",         specifier: `${ADDON}SharpenNode.js`,     exportName: "sharpen", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["sharpness", "denoise"] },
  "chromatic-aberration": { feature: "chromatic-aberration", specifier: `${ADDON}ChromaticAberrationNode.js`, exportName: "chromaticAberration", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["strength", "center", "scale"] },
  "rgb-shift":       { feature: "rgb-shift",       specifier: `${ADDON}RGBShiftNode.js`,    exportName: "rgbShift", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["amount", "angle"] },
  "sepia":           { feature: "sepia",           specifier: `${ADDON}Sepia.js`,           exportName: "sepia", kind: "factory", requiredInputs: ["color"], forwardedOptions: [] },
  "bleach-bypass":   { feature: "bleach-bypass",   specifier: `${ADDON}BleachBypass.js`,    exportName: "bleach", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["opacity"] },
  "afterimage":      { feature: "afterimage",      specifier: `${ADDON}AfterImageNode.js`,  exportName: "afterImage", kind: "factory", requiredInputs: ["color"], forwardedOptions: ["damp"] },
  "ssgi":            { feature: "ssgi",            specifier: `${ADDON}SSGINode.js`,        exportName: "ssgi", kind: "factory", requiredInputs: ["color", "depth", "normal", "camera"], forwardedOptions: [] },
  "ssr":             { feature: "ssr",             specifier: `${ADDON}SSRNode.js`,         exportName: "ssr", kind: "factory", requiredInputs: ["color", "depth", "normal"], forwardedOptions: ["intensity", "maxRoughness", "thickness"] },
  "sss":             { feature: "sss",             specifier: `${ADDON}SSSNode.js`,         exportName: "sss", kind: "factory", requiredInputs: ["depth", "camera", "light"], forwardedOptions: [] },
  "ao":              { feature: "ao",              specifier: `${ADDON}GTAONode.js`,        exportName: "ao", kind: "factory", requiredInputs: ["depth", "normal", "camera"], forwardedOptions: [] },
  "godrays":         { feature: "godrays",         specifier: `${ADDON}GodraysNode.js`,     exportName: "godrays", kind: "factory", requiredInputs: ["depth", "camera", "light"], forwardedOptions: [] },
  "sky":             { feature: "sky",             specifier: "three/addons/objects/Sky.js", exportName: "Sky", kind: "class", requiredInputs: [], forwardedOptions: [] },
  "decals":          { feature: "decals",          specifier: "three/addons/geometries/DecalGeometry.js", exportName: "DecalGeometry", kind: "class", requiredInputs: ["mesh", "position", "orientation", "size"], forwardedOptions: [] },
});

export const CINEMATIC_FEATURES: readonly CinematicFeatureName[] = Object.freeze(
  Object.keys(CINEMATIC_DESCRIPTORS) as CinematicFeatureName[],
);

export class CinematicModuleError extends Error {
  readonly code = "CINEMATIC_MODULE_UNAVAILABLE";
  constructor(feature: string, detail: string) {
    super(`cinematic feature "${feature}" is unavailable: ${detail}`);
    this.name = "CinematicModuleError";
    Object.setPrototypeOf(this, CinematicModuleError.prototype);
  }
}

export class MissingCinematicInputError extends Error {
  readonly code = "CINEMATIC_MISSING_INPUT";
  constructor(feature: string, key: string) {
    super(`cinematic feature "${feature}" requires a genuine input for "${key}"; refusing to fabricate one`);
    this.name = "MissingCinematicInputError";
    Object.setPrototypeOf(this, MissingCinematicInputError.prototype);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return `${error.name}: ${error.message}`;
  return String(error);
}

export interface CinematicPassOptions extends Record<string, unknown> {
  /** The principal real TSL node / texture for the effect. */
  color?: unknown;
  depth?: unknown;
  normal?: unknown;
  velocity?: unknown;
  viewZ?: unknown;
  light?: unknown;
  camera?: unknown;
  lut?: unknown;
  mesh?: unknown;
  position?: unknown;
  orientation?: unknown;
  size?: unknown;
  focusDistance?: unknown;
  focalLength?: unknown;
  bokehScale?: unknown;
  numSamples?: unknown;
  strength?: unknown;
  radius?: unknown;
  threshold?: unknown;
  intensity?: number;
  maxRoughness?: number;
  thickness?: number;
  sharpness?: number;
  denoise?: boolean;
  center?: unknown;
  scale?: number;
  amount?: number;
  angle?: number;
  opacity?: number;
  damp?: number;
  mapping?: number;
  exposure?: unknown;
  sizeLut?: number;
}

export interface CinematicPassResult {
  /** Exact pinned feature name. */
  readonly feature: CinematicFeatureName;
  /** Exact pinned specifier used. */
  readonly specifier: string;
  /** Exact export name used. */
  readonly exportName: string;
  /** The REAL upstream node/object. Never null. */
  readonly node: unknown;
  /** Option keys actually forwarded to the upstream factory. */
  readonly appliedOptions: readonly string[];
  /** Option keys requested but not in this upstream factory's signature. */
  readonly ignoredOptions: readonly string[];
  readonly verifiedByFactory: boolean;
}

/** Construct a real upstream pass. Any missing genuine input or missing module
 *  throws; there is deliberately no fallback object. */
export async function createCinematicPass(
  feature: CinematicFeatureName,
  options: CinematicPassOptions = {},
  deps: CinematicDeps = {},
): Promise<CinematicPassResult> {
  const descriptor = CINEMATIC_DESCRIPTORS[feature];
  if (!descriptor) {
    throw new CinematicModuleError(String(feature), "feature is not in the pinned registry");
  }
  for (const key of descriptor.requiredInputs) {
    if (options[key] == null) throw new MissingCinematicInputError(feature, key);
  }

  const load = deps.load ?? loadModule;
  let mod: any;
  try {
    mod = await load<any>(descriptor.specifier);
  } catch (error) {
    throw new CinematicModuleError(feature, `${descriptor.specifier}: ${describeError(error)}`);
  }
  const factory = mod?.[descriptor.exportName];
  if (typeof factory !== "function") {
    throw new CinematicModuleError(feature, `${descriptor.specifier} does not export ${descriptor.exportName}()`);
  }

  // Argument order is the pinned upstream signature, not a generic object spread.
  let args: unknown[];
  switch (feature) {
    case "depth-of-field": args = [options.color, options.viewZ, options.focusDistance, options.focalLength, options.bokehScale]; break;
    case "motion-blur":    args = [options.color, options.velocity, options.numSamples]; break;
    case "bloom":          args = [options.color, options.strength, options.radius, options.threshold]; break;
    case "lut3d":          args = [options.color, options.lut, options.sizeLut, options.intensity]; break;
    case "color-grading":  args = [options.color]; break;
    case "tone-mapping":   args = [options.mapping, options.exposure, options.color]; break;
    case "taa":            args = [options.color, options.depth, options.velocity, options.camera]; break;
    case "temporal-reprojection": args = [options.color, options.depth, options.normal, options.velocity, options.camera]; break;
    case "recurrent-denoise": args = [options.color, options.camera]; break;
    case "ssgi":           args = [options.color, options.depth, options.normal, options.camera]; break;
    case "ssr":            args = [options.color, options.depth, options.normal, {
      intensity: options.intensity, maxRoughness: options.maxRoughness, thickness: options.thickness,
    }]; break;
    case "sss":            args = [options.depth, options.camera, options.light]; break;
    case "ao":             args = [options.depth, options.normal, options.camera]; break;
    case "godrays":        args = [options.depth, options.camera, options.light]; break;
    case "sky":            args = []; break;
    case "decals":         args = [options.mesh, options.position, options.orientation, options.size]; break;
    case "fxaa":
    case "smaa":
    case "sepia":          args = [options.color]; break;
    case "sharpen":        args = [options.color, options.sharpness, options.denoise]; break;
    case "chromatic-aberration": args = [options.color, options.strength, options.center, options.scale]; break;
    case "rgb-shift":      args = [options.color, options.amount, options.angle]; break;
    case "bleach-bypass":  args = [options.color, options.opacity]; break;
    case "afterimage":     args = [options.color, options.damp]; break;
    default:               args = []; break;
  }

  let node: unknown;
  try {
    node = descriptor.kind === "class" ? new (factory as new (...a: unknown[]) => unknown)(...args) : factory(...args);
  } catch (error) {
    throw new CinematicModuleError(feature, `upstream construction failed: ${describeError(error)}`);
  }
  if (node == null) {
    throw new CinematicModuleError(feature, "upstream factory returned no object; refusing to report a fabricated pass");
  }

  const appliedOptions = descriptor.requiredInputs.concat(
    descriptor.forwardedOptions.filter((key) => options[key] !== undefined),
  );
  const ignoredOptions = Object.keys(options).filter((key) => !appliedOptions.includes(key));
  return Object.freeze({
    feature,
    specifier: descriptor.specifier,
    exportName: descriptor.exportName,
    node,
    appliedOptions: Object.freeze(appliedOptions),
    ignoredOptions: Object.freeze(ignoredOptions),
    verifiedByFactory: true,
  });
}

export interface CinematicCapability {
  readonly feature: CinematicFeatureName;
  readonly specifier: string;
  readonly exportName: string;
  readonly available: boolean;
  readonly reason: string;
}

export interface CinematicCapabilities {
  readonly available: boolean;
  readonly blocked: readonly string[];
  readonly features: readonly CinematicCapability[];
  readonly note: string;
}

/** Probe the real modules. A probe is NOT a rendered frame; it only establishes
 *  that the pinned exports resolve and are callable. */
export async function getCinematicCapabilities(deps: CinematicDeps = {}): Promise<CinematicCapabilities> {
  const load = deps.load ?? loadModule;
  const features: CinematicCapability[] = [];
  const blocked: string[] = [];
  // Avoid re-loading the same specifier (three/tsl, etc.) more than once.
  const cache = new Map<string, Promise<any>>();
  for (const descriptor of Object.values(CINEMATIC_DESCRIPTORS)) {
    let probe = cache.get(descriptor.specifier);
    if (!probe) {
      probe = load<any>(descriptor.specifier).catch((error) => ({ __loadError: describeError(error) }));
      cache.set(descriptor.specifier, probe);
    }
    const mod = await probe;
    const ok = typeof mod?.[descriptor.exportName] === "function";
    const reason = ok
      ? `${descriptor.specifier}#${descriptor.exportName} is callable (module resolution only, not a rendered frame).`
      : mod?.__loadError
        ? `failed to load ${descriptor.specifier}: ${mod.__loadError}`
        : `${descriptor.specifier} does not export ${descriptor.exportName}().`;
    features.push({ feature: descriptor.feature, specifier: descriptor.specifier, exportName: descriptor.exportName, available: ok, reason });
    if (!ok) blocked.push(`${descriptor.feature}: ${reason}`);
  }
  return Object.freeze({
    available: blocked.length === 0,
    blocked,
    features: Object.freeze(features),
    note: "Capability probing is not frame verification. Rendered evidence comes from the browser gate.",
  });
}

// ---------------------------------------------------------------------------
// Cascaded shadows — REAL upstream CSM (WebGL) and CSMShadowNode (WebGPU).
// ---------------------------------------------------------------------------

export interface CsmOptions {
  camera: unknown;
  parent: unknown;
  cascades?: number;
  maxFar?: number;
  mode?: "practical" | "uniform" | "logarithmic" | "custom";
  fade?: boolean;
  shadowMapSize?: number;
  lightDirection?: { x: number; y: number; z: number };
  lightIntensity?: number;
  shadowBias?: number;
  materials?: readonly unknown[];
}

export interface CsmHandle {
  readonly csm: unknown;
  readonly lights: readonly unknown[];
  readonly cascades: number;
  readonly mode: string;
  readonly fade: boolean;
  /** Apply the upstream CSM defines to a real material. */
  setupMaterial(material: unknown): void;
  /** Recompute the cascade frusta after a camera change. */
  update(): void;
  dispose(): void;
}

/** Build a real `CSM` instance with its real directional lights. The lights are
 *  added to the supplied parent (a real THREE.Scene); materials are configured
 *  through upstream `setupMaterial`, never by hand-editing shader strings. */
export async function createCascadedShadows(options: CsmOptions, deps: CinematicDeps = {}): Promise<CsmHandle> {
  if (options.camera == null || options.parent == null) {
    throw new MissingCinematicInputError("cascaded-shadows", "camera / parent");
  }
  const load = deps.load ?? loadModule;
  let mod: any;
  try {
    mod = await load<any>("three/addons/csm/CSM.js");
  } catch (error) {
    throw new CinematicModuleError("cascaded-shadows", `three/addons/csm/CSM.js: ${describeError(error)}`);
  }
  if (typeof mod?.CSM !== "function") {
    throw new CinematicModuleError("cascaded-shadows", "three/addons/csm/CSM.js does not export CSM()");
  }
  const data: Record<string, unknown> = {
    camera: options.camera,
    parent: options.parent,
    cascades: options.cascades ?? 3,
    maxFar: options.maxFar ?? 100000,
    mode: options.mode ?? "practical",
    shadowMapSize: options.shadowMapSize ?? 2048,
    lightDirection: options.lightDirection ?? { x: 1, y: -1, z: 1 },
    lightIntensity: options.lightIntensity ?? 3,
    lightNear: 1,
    lightFar: 2000,
    lightMargin: 200,
    shadowBias: options.shadowBias ?? -0.0001,
    customSplitsCallback: undefined,
  };
  const csm = new mod.CSM(data);
  csm.fade = options.fade === true;
  for (const material of options.materials ?? []) csm.setupMaterial(material);
  csm.update();
  return {
    csm,
    lights: (csm.lights ?? []).slice(),
    cascades: csm.cascades,
    mode: csm.mode,
    fade: csm.fade,
    setupMaterial(material: unknown): void { csm.setupMaterial(material); },
    update(): void { csm.update(); },
    dispose(): void { if (typeof csm.dispose === "function") csm.dispose(); },
  };
}

/** WebGPU cascaded soft shadows via the real upstream node. */
export async function createCascadedShadowNode(
  options: { light: unknown; cascades?: number; maxFar?: number; mode?: string; lightMargin?: number },
  deps: CinematicDeps = {},
): Promise<unknown> {
  if (options.light == null) throw new MissingCinematicInputError("cascaded-shadows", "light");
  const load = deps.load ?? loadModule;
  let mod: any;
  try {
    mod = await load<any>("three/addons/csm/CSMShadowNode.js");
  } catch (error) {
    throw new CinematicModuleError("cascaded-shadows", `three/addons/csm/CSMShadowNode.js: ${describeError(error)}`);
  }
  if (typeof mod?.CSMShadowNode !== "function") {
    throw new CinematicModuleError("cascaded-shadows", "CSMShadowNode.js does not export CSMShadowNode()");
  }
  return new mod.CSMShadowNode(options.light, {
    cascades: options.cascades ?? 3,
    maxFar: options.maxFar ?? 100000,
    mode: options.mode ?? "practical",
    lightMargin: options.lightMargin ?? 200,
  });
}

// ---------------------------------------------------------------------------
// Reflection probes — REAL upstream PMREMGenerator / CubeCamera.
// ---------------------------------------------------------------------------

export interface ReflectionProbeOptions {
  renderer: unknown;
  /** Baked source: a real scene for fromScene(), or a real equirect texture. */
  scene?: unknown;
  equirectangular?: unknown;
  /** Dynamic probe: real CubeRenderTarget + CubeCamera when supplied. */
  cubeTarget?: unknown;
  position?: { x: number; y: number; z: number };
  near?: number;
  far?: number;
  resolution?: number;
  sigma?: number;
}

export interface ReflectionProbeHandle {
  readonly texture: unknown;
  readonly target: unknown;
  readonly mode: "baked-scene" | "baked-equirect" | "dynamic-cube";
  /** Update a dynamic probe by actually rendering the scene into its cube map. */
  update(scene?: unknown): void;
  dispose(): void;
}

export async function createReflectionProbe(
  options: ReflectionProbeOptions,
  deps: CinematicDeps = {},
): Promise<ReflectionProbeHandle> {
  if (options.renderer == null) throw new MissingCinematicInputError("reflection-probes", "renderer");
  const load = deps.load ?? loadModule;
  let webgpu: any;
  try {
    webgpu = await load<any>("three/webgpu");
  } catch (error) {
    throw new CinematicModuleError("reflection-probes", `three/webgpu: ${describeError(error)}`);
  }
  if (typeof webgpu?.PMREMGenerator !== "function") {
    throw new CinematicModuleError("reflection-probes", "three/webgpu does not export PMREMGenerator()");
  }

  const cubeTarget: any = options.cubeTarget;
  if (cubeTarget != null) {
    if (typeof webgpu?.CubeCamera !== "function") {
      throw new CinematicModuleError("reflection-probes", "three/webgpu does not export CubeCamera()");
    }
    const p = options.position ?? { x: 0, y: 0, z: 0 };
    const camera = new webgpu.CubeCamera(options.near ?? 0.1, options.far ?? 1000, cubeTarget);
    camera.position.set(p.x, p.y, p.z);
    return {
      texture: cubeTarget.texture ?? null,
      target: cubeTarget,
      mode: "dynamic-cube",
      update(scene?: unknown): void {
        const s = scene ?? options.scene;
        if (s == null) throw new MissingCinematicInputError("reflection-probes", "scene");
        camera.update(options.renderer, s);
      },
      dispose(): void {
        if (typeof cubeTarget.dispose === "function") cubeTarget.dispose();
      },
    };
  }

  const pmrem = new webgpu.PMREMGenerator(options.renderer);
  let target: any;
  let mode: "baked-scene" | "baked-equirect";
  if (options.equirectangular != null) {
    target = pmrem.fromEquirectangular(options.equirectangular);
    mode = "baked-equirect";
  } else if (options.scene != null) {
    target = pmrem.fromScene(options.scene, options.sigma ?? 0, options.near ?? 0.1, options.far ?? 100);
    mode = "baked-scene";
  } else {
    throw new MissingCinematicInputError("reflection-probes", "scene / equirectangular / cubeTarget");
  }
  pmrem.dispose();
  return {
    texture: target?.texture ?? null,
    target,
    mode,
    update(): void { /* baked probe: rebuild via a new call, never a fake update */ },
    dispose(): void { if (typeof target?.dispose === "function") target.dispose(); },
  };
}

// ---------------------------------------------------------------------------
// Baked lightmaps — apply a REAL baked texture to a real material.
// ---------------------------------------------------------------------------

export interface LightmapOptions {
  material: unknown;
  texture: unknown;
  intensity?: number;
  uvChannel?: 0 | 1;
}

export interface LightmapResult {
  readonly applied: boolean;
  readonly intensity: number;
  readonly uvChannel: 0 | 1;
  readonly reason: string;
}

/** No bake is performed here — the caller provides a genuine lightmap texture
 *  produced by an upstream baker. This only wires it to a real material. */
export function applyLightmap(options: LightmapOptions): LightmapResult {
  if (options.material == null || options.texture == null) {
    throw new MissingCinematicInputError("lightmaps", "material / texture");
  }
  const material = options.material as Record<string, unknown>;
  if (!("lightMap" in material)) {
    throw new CinematicModuleError("lightmaps", "material has no real lightMap slot");
  }
  material.lightMap = options.texture;
  material.lightMapIntensity = options.intensity ?? 1;
  const channel = options.uvChannel ?? 0;
  const uv = material.lightMap as { channel?: number } | null;
  if (uv && typeof uv === "object" && "channel" in uv) uv.channel = channel;
  return Object.freeze({
    applied: true,
    intensity: options.intensity ?? 1,
    uvChannel: channel,
    reason: "Wired a caller-supplied baked texture into the material's real lightMap slot; no bake or fabrication performed here.",
  });
}

// ---------------------------------------------------------------------------
// Procedural sky — REAL upstream Sky (Preetham atmospheric scattering).
// ---------------------------------------------------------------------------

export interface SkyOptions {
  turbidity?: number;
  rayleigh?: number;
  mieCoefficient?: number;
  mieDirectionalG?: number;
  sunPosition?: { x: number; y: number; z: number };
  cloudCoverage?: number;
  cloudDensity?: number;
  cloudScale?: number;
  cloudSpeed?: number;
  cloudElevation?: number;
  showSunDisc?: boolean;
  time?: number;
  scale?: number;
}

export interface SkyHandle {
  readonly object: unknown;
  readonly applied: Readonly<Record<string, number | boolean>>;
  updateUniforms(options: SkyOptions): void;
}

export async function createProceduralSky(
  options: SkyOptions = {},
  deps: CinematicDeps = {},
): Promise<SkyHandle> {
  const pass = await createCinematicPass("sky", {}, deps);
  const sky: any = pass.node;
  const applied: Record<string, number | boolean> = {};
  function apply(o: SkyOptions): void {
    const u = sky?.material?.uniforms;
    if (!u || typeof u !== "object") throw new CinematicModuleError("sky", "upstream Sky has no material.uniforms");
    const set = (key: string, value: number | boolean | undefined): void => {
      if (value === undefined || !(key in u)) return;
      u[key].value = value;
      applied[key] = value;
    };
    set("turbidity", o.turbidity);
    set("rayleigh", o.rayleigh);
    set("mieCoefficient", o.mieCoefficient);
    set("mieDirectionalG", o.mieDirectionalG);
    set("cloudCoverage", o.cloudCoverage);
    set("cloudDensity", o.cloudDensity);
    set("cloudScale", o.cloudScale);
    set("cloudSpeed", o.cloudSpeed);
    set("cloudElevation", o.cloudElevation);
    set("showSunDisc", o.showSunDisc === undefined ? undefined : (o.showSunDisc ? 1 : 0));
    set("time", o.time);
    if (o.sunPosition && u.sunPosition) {
      u.sunPosition.value.set(o.sunPosition.x, o.sunPosition.y, o.sunPosition.z);
      applied.sunPosition = true;
    }
    if (o.scale !== undefined && typeof sky.scale?.setScalar === "function") {
      sky.scale.setScalar(o.scale);
      applied.scale = o.scale;
    }
  }
  apply(options);
  return {
    object: sky,
    // Expose a frozen SNAPSHOT so callers cannot mutate provenance, while the
    // internal accumulator stays writable for genuine updateUniforms() calls.
    get applied() { return Object.freeze({ ...applied }); },
    updateUniforms: apply,
  };
}
