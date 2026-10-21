# M17 Flow Slang ABI audit

Audited artifact: `flow/external/slang/lib/libslang.so` from the vendored Flow dependency set.

Historical Bullseye result:

- ELF class: `ELF64`; machine: `Advanced Micro Devices X86-64`.
- Dynamic dependencies: `libstdc++.so.6`, `libm.so.6`, `libgcc_s.so.1`, `libc.so.6`, and `ld-linux-x86-64.so.2`.
- Required symbol versions include `GLIBC_2.33`, `GLIBC_2.34`, and `GLIBCXX_3.4.29`.
- On the pre-upgrade Bullseye WSL userspace, `ldd` reported those versions as unavailable and linking `nvflowshadercompiler` failed on the unresolved requirements.

Bookworm resolution and current evidence:

- Debian WSL is now Debian 12 (bookworm). No ELF editing, binary patching, or `LD_PRELOAD` workaround was used.
- After installing the narrow native build dependencies (`libx11-dev`, `libgl-dev`, `libxrandr-dev`, `libxinerama-dev`, `libxcursor-dev`, and `libxi-dev`), `cd flow && ./build.sh` completes successfully for both `debug_x86_64` and `release_x86_64`.
- The build produces `libnvflow.so`, `libnvflow_rtx.so`, `libnvflowext.so`, `libnvflowext_rtx.so`, `nvflowshadercompiler`, `nvflowshadertool`, and `nvfloweditor` under `flow/_build/linux-x86_64/{debug,release}`. Slang shader generation completes; the SPIR-V 1.3 messages are warnings, not link failures.
- A bounded headless CPU editor smoke reaches Flow grid initialization (`Initialized Flow Grid`) and exits cleanly with `--benchmark 1`; unsupported CPU shader dispatches are logged and skipped. The shader compiler/tool no-argument smoke binaries load and exit 0. Native runtime lifecycle validation is now PASS for bounded lifecycle/teardown, while actual CPU simulation remains unsupported without generated native CPU callbacks.
- Deterministic gdb reproduction (`nvfloweditor --headless --cpu --simonly`) reports SIGSEGV in the worker thread at a null call target: `NvFlowCPU::computePipeline_task` (`source/nvflowext/cpu/ComputePipelineCPU.cpp:74`), called by `NvFlowThreadPoolDefault::threadMain`; dispatch assigns `computePipeline_mainBlock_t` from `desc.bytecode.data` at line 109. This is a missing/null generated CPU shader callback or resource initialization defect, not a GLFW/display failure.
- The default Vulkan invocation has a separate SIGSEGV in `NvFlowVulkan::getSemaphoreExternalHandle` (`source/nvflowext/vulkan/DeviceVulkan.cpp:420`) through a null Vulkan function pointer. It is not evidence that the CPU path is valid.

This establishes that the old Slang ABI blocker was a Bullseye userspace issue, not a source/API defect. The remaining M17 work is a deterministic headless lifecycle test (or a display-backed test environment) and the project C ABI/WASM portability audit; CUDA/Vulkan-only behavior must remain out of scalar WASM.

CPU emission audit (2026-09-22): `source/nvflowshadercompiler/SlangCompiler.cpp` selects only `SLANG_SPIRV` for Vulkan and `SLANG_DXIL` for D3D12 (with HLSL/assembly debug variants). There is no native C++/CPU code-generation target in the checked-in compiler. The CPU backend therefore correctly requires an externally generated native callback and refuses GPU blobs; M17 remains partial until a real CPU emission backend is added.

GPU headless follow-up (2026-09-22): the first native GPU smoke reproduced a SIGSEGV at `NvFlowVulkan::getSemaphoreExternalHandle` from `EditorCompute.cpp:71` because the headless path probed an unavailable external-semaphore callback. The probe is now skipped for headless runs and guarded for interactive runs. A post-fix bounded GPU invocation no longer reproduces that null-call crash, but does not yet provide a completed GPU simulation result; native Flow GPU remains open pending a device/simulation trace.

WSL GPU capability audit (2026-09-22): `VK_LOADER_DEBUG=all nvfloweditor --standalone` enumerates only `llvmpipe (LLVM 15.0.6, 256 bits)` through `/usr/lib/x86_64-linux-gnu/libvulkan_lvp.so`; no NVIDIA Vulkan ICD is exposed in this Debian WSL session. This is an environment/driver virtualization limitation, not evidence of a Flow shader or pipeline failure. The native Flow GPU oracle cannot be completed in this session until a Vulkan-capable NVIDIA WSL/native Linux environment is available.
Follow-up capability check (2026-09-23): `nvidia-smi` sees `NVIDIA GeForce MX450, 572.70`, and CUDA works, but `/usr/lib/wsl/lib` contains no Vulkan loader/ICD and `/usr/share/vulkan/icd.d` still has only Mesa/llvmpipe manifests. Debian's available `nvidia-vulkan-icd` candidate is 615.71.09, not the mounted 572.70 host driver, so installing it would be an unverified driver mix and was not attempted.
Repair attempt (2026-09-23): the host now reports driver 617.14. Debian's 615.71.09 NVIDIA Vulkan userspace was installed and the ICD manifest now appears at `/usr/share/vulkan/icd.d/nvidia_icd.json`; WSL still reports `Failed to detect any valid GPUs in the current config`, and Flow's standalone path receives `device=0x0` before `getDeviceQueue`. The inapplicable DKMS packages were removed after their WSL kernel build stalled; Vulkan userspace remains configured. This confirms the remaining failure is the host/WSL Vulkan bridge, not a missing Flow build artifact.

The standalone harness now checks the device manager, device, queue, and returned instance before dereferencing them. With the current WSL bridge it exits diagnostically with `Flow standalone oracle unavailable: no Vulkan device` instead of crashing; this is a safety fix, not a passing GPU oracle.

Native Windows Vulkan audit (2026-09-23): `vulkaninfo --summary` successfully enumerates `NVIDIA GeForce MX450` as GPU1, vendor `0x10de`, device `0x1f97`, discrete device, Vulkan API `1.4.351`, NVIDIA driver `617.14`. The required hardware gate therefore passes on Windows. The supported `flow\\build.bat` path was then invoked directly; it stopped before project generation with `Unsupported Visual Studio version:` because no Visual Studio/MSVC installation is present. No Windows Flow binary or oracle was claimed from this attempt.
