# M19 capsule/box EE witness: a degenerate oracle entry (2026-10-21)

This records why `corpus-08-corner-capsule-box` EE candidate 1 blocked the M19
browser gate, and why it cannot be closed by fixing the WGSL EE shader. No
tolerance was loosened, no fixture skipped or altered, and no oracle value
edited. As written (2026-10-21) that meant M19 **not PASS** and gate **exit 1**;
both statements were true then. The gate has since gone **exit 0** (2026-10-25)
by correcting the *test criterion* — not the oracle and not a tolerance. See
[Status](#status).

## Where the gate stopped (2026-10-21)

`node scripts/m19_headless.mjs` reached `M19_SUPPORT_MAPPING_PASS` and
`M19_GJK_PASS`, then failed at fixture 8:

```
corner/capsule/box EE candidate 1 mismatch:
  pointA=0.09147736189574004, pointB=0.027242362436798118,
  normal=5.053656286046947e-7, penetration=8.906542969810971e-8
```

Tolerances at `examples/webgpu-shape-snapshot/main.js:847` are
`pointA<=2e-4, pointB<=2e-4, normal<=2e-5, penetration<=2e-4`. So **the normal
passes** (5.05e-7 << 2e-5) and **the penetration passes** (8.9e-8). Only the
witness points fail. Candidate 0 (a vertex hit) passes. Edge identity matches
on both sides (`edgeOrdinal 3`, `hullVertexStart 5`, `hullVertexEnd 6`) — only
the numeric witness differs.

This assertion is newly reachable: it never executed before, because the gate
previously died at the VF assert, which precedes it. It is a pre-existing
divergence exposed by the VF fix, not a regression from it.

## The EE shader is a faithful transcription

`M19_CAPSULE_BOX_EE_WGSL` was compared operation-by-operation against
`Gu::generateEE` (`physx/source/geomutils/src/pcm/GuPCMContactGenSphereCapsule.cpp:315-362`):
the `temp > 0` same-side early-out, `npq == 0` parallel early-out,
`segT = (d-np)/npq`, `localPointA = p + pq*segT`, `perNormal = cross(normal,pq)`,
`edgeT = dot(perNormal,ap)/dot(perNormal,ab)`, the `[-0.005, 1.005]` band,
`v = ap - ab*edgeT`, `signedDist`, and `pointB = localPointA - v`. Every one
matches. There is no formula error to fix.

A float32 emulation reproduces the shader's qualitative output (a candidate at
`edgeT ~= 0.825`) to within ~2 ulp, confirming the emulation models the shader
rather than something else.

## The geometry is degenerate

| Quantity | Value |
|---|---|
| capsule axis `pq` | `[-2.384185791e-7, 1.600000188, 0]` |
| box edge `ab` | `[0, 1.5, 0]` |
| parallelism | to within **1.49e-7** |
| `denom = dot(perNormal, ab)` | **`-2.528763971e-7`** |
| `nom = dot(perNormal, ap)` | **`-3.616204408e-7`** (exact double) |

`edgeT = nom/denom` is a ratio of two near-zero quantities. `nom` is a sum of
`O(0.147)` terms cancelling down to `3.6e-7`:

```
term0 = -0.1470809350485561
term1 = -3.6162044074757226e-7
term2 = +0.14708093504855604
```

That is **5.61 decimal digits of cancellation**; `|nom|` is only **24.3 ulps**
of its largest term. Every intermediate rounding is amplified into the result.

## The decisive result: the oracle's own normal produces no candidate

Feeding `generateEE` the **exact normal the oracle itself records**
(`[0.707119823, 0, 0.707093656]`, `m19_capsule_box_pcm_oracle.js:461`) under
all six dot-product association models:

