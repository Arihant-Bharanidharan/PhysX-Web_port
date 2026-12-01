/** `physx-web/atmospheric-transport` — real spectral atmospheric transport.
 *
 * This is a lazy ESM entry: importing it evaluates NO three.js module. Every
 * third-party module is resolved through `loadModule` (or an injected `load`)
 * using pinned specifier strings. No physics or rendering engine is
 * reimplemented here: the whole LUT bake / transmittance / scattering pipeline
 * is the real upstream `@takram/three-atmosphere` WebGPU implementation of
 * Bruneton precomputed atmospheric scattering (with Hillaire higher-order
 * scattering and an optional camera→object raymarch).
 *
 * HONESTY CONTRACT
 *  - This is NOT the decorative `SkyMesh` analytic model in `effects.ts`. It is
 *    the upstream precomputed LUT/raymarch transport pipeline.
 *  - It is still an APPROXIMATION: three wavelengths (680/550/440 nm), finite
 *    LUT resolutions, `worldToUnit` unit scaling and a `minCosLight` cutoff.
 *    See ATMOSPHERIC_TRANSPORT_APPROXIMATIONS. No claim of unrestricted
 *    spectral transport is made.
 *  - Every returned object is a genuine upstream instance. A missing module or
 *    export returns null; no neutral node or fabricated success is produced.
 *  - GPU timer / memory / denoiser timings are NOT measured here and stay null.
 *    This wrapper never self-promotes to VERIFIED.
 */

import { loadModule } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

export interface AtmosphericTransportDeps {
  load?: LoadFn;
}

export interface AtmosphereDensityLayer {
  readonly width: number;
  readonly expTerm: number;
  readonly expScale: number;
  readonly linearTerm: number;
  readonly constantTerm: number;
}

/** Supported numeric fields of the pinned upstream AtmosphereParameters API. */
export interface AtmosphericNumericalParameters {
  readonly solarIrradiance?: Vec3Tuple;
  readonly sunAngularRadius?: number;
  readonly bottomRadius?: number;
  readonly topRadius?: number;
  readonly rayleighDensity?: readonly [AtmosphereDensityLayer, AtmosphereDensityLayer];
  readonly rayleighScattering?: Vec3Tuple;
  readonly mieDensity?: readonly [AtmosphereDensityLayer, AtmosphereDensityLayer];
  readonly mieScattering?: Vec3Tuple;
  readonly mieExtinction?: Vec3Tuple;
  readonly miePhaseFunctionG?: number;
  readonly absorptionDensity?: readonly [AtmosphereDensityLayer, AtmosphereDensityLayer];
  readonly absorptionExtinction?: Vec3Tuple;
  readonly groundAlbedo?: Vec3Tuple;
  readonly minCosLight?: number;
}

export interface AtmosphericLutResolution {
  readonly transmittance?: readonly [number, number];
  readonly irradiance?: readonly [number, number];
  readonly multipleScattering?: readonly [number, number];
  readonly scattering?: Readonly<{ radius: number; cosView: number; cosLight: number; cosViewLight: number }>;
}

type Vec3Tuple = readonly [number, number, number];

/** Pinned upstream specifiers + exact export names. Drift is surfaced. */
export const ATMOSPHERE_WEBGPU = "@takram/three-atmosphere/webgpu";
export const GEOSPATIAL = "@takram/three-geospatial";
export const GEOSPATIAL_WEBGPU = "@takram/three-geospatial/webgpu";
const THREE_WEBGPU = "three/webgpu";
const THREE_TSL = "three/tsl";

export const ATMOSPHERIC_TRANSPORT_CLASSIFICATION =
  "UPSTREAM @takram/three-atmosphere/webgpu (Bruneton precomputed scattering)";

