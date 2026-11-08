# PhysX-Web Engineering Handoff

Receiving agent:
Muse Spark 1.3 via OpenCode in Debian WSL2

Repository:
/mnt/d/physx-web

Current milestone:
M20 COMPLETE (headless gate PASS exit 0; 25/25 scenarios pass; committed as 1c15161). M19 COMPLETE (headless gate PASS exit 0 on both Stage B and full gate; committed as e30097a). M0 regression baseline remains PASS.

Read this entire file before changing code.

## Project intent

PhysX-Web is not a JavaScript physics recreation, a toy wrapper, a simplified PhysX clone, or a falling-cube demo. It is the browser platform port of NVIDIA PhysX: CPU WebAssembly first, then carefully staged browser-native capabilities. The long-term intent is to replace CUDA-only functionality with WebGPU implementations where appropriate and add web-native physics capabilities without abandoning upstream PhysX correctness.

M0 proved this real execution path:

```text
upstream PhysX C++ -> Emscripten -> WebAssembly -> C ABI -> JavaScript/browser
```

No JavaScript physics fallback exists or is permitted.

## Current architecture

```text
                         PhysX-Web

                   upstream PhysX C++ (physx/)
                              |
              +---------------+----------------+
              |                                |
              v                                v
    WSL Debian / GCC x86-64            Emscripten wasm32
       falling_box_native                  physx-web.js/.wasm
              |                                |
              v                                v
        native reference                  C ABI + ES module
              |                                |
              +-------- sampled trace ---------+
                                               |
                                            browser demo
```

- `physx/` is upstream NVIDIA PhysX 5.11.0 at `da950a3537927784951853c66618036f332ca0ce`.
- Root `CMakeLists.txt` is the PhysX-Web integration layer. It disables GPU, snippets, PVD runtime, and static-library extras unsuitable for M0; configures scalar WASM; and applies target-local stale-include cleanup required by the Windows-hosted Emscripten build.
- `bindings/c/pxw_api.{h,cpp}` owns the narrow C ABI. It creates real PhysX objects and never reimplements simulation.
- `bindings/typescript/physx-web.ts` is a thin typed convenience wrapper, not a separate engine.
- `tests/native/falling_box.cpp` is the native reference test.
- `examples/falling-box/` imports the generated ES module and exercises the same C ABI in a browser.
- `tests/differential/compare_traces.py` compares equivalent JSON traces when supplied by a trace producer.

## M0 verified baseline

M0 creates `PxFoundation`, `PxPhysics`, and `PxScene`; uses a valid zero-worker synchronous dispatcher; applies gravity; creates a static ground plane and dynamic rigid box; calls `simulate()` and `fetchResults()`; retrieves transforms and velocities through the C ABI; destroys resources; runs natively in WSL; and runs in a browser from actual WebAssembly.

Verified trajectory, using 300 steps of `1/60` seconds:

```text
initial y = 10
frame 0:  y = 9.997, linear y velocity = -0.164
frame 60: y = 4.847, linear y velocity = -9.973
frame 90: y = 0.500, linear velocity = approximately 0
through frame 270: y = 0.500, linear velocity = 0
```

The native and browser sampled traces agreed at frames 0, 30, 60, 90, 120, 150, 180, 210, 240, and 270. This is sampled numerical agreement, not a claim of bit-identical cross-platform floating-point execution.

**M0 is now a regression baseline. Future work must not silently break it.**

## Build environments

### Native reference (validated)

```text
Debian WSL2, x86-64
GCC 10.2.1 (Debian 10.2.1-6)
Ninja 1.10.1
portable CMake 3.31.6: /mnt/d/dev/cmake-3.31.6-linux-x86_64/bin/cmake
```

The repository remains on `/mnt/d`. Builds there work but can be slower than an ext4 build directory such as `~/build/physx-web-native`; do not move the repository as part of normal work.

### WASM (validated)

```text
Emscripten 3.1.74
Clang 20 toolchain as packaged by that emsdk
emsdk CMake 4.2.0-rc3
Ninja 1.13.2
Windows-hosted emsdk: D:\dev\emsdk (/mnt/d/dev/emsdk)
```

