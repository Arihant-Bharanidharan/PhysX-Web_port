# M25 — Deterministic-Oriented Physics Backend — Verification Report

**Status:** GATE PASS — `M25_WEBGPU_DETERMINISM_PASS`
**Implementation commit:** `179201fa0a8157cea939e018a66f3079ef7d4e66`
**Implementation base:** `afab7128d160634724fca456dac932d5720b3a88`
**Gate:** `node scripts/m25_headless.mjs` (port 8092, real WebGPU adapter)
**Device measured:** `intel/gen-12lp` (no device fabricated)
**Scenario matrix:** 58 / 58 (33 original M25 + 25 mandatory particle / FEM / coupling / rollback / stress)

---

## 1. What M25 delivers

A real deterministic forward-execution path for the WebGPU physics backend,
implemented entirely in `platform/web/webgpu_backend.js`. The FAST profile is
byte-for-byte unchanged (its WGSL/module was moved verbatim into an `else`
branch); a new `physicsMode:"deterministic"` profile selects the deterministic
kernels. The deterministic path covers **all implemented physics subsystems** —
rigid bodies, constraints/contacts, M21 particles, M22 deformables, and genuine
two-way rigid↔particle / rigid↔deformable coupling — with bitwise determinism
graded Tier A and asserted by the gate.

- **Physics-affecting nondeterminism removed at the source.** Every GPU float
  accumulation that feeds physics (M20 constraint/contact impulses, joint
  impulses, gravity, records) is rewritten from the original order-dependent
  atomic compare-exchange loop into (1) a scatter of uniquely-owned contribution
  records (`M25Contrib`, one record per constraint and per joint) and (2) a
  fixed-order per-body gather into `M25Accum`. Each body's six impulses are
  written exactly once by the gather. This removes shared f32 reduction-order
  dependence rather than masking it with precision tricks.
- **Stable ordering.** Contact slots use the upper-triangle pair ordinal
  instead of an atomic counter; pair processing, manifolds, constraint prep and
  solver iterations are fixed-order. Integer atomics are used only for counters
  and scratch allocation. Warm-start/cache state is preserved; no contact is
  silently dropped.
- **Deterministic M21 particles.** The deterministic CLOTH/PBD path compacts
  particles per grid cell, sorts each cell's list (`m21SortCellParticlesDet`)
  after `m21CellFill` and before `m21NeighborSearch`, and processes neighbours
  in ascending index order. This removes the cell-order nondeterminism that
  otherwise leaks into PBD. Neighbour truncation at `maxNeighborsPerParticle=16`
  is deterministic (24-particle stress case).
- **Deterministic M22 deformables.** The deterministic FEM kernel uses the same
  fixed-order element/vertex traversal, with vertex flags bit 0 = fixed and bit 1
  = active.
- **Genuine two-way coupling (not a claim, a measured behaviour).** A set of WGSL
  modules — `couplingBuildBodies`, `couplingSolve`, `couplingGatherElement`,
  `couplingGatherBody`, `couplingApplyBody` — reads live body state from
  `m20.bodiesBuffer` and deformable/particle element state on the GPU (no
  readback). One uniquely-owned contribution record is produced per
  `(element, body)` pair; a fixed ascending gather produces the element impulse
  and the body impulse in WGSL, and `couplingApplyBody` writes bodyState
  linVel/angVel words as a single writer with no atomics. Colliders are
  sphere approximations of sphere-shaped bodies (`shapeKind==1`); static spheres
  (`invMass==0`) are immovable. Restitution 0, friction 0.5. This is real
  rigid↔particle and rigid↔deformable two-way coupling, not soft-block-on-static
  contact and not a one-way force.
- **No substitutes.** No CPU/JS physics fallback, no disabled physics, no
  frozen simulation, no removed forces/collisions, no weakened constraints, no
  precision-only substitute, no O(N²) production shortcut, no fake bitwise
  equality.
- **Profile + validation.** `m25NormalizeProfile` produces a frozen
  `{mode, fixedTimeStep, seed}` (default seed `0x1a2b3c4d`). Deterministic mode
  requires `fixedTimeStep:true`; invalid mode/empty seed/variable timestep are
  rejected with `RangeError` (no silent fallback). M24 `configHash` is unchanged
  (`8205384`). Particles and deformables are **accepted and simulated
  deterministically** in this profile; the FAST profile explicitly advertises
  no bitwise/coupling guarantee.
