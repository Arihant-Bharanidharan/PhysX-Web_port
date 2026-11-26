# PhysX-Web platform boundary

M0 uses upstream's existing Emscripten-aware Unix code path (`PX_EMSCRIPTEN`) with the CPU-only build switches in the repository root CMake entry point. No PhysX solver or collision code is duplicated here.

`PxPreprocessor.h`, `FdUnixAtomic.cpp`, `FdUnixThread.cpp`, and the Unix SIMD/FPU headers already contain Emscripten branches. Any later browser-specific service replacement belongs in this directory, not in solver code. M0 deliberately uses a zero-worker `PxDefaultCpuDispatcher`; upstream executes its tasks directly in that mode, so it does not require Emscripten pthread support.

## Backend capability boundary

`bindings/typescript/backend-capabilities.ts` defines one report contract for `cpu-wasm`, `native-cuda`, and `webgpu`. The browser WebGPU provider is the first implementation; it reports only capabilities detected and exercised. Native CPU/CUDA reporting is not yet wired into a common runtime API, so this contract must not be mistaken for a complete cross-backend capability matrix. Unsupported features remain explicit and cannot silently fall back to JavaScript physics. After M18's browser differential gate passed, WebGPU now reports `supportsWebgpuBroadphase=true` and the bounded `aabb-broadphase` feature. This is an AABB candidate-generation capability over extracted PhysX WASM actor bounds; it does not claim to replace the normal `PxScene::simulate` CPU broadphase.

### M28–M30 capability status (final verified HEAD `19e3a36…`)

The capability contract is exercised across three more milestones from the final committed source on the real `intel/gen-12lp` WebGPU adapter, with no JavaScript physics fallback and no hidden CPU mirror:

- **M28** exposes bounded user WGSL kernels through a capability-based, versioned ABI: read-only authoritative views, private staged contributions, and trusted fixed-order apply. Kernel capabilities are reported only where the gate exercises them. A structural bounded validator is used in place of a full WGSL parser (DEPENDENCY BLOCKER, explicitly scoped).
- **M29** exposes bounded region/provider capabilities: an integrity-checked HTTP/HTTPS region provider, engine-owned memory accounting, and identity-preserving migration. Cross-region FEM assembly and the inactive `LOW_FREQUENCY`/`BACKGROUND`/`FULL_RESIDENT` policies remain explicitly unsupported, as does total browser GPU/driver memory (a platform constraint, not observable from JS).
- **M30** exposes bounded fluid capabilities: fixed-iteration deterministic pressure projection, bounded MacCormack advection, and O(1) tile-table sparse lookup. General chemistry, cross-vendor bitwise identity, and native NVIDIA Flow comparison remain explicitly unsupported.

These are bounded, WebGPU-only capabilities. Native CPU/CUDA reporting still does not produce a complete cross-backend feature matrix, so this contract must not be read as a full matrix. Every unsupported feature remains explicit and cannot silently fall back to JavaScript physics. The honest per-limitation classification is in `M28_VERIFICATION_REPORT.md`, `M29_VERIFICATION_REPORT.md`, `M30_VERIFICATION_REPORT.md`, and `DETERMINISM_EVIDENCE.md`.

Final committed-source gate evidence (HEAD `19e3a36…`, all real WebGPU on `intel/gen-12lp`, run sequentially with terminal markers and exit 0): `M28_USER_WGSL_PHYSICS_PASS` 37/37 (`D:/TEMP/final2-m28.log`), `M29_STREAMING_WORLDS_PASS` 50/50 via Edge (`D:/TEMP/final4-m29-edge.log`), `M30_NAVIER_STOKES_FLUIDS_PASS` 49/49 via Chrome (`D:/TEMP/final2b-m30.log`). Supporting gates: `M30_FLUID_NUMERICS_PASS` (bounded MacCormack), `VERIFY_FLUID_EXTENSIONS_PASS` 23 checks under plain `node` (`D:/TEMP/final-extensions3.log`), `M29_DISTRIBUTED_WORLD_PASS` 7/7 (`D:/TEMP/final-distributed.log`), `PHYSX_M30_CHEMISTRY_STATUS_PASS` (status only), and mixed-world determinism 9/9 (`D:/TEMP/mxw-run1.log`). Gate isolation is INCOMPLETE with no terminal marker (`D:/TEMP/gate-iso-final.log`, exit 1) and is not cited as PASS.

The first WebGPU probe is `examples/webgpu-compute/`. It requests an adapter/device, reports adapter features and selected limits, writes one input value, dispatches one WGSL increment, waits for queue completion, and maps the GPU-written value back to CPU memory. It checks successful compute, captures an intentional validation error, and observes device loss during deliberate teardown. This smoke test is not a physics milestone pass.

M18 broadphase validation is in `examples/webgpu-broadphase/`. It exercises the bounded pairwise-AABB provider against actor-level world AABBs extracted from the PhysX scalar WASM C ABI, compares synchronized browser-GPU results with the CPU reference, and verifies that the existing PhysX WASM CPU simulation remains usable when the WebGPU device is destroyed. Pair output is read back for differential validation; the ordinary `PxScene::simulate` path still uses its internal CPU broadphase.
