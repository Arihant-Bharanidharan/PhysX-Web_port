/** `physx-web/lighting` — preset lighting built from real Three.js objects.
 *
 * No renderer or lighting engine is invented: lights are constructed with the
 * lazily loaded Three.js constructors and added to the renderer's existing
 * scene. TSL post presets are declarative here — a visual result is never
 * claimed without a real WebGPU browser gate.
 */

import { loadModule } from "./loader.js";

export type ModuleLoader = <T>(specifier: string) => Promise<T>;

export interface LightingDeps {
  load?: ModuleLoader;
}

export type LightingPreset = "studio" | "sunset" | "neutral" | "night";

export const LIGHTING_PRESET_NAMES: readonly LightingPreset[] = ["studio", "sunset", "neutral", "night"];

export const LIGHTING_MODULE_SPECIFIERS = {
  three: "three",
  tsl: "three/tsl",
  rgbeLoader: "three/examples/jsm/loaders/RGBELoader.js",
} as const;

export interface LightSpec {
  color: number;
  intensity: number;
  position: readonly [number, number, number];
  /** Optional point-light range; used when a preset declares one. */
  distance?: number;
}

export interface PresetSpec {
  ambient: { color: number; intensity: number };
  hemisphere?: { sky: number; ground: number; intensity: number };
  directional: LightSpec & { castShadow: boolean; shadowMapSize: number };
  points: readonly LightSpec[];
  shadows: boolean;
  background: number;
  post: { bloom: number; toneMapping: "aces" | "none"; vignette: number };
}

/** Plain-data presets. Values are deterministic constants, not measured output. */
export const LIGHTING_PRESETS: Record<LightingPreset, PresetSpec> = {
  studio: {
    ambient: { color: 0xffffff, intensity: 0.55 },
    hemisphere: { sky: 0xffffff, ground: 0x444444, intensity: 0.35 },
    directional: { color: 0xffffff, intensity: 2.2, position: [4, 7, 5], castShadow: true, shadowMapSize: 2048 },
    points: [
      { color: 0xfff2e0, intensity: 18, position: [-4, 3, 4] },
      { color: 0xdce8ff, intensity: 12, position: [5, 2, -4] },
    ],
    shadows: true,
    background: 0x20242b,
    post: { bloom: 0.15, toneMapping: "aces", vignette: 0.15 },
  },
  sunset: {
    ambient: { color: 0xffd9b3, intensity: 0.35 },
    hemisphere: { sky: 0xffb27a, ground: 0x2b1d2d, intensity: 0.4 },
    directional: { color: 0xff9e5e, intensity: 3.1, position: [-6, 2.5, 3], castShadow: true, shadowMapSize: 2048 },
    points: [{ color: 0xff7040, intensity: 10, position: [2, 1.5, -3] }],
    shadows: true,
    background: 0x2a1620,
    post: { bloom: 0.5, toneMapping: "aces", vignette: 0.35 },
  },
  neutral: {
    ambient: { color: 0xffffff, intensity: 0.8 },
    directional: { color: 0xffffff, intensity: 1.4, position: [3, 6, 2], castShadow: false, shadowMapSize: 1024 },
    points: [],
    shadows: false,
    background: 0x3a3a3a,
    post: { bloom: 0, toneMapping: "none", vignette: 0 },
  },
  night: {
    ambient: { color: 0x334466, intensity: 0.18 },
    hemisphere: { sky: 0x203050, ground: 0x05060a, intensity: 0.22 },
    directional: { color: 0xaaccff, intensity: 0.6, position: [1, 8, -2], castShadow: true, shadowMapSize: 1024 },
    points: [
      { color: 0x88bbff, intensity: 7, position: [3, 2, 3] },
      { color: 0xffae7a, intensity: 5, position: [-3, 1, -2] },
    ],
    shadows: true,
    background: 0x05070d,
    post: { bloom: 0.75, toneMapping: "aces", vignette: 0.5 },
  },
};

