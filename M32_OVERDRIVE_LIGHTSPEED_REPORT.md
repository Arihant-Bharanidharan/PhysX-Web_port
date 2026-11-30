# PHYSX-WEB — OPERATION OVERDRIVE × LIGHTSPEED

Starting HEAD: `759d0f75cdb39ef248886e481d693547b51762fe`

Final HEAD: the local commit containing this report (`git rev-parse HEAD`; exact value supplied in the handoff because a commit cannot embed its own hash).

M31.A: **PASS within its previously qualified 12/12 gate scope.** The report's former `PASS / PARTIAL` wording was clarified without changing evidence or promoting the 66 unbound ABI functions or 12 unqualified routes.

M32 OVERDRIVE: **PARTIAL**

M32 LIGHTSPEED: **PARTIAL**

Windows support: **PARTIAL, targeted package and Chrome delivery fixture verified**

Linux support: **PARTIAL, Debian WSL2 CPU/package/consumer verified**

V1.0 readiness: **BLOCKED**

M33: **DEFERRED TO V1.1**

Push performed: **NO**

npm published: **NO** (local `npm pack` only)

## Existing M32 work preserved

Commits `e3c37f4` and `b2f7862` remain in ancestry. The scalar-WASM scratch-buffer optimization and its prior 800-allocation / 800-free reduction were not reimplemented or claimed as new work. Its measured latency difference remains inconclusive. The three pre-existing modified upstream `physx/` files were not staged or edited.

## Implemented in this continuation

- A lazy, strongly typed `PhysX.assets.createProgressiveDelivery` route, aliased at `PhysX.streaming.createProgressiveDelivery`, using one new optional SDK module. The root SDK does not statically import this module.
- Versioned manifests containing canonical SHA-256, decoded byte length, identity or gzip transport encoding, asset dependencies and region prerequisites. Validated records are snapshotted so caller mutation cannot change the running delivery plan.
- Strict decode, byte-length and SHA-256 verification before cache insertion. Returned bytes are copies; malformed, oversized and corrupt assets fail closed. Gzip is a transport encoding over unchanged canonical bytes. No quantization or lossy substitution is performed.
- Content-addressed request coalescing, bounded concurrency, a 64 MiB default retained cache, a 16 MiB default per-asset limit and a 128 MiB default estimated transient reservation budget. Cache eviction is least-recently-used. Explicit cancellation and individual caller AbortSignals are tested.
- Region prerequisite loading before delegating to an existing M29 `activateRegion`. The loader requires M29's `getRegionResidency(id).state` to be `STAGED`; it does **not** register an M29 provider, cook collision data or stage the M29 region itself. The caller supplies verified bytes to those existing preparation paths.
- A deterministic nine-asset/two-region fixture, exact-byte and corruption selftests, plus a serial fresh-profile Chrome localhost comparison of eager versus progressive prerequisite transfer.
- Portable Linux verification script for native PhysX CPU and the SDK package, with a maximum of four build jobs and explicit WSL2 identification. The package's Node >=20 prerequisite is checked before package gates.

No PhysX, WebGPU solver, CUDA kernel, chemistry, fluid, FEM, rendering, audio or animation algorithm was changed. No fidelity or solver setting was reduced.

## Performance and transfer scorecard

The existing scalar-WASM scorecard is in `M32_HARDWARE_OPTIMIZATION_REPORT.md`. This continuation adds no new CPU/GPU solver speedup claim.

The delivery fixture consists of nine deterministic canonical binary assets (collision and navigation data for two regions, a shared mesh, two textures, animation and audio). Canonical data total **1,167,360 bytes**. Gzip transport payloads total **20,026 bytes**. The fixture deliberately has repetitive bytes and is **not representative of AAA content**. Every decoded asset was compared byte-for-byte to its canonical original in the Node selftest; SHA-256 was checked by the production loader. Corrupted canonical content with valid gzip framing was rejected and never cached or activated.

In one Windows Chrome localhost comparison, each mode used a new browser profile and `cache: no-store`:

| Measure | Eager all-asset prerequisite | Progressive first-region prerequisite |
|---|---:|---:|
| Compressed payload read | 20,026 B | 912 B |
| Browser Resource Timing transfer size for fixture `.gz` files | 22,726 B | 1,512 B |
| Asset requests | 9 | 2 |
| Decoded bytes before callback | 1,167,360 B | 6,144 B |
| Time to verified prerequisites plus stub callback (latest run) | 58.6 ms | 19.3 ms |

The transfer difference is exact for this fixture; the timing difference is **not a repeatable latency speedup claim** (an earlier run measured 44.1/18.6 ms). The callback used a state-marked test double. No frame was rendered, no real M29 provider was staged and no genuinely playable game state was measured. Cold network profiles with constrained bandwidth/latency, background delivery, interruption recovery, GPU upload timing and incremental update size remain unmeasured. The browser gate verified that the optional delivery module was fetched only when its public route was called. It recorded source and manifest SHA-256 digests and ran Chrome serially with isolated profiles and below-normal child priority. It cleaned up its servers and profiles.

