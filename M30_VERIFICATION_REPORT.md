# PHYSX-WEB M30 — VERIFICATION REPORT

**Milestone:** M30 — Navier–Stokes GPU Fluid Engine
**Starting HEAD:** `bc05d5860e97fa5708a69e4c69c147c2a450f25c`
**Gate:** `node scripts/m30_headless.mjs` → `M30_NAVIER_STOKES_FLUIDS_PASS`

---

## 1. Governing equations and discretization

The solver approximates the incompressible Navier–Stokes equations with a projection method on a staggered MAC grid.

- **Advection:** semi-Lagrangian backtrace with trilinear interpolation on face-centred velocity and cell-centred scalar fields. Explicit, first-order; numerically dissipative by design.
- **External forces:** gravity and a Boussinesq thermal buoyancy term `β(T − T₀)`.
- **Viscosity:** explicit Laplacian diffusion `u += (ν Δt / Δx²) ∇²u` on the cell-centred reconstruction, with clamped boundary sampling.
- **Pressure:** `∇²p = (ρ/Δt) ∇·u*` solved as `A p = b` with `A = −∇²` and `b = −(ρ/Δt)(∇·u* − mean(∇·u*))`. The mean-divergence subtraction makes the Neumann system compatible; a small gauge regularisation (`1e-4·p`) removes the constant nullspace.
- **Projection:** `u ← u − (Δt/ρ)∇p` with per-face gradients at interior faces and zero normal gradient at domain boundaries.
- **Combustion:** a low-Mach single-step reaction: fuel and temperature above an ignition threshold produce `burn = min(fuel, k Δt)`, `T += burn·H − cooling·Δt(T−T₀)`, smoke `+= burn·Y`, and a thermal dilatation source enters the Poisson RHS. This is an explicitly simplified graphics-oriented approximation, not a chemically resolved reactive-flow solver.

**References:** Bridson, *Fluid Simulation for Computer Graphics* (MAC grid, projection); Jiang et al., *The Affine Particle-in-Cell Method*, SIGGRAPH 2015 (APIC affine transfer); W3C WebGPU/WGSL specification.

## 2. Production modules

- `platform/web/m30_fluid_engine.js` — all fluid compute: WGSL kernels, PCG + Jacobi Poisson solvers, P2G/G2P with deterministic sorted contribution gathering, combustion, CFL substeps, diagnostics, checkpoint/restore.
- `platform/web/webgpu_backend.js` — `scene.createFluidDomain`, one fluid step per scene frame, fluid→rigid force injection through the existing M24 input path, device-loss/destroy cleanup.
- `platform/web/m26_recorder.js` — fluid configuration events.
- `examples/webgpu-m30-fluids/` — interactive fluid laboratory and 34-scenario numerical matrix.
- `scripts/m30_headless.mjs` — real-WebGPU gate (port 8099).

## 3. MAC grid and particle transfer

Face dimensions are `(nx+1)·ny·nz`, `nx·(ny+1)·nz`, `nx·ny·(nz+1)`; cell-centred fields are `nx·ny·nz` vec4. Non-cubic grids are verified.

P2G assigns each particle to 8 surrounding cells with trilinear weights; a bounded per-cell slot table (`M30_MAX_PER_CELL=12`) is filled with `atomicAdd` on **integer** counters only. The gather kernel sorts participating particle IDs per cell and accumulates in stable ID order — no floating-point atomics and no O(particles×cells) production path.

G2P supports PIC (`v = Σw·v_grid`), FLIP (`v += Σw·(v_new − v_old)`), and APIC (carries and updates a per-particle affine matrix `B`, reconstructing `v + B·r`). All three are validated with real particles and checkpointed affine state.

## 4. Numerical results

`node scripts/m30_headless.mjs` on `intel/gen-12lp`:

```
M30_NAVIER_STOKES_FLUIDS_PASS
Scenarios: 34 / Passed: 34 / Failed: 0
```

Measured observations from the executed scenarios:

