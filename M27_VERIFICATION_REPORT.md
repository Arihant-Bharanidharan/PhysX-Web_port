# M27 — Same-Device Zero-Copy WebGPU Render Interop — Verification Report

**Status:** GATE PASS — `M27_RENDER_INTEROP_PASS`
**Implementation commit:** `6485eda97aeeb5ba0d83e71d03bdaa391ad311c9`
**Implementation base:** `9ec498726782e890abb1f243aa16f26e772f1449` (M25 report commit)
**Gate:** `node scripts/m27_headless.mjs` (port 8094, real WebGPU adapter)
**Device measured:** `intel/gen-12lp` (no device fabricated)
**Scenario matrix:** 21 / 21
**Combined gate:** `node scripts/m26_m27_integration.mjs` → `M26_M27_INTEGRATION_PASS`, 10/10

---

## 1. What M27 delivers

M27 exposes the **production physics GPU buffers directly to the renderer on the
exact same `GPUDevice`**, with no duplication of state on the CPU and no copy on
the forward path. It is implemented in `platform/web/m27_render_interop.js`, with
a deliberately minimal set of additions to `platform/web/webgpu_backend.js`.

**API**

```js
const device = await initializeWebGPUDevice();
const scene = await createPhysicsScene({ device });   // device-owned
const renderer = await createRenderer({ device, canvas });
const interop = createRenderInterop({ device, renderer });
await interop.attachScene(scene);                     // or attach to a replay scene
scene.step(dt);                                        // forwards to real simulate(dt)
renderer.renderScene(interop);
```

**Device identity and ownership.** A module-local `WeakMap` is keyed by the exact
`GPUDevice` returned from `initializeWebGPUDevice()`. The backend exposes the
real device as `backend.gpuDevice` (`backend.device` is metadata only).
`initializeWebGPUDevice` is idempotent only for that registered device.
`createPhysicsScene({device})`, `createRenderer({device,canvas})` and
`createRenderInterop` all require the exact registered device; forged and real
but unregistered `GPUDevice` objects are rejected. `createPhysicsScene` returns a
thin `Proxy` that forwards real scene methods and adds
`step(dt) → scene.simulate(dt)` — no new physics.

**Zero-copy proof.** The interop binds the **production** buffers as read-only
WGSL storage:

- M20 rigid transforms (`bodiesBuffer`, 88-byte stride) with real draw instances
- M21 particle state + active flags (`particleState`, `particleParams`, 32-byte stride)
- M22 volume vertices and surface vertices/indices (`volume-1`, `surface-1`, `triIndices-1`)
- collision primitives (`collisionSpheres-1`, `collisionBoxes-1`, `collisionPlanes-1`)

Buffer identities are verified explicitly (not just sizes). On the verified
forward path: **host readbacks = 0, per-frame sim→render copies = 0, staging
copies = 0, uploads = 0**, with `validationErrors = 0`. There is no CPU duplicate
world and no WebGL proxy. `token=1 sync=none` — a same-device read-only storage
binding needs no CPU-GPU synchronization.

**Rendering.** Five pipelines (`rigid`, `particles`, `volume`, `surface`,
`collision`) render real transforms, M21 positions, M22 volume/surface vertices,
topology/indices, dynamic deformation and multiple deformables/materials with
collision sync. Normals are recomputed every frame in the fragment stage as
screen-space derivative flat normals `cross(dpdx(world), dpdy(world))` from
deformed GPU positions — there is **no sim→render normal buffer**. WGSL stage
separation (vertex-only vs fragment-only) is enforced. Only static uniforms
(48 bytes) are written by the renderer; they are unchanged across a render.

