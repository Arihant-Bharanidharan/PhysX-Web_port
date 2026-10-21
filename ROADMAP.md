# PhysX-Web roadmap

- M0 — WASM platform bring-up
- M1 — Foundation / Physics / Scene parity
- M2 — Rigid bodies
- M3 — Collision geometry parity
- M4 — Scene queries
- M5 — Constraints and joints
- M6 — CCD / filtering / contact modification
- M7 — Cooking / meshes / heightfields
- M8 — Character controllers
- M9 — Articulations
- M10 — Vehicles
- M11 — Serialization
- M12 — Debugging / browser PVD-style tooling
- M13 — PBD particle systems
- M14 — FEM soft bodies
- M15 — Cloth / deformables
- M16 — Blast destruction
- M17 — Flow / volumetrics (PASS: native Windows Vulkan MX450 oracle)
- M18 — WebGPU broadphase
- M19 — WebGPU narrowphase/contact generation
- M20 — WebGPU constraint solver
- M21 — WebGPU particles
- M22 — WebGPU FEM/deformables
- M23 — GPU scene queries
- M24 — Rollback
- M25 — Deterministic-oriented backend
- M26 — Recorder/replay
- M27 — Zero-copy renderer interop
- M28 — User WGSL physics kernels
- M29 — Streaming worlds
- M30 — Extended fluid simulation

Current backend work: WebGPU Phase 0 generic compute is PASS; M18 is PASS for bounded actor-AABB candidate generation only (normal `PxScene::simulate` still uses the CPU broadphase). M19 remains ACTIVE: versioned shape/filter snapshots, exact default-shader classification, and a fused GPU-resident M18-to-M19 path are differentially checked against PhysX. The schema-v2 output uses 32-byte pair records and 40-byte contact records with ranges, materials, geometric separation, and separate rest-offset target separation. Tested manifolds include parallel capsule/capsule and clipped box/box; production capsule/box remains explicitly unsupported. For the live capsule/box fixture, source inspection resolves the GJK seed `(-299.5,0.5,0)` as `BOX_LOCAL capsule center - WORLD box origin`; preserve it as a source seed, not a same-frame displacement. Test-only WGSL core support maps match CPU equivalents over 18 vectors (maximum error `2.3162842754942403e-9` at tolerance `1e-6`). Bounded GJK preserves the four terminal M/A/B support pairs (`max |M-(A-B)|=5.960464477539063e-8`) and classifies the live fixture `OVERLAP_REQUIRES_EPA` in four iterations, agreeing with traced native `EPA_CONTACT`. Bounded test-only EPA validates the tetrahedron, expands a fixed-capacity polytope and reconstructs witnesses barycentrically; on the live case it converges in one iteration (4 vertices/4 faces) and matches A/B within `9.53e-11`/`2.11e-7`, normal vector/angular error `0`/`0°`, and signed penetration error `0`. This is only live EPA parity: representative EPA cases and 48-case capsule/box GJK status comparisons remain open; reference-feature and manifold stages are not implemented. The native trace confirms fresh `PxGenerateContacts` uses a newly cleared PCM, GJK/EPA, witness-selected reference polygon (or overlap SAT), VF then EE generation, and two-contact reduction. The strict browser/WASM differential covers 52 supported live primitive-pair records, six sphere/box interior fixtures, 32 randomized sphere/sphere cases, and 48 ordered capsule/box oracle cases (24 configurations); oracle rows do not imply GPU support. Controlled capsule/box gap probes measure `0.03000030`, `0.03989944`, `0.03999862`, and `0.04010162` against summed offset `0.04`, with reference counts `2/2/0/0`. Current supported-path point/normal/separation maxima are `1.3328003749250113e-7`/`2.4204183225926104e-6`/`1.1920928955078125e-7`. Contact-offset fixtures pass for sphere/sphere, sphere/capsule, capsule/capsule, sphere/box, and box/box. Four fixed contact slots per candidate make ranges deterministic; zero pair capacity, zero contact capacity, one-slot rejection, and exact two-slot capsule-manifold acceptance pass; compact multi-manifold allocation is not implemented. Evolving mixed `PxScene` checkpoints and broader rotated/degenerate coverage remain open. M20 is NOT STARTED. See `docs/M19_WEBGPU_NARROWPHASE.md` for the evidence boundary.

