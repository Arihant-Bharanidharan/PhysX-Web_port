# API reference

This page mirrors the frozen public contract. All types are exported from the
package declarations; runtime symbols are named exports (there is no default export).

## Shared types

```ts
type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];
type BodyMode = "static" | "dynamic" | "kinematic";
type BackendKind = "cpu-wasm" | "native-cpu" | "native-cuda" | "webgpu";
type BackendSelection = "auto" | "webgpu" | "wasm" | "native";
type QueryHit = { hit: boolean; body: number; position: Vec3; normal: Vec3; distance: number };
```

## Unified PhysX facade

The root entry exports one frozen PhysX object. It is a lazy routing layer over the same subsystem modules used by the named exports. Version 0.1.1 includes both the flat namespaces and nested aliases below; aliases refer to the same functions and do not create additional physics implementations.

| Namespace | Main routes |
|---|---|
| simple | createWorld, primitive/mesh/compound body creation, materials, collision filters, overlap/ray/sweep queries, joints, body controls, step, state, dispose, render, lighting, graphics |
| physics | create, backend discovery/selection, capability access, advanced scene creation |
| rigid and collision | rigid-body creation/removal/state/step; raycast and broadphase reference |
| joints, vehicles, characters, particles, deformables, destruction, fluids | subsystem-specific routes, with qualification reported by the API inventory |
| chemistry | create, capabilities, status, surface and advanced routes |
| graphics and rendering | WebGPU device resolution, renderer helpers, cameras, lighting, effects, path tracing, reconstruction, shadows, clouds, atmosphere |
| geometry and navigation | geometry engine, BVH, manifold, Recast navigation |
| animation, audio, acoustics | animation controllers, spatial audio, mixer buses, acoustic propagation |
| assets and streaming | universal asset I/O, lossless delivery, cache, region streaming |
| project and authoring | project store, editor, entities, timeline, kernels |
| native and diagnostics | native discovery/session, telemetry and status |
| raw and access | lazy upstream loaders and explicit access tiers |

PhysX.simple.supported(session) lists body-control methods implemented by that session's backend. The scalar WASM simple API is covered by the targeted simple API gate. A missing operation on another backend raises a capability error; no JavaScript physics fallback is used. Native artifact presence alone does not prove that a CUDA device is usable.

### Nested aliases

| Flat route | Nested alias |
|---|---|
| rigid.* | physics.rigid.* |
| collision.* | physics.collision.* |
| createAdvancedScene | physics.scene.build, physics.scene.fromConfig, physics.scene.validate |
| graphics device/renderer/camera helpers | graphics.rendering.* |
| lighting.* | graphics.lighting.* |
| cinematic cascaded shadows and contact shadows | graphics.shadows.cascaded and graphics.shadows.contact |
| atmosphericTransport.* | graphics.atmosphere.* |
| volumetricClouds.* | graphics.clouds.* |
| oidn.* and reconstruction.* | graphics.denoising.oidn and graphics.denoising.reconstruction |
| animation controller and clip routes | animation.skeleton, animation.ik, animation.retargeting, animation.stateMachine, animation.clip |
| audio spatial and bus routes | audio.spatial and audio.buses |
### Honest status vocabulary

The public declarations and API inventory define exactly eight route statuses.
`exposure` (how a symbol is reachable) is deliberately separate from `verification`
(what evidence backs it):

| Status | Meaning |
|---|---|
| `VERIFIED CALLABLE` | A real terminal gate or executed selftest backs the route. |
| `EXPOSED BUT NOT FULLY QUALIFIED` | Reachable on the public facade, but no functional gate has passed for this route. |
| `RAW UPSTREAM ACCESS` | Reachable only via a lazy loader to the genuine upstream module. |
| `EXPERIMENTAL` | Wired to confirmed upstream hooks; no functional gate has passed for this route. |
| `MISSING BINDING` | Exists upstream but has no safe browser binding here. |
| `BACKEND UNSUPPORTED` | No backend implementation exists in this package. |
| `NOT INTEGRATED` | Exposed as a status/loader only; no verified integration exists. |
| `V2 DEFERRED` | Deliberately out of scope for the current release line. |

AVAILABLE THROUGH RAW UPSTREAM API remains only as a legacy TypeScript alias for compatibility. It is not one of the eight inventory statuses; use RAW UPSTREAM ACCESS for current route classification. The machine-readable inventory is exported from physx-web/api-inventory.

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
| `nativeHost` | `NativePhysicsHost` | — | Optional advanced override; Node tries packaged CUDA then CPU addons. Browser use requires injection. |
| `wasmFactory` | `() => Promise<WasmModuleLike>` | — | Advanced real-module override; Node reads and initializes the packaged WASM binary automatically |
| `wasmBinary` | `Uint8Array` | — | Advanced explicit WASM binary override |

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