export class UnknownLightingPresetError extends Error {
  readonly code = "UNKNOWN_LIGHTING_PRESET" as const;
  readonly preset: string;

  constructor(preset: string) {
    super(`Unknown lighting preset "${preset}". Expected one of: ${LIGHTING_PRESET_NAMES.join(", ")}.`);
    this.name = "UnknownLightingPresetError";
    this.preset = preset;
    Object.setPrototypeOf(this, UnknownLightingPresetError.prototype);
  }
}

export class OptionalModuleUnavailableError extends Error {
  readonly code = "OPTIONAL_MODULE_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional module "${module}" is unavailable: ${reason}. No renderer was invented.`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

export interface LightingOptions {
  /** Already-decoded environment texture; assigned to scene.environment. */
  envTexture?: unknown;
  /** URL of an HDR/RGBE file loaded through Three's RGBELoader. */
  envUrl?: string;
  /** Preserve the previous scene.background instead of applying the preset. */
  keepBackground?: boolean;
}

export interface LightingStatus {
  preset: LightingPreset;
  ambientCount: number;
  hemisphereCount: number;
  directionalCount: number;
  pointCount: number;
  shadowsRequested: boolean;
  shadowMapEnabled: boolean | null;
  environment: "none" | "provided" | "loaded" | "unavailable";
  environmentReason: string | null;
  lights: number;
}

export interface LightingHandle {
  readonly preset: LightingPreset;
  readonly lights: readonly unknown[];
  dispose(): void;
  getStatus(): LightingStatus;
}

export interface PostProcessingStatus {
  preset: LightingPreset;
  applied: boolean;
  verified: false;
  reason: string;
  nodes: readonly string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requirePreset(preset: string): LightingPreset {
  if (!(LIGHTING_PRESET_NAMES as readonly string[]).includes(preset)) {
    throw new UnknownLightingPresetError(preset);
  }
  return preset as LightingPreset;
}

function threeNamespace<T>(module: unknown): T {
  if (!module || typeof module !== "object") {
    throw new OptionalModuleUnavailableError("three", "module did not export constructors");
  }
  return module as T;
}

/** Apply a lighting preset to an existing renderer scene.
 *  Async because Three.js is loaded lazily; the caller must await it. */
export async function configureLighting(
  renderer: unknown,
  preset: string,
  deps: LightingDeps = {},
  options: LightingOptions = {},
): Promise<LightingHandle> {
  const name = requirePreset(preset);
  const spec = LIGHTING_PRESETS[name];
  const load: ModuleLoader = deps.load ?? loadModule;

  let threeModule: unknown;
  try {
    threeModule = await load<unknown>(LIGHTING_MODULE_SPECIFIERS.three);
  } catch (error) {
    throw new OptionalModuleUnavailableError("three", errorMessage(error));
  }
  const THREE = threeNamespace<Record<string, any>>(threeModule);

  const scene = (renderer as { scene?: any } | null)?.scene;
  if (!scene || typeof scene.add !== "function") {
    throw new TypeError("renderer.scene is missing or cannot accept objects; no scene was created.");
  }

  const created: unknown[] = [];
  const make = (ctorName: string, ...args: unknown[]): unknown | null => {
    const Ctor = THREE[ctorName];
    if (typeof Ctor !== "function") return null;
    const obj = new Ctor(...args);
    created.push(obj);
    scene.add(obj);
    return obj;
  };

  make("AmbientLight", spec.ambient.color, spec.ambient.intensity);
  if (spec.hemisphere) {
    make("HemisphereLight", spec.hemisphere.sky, spec.hemisphere.ground, spec.hemisphere.intensity);
  }
  const directional = make("DirectionalLight", spec.directional.color, spec.directional.intensity) as any;
  if (directional) {
    directional.position?.set?.(
      spec.directional.position[0], spec.directional.position[1], spec.directional.position[2],
    );
    directional.castShadow = spec.shadows && spec.directional.castShadow;
    if (directional.castShadow && directional.shadow?.mapSize?.set) {
      directional.shadow.mapSize.set(spec.directional.shadowMapSize, spec.directional.shadowMapSize);
    }
  }
  for (const point of spec.points) {
    const light = make("PointLight", point.color, point.intensity, point.distance ?? 0) as any;
    light?.position?.set?.(point.position[0], point.position[1], point.position[2]);
  }

  // false = preset disables shadows; null = renderer exposes no shadowMap to set.
  const shadowMapEnabled = !spec.shadows ? false
    : (renderer as { shadowMap?: { enabled?: boolean } }).shadowMap
      ? ((renderer as { shadowMap: { enabled: boolean } }).shadowMap.enabled = true)
      : null;

  if (!options.keepBackground && typeof spec.background === "number") {
    scene.background = spec.background;
  }

  let environment: LightingStatus["environment"] = "none";
  let environmentReason: string | null = null;
  if (options.envTexture != null) {
    scene.environment = options.envTexture;
    environment = "provided";
  } else if (options.envUrl) {
    try {
      const rgbeModule = await load<unknown>(LIGHTING_MODULE_SPECIFIERS.rgbeLoader);
      const RGBELoaderCtor = typeof rgbeModule === "function"
        ? rgbeModule
        : (rgbeModule as Record<string, unknown> | null)?.RGBELoader;
      if (typeof RGBELoaderCtor !== "function") {
        throw new Error("RGBELoader constructor not exported");
      }
      const loader = new (RGBELoaderCtor as new () => any)();
      const texture = await new Promise<unknown>((resolve, reject) => {
        loader.load(options.envUrl!, resolve, undefined, reject);
      });
      scene.environment = texture;
      environment = "loaded";
    } catch (error) {
      environment = "unavailable";
      environmentReason = errorMessage(error);
    }
  }

  let disposed = false;
  return {
    preset: name,
    lights: created,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const light of created) {
        scene.remove?.(light);
        (light as { dispose?: () => void }).dispose?.();
      }
    },
    getStatus(): LightingStatus {
      const count = (ctor: string): number => created.filter(
        (light) => (light as { constructor?: { name?: string } }).constructor?.name === ctor,
      ).length;
      return {
        preset: name,
        ambientCount: count("AmbientLight"),
        hemisphereCount: count("HemisphereLight"),
        directionalCount: count("DirectionalLight"),
        pointCount: count("PointLight"),
        shadowsRequested: spec.shadows,
        shadowMapEnabled,
        environment,
        environmentReason,
        lights: created.length,
      };
    },
  };
}