**Fallback, counted separately.** `path:"copy"` performs a one-time labelled
GPU→GPU staging copy for resources that require `COPY_SRC`; it is explicitly
excluded from the verified zero-copy path and reported separately
(`fallback staging copies=9, staging bytes=4472`). `rebuild()` rejects unknown
paths fail-closed. Generation invalidation is detected (`generation 1 → 2`) and
rebuild restores validity; destroyed scenes/resources and cross-owner misuse are
rejected. Memory is bounded: `production=4472 B`, `rendererOwned=80 B`,
`staging=0 B` on the direct path, with no per-frame reallocation.

**Minimal upstream divergence.** `platform/web/webgpu_backend.js` gains only:
`getRenderInteropResources()`, `supportsWebgpuRenderInterop: true`,
`particles.params` exposure, `COPY_SRC` usage on M22 static index/collision
buffers and the M21 `particleParamsBuffer`, plus adapter summary / hardware
gating. No physics logic is changed.

**Measured hardware benchmark.** `mean=226.710 ms p50=225.250 ms p95=254.370 ms
p99=262.335 ms` on `intel/gen-12lp`, computed only after `assertRealHardware()`
accepts the adapter (fallback adapters, empty vendor/architecture and software
tokens are rejected). These numbers are reported, never used to infer
correctness, and no software device is presented as hardware.

---

## 2. Gate result (executed)

```
node scripts/m27_headless.mjs
exit code: 0
log: build/m27-gate-final.log
```

Mandated report lines emitted by the gate (verbatim, measured):

```
===== M27 BROWSER REPORT =====
M27_RENDER_INTEROP_PASS
Scenarios: 21 / Passed: 21 / Failed: 0
True same-device zero-copy physics->WebGPU render interop: production M20 rigid, M21 particle and M22 deformable GPUBuffers bound directly as read-only WGSL storage
Forward path verified: host readbacks = 0, per-frame sim->render copies = 0, staging copies = 0; no CPU physics world and no WebGL proxy
Screen-space derivative normals recomputed from deformed GPU positions every frame (fragment-only), with no sim->render normal buffer
Explicit labelled GPU->GPU copy fallback is counted separately and excluded from the verified zero-copy path
GPU: intel/gen-12lp
device token=1 vendor=intel arch=gen-12lp
forged + real unregistered GPUDevice objects both rejected
rigid=32 particles=16 volume=4 surface=3 tris=1
frame advanced 0 -> 1 through the real GPU scene
static uniform bytes=48 (unchanged across a render)
token=1 sync=none — same-device read-only storage binding; no CPU-GPU synchronization
buffer identities verified: rigid, particleState, particleParams, volume-1, surface-1, triIndices-1, collisionSpheres-1, collisionBoxes-1, collisionPlanes-1
rigid draw instances=32 buffer=production
particle draw instances=16 params stride=32
volume instances=4 surface vertices=3
collision instances=3
pixel checksum 36561871 -> 36555218; nonClear 76800 -> 76800
generation 1 -> 2 invalidated then rebuilt
ownership violations and destroyed resources all rejected
fallback staging copies=9, staging bytes=4472; direct path unchanged
12 frames: hostReadbacks=0 simToRenderCopies=0 stagingCopies=0 uploads=0
validationErrors=0 pixelReadbacks=3 forwardHostReadbacks=0
pipelines=rigid,particles,volume,surface,collision; normals=screen-space derivative flat normals: cross(dpdx(world), dpdy(world))
production=4472 B rendererOwned=80 B staging=0 B
hardware=intel/gen-12lp mean=226.710ms p50=225.250ms p95=254.370ms p99=262.335ms
ownership drained from 1/1/1 to 0/0/0
===== END M27 BROWSER REPORT =====
```

Nonfatal console noise only: `favicon.ico` 404 and Chrome's Windows
`powerPreference`-ignored warning. No FAIL marker and no `not ok` line.

### Combined integration gate (executed)

```
node scripts/m26_m27_integration.mjs
exit code: 0
log: build/m26-m27-integration-final.log
```

