# M25 — Deterministic-Oriented Physics Backend — Verification Report

**Status:** GATE PASS — `M25_WEBGPU_DETERMINISM_PASS`
**Base commit:** `eb1c434c8d670e63eb883c9e8b652cb00841af42`
**Gate:** `node scripts/m25_headless.mjs` (port 8092, real WebGPU adapter)
**Device measured:** `intel/gen-12lp` (no device fabricated)

---

## 1. What M25 delivers

A real deterministic forward-execution path for the WebGPU physics backend,
implemented entirely in `platform/web/webgpu_backend.js`. The FAST profile is
byte-for-byte unchanged; a new `physicsMode:"deterministic"` profile selects
the deterministic kernels.

- **Physics-affecting nondeterminism removed at the source.** Every GPU float
  accumulation that feeds physics (M20 constraint/contact impulses, joint
  impulses, gravity, records) is rewritten from the original order-dependent
  atomic compare-exchange loop into (1) a **scatter of uniquely-owned
  contribution records** (`M25Contrib`, one record per constraint and per joint)
  and (2) a **fixed-order per-body gather** into `M25Accum`. Each body's six
  impulses are written exactly once by the gather. This removes shared f32
  reduction-order dependence rather than masking it with precision tricks.
- **Stable ordering.** Contact slots use the upper-triangle pair ordinal
  instead of an atomic counter; pair processing, manifolds, constraint prep and
  solver iterations are fixed-order. `atomicMax` is used only for counters.
  Warm-start/cache state is preserved; no contact is silently dropped.
- **No substitutes.** No CPU/JS physics fallback, no disabled physics, no
  precision-only substitute, no O(N²) shortcut, no fake bitwise equality.
- **Profile + validation.** `m25NormalizeProfile` produces a frozen
  `{mode, fixedTimeStep, seed}` (default seed `0x1a2b3c4d`). Deterministic mode
  requires `fixedTimeStep:true`; invalid mode/empty seed/variable timestep are
  rejected with `RangeError` (no silent fallback). M21 particles and M22
  deformables are **explicitly rejected** in deterministic mode with an
  unsupported status, not silently degraded. M24 `configHash` is unchanged.
- **Canonical hashing.** `RigidHash`, `ParticleHash`, `FEMHash`,
  `ConstraintHash`, `SceneHash`, `TotalStateHash` are exposed via `hashState()`.
  Hashing reads only authoritative buffers (`m20.bodiesBuffer`,
  `m20.constraintsBuffer`, `m20.contactBodyMapBuffer`, `m24Counters`). Padding,
  scratch (`m25.contribBuffer`, `m25.bodyAccumsBuffer`) and the M24
  handle-safety `sceneGeneration` nonce are excluded. The exact hash is
  reported separately from physical/numerical comparison.
- **First-divergence debugger + input trace.** `captureDeterminismSnapshot()`,
  `bisectFirstDivergence()` and a stable input trace localize the first
  diverging frame/subsystem/field.
- **M24 integration.** Checkpoint format extended backward-compatibly:
  `M25_CONSTRAINTS:6` (full constraint buffer) and `M25_CONTACT_STATE:7`
  (bodyMap + counters + contacts). Older M24 checkpoints parse unchanged;
  `M24_MAX_SECTIONS=8`. Simulate → 120 → checkpoint → 600 → Hash A,
  restore → resim → 600 → Hash B, plus fork branches.

---

## 2. Gate result (executed)

```
node scripts/m25_headless.mjs
M25_WEBGPU_DETERMINISM_PASS | Scenarios: 33 / Passed: 33 / Failed: 0
exit code: 0
```

Mandated report lines emitted by the gate (verbatim, measured):

