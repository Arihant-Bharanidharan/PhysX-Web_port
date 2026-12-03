# M31 public API contract (FROZEN)

This file is the shared interface contract for all M31 implementation lanes.
Do not change it without re-briefing every lane. All paths are relative to
`packages/physx-web/`.

## Package identity

- Name `physx-web`, ESM only (`"type": "module"`), strict TypeScript declarations.
- Exports: `.`, `./advanced`, `./editor`, `./chemistry`, `./capabilities`, `./package.json`.
- Runtime vendored modules live under `dist/vendor/platform/web/*`,
  `dist/vendor/scripts/chem_advanced_bridge.mjs`, `dist/vendor/tools/chemistry/*`.
  Their relative import graph must remain byte-compatible with the repository
  layout (no path rewriting).
- WASM glue and binary live side by side at `dist/vendor/wasm/physx-web.js` and
  `dist/vendor/wasm/physx-web.wasm` so `new URL("physx-web.wasm", import.meta.url)`
  resolves without a server route or absolute path.
- No JS physics fallback. An explicit backend request that cannot be satisfied
  throws; `auto` may select WASM after WebGPU is unavailable, and that selection
  is reported explicitly (never silent).

## Shared types

```ts
type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];
type BodyMode = "static" | "dynamic" | "kinematic";
type BackendKind = "cpu-wasm" | "native-cuda" | "webgpu";
type BackendSelection = "auto" | "webgpu" | "wasm" | "native";
type QueryHit = { hit: boolean; body: number; position: Vec3; normal: Vec3; distance: number };
```

## `.` — SIMPLE layer

```ts
export const version: string;
export function discoverBackends(): Promise<BackendReport[]>;
export function createPhysics(options?: PhysicsOptions): Promise<PhysicsSession>;
export function getCapabilities(): CapabilityInventory;
export class BackendUnavailableError extends Error;
export class CapabilityError extends Error;
export class StaleHandleError extends Error;
```

```ts
interface PhysicsOptions {
  backend?: BackendSelection;          // default "auto"
  gravity?: Vec3;                      // default [0,-9.81,0]
  device?: GPUDevice;                  // optional pre-created WebGPU device
  nativeHost?: NativePhysicsHost;      // REQUIRED when backend === "native"
  wasmFactory?: () => Promise<WasmModuleLike>; // optional injected real WASM module
}
interface NativePhysicsHost {
  readonly kind: "native-cuda";
  getCapabilities(): BackendCapabilitiesLike | Promise<BackendCapabilitiesLike>;
  createWorld(options: { gravity: Vec3 }): Promise<number> | number; // opaque native handle
  step(world: number, dt: number): Promise<void> | void;
  destroyWorld(world: number): Promise<void> | void;
  raycast?(world: number, from: Vec3, to: Vec3): Promise<QueryHit | null> | QueryHit | null;
  getBodies?(world: number): Promise<BodyState[]> | BodyState[];
}
interface BackendReport {
  kind: BackendKind;
  available: boolean;
  selection: BackendSelection;
  reason?: string;
  capabilities?: BackendCapabilitiesLike;
}
interface PhysicsSession {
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
interface BodyDesc {
  position?: Vec3;
  rotation?: Quat;
  halfExtents?: Vec3;   // box
  radius?: number;      // sphere / capsule
  halfHeight?: number;  // capsule
  mode?: BodyMode;
  mass?: number;
}
interface BodyHandle { readonly id: number; readonly generation: number; readonly kind: string }
interface BodyState extends BodyHandle { position: Vec3; rotation: Quat; linearVelocity: Vec3; angularVelocity: Vec3 }
interface CheckpointHandle { readonly id: number; readonly generation: number }
```

## `./advanced` — full verified surface, no private imports

All heavy modules are loaded through dynamic `import()` on first use.

