/** Shared public types for the unified physx-web SDK.
 *
 * These are the single source of truth for the type declarations emitted into
 * dist/. All heavy runtime modules are loaded lazily (see loader.ts) and never
 * leak private vendor imports into this surface.
 */

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];
export type BodyMode = "static" | "dynamic" | "kinematic";
export type BackendKind = "cpu-wasm" | "native-cpu" | "native-cuda" | "webgpu";
export type BackendSelection = "auto" | "webgpu" | "wasm" | "native";
export type WasmVariant = "auto" | "scalar" | "simd128" | "threaded" | "simd128-threaded";

export interface QueryHit {
  hit: boolean;
  body: number;
  position: Vec3;
  normal: Vec3;
  distance: number;
}

/** Backend-scoped GPU telemetry. Null metrics mean the backend cannot measure
 *  them for the last operation; `reason` identifies the unsupported scope. */
export interface GpuTelemetrySnapshot {
  backend: BackendKind;
  operation: string | null;
  gpuTimingSupported: boolean;
  gpuExecutionMs: number | null;
  gpuCompletionLatencyMs: number | null;
  gpuOwnedBufferBytes: number | null;
  gpuBufferCount: number | null;
  gpuUploadBytes: number | null;
  gpuReadbackBytes: number | null;
  reason: string | null;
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
  readonly kind: "native-cpu" | "native-cuda";
  getCapabilities(): BackendCapabilitiesLike | Promise<BackendCapabilitiesLike>;
  createWorld(options: { gravity: Vec3 }): Promise<number> | number;
  step(world: number, dt: number): Promise<void> | void;
  destroyWorld(world: number): Promise<void> | void;
  raycast?(world: number, from: Vec3, to: Vec3): Promise<QueryHit | null> | QueryHit | null;
  getBodies?(world: number): Promise<BodyState[]> | BodyState[];
}

/** OPERATION APEX (M31.A) — optional host-side authoring/serialization
 *  operations backing the standard `PhysicsSession` routes on the native
 *  backend. Every member is optional so a plain `NativePhysicsHost` stays
 *  structurally assignable; an absent method fails closed with
 *  `CapabilityError`. This is an injected protocol contract, NEVER a native
 *  pointer and NEVER a JavaScript physics fallback. */
export interface NativeAuthoringHost extends NativePhysicsHost {
  addBox?(world: number, desc: BodyDesc): Promise<BodyHandle> | BodyHandle;
  addSphere?(world: number, desc: BodyDesc): Promise<BodyHandle> | BodyHandle;
  addCapsule?(world: number, desc: BodyDesc): Promise<BodyHandle> | BodyHandle;
  addGroundPlane?(world: number, desc?: Partial<BodyDesc>): Promise<BodyHandle> | BodyHandle;
  removeBody?(world: number, handle: BodyHandle): Promise<void> | void;
  setVelocity?(world: number, handle: BodyHandle, velocity: Vec3): Promise<void> | void;
  createCheckpoint?(world: number): Promise<CheckpointHandle> | CheckpointHandle;
  restoreCheckpoint?(world: number, checkpoint: CheckpointHandle): Promise<void> | void;
  serialize?(world: number): Promise<Uint8Array> | Uint8Array;
}

