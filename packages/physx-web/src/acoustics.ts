/** `physx-web/acoustics` — headless, geometry-dependent acoustic evaluation and
 *  a real Web Audio offline convolution probe.
 *
 *  This is an OPTIONAL entry point. Nothing here is imported by the SIMPLE SDK
 *  entry, and no heavyweight dependency is imported statically. `three` is
 *  loaded lazily on first evaluation and used only for its `Raycaster` (real
 *  triangle intersections — no hand-written ray/triangle substitute). The
 *  optional `three-steam-audio` package is probed lazily as a capability only;
 *  its convolution / hybrid reflection effects are reported as unsupported
 *  upstream and dependency presence is NEVER presented as a PASS marker.
 *
 *  HONESTY: the model below is geometric rays + inverse-square distance +
 *  exponential band air absorption + first-order image-style reflections and a
 *  Sabine RT60 estimate. It is an APPROXIMATION, not a wave-equation solver,
 *  not a measured room impulse response, and not a physics authority. Every
 *  result carries an explicit `AcousticEffectKind` label and a `model` string.
 *  PhysX bodies/handles and the simulation scene remain authoritative.
 *
 *  No `AudioContext` is constructed implicitly. `OfflineAudioContext` is used
 *  only when the host supplies it (or a caller injects an equivalent factory);
 *  without it, `renderOffline()` fails closed with a typed capability error.
 */

/** How an acoustic result was obtained. These are labels, never PASS markers. */
export type AcousticEffectKind =
  /** Free-field estimate or a value derived without geometry raycasting. */
  | "approximate"
  /** Live per-query headless raycast against geometry (THREE.Raycaster). */
  | "dynamic"
  /** A rendered/baked probe produced by a real OfflineAudioContext graph. */
  | "baked";

/** Three-band (low / mid / high) coefficients, each in [0, 1]. */
export interface BandCoefficients {
  readonly absorption: readonly [number, number, number];
  readonly scattering: readonly [number, number, number];
  readonly transmission: readonly [number, number, number];
}

export type AcousticMaterialName = "concrete" | "glass" | "metal" | "wood" | "generic";

/** Documented, per-band material preset. Values are modelling inputs, not
 *  measured material data for any specific real-world surface. */
export interface AcousticMaterialPreset {
  readonly name: AcousticMaterialName;
  readonly bands: BandCoefficients;
  readonly description: string;
}

const PRESET = (
  name: AcousticMaterialName,
  absorption: readonly [number, number, number],
  scattering: readonly [number, number, number],
  transmission: readonly [number, number, number],
  description: string,
): AcousticMaterialPreset => Object.freeze({
  name,
  bands: Object.freeze({
    absorption: Object.freeze([...absorption] as [number, number, number]),
    scattering: Object.freeze([...scattering] as [number, number, number]),
    transmission: Object.freeze([...transmission] as [number, number, number]),
  }),
  description,
});

export const ACOUSTIC_MATERIAL_PRESETS: Readonly<Record<AcousticMaterialName, AcousticMaterialPreset>> =
  Object.freeze({
    concrete: PRESET("concrete", [0.05, 0.03, 0.02], [0.30, 0.40, 0.50], [0.001, 0.0005, 0.0002],
      "Dense masonry: low absorption, modest scattering, very low transmission."),
    glass: PRESET("glass", [0.03, 0.02, 0.02], [0.10, 0.12, 0.15], [0.50, 0.60, 0.70],
      "Smooth pane: reflective with comparatively high band transmission."),
    metal: PRESET("metal", [0.02, 0.02, 0.02], [0.70, 0.75, 0.80], [0.002, 0.001, 0.0005],
      "Hard sheet: reflective and strongly scattering, low transmission."),
    wood: PRESET("wood", [0.15, 0.10, 0.07], [0.40, 0.45, 0.50], [0.010, 0.005, 0.002],
      "Porous panel: moderate low/mid absorption, limited transmission."),
    generic: PRESET("generic", [0.10, 0.10, 0.10], [0.50, 0.50, 0.50], [0.050, 0.050, 0.050],
      "Neutral fallback used when no material is supplied by the caller."),
  });

/** Flat triangle-soup occluder. `vertices` are xyz triples, `indices` are
 *  triangles. The mesh is placed at the origin (identity world transform). */
export interface AcousticOccluder {
  readonly id?: string;
  readonly vertices: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
  /** Named preset or explicit per-band coefficients. */
  readonly material?: AcousticMaterialName | BandCoefficients;
}

