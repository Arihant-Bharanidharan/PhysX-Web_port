/** Scalar WASM session bound directly to the real upstream PhysX C ABI.
 *
 * No JS physics is implemented here: every body, step, query and serialization
 * is performed by `pxw*` exports of the vendored Emscripten module. Scratch
 * buffers come from the module heap (`_malloc`/`_free`); all reads use the
 * module's typed heap views so pointer arithmetic stays byte-correct.
 */

import { BackendUnavailableError, CapabilityError } from "./errors.js";
import { CheckpointTable, HandleTable } from "./handles.js";
import { loadModule, VENDOR } from "./loader.js";
import type { WasmGlueModule } from "./loader.js";
import type {
  BackendReport,
  ConvexMeshDesc,
  CompoundBodyDesc,
  CompoundShapeDesc,
  TriangleMeshDesc,
  BodyDesc,
  BodyHandle,
  BodyMode,
  BodyState,
  CheckpointHandle,
  GpuTelemetrySnapshot,
  PhysicsOptions,
  PhysicsSession,
  Quat,
  JointHandle,
  JointPose,
  RevoluteJointConfig,
  RevoluteJointState,
  MaterialHandle,
  OverlapResult,
  PhysicsMaterialDesc,
  QueryHit,
  Vec3,
  WasmVariant,
  WasmModuleLike,
} from "./types.js";

const BODY_STRIDE_FLOATS = 14;   // pxw_body_state_t: 56 bytes / 14 words
const HIT_WORDS = 9;             // pxw_query_hit_t: 36 bytes / 9 words
const MODE: Record<BodyMode, number> = { static: 0, dynamic: 1, kinematic: 2 };

type NativeFn = (...args: number[]) => number;

/** cwrap fallback signature: every C ABI control parameter is an integer/pointer
 *  or a float, all passed as WASM numbers. */
function nums(count: number): string[] {
  return Array.from({ length: count }, () => "number");
}

function finiteTuple(values: readonly number[] | undefined, length: number): values is readonly number[] {
  return values !== undefined && values.length === length && values.every(Number.isFinite);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function bind(module: WasmModuleLike, name: string, signature: string[]): NativeFn {
  const direct = module[`_${name}`];
  if (typeof direct === "function") return direct as NativeFn;
  if (typeof module.cwrap === "function") {
    return module.cwrap(name, "number", signature) as NativeFn;
  }
  throw new CapabilityError("wasm.abi", `C ABI export pxw${name} is missing from the WASM module`);
}

function bindWorkerWorld(module: WasmModuleLike): NativeFn | undefined {
  const direct = module._pxwCreateWorldWithWorkers;
  if (typeof direct === "function") return direct as NativeFn;
  if (typeof module.cwrap !== "function") return undefined;
  try {
    return module.cwrap("pxwCreateWorldWithWorkers", "number", ["number", "number", "number", "number"]) as NativeFn;
  } catch {
    return undefined;
  }
}

function bindWorkerCapacity(module: WasmModuleLike): NativeFn | undefined {
  const direct = module._pxwGetWasmWorkerCapacity;
  if (typeof direct === "function") return direct as NativeFn;
  return undefined;
}

function isNodeRuntime(): boolean {
  const scope = globalThis as { process?: { versions?: { node?: string } } };
  return typeof scope.process?.versions?.node === "string";
}

function supportsWasmSimd128(): boolean {
  if (typeof WebAssembly === "undefined") return false;
  const probe = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
    0x03, 0x02, 0x01, 0x00,
    0x0a, 0x17, 0x01, 0x15, 0x00, 0xfd, 0x0c,
    ...new Array<number>(16).fill(0), 0x1a, 0x0b,
  ]);
  return WebAssembly.validate(probe);
}

function supportsWasmThreads(): boolean {
  if (typeof SharedArrayBuffer === "undefined" || typeof WebAssembly === "undefined") return false;
  if (!isNodeRuntime() && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated !== true) return false;
  try {
    new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
    return true;
  } catch {
    return false;
  }
}

function selectWasmVariant(requested: WasmVariant | undefined, workerCount: number): Exclude<WasmVariant, "auto"> {
  if (!Number.isInteger(workerCount) || workerCount < 0 || workerCount > 16) {
    throw new CapabilityError("wasm.workers", "wasmWorkerCount must be an integer from 0 through 16");
  }
  const variant = requested ?? "auto";
  const simd = supportsWasmSimd128();
  const threads = supportsWasmThreads();
  if (variant === "auto") {
    // Prefer SIMD only after it passed exact parity and showed lower median
    // and p95 step times in the locked local comparison. Threads remain an
    // explicit resource request because their tiny-scene overhead is higher.
    if (workerCount === 0) return simd ? "simd128" : "scalar";
    if (!threads) throw new CapabilityError("wasm.threads", "WASM threads need SharedArrayBuffer and, in browsers, cross-origin isolation");
    return simd ? "simd128-threaded" : "threaded";
  }
  if ((variant === "simd128" || variant === "simd128-threaded") && !simd) {
    throw new CapabilityError("wasm.simd128", "the current runtime does not support WebAssembly SIMD128");
  }
  if ((variant === "threaded" || variant === "simd128-threaded") && !threads) {
    throw new CapabilityError("wasm.threads", "WASM threads need SharedArrayBuffer and, in browsers, cross-origin isolation");
  }
  if (workerCount > 0 && variant !== "threaded" && variant !== "simd128-threaded") {
    throw new CapabilityError("wasm.threads", "wasmWorkerCount requires a threaded WASM variant");
  }
  return variant;
}

/** Instantiate the real WASM module.
 *  - Advanced override: an injected `wasmFactory` always wins.
 *  - Node: the co-located binary is read with fs by the dynamically imported
 *    `node-wasm.js` helper and passed to the SAME upstream glue as `wasmBinary`
 *    (fetch(file://) is unusable there). No factory injection is required.
 *  - Browser: the glue resolves the binary via import.meta.url as before. */
export async function instantiateWasm(options: PhysicsOptions): Promise<WasmModuleLike> {
  if (options.wasmFactory) return options.wasmFactory();
  const variant = selectWasmVariant(options.wasmVariant, options.wasmWorkerCount ?? 0);
  if (isNodeRuntime()) {
    try {
      const { createNodeWasmFactory } = await import("./node-wasm.js");
      return await createNodeWasmFactory(options.wasmBinary, variant)();
    } catch (error) {
      throw new BackendUnavailableError(
        "wasm",
        `automatic Node WASM initialization failed: ${describe(error)}. ` +
        `Set PHYSX_WASM_PATH or pass wasmBinary / wasmFactory to createPhysics().`,
      );
    }
  }
  try {
    const glue = await loadModule<WasmGlueModule>(VENDOR.wasmVariants[variant]);
    return await glue.default({ wasmBinary: options.wasmBinary });
  } catch (error) {
    throw new BackendUnavailableError(
      "wasm",
      `real WASM module could not be instantiated: ${describe(error)}`,
    );
  }
}