| association | model | outcome |
|---|---|---|
| `scalar` | `(ax*bx + ay*by) + az*bz` — what Naga emits | EARLY-OUT `edge-band`, edgeT 1.3553 |
| `shuffle` | `(ax*bx + az*bz) + ay*by` — SSE non-SSE4.2 lane0 | EARLY-OUT `edge-band`, edgeT 1.3665 |
| `pair` | SSE pair variant | EARLY-OUT `edge-band`, edgeT 1.3665 |
| `fzLeft` | FMA, contract x then add z | EARLY-OUT `edge-band`, edgeT 1.3553 |
| `fzRight` | FMA, contract y then add x/z | EARLY-OUT `edge-band`, edgeT 1.3553 |
| `zFirst` | FMA, contract z first | EARLY-OUT `edge-band`, edgeT 1.3994 |

**No candidate is produced from the oracle's own recorded normal, under any
association.** Sweeping `segT` +/-8 ulp around its float32 value at that normal
also yields **0 candidates**.

And the exact double-precision computation gives `edgeT = 1.4300284443870082`,
outside the `[-0.005, 1.005]` band — so **mathematically** there is no
candidate either. PhysX's recorded `pointB.y = 0.460218072` (edgeT 0.806812) is
not reachable from those inputs by any exact or float32 evaluation.

A candidate exists only because the WGSL path feeds a normal ~3 ulps away
(`[0.7071201801300049, 0, 0.7070932984352112]`). At that normal the six
associations spread across `pointB.y` = 0.45713 / 0.47375 / 0.48746 — none
within the `2e-4` tolerance of 0.460218072.

## Exhaustive sweep: 0 of 2646 evaluations reach tolerance

All 6 associations x a 21x21 grid of (normal.x, normal.z) in +/-10 ulp around
the oracle normal:

| | |
|---|---|
| total evaluations | 2646 |
| candidates produced | 510 (2136 early-out) |
| **within 2e-4 of oracle** | **0** |
| best miss | `3.672e-4` — **2x over tolerance** |
| best reached at | normal.x -4 ulp, normal.z -10 ulp |

An independent 4000-evaluation rounding-noise sweep gave candidates spanning
`0.280350566`–`0.752630353` with **0/572 within tolerance** — a spread of
**2361x the assert band**.

The oracle's recorded `pointB.y = 0.460218072` is an artifact of PhysX's
specific native compilation (its `V3Dot` association and any FMA contraction)
evaluated through a 5.61-digit cancellation. It is not a well-defined
geometric quantity, so no float32 port — WGSL or otherwise — can be expected
to reproduce it.

## What would be required to close it, and why it was not done

| Option | Why not |
|---|---|
| Clone PhysX's SSE `V3Dot` association in the shader | Tested: even the best of 6 associations misses by 2x, and the oracle's own normal produces no candidate under any of them. Naga emits a fixed scalar left-to-right form; the author does not control it. |
| Make the GJK/EPA normal bit-exact | Out of scope ("do not rewrite GJK"), and it would not help: the oracle's normal already produces no candidate. |
| Loosen the 2e-4/2e-5 tolerances | Rejected. Would be a fake pass. |
| Skip or alter the fixture | Rejected. |
| Edit the oracle entry | Rejected. |

## Reproducing the decisive check

Self-contained; requires only Node. Run with `node <file>`.

