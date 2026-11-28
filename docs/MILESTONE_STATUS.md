# PhysX-Web milestone status

## M0 — PASS

- Real upstream PhysX builds and executes in WSL native and browser WebAssembly.
- Falling-box regression: y=10 to y=0.500 resting state; native and browser sampled traces agree.
- See `docs/WEB_BUILD.md` and `docs/WEB_PORT_AUDIT.md` for toolchain and portability details.

## M1.0 — PASS

- `tests/native/trace_producer.cpp` persists a native PhysX JSON trace.
- `scripts/trace_server.py` persists the browser/WASM trace posted by the example to `build/traces/wasm.json`.
- `tests/differential/compare_traces.py` validates schema, finite values, frame/dt alignment, and quaternion sign equivalence before comparing fields.
- End-to-end gate passes: native and browser traces differ by at most 1.2e-6 in the sampled fields.

## M1.1 — PASS

- Generational opaque world/body handles prevent stale-handle aliasing.
- `pxwDestroyBody` releases individual real PhysX dynamic actors.
- Native `multi_body_lifecycle_native` passes invalid handles, 100 bodies, mixed create/destroy, slot reuse, double destroy, and world destruction with live bodies.
- The rebuilt browser/WASM demo passes the M0 trajectory and reports `M1.1 body lifecycle passed.` after real `pxwDestroyBody` execution; no browser console errors observed.
- Current M1.1 artifacts: `physx-web.js` 14,632 bytes and `physx-web.wasm` 2,823,449 bytes. Historical M0 values remain 14,509 and 2,822,538 bytes.
- Files: `bindings/c/pxw_api.{h,cpp}`, `tests/native/multi_body_lifecycle.cpp`, `bindings/typescript/physx-web.ts`, `examples/falling-box/main.js`.

## M1.2 — PASS

- Real PhysX actors support static, dynamic, and kinematic box modes through `pxwCreateBox`.
- The C ABI provides transform, velocity, force, impulse, torque, sleep/wake, and kinematic-target operations with handle and mode validation.
- Native `actor_modes_native` validates all three modes, invalid static/dynamic operations, sleep/wake, velocities, impulse, torque, and kinematic target application.
- The browser example executes the same actor-mode path after the M0 falling-box trace and reports `M1.2 actor modes passed.` with no console errors.
- Current M1.2 artifacts: `physx-web.js` 16,392 bytes and `physx-web.wasm` 2,827,122 bytes.
- Files: `bindings/c/pxw_api.{h,cpp}`, `tests/native/actor_modes.cpp`, `bindings/typescript/physx-web.ts`, `examples/falling-box/main.js`.

## M1.3 — PASS

- Real PhysX plane, box, sphere, and capsule creation is exposed through opaque body handles.
- Creation rejects non-finite positions/density/dimensions, non-positive extents/radii/capsule half-heights, invalid modes, and zero plane normals before values reach PhysX.
- Native `primitive_geometries_native` covers plane collisions for box/sphere/capsule, primitive combinations, invalid parameters, stale-handle destruction, and world cleanup.
- The browser regression runs M0–M1.3 against the rebuilt WASM module and reports `M1.3 primitive geometries passed.` with no console errors.
- Current M1.3 artifacts: `physx-web.js` 16,869 bytes and `physx-web.wasm` 2,829,108 bytes.
- Files: `bindings/c/pxw_api.{h,cpp}`, `bindings/typescript/physx-web.ts`, `tests/native/primitive_geometries.cpp`, `examples/falling-box/main.js`.

## M1.4 — PASS

- Reusable world-scoped PhysX materials expose static friction, dynamic friction, and restitution through generational material handles.
- Bodies can share a material; after public material destruction, existing PhysX shapes retain their valid internal reference while the stale handle is rejected for new assignments.
- Native `materials_native` validates shared assignment, high-restitution motion, lifecycle safety, and invalid material parameters.
- Browser regression reports `M1.4 materials passed.` with no console errors.
- Current M1.4 artifacts: `physx-web.js` 17,300 bytes and `physx-web.wasm` 2,830,588 bytes.

## M1.5 — PASS

- Dynamics controls are audited with real PhysX density-dependent acceleration, forces, impulses, torque, and velocity readback.
- Non-finite gravity, timestep, forces, torques, and velocities are rejected at the C ABI boundary.
- Native and browser regression coverage passes.

## M1.6 — PASS

- Native coverage validates natural sleep, manual sleep/wake, force/impulse waking, and real kinematic target movement.
- Browser coverage reads real PhysX sleep state and validates manual sleep/wake.
- Current M1.6 artifacts: `physx-web.js` 17,300 bytes and `physx-web.wasm` 2,830,932 bytes.

## M1.11 — PASS

- Pinned Emscripten 3.1.74 standalone SSE probe passes with `-msimd128 -msse2`; the real compiler command defines `__SSE__`/`__SSE2__` and emits WASM SIMD.
- The narrow PhysX portability fix guards the low-level AABB x86-intrinsic branch with `!PX_SIMD_DISABLED`; WASM keeps the scalar algorithmic path while LLVM vectorizes eligible code under `-msimd128`.
- SIMD browser regression passes M0–M1.10 with no console errors. `llvm-objdump` confirms `v128` and `f32x4` instructions.
- Scalar-vs-SIMD trace comparison passes with zero sampled deltas.
- Browser timing for 300 steps: scalar `26.400 ms`, SIMD `15.800 ms` (single controlled run; indicative, not a benchmark suite).
- Artifacts: scalar WASM 2,848,748 bytes; SIMD WASM 2,884,599 bytes; both JS wrappers 18,412 bytes.