```
M25_WEBGPU_DETERMINISM_PASS
Scenarios: 33 / Passed: 33 / Failed: 0
Real WebGPU WGSL deterministic forward path: uniquely-owned contribution records + fixed-order gather; no CPU/JS physics fallback, no precision-only substitute, no disabled physics, no dropped contacts
Tier A (same-device bitwise): MANDATORY and asserted — identical deterministic scenes produce identical canonical TotalStateHash; any mismatch fails this gate
Tier B (cross-device numerical): investigated and measured, never guaranteed or fabricated
Tier C (cross-backend): differences reported only, never conflated with bitwise/numerical/physical/stability claims
Canonical state hashing excludes padding and scratch; exact hash is distinct from physical/numerical comparison
GPU: intel/gen-12lp
profile: mode=deterministic fixedTimeStep=true seed=0x1a2b3c4d
shared M24 configHash: 8205384
```

Failures exit nonzero and never leave a PASS marker. The demo lives in
`examples/webgpu-m25-determinism/` (`index.html`, `main.js`, `scenarios.js`).

### Measured determinism evidence

| Check | Result |
|---|---|
| Tier A frame 0 | `e33d4a63` |
| Tier A frame 60 | `f1f72ec4` — two independent identical scenes, bitwise equal |
| Tier A frame 240 | `72785596` — two independent identical scenes, bitwise equal |
| Tier A frame 600 | `1084af0d` — two independent identical scenes, bitwise equal |
| Tier A frame 1200 | `12783e62` — two independent identical scenes, bitwise equal |
| frame 30 hashes | rigid=`ba7a3c95` constraint=`74c2edd5` scene=`8b4a1d06` total=`9d51e097` |
| exact snapshot @ frame 60 | bodies / constraints / bodyMap / counters identical |
| stable contact count @ frame 60 | 12 |
| constraintHash w/ joints + friction @ frame 90 | `9847a108` |
| checkpoint@120 → 600 Hash A | `1084af0d` |
| restore → resim 600 Hash B | `1084af0d` — **bitwise equal** |
| bisection after restore | clean across 61 frames |
| fork at frame 180 | diverged from unbranched trajectory (expected physical divergence) |
| first-divergence debugger | `frame=0 subsystem=bodies field=posX byteDiff=4 abs=1.000e-3` (injected fault, correctly localized) |
| destroy/recreate @ frame 45 | bitwise identical `bf0a7972` |
| identical stable-sequence input traces | identical state at frame 30 |
| stress horizons | 60 / 240 / 600 / 1200 frames |
| scenario matrix | 33 scenarios |

### Performance (reported, not asserted)

60 frames on `intel/gen-12lp`: **FAST = 5356.9 ms**, **DETERMINISTIC = 1797.9 ms**
(ratio 0.34×). This is a performance observation only; correctness is never
inferred from it, and the FAST profile is not modified.

### Tier classification (measured, never conflated)

- **Tier A — same-device bitwise: PASS (mandatory).** Asserted by the gate;
  any mismatch fails it. Verified across two independent identical scenes at
  frames 60/240/600/1200 and across checkpoint restore→resim.
- **Tier B — cross-device numerical: INVESTIGATED / PARTIAL.** No additional
  hardware is available in this environment; the gate explicitly reports that
  cross-device runs require additional hardware and fabricates none. Numerical
  differences, if any, would be reported only — never claimed as bitwise.
- **Tier C — cross-backend: REPORTED ONLY / PARTIAL.** No second backend is
  present. Differences are never conflated with bitwise, numerical, physical or
  stability claims.

---

## 3. Regression matrix (all executed in this pass)

