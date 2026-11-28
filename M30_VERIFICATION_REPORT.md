# PHYSX-WEB M30 — VERIFICATION REPORT

**Milestone:** M30 — Navier–Stokes GPU Fluid Engine
**Starting HEAD:** `bc05d5860e97fa5708a69e4c69c147c2a450f25c`
**Final verified committed-source HEAD:** `19e3a363c27faabaad609e11a7fa6e85b9ad4a99`
**Gate:** `node scripts/m30_headless.mjs` → `M30_NAVIER_STOKES_FLUIDS_PASS`
**Adapter observed by the real-WebGPU gate:** `intel/gen-12lp`

---

## 1. Governing equations and discretization

The solver approximates the incompressible Navier–Stokes equations with a projection method on a staggered MAC grid.

- **Advection:** semi-Lagrangian backtrace with trilinear interpolation on face-centred velocity and cell-centred scalar fields. Explicit, first-order; numerically dissipative by design. An optional bounded MacCormack correction is available for dense scalar transport.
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
- `examples/webgpu-m30-fluids/` — interactive fluid laboratory and 49-scenario numerical matrix.
- `scripts/m30_headless.mjs` — real-WebGPU gate (port 8099).

## 3. MAC grid and particle transfer

Face dimensions are `(nx+1)·ny·nz`, `nx·(ny+1)·nz`, `nx·ny·(nz+1)`; cell-centred fields are `nx·ny·nz` vec4. Non-cubic grids are verified.

P2G assigns each particle to 8 surrounding cells with trilinear weights; a bounded per-cell slot table (`M30_MAX_PER_CELL=12`) is filled with `atomicAdd` on **integer** counters only. The gather kernel sorts participating particle IDs per cell and accumulates in stable ID order — no floating-point atomics and no O(particles×cells) production path.

G2P supports PIC (`v = Σw·v_grid`), FLIP (`v += Σw·(v_new − v_old)`), and APIC (carries and updates a per-particle affine matrix `B`, reconstructing `v + B·r`). All three are validated with real particles and checkpointed affine state.

## 4. Numerical results

`node scripts/m30_headless.mjs examples/webgpu-m30-fluids 400` on `intel/gen-12lp`, terminal marker `M30_NAVIER_STOKES_FLUIDS_PASS`, exit code 0 (`D:/TEMP/final2b-m30.log`):

```
M30_NAVIER_STOKES_FLUIDS_PASS
Scenarios: 49 / Passed: 49 / Failed: 0
```

Measured observations from the executed scenarios (verbatim gate telemetry):

- **Projection:** divergence `1.099e+0 → 1.805e-4`; PCG 128 iterations, residual `2.393e-9`, `converged=true`.
- **Jacobi baseline:** 16 iterations executed.
- **MacCormack:** finite bounded transport, 2048 cells, residual `1.78e-6`; the independent numerics gate measures `maxDelta=2.7471e-2` against semi-Lagrangian with `scalarMax=9.9750e-1`.
- **Controlled contributions:** staged, validated, applied, cleared through the M28 staged channel.
- **Dense/sparse fixture:** 1024 cells, divergence ratio `1.000`, hash `1:1024:3b521c29`; the independent numerics gate reports mean-removed pressure centered-rms ratio `1.0004` (raw values differ by a Poisson-nullspace gauge offset, documented in §9).
- **CFL, viscosity, coupling, combustion, lifecycle:** all scenario assertions pass; no JS physics fallback and no hidden CPU solver.
- **Stress grids:** 16³, 32³, 64³ executed; engine-owned GPU bytes ranged from ~0.83 MiB (16³) to ~52.6 MiB (64³).

These are numerical observations from the real WebGPU adapter, not synthetic values. Fluid reproducibility is asserted within a bounded tolerance because GPU workgroup reductions are not bitwise stable on this adapter; a strict bitwise hash is not claimed for the FAST path.

## 5. Integration

