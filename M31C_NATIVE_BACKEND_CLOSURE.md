# M31.C Native Backend Closure Evidence

**Final result: PASS within qualified scope.** M31.C is qualified on Debian
WSL2, Node 22.4.0, and the available MX450 (driver 617.14, compute capability
7.5). Bare-metal Linux, other Node ABIs, and other GPU/driver combinations
remain unqualified. M31.B frame-pacing remains PARTIAL; M33 remains deferred.

### Final packaged closure run

The final integrated checkout was `0bfb1aeabaaae1ddfc287e4474a8d55b2c6ff15a`
before this local reunification commit. It preserves the three protected dirty
PhysX files listed below.

- Strict TypeScript passed under Debian WSL2 Node 22.4.0.
- A fresh Linux package build included the PhysX CPU/CUDA addons, TChem
  CPU/CUDA addons, and `libPhysXGpu_64.so`.
- `npm run verify` passed 18/18 package checks.
- `npm run verify:tchem-native` packed the package, installed that tarball in a
  temporary clean consumer, and exercised it without source-tree imports.
- The packaged PhysX SDK auto-selected `native-cuda` with no `nativeHost`
  injection, settled a box at y=0.49999889731407166, and restored a checkpoint.
- The same consumer passed TChem SimpleSurface rates and coverage evolution,
  the CUDA device-buffer numerical parity fixture, zero implicit C ABI
  transfers during resident calls, explicit byte accounting, and CUDA-event
  telemetry. Two fresh packed-consumer runs each reported one completed CUDA
  timing sample: 1.217120051 ms and 1.524096012 ms. These are single-sample
  observations, not a throughput benchmark. Explicit staging measured 5,376
  bytes host-to-device and 67,488 bytes device-to-host per fixture; resident
  execution added zero implicit transfer bytes. The consumer emitted
  `PHYSX_TCHEM_TYPES_PACKAGED_PASS`,
  `PHYSX_NATIVE_NODE_SDK_PASS`,
  `PHYSX_TCHEM_NODE_SDK_PASS`, and
  `PHYSX_TCHEM_CUDA_NODE_SDK_PASS`.
- Independent read-only source review found no blocking issue in ownership,
  Node-only loader isolation, or facade routing. It identified stale native
  qualification text in the registry; that record and the derived counts have
  been corrected.
- The committed-source Linux scalar Emscripten 3.1.74 build and the native
  Linux CPU path remain qualified under Debian WSL2 as documented below.

### Native artifact provenance

- PhysX Node-API CPU/CUDA addons and the GPU runtime sidecar came from the
  existing Linux build under `build/m31c-cuda-addon-clean/native`. The native
  binding source was built from the isolated committed PhysX worktree at
  `47cee8883d6ae43d4caa9de037d034991fbd63a8`; the Node-API binding sources
  were checked against integrated HEAD `0bfb1aeabaaae1ddfc287e4474a8d55b2c6ff15a`.
- TChem Node-API addons were built by `scripts/build-tchem-node-addon.sh` from
  the tracked C ABI and Node-API binding, using Node 22.4.0 headers, GCC 12.2,
  CUDA Toolkit 11.8, TChem v2.2.1
  (`7ac5f7e84fc3ddab2abf4a7f8d074237b38d18cb`), Kokkos 3.7.01
  (`5ad609661e570ba6aa7716a26a91cb67d559f8a2`), and Tines
  (`a718f2c67e9e77059ccf39558846f69e18fa9737`). CUDA code targeted sm_75.
- Artifact SHA-256:

  | Artifact | SHA-256 |
  |---|---|
  | `physx_native_cpu.node` | `48aae96901a2a1322da6599074fec630342a551e7459f8d859c51693303d7f68` |
  | `physx_native_cuda.node` | `d3db350cdc2989a8467fd6147144918071569af96b227cb10ae92c5f0a8644ba` |
  | `libPhysXGpu_64.so` | `7af8486beaad8f0cefa7e46524da6bb6911dcc71ed36d69bb3511eb1a672e815` |
  | `physx_chemistry_cpu.node` | `a0c8476e1ce14c68eaa51632a8b9edb7126ec0028e7b977f57f87de9c4997321` |
  | `physx_chemistry_cuda.node` | `5d153ed4cc77614cee3f67ac422ef6af2d7793d9f144db28e503d9e324ac53f0` |

No full legacy regression, bare-metal Linux qualification, push, or publication
was performed.

### Historical snapshot from the earlier closure attempt

The sections below preserve the earlier evidence as recorded at HEAD
`201863246ff74308f57aaa5a93f89d933686b261`. The old PARTIAL result and blockers
were superseded by the final packaged closure run above.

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

## Mandatory blockers recorded in the historical snapshot (superseded)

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

Those blockers kept M31.C **PARTIAL** at the historical snapshot. HYPERSTREAM
remains frozen, M33 stays deferred, and no publication was performed.