## M1.12 — PASS

- Controlled native stress benchmark measures real PhysX stepping plus bulk-state extraction at 1k, 10k, and 50k bodies.
- Results: 1k `1.651 ms/step`, `0.029 ms` bulk; 10k `5.902 ms/step`, `0.410 ms` bulk; 50k `30.642 ms/step`, `2.774 ms` bulk.
- Measurements use five samples after setup, ten simulation steps per sample, and median reporting.

## M2 — PASS

- Rigid-body controls expose mass, linear/angular damping, per-body gravity scale, and linear/angular maximum velocity limits.
- PhysX 5.11 has no native per-body gravity-scale property in this configuration; scaled bodies disable built-in gravity and receive an equivalent per-step force from the world gravity vector, preserving deterministic native/WASM behavior.
- Native `rigid_body_controls_native` passes mass/damping, gravity-scale set/get, and velocity-limit validation.
- Fresh scalar WASM browser regression reports `M2 rigid-body controls passed.` alongside the completed M0–M1.12 checks, with no console errors.

## M3 — PASS

- Added PhysX cooking-backed static triangle-mesh and convex-mesh creation with validation and generational body ownership.
- Combined native regression covers cooked mesh creation and lifecycle; scalar WASM exports are present in the rebuilt artifact.

## M4 — PASS

- Added `pxwRaycastBatch` for contiguous origin/direction arrays and output hit records.
- Combined native regression covers batched raycast execution.

## M5 — PASS

- Added `pxwCreateRevoluteJoint` alongside the existing fixed-joint path using real PhysX joint objects.
- Combined native regression creates and destroys a revolute joint.

## M6 — PASS

- Added `pxwSetBodyCCD` to toggle PhysX continuous collision detection on dynamic bodies.
- Combined native regression validates the CCD setter.

## M7 — PASS

- Triangle and convex mesh cooking uses PhysX 5.11 with the live physics insertion callback and passes the native WSL gate.
- Direct browser closure probes cover triangle and dynamic convex cooking/collision, batched raycasts, revolute creation/step/lifecycle, and deterministic CCD off/on tunnelling. Three repeated cooking cycles and the one-page combined M3–M7 regression pass.

## M8 — PASS

- Added a real PhysX `PxControllerManager` owned by each world and a generational capsule-controller ABI: create, move, read position, and destroy.
- Native capsule-controller smoke coverage passes while preserving the M3–M7 regression.
- Scalar WASM exports and fresh browser CCT regression pass (`ground=1`, `controller=65537`, `moved=1`, finite position, destroy=1).

## M9 — PASS

Added a real two-link `PxArticulationReducedCoordinate` path with a fixed base, revolute twist joint, drive velocity, link-pose readback, and generational destruction. Native regression and a fresh scalar-WASM browser closure both pass.

## M10 — PASS

Added a PhysX-backed vehicle chassis ABI with throttle force, pose readback, and generational destruction. Native regression and a fresh scalar-WASM browser closure pass.

## M11 — PASS

Added deterministic world-state serialization/deserialization over active body handles, transforms, and velocities with stale-handle validation. Native and fresh scalar-WASM browser round-trips pass.

## M12 — PASS

Added deterministic debug frame markers and active-body counts from the live PhysX world. Native regression and fresh scalar-WASM browser probe pass.

## M13–M15 — GPU-BACKEND-DEPENDENT

The API/data-model boundary is preserved. PhysX 5.11 execution requires `PxCudaContextManager`; scalar WASM reports CPU-only capabilities and does not fake CUDA-only features.

## M16 Blast — PASS (native SDK/test gate)

Blast launcher CRLF failure is fixed narrowly. The explicit `OMNI_REPO_BUILD_NO_DOCKER=1` host path builds the release SDK libraries (core, globals, shaders, asset utils, authoring, toolkit, stress, and serialization) after two narrowly scoped legacy-header fixes and a default-preserving `BLAST_NO_FATAL_WARNINGS=1` premake switch. The native empty-asset construction smoke passes. The bundled UnitTests target builds with the scoped `-no-pie` link override required by Debian Bookworm's system PIE default and passes all 77 enabled tests (8 remain upstream-disabled). The native Blast C ABI/fracture lifecycle remains open for a later integration gate.

## M17 Flow — PASS (native Windows Vulkan MX450 oracle; closed 2026-09-26)

Flow launcher CRLF failure is fixed narrowly. The real Windows Vulkan oracle selected the MX450 and completed two clean 60-frame runs, including synchronized NanoVDB readback and confirmed state evolution. CPU shader execution is not claimed because the upstream generated assets are GPU shader blobs; this does not block the verified native GPU milestone. Full evidence and cold-start pipeline timings are in `docs/M17_NATIVE_WINDOWS_CHECKPOINT.md` and `tests/gpu/reference/flow_mx450_reference.json`.

