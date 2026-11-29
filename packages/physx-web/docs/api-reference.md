# API reference

This page mirrors the frozen public contract. All types are exported from the
package declarations; runtime symbols are named exports (there is no default export).

## Shared types

```ts
type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];
type BodyMode = "static" | "dynamic" | "kinematic";
type BackendKind = "cpu-wasm" | "native-cuda" | "webgpu";
type BackendSelection = "auto" | "webgpu" | "wasm" | "native";
type QueryHit = { hit: boolean; body: number; position: Vec3; normal: Vec3; distance: number };
```

## `physx-web`

```ts
export const version: string;
export function discoverBackends(): Promise<BackendReport[]>;
export function createPhysics(options?: PhysicsOptions): Promise<PhysicsSession>;
export function getCapabilities(): CapabilityInventory;
export class BackendUnavailableError extends Error;
export class CapabilityError extends Error;
export class StaleHandleError extends Error;
```

### `PhysicsOptions`

| Field | Type | Default | Notes |
|---|---|---|---|
| `backend` | `BackendSelection` | `"auto"` | Explicit values never silently downgrade |
| `gravity` | `Vec3` | `[0,-9.81,0]` | Applied to created world |
| `device` | `GPUDevice` | — | Optional pre-created WebGPU device |
| `nativeHost` | `NativePhysicsHost` | — | **Required** when `backend === "native"` |
| `wasmFactory` | `() => Promise<WasmModuleLike>` | — | Inject a real WASM module |

### `BackendReport`

```ts
interface BackendReport {
  kind: BackendKind;
  available: boolean;
  selection: BackendSelection;
  reason?: string;
  capabilities?: BackendCapabilitiesLike;
}
```

### `NativePhysicsHost`

```ts
interface NativePhysicsHost {
  readonly kind: "native-cuda";
  getCapabilities(): BackendCapabilitiesLike | Promise<BackendCapabilitiesLike>;
  createWorld(options: { gravity: Vec3 }): Promise<number> | number;
  step(world: number, dt: number): Promise<void> | void;
  destroyWorld(world: number): Promise<void> | void;
  raycast?(world: number, from: Vec3, to: Vec3): Promise<QueryHit | null> | QueryHit | null;
  getBodies?(world: number): Promise<BodyState[]> | BodyState[];
}
```

### `PhysicsSession`

| Member | Signature |
|---|---|
| `backend` | `readonly BackendKind` |
| `backendDetail` | `readonly BackendReport` |
| `generation` | `readonly number` |
| `step` | `(dt?: number) => Promise<void>` |
| `addBox` | `(desc: BodyDesc) => Promise<BodyHandle>` |
| `addSphere` | `(desc: BodyDesc) => Promise<BodyHandle>` |
| `addCapsule` | `(desc: BodyDesc) => Promise<BodyHandle>` |
| `addGroundPlane` | `(desc?: Partial<BodyDesc>) => Promise<BodyHandle>` |
| `removeBody` | `(handle: BodyHandle) => Promise<void>` |
| `setVelocity` | `(handle: BodyHandle, velocity: Vec3) => Promise<void>` |
| `getBodies` | `() => Promise<BodyState[]>` |
| `raycast` | `(from: Vec3, to: Vec3) => Promise<QueryHit \| null>` |
| `createCheckpoint` | `() => Promise<CheckpointHandle>` |
| `restoreCheckpoint` | `(checkpoint: CheckpointHandle) => Promise<void>` |
| `serialize` | `() => Promise<Uint8Array>` |
| `dispose` | `() => Promise<void>` |

```ts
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
interface BodyState extends BodyHandle {
  position: Vec3; rotation: Quat; linearVelocity: Vec3; angularVelocity: Vec3;
}
interface CheckpointHandle { readonly id: number; readonly generation: number }
```

## `physx-web/advanced`

```ts
export * from "physx-web";
export function requestWebGPUBackend(options?: { powerPreference?: string; forceFallbackAdapter?: boolean }): Promise<any>;
export function createAdvancedScene(options?: Record<string, unknown>): Promise<any>;
export function loadRecording(bytes: Uint8Array, options?: Record<string, unknown>): Promise<any>;
export function createStreamingWorld(options?: Record<string, unknown>): Promise<any>;
export function createSparseFluidWorld(options?: Record<string, unknown>): Promise<any>;
export function getFormats(): Promise<Record<string, unknown>>;

export const renderInterop: {
  initializeWebGPUDevice(options?: Record<string, unknown>): Promise<any>;
  createRenderer(args: { device: any; canvas: any }): Promise<any>;
  createRenderInterop(args: {
    device: any; physics: any; renderer: any;
    path?: "direct" | "copy"; materials?: unknown;
  }): Promise<any>;
  attachSceneToDevice(scene: any, device: any): Promise<any>;
  getDeviceBackend(device: any): Promise<any>;
  getDeviceOwnership(device: any): Promise<any>;
  getFormats(): Promise<{ M27_FORMAT: unknown; M27_NORMALS_STRATEGY: unknown; M27_WGSL_SOURCES: unknown }>;
};

export const subsystems: {
  recorder(): Promise<any>;        // M26 recorder
  renderInterop(): Promise<any>;   // M27
  kernelEngine(): Promise<any>;    // M28
  wgslStructural(): Promise<any>;  // M28 structural validation
  streamingWorld(): Promise<any>;  // M29
  networkProvider(): Promise<any>;
  femPartition(): Promise<any>;
  sparseFluid(): Promise<any>;     // M30
  fluidEngine(): Promise<any>;
  numericsReference(): Promise<any>;
  broadphaseReference(): Promise<any>;
  chemistry(): Promise<any>;
  backend(): Promise<any>;
};
```

Heavy modules behind `subsystems.*` and the factory functions are loaded on first
use. Their return types are currently `any` in the declarations; narrow them at your
own boundary.

## `physx-web/editor`

```ts
export * from "physx-web";
export function createEditor(options?: PhysicsOptions): Promise<EditorAdapter>;

interface EditorDocument {
  format: "physx-web-editor"; version: 1; createdAt: string;
  scene: unknown; timeline: unknown;
}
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
`StaleHandleError`.

## `physx-web/chemistry`

Re-exports the chemistry runtime (capability maps, backend ids, state/status
constants, backend registration and creation helpers), plus:

```ts
export function createChemistry(options: {
  backend?: number; target?: unknown; requiredCaps?: number;
  bridge?: unknown; interpreter?: string; module?: string; mechanism?: string;
}): Promise<unknown>;
export function capabilitiesFor(backend: number): { backend: number; caps: number; withheld: string[] };
export function assertCapability(backend: number, requiredCaps: number): void;
export function chemistryStatus(): string;
```

See [chemistry guide](chemistry-guide.md) for backend ids and masks.

## `physx-web/capabilities`

```ts
export const CAPABILITY_INVENTORY: CapabilityEntry[];
export const CHEMISTRY_VERIFIED_MASKS: Readonly<Record<string, number>>;
export const CHEMISTRY_WITHHELD_NATIVE_GPU: readonly string[];
export const KNOWN_LIMITATIONS: readonly string[];
export const GATE_MARKERS: readonly string[];
export function discoverBackends(): Promise<BackendReport[]>;
export function getCapabilities(): CapabilityInventory;
```

Inventory entries cite production `file:line`, a backend, a gate marker, and a
limitation. `GATE_MARKERS` names script-defined terminal markers; it does not report
that any gate was executed.