export async function createWasmSession(
  detail: BackendReport,
  options: PhysicsOptions,
): Promise<PhysicsSession> {
  const module = await instantiateWasm(options);
  return new WasmSession(module, detail, options.gravity ?? [0, -9.81, 0], options.wasmWorkerCount ?? 0);
}

export class WasmSession implements PhysicsSession {
  readonly backend = "cpu-wasm" as const;
  readonly backendDetail: BackendReport;
  readonly generation = 1;

  getGpuTelemetry(): GpuTelemetrySnapshot {
    return { backend: "cpu-wasm", operation: null, gpuTimingSupported: false,
      gpuExecutionMs: null, gpuCompletionLatencyMs: null, gpuOwnedBufferBytes: null,
      gpuBufferCount: null, gpuUploadBytes: null, gpuReadbackBytes: null,
      reason: "the CPU WASM backend has no GPU execution or transfer path" };
  }

  private readonly module: WasmModuleLike;
  private readonly handles = new HandleTable<number>();
  private handleLookupRevision = -1;
  private handleLookup = new Map<number, BodyHandle>();
  private readonly checkpoints = new CheckpointTable();
  private readonly materialHandles = new HandleTable<number>();
  private readonly jointHandles = new HandleTable<number>();
  private readonly world: number;
  private disposed = false;
  private scratchPointer = 0;
  private scratchBytes = 0;

  private readonly createWorld: NativeFn;
  private readonly createWorldWithWorkers: NativeFn | undefined;
  private readonly getWorkerCapacity: NativeFn | undefined;
  private readonly createBox: NativeFn;
  private readonly createSphere: NativeFn;
  private readonly createCapsule: NativeFn;
  private readonly createPlane: NativeFn;
  private readonly createTriangleMesh: NativeFn;
  private readonly createGroundPlane: NativeFn;
  private readonly stepWorld: NativeFn;
  private readonly destroyBody: NativeFn;
  private readonly getBodyStates: NativeFn;
  private readonly setBodyLinearVelocity: NativeFn;
  private readonly raycastWorld: NativeFn;
  private readonly raycastBatchAbi: NativeFn;
  private readonly sweepSphereAbi: NativeFn;
  private readonly serializedWorldSize: NativeFn;
  private readonly serializeWorld: NativeFn;
  private readonly deserializeWorld: NativeFn;
  private readonly destroyWorld: NativeFn;
  // OPERATION ABSOLUTE — real upstream C ABI body controls (SIMPLE tier).
  private readonly setBodyTransform: NativeFn;
  private readonly getBodyTransform: NativeFn;
  private readonly setBodyMass: NativeFn;
  private readonly getBodyMass: NativeFn;
  private readonly setBodyDamping: NativeFn;
  private readonly setBodyGravityScale: NativeFn;
  private readonly getBodyGravityScale: NativeFn;
  private readonly setBodyMaxVelocity: NativeFn;
  private readonly addBodyForce: NativeFn;
  private readonly addBodyImpulse: NativeFn;
  private readonly addBodyTorque: NativeFn;
  private readonly setBodyAngularVelocity: NativeFn;
  private readonly getBodyVelocity: NativeFn;
  private readonly setKinematicTargetAbi: NativeFn;
  private readonly sleepBody: NativeFn;
  private readonly wakeBody: NativeFn;
  private readonly isBodySleeping: NativeFn;
  private readonly setBodyCCD: NativeFn;
  private readonly getBodyCCD: NativeFn;
  private readonly getSceneCCDAbi: NativeFn;
  private readonly setBodyTrigger: NativeFn;
  private readonly createConvexMesh: NativeFn;
  private readonly createDynamicConvexMesh: NativeFn;
  private readonly createCompoundAbi: NativeFn;
  private readonly createMaterialAbi: NativeFn;
  private readonly destroyMaterialAbi: NativeFn;
  private readonly setBodyMaterialAbi: NativeFn;
  private readonly setBodyFilterAbi: NativeFn;
  private readonly overlapSphereAbi: NativeFn;
  private readonly createFixedJointAbi: NativeFn;
  private readonly createRevoluteJointAbi: NativeFn;
  private readonly setJointLocalPoseAbi: NativeFn;
  private readonly getJointLocalPoseAbi: NativeFn;
  private readonly configureRevoluteJointAbi: NativeFn;
  private readonly getRevoluteJointStateAbi: NativeFn;
  private readonly destroyJointAbi: NativeFn;

