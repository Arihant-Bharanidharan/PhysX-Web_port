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

On the development laptop, Debian WSL2 native PhysX CPU and package checks
passed using Linux CMake 3.31.6 and a SHA-256-verified portable Linux Node
22.4.0 runtime. The distribution's installed Node 18.20.4 is below the
package's declared `>=20` requirement. Linux `emcmake` was unavailable, so a
Linux-hosted WASM rebuild was skipped. No bare-metal Linux, Linux CUDA, or
Linux browser WebGPU qualification is claimed.