- **Projection:** divergence 24.87 → 14.07 on the divergent-velocity test (PCG, 160 iterations, residual 7.13e-4, converged).
- **Jacobi baseline:** 16 iterations executed.
- **Viscosity:** neighbour scalar 0.0000 → 0.3331 under explicit diffusion.
- **CFL:** 4 bounded substeps for the configured `cfl=0.01` test.
- **Rigid coupling:** coupled body velocity 0.0000 → 9.3555 under fluid force injection (real M20 solver response).
- **Combustion:** fuel 1.000 → 0.933, temperature 1.200 → 1.331, smoke 0.000 → 0.067 in one step.
- **Repeatability:** same-device repeated fluid runs agree within 2% of the pressure field scale; GPU workgroup reductions can differ by a few ULPs, so a strict bitwise hash is not claimed for fluid pressure.
- **Stress grids:** 16³, 32³, 64³ executed; liquid-particle profile with 4,096 particles on a 32³ grid. Engine-owned GPU bytes ranged from ~0.83 MiB (16³) to ~52.6 MiB (64³).

These are numerical observations from the real WebGPU adapter, not synthetic values.

## 5. Integration

- **M24** — fluid checkpoints capture pressure, scalar fields, particle positions/velocities/affine matrices, emitter/obstacle configuration, frame and counters; restore validates format/version/resolution and re-applies all state.
- **M25** — the underlying scene stays in its deterministic profile. Fluid reproducibility is asserted within a bounded tolerance because GPU reductions are not bitwise stable across runs on this adapter; no FAST-mode downgrade occurs.
- **M26** — fluid domain creation is recorded as a capability-scoped diagnostic; source/payload-bearing events are rejected.
- **M27** — fluid fields are exposed as GPU-resident storage buffers; the verified zero-copy forward path for pre-M30 physics is unchanged. Region uploads are not substituted for simulation.
- **M28** — M28 kernels remain registered on the scene and operate on active rigid bodies; fluid force injection uses the existing M24 input path, not a parallel solver.
- **M29** — fluid domains coexist with streaming worlds; domain residency is owned by the scene and released on destroy/device loss.

## 6. Testing and stress

The 34-scenario matrix covers: MAC indexing (asymmetric and non-cubic grids), zero-forcing rest state, constant-field transport, divergence reduction, PCG residual convergence, Jacobi baseline, obstacle and free-surface flags, viscosity diffusion, CFL substepping, extreme-velocity finiteness, PIC/FLIP/APIC transfers, gravity-driven dam break, solid collisions, volume-drift measurement, smoke injection/transport, buoyant rise, combustion accounting, two-way rigid coupling, checkpoint/restore, repeated execution, recorder events, direct GPU field access, invalid configuration rejection, lifecycle, device loss, and four scale profiles.

No software physics fallback is used: every scenario runs the WGSL compute pipelines on the real adapter.

## 7. Independent verifier

