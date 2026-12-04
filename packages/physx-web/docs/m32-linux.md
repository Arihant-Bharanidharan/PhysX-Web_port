# M32 Linux x86-64 qualification route

Linux uses the existing CMake/native PhysX source, unchanged browser WGSL and
WASM paths, and the same npm package. `scripts/m32_linux_verify.sh` runs a
targeted native CPU simulation, strict TypeScript, package build, package
contract checks and the lossless delivery selftest. It limits native build
parallelism to two by default (maximum four). The script does not install
drivers or change system settings.

Prerequisites: Linux x86-64, GCC or Clang, CMake, Ninja, Node.js 20 or newer,
and the package's local dependencies (`npm ci` in `packages/physx-web` if
needed). A native Linux Emscripten `emcmake` installation is required for the
optional WASM rebuild. Set `PXW_REQUIRE_WASM=1` to fail if it is unavailable.
Native CUDA requires a compatible NVIDIA GPU, driver and toolkit and is not
qualified by this CPU/package script.

```sh
PXW_CMAKE=cmake PXW_JOBS=2 bash scripts/m32_linux_verify.sh
```

`PXW_BUILD_DIR` and `PXW_WASM_BUILD_DIR` can point to existing build directories
to avoid redundant compilation. The script reports WSL2 explicitly when it
detects the Microsoft kernel. WSL2 success is not bare-metal Linux GPU
qualification. A compatible Linux browser must separately run the browser
WebGPU/WASM gates on its actual adapter.

## M31.C WSL2 build record (2026-12-03)

The December 3 CUDA failure below was a sandboxed WSL invocation and driver
state snapshot from that run. It was superseded on December 4 after WSL access
was restored; no host driver was modified.

The Node-API PhysX addons were built from committed native source at
`47cee8883d6ae43d4caa9de037d034991fbd63a8` using Debian WSL2, GCC 12.2,
CMake 3.25.1, Ninja 1.11.1 and Node 22.4.0. The CPU addon was installed in a
fresh npm consumer; `PHYSX_NATIVE_NODE_SDK_PASS` settled a box at
`y=0.499996` and verified checkpoint restore without `nativeHost` injection.
The CUDA addon and `libPhysXGpu_64.so` were also built; a build-only CUDA
architecture override targeted `sm_75` (MX450). The packaged SDK correctly
fell back to CPU when WSL's CUDA initialization failed.

The Linux scalar WASM artifact was rebuilt from clean committed HEAD
`e223708129396190cf62a71778eb1a3a1d2400df` with emsdk 3.1.74 (472 Ninja
compile/link actions; bundled Node 24.19.0). It was installed from a fresh npm
tarball under Node 22.4.0 and the package quickstart executed as `cpu-wasm`,
settling the body at `y=0.49999994`. SHA-256: JS
`99f1c8a2e2a713b19beebaaa3507911478c95d07de3bf5cfe0b3866df290de3a`; WASM
`087ca64c925b0fd323ef75e0af043a45258efda7c882e45e78da6e47d1134aab`.

In that December 3 run, the TChem test compiled but reported
`CUDA driver version is insufficient for CUDA runtime version`, WSL NVML was
unavailable, and Windows `nvidia-smi.exe` reported the MX450 as lost.

### Final M31.C closure update (2026-12-04)

Under Debian WSL2, Node 22.4.0, and the MX450 (driver 617.14, compute
capability 7.5), a fresh package tarball consumer auto-loaded the packaged
PhysX CUDA addon without `nativeHost`, completed falling-body simulation and
checkpoint restore, and exercised the packaged TChem CUDA device-buffer ABI.
The same consumer passed TChem CPU SimpleSurface rates and coverage evolution,
CUDA numerical parity, explicit transfer accounting, and CUDA-event telemetry.
The final package verifier passed 18/18 checks. These results qualify Debian
WSL2 only; bare-metal Linux, Linux browser WebGPU, other Node ABIs, and other
physical GPU configurations remain unqualified.