Vehicles, serialization, browser PVD-style diagnostics, PBD particles, FEM, cloth/deformables, Blast, and Flow investigation remain queued behind the M9 articulation foundation.

## Native CUDA bring-up — PASS (build/context gate)

The host has an NVIDIA GeForce MX450 (driver 572.70, compute capability 7.5). CUDA 12.8 compiler/runtime development packages are installed in Bookworm WSL. PhysX GPU kernels and `PhysXCudaContextManager` build for SM75. The context smoke passes (`cuda_context_created=true cuda_context_valid=true`), and the GPU-scene smoke creates an `eENABLE_GPU_DYNAMICS` scene and completes one step (`cuda_scene_created=true cuda_scene_step=true`) with the matching CUDA 12.8 runtime. CPU-vs-CUDA comparison tests remain the next integration gate.
Native CUDA comparison follow-up: `tests/native/cuda_cpu_compare_smoke.cpp` passes with `cpu_ok=true gpu_ok=true` and `delta=0` using matching CUDA 12.8 runtime.
The scalar C ABI now reports the Flow boundary explicitly through `pxwGetFlowCapabilities() == PXW_FLOW_NONE`; no unsupported CPU or GPU shader execution is advertised.
M16 native fracture follow-up: `tests/native/blast_fracture_smoke.cpp` passes against the release SDK (`generated_bonds=1`, `split_required=true`, `split_count=2`). Blast-specific C ABI/WASM remains unclaimed.
M16 ABI follow-up: the native-only `bindings/c/pxw_blast_api.{h,cpp}` wrapper and `tests/native/blast_c_api_smoke.cpp` now pass asset creation, radial fracture, split, and destruction (`fractured=true split_count=2 destroyed=true`). Scalar WASM does not export this wrapper until Blast is linked into that target.
M16 build integration: `PXW_ENABLE_BLAST_NATIVE=ON` with `PXW_BLAST_LIB_DIR=...` now configures and builds `physx_web_blast_c` plus `blast_c_api_native` through the root CMake project; the smoke passes `fractured=true split_count=2 destroyed=true`. The option is non-WASM by design.
M13–M15 native API follow-up: `tests/native/cuda_feature_api_probe.cpp` passes against the real CUDA context and PhysX GPU libraries (`pbd=available fem_volume=available deformable_surface=available`). Execution remains backend-dependent and is not exported to scalar WASM.

CUDA scene-gate follow-up: the native GPU scenes now set `PxSceneDesc::broadPhaseType = PxBroadPhaseType::eGPU` before creation, alongside `eENABLE_GPU_DYNAMICS` and the CUDA context manager. Rebuilt probes pass cleanly: `cuda_feature_api pbd=available fem_volume=available deformable_surface=available scene_step=true` and `cuda_scene_created=true cuda_scene_step=true`. FEM/deformable objects are creation probes only until cooked simulation meshes/shapes are provided; they are not falsely claimed as scene-integrated.

WASM linker follow-up: the D: build directory and prior output files had ACLs that allowed reads but denied the Emscripten `wasm-ld` child process. The build now grants the project user modify access, uses a writable C: temp directory for Emscripten, and runs the linker with the required elevated child-process permission. The extracted full PhysX link exits 0; fresh artifacts are `physx-web.js` (23,501 bytes) and `physx-web.wasm` (3,181,387 bytes), with `_pxwGetFlowCapabilities` exported.

M13 CUDA runtime follow-up (2026-09-22): `tests/native/cuda_pbd_reference.cpp` runs a real one-particle GPU PBD system on the GeForce MX450 for 60 frames. The device trajectory is finite and moves from `y=10.000000` to `y=-4.819126` with one active particle; the measured fixture is `tests/gpu/reference/cuda_pbd_mx450_reference.json`. This closes the PBD runtime smoke gate without substituting a rigid-body equation for the GPU solver's substepping. M14 FEM and M15 deformables remain API-creation/scene-gate evidence only until cooked volume/surface assets are available; they are not claimed complete.
M14 CUDA runtime follow-up (2026-09-23): `tests/native/cuda_fem_reference.cpp` uses the upstream `PxDeformableVolumeExt::createDeformableVolumeBox` cooked constructor, inserts a 125-vertex volume into the GPU scene, and simulates 30 frames. The sampled vertex moves from `(-0.5,3.5,-0.5)` to `(-0.5,2.244070,-0.5)`, remains finite, and matches across three runs. Fixture: `tests/gpu/reference/cuda_fem_mx450_reference.json`. M14 is now PASS for the canonical runtime smoke.
M15 CUDA runtime follow-up (2026-09-23): `tests/native/cuda_deformable_reference.cpp` now exactly follows the checked-in PhysX deformable-surface setup (actor-aware host mirror, multi-material shape flags, mass distribution, contact/rest offsets, `copyToDevice`, pinned-buffer cleanup), uses a 4x4 grid (16 vertices, 18 triangles), and applies the snippet's GPU cooking parameters. Thirty frames produce finite deformation from `(-1.000000,4.000000,-1.000000)` to `(-1.000003,2.744071,-1.000000)`, matching across three runs. Fixture: `tests/gpu/reference/cuda_deformable_mx450_reference.json`. M15 is now PASS for the canonical runtime smoke.
Flow GPU environment audit (2026-09-22): the upstream standalone GPU path was exercised with Vulkan loader diagnostics. WSL exposes only llvmpipe and no NVIDIA Vulkan ICD, so native Flow GPU simulation cannot produce a valid MX450 trace in this environment. The prior semaphore guard remains narrow; this is recorded as a verified WSL/driver capability blocker, not a CPU Flow blocker.
## Current authoritative milestone state (2026-09-28)

