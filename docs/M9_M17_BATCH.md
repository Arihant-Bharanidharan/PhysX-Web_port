# M9–M17 implementation batch

This is the active post-M8 batch. Acceptance is backend-scoped: CUDA-only SDK milestones are validated on CUDA, while CPU-portable behavior is independently validated on native and scalar-WASM targets.

| Milestone | Scope | Current state | First acceptance gate |
|---|---|---|---|
| M9 | Reduced-coordinate articulations | PASS | Create a two-link articulation, step it, read link poses, drive velocity, destroy it |
| M10 | Vehicle dynamics | PASS | PhysX-backed vehicle chassis, throttle, pose readback, destruction; native/scalar-WASM/browser verified |
| M11 | Serialization | PASS | Active body-state snapshot serialize/deserialize with handle/lifecycle validation; native/scalar-WASM/browser verified |
| M12 | Debug tooling | PASS | Deterministic live-world frame markers and body counts; native/scalar-WASM/browser verified |
| M13 | PBD particles | PASS (native CUDA) | MX450 CUDA execution and reference fixture verified |
| M14 | FEM soft bodies | PASS (native CUDA) | MX450 CUDA execution and reference fixture verified |
| M15 | Cloth/deformables | PASS (native CUDA) | MX450 CUDA execution and reference fixture verified |
| M16 | Blast destruction | PASS | Independent SDK build/test and native CPU-portable ABI path verified; CUDA-only features remain backend-scoped |
| M17 | Flow/volumetrics | PASS (Windows Vulkan) | MX450 pipeline creation, 60-frame GPU execution, synchronized NanoVDB readback, repeat run, and reference fixture verified |

M8–M12 are green and verified in native WSL and scalar browser WASM. M13–M15 remain backend-scoped CUDA features rather than scalar-WASM claims. M17's successful native Flow oracle now activates WebGPU Phase 0; no WebGPU physics behavior is claimed yet.
M16 native fracture follow-up: `tests/native/blast_fracture_smoke.cpp` proves deterministic asset creation, radial damage, fracture application, split, and actor deactivation against the release SDK (`generated_bonds=1`, `split_count=2`). Blast C ABI/WASM remains a separate boundary.
M16 ABI follow-up: native-only `pxwBlastCreateTwoChunkAsset`, `pxwBlastApplyRadialDamage`, and `pxwBlastDestroyAsset` pass deterministically; scalar WASM remains capability-gated rather than claiming an unlinked Blast SDK.
M16 build integration follow-up: the root CMake now has an opt-in `PXW_ENABLE_BLAST_NATIVE` target and verified `blast_c_api_native` smoke; scalar WASM remains excluded until an independently linked Blast SDK target exists.
