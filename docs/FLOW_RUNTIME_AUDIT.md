# Flow runtime audit

## Deterministic reproductions

CPU path:

```bash
cd /mnt/d/physx-web/flow
export LD_LIBRARY_PATH=$PWD/_build/linux-x86_64/debug:$PWD/external/slang/lib:$LD_LIBRARY_PATH
gdb -q -batch -ex run -ex 'bt 8' --args ./_build/linux-x86_64/debug/nvfloweditor --headless --cpu --simonly
```

Result: deterministic `SIGSEGV` in a worker thread at a null call target. The first project frame is `NvFlowCPU::computePipeline_task` (`source/nvflowext/cpu/ComputePipelineCPU.cpp:74`), called by `NvFlowThreadPoolDefault::threadMain`; `computePipeline_dispatch` assigns `computePipeline_mainBlock_t` from `desc.bytecode.data` at line 109. The generated CPU shader callback/bytecode is null when the first dispatch occurs.

The crash is not caused by opening a GLFW window: the command is headless and CPU-selected, and Flow grid initialization succeeds first. The shader compiler/tool binaries load and exit cleanly, so this is a runtime resource/initialization defect after artifact generation.

The CPU dispatch now rejects a missing native callback and logs an explicit unsupported-path error instead of jumping through null. Rebuilt debug/release libraries contain this guard. The editor profiler also ignores unlabeled aggregate entries, preventing a second null-label crash. A bounded `--headless --cpu --simonly --benchmark 1` run now exits cleanly (`flow_cpu_bounded=pass`). CPU simulation remains explicitly unsupported until native CPU shader callbacks are generated and wired.

The default Vulkan invocation has a separate null function-pointer crash in `NvFlowVulkan::getSemaphoreExternalHandle` (`source/nvflowext/vulkan/DeviceVulkan.cpp:420`). A valid Vulkan device/context is therefore also required before claiming GPU runtime success.

Status remains M17 `PARTIAL`: native debug/release artifacts and bounded debug/release CPU lifecycle/teardown are green, but CPU shader execution and C ABI/WASM execution are not claimed.
The C ABI now exposes `pxwGetFlowCapabilities()`. Scalar native and WASM builds return `PXW_FLOW_NONE`, making the unsupported Flow shader boundary machine-readable instead of silently advertising execution.