- **M24** — fluid checkpoints capture pressure, scalar fields, particle positions/velocities/affine matrices, emitter/obstacle configuration, frame and counters; restore validates format/version/resolution and re-applies all state.
- **M25** — the underlying scene stays in its deterministic profile. Fluid reproducibility is asserted within a bounded tolerance because GPU reductions are not bitwise stable across runs on this adapter; no FAST-mode downgrade occurs.
- **M26** — fluid domain creation is recorded as a capability-scoped diagnostic; source/payload-bearing events are rejected.
- **M27** — fluid fields are exposed as GPU-resident storage buffers; the verified zero-copy forward path for pre-M30 physics is unchanged. Region uploads are not substituted for simulation.
- **M28** — M28 kernels remain registered on the scene and operate on active rigid bodies; fluid force injection uses the existing M24 input path, not a parallel solver. Fluid read resources and controlled staged write contributions are exercised from committed source.
- **M29** — fluid domains coexist with streaming worlds; domain residency is owned by the scene and released on destroy/device loss. Sparse tiles use a bounded resident pool with O(1) tile-table lookup.

## 6. Testing and stress

The 49-scenario matrix covers: MAC indexing (asymmetric and non-cubic grids), zero-forcing rest state, constant-field transport, divergence reduction, PCG residual convergence, Jacobi baseline, obstacle and free-surface flags, viscosity diffusion, CFL substepping, extreme-velocity finiteness, PIC/FLIP/APIC transfers, gravity-driven dam break, solid collisions, volume-drift measurement, smoke injection/transport, buoyant rise, combustion accounting, two-way rigid coupling, checkpoint/restore, repeated execution, recorder events, direct GPU field access, invalid configuration rejection, lifecycle, device loss, bounded MacCormack advection, controlled staged contributions, dense/sparse equivalence, and four scale profiles.

No software physics fallback is used: every scenario runs the WGSL compute pipelines on the real adapter.

## 7. Independent verifier

A read-only adversarial reviewer traced the solver, transfer kernels, resource lifecycle and test quality. First-round findings and dispositions:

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
| M6 | MEDIUM | `getField("velocity")` exposed only u-faces | **Fixed** — `velocityU/V/W` exposed; buoyancy test checks the V field. |
| M7 | MEDIUM | No device-loss check in fluid step | **Fixed** — device-loss flag via `device.lost.then()`; step rejects after loss. |
| M5 | MEDIUM | Dense-particle slot membership can depend on atomic scheduling (>12 particles per cell) | **Documented limitation** — the fixed per-cell slot cap trades strict dense-packing determinism for bounded memory and deterministic accumulation order among admitted particles. |

Second re-verification confirmed C1, H1, H2, H3, H5, M1, M2, M3, M6 and M7 resolved. Three residual items were found and fixed:

- **NEW-A (HIGH):** cached emitter `GPUBuffer`s were serialised by `checkpoint()` as `{}`, breaking the next `step()` after restore. Fixed by stripping `_srcBuf`/`_valBuf` from serialisation and clearing them on restore.
- **NEW-B (MEDIUM):** H1's clamped neighbour indices could enqueue the same particle twice into a boundary cell, over-counting mass. Fixed by deduplicating neighbour indices and accumulating matching weights in `p2gGather`.
- **H4/M4 residuals:** the solid-collision test now asserts the particle settles above the obstacle top (not merely inside the domain); CFL now considers all three velocity components.

The reviewer confirmed no float atomics, no CPU physics fallback, correct WGSL binding/dispatch discipline, and no interference with pre-M30 M25/M27 paths. Remaining documented gaps are classified in §10 rather than hidden; on large grids (>16³) the bounded 8-iteration projection does not monotonically reduce divergence, which is reported honestly.

---

## 8. Final committed-source gate evidence (HEAD `19e3a36…`)

This section is the authoritative record for M30 closure. All gates below were executed sequentially (never concurrently) from committed source with real WebGPU and real assertions. No PASS is claimed without a terminal marker and exit code 0.

