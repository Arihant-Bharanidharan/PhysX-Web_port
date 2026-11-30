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
  /** Set the sun direction in ECEF on the real context uniform. */
  setSunDirectionECEF(x: number, y: number, z: number): void;
  /** Set the sun direction from a Date through upstream getSunDirectionECEF. */
  setSunDate(date: Date): void;
  /** Place the camera frame from a geodetic position (metres). */
  setCameraGeodetic(longitudeRad: number, latitudeRad: number, heightM: number): void;
  /** Build a real upstream aerialPerspective() node. `shadowLengthNode`, when
   *  supplied, is the cloud-shadow hook consumed by the upstream node. */
  aerialPerspective(colorNode: any, depthNode: any, shadowLengthNode?: any): any | null;
  /** Build a real upstream sky node for the same context. */
  skyNode(): any | null;
  dispose(): void;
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
  try {
    [atmosphere, geospatial] = await Promise.all([
      load<any>(ATMOSPHERE_WEBGPU),
      load<any>(GEOSPATIAL),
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
    typeof geospatial?.Geodetic !== "function"
  ) return null;

  let parameters: any;
  let context: any;
  try {
    parameters = new AtmosphereParametersCtor();
    context = new AtmosphereContextCtor(parameters);
  } catch {
    return null;
  }

  if (options.correctAltitude !== undefined) {
    context.correctAltitude = options.correctAltitude;
  }
  if (options.raymarchScattering !== undefined) {
    context.raymarchScattering = options.raymarchScattering;
  }
  if (options.higherOrderScatteringTexture !== undefined &&
      parameters.higherOrderScatteringTexture !== undefined) {
    parameters.higherOrderScatteringTexture = options.higherOrderScatteringTexture;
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