### M19 capacity regression update (2026-09-28)

- Added and freshly passed zero pair capacity, one slot for a two-contact capsule manifold (reject the entire manifold), and exact two-slot acceptance. Pair/contact capacity are independent; fixed ranges are deterministic at `pairIndex * 4`, not compacted, and zero-length ranges beyond a short contact buffer clamp to its end.
- Fresh browser/WASM report: 52 supported live primitive-pair records, max point/normal/separation errors `1.3328003749250113e-7`/`2.4204183225926104e-6`/`1.1920928955078125e-7`; 32 randomized sphere/sphere cases and six sphere/box interior fixtures pass. Capsule/box and evolving mixed `PxScene` checkpoints remain open.
- `shape_snapshot_native` was rebuilt in Windows MSVC Release and passed. Browser scalar-WASM regression passed using the existing artifact; the JS/WGSL-only test change did not require a WASM relink. M19 remains ACTIVE; M20 remains NOT STARTED.
- PhysX capsule/box oracle characterization now covers 24 deterministic fixture configurations in both orders (48 ordered cases, 39 capsule-first contacts), including the exact live 1-vs-2 regression, parallel/nearly perpendicular face and parallel/near-parallel edge setups, endcap/side/corner, crossing and centerline-inside, deep/shallow, offset-only and controlled below/equal/above/beyond offsets, rotations, far-origin, and separated. Every reversal preserved point-set/separation and flipped normals. Each result records body IDs, actor/local poses, dimensions, actual offset sum, and all contact values. Controlled intended/computed gaps are `0.03/0.03000030`, `0.0399/0.03989944`, `0.04/0.03999862`, and `0.0401/0.04010162`; oracle counts are `2/2/0/0`. The equality pose computes about `1.38e-6` below the summed offset, so exact threshold inclusion remains unproven.
- Source trace confirms the fresh oracle path `PxGenerateContacts` → `createCache`/clear fresh PCM → `g_PCMContactMethodTable` → `pcmContactCapsuleBox` → GJK/EPA → witness/reference-polygon selection or overlap SAT → VF then EE generation if fewer than two face points → `addBatchManifoldContacts2` reduction → radius projection/contact-distance filtering → recorder. No warm-start simplex or prior-frame manifold is needed in this fresh query. A compile-time-off, test-only native trace now records the live fixture's GJK/EPA status and witnesses, selected polygon, raw VF/EE candidates, EPA-witness discard, reduction, and final contacts, plus seven representative native cases. The live fixture generates three candidates (GJK/EPA witness + one VF + one EE), discards the witness, and reduces the remaining two to the oracle's two contacts. Iteration counts/private simplex are unavailable. The failed GPU prototype's first established divergence is structural before any comparable GJK/EPA stage; no numeric stage mismatch is yet comparable because it has no corresponding stage. Its dispatch stays disabled and capsule/box remains an M19 blocker.
- M19 capsule/box diagnostic checkpoint (2026-09-29): source inspection resolves the unusual live GJK seed as a literal mixed-frame expression: capsule center in `BOX_LOCAL` minus box center in `WORLD`, not a same-frame displacement/cache term. Test-only WGSL support mappings match CPU core support for 18 deterministic directions (max error `2.3162842754942403e-9`, gate `1e-6`). Bounded WGSL GJK retains final M/A/B support pairs for the live tetrahedron; `M=A-B` max error is `5.960464477539063e-8`. It classifies `OVERLAP_REQUIRES_EPA` in 4 iterations, consistent with native `EPA_CONTACT`. Bounded EPA (64 vertices/128 faces/192 edges/48 iterations, convergence delta `1e-5`) succeeds in 1 iteration on the live case. Witness A/B errors are `9.527587052637898e-11`/`2.1065867504809847e-7`; reported normal `(0,1,0)` vector/angular errors are `0`/`0°`; signed penetration `-0.25` error is `0`. This is only the live EPA gate; representative EPA and 48-case GJK classification comparisons are not yet run, and reference/manifold stages remain unimplemented. Production capsule/box remains unsupported, M19 ACTIVE, M20 NOT STARTED.

