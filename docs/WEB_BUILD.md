# Building PhysX-Web M0

The checkout is at `D:\physx-web`; all build folders below also remain on `D:`. The WASM build was validated on this host with Emscripten 3.1.74, CMake 4.2.0-rc3, and Ninja 1.13.2 under `D:\dev\emsdk`. The native baseline was validated in WSL Debian using portable CMake 3.31.6 at `D:\dev\cmake-3.31.6-linux-x86_64`.

## Prerequisites

Install a C++ build toolchain with CMake 3.21+ for the native baseline. Install the [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html) and activate it in the shell:

```powershell
git clone https://github.com/emscripten-core/emsdk.git D:\dev\emsdk
cd D:\dev\emsdk
.\emsdk install 3.1.74
.\emsdk activate 3.1.74
.\emsdk_env.ps1
```

M0 deliberately passes `PX_GENERATE_GPU_PROJECTS=OFF` and does not enable Emscripten pthread flags or `-msimd128`.

## Native baseline

```powershell
wsl.exe -d Debian -- bash -lc "/mnt/d/dev/cmake-3.31.6-linux-x86_64/bin/cmake -S /mnt/d/physx-web -B /mnt/d/physx-web/build/native-wsl -G Ninja -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF"
wsl.exe -d Debian -- bash -lc "/mnt/d/dev/cmake-3.31.6-linux-x86_64/bin/cmake --build /mnt/d/physx-web/build/native-wsl --target falling_box_native -j 2"
wsl.exe -d Debian -- bash -lc "/mnt/d/physx-web/build/native-wsl/falling_box_native"
```

The test makes a PhysX foundation, physics instance, scene, plane, and dynamic box; it advances 300 steps at `1/60`, reports each 30th frame, destroys the world, then repeats the lifecycle once.

## WASM artifact and browser example

```powershell
emcmake cmake -S D:\physx-web -B D:\physx-web\build\wasm -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF
cmake --build D:\physx-web\build\wasm --target physx_web_wasm
cd D:\physx-web
python -m http.server 8080
```

Open `http://localhost:8080/examples/falling-box/`. The browser console and page should show `PhysX-Web initialized.` followed by sampled positions and linear velocities. The C ABI uses opaque integer handles and copies state only on request.

## Differential validation

The validated native and browser traces agree at frames 0, 30, 60, 90, 120, 150, 180, 210, 240, and 270. In both, the body falls from y=10 to y=0.500 at frame 90 and remains there with zero linear velocity through frame 270.

## Known M0 limitations

- The supplied wrapper is intentionally narrow: world creation, a plane, a dynamic box, stepping, transform reads, and destruction.
- No renderer, WebGPU, PVD transport, CUDA, pthreads, cooking, scene-query API, or serialization support is enabled.