```
===== M26+M27 BROWSER REPORT =====
M26_M27_INTEGRATION_PASS
Checks: 10 / Passed: 10 / Failed: 0
Combined gate: M26 production physics recorder/replay + M27 true same-device zero-copy WebGPU render interop
One exact GPUDevice owns recording, replay, physics buffers and renderer; no silent device switching
M26 Mode A exact Tier A hash identity + Mode B nearest-snapshot deterministic reconstruction
Forward render path: host readbacks = 0, sim->render copies = 0, staging copies = 0 on the verified direct path
device token=1 vendor=intel arch=gen-12lp
container bytes=1250040 payload=1249784 crc=0x8cbd52c0 frames=0..8
corruption rejected; clean reload configHash=0xeb8ff3cb seed=439041101
Tier A: 9 frames bitwise-identical including rigid, particle and deformable state
reconstruction stable: frame6=a728d9bc checkpoints=4,8 (nearest snapshot + ordered inputs, no interpolation)
navigation: seek4 -> step5 -> back4 -> play/pause -> branch@2 (stopped)
rendered 8 replay frames 1..8; pixels 36462778 -> 36521753; direct zero-copy, buffers=9
generation 2 -> 3 invalidated then rebuilt; destroyed scene rejected
recorder 479960/67108864 B; fallback staging copies=9 bytes=4472; direct path unchanged
ownership drained to 0/0/0; foreign device + invalid owners rejected
===== END M26+M27 BROWSER REPORT =====
```

Combined recording seeds rigid + joint + particles + deformable **before**
`recorder.start()`. Rendering uses a fresh replay (`seek(0)`),
`attachSceneToDevice()` and `stepForward()` + render per frame; a separate replay
is used for navigation because `stepBackward` may replace the scene via
`reconstruct()`. Replay scenes land on the exact device through the exported
`getDeviceBackend(device)`.

Clean detached worktree re-runs (committed source only, see §6): M27
`21/21` and combined `10/10`, both exit 0, all markers present
(`build/clean-m27-gate.log`, `build/clean-combo-gate.log` in the worktree).

---

## 3. Scenario matrix (21, all executed and passing)

Source: `examples/webgpu-m27-render-interop/scenarios.js` (`await test(...)` names).

1. `initializeWebGPUDevice` registers the exact GPUDevice and is idempotent
2. foreign devices are rejected for scene, renderer and interop creation
3. production resource descriptors expose exact GPUBuffers and strides
4. `createPhysicsScene` is device-owned and `step(dt)` forwards to real `simulate()`
5. renderer binds the same device and writes only static uniforms
6. direct interop proves single-device identity and ownership
7. direct path binds exact production GPU buffers (no duplicates)
8. rigid transform draw uses the production M20 buffer with 88-byte stride
9. particle state and active flags are bound as production storage
10. deformable volume vertices and surface indices are bound directly
11. collision sphere/box/plane buffers are bound from production
12. dynamic deformation is visible with stable buffers and zero uploads
13. scene generation invalidation is detected; rebuild restores validity
14. cross-owner and destroyed-resource misuse is rejected
15. explicit GPU→GPU copy fallback is separated from the zero-copy path
16. sustained step+render frames keep host readbacks and copies at zero
17. validation scopes are clean and pixel readback is counted separately
18. WGSL stage separation and screen-space normals strategy are enforced
19. renderer memory is bounded and no buffer is reallocated per frame
20. real-hardware step+render benchmark reports mean/P50/P95/P99
21. destroying interop, renderer and scene drains device ownership

Combined gate checks (`examples/webgpu-m26-m27-integration/scenarios.js`):

1. same GPUDevice identity + capability advertisement, no silent switching
2. real M26 recording from M27-renderable scene with versioned container + integrity
3. container integrity/corruption rejection + config reload
4. Mode A exact Tier A canonical hash identity via `verifyDeterministic`
5. Mode B nearest-snapshot replay is deterministic and stable
6. replay navigation API `seek`/`stepForward`/`stepBackward`/`play`/`pause`/`branchFrom`
7. M27 zero-copy render of M26 replay frames on the same device
8. generation/device-loss invalidation + explicit rebuild
9. bounded memory + separately counted copy fallback
10. cleanup/ownership drain + fail-closed