- **Canonical hashing.** `RigidHash`, `ParticleHash`, `FEMHash`,
  `ConstraintHash`, `SceneHash`, `TotalStateHash` are exposed via `hashState()`.
  Hashing reads only authoritative buffers (`m20.bodiesBuffer`,
  `m20.constraintsBuffer`, `m20.contactBodyMapBuffer`, `m24Counters`, M21
  particle state, M22 element state). Padding, scratch
  (`m25.contribBuffer`, `m25.bodyAccumsBuffer`, coupling contribution/body-delta
  scratch) and the M24 handle-safety `sceneGeneration` nonce are excluded. The
  exact hash is reported separately from physical/numerical comparison, and the
  first-divergence debugger proves it is state-sensitive (not vacuous).
- **First-divergence debugger + input trace.** `captureDeterminismSnapshot()`,
  `bisectFirstDivergence()` and a stable input trace localize the first
  diverging frame/subsystem/field. Snapshots include particle (12-word rows),
  volume and surface rows.
- **M24 integration.** Checkpoint format extended backward-compatibly:
  `M25_CONSTRAINTS:6` (full constraint buffer) and `M25_CONTACT_STATE:7`
  (bodyMap + counters + contacts). Older M24 checkpoints parse unchanged;
  `M24_MAX_SECTIONS=8`. Simulate → 120 → checkpoint → 600 → Hash A,
  restore → resim → 600 → Hash B, plus fork branches. Coupled checkpoints
  restore particle and deformable state as well.

---

## 2. Gate result (executed)

```
node scripts/m25_headless.mjs
M25_WEBGPU_DETERMINISM_PASS | Scenarios: 58 / Passed: 58 / Failed: 0
exit code: 0
```

Mandated report lines emitted by the gate (verbatim, measured):

```
M25_WEBGPU_DETERMINISM_PASS
Scenarios: 58 / Passed: 58 / Failed: 0
Real WebGPU WGSL deterministic forward path: uniquely-owned contribution records + fixed-order gather; no CPU/JS physics fallback, no precision-only substitute, no disabled physics, no dropped contacts
Tier A (same-device bitwise): MANDATORY and asserted — identical deterministic scenes produce identical canonical TotalStateHash; any mismatch fails this gate
Tier B (cross-device numerical): investigated and measured, never guaranteed or fabricated
Tier C (cross-backend): differences reported only, never conflated with bitwise/numerical/physical/stability claims
Canonical state hashing excludes padding and scratch; exact hash is distinct from physical/numerical comparison
GPU: intel/gen-12lp
backend physicsFeatures: aabb-broadphase, px-default-simulation-filter-exact-probe, sphere-sphere-penetration-probe, sphere-sphere-contact-point-probe, sphere-capsule-contact-point-probe, sphere-box-contact-point-probe, sphere-box-penetration-probe, box-box-penetration-probe, sphere-capsule-penetration-probe, capsule-capsule-penetration-probe, checkpoint-rollback, versioned-binary-checkpoints, gpu-state-snapshot-restore, deterministic-forward-path, canonical-state-hashing, deterministic-input-trace
profile: mode=deterministic fixedTimeStep=true seed=0x1a2b3c4d
two-way coupling: body vX=-9.900e-1 particle vX=-9.900e-1 hash=8b21b313
deformable det+coupling path: femHash=02133a37 total=46e7a909
tiers: A=SUPPORTED_REQUIRED B=INVESTIGATED_NOT_GUARANTEED C=REPORTED_ONLY_NOT_COMPARABLE
shared M24 configHash: 8205384
seed 0x1a2b3c4d RNG[0..4]: 0.238954, 0.131600, 0.156379, 0.747785, 0.528499
frame 30 hashes: rigid=ba7a3c95 constraint=74c2edd5 scene=8b4a1d06 total=9d51e097
```

Failures exit nonzero and never leave a PASS marker. The demo lives in
`examples/webgpu-m25-determinism/` (`index.html`, `main.js`, `scenarios.js`).
The gate driver `scripts/m25_headless.mjs` contains no hardcoded scenario count;
the count is derived from the `test()` invocations in `scenarios.js`.

### Measured determinism evidence (rigid / constraints / scene)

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
| 1200-step stress | `12783e62` — hash stable, bodies finite |

### Measured M21 particle determinism