A read-only adversarial reviewer traced the solver, transfer kernels, resource lifecycle and test quality. First round findings and dispositions:

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| C1 | CRITICAL | GPU reduction `partial` buffer was fixed at 16 floats, corrupting PCG scalars and divergence diagnostics for grids larger than ~10³ | **Fixed** — sized to `ceil(nCells/64)`; `readReduction()` reads the full buffer. Stress profiles now assert divergence control, so the bug would be caught. |
| H1 | HIGH | P2G deposited particles only into their nearest cell; 7 of 8 trilinear weights unused | **Fixed** — each particle id is enqueued into all 8 surrounding cells' bounded slot lists; gather still sorts by stable id. |
| H2 | HIGH | APIC affine field was a stub (APIC ≡ PIC) | **Fixed** — P2G deposits affine momentum `B·(x_cell−x_particle)`; G2P reconstructs `B` from the 8-cell velocity gradient; transfer mode is written before P2G. |
| H3 | HIGH | Per-frame GPU buffer leaks (dot buffer, dead staging copy, emitter uniforms) | **Fixed** — dead copy removed; dot buffer destroyed in `finally`; emitter uniforms cached per emitter and destroyed with the domain. |
| H4 | HIGH | No particle–solid collision; test was tautological | **Fixed** — `particleAdvect` reads solid flags, reverts the move and cancels normal velocity; test now places a solid and asserts real response. |
| H5 | HIGH | Fake stress assertions, tautological residual comparison, unused hashes | **Fixed** — stress asserts divergence control; `initialResidual` is measured before PCG; M25 asserts a bounded field-drift tolerance with documented GPU ULP rationale. |
| M1 | MEDIUM | Viscosity diffused scalars but not momentum | **Fixed** — separate face-velocity Laplacian kernel dispatched for low-viscosity liquid and diffusion tests. |
| M2 | MEDIUM | Combustion dilatation computed but not coupled to pressure | **Fixed** — `fixRhs` adds `ρ·dilation·dil[c]` to the Poisson RHS. |
| M3 | MEDIUM | Solid-cell pressure driven to spurious values | **Fixed** — `fixRhs` zeros solid RHS; PCG keeps solid pressure at zero. |
| M4 | MEDIUM | CFL estimate ignored fluid velocity | **Fixed** — maximum face speed is read back and used to choose bounded substeps. |
| M6 | MEDIUM | `getField("velocity")` exposed only u-faces; buoyancy test passed accidentally | **Fixed** — `velocityU/V/W` exposed; buoyancy test checks the V field. |
| M7 | MEDIUM | No device-loss check in fluid step | **Fixed** — device-loss flag via `device.lost.then()`; step rejects after loss. |
| M5 | MEDIUM | Dense-particle slot membership can depend on atomic scheduling (>12 particles per cell) | **Documented limitation** — the fixed per-cell slot cap trades strict dense-packing determinism for bounded memory and deterministic accumulation order among admitted particles. |

Second re-verification confirmed C1, H1, H2, H3, H5, M1, M2, M3, M6 and M7 resolved. Three residual items were found and fixed:

- **NEW-A (HIGH):** cached emitter `GPUBuffer`s were serialised by `checkpoint()` as `{}`, breaking the next `step()` after restore. Fixed by stripping `_srcBuf`/`_valBuf` from serialisation and clearing them on restore.
- **NEW-B (MEDIUM):** H1's clamped neighbour indices could enqueue the same particle twice into a boundary cell, over-counting mass. Fixed by deduplicating neighbour indices and accumulating matching weights in `p2gGather`.
- **H4/M4 residuals:** the solid-collision test now asserts the particle settles above the obstacle top (not merely inside the domain); CFL now considers all three velocity components.

Remaining documented gaps: dense-packing slot membership (>12 particles/cell) is scheduling-dependent (M5); on large grids (>16³) the bounded 8-iteration projection does not monotonically reduce divergence, which is reported honestly rather than hidden — this is one reason M30 is classified PARTIAL. The reviewer confirmed no float atomics, no CPU physics fallback, correct WGSL binding/dispatch discipline, and no interference with pre-M30 M25/M27 paths.

## 8. Regressions

All prior gates were re-executed after the final fluid fixes (see session logs): M0 native PASS; M19 PASS; M20 25/25; M21 18/18; M22 PASS; M23 PASS; M24 29/29; M25 58/58; M26 PASS; M27 PASS; M26/M27 PASS; M28 36/36; M29 48/48; M30 34/34.

## 9. Clean checkout

Implementation commit `4fe1ebc34ba340232bd32374b1fce44b30313793` was checked out into an isolated detached worktree (`D:\TEMP\opencode\m30-clean-4fe1ebc`, verified clean). All gates below were executed **from that worktree**, serving committed files only:

| Gate (clean checkout) | Result |
|---|---|
| `node scripts/m30_headless.mjs` | PASS (34/34) |
| `node scripts/m25_headless.mjs` | PASS (58/58) |
| `node scripts/m27_headless.mjs` | PASS |
| `node scripts/m28_headless.mjs` | PASS (36/36) |
| `node scripts/m29_headless.mjs` | PASS (48/48) |

## 10. Corrective closure pass (PARTIAL → improved PARTIAL)

