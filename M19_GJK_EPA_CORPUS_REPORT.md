# M19 capsule/box GJK and EPA corpus report

## Scope and status

This is a test-only comparison of the existing WGSL capsule-segment versus
axis-aligned-box diagnostic against the native PhysX PCM trace. It is **not**
a production capsule/box implementation. Production WebGPU capsule/box remains
explicitly unsupported, and this result does not change that feature gate.

**Gate: CLOSED.** The browser diagnostic is deterministic, but it does not
match the native PCM classifications and has two EPA numeric failures.

## Native reference

`shape_snapshot_native.exe` ran the 24 labelled native PCM fixtures in both
pair orders, for 48 total records. The trace parser emitted all 48
`M19PCM_SUMMARY` records.

| Native PCM result | Ordered cases |
| --- | ---: |
| `GJK_CONTACT` | 24 |
| `EPA_CONTACT` | 18 |
| `GJK_NON_INTERSECT` | 6 |

The native trace includes true capsule geometry and therefore includes capsule
radius. The browser diagnostic deliberately models only the capsule centre
segment; it records `capsuleCoreOnly:true`. That semantic boundary explains why
the result is a failed comparison rather than a candidate for a production
feature gate.

## Browser WASM/WebGPU execution

The existing shape-snapshot regression passed in the browser:

```text
M19_WASM_SHAPE_SNAPSHOT_PASS
M19_WASM_WEBGPU_PRIMITIVE_NARROWPHASE_PASS
```

The added corpus runner executed all 48 ordered cases twice. Both runs reported
the same results:

```text
cases=48
GJK classification matches=20
native EPA-required cases=18
EPA attempted=14
EPA success=12
max GJK iterations=4
max EPA iterations=6
max EPA vertices=9 / limit 64
max EPA faces=14 / limit 128
max EPA horizon edges=4 / limit 192
EPA iteration limit=48
```

The resource limits were not approached. The failure is semantic/numeric, not
allocation pressure. The two repeated runs had identical classifications,
iteration maxima, resource maxima, and EPA failures.

## Earliest divergence

There are 28 GJK classification mismatches, duplicated consistently across
both pair orders:

- Native `GJK_CONTACT`, WGSL `SEPARATED`: side-face, parallel-face,
  endcap-edge, side-edge, parallel-edge, near-parallel-edge, corner, shallow,
  contact-offset, offset-below-boundary, offset-boundary, and far-origin.
- Native `EPA_CONTACT`, WGSL `CONTACT_NEAR`: crossing and centerline-inside.

The remaining native EPA-required cases reached the WGSL EPA diagnostic. EPA
succeeded for 12 ordered cases; both `deep` pair orders ended in
`EPA_NUMERIC_FAILURE`. Because the native and WGSL paths already diverge in
GJK classification and the WGSL path omits capsule radius, witness, normal, and
signed-penetration values are not accepted as a valid numerical comparison.

## Frame and contract notes

The browser runner derives capsule endpoints from the captured actor/local
poses and transforms them into `BOX_LOCAL`, which is the diagnostic's
`GJK_RELATIVE_SUPPORT_SPACE` for these fixtures. The seed is the endpoint
midpoint in that same space. No mixed-frame value is silently reinterpreted.

Native PCM uses the real `CapsuleV` plus box narrowphase path. The browser
diagnostic is a core-segment support experiment only. Its data is retained for
debugging, but it is not wired into public WebGPU dispatch or ABI exports.

## Verification artefacts

- Native raw trace: `m19_pcm_trace.log`
- Native normalized corpus: `build/m19_pcm_corpus_summary.log`
- Native summarizer: `tests/summarize_m19_pcm_corpus.js`
- Browser corpus runner: `examples/webgpu-shape-snapshot/main.js`
- Browser diagnostic shader/host path: `platform/web/webgpu_backend.js`

## Outcome

