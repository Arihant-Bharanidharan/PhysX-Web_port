/**
 * M28 — User-Defined WGSL Physics Kernels, versioned ABI declarations.
 *
 * Generated companion to `m28_kernel_engine.js` (M28_ABI_VERSION = 1).
 * The runtime publishes the same information via `M28_ABI` and
 * `m28GenerateWgslPrelude()`. Offsets below are f32/u32 WORD indices inside
 * the public WGSL structs — they are the kernel contract. Private backend byte
 * offsets are deliberately NOT part of this ABI.
 *
 * Trust model: CAPABILITY_BASED_NOT_SECURE_SANDBOX. WGSL consumes GPU time and
 * memory within configured limits and may read granted physics views. It has
 * no pointers into private backend buffers, cannot write authoritative views,
 * and has no termination guarantee.
 */

export type M28Phase = "before-forces" | "force-contributions" | "post-solve" | "post-step";
export type M28ResourceName =
  | "rigid-bodies" | "rigid-forces" | "rigid-torques"
  | "particles" | "particle-forces"
  | "deformable-vertices" | "deformable-forces"
  | "contacts" | "user-params" | "user-state";
export type M28Access = "read" | "write" | "read-write";

/** Versioned public layout of the authoritative physics views. */
export interface M28StructLayout {
  readonly strideWords: number;
  readonly fields: Readonly<Record<string, number>>;
}

/** Rigid body — 22 words / 88 bytes. Material is a field view, not a binding. */
export interface M28RigidBody {
  posX: number; posY: number; posZ: number;
  rotX: number; rotY: number; rotZ: number; rotW: number;
  linVelX: number; linVelY: number; linVelZ: number;
  angVelX: number; angVelY: number; angVelZ: number;
  invMass: number; invInertiaXX: number; invInertiaYY: number; invInertiaZZ: number;
  staticFriction: number; dynamicFriction: number; restitution: number;
  flags: number; pad: number;
}
/** X/PBD particle — 12 words / 48 bytes. */
export interface M28Particle {
  posX: number; posY: number; posZ: number; posPad: number;
  prevPosX: number; prevPosY: number; prevPosZ: number; prevPad: number;
  velX: number; velY: number; velZ: number; velPad: number;
}
/** M22 FEM/deformable vertex — 9 words / 36 bytes. */
export interface M28Vertex {
  posX: number; posY: number; posZ: number;
  velX: number; velY: number; velZ: number;
  invMass: number; flags: number; pad: number;
}
/** Read-only contact view — 10 words / 40 bytes. */
export interface M28Contact {
  posX: number; posY: number; posZ: number;
  normalX: number; normalY: number; normalZ: number;
  separation: number; targetSeparation: number;
  flags: number; reserved: number;
}
/** Binding 0, engine-owned uniform — 8 words / 32 bytes. */
export interface M28Global {
  dt: number; time: number; frame: number; phaseFlags: number;
  count: number; capacity: number; mode: number; reserved: number;
}
/** Material view: fields of M28RigidBody, exposed for tooling/documentation. */
export interface M28Material {
  staticFriction: number; dynamicFriction: number; restitution: number;
}

export interface M28ResourceRequest {
  readonly name: M28ResourceName;
  /** WGSL identifier for the generated binding variable. */
  readonly as?: string;
  /** Required numeric target for deformable-vertices / deformable-forces. */
  readonly target?: number;
}

export interface M28Output {
  /** "rigid.linearForce" | "rigid.angularForce" | "particle.force" | "deformable.force.<id>" */
  readonly channel: string;
  readonly target?: number;
}

export interface M28Manifest {
  readonly id: string;
  readonly version: number;
  readonly source: string;
  readonly entryPoint: string;
  readonly phase?: M28Phase;
  readonly phases?: readonly M28Phase[];
  readonly resources: readonly M28ResourceRequest[];
  readonly outputs: readonly M28Output[];
  readonly dependencies?: readonly string[];
  readonly workgroupSize?: readonly number[] | number;
  /** "capacity", a fixed invocation count, or [x,y,z]. */
  readonly dispatch?: "capacity" | number | readonly [number, number, number];
  readonly paramCount?: number;
  readonly stateBytes?: number;
  readonly paramNames?: readonly string[];
  readonly config?: Readonly<Record<string, unknown>>;
  /** Provenance only — NEVER used to classify determinism. */
  readonly deterministic?: boolean;
  /** "fast-only" disables deterministic mode; default "deterministic-compatible". */
  readonly determinismPolicy?: "fast-only" | "deterministic-compatible";
  readonly description?: string;
}

export interface M28Determinism {
  readonly deterministic: boolean;
  readonly reasons: readonly string[];
  readonly claimed: boolean;
  readonly policy: "fast-only" | "deterministic-compatible";
  readonly basis: "STRUCTURAL_PHASE_READONLY_FIXED_ORDER";
}

export interface M28KernelInfo {
  readonly id: string;
  readonly version: number;
  readonly digest: string;
  readonly phases: readonly M28Phase[];
  readonly enabled: boolean;
  readonly deterministic: boolean;
  readonly determinismBasis: string;
  readonly stateful: boolean;
  readonly outputs: readonly M28Output[];
  readonly dependencies: readonly string[];
  readonly description: string;
}

/** Curated, capability-scoped scene API. No GPUBuffer / bind group / JS object
 *  references are exposed to kernel authors. */
export interface M28SceneApi {
  registerPhysicsKernel(manifest: M28Manifest, options?: { replace?: boolean; enable?: boolean }): Promise<{
    id: string; version: number; digest: string; phases: readonly M28Phase[];
    deterministic: boolean; determinismBasis: string; stateful: boolean;
  }>;
  replacePhysicsKernel(id: string, manifest: M28Manifest): Promise<{ id: string; version: number; digest: string }>;
  enablePhysicsKernel(id: string): { id: string; enabled: boolean };
  disablePhysicsKernel(id: string): { id: string; enabled: boolean };
  configurePhysicsKernel(id: string, config: Record<string, unknown>): { id: string; version: number; config: Record<string, unknown> };
  updatePhysicsKernelParams(id: string, params: readonly number[] | Record<string, number>): { id: string; count: number };
  unregisterPhysicsKernel(id: string): { id: string; removed: boolean };
  listPhysicsKernels(): readonly M28KernelInfo[];
  inspectPhysicsKernel(id: string): Record<string, unknown>;
  getKernelStats(): Record<string, number>;
  getKernelDiagnostics(): Record<string, unknown>;
  getKernelEvents(): readonly Record<string, unknown>[];
  getKernelParams(id: string): Promise<readonly number[]>;
  getKernelState(id: string): Promise<readonly number[]>;
  setKernelState(id: string, values: readonly number[]): Promise<{ id: string; words: number }>;
}

declare const M28_ABI_VERSION: 1;
declare const M28_PHASES: readonly M28Phase[];
declare const M28_ABI: {
  readonly format: string;
  readonly version: typeof M28_ABI_VERSION;
  readonly wordBytes: 4;
  readonly structs: Readonly<Record<"M28RigidBody" | "M28Particle" | "M28Vertex" | "M28Contact" | "M28Global" | "M28Params" | "M28State", M28StructLayout>>;
  readonly resources: Readonly<Record<M28ResourceName, M28Access>>;
  readonly materialView: { readonly source: "M28RigidBody"; readonly fields: readonly string[] };
};
declare function m28GenerateWgslPrelude(resources?: readonly M28ResourceRequest[], options?: Record<string, unknown>): string;

export { M28_ABI_VERSION, M28_PHASES, M28_ABI, m28GenerateWgslPrelude };