export interface PhysicsOptions {
  backend?: BackendSelection;
  gravity?: Vec3;
  /** Optional already-registered WebGPU device (M27 ownership rules apply). */
  device?: object;
  /** Optional advanced override when backend === "native". If omitted in a
   * supported Node package install, the packaged Node-API host is discovered. */
  nativeHost?: NativePhysicsHost;
  /** Advanced override: injected real WASM module factory. Takes precedence
   *  over automatic browser/Node discovery when present. */
  wasmFactory?: () => Promise<WasmModuleLike>;
  /** Advanced override: explicit real WASM binary bytes. Node reads the
   *  selected packaged variant when this is omitted (PHYSX_WASM_PATH can
   *  redirect that read); browsers default to the selected glue's URL. */
  wasmBinary?: Uint8Array;
  /** Select a prebuilt WASM module. `auto` defaults to the qualified scalar
   *  module; use `simd128` or a threaded variant only when their artifacts are
   *  installed and the runtime reports support. */
  wasmVariant?: WasmVariant;
  /** PhysX dispatcher workers for a pthread-enabled WASM module. Defaults to
   *  0 (serial). Browser workers require cross-origin isolation (COOP/COEP). */
  wasmWorkerCount?: number;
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

/** Vertices used by the upstream PhysX convex cooker. The C ABI computes the
 * convex hull; static convex meshes and dynamic convex bodies are supported. */
export interface ConvexMeshDesc {
  readonly vertices: ArrayLike<number>;
  readonly mode?: "static" | "dynamic";
  readonly density?: number;
  readonly position?: Vec3;
}

export type CompoundShapeDesc =
  | { readonly type: "box"; readonly halfExtents: Vec3; readonly position?: Vec3; readonly rotation?: Quat }
  | { readonly type: "sphere"; readonly radius: number; readonly position?: Vec3; readonly rotation?: Quat }
  | { readonly type: "capsule"; readonly radius: number; readonly halfHeight: number; readonly position?: Vec3; readonly rotation?: Quat };

/** A single rigid PhysX actor with multiple independently posed primitive shapes.
 * Mesh descriptors remain available through addConvexMesh/addTriangleMesh. */
export interface CompoundBodyDesc {
  readonly shapes: readonly CompoundShapeDesc[];
  readonly position?: Vec3;
  readonly rotation?: Quat;
  readonly mode?: BodyMode;
  readonly density?: number;
}

export interface PhysicsMaterialDesc {
  readonly staticFriction: number;
  readonly dynamicFriction: number;
  readonly restitution: number;
}

export interface MaterialHandle {
  readonly id: number;
  readonly generation: number;
  readonly kind: "material";
}

export interface JointHandle {
  readonly id: number;
  readonly generation: number;
  readonly kind: "joint";
}

export interface JointPose {
  readonly position: Vec3;
  readonly rotation: Quat;
}

export interface RevoluteJointConfig {
  readonly lowerAngle: number;
  readonly upperAngle: number;
  readonly limitEnabled: boolean;
  readonly driveVelocity: number;
  readonly driveForceLimit: number;
  readonly driveGearRatio: number;
  readonly driveEnabled: boolean;
}

export interface RevoluteJointState {
  readonly angle: number;
  readonly velocity: number;
}

export interface OverlapResult {
  readonly hit: boolean;
  readonly body: BodyHandle | null;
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

/** Position + orientation (xyzw) returned by the SIMPLE control routes.
 *  Kept as a plain data snapshot; no raw native pointer crosses this boundary. */
export interface BodyTransform {
  readonly position: Vec3;
  readonly rotation: Quat;
}

/** Linear + angular velocity returned by the SIMPLE control routes. */
export interface BodyVelocity {
  readonly linear: Vec3;
  readonly angular: Vec3;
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
  raycastBatch?(origins: readonly Vec3[], directions: readonly Vec3[], maxDistance: number): Promise<readonly QueryHit[]>;
  sweepSphere?(origin: Vec3, direction: Vec3, maxDistance: number, radius: number): Promise<QueryHit | null>;
  getGpuTelemetry?(): GpuTelemetrySnapshot;
  createCheckpoint(): Promise<CheckpointHandle>;
  restoreCheckpoint(checkpoint: CheckpointHandle): Promise<void>;
  serialize(): Promise<Uint8Array>;
  dispose(): Promise<void>;

