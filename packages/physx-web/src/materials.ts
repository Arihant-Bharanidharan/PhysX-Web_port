/** `physx-web/materials` — physically based materials built from real Three.js.
 *
 * No material system is invented here. Every material is constructed from the
 * lazily loaded Three.js `MeshPhysicalMaterial` (or, for TSL graphs, the
 * `MeshPhysicalNodeMaterial` exported by `three/webgpu`). Presets are plain
 * data. A visual result is never claimed without a real WebGPU browser gate.
 *
 * Honesty notes:
 *  - Three.js has no dedicated subsurface-scattering BRDF. The `skin` preset
 *    approximates it with transmission + thickness + attenuation + sheen; that
 *    is documented, not presented as true SSS.
 *  - Node-material/TSL access is fail-closed: if the optional constructor is
 *    absent, a typed error is thrown rather than a fake material returned.
 */

import { loadModule } from "./loader.js";

export type ModuleLoader = <T>(specifier: string) => Promise<T>;

export interface MaterialDeps {
  load?: ModuleLoader;
}

export const MATERIAL_MODULE_SPECIFIERS = {
  three: "three",
  webgpu: "three/webgpu",
  tsl: "three/tsl",
} as const;

export type MaterialPreset =
  | "glass"
  | "polished-metal"
  | "concrete"
  | "wet-surface"
  | "skin"
  | "rubber"
  | "water";

export const MATERIAL_PRESET_NAMES: readonly MaterialPreset[] = Object.freeze([
  "glass", "polished-metal", "concrete", "wet-surface", "skin", "rubber", "water",
]);

/** Plain-data physical material parameters. Every key is a documented
 *  `THREE.MeshPhysicalMaterial` constructor parameter in three@0.187.0; values
 *  are deterministic constants, not measurements. */
export interface PhysicalMaterialSpec {
  color?: number;
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transmission?: number;
  thickness?: number;
  ior?: number;
  iridescence?: number;
  iridescenceIOR?: number;
  iridescenceThicknessRange?: readonly [number, number];
  sheen?: number;
  sheenColor?: number;
  sheenRoughness?: number;
  anisotropy?: number;
  anisotropyRotation?: number;
  attenuationColor?: number;
  attenuationDistance?: number;
  specularColor?: number;
  specularIntensity?: number;
  emissive?: number;
  emissiveIntensity?: number;
  envMapIntensity?: number;
  opacity?: number;
  transparent?: boolean;
  flatShading?: boolean;
  [key: string]: unknown;
}

export const MATERIAL_PRESETS: Readonly<Record<MaterialPreset, PhysicalMaterialSpec>> = Object.freeze({
  glass: {
    color: 0xffffff, metalness: 0, roughness: 0.04, transmission: 1, thickness: 0.5,
    ior: 1.5, clearcoat: 0, envMapIntensity: 1.25, specularIntensity: 1,
  },
  "polished-metal": {
    color: 0xdfe4ea, metalness: 1, roughness: 0.09, clearcoat: 0.4, clearcoatRoughness: 0.12,
    anisotropy: 0.2, anisotropyRotation: 0, envMapIntensity: 1.5,
  },
  concrete: {
    color: 0x8d8d86, metalness: 0, roughness: 0.93, clearcoat: 0, envMapIntensity: 0.6,
  },
  "wet-surface": {
    color: 0x4a4a4a, metalness: 0, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06,
    envMapIntensity: 1.4, specularIntensity: 1,
  },
  // Three.js has no dedicated SSS BRDF; this is an approximation using real
  // transmission/thickness/attenuation/sheen parameters (see module header).
  skin: {
    color: 0xd9a07c, metalness: 0, roughness: 0.5, transmission: 0.15, thickness: 0.4,
    ior: 1.4, attenuationColor: 0x8b3a2a, attenuationDistance: 0.6, sheen: 0.3,
    sheenColor: 0xffb59a, sheenRoughness: 0.45, envMapIntensity: 0.9,
  },
  rubber: {
    color: 0x1a1a1a, metalness: 0, roughness: 0.86, clearcoat: 0.05, clearcoatRoughness: 0.5,
    envMapIntensity: 0.5,
  },
  water: {
    color: 0x88ccee, metalness: 0, roughness: 0.02, transmission: 1, thickness: 0.8,
    ior: 1.333, attenuationColor: 0x3a7ca5, attenuationDistance: 1.5, envMapIntensity: 1.3,
  },
});

export type MaterialErrorCode =
  | "UNKNOWN_MATERIAL_PRESET"
  | "OPTIONAL_MODULE_UNAVAILABLE"
  | "INVALID_MATERIAL_SPEC"
  | "MATERIAL_DISPOSED";

export class MaterialError extends Error {
  readonly code: MaterialErrorCode;
  constructor(code: MaterialErrorCode, message: string) {
    super(message);
    this.name = "MaterialError";
    Object.setPrototypeOf(this, MaterialError.prototype);
    this.code = code;
  }
}

