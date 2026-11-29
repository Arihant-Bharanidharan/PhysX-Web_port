/** Atmospheric, volumetric and decal effects — OPERATION PRISM.
 *
 * This module is a lazy ESM entry: importing it does NOT import Three.js. Every
 * third-party module is loaded on demand through `loadModule` (or an injected
 * `load` for tests). No custom physics/rendering engine is introduced — all
 * effects are thin wrappers over installed upstream three.js WebGPU/TSL APIs.
 *
 * HONESTY CONTRACT:
 *   - Procedural sky is the upstream `SkyMesh` (Preetz/Hosek analytic model),
 *     NOT a full spectral atmospheric-transport simulation.
 *   - Fog / volumetric effects are upstream TSL fog nodes (and optionally the
 *     `godrays` addon). They are decorative approximations, NOT participating-
 *     media ray-marched volumetrics or full atmospheric transport.
 *   - Decals are real projected `DecalGeometry` meshes; removal/disposal only
 *     touches objects this wrapper created.
 *   - A missing upstream module returns null / an explicit capability record,
 *     never a fabricated mesh, fog, or success claim.
 */

import { loadModule } from "./loader.js";

export type EffectClassification =
  | "UPSTREAM SKYMESH"
  | "TSL FOG APPROXIMATION"
  | "TSL VOLUMETRIC APPROXIMATION"
  | "UPSTREAM DECALGEOMETRY"
  | "UNAVAILABLE";

export interface EffectCapability {
  readonly name: string;
  readonly classification: EffectClassification;
  readonly approximation: boolean;
  readonly available: boolean;
  readonly reason: string;
}

export interface ModuleDeps {
  load?: <T>(specifier: string) => Promise<T>;
}

export interface SkyOptions {
  turbidity?: number;
  rayleigh?: number;
  mieCoefficient?: number;
  mieDirectionalG?: number;
  /** Sun elevation in degrees above the horizon. */
  elevation?: number;
  /** Sun azimuth in degrees. */
  azimuth?: number;
  showSunDisc?: boolean;
  /** Sky dome scale; default 45000. */
  scale?: number;
  cloudCoverage?: number;
  cloudDensity?: number;
}

export interface SkyHandle {
  readonly mesh: any;
  readonly classification: "UPSTREAM SKYMESH";
  addToScene(scene: any): boolean;
  removeFromScene(scene?: any): boolean;
  /** Recompute the sun direction uniform from elevation/azimuth. */
  setSun(elevationDeg: number, azimuthDeg: number): void;
  setTurbidity(value: number): void;
  setRayleigh(value: number): void;
  setMieCoefficient(value: number): void;
  setMieDirectionalG(value: number): void;
  showSun(visible: boolean): void;
  dispose(): void;
}

export type FogModel = "linear" | "density" | "height";

export interface FogOptions {
  model?: FogModel;
  color?: number | string;
  /** linear: near/far; density: density; height: density/height. */
  near?: number;
  far?: number;
  density?: number;
  height?: number;
}

export interface FogHandle {
  readonly classification: "TSL FOG APPROXIMATION";
  /** The upstream fog node actually assigned to `scene.fogNode`. */
  readonly node: any;
  apply(scene: any): boolean;
  remove(scene: any): boolean;
  dispose(): void;
}

export interface VolumetricOptions {
  /** Height-fog density; larger = thicker haze. */
  density?: number;
  height?: number;
  color?: number | string;
  /** Add the upstream TSL `godrays` display pass using a depth node + light.
   *  Requires the caller to supply genuine `depthNode`, `camera` and `light`. */
  godrays?: { depthNode: any; camera: any; light: any };
}

export interface VolumetricHandle {
  readonly classification: "TSL VOLUMETRIC APPROXIMATION";
  readonly fog: FogHandle | null;
  readonly godraysNode: any | null;
  apply(scene: any): boolean;
  remove(scene: any): boolean;
  getGodraysNode(): any | null;
  dispose(): void;
}

export interface DecalOptions {
  position?: { x: number; y: number; z: number };
  rotation?: { x: number; y: number; z: number };
  size?: { x: number; y: number; z: number };
  material?: any;
}