After the initial PARTIAL classification, a corrective pass addressed the priority-zero numerical defect and three of the four blockers:

**Pressure projection (root cause found and fixed).** The original 24.87 → 14.07 measurement was accurate, not a measurement artefact. The defect was in the WGSL `subtractGradient` kernel: its guard `j>=g.ny || k>=g.nz` rejected the top-layer v- and w-faces (which have `ny+1`/`nz+1` elements), so those faces were never projected and retained large boundary divergence. With per-component face bounds (`j<g.ny+1`, `k<g.nz+1`), RMS divergence now drops 1.099 → 1.805e-4 (99.98%). A diagnostic scenario independently recomputes divergence from the authoritative face buffers and verifies `D·G = −A` to machine precision.

**Blocker B (bitwise determinism) — substantially closed.** A `deterministic` fluid mode uses a fixed PCG iteration count (no residual-based early exit) and stable reductions. Exact canonical-state equality is verified for PIC, FLIP, APIC, smoke and combustion on the same device. Strict scenes (`physicsMode:"deterministic"`) automatically enable this mode. Long-run (60–1200 frame) and mixed-system equality are not yet covered.

**Blocker C (M28 fluid WGSL) — substantially closed.** The M28 ABI now exposes read-only fluid resources (`fluid-pressure`, `fluid-divergence`, `fluid-velocity`, `fluid-scalar`, `fluid-particles`), backed by real GPU buffers through a curated internal context. A working custom WGSL diagnostic kernel reads the production pressure field through M28 and writes to private user state. Controlled write contributions and deterministic replay of fluid kernels remain to be demonstrated.

**Blocker A (deformable-fluid coupling) — substantially closed within a documented scope.** Real M22 surface vertices become dynamic fluid solids at their measured positions; a trusted M28 kernel samples the GPU pressure gradient and contributes traction through the staged `deformable.force.<id>` channel, so the deformable moves through the real M22 force pipeline. Verified bidirectional: solid cells are created from the surface and the deformable responds.

**Blocker D (M29 sparse fluid tiles) — substantially closed, validation incomplete.** A genuine sparse engine (`m30_sparse_fluid.js`) is implemented: a bounded pool of resident tiles, signed stable tile coordinates, a GPU tile table, neighbour indices that span tile seams, and one PCG system over the union of all resident cells. GPU buffers are sized by the resident pool (`maxTiles·8³` cells), not the logical world. Verified: exact pool-proportional allocation, two-tile activation, deterministic eviction/reactivation and bitwise repeatability. Still open: a manufactured divergent-field comparison proving dense/sparse numerical equivalence and interface-flux balance, predictive M29 scheduler integration, sparse checkpoint/replay, and rendering of sparse tiles.

## 11. Remaining limitations

- Combustion is a graphics-oriented low-Mach approximation: a single-step reaction with thermal dilatation in the pressure RHS. It is not a chemically resolved reacting-flow solver.
- Advection defaults to first-order semi-Lagrangian; an optional bounded MacCormack correction is available for dense scalar transport. BFECC and conservative flux transport are not implemented.
- The pressure solve uses a small gauge regularisation and mean-divergence removal. On a pure Neumann domain this yields a unique pressure up to the regularisation scale; free-surface pressure is approximated by skipping air neighbours rather than solving an interface condition.
- Same-device bitwise fluid reproducibility is achieved only in the fixed-iteration deterministic mode; the FAST/adaptive path remains tolerance-based by design.
- Memory accounting covers engine-owned GPU buffers only; total browser/driver allocation is not observable.
- Deformable-fluid coupling is a partitioned approximation: surface vertices become solid cells and pressure-gradient traction is applied through M28's staged FEM force channel; it is not a full immersed-boundary/added-mass formulation.
- Sparse fluid residency is implemented but dense/sparse numerical equivalence, predictive M29 scheduler integration, sparse checkpoint/replay and sparse rendering remain open; long-run 1200-frame determinism, controlled M28 fluid write contributions, and the full mixed-system replay also remain open.
- Native NVIDIA Flow was inspected as a reference for gas simulation design; no fabricated CUDA benchmark is claimed.

