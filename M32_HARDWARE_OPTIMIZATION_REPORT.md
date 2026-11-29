# PHYSX-WEB — OPERATION OVERDRIVE

**M32 status: PARTIAL.** This report records the implemented and measured scalar-WASM SDK optimization. The wider M32 hardware and solver contract remains open. `PHYSX_M32_OPTIMIZATION_PASS` is **not emitted**.

Starting HEAD: `403ebef2828303ace3ccd04aa1cd5d8f09629bee`

Final HEAD: see `git rev-parse HEAD` after the report commit (a commit cannot embed its own hash).

M32 implementation: **PARTIAL**

Seven-hardware qualification: **PARTIAL**

M33 readiness: **NOT READY**

M33 execution: **NOT STARTED**

Push performed: **NO**
npm published: **NO**

## Implemented optimization and baseline

`packages/physx-web/src/wasm-runtime.ts` now reuses one session-owned WASM heap workspace for body reads, scene queries, velocity writes, and checkpoint serialization. The workspace grows as needed up to 1 MiB and is freed on session disposal. Requests above 1 MiB remain temporary. Raycast now uses one contiguous allocation for its origin, direction and hit structure. This changes allocation behavior only; solver settings, precision, integration steps and public results are unchanged.

The pre-change production `physx-web` package was profiled before the edit using the actual scalar-WASM binary and public SDK. Fixture: 96 boxes, one simulation step, 20 warm-up iterations, then 200 serial `getBodies()` plus `raycast()` iterations, Node v22.4.0. The benchmark uses the real `pxw*` ABI. No GPU was involved.

| Build | Median | P95 | P99 | WASM malloc/free calls during 200 trials | WASM heap |
|---|---:|---:|---:|---:|---:|
| Starting HEAD package build | 0.0808 ms | 0.2496 ms | 0.7709 ms | 800 / 800 | 17,039,360 bytes |
| Optimized package build, first run | 0.0798 ms | 0.2209 ms | 0.8364 ms | 0 / 0 | 17,039,360 bytes |
| Optimized package build, checkpoint-check run | 0.1031 ms | 0.3997 ms | 1.0068 ms | 0 / 0 | 17,039,360 bytes |
| Optimized package build, final review-fix run | 0.1352 ms | 0.5044 ms | 1.3523 ms | 0 / 0 | 17,039,360 bytes |

**Latency result: inconclusive.** Sub-millisecond samples vary more than the apparent difference. The demonstrated resource-efficiency gain is 800 fewer timed allocator calls. This is engine-owned allocation-call accounting, not a claim about total browser or physical RAM. The optimized benchmark checked 96 returned bodies, a finite ray hit, and byte-identical checkpoint serialization after velocity mutation and restore. The newer benchmark records source/configuration digests and supports bounded workload sizes, warm-up, JSON or CSV output. It covers one representative workload; the requested full multiphysics M32 harness is not complete.

## Hardware tracks

| Track | Actual hardware identity | Implemented M32 work | Status | Baseline / optimized / correctness | Remaining qualification |
|---|---|---|---|---|---|
| Intel CPU | i5-11320H, 4 cores / 8 logical | Scalar-WASM SDK workspace reuse | **PARTIAL** | Measurements above; checkpoint round-trip passed; speedup inconclusive | SIMD128 portability, native SIMD, threading, sustained CPU and numerical fixtures |
| Intel Iris Xe | Intel Iris Xe, Windows driver `30.0.101.1069` | None | **HARDWARE NOT TESTED** for M32 | No M32 WebGPU baseline or optimized result | WebGPU adapter-specific rigid, particle, FEM, fluid and chemistry runs |
| NVIDIA MX450 | NVIDIA GeForce MX450, 2,048 MiB reported by `nvidia-smi`, driver `617.14` | None | **HARDWARE NOT TESTED** for M32 | No M32 CUDA/WebGPU baseline or optimized result | Public-binding CUDA chemistry, low-VRAM and transfer benchmarks |
| AMD Ryzen 9 9950X3D | Unavailable | None | **HARDWARE NOT TESTED** | No measurements | Native CPU scaling, CCD/cache and SIMD benchmark procedure on physical machine |
| AMD Radeon iGPU | Unavailable | None | **HARDWARE NOT TESTED** | No measurements | Portable WebGPU adapter-limit and shared-memory benchmarks |
| NVIDIA RTX 5090 | Unavailable | None | **HARDWARE NOT TESTED** | No measurements | CUDA and WebGPU scaling, occupancy, memory and correctness on workstation |
| Snapdragon Android | Unavailable | None | **HARDWARE NOT TESTED** | No measurements | Physical mobile browser, GPU identity, thermal and sustained frame pacing |

Windows hardware inventory reported 16,551,224 KiB total physical memory and 3,856,972 KiB free at inspection. The latter is a point-in-time value; the laptop was kept to serial CPU-only verification for this change. The Intel Iris Xe adapter RAM reported by Windows is not treated as dedicated physical VRAM.

## Additional results

| Area | M32 result |
|---|---|
| WASM SIMD128 | Not implemented or qualified; scalar reference retained |
| CPU multithreading | Not changed or qualified |
| CUDA optimization | Not changed or qualified; existing `NATIVE_GPU` capability mask preserved |
| WebGPU optimization | Not changed or qualified |
| Chemistry optimization | Not changed or qualified |
| Fluid optimization | Not changed or qualified |
| FEM optimization | Not changed or qualified |
| Three.js direct-buffer interoperability | Not changed or qualified |
| Hardware profile selection | Not implemented |
| Memory budgeting | Session-owned WASM scratch capped at 1 MiB; broader resource budgets not implemented |
| Mobile sustained performance | Not measured; no physical Android device available in this session |

## Verification and limits

- Targeted gates: strict package TypeScript check passed; package build passed; package verification passed 13/13; scalar-WASM benchmark and checkpoint round-trip passed. The benchmark was serial and CPU-only.
- Resumed gates: none claimed.
- Skipped legacy gates: full 14-gate suite intentionally skipped per M32 policy. GPU, native CUDA, browser, and numerical solver gates were not run because those production paths were unchanged.
- Independent review: read-only review found no clear numerical regression in the narrow WASM scratch path. It identified a possible disposal leak if world destruction throws and incomplete artifact provenance/error handling in the benchmark; both were corrected before commit. The reviewer agreed that timing improvement is inconclusive and the correctness claim must remain narrow.
- Clean-source verification: exported `packages/physx-web` from committed source `e3c37f4` into an isolated task-workspace directory. With a copied local `node_modules` tree and no network install, strict TypeScript, package build, and package verification (13/13) all passed. Its generated `dist/wasm-runtime.js` SHA-256 was `67D91F5B54CBF8EC3530F6A3A5B2CCC263E1A706C6FFE87C10FDEC7AE517A8F3`, identical to the main-tree benchmarked artifact. The measured functional benchmark ran in the main tree against that identical artifact; the isolated archive did not rerun the benchmark.
- Three pre-existing modified `physx/` files were left untouched and must remain outside the M32 commit.

The remaining M32 benchmark matrix, hardware-specific optimizations, profile selection, full resource budgets, Three.js transfer study, and physical device qualifications require additional implementation and measurements before M32 acceptance.
