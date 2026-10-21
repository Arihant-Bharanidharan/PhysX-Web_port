# M13–M17 capability audit

This records the current boundary without claiming unsupported browser implementations.

Native CUDA bring-up is now verified against the actual host: GeForce MX450, driver 572.70, compute capability 7.5, and WSL `libcuda.so.1`. CUDA 12.8 compiler/runtime development packages are installed; PhysX GPU kernels and `PhysXCudaContextManager` build for SM75, and `tests/native/cuda_context_smoke.cpp` reports a valid context. See `docs/CUDA_BACKEND.md`; no CUDA-only scalar-WASM fallback is claimed.

The shared capability boundary is now exposed as `pxwGetBackendCapabilities()`: CPU is bit 0, native CUDA is bit 1, and WebGPU is bit 2. Scalar WASM reports CPU only (`capabilities=1`); CUDA-only PhysX features are not emulated.

- M13 PBD: GPU-backend-dependent. PhysX 5.11 exposes `PxPhysics::createPBDParticleSystem(PxCudaContextManager&, ...)`. The API/data-model boundary is preserved for the future CUDA/WebGPU backend; scalar WASM correctly reports no CUDA capability and does not fake particle execution.
- M14 FEM: GPU-backend-dependent. `PxPhysics::createDeformableVolume(PxCudaContextManager&)` remains deferred behind the capability boundary.
- M15 cloth/deformables: GPU-backend-dependent. `PxPhysics::createDeformableSurface(PxCudaContextManager&)` remains deferred behind the capability boundary.
- M16 Blast: the Blast SDK is present under `blast/`, but it is not part of the top-level CMake targets, world ownership model, or browser export list. Integration requires a separate allocator/collision bridge and WASM-compatible build audit. The Bookworm host build now emits the release SDK libraries, and `tests/blast_native_smoke.cpp` constructs the public empty asset in-place (`asset_bytes=112`, `scratch_bytes=16`) against `libNvBlast.so`; this is native construction evidence, not yet a C ABI/browser integration.
- M17 Flow: the vendored `flow/` tree contains tooling/shader sources, not a runtime target wired to the C ABI. A browser implementation requires a runtime library and WebGL/WebGPU resource boundary that is not present in this build.

Build evidence from this workspace: narrowly scoped CRLF normalization gets Flow through dependency acquisition/project generation. After the Debian WSL upgrade to Bookworm and installation of the required X11/OpenGL development headers, `flow/build.sh` completes both debug and release SDK builds. The shader compiler/tool smoke binaries load successfully; the headless CPU editor reaches Flow grid initialization but crashes in the WSL headless runtime, so native lifecycle validation remains open. Blast’s explicit `OMNI_REPO_BUILD_NO_DOCKER=1` path now builds the release SDK libraries. The bundled UnitTests target builds with the scoped `-no-pie` link override required by Debian Bookworm’s system PIE default and passes all 77 enabled tests (8 upstream-disabled). No fake browser fallback is claimed.

Blast’s generated `_repo/repo.log` identifies the default failing action as `omni.repo.build.relaunch_in_docker`, invoking `_build/host-deps/linbuild/linbuild.sh`; this classifies Docker as NVIDIA’s reproducible build environment wrapper, not evidence that the Blast runtime itself requires Docker. The no-Docker host path is now proven viable for the SDK libraries and test suite; native Blast lifecycle/C ABI work remains to be added as the next integration gate.
Native CUDA follow-up: the GPU-scene smoke and deterministic CPU-vs-CUDA dynamic-box comparison both pass; scalar WASM remains CPU-only.
Native CUDA API probe now calls the actual PhysX 5.11 entry points and reports `pbd=available fem_volume=available deformable_surface=available` with a valid CUDA context. This is native API availability evidence only; no scalar-WASM execution is claimed.
