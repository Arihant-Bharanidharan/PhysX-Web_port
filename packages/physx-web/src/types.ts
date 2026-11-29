/** Shared public types for the unified physx-web SDK.
 *
 * These are the single source of truth for the type declarations emitted into
 * dist/. All heavy runtime modules are loaded lazily (see loader.ts) and never
 * leak private vendor imports into this surface.
 */

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];
export type BodyMode = "static" | "dynamic" | "kinematic";
export type BackendKind = "cpu-wasm" | "native-cuda" | "webgpu";
export type BackendSelection = "auto" | "webgpu" | "wasm" | "native";

export interface QueryHit {
  hit: boolean;
  body: number;
  position: Vec3;
  normal: Vec3;
  distance: number;
}

/** Minimal structural view of a real Emscripten/WASM module (no JS fallback). */
export interface WasmModuleLike {
  cwrap(name: string, result: string | null, args: string[]): (...values: number[]) => number;
  _malloc?(size: number): number;
  _free?(ptr: number): void;
  HEAPU8?: Uint8Array;
  HEAP8?: Int8Array;
  HEAPU32?: Uint32Array;
  HEAPF32?: Float32Array;
  HEAPF64?: Float64Array;
  [key: string]: unknown;
}

export interface BackendCapabilitiesLike {
  backend?: string;
  available?: boolean;
  physicsFeatures?: readonly string[];
  computeFeatures?: readonly string[];
  supportsWebgpuBroadphase?: boolean;
  supportsWebgpuRenderInterop?: boolean;
  limits?: Readonly<Record<string, number>>;
  maxBodies?: number;
  [key: string]: unknown;
}

export interface NativePhysicsHost {
  readonly kind: "native-cuda";
  getCapabilities(): BackendCapabilitiesLike | Promise<BackendCapabilitiesLike>;
  createWorld(options: { gravity: Vec3 }): Promise<number> | number;
  step(world: number, dt: number): Promise<void> | void;
  destroyWorld(world: number): Promise<void> | void;
  raycast?(world: number, from: Vec3, to: Vec3): Promise<QueryHit | null> | QueryHit | null;
  getBodies?(world: number): Promise<BodyState[]> | BodyState[];
}

export interface PhysicsOptions {
  backend?: BackendSelection;
  gravity?: Vec3;
  /** Optional already-registered WebGPU device (M27 ownership rules apply). */
  device?: object;
  /** REQUIRED when backend === "native". */
  nativeHost?: NativePhysicsHost;
  /** Optional injected real WASM module factory (required for Node WASM path). */
  wasmFactory?: () => Promise<WasmModuleLike>;
}

export interface BackendReport {
  kind: BackendKind;
  available: boolean;
  selection: BackendSelection;
  reason?: string;
  capabilities?: BackendCapabilitiesLike;
}

/** Flat triangle-soup data accepted by the real PhysX mesh-cooking C ABI.
 *  Cooking produces a STATIC, double-sided triangle-mesh actor; dynamic
 *  triangle meshes are not supported by the backend. */
export interface TriangleMeshDesc {
  readonly vertices: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
}

export interface BodyDesc {
  position?: Vec3;
  rotation?: Quat;
  halfExtents?: Vec3;
  radius?: number;
  halfHeight?: number;
  mode?: BodyMode;
  mass?: number;
}

export interface BodyHandle {
  readonly id: number;
  readonly generation: number;
  readonly kind: string;
}

export interface BodyState extends BodyHandle {
  position: Vec3;
  rotation: Quat;
  linearVelocity: Vec3;
  angularVelocity: Vec3;
}

export interface CheckpointHandle {
  readonly id: number;
  readonly generation: number;
}

export interface PhysicsSession {
  readonly backend: BackendKind;
  readonly backendDetail: BackendReport;
  readonly generation: number;
  step(dt?: number): Promise<void>;
  addBox(desc: BodyDesc): Promise<BodyHandle>;
  addSphere(desc: BodyDesc): Promise<BodyHandle>;
  addCapsule(desc: BodyDesc): Promise<BodyHandle>;
  addGroundPlane(desc?: Partial<BodyDesc>): Promise<BodyHandle>;
  removeBody(handle: BodyHandle): Promise<void>;
  setVelocity(handle: BodyHandle, velocity: Vec3): Promise<void>;
  getBodies(): Promise<BodyState[]>;
  raycast(from: Vec3, to: Vec3): Promise<QueryHit | null>;
  createCheckpoint(): Promise<CheckpointHandle>;
  restoreCheckpoint(checkpoint: CheckpointHandle): Promise<void>;
  serialize(): Promise<Uint8Array>;
  dispose(): Promise<void>;
}

export interface CapabilityEntry {
  readonly id: string;
  readonly label: string;
  readonly backend: BackendKind | "multi" | "none";
  /** Production evidence citation, `file:line`. Planning docs are never evidence. */
  readonly source: string;
  /** Gate marker that verified this entry (quoted from a gate script). */
  readonly gate: string;
  readonly limitation: string;
  readonly verified: boolean;
  readonly chemistry?: boolean;
}

export interface CapabilityInventory {
  readonly format: string;
  readonly version: string;
  readonly entries: readonly CapabilityEntry[];
  readonly limitations: readonly string[];
  readonly gateMarkers: readonly string[];
  readonly chemistryMasks: Readonly<Record<string, number>>;
  readonly chemistryWithheldNativeGpu: readonly string[];
}

/** OPERATION GENESIS — the six honest classifications an exposed API may carry.
 *  A status describes the API contract; it is NEVER inferred from a successful
 *  import or constructor call. Functional verification is a separate field. */
export type ApiStatus =
  | "VERIFIED CALLABLE"
  | "AVAILABLE THROUGH RAW UPSTREAM API"
  | "EXPERIMENTAL"
  | "MISSING BINDING"
  | "BACKEND UNSUPPORTED"
  | "NOT INTEGRATED";

/** How an API is exposed on the unified `PhysX` facade. Kept separate from
 *  verification: a method can be publicly exposed but unverified, or available
 *  only through a RAW upstream loader. */
export type ApiExposure = "PUBLIC FACADE" | "RAW LOADER" | "STATUS ONLY";

/** Functional verification evidence, deliberately separate from `exposure`.
 *  `marker` is an EXACT terminal gate marker only when `kind === "gate"`;
 *  selftest-only evidence never masquerades as a gate marker. */
export interface ApiVerification {
  readonly kind: "gate" | "selftest" | "none";
  readonly marker: string | null;
  readonly evidence: string;
}

export interface ApiInventoryEntry {
  readonly id: string;
  /** Exact public path, e.g. `PhysX.physics.create`. */
  readonly path: string;
  readonly namespace: string;
  readonly status: ApiStatus;
  readonly exposure: ApiExposure;
  readonly verification: ApiVerification;
  readonly limitation: string;
}

export interface ApiInventory {
  readonly format: string;
  readonly version: string;
  readonly statuses: readonly ApiStatus[];
  readonly entries: readonly ApiInventoryEntry[];
}

/** Structural type for the advanced editor document (versioned serialization). */
export interface EditorDocument {
  format: "physx-web-editor";
  version: 1;
  createdAt: string;
  scene: unknown;
  timeline: unknown;
}