  constructor(module: WasmModuleLike, detail: BackendReport, gravity: Vec3, workerCount = 0) {
    this.module = module;
    this.backendDetail = detail;
    this.createWorld = bind(module, "pxwCreateWorld", ["number", "number", "number"]);
    this.createWorldWithWorkers = bindWorkerWorld(module);
    this.getWorkerCapacity = bindWorkerCapacity(module);
    this.createBox = bind(module, "pxwCreateBox", ["number", "number", "number", "number", "number", "number", "number", "number", "number"]);
    this.createSphere = bind(module, "pxwCreateSphere", ["number", "number", "number", "number", "number", "number", "number"]);
    this.createCapsule = bind(module, "pxwCreateCapsule", ["number", "number", "number", "number", "number", "number", "number", "number"]);
    this.createPlane = bind(module, "pxwCreatePlane", ["number", "number", "number", "number", "number", "number", "number"]);
    this.createTriangleMesh = bind(module, "pxwCreateTriangleMesh", ["number", "number", "number", "number", "number"]);
    this.createGroundPlane = bind(module, "pxwCreateGroundPlane", ["number"]);
    this.stepWorld = bind(module, "pxwStep", ["number", "number"]);
    this.destroyBody = bind(module, "pxwDestroyBody", ["number", "number"]);
    this.getBodyStates = bind(module, "pxwGetBodyStates", ["number", "number", "number"]);
    this.setBodyLinearVelocity = bind(module, "pxwSetBodyLinearVelocity", ["number", "number", "number", "number"]);
    this.raycastWorld = bind(module, "pxwRaycast", ["number", "number", "number", "number", "number"]);
    this.raycastBatchAbi = bind(module, "pxwRaycastBatch", nums(6));
    this.sweepSphereAbi = bind(module, "pxwSweepSphere", nums(6));
    this.serializedWorldSize = bind(module, "pxwGetSerializedWorldSize", ["number"]);
    this.serializeWorld = bind(module, "pxwSerializeWorld", ["number", "number", "number"]);
    this.deserializeWorld = bind(module, "pxwDeserializeWorld", ["number", "number", "number"]);
    this.destroyWorld = bind(module, "pxwDestroyWorld", ["number"]);
    this.setBodyTransform = bind(module, "pxwSetBodyTransform", nums(5));
    this.getBodyTransform = bind(module, "pxwGetBodyTransform", nums(4));
    this.setBodyMass = bind(module, "pxwSetBodyMass", nums(3));
    this.getBodyMass = bind(module, "pxwGetBodyMass", nums(3));
    this.setBodyDamping = bind(module, "pxwSetBodyDamping", nums(4));
    this.setBodyGravityScale = bind(module, "pxwSetBodyGravityScale", nums(3));
    this.getBodyGravityScale = bind(module, "pxwGetBodyGravityScale", nums(3));
    this.setBodyMaxVelocity = bind(module, "pxwSetBodyMaxVelocity", nums(4));
    this.addBodyForce = bind(module, "pxwAddBodyForce", nums(4));
    this.addBodyImpulse = bind(module, "pxwAddBodyImpulse", nums(4));
    this.addBodyTorque = bind(module, "pxwAddBodyTorque", nums(4));
    this.setBodyAngularVelocity = bind(module, "pxwSetBodyAngularVelocity", nums(4));
    this.getBodyVelocity = bind(module, "pxwGetBodyVelocity", nums(4));
    this.setKinematicTargetAbi = bind(module, "pxwSetKinematicTarget", nums(4));
    this.sleepBody = bind(module, "pxwSleepBody", nums(2));
    this.wakeBody = bind(module, "pxwWakeBody", nums(2));
    this.isBodySleeping = bind(module, "pxwIsBodySleeping", nums(3));
    this.setBodyCCD = bind(module, "pxwSetBodyCCD", nums(3));
    this.getBodyCCD = bind(module, "pxwGetBodyCCD", nums(2));
    this.getSceneCCDAbi = bind(module, "pxwGetSceneCCD", nums(1));
    this.setBodyTrigger = bind(module, "pxwSetBodyTrigger", nums(3));
    this.createConvexMesh = bind(module, "pxwCreateConvexMesh", nums(3));
    this.createDynamicConvexMesh = bind(module, "pxwCreateDynamicConvexMesh", nums(4));
    this.createCompoundAbi = bind(module, "pxwCreateCompound", nums(7));
    this.createMaterialAbi = bind(module, "pxwCreateMaterial", nums(4));
    this.destroyMaterialAbi = bind(module, "pxwDestroyMaterial", nums(2));
    this.setBodyMaterialAbi = bind(module, "pxwSetBodyMaterial", nums(3));
    this.setBodyFilterAbi = bind(module, "pxwSetBodyFilter", nums(4));
    this.overlapSphereAbi = bind(module, "pxwOverlapSphere", nums(4));
    this.createFixedJointAbi = bind(module, "pxwCreateFixedJoint", nums(3));
    this.createRevoluteJointAbi = bind(module, "pxwCreateRevoluteJoint", nums(3));
    this.setJointLocalPoseAbi = bind(module, "pxwSetJointLocalPose", nums(5));
    this.getJointLocalPoseAbi = bind(module, "pxwGetJointLocalPose", nums(5));
    this.configureRevoluteJointAbi = bind(module, "pxwConfigureRevoluteJoint", nums(9));
    this.getRevoluteJointStateAbi = bind(module, "pxwGetRevoluteJointState", nums(3));
    this.destroyJointAbi = bind(module, "pxwDestroyJoint", nums(2));
    if (!Number.isInteger(workerCount) || workerCount < 0 || workerCount > 16) {
      throw new CapabilityError("wasm.workers", "wasmWorkerCount must be an integer from 0 through 16");
    }
    if (workerCount > 0 && !this.createWorldWithWorkers) {
      throw new CapabilityError("wasm.workers", "selected WASM module does not expose pxwCreateWorldWithWorkers");
    }
    if (workerCount > 0 && !this.getWorkerCapacity) {
      throw new CapabilityError("wasm.workers", "selected WASM module does not report its compiled dispatcher capacity");
    }
    const workerCapacity = this.getWorkerCapacity?.() ?? 0;
    if (workerCount > workerCapacity) {
      throw new CapabilityError("wasm.workers", `requested ${workerCount} workers, but the selected module was built for ${workerCapacity}`);
    }
    this.world = workerCount > 0
      ? this.createWorldWithWorkers!(gravity[0], gravity[1], gravity[2], workerCount)
      : this.createWorld(gravity[0], gravity[1], gravity[2]);
    if (!this.world && workerCount > 0) {
      throw new CapabilityError("wasm.workers", "the selected WASM build rejected the requested dispatcher workers; choose a pthread-enabled build and configure its worker pool");
    }
    if (!this.world) throw new CapabilityError("wasm.world", "pxwCreateWorld returned a null world handle");
  }

  private assertAlive(): void {
    if (this.disposed) throw new CapabilityError("wasm.session", "session has been disposed");
  }

  private malloc(bytes: number): number {
    if (typeof this.module._malloc !== "function") {
      throw new CapabilityError("wasm.heap", "module does not export _malloc");
    }
    const pointer = this.module._malloc(bytes);
    if (!pointer) throw new CapabilityError("wasm.heap", `_malloc(${bytes}) failed`);
    return pointer;
  }

  private free(pointer: number): void {
    if (typeof this.module._free === "function") this.module._free(pointer);
  }

  // One session-owned heap workspace avoids repeated JS/WASM allocator calls.
  // Large snapshots remain temporary so a single spike does not pin memory.
  private scratch(bytes: number): number {
    if (bytes > 1024 * 1024) return this.malloc(bytes);
    if (bytes > this.scratchBytes) {
      const nextBytes = Math.max(64, Math.min(1024 * 1024, 2 ** Math.ceil(Math.log2(bytes))));
      const nextPointer = this.malloc(nextBytes);
      if (this.scratchPointer) this.free(this.scratchPointer);
      this.scratchPointer = nextPointer;
      this.scratchBytes = nextBytes;
    }
    return this.scratchPointer;
  }

  private releaseScratch(pointer: number): void {
    if (pointer !== this.scratchPointer) this.free(pointer);
  }

  private assertResult(capability: string, result: number): void {
    if (result !== 1) {
      const code = typeof this.module._pxwGetLastError === "function"
        ? this.module._pxwGetLastError() as number
        : undefined;
      throw new CapabilityError(capability, `PhysX C ABI operation failed${code === undefined ? "" : ` (error ${code})`}`);
    }
  }

  private writeVec3(pointer: number, value: Vec3, capability: string): void {
    if (!value.every(Number.isFinite)) throw new CapabilityError(capability, "vector components must be finite");
    const heap = this.heapF32();
    heap[pointer / 4] = value[0];
    heap[pointer / 4 + 1] = value[1];
    heap[pointer / 4 + 2] = value[2];
  }

  private writeQuat(pointer: number, value: Quat, capability: string): void {
    if (!value.every(Number.isFinite)) throw new CapabilityError(capability, "quaternion components must be finite");
    const norm = Math.hypot(...value);
    if (!(norm > 1e-12)) throw new CapabilityError(capability, "quaternion must have non-zero length");
    const heap = this.heapF32();
    for (let i = 0; i < 4; i += 1) heap[pointer / 4 + i] = value[i] / norm;
  }

  private heapF32(): Float32Array {
    if (!this.module.HEAPF32) throw new CapabilityError("wasm.heap", "HEAPF32 view is unavailable");
    return this.module.HEAPF32;
  }

  private heapU32(): Uint32Array {
    if (!this.module.HEAPU32) throw new CapabilityError("wasm.heap", "HEAPU32 view is unavailable");
    return this.module.HEAPU32;
  }

  private heapU8(): Uint8Array {
    if (!this.module.HEAPU8) throw new CapabilityError("wasm.heap", "HEAPU8 view is unavailable");
    return this.module.HEAPU8;
  }

