# M31.C — Operation Absolute Closure Report

**Result: PARTIAL.** C1 and C2 pass within their verified WASM scope. C4 now
includes measured M27 render-pass telemetry through the unified RAW route. The
full M31.C marker remains withheld because native PhysX execution, TChem surface
execution, complete GPU telemetry, CUDA chemistry buffers, Linux qualification,
and full API reunification are not complete.

## Workstream results

| Workstream | Result | Evidence or remaining blocker |
|---|---|---|
| C1 SIMPLE API | **PASS — scalar WASM scope** | `PHYSX_SIMPLE_API_COMPLETE_PASS`. The packaged public-facade gate covered 21 controls, mesh cooking, materials, collision filtering, overlap and batched queries, compound shapes, fixed/revolute joints and drives. No WebGPU or native parity claim. |
| C2 SIMD128 and threaded WASM | **PASS — tested Node runtime** | Scalar, SIMD128, pthread and combined modules build and preserve the same 48-body/240-step final-state SHA-256: `3867fae7c3ce62f47a0aa90398ecc80d820e3f7d70cc4edeed598a2e209f9744`. Five counterbalanced rounds measured median step/p95 ms: scalar 0.572/1.136; SIMD128 0.244/0.491; two-worker threaded 0.735/1.055; combined 0.545/0.773; auto 0.251/0.474. SIMD128 was about 57% faster than scalar in this bounded fixture. Threading remains opt-in because it was slower. Emscripten C++ objects use Release optimization; the final link used O0 to avoid the observed Binaryen post-link stall, so these are not fully optimized-release artifacts. |
| C3 Native CPU and CUDA | **PARTIAL** | Node discovery now reports `nvidia-smi` inventory without treating it as PhysX availability: MX450, driver 617.14, 2 GiB. The existing CUDA Driver API gate ran a vector-add kernel on MX450 and verified results. No native PhysX artifact or SDK-owned native world is installed; native CPU initialization, library loading/compatibility, and SDK native-host lifecycle remain unimplemented. `nvcc`/`cl` are absent and Debian WSL2 still returns `Wsl/E_ACCESSDENIED`; no driver changes were made. |
| C4 GPU telemetry | **PARTIAL — compute, M27 render and opt-in OIDN queue completion** | M23 query telemetry reports WebGPU compute timestamps, completion, buffer bytes/count and transfers. The M27 gate passes 22/22 on Intel Gen12LP and measures render-pass GPU time through `PhysX.raw.renderInterop`: direct sample 0.0365 ms GPU / 6.7 ms completion; SDK-route sample 0.0523 ms GPU / 4.6 ms completion; renderer-owned memory was 48 B. The fresh-package OIDN gate passes on Intel Gen12LP; opt-in telemetry measured 4,733.5 ms invocation-to-queue completion and 327.3 ms post-call queue drain. This includes shared-queue work. OIDN GPU execution remains null with the upstream encoder limitation stated. Three.js renderer, reconstruction and SDK CUDA-event telemetry remain unqualified. |
| C5 Surface chemistry | **PASS — Cantera-only route; TChem unqualified** | `PHYSX_SURFACE_KINETICS_PASS` exercises the packaged public facade with Cantera 3.2.0 `Interface` / `ReactorSurface`: Pt mechanism has 32 gas species, 11 surface species, 24 reactions and site density 2.7063e-8 kmol/m². At 900 K, the first net rate of progress is 0.07249711701134617 kmol/m²/s; site and maximum elemental rate residuals are 1.07e-16. A 1e-7 s coupled advance changes gas mass fractions by 1.99e-7, surface coverage by 0.4449 and temperature by 0.00220 K; maximum elemental inventory drift is 2.26e-17 mol. TChem surface execution remains unsupported and the shared 0x20 C ABI bit remains withheld. |
| C6 Device-buffer chemistry ABI | **PARTIAL — WebGPU V1** | Caller-owned WebGPU buffers advance in place and matched host-marshalled state bit-for-bit in a focused real-browser gate (5/5). One equivalent host-marshalled `readState()` transferred 73,728 B; the V1 execution transferred 0 B device-to-host, staged 0 B state and uploaded 196 B of controls (caller initialization of 288 B excluded). Native CUDA device-pointer execution/ownership remains absent. |
| C7 Atmospheric controls | **PASS — exposed upstream surface** | `PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS` was qualified with nine real framebuffer readbacks. Coefficient updates changed the frame by 125,946 summed channel values; halving LUT dimensions changed it by 103,050; restored settings converged exactly (delta 0, tolerance 256). Cross-context/disk LUT caching and broader spectral validation are not claimed. |
| C8 Windows and Linux | **PARTIAL** | Windows Node WASM, package use and WebGPU on Intel Gen12LP are verified. No committed-source Debian WSL2 native build or Linux browser test ran because WSL access is denied. Bare-metal Linux and Linux GPU configurations remain unqualified. |
| C9 Unified SDK | **PARTIAL** | C1/C2 controls, native discovery diagnostics, M23 compute telemetry, M27 RAW render telemetry, opt-in OIDN queue-completion telemetry, atmosphere controls, WebGPU chemistry buffers and the Cantera-only surface API are registered through the existing `PhysX` facade. Inventory has 166 entries (93 gate, 47 selftest, 26 none) and registry consistency passes. Native execution, CUDA device-buffer ABI, OIDN GPU execution timing, reconstruction telemetry and backend-specific qualification remain open. |
| HYPERSTREAM | **FROZEN / OUT OF SCOPE** | Fixed scheduling and the existing lossless, cache, preemption and recovery APIs are preserved. Frame-pacing qualification remains incomplete; no further HYPERSTREAM optimization was performed for this operation. |