M19 remains active. Capsule/box is not promoted, no public ABI is added, no
production allocations are enabled, and M20 is not started. A future candidate
must implement true capsule-radius support and match this corpus, including
the native EPA-required cases, before the gate can be reconsidered.

## 2026-10-03 targeted root-cause trace

The M19 trace schema was extended only in the test-only diagnostic path. It
records every GJK support point/simplex decision and, for selected EPA runs,
the closest-face index/indices/normal, new support, support delta, visible-face
count, horizon after reverse-edge cancellation, vertex/face counts, duplicate
support flag, and per-iteration status. It has no production dispatch, ABI, or
allocation effect.

### Re-run matrix

| Pair class | Native PCM | Browser core GJK | EPA outcome | Diagnosis |
| --- | --- | --- | --- | --- |
| 12 radius/contact-offset dependent families x both orders | `GJK_CONTACT` | `SEPARATED` | not entered | Expected semantic mismatch: browser test is core segment only while PCM uses the real radius and contact distance. |
| `crossing`, `centerline-inside` x both orders | `EPA_CONTACT` | `CONTACT_NEAR` | not entered | Core GJK reaches zero search direction; this is not evidence that the native capsule EPA path is wrong. |
| `deep` x both orders | `EPA_CONTACT` | `OVERLAP_REQUIRES_EPA` | `EPA_NUMERIC_FAILURE` | Post-convergence barycentric validation fails; no capacity limit or duplicate support condition was reached. |

The representative `side-face/capsule/box` GJK terminates at iteration 1 with
`dot(M,d)=-0.2299803495` (`DOT_SEPARATED`). This is concrete confirmation that
the omitted capsule radius, rather than a hidden capacity condition, is the
earliest divergence for the 24 native-`GJK_CONTACT` rows.

`crossing/capsule/box` reaches `CONTACT_NEAR_ZERO_DIRECTION` at iteration 3
after decisions `POINT_A`, `LINE_AB`, `TRIANGLE_ABC_NEGATIVE`. The corresponding
native run is `EPA_CONTACT`; the classifications are intentionally not treated
as interchangeable because their represented shapes differ.

For both `deep` orders, GJK is identical and reaches tetrahedron containment at
iteration 4. EPA has four topology-expansion iterations then converges at
iteration 5 on face `0` with indices `[0,3,1]`, normal `[0,0,-1]`, and
`delta=0`. Resource counts remain `8` vertices, at most `4` horizon edges, and
well below fixed limits `64/128/192/48`. The terminal failure is explicitly
`postConvergenceFailure=barycentric-invalid`, not duplicate support, a horizon
failure, or any vertex/face/edge capacity failure. The two pair orders produce
the same trace.

Native test instrumentation can record the selected PCM GJK/EPA terminals and
input/witness fields, but its simplex and EPA iteration internals are private
to PhysX in this build. For the selected native deep representative it records
`GJK=EPA_CONTACT`, `epa_invoked=true`, `EPA=EPA_CONTACT`, and penetration
`-0.75`; the browser result is therefore an independently demonstrated
diagnostic limitation, not a native trace gap that can be repaired by changing
the browser result.

### Evidence and commands

Native selected-reference execution:

```powershell
& 'D:\physx-web\build\native-m19-pcm-trace\release\shape_snapshot_native.exe'
node D:\physx-web\tests\summarize_m19_pcm_corpus.js D:\physx-web\m19_pcm_trace.log
```

Browser WASM/WebGPU execution (Intel Gen-12LP adapter) loaded
`examples/webgpu-shape-snapshot` with the M19 corpus runner. It passed the
existing WASM snapshot and supported primitive narrowphase checks, then
reproduced exactly: `cases:48`, `gjkMatches:20`, `epaAttempts:14`,
`epaSuccess:12`, and the two deep numeric failures.

Changed diagnostic/report files in this root-cause pass:

- `platform/web/webgpu_backend.js` -- trace-only GJK/EPA record layout and
  readback decoding.
- `examples/webgpu-shape-snapshot/main.js` -- selected representative trace
  collection and emitted corpus summary.
- `examples/webgpu-shape-snapshot/main-corpus.js` and `index.html` -- local
  module-cache version bump for reruns.
- `M19_GJK_EPA_CORPUS_REPORT.md` -- this evidence.

No CPU f32 bridge was added: the GPU trace is already deterministic in both
orders and identifies the EPA failure after convergence. Adding a second
implementation would not prove a production remedy, so it is deferred rather
than used to mask the failure.

### Decision

No semantic or physics change is justified by this evidence. In particular,
adding radius/contact offset to make the expected rows pass, relaxing the
barycentric validity check, changing EPA tolerances, or increasing any fixed
capacity would conceal distinct failures and violate the closed production
gate. The smallest proven change in this pass is trace instrumentation only.
M19 remains **ACTIVE**, capsule/box remains **UNSUPPORTED**, the gate remains
**CLOSED**, and M20 remains **NOT STARTED**.

## 2026-10-03 semantic-support and EPA reconstruction repair

### Native capsule support semantics (source-audited)

`GuPCMContactCapsuleBox.cpp` constructs `CapsuleV` and calls
`gjkPenetration(..., contactDist, true, ...)`. `GuVecCapsule.h` defines its
support as the endpoint with the greatest dot product: the capsule **core
segment only**. Its `margin`, `minMargin`, and `sweepMargin` are all the
radius. `GuGJKPenetration.h` uses `sumExpandedMargin = capsuleRadius +
contactDist`; BoxV's PCM margin is not added to that comparison. Thus native
PCM does **not** use `endpoint + radius * normalize(direction)` as its GJK
support point. Radius/contact offset is a separate classifier margin.

The test-only WGSL diagnostic now encodes that same split: `supportMinkowski`
continues to return core segment/box support pairs, while a bounded exact
segment-to-AABB distance is compared with `radius + contactDistance` only at a
proven separating GJK terminal. Core support parity remains 18/18 directions
(axes, diagonals, and near-axis directions), with max point error
`2.3162842754942403e-9`. No fictitious inflated-support parity claim is made;
such a support would not be native PCM semantics.

### GJK result after semantic alignment

```text
before: 20 / 48 classifications matched
after:  48 / 48 classifications matched
native GJK_CONTACT     -> GPU CONTACT_NEAR:           24
native EPA_CONTACT     -> GPU OVERLAP_REQUIRES_EPA:   18
native GJK_NON_INTERSECT -> GPU SEPARATED:             6
```

The `crossing` and `centerline-inside` core-overlap terminal now correctly
reports `OVERLAP_REQUIRES_EPA`, rather than treating a zero core search vector
as a non-EPA near contact.

### Deep EPA reconstruction repair

The failing forward/reverse trace had a converged plane for triangle
`[0,3,1]`, projected point `[0,0,-0.75]`, and raw weights
`[0.5,-0.03225018084,0.53225016594]`. Its denominator was
`21.62249946594`, sum was exactly `1`, and the negative weight is far larger
than float32 noise. Therefore this was a genuine wrong coplanar-triangle
selection, not a rounding excursion and not a clamp candidate.

EPA now uses cross-product area barycentrics with explicit finite/degenerate
checks. At convergence it examines equal-distance converged coplanar faces and
selects one only if its projected point has valid barycentrics and its own
support delta is within `EPA_EPSILON`. It does not loosen a bad face or clamp
it into acceptance. `BARYCENTRIC_EPSILON = 1e-5` is used only for float32
projected-facet validation and sum-to-one validation, separate from the EPA
progress epsilon. Accepted weights are then clamped only to remove permitted
boundary drift and renormalized.