| Milestone | Command | Result |
|---|---|---|
| M0 (native baseline) | `./scripts/test-m0.sh` (WSL2, PhysX 5.11.0) | **PASS** — `M0_EXIT=0`; falling box settles y=0.500 |
| M4 (native scene queries) | `cmake --build build/native-wsl --target scene_queries_native` + run (WSL2) | **PASS** — `M4_EXIT=0`, no `FAIL:` lines |
| M19 (capsule/box contact oracle) | `node scripts/m19_headless.mjs` | **PASS** — exit 0, `PASS in 13.9s` (all diagnostic markers PASS; `M19_STATUS=ACTIVE` is milestone self-status, not a gate failure) |
| M20 (constraint solver) | `node scripts/m20_headless.mjs` | **PASS** — exit 0, `M20_WEBGPU_CONSTRAINT_SOLVER_PASS`, 25/25 |
| M21 (particles) | `node scripts/m21_headless.mjs` | **PASS** — exit 0, `M21_WEBGPU_PARTICLES_PASS`, 18/18 |
| M22 (FEM / deformables) | `node scripts/m22_headless.mjs` | **PASS** — exit 0, `M22_WEBGPU_FEM_DEFORMABLES_PASS`, 65/65 |
| M23 (scene queries) | `node scripts/m23_headless.mjs` | **PASS** — exit 0, `M23_WEBGPU_SCENE_QUERIES_PASS`, 14/14 |
| M24 (rollback) | `node scripts/m24_headless.mjs` | **PASS** — exit 0, `M24_WEBGPU_ROLLBACK_PASS`, 29/29 |
| **M25 (this milestone)** | `node scripts/m25_headless.mjs` | **PASS** — exit 0, `M25_WEBGPU_DETERMINISM_PASS`, 33/33 |

M0 and M4 ran in WSL2 (canonical native reference per `AGENTS.md`); the broken
Windows MinGW 6.3 toolchain was not used. All browser gates ran against a real
Chrome/WebGPU adapter. Benign console noise (`favicon.ico` 404, Windows
`powerPreference` warning) is not a gate failure.

---

## 4. Independent verifier lane

A separate verifier lane re-executed `node scripts/m25_headless.mjs` from
scratch (its own fresh browser run) and independently reviewed the diff, the
anti-pattern surface and the source-control state. Results from **its** run:

```
EXIT_CODE=0
M25_WEBGPU_DETERMINISM_PASS        (present; FAIL marker absent — full-log scan: NO FAIL MARKER)
Scenarios: 33 / Passed: 33 / Failed: 0
PASS in 153.6s
GPU: intel/gen-12lp (diag gpu:true, device vendor=intel architecture=gen-12lp)
```

Claim-by-claim, confirmed from the verifier's own output:

- Real WebGPU adapter, not fabricated (report explicitly states no cross-device
  or cross-backend device is fabricated).
- Tier A bitwise across two independent identical scenes at frames 60/240/600/
  1200: `f1f72ec4` / `72785596` / `1084af0d` / `12783e62`.
- Checkpoint@120→600 Hash A `1084af0d` == restore→resim Hash B `1084af0d`
  (bitwise equal).
- First-divergence debugger localizes an injected fault
  (`frame=0 subsystem=bodies field=posX byteDiff=4 abs=1.000e-3`), proving the
  hash is state-sensitive (equality is meaningful, not vacuous).
- Identical stable-sequence input traces → identical state at frame 30;
  fork at frame 180 diverged (expected physical divergence); destroy/recreate
  bitwise-identical at frame 45 (`bf0a7972`).
- Internal consistency: Tier A frame 1200 `12783e62` == 1200-step stress
  result; frame 600 `1084af0d` == checkpoint A/B; contact count 12 and
  `constraintHash ... 9847a108` confirm physics is active (not disabled);
  bisection clean across 61 frames.
- Performance reported only in the verifier run: 60 frames FAST = 4713.1 ms,
  DETERMINISTIC = 1223.1 ms (ratio 0.26×). The implementer's run measured
  5356.9 ms / 1797.9 ms (0.34×). Both are reported-only, never asserted, and
  the run-to-run spread (and deterministic reading faster than FAST) is a
  measurement artifact with no correctness impact.

**Verifier anti-pattern scan: clean.** No CPU/JS physics fallback, no disabled
physics, no fake/vacuous bitwise equality, no precision-only substitute, no
dropped contacts, no shared f32 reduction-order dependence (unique contribution
records + fixed-order gather, integer `atomicMax` counters only). FAST path is
unchanged (moved verbatim into the `else` branch). No High/Medium/Low findings.