The fresh locally packed package is **5,753,934 bytes**, SHA-256 `221E9C6FDA775D608E272CE17544E95FD883CBA0074F34D1A2302E41EA0B2576`. The pre-continuation local tarball was 5,747,121 bytes. Package size increased by 6,813 bytes; this includes the new module, declarations and docs and is not a core startup transfer measurement. The package's optional modules still load lazily.

## Windows and Linux qualification

- **Windows x86-64:** strict TypeScript, package build, package verification 13/13, API inventory verification 17/17, lossless selftest, browser transfer comparison, local pack and fresh offline clean-consumer public-route test passed. Native Windows PhysX CPU, WebGPU simulation performance and native CUDA performance were not newly qualified.
- **Linux x86-64 through Debian WSL2 only:** the native CMake target was configured in the existing build tree; Ninja reported no work to do, and the executed `falling_box_native` produced the expected falling/resting trajectory. Strict TypeScript, package build, package verification 13/13, lossless selftest and a fresh offline packaged-consumer public-route test passed using a SHA-256-verified portable Linux Node 22.4.0. The Debian system Node 18.20.4 is below the package's `>=20` requirement. The WSL2 run used Linux CMake 3.31.6 and at most two native build jobs.
- **Linux WASM rebuild:** skipped because Linux `emcmake` is unavailable. The existing Windows-hosted Emscripten WASM artifact was not represented as a Linux-hosted rebuild.
- **Bare-metal Linux, Linux browser WebGPU and Linux CUDA:** not tested. WSL2 success is not substituted for these.
- **Other hardware tracks:** Intel i5-11320H, Iris Xe and MX450 are present on the laptop; only the prior scalar-WASM CPU path and this Windows Chrome delivery fixture have M32 measurements. AMD Ryzen 9 9950X3D, AMD Radeon hardware, RTX 5090 and Snapdragon Android were not available and are **NOT TESTED**. No fabricated device measurements are included.

## Targeted gates and independent review

Fresh checks: `npm run typecheck`, `npm run build`, `npm run verify` (13/13), `node scripts/verify_genesis_api.mjs` (17/17), `node packages/physx-web/scripts/m32-lossless-delivery-selftest.mjs`, `node scripts/m32_delivery_browser_gate.mjs`, WSL2 native M0 trajectory, WSL2 package gates, Windows and WSL2 fresh offline packaged consumers. The browser comparison passed with 0 integrity failures. No full 14-gate legacy regression suite was run. No CUDA or WebGPU stress gate was run. No older gate was reported as a fresh PASS by hash reuse.

Independent read-only review identified three material overclaims/risks: M29 required independently STAGED regions, the browser timing was not time to a playable frame, and cache size did not bound transient decode allocations. These were corrected with an M29 stage check, narrower metric wording and a transient reservation budget. The review also identified mutable manifest references, shared-request AbortSignal semantics, undercounted decode failures and a queued-cancellation hang behind a stalled active request; these were corrected and covered by targeted selftests. Its final follow-up found no remaining high or medium defect within the implemented scope.

The `@yong_three/three-clouds` peer range (`three >=0.184.0 <0.185.0`) versus this package's pinned `three@0.187.0` was already documented in `docs/genesis-sdk.md`; it remains a known integration discrepancy, not a newly resolved compatibility claim.

## Remaining V1.0 blockers and V1.1 scope

Formal M32 markers `PHYSX_M32_CPU_OPTIMIZATION_PASS`, `PHYSX_M32_GPU_OPTIMIZATION_PASS`, `PHYSX_M32_MEMORY_OPTIMIZATION_PASS`, `PHYSX_M32_LOSSLESS_DELIVERY_PASS`, `PHYSX_M32_PROGRESSIVE_STREAMING_PASS`, `PHYSX_M32_WINDOWS_SUPPORT_PASS`, `PHYSX_M32_LINUX_SUPPORT_PASS` and aggregate `PHYSX_M32_OPTIMIZATION_PASS` are **not emitted**. The targeted fixture markers are narrower and do not satisfy those contracts.

M32 still needs baseline/optimized solver measurements across CPU, WebGPU and CUDA; SIMD128/threaded WASM differential qualification; chemistry/fluid/FEM/render/audio/animation profiling; true full-fidelity asset pipeline coverage; M29 provider and asset-cooking integration; persistent OPFS/IndexedDB cache and quota recovery; HTTP range/resume and incremental update tests; constrained-network representative world benchmark; Linux Emscripten build and compatible Linux browser checks; and physical qualification on unavailable devices. Broader macOS/Android qualification and M33 remain deferred to V1.1 per the new brief.
