# M17 native Windows checkpoint

Checkpoint date: 2026-09-24

## Completed

- M13 PBD CUDA, M14 FEM CUDA, M15 deformable CUDA, and M16 Blast remain authoritative PASS.
- WSL CUDA configuration and the WSL Flow unsupported-device path were not changed.
- Native Windows Vulkan enumerates the required GPU: NVIDIA GeForce MX450, vendor `0x10de`, device `0x1f97`, driver `617.14`, Vulkan `1.4.351`.
- Visual Studio 2022 Build Tools 17.14.41 is installed and verified with MSVC 19.44.35229 x64 and MSBuild 17.14.60.
- Flow Debug and Release Windows artifacts were produced under `flow/_build/windows-x86_64/{debug,release}`.
- `flow/build.bat` now supports Build Tools discovery through standard VsWhere and `-products *`; this is a narrow compatibility fix.
- `flow/premake5.lua` suppresses MSVC C4756 for upstream intentional overflow constants; no physics code was changed.
- `StandaloneTest.cpp` has null guards and the standalone regression loop is scoped to 60 frames.

## Paused state

The native Release executable was launched as:

```bat
cd /d D:\physx-web\flow\_build\windows-x86_64\release
nvfloweditor.exe --standalone
```

It selected a valid native Windows Vulkan context and remained active in the real Flow simulation/readback loop. The run was stopped cleanly before completion to pause overnight; no Flow PASS or fixture was claimed.

## Resume commands

```bat
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat" -arch=x64
cd /d D:\physx-web\flow
"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\MSBuild\Current\Bin\MSBuild.exe" _compiler\vs2022\nvfloweditor\nvfloweditor.vcxproj /p:Configuration=release /p:Platform=x64 /v:minimal
cd /d D:\physx-web\flow\_build\windows-x86_64\release
nvfloweditor.exe --standalone
```

Next required evidence remains: complete 60-frame run, actual dispatch/readback samples, repeatability, `tests/gpu/reference/flow_mx450_reference.json`, then M17 PASS and WebGPU unlock.

## Runtime finding (2026-09-24)

The Windows process reached the real Flow simulation path and selected the MX450, but the 60-frame standalone run did not complete. Thread inspection showed one `nvfloweditor.exe` thread consuming more than ten minutes of CPU while remaining responsive, consistent with a busy-loop in the upstream Flow update/readback path. The process was stopped; no dispatch/readback PASS or fixture was claimed. The oracle now emits flushed per-frame begin/readback markers for the next bounded diagnosis run.

## Resume finding (2026-09-26)

- A one-frame instrumented run was externally bounded at 12 seconds and dumped before stop. Logs show initialization reaches `gridInterface.createGrid(...)` at frame 0 and stalls there; it has not entered simulation, queue submission, fence synchronization, or readback. This supersedes the earlier update/readback hypothesis.
- Dump and run artifacts: `build/diagnostics/flow-one-frame.dmp`, `flow-one-frame.stdout.log`, `flow-one-frame.stderr.log`, and `flow-one-frame.threads.json`.
- `flow/source/nvflowext/Grid.cpp` now has opt-in `FLOW_ORACLE_DIAGNOSTICS=1` markers around each operator initializer within `createGrid`, intended to identify the exact initializer. This patch is not yet compiled or runtime-verified.
- Rebuild attempts currently fail before compile: MSBuild's C++ task sees duplicate environment keys `PATH` and `Path` and throws `MSB6001` while preparing `CL.exe`. This is an invocation/environment issue, not a Flow source diagnostic. Normalize the child process environment case-insensitively (or use a known-clean build shell), then rebuild the `nvflowext`/`nvfloweditor` Release targets.
- WinDbg was not found installed; a prior WinGet install attempt did not leave an app package or debugger command. Do not infer the cause from the broad `createGrid` stage alone. Get the per-operator marker or analyze the existing minidump for the call stack before proposing a root-cause fix.

## Instrumented one-frame run (2026-09-26)