  async step(dt = 1 / 60): Promise<void> {
    this.assertAlive();
    this.stepWorld(this.world, dt);
  }

  async addBox(desc: BodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    const position = desc.position ?? [0, 0, 0];
    const half = desc.halfExtents ?? [0.5, 0.5, 0.5];
    const body = this.createBox(
      this.world, MODE[desc.mode ?? "dynamic"],
      position[0], position[1], position[2],
      half[0], half[1], half[2], desc.mass ?? 1,
    );
    if (!body) throw new CapabilityError("wasm.addBox", "pxwCreateBox returned a null body handle");
    return this.handles.create(body, "box");
  }

  async addSphere(desc: BodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    const position = desc.position ?? [0, 0, 0];
    const body = this.createSphere(
      this.world, MODE[desc.mode ?? "dynamic"],
      position[0], position[1], position[2], desc.radius ?? 1, desc.mass ?? 1,
    );
    if (!body) throw new CapabilityError("wasm.addSphere", "pxwCreateSphere returned a null body handle");
    return this.handles.create(body, "sphere");
  }

  async addCapsule(desc: BodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    const position = desc.position ?? [0, 0, 0];
    const body = this.createCapsule(
      this.world, MODE[desc.mode ?? "dynamic"],
      position[0], position[1], position[2],
      desc.radius ?? 0.5, desc.halfHeight ?? 1, desc.mass ?? 1,
    );
    if (!body) throw new CapabilityError("wasm.addCapsule", "pxwCreateCapsule returned a null body handle");
    return this.handles.create(body, "capsule");
  }

  async addCompound(desc: CompoundBodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    if (!desc.shapes || typeof desc.shapes.length !== "number" || desc.shapes.length < 1 || desc.shapes.length > 256) {
      throw new CapabilityError("wasm.addCompound", "shapes must contain 1..256 primitive descriptors");
    }
    const finiteTuple = (v: readonly number[], n: number): boolean => v.length === n && v.every(Number.isFinite);
    const basePosition = desc.position ?? [0, 0, 0];
    const baseRotation = desc.rotation ?? [0, 0, 0, 1];
    const baseRotationNorm2 = baseRotation.reduce((sum, value) => sum + value * value, 0);
    const mode = desc.mode ?? "dynamic";
    if (!finiteTuple(basePosition, 3) || !finiteTuple(baseRotation, 4) ||
        !Number.isFinite(baseRotationNorm2) || baseRotationNorm2 <= 1e-12 ||
        !Object.prototype.hasOwnProperty.call(MODE, mode)) {
      throw new CapabilityError("wasm.addCompound", "body pose must be finite with a nonzero quaternion, and mode must be static, dynamic or kinematic");
    }
    const shapeList = desc.shapes as readonly CompoundShapeDesc[];
    for (const shape of shapeList) {
      if (!shape || typeof shape !== "object") throw new CapabilityError("wasm.addCompound", "every shape must be an object descriptor");
      const position = shape.position ?? [0, 0, 0];
      const rotation = shape.rotation ?? [0, 0, 0, 1];
      const rotationNorm2 = rotation.reduce((sum, value) => sum + value * value, 0);
      if (!finiteTuple(position, 3) || !finiteTuple(rotation, 4) ||
          !Number.isFinite(rotationNorm2) || rotationNorm2 <= 1e-12) {
        throw new CapabilityError("wasm.addCompound", "local poses must contain finite xyz and nonzero xyzw values");
      }
      if (shape.type === "box") {
        if (!finiteTuple(shape.halfExtents, 3) || shape.halfExtents.some((x) => !(x > 0))) throw new CapabilityError("wasm.addCompound", "box half-extents must be finite and positive");
      } else if (shape.type === "sphere") {
        if (!(shape.radius > 0) || !Number.isFinite(shape.radius)) throw new CapabilityError("wasm.addCompound", "sphere radius must be finite and positive");
      } else if (shape.type === "capsule") {
        if (!(shape.radius > 0) || !(shape.halfHeight >= 0) || !Number.isFinite(shape.radius) || !Number.isFinite(shape.halfHeight)) throw new CapabilityError("wasm.addCompound", "capsule radius must be positive and half-height nonnegative");
      } else throw new CapabilityError("wasm.addCompound", "shape type must be box, sphere or capsule");
    }
    const density = desc.density ?? 1;
    if (!(density > 0) || !Number.isFinite(density)) throw new CapabilityError("wasm.addCompound", "density must be finite and positive");
    const pointer = this.scratch(28 + desc.shapes.length * 44);
    try {
      const floats = this.heapF32(); const words = this.heapU32();
      const position = basePosition; const rotation = baseRotation;
      for (let i = 0; i < 3; i += 1) floats[pointer / 4 + i] = position[i];
      for (let i = 0; i < 4; i += 1) floats[pointer / 4 + 3 + i] = rotation[i];
      const shapesPointer = pointer + 28;
      shapeList.forEach((shape, index) => {
        const base = shapesPointer / 4 + index * 11;
        words[base] = shape.type === "box" ? 0 : shape.type === "sphere" ? 1 : 2;
        const dimensions = shape.type === "box" ? shape.halfExtents : shape.type === "sphere" ? [shape.radius, 0, 0] : [shape.radius, shape.halfHeight, 0];
        const localPosition = shape.position ?? [0, 0, 0]; const localRotation = shape.rotation ?? [0, 0, 0, 1];
        for (let i = 0; i < 3; i += 1) { floats[base + 1 + i] = dimensions[i]; floats[base + 4 + i] = localPosition[i]; }
        for (let i = 0; i < 4; i += 1) floats[base + 7 + i] = localRotation[i];
      });
      const raw = this.createCompoundAbi(this.world, MODE[mode], pointer, pointer + 12,
        shapesPointer, shapeList.length, density);
      if (!raw) throw new CapabilityError("wasm.addCompound", "PhysX compound creation failed");
      return this.handles.create(raw, "compound");
    } finally { this.releaseScratch(pointer); }
  }

  async addGroundPlane(desc: Partial<BodyDesc> = {}): Promise<BodyHandle> {
    this.assertAlive();
    const position = desc.position ?? [0, 0, 0];
    const body = this.createPlane(this.world, position[0], position[1], position[2], 0, 1, 0);
    if (!body) throw new CapabilityError("wasm.addGroundPlane", "pxwCreatePlane returned a null body handle");
    return this.handles.create(body, "plane");
  }

