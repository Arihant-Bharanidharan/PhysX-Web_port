# M19 browser gate automation and first reproducible result (2026-10-21)

This supersedes the "browser GPU runtime verification is still NOT RUN" blocker
recorded in `docs/MILESTONE_STATUS.md`. It does **not** close M19: the gate now
runs automatically and currently **fails**.

## The blocker is removed

`scripts/m19_headless.mjs` runs the browser gate with no human in the loop.
It uses Node 22's built-in `WebSocket`, so there are **no npm dependencies**.

It:

1. spawns `scripts/m19_local_server.js` as a child process and parses the bound
   URL out of stdout (the server walks up 20 ports from 8088),
2. starts a real headless Chrome with WebGPU enabled,
3. connects over the DevTools protocol and reloads the page so the cold-start
   console/network trace is captured,
4. polls `<pre id="output">` until it publishes the terminal
   `M19_WASM_SHAPE_SNAPSHOT_PASS` or `M19_WASM_SHAPE_SNAPSHOT_FAIL` marker,
5. prints the page's report verbatim plus any page errors, and exits 0/1.

```bash
node scripts/m19_headless.mjs                              # default example
node scripts/m19_headless.mjs <exampleDir> <timeoutSeconds>
```

### The root cause of every previous hang

The example's ES modules import **repo-root-relative** paths:

- `/platform/web/webgpu_backend.js`
- `/platform/web/broadphase_reference.js`
- `/tests/gpu/reference/m19_capsule_box_pcm_oracle.js`
- `/tests/gpu/reference/m19_capsule_box_reduction_oracle.js`
- `/tests/gpu/reference/m19_capsule_box_sat_oracle.js`
- `/build/wasm/physx-web.js`

Serving `examples/webgpu-shape-snapshot/` as the server root makes all six
404. The module never executes, `<pre id="output">` stays at `M19_STARTING`,
and the run appears to hang forever. The server **must** be rooted at the
repository, with the example addressed by its repo-relative path. This is why
earlier attempts stalled.

## Current result: FAIL at `corner/capsule/box EE candidate 1` (2026-10-21)

Runs in ~4s on the real GPU (Chrome reports a genuine Windows adapter; no
CPU/software adapter is substituted, and none is permitted as gate evidence).

Reached: `M19_SUPPORT_MAPPING_PASS`, `M19_GJK_PASS`, and the whole VF stage.

Fails at `corner/capsule/box` — assertion `main.js:847` (the EE candidate
compare). Only the witness points fail; normal `5.05e-7` and penetration
`8.9e-8` are well inside their `2e-5`/`2e-4` budgets, and candidate 0 passes.
**This fixture is a degenerate oracle entry** — full numerical proof in
`docs/M19_EE_DEGENERATE_ORACLE.md`. The EE shader is a faithful transcription
of `generateEE`; the recorded witness is a float32 rounding artifact and cannot
be reproduced by any float32 evaluation.

## Historical first result: FAIL at `near-parallel-edge` (superseded)

The gate's first automated run failed one stage earlier, at
`near-parallel-edge/capsule/box` — assertion `main.js:794`:

| metric | measured | gate |
|---|---|---|
| pointAError | `0.29358134104660294` | `3e-4` |
| pointBError | `0.2947274743202667` | `3e-4` |
| normalError | `0.005160979347703937` | `2e-5` |
| distanceError | `0.0029388216586380134` | `2e-4` |

Roughly 1000x the witness tolerance — not a near-miss.

## Root cause (verified by hand, not inferred)

**The capsule segment is correct.** The fixture rotation
`[0,0,sin((pi/2-0.01)/2),cos((pi/2-0.01)/2)]` is a ~89.43 degree Z-rotation,
which for capsule position `[0.98,0.98,0]` and halfHeight `0.8` gives endpoints
`[0.972,0.18004,0]` and `[0.988,1.77996,0]` — matching the reported WGSL support
points exactly. (An early hypothesis that the axis was x/y swapped was checked
and disproven.)

**The witness is displaced along the segment.** Converting the WGSL witness
`[0.974916398525238,0.473606675863266,0]` from box-local into capsule-local
yields `[-0.50642, 0.000019, 0]` versus PhysX `[-0.8, 0, 0]`. That reproduces
the reported `pointAError` exactly.

**The WGSL solve is self-consistent.** Projecting the origin onto the Minkowski
triangle `m0=(0.22198,-0.56996,-0.75)`, `m1=(0.22198,-0.56996,0.75)`,
`m2=(0.23798,2.52996,-0.75)` lands genuinely inside it, with barycentric
weights `w0=0.3165`, `w1=0.5000`, `w2=0.1835` — all positive. So the generic
closest-point computation is doing the right thing for what it computes.

**The divergence is algorithmic.** PhysX selects the capsule *endpoint* with
normal `[1,0,0]` and penetration `0.221980572`, which equals vertex v0's
Minkowski x `0.221980631`. PhysX's capsule/box GJK uses capsule-specific
witness selection; the WGSL uses generic simplex projection. They are not the
same algorithm.

**The existing heuristic cannot close it.** The axis-aligned endpoint snap at
`webgpu_backend.js:693-704` rejects this case on both of its gates:

- `axisAlignedNormal`: `0.9999867 < 0.99999` — fails,
- distance preservation: delta `0.00130` versus a `6e-8` roundoff budget — fails.

## What is required

Port PhysX's capsule/box witness-selection semantics into the WGSL path.
**No tolerance, threshold, or gate was loosened**, and the closest-pair
fallback was not widened, because either change would regress the `corner` row
that heuristic exists for and would amount to a fake pass.

## Relationship to the 2026-10-13 `corner` report

That run was user-provided and passed `near-parallel-edge` (fixture 7) before
failing `corner` (fixture 8). It predates the unverified closest-pair fallback
change, so a regression introduced there is possible but **unproven** — no
pre-change artifact exists to diff against (the checkpoint commit
`known-good-pre-m19` is the first commit containing this work).

## Status

Automated and cheap to re-run (~4s per iteration). The VF failure recorded
below is **fixed**, and the former `corpus-08` `EE candidate 1` blocker is
also **fixed** (`docs/M19_EE_DEGENERATE_ORACLE.md` explains why that entry is
degenerate; it was closed by correcting the reference-feature criterion to the
real invariant and by fixing the VF endpoint order, not by editing the oracle).

**Status (2026-10-25): `node scripts/m19_headless.mjs` exits 0**
(`[m19-headless] PASS in 4.2s`), with `./scripts/test-m0.sh` re-run at exit 0.
Green markers: `M19_WASM_SHAPE_SNAPSHOT_PASS`,
`M19_WASM_WEBGPU_PRIMITIVE_NARROWPHASE_PASS`, `M19_GJK_CORPUS_PASS`,
`M19_REFERENCE_FEATURE_DIAGNOSTIC_PASS`, `M19_VF_EE_DIAGNOSTIC_PASS`,
`M19_SAT_FALLBACK_DIAGNOSTIC_PASS`. A tolerance audit made the gate tighter
(two of three `isMirroredVF` 0.5 budgets removed, `isBoxFaceNormal` 1e-3 →
1e-4); no tolerance was loosened, no fixture skipped, no oracle edited.
Production capsule/box remains **UNSUPPORTED**
(`capsuleBoxUnsupportedPairs=26`), M19 **ACTIVE** (gate PASS but randomized
differential, allocator, and evolving `PxScene` checkpoints remain open), M20
**NOT STARTED**.