| Check | Result |
|---|---|
| frame 1 | particleHash=`542013b6`, total=`5975712b` |
| frame 10 | particleHash=`eb4e519f`, total=`aeba4e00` |
| frame 40 | particleHash=`77163a72`, total=`d0f157d7` |
| PBD non-vacuous | interacting `x=-7.500e-2 hash=eaf62255` ≠ inert `d20e8659` — neighbour solve is active |
| interleaved spawn/step | equal at frame 10: `6783c61c` |
| checkpoint@20 → 80 resim | `aecdcbe6` — bitwise equal |
| distinct initial states | `2fba7fce` ≠ `541601fa` — hash is state-sensitive |
| dense-neighbour truncation (24 particles, maxN=16) | `57508623` — bitwise equal |
| 32-particle 200-frame stress | `1a988058` — bitwise equal |

### Measured M22 deformable determinism

| Check | Result |
|---|---|
| frame 1 | femHash=`7eb515d5`, total=`18641c46` |
| frame 10 | femHash=`0439f753`, total=`c5ad0653` |
| frame 30 | femHash=`0d10065b`, total=`ea95184d` |
| FEM vertex evolution | `x: 0.000e+0 -> 1.502e-1` — integration is active |
| checkpoint@10 → 30 resim | `19a62ad6` — bitwise equal |
| distinct layouts | `2c6b5245` ≠ `3f8c1e4c` — hash is state-sensitive |

### Measured two-way coupling / mixed determinism

| Check | Result |
|---|---|
| rigid↔particle two-way | body `vX=-9.900e-1`, particle `vX=-9.900e-1`, hash=`8b21b313`; no-particle control `0.000e+0` |
| tangential friction torque | `angVelZ=-2.132e-1` vs no-spin `0.000e+0` — spin is active |
| rigid↔deformable two-way | body `vX=-2.452e+0`; no-deformable control proves reaction is active |
| two rigid colliders | `vX=[-9.900e-1, 9.900e-1]` — fixed-order gather, bitwise identical |
| static sphere | body `vX=0.000e+0`, particle `vX=0.000e+0` — immovable collider, reacting particle |
| mixed rigid+particle+FEM 120-frame | particleHash=`afcdc8fc`, femHash=`b112f168`, total=`2ce764ac` |
| coupled checkpoint@20 → 60 resim | `97312007` — bitwise equal |
| coupled bisection | clean across 41 frames |
| coupled destroy/recreate | `6cff881f` == `6cff881f` |
| interleaved mixed scenes | equal at frame 80: `9fcbd3ff` |

### Capability reporting (measured, not asserted beyond the device)

```
coupling capability: mixed=DETERMINISTIC_TWO_WAY_FIXED_ORDER_GATHER bare=NO_COUPLABLE_SUBSYSTEM_PRESENT fast=FAST_PROFILE_NOT_COUPLED
```

FAST advertises `Tier A = FAST_PROFILE_NOT_BITWISE` and
`m21Particles = "FAST"`; no false guarantee is made for it.

### Performance (reported, not asserted)

60 frames on `intel/gen-12lp`: **FAST = 4790.2 ms**, **DETERMINISTIC = 1709.6 ms**
(ratio 0.36×). This is a performance observation only; correctness is never
inferred from it, and the FAST profile is not modified.

### Tier classification (measured, never conflated)

- **Tier A — same-device bitwise: PASS (mandatory).** Asserted by the gate;
  any mismatch fails it. Verified across two independent identical scenes at
  frames 60/240/600/1200, across checkpoint restore→resim, and across particle /
  FEM / coupling / mixed / rollback / stress scenarios.
- **Tier B — cross-device numerical: INVESTIGATED / NOT GUARANTEED.** No
  additional hardware is available in this environment; the gate explicitly
  reports that cross-device runs require additional hardware and fabricates
  none. Numerical differences, if any, would be reported only — never claimed
  as bitwise.
- **Tier C — cross-backend: REPORTED ONLY / NOT COMPARABLE.** No second backend
  is present. Differences are never conflated with bitwise, numerical, physical
  or stability claims.

---

## 3. Scenario matrix (58, all executed and passing)

### Original M25 matrix (1–33)

