# PhysX-Web platform boundary

M0 uses upstream's existing Emscripten-aware Unix code path (`PX_EMSCRIPTEN`) with the CPU-only build switches in the repository root CMake entry point. No PhysX solver or collision code is duplicated here.

`PxPreprocessor.h`, `FdUnixAtomic.cpp`, `FdUnixThread.cpp`, and the Unix SIMD/FPU headers already contain Emscripten branches. Any later browser-specific service replacement belongs in this directory, not in solver code. M0 deliberately uses a zero-worker `PxDefaultCpuDispatcher`; upstream executes its tasks directly in that mode, so it does not require Emscripten pthread support.

## Backend capability boundary

`bindings/typescript/backend-capabilities.ts` defines one report contract for `cpu-wasm`, `native-cuda`, and `webgpu`. The browser WebGPU provider is the first implementation; it reports only capabilities detected and exercised. Native CPU/CUDA reporting is not yet wired into a common runtime API, so this contract must not be mistaken for a complete cross-backend capability matrix. Unsupported features remain explicit and cannot silently fall back to JavaScript physics. After M18's browser differential gate passed, WebGPU now reports `supportsWebgpuBroadphase=true` and the bounded `aabb-broadphase` feature. This is an AABB candidate-generation capability over extracted PhysX WASM actor bounds; it does not claim to replace the normal `PxScene::simulate` CPU broadphase.

The first WebGPU probe is `examples/webgpu-compute/`. It requests an adapter/device, reports adapter features and selected limits, writes one input value, dispatches one WGSL increment, waits for queue completion, and maps the GPU-written value back to CPU memory. It checks successful compute, captures an intentional validation error, and observes device loss during deliberate teardown. This smoke test is not a physics milestone pass.

M18 broadphase validation is in `examples/webgpu-broadphase/`. It exercises the bounded pairwise-AABB provider against actor-level world AABBs extracted from the PhysX scalar WASM C ABI, compares synchronized browser-GPU results with the CPU reference, and verifies that the existing PhysX WASM CPU simulation remains usable when the WebGPU device is destroyed. Pair output is read back for differential validation; the ordinary `PxScene::simulate` path still uses its internal CPU broadphase.