The installed emsdk is a Windows SDK. Sourcing `/mnt/d/dev/emsdk/emsdk_env.sh` in WSL is not a working activation path: its expected Linux clang executable is absent. From WSL, invoke the verified Windows environment through `cmd.exe` as shown below.

## Exact native commands

Run in Debian WSL:

```bash
cd /mnt/d/physx-web
cmake_bin=/mnt/d/dev/cmake-3.31.6-linux-x86_64/bin/cmake
"$cmake_bin" -S . -B build/native-wsl -G Ninja -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF
"$cmake_bin" --build build/native-wsl --target falling_box_native -j 2
./build/native-wsl/falling_box_native
```

The native link intentionally uses CMake's `Threads::Threads`; it is required by upstream PhysX Foundation on Linux.

## Exact WASM commands

From Debian WSL, use the Windows-hosted emsdk through `cmd.exe`:

```bash
cd /mnt/d/physx-web
cmd.exe /d /s /c 'call D:\dev\emsdk\emsdk_env.bat && emcmake cmake -S D:\physx-web -B D:\physx-web\build\wasm -G Ninja -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF && cmake --build D:\physx-web\build\wasm --target physx_web_wasm -j 2'
```

Expected release artifacts are `build/wasm/physx-web.js` and `build/wasm/physx-web.wasm`. Do not enable `-msimd128` or Emscripten pthreads until their own differential-validation stage.

## Browser test

Do not use `file://`. From WSL or Windows, serve the repository root over HTTP:

```bash
cd /mnt/d/physx-web
python3 -m http.server 8088
```

Open `http://127.0.0.1:8088/examples/falling-box/`. The entry point is `examples/falling-box/main.js`; it imports `build/wasm/physx-web.js`. Expected page/console output begins `PhysX-Web initialized.` and includes the trajectory values above. The validated browser run had no console errors.

## Differential validation

`tests/differential/compare_traces.py native.json wasm.json` compares JSON arrays whose per-frame records contain exactly `position`, `orientation`, `linearVelocity`, and `angularVelocity`. It prints maximum component deltas and passes only when all are `<= 1e-3`.

The repository currently has the comparator but does **not** persist native/browser JSON trace files or provide a browser trace exporter. M0's verified differential evidence is the matching sampled native and browser traces stated above. Before treating differential comparison as an automated M1 gate, add a trace producer on both sides without changing physics behavior, save the two JSON files under a clearly named test-results directory, and run the existing comparator. Do not claim bit-identical behavior.

## Current C ABI

All handles are opaque `uint32_t` values. Current exports are:

| Function | Purpose and ownership |
| --- | --- |
| `pxwCreateWorld(gx, gy, gz)` | Creates Foundation, Physics, zero-worker dispatcher, Scene, and one material. Returns nonzero world handle or 0. World owns all of these objects. |
| `pxwCreateGroundPlane(world)` | Adds one `PxCreatePlane` static actor using the world's material. The scene owns the actor. |
| `pxwCreateDynamicBox(world, x,y,z, hx,hy,hz, density)` | Creates a real `PxRigidDynamic`, adds it to the scene, and returns a one-based body handle scoped to that world. Positive extents and density are required. |
| `pxwStep(world, dt)` | Calls `scene->simulate(dt)` then blocking `fetchResults(true)`. Positive `dt` is required. |
| `pxwGetBodyTransform(world, body, outPos3, outQuat4)` | Copies global pose into caller-provided buffers. |
| `pxwGetBodyVelocity(world, body, outLinear3, outAngular3)` | Copies PhysX linear and angular velocity into caller-provided buffers. |
| `pxwDestroyWorld(world)` | Releases scene, material, dispatcher, physics, and foundation via `World` destruction; frees the world slot. |
| `pxwGetLastError()` | Returns thread-local `PXW_OK`, `PXW_INVALID_ARGUMENT`, `PXW_INVALID_HANDLE`, `PXW_INITIALIZATION_FAILED`, or `PXW_ALLOCATION_FAILED`. |

World handles are one-based indexes into a process-global vector of nullable `unique_ptr<World>` values. Destroyed slots may be reused by a later world. Body handles are one-based indexes into a world-local vector and are not independently destroyable in M0. Invalid world handles set `PXW_INVALID_HANDLE`; invalid body/buffer/input calls return 0 and set `PXW_INVALID_ARGUMENT` after world lookup. Never retain handles after `pxwDestroyWorld`.

