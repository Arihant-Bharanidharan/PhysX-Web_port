# M31.C — Operation Absolute Closure Report

**Result: PARTIAL.** This continuation completed the packaged Node WASM and a
scoped set of scalar-WASM SIMPLE body-control routes. It did not complete the
broader M31.C mandate. `PHYSX_SIMPLE_API_COMPLETE_PASS`,
`PHYSX_HYPERSTREAM_ADAPTIVE_EXECUTION_PASS`, `PHYSX_GPU_TELEMETRY_PASS`,
`PHYSX_WASM_SIMD128_PASS`, `PHYSX_WASM_THREADED_PASS`,
`PHYSX_NATIVE_CUDA_DISCOVERY_PASS`, `PHYSX_SURFACE_KINETICS_PASS`,
`PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS`, `PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS`,
and `PHYSX_M31_C_ABSOLUTE_PASS` are withheld.

## Workstream results

| Workstream | Result | Evidence or remaining blocker |
|---|---|---|
| Capability registry | Partial / synchronized for this continuation | Inventory counts remain derived from entries; strict registry drift gate passed after documentation counts were updated. Other audited limitations remain recorded individually. |
| SIMPLE API | Partial | 21 scalar-WASM body-control methods are implemented through existing PhysX C ABI calls and exercised from a fresh package consumer. The full requested surface is not complete: unified capsule/convex/triangle/compound creation, friction/restitution, collision filtering, overlap queries and supported joints are not all exposed and qualified. Other backends have smaller method sets. |
| Adaptive HYPERSTREAM execution | Not complete | `chooseAdaptiveDelivery` and representation selection remain recommendations/rewrites rather than a runtime transfer manager. Runtime reassessment, bandwidth/latency/decode measurements, concurrency adaptation and developer telemetry are still required. |
| Active download preemption | Not complete | No verified shared-request cancellation/resume, partial-chunk retention, urgent capacity reservation or interruption-safe active-transfer preemption was added. |
| GPU telemetry | Not complete | No new WebGPU timestamp-query or native CUDA timing coverage was implemented here. Unsupported/unavailable metrics remain unqualified. |
| SIMD128 and threaded WASM | Not complete | No scalar/SIMD/threaded variants or numerical and worker-scaling comparison were built in this continuation. The release remains scalar WASM for the qualified Node path. |
| Automatic Node WASM | Pass within tested package scope | `PHYSX_NODE_AUTOMATIC_WASM_PASS`. A clean unrelated project installed the freshly packed package with no `wasmFactory`, `wasmBinary` or `PHYSX_WASM_PATH`; actual upstream PhysX WASM created a world, simulated a falling sphere, raycast, checkpointed/restored and serialized it. ESM on the current Windows Node runtime was tested; CommonJS was not. |
| Native CUDA discovery | Partial | `PhysX.native.discover()` is public. It probes real Node filesystem artifacts and only accepts device capabilities from a supplied host. This run found 0 artifacts and reported `available: false`. It does not auto-load native binaries or detect/qualify a CUDA driver/device. No MX450 operation ran. |
| Surface chemistry | Not complete | Surface species, site density, adsorption/desorption, heterogeneous rates, gas-surface coupling and surface-state evolution remain unimplemented/unqualified. The capability bit stays withheld. |
| Device-buffer ABI | Not complete | No stable versioned device-buffer ABI was added. Host-marshalled chemistry remains the only qualified contract; `0x2000` remains withheld. |
| Atmospheric numerical controls | Not complete | No new supported LUT/sample controls or resolution convergence comparison was implemented. Existing Bruneton route remains finite-LUT and scope-limited. |
| SDK reunification | Partial | Node discovery and scoped SIMPLE control routes are wired through the existing `PhysX` facade and package root; full developer configurability across streaming, GPU budgets, worker pools, chemistry and atmosphere is not achieved. |
| Linux qualification | Not run | No isolated committed-source Debian WSL2 native/WASM build or Linux browser execution was performed in this continuation. Bare-metal Linux remains unqualified. |

## Measurements and verification

- Strict TypeScript: `npm run typecheck` passed.
- Fresh package build: `npm run build` passed; 61 declared export targets were emitted.
- Package structure/integrity: `npm run verify` passed, 16/16 checks.
- Public package consumer: `node scripts/verify-node-wasm.mjs` passed, 10/10 checks; markers `PHYSX_NODE_AUTOMATIC_WASM_PASS` and `PHYSX_WASM_SIMPLE_CONTROLS_PASS` were emitted.
- Registry synchronization: `node scripts/verify-registry-consistency.mjs` passed, 9/9 checks after the current documented inventory count update.
- Packaged physics observations: scalar WASM body fell from y=5 to y≈0.5 and checkpoint restore returned y=5; a mass-2 body receiving force plus impulse reached x velocity ≈1.0158 after one 1/60 s step; kinematic target x=7 was reached; CCD toggling, sleep/wake, body removal, raycast and serialization passed.
- Native discovery observed 0 installed native artifacts and did not infer device availability.
- No GPU performance benchmark, Iris Xe run, MX450 CUDA run, surface-chemistry oracle, SIMD/threaded comparison, or Linux qualification was performed. No performance improvement is claimed from this work.

## Readiness and remaining blockers

This report does not qualify the full V1.0 M31.C surface. The required full SIMPLE
API, executable adaptive/preemptive streaming, complete GPU telemetry, SIMD and
threaded WASM, real native CUDA initialization/discovery, surface kinetics,
device-resident chemistry ABI, atmospheric numerical controls, and Linux build
execution remain blockers to their corresponding advertised guarantees. M33
remains deferred to V1.1. No push or npm publication was performed.

Protected PhysX edits and pre-existing uncommitted work were preserved. The
M31.B and earlier M32 commits remain in history.