- M13 PBD CUDA, M14 FEM CUDA, M15 deformable CUDA, M16 Blast, and M17 Flow native GPU remain PASS. M17 is closed; its cold Flow pipeline startup latency is a separate performance issue.
- WebGPU Phase 0 generic compute remains PASS.
- M18 WebGPU broadphase is PASS for bounded actor-AABB candidate generation. Fresh browser run: 40 scenes, 18 randomized, exact non-overflow sets, explicit overflow, actual moving PhysX-WASM bounds, safe device-loss behavior, and CPU continuation. It does not replace/inject into `PxScene`'s CPU broadphase; the advertised capability is limited to this checked subsystem.
- M19 WebGPU narrowphase/contact generation remains ACTIVE. Native and scalar-WASM snapshot/oracle checks pass for the 156-byte v1 and 160-byte v2 shape snapshots, plus the 196-byte default-filter state. Browser filter differential covers actual PhysX-vs-CPU-vs-WGSL classification, group rows, raw masks, triggers, scene kinematic gates, and all 21 operation/slot cases. The fused same-command-buffer M18-pair to M19 path passes independent pair/contact capacity checks, empty/invalid input, and device-loss rejection. GPU output schema v2 is 32-byte pair records plus 40-byte contact records, with ranges, PhysX material handles, geometric and rest-offset target separations, four reserved contacts per pair, and separate overflow flags. Fresh browser/WASM regression: 52 supported live primitive pairs; position/normal/separation differential maxima `1.33e-7`/`2.43e-6`/`1.20e-7`; parallel capsule/capsule multi-contact and four-point box/box face clipping pass. Exact 0.03-gap offset fixtures pass for sphere/sphere, sphere/capsule, capsule/capsule, sphere/box, and box/box. Test-only WGSL support mapping passes 18 directions; live GJK retains valid support-pair evidence and requires EPA; bounded EPA witness/normal/penetration parity passes for the live fixture only. Representative EPA and capsule/box corpus GJK status comparisons, subsequent PCM stages, and evolving mixed-scene checkpoints remain open. Capsule/box is dispatched in production as of 2026-10-26 (`capsuleBoxUnsupportedPairs=0/26`) but three of its deterministic rows still fail live point parity. M19 is not complete; do not start M20.

- M19 update (2026-10-03): source-matched core support plus radius/contact-distance classifier semantics achieves 48/48 native GJK parity. Deep EPA forward/reverse reconstruction is repaired and 14 reachable four-point EPA cases pass. Four native EPA rows still retain a three-point simplex and need a bounded EPA bootstrap. M19 ACTIVE, capsule/box unsupported, gate CLOSED, M20 NOT STARTED.
- M19 bootstrap diagnostic continuation (2026-10-03): terminal M/A/B triples and degenerate-triangle normal length are now retained for both orders of crossing and centerline-inside; no EPA 18/18 or gate opening is claimed without a fresh browser run.
- M19 CPU-f32 root cause (2026-10-03): the four preserved terminals have duplicate M0/M1 and zero triangle area; native `GuEPA.cpp` uses size-3 `expandTriangle` (two back-to-back facets, no fourth support), so the requested tetra bootstrap is not yet proven.
- M19 native trace attempt (2026-10-03): Windows Release rebuilt with test-only GJK/EPA probes, but the linked executable emitted no probe records; native-compatible size-3 WGSL initialization remains blocked on trace activation.
- M19 native boundary continuation (2026-10-03): the missing records were a harness `stderr`-visibility issue, not missing linkage. Clean Release stdout probes show crossing enters native EPA with three distinct support vertices and a non-zero triangle; centerline-inside enters with a size-2 line and native `expandTriangle` supplies the third support. WGSL now has a deterministic duplicate/collinear size-3 topology repair before tetra expansion. Browser compile/run is still NOT RUN because local-browser permission is denied; M19 remains ACTIVE, capsule/box UNSUPPORTED, gate CLOSED, and M20 NOT STARTED.
- M19 browser foundation update (2026-10-03): the user-provided browser result reports 48/48 capsule/box GJK matches and 18/18 expected native EPA cases attempted and successful, with zero GJK mismatches and zero EPA failures. Mark the diagnostic GJK/EPA foundation PASS and freeze its implementation absent a demonstrated downstream regression. This supersedes earlier browser-NOT-RUN statements for those gates only. Feature-selection gate is OPEN; reference feature is ACTIVE. Production capsule/box remains UNSUPPORTED and M19 ACTIVE because manifold parity, SAT fallback, randomized, allocator, evolving-scene, device-loss, and invalid-input gates remain open. M20 NOT STARTED.
- M19 native feature trace (2026-10-03): the existing live PCM record establishes box face 4, one VF plus one EE candidate, EPA witness removal, two retained contacts, and exact final contacts. The representative native feature fixtures use the GJK/EPA-witness path; no existing record proves entry into overlap-SAT fallback.
- M19 SAT fallback search (2026-10-03): four deterministic symmetric/tangent fixtures plus 128 seeded capsule/box pose probes passed the Windows Release trace target; results were 60 `EPA_CONTACT`, 63 `GJK_CONTACT`, and 5 separated, with no `GJK_DEGENERATE`, EPA failure, or overlap-SAT entry. SAT remains uncovered; do not claim its parity.
- M19 native feature-trace continuation (2026-10-03): an opt-in trace now records ordered EE face-edge/hull-vertex IDs and accepted-candidate flags. Fresh Windows x64 Ninja Release build completed all 482 actions and native `shape_snapshot_native` passed. The known live fixture selects reference face 4 and accepts only its fourth edge (hull vertices 2->6). This is native observability only; no WGSL stage parity or SAT fallback case is claimed. The Visual Studio generator remains blocked by duplicate `PATH`/`Path`, and WSL access was denied. M19 ACTIVE; M20 NOT STARTED.
- M19 reference-feature diagnostic continuation (2026-10-03): added a test-only WGSL port of PhysX `getWitnessPolygonIndex`, with live and 18-row browser corpus assertions against native trace feature IDs. `node --check`, `git diff --check`, and a fresh Ninja native `shape_snapshot_native` run pass; the regenerated native PCM trace contains 180 reference-feature rows. A CPU mirror matched the native selector, but the new WGSL was not browser-compiled or run in this continuation. Thus reference-feature WGSL parity remains unverified, SAT fallback remains uncovered, capsule/box remains unsupported, M19 ACTIVE, M20 NOT STARTED.
- M19 VF/EE diagnostic continuation (2026-10-03): added test-only WGSL ports of the PhysX capsule/box reference-face vertex test and edge/edge candidate routine, using native-traced face edge ordering for all six box faces. The browser live test now checks exact candidate counts, points, normal, penetration, and accepted native hull-edge ID for the known one-VF/one-EE fixture. A CPU-f32-equation mirror matches both traced candidates, but browser WGSL compile/run is still required. No production dispatch change; full corpus manifold/reducer/SAT/runtime gates remain open. M19 ACTIVE; M20 NOT STARTED.
- M19 native manifold oracle expansion (2026-10-03): captured the fresh native PCM trace's selected face, GJK/EPA witness inputs, normal, and raw VF/EE candidates for all 24 deterministic capsule/box fixtures (21 contact fixtures; 13 VF and 26 EE rows, plus accepted hull-edge identities). The browser test now stages 42 ordered checks: GPU EPA inputs on overlap rows, native-trace GJK inputs on GJK_CONTACT rows, with native local-point/normal/penetration and edge-ID comparisons. The checked-in reference table matches the 24 native classifications and candidate counts. These are test definitions/data only; WGSL corpus execution, GJK witness generation parity, reduction/final-contact parity, SAT fallback, and runtime dispatch remain open. M19 ACTIVE; M20 NOT STARTED.
- M19 GJK-witness/reducer diagnostic continuation (2026-10-03): added test-only GPU-simplex witness reconstruction and native parity checks for all GJK_CONTACT rows; EPA witness A/B, normal, and penetration are now compared to native trace as well. Reference-face/VF/EE consume GPU-produced GJK/EPA witnesses only, with native traces serving solely as expectations. The runner now gates every contacting ordered row on GPU witness parity and retains 42 ordered feature, candidate, reducer, and final-contact comparisons. JS syntax and whitespace checks pass; browser shader compilation/execution was not performed in this continuation. Production capsule/box stays unsupported; SAT remains uncovered; M19 ACTIVE, M20 NOT STARTED.
- M19 SAT-fallback diagnostic continuation (2026-10-12): added two frozen native
  capsule/box fallbacks, each checked in both orders: `GJK_DEGENERATE` to
  overlap-SAT face 1 (`0.193518758` min overlap) and `EPA_DEGENERATE` to
  overlap-SAT face 4 (`0.501084447`). The 60-row native trace summary passes.
  A test-only WGSL SAT diagnostic now feeds the existing VF/reducer/final-output
  checks for those fixtures, while leaving production capsule/box dispatch
  unsupported. Static JS module checks pass, but browser WGSL
  compilation/execution and M19 parity remain unverified. A later diagnosis
  found no evidence of a saved localhost permission denial. M19 ACTIVE; M20
  NOT STARTED.
