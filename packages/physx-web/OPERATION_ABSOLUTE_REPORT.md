# M31.C — Operation Absolute Closure Report

**Result: PARTIAL.** This continuation completed the packaged Node WASM and
expanded the verified scalar-WASM SIMPLE surface to mesh cooking, materials,
filtering, overlap queries, and fixed/revolute joints. It did not complete the
broader M31.C mandate. `PHYSX_SIMPLE_API_COMPLETE_PASS`,
`PHYSX_HYPERSTREAM_ADAPTIVE_EXECUTION_PASS`, `PHYSX_GPU_TELEMETRY_PASS`,
`PHYSX_WASM_SIMD128_PASS`, `PHYSX_WASM_THREADED_PASS`,
`PHYSX_NATIVE_CUDA_DISCOVERY_PASS`, `PHYSX_SURFACE_KINETICS_PASS`,
`PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS`,
and `PHYSX_M31_C_ABSOLUTE_PASS` are withheld.

## Workstream results

| Workstream | Result | Evidence or remaining blocker |
|---|---|---|
| Capability registry | Partial / synchronized for this continuation | Inventory counts remain derived from entries; strict registry drift gate passed after documentation counts were updated. Other audited limitations remain recorded individually. |
| SIMPLE API | Partial | The packaged scalar-WASM facade now additionally exposes static/dynamic convex cooking, static triangle-mesh cooking, real PhysX materials, per-body collision filtering, sphere-overlap hit mapping, and fixed/revolute joint lifecycle. A direct public-facade gate passes 9/9 checks, including measured restitution response (e=0 upward peak 0.000 m/s; e=1 peak 2.777 m/s). Compound colliders, complete geometry descriptors, broader joints, and non-WASM parity remain open; `PHYSX_SIMPLE_API_COMPLETE_PASS` is withheld. |
| Adaptive HYPERSTREAM execution | Not complete | `chooseAdaptiveDelivery` and representation selection remain recommendations/rewrites rather than a runtime transfer manager. Runtime reassessment, bandwidth/latency/decode measurements, concurrency adaptation and developer telemetry are still required. |
| Active download preemption | Not complete | No verified shared-request cancellation/resume, partial-chunk retention, urgent capacity reservation or interruption-safe active-transfer preemption was added. |
| GPU telemetry | Partial | M23 scene-query compute now uses WebGPU timestamp queries when supported and exposes GPU execution, queue completion, owned buffer bytes/count, and per-operation upload/readback bytes through `PhysX.simple.gpuTelemetry(session)`. Rendering, denoising, reconstruction and SDK-native CUDA telemetry remain unqualified. |
| SIMD128 and threaded WASM | Not complete | No scalar/SIMD/threaded variants or numerical and worker-scaling comparison were built in this continuation. The release remains scalar WASM for the qualified Node path. |
| Automatic Node WASM | Pass within tested package scope | `PHYSX_NODE_AUTOMATIC_WASM_PASS`. A clean unrelated project installed the freshly packed package with no `wasmFactory`, `wasmBinary` or `PHYSX_WASM_PATH`; actual upstream PhysX WASM created a world, simulated a falling sphere, raycast, checkpointed/restored and serialized it. ESM on the current Windows Node runtime was tested; CommonJS was not. |
| Native CUDA discovery | Partial | `PhysX.native.discover()` is public. It probes real Node filesystem artifacts and only accepts SDK capabilities from a supplied host. The package contains 0 native PhysX artifacts and the SDK does not auto-load a native library or create a native PhysX world. Separately, `scripts/verify-cuda-driver.ps1` initialized the MX450 through `nvcuda.dll`, JIT-loaded a PTX vector-add kernel and verified 1,024 results. CUDA event kernel time was 1.086688 ms; launch-to-event-completion was 1.1164 ms. This driver probe is not PhysX native-backend qualification. |
| Surface chemistry | Not complete | Surface species, site density, adsorption/desorption, heterogeneous rates, gas-surface coupling and surface-state evolution remain unimplemented/unqualified. The capability bit stays withheld. |
| Device-buffer ABI | Partial (WebGPU V1) | The public chemistry facade now exposes versioned caller-owned WebGPU buffers for state, elemental fractions and heat, with in-place advance, usage/size validation, and ownership preservation. A prior 12/12 real-browser chemistry gate passed exact state comparison under identical solver controls; it measured 0 B state staging and 0 B device-to-host transfer during device-buffer execution, plus 196 B of control uploads. Caller initialization (288 B) is outside that per-call measurement. The interrupted follow-up did not finish the added host-marshalled baseline-transfer assertion, so no comparative transfer-reduction claim is made. Native CUDA device-pointer ABI and `0x2000` remain withheld. |
| Atmospheric numerical controls | Pass for the exposed upstream surface | `PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS` is emitted only after the real-browser gate passes. The public facade updates Bruneton coefficients and `worldToUnit`, sets ray-scattering sample counts, reports/changes LUT dimensions, resizes upstream textures, and recomputes LUTs. On the available WebGPU device, 9 genuine 64x64 readbacks passed; coefficient updates changed the frame by 125,946 summed channel values, halved LUT dimensions changed it by 103,050, and restoring settings converged exactly (delta 0; tolerance 256). Regeneration reuses the context-owned upstream LUT texture set; there is no persistent cross-context/disk LUT cache. The spectral/LUT model limitations remain. |
| SDK reunification | Partial | Node discovery, scoped SIMPLE controls, M23 telemetry, atmosphere controls, and the WebGPU chemistry device-buffer V1 routes are wired through the existing `PhysX` facade and package root; full developer configurability across streaming, GPU budgets, worker pools and native chemistry remains incomplete. |
| Linux qualification | Not run | No isolated committed-source Debian WSL2 native/WASM build or Linux browser execution was performed in this continuation. Bare-metal Linux remains unqualified. |