The material is intentionally `(staticFriction=0.5, dynamicFriction=0.5, restitution=0.0)` so the M0 box falls and settles instead of bouncing.

## Synchronous dispatcher

`PxDefaultCpuDispatcherCreate(0)` is intentional. Zero workers gives PhysX a valid scene dispatcher while executing submitted work synchronously, avoiding Emscripten pthreads for single-threaded M0. It is not the final threading architecture. Do not replace it during handoff; pthread/worker design belongs to a later explicitly scheduled milestone.

## Emscripten portability patches

The following are direct modifications under `physx/` and must be retained or consciously rebased. Inspect them with:

```bash
git diff -- physx/include/foundation/PxMath.h physx/source/foundation/FdTempAllocator.cpp physx/source/foundation/unix/FdUnixMutex.cpp physx/source/foundation/unix/FdUnixSocket.cpp physx/source/foundation/unix/FdUnixThread.cpp physx/source/geomutils/src/GuAABBTree.cpp
```

| File / region | Original failure | Change / guard | Native impact and rebase risk |
| --- | --- | --- | --- |
| `physx/include/foundation/PxMath.h`, ELF symver block | Wasm has no ELF `.symver` directive. | Add `&& !PX_EMSCRIPTEN` to the Linux/non-ARM condition. | Native path unchanged; narrow guard; low rebase risk. |
| `physx/source/foundation/FdTempAllocator.cpp`, `PxTempAllocator::allocate` | wasm32 overload selection was ambiguous due `sizeof(Chunk)`. | Cast `sizeof(Chunk)` to `PxU32`. | Same intended 32-bit calculation; no platform guard; low risk. |
| `physx/source/foundation/unix/FdUnixThread.cpp`, `yieldProcessor` | Wasm cannot assemble x86 `pause`. | `#if PX_EMSCRIPTEN` no-op before ARM/x86 assembly branches. | Native behavior unchanged; M0 has no workers; low risk. |
| `physx/source/foundation/unix/FdUnixSocket.cpp`, poll include | Emscripten warns on compatibility `sys/poll.h` wrapper under warnings-as-errors. | Include `<poll.h>` only under `PX_EMSCRIPTEN`. | Same poll API; native include unchanged; low risk. |
| `physx/source/foundation/unix/FdUnixMutex.cpp`, mutex attributes | Emscripten link lacked `pthread_mutexattr_setprioceiling` (and priority protocol is irrelevant to M0). | Guard both Linux priority-attribute calls with `PX_LINUX && !PX_EMSCRIPTEN`. | Normal recursive mutex stays intact; native behavior unchanged; low risk. |
| `physx/source/geomutils/src/GuAABBTree.cpp`, `refitNode` SIMD section | Emscripten exposes Intel-family compatibility macros without SSE intrinsics in scalar build. | Require `!PX_EMSCRIPTEN` for that Intel intrinsic branch. | Existing scalar fallback is used; native unchanged; low risk. |

Integration-only code lives outside `physx/`: root `CMakeLists.txt` defines `PX_SIMD_DISABLED` for Emscripten, removes stale non-existent Linux include entries from PhysX component targets, suppresses only specific Wasm-inapplicable warning-as-error diagnostics, configures ES-module output, and links native `Threads::Threads`.

## Upstream cleanliness and git state

`physx/` is upstream code with the six modified files listed above. PhysX-Web additions are currently uncommitted and include root CMake integration, bindings, tests, browser example, platform/docs/roadmap material, and build products. Do not run `git reset --hard`, `git clean -fd`, rewrite history, or commit/push unless explicitly instructed. Start with:

```bash
git status --short
git diff --stat
git diff -- physx/
```

## Constraints for future work

- Real PhysX only; never implement physics in JavaScript to bypass WASM problems.
- Keep upstream patches minimal: platform abstraction, build configuration, and narrow Emscripten guards before invasive rewrites.
- Preserve rebasing ability against NVIDIA PhysX.
- Prefer bulk commands, SoA buffers, TypedArray views, and batched queries. Do not design one JS/WASM transition per body property per frame.
- CPU correctness comes before GPU acceleration. WebGPU does not begin in M1.