1. backend advertises real WebGPU determinism capability
2. deterministic profile normalized: mode, fixedTimeStep and 32-bit seed
3. profile rejects variable timestep in deterministic mode (no silent fallback)
4. profile rejects invalid mode and empty seed
5. deterministic profile runs genuine two-way rigid↔particle coupling (bitwise)
6. deterministic profile accepts deformables with active vertices
7. capability reporting: tiers and unsupported subsystems are explicit
8. FAST profile is advertised as non-bitwise (no false guarantee)
9. profile normalization is separate from M24 configHash
10. fixed timestep is enforced on every simulate call
11. seeded RNG is stateless, resettable and seed-derived
12. different seeds produce different RNG streams
13. input trace: valid strictly-ordered trace is accepted and normalized
14. input trace: duplicate key rejected
15. input trace: out-of-order event rejected
16. input trace: stale body handle rejected
17. input trace: conflicting and non-finite fields rejected
18. canonical hashes: all five fields present, distinct and well-formed
19. determinism snapshot exposes authoritative fields and identities
20. Tier A frame 0: two independent identical scenes hash identically
21. Tier A same-device bitwise at frames 60, 240, 600 and 1200
22. Tier A exact snapshot: no first divergence after 60 frames
23. stable contacts: contact counters equal across scenes with contacts
24. stable joints + friction: constraintHash equal across scenes
25. M24 integration: forward→120→checkpoint→600→Hash A, restore→resim→600→Hash B
26. checkpoint bisection over frames 60..120 is clean after restore
27. branches: forked checkpoint resims independently with divergent inputs
28. first-divergence debugger reports earliest frame/subsystem/field with diffs
29. scene lifecycle: destroy + recreate reproduces the same hash
30. long-horizon 1200-frame stress: hash stable and bodies finite
31. deterministic input impulse is applied through the GPU path
32. FAST vs DETERMINISTIC performance both complete; timings reported only
33. cross-hardware reporting records real device identity; no fabrication

### Mandatory particle / FEM / coupling / rollback / stress matrix (34–58)

34. capability reporting: genuine two-way coupling is advertised where implemented
35. M21 particles: bitwise-identical across frames 1/10/40
36. M21 particles: PBD neighbour solve is non-vacuous (phase-dependent)
37. M21 particles: interleaved spawn/step sequences are bitwise identical
38. M21 particles: checkpoint@20 → 80 resim is bitwise identical
39. M21 particles: different initial states produce different particleHash
40. M22 deformables: bitwise-identical across frames 1/10/30
41. M22 deformables: vertex positions evolve from integrated velocity
42. M22 deformables: checkpoint resim is bitwise identical
43. M22 deformables: different layouts produce different femHash
44. rigid↔particle coupling: bitwise over frames 1/5/20 with no-particle control
45. rigid↔particle coupling: tangential friction produces body spin
46. rigid↔deformable coupling: two-way reaction with no-deformable control
47. coupling: two rigid colliders gather fixed-order and stay bitwise identical
48. coupling: static sphere is immovable while a particle reacts
49. M21 stress: >16 neighbours truncated deterministically
50. M21 stress: 32 particles over 200 frames remain bitwise identical
51. mixed rigid+particle+FEM: bitwise identical over 120 frames
52. coupled rollback: particle + deformable resim is bitwise identical
53. coupled bisection: checkpoint resim across frames 20..60 is clean
54. hashing: particleHash and femHash are present for mixed deterministic scenes
55. snapshot + divergence: particle/volume/surface rows are captured and inspectable
56. FAST profile: particle/coupling reporting stays non-bitwise
57. coupled lifecycle: destroy/recreate reproduces identical hashes
58. mixed interleave: two scenes stepped interleaved stay bitwise identical

The 33 original scenarios were retained verbatim. Scenarios 34–58 add
mandatory bitwise coverage for particles, deformables, two-way coupling,
coupled rollback/bisection/lifecycle, dense-neighbour truncation, long-horizon
particle stress, mixed scenes, and hashing/snapshot inspectability.

---

## 4. Regression matrix (all executed in this pass)