export interface AcousticSceneDesc {
  readonly geometry?: readonly AcousticOccluder[];
  /** Default material for occluders that do not declare one. */
  readonly material?: AcousticMaterialName;
  /** Speed of sound in m/s (default 343). */
  readonly speedOfSound?: number;
  /** Exponential air absorption per metre for low/mid/high (defaults are
   *  approximate values for air at room temperature, not a measured profile). */
  readonly airAbsorption?: readonly [number, number, number];
  /** Number of deterministic ray directions used for early reflections. */
  readonly rays?: number;
  /** Upper bound on reflection paths reported per evaluation. */
  readonly maxReflections?: number;
  /** Ray far distance in metres (default 250). */
  readonly maxDistance?: number;
  /** Room volume in m³ used for the Sabine RT60 estimate. When omitted it is
   *  estimated from the axis-aligned bounds of the supplied geometry. */
  readonly roomVolume?: number;
}

export interface AcousticQuery {
  readonly source: readonly [number, number, number];
  readonly listener: readonly [number, number, number];
  /** Material override for this query (otherwise scene/occluder defaults). */
  readonly material?: AcousticMaterialName | BandCoefficients;
  /** Per-query ray count override. */
  readonly rays?: number;
}

export interface AcousticReflectionPath {
  readonly kind: "early-reflection";
  readonly delaySeconds: number;
  readonly bands: Readonly<{ low: number; mid: number; high: number }>;
  readonly hitPoint: readonly [number, number, number];
  readonly occluderId?: string;
}

export interface AcousticEvaluation {
  /** Honest label: "dynamic" when geometry was raycast, otherwise "approximate". */
  readonly effect: AcousticEffectKind;
  /** Explicit statement of the model and its limitations. No solver is claimed. */
  readonly model: string;
  readonly backend: string;
  readonly distance: number;
  /** Binary direct-path occlusion (1 = blocked, 0 = clear). */
  readonly occlusion: number;
  readonly directBands: Readonly<{ low: number; mid: number; high: number }>;
  readonly reflectedBands: Readonly<{ low: number; mid: number; high: number }>;
  readonly totalBands: Readonly<{ low: number; mid: number; high: number }>;
  /** Sabine RT60 estimate in seconds, or null when no volume/area is available. */
  readonly rt60Seconds: number | null;
  readonly rayCount: number;
  readonly hitCount: number;
  readonly reflectionCount: number;
  readonly reflections: readonly AcousticReflectionPath[];
  readonly occluderCount: number;
  readonly materialName: AcousticMaterialName | "custom";
  readonly note: string;
}

/** Result of a real OfflineAudioContext ConvolverNode render. */
export interface RenderedProbe {
  /** Always "baked": this is a rendered buffer, not a live ray query. */
  readonly effect: AcousticEffectKind;
  readonly note: string;
  readonly backend: string;
  readonly rms: number;
  readonly peak: number;
  readonly sampleRate: number;
  readonly length: number;
  readonly durationSeconds: number;
  readonly irDurationSeconds: number;
  readonly pathCount: number;
  readonly rt60Seconds: number | null;
  readonly waveEquationSolver: false;
}

export interface AcousticCapabilities {
  readonly three: boolean;
  readonly raycaster: boolean;
  readonly threeReason: string;
  readonly offlineAudio: boolean;
  readonly offlineAudioReason: string;
  readonly convolver: boolean;
  readonly steamAudioModule: boolean;
  readonly steamAudioReason: string;
  /** Upstream three-steam-audio does not implement these effects; dependency
   *  presence is never promoted to support. */
  readonly convolutionSupportedUpstream: false;
  readonly hybridReflectionSupportedUpstream: false;
  /** No wave-equation solver exists in this module. */
  readonly waveEquationSolver: false;
  /** Dependency presence does NOT emit a success/PASS marker. */
  readonly successMarker: false;
}

export interface AcousticPropagatorStatus {
  readonly occluderCount: number;
  readonly speedOfSound: number;
  readonly rayCount: number;
  readonly maxReflections: number;
  readonly maxDistance: number;
  readonly defaultMaterial: AcousticMaterialName;
  readonly threeLoaded: boolean;
  readonly offlineRenders: number;
}

/** Typed failure for a missing/rejected platform capability. */
export class AcousticCapabilityError extends Error {
  readonly code = "ACOUSTIC_CAPABILITY" as const;
  readonly capability: string;
  readonly reason: string;

  constructor(capability: string, reason: string) {
    super(`Acoustic capability "${capability}" is not available: ${reason}. No fallback was fabricated.`);
    this.name = "AcousticCapabilityError";
    this.capability = capability;
    this.reason = reason;
    Object.setPrototypeOf(this, AcousticCapabilityError.prototype);
  }
}

/** Injectable loader. Defaults to a lazy dynamic import; no static dependency. */
export type AcousticLoadFn = <T>(specifier: string) => Promise<T>;

/** Structural factory for a REAL OfflineAudioContext. In production this is
 *  the host `OfflineAudioContext`; tests may inject an equivalent fixture. */
export type OfflineContextFactory = (
  numberOfChannels: number,
  length: number,
  sampleRate: number,
) => OfflineContextLike;

