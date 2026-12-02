# M31.C Native Backend Closure Evidence

**Current result: PARTIAL.** No `PHYSX_M31_C_ABSOLUTE_PASS` marker is emitted.
This record covers the native and Linux checks performed for the current
closure attempt; it does not repeat C1, C2, Cantera surface kinetics, or C7.

## Checkout and WSL2

- Integrated HEAD: `201863246ff74308f57aaa5a93f89d933686b261`.
- Protected local PhysX edits remain present in `PxVecMathAoSScalarInline.h`,
  `CmPriorityQueue.h`, and `GuEPA.cpp`; none was modified by these checks.
- Sandboxed `wsl.exe` initially returned `Wsl/E_ACCESSDENIED`. An elevated
  WSL invocation succeeded, listed the registered distributions, and launched
  Debian. This locates the access failure in the Codex sandbox boundary rather
  than a broken WSL installation. No distribution, driver, or host GPU setting
  was changed.
- Debian runs kernel `6.6.87.2-microsoft-standard-WSL2`, GCC/G++ `12.2`, and
  CMake `3.25.1`. NVIDIA reports GeForce MX450, compute capability `7.5`,
  driver `617.14`.

## Native PhysX CPU lifecycle

The C ABI implementation and lifecycle/falling-body test translation units
were compiled from the clean detached source worktree at the integrated HEAD,
using that checkout's generated CMake compile flags. To reuse existing native
artifacts as requested, linking used the Linux PhysX archives under
`build/native-wsl-trace/`; those archives were built on 2026-10-26 from
committed PhysX source, before the three protected local edits. This was a
targeted source compile and lifecycle run, not a full clean rebuild of all
PhysX targets.

- `multi_body_lifecycle_native`: exit `0`; exercised invalid handles, create
  and destroy, 100-body stepping, and slot reuse.
- `falling_box_native`: exit `0`; the body settled at `y=0.500` by frame 90
  and remained there through frame 270.

This qualifies those native CPU paths in Debian WSL2. It does not qualify
bare-metal Linux, a packaged Node native addon, or automatic SDK host loading.

## CUDA device execution smoke

With `nvidia-smi` showing `0 MiB` used and `0%` utilization before the run, the
existing local `cuda_cpu_compare_smoke` executable completed a real PhysX CPU
and CUDA simulation:

```text
cpu_cuda_compare cpu_ok=true gpu_ok=true cpu_y=0.013251 gpu_y=0.013251 delta=0.000000
```

The executable resolved the WSL NVIDIA driver, PhysX GPU libraries, and CUDA
runtime. Its on-disk build provenance is not tied to this integrated HEAD, so
this is evidence that the MX450 executes the existing CUDA path under WSL2,
not committed-source CUDA integration or unified SDK support. Bare-metal Linux
and other NVIDIA hardware remain unqualified.

## Linux build and package checks

- Strict TypeScript passed after capability-registry synchronization.
- A fresh Linux-side package build emitted `61` export targets to an isolated
  output directory. The package tarball installed in an isolated Debian
  consumer, and the public WASM quickstart completed: a sphere settled at
  `y=0.49999994` on `cpu-wasm`.
- The isolated package-integrity gate passed `16/16` checks, including export
  targets, byte-identical vendor files, browser-entry hygiene, exact chemistry
  masks, and explicit capability citations. The fresh npm-compatible tarball
  is `9,576,400` bytes with SHA-256
  `6cd3e90d0a2632d2a926a817951c7bacb138f8b91be8a64e0bc42abae85c9b2f`.
- That WSL image provides Node `18.20.4`, while `physx-web@0.1.0` declares
  Node `>=20`. The run is a compatibility smoke, not qualification of the
  supported Linux Node runtime.
- The installed `/mnt/d/dev/emsdk` tree is Windows-only: its compiler and tools
  resolve to `.exe` files, the Linux `clang`/`emcc` binaries are absent, and
  its `.emscripten` configuration points to Windows executables. No Linux
  Emscripten toolchain was installed. A Linux Emscripten build therefore
  remains unqualified.
- No bare-metal Linux machine was available. WSL2 results are labeled as
  WSL2-only and are not treated as bare-metal certification.

## Mandatory blockers still open

- The unified `native-session` path still requires a caller-injected
  `nativeHost`; the standalone CUDA smoke is not a public SDK execution path.
- The native CUDA device-pointer chemistry ABI is not implemented. Bit `0x2000`
  is not defined in the C header, and the current CUDA chemistry binding uses
  host SoA buffers.
- CUDA-event execution timing is not implemented. Unsupported device execution
  time remains `null`; queue or host completion is not substituted.
- Reconstruction telemetry has CPU-side invocation timings and allocation
  estimates, but no verified per-pass GPU execution timing.
- TChem `SURFACE_KINETICS` is still unavailable. The verified Cantera
  Interface/`ReactorSurface` API is a separate Node route and does not close
  the TChem C ABI capability.
- Linux Emscripten committed-source qualification and bare-metal Linux
  qualification remain open.

These blockers keep M31.C at **PARTIAL**. HYPERSTREAM remains frozen, M33 stays
deferred, and no publication was performed.