  /** Cook a real, STATIC, double-sided PhysX triangle mesh through the
   *  upstream `pxwCreateTriangleMesh` C ABI. The returned handle is a real
   *  collision actor already added to the scene, so it is hit by `raycast()`
   *  and participates in simulation. Dynamic triangle meshes are NOT exposed
   *  by the backend (see bindings/c/pxw_api.cpp). */
  async addTriangleMesh(desc: TriangleMeshDesc): Promise<BodyHandle> {
    this.assertAlive();
    const vertices = desc.vertices;
    const indices = desc.indices;
    if (vertices.length % 3 !== 0 || indices.length % 3 !== 0) {
      throw new CapabilityError("wasm.addTriangleMesh", "vertices must contain xyz triples and indices complete triangles");
    }
    const vertexCount = Math.floor(vertices.length / 3);
    const triangleCount = Math.floor(indices.length / 3);

    // Mirror the C ABI guards so we fail closed before allocating heap space.
    if (vertexCount < 3 || vertexCount > 100000 || triangleCount < 1 || triangleCount > 100000) {
      throw new CapabilityError("wasm.addTriangleMesh", "vertex/triangle count outside supported 3..100000 range");
    }
    for (let i = 0; i < vertexCount * 3; i += 1) {
      if (!Number.isFinite(vertices[i])) {
        throw new CapabilityError("wasm.addTriangleMesh", "vertex coordinates must be finite");
      }
    }
    for (let i = 0; i < triangleCount * 3; i += 1) {
      const index = indices[i];
      if (!Number.isInteger(index) || index < 0 || index >= vertexCount) {
        throw new CapabilityError("wasm.addTriangleMesh", "triangle index out of range");
      }
    }

    const vertexBytes = vertices.length * 4;
    const pointer = this.scratch(vertexBytes + indices.length * 4);
    const indexPointer = pointer + vertexBytes;
    try {
      const floats = this.heapF32();
      const words = this.heapU32();
      for (let i = 0; i < vertices.length; i += 1) floats[pointer / 4 + i] = vertices[i];
      for (let i = 0; i < indices.length; i += 1) words[indexPointer / 4 + i] = indices[i] >>> 0;
      const body = this.createTriangleMesh(this.world, pointer, vertexCount, indexPointer, triangleCount);
      if (!body) throw new CapabilityError("wasm.addTriangleMesh", "pxwCreateTriangleMesh returned a null body handle");
      return this.handles.create(body, "triangle-mesh");
    } finally {
      this.releaseScratch(pointer);
    }
  }

  /** Cook a convex hull with PhysX and create a static or dynamic mesh body. */
  async addConvexMesh(desc: ConvexMeshDesc): Promise<BodyHandle> {
    this.assertAlive();
    const vertices = desc.vertices;
    const vertexCount = Math.floor(vertices.length / 3);
    if (vertexCount < 4 || vertexCount > 100000 || vertices.length !== vertexCount * 3) {
      throw new CapabilityError("wasm.addConvexMesh", "vertex count must be 4..100000 xyz points");
    }
    for (let i = 0; i < vertices.length; i += 1) {
      if (!Number.isFinite(vertices[i])) throw new CapabilityError("wasm.addConvexMesh", "vertex coordinates must be finite");
    }
    const density = desc.density ?? 1;
    if (desc.mode === "dynamic" && (!(density > 0) || !Number.isFinite(density))) {
      throw new CapabilityError("wasm.addConvexMesh", "dynamic convex density must be finite and positive");
    }
    const pointer = this.scratch(vertices.length * 4);
    try {
      const heap = this.heapF32();
      for (let i = 0; i < vertices.length; i += 1) heap[pointer / 4 + i] = vertices[i];
      const body = desc.mode === "dynamic"
        ? this.createDynamicConvexMesh(this.world, pointer, vertexCount, density)
        : this.createConvexMesh(this.world, pointer, vertexCount);
      if (!body) throw new CapabilityError("wasm.addConvexMesh", "PhysX convex cooking failed");
      try {
        if (desc.position && (desc.position[0] !== 0 || desc.position[1] !== 0 || desc.position[2] !== 0)) {
          const pose = this.scratch(28);
          try {
            this.writeVec3(pose, desc.position, "wasm.addConvexMesh");
            this.writeQuat(pose + 12, [0, 0, 0, 1], "wasm.addConvexMesh");
            this.assertResult("wasm.addConvexMesh.position", this.setBodyTransform(this.world, body, pose, pose + 12, 1));
          } finally { this.releaseScratch(pose); }
        }
        return this.handles.create(body, "convex-mesh");
      } catch (error) {
        this.destroyBody(this.world, body);
        throw error;
      }
    } finally { this.releaseScratch(pointer); }
  }

  async createMaterial(desc: PhysicsMaterialDesc): Promise<MaterialHandle> {
    this.assertAlive();
    const { staticFriction, dynamicFriction, restitution } = desc;
    if (![staticFriction, dynamicFriction, restitution].every(Number.isFinite) ||
        staticFriction < 0 || dynamicFriction < 0 || restitution < 0 || restitution > 1) {
      throw new CapabilityError("wasm.createMaterial", "friction must be finite and nonnegative; restitution must be in [0, 1]");
    }
    const value = this.createMaterialAbi(this.world, staticFriction, dynamicFriction, restitution);
    if (!value) throw new CapabilityError("wasm.createMaterial", "pxwCreateMaterial failed");
    return this.materialHandles.create(value, "material") as MaterialHandle;
  }

  async destroyMaterial(material: MaterialHandle): Promise<void> {
    this.assertAlive();
    const value = this.materialHandles.get(material);
    this.assertResult("wasm.destroyMaterial", this.destroyMaterialAbi(this.world, value));
    this.materialHandles.remove(material);
  }

  async setMaterial(body: BodyHandle, material: MaterialHandle): Promise<void> {
    this.assertAlive();
    this.assertResult("wasm.setMaterial", this.setBodyMaterialAbi(this.world, this.handles.get(body), this.materialHandles.get(material)));
  }

  async setCollisionFilter(body: BodyHandle, group: number, mask: number): Promise<void> {
    this.assertAlive();
    if (!Number.isInteger(group) || group < 0 || group >= 32 || !Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) {
      throw new CapabilityError("wasm.setCollisionFilter", "group must be in [0, 31] and mask must be uint32");
    }
    this.assertResult("wasm.setCollisionFilter", this.setBodyFilterAbi(this.world, this.handles.get(body), group, mask));
  }

  async overlapSphere(center: Vec3, radius: number): Promise<OverlapResult> {
    this.assertAlive();
    if (!(radius > 0) || !Number.isFinite(radius)) throw new CapabilityError("wasm.overlapSphere", "radius must be finite and positive");
    const pointer = this.scratch(36);
    try {
      this.writeVec3(pointer + 36, center, "wasm.overlapSphere");
      this.assertResult("wasm.overlapSphere", this.overlapSphereAbi(this.world, radius, pointer + 36, pointer));
      const words = this.heapU32();
      const hit = words[pointer / 4] !== 0;
      const rawBody = words[pointer / 4 + 1];
      return Object.freeze({ hit, body: hit && rawBody ? this.cValueToHandle().get(rawBody) ?? null : null });
    } finally { this.releaseScratch(pointer); }
  }

  private createJoint(operation: NativeFn, first: BodyHandle, second: BodyHandle, kind: string): JointHandle {
    const raw = operation(this.world, this.handles.get(first), this.handles.get(second));
    if (!raw) throw new CapabilityError(`wasm.${kind}`, `PhysX ${kind} creation failed`);
    return this.jointHandles.create(raw, "joint") as JointHandle;
  }

  async createFixedJoint(first: BodyHandle, second: BodyHandle): Promise<JointHandle> {
    this.assertAlive(); return this.createJoint(this.createFixedJointAbi, first, second, "createFixedJoint");
  }