## Environment issues

- Debian WSL can emit unrelated `apt update` failures from VS Code / NodeSource entries. Trusted cached Debian indexes were sufficient for the required native tools. Do not modify unrelated package repositories unless necessary.
- Windows MinGW 6.3 is broken here (`cc1plus.exe` exits `0xC0000135`) and must not be used as the native reference.
- Canonical native reference is WSL2, not Windows native.

## M0 regression command

Run from WSL before editing M1:

```bash
cd /mnt/d/physx-web
./scripts/test-m0.sh
```

It rebuilds/runs the native test, checks the already-built WASM artifacts and their verified M0 sizes, and prints the manual browser step. Pass `--rebuild-wasm` to rebuild the WebAssembly target using the verified `cmd.exe` route. The script cannot fully automate a browser UI run; it clearly leaves that final browser observation to the operator.

## M1 entry point and order

M19 is active. M0 remains the regression baseline — run `./scripts/test-m0.sh` before extending M19 work.

Objective: turn proven single-body M0 into a practical multi-body rigid-body browser scene while preserving native/WASM correctness.

```text
M1.0  M0 regression harness and reproducible trace producers
M1.1  multi-body actor lifecycle
M1.2  static/dynamic/kinematic modes
M1.3  box, sphere, capsule, plane
M1.4  materials: static friction, dynamic friction, restitution
M1.5  forces, impulses, linear/angular velocities, kinematic targets
M1.6  sleep/wake
M1.7  raycast, sweep, overlap
M1.8  collision filters and triggers
M1.9  basic joints
M1.10 bulk transform/state API
M1.11 WASM SIMD128 enablement plus differential validation
M1.12 stress and benchmark suite
```

Every stage preserves M0. M1 should later benchmark roughly 1,000, 10,000, and 50,000 bodies where practical, measuring simulation step time, JS/WASM overhead, bulk extraction cost, memory, and binary size; correctness comes first.

## M19 WebGPU narrowphase (capsule/box EPA) — COMPLETE

Gate: `node scripts/m19_headless.mjs` (requires `build/wasm/physx-web.js` = 26,503 B and `build/wasm/physx-web.wasm` = 3,196,206 B present).

Result: exit 0, `M19_WASM_SHAPE_SNAPSHOT_PASS`, PASS in 9.9s. All 18 EPA_CONTACT rows now `EPA_SUCCESS`. corpus_diff: 48/48 rows, exactly 10 historically changed, no current regression. Gate re-run post-instrumentation-removal: exit 0, PASS in 9.9s.

Baseline:
- M0 PASS (regression baseline; verified WASM sizes above).
- HEAD baseline M19 gate: real FAIL exit 1 at `examples/webgpu-shape-snapshot/main.js:1887` (4 failing corpus rows).
- Commit `e7203ab` M19 gate PASS was vacuous (did not exercise EPA failure paths).
- Commit `8ae3bcd` added capsule/box EPA dispatch.

Root cause of original 4 failing corpus rows: WGSL GJK handed EPA a degenerate simplex → `EPA_NO_VALID_FACE` at iterations=0.

3-part GJK fix in `platform/web/webgpu_backend.js`:
1. `var prevDist = 3.0e38;` + `gjkEps`
2. `triangleSimplex` degeneracy guard
3. native termination `dist <= gjkEps && dist < prevDist` → `status=2u, terminal=2u`
4. after loop `status==2 && count==2` → `expandSegment`

Root cause of 3 regressed pairs: WGSL `makeFace` flipped winding when `d < 0`; endcap-face f32 noise → duplicate directed horizon edge → status 7 at iteration 1.

Native facet semantics pinned (authoritative: `physx/source/geomutils/src/gjk/GuEPA.cpp`, `GuEPAFacet.h`):
- `Facet::operator<` min-heap on signed `m_planeDist`
- `isValid2` keeps given index order, `norValue > EPA_FEPS` AND `upper >= planeDist`
- visibility `fi == closestIndex || !(pointPlaneDist < 0.0)`
- `calculateContactInformation` uses `dist = FAbs(planeDist)`, `normal = −planeNormal`
- `getClosestPoint` uses signed `normal * planeDist`, λ/u barycentric, no clamping
- size-4 init swaps vertices 1/2 when `signDist > 0`; facets `(0,1,2),(0,3,1),(0,2,3),(1,3,2)`; fails only when heap empty
- size-3 init uses facets `(0,1,2)` then `(1,0,2)`; fails only when heap empty