| Milestone | Command | Result |
|---|---|---|
| M0 (native baseline) | `./scripts/test-m0.sh` (WSL2, PhysX 5.11.0) | **PASS** — `M0_EXIT=0`; falling box settles y=0.500 |
| M4 (native scene queries) | `cmake --build build/native-wsl --target scene_queries_native` + run (WSL2) | **PASS** — `M4_EXIT=0`, no `FAIL:` lines |
| M19 (capsule/box contact oracle) | `node scripts/m19_headless.mjs` | **PASS** — exit 0, `PASS in 11.7s` (all diagnostic markers PASS; `M19_STATUS=ACTIVE` is milestone self-status, not a gate failure) |
| M20 (constraint solver) | `node scripts/m20_headless.mjs` | **PASS** — exit 0, `M20_WEBGPU_CONSTRAINT_SOLVER_PASS`, 25/25 |
| M21 (particles) | `node scripts/m21_headless.mjs` | **PASS** — exit 0, `M21_WEBGPU_PARTICLES_PASS`, 18/18 |
| M22 (FEM / deformables) | `node scripts/m22_headless.mjs` | **PASS** — exit 0, `M22_WEBGPU_FEM_DEFORMABLES_PASS`, 65/65 |
| M23 (scene queries) | `node scripts/m23_headless.mjs` | **PASS** — exit 0, `M23_WEBGPU_SCENE_QUERIES_PASS`, 14/14 |
| M24 (rollback) | `node scripts/m24_headless.mjs` | **PASS** — exit 0, `M24_WEBGPU_ROLLBACK_PASS`, 29/29 |
| **M25 (this milestone)** | `node scripts/m25_headless.mjs` | **PASS** — exit 0, `M25_WEBGPU_DETERMINISM_PASS`, 58/58 |

M0 and M4 ran in WSL2 (canonical native reference per `AGENTS.md`); the broken
Windows MinGW 6.3 toolchain was not used. All browser gates ran against a real
Chrome/WebGPU adapter. Benign console noise (`favicon.ico` 404, Windows
`powerPreference` warning) is not a gate failure.

---

## 5. Independent verifier lane

An independent `swarm-reviewer` lane ran a **fresh** `node scripts/m25_headless.mjs`
from a clean state (no shared working context with the implementer), on the real
`intel/gen-12lp` WebGPU adapter. **Verdict: PASS.**

- The gate completed in **452.2 s** and printed `[m25-headless] PASS in 452.2s`.
  `scripts/m25_headless.mjs:229` sets `process.exitCode = passed ? 0 : 1`, so the
  node exit code is **0**. (Transparency: the verifier's own shell echo used bash
  `$LASTEXITCODE` syntax that PowerShell rejected, so its wrapper reported 1 —
  a wrapper artifact, not a gate failure. A direct `node` spawn of the same gate
  by the implementer also returned exit 0.)
- Markers emitted: `M25_WEBGPU_DETERMINISM_PASS` and
  `Scenarios: 58 / Passed: 58 / Failed: 0`. No FAIL marker (zero occurrences of
  `M25_WEBGPU_DETERMINISM_FAIL`, `not ok` or `FAIL in`). Only benign console
  noise (favicon 404, Chrome `powerPreference` warning).
- Tier A hashes independently reproduced: frame 0 `e33d4a63`, frame 60
  `f1f72ec4`, frame 240 `72785596`, frame 600 `1084af0d`, frame 1200 `12783e62`;
  checkpoint Hash A `1084af0d` == restore→resim Hash B `1084af0d`.
- Coupling probes independently reproduced: body/particle `vX=-9.900e-1`
  hash `8b21b313`; tangential torque `angVelZ=-2.132e-1` vs no-spin `0`;
  rigid↔deformable body `vX=-2.452e+0`; mixed 120-frame total `2ce764ac`;
  coupled resim `97312007`; coupled recreate `6cff881f`; 1200-step stress
  `12783e62`.
- Anti-pattern audit: **no findings.** Confirmed no CPU/JS physics fallback, no
  disabled or frozen physics, no removed forces/collisions or weakened
  constraints, no precision-only substitute and no O(N²) production shortcut.
  Integer atomics are used only for scratch/counters with single-writer f32
  stores; the FAST WGSL module is byte-for-byte unchanged (det kernels are
  separate concatenated modules); genuine two-way coupling math is in WGSL with
  GPU-resident body-state reads and single-writer body-delta writes (no
  `mapAsync`/`readBuffer`). The `await test(` count is 58 and each bitwise
  scenario is backed by an `assert(ha === hb, ...)`.
- Source-control state at audit time: `HEAD = 179201fa0a8157cea939e018a66f3079ef7d4e66`;
  the two production files are tracked and clean (committed change),
  `git diff` empty; the pre-existing dirty `physx/` C++ patches and untracked
  M19 probe files remain untouched and out of scope.

---

## 6. Source-control safety

