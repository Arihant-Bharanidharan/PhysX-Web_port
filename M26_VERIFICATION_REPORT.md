# M26 — Full Physics Recorder / Replay — Verification Report

**Status:** GATE PASS — `M26_PHYSICS_RECORDER_REPLAY_PASS`
**Implementation commit:** `6485eda97aeeb5ba0d83e71d03bdaa391ad311c9`
**Implementation base:** `9ec498726782e890abb1f243aa16f26e772f1449` (M25 report commit)
**Gate:** `node scripts/m26_headless.mjs` (port 8093, real WebGPU adapter)
**Device measured:** `intel/gen-12lp` (no device fabricated)
**Scenario matrix:** 30 / 30

---

## 1. What M26 delivers

M26 adds a production recording/replay layer for the existing WebGPU physics
backend. It is implemented in `platform/web/m26_recorder.js`, exposed through
the public scene API in `platform/web/webgpu_backend.js`, and does **not**
duplicate, replace or approximate any physics: every replayed frame is a real
deterministic `simulate()` step on the same GPU backend. M24 checkpoints and M25
canonical hashing are reused, not reimplemented.

**Recorder API**

```js
const recorder = scene.createRecorder({
  checkpointInterval, hashInterval, mode, memoryBudgetBytes,
});
await recorder.start();
// ... real scene inputs / lifecycle mutations / simulate() ...
await recorder.stop();
const bytes = await recorder.export();
const replay = await scene.loadRecording(bytes);
await replay.seek(240);
await replay.stepForward();
await replay.stepBackward();
await replay.play();
await replay.pause();
const branch = await replay.branchFrom(120);
```

`recorder.getStats()` returns
`{state, options, initialFrame, finalFrame, events, checkpoints, hashes,
bytesAccounted, memoryBudgetBytes}`.

**What is actually recorded.** Config / profile / timestep / solver options;
frame-0 canonical hash and initial M24 checkpoint; body and joint identities;
ordered inputs with the **impulse-vs-force operation preserved** (`op` 0/1);
lifecycle mutations (sleep / wake / kinematic / spawn / despawn) labelled as
produced at `scene.frame + 1`; constraints; particle and FEM state via embedded
M24 checkpoint sections; scene mutations; periodic M24 checkpoints; and M25
canonical hashes. On replay, lifecycle mutations for a frame are applied first,
then all inputs for that frame are applied in one real `simulate()` step.

**Modes.**

- **Mode A (deterministic):** exact Tier A canonical-hash identity is a hard
  assertion (`verifyDeterministic()`); incompatible strict configs are rejected
  rather than silently accepting a replay that cannot be exact.
- **Mode B (state playback):** reconstructs from the nearest checkpoint at or
  before the requested frame and applies ordered deterministic inputs forward
  to the target frame. `nearestCheckpoint()` never falls forward to a future
  snapshot. There is **no interpolation and no fabricated "exact state"** —
  mid-interval reconstruction is documented as replay of real steps.

**Container.** Versioned 256-byte binary header (magic `0x5236324d`, version 1),
section directory at offset 96, up to 8 sections, CRC32 over the payload
(`integrityCrc`, header offset 60) and a second CRC32 over the entire 256-byte
header with its own slot zeroed (header offset 64). The M24 checkpoint codec is
reused verbatim for checkpoint sections. The format contains no raw pointers,
no GPU padding and no process-address dependence. `loadRecording()` validates
bounds, truncation, overflow, invalid mode / intervals / sectionCount /
payloadSize, bad magic / version / backend identifier, payload CRC, header CRC,
checkpoint index and invalid records — all fail closed.

**Bounded memory and lifecycle.** Recorded bytes are accounted against
`memoryBudgetBytes`; exceeding the budget throws instead of silently dropping
events. `destroy()` on both recorder and replay is idempotent and rejects
further operations. Replay runs on the same exact GPUDevice — no silent backend
switching, no CPU duplicate world and no GPU readback on the recorded forward
path.

Measured capture (from the gate): `events=2`, `hashes=9`, `cps=2`, checkpoint
frames `4,8`; input effect `control=a5b1b1e4` vs `replay=2ed316bf`
(demonstrating inputs actually change state on replay, not a no-op); container
`configHash=0x7d3448`, frames `0..8`, `1232226 B` (payload `1231970 B`,
`crc=0xb1b50fbd`).

---

## 2. Gate result (executed)

```
node scripts/m26_headless.mjs
exit code: 0
log: build/m26-gate-final.log
```

Mandated report lines emitted by the gate (verbatim, measured):