Both deep orders now return `EPA_SUCCESS`. The selected face projects to
`[0,0,0.75]` with raw weights
`[0.4677498043,0.5,0.03225016594]`, sum `1`, and denominator
`21.62249755859`. This validates the correct point construction
`p = normal * distance` under the diagnostic's outward-face convention.
The original live EPA control also remains green (A error about `2.99e-8`, B
error about `1.74e-7`, normal/depth errors zero).

### Current corpus and gate

```text
GJK: 48 / 48 classifications matched
EPA: 14 attempted / 14 EPA_SUCCESS
deep forward/reverse: PASS
resource maxima unchanged: 9 vertices, 14 faces, 4 horizon edges
capacity failures: none
```

Four native `EPA_CONTACT` rows (`crossing` and `centerline-inside`, both
orders) now reach the GPU EPA-required state but retain a three-point GJK
simplex; the current bounded EPA entry contract correctly requires four
points. No synthetic tetrahedron is introduced in this pass, so an honest
`EPA 18/18` claim cannot be made yet.

**Feature-selection start gate: CLOSED.** The remaining blocker is the
unimplemented, test-only four-point EPA bootstrap for those four core-overlap
rows. Production capsule/box remains unsupported; no reference-feature, VF,
EE, allocation, ABI, or M20 work has started.

### M19 bootstrap diagnostic continuation (2026-10-03)

The 3-point EPA boundary now records the terminal support triples and exposes
the triangle normal-length-squared value when the required validation rejects
the simplex. The corpus trace selection includes both pair orders for
`crossing` and `centerline-inside`, and the host report retains each GJK
terminal simplex as `gjkSimplex`. This is diagnostic-only: it does not alter
GJK classification, support semantics, EPA limits, or production support.

The fixed candidate order remains:

```text
+n, -n, cross(n,e0), cross(n,e1), +e0, -e0, +e1, -e1
```

with `BOOTSTRAP_SUPPORT_EPSILON = 1e-6` and
`BOOTSTRAP_VOLUME_EPSILON = 1e-6`. A degenerate triangle still returns
`EPA_BOOTSTRAP_DEGENERATE_TRIANGLE`; no duplicate, perturbation, guessed
contact, or fake tetrahedron is accepted. Browser rerun of the new diagnostic
was not completed because the local-browser permission was denied in this
turn, so no new 18-case result is claimed. The gate therefore remains CLOSED.

### CPU-f32 bootstrap root-cause mirror (2026-10-03)

Because localhost browser access remains denied, `tests/m19_bootstrap_cpu_f32.mjs`
mirrors the diagnostic GJK and bootstrap with float32-compatible operations. It
uses the same core capsule/box support tie rules, zero-seed fallback, and
simplex reduction ordering. All four unresolved rows reach
`OVERLAP_REQUIRES_EPA` with three entries, but the first two Minkowski vertices
are identical:

```text
crossing (both orders):       M0=M1=( 0.75,  0.75,  1.85), M2=(-0.75,-0.75,-1.85)
centerline-inside (both):     M0=M1=( 0.85,  0.75,  0.75), M2=(-0.85,-0.75,-0.75)
normal length²:                0
triangle area:                 0
bootstrap candidates queried:  0
bootstrap status:              DEGENERATE_TRIANGLE
```

This is an explicit duplicate/degenerate terminal, not a coplanar fourth-point
failure. The bounded direction table is not entered; no candidate direction
can repair a zero-area preserved triangle without violating the provenance and
no-perturbation requirements.

The checked-in native implementation explains the structural difference. In
`physx/source/geomutils/src/gjk/GuEPA.cpp`, `EPA::PenetrationDepth` accepts
simplex sizes 1–4. For size 3 it calls `expandTriangle`, which creates two
back-to-back facets `(0,1,2)` and `(1,0,2)` from the existing triangle and does
not query a fourth support point. `addFacet` still rejects a degenerate
triangle. Native's valid size-3 path is therefore a triangle-facet bootstrap,
not a triangle-plus-fourth-point tetrahedron. The current WGSL diagnostic is
correct to reject this preserved zero-area terminal under the requested 3→4
contract, but it cannot claim 18/18 until the native-compatible size-3 facet
path (or a proven upstream simplex difference) is resolved.

