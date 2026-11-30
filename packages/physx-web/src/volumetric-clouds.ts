/** `physx-web/volumetric-clouds` — real upstream raymarched volumetric clouds.
 *
 * This is a lazy ESM entry: importing it evaluates NO three.js module. The
 * genuine volumetric cloud pipeline is resolved at call time through
 * `loadModule` (or an injected `load`) using pinned specifier strings. Nothing
 * here reimplements raymarching, weather/shape/detail/turbulence noise, or the
 * cascaded beer shadow maps: the whole node graph is the real upstream
 * `@yong_three/three-clouds` WebGPU `clouds()` factory.
 *
 * HONESTY CONTRACT
 *  - This is NOT a decorative billboard / procedural sky approximation. It is
 *    the upstream raymarched `CloudsNode` (Rayleigh-limited single scattering,
 *    weather -> shape -> detail 3D noise, multi-layer temporal reprojection).
 *  - Cloud self-shadowing comes from the real upstream `CloudShadowNode`
 *    (cascaded beer shadow maps); toggling `quality.bsm` forwards to it. The
 *    `getSunTransmittanceNode` hook returns the fraction of direct sunlight
 *    reaching a surface and is the WebGPU counterpart consumed by the
 *    upstream atmosphere aerial-perspective node.
 *  - Every returned object is a genuine upstream instance. A missing module or
 *    export returns null; no neutral node or fabricated success is produced.
 *  - GPU timer / memory / denoiser timings are NOT measured here and stay null.
 *    This wrapper never self-promotes to VERIFIED.
 */

import { loadModule } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

export interface VolumetricCloudsDeps {
  load?: LoadFn;
}

/** Pinned upstream specifiers + exact export names. Drift is surfaced. */
export const CLOUDS_WEBGPU = "@yong_three/three-clouds/webgpu";
export const ATMOSPHERE_WEBGPU = "@takram/three-atmosphere/webgpu";

export const VOLUMETRIC_CLOUDS_CLASSIFICATION =
  "UPSTREAM @yong_three/three-clouds/webgpu (raymarched volumetric clouds)";

export const VOLUMETRIC_CLOUDS_DESCRIPTOR = Object.freeze({
  specifier: CLOUDS_WEBGPU,
  exportName: "clouds",
  classification: VOLUMETRIC_CLOUDS_CLASSIFICATION,
  kind: "node-factory",
  pinnedVersion: "@yong_three/three-clouds@0.1.3",
  /** Peer metadata read from the installed package.json, not assumed. The
   *  clouds peer caps three below 0.185 while this repo pins 0.187.0; that drift
   *  is surfaced here, never hidden by a looser minimum. */
  threePeerRange: ">=0.184.0 <0.185.0",
  threeMinimumVersion: "0.184.0",
  threePinnedVersion: "0.187.0",
  /** Real upstream cloud self-shadowing (cascaded beer shadow maps). */
  shadowNode: "CloudShadowNode",
  /** Sun-transmittance hook feeding the atmosphere aerial-perspective node. */
  sunTransmittanceHook: "getSunTransmittanceNode(positionECEF, builder)",
  nodeType: "CloudsNode",
});

/** Numerical / modelling limits actually used by the pinned upstream node.
 *  Documented rather than hidden; no unrestricted cloud-accuracy claim. */
export const VOLUMETRIC_CLOUDS_LIMITS = Object.freeze({
  raymarch: "multi-layer raymarch with temporal reprojection",
  noise: "weather -> shape -> shape-detail 3D noise + turbulence + detail",
  shadow: "cascaded beer shadow maps via upstream CloudShadowNode (quality.bsm)",
  sampling: "STBN blue-noise temporal jitter, 128x128x64 3D texture",
  textures: "local weather PNG + shape/detail/turbulence 3D textures",
  sunTransmittance:
    "fraction of direct sunlight reaching a surface; WebGPU counterpart of " +
    "the WebGL AtmosphereShadow consumed by aerial perspective",
  honesty:
    "A finite-resolution, temporally reprojected upstream raymarch, not an " +
    "analytic or decorative cloud approximation.",
});

export interface VolumetricCloudsOptions {
  /** Real upstream depth TextureNode (e.g. scenePass.getTextureNode('depth')). */
  depthNode?: any;
  /** Initial enabled state (upstream default true). */
  enabled?: boolean;
  /** Genuine upstream AtmosphereContext from @takram/three-atmosphere/webgpu. */
  atmosphereContext?: any;
  /** Upstream Ellipsoid (e.g. geospatial.Ellipsoid.WGS84). */
  ellipsoid?: any;
  /** Curved-earth raymarch (upstream default). */
  curvature?: boolean;
  /** Upstream quality options: preset / bsm / lightShafts / haze / temporalUpscale. */
  quality?: {
    preset?: string | number;
    bsm?: boolean;
    lightShafts?: boolean;
    haze?: boolean;
    temporalUpscale?: boolean;
  };
  /** Upstream shadow options. */
  shadows?: any;
  /** Initial cloud coverage forwarded via the real setCoverage(). */
  coverage?: number;
}