```
===== M26 BROWSER REPORT =====
M26_PHYSICS_RECORDER_REPLAY_PASS
Scenarios: 30 / Passed: 30 / Failed: 0
Real WebGPU physics recorder/replay: versioned binary container, M24 checkpoint reuse, M25 canonical hashing; every replayed frame is a real deterministic step (no interpolation, no fabricated exact state)
Mode A (deterministic): exact Tier-A canonical hash identity is a hard assertion; incompatible strict configs are explicitly rejected
Mode B (state playback): nearest snapshot + ordered deterministic input replay with documented reconstruction; no fake interpolation
Bounded memory, valid state transitions, stable frames, branch isolation, corruption/bounds/overflow validation, ownership/cleanup safety
No JavaScript physics, no CPU duplicate world, no silent backend switching, no GPU readback on the recorded forward path
GPU: intel/gen-12lp
M26 format: magic=0x5236324d version=1 sections=7
capture: events=2 hashes=9 cps=2
container: configHash=0x7d3448 frames=0..8
input effect: control=a5b1b1e4 replay=2ed316bf
lifecycle: verified 9 frames with sleep/wake/kinematic events
identities: bodies=[1:1,2:1,3:1,4:1] joints=1
checkpoint frames: 4,8
container bytes=1232226 payload=1231970 crc=0xb1b50fbd
Tier A: 9 frames bitwise-identical
diagnostics: 9 completed frames, 0 failures
state-playback seek(4): e927dc85
stable reconstruction frame 6: 17cae0bd
play/pause advanced to frame 7/8
memory accounted=790384 B budget=67108864 B
M26 GREEN: 30 scenarios, real WebGPU device intel/gen-12lp
===== END M26 BROWSER REPORT =====
```

Clean detached worktree re-run (committed source only, see §6):
`M26_PHYSICS_RECORDER_REPLAY_PASS`, `30/30`, exit 0, `intel/gen-12lp`,
`build/clean-m26-gate.log` in the worktree.

Nonfatal console noise only: `favicon.ico` 404 and Chrome's Windows
`powerPreference`-ignored warning. No FAIL marker and no `not ok` line.

---

## 3. Scenario matrix (30, all executed and passing)

Source: `examples/webgpu-m26-recorder/scenarios.js` (`await test(...)` names).

1. backend advertises real M26 recorder capability + format metadata
2. `createRecorder` rejects a non-scene / missing backend
3. deterministic recording refuses a FAST profile (no silent fake replay)
4. recorder state machine: idle → recording → paused → recording → stopped → exported
5. recorder rejects invalid transitions (double start, export before stop, stop twice)
6. initial M24 checkpoint + frame-0 canonical hash captured before any step
7. container records real config / profile / timestep / solver options
8. ordered inputs persisted with impulse-vs-force op preserved
9. lifecycle mutations (sleep/wake/kinematic/spawn) persisted and replayed
10. joint/constraint identities reproduced across replay
11. periodic M24 checkpoints embedded verbatim
12. versioned container: 7 sections, CRC over payload, 256-byte header
13. container metadata round-trips through `loadRecording`
14. MODE A: deterministic resimulation reproduces every canonical hash
15. MODE A: full-state divergence report is clean (no fabricated exactness)
16. MODE B: seek to a checkpoint frame restores exact snapshot state
17. MODE B: seek to a mid-interval frame reconstructs via ordered replay + is stable
18. `stepForward` advances exactly one frame
19. `stepBackward` returns to the previous frame
20. `play`/`pause` advances frames asynchronously and stops cleanly
21. `branchFrom` produces an independent replay with identical hashes
22. branch isolation: advancing a branch does not mutate the parent
23. bounded memory: accounted bytes stay within the configured budget
24. memory overflow is rejected (no silent event drops)
25. truncated / undersized recording rejected
26. bad magic / version / backend identifier rejected
27. invalid mode / intervals / sectionCount / payloadSize rejected
28. corrupt payload CRC / checkpoint index overflow / invalid record rejected
29. ownership / lifecycle safety: destroyed scene and replay reject operations
30. no silent backend switching; same GPUDevice; stable deterministic bytes

Additional negative tests folded into scenarios 25–28 include a deliberately
corrupted **header CRC** (not only payload CRC), and a truncation that preserves
the 256-byte header so the `payloadSize`/bounds path is exercised rather than
the smaller-than-header path.

---

## 4. Regression matrix (all executed in this pass)