## Verification

- Strict TypeScript: `node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` passed. An isolated package build with `PHYSX_BUILD_DIST=build/m31c-c9-package-6850ed9` emitted and verified all 61 export targets. The existing `dist/` tree was left untouched after its ACL-locked files caused the default in-place rebuild to fail with `EPERM`/`ENOTEMPTY`.
- C1 packaged public API: `node scripts/verify-simple-api-complete.mjs` passed and emitted `PHYSX_SIMPLE_API_COMPLETE_PASS`.
- C2 variants: `node scripts/verify-wasm-variants.mjs` passed exact trajectory parity and emitted `PHYSX_WASM_SIMD128_PASS` and `PHYSX_WASM_THREADED_PASS`.
- C3 device inventory: `node scripts/verify-native-device-detection.mjs` passed with MX450/driver details; this does not initialize a PhysX native backend.
- C4 rendering: `node scripts/m27_headless.mjs examples/webgpu-m27-render-interop 240` passed 22/22 and emitted `M27_RENDER_INTEROP_PASS` on Intel Gen12LP.
- C4 denoising: a fresh isolated package consumed through the real browser OIDN route emitted `PHYSX_OIDN_WEBGPU_FRAME_PASS`. Opt-in telemetry measured 4,733.5 ms from denoise invocation to queue completion, including a 327.3 ms post-call queue drain. It deliberately leaves per-pass GPU time null because the upstream denoiser does not expose its command encoder. The gate also retained real output checks (neighbour-noise metric 0.1714 to 0.0117); registry consistency passed 9/9.
- C5 surface chemistry: a fresh isolated package build consumed through `PhysX.chemistry.surface` emitted `PHYSX_SURFACE_KINETICS_PASS`; the packaged gate checked Pt adsorption/desorption, a Cantera reference rate, gas/surface coupling, site and elemental conservation, backend refusals and disposal. Strict TypeScript and registry consistency (9/9) passed; gas chemistry capability and backend masks remain unchanged.
- C6 device buffers: `node scripts/verify_chem_device_buffer_abi.mjs examples/webgpu-m30-fluids 60` passed 5/5 on Intel Gen12LP and emitted `PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS`. It compared exact numerical state and measured 0 B device-buffer D2H versus 73,728 B for host-marshalled readback.
- API registry: with `PHYSX_PACKAGE_DIST=build/m31c-c9-package-6850ed9`, `node scripts/verify-registry-consistency.mjs` passed 9/9 against the isolated build; the C6 entries now cite the focused ABI gate.
- Local commits: C1 `a644ba0`; C2 `dba2419`; C3 device-probe increment `39844bb`; C4 render telemetry `d271b42`; C5 Cantera surface kinetics was committed separately. Protected PhysX files remain dirty and unstaged. No push or release was made.

## Remaining closure blockers

`PHYSX_M31_C_ABSOLUTE_PASS` remains withheld. The blocking requirements are a
working SDK-owned native PhysX CPU/CUDA host with lifecycle and compatibility
checks; TChem surface-kinetics implementation; CUDA device-buffer chemistry;
denoising/reconstruction and CUDA telemetry; Linux build/browser qualification;
and remaining C9 declaration/capability integration. The environment lacks
`cl`/`nvcc`, and the Debian WSL2 query still returns `Wsl/E_ACCESSDENIED`; no
bare-metal Linux host is available here. M33 remains deferred; no V0.1 release,
push, or publication was attempted.