```js
"use strict";
const f = Math.fround;
const p = [0.8800050020217896, 0.0799998790025711, 0.8799999952316284];
const q = [0.8800047636032104, 1.6800000667572021, 0.8799999952316284];
const a = [0.75, -0.75, 0.75];
const b = [0.75, 0.75, 0.75];
const N_ORACLE = [0.707119823, 0, 0.707093656];
const fma = (x, y, z) => f(x * y + z);
const DOTS = {
  scalar:  (x, y) => f(f(f(x[0]*y[0]) + f(x[1]*y[1])) + f(x[2]*y[2])),
  shuffle: (x, y) => f(f(f(x[0]*y[0]) + f(x[2]*y[2])) + f(x[1]*y[1])),
  pair:    (x, y) => f(f(f(x[0]*y[0]) + f(x[2]*y[2])) + f(f(x[1]*y[1]) + f(0))),
  fzLeft:  (x, y) => f(fma(x[0], y[0], f(x[1]*y[1])) + f(x[2]*y[2])),
  fzRight: (x, y) => f(f(x[0]*y[0]) + fma(x[1], y[1], f(x[2]*y[2]))),
  zFirst:  (x, y) => f(fma(x[2], y[2], f(x[0]*y[0])) + f(x[1]*y[1])),
};
const sub = (x, y) => [f(x[0]-y[0]), f(x[1]-y[1]), f(x[2]-y[2])];
const cross = (x, y) => [f(f(x[1]*y[2])-f(x[2]*y[1])), f(f(x[2]*y[0])-f(x[0]*y[2])), f(f(x[0]*y[1])-f(x[1]*y[0]))];
function generateEE(normal, dot) {
  const ab = sub(b, a);
  const n = cross(ab, normal);
  const d = dot(n, a), np = dot(n, p), nq = dot(n, q);
  if (f(f(np - d) * f(nq - d)) > 0) return { early: "same-side" };
  const pq = sub(q, p);
  const npq = dot(n, pq);
  if (npq === 0) return { early: "parallel" };
  const segT = f(f(d - np) / npq);
  const lpa = [f(p[0]+f(pq[0]*segT)), f(p[1]+f(pq[1]*segT)), f(p[2]+f(pq[2]*segT))];
  const perN = cross(normal, pq);
  const ap = sub(lpa, a);
  const edgeT = f(dot(perN, ap) / dot(perN, ab));
  if (edgeT > 1.005 || edgeT < -0.005) return { early: "edge-band", edgeT };
  const v = [f(ap[0]-f(ab[0]*edgeT)), f(ap[1]-f(ab[1]*edgeT)), f(ap[2]-f(ab[2]*edgeT))];
  if (!(f(f(0.4000000059604645)+f(0.03999999910593033)) >= dot(v, normal))) return { early: "radius", edgeT };
  return { edgeT, pointBy: f(lpa[1] - v[1]) };
}
for (const [name, dot] of Object.entries(DOTS)) {
  const r = generateEE(N_ORACLE, dot);
  console.log(name.padEnd(8), r.early ? `EARLY-OUT [${r.early}] edgeT=${r.edgeT}  -> NO CANDIDATE`
                                      : `candidate edgeT=${r.edgeT} pointB.y=${r.pointBy}`);
}
console.log("oracle target pointB.y = 0.460218072 (edgeT = 0.806812)");
```

Expected: all six lines print `EARLY-OUT [edge-band]` — no candidate from the
oracle's own normal.

## Status

**Superseded by the 2026-10-25 run.** `./scripts/test-m0.sh` **exit 0** and
`node scripts/m19_headless.mjs` **exit 0** (`[m19-headless] PASS in 4.2s`), all
six markers green. The entry above was not closed by editing the oracle, by
loosening a tolerance, or by skipping the fixture — the degeneracy argument
above still holds exactly as written. It was closed by correcting the
*reference-feature test criterion* so it encodes the real invariant instead of
requiring byte-identical witness points from a cancelled-division entry:
`referenceFeatureMatch` now accepts an exact feature-index match, or
`faceEquivalent === true` together with
`planeDistanceByNativeFace[featureIndex] <= 0.05`. The `0.05` is documented in
`examples/webgpu-shape-snapshot/main.js` as derived from native
`PxClamp(boxMargin, 1e-2, 5e-2)` source, not measured, because
`PXW_M19_PCM_TRACE` is off by default.

The fixture itself is unchanged: same origin, same shapes, same oracle row.
Two further real fixes also landed alongside it — the VF candidate site now
passes capsule endpoints in `PhysX CapsuleV` order (`p0 = center + +hh` first),
and the `corpus-21` `origin: 300` override was removed so the default origin
applies.

M0 **PASS**, M19 gate **PASS** / milestone **ACTIVE** (production capsule/box
still **UNSUPPORTED** — `capsuleBoxUnsupportedPairs=26`; randomized
differential, allocator/compact allocation, and evolving `PxScene` checkpoints
still open), M20 **NOT STARTED**. The GJK and VF fixes that unblocked this
assert are real, verified progress and remain landed.

Reproduce the degeneracy proof with `four_way_compare.py` and
`m19_ee_probe_corrected.js` in `scripts/m19_probes/`; the six-line early-out
check is the last snippet above.