- Environment source proven: the Codex-launched process has two process-local keys, `PATH` (length 3011) and `Path` (length 2917), before Visual Studio initialization. The user and machine registry queries for both spellings resolve to the same single case-insensitive `Path` value in each hive; they are not separate persisted values. Flow build scripts do not assign either spelling. Classification: process-local launcher environment (B), not VS script, registry, or Flow build script.
- A temporary native child-process launcher merged the two inherited values into one canonical `Path` only for the build process. No persistent environment was changed. A fresh VS developer shell then showed one effective `Path`; `cl`, `link`, and MSBuild resolved and reported versions.
- Release `nvflowext` compiled `Grid.cpp` and linked successfully. Release `nvfloweditor` target then completed after adding System32 to the temporary child `Path` for the existing `xcopy` post-build step. Rebuilt module/PDB: `flow/_build/windows-x86_64/release/nvflowext.dll` and `.pdb`, timestamp 2026-09-26 14:49:53. The standalone editor binary/PDB were already current for their sources (2026-09-24 19:43:17); its target verified successfully. The module was checked and contains `FLOW_ORACLE_DIAGNOSTICS` and `grid_init` marker strings.
- One-frame Release run used `FLOW_ORACLE_DIAGNOSTICS=1`, `FLOW_ORACLE_FRAMES=1`, bounded at 10 seconds. Result: TIMEOUT (PID 9684), before first frame update. The 15-thread process had busy thread ID 21760 with 8.89 seconds CPU at watchdog. The run was stopped after capturing `build/diagnostics/flow-one-frame-instrumented-20260926.dmp` (121,320 bytes); the original dump remains unchanged.
- Marker log: `build/diagnostics/flow-one-frame-grid-init-20260926.stdout.log`. All 27 operator initializers emitted begin and end, from `SparseNanoVdbExport` through `RayMarchCopyTexture` (each about 0.15–0.46 ms). Thus no operator initializer is the unmatched call. The final operator ended, but the outer `grid_create` stage did not, so the remaining suspect region is subsequent variable initialization in `createGrid` (texture/buffer variables), not simulation, submit, synchronization, or readback.
- A debugger CLI/UI (`WinDbg`, `cdb`, or Visual Studio `devenv`) was not found in the installed Build Tools. The new dump has been preserved, but stack frames have not yet been extracted or correlated. Do not patch or claim root cause. Next: obtain/analyze the instrumented dump with a matching debugger; only if stack evidence narrows the post-operator variable-init region should a single targeted marker be added.
- Debugger acquisition follow-up: Microsoft documents the direct WinDbg installer at `https://aka.ms/windbg/download`; the resolved installer endpoint failed from this host with an authentication error. No package was installed. Resume with a working authenticated installer/WinGet or an available debugger before adding initializer-specific instrumentation.

## Deferred pipeline diagnosis (2026-09-26)

- The earlier Grid-tail and operator-marker experiments are complete: all 27 operator initializers, all instrumented tail variable initializers, `grid_create` return-value preparation, and its scope-exit marker returned. The caller's post-`createGrid` marker did not arrive because `NvFlowGridOpt::createGrid` immediately flushes deferred context commands; this is not a non-returning operator initializer.
- The SPIR-V schedule-marker edit initially failed compilation because it used the nonexistent `NvFlowUint32` typedef. Replacing that diagnostic-only type with Flow's `NvFlowUint` allowed Release `nvflowext` and `nvfloweditor` targets to build successfully. No physics behavior was changed. The rebuilt module has `[PIPELINE_SCHEDULE]` in its binary; `nvflowext.dll` and matching PDB timestamps are 2026-09-26 15:47:13. The editor executable remains the 2026-09-26 15:40:49 build.
- Fresh bounded run artifacts (not overwriting prior evidence): `build/diagnostics/flow-pipeline-source-20260926.stdout.log`, `.stderr.log`, and `.dmp`. Run was exactly one requested frame, diagnostic device index 1, and 10-second watchdog. Runtime enumeration and selection confirm NVIDIA GeForce MX450 (`vendor=0x10de`, `device=0x1f97`, Vulkan `1.4.351`). Result: TIMEOUT during frame-zero grid creation; no simulation frame, queue submission, synchronization, or readback was reached.
- All 27 `grid_init.<operator>` begin/end marker pairs completed. The deferred flush completed pipeline commands 1–101; command 103 entered `vkCreateComputePipelines` with 4,778,712 bytes and 13 bindings, and had no end marker at the watchdog. Other commands, including 104, were scheduled but were not reached in the flush before capture.
- The schedule marker validated command 103 as structurally well-formed SPIR-V: magic `0x07230203`, version `0x00010000`, schema 0, 330,082 instructions, ID bound 4,686,161, and no malformed instruction word detected. Its recorded caller address resolves with the matching Release PDB to `EmitterNanoVdbCS_init` at `flow/_generated/windows-x86_64/release/nvflowext/shaders/EmitterNanoVdbCS.hlsl.h:174`; the caller originates at `flow/source/nvflowext/EmitterNanoVdb.cpp:163` in `EmitterNanoVdb_create`. Thus the exact immediate trigger is deferred Vulkan compilation of the `EmitterNanoVdbCS` shader during `createGrid`'s `ContextOpt::flush`.
- The dump's AMD64 thread context for TID 8572 has RIP `0x7ff85c25a2f8`, inside NVIDIA `nvoglv64.dll` (`+0x11a2f8`). The captured stack memory also contains addresses resolving against Flow's matching PDB to `NvFlowVulkan::createComputePipeline` (`ComputePipelineVulkan.cpp:213`), `ContextOpt::flush` (`ContextOpt.cpp:683`), and the recorded `EmitterNanoVdbCS_init` caller. These stack-memory candidates are not a debugger-verified unwind, so only the raw RIP and recorded caller are treated as direct evidence. The evidence establishes that NVIDIA's Vulkan driver is executing while creating this unusually large shader; it does not prove an infinite loop or explain why compilation exceeds the 10-second window. No Flow behavior patch is justified yet.
- MSBuild's PATH/Path issue remains resolved process-locally only; registry state was not changed. The status in this historical diagnosis is superseded by the M17 completion evidence below.

