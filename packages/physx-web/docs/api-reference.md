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

## Unified `PhysX` facade (canonical flat paths)

`physx-web` also exports one frozen object, `PhysX` (`src/index.ts:17`, backed by
`src/sdk.ts:651`). It is a lazy routing layer over the same gated modules — every
namespace is frozen and resolves its implementation on first use. The table below
lists the **canonical flat paths present in the published `dist/` build**
(verified in the `0.1.0` tarball). These are the paths consumer code should use.

| Namespace | Flat public routes |
|---|---|
| `simple` | `createWorld`, primitive/mesh/compound body creation, `createMaterial`, `setMaterial`, `setCollisionFilter`, `overlapSphere`, `raycast`, `raycastBatch`, `sweepSphere`, fixed/revolute joint creation, local joint frames, revolute limits/motor drive/state, all 21 rigid-body controls, `step`, `getBodies`, `dispose`, `render`, `material`, `lighting`, `graphics` |
| `physics` | `create`, `discoverBackends`, `selectBackend`, `getCapabilities`, `requestBackend`, `createAdvancedScene`, `errors` |
| `rigid` | `addBox`, `addSphere`, `addCapsule`, `addGround`, `remove`, `setVelocity`, `getBodies`, `step` |
| `collision` | `raycast`, `broadphaseReference` |
| `geometry` | `createEngine`, `buildVisualBVH`, `manifold` |
| `navigation` | `create`, `recast`, `generators` |
| `chemistry` | `create`, `capabilitiesFor`, `assertCapability`, `status`, `advanced` |
| `project` | `createStore` |
| `editor` | `create`, `composeEntity` |
| `diagnostics` | `capabilities`, `materialTelemetry`, `reconstructionCapabilities`, `pathTracingStatus`, `sharedDeviceGeneration`, `formats` |
| `native` | `discover`, `describeDiscovery`, `createSession`, `authoring`, `renderInterop` |
| `raw`, `access` | lazy upstream loaders (`modules`, `call`, …) — caller owns the returned object; no native pointer crosses the boundary |
| Graphics / FX | `graphics`, `cinematic`, `volumetricClouds`, `atmosphericTransport`, `contactShadows`, `oidn`, `materials`, `lighting`, `effects`, `pathtracing`, `reconstruction` |
| Authoring / time | `animation`, `audio`, `acoustics`, `assets`, `streaming`, `timeline`, `kernels` |
| Status-only | `joints`, `vehicles` (`status.classification === "MISSING BINDING"`), `destruction` (`BACKEND UNSUPPORTED`) |

`joints`, `vehicles`, `characters`, `particles`, `deformables`, `fluids` are exposed
but qualified by their status (below); exposure alone never implies a passing
functional gate. A single frozen facade means consumer code cannot swap a
subsystem and invalidate the shared-device/ownership invariants.

`PhysX.simple.supported(session)` lists body-control methods implemented by the
selected backend. Scalar WASM shapes, material/filter/query operations, joints
and body controls use the upstream PhysX C ABI; a missing operation on another
backend raises `CapabilityError`. No JS physics fallback is used.
`npm run verify:simple-api` exercises the packaged scalar-WASM facade, including
compound child queries, friction/filter response, and revolute motor limits.
`PhysX.native.discover()` inspects packaged native files on Node and
accepts device capabilities only from an injected host; file presence does not
claim that a CUDA device is usable.

### Flat paths vs. source-only nested aliases

The current source tree (`src/sdk.ts`) additionally defines **nested aliases** that
are *not* in the canonical `0.1.0` tarball. They are aliases to the same frozen
routes, not new implementations, but a consumer pinned to the published package
must use the flat paths above:

| Flat (canonical, tarball) | Nested alias (source only) |
|---|---|
| `rigid.*` | `physics.rigid.*` |
| `collision.*` | `physics.collision.*` |
| — (`createAdvancedScene`) | `physics.scene.build`, `.fromConfig`, `.validate` |
| `graphics.resolveSharedDevice`, `.createRenderer`, `.perspectiveCamera`, `.orthographicCamera`, `.loadThreeRuntime`, `.getSharedDeviceGeneration` | `graphics.rendering.*` |
| `lighting.*` | `graphics.lighting.*` |
| `cinematic.cascadedShadows` / `contactShadows.*` | `graphics.shadows.cascaded` / `.contact` |
| `atmosphericTransport.*` | `graphics.atmosphere.*` |
| `volumetricClouds.*` | `graphics.clouds.*` |
| `oidn.*` / `reconstruction.*` | `graphics.denoising.oidn` / `.reconstruction` |
| `animation.createAdvancedController`, `.clip.*` | `animation.skeleton.create`, `.ik.create`, `.retargeting.create`, `.stateMachine.create`, `.clip.*` |
| `audio.createSpatial`, `.createMixerBus` | `audio.spatial.create`, `audio.buses.create` |

### Honest status vocabulary

`src/types.ts:184-192` and `src/api-inventory.ts:46` define exactly eight statuses.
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

`AVAILABLE THROUGH RAW UPSTREAM API` is **retired** (`types.ts:195` keeps it only as
a backward-compatible type alias); use `RAW UPSTREAM ACCESS`. The machine-readable
inventory is available via `getApiInventory` / `API_INVENTORY_ENTRIES` from
`physx-web/api-inventory`. Note that the published tarball still carries the retired
label in its built `dist/` files; the eight-value vocabulary above is the canonical
source contract and must be used in documentation.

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
