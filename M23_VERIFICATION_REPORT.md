# M23 Verification Report — WebGPU Scene Queries

**Milestone:** M23 — WebGPU scene queries end-to-end (raycast / sweep / overlap)
**Commit:** `M23: WebGPU scene queries end-to-end` (on top of `0682c91` M22); this report is committed with the code, and the resulting hash is recorded in the `swarm-relay.md` run index
**Date:** Sat Nov 21 2026
**Status:** GATE PASS — `M23_WEBGPU_SCENE_QUERIES_PASS`

---

## Scope

M23 extends `platform/web/webgpu_backend.js` with real WebGPU WGSL scene
queries: snapshot ingestion, GPU broadphase + narrowphase, hit compaction,
and sorted, versioned hit records returned from GPU readback. There is no
JavaScript CPU scene-query substitute — every query runs on the GPU via
compute shaders; the native PhysX WASM oracle is used only as a differential
reference in tests.

A dedicated headless gate (`scripts/m23_headless.mjs`, HTTP server on port
8090 with ephemeral Chrome CDP) drives the browser demo
(`examples/webgpu-m23-scene-queries/`) and
emits `M23_WEBGPU_SCENE_QUERIES_PASS` only on full matrix success. Headless
failures exit nonzero.

Supported query geometry:

- **Raycast targets:** sphere, capsule, box, plane (plus rotated boxes).
- **Sweep / overlap:** sphere, capsule, box sweep and overlap probes.
- **Classified unsupported:** convex, triangle mesh, heightfield — their
  snapshot rows are explicitly flagged and asserted unsupported, never
  silently mis-queried.

---

## Implementation summary

**WGSL** (`M23_QUERY_WGSL`, `platform/web/webgpu_backend.js` lines
4897–5947): one shader module compiled into five compute pipelines that run
once per query chunk:

```
m23Broadphase -> m23Count -> m23Scan -> m23Write -> m23UpdateBase
```

- **m23Broadphase** — one invocation per query walks the shape-snapshot rows
  in parallel: PhysX static/dynamic query gating, the hardcoded four-word
  filter equation (`Sq::applyFilterEquation`), `ignoreActorId`, and an AABB
  pre-test; appends (query, shape) candidate pairs via atomic slots (M18
  pattern).
- **m23Count** — runs the geometry kernel (`m23Narrow`: sphere/capsule/box/
  plane raycast, sweep and overlap tests ported from PhysX semantics) and
  counts hits per query.
- **m23Scan** — per-query exclusive scan over hit counts (M19 count → scan →
  compact pattern) producing write bases.
- **m23Write** — emits versioned hit records into the shared hit stream.
- **m23UpdateBase** — carries the running hit base across chunks so batches
  larger than one dispatch remain contiguous.

The host then stable-sorts hits per query (distance, shapeId), truncates to
`maxHits`, masks validity with `PxHitFlags`, and classifies block/touch, so
returned order is deterministic regardless of nondeterministic GPU emission
order.

**Host API** (`webgpu_backend.js` lines 9164–9189): six public methods —
`raycast`, `raycastBatch`, `sweep`, `sweepBatch`, `overlap`, `overlapBatch`.
Batches pack into `M23_QUERY_WORDS`-word request rows (28 words) with
160-byte native snapshot upload rows (`M23_SNAPSHOT_ROW_BYTES`; the GPU-side
shape rows are 30 words = 120 bytes and hit records are 64 bytes), grow
storage buffers on
demand against device limits, and serialize concurrent calls on one scene
through `scene.queryChain` (every pipeline shares run-scoped state buffers,
so two GPU runs must never interleave uploads/dispatches/readbacks).

**Demo / test assets** (`examples/webgpu-m23-scene-queries/`):

- `scenarios.js` — 14-scenario validation matrix (see Gate result).
- `native_oracle.js` — synchronous native PhysX WASM oracle for
  differentials.
- `main.js` — headless harness (emits the PASS/FAIL marker as the first line
  of `<pre id="output">`) and interactive visualization: raycast/sweep/
  overlap shots drawn from GPU readback hits with live counters.
- `index.html` — demo page.

Deterministic differential seeds: base `0x23a11ce` (static) and `0x23b22df`
(moving), XORed per operation — rays `0x11111111`, sweeps `0x22222222`,
overlaps `0x33333333`, move RNG `0xa5a5a5a5`.

---

## Gate result

Latest run after the seed-label fix (labels now print true hex via
`.toString(16)`; the pre-fix run printed decimal digits after `0x`, e.g.
`0x321585375` = hex `0x132b00df`):

```
[m23-headless] PASS in 3.1s
M23_EXIT=0
```

- **Independent re-run (verifier lane, wave 2):** `PASS in 3.7s`, 14/14,
  same `intel/gen-12lp` GPU — the gate is reproducible across runs.
- **GPU:** `intel/gen-12lp`, real WebGPU device, scenarios **14/14**.
- **Randomized differentials (6 × 256 queries, native PhysX reference):**
  all `errors=0`, `mismatchQueries=0` —

  | Config | Seed | Hits (of 256) |
  |---|---|---|
  | static raycasts | `0x132b00df` | 228 |
  | static sphere sweeps | `0x201833ec` | 240 |
  | static sphere overlaps | `0x310922fd` | 157 |
  | moving raycasts | `0x132a33ce` | 236 |
  | moving sphere sweeps | `0x201900fd` | 240 |
  | moving sphere overlaps | `0x310811ec` | 159 |

  Each seed equals the base seed XOR the per-op constant (verified).