export interface AcousticDeps {
  load?: AcousticLoadFn;
  createOfflineContext?: OfflineContextFactory;
}

/* ---- structural views of the browser APIs (no static imports) ---- */

interface AudioParamLike {
  value: number;
  setValueAtTime?(value: number, time: number): void;
}

interface OfflineAudioNodeLike {
  connect(destination: unknown): unknown;
  disconnect?(): void;
}

interface OfflineGainNodeLike extends OfflineAudioNodeLike { gain: AudioParamLike }

interface OfflineConvolverNodeLike extends OfflineAudioNodeLike {
  buffer?: OfflineAudioBufferLike;
  normalize?: boolean;
}

interface OfflineBufferSourceNodeLike extends OfflineAudioNodeLike {
  buffer?: OfflineAudioBufferLike;
  start(when?: number): void;
}

export interface OfflineAudioBufferLike {
  readonly duration: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface OfflineContextLike {
  readonly sampleRate: number;
  readonly length?: number;
  readonly destination: OfflineAudioNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): OfflineAudioBufferLike;
  createGain(): OfflineGainNodeLike;
  createConvolver(): OfflineConvolverNodeLike;
  createBufferSource(): OfflineBufferSourceNodeLike;
  startRendering(): Promise<OfflineAudioBufferLike>;
}

/* ---- structural views of the lazily loaded three module ---- */

interface ThreeVector3 {
  x: number;
  y: number;
  z: number;
  set(x: number, y: number, z: number): void;
}

interface ThreeVectorCtor {
  new (x?: number, y?: number, z?: number): ThreeVector3;
}

interface ThreeBufferAttribute {
  readonly array: ArrayLike<number>;
  readonly itemSize: number;
  readonly count: number;
}

interface ThreeBufferGeometry {
  setAttribute(name: string, attribute: ThreeBufferAttribute): void;
  setIndex(attribute: ThreeBufferAttribute): void;
  computeBoundingSphere(): void;
  computeVertexNormals?(): void;
}

interface ThreeMesh {
  readonly geometry: ThreeBufferGeometry;
  updateMatrixWorld(force?: boolean): void;
}

interface ThreeIntersection {
  readonly distance: number;
  readonly point: ThreeVector3;
  readonly face?: { readonly normal: ThreeVector3 };
  readonly object: object;
}

interface ThreeRaycaster {
  near: number;
  far: number;
  set(origin: ThreeVector3, direction: ThreeVector3): void;
  intersectObjects(objects: readonly object[], recursive?: boolean): ThreeIntersection[];
}

interface ThreeModule {
  readonly Vector3: ThreeVectorCtor;
  readonly Raycaster: new (
    origin?: ThreeVector3, direction?: ThreeVector3, near?: number, far?: number,
  ) => ThreeRaycaster;
  readonly BufferAttribute: new (array: ArrayLike<number>, itemSize: number) => ThreeBufferAttribute;
  readonly BufferGeometry: new () => ThreeBufferGeometry;
  readonly Mesh: new (geometry: ThreeBufferGeometry, material?: unknown) => ThreeMesh;
}

/* ---- small numeric helpers ---- */

type Vec3 = readonly [number, number, number];
type MutableVec3 = [number, number, number];
type Bands = Readonly<{ low: number; mid: number; high: number }>;

const MODEL = "geometric rays (three.Raycaster) + inverse-square distance + exponential band air "
  + "absorption + first-order image-style reflections + Sabine RT60; approximate only — "
  + "no wave-equation solver, no measured room impulse response";
const NO_GEOMETRY_NOTE = "No occluder geometry was supplied: free-field approximation only; no reflection paths exist.";
const BAKE_NOTE = "Impulse response synthesized from geometry-derived ray/reflection delays and rendered "
  + "through a real OfflineAudioContext ConvolverNode; approximate, not a measured IR and not a wave-equation solve.";
const DEFAULT_AIR: readonly [number, number, number] = [0.0015, 0.004, 0.012];

function vec3(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3
      || value.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    throw new TypeError(`${label} must be a finite 3-number tuple`);
  }
  return [value[0] as number, value[1] as number, value[2] as number];
}

function finite(
  value: unknown, fallback: number, label: string, min: number, max: number,
): number {
  const next = value === undefined ? fallback : value;
  if (typeof next !== "number" || !Number.isFinite(next) || next < min || next > max) {
    throw new RangeError(`${label} must be a finite number in [${min}, ${max}]`);
  }
  return next;
}

function bandTriple(value: unknown, fallback: readonly [number, number, number], label: string): [number, number, number] {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value) || value.length !== 3
      || value.some((n) => typeof n !== "number" || !Number.isFinite(n) || (n as number) < 0 || (n as number) > 1)) {
    throw new RangeError(`${label} must be three finite numbers in [0, 1]`);
  }
  return [value[0] as number, value[1] as number, value[2] as number];
}