/** Declare a TSL post preset. Without a qualified WebGPU browser gate this
 *  returns `verified: false`; it never fabricates a rendered image. */
export async function applyPostProcessing(
  renderer: unknown,
  preset: string,
  deps: LightingDeps = {},
): Promise<PostProcessingStatus> {
  const name = requirePreset(preset);
  const spec = LIGHTING_PRESETS[name];
  const load: ModuleLoader = deps.load ?? loadModule;

  let tsl: Record<string, unknown>;
  try {
    tsl = threeNamespace<Record<string, unknown>>(await load<unknown>(LIGHTING_MODULE_SPECIFIERS.tsl));
  } catch (error) {
    throw new OptionalModuleUnavailableError("three/tsl", errorMessage(error));
  }

  const nodes = ["pass", "toneMapping", "bloom", "vignette"].filter((node) => typeof tsl[node] === "function");
  const hook = (renderer as { setPostProcessing?: (node: unknown) => void } | null)?.setPostProcessing;
  const descriptor = {
    preset: name,
    bloom: spec.post.bloom,
    toneMapping: spec.post.toneMapping,
    vignette: spec.post.vignette,
    nodes,
  };
  let applied = false;
  let reason: string;
  if (typeof hook === "function") {
    hook.call(renderer, descriptor);
    applied = true;
    reason = "TSL descriptor passed to renderer.setPostProcessing; visual result not verified in Node.";
  } else {
    reason = "renderer has no setPostProcessing hook; nothing was applied.";
  }
  return { preset: name, applied, verified: false, reason, nodes };
}