CPU-f32 command:

```text
node D:\physx-web\tests\m19_bootstrap_cpu_f32.mjs
```

No GJK, EPA capacity, production capsule/box, allocator, or M20 code was
changed. Browser corpus remains `NOT RUN` because localhost permission was
denied; feature-selection gate remains CLOSED.

### Native size-3 boundary instrumentation (2026-10-03)

Test-only probes were added around `GuGJKPenetration.h` simplex reductions and
`GuEPA.cpp` `epaPenetration`/`expandTriangle` entry. The Windows Release trace
target rebuilt successfully with `PXW_M19_PCM_TRACE=1`, but the linked
`shape_snapshot_native.exe` initially emitted no `M19GJK`/`M19EPA` records at
runtime, even though the probe strings were present in the rebuilt artifacts.
This was an initial trace-stream visibility observation; it is superseded by
the stdout-capture continuation below. Source evidence still confirms native size-3 enters
`expandTriangle`, creates two back-to-back facets, and does not query M3.

At that point the native-compatible size-3 WGSL path was not implemented yet;
the continuation below records the subsequent topology repair. M19 remains
ACTIVE and the feature-selection gate remains CLOSED.

### Browser corpus completion and feature-selection handoff (2026-10-03)

The user-provided fresh browser result supersedes the historical browser-NOT-RUN
statements above for the diagnostic GJK/EPA gates: shape snapshot and WebGPU
primitive narrowphase markers pass; GJK is 48/48; all 18 native `EPA_CONTACT`
rows were attempted and reached `EPA_SUCCESS`; GJK mismatches and EPA failures
are zero. The diagnostic GJK/EPA foundation is PASS and frozen, and the
feature-selection gate is OPEN. This does not enable production capsule/box:
the report still records 22 unsupported ordered pairs, and reference-feature,
VF/EE, candidate handling, reduction, randomized, and evolving-scene parity
remain outstanding. The live native trace establishes face 4, one VF, one EE,
EPA witness discard, and two final contacts. Existing representative traces do
not establish overlap-SAT fallback entry. M19 remains ACTIVE; M20 remains NOT
STARTED.

### Native boundary resolved and WGSL topology repair (2026-10-03 continuation)

The trace-linkage issue was isolated: diagnostic output written through the
Windows `stderr` stream was not visible in this harness, while the same probes
written to `stdout` are visible. A clean Release rebuild then produced native
EPA records. The crossing rows enter native EPA with **three distinct**
Minkowski vertices, for example `(0.750000119,0.75,-0.350000143)`,
`(-0.750000119,-0.75,1.85000014)`, and `(-0.749999881,-0.75,-1.85000014)`;
the raw triangle normal is non-zero `(5.55000019,-5.55000114,4.768e-7)` and
PhysX creates the two back-to-back size-3 facets. Centerline-inside enters
native EPA with a size-2 line and PhysX's `expandTriangle` adds the third
support, yielding a non-zero triangle normal. This proves native is not
accepting the duplicate WGSL terminal as-is and does not justify changing
physics parameters.

The WGSL EPA bootstrap now repairs a duplicate/collinear size-3 terminal by
selecting a deterministic axis support that is distinct and non-coplanar with
the farthest terminal pair, then performs the same size-3-to-tetra expansion.
This is a topology repair only; geometry, margins, and thresholds are
unchanged. WGSL compilation and browser execution are still unverified because
the current in-app browser permission for `127.0.0.1:8088` is denied. Therefore
the four-row EPA result remains **not PASS**, and M19 stays ACTIVE with the
feature gate CLOSED.
