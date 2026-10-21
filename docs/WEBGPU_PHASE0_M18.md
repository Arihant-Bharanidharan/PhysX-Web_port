# WebGPU Phase 0 and M18 broadphase checkpoint

Date: 2026-09-27 (M18 browser rerun; Flow oracle evidence 2026-09-26)

## Phase 0: generic WebGPU compute — PASS

The browser page `examples/webgpu-compute/` ran in the Codex in-app browser over localhost. The browser-selected adapter reported Intel / Gen12LP. The probe created a device, reported adapter features and workgroup/buffer limits, uploaded `41`, created a WGSL compute pipeline, dispatched one workgroup, waited for queue completion, and mapped the GPU-written result `42` to CPU memory.

The same run also captured an intentional invalid-buffer-usage validation error through a validation error scope and observed `device.lost` resolve with reason `destroyed` after clean device teardown. The result reports `physicsFeatures=[]`; this is generic compute plumbing only, not broadphase or any other physics result.

`bindings/typescript/backend-capabilities.ts` defines the shared report contract for `cpu-wasm`, `native-cuda`, and `webgpu`. The WebGPU provider is implemented; CPU-WASM and native-CUDA have not yet been wired to a common runtime capability endpoint. Do not infer feature support from the type contract.

## M18: WebGPU broadphase — PASS (bounded AABB candidate-generation capability)

The upstream integration boundary currently assumes CUDA for GPU broadphase:

- `PxSceneDesc` documents `PxBroadPhaseType::eGPU` as the GPU broadphase path.
- `physx/source/simulationcontroller/src/ScScene.cpp` enables it only under `PX_SUPPORT_GPU_PHYSX` when a CUDA context manager exists; otherwise `eGPU` is rewritten to software ABP.
- When enabled, `ScScene` creates the backend through `PxvGetPhysXGpu(...)->createGpuBroadPhase(...)`, passing CUDA context, GPU kernel wrangler, and GPU heap managers.
- Public `PxCreateBroadPhase` is a standalone helper; there is no public hook that injects its result pairs into an existing `PxScene` broadphase update.

The diagnostic implementation exports current PhysX-Web C ABI actor bounds through a stable per-frame snapshot and sends those actual WASM PhysX bounds to a capacity-checked WGSL pairwise kernel. It compares canonical pair sets against the shared CPU reference, covers moving scene bounds, canonical/adversarial/fixed-seed scenes, and tests explicit overflow. A fresh 2026-09-27 browser run reported `M18_WEBGPU_BROADPHASE_DIFFERENTIAL_PASS`, `supportsWebgpuBroadphase=true`, 40 scenes, and 18 seeded random scenes at 8–256 objects. It also reran the phase-0 compute result (41 -> 42) and reported the browser-selected Intel Gen12LP adapter. Coverage includes seven canonical cases (plus mixed static/dynamic), two overflow capacities, invalid-input rejection, a real PhysX WASM moving scene, six performance cases, and device-loss fallback. Every non-overflow case had zero missing/extra/duplicate/self pairs. The 32-byte little-endian ABI layout and exact canonical fixtures are documented in `tests/gpu/reference/webgpu_broadphase_reference.json`; implementation is in `bindings/c/pxw_api.{h,cpp}`, `platform/web/webgpu_backend.js`, and `platform/web/broadphase_reference.js`.

Observed performance on the browser-selected Intel Gen12LP WebGPU adapter (single warm pass; milliseconds; not a target/claim):

| Objects | CPU reference | GPU timestamp | Sync + readback | Total |
|---:|---:|---:|---:|---:|
| 32 | 0.3 | 0.131072 | 6.8 | 7.4 |
| 64 | 0.3 | 0.065536 | 3.3 | 3.6 |
| 128 | 1.0 | 0.065536 | 9.4 | 10.7 |
| 256 | 1.4 | 0.131072 | 4.9 | 5.7 |
| 512 | 5.5 | 0.720896 | 8.3 | 9.6 |
| 1024 | 16.8 | 1.572864 | 15.3 | 19.3 |

In this rerun, bound packing at 1024 objects was 2.3 ms; buffer allocation 0.6 ms; host `queue.writeBuffer` enqueue 0.2 ms; pipeline wait and command encode/submit were below the 0.1 ms timer granularity. The queue-write figure is enqueue time, not physical upload duration; sync/readback includes queue completion plus mapping. PhysX bound extraction was 0.5 ms for the initial 3-actor snapshot and 0.1 ms for the later snapshot. Timestamp-query support was present and the kernel pass was timed on GPU; the WebGPU specification defines timestamp results in nanoseconds, though their determination is implementation-defined ([W3C WebGPU](https://www.w3.org/TR/webgpu/)). These are one-run observations and are noisy at sub-millisecond granularity.

This is real PhysX scene-bound-fed WebGPU validation, not an arbitrary-array-only example. The bounded M18 capability is actor-level AABB candidate generation: bounds are extracted from the actual PhysX WASM scene, a real WebGPU dispatch produces candidate pairs, and synchronized readback is compared exactly against the CPU reference. It does **not** replace or inject pairs into PhysX's internal `PxScene` broadphase; normal `PxScene::simulate` continues using its CPU broadphase. Scene-bound extraction covers actors owned by the current C ABI body handles; controllers, articulation links, and vehicle-specific actor stores are not currently in the snapshot. It emits conservative actor-level bounds (union of simulation/trigger shapes), includes overlapping actor pairs without static/static or contact filtering, and uses inclusive touching semantics. Browser checks cover overflow, device-loss rejection, and continued WASM CPU simulation. This bounded scope is PASS and is what `supportsWebgpuBroadphase` reports; it must not be described as a production replacement for PhysX's scene broadphase.

### M18 verified gates and explicit boundary

- Real C ABI PhysX WASM actor bounds are extracted after scene creation and simulation, with stable body handles.
- Browser WebGPU dispatch and exact CPU-reference pair-set comparison: canonical, randomized, moving-scene, adversarial, capacity-overflow, and invalid-input coverage.
- GPU output is synchronized/read back; device destruction is rejected safely and the independent PhysX-WASM CPU world continues stepping.
- Native C ABI bounds and scalar-WASM execution have been tested; no CUDA-only API is presented as WebGPU.
- Explicitly not part of this bounded pass: injecting GPU candidates into `PxScene`, shape-level filtering/contact eligibility, controller/articulation bounds, or production scene-backend routing.

## M19: WebGPU narrowphase/contact generation — ACTIVE

The first M19 task is to replace the actor-AABB-only input boundary with stable per-shape records. The records must preserve body/shape identity, geometry kind and cooked geometry references, local and world transforms, contact/rest offsets, material and filter data, and trigger/query/simulation flags. M18 actor AABBs remain conservative broadphase candidates only; they are not sufficient narrowphase inputs. No GPU contact or physics behavior is claimed until WebGPU-generated contacts are checked against real PhysX/native references with synchronization, capacity handling, and lifecycle/device-loss coverage.
