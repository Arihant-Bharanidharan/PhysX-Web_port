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
  webgpu: "three/webgpu",
  tsl: "three/tsl",
  bloom: "three/addons/tsl/display/BloomNode.js",
  ao: "three/addons/tsl/display/SSAONode.js",
  fxaa: "three/addons/tsl/display/FXAANode.js",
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

/** Build a REAL Three.js `RenderPipeline` from TSL nodes and attach it to the
 *  single underlying WebGPURenderer. There is no `renderer.setPostProcessing`
 *  API in Three.js; the official mechanism is a `RenderPipeline` whose
 *  `outputNode` is a TSL graph, driven by `pipeline.render()` (see rendering.ts).
 *
 *  Effects are composed only from modules that actually resolve:
 *    - `pass(scene, camera)` — one scene pass; with MRT when SSAO is present;
 *    - SSAO `ao(depth, normal, camera)` using the upstream prepass pattern;
 *    - addon `bloom` when the preset requests it (> 0);
 *    - `renderOutput` for tone mapping + output colour space;
 *    - addon `fxaa` *after* the output transform (it needs sRGB input).
 *
 *  The pipeline sets `outputColorTransform = false` because tone mapping is
 *  applied explicitly inside the graph. Without a qualified WebGPU browser
 *  gate this returns `verified: false`; no rendered image is fabricated. */