  /* OPERATION ABSOLUTE — SIMPLE tier body controls. Every member is OPTIONAL:
   *  the WASM backend implements all of them through the real upstream C ABI,
   *  while WebGPU/native sessions may expose only a subset. An absent method
   *  is reported by `PhysX.simple.supported(session)` and fails closed with a
   *  `CapabilityError` through the facade; it is never polyfilled in JS. */
  setTransform?(handle: BodyHandle, position: Vec3, rotation?: Quat): Promise<void>;
  getTransform?(handle: BodyHandle): Promise<BodyTransform>;
  setMass?(handle: BodyHandle, mass: number): Promise<void>;
  getMass?(handle: BodyHandle): Promise<number>;
  setDamping?(handle: BodyHandle, linear: number, angular: number): Promise<void>;
  setGravityScale?(handle: BodyHandle, scale: number): Promise<void>;
  getGravityScale?(handle: BodyHandle): Promise<number>;
  setMaxVelocity?(handle: BodyHandle, linear: number, angular: number): Promise<void>;
  addForce?(handle: BodyHandle, force: Vec3): Promise<void>;
  addImpulse?(handle: BodyHandle, impulse: Vec3): Promise<void>;
  addTorque?(handle: BodyHandle, torque: Vec3): Promise<void>;
  setAngularVelocity?(handle: BodyHandle, angular: Vec3): Promise<void>;
  getVelocity?(handle: BodyHandle): Promise<BodyVelocity>;
  setKinematicTarget?(handle: BodyHandle, position: Vec3, rotation?: Quat): Promise<void>;
  sleep?(handle: BodyHandle): Promise<void>;
  wake?(handle: BodyHandle): Promise<void>;
  isSleeping?(handle: BodyHandle): Promise<boolean>;
  setCCD?(handle: BodyHandle, enabled: boolean): Promise<void>;
  getCCD?(handle: BodyHandle): Promise<boolean>;
  getSceneCCD?(): Promise<boolean>;
  setTrigger?(handle: BodyHandle, enabled: boolean): Promise<void>;
  /** Real upstream cooking/material/query/joint routes where the selected
   * backend exposes the corresponding C ABI. Missing methods fail closed. */
  addTriangleMesh?(desc: TriangleMeshDesc): Promise<BodyHandle>;
  addConvexMesh?(desc: ConvexMeshDesc): Promise<BodyHandle>;
  addCompound?(desc: CompoundBodyDesc): Promise<BodyHandle>;
  createMaterial?(desc: PhysicsMaterialDesc): Promise<MaterialHandle>;
  destroyMaterial?(material: MaterialHandle): Promise<void>;
  setMaterial?(body: BodyHandle, material: MaterialHandle): Promise<void>;
  setCollisionFilter?(body: BodyHandle, group: number, mask: number): Promise<void>;
  overlapSphere?(center: Vec3, radius: number): Promise<OverlapResult>;
  createFixedJoint?(first: BodyHandle, second: BodyHandle): Promise<JointHandle>;
  createRevoluteJoint?(first: BodyHandle, second: BodyHandle): Promise<JointHandle>;
  setJointLocalPose?(joint: JointHandle, actorIndex: 0 | 1, pose: JointPose): Promise<void>;
  getJointLocalPose?(joint: JointHandle, actorIndex: 0 | 1): Promise<JointPose>;
  configureRevoluteJoint?(joint: JointHandle, config: RevoluteJointConfig): Promise<void>;
  getRevoluteJointState?(joint: JointHandle): Promise<RevoluteJointState>;
  destroyJoint?(joint: JointHandle): Promise<void>;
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
  /** Derived from the API inventory, never hardcoded. */
  readonly stats: ApiInventoryStats;
  /** Audited milestone boundaries; PASS is always scope-qualified. */
  readonly milestones: CapabilityMilestones;
  /** Separates script-defined marker contracts from recorded execution. */
  readonly verificationPosture: VerificationPosture;
  /** Every missing binding / unsupported route, individually, with backend + reason. */
  readonly unsupportedRoutes: readonly UnsupportedRoute[];
}

/** OPERATION APEX (M31.A) — the eight honest classifications an exposed API
 *  may carry. A status describes the API contract; it is NEVER inferred from a
 *  successful import or constructor call. Functional verification is a separate
 *  field. The six Genesis classifications are preserved in meaning; the raw
 *  string is canonicalised to `RAW UPSTREAM ACCESS`, and two sharper categories
 *  are added so exposure is never mistaken for qualification:
 *
 *   - `EXPOSED BUT NOT FULLY QUALIFIED`: reachable through the public facade,
 *     but no real-frame/functional gate has qualified that exact route yet.
 *   - `V2 DEFERRED`: a real upstream surface deliberately postponed to V2; it
 *     is neither implemented nor silently advertised.
 */
export type ApiStatus =
  | "VERIFIED CALLABLE"
  | "EXPOSED BUT NOT FULLY QUALIFIED"
  | "RAW UPSTREAM ACCESS"
  | "EXPERIMENTAL"
  | "MISSING BINDING"
  | "BACKEND UNSUPPORTED"
  | "NOT INTEGRATED"
  | "V2 DEFERRED";

/** Backward-compatible alias for the pre-M31.A raw-access status string. */
export type LegacyApiStatus = "AVAILABLE THROUGH RAW UPSTREAM API";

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
  /** Computed from `entries` at call time; totals cannot go stale. */
  readonly stats: ApiInventoryStats;
  /** Individually recorded unresolved routes with backend + reason. */
  readonly unsupportedRoutes: readonly UnsupportedRoute[];
}

/** Counts computed directly from API inventory entries. All declared statuses,
 *  exposures and verification kinds are present (zero when unused). */
export interface ApiInventoryStats {
  readonly total: number;
  readonly byStatus: Readonly<Record<ApiStatus, number>>;
  readonly byExposure: Readonly<Record<ApiExposure, number>>;
  readonly byVerification: Readonly<Record<ApiVerification["kind"], number>>;
}

/** A route that cannot be qualified: either upstream exists without a safe
 *  binding, or no backend implementation is available. */
export interface UnsupportedRoute {
  readonly id: string;
  readonly path: string;
  readonly namespace: string;
  readonly status: "MISSING BINDING" | "BACKEND UNSUPPORTED";
  readonly backend: BackendKind | "multi" | "none";
  readonly reason: string;
  readonly evidence: string;
}

/** One item of genuinely recorded verification. `marker` is non-null only for
 *  a gate; selftests cite their script and carry no gate marker. */
export interface ExecutedVerification {
  readonly kind: "gate" | "selftest";
  readonly marker: string | null;
  readonly evidence: string;
}

/** Honesty boundary: a terminal `_PASS` string found in a driver is a KNOWN
 *  marker (a contract), not proof that the gate ran. Only entries carrying
 *  real gate/selftest evidence count as executed. */
export interface VerificationPosture {
  readonly knownGateMarkers: readonly string[];
  readonly executedGates: readonly ExecutedVerification[];
  readonly executedSelftests: readonly ExecutedVerification[];
  readonly note: string;
}

/** Audited milestones. `PASS` claims are explicitly scoped and never imply a
 *  full legacy regression. */
export interface CapabilityMilestones {
  readonly m31A: string;
  readonly m31B: string;
  readonly m31C: string;
  readonly m32: string;
  readonly m33: string;
  readonly fullLegacyRegression: string;
}

/** Structural type for the advanced editor document (versioned serialization). */
export interface EditorDocument {
  format: "physx-web-editor";
  version: 1;
  createdAt: string;
  scene: unknown;
  timeline: unknown;
}