export const ATMOSPHERIC_TRANSPORT_DESCRIPTOR = Object.freeze({
  specifier: ATMOSPHERE_WEBGPU,
  exportName: "aerialPerspective",
  classification: ATMOSPHERIC_TRANSPORT_CLASSIFICATION,
  kind: "node-factory",
  pinnedVersion: "@takram/three-atmosphere@0.19.1",
  geospatialSpecifier: GEOSPATIAL,
  geospatialWebGPUSpecifier: GEOSPATIAL_WEBGPU,
  /** Peer metadata read from the installed package.json: >=0.170.0, satisfied
   *  by the pinned three@0.187.0 (no upper-bound drift for this package). */
  threePeerRange: ">=0.170.0",
  threeMinimumVersion: "0.170.0",
  threePinnedVersion: "0.187.0",
});

/** Numerical approximations actually used by the pinned upstream model. These
 *  are documented rather than hidden; none of them is an unrestricted spectral
 *  transport claim. */
export const ATMOSPHERIC_TRANSPORT_APPROXIMATIONS = Object.freeze({
  model: "Eric Bruneton precomputed atmospheric scattering, 4D scattering LUT",
  higherOrderScattering: "Sebastien Hillaire multiple-scattering LUT",
  wavelengthsNm: Object.freeze([680, 550, 440]),
  worldToUnit: 0.001,
  raymarch: "optional camera->object raymarch with STBN temporal noise",
  correctAltitude: "compensates ellipsoid error above ~10000 m",
  minCosLight: "cos(120 degrees) lower bound on sun light",
  combinedScatteringTextures: true,
  higherOrderScatteringTexture: true,
  directIrradiance: "approximated for small-scale scenes only",
  indirectIrradiance: "approximated for small-scale scenes only",
  honesty:
    "A finite-wavelength, finite-LUT numerical model, not unrestricted " +
    "spectral atmospheric transport.",
});

export interface AtmosphericTransportOptions {
  /** Initial sun direction in ECEF (Vector3-like {x,y,z}). */
  sunDirectionECEF?: { x: number; y: number; z: number };
  /** Compute the sun direction from a JS Date via upstream getSunDirectionECEF. */
  sunDate?: Date;
  /** Geodetic camera placement {longitude, latitude, height} in radians/metres. */
  cameraGeodetic?: { longitude: number; latitude: number; height: number };
  /** Correct altitude above ~10000 m (upstream default true). */
  correctAltitude?: boolean;
  /** Raymarch scattered light between camera and objects (upstream default). */
  raymarchScattering?: boolean;
  /** Higher-order scattering LUT (upstream default true). */
  higherOrderScatteringTexture?: boolean;
  /** Apply supported physical atmosphere fields before constructing the LUT context. */
  numericalParameters?: AtmosphericNumericalParameters;
  /** Runtime Bruneton ray-scattering sample counts (upstream default [4, 14]). */
  scatteringSampleCount?: readonly [number, number];
  /** Upstream LUT dimensions. Omitted dimensions retain pinned-library defaults. */
  lutResolution?: AtmosphericLutResolution;
}