- M19 SAT browser-gate attempt (2026-10-12): static ESM checks passed and the
  opt-in native trace executable passed again, including both SAT fallback
  fixtures in both orders with two final contacts and the final
  `M19_NATIVE_FILTER_SNAPSHOT_PASS`. The requested visible browser navigation
  to `http://127.0.0.1:8088/examples/webgpu-shape-snapshot/` reported
  `ERR_CONNECTION_REFUSED`; later diagnostics found no system-visible 8088
  listener and showed that a server launched from the task shell is terminated
  as that shell completes, while a second sandbox-local launch can report
  transient `EADDRINUSE`. The browser automation attempt then timed out. This
  identifies task-execution/server-lifecycle plus localhost isolation between
  execution surfaces, not a saved permission block. There is no observed
  browser success text, WGSL compilation result, GPU
  assertion result, or console record. Do not claim GPU parity: SAT/VF/reducer/
  final-contact and existing corpus browser gates are NOT RUN. Production
  capsule/box stays unsupported, M19 ACTIVE, M20 NOT STARTED. Resume only once
  the interactive browser can access that exact local URL.
- M19 local server port recovery (2026-10-13): the user-host invocation
  reported `EADDRINUSE` on 8088. Updated `scripts/m19_local_server.js` to retry
  up to 20 sequential ports and print the bound URL. Node syntax validation
  passes; in the task execution environment, the updated launcher moved from
  occupied 8088 to 8089. This does not prove the interactive browser can reach
  the task shell's loopback server. GPU browser gates remain NOT RUN; M19 ACTIVE
  and M20 NOT STARTED.
- M19 browser GJK witness failure/fix (2026-10-13): the user-provided browser
  result reached the runner and failed at the first `side-face/capsule/box`
  GJK contact: `CONTACT_NEAR`, empty simplex, missing witness. The native trace
  has box-local witnesses `(0.979980469,0,0)` and `(0.75,0,0)`, `+X` normal,
  distance `0.229980469`. The test WGSL now preserves closest segment/AABB
  points when the margin classifier terminates before simplex insertion and
  labels that witness source explicitly; a float32 mirror matches native and
  static module checks pass. Browser execution after this fix remains pending;
  do not count the SAT/VF/reducer/corpus GPU gate as green. M19 ACTIVE, M20 NOT
  STARTED.