## EmitterNanoVdb pipeline-only reproduction (2026-09-26)

- Added `tests/flow_vulkan_pipeline_probe.cpp`, a diagnostic-only Vulkan executable. It loads the exact SPIR-V arrays from the Release-generated Flow headers, selects the MX450 by PCI vendor/device IDs, builds a matching descriptor-set/pipeline layout, uses the `main` entry point, no specialization constants or push constants, and reports shader-module and pipeline results/timings separately. It does not dispatch work or alter Flow behavior.
- Exact extracted inputs, preserved without overwriting earlier evidence: `build/diagnostics/EmitterNanoVdbCS.original.20260926.spv` (4,778,712 bytes), `RayMarchUpdateColormapCS.original.20260926.spv` (5,612 bytes), and `RayMarchCopyTextureCS.original.20260926.spv` (1,552 bytes). The module framing check counted 330,082 instructions and ID bound 4,686,161 for EmitterNanoVdbCS; the corresponding counts were 354 / 255 and 98 / 68 for the medium and small controls.
- Both large-shader standalone trials succeeded on NVIDIA GeForce MX450, API 1.4.351, driver 617.14. `vkCreateShaderModule` returned `VK_SUCCESS` in 6.262 ms and 5.172 ms. Cold `vkCreateComputePipelines` returned `VK_SUCCESS` in 119,610.845 ms and 97,909.025 ms. A second creation using the same in-process empty-then-populated `VkPipelineCache` took 2.746 ms and 1.722 ms. A fresh process with a new empty cache was still very slow, so the in-memory cache result does not establish a portable or persistent first-run solution.
- The medium `RayMarchUpdateColormapCS` control (4 bindings) created its shader module in 0.947 ms, cold pipeline in 46.441 ms, warm in 0.883 ms. The small `RayMarchCopyTextureCS` control (3 bindings) took 0.843 ms for its shader module, 27.420 ms cold, and 0.968 ms warm. All calls returned `VK_SUCCESS`.
- CPU samples during the two large cold calls showed active work, not a sleeping caller: TID 1684 gained 5,031.2 ms CPU over a 5-second interval (process CPU increased 5.047 s); TID 9232 gained 5,046.9 ms over another 5-second interval (process CPU increased 5.063 s). The cold compilation itself completed in both runs at roughly 98–120 seconds. This resolves the earlier ambiguity: the observed frame-zero stall is extreme cold Vulkan pipeline-compilation latency for this shader, not a Flow operator loop or a driver call that never returns. The underlying reason the generated shader remains so large is not isolated yet.
- Standalone logs/telemetry are preserved as `flow-raymarchcopytexture-probe-20260926.{stdout.log,stderr.log}`, `flow-raymarch-colormap-probe-20260926.{stdout.log,stderr.log,telemetry.log}`, `flow-emitternanovdb-probe-20260926-run2.{stdout.log,stderr.log,telemetry.log,cpu.log}`, and `flow-emitternanovdb-probe-20260926-run3.{stdout.log,stderr.log,telemetry.log,cpu.log}` under `build/diagnostics`. Run 1 ended early because the parent sampler could not read an exclusively redirected log; it is explicitly excluded from the measurements and its artifacts are preserved.
- Tool check: `spirv-val`, `spirv-opt`, and `spirv-dis` are not available in the installed Windows PATH/SDK, and Vulkan reports no `VK_LAYER_KHRONOS_validation`. The probe's instruction-framing check passed; the actual MX450 driver accepted the module (`vkCreateShaderModule=VK_SUCCESS`) and successfully produced the pipeline. This is strong device acceptance evidence, not an independent Khronos SPIR-V conformance validation. No optimized/stripped variant or detailed function/block/opcode survey was produced because the appropriate tools are unavailable; no heavyweight tooling was installed.
- Shader generation source is `flow/source/nvflowshadercompiler/SlangCompiler.cpp`: the loaded compiler reports Slang `2025.6.1`, emits SPIR-V for Vulkan targeting profile `sm_5_1` and entry `main`, and sets debug info/line directives to NONE. Release does not set an explicit optimization level in Flow; the source only forces NONE under `_DEBUG`. Slang documents its default optimization level when none is set; no evidence shows Release is accidentally `-O0`. The generated module does retain SPIR-V source/name metadata; its amount was not measured or stripped. The installed compiler revision is reported by the loaded DLL export; Slang source checkout metadata was not available.
- Diagnostic-only instrumentation in `ComputePipelineVulkan.cpp` measures shader module and pipeline creation. The successful full Flow oracle and final status supersede the historical PARTIAL/LOCKED line below.
- Classification for the original M17 frame-zero stall: **extreme but completing cold driver pipeline compilation**, not a Flow infinite loop or permanent hang.