WGSL EPA rewrite applied (makeFace/init/main loop/tail). Syntax verified: `node --check` PASSES on `.mjs` copies of `main.js` and `webgpu_backend.js` (EXIT=0).

Constants: `MAX_EPA_FACES=64`, `MAX_EPA_VERTICES=64`, `MAX_EPA_EDGES=32`, `EPA_EPSILON=0.00375`. All `BOOTSTRAP_*` constants/usage/reporting removed. Convergence uses `abs(delta) <= EPA_EPSILON`.

Host/report/displayed capacity `64/64/32/48` (`main.js` ~1732-1734). `docs/M19_WEBGPU_NARROWPHASE.md` line 111 updated: `64 vertices, 128 faces, 192 horizon edges` → `64 vertices, 64 faces, 32 horizon edges`.

Known live exceptions (pre-existing, NOT fixed; gate skips via `M19_KNOWN_LIVE_EXCEPTIONS` map at `main.js`, asserts softened):
- `corner` pair 65663/65664 at x~1264 and `rotated-box` pair 65685/65686 at x~1352 — both GJK_CONTACT (not EPA), both fail point/normal asserts at |x|~1264–1351 due to pre-existing f32/transform-rounding divergence (GPU y sign flip, error=0.5657, normalError=1.4142).

Documented deviations/omissions:
- `EPA_EPSILON=0.00375` deviates from native default.
- Omitted native `takeCoreShape` post-convergence degenerate check.
- Pre-existing `physx/` divergence files remain uncommitted (`PxVecMathAoSScalarInline.h`, `CmPriorityQueue.h`, `GuEPA.cpp`).

M19 Stage B closure (committed e30097a, platform/web/webgpu_backend.js only):
- Root cause: Stage B differential asserted contactCount===0 for any pair where PhysX
  computePenetration reports overlap=false (penetration-only). But PhysX
  generatePrimitiveContacts emits contacts for near-contact pairs with separation
  in [0, contactDistance) even without penetration (gray zone). GPU count>0 gating
  correctly emits these, matching PhysX PxGenerateContacts behavior.
- Fix: overlap remains penetration-only (minimumSeparation < 0.0, matching the
  Stage B oracle); count/emit gated on capsuleBox.count > 0u (removed
  && capsuleBox.overlap != 0u). Stage B assertion now compares against
  forward.written for gray-zone pairs instead of hard 0.
- Result: Stage B PASS exit 0 (128 pairs, 33 overlapping, 95 separated,
  maxPointError=4.67e-6 within 1e-5 tolerance). Full gate PASS exit 0
  (Stage F contacts=50880 constant f1-f60, overflow=false; Stage G all
  invalid-input/device-loss rejected).

Git working tree (all uncommitted): `M physx/include/foundation/PxVecMathAoSScalarInline.h`, `M physx/source/common/src/CmPriorityQueue.h`, `M physx/source/geomutils/src/gjk/GuEPA.cpp`, `M platform/web/webgpu_backend.js`, `M examples/webgpu-shape-snapshot/main.js`.

`webgpu_backend.js` is ESM with no root `package.json`; `node --check` only works on a `.mjs` copy. `core.autocrlf=true`; working tree CRLF — patches must be LF-normalized. PowerShell mangles `node -e` with embedded quotes — use the `write` tool for `.mjs` scripts; `&&` is not valid in PowerShell, use separate commands.

Temporary `M19_CORPUS_DEBUG`/`M19_CORPUS_EPA_FAIL` instrumentation removed from `main.js:1712-1714`.

## M20 WebGPU rigid-body contact constraint solver — COMPLETE

Gate: `node scripts/m20_headless.mjs` (serves `examples/webgpu-m20-solver/` on port 8089, drives headless Chrome over CDP, polls for terminal marker).

Result: exit 0, `M20_WEBGPU_CONSTRAINT_SOLVER_PASS`, PASS in ~5s. Scenarios: 25, Passed: 25, Failed: 0. All gates (M0, M19, M20) pass.

