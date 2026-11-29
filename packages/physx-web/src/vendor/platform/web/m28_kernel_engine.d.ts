// Type shim for the vendored M28 WGSL kernel engine (plain JS, no upstream .d.ts).
// Declarations mirror the upstream m28_kernel_abi.d.ts plus the engine object
// returned by m28CreateKernelEngine(). They are inline here because only the
// engine module is vendored; no upstream .d.ts files are copied.

export type M28Phase = "before-forces" | "force-contributions" | "post-solve" | "post-step";
export type M28ResourceName =
  | "rigid-bodies" | "rigid-forces" | "rigid-torques"
  | "particles" | "particle-forces"
  | "deformable-vertices" | "deformable-forces"
  | "contacts" | "user-params" | "user-state";
export type M28Access = "read" | "write" | "read-write";

export interface M28StructLayout {
  readonly strideWords: number;
  readonly fields: Readonly<Record<string, number>>;
}
export interface M28ResourceRequest {
  readonly name: M28ResourceName | string;
  readonly as?: string;
  readonly target?: number;
}
export interface M28Output {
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
  readonly dispatch?: "capacity" | number | readonly [number, number, number];
  readonly paramCount?: number;
  readonly stateBytes?: number;
  readonly paramNames?: readonly string[];
  readonly config?: Readonly<Record<string, unknown>>;
  readonly deterministic?: boolean;
  readonly determinismPolicy?: "fast-only" | "deterministic-compatible";
  readonly description?: string;
  readonly executionProfile?: "TRUSTED_NATIVE_WGSL" | "RESTRICTED_BOUNDED_WGSL" | "DETERMINISTIC_WGSL";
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
export interface M28KernelEngine {
  readonly __m28KernelEngine: true;
  readonly format: string;
  readonly version: number;
  readonly phases: readonly M28Phase[];
  readonly limits: Record<string, number>;
  setSimulationMode(mode: "fast" | "deterministic"): { mode: string; activeKernels: number };
  getSimulationMode(): string;
  setEventSink(fn: ((event: Record<string, unknown>) => void) | null): void;
  getEvents(): readonly Record<string, unknown>[];
  clearEvents(): void;
  registerPhysicsKernel(manifest: M28Manifest, options?: { replace?: boolean; enable?: boolean }): Promise<{
    id: string; version: number; digest: string; phases: readonly M28Phase[];
    deterministic: boolean; determinismBasis: string; stateful: boolean;
  }>;
  replacePhysicsKernel(id: string, manifest: M28Manifest): Promise<{ id: string; version: number; digest: string; phases: readonly M28Phase[]; deterministic: boolean; determinismBasis: string; stateful: boolean }>;
  configurePhysicsKernel(id: string, config: Record<string, unknown>): { id: string; version: number; config: Record<string, unknown> };
  enablePhysicsKernel(id: string): { id: string; enabled: boolean };
  disablePhysicsKernel(id: string): { id: string; enabled: boolean };
  updatePhysicsKernelParams(id: string, params: readonly number[] | Record<string, number>): { id: string; count: number };
  setKernelState(id: string, values: readonly number[]): Promise<{ id: string; words: number }>;
  getKernelState(id: string): Promise<readonly number[]>;
  getKernelParams(id: string): Promise<readonly number[]>;
  unregisterPhysicsKernel(id: string): { id: string; removed: boolean };
  listPhysicsKernels(): readonly M28KernelInfo[];
  inspectPhysicsKernel(id: string): Record<string, unknown>;
  getKernelStats(): Record<string, number>;
  getDiagnostics(): Record<string, unknown>;
  runPhase(phase: M28Phase): Promise<unknown>;
  hasActiveKernels(phase: M28Phase): boolean;
  snapshotState(): Promise<Record<string, unknown>>;
  restoreState(snapshot: Record<string, unknown>): Promise<{ restored: number }>;
  applyRecordedEvents(recorded: readonly Record<string, unknown>[]): { applied: number };
  onDeviceLost(): void;
  destroy(): void;
}

export interface M28KernelEngineOptions {
  /** Real GPUDevice; kept structural to avoid depending on @webgpu/types. */
  device: object;
  getContext: () => Record<string, unknown>;
  onEvent?: (event: Record<string, unknown>) => void;
  limits?: Record<string, number>;
}

export declare const M28_ABI_VERSION: 1;
export declare const M28_PHASES: readonly M28Phase[];
export declare const M28_ABI: {
  readonly format: string;
  readonly version: 1;
  readonly wordBytes: 4;
  readonly structs: Readonly<Record<string, M28StructLayout>>;
  readonly resources: Readonly<Record<string, M28Access>>;
  readonly materialView: { readonly source: string; readonly fields: readonly string[] };
};
export declare function m28GenerateWgslPrelude(resources?: readonly M28ResourceRequest[], options?: Record<string, unknown>): string;
export declare function m28CreateKernelEngine(options: M28KernelEngineOptions): M28KernelEngine;