  async createRevoluteJoint(first: BodyHandle, second: BodyHandle): Promise<JointHandle> {
    this.assertAlive(); return this.createJoint(this.createRevoluteJointAbi, first, second, "createRevoluteJoint");
  }

  async setJointLocalPose(joint: JointHandle, actorIndex: 0 | 1, pose: JointPose): Promise<void> {
    this.assertAlive();
    if ((actorIndex !== 0 && actorIndex !== 1) || !finiteTuple(pose?.position, 3) || !finiteTuple(pose?.rotation, 4) ||
        pose.rotation.reduce((sum, value) => sum + value * value, 0) <= 1e-12) {
      throw new CapabilityError("wasm.setJointLocalPose", "actor index must be 0 or 1 and pose must contain finite xyz/xyzw with a nonzero quaternion");
    }
    const pointer = this.scratch(28);
    try {
      this.writeVec3(pointer, pose.position, "wasm.setJointLocalPose");
      this.writeQuat(pointer + 12, pose.rotation, "wasm.setJointLocalPose");
      this.assertResult("wasm.setJointLocalPose", this.setJointLocalPoseAbi(
        this.world, this.jointHandles.get(joint), actorIndex, pointer, pointer + 12));
    } finally { this.releaseScratch(pointer); }
  }

  async getJointLocalPose(joint: JointHandle, actorIndex: 0 | 1): Promise<JointPose> {
    this.assertAlive();
    if (actorIndex !== 0 && actorIndex !== 1) throw new CapabilityError("wasm.getJointLocalPose", "actor index must be 0 or 1");
    const pointer = this.scratch(28);
    try {
      this.assertResult("wasm.getJointLocalPose", this.getJointLocalPoseAbi(
        this.world, this.jointHandles.get(joint), actorIndex, pointer, pointer + 12));
      const floats = this.heapF32(); const base = pointer / 4;
      return Object.freeze({
        position: Object.freeze([floats[base] ?? 0, floats[base + 1] ?? 0, floats[base + 2] ?? 0]) as unknown as Vec3,
        rotation: Object.freeze([floats[base + 3] ?? 0, floats[base + 4] ?? 0, floats[base + 5] ?? 0, floats[base + 6] ?? 1]) as unknown as Quat,
      });
    } finally { this.releaseScratch(pointer); }
  }

  async configureRevoluteJoint(joint: JointHandle, config: RevoluteJointConfig): Promise<void> {
    this.assertAlive();
    if (!config || !Number.isFinite(config.lowerAngle) || !Number.isFinite(config.upperAngle) || config.lowerAngle > config.upperAngle ||
        !Number.isFinite(config.driveVelocity) || !Number.isFinite(config.driveForceLimit) || config.driveForceLimit < 0 ||
        !Number.isFinite(config.driveGearRatio) || config.driveGearRatio < 0 ||
        typeof config.limitEnabled !== "boolean" || typeof config.driveEnabled !== "boolean") {
      throw new CapabilityError("wasm.configureRevoluteJoint", "invalid angular limit or drive configuration");
    }
    this.assertResult("wasm.configureRevoluteJoint", this.configureRevoluteJointAbi(
      this.world, this.jointHandles.get(joint), config.lowerAngle, config.upperAngle, config.limitEnabled ? 1 : 0,
      config.driveVelocity, config.driveForceLimit, config.driveGearRatio, config.driveEnabled ? 1 : 0));
  }

  async getRevoluteJointState(joint: JointHandle): Promise<RevoluteJointState> {
    this.assertAlive();
    const pointer = this.scratch(8);
    try {
      this.assertResult("wasm.getRevoluteJointState", this.getRevoluteJointStateAbi(this.world, this.jointHandles.get(joint), pointer));
      const floats = this.heapF32(); const base = pointer / 4;
      return Object.freeze({ angle: floats[base] ?? 0, velocity: floats[base + 1] ?? 0 });
    } finally { this.releaseScratch(pointer); }
  }

  async destroyJoint(joint: JointHandle): Promise<void> {
    this.assertAlive();
    this.assertResult("wasm.destroyJoint", this.destroyJointAbi(this.world, this.jointHandles.get(joint)));
    this.jointHandles.remove(joint);
  }

  async removeBody(handle: BodyHandle): Promise<void> {
    this.assertAlive();
    const body = this.handles.get(handle);
    if (this.destroyBody(this.world, body) !== 1) {
      throw new CapabilityError("wasm.removeBody", "pxwDestroyBody failed; body handle remains live");
    }
    this.handles.remove(handle);
  }

  async setVelocity(handle: BodyHandle, velocity: Vec3): Promise<void> {
    this.assertAlive();
    const body = this.handles.get(handle);
    const pointer = this.scratch(12);
    try {
      const floats = this.heapF32();
      floats[pointer / 4 + 0] = velocity[0];
      floats[pointer / 4 + 1] = velocity[1];
      floats[pointer / 4 + 2] = velocity[2];
      this.setBodyLinearVelocity(this.world, body, pointer, 1);
    } finally {
      this.releaseScratch(pointer);
    }
  }

  async setTransform(handle: BodyHandle, position: Vec3, rotation: Quat = [0, 0, 0, 1]): Promise<void> {
    this.assertAlive();
    const body = this.handles.get(handle);
    const pointer = this.scratch(28);
    try {
      this.writeVec3(pointer, position, "wasm.setTransform");
      this.writeQuat(pointer + 12, rotation, "wasm.setTransform");
      this.assertResult("wasm.setTransform", this.setBodyTransform(this.world, body, pointer, pointer + 12, 1));
    } finally { this.releaseScratch(pointer); }
  }

  async getTransform(handle: BodyHandle): Promise<{ position: Vec3; rotation: Quat }> {
    this.assertAlive();
    const body = this.handles.get(handle);
    const pointer = this.scratch(28);
    try {
      this.assertResult("wasm.getTransform", this.getBodyTransform(this.world, body, pointer, pointer + 12));
      const heap = this.heapF32();
      return {
        position: [heap[pointer / 4], heap[pointer / 4 + 1], heap[pointer / 4 + 2]],
        rotation: [heap[pointer / 4 + 3], heap[pointer / 4 + 4], heap[pointer / 4 + 5], heap[pointer / 4 + 6]],
      };
    } finally { this.releaseScratch(pointer); }
  }

  async setMass(handle: BodyHandle, mass: number): Promise<void> {
    this.assertAlive();
    if (!(mass > 0) || !Number.isFinite(mass)) throw new CapabilityError("wasm.setMass", "mass must be finite and positive");
    this.assertResult("wasm.setMass", this.setBodyMass(this.world, this.handles.get(handle), mass));
  }

  async getMass(handle: BodyHandle): Promise<number> {
    this.assertAlive();
    const pointer = this.scratch(4);
    try {
      this.assertResult("wasm.getMass", this.getBodyMass(this.world, this.handles.get(handle), pointer));
      return this.heapF32()[pointer / 4];
    } finally { this.releaseScratch(pointer); }
  }

  async setDamping(handle: BodyHandle, linear: number, angular: number): Promise<void> {
    this.assertAlive();
    this.assertResult("wasm.setDamping", this.setBodyDamping(this.world, this.handles.get(handle), linear, angular));
  }