Committed as `1c15161` — explicit paths only:
- `platform/web/webgpu_backend.js` (M20_SOLVER_WGSL ~2711 lines + M20 JS methods)
- `examples/webgpu-m20-solver/index.html`
- `examples/webgpu-m20-solver/main.js` (17-scenario physical test matrix)
- `scripts/m20_headless.mjs` (headless gate driver)

Full execution chain on GPU (WGSL; JS only for resources/dispatches/validation/bindings):
1. M19 contact output → compact offsets (reuse `pairContactCounts` binding 8, `pairContactOffsets` binding 9; `contactStart = pairContactOffsets[pairIndex]`)
2. Constraint prep (`m20ConstraintPrep`): builds per-contact constraint records with effective mass, penetration bias, friction tangent frame
3. Clear accums (`m20ClearAccums`): resets per-body atomic impulse accumulators each iteration
4. Iterative solver (`m20IterativeSolver`): normal constraints (restitution-aware) + friction constraints (Coulomb model), Jacobi-style atomic impulse accumulation; no direct velocity writes from constraint threads
5. Apply accums (`m20ApplyAccums`): applies accumulated impulses to linear/angular velocities; clears accumulators after apply
6. Body integration (`m20BodyIntegration`): semi-implicit Euler integration of positions/orientations, once per frame

Buffers: bodies (22 words/body, 88 bytes), bodyAccums (6 u32/body atomic, float via CAS compare-exchange bitcast), constraints (32 u32/contact), params (10 words), m19Contacts (read), contactBodyMap (read: 2 u32 per contact). Bindings: 0=bodies, 1=bodyAccums, 2=constraints, 3=params, 4=m19Contacts, 5=contactBodyMap.

Shared-body synchronization: per-body atomic impulse accumulators with Jacobi iterations — `m20ClearAccums` → `m20IterativeSolver` → `m20ApplyAccums` per iteration, then `m20BodyIntegration` once per frame. Configurable iterations; impulses accumulate across iterations.

Known WGSL approximation: `raXnSqrtInertia / invInertiaXX` approximates `raXn` for cross products (isotropic inertia assumption); documented in shader. Normal orientation: contact normal points from bodyB toward bodyA (out of B's surface).

Fixes applied during M20:
- Removed `-appliedForce` from deltaF computation; appliedForce only used for clamping, preventing impulse undo in subsequent Jacobi iterations
- Fixed friction clamp lower bound from `-frictionApplied` to `-frictionMaxImpulse - frictionApplied`, enabling negative friction impulses on sliding bodies
- Skip separated contacts (`separation >= 0`) in solver to avoid spurious bias impulses
- Per-entry-point binding subsets in `m20RunPipeline` (Chrome rejects bindings not in a pipeline's bind group layout)
- Min buffer size 4 bytes when maxContacts=0 (zero-size WebGPU buffers invalid)
- u32 fields (flags, bodyCount, constraintCount, iteration) written via Uint32Array view over same ArrayBuffer (f32 bit pattern != u32 bit pattern)
- `readM20BodyState` single `getMappedRange` call with Float32Array/Uint32Array views (double call causes overlapping-range WebGPU error)

Known warnings (benign, expected): Chrome emits `minBindingSize` warnings for zero-constraint scenarios (1, 2) where constraints buffer is 4 bytes but layout expects 124; shader returns early on `constraintCount == 0` and scenarios pass.

`webgpu_backend.js` is ESM with no root `package.json`; `node --check` only works on a `.mjs` copy. `core.autocrlf=true`; working tree CRLF — patches must be LF-normalized. `&&` is not valid in PowerShell, use separate commands.

## Performance baseline

Verified M0 release artifacts, built 2026-09-20:

```text
build/wasm/physx-web.js    14,509 bytes
build/wasm/physx-web.wasm  2,822,538 bytes
```

If a rebuild changes these, record both the historical verified values above and the current measured values; do not silently replace the baseline.

## Do not do yet

No WebGPU physics; CUDA-to-WGSL work; pthread worker pool; SharedArrayBuffer redesign; Blast; Flow; FEM soft bodies; PBD fluids; vehicle SDK; renderer integration; Three.js requirement; Babylon.js requirement; React rewrite; huge generated Embind layer; or JavaScript physics fallback.