```ts
export * from ".";                         // convenience re-export
export function requestWebGPUBackend(options?: { powerPreference?: string; forceFallbackAdapter?: boolean }): Promise<any>;
export function createAdvancedScene(options?: Record<string, unknown>): Promise<any>;
export function loadRecording(bytes: Uint8Array, options?: Record<string, unknown>): Promise<any>;
export function createStreamingWorld(options?: Record<string, unknown>): Promise<any>;
export function createSparseFluidWorld(options?: Record<string, unknown>): Promise<any>;

export const renderInterop: {
  initializeWebGPUDevice(options?: Record<string, unknown>): Promise<any>;
  createRenderer(args: { device: any; canvas: any }): Promise<any>;
  createRenderInterop(args: { device: any; physics: any; renderer: any; path?: "direct" | "copy"; materials?: unknown }): Promise<any>;
  attachSceneToDevice(scene: any, device: any): Promise<any>;
  getDeviceBackend(device: any): Promise<any>;
  getDeviceOwnership(device: any): Promise<any>;
  getFormats(): Promise<{ M27_FORMAT: unknown; M27_NORMALS_STRATEGY: unknown; M27_WGSL_SOURCES: unknown }>;
};

export const subsystems: {
  recorder(): Promise<typeof import("./vendor/platform/web/m26_recorder.js")>;
  renderInterop(): Promise<typeof import("./vendor/platform/web/m27_render_interop.js")>;
  kernelEngine(): Promise<typeof import("./vendor/platform/web/m28_kernel_engine.js")>;
  wgslStructural(): Promise<typeof import("./vendor/platform/web/m28_wgsl_structural.js")>;
  streamingWorld(): Promise<typeof import("./vendor/platform/web/m29_streaming_world.js")>;
  networkProvider(): Promise<typeof import("./vendor/platform/web/m29_network_provider.js")>;
  femPartition(): Promise<typeof import("./vendor/platform/web/m29_fem_partition.js")>;
  sparseFluid(): Promise<typeof import("./vendor/platform/web/m30_sparse_fluid.js")>;
  fluidEngine(): Promise<typeof import("./vendor/platform/web/m30_fluid_engine.js")>;
  numericsReference(): Promise<typeof import("./vendor/platform/web/m30_numerics_ref.js")>;
  broadphaseReference(): Promise<typeof import("./vendor/platform/web/broadphase_reference.js")>;
  chemistry(): Promise<typeof import("./vendor/platform/web/pxw_chemistry.js")>;
  backend(): Promise<typeof import("./vendor/platform/web/webgpu_backend.js")>;
};
export function getFormats(): Promise<Record<string, unknown>>;
```

## `./editor` — transactional editor adapter

```ts
export * from ".";
export function createEditor(options?: PhysicsOptions): Promise<EditorAdapter>;

interface EditorDocument { format: "physx-web-editor"; version: 1; createdAt: string; scene: unknown; timeline: unknown }
interface EditorAdapter {
  readonly generation: number;
  readonly document: EditorDocument;
  createBody(desc: BodyDesc): BodyHandle;
  destroyBody(handle: BodyHandle): void;
  updateBody(handle: BodyHandle, patch: Partial<BodyDesc>): void;
  bulkCreateBodies(descs: BodyDesc[]): BodyHandle[];
  bulkDestroyBodies(handles: BodyHandle[]): void;
  beginTransaction(label: string): void;
  commitTransaction(): void;
  rollbackTransaction(): void;
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  seek(frame: number): Promise<void>;
  replay(fromFrame: number, toFrame: number): Promise<void>;
  bake(fromFrame: number, toFrame: number): Promise<Uint8Array>;
  serialize(): EditorDocument;
  load(document: EditorDocument): void;
  onGenerationChange(listener: (generation: number) => void): () => void;
  dispose(): Promise<void>;
}
```

Every handle mutation validates `handle.generation`; stale handles throw
`StaleHandleError`. Generation increments on topology-changing commits and on
`load()`. Undo/redo restores both state and generation consistently.

## `./chemistry` — first-class chemistry

Re-exports every runtime export of `vendor/platform/web/pxw_chemistry.js` with
full types, plus:

```ts
export function createChemistry(options: {
  backend?: number; target?: unknown; requiredCaps?: number;
  bridge?: unknown; interpreter?: string; module?: string; mechanism?: string;
}): Promise<unknown>;
export function capabilitiesFor(backend: number): { backend: number; caps: number; withheld: string[] };
export function assertCapability(backend: number, requiredCaps: number): void;
export function chemistryStatus(): string;
```

Native TChem GPU C ABI mask `0x280d` advertises GAS_MECHANISM, NET_PRODUCTION,
RATE_OF_PROGRESS, BATCH, and the implemented versioned `0x2000` device-buffer
bit. Withheld on NATIVE_GPU: THERMO, JACOBIAN, SURFACE_KINETICS, all four
reactors, SENSITIVITY, and ENERGY_EXCHANGE. The TypeScript chemistry factory does
not yet wrap the native TChem provider. CANTERA_ORACLE (`0x1fdf`) is the only
backend advertising JACOBIAN/reactors/sensitivity and it is Node-only by default.

## `./capabilities` — machine-readable inventory

```ts
export const CAPABILITY_INVENTORY: CapabilityEntry[];
export const CHEMISTRY_VERIFIED_MASKS: Readonly<Record<string, number>>;
export const CHEMISTRY_WITHHELD_NATIVE_GPU: readonly string[];
export const KNOWN_LIMITATIONS: readonly string[];
export const GATE_MARKERS: readonly string[];
export function discoverBackends(): Promise<BackendReport[]>;
export function getCapabilities(): CapabilityInventory;
```

Every inventory entry cites production `file:line`, a backend, a gate marker,
and a limitation. Planning documents are never evidence.