---

## 4. Regression matrix (all executed in this pass)

| Milestone | Command | Result |
|---|---|---|
| M0 (native baseline) | `bash ./scripts/test-m0.sh` (WSL2) | **PASS** — `M0_EXIT=0` (`build/m0-native-rerun.log`) |
| M4 (native scene queries) | WSL2 cmake build + run | **PASS** — `M4_EXIT=0` (`build/m4-native-rerun.log`) |
| M19 | `node scripts/m19_headless.mjs` | **PASS** — exit 0, marker True, 10.4 s |
| M20 | `node scripts/m20_headless.mjs` | **PASS** — exit 0, marker True, 5.3 s |
| M21 | `node scripts/m21_headless.mjs` | **PASS** — exit 0, marker True, 60.6 s |
| M22 | `node scripts/m22_headless.mjs` | **PASS** — exit 0, marker True, 38.5 s |
| M23 | `node scripts/m23_headless.mjs` | **PASS** — exit 0, marker True, 3.5 s |
| M24 | `node scripts/m24_headless.mjs` | **PASS** — exit 0, 29/29/0, 156.2 s |
| M25 | `node scripts/m25_headless.mjs` | **PASS** — exit 0, 58/58/0, 406.8 s, configHash `8205384` |
| M26 | `node scripts/m26_headless.mjs` | **PASS** — exit 0, 30/30/0, 6.2 s |
| **M27 (this milestone)** | `node scripts/m27_headless.mjs` | **PASS** — exit 0, `M27_RENDER_INTEROP_PASS`, 21/21/0, 20.0 s |
| M26+M27 | `node scripts/m26_m27_integration.mjs` | **PASS** — exit 0, `M26_M27_INTEGRATION_PASS`, 10/10/0, 12.4 s |

M0/M4 ran in WSL2 (canonical native reference per `AGENTS.md`); the broken
Windows MinGW 6.3 toolchain was not used. All browser gates used real Chrome /
WebGPU on `intel/gen-12lp`. M25 invariants are unchanged (58/58, configHash
`8205384`, Tier A frame hashes `e33d4a63` / `f1f72ec4` / `72785596` /
`1084af0d` / `12783e62`, FAST WGSL byte-for-byte unchanged). No readback was
added to any M20–M25 ordinary path.

---

## 5. Independent verifier lane

Independent `swarm-reviewer` lanes ran with fresh context over M27 and the
combined gate.

- **M27 verdict: PASS** with one MEDIUM hardware-gating advisory. Fixed by adding
  `isFallbackAdapter` to `adapterSummary()`, threading `powerPreference` and
  `forceFallbackAdapter` through `requestWebGPUBackend(...)` into
  `requestAdapter`, and gating `benchmark()` with `assertRealHardware()` (rejects
  fallback adapters, empty vendor/architecture and software tokens such as
  `swiftshader`, `llvmpipe`, `lavapipe`, `softpipe`, `swrast`, `warp`, `mesa
  offscreen`, `microsoft basic render`). Benchmark output now reports
  `hardwareVerified:true` / `hardwareIdentity`. Gate re-run after the fix:
  exit 0, 21/21.
- **Combined verdict: no CRITICAL/HIGH.** MEDIUM observation: counters could read
  as "vacuous" because the forward counters are zero. This is refuted by the
  same run measuring non-zero **fallback staging copies=9 / bytes=4472** and
  non-zero **pixelReadbacks=3**, proving the instrumentation observes real
  traffic and that the zero values are specific to the verified direct path.
