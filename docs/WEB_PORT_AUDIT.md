# PhysX-Web M0 audit

Audited upstream revision: `da950a3537927784951853c66618036f332ca0ce` (PhysX 5.11.0), cloned from `NVIDIA-Omniverse/PhysX`. The C++ SDK is under `physx/`; its CMake entry point delegates component and platform target construction to `physx/source/compiler/cmake/`.

## M0 component graph

`PxFoundation -> PxPhysics -> PxScene -> PxRigidStatic/PxRigidDynamic -> simulate/fetchResults` requires `PhysXFoundation`, `PhysX`, low-level solver/broadphase targets, `PhysXExtensions` (for `PxCreatePlane` and `PxCreateDynamic`), and a material. CUDA/GPU projects, snippets, PVD runtime, cooking, vehicles, deformables, Blast, and Flow are disabled by the top-level M0 CMake configuration.

## Platform audit

| Area | M0 decision | Evidence / rationale |
| --- | --- | --- |
| Compiler and OS checks | A | `PxPreprocessor.h` maps `__EMSCRIPTEN__` to the Linux/Unix family and defines `PX_EMSCRIPTEN`. |
| SIMD | B | M0 explicitly defines `PX_SIMD_DISABLED` and omits `-msimd128`, selecting upstream scalar paths consistently. Add Wasm SIMD only after a passing scalar build. |
| Atomics / mutex / threads | C | `FdUnixAtomic.cpp` and `FdUnixThread.cpp` already branch for Emscripten. M0 uses synchronous simulation and no dispatcher; pthreads are not enabled. |
| Timers | A | Foundation's Unix time implementation is selected by the existing Unix platform path. |
| Aligned allocation | A | Foundation allocator path is used unchanged through `PxDefaultAllocator`. |
| Filesystem | D | M0 has no cooking, serialization, or file I/O path. Emscripten build sets `FILESYSTEM=0`. |
| Sockets / PVD transport | D | PVD runtime is disabled (`PX_BUILDPVDRUNTIME=OFF`); no transport is silently substituted. |
| Dynamic libraries | D | CPU-only build sets `PX_GENERATE_GPU_PROJECTS=OFF`; GPU module loading is out of M0. |
| CUDA | D | Explicitly disabled. |
| Debug break/assert | B | Browser assertion behavior is supplied by Emscripten; diagnostics come through the standard error callback. |

## M0.1 toolchain evidence

- Emscripten 6.0.9, CMake 4.2.0-rc3, and Ninja 1.13.2 were installed at `D:\dev\emsdk`.
- `em++ hello.cpp -O0 -o hello.html` produced a 15,109-byte WASM smoke artifact.
- Emscripten 6.0.9 (Clang 24) stopped on new lifetime-safety diagnostics and an overload ambiguity. The M0 build is pinned to Emscripten 3.1.74 (Clang 20), installed and activated from the official SDK archive.
- The detected MinGW 6.3 native compiler is unusable: `cc1plus.exe` exits with `0xC0000135` even for the throwaway hello-world compile. Visual Studio Build Tools installation failed before tool installation because its bootstrapper could not update the locked/space-constrained `C:\Program Files (x86)\Microsoft Visual Studio\Installer` location.

## Required upstream patches

1. `include/foundation/PxMath.h`: exclude Linux ELF `.symver` assembly for `PX_EMSCRIPTEN`; WebAssembly has no ELF symbol-versioning directive.
2. `source/foundation/FdTempAllocator.cpp`: make the `sizeof(Chunk)` operand explicitly `PxU32`, selecting the intended 32-bit `PxHighestSetBit` overload on wasm32.
3. `source/foundation/unix/FdUnixThread.cpp`: make `yieldProcessor` a no-op under Emscripten; WebAssembly has no x86 `pause` instruction and M0 uses zero worker threads.
4. `source/foundation/unix/FdUnixSocket.cpp`: include Emscripten's `<poll.h>` rather than its warning-producing compatibility `<sys/poll.h>` wrapper.
5. `source/geomutils/src/GuAABBTree.cpp`: choose the existing scalar AABB-tree fallback under Emscripten unless SIMD is explicitly enabled; Emscripten defines the Intel-family compatibility macro even in this scalar configuration.
6. `source/foundation/unix/FdUnixMutex.cpp`: omit Linux mutex-priority attributes under Emscripten; its pthread implementation supports normal recursive mutexes but not priority-ceiling attributes.

7. `source/lowlevelaabb/src/BpBoxPruningKernels.h`: honor `PX_SIMD_DISABLED` before selecting the x86 SSE intrinsic branch. Emscripten 3.1.74 accepts the SSE compatibility headers with `-msimd128 -msse2`, but WASM must not select the literal x86 branch by `PX_INTEL_FAMILY` alone.

The web integration layer also removes stale Linux-only include directories from the `PhysXFoundation`, `PhysXCommon`, `LowLevel`, `LowLevelAABB`, `LowLevelDynamics`, `SceneQuery`, `SimulationController`, `PhysXExtensions`, `PhysXPvdSDK`, and `PhysX` targets. The corresponding generic source directories already supply these headers; the stale paths do not exist in the checked-out tree and are rejected by CMake on the Windows-hosted Emscripten build. The SIMD web configuration adds only `-msimd128 -msse2`; native compiler flags are unchanged.

The first three, fifth, and sixth are platform-guarded and have no native behavioral impact; the fourth retains the same poll API. Rebase risk is low but these are upstream-source modifications and should be proposed upstream once M0 is validated.

## Current blockers

Windows-native compilation remains blocked by the missing usable Windows C++ compiler, but the supported native baseline is WSL Debian with CMake's portable `Threads::Threads` host link dependency. The WSL native test and browser WASM test both passed 300 real PhysX steps: y=10 to y=0.500 contact at frame 90, then stable zero velocity through frame 270. The release artifacts are `physx-web.js` (14,509 bytes) and `physx-web.wasm` (2,822,538 bytes).