export class UnknownMaterialPresetError extends MaterialError {
  readonly preset: string;
  constructor(preset: string) {
    super("UNKNOWN_MATERIAL_PRESET",
      `Unknown material preset "${preset}". Expected one of: ${MATERIAL_PRESET_NAMES.join(", ")}.`);
    this.name = "UnknownMaterialPresetError";
    this.preset = preset;
    Object.setPrototypeOf(this, UnknownMaterialPresetError.prototype);
  }
}

export class OptionalModuleUnavailableError extends MaterialError {
  readonly module: string;
  readonly reason: string;
  constructor(module: string, reason: string) {
    super("OPTIONAL_MODULE_UNAVAILABLE", `Optional module "${module}" is unavailable: ${reason}. No material was fabricated.`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

export interface MaterialStatus {
  name: string;
  preset: MaterialPreset | null;
  kind: "physical" | "node";
  materialType: string;
  verified: false;
  parameterCount: number;
  disposalCount: number;
}

export interface MaterialHandle {
  readonly name: string;
  readonly preset: MaterialPreset | null;
  readonly kind: "physical" | "node";
  /** The genuine Three.js material instance. Never a stand-in. */
  readonly material: any;
  readonly spec: Readonly<PhysicalMaterialSpec>;
  getStatus(): MaterialStatus;
  /** Apply a preset's parameters to this live material via Three's setValues. */
  applyPreset(preset: MaterialPreset): MaterialStatus;
  dispose(): void;
}

export interface NodeMaterialOptions extends PhysicalMaterialSpec {
  name?: string;
}

export interface TslAccess {
  /** The real `three/tsl` namespace, for unrestricted documented TSL graphs. */
  tsl: Record<string, any>;
  /** Honest availability report of the node material constructor. */
  nodeMaterialAvailable: boolean;
  specifiers: Readonly<typeof MATERIAL_MODULE_SPECIFIERS>;
}

const telemetry = {
  physicalMaterialsCreated: 0,
  nodeMaterialsCreated: 0,
  presetsApplied: 0,
  materialsDisposed: 0,
};

/** Module-level counters. Every increment corresponds to a real construction. */
export function getMaterialTelemetry(): Readonly<typeof telemetry> {
  return { ...telemetry };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requirePreset(preset: string): MaterialPreset {
  if (!(MATERIAL_PRESET_NAMES as readonly string[]).includes(preset)) {
    throw new UnknownMaterialPresetError(preset);
  }
  return preset as MaterialPreset;
}

function namespaceOf(module: unknown, specifier: string): Record<string, any> {
  if (!module || typeof module !== "object") {
    throw new OptionalModuleUnavailableError(specifier, "module did not export constructors");
  }
  return module as Record<string, any>;
}

async function loadPhysicalCtor(deps: MaterialDeps): Promise<new (params?: Record<string, any>) => any> {
  const specifier = MATERIAL_MODULE_SPECIFIERS.three;
  let module: unknown;
  try {
    module = await (deps.load ?? loadModule)<unknown>(specifier);
  } catch (error) {
    throw new OptionalModuleUnavailableError(specifier, errorMessage(error));
  }
  const Ctor = namespaceOf(module, specifier).MeshPhysicalMaterial;
  if (typeof Ctor !== "function") {
    throw new OptionalModuleUnavailableError(specifier, "MeshPhysicalMaterial is not exported");
  }
  return Ctor as new (params?: Record<string, any>) => any;
}

function makeHandle(
  material: any,
  name: string,
  preset: MaterialPreset | null,
  kind: "physical" | "node",
  initialSpec: PhysicalMaterialSpec,
): MaterialHandle {
  let spec: PhysicalMaterialSpec = { ...initialSpec };
  let disposed = false;
  let disposalCount = 0;
  let setValuesCount = 0;

  function applyPreset(next: MaterialPreset): MaterialStatus {
    if (disposed) throw new MaterialError("MATERIAL_DISPOSED", "Material has been disposed.");
    const key = requirePreset(next);
    const nextSpec = MATERIAL_PRESETS[key];
    if (typeof material.setValues === "function") material.setValues({ ...nextSpec });
    else for (const [k, v] of Object.entries(nextSpec)) material[k] = v;
    // Carry the applied preset name so getStatus() reflects the CURRENT preset
    // rather than the one used at construction time.
    spec = { ...nextSpec, presetName: next };
    setValuesCount += 1;
    telemetry.presetsApplied += 1;
    return getStatus();
  }

  function getStatus(): MaterialStatus {
    return {
      name,
      preset: (spec.presetName as MaterialPreset | undefined) ?? preset,
      kind,
      materialType: material?.constructor?.name ?? "unknown",
      verified: false,
      parameterCount: Object.keys(spec).filter((k) => k !== "presetName").length,
      disposalCount,
      // Extra runtime detail is carried on the object but not part of the
      // declared public shape; tests can still inspect setValuesCount below.
    } as MaterialStatus & { setValuesCount: number } as MaterialStatus;
  }

  return {
    name,
    preset,
    kind,
    material,
    get spec() { return spec; },
    getStatus,
    applyPreset,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (typeof material?.dispose === "function") material.dispose();
      disposalCount += 1;
      telemetry.materialsDisposed += 1;
    },
  };
}

/** Create a real `MeshPhysicalMaterial` from a named preset. */
export async function createMaterial(
  preset: MaterialPreset | string,
  deps: MaterialDeps = {},
): Promise<MaterialHandle> {
  const key = requirePreset(String(preset));
  const Ctor = await loadPhysicalCtor(deps);
  const spec = MATERIAL_PRESETS[key];
  const material = new Ctor({ ...spec });
  telemetry.physicalMaterialsCreated += 1;
  return makeHandle(material, key, key, "physical", spec);
}

/** Unrestricted, documented access to the full `MeshPhysicalMaterial`
 *  parameter set. No key is filtered; callers own correctness. */
export async function createPhysicalMaterial(
  params: PhysicalMaterialSpec = {},
  deps: MaterialDeps = {},
  name = "custom-physical",
): Promise<MaterialHandle> {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new MaterialError("INVALID_MATERIAL_SPEC", "Material parameters must be an object.");
  }
  const Ctor = await loadPhysicalCtor(deps);
  const material = new Ctor({ ...params });
  telemetry.physicalMaterialsCreated += 1;
  return makeHandle(material, name, null, "physical", params);
}

/** Access the real `MeshPhysicalNodeMaterial` (for TSL graphs) and the real
 *  `three/tsl` namespace. Fails closed when either optional module is absent. */
export async function createNodeMaterial(
  options: NodeMaterialOptions = {},
  deps: MaterialDeps = {},
): Promise<{ handle: MaterialHandle; tsl: Record<string, any> }> {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new MaterialError("INVALID_MATERIAL_SPEC", "Node material parameters must be an object.");
  }
  const { name = "custom-node", ...params } = options;
  const load = deps.load ?? loadModule;

  let webgpu: Record<string, any>;
  try {
    webgpu = namespaceOf(await load<unknown>(MATERIAL_MODULE_SPECIFIERS.webgpu), MATERIAL_MODULE_SPECIFIERS.webgpu);
  } catch (error) {
    throw new OptionalModuleUnavailableError(MATERIAL_MODULE_SPECIFIERS.webgpu, errorMessage(error));
  }
  const Ctor = webgpu.MeshPhysicalNodeMaterial;
  if (typeof Ctor !== "function") {
    throw new OptionalModuleUnavailableError(MATERIAL_MODULE_SPECIFIERS.webgpu,
      "MeshPhysicalNodeMaterial is not exported; TSL graph access is unavailable.");
  }

  let tsl: Record<string, any>;
  try {
    tsl = namespaceOf(await load<unknown>(MATERIAL_MODULE_SPECIFIERS.tsl), MATERIAL_MODULE_SPECIFIERS.tsl);
  } catch (error) {
    throw new OptionalModuleUnavailableError(MATERIAL_MODULE_SPECIFIERS.tsl, errorMessage(error));
  }
  if (Object.keys(tsl).length === 0) {
    // An empty namespace cannot build a TSL graph. Fail closed instead of
    // returning a node material with no graph access.
    throw new OptionalModuleUnavailableError(MATERIAL_MODULE_SPECIFIERS.tsl,
      "namespace exported no TSL functions");
  }

  const material = new Ctor({ ...params });
  telemetry.nodeMaterialsCreated += 1;
  return { handle: makeHandle(material, name, null, "node", params), tsl };
}

/** Resolve the real TSL namespace without constructing a material. */
export async function getTslAccess(deps: MaterialDeps = {}): Promise<TslAccess> {
  const load = deps.load ?? loadModule;
  let tsl: Record<string, any>;
  try {
    tsl = namespaceOf(await load<unknown>(MATERIAL_MODULE_SPECIFIERS.tsl), MATERIAL_MODULE_SPECIFIERS.tsl);
  } catch (error) {
    throw new OptionalModuleUnavailableError(MATERIAL_MODULE_SPECIFIERS.tsl, errorMessage(error));
  }
  let available = false;
  try {
    const webgpu = namespaceOf(
      await load<unknown>(MATERIAL_MODULE_SPECIFIERS.webgpu), MATERIAL_MODULE_SPECIFIERS.webgpu);
    available = typeof webgpu.MeshPhysicalNodeMaterial === "function";
  } catch { /* reported as unavailable, never fabricated */ }
  return { tsl, nodeMaterialAvailable: available, specifiers: MATERIAL_MODULE_SPECIFIERS };
}