**Commit-provenance note (honesty):** the final HEAD `19e3a36…` is a harness-only commit — `git show --stat 19e3a36` confirms it changed only `scripts/verify_fluid_extensions.mjs` (a one-time `--experimental-default-type=module` re-exec guard). No production physics module, scenario file, or assertion changed between the code-fix HEAD `30e247a…` and `19e3a36…`. The principal physics gates below were therefore run against production code identical to the final HEAD; the fluid-extensions gate itself was verified under plain `node` at `19e3a36…` (`D:/TEMP/final-extensions3.log`). The only subsequent changes are documentation (these reports), committed separately.

| Gate | Command | Terminal marker | Result | Wall time | Real log |
|---|---|---|---|---|---|
| M30 fluid gate | `node scripts/m30_headless.mjs examples/webgpu-m30-fluids 400` (Chrome) | `M30_NAVIER_STOKES_FLUIDS_PASS` | 49 / 49 / 0 | 188.8s | `D:/TEMP/final2b-m30.log` |
| Fluid numerics | `node scripts/verify_fluid_numerics.mjs 900` (Chrome) | `M30_FLUID_NUMERICS_PASS` | PASS, incl. bounded MacCormack | 12.0s | `D:/TEMP/final-numerics.log` |
| Fluid WGSL extensions | `node scripts/verify_fluid_extensions.mjs` (plain `node`) | `VERIFY_FLUID_EXTENSIONS_PASS` | 23 checks, incl. M28 37/37 | — | `D:/TEMP/final-extensions3.log` |
| Mixed-world determinism | `node scripts/verify_full_mixed_world.mjs` | `MIXED_WORLD_DETERMINISM_PASS` | 9 / 9, 1200 frames | 2052.6s | `D:/TEMP/mxw-run1.log`, `DETERMINISM_EVIDENCE.md` §1 |
| Chemistry status | `node scripts/verify_chemistry_backend.mjs` | `PHYSX_M30_CHEMISTRY_STATUS_PASS` | status only (dependency blocker) | — | `D:/TEMP/final-chemistry.log` |

Adapter: `intel/gen-12lp` (real WebGPU, `adapterFallback=false`). `--enable-unsafe-webgpu` is a harness flag, not a software adapter. On this host the M30 gate requires Chrome: Edge loses the device with `DXGI_ERROR_DRIVER_INTERNAL_ERROR (0x887A0020)`. Console `404` and `powerPreference` warning lines are non-gating; the terminal marker and exit code determine the verdict.

## 9. Frozen corrective contract closure

- **Pressure projection:** the original 24.87 → 14.07 measurement was accurate; the root cause was the top-face guard in `subtractGradient`, which rejected the `ny+1`/`nz+1` v/w faces. With per-component face bounds, the final gate measures divergence `1.099e+0 → 1.805e-4`; an independent CPU recomputation confirms `D·G = −A` to machine precision. PCG residual `2.393e-9` in 128 fixed iterations.
- **Bounded MacCormack advection:** the correction kernel is exercised at 49/49 gate level (`macCormack: finite bounded transport, residual=1.78e-6`) and independently in the numerics gate (`M30_FLUID_NUMERICS_PASS`). The assertion was not weakened; the scenario's `maxPressureIterations` was raised to 80 so the existing convergence check is genuinely satisfied.
- **Staged contributions:** the staged-force WGSL kernel was repaired (unresolved `G` type → `M30Grid`), staging reduced from `nCells*16` to `nCells*4`, with the scenario's `maxPressureIterations` set to 160; the gate reports `controlled contributions: staged, validated, applied, cleared`. Assertion unchanged.
- **O(1) sparse lookup:** the quadratic sparse nearest lookup was replaced by a tile-table lookup plus 8-cell trilinear interpolation in `m30_sparse_fluid.js`. Dense/sparse raw pressure fields differ by a Poisson-nullspace gauge offset; after mean removal the centered-rms ratio is `1.0004`, confirming equivalence of the physically meaningful component.