export async function applyPostProcessing(
  renderer: unknown,
  preset: string,
  deps: LightingDeps = {},
): Promise<PostProcessingStatus> {
  const name = requirePreset(preset);
  const spec = LIGHTING_PRESETS[name];
  const load: ModuleLoader = deps.load ?? loadModule;

  // RendererHandle is only a façade; the pipeline belongs to the one underlying
  // WebGPURenderer. No second renderer, scene or GPUDevice is created here. The
  // scene/camera live on the handle (the raw WebGPURenderer has neither); an
  // underlying-only shape is accepted as a fallback for injected stubs.
  const handle = renderer as { scene?: unknown; camera?: unknown; renderer?: unknown } | null;
  const underlying = ((handle?.renderer ?? renderer) as Record<string, any> | null);
  const scene = (handle?.scene ?? underlying?.scene) as any;
  const camera = (handle?.camera ?? underlying?.camera) as any;
  if (!underlying || typeof underlying !== "object") {
    throw new OptionalModuleUnavailableError(
      "three/webgpu", "no underlying WebGPURenderer instance is available; no pipeline was fabricated.",
    );
  }
  if (!scene || !camera) {
    throw new OptionalModuleUnavailableError(
      "three/webgpu", "renderer exposes no scene/camera; no pass was fabricated.",
    );
  }

  let webgpu: Record<string, any>;
  try {
    webgpu = threeNamespace<Record<string, any>>(await load<unknown>(LIGHTING_MODULE_SPECIFIERS.webgpu));
  } catch (error) {
    throw new OptionalModuleUnavailableError("three/webgpu", errorMessage(error));
  }
  const RenderPipelineCtor = webgpu.RenderPipeline;
  if (typeof RenderPipelineCtor !== "function") {
    throw new OptionalModuleUnavailableError("three/webgpu", "RenderPipeline is not exported");
  }

  let tsl: Record<string, any>;
  try {
    tsl = threeNamespace<Record<string, any>>(await load<unknown>(LIGHTING_MODULE_SPECIFIERS.tsl));
  } catch (error) {
    throw new OptionalModuleUnavailableError("three/tsl", errorMessage(error));
  }
  if (typeof tsl.pass !== "function") {
    throw new OptionalModuleUnavailableError("three/tsl", "pass() is not exported");
  }

  const nodes: string[] = [];
  const chain = (value: any, other: any, method: "add" | "mul"): any => {
    if (value == null) return other;
    if (other == null) return value;
    if (typeof value?.[method] === "function") return value[method](other);
    if (typeof tsl[method] === "function") return tsl[method](value, other);
    return value;
  };
  const namedExport = (module: unknown, key: string): any => {
    if (!module || typeof module !== "object") return null;
    const ns = module as Record<string, any>;
    return ns[key] ?? ns.default?.[key] ?? null;
  };

  // One scene pass is the only place the scene is rendered.
  const scenePass = tsl.pass(scene, camera);
  nodes.push("pass");

  let color: any = scenePass;
  if (typeof scenePass?.getTextureNode === "function") {
    // Ambient occlusion follows the official prepass pattern: MRT colour +
    // view normals, then SSAO's ao(depth, normal, camera). A missing addon
    // degrades gracefully rather than being fabricated.
    let aoFn: any = null;
    try {
      // Upstream three@0.187.0 exports this addon as `ssao` (older builds used
      // `ao`). Accept both; never fabricate an AO node when neither exists.
      const aoModule = await load<unknown>(LIGHTING_MODULE_SPECIFIERS.ao);
      aoFn = namedExport(aoModule, "ao") ?? namedExport(aoModule, "ssao");
    } catch { /* optional addon */ }
    if (typeof aoFn === "function" && typeof tsl.mrt === "function" &&
        "output" in tsl && "normalView" in tsl) {
      try {
        scenePass.setMRT?.(tsl.mrt({ output: tsl.output, normal: tsl.normalView }));
        const baseColor = scenePass.getTextureNode("output");
        const depthNode = scenePass.getTextureNode("depth");
        const normalNode = scenePass.getTextureNode("normal");
        color = chain(baseColor, aoFn(depthNode, normalNode, camera), "mul");
        nodes.push("mrt", "ao");
      } catch { /* keep the un-occluded colour */ }
    }
    if (!nodes.includes("mrt")) {
      const baseColor = scenePass.getTextureNode();
      if (baseColor != null) color = baseColor;
    }
  }

  // Bloom runs on the (possibly AO-composited) linear colour when requested.
  if (spec.post.bloom > 0) {
    let bloomFn: any = null;
    try {
      bloomFn = namedExport(await load<unknown>(LIGHTING_MODULE_SPECIFIERS.bloom), "bloom");
    } catch { /* optional addon */ }
    if (typeof bloomFn === "function") {
      try {
        color = chain(color, bloomFn(color, spec.post.bloom, 0.4, 0.85), "add");
        nodes.push("bloom");
      } catch { /* optional addon */ }
    }
  }

  // Tone mapping + output colour space use the official renderOutput node.
  const toneMapping = spec.post.toneMapping === "aces"
    ? (webgpu.ACESFilmicToneMapping ?? 4)
    : (webgpu.NoToneMapping ?? 0);
  let outputNode: any = color;
  if (typeof tsl.renderOutput === "function") {
    outputNode = tsl.renderOutput(color, toneMapping, webgpu.SRGBColorSpace ?? "srgb");
    nodes.push("renderOutput");
  }
  underlying.toneMapping = toneMapping;

  // FXAA needs sRGB input, so it runs after the output transform. The pipeline
  // must not apply a second transform (outputColorTransform = false below).
  let fxaaFn: any = null;
  try {
    fxaaFn = namedExport(await load<unknown>(LIGHTING_MODULE_SPECIFIERS.fxaa), "fxaa");
  } catch { /* optional addon */ }
  if (typeof fxaaFn === "function") {
    try {
      outputNode = fxaaFn(outputNode);
      nodes.push("fxaa");
    } catch { /* optional addon */ }
  }

  const pipeline = new (RenderPipelineCtor as new (r: any, o: any) => any)(underlying, outputNode);
  pipeline.outputColorTransform = false;
  underlying.__physxRenderPipeline = pipeline;

  return {
    preset: name,
    applied: true,
    verified: false,
    reason: "Real RenderPipeline/TSL graph built on the single WebGPURenderer; visual result is NOT verified in Node.",
    nodes,
  };
}