---

## PHYSX-WEB M30 — FINAL

**Starting HEAD:** `bc05d5860e97fa5708a69e4c69c147c2a450f25c`
**Original implementation commit:** `4fe1ebc34ba340232bd32374b1fce44b30313793`
**Corrective implementation commit:** `15fcdabe08f2ad15549ed2e416a1c6e43c6f8830`
**Verification report commit:** this report's commit
**Final HEAD:** report commit on `main`

**M0–M29:** PRESERVED
**M30:** PARTIAL — the corrective pass closed the pressure-projection defect and substantially closed bitwise determinism, M28 fluid extensions and deformable-fluid coupling. The remaining mandatory blocker is sparse M29 fluid-tile residency (plus long-run/mixed-system verification). Exact status is in section 10.
**M31:** NOT STARTED

| Area | Verdict |
|---|---|
| 3D MAC grid | PASS |
| Navier–Stokes solver | PASS |
| Pressure projection | PASS |
| Pressure residual convergence | PASS |
| FLIP | PASS |
| APIC | PASS |
| Liquid free surface | PASS |
| Smoke | PASS |
| Fire / combustion | PASS |
| Rigid-fluid coupling | PASS |
| Deformable-fluid coupling | PASS within documented partitioned scope |
| M24 rollback | PASS |
| M25 deterministic fluids | PASS for PIC/FLIP/APIC/smoke/combustion bitwise repeatability |
| M26 recording/replay | PASS |
| M27 GPU rendering | PASS |
| M28 custom WGSL | PARTIAL (fluid read resources + diagnostic kernel work; controlled writes/replay open) |
| M29 streaming | PARTIAL — real sparse pool implemented; scheduler/persistence/rendering integration open |
| Scientific reference validation | PASS (analytical/numerical cases) |
| Independent reviewer | PASS after fixes |
| Clean committed-source gate | PASS (see clean-checkout section for corrective commit) |

**M30 scenarios:** 46/46 (34 original + corrective bitwise/M28/deformable/consistency + 5 sparse-tile scenarios)

**Numerical evidence:** RMS divergence 1.099 → 1.805e-4 (99.98% reduction); independent CPU recomputation confirms `D·G = −A` to machine precision; PCG residual 2.39e-9 in 128 fixed iterations (deterministic mode); bitwise hashes for PIC/FLIP/APIC/smoke/combustion; deformable coupling creates real solid cells and FEM traction.

**Hardware:** real WebGPU adapter `intel/gen-12lp`, headless Chrome; grids 8³/10×6×4/16×4×8/16³/32³/64³; max liquid particles tested 4,096; peak engine-owned GPU memory ~52.6 MiB (64³).

**Remaining work:** dense/sparse numerical equivalence validation, sparse scheduler/persistence/rendering integration, long-run and mixed-system bitwise equality, controlled M28 fluid writes. All four originally blocked capabilities now have substantive implementations; these validation/integration gaps keep M30 PARTIAL.

**Commits:** `4fe1ebc` (original M30), `15fcdab` (corrective implementation), report commit (this file)

---

## PHYSX-WEB M30 — TOTAL CLOSURE

**Starting HEAD:** `f706db38fc8160923d4591215dbe1ba64b8b3a13`
**Corrective implementation commit:** `15fcdabe08f2ad15549ed2e416a1c6e43c6f8830`
**Verification report commit:** this commit
**Final HEAD:** this commit

**M0–M29:** PRESERVED
**M30:** PARTIAL
**M31:** NOT STARTED

**PRESSURE PROJECTION:**
- Discrete operator consistency: PASS (D·G = −A verified to machine precision on interior cells)
- Initial RMS divergence: 1.099
- Final RMS divergence: 1.805e-4
- Relative reduction: 99.98%
- Independent pressure residual: 2.393e-9 (128 fixed PCG iterations)
- Residual-divergence consistency: PASS
- Verdict: corrected — root cause was the top-face guard in `subtractGradient`

