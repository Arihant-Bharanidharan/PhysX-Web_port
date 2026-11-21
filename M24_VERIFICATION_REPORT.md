# M24 Verification Report — Full Physics State Rollback Engine

**Milestone:** M24 — Full Physics State Rollback Engine (checkpoint / restore / resimulate / branch)
**Base commit:** `502ecc1` — "M23: WebGPU scene queries end-to-end"
**Commit:** `M24: Full physics state rollback engine` (this report is committed with the code)
**Date:** Sat Nov 21 2026
**Status:** GATE PASS — `M24_WEBGPU_ROLLBACK_PASS`

---

## Scope

M24 adds whole-scene checkpoint / restore / resimulate / branch to the existing
PhysX-Web WebGPU backend (`platform/web/webgpu_backend.js`), covering the full
state accumulated across M18–M23: rigid bodies and their accumulators, contact
pairs / manifolds and constraint state, joints, M21 particles, M22 FEM /
deformables, M23 query shapes, and scene metadata. Checkpoints are versioned
binary blobs (magic + format version + backend id + 6 sections + CRC32) that
round-trip through a real WebGPU device: raw production GPU buffers are copied
to CPU-visible staging buffers on capture and written back on restore, with
derived state rebuilt by WGSL compute kernels. There is no JavaScript CPU
physics fallback — every physics step and every state write-back runs in WGSL.

Fixed timestep is strict: `scene.simulate(dt, inputs)` accepts only the exact
configured `dt` and rejects any other value; inputs are passed per-step and are
never stored in a checkpoint. Scalar timestep is preserved as the exact JS
number in scene configuration, converted to f32 only on disk and in
compatibility comparisons (documented as a deliberate decision).

Determinism is **measured, not promised**: Jacobi contact/particle atomics,
contact-slot ordering, M21 grid atomics and M22 f32 atomics make bitwise
equality unattainable, so the gate reports forward-vs-resim deviations with
explicit tolerances (0.02 short horizon; 0.05 for 240/600 steps). No M25
bitwise-determinism claim is made.

A dedicated headless gate (`scripts/m24_headless.mjs`, HTTP server on port
8091 with ephemeral Chrome CDP) drives the browser demo
(`examples/webgpu-m24-rollback/`) and emits `M24_WEBGPU_ROLLBACK_PASS` only on
full matrix success. The PASS marker is the **first** output line and the
scenario tally the **second**; the device-loss scenario runs **last**. Headless
failures exit nonzero and never leave a PASS marker behind.

---

## Implementation summary

All M24 code lives in `platform/web/webgpu_backend.js`:

- **Versioned binary codec** — `M24_MAGIC=0x4d323443`,
  `M24_FORMAT_VERSION=1`, `M24_BACKEND_IDENTIFIER=0x5057472`,
  `M24_HEADER_BYTES=160`, `M24_MAX_SECTIONS=8`. A bounds-checked little-endian
  writer/reader (`m24Writer`/`m24Reader`) plus CRC32 give stable serialization,
  overflow/bounds validation, no raw pointers, and stable config hashes
  (`m24ConfigHash` over `m24StableStringify(normalizedOptions)`).
- **WGSL snapshot/restore kernels** — copy production buffers to/from staging
  and rebuild derived state (contact/constraint/particle/deformable derived
  fields) on restore. WGSL binding layout:
  `0 bodies, 1 bodyAccums, 2 contactBodyMap, 3 contacts, 4 counters,
  5 shapes, 6 joints, 7 records, 8 m24p, 9 constraints`.
- **Production scene API** — `createCheckpoint()`, `simulate(dt, inputs)`,
  `restoreCheckpoint(cp)`, `releaseCheckpoint(cp)` plus `rollbackToFrame`,
  `forkCheckpoint`, `getCheckpointStats`, `setCheckpointMemoryBudget`, and a
  bounded ring buffer. All mutating ops go through `scene.submit(task)`, which
  serializes concurrent calls (single-flight) and prevents failure poisoning:
  `const result = enqueue.then(task); enqueue = result.catch(() => {}); return result;`.