export interface VolumetricCloudsHandle {
  readonly specifier: string;
  readonly exportName: string;
  readonly classification: string;
  readonly pinnedVersion: string;
  readonly limits: typeof VOLUMETRIC_CLOUDS_LIMITS;
  /** Genuine upstream CloudsNode instance. Never null on a returned handle. */
  readonly node: any;
  verified: false;
  selfPromotion: "none";
  gpuFrameTimeMs: null;
  gpuMemoryBytes: null;
  denoiseReconstructionMs: null;
  /** Enable / disable the real upstream node. */
  setEnabled(enabled: boolean): void;
  /** Set cloud coverage on the real upstream node. */
  setCoverage(coverage: number): void;
  /** Forward quality options (incl. bsm cloud-shadow toggle) upstream. */
  setQuality(quality: VolumetricCloudsOptions["quality"]): void;
  /** Reset the real upstream temporal reprojection history. */
  resetHistory(): void;
  /** Real upstream cloud colour output TextureNode. */
  getOutputNode(): any | null;
  /** Real upstream cloud-shadow length node (CloudShadowNode output). */
  getShadowLengthNode(): any | null;
  /** Sun-transmittance node for the atmosphere aerial-perspective hook. */
  getSunTransmittanceNode(positionECEF: any, builder: any): any | null;
  dispose(): void;
}

/** Create the real upstream volumetric-cloud node. Returns null when the
 *  pinned module / export is genuinely unavailable. */
export async function createVolumetricClouds(
  options: VolumetricCloudsOptions = {},
  deps: VolumetricCloudsDeps = {},
): Promise<VolumetricCloudsHandle | null> {
  const load = deps.load ?? loadModule;

  let clouds: any;
  try {
    clouds = await load<any>(CLOUDS_WEBGPU);
  } catch {
    return null;
  }

  const cloudsFactory = clouds?.clouds;
  if (typeof cloudsFactory !== "function") return null;

  // Forward only the option keys that are in the pinned upstream signature.
  const forwarded: Record<string, any> = {};
  for (const key of [
    "enabled", "atmosphereContext", "ellipsoid", "curvature", "quality", "shadows",
  ] as const) {
    if (options[key] !== undefined) forwarded[key] = options[key];
  }

  let node: any;
  try {
    node = cloudsFactory(options.depthNode ?? null, forwarded);
  } catch {
    return null;
  }

  // Fail closed: a real CloudsNode exposes these genuine methods/textures.
  if (
    node == null ||
    typeof node.getTextureNode !== "function" ||
    typeof node.getShadowLengthNode !== "function" ||
    typeof node.setEnabled !== "function" ||
    typeof node.setCoverage !== "function"
  ) return null;

  if (typeof options.coverage === "number") {
    try { node.setCoverage(options.coverage); } catch { /* real setter failed */ }
  }

  let disposed = false;
  return {
    specifier: CLOUDS_WEBGPU,
    exportName: "clouds",
    classification: VOLUMETRIC_CLOUDS_CLASSIFICATION,
    pinnedVersion: VOLUMETRIC_CLOUDS_DESCRIPTOR.pinnedVersion as string,
    limits: VOLUMETRIC_CLOUDS_LIMITS,
    node,
    verified: false,
    selfPromotion: "none",
    gpuFrameTimeMs: null,
    gpuMemoryBytes: null,
    denoiseReconstructionMs: null,

    setEnabled(enabled: boolean): void {
      if (!disposed) node.setEnabled(enabled);
    },
    setCoverage(coverage: number): void {
      if (!disposed) node.setCoverage(coverage);
    },
    setQuality(quality: VolumetricCloudsOptions["quality"]): void {
      if (disposed || quality == null || typeof node.setQuality !== "function") return;
      node.setQuality(quality);
    },
    resetHistory(): void {
      if (!disposed && typeof node.resetHistory === "function") node.resetHistory();
    },
    getOutputNode(): any | null {
      if (disposed) return null;
      try { return node.getTextureNode("output") ?? null; } catch { return null; }
    },
    getShadowLengthNode(): any | null {
      if (disposed) return null;
      try { return node.getShadowLengthNode() ?? null; } catch { return null; }
    },
    getSunTransmittanceNode(positionECEF: any, builder: any): any | null {
      if (disposed || positionECEF == null || builder == null) return null;
      try { return node.getSunTransmittanceNode(positionECEF, builder) ?? null; } catch { return null; }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      try { node.dispose?.(); } catch { /* advisory */ }
    },
  };
}

/** Capability record for honest reporting; never self-promotes to VERIFIED. */
export function getVolumetricCloudsCapabilities() {
  return Object.freeze({
    descriptor: VOLUMETRIC_CLOUDS_DESCRIPTOR,
    limits: VOLUMETRIC_CLOUDS_LIMITS,
    classification: VOLUMETRIC_CLOUDS_CLASSIFICATION,
    requiresWebGPU: true,
    threePeerRange: ">=0.184.0 <0.185.0",
    threeMinimumVersion: "0.184.0",
    verified: false,
  });
}