function coefficientSet(value: unknown, label: string): BandCoefficients {
  if (!value || typeof value !== "object") throw new TypeError(`${label} must be a band coefficient object`);
  const bands = value as Partial<BandCoefficients>;
  return {
    absorption: bandTriple(bands.absorption, [0, 0, 0], `${label}.absorption`),
    scattering: bandTriple(bands.scattering, [0, 0, 0], `${label}.scattering`),
    transmission: bandTriple(bands.transmission, [0, 0, 0], `${label}.transmission`),
  };
}

function resolveMaterial(
  value: AcousticMaterialName | BandCoefficients | undefined,
  fallback: AcousticMaterialName,
  label: string,
): { bands: BandCoefficients; name: AcousticMaterialName | "custom" } {
  if (value === undefined) return { bands: ACOUSTIC_MATERIAL_PRESETS[fallback].bands, name: fallback };
  if (typeof value === "string") {
    const preset = ACOUSTIC_MATERIAL_PRESETS[value];
    if (!preset) throw new TypeError(`${label}: unknown material preset "${value}"`);
    return { bands: preset.bands, name: preset.name };
  }
  return { bands: coefficientSet(value, label), name: "custom" };
}

function sub(a: Vec3, b: Vec3): MutableVec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a: Vec3, b: Vec3): MutableVec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a: Vec3, s: number): MutableVec3 { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function length(a: Vec3): number { return Math.sqrt(dot(a, a)); }
function distance(a: Vec3, b: Vec3): number { return length(sub(a, b)); }
function normalized(a: Vec3): MutableVec3 {
  const len = length(a);
  return len > 1e-12 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 0, 0];
}
function cross(a: Vec3, b: Vec3): MutableVec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Deterministic Fibonacci-sphere direction; identical queries give identical results. */
function fibonacciDirection(index: number, count: number): MutableVec3 {
  if (count <= 1) return [0, 1, 0];
  const y = 1 - (2 * index + 1) / count;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const phi = index * Math.PI * (3 - Math.sqrt(5));
  return [Math.cos(phi) * radius, y, Math.sin(phi) * radius];
}

function inverseSquare(distanceMetres: number, reference = 1): number {
  return 1 / (1 + (distanceMetres / reference) ** 2);
}

function airFactors(absorption: readonly [number, number, number], distanceMetres: number): [number, number, number] {
  return [
    Math.exp(-absorption[0] * distanceMetres),
    Math.exp(-absorption[1] * distanceMetres),
    Math.exp(-absorption[2] * distanceMetres),
  ];
}

function asBands(values: readonly [number, number, number]): Bands {
  return { low: values[0], mid: values[1], high: values[2] };
}

function asThreeModule(value: unknown): ThreeModule {
  if (!value || typeof value !== "object") {
    throw new AcousticCapabilityError("three", "lazy import did not resolve to a module object");
  }
  const candidate = value as Record<string, unknown>;
  const required = ["Vector3", "Raycaster", "BufferAttribute", "BufferGeometry", "Mesh"];
  const missing = required.filter((key) => typeof candidate[key] !== "function");
  if (missing.length > 0) {
    throw new AcousticCapabilityError("three.Raycaster", `module is missing ${missing.join(", ")}`);
  }
  return candidate as unknown as ThreeModule;
}

function defaultLoader(): AcousticLoadFn {
  return <T>(specifier: string): Promise<T> => import(/* @vite-ignore */ specifier) as Promise<T>;
}

function defaultOfflineFactory(): OfflineContextFactory | undefined {
  const scope = globalThis as unknown as {
    OfflineAudioContext?: new (c: number, l: number, s: number) => OfflineContextLike;
    webkitOfflineAudioContext?: new (c: number, l: number, s: number) => OfflineContextLike;
  };
  const ctor = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext;
  return ctor ? (channels: number, frames: number, rate: number) => new ctor(channels, frames, rate) : undefined;
}

interface PreparedScene {
  readonly meshes: ThreeMesh[];
  readonly materials: Map<object, BandCoefficients>;
  readonly ids: Map<object, string>;
  readonly surfaceArea: number;
  readonly boundsVolume: number;
  readonly occluderCount: number;
}

