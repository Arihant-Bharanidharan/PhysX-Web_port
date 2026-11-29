# Advanced solvers

`physx-web/advanced` contains the WebGPU scene, recorder/replay, streaming worlds,
fluids, render interop, and subsystem loaders. All heavy modules are loaded with
dynamic `import()` on first use, so first calls to a subsystem may be slower.

## WebGPU backend and scene

```js
import { requestWebGPUBackend, createAdvancedScene } from "physx-web/advanced";

const backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
if (!backend.available) {
  console.error(backend.unavailableReason);
} else {
  const scene = await createAdvancedScene();
  console.log(backend.physicsFeatures, backend.computeFeatures);
}
```

`requestWebGPUBackend` resolves a real GPU adapter/device. On any precondition failure
it returns a diagnostic object with `available: false` and `unavailableReason`; it
never returns a CPU simulation.

Capabilities on a successful backend include `physicsFeatures` (broadphase, narrowphase
probes, checkpoint rollback, deterministic paths, recording, user WGSL kernels),
`computeFeatures` (`wgsl-compute`, `buffer-upload`, `buffer-readback`), device limits,
and adapter/device descriptions. The boolean flags (`supportsWebgpuBroadphase`,
`supportsWebgpuSceneQueries`, `supportsWebgpuRollback`, `supportsWebgpuDeterminism`,
`supportsWebgpuRecording`, `supportsWebgpuRenderInterop`,
`supportsUserPhysicsKernels`, `supportsStreamingWorlds`,
`supportsNavierStokesFluids`, `supportsSparseFluidTiles`, and probe flags) are
deliberately narrow; they do not imply full custom-filter or full-manifold support.

## Scene operations

The advanced scene exposes methods (not top-level exports) such as:

- `simulate(dtOverride, inputs)` — rigid-body step.
- `raycast`, `raycastBatch`, `sweep`, `sweepBatch`, `overlap`, `overlapBatch` — scene queries.
- `createCheckpoint`, `rollbackToFrame`, `forkCheckpoint`, `releaseCheckpoint`,
  `getCheckpointStats`, `setCheckpointMemoryBudget` — rollback and fork.
- `createBody`, `destroyBody`, `setKinematic`, `createJoint`, `destroyJoint`.
- `spawnParticles(descs)` — bulk particle creation.
- `addDeformable`, `setPlanes` — FEM/deformables.
- `getDeterminismProfile`, `hashState`, `captureDeterminismSnapshot`,
  `bisectFirstDivergence`, `createSeededRng`, `getState` — determinism and readback.

```js
import { createAdvancedScene } from "physx-web/advanced";

const scene = await createAdvancedScene();
await scene.simulate(1 / 60);
// `raycastBatch` takes an array of query descriptors; consult the scene's own
// validation boundary for the exact descriptor shape (the TS surface is `any`).
const hits = await scene.raycastBatch(rayBatchDescriptors);
const hash = await scene.hashState();
await scene.createCheckpoint();
```

All query and simulation methods are async. Their TypeScript surface is currently
`any`; validate arguments at your own boundary.

## Fluids, streaming, and recording

```js
import {
  createStreamingWorld, createSparseFluidWorld, loadRecording,
} from "physx-web/advanced";

const streaming = await createStreamingWorld({});
const sparseFluid = await createSparseFluidWorld({});
// const replayed = await loadRecording(recordedBytes); // Uint8Array in
```

- `createStreamingWorld` uses procedural, memory, serialized, or digest-validated
  network providers.
- `createSparseFluidWorld` operates on sparse tiles; dense fluid is available through
  scene-level `createFluidDomain`.
- `loadRecording` consumes a versioned binary M26 recording container. `m26ParseRecording`
  is module-internal; use `loadRecording`.

## Subsystem loaders

`subsystems` provides lazy loaders for `recorder`, `renderInterop`, `kernelEngine`,
`wgslStructural`, `streamingWorld`, `networkProvider`, `femPartition`, `sparseFluid`,
`fluidEngine`, `numericsReference`, `broadphaseReference`, `chemistry`, and `backend`.

```js
import { subsystems } from "physx-web/advanced";

const fluidEngine = await subsystems.fluidEngine();
const reference = await subsystems.numericsReference();
console.log(typeof fluidEngine, typeof reference);
```

`numericsReference`, `broadphaseReference`, and the WGSL structural checker are
validation/reference helpers, not simulation backends.

## Gate markers

Source scripts define markers including `M20_WEBGPU_CONSTRAINT_SOLVER_PASS`,
`M21_WEBGPU_PARTICLES_PASS`, `M22_WEBGPU_FEM_DEFORMABLES_PASS`,
`M23_WEBGPU_SCENE_QUERIES_PASS`, `M24_WEBGPU_ROLLBACK_PASS`,
`M25_WEBGPU_DETERMINISM_PASS`, `M26_PHYSICS_RECORDER_REPLAY_PASS`,
`M27_RENDER_INTEROP_PASS`, `M28_USER_WGSL_PHYSICS_PASS`,
`M29_STREAMING_WORLDS_PASS`, and `M30_NAVIER_STOKES_FLUIDS_PASS`. These are literal
terminal strings in gate scripts. **They are not execution results and no gate was
run to produce these documents.** See [limitations](limitations.md).