export interface AtmosphericTransportHandle {
  readonly specifier: string;
  readonly exportName: string;
  readonly classification: string;
  readonly pinnedVersion: string;
  readonly approximations: typeof ATMOSPHERIC_TRANSPORT_APPROXIMATIONS;
  /** Genuine upstream AtmosphereContext instance. */
  readonly context: any;
  /** Genuine upstream AtmosphereParameters instance. */
  readonly parameters: any;
  verified: false;
  selfPromotion: "none";
  gpuFrameTimeMs: null;
  gpuMemoryBytes: null;
  denoiseReconstructionMs: null;
  getLutResolution(): Required<AtmosphericLutResolution>;
  /** Update supported LUT dimensions. Call regenerateLUT to rebuild allocated textures. */
  setLutResolution(resolution: AtmosphericLutResolution): void;
  /** Set the sun direction in ECEF on the real context uniform. */
  setSunDirectionECEF(x: number, y: number, z: number): void;
  /** Set the sun direction from a Date through upstream getSunDirectionECEF. */
  setSunDate(date: Date): void;
  /** Place the camera frame from a geodetic position (metres). */
  setCameraGeodetic(longitudeRad: number, latitudeRad: number, heightM: number): void;
  /** Update upstream Bruneton coefficients. Call regenerateLUT to recompute dependent LUTs. */
  updateNumericalParameters(parameters: AtmosphericNumericalParameters): void;
  /** Reallocate upstream LUT textures for current dimensions and recompute all LUTs. */
  regenerateLUT(renderer: unknown): Promise<void>;
  /** Update ray-scattering samples; this is independent of LUT dimensions. */
  setScatteringSampleCount(x: number, y: number): void;
  /** Build a real upstream aerialPerspective() node. `shadowLengthNode`, when
   *  supplied, is the cloud-shadow hook consumed by the upstream node. */
  aerialPerspective(colorNode: any, depthNode: any, shadowLengthNode?: any): any | null;
  /** Build a real upstream sky node for the same context. */
  skyNode(): any | null;
  dispose(): void;
}

function requireFinite(value: number, key: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`${key} must be finite`);
}

function setVector(target: any, value: Vec3Tuple, key: string, nonnegative = false): void {
  if (!Array.isArray(value) || value.length !== 3) throw new TypeError(`${key} must be an xyz triple`);
  value.forEach((component, index) => {
    requireFinite(component, `${key}[${index}]`);
    if (nonnegative && component < 0) throw new RangeError(`${key}[${index}] must be nonnegative`);
  });
  if (typeof target?.set !== "function") throw new TypeError(`upstream ${key} vector is unavailable`);
  target.set(value[0], value[1], value[2]);
}

function setDensityProfile(target: any, value: AtmosphericNumericalParameters[keyof AtmosphericNumericalParameters], key: string): void {
  if (!Array.isArray(value) || value.length !== 2 || !Array.isArray(target?.layers) || target.layers.length !== 2) {
    throw new TypeError(`${key} must contain exactly two upstream density layers`);
  }
  const keys = ["width", "expTerm", "expScale", "linearTerm", "constantTerm"] as const;
  for (let layer = 0; layer < 2; layer += 1) {
    const next = value[layer] as AtmosphereDensityLayer;
    for (const field of keys) {
      const component = next[field];
      requireFinite(component, `${key}[${layer}].${field}`);
      if (field === "width" && component < 0) throw new RangeError(`${key}[${layer}].width must be nonnegative`);
      target.layers[layer][field === "expTerm" ? "expTerm" : field] = component;
    }
  }
}

function setTextureSize(target: any, value: readonly number[], key: string): void {
  if (!Array.isArray(value) || value.length !== 2 ||
      value.some((dimension) => !Number.isInteger(dimension) || dimension < 1 || dimension > 8192)) {
    throw new RangeError(`${key} must be two integer dimensions in [1, 8192]`);
  }
  if (typeof target?.set !== "function") throw new TypeError(`upstream ${key} is unavailable`);
  target.set(value[0], value[1]);
}

function applyLutResolution(parameters: any, resolution: AtmosphericLutResolution = {}): void {
  if (resolution.transmittance) setTextureSize(parameters.transmittanceTextureSize, resolution.transmittance, "transmittance LUT");
  if (resolution.irradiance) setTextureSize(parameters.irradianceTextureSize, resolution.irradiance, "irradiance LUT");
  if (resolution.multipleScattering) setTextureSize(parameters.multipleScatteringTextureSize, resolution.multipleScattering, "multiple-scattering LUT");
  if (resolution.scattering) {
    const fields = [
      ["radius", "scatteringTextureRadiusSize"],
      ["cosView", "scatteringTextureCosViewSize"],
      ["cosLight", "scatteringTextureCosLightSize"],
      ["cosViewLight", "scatteringTextureCosViewLightSize"],
    ] as const;
    for (const [publicName, upstreamName] of fields) {
      const dimension = resolution.scattering[publicName];
      if (!Number.isInteger(dimension) || dimension < 1 || dimension > 2048) {
        throw new RangeError(`scattering LUT ${publicName} size must be an integer in [1, 2048]`);
      }
      parameters[upstreamName] = dimension;
    }
  }
}