- **Concurrent shared-scene queries:** 64 ray + 64 sweep + 64 overlap via
  `Promise.all`, hits 59/62/42, zero errors (serialized by `queryChain`, no
  state races).
- **Moving scene / repeated frames:** 4 snapshot updates + 12 rays across
  frames, total 6.5 ms, deterministic repeats.
- **Scalability (1 / 16 / 128 / 1024 / 4096 / 16384 queries):** candidates
  4 → 65536, chunks 1 → 4, dispatches 5 → 20, memory 8.556 → 10.299 MiB —
  bounded with no super-linear blowup. Timings vary run-to-run: the quoted
  run measured totals 13.2 → 167 ms and scene update 1.1 → 6.4 ms; the
  verifier's independent re-run measured totals 24.1 / 14.9 / 14.8 / 21.1 /
  62.6 / 120.2 ms with scene update 10.4 / 0.6 / 2.3 / 1.5 / 0.5 / 9.3 ms —
  both samples are bounded, neither is monotonic, and both pass.
- **Device loss:** second backend destroyed → reason `destroyed`, all
  subsequent GPU work rejected with thrown errors.
- **Console:** no errors other than the pre-existing favicon 404 and
  `powerPreference` warnings.
- **Interactive mode:** PASS — 10 GPU hit records rendered with live
  counters, zero console errors (verified earlier this milestone via
  in-app-browser evaluate; server and tab since closed).

The 14 scenarios: primitive raycasts (rotated box, plane, tangent,
initial-inside); hit modes closest/any/multi-hit + filtering + identity +
hit flags; analytic sweeps vs every supported target; native sweep fixtures
(initial overlap, tangent, high speed); overlap fixtures (tangent, nested,
large coordinates); moving scenes + repeated-frame determinism; concurrent
shared-scene batches; empty/dense scenes, hit/pair overflow, chunking, zero
batches; unsupported convex/mesh/heightfield rows; static and moving 256+
256+256 randomized differentials; scalability/telemetry; validation, scene
growth, foreign handles, idempotent destruction; device loss.

---

## Regressions

| Regression | Gate / Driver | Result |
|---|---|---|
| M0 (native baseline) | `bash ./scripts/test-m0.sh` (WSL2, PhysX 5.11.0) | **PASS** — `M0 native PASS; verified WASM artifacts present.`; falling box settles at rest y=0.500 (frames 90–270); WASM js=26503, wasm=3196206 bytes (historical 14509/2822538 — recorded, not a failure) |
| M4 (native scene queries) | `cmake --build build/native-wsl --target scene_queries_native` + run (WSL2) | **PASS** — built `[1/2][2/2]`, `M4_EXIT=0`, no `FAIL:` lines (fixture is silent on success) |
| M19 (capsule/box contact oracle) | `scripts/m19_headless.mjs` | **PASS** — exit 0, `PASS in 9.3s` (the report's own `M19_STATUS=ACTIVE` line is its milestone self-status, not a gate failure) |
| M20 (constraint solver) | `scripts/m20_headless.mjs` | **PASS** — exit 0, `PASS in 5.3s`, Scenarios 25 Passed 25 Failed 0 |
| M21 (particles) | `scripts/m21_headless.mjs` | **PASS** — exit 0, `PASS in 73.3s`, Scenarios 18 Passed 18 Failed 0 |
| M22 (FEM / deformables) | `scripts/m22_headless.mjs` | **PASS** — exit 0, `PASS in 40.6s`, Scenarios 65 Passed 65 Failed 0 |
| M23 (this milestone) | `scripts/m23_headless.mjs` | **PASS** — exit 0, `PASS in 3.1s` (verifier re-run `3.7s`), Scenarios 14 Passed 14 Failed 0 |

Notes:
- M0 and M4 ran in WSL2 (canonical native reference per AGENTS.md); the
  Windows MinGW 6.3 toolchain was not used. M0 and M4 share
  `build/native-wsl` (Ninja), so M4 was built/run after M0.
- M23's console shows only the pre-existing favicon 404 and
  `powerPreference` warnings.

---

## Seed-label fix (pre-commit)

`scenarios.js` reportDiff labels used `` `0x${(seed ^ K) >>> 0}` `` which
stringifies decimal after the `0x` prefix (e.g. `0x321585375` instead of
`0x132b00df`). All three label sites (raycasts, sweeps, overlaps) now call
`.toString(16)`. `node --input-type=module --check` exits 0; grep confirms
no other `0x${` label exists in `webgpu_backend.js`. The gate was re-run
after the fix — its receipt (above) is the milestone's quoted run; the
earlier 4.2s run with decimal labels is superseded (receipt in the
swarm-relay run log).

---

## Commit contents (explicit paths only)

Staged via explicit `git add <path>` (no `git add -A`,
no `git reset --hard`, no `git clean -fd`) and committed together with this
report:

- `platform/web/webgpu_backend.js` (M23 WGSL + host methods)
- `examples/webgpu-m23-scene-queries/index.html`
- `examples/webgpu-m23-scene-queries/main.js`
- `examples/webgpu-m23-scene-queries/scenarios.js`
- `examples/webgpu-m23-scene-queries/native_oracle.js`
- `scripts/m23_headless.mjs`
- `M23_VERIFICATION_REPORT.md`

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
M23_WEBGPU_SCENE_QUERIES_PASS | Scenarios: 14, Passed: 14, Failed: 0
```

M23 is complete. Per the plan, M24 is **not** started.