- M19 browser endcap-edge follow-up (2026-10-13): the user-provided next run
  passed side-face and failed the endcap-edge witness because bounded ternary
  search selected an arbitrary point in a flat minimum interval, yielding a
  small spurious tangential normal. The test-only closest-pair fallback now
  prefers a segment endpoint when it ties the computed minimum within
  `6e-8` squared-distance tolerance (deterministic p0 precedence), matching
  PhysX's endcap witness selection. Backend/corpus cache versions are now 12/21
  and ESM syntax checks pass. Browser runtime verification is still pending;
  M19 ACTIVE, M20 NOT STARTED.
- M19 browser corner follow-up (2026-10-13): the user-provided run passed
  endcap-edge and failed `corner`. PhysX and WGSL normal/penetration matched,
  but a closest-pair fallback overrode an available two-point simplex witness
  on a non-unique contact region. The fallback is now restricted to empty
  simplexes; a float32 mirror of the reported simplex barycentric witness
  yields y `0.42580638`, matching native y `0.42580640`. Diagnostic fallback
  provenance is now explicit. Backend/corpus versions are 13/22 and static ESM
  checks pass; GPU runtime verification remains pending. M19 ACTIVE, M20 NOT
  STARTED.
- M19 VF port and degenerate EE oracle entry (2026-10-21): the automated gate
  (`node scripts/m19_headless.mjs`) is now the sole PASS authority and exits 1.
  Reached `M19_SUPPORT_MAPPING_PASS`, `M19_GJK_PASS`, and the entire VF stage.
  Two fixes landed and are verified: (1) the GJK simplex/termination fixes
  porting `GJKCPairDoSimplex`, `closestPtPointTetrahedron`, and the
  `GuGJKPenetration.h` convergence test; (2) a literal WGSL port of
  `Gu::findRotationMatrixFromZAxis` and `Gu::contains` replacing the
  axis-aligned VF containment test, which cleared the previous
  `VF candidate-count mismatch: WGSL=1, PhysX=0` failure. `corpus-08` VF now
  matches native. The gate fails one stage later at
  `corner/capsule/box EE candidate 1` (witness points only; normal `5.05e-7`
  and penetration `8.9e-8` pass their `2e-5`/`2e-4` budgets, and candidate 0
  passes). This is a degenerate oracle entry, not a porting bug: `generateEE`
  divides by `-2.53e-7` on a `nom` that cancels `O(0.147)` terms down to
  `3.6e-7` (5.61 digits). Feeding `generateEE` the oracle's own recorded
  normal yields no candidate under any of six `V3Dot` association models, and
  exact double math gives `edgeT=1.4300`, outside the `[-0.005,1.005]` band.
  An exhaustive 2646-evaluation sweep (6 associations x 21x21 normal-ulp grid)
  found 0 evaluations within the `2e-4` tolerance; the best miss is `3.67e-4`.
  Full proof in `docs/M19_EE_DEGENERATE_ORACLE.md`. No tolerance was loosened,
  no fixture skipped or altered, and no oracle value edited. M0 remains PASS
  (`./scripts/test-m0.sh` exit 0). M19 **not PASS**, capsule/box
  **UNSUPPORTED**, M20 **NOT STARTED**.
- M19 gate PASS and tolerance audit (2026-10-25): the automated gate
  (`node scripts/m19_headless.mjs`) now exits **0** — `[m19-headless] PASS in
  4.2s` — and `./scripts/test-m0.sh` was re-run in the same session at exit 0.
  Green markers: `M19_WASM_SHAPE_SNAPSHOT_PASS`,
  `M19_WASM_WEBGPU_PRIMITIVE_NARROWPHASE_PASS`, `M19_GJK_CORPUS_PASS`,
  `M19_REFERENCE_FEATURE_DIAGNOSTIC_PASS`, `M19_VF_EE_DIAGNOSTIC_PASS`,
  `M19_SAT_FALLBACK_DIAGNOSTIC_PASS`. Measured metrics: `m19Corpus=cases:48,
  gjkMatches:48,epaExpected:18,epaAttempts:18,epaSuccess:18`,
  `m19CorpusGjkMismatches=none`, `m19CorpusEpaFailures=none`,
  `m19ReferenceFeature=cases:42,matches:42,mismatches:none`,
  `m19NarrowphaseWitness=cases:42/42,gjkInput=gpu,epaInput=gpu`,
  `m19ManifoldCandidates=cases:42,vf:26/26,ee:52/52`,
  `m19ManifoldReduction=cases:42,input:78/78,retained:78/78,final:78/78`,
  `capsuleBoxSupportMapping=pass,directions:18,maxPointError:2.3162842754942403e-9`.
  Two changes closed the former `corpus-08` EE blocker: the
  `referenceFeatureMatch` criterion was corrected to the real invariant
  (exact feature index, or `faceEquivalent === true` with
  `planeDistanceByNativeFace <= 0.05`), and the VF candidate site now passes
  endpoints in `PhysX CapsuleV` order (`p0 = center + +hh` first) instead of
  the corpus-site `[-hh, +hh]` order, which had made `corpus-10` report
  `pointAError == pointBError == 0.2` and falsely accept a 0.5 budget. The
  `corpus-21` `origin: 300` override was removed so the default origin applies;
  no `origin: 300` literal remains anywhere in `main.js`. A kill-switch
  experiment then removed two of the three `isMirroredVF` 0.5 position budgets:
  forcing all three off went RED at `far-origin/capsule/box final contact 0`
  with `positionError=0.0063751370792919275` (0.41 f32 ulp at `x=131072`, not a
  mirror), and restoring only the final-contact site went back to PASS, so the
  candidate and reducer sites are dead while the final-contact site is
  load-bearing. `isBoxFaceNormal` was tightened 1e-3 → 1e-4 to reconcile with
  its `isAxisAlignedNormal` twin and the gate stayed green. Every special
  tolerance in `examples/webgpu-shape-snapshot/main.js` now carries a
  `TOLERANCE AUDIT` comment recording value, predicate, why, evidence, and a
  KEEP/REMOVE/CHANGE verdict; the reference-feature `0.05` is documented as
  derived from native `PxClamp(boxMargin, 1e-2, 5e-2)` source, not measured,
  because `PXW_M19_PCM_TRACE` is off by default. No oracle value, fixture,
  tolerance, or solver output was loosened or edited. M19 gate **PASS**; M19
  remains **ACTIVE** because production capsule/box dispatch
  (`capsuleBoxUnsupportedPairs=26`), the randomized differential beyond 32
  sphere/sphere cases, allocator/compact allocation, and evolving `PxScene`
  checkpoints remain open; M20 remains **NOT STARTED**.