function readLutResolution(parameters: any): Required<AtmosphericLutResolution> {
  const vector2 = (v: any): readonly [number, number] => [v.x, v.y];
  return Object.freeze({
    transmittance: vector2(parameters.transmittanceTextureSize),
    irradiance: vector2(parameters.irradianceTextureSize),
    multipleScattering: vector2(parameters.multipleScatteringTextureSize),
    scattering: Object.freeze({
      radius: parameters.scatteringTextureRadiusSize,
      cosView: parameters.scatteringTextureCosViewSize,
      cosLight: parameters.scatteringTextureCosLightSize,
      cosViewLight: parameters.scatteringTextureCosViewLightSize,
    }),
  });
}

function applyNumericalParameters(parameters: any, overrides: AtmosphericNumericalParameters): void {
  const vectorFields = [
    ["solarIrradiance", true], ["rayleighScattering", true], ["mieScattering", true],
    ["mieExtinction", true], ["absorptionExtinction", true], ["groundAlbedo", true],
  ] as const;
  for (const [key, nonnegative] of vectorFields) {
    const value = overrides[key];
    if (value !== undefined) {
      setVector(parameters[key], value, key, nonnegative);
      if (key === "groundAlbedo" && value.some((component) => component > 1)) {
        throw new RangeError("groundAlbedo components must be in [0, 1]");
      }
    }
  }
  const scalarFields = [
    "sunAngularRadius", "bottomRadius", "topRadius", "miePhaseFunctionG", "minCosLight",
  ] as const;
  for (const key of scalarFields) {
    const value = overrides[key];
    if (value !== undefined) { requireFinite(value, key); parameters[key] = value; }
  }
  if (parameters.sunAngularRadius <= 0 || parameters.bottomRadius <= 0 || parameters.topRadius <= parameters.bottomRadius) {
    throw new RangeError("sunAngularRadius and bottomRadius must be positive, and topRadius must exceed bottomRadius");
  }
  if (parameters.miePhaseFunctionG < -1 || parameters.miePhaseFunctionG > 1 ||
      parameters.minCosLight < -1 || parameters.minCosLight > 1) {
    throw new RangeError("miePhaseFunctionG and minCosLight must be in [-1, 1]");
  }
  const densityFields = ["rayleighDensity", "mieDensity", "absorptionDensity"] as const;
  for (const key of densityFields) {
    const value = overrides[key];
    if (value !== undefined) setDensityProfile(parameters[key], value, key);
  }
  parameters.update?.();
}

function validateScatteringSampleCount(x: number, y: number): void {
  if (![x, y].every((v) => Number.isInteger(v) && v >= 1 && v <= 512)) {
    throw new RangeError("scattering sample counts must be integers in [1, 512]");
  }
}

/** Create the real upstream atmospheric-transport rig. Returns null when a
 *  pinned module/export is genuinely unavailable. */