M19 repair checkpoint (2026-10-03): test-only source-semantic GJK is 48/48 and deep EPA forward/reverse pass. Four EPA-required three-simplex rows remain, so capsule/box stays unsupported and the gate remains CLOSED. Bootstrap diagnostics now retain terminal M/A/B support triples and explicit triangle-normal validation for both crossing and centerline-inside pair orders; no 18/18 result is claimed without browser verification.
M19 CPU-f32 root-cause checkpoint (2026-10-03): the four preserved terminals contain duplicate M0/M1, making the triangle area zero and preventing any honest deterministic fourth-point bootstrap. Native `GuEPA.cpp` documents the structurally different size-3 `expandTriangle` initialization; investigate that boundary before any feature-selection work.
M19 native trace checkpoint (2026-10-03): test-only GJK/EPA boundary probes compile, but runtime trace activation/linkage remains unresolved, so native-compatible size-3 initialization and later M19 stages remain blocked.
M19 native boundary continuation (2026-10-03): runtime probe output is now captured through stdout. Native crossing has three distinct EPA-entry vertices with non-zero triangle area; native centerline-inside enters as a size-2 line and `expandTriangle` obtains the third support. WGSL has a deterministic duplicate/collinear size-3 repair, but browser compilation/execution is blocked by denied local-browser permission. M19 stays ACTIVE and M20 NOT STARTED.
M19 browser verification update (2026-10-03): user-provided browser output reports the versioned WASM shape snapshot, WebGPU primitive narrowphase, and GJK/EPA corpus diagnostics passing; corpus totals are 48/48 GJK matches and 18/18 expected EPA successes, with no mismatch/failure rows. This supersedes the preceding “browser compilation/execution is blocked” checkpoint for those diagnostic gates. Production capsule/box remains unsupported (`capsuleBoxUnsupportedPairs=22`) and evolving `PxScene` checkpoints remain open; M19 is ACTIVE and M20 is NOT STARTED.
M19 stage transition (2026-10-03): freeze GJK/EPA as PASS (browser report: GJK 48/48; EPA 18/18, no mismatches/failures) and open feature selection. Native PCM evidence for the live fixture is box face 4, VF=1, EE=1, EPA witness discarded, reduction retains 2, final outputs `(299.700012,0.099999994,0)` and `(300.75,0.099999994,0)` with normal `(0,1,0)` and separation `-0.649999976`. Existing representative traces do not enter overlap-SAT fallback. WGSL feature/manifold parity remains open; production capsule/box remains unsupported, M19 ACTIVE, M20 NOT STARTED.
M19 SAT fallback search (2026-10-03): native Release snapshot trace passed after four symmetric/tangent probes and 128 seeded pose probes. No probe entered overlap SAT; observed classifications were 60 `EPA_CONTACT`, 63 `GJK_CONTACT`, 5 `GJK_NON_INTERSECT`. SAT fallback remains untested and M19 remains ACTIVE.
M19 gate verdict (2026-10-21): `node scripts/m19_headless.mjs` is now the automated PASS authority and exits 1. Two verified fixes landed and are kept: the GJK simplex/termination port (`GJKCPairDoSimplex`, `closestPtPointTetrahedron`, `GuGJKPenetration.h` convergence test) and a literal WGSL port of `Gu::findRotationMatrixFromZAxis` + `Gu::contains` that replaces the axis-aligned VF containment test, clearing the prior `VF candidate-count mismatch: WGSL=1, PhysX=0`. The gate now reaches the EE stage and fails at `corpus-08` `EE candidate 1` on witness points only. That entry is degenerate, not a porting bug: `generateEE` divides by `-2.53e-7` while its numerator cancels `O(0.147)` terms down to `3.6e-7` (5.61 digits). The oracle's own recorded normal yields no candidate under any of six `V3Dot` association models, exact double math gives `edgeT=1.4300` (outside the `[-0.005,1.005]` band, so mathematically no candidate), and an exhaustive 2646-evaluation sweep found 0 within the `2e-4` tolerance (best miss `3.67e-4`). Proof: `docs/M19_EE_DEGENERATE_ORACLE.md`. No tolerance loosened, no fixture skipped or altered, no oracle edited. M0 stays PASS (`./scripts/test-m0.sh` exit 0). M19 **not PASS**; production capsule/box **UNSUPPORTED**; M20 **NOT STARTED**.