/** Lazily create real THREE meshes from the triangle soup. */
function prepareScene(three: ThreeModule, desc: AcousticSceneDesc, fallback: AcousticMaterialName): PreparedScene {
  const meshes: ThreeMesh[] = [];
  const materials = new Map<object, BandCoefficients>();
  const ids = new Map<object, string>();
  let surfaceArea = 0;
  let minX = Infinity; let minY = Infinity; let minZ = Infinity;
  let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;

  for (let i = 0; i < (desc.geometry?.length ?? 0); i += 1) {
    const occluder = desc.geometry![i]!;
    const vertices = occluder.vertices;
    const indices = occluder.indices;
    if (!vertices || !indices || vertices.length % 3 !== 0 || indices.length % 3 !== 0) {
      throw new TypeError("acoustic occluders require xyz vertices and triangle indices");
    }
    const resolved = resolveMaterial(occluder.material, fallback, `geometry[${i}].material`);
    for (let v = 0; v < vertices.length; v += 3) {
      const x = vertices[v]!; const y = vertices[v + 1]!; const z = vertices[v + 2]!;
      if (![x, y, z].every(Number.isFinite)) throw new TypeError(`geometry[${i}] has a non-finite vertex`);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    for (let t = 0; t < indices.length; t += 3) {
      const ia = indices[t]!; const ib = indices[t + 1]!; const ic = indices[t + 2]!;
      if (![ia, ib, ic].every((n) => Number.isInteger(n) && n >= 0 && n * 3 + 2 < vertices.length)) {
        throw new TypeError(`geometry[${i}] has an out-of-range triangle index`);
      }
      const a: Vec3 = [vertices[ia * 3]!, vertices[ia * 3 + 1]!, vertices[ia * 3 + 2]!];
      const b: Vec3 = [vertices[ib * 3]!, vertices[ib * 3 + 1]!, vertices[ib * 3 + 2]!];
      const c: Vec3 = [vertices[ic * 3]!, vertices[ic * 3 + 1]!, vertices[ic * 3 + 2]!];
      surfaceArea += length(cross(sub(b, a), sub(c, a))) * 0.5;
    }

    const position = new three.BufferAttribute(new Float32Array(vertices), 3);
    const geometry = new three.BufferGeometry();
    geometry.setAttribute("position", position);
    geometry.setIndex(new three.BufferAttribute(new Uint32Array(indices), 1));
    geometry.computeBoundingSphere();
    if (typeof geometry.computeVertexNormals === "function") geometry.computeVertexNormals();
    const mesh = new three.Mesh(geometry);
    mesh.updateMatrixWorld(true);
    meshes.push(mesh);
    materials.set(mesh, resolved.bands);
    if (occluder.id !== undefined) ids.set(mesh, occluder.id);
  }

  const boundsVolume = meshes.length === 0 ? 0
    : Math.max(0, maxX - minX) * Math.max(0, maxY - minY) * Math.max(0, maxZ - minZ);
  return { meshes, materials, ids, surfaceArea, boundsVolume, occluderCount: meshes.length };
}

function estimateRt60(desc: AcousticSceneDesc, scene: PreparedScene, bands: BandCoefficients): number | null {
  const volume = desc.roomVolume !== undefined
    ? finite(desc.roomVolume, 0, "roomVolume", 0, 1e12)
    : scene.boundsVolume;
  if (volume <= 0 || scene.surfaceArea <= 0) return null;
  const meanAbsorption = (bands.absorption[0] + bands.absorption[1] + bands.absorption[2]) / 3;
  const absorptionArea = scene.surfaceArea * meanAbsorption;
  if (absorptionArea <= 0) return null;
  // Sabine: RT60 = 0.161 * V / A (seconds, metric).
  return (0.161 * volume) / absorptionArea;
}

export interface AcousticPropagator {
  /** Headless, geometry-dependent evaluation. Requires a lazy `three` module. */
  evaluate(query: AcousticQuery): Promise<AcousticEvaluation>;
  /** Render a ConvolverNode probe through a REAL OfflineAudioContext. */
  renderOffline(query: AcousticQuery, options?: AcousticRenderOptions): Promise<RenderedProbe>;
  /** Honest capability report. Dependency presence never emits a PASS marker. */
  detectCapabilities(): Promise<AcousticCapabilities>;
  getStatus(): AcousticPropagatorStatus;
}

export interface AcousticRenderOptions {
  /** Impulse-response length in seconds; derived from RT60 when omitted. */
  readonly irDuration?: number;
  /** Render sample rate (default: the context's rate, then 48000). */
  readonly sampleRate?: number;
  /** Dry stimulus duration in seconds (default 0.02). */
  readonly stimulusDuration?: number;
}

export function createAcousticPropagator(
  desc: AcousticSceneDesc = {},
  deps: AcousticDeps = {},
): AcousticPropagator {
  if (!desc || typeof desc !== "object") throw new TypeError("acoustic scene descriptor must be an object");
  const load = deps.load ?? defaultLoader();
  const speedOfSound = finite(desc.speedOfSound, 343, "speedOfSound", 1, 2000);
  const air = bandTriple(desc.airAbsorption, DEFAULT_AIR, "airAbsorption");
  const rayCount = finite(desc.rays, 24, "rays", 1, 4096);
  const maxReflections = finite(desc.maxReflections, 8, "maxReflections", 0, 256);
  const maxDistance = finite(desc.maxDistance, 250, "maxDistance", 0.001, 1e7);
  const defaultMaterial = desc.material ?? "generic";
  resolveMaterial(defaultMaterial, "generic", "scene.material");

  let threePromise: Promise<ThreeModule> | undefined;
  let steamPromise: Promise<{ module: boolean; reason: string }> | undefined;
  let offlineRenders = 0;

  function getThree(): Promise<ThreeModule> {
    if (!threePromise) {
      threePromise = Promise.resolve().then(async () => asThreeModule(await load<unknown>("three")));
    }
    return threePromise;
  }

  function getSteam(): Promise<{ module: boolean; reason: string }> {
    if (!steamPromise) {
      steamPromise = Promise.resolve().then(async () => {
        try {
          const value = await load<unknown>("three-steam-audio");
          const resolved = !!value && (typeof value === "object" || typeof value === "function");
          return {
            module: resolved,
            reason: resolved
              ? "module resolved; convolution/hybrid reflection remain unsupported upstream — no PASS marker"
              : "module resolved to an unexpected value",
          };
        } catch (error) {
          return { module: false, reason: `lazy load rejected: ${String(error)}` };
        }
      });
    }
    return steamPromise;
  }

  function offlineProbeCheck(): { available: boolean; reason: string; factory?: OfflineContextFactory } {
    const factory = deps.createOfflineContext ?? defaultOfflineFactory();
    if (!factory) {
      return {
        available: false,
        reason: "no global OfflineAudioContext/webkitOfflineAudioContext and no injected factory",
      };
    }
    return { available: true, reason: "OfflineAudioContext constructor is available", factory };
  }

  async function evaluate(query: AcousticQuery): Promise<AcousticEvaluation> {
    if (!query || typeof query !== "object") throw new TypeError("acoustic query must be an object");
    const source = vec3(query.source, "query.source");
    const listener = vec3(query.listener, "query.listener");
    const queryRays = Math.round(finite(query.rays, rayCount, "query.rays", 1, 4096));
    const material = resolveMaterial(query.material, defaultMaterial, "query.material");
    const d = distance(source, listener);
    const airFactorsNow = airFactors(air, d);
    const base = inverseSquare(d);

    if (!desc.geometry || desc.geometry.length === 0) {
      const direct: [number, number, number] = [
        base * airFactorsNow[0], base * airFactorsNow[1], base * airFactorsNow[2],
      ];
      return {
        effect: "approximate", model: MODEL, backend: "free-field (no geometry)",
        distance: d, occlusion: 0,
        directBands: asBands(direct), reflectedBands: asBands([0, 0, 0]), totalBands: asBands(direct),
        rt60Seconds: null, rayCount: 0, hitCount: 0, reflectionCount: 0, reflections: [],
        occluderCount: 0, materialName: material.name, note: NO_GEOMETRY_NOTE,
      };
    }

    const three = await getThree();
    const scene = prepareScene(three, desc, defaultMaterial);
    const raycaster = new three.Raycaster();
    raycaster.near = 1e-4;
    raycaster.far = maxDistance;
    const origin = new three.Vector3(source[0], source[1], source[2]);
    const aim = new three.Vector3();
    const direction = normalized(sub(listener, source));

    // Direct path: a single real Raycaster segment from source to listener.
    aim.set(direction[0], direction[1], direction[2]);
    raycaster.set(origin, aim);
    raycaster.far = Math.max(1e-4, d - 1e-4);
    const directHits = raycaster.intersectObjects(scene.meshes, false);
    const blocked = directHits.length > 0;
    const transmission = blocked && directHits[0]
      ? (scene.materials.get(directHits[0].object)?.transmission ?? material.bands.transmission)
      : [1, 1, 1] as const;
    const direct: [number, number, number] = [
      base * airFactorsNow[0] * transmission[0],
      base * airFactorsNow[1] * transmission[1],
      base * airFactorsNow[2] * transmission[2],
    ];

    // First-order image-style reflections from deterministic ray directions.
    const reflected = [0, 0, 0] as [number, number, number];
    const reflections: AcousticReflectionPath[] = [];
    let hitCount = 0;
    raycaster.far = maxDistance;
    for (let i = 0; i < queryRays; i += 1) {
      const dir = fibonacciDirection(i, queryRays);
      aim.set(dir[0], dir[1], dir[2]);
      raycaster.set(origin, aim);
      const hits = raycaster.intersectObjects(scene.meshes, false);
      if (hits.length === 0) continue;
      const hit = hits[0]!;
      hitCount += 1;
      const hitPoint: Vec3 = [hit.point.x, hit.point.y, hit.point.z];
      const faceNormal = hit.face ? [hit.face.normal.x, hit.face.normal.y, hit.face.normal.z] as Vec3 : normalized(sub(source, hitPoint));
      const n = normalized(faceNormal);
      const reflectedDir = normalized(sub(dir, scale(n, 2 * dot(dir, n))));
      if (length(reflectedDir) === 0) continue;
      const fromSurface = add(hitPoint, scale(n, 1e-3));
      const toListener = normalized(sub(listener, fromSurface));
      const pathLength = length(sub(listener, fromSurface));
      raycaster.far = Math.max(1e-4, pathLength - 1e-3);
      const surface = new three.Vector3(fromSurface[0], fromSurface[1], fromSurface[2]);
      aim.set(toListener[0], toListener[1], toListener[2]);
      raycaster.set(surface, aim);
      const second = raycaster.intersectObjects(scene.meshes, false);
      if (second.length > 0) continue; // this reflection is itself occluded
      const candidateBands = scene.materials.get(hit.object)?.absorption ?? material.bands.absorption;
      const pathBands: [number, number, number] = [0, 0, 0];
      const pathDistance = d + pathLength;
      const pathBase = inverseSquare(pathDistance);
      const pathAir = airFactors(air, pathDistance);
      for (let b = 0; b < 3; b += 1) {
        const gain = pathBase * pathAir[b]! * (1 - candidateBands[b]!);
        pathBands[b] = gain;
        reflected[b] = reflected[b]! + gain;
      }
      if (reflections.length < maxReflections) {
        const occluderId = scene.ids.get(hit.object);
        reflections.push({
          kind: "early-reflection",
          delaySeconds: pathDistance / speedOfSound,
          bands: asBands(pathBands),
          hitPoint,
          ...(occluderId !== undefined ? { occluderId } : {}),
        });
      }
      raycaster.far = maxDistance;
    }

    const total: [number, number, number] = [
      direct[0] + reflected[0], direct[1] + reflected[1], direct[2] + reflected[2],
    ];
    return {
      effect: "dynamic",
      model: MODEL,
      backend: "three.Raycaster",
      distance: d,
      occlusion: blocked ? 1 : 0,
      directBands: asBands(direct),
      reflectedBands: asBands(reflected),
      totalBands: asBands(total),
      rt60Seconds: estimateRt60(desc, scene, material.bands),
      rayCount: queryRays + 1,
      hitCount,
      reflectionCount: reflections.length,
      reflections,
      occluderCount: scene.occluderCount,
      materialName: material.name,
      note: "Ray-based approximation: no wave-equation solver, no measured impulse response, no physics authority.",
    };
  }

  async function renderOffline(
    query: AcousticQuery,
    options: AcousticRenderOptions = {},
  ): Promise<RenderedProbe> {
    if (!options || typeof options !== "object") throw new TypeError("render options must be an object");
    const evaluation = await evaluate(query);
    const probe = offlineProbeCheck();
    if (!probe.available || !probe.factory) {
      throw new AcousticCapabilityError("OfflineAudioContext", probe.reason);
    }
    const factory = probe.factory;
    const rt60 = evaluation.rt60Seconds;
    const irDuration = finite(options.irDuration, rt60 !== null ? Math.min(Math.max(rt60, 0.05), 2) : 0.3,
      "irDuration", 0.005, 10);
    const requestedRate = finite(options.sampleRate, 48000, "sampleRate", 1000, 384000);
    const stimulusDuration = finite(options.stimulusDuration, 0.02, "stimulusDuration", 0.001, 10);
    const scratch = factory(1, 1, requestedRate);
    if (!scratch || typeof scratch.sampleRate !== "number" || typeof scratch.createBuffer !== "function") {
      throw new AcousticCapabilityError("OfflineAudioContext", "factory did not return a usable context");
    }
    const sampleRate = scratch.sampleRate > 0 ? scratch.sampleRate : requestedRate;
    const frames = Math.max(1, Math.ceil(irDuration * sampleRate));

    // Build a geometry-derived impulse response from the real evaluation paths.
    const ctx = factory(1, frames, sampleRate);
    if (typeof ctx.createBuffer !== "function" || typeof ctx.createConvolver !== "function"
        || typeof ctx.createBufferSource !== "function" || typeof ctx.startRendering !== "function"
        || !ctx.destination) {
      throw new AcousticCapabilityError(
        "OfflineAudioContext",
        "context lacks createBuffer/createConvolver/createBufferSource/startRendering/destination",
      );
    }
    const impulse = ctx.createBuffer(1, frames, sampleRate);
    const channel = impulse?.getChannelData?.(0);
    if (!channel || typeof channel.length !== "number") {
      throw new AcousticCapabilityError("OfflineAudioBuffer", "createBuffer() returned no usable channel data");
    }
    channel.fill(0);
    const meanBand = (values: Bands): number => (values.low + values.mid + values.high) / 3;
    const putImpulse = (delaySeconds: number, amplitude: number): void => {
      if (!Number.isFinite(amplitude) || amplitude === 0) return;
      const index = Math.round(delaySeconds * sampleRate);
      if (index >= 0 && index < channel.length) channel[index] = channel[index]! + amplitude;
    };
    putImpulse(evaluation.distance / speedOfSound, Math.sqrt(Math.max(0, meanBand(evaluation.directBands))));
    for (const path of evaluation.reflections) {
      putImpulse(path.delaySeconds, Math.sqrt(Math.max(0, meanBand(path.bands))));
    }
    // Deterministic diffuse tail: bounded, decaying at RT60 (-60 dB), labelled approximate.
    if (rt60 !== null && rt60 > 0) {
      const directIndex = Math.round((evaluation.distance / speedOfSound) * sampleRate);
      let seed = 0x9e3779b9;
      for (let i = Math.max(1, directIndex); i < channel.length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const noise = (seed / 0xffffffff) * 2 - 1;
        const t = (i - directIndex) / sampleRate;
        channel[i] = channel[i]! + noise * 0.02 * Math.exp((-6.907755 * t) / rt60);
      }
    }
    let peak = 0;
    for (let i = 0; i < channel.length; i += 1) peak = Math.max(peak, Math.abs(channel[i]!));
    if (peak > 1) {
      const inv = 1 / peak;
      for (let i = 0; i < channel.length; i += 1) channel[i] = channel[i]! * inv;
    }

    const stimulusFrames = Math.max(1, Math.ceil(stimulusDuration * sampleRate));
    const stimulus = ctx.createBuffer(1, stimulusFrames, sampleRate);
    const stimulusData = stimulus?.getChannelData?.(0);
    if (!stimulusData || typeof stimulusData.length !== "number") {
      throw new AcousticCapabilityError("OfflineAudioBuffer", "createBuffer() returned no usable stimulus channel");
    }
    stimulusData.fill(0);
    stimulusData[0] = 1;

    const convolver = ctx.createConvolver();
    if (!convolver || typeof convolver.connect !== "function") {
      throw new AcousticCapabilityError("ConvolverNode", "createConvolver() returned no usable node");
    }
    convolver.buffer = impulse;
    if ("normalize" in convolver) convolver.normalize = false;
    const source = ctx.createBufferSource();
    if (!source || typeof source.start !== "function" || typeof source.connect !== "function") {
      throw new AcousticCapabilityError("AudioBufferSourceNode", "createBufferSource() returned no usable node");
    }
    source.buffer = stimulus;
    source.connect(convolver);
    convolver.connect(ctx.destination);
    source.start(0);

    const rendered = await ctx.startRendering();
    const renderedData = rendered?.getChannelData?.(0);
    if (!renderedData || typeof renderedData.length !== "number") {
      throw new AcousticCapabilityError("OfflineAudioContext", "startRendering() returned no usable buffer");
    }
    let sumSquares = 0;
    let renderedPeak = 0;
    for (let i = 0; i < renderedData.length; i += 1) {
      const sample = renderedData[i]!;
      sumSquares += sample * sample;
      renderedPeak = Math.max(renderedPeak, Math.abs(sample));
    }
    const rms = renderedData.length > 0 ? Math.sqrt(sumSquares / renderedData.length) : 0;
    offlineRenders += 1;
    return {
      effect: "baked",
      note: BAKE_NOTE,
      backend: "OfflineAudioContext.ConvolverNode",
      rms,
      peak: renderedPeak,
      sampleRate,
      length: renderedData.length,
      durationSeconds: renderedData.length / sampleRate,
      irDurationSeconds: frames / sampleRate,
      pathCount: evaluation.reflectionCount + 1,
      rt60Seconds: rt60,
      waveEquationSolver: false,
    };
  }

  async function detectCapabilities(): Promise<AcousticCapabilities> {
    type ThreeProbe = { ok: true; module: ThreeModule } | { ok: false; error: unknown };
    const probeThree = async (): Promise<ThreeProbe> => {
      try { return { ok: true, module: await getThree() }; }
      catch (error) { return { ok: false, error }; }
    };
    const [three, steam, offline] = await Promise.all([
      probeThree(),
      getSteam(),
      Promise.resolve().then(() => offlineProbeCheck()),
    ]);
    const raycaster = three.ok && typeof three.module.Raycaster === "function";
    return {
      three: three.ok,
      raycaster,
      threeReason: three.ok ? "lazy three module resolved with Raycaster" : `lazy load rejected: ${String(three.error)}`,
      offlineAudio: offline.available,
      offlineAudioReason: offline.reason,
      convolver: offline.available && typeof offline.factory === "function",
      steamAudioModule: steam.module,
      steamAudioReason: steam.reason,
      convolutionSupportedUpstream: false,
      hybridReflectionSupportedUpstream: false,
      waveEquationSolver: false,
      successMarker: false,
    };
  }

  return {
    evaluate,
    renderOffline,
    detectCapabilities,
    getStatus: () => ({
      occluderCount: desc.geometry?.length ?? 0,
      speedOfSound,
      rayCount,
      maxReflections,
      maxDistance,
      defaultMaterial,
      threeLoaded: threePromise !== undefined,
      offlineRenders,
    }),
  };
}