export async function createAtmosphericTransport(
  options: AtmosphericTransportOptions = {},
  deps: AtmosphericTransportDeps = {},
): Promise<AtmosphericTransportHandle | null> {
  const load = deps.load ?? loadModule;

  let atmosphere: any;
  let geospatial: any;
  let geospatialWebGPU: any;
  let threeWebGPU: any;
  try {
    [atmosphere, geospatial, geospatialWebGPU, threeWebGPU] = await Promise.all([
      load<any>(ATMOSPHERE_WEBGPU),
      load<any>(GEOSPATIAL),
      load<any>(GEOSPATIAL_WEBGPU),
      load<any>(THREE_WEBGPU),
    ]);
  } catch {
    return null;
  }

  const AtmosphereContextCtor = atmosphere?.AtmosphereContext;
  const AtmosphereParametersCtor = atmosphere?.AtmosphereParameters;
  const aerialPerspectiveFactory = atmosphere?.aerialPerspective;
  const skyFactory = atmosphere?.sky;
  if (
    typeof AtmosphereContextCtor !== "function" ||
    typeof AtmosphereParametersCtor !== "function" ||
    typeof aerialPerspectiveFactory !== "function" ||
    typeof skyFactory !== "function" ||
    typeof geospatial?.Ellipsoid !== "function" ||
    typeof geospatial?.Geodetic !== "function" ||
    typeof geospatialWebGPU?.isFloatLinearSupported !== "function" ||
    typeof threeWebGPU?.FloatType !== "number" ||
    typeof threeWebGPU?.HalfFloatType !== "number"
  ) return null;

  let parameters: any;
  let context: any;
  try {
    parameters = new AtmosphereParametersCtor();
  } catch {
    return null;
  }
  if (options.numericalParameters) applyNumericalParameters(parameters, options.numericalParameters);
  applyLutResolution(parameters, options.lutResolution);
  if (options.higherOrderScatteringTexture !== undefined &&
      parameters.higherOrderScatteringTexture !== undefined) {
    parameters.higherOrderScatteringTexture = options.higherOrderScatteringTexture;
  }
  parameters.update?.();
  if (options.scatteringSampleCount) validateScatteringSampleCount(...options.scatteringSampleCount);
  try { context = new AtmosphereContextCtor(parameters); } catch { return null; }
  if (options.scatteringSampleCount) {
    const uniform = context.scatteringSampleCount?.value;
    if (!uniform || typeof uniform.set !== "function") throw new Error("upstream scattering sample uniform is unavailable");
    uniform.set(...options.scatteringSampleCount);
  }

  if (options.correctAltitude !== undefined) {
    context.correctAltitude = options.correctAltitude;
  }
  if (options.raymarchScattering !== undefined) {
    context.raymarchScattering = options.raymarchScattering;
  }
  const ellipsoid = geospatial.Ellipsoid.WGS84;
  const applyGeodetic = (longitudeRad: number, latitudeRad: number, heightM: number): void => {
    try {
      const position = new geospatial.Geodetic(longitudeRad, latitudeRad, heightM)
        .toECEF(undefined, { ellipsoid });
      const frame = ellipsoid.getNorthUpEastFrame(position);
      if (context.matrixWorldToECEF?.value) context.matrixWorldToECEF.value.copy(frame);
    } catch {
      // Real configuration failure is surfaced by the caller's frame assertions;
      // never fabricate a matrix.
    }
  };

  const applySun = (x: number, y: number, z: number): void => {
    if (context.sunDirectionECEF?.value) {
      context.sunDirectionECEF.value.set(x, y, z);
    }
  };

  if (typeof options.sunDirectionECEF === "object") {
    const { x, y, z } = options.sunDirectionECEF;
    applySun(x, y, z);
  } else if (options.sunDate instanceof Date && typeof geospatial.getSunDirectionECEF === "function") {
    try {
      const sun = geospatial.getSunDirectionECEF(options.sunDate, context.sunDirectionECEF?.value);
      if (sun && typeof sun.x === "number") applySun(sun.x, sun.y, sun.z);
    } catch { /* leave the upstream default sun direction in place */ }
  }

  if (options.cameraGeodetic) {
    const { longitude, latitude, height } = options.cameraGeodetic;
    applyGeodetic(longitude, latitude, height);
  }

  let disposed = false;
  return {
    specifier: ATMOSPHERE_WEBGPU,
    exportName: "aerialPerspective",
    classification: ATMOSPHERIC_TRANSPORT_CLASSIFICATION,
    pinnedVersion: ATMOSPHERIC_TRANSPORT_DESCRIPTOR.pinnedVersion as string,
    approximations: ATMOSPHERIC_TRANSPORT_APPROXIMATIONS,
    context,
    parameters,
    verified: false,
    selfPromotion: "none",
    gpuFrameTimeMs: null,
    gpuMemoryBytes: null,
    denoiseReconstructionMs: null,

    getLutResolution(): Required<AtmosphericLutResolution> {
      return readLutResolution(parameters);
    },
    setLutResolution(resolution: AtmosphericLutResolution): void {
      if (disposed) return;
      applyLutResolution(parameters, resolution);
      parameters.update?.();
    },

    setSunDirectionECEF(x: number, y: number, z: number): void {
      if (!disposed) applySun(x, y, z);
    },
    setSunDate(date: Date): void {
      if (disposed || !(date instanceof Date) ||
          typeof geospatial.getSunDirectionECEF !== "function") return;
      try {
        const sun = geospatial.getSunDirectionECEF(date, context.sunDirectionECEF?.value);
        if (sun && typeof sun.x === "number") applySun(sun.x, sun.y, sun.z);
      } catch { /* keep the previous real sun direction */ }
    },
    setCameraGeodetic(longitudeRad: number, latitudeRad: number, heightM: number): void {
      if (!disposed) applyGeodetic(longitudeRad, latitudeRad, heightM);
    },
    updateNumericalParameters(next: AtmosphericNumericalParameters): void {
      if (disposed) return;
      applyNumericalParameters(parameters, next);
    },
    async regenerateLUT(renderer: unknown): Promise<void> {
      if (disposed) throw new Error("atmospheric transport handle is disposed");
      const lut = context.lutNode;
      if (!lut || typeof lut.updateTextures !== "function" || !lut.textures) {
        throw new Error("render the atmosphere once before requesting upstream LUT regeneration");
      }
      parameters.update?.();
      const textureType = geospatialWebGPU.isFloatLinearSupported(renderer)
        ? (lut.textureType ?? threeWebGPU.FloatType)
        : threeWebGPU.HalfFloatType;
      // The upstream setup path is normally called from NodeBuilder.setup.
      // Re-run it here so changed dimensions resize/recreate the real textures
      // before the canonical upstream compute passes are dispatched.
      lut.textures.setup(parameters, textureType);
      await lut.updateTextures(renderer);
    },
    setScatteringSampleCount(x: number, y: number): void {
      if (disposed) return;
      validateScatteringSampleCount(x, y);
      const uniform = context.scatteringSampleCount?.value;
      if (!uniform || typeof uniform.set !== "function") throw new Error("upstream scattering sample uniform is unavailable");
      uniform.set(x, y);
    },
    aerialPerspective(colorNode: any, depthNode: any, shadowLengthNode?: any): any | null {
      if (disposed || colorNode == null || depthNode == null) return null;
      try {
        const args: any[] = [colorNode, depthNode];
        if (shadowLengthNode != null) {
          // cloud-shadow hook: the upstream node consumes a shadow-length node.
          args.push(null, shadowLengthNode);
        }
        const node = aerialPerspectiveFactory(...args);
        return node ?? null;
      } catch {
        return null;
      }
    },
    skyNode(): any | null {
      if (disposed) return null;
      try { return skyFactory() ?? null; } catch { return null; }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      try { context?.dispose?.(); } catch { /* advisory */ }
      try { parameters?.dispose?.(); } catch { /* advisory */ }
    },
  };
}

/** Capability record for honest reporting; never self-promotes to VERIFIED. */
export function getAtmosphericTransportCapabilities() {
  return Object.freeze({
    descriptor: ATMOSPHERIC_TRANSPORT_DESCRIPTOR,
    approximations: ATMOSPHERIC_TRANSPORT_APPROXIMATIONS,
    classification: ATMOSPHERIC_TRANSPORT_CLASSIFICATION,
    requiresWebGPU: true,
    threePeerRange: ">=0.170.0",
    threeMinimumVersion: "0.170.0",
    verified: false,
  });
}