  async setGravityScale(handle: BodyHandle, scale: number): Promise<void> {
    this.assertAlive();
    this.assertResult("wasm.setGravityScale", this.setBodyGravityScale(this.world, this.handles.get(handle), scale));
  }

  async getGravityScale(handle: BodyHandle): Promise<number> {
    this.assertAlive();
    const pointer = this.scratch(4);
    try {
      this.assertResult("wasm.getGravityScale", this.getBodyGravityScale(this.world, this.handles.get(handle), pointer));
      return this.heapF32()[pointer / 4];
    } finally { this.releaseScratch(pointer); }
  }

  async setMaxVelocity(handle: BodyHandle, linear: number, angular: number): Promise<void> {
    this.assertAlive();
    this.assertResult("wasm.setMaxVelocity", this.setBodyMaxVelocity(this.world, this.handles.get(handle), linear, angular));
  }

  private async applyBodyVector(handle: BodyHandle, value: Vec3, operation: NativeFn, name: string): Promise<void> {
    this.assertAlive();
    const pointer = this.scratch(12);
    try {
      this.writeVec3(pointer, value, name);
      this.assertResult(name, operation(this.world, this.handles.get(handle), pointer, 1));
    } finally { this.releaseScratch(pointer); }
  }

  async addForce(handle: BodyHandle, force: Vec3): Promise<void> { return this.applyBodyVector(handle, force, this.addBodyForce, "wasm.addForce"); }
  async addImpulse(handle: BodyHandle, impulse: Vec3): Promise<void> { return this.applyBodyVector(handle, impulse, this.addBodyImpulse, "wasm.addImpulse"); }
  async addTorque(handle: BodyHandle, torque: Vec3): Promise<void> { return this.applyBodyVector(handle, torque, this.addBodyTorque, "wasm.addTorque"); }
  async setAngularVelocity(handle: BodyHandle, angular: Vec3): Promise<void> { return this.applyBodyVector(handle, angular, this.setBodyAngularVelocity, "wasm.setAngularVelocity"); }

  async getVelocity(handle: BodyHandle): Promise<{ linear: Vec3; angular: Vec3 }> {
    this.assertAlive();
    const pointer = this.scratch(24);
    try {
      this.assertResult("wasm.getVelocity", this.getBodyVelocity(this.world, this.handles.get(handle), pointer, pointer + 12));
      const heap = this.heapF32();
      return {
        linear: [heap[pointer / 4], heap[pointer / 4 + 1], heap[pointer / 4 + 2]],
        angular: [heap[pointer / 4 + 3], heap[pointer / 4 + 4], heap[pointer / 4 + 5]],
      };
    } finally { this.releaseScratch(pointer); }
  }

  async setKinematicTarget(handle: BodyHandle, position: Vec3, rotation: Quat = [0, 0, 0, 1]): Promise<void> {
    this.assertAlive();
    const pointer = this.scratch(28);
    try {
      this.writeVec3(pointer, position, "wasm.setKinematicTarget");
      this.writeQuat(pointer + 12, rotation, "wasm.setKinematicTarget");
      this.assertResult("wasm.setKinematicTarget", this.setKinematicTargetAbi(this.world, this.handles.get(handle), pointer, pointer + 12));
    } finally { this.releaseScratch(pointer); }
  }

  async sleep(handle: BodyHandle): Promise<void> { this.assertAlive(); this.assertResult("wasm.sleep", this.sleepBody(this.world, this.handles.get(handle))); }
  async wake(handle: BodyHandle): Promise<void> { this.assertAlive(); this.assertResult("wasm.wake", this.wakeBody(this.world, this.handles.get(handle))); }

  async isSleeping(handle: BodyHandle): Promise<boolean> {
    this.assertAlive();
    const pointer = this.scratch(4);
    try {
      this.assertResult("wasm.isSleeping", this.isBodySleeping(this.world, this.handles.get(handle), pointer));
      return this.heapU32()[pointer / 4] !== 0;
    } finally { this.releaseScratch(pointer); }
  }

  async setCCD(handle: BodyHandle, enabled: boolean): Promise<void> {
    this.assertAlive(); this.assertResult("wasm.setCCD", this.setBodyCCD(this.world, this.handles.get(handle), enabled ? 1 : 0));
  }

  async getCCD(handle: BodyHandle): Promise<boolean> {
    this.assertAlive();
    const result = this.getBodyCCD(this.world, this.handles.get(handle));
    if (result < 0) throw new CapabilityError("wasm.getCCD", "PhysX C ABI could not read CCD state");
    return result !== 0;
  }

  async getSceneCCD(): Promise<boolean> {
    this.assertAlive();
    const result = this.getSceneCCDAbi(this.world);
    if (result < 0) throw new CapabilityError("wasm.getSceneCCD", "PhysX C ABI could not read scene CCD state");
    return result !== 0;
  }

  async setTrigger(handle: BodyHandle, enabled: boolean): Promise<void> {
    this.assertAlive(); this.assertResult("wasm.setTrigger", this.setBodyTrigger(this.world, this.handles.get(handle), enabled ? 1 : 0));
  }

  /** Map a raw C ABI `pxw_body_t` value to its public JS handle.
   *
   * The C ABI encodes `(generation << 16) | (index + 1)`, while JS handles
   * use monotonic ids starting at 1. The `HandleTable` stores the raw C
   * value as its entry value, so we key a snapshot map by that value and
   * return the public `id`/`generation`/`kind`. This keeps the ids emitted
   * by `getBodies()`/`raycast()` reusable with `setVelocity`/`removeBody`,
   * as the public docs promise.
   */
  private cValueToHandle(): Map<number, BodyHandle> {
    if (this.handleLookupRevision === this.handles.revision) return this.handleLookup;
    const byCValue = new Map<number, BodyHandle>();
    for (const entry of this.handles.snapshot()) {
      byCValue.set(entry.value, Object.freeze({ id: entry.id, generation: entry.generation, kind: entry.kind }));
    }
    this.handleLookup = byCValue;
    this.handleLookupRevision = this.handles.revision;
    return this.handleLookup;
  }

  async getBodies(): Promise<BodyState[]> {
    this.assertAlive();
    const capacity = this.handles.size;
    if (capacity === 0) return [];
    const pointer = this.scratch(capacity * BODY_STRIDE_FLOATS * 4);
    try {
      const count = this.getBodyStates(this.world, pointer, capacity);
      const floats = this.heapF32();
      const words = this.heapU32();
      const handleByCValue = this.cValueToHandle();
      const out: BodyState[] = [];
      for (let index = 0; index < count; index += 1) {
        const base = pointer / 4 + index * BODY_STRIDE_FLOATS;
        const cValue = words[base] ?? 0;
        const handle = handleByCValue.get(cValue);
        const id = handle?.id ?? cValue;
        out.push({
          id,
          generation: handle?.generation ?? 0,
          kind: handle?.kind ?? "body",
          position: [floats[base + 1] ?? 0, floats[base + 2] ?? 0, floats[base + 3] ?? 0],
          rotation: [floats[base + 4] ?? 0, floats[base + 5] ?? 0, floats[base + 6] ?? 0, floats[base + 7] ?? 1],
          linearVelocity: [floats[base + 8] ?? 0, floats[base + 9] ?? 0, floats[base + 10] ?? 0],
          angularVelocity: [floats[base + 11] ?? 0, floats[base + 12] ?? 0, floats[base + 13] ?? 0],
        });
      }
      return out;
    } finally {
      this.releaseScratch(pointer);
    }
  }