- Implementation base HEAD verified `afab7128d160634724fca456dac932d5720b3a88`
  before changes; implementation committed as
  `179201fa0a8157cea939e018a66f3079ef7d4e66` (parent `afab7128d…`), diff
  `HEAD~1→HEAD` = +1969/−30 lines across the two production files.
- Only explicit paths were staged: `platform/web/webgpu_backend.js`,
  `examples/webgpu-m25-determinism/scenarios.js`, this report, and the corrected
  `M21_VERIFICATION_REPORT.md` / `M22_VERIFICATION_REPORT.md` — 5 paths, verified
  via `git status --short` and `git diff --cached --stat`. No `git add -A`.
- Pre-existing dirty tracked files (`physx/include/foundation/PxVecMathAoSScalarInline.h`,
  `physx/source/common/src/CmPriorityQueue.h`, `physx/source/geomutils/src/gjk/GuEPA.cpp`)
  and pre-existing untracked files (`examples/webgpu-m19-stage-b/`,
  `examples/webgpu-m19-stage-c/`, `query`, `scripts/m19_probes/*`) are left
  untouched. No `git reset --hard`, `git clean -fd` or `git add -A` was used.
- **Clean detached worktree gate on committed source: PASS.** A detached worktree
  at `D:/TEMP/opencode/m25-clean-179201fa`, checked out at
  `179201fa0a8157cea939e018a66f3079ef7d4e66` with empty `git status`, ran
  `node scripts/m25_headless.mjs` → **exit 0**,
  `M25_WEBGPU_DETERMINISM_PASS`, `Scenarios: 58 / Passed: 58 / Failed: 0`,
  real GPU `intel/gen-12lp`. Independently reproduced the same Tier A hashes
  (frame 0 `e33d4a63`, 60 `f1f72ec4`, 240 `72785596`, 600 `1084af0d`,
  1200 `12783e62`), checkpoint `1084af0d` == restore→resim `1084af0d`,
  coupling hash `8b21b313`, configHash `8205384`, no FAIL marker. Log:
  `D:/TEMP/opencode/m25_clean_gate.txt`. This proves the gate passes from the
  committed source alone, not from uncommitted working-tree state. (Performance
  in this run — FAST 5772.8 ms, DETERMINISTIC 1215.9 ms, 0.21× — is reported
  only and is not an assertion.)

---

## 7. Final Classification

```
M0–M24: PRESERVED
M25: FULL
M26: NOT STARTED
```

### Per-area verdicts

| Area | Verdict |
|---|---|
| Tier A same-device bitwise determinism (mandatory) | **PASS** |
| Tier B cross-device numerical (investigated / reported only) | **NOT GUARANTEED** — single device; no fabrication |
| Tier C cross-backend differences (reported only) | **NOT COMPARABLE** — single backend |
| Stable contact ordering / pairs / manifolds / constraint prep / warm-start | **PASS** |
| Deterministic float accumulation (no shared reduction-order dependence) | **PASS** |
| Deterministic M21 particles (sorted cell gather, truncation, interleaving) | **PASS** |
| Deterministic M22 deformables (fixed element/vertex order) | **PASS** |
| Genuine two-way rigid↔particle coupling (WGSL, single-writer, no readback) | **PASS** |
| Genuine two-way rigid↔deformable coupling (WGSL, single-writer, no readback) | **PASS** |
| FAST profile untouched / no false guarantee | **PASS** |
| Profile validation / fixed-step scheduling / stable seed / config locking | **PASS** |
| Canonical hashing (padding/scratch excluded; exact ≠ physical/numerical) | **PASS** |
| M24 checkpoint/restore/resim/branch integration + backward compatibility | **PASS** |
| Coupled rollback / bisection / lifecycle / mixed interleave | **PASS** |
| First-divergence debugger + stable input trace | **PASS** |
| 58-scenario matrix + 60/240/600/1200 stress + 200-frame particle stress | **PASS** |
| Browser demo + headless gate + marker + nonzero exit on failure | **PASS** |
| Full regressions M0, M4, M19–M25 | **PASS** |
| Independent verifier lane (fresh gate + anti-pattern audit) | **PASS** |
| Source-control safety + clean detached worktree gate on committed source | **PASS** |

M25 is complete and committed at
`179201fa0a8157cea939e018a66f3079ef7d4e66` (implementation base
`afab7128d160634724fca456dac932d5720b3a88`). No M25.1 / M25.2 /
M25-EXTENDED sub-milestones were created, and M26 was not started.