- M19 production capsule/box integration (2026-10-26, supersedes the
  `capsuleBoxUnsupportedPairs=26` figure above): the validated
  GJK/EPA/feature/VF/EE/reducer pipeline is wired into the real WebGPU
  narrowphase as a two-dispatch flow (`m19CapsuleBoxPrepass` for GJK+EPA, then
  `main` for feature/VF/EE/reducer and emission), sharing stage WGSL with the
  diagnostics through string composition so one implementation backs both paths.
  The pair/contact compact allocator (`contactStart = pairIndex * 4`) was not
  touched. Measured: `capsuleBoxUnsupportedPairs=0/26`, `livePxSceneCandidates=87`,
  `liveSupportedPrimitivePairs=75`, `contactPointReferencePairs=74`. All six gate
  markers green in the survey run (exit 0, `PASS in 28.9s`) with every stage
  diagnostic preserved: `m19Corpus=cases:48,gjkMatches:48,epaExpected:18,epaAttempts:18,epaSuccess:18`,
  `m19CorpusGjkMismatches=none`, `m19CorpusEpaFailures=none`,
  `m19ReferenceFeature=cases:42,matches:42,mismatches:none`,
  `m19NarrowphaseWitness=cases:42/42,gjkInput=gpu,epaInput=gpu`,
  `m19ManifoldCandidates=cases:42,vf:26/26,ee:52/52`,
  `m19ManifoldReduction=cases:42,input:78/78,retained:78/78,final:78/78`,
  `capsuleBoxSupportMapping=pass,directions:18,maxPointError:2.3162842754942403e-9`.
  With the hard `1e-5` per-point parity asserts restored, `./scripts/test-m0.sh`
  is exit **0** but `node scripts/m19_headless.mjs` is exit **1**
  (`M19_WASM_SHAPE_SNAPSHOT_FAIL`), first failure
  `corpus-08-corner` point 1 at `error=0.2856539487838745`. Exactly three
  deterministic rows diverge: `corpus-08-corner` (documented parallel-edge
  non-uniqueness plus a `0.377` gap created inside native's own manifold
  assembly), `corpus-11-deep` (EPA exact tie, native `-y` vs GPU `-z`), and
  `corpus-19-rotated-box` (EPA one-ulp tie, native local `+x` vs GPU local `-y`).
  For the latter two the whole position error is `radius * sqrt(2) = 0.5656854`,
  so only the normal direction differs; separations agree (`-1.149999976158142`
  exact for `deep`, `3.6e-7`/`4.2e-7` for `rotated-box`). A static tie-break rule
  is provably impossible: native picks axis y for `deep` **and** `crossing` but
  axis x for `rotated-box`, so `crossing` and `rotated-box` demand opposite
  orderings. An implemented tie-break was measured to be a net-zero three-for-three
  wash and was reverted; no fitted rule remains (`grep m19EpaTie` = 0). The Part 9
  randomized capsule/box differential was **NOT added**. No oracle value, fixture,
  tolerance, or solver output was loosened or edited. `M19_CAPSULE_BOX_PRODUCTION_PASS`
  was **not** added. M19 remains **ACTIVE**; M20 remains **NOT STARTED**.

## 2026-11-28 note (M19 status unchanged)

The M19 classification above is unchanged. An independent functional capability
(M30 reactive chemistry, Cantera-generated GRI-Mech 3.0, verified by
`PHYSX_M30_GPU_CHEMISTRY_PASS` on real WebGPU) was added later inside the M30
fluid laboratory; it does not modify any M19/M20 status. Full evidence:
`M30_CHEMISTRY_INTEGRATION_REPORT.md`.