**Independent verifier VERDICT: PASS.**

---

## 5. Source-control safety

- Base HEAD verified `eb1c434c8d670e63eb883c9e8b652cb00841af42` before changes.
- Only M25 paths staged: `platform/web/webgpu_backend.js`,
  `scripts/m25_headless.mjs`, `examples/webgpu-m25-determinism/`, and this
  report.
- Pre-existing dirty tracked files (`physx/include/foundation/PxVecMathAoSScalarInline.h`,
  `physx/source/common/src/CmPriorityQueue.h`, `physx/source/geomutils/src/gjk/GuEPA.cpp`)
  and pre-existing untracked files (`M21_VERIFICATION_REPORT.md`,
  `M22_VERIFICATION_REPORT.md`, `examples/webgpu-m19-stage-b/`,
  `examples/webgpu-m19-stage-c/`, `query`, `scripts/m19_probes/*`) were left
  untouched. No `git reset --hard`, `git clean -fd` or `git add -A` was used.
- **Clean detached worktree gate on committed source: PASS.** Created a clean
  detached worktree at the M25 commit (`15c5116d019ba93c5b46bb44cadcdfdbf918f789`)
  outside the repository (`D:\TEMP\opencode\m25-clean-15c5116`) with an empty
  `git status`, then ran `node scripts/m25_headless.mjs` there. The gate derives
  `repoRoot` from its own script location, so it served the worktree's committed
  files, not the dirty working tree. Result:
  `M25_WEBGPU_DETERMINISM_PASS`, `Scenarios: 33 / Passed: 33 / Failed: 0`,
  `PASS in 159.4s`, exit 0, real `intel/gen-12lp` adapter, no FAIL marker.
  Tier A frame 60/240/600/1200 = `f1f72ec4`/`72785596`/`1084af0d`/`12783e62`;
  checkpoint A == restore→resim B == `1084af0d`; debugger, input trace, fork,
  destroy/recreate and 12-contact/9847a108 constraint evidence all reproduced.
  (Performance reported only: FAST=6054.4 ms, DETERMINISTIC=1217.7 ms, 0.20×.)

---

## 6. Final Classification

```
M0–M24: PRESERVED
M25: PASS
M26: NOT STARTED
```

### Per-area verdicts

| Area | Verdict |
|---|---|
| Tier A same-device bitwise determinism (mandatory) | **PASS** |
| Tier B cross-device numerical (measured / reported only) | **PARTIAL** — single device; no fabrication |
| Tier C cross-backend differences (reported only) | **PARTIAL** — single backend |
| Stable contact ordering / pairs / manifolds / constraint prep / warm-start | **PASS** |
| Deterministic float accumulation (no shared reduction-order dependence) | **PASS** |
| FAST profile untouched | **PASS** |
| Profile validation / fixed-step scheduling / stable seed / config locking | **PASS** |
| Explicit unsupported status for M21 particles / M22 deformables | **PARTIAL** — explicitly unsupported by design (no silent fallback) |
| Canonical hashing (padding/scratch excluded; exact ≠ physical/numerical) | **PASS** |
| M24 checkpoint/restore/resim/branch integration + backward compatibility | **PASS** |
| First-divergence debugger + stable input trace | **PASS** |
| 33-scenario matrix + 60/240/600/1200 stress | **PASS** |
| Browser demo + headless gate + marker + nonzero exit on failure | **PASS** |
| Full regressions M0, M4, M19–M25 | **PASS** |
| Independent verifier lane | **PASS** — fresh run, exit 0, 33/33, all claims confirmed, no findings |
| Source-control safety + clean detached worktree gate | **PASS** — explicit-path staging, pre-existing changes preserved, clean detached-worktree gate 33/33 |

M25 is complete on top of `eb1c434c8d670e63eb883c9e8b652cb00841af42`. No
M25.1 / M25.2 / M25.A sub-milestones were created, and M26 was not started.