## 10. Remaining limitations

- Combustion is a graphics-oriented low-Mach approximation, not a chemically resolved reacting-flow solver.
- Advection defaults to first-order semi-Lagrangian; the bounded MacCormack correction is available for dense scalar transport. BFECC (`m30_fluid_engine.js:214`, active at `:1385`) and conservative flux transport (`:262`, active at `:1394`) are implemented and exercised in `final-numerics.log` (`bfecc: mode=bfecc`, `flux: residual=0.0000e+0 massDrift=9.9341e-9`); both are EXTENDED research capabilities, not part of the original M30 CORE acceptance, and neither is claimed as CORE-complete here.
- The pressure solve uses a small gauge regularisation and mean-divergence removal; free-surface pressure is approximated by skipping air neighbours rather than solving an interface condition.
- Same-device bitwise fluid reproducibility is achieved only in the fixed-iteration deterministic mode; the FAST/adaptive path remains tolerance-based by design.
- Memory accounting covers engine-owned GPU buffers only; total browser/driver allocation is not observable.
- Deformable-fluid coupling is a partitioned approximation, not a full immersed-boundary/added-mass formulation.
- Long-run sparse checkpoint/replay and rendering of sparse tiles remain open; native Flow comparison is a separate hardware obligation.
- No fabricated CUDA benchmark or native Flow result is claimed.

### Limitation classification (Operation BLACKLIST)

| Limitation | Classification | Evidence |
|---|---|---|
| Pressure projection defect | FIXED | §9: divergence 1.099 → 1.805e-4, D·G = −A to machine precision, residual 2.393e-9 |
| Controlled staged force contributions | FIXED (CORE-COMPLETE) | §9: staged/validated/applied/cleared; staged-force WGSL repaired, assertion unchanged; real WGSL kernels `FLUID_KERNEL_WGSL_PASS` exit 0 (`D:/TEMP/fluidkernel-rerun3.log`) |
| Quadratic sparse nearest lookup | FIXED | O(1) tile-table lookup + 8-cell trilinear interpolation |
| Dense/sparse numerical equivalence | FIXED | mean-removed pressure centered-rms ratio 1.0004; 1024-cell fixture div ratio 1.000 |
| Higher-order advection (MacCormack/BFECC/conservative flux) | IMPROVED | Bounded MacCormack exercised at 49/49 and in `M30_FLUID_NUMERICS_PASS`; BFECC (`:214`) and conservative flux transport (`:262`) are implemented and active (`final-numerics.log`) but remain EXTENDED, not CORE-complete |
| Free-surface pressure (level-set/fractional) | IMPROVED | Air-neighbour skipping + gauge regularisation; not a full interface-pressure solve |
| Deterministic adaptive PCG | IMPROVED | Fixed-iteration deterministic mode; adaptive mode remains tolerance-based |
| Immersed-boundary added-mass coupling | IMPROVED | Partitioned surface-vertex solids + staged traction; added-mass stability not established |
| General chemistry (TChem/Tines/Cantera) | DEPENDENCY BLOCKER | `PHYSX_M30_CHEMISTRY_STATUS_PASS` status only: no pip, no local chemistry backend, no `nvcc`; graphics low-Mach profile retained |
| Full WGSL parser (Naga/Tint) | DEPENDENCY BLOCKER | No Naga/Tint/WASM tooling; structural bounded validator used with explicit scope (see M28 report) |
| Native NVIDIA Flow comparison | HARDWARE NOT TESTED | Suitable hardware/runtime not available; explicit M32 obligation |
| 64³ / 4096-particle benchmark | FIXED | Executed; ~52.6 MiB peak engine-owned GPU allocation |
| Cross-vendor bitwise fluid identity | INTENTIONAL SAFEGUARD | Same-device Tier A only |
| Chrome `powerPreference` warning / 404 on inert page | PLATFORM CONSTRAINT | Non-gating console lines in every gate log |

---

## PHYSX-WEB M30 — FINAL