- **Backends / teardown** — `createPhysicsScene(options)` routes to
  `m24CreateScene`; `destroy()` tears down M24 scenes before M23 scenes;
  `physicsFeatures` advertises `supportsWebgpuRollback`,
  `checkpoint-rollback`, `versioned-binary-checkpoints`,
  `gpu-state-snapshot-restore`. Handles are mutable (no `Object.freeze`) so
  `releaseCheckpoint()`/`destroy()` can mark them released; released/foreign
  handles are rejected. Forks are independent scenes restored from identical
  bytes with a fresh released flag and owner.
- **Transactions** — parse/compat/count validation → shadow capture → create
  any needed deformable resources → write raw state + rebuild derived →
  commit, or restore the shadow and mark the scene `dead` on device loss,
  giving atomic failure semantics.

**Demo / test assets** (`examples/webgpu-m24-rollback/`): `scenarios.js` (the
29-scenario matrix), `main.js` (headless runner + terminal marker report), and
`index.html` (demo page).

---

## Gate result

```
node scripts/m24_headless.mjs
[m24-headless] PASS in 162.1s
M24_WEBGPU_ROLLBACK_PASS | Scenarios: 29 / Passed: 29 / Failed: 0
```

- **Independent verifier lane (re-run):** `PASS in 166.0s`, 29/29, same
  `intel/gen-12lp` GPU — the gate is reproducible across runs.
- **GPU:** `intel/gen-12lp`, real WebGPU device. Capabilities:
  `intel/gen-12lp; rollback=true`.
- **Binary format:** 6600 B, 6 sections, CRC32 `0xf40aa400`, payload 6440 B;
  versioned header with bounds/overflow validation and structural corruption
  rejection.
- **Capture telemetry:** `captureMs` 5.400 (verifier 5.700), 6696 B captured.
- **Frame-accurate restore:** frame 12 → 5, generation 1 → 2, Δ = 0; body
  bytes, time and generation round-trip exactly; deformable Δpos = 0.
- **Branch / fork:** independent scenes from identical bytes, branch Δ =
  0.000000; `rollbackToFrame(12)` uses checkpoint@10 + 2 replay steps.
- **Ring buffer:** 5 evictions, peak 13008 B; evicted handles released;
  `setCheckpointMemoryBudget(0)` clears the ring.
- **Atomic corruption rejection:** mutated-payload handle rejected via CRC32 /
  parse / compatibility; scene remains usable at frame 3. Structural
  corruption (magic/version/backend/section count) also rejected.
- **Inputs separation:** per-step impulse Δv = 4.9667 is removed on restore —
  inputs never leak into checkpoint state.
- **Single-flight:** 8 concurrent `simulate` calls → 8 serialized frames, zero
  errors.
- **Determinism (measured):** 60-step forward-vs-resim max|Δ| = 0.000e+0;
  long-horizon 240-step and 600-step branch resim max|Δ| = 0.000e+0 — within
  the stated tolerances. No bitwise-equality or M25 determinism claim.
- **Benchmarks:** 4 captures / 4 restores, captureMs 4.900, restoreMs 5.400,
  peak 27168 B.
- **Device loss (LAST):** second backend destroyed → reason `destroyed`; all
  subsequent GPU work rejected.
- **Console:** no errors other than the pre-existing favicon 404 and
  `powerPreference` warnings.

The 29 scenarios: backend capability flags; fixed timestep; versioned binary
header + CRC32; WGSL rigid-body gravity; checkpoint telemetry; frame-accurate
restore; sleep/wake round-trip; kinematic flag round-trip; destroy-and-recreate
actor lifecycle; joints; particles spawn/despawn; FEM deformables add/remove;
query shapes + GPU raycast; branch/fork; foreign handles + cross-config
rejection; `rollbackToFrame`; ring buffer + memory budget; released handles;
corrupt payload; structural corruption; configHash/timestep compatibility;
inputs separation; single-flight; 60-step forward-vs-resim; 240-step resim;
600-step branch resim; stats/benchmarks; idempotent destruction; device loss
(LAST).

---

## Regressions

