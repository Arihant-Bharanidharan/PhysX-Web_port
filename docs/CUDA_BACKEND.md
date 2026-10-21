# Native CUDA backend bring-up

## Current detection

Captured in Debian 12 (Bookworm) WSL on 2026-09-22:

- GPU: NVIDIA GeForce MX450
- Driver: 572.70
- Compute capability: 7.5
- Driver API: `libcuda.so.1` is present under `/usr/lib/wsl/lib`
- CUDA toolkits: Debian Bookworm CUDA 11.8 plus NVIDIA CUDA 12.8 compiler/runtime development packages (`/usr/local/cuda-12.8/bin/nvcc` 12.8.93)

## Upstream PhysX probe

The real upstream GPU configuration was attempted without changing the CPU build:

```bash
cmake -S physx -B build/native-cuda-probe \
  -DPX_GENERATE_GPU_PROJECTS=ON \
  -DPX_GENERATE_GPU_STATIC_LIBRARIES=OFF \
  -DPX_BUILDSNIPPETS=OFF \
  -DPX_BUILDPVDRUNTIME=OFF \
  -DCMAKE_CUDA_ARCHITECTURES=75 \
  -DCMAKE_BUILD_TYPE=Release
```

Before toolkit installation it stopped during CMake's CUDA language detection with:

```text
Failed to find nvcc.
Compiler requires the CUDA toolkit. Please set the CUDAToolkit_ROOT variable.
```

The CUDA 12.8 probe completes successfully with `-DCMAKE_CUDA_COMPILER=/usr/local/cuda-12.8/bin/nvcc -DCUDAToolkit_ROOT=/usr/local/cuda-12.8 -DCMAKE_CUDA_ARCHITECTURES=75`. PhysX GPU kernels, `PhysXCudaContextManager`, and `libPhysXGpu_64.so` all build, linking the real WSL CUDA driver and `CUDA::cudart`. The native context smoke reports `cuda_context_created=true cuda_context_valid=true`; the GPU-scene smoke creates an `eENABLE_GPU_DYNAMICS` scene and completes one step (`cuda_scene_created=true cuda_scene_step=true`) when linked against the matching CUDA 12.8 runtime. The deterministic CPU-vs-CUDA dynamic-box comparison also matches (`cpu_y=0.013251`, `gpu_y=0.013251`, `delta=0`). No CUDA-only feature is emulated, and scalar WASM remains CPU-only.

## Next valid step

Keep the scalar WASM capability boundary unchanged; do not lower PhysX's CUDA minimum. The native GPU scene and CPU-vs-CUDA comparison gates are now green.
The native CUDA feature probe also resolves and creates the PhysX 5.11 PBD, deformable-volume, and deformable-surface objects (`pbd=available fem_volume=available deformable_surface=available`), then releases them cleanly. These remain native GPU-backend gates, not scalar-WASM features.