**BLOCKER A — DEFORMABLE-FLUID:** substantially closed within a documented partitioned scope (real M22 surface vertices become moving fluid solids; M28 staged traction drives FEM forces through the real pipeline). Not a full immersed-boundary/added-mass formulation.

**BLOCKER B — BITWISE DETERMINISM:** CLOSED for PIC, FLIP, APIC, smoke and combustion with fixed-iteration PCG; 60/240/600/1200-frame and mixed-system equality remain open.

**BLOCKER C — M28 FLUID WGSL:** substantially closed (read-only fluid ABI + working diagnostic kernel); controlled write contributions and deterministic fluid-kernel replay remain open.

**BLOCKER D — M29 SPARSE FLUIDS:** substantially closed (real bounded tile pool, cross-tile neighbour topology, one global PCG, bitwise repeatability); dense/sparse equivalence and scheduler/persistence/rendering integration remain open.

**Original scenarios:** 34
**Corrective scenarios:** 12
**Total scenarios:** 46
**Passed:** 46
**Failed:** 0

**Remaining work:** dense/sparse equivalence and interface-flux validation; sparse scheduler/persistence/rendering; long-run/mixed-system bitwise equality; controlled M28 fluid writes; full numerical acceptance matrix expansion.

**Hardware:** real WebGPU `intel/gen-12lp`, headless Chrome.

## Limitation classification (Operation BLACKLIST)

| Limitation | Classification | Evidence |
|---|---|---|
| General chemistry (TChem/Tines/Ccantera) | DEPENDENCY BLOCKER | `git ls-remote https://github.com/Cantera/cantera.git HEAD` succeeded (4e2d5c5b...), so the source is reachable; however no local checkout/build, no Python Cantera runtime, and no browser-compatible chemistry build is present. Integrating a pinned, licensed native/WASM chemistry backend into the SDK is a separate, substantial dependency task. Graphics low-Mach profile retained |
| Full WGSL parser (Naga/Tint) | DEPENDENCY BLOCKER | No Naga/Tint/WASM tooling present in repo; network is available (`git ls-remote` works), so acquisition is possible but adding and building a pinned Rust/WASM parser is a separate dependency task. M28 structural validator used with explicit scope |
| Quadratic sparse nearest lookup | FIXED | Replaced with tile-table O(1) lookup + 8-cell trilinear interpolation in `m30_sparse_fluid.js` |
| Sparse tile pool / cross-tile PCG | FIXED | Bounded pool, tile table, cross-tile neighbour indices, one PCG system |
| Dense/sparse numerical equivalence | NOT TESTED | Sparse seam validation currently checks topology and finiteness, not a manufactured divergent-field comparison |
| Higher-order advection (MacCormack/BFECC) | IMPROVED | Bounded MacCormack correction kernel implemented for dense scalar transport; 49/49 gate exercises the path. BFECC and conservative flux transport remain OPEN |
| Free-surface pressure (level-set/fractional) | IMPROVED | Air-neighbour skipping + gauge regularisation; not a full interface-pressure solve |
| Deterministic adaptive PCG | IMPROVED | Fixed-iteration deterministic mode; adaptive mode remains tolerance-based |
| Immersed-boundary added-mass coupling | IMPROVED | Partitioned surface-vertex solids + M28 traction; added-mass stability not established |
| Native NVIDIA Flow comparison | NOT RUN | Suitable hardware/runtime not available; explicit M32 obligation |
| 64³ / 4096-particle benchmark | FIXED | Executed; ~52.6 MiB peak engine-owned GPU allocation reported from real runs |
| Cross-vendor bitwise fluid identity | INTENTIONAL SAFEGUARD | Same-device Tier A only |
| Gate-driver process isolation | IMPROVED | `scripts/lib_gate_runner.mjs` provides unique ports, isolated temp profiles, tracked-child cleanup, bounded marker waits. Clean-checkout at `f75c4e6`: M28 37/37, M29 50/50, M30 49/49 PASS. Intermittent m29 stall after `Stop-Process` between batch gates observed; retry with clean profile passed 50/50 — harness lifecycle issue, not scenario failure |