- Anti-pattern audit: no CPU physics world, no JS per-vertex copy, no WebGL
  proxy, no per-frame `mapAsync`/`readBuffer` on the forward path, no silent
  device switching. The only added backend changes are the resource accessor,
  capability flag, `particles.params`, and the minimal `COPY_SRC` usages.

---

## 6. Source-control safety

- Implementation committed explicitly as
  `6485eda97aeeb5ba0d83e71d03bdaa391ad311c9` (base
  `9ec498726782e890abb1f243aa16f26e772f1449`), +4791/−8 lines across 15 files.
- Only explicit paths were staged (no `git add -A`): the two new platform modules,
  the three gate drivers, `platform/web/webgpu_backend.js`, and the nine
  HTML/JS files of the three new examples. Protected dirty `physx/` C++ patches
  and protected untracked M19 probe/stage files remain untouched. No
  `git reset --hard`, `git clean -fd` or `git add -A`.
- **Clean detached worktree gate on committed source: PASS.** Detached worktree
  `D:/TEMP/opencode/m26-m27-clean-6485eda` at the implementation commit with
  empty `git status` ran all three gates with exit 0 and all markers (§2).

---

## 7. Final classification

```
M0–M26: PRESERVED
M27: FULL
M28: NOT STARTED
```

### Per-area verdicts

| Area | Verdict |
|---|---|
| Exact GPUDevice identity + ownership; forged/unregistered devices rejected | **PASS** |
| Production rigid/particle/deformable GPUBuffers bound as read-only WGSL storage | **PASS** |
| Zero host readbacks / sim→render copies / staging copies / uploads on forward path | **PASS** |
| No CPU duplicate world, no JS per-vertex copy, no WebGL proxy | **PASS** |
| Real transforms, particle positions, volume/surface vertices, topology, dynamic deformation, collision sync | **PASS** |
| Fragment-only screen-space derivative normals; no sim→render normal buffer | **PASS** |
| Labelled GPU→GPU copy fallback counted separately and excluded | **PASS** |
| Generation invalidation, rebuild, destroyed-resource + cross-owner rejection | **PASS** |
| Bounded renderer memory; no per-frame reallocation; validation errors = 0 | **PASS** |
| Real-hardware benchmark with mean/P50/P95/P99 and hardware gating | **PASS** |
| 21-scenario matrix + 10-check combined gate + headless markers + nonzero exit on failure | **PASS** |
| Full regressions M0, M4, M19–M27 + clean detached worktree gate | **PASS** |

---

## 8. Limitations / non-blocking observations

- Combined check 8 is labelled "generation/device-loss invalidation", but the
  tested invalidation is `destroy()` + generation bump; an actual `device.lost`
  promise event is not exercised.
- Combined check 7 performs pixel readback for verification; it is reported
  separately (`pixelReadbacks=3`, `forwardHostReadbacks=0`) and is not part of the
  `hostReadbacks=0` forward-path claim.
- Gate drivers key PASS on the terminal marker prefix and do not parse
  `consoleErrors` or the count line; counts are derived from the `await test(...)`
  invocations in `scenarios.js` and confirmed by the emitted report lines.
- One raw replay object in combined check 2 is not explicitly destroyed before
  the check ends; it is device-owned and released by the harness teardown.
- Timing figures come from a single `intel/gen-12lp` adapter; cross-device and
  cross-backend performance is not claimed.
- M28 (CUDA replacement / WebGPU architecture work) was not started, per the
  milestone schedule.

---

## 9. Reproduction

```bash
node scripts/m27_headless.mjs
node scripts/m26_m27_integration.mjs
node scripts/m26_headless.mjs
```

Implementation: `platform/web/m27_render_interop.js`,
`platform/web/webgpu_backend.js`, `platform/web/m26_recorder.js`.
Demos: `examples/webgpu-m27-render-interop/` and
`examples/webgpu-m26-m27-integration/`.
Gate drivers: `scripts/m27_headless.mjs`, `scripts/m26_m27_integration.mjs`.