## M17 native Windows Flow oracle completion (2026-09-26)

- Release Flow built successfully with the local MSVC/Build Tools setup. The narrow wrapper `scripts/build_flow_native_release.cmd` and process-local case-insensitive environment normalization avoid the host's duplicate `PATH`/`Path` MSBuild failure; registry state was not changed.
- The oracle selected NVIDIA GeForce MX450 (`0x10de:0x1f97`), Vulkan `1.4.351`, driver `617.14`. `grid_create` completed in 275,928.236 ms on the first successful end-to-end attempt and 145,617.770 ms on the repeat. Total initialization, measured from `standalone_instance_create` begin through first-frame begin, was 277,249.825 ms and 146,971.047 ms respectively. No physics parameters or shader semantics were changed.
- In the repeat, 120/120 compute pipeline creations returned `VK_SUCCESS`. The 4,778,712-byte `EmitterNanoVdbCS` module took 2.928 ms and its cold pipeline took 134,169.45 ms; `EmitterNanoVdb2CS` was mapped by its exact generated Vulkan bytecode hash to 21,340 bytes, 0.019 ms module creation, and 58.06 ms pipeline creation. `EmitterNanoVdbAllocate` has no direct generated Vulkan shader/pipeline and is a CPU-side Flow operator; it schedules the separate NanoVDB compute shaders. Timing buckets: 88 under 100 ms, 31 between 100 ms and 5 s, 0 from 5–30 s, and one over 30 s. All 88 unique runtime module hashes matched generated Release Vulkan shader headers. The sorted 120-row timing table is `build/diagnostics/flow-pipeline-timings-20260926.csv`, generated by `scripts/report_flow_pipeline_timings.ps1`.
- The successful run traversed cumulative 1/2/4/8/16/32/60 frame checkpoints in a single process. All 60 `flow_update` calls completed; 61 Vulkan queue submissions returned `VK_SUCCESS`. Each sampled readback had a matching `current_frame` and `readback_frame`. Smoke NanoVDB readback grew from 3,533,568 bytes at frame 0 to 10,529,792 bytes at frame 59. FNV-1a-64 changed from `614902af69f0b3cb` at frame 0 to `a84fca48ebd5c171` at frame 59, proving CPU-visible GPU state evolution.
- The two frame-0-begin through frame-59-end wall intervals were 796.013 ms and 1,438.506 ms for 60 steps (`dt=1/60`, one simulated second). Instrumented `frame` scope maxima were 0.066 ms and 24.524 ms; these scope durations do not include all asynchronous GPU execution, which is separately synchronized at readback. Treat these as run observations, not performance thresholds.
- A second complete 60-frame run exited 0. Its frame-0 and frame-59 readback sizes exactly matched the first successful run. The runner waits for frames; Flow teardown waits idle, destroys buffers/grid/device/loader, then returns normally. No watchdog kill occurred in either successful run.
- A false diagnostic exit was found and fixed: zero-timeout nonblocking fence polls naturally return `VK_TIMEOUT`; the old instrumentation incorrectly treated that as fatal. Only a timed-out blocking wait now triggers the diagnostic guard. The blocking synchronization guard is five seconds.
- Logs are preserved under `build/diagnostics/flow-real-corrected-60frame-20260926-174824.{stdout,stderr}.log` and `flow-repeat-60frame-20260926-175948.{stdout,stderr}.log`.
- Reference fixture: `tests/gpu/reference/flow_mx450_reference.json`.
- **M17 PASS. WebGPU is ACTIVE.** Startup performance remains a separate follow-up: cold `EmitterNanoVdbCS` creation is extremely slow despite succeeding.