export interface DecalHandle {
  readonly mesh: any;
  readonly geometry: any;
  readonly classification: "UPSTREAM DECALGEOMETRY";
  setPosition(x: number, y: number, z: number): void;
  setOrientation(x: number, y: number, z: number): void;
  setSize(x: number, y: number, z: number): void;
  setMaterial(material: any): void;
  /** Re-project the decal geometry against the source mesh. */
  project(sourceMesh: any, position: any, orientation: any, size: any): boolean;
  addToScene(scene: any): boolean;
  remove(scene?: any): boolean;
  dispose(): void;
}

const SKY_SPECIFIER = "three/addons/objects/SkyMesh.js";
const DECAL_SPECIFIER = "three/addons/geometries/DecalGeometry.js";
const GODRAYS_SPECIFIER = "three/addons/tsl/display/GodraysNode.js";
const THREE_TSL = "three/tsl";
const THREE_WEBGPU = "three/webgpu";

const UNAVAILABLE = (name: string, reason: string): EffectCapability => ({
  name, classification: "UNAVAILABLE", approximation: false, available: false, reason,
});

/** Report which upstream APIs resolved. Presence is never proof of a rendered effect. */
export async function getEffectsCapabilities(deps: ModuleDeps = {}): Promise<Readonly<Record<string, EffectCapability>>> {
  const load = deps.load ?? loadModule;
  const probe = async (name: string, specifier: string, capability: EffectClassification, approximation: boolean) => {
    try {
      await load<unknown>(specifier);
      return {
        name, classification: capability, approximation, available: true,
        reason: `${specifier}: import resolved — presence only, not a rendered-effect claim.`,
      };
    } catch (error) {
      return UNAVAILABLE(name, `${specifier}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const [sky, fog, decal, godrays] = await Promise.all([
    probe("atmosphericSky", SKY_SPECIFIER, "UPSTREAM SKYMESH", true),
    probe("fog", THREE_TSL, "TSL FOG APPROXIMATION", true),
    probe("decals", DECAL_SPECIFIER, "UPSTREAM DECALGEOMETRY", false),
    probe("godrays", GODRAYS_SPECIFIER, "TSL VOLUMETRIC APPROXIMATION", true),
  ]);
  return Object.freeze({
    atmosphericSky: sky,
    fog,
    volumetricFog: {
      ...fog, name: "volumetricFog", classification: "TSL VOLUMETRIC APPROXIMATION" as const,
      reason: "TSL height/density fog + optional godrays; no participating-media raymarch or full atmospheric transport.",
    },
    godrays,
    decals: decal,
  });
}

/** Create an upstream WebGPU `SkyMesh` with a real Preetz/Hosek sky model. */
export async function createSky(options: SkyOptions = {}, deps: ModuleDeps = {}): Promise<SkyHandle | null> {
  const load = deps.load ?? loadModule;
  let mod: any;
  try { mod = await load<any>(SKY_SPECIFIER); }
  catch { return null; }
  const SkyCtor = mod?.SkyMesh ?? mod?.default?.SkyMesh;
  if (typeof SkyCtor !== "function") return null;

  let mesh: any;
  try { mesh = new SkyCtor(); }
  catch { return null; }
  mesh.scale.setScalar(Number.isFinite(options.scale) ? options.scale! : 45000);

  const setUniform = (name: string, value: number) => {
    try { if (mesh[name] && typeof mesh[name].value === "number") mesh[name].value = value; }
    catch { /* optional uniform */ }
  };
  if (Number.isFinite(options.turbidity)) setUniform("turbidity", options.turbidity!);
  if (Number.isFinite(options.rayleigh)) setUniform("rayleigh", options.rayleigh!);
  if (Number.isFinite(options.mieCoefficient)) setUniform("mieCoefficient", options.mieCoefficient!);
  if (Number.isFinite(options.mieDirectionalG)) setUniform("mieDirectionalG", options.mieDirectionalG!);
  if (Number.isFinite(options.cloudCoverage)) setUniform("cloudCoverage", options.cloudCoverage!);
  if (Number.isFinite(options.cloudDensity)) setUniform("cloudDensity", options.cloudDensity!);
  if (typeof options.showSunDisc === "boolean") setUniform("showSunDisc", options.showSunDisc ? 1 : 0);

  const setSun = (elevationDeg: number, azimuthDeg: number) => {
    const phi = (90 - elevationDeg) * Math.PI / 180;
    const theta = (azimuthDeg + 180) * Math.PI / 180;
    const x = Math.sin(phi) * Math.cos(theta);
    const y = Math.cos(phi);
    const z = Math.sin(phi) * Math.sin(theta);
    try {
      if (mesh.sunPosition?.value?.set) mesh.sunPosition.value.set(x, y, z);
    } catch { /* optional uniform */ }
  };
  setSun(options.elevation ?? 2, options.azimuth ?? 180);

  return {
    mesh,
    classification: "UPSTREAM SKYMESH",
    addToScene(scene: any): boolean {
      if (!scene || typeof scene.add !== "function") return false;
      try { scene.add(mesh); return true; } catch { return false; }
    },
    removeFromScene(scene?: any): boolean {
      const s = scene ?? mesh?.parent;
      if (!s || typeof s.remove !== "function") return false;
      try { s.remove(mesh); return true; } catch { return false; }
    },
    setSun,
    setTurbidity: (v) => setUniform("turbidity", v),
    setRayleigh: (v) => setUniform("rayleigh", v),
    setMieCoefficient: (v) => setUniform("mieCoefficient", v),
    setMieDirectionalG: (v) => setUniform("mieDirectionalG", v),
    showSun: (visible) => setUniform("showSunDisc", visible ? 1 : 0),
    dispose(): void {
      try { mesh?.parent?.remove?.(mesh); } catch { /* advisory */ }
      try { mesh?.geometry?.dispose?.(); } catch { /* advisory */ }
      try { mesh?.material?.dispose?.(); } catch { /* advisory */ }
    },
  };
}

/** Create a TSL fog node and assign it to `scene.fogNode` — upstream API only. */
export async function createFog(options: FogOptions = {}, deps: ModuleDeps = {}): Promise<FogHandle | null> {
  const load = deps.load ?? loadModule;
  let tsl: any;
  let THREE: any;
  try {
    [tsl, THREE] = await Promise.all([
      load<any>(THREE_TSL),
      load<any>(THREE_WEBGPU),
    ]);
  } catch { return null; }

  const color = options.color ?? 0xbfd4e6;
  // Upstream TSL `Fn(([a, b]) => ...)` nodes take INDIVIDUAL arguments, not a
  // single array. Passing an array makes destructuring yield `[array,
  // undefined]`, so `factor` becomes undefined and the shader build fails on
  // `factor.toFloat()`. Values must also be TSL nodes (upstream feeds
  // `reference()`/uniforms), so wrap scalars with `tsl.float()` and the color
  // with `tsl.color()` — verified against three's WebGLNodesHandler.getFogNode:
  // `fog( color, densityFogFactor( density ) )`.
  let factor: any = null;
  try {
    switch (options.model ?? "density") {
      case "linear":
        factor = tsl.rangeFogFactor(tsl.float(options.near ?? 1), tsl.float(options.far ?? 100));
        break;
      case "height":
        factor = tsl.exponentialHeightFogFactor(tsl.float(options.density ?? 0.02), tsl.float(options.height ?? 1));
        break;
      default:
        factor = tsl.densityFogFactor(tsl.float(options.density ?? 0.02));
        break;
    }
  } catch { return null; }
  if (!factor) return null;

  let node: any;
  try { node = tsl.fog(tsl.color(color), factor); }
  catch { return null; }
  if (!node) return null;
  void THREE;

  let appliedTo: any = null;
  return {
    classification: "TSL FOG APPROXIMATION",
    node,
    apply(scene: any): boolean {
      if (!scene || typeof scene !== "object") return false;
      try { scene.fogNode = node; appliedTo = scene; return true; }
      catch { return false; }
    },
    remove(scene: any): boolean {
      const s = scene ?? appliedTo;
      if (!s || typeof s !== "object" || s.fogNode !== node) return false;
      try { s.fogNode = null; appliedTo = null; return true; }
      catch { return false; }
    },
    dispose(): void {
      if (appliedTo && appliedTo.fogNode === node) {
        try { appliedTo.fogNode = null; } catch { /* advisory */ }
      }
      appliedTo = null;
    },
  };
}

/** Create a decorative volumetric approximation: upstream TSL height fog plus
 *  an optional upstream `godrays` display node. NOT full atmospheric transport. */
export async function createVolumetricFog(options: VolumetricOptions = {}, deps: ModuleDeps = {}): Promise<VolumetricHandle | null> {
  const fog = await createFog({
    model: "height",
    density: options.density ?? 0.015,
    height: options.height ?? 1,
    color: options.color ?? 0xc9d8e8,
  }, deps);

  let godraysNode: any = null;
  if (options.godrays) {
    const load = deps.load ?? loadModule;
    try {
      const mod = await load<any>(GODRAYS_SPECIFIER);
      const factory = mod?.godrays ?? mod?.default?.godrays;
      if (typeof factory === "function") {
        const { depthNode, camera, light } = options.godrays;
        if (depthNode && camera && light) godraysNode = factory(depthNode, camera, light);
      }
    } catch { /* optional; volumetric fog still works as height fog */ }
  }

  if (!fog && !godraysNode) return null;
  return {
    classification: "TSL VOLUMETRIC APPROXIMATION",
    fog,
    godraysNode,
    apply(scene: any): boolean { return fog ? fog.apply(scene) : false; },
    remove(scene: any): boolean { return fog ? fog.remove(scene) : false; },
    getGodraysNode(): any | null { return godraysNode; },
    dispose(): void {
      fog?.dispose();
      try { godraysNode?.dispose?.(); } catch { /* advisory */ }
      godraysNode = null;
    },
  };
}

/** Create a real projected decal using upstream `DecalGeometry`. */
export async function createDecal(
  sourceMesh: any,
  options: DecalOptions = {},
  deps: ModuleDeps = {},
): Promise<DecalHandle | null> {
  const load = deps.load ?? loadModule;
  let THREE: any;
  let mod: any;
  try {
    [THREE, mod] = await Promise.all([
      load<any>(THREE_WEBGPU),
      load<any>(DECAL_SPECIFIER),
    ]);
  } catch { return null; }
  const DecalCtor = mod?.DecalGeometry ?? mod?.default?.DecalGeometry;
  if (typeof DecalCtor !== "function" || !sourceMesh) return null;

  const position = new THREE.Vector3(
    options.position?.x ?? 0, options.position?.y ?? 0, options.position?.z ?? 0,
  );
  const orientation = new THREE.Euler(
    options.rotation?.x ?? 0, options.rotation?.y ?? 0, options.rotation?.z ?? 0,
  );
  const size = new THREE.Vector3(
    options.size?.x ?? 1, options.size?.y ?? 1, options.size?.z ?? 1,
  );

  let geometry: any;
  try { geometry = new DecalCtor(sourceMesh, position, orientation, size); }
  catch { return null; }

  const material = options.material ?? new THREE.MeshBasicNodeMaterial({
    color: 0xff5533,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);

  let currentPosition = position;
  let currentOrientation = orientation;
  let currentSize = size;

  return {
    mesh,
    geometry,
    classification: "UPSTREAM DECALGEOMETRY",
    setPosition(x, y, z) {
      currentPosition = new THREE.Vector3(x, y, z);
      try { mesh.position.set(x, y, z); } catch { /* advisory */ }
    },
    setOrientation(x, y, z) {
      currentOrientation = new THREE.Euler(x, y, z);
      try { mesh.rotation.set(x, y, z); } catch { /* advisory */ }
    },
    setSize(x, y, z) {
      currentSize = new THREE.Vector3(x, y, z);
    },
    setMaterial(next: any) {
      if (!next) return;
      try { mesh.material = next; } catch { /* advisory */ }
    },
    project(source: any, pos: any, orient: any, sz: any): boolean {
      try {
        const next = new DecalCtor(source, pos ?? currentPosition, orient ?? currentOrientation, sz ?? currentSize);
        geometry.dispose();
        geometry = next;
        mesh.geometry = next;
        return true;
      } catch { return false; }
    },
    addToScene(scene: any): boolean {
      if (!scene || typeof scene.add !== "function") return false;
      try { scene.add(mesh); return true; } catch { return false; }
    },
    remove(scene?: any): boolean {
      const s = scene ?? mesh?.parent;
      if (!s || typeof s.remove !== "function") return false;
      try { s.remove(mesh); return true; } catch { return false; }
    },
    dispose(): void {
      try { mesh?.parent?.remove?.(mesh); } catch { /* advisory */ }
      try { geometry?.dispose?.(); } catch { /* advisory */ }
    },
  };
}