| Milestone | Command | Result |
|---|---|---|
| M0 (native baseline) | `bash ./scripts/test-m0.sh` (WSL2, PhysX 5.11.0) | **PASS** — `M0_EXIT=0`, WASM artifacts present (`build/m0-native-rerun.log`) |
| M4 (native scene queries) | `cmake --build build/native-wsl --target scene_queries_native -j 2` + run (WSL2) | **PASS** — `M4_BUILD_OK`/`M4_RUN_OK`, `M4_EXIT=0`, no `FAIL:` lines (`build/m4-native-rerun.log`) |
| M19 | `node scripts/m19_headless.mjs` | **PASS** — exit 0, marker True, 10.4 s |
| M20 | `node scripts/m20_headless.mjs` | **PASS** — exit 0, marker True, 5.3 s |
| M21 | `node scripts/m21_headless.mjs` | **PASS** — exit 0, marker True, 60.6 s |
| M22 | `node scripts/m22_headless.mjs` | **PASS** — exit 0, marker True, 38.5 s |
| M23 | `node scripts/m23_headless.mjs` | **PASS** — exit 0, marker True, 3.5 s |
| M24 | `node scripts/m24_headless.mjs` | **PASS** — exit 0, `M24_WEBGPU_ROLLBACK_PASS`, 29/29/0, 156.2 s |
| M25 | `node scripts/m25_headless.mjs` | **PASS** — exit 0, `M25_WEBGPU_DETERMINISM_PASS`, 58/58/0, 406.8 s, configHash `8205384` |
| **M26 (this milestone)** | `node scripts/m26_headless.mjs` | **PASS** — exit 0, `M26_PHYSICS_RECORDER_REPLAY_PASS`, 30/30/0, 6.2 s |
| M27 | `node scripts/m27_headless.mjs` | **PASS** — exit 0, `M27_RENDER_INTEROP_PASS`, 21/21/0, 20.0 s |
| M26+M27 combined | `node scripts/m26_m27_integration.mjs` | **PASS** — exit 0, `M26_M27_INTEGRATION_PASS`, 10/10/0, 12.4 s |

M0 and M4 ran in WSL2 (canonical native reference per `AGENTS.md`); the broken
Windows MinGW 6.3 toolchain was not used. All browser gates ran against a real
Chrome/WebGPU adapter (`intel/gen-12lp` where reported). Full evidence:
`build/regression-m19.log` … `build/regression-m25.log`,
`build/regression-matrix-summary.txt`. The summary regex did not extract a count
line for m19–m22 (shown as `?` there); the markers and the direct exit codes
above are authoritative.

M25 invariants remain intact: 58/58, configHash `8205384`, Tier A frame 0
`e33d4a63`, 60 `f1f72ec4`, 240 `72785596`, 600 `1084af0d`, 1200 `12783e62`,
checkpoint A == B `1084af0d`, `DETERMINISTIC_TWO_WAY_FIXED_ORDER_GATHER`, and the
FAST WGSL module byte-for-byte unchanged.

---

## 5. Independent verifier lane

Independent `swarm-reviewer` lanes ran with fresh context (no shared working
state with the implementer) over M26, M27 and the combined gate.

- **M26 verdict: qualified PASS.** No CRITICAL or HIGH findings. MEDIUM findings
  were addressed: `hashAtFrame(frame)` now returns the freshly recomputed
  canonical hash string (`(await scene.hashState()).totalStateHash`) rather than
  a hash-state object; a full-header CRC32 was added at header offset 64 and is
  validated on load; `rejectsAsync` normalizes RegExp-in-label; the test header
  map uses `HDR.dir = 96`; and a header-CRC corruption negative test was added.
  After each fix the M26 gate was re-run and returned exit 0 / 30-of-30.
- **M27 verdict: PASS** with one MEDIUM hardware-gating advisory, since fixed:
  `adapterSummary()` reports `isFallbackAdapter`,
  `requestWebGPUBackend({powerPreference, forceFallbackAdapter})` threads both
  options into `requestAdapter`, and `benchmark()` calls `assertRealHardware()`
  before sampling (rejecting fallback adapters, empty vendor/architecture and
  software tokens). Benchmark output now carries `hardwareVerified:true` and
  `hardwareIdentity`.
- **Combined verdict: no CRITICAL/HIGH.** MEDIUM/LOW/NIT observations are listed
  as limitations in §8.

The post-fix gates all pass; no substantive finding remains open.

---

## 6. Source-control safety

- Implementation base HEAD verified `9ec498726782e890abb1f243aa16f26e772f1449`
  before changes; implementation committed explicitly as
  `6485eda97aeeb5ba0d83e71d03bdaa391ad311c9` (parent `9ec4987…`), diff
  `HEAD~1→HEAD` = +4791/−8 lines across 15 files.
- Only explicit paths were staged: `platform/web/m26_recorder.js`,
  `platform/web/m27_render_interop.js`, `platform/web/webgpu_backend.js`,
  `scripts/m26_headless.mjs`, `scripts/m27_headless.mjs`,
  `scripts/m26_m27_integration.mjs`, and the nine HTML/JS files under
  `examples/webgpu-m26-recorder/`, `examples/webgpu-m27-render-interop/` and
  `examples/webgpu-m26-m27-integration/`. Verified via `git status --short` and
  `git diff --cached --stat`. No `git add -A`.