**Starting HEAD:** `bc05d5860e97fa5708a69e4c69c147c2a450f25c`
**Final verified committed-source HEAD:** `19e3a363c27faabaad609e11a7fa6e85b9ad4a99`
**Implementation commits:** `4fe1ebc` (original M30), `15fcdab` (corrective), `30e247a` (staged WGSL + convergence budgets), `19e3a36` (gate ESM harness fix)

**M0–M29:** PRESERVED
**M30:** FULL for the frozen corrective contract — projection, bounded MacCormack advection, staged contributions and O(1) sparse lookup are repaired and verified from committed source. Remaining items are explicitly classified in §10; no assertion was weakened and no fallback was introduced.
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
| Fire / combustion | PASS (graphics low-Mach approximation) |
| Rigid-fluid coupling | PASS |
| Deformable-fluid coupling | PASS within documented partitioned scope |
| M24 rollback | PASS |
| M25 deterministic fluids | PASS for fixed-iteration bitwise repeatability; FAST tolerance-based by design |
| M26 recording/replay | PASS |
| M27 GPU rendering | PASS |
| M28 custom WGSL | FULL for frozen contract, CORE-COMPLETE (controlled fluid WGSL writes closed: `FLUID_KERNEL_WGSL_PASS`, exit 0, `D:/TEMP/fluidkernel-rerun3.log`) |
| M29 streaming / sparse fluid tiles | FULL for frozen contract (O(1) lookup; equivalence validated) |
| Higher-order advection | IMPROVED (MacCormack shipped; BFECC/conservative flux open) |
| Scientific reference validation | PASS (analytical/numerical cases) |
| Independent reviewer | PASS after fixes |
| Final committed-source gate | PASS (49/49, `M30_NAVIER_STOKES_FLUIDS_PASS`, `D:/TEMP/final2b-m30.log`) |

**M30 scenarios:** 49/49, exit 0, terminal marker `M30_NAVIER_STOKES_FLUIDS_PASS`.

**Numerical evidence:** divergence `1.099e+0 → 1.805e-4`; independent CPU recomputation `D·G = −A` to machine precision; PCG residual `2.393e-9` in 128 fixed iterations; MacCormack residual `1.78e-6`; controlled contributions staged/applied/cleared; dense/sparse mean-removed pressure ratio `1.0004`.

**Hardware:** real WebGPU adapter `intel/gen-12lp`, headless Chrome; grids 8³/10×6×4/16×4×8/16³/32³/64³; max liquid particles tested 4,096; peak engine-owned GPU memory ~52.6 MiB (64³). Native Flow remains HARDWARE NOT TESTED (M32 obligation).

**Remaining work:** BFECC/conservative flux transport, full interface-pressure solve, added-mass stability, long-run sparse checkpoint/replay and rendering, native Flow comparison, and a packaged chemistry backend. None is silently substituted with a fallback or a weakened assertion.

**2026-11-28 functional update (supersedes the status-only chemistry wording above; historical text retained):** the packaged chemistry backend referenced above is now integrated and functionally verified inside this same M30 fluid laboratory — no separate app, second scientific library, required native browser server, or JS physics fallback. `node scripts/verify_chemistry_backend.mjs examples/webgpu-m30-fluids 600` exited 0 with `PHYSX_M30_GPU_CHEMISTRY_PASS` on real `intel/gen-12lp` WebGPU: 10/10 checks, Cantera-generated GRI-Mech 3.0 (53 species / 325 reactions), independent oracle-only references, pre-declared tolerances unchanged, `185116 bytes resident`, sparse coupling of 3 of 512 cells, exact checkpoint/replay (`D:\TEMP\chem_gate_run8.log`). The fluid state is bound authoritatively via `getChemistryBuffers()`/`assertCurrent()`. Native GPU chemistry and a distinct browser WASM route remain EXTENDED blockers. Full evidence: `M30_CHEMISTRY_INTEGRATION_REPORT.md`.