## Measurements and verification

- Strict TypeScript: `npm run typecheck` passed.
- Fresh package build: `npm run build` passed; 61 declared export targets were emitted.
- Package structure/integrity: `npm run verify` passed, 16/16 checks.
- Public package consumer: `node scripts/verify-node-wasm.mjs` passed, 10/10 checks; markers `PHYSX_NODE_AUTOMATIC_WASM_PASS` and `PHYSX_WASM_SIMPLE_CONTROLS_PASS` were emitted.
- Registry synchronization: `node scripts/verify-registry-consistency.mjs` passed 9/9 after correcting the derived 152-entry inventory counts (gate 79, selftest 47, none 26).
- Packaged physics observations: scalar WASM body fell from y=5 to y≈0.5 and checkpoint restore returned y=5; a mass-2 body receiving force plus impulse reached x velocity ≈1.0158 after one 1/60 s step; kinematic target x=7 was reached; CCD toggling, sleep/wake, body removal, raycast and serialization passed.
- Native discovery observed 0 installed native PhysX artifacts and did not infer SDK availability. The host has an NVIDIA GeForce MX450 (compute capability 7.5, driver 617.14); the separate CUDA Driver API vector-add gate passed on that GPU. It does not exercise PhysX or qualify the SDK's native backend.
- Extended SIMPLE scalar-WASM gate: `node scripts/verify-simple-extended.mjs` passed 9/9; real PhysX restitution changed measured post-contact upward velocity from 0.000 m/s (`e=0`) to 2.777 m/s (`e=1`). Static/dynamic convex cooking, static triangle cooking, material/filter assignment, overlap query, velocity change and joint creation/step/disposal passed through `PhysX.simple`.
- M23 telemetry follow-up: strict TypeScript, fresh package build, package verification (16/16), targeted scalar-WASM SIMPLE checks (10/10), registry consistency (9/9), and the real-browser M23 gate (15/15) passed. The gate ran on Intel Gen12LP. At 16,384 queries it recorded 13.653 ms GPU timestamp execution, 22.9 ms queue completion latency, 1,884,328 bytes uploaded, 4,194,400 bytes read back, and 10,799,208 bytes across 15 scene-owned query buffers. The public `PhysX.simple` facade returned the M23 telemetry after a real PhysX WebGPU raycast. This is scene-query telemetry only; no rendering, denoising, reconstruction or PhysX-native CUDA telemetry is qualified. The standalone MX450 vector-add probe remains a driver/API check, not a physics benchmark.
- Atmospheric numerical-control follow-up: `npm run typecheck` and `npm run build` passed. The real-WebGPU gate passed with 9 framebuffer readbacks; coefficient update frame delta 125,946, LUT resolution frame delta 103,050, and exact restored-frame convergence delta 0 (tolerance 256). Its separate `PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS` marker is emitted only after these assertions pass.
- Chemistry device-buffer V1 follow-up: the public package facade and real WebGPU test path were implemented; one complete 12/12 gate passed before adding a baseline-transfer assertion. A subsequent rerun was interrupted after repeated periods without output to reduce the reported computer load, so that extra comparative assertion remains unqualified. No additional GPU gate is running.

## Readiness and remaining blockers

This report does not qualify the full V1.0 M31.C surface. The required full SIMPLE
API, executable adaptive/preemptive streaming, complete GPU telemetry, SIMD and
threaded WASM, real native CUDA initialization/discovery, surface kinetics,
native CUDA device-buffer ABI, atmospheric numerical controls, and Linux build
execution remain blockers to their corresponding advertised guarantees. M33
remains deferred to V1.1. No push or npm publication was performed.

Protected PhysX edits and pre-existing uncommitted work were preserved. The
M31.B and earlier M32 commits remain in history.