- Pre-existing dirty tracked files (`physx/include/foundation/PxVecMathAoSScalarInline.h`,
  `physx/source/common/src/CmPriorityQueue.h`,
  `physx/source/geomutils/src/gjk/GuEPA.cpp`) and pre-existing untracked files
  (`examples/webgpu-m19-stage-b/`, `examples/webgpu-m19-stage-c/`, `query`,
  `scripts/m19_probes/*`) were left untouched. No `git reset --hard`,
  `git clean -fd` or `git add -A` was used.
- **Clean detached worktree gate on committed source: PASS.** A detached worktree
  at `D:/TEMP/opencode/m26-m27-clean-6485eda`, checked out at
  `6485eda97aeeb5ba0d83e71d03bdaa391ad311c9` with empty `git status`, ran all
  three gates with exit 0 and all markers:
  - `node scripts/m26_headless.mjs` → `M26_PHYSICS_RECORDER_REPLAY_PASS`,
    `30/30`, `intel/gen-12lp`, `container bytes=1232226 crc=0xb1b50fbd`,
    `Tier A: 9 frames bitwise-identical` (`build/clean-m26-gate.log`)
  - `node scripts/m27_headless.mjs` → `M27_RENDER_INTEROP_PASS`, `21/21`,
    `hostReadbacks=0 simToRenderCopies=0 stagingCopies=0 uploads=0`,
    `validationErrors=0` (`build/clean-m27-gate.log`)
  - `node scripts/m26_m27_integration.mjs` → `M26_M27_INTEGRATION_PASS`,
    `10/10`, `container bytes=1250040 crc=0x8cbd52c0`
    (`build/clean-combo-gate.log`)
  This proves the gates pass from committed source alone, not from uncommitted
  working-tree state.

---

## 7. Final classification

```
M0–M25: PRESERVED
M26: FULL
M27: FULL
M28: NOT STARTED
```

### Per-area verdicts

| Area | Verdict |
|---|---|
| Versioned binary container + payload/header CRC + bounds/truncation/overflow validation | **PASS** |
| M24 checkpoint reuse + M25 canonical hashing (no reimplementation) | **PASS** |
| Full lifecycle capture (config, timestep, solver, identities, inputs, forces, impulses, kinematics, spawn/despawn, constraints, particles, FEM, mutations) | **PASS** |
| Impulse-vs-force op preserved through replay | **PASS** |
| Mode A exact Tier A canonical hash identity; strict configs rejected | **PASS** |
| Mode B nearest-snapshot + ordered deterministic replay; no interpolation / fake exact state | **PASS** |
| `seek` / `stepForward` / `stepBackward` / `play` / `pause` / `branchFrom` + branch isolation | **PASS** |
| Bounded memory + no silent event drops | **PASS** |
| Ownership, device identity, cleanup, fail-closed on corruption | **PASS** |
| 30-scenario matrix + headless gate + marker + nonzero exit on failure | **PASS** |
| Full regressions M0, M4, M19–M27 + combined gate | **PASS** |
| Independent verifier lanes + clean detached worktree gate on committed source | **PASS** |

---

## 8. Limitations / non-blocking observations

- The M26 banner statement "no GPU readback on the recorded forward path"
  describes the forward physics path; it is not an assertion that no GPU readback
  exists anywhere in the verification harness (M27 reports pixel readbacks
  separately).
- `recorder.getStats().bytesAccounted` is an accounting heuristic; it does not
  include the small post-capture diagnostics array. The hard guarantee is the
  budget check, not exact byte parity with allocator telemetry.
- Mode B deliberately accepts a FAST profile because it records and replays real
  ordered inputs; only Mode A requires the deterministic strict config.
- The M26 gate driver keys PASS on the terminal marker prefix; it does not parse
  the `Scenarios:` count line or `consoleErrors`. The count is derived from the
  30 `await test(...)` invocations in `scenarios.js`, confirmed by inspection and
  by the emitted `30 / 30` report line.
- Cross-device and cross-backend replay compatibility is not claimed; only the
  measured `intel/gen-12lp` device was available.

---

## 9. Reproduction

```bash
# from repository root, with Chrome available
node scripts/m26_headless.mjs
node scripts/m27_headless.mjs
node scripts/m26_m27_integration.mjs

# native reference (WSL2)
bash ./scripts/test-m0.sh
```

Implementation: `platform/web/m26_recorder.js`, `platform/web/webgpu_backend.js`.
Demo: `examples/webgpu-m26-recorder/` (`index.html`, `main.js`, `scenarios.js`).
Gate driver: `scripts/m26_headless.mjs`.