| Regression | Gate / Driver | Result |
|---|---|---|
| M0 (native baseline) | `bash ./scripts/test-m0.sh` (WSL2, PhysX 5.11.0) | **PASS** — `M0 native PASS; verified WASM artifacts present.`; falling box settles y=0.500 (frames 90–270); WASM js=26503, wasm=3196206 bytes (historical 14509/2822538 — recorded, not a failure) |
| M4 (native scene queries) | `cmake --build build/native-wsl --target scene_queries_native` + run (WSL2) | **PASS** — `M4_BUILD_OK`, `M4_EXIT=0`, no `FAIL:` lines |
| M19 (capsule/box contact oracle) | `scripts/m19_headless.mjs` | **PASS** — exit 0, `PASS in 8.3s` (report's own `M19_STATUS=ACTIVE` is its milestone self-status, not a gate failure) |
| M20 (constraint solver) | `scripts/m20_headless.mjs` | **PASS** — exit 0, `PASS in 4.2s`, Scenarios 25 Passed 25 Failed 0 |
| M21 (particles) | `scripts/m21_headless.mjs` | **PASS** — exit 0, `PASS in 65.3s`, Scenarios 18 Passed 18 Failed 0 |
| M22 (FEM / deformables) | `scripts/m22_headless.mjs` | **PASS** — exit 0, `PASS in 41.4s`, Scenarios 65 Passed 65 Failed 0 |
| M23 (scene queries) | `scripts/m23_headless.mjs` | **PASS** — exit 0, `PASS in 4.2s`, Scenarios 14 Passed 14 Failed 0 |
| M24 (this milestone) | `scripts/m24_headless.mjs` | **PASS** — exit 0, `PASS in 162.1s` (verifier re-run `166.0s`), Scenarios 29 Passed 29 Failed 0 |

Notes:
- M0 and M4 ran in WSL2 (canonical native reference per AGENTS.md); the broken
  Windows MinGW 6.3 toolchain was not used. M0/M4 share `build/native-wsl`
  (Ninja), so M4 was built/run after M0.
- Browser gates were run sequentially to avoid static-server port contention
  (m20/m22 both use 8089; m19 walks up from 8088).
- M0/M4 and all browser gates were executed and their results recorded above.

---

## Commit contents (explicit paths only)

Staged via explicit `git add <path>` (no `git add -A`, no `git reset --hard`,
no `git clean -fd`) and committed together with this report:

- `platform/web/webgpu_backend.js` (M24 codec + WGSL + scene API + wiring)
- `examples/webgpu-m24-rollback/index.html`
- `examples/webgpu-m24-rollback/main.js`
- `examples/webgpu-m24-rollback/scenarios.js`
- `scripts/m24_headless.mjs`
- `M24_VERIFICATION_REPORT.md`

**Unrelated dirty/untracked files deliberately preserved (NOT committed):**
- `physx/include/foundation/PxVecMathAoSScalarInline.h` (modified)
- `physx/source/common/src/CmPriorityQueue.h` (modified)
- `physx/source/geomutils/src/gjk/GuEPA.cpp` (modified)
- `M21_VERIFICATION_REPORT.md` (untracked)
- `M22_VERIFICATION_REPORT.md` (untracked)
- `examples/webgpu-m19-stage-b/`, `examples/webgpu-m19-stage-c/` (untracked)
- `query` (untracked)
- `scripts/m19_probes/*` (untracked)

`build/native-wsl/` (M0/M4 build output) is git-ignored and not committed.

---

## Milestone gate

```
M24_WEBGPU_ROLLBACK_PASS | Scenarios: 29 / Passed: 29 / Failed: 0
```

---

## Final Classification

**M24: PASS**

- Gate emits `M24_WEBGPU_ROLLBACK_PASS` as the first output line with
  `Scenarios: 29 / Passed: 29 / Failed: 0` as the second, on full matrix
  success; nonzero exit and no PASS marker on failure.
- All requirements met: real WebGPU GPU snapshot/restore over production
  buffers with no JavaScript physics fallback; versioned binary format with
  bounds/overflow validation, CRC32 and stable serialization; full production
  API (checkpoint/restore/release/simulate/rollbackToFrame/fork/stats/budget/ring)
  with async, single-flight, stale/released-handle rejection and atomic
  failure; object lifecycle create+destroy across restore; joints, shapes,
  particles, deformables and queries; frame-accurate fixed-timestep restore
  with measured (not promised) determinism; 29 scenarios; long-horizon
  240/600-step resim; benchmarks; WebGPU safety; browser demo; all regressions
  preserved; source-control discipline.
- Determinism deviations are reported with explicit tolerances; no
  bitwise-equality or M25 determinism claim is made.
- M24 is complete on top of M23 (`502ecc1`). No further work on M24 required;
  M25 is **not** started by this milestone.