  private readQueryHit(pointer: number): QueryHit {
    const floats = this.heapF32();
    const words = this.heapU32();
    const base = pointer / 4;
    const cValue = words[base + 1] ?? 0;
    const handle = this.cValueToHandle().get(cValue);
    return {
      hit: (words[base] ?? 0) !== 0,
      body: handle?.id ?? cValue,
      position: [floats[base + 2] ?? 0, floats[base + 3] ?? 0, floats[base + 4] ?? 0],
      normal: [floats[base + 5] ?? 0, floats[base + 6] ?? 0, floats[base + 7] ?? 0],
      distance: floats[base + 8] ?? 0,
    };
  }

  async raycast(from: Vec3, to: Vec3): Promise<QueryHit | null> {
    this.assertAlive();
    const delta: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const lengthSq = delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2];
    if (!(lengthSq > 1e-12)) return null;
    const distance = Math.sqrt(lengthSq);
    const originPtr = this.scratch(12 + 12 + HIT_WORDS * 4);
    const directionPtr = originPtr + 12;
    const hitPtr = directionPtr + 12;
    try {
      const floats = this.heapF32();
      floats[originPtr / 4 + 0] = from[0];
      floats[originPtr / 4 + 1] = from[1];
      floats[originPtr / 4 + 2] = from[2];
      floats[directionPtr / 4 + 0] = delta[0] / distance;
      floats[directionPtr / 4 + 1] = delta[1] / distance;
      floats[directionPtr / 4 + 2] = delta[2] / distance;
      const didHit = this.raycastWorld(this.world, originPtr, directionPtr, distance, hitPtr);
      if (!didHit) return null;
      return this.readQueryHit(hitPtr);
    } finally {
      this.releaseScratch(originPtr);
    }
  }

  async raycastBatch(origins: readonly Vec3[], directions: readonly Vec3[], maxDistance: number): Promise<readonly QueryHit[]> {
    this.assertAlive();
    if (!Array.isArray(origins) || !Array.isArray(directions) || origins.length !== directions.length ||
        !Number.isFinite(maxDistance) || maxDistance <= 0) {
      throw new CapabilityError("wasm.raycastBatch", "origin and direction arrays must have the same length and maxDistance must be finite and positive");
    }
    const count = origins.length;
    if (count === 0) return Object.freeze([]);
    const vectorsBytes = count * 12;
    const hitBytes = count * HIT_WORDS * 4;
    const pointer = this.scratch(vectorsBytes * 2 + hitBytes);
    const originsPtr = pointer;
    const directionsPtr = pointer + vectorsBytes;
    const hitsPtr = directionsPtr + vectorsBytes;
    try {
      for (let index = 0; index < count; index += 1) {
        const origin = origins[index]; const direction = directions[index];
        if (!origin || !direction || !origin.every(Number.isFinite) || !direction.every(Number.isFinite) ||
            direction[0] * direction[0] + direction[1] * direction[1] + direction[2] * direction[2] <= 1e-12) {
          throw new CapabilityError("wasm.raycastBatch", `ray ${index} must contain finite xyz values and a nonzero direction`);
        }
        this.writeVec3(originsPtr + index * 12, origin, "wasm.raycastBatch");
        this.writeVec3(directionsPtr + index * 12, direction, "wasm.raycastBatch");
      }
      this.assertResult("wasm.raycastBatch", this.raycastBatchAbi(this.world, originsPtr, directionsPtr, maxDistance, count, hitsPtr));
      const result = Array.from({ length: count }, (_, index) => this.readQueryHit(hitsPtr + index * HIT_WORDS * 4));
      return Object.freeze(result);
    } finally { this.releaseScratch(pointer); }
  }

  async sweepSphere(origin: Vec3, direction: Vec3, maxDistance: number, radius: number): Promise<QueryHit | null> {
    this.assertAlive();
    if (!finiteTuple(origin, 3) || !finiteTuple(direction, 3) ||
        direction.reduce((sum, value) => sum + value * value, 0) <= 1e-12 ||
        !Number.isFinite(maxDistance) || maxDistance <= 0 || !Number.isFinite(radius) || radius <= 0) {
      throw new CapabilityError("wasm.sweepSphere", "origin/direction must be finite with a nonzero direction; distance and radius must be finite and positive");
    }
    const pointer = this.scratch(24 + HIT_WORDS * 4);
    const directionPtr = pointer + 12;
    const hitPtr = directionPtr + 12;
    try {
      this.writeVec3(pointer, origin, "wasm.sweepSphere");
      this.writeVec3(directionPtr, direction, "wasm.sweepSphere");
      this.assertResult("wasm.sweepSphere", this.sweepSphereAbi(this.world, radius, pointer, directionPtr, maxDistance, hitPtr));
      return this.readQueryHit(hitPtr);
    } finally { this.releaseScratch(pointer); }
  }

  private snapshotBytes(): Uint8Array {
    const size = this.serializedWorldSize(this.world);
    if (size <= 0) throw new CapabilityError("wasm.serialize", "pxwGetSerializedWorldSize returned no bytes");
    const pointer = this.scratch(size);
    try {
      const written = this.serializeWorld(this.world, pointer, size);
      if (written <= 0) throw new CapabilityError("wasm.serialize", "pxwSerializeWorld failed");
      return this.heapU8().slice(pointer, pointer + written);
    } finally {
      this.releaseScratch(pointer);
    }
  }

  async createCheckpoint(): Promise<CheckpointHandle> {
    this.assertAlive();
    return this.checkpoints.create(this.snapshotBytes());
  }

  async restoreCheckpoint(checkpoint: CheckpointHandle): Promise<void> {
    this.assertAlive();
    const bytes = this.checkpoints.get(checkpoint) as Uint8Array;
    const pointer = this.scratch(bytes.byteLength);
    try {
      this.heapU8().set(bytes, pointer);
      const result = this.deserializeWorld(this.world, pointer, bytes.byteLength);
      if (result !== bytes.byteLength / (BODY_STRIDE_FLOATS * 4)) {
        throw new CapabilityError("wasm.restore", "pxwDeserializeWorld rejected the checkpoint; earlier body states may have been applied");
      }
    } finally {
      this.releaseScratch(pointer);
    }
  }

  async serialize(): Promise<Uint8Array> {
    this.assertAlive();
    return this.snapshotBytes();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.checkpoints.clear();
    this.handles.clear();
    this.materialHandles.clear();
    this.jointHandles.clear();
    this.handleLookup.clear();
    try {
      this.destroyWorld(this.world);
    } finally {
      if (this.scratchPointer) this.free(this.scratchPointer);
      this.scratchPointer = 0;
      this.scratchBytes = 0;
    }
  }
}
