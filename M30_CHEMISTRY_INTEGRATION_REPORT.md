# M30 detailed chemistry — functional integration and final classification

**Date:** 2026-11-28
**Scope:** integrate real chemistry into the existing M30 fluid laboratory (no
separate chemistry app, no second scientific library, no required native browser
server, no JavaScript physics fallback). One SDK, one scene API, one scheduler.
**Authority:** the terminal marker `PHYSX_M30_GPU_CHEMISTRY_PASS`, emitted by the
page only after real WebGPU chemistry runs and every independent Cantera
comparison passes. Exit code 0 is required alongside the marker.

This report **supersedes the status-only chemistry classification** recorded at
the M28–M30 closure checkpoints. Those historical records remain intact and are
not relabelled; this document records the functional follow-up that closed the
previously "DEPENDENCY BLOCKER (EXTENDED)" chemistry item.

---

## 1. What was integrated

| Component | Role | Source of truth |
|---|---|---|
| Cantera 3.2.0 | independent thermo/kinetic oracle and mechanism source | `tools/chemistry/generate_mechanism.py`, `tools/chemistry/data/cantera_oracle.json` |
| GRI-Mech 3.0 | 53 species / 325 reactions, 0 unsupported | `tools/chemistry/data/gri30.mechanism.json` |
| Pyrometheus | Route-B codegen corroboration only (not a runtime dependency) | `tools/chemistry/data/pyrometheus_rates.cpp` |
| TChem 2.2.1 / Tines | native CPU chemistry (preferred native path) | built and exercised natively; see `D:\TEMP\chem-native\REPORT.md` |
| Production WGSL/CPU backend | runtime chemistry inside M30 fluids | `platform/web/m30_chemistry.js` |
| Gate check module | 10 independent checks, oracle-only references | `examples/webgpu-m30-fluids/chem_check.js` |
| Functional gate wrapper | headless supervisor; marker-only pass/fail | `scripts/verify_chemistry_backend.mjs` |

Mechanism digest is pinned in both the generator and the checker:
`0123bcaa6f1a8e2fe4769797a807e1164411a73c6396cfa295375b736179d8f7`.
NASA-7 polynomials, Arrhenius rates (backend coefficients are `ln A`), Troe
falloff (`denominator = n - 0.14*d`) and equilibrium are translated to WGSL from
the Cantera-generated flat, GPU-friendly mechanism. The checker derives no
reference from the shader: every expected number comes from the Cantera oracle;
an independent JS NASA-7 / element-conservation implementation self-checks the
oracle and converts GPU `Y`/`T` into comparable `u` and `Z`.

The backend binds directly to the authoritative M30 fluid state through
`getChemistryBuffers()` (with `assertCurrent()` generation guard) in
`platform/web/m30_fluid_engine.js`. There is no parallel chemistry-only fluid
state. Profiles are `GRAPHICS`, `DETAILED_CPU`, `DETAILED_GPU`; there is no
silent fallback to `GRAPHICS` during replay.

### Root causes found and fixed (documented upstream divergence within the port)

- Composition corruption: `meta[m+1] = stoich.length` is a flat pair-array offset;
  WGSL now reads `stoich[ro+j*2u]` / `stoich[po+j*2u]` in all four sites.
- Backend Arrhenius coefficients are `ln A`; raw JSON stores linear `A`. The
  independent JS uses `A*Math.pow(T,b)*Math.exp(-EaR/T)`.
- Jacobian diagonal is signed/damped only — no `rho/mw` factor; denominator
  `max(1e-4, 1 - h*dg)`.
- `STRIDE` restored to `MAX_SPECIES + 8` = 72 (no diagnostic writes at slots
  68–71); temporary instrumentation fully reverted.
- Adaptive substepping: `substeps` is a hard cap; optional `maxStep` targets a
  fixed `h = dt / nSub`. The checker uses `substeps: 20000, maxStep: 2.5e-8`,
  so short advances are cheap while stiff ignition retains resolution
  (clamp raised from 10000 to 40000).

---

## 2. Pre-declared tolerances (not weakened)

Declared in `chem_check.js` before any runtime output:

| Quantity | Tolerance |
|---|---|
| Thermo cp/h/u | relative `1e-6` |
| Entropy s | relative `1e-5` |
| Net production rates | relative `1e-4` |
| Temperature T | relative `2e-3` |
| Internal energy u | relative `2e-3` |
| Species mass fractions Y | absolute/relative `3e-3` |
| Element mass Z | absolute `2e-3` |
| Coupled heat | relative `5e-2` |
| Checkpoint/replay | exact (`0`) |

No tolerance was fitted to the observed GPU output or relaxed to obtain the PASS.

---

## 3. Functional gate evidence — real WebGPU, clean report

**Command:**
`node scripts/verify_chemistry_backend.mjs examples/webgpu-m30-fluids 600`

**Log:** `D:\TEMP\chem_gate_run8.log`
**Adapter:** Chrome real hardware adapter `intel/gen-12lp` (24 features,
`maxStorageBufferBindingSize=2147483644`,
`maxComputeWorkgroupStorageSize=32768`).

Recorded result:

```
PHYSX_M30_GPU_CHEMISTRY_PASS
Chemistry checks: 10 / Passed: 10 / Failed: 0
GPU adapter: intel/gen-12lp
mechanism: GRI-Mech 3.0, 53 species / 325 reactions, Cantera 3.2.0
independent evaluator max rate rel=7.28e-15
GPU chemistry: 53 species, 325 reactions, 185116 bytes resident
sparse: only cells 3,17,42 coupled; 512 cells in world
GPU trajectory max: relT=4.51e-4 absY=1.05e-4 relU=4.18e-7 absZ=8.80e-6 relQ=2.37e-2 (Tend=1568.0K)
DETAILED_CPU max relT=4.62e-4
checkpoint/restore reproduced identical GPU state and replay
[CHEM-headless] PASS in 264.0s
[CHEM-gate-diag] exitCode=0 signal=none
[CHEM-gate-diag] terminal=PHYSX_M30_GPU_CHEMISTRY_PASS
[CHEM-headless] TERMINAL exitCode=0 marker=PHYSX_M30_GPU_CHEMISTRY_PASS
```

- All measured trajectory errors are inside the pre-declared limits: `relT
  4.51e-4 < 2e-3`, `absY 1.05e-4 < 3e-3`, `relU 4.18e-7 < 2e-3`, `absZ
  8.80e-6 < 2e-3`, `relQ 2.37e-2 < 5e-2`, replay delta `0`.
- No `DXGI_ERROR_DEVICE_HUNG` in this run. The only console noise was a favicon
  404 and the benign Windows `powerPreference` warning.
- The sparse-residency evidence (3 coupled cells out of 512 in the world)
  confirms chemistry runs only on active cells and leaves the rest of the fluid
  domain untouched.
- Historical runs are preserved, not relabelled: run6 (9/10 plus original GPU
  first-step failure) and run7 (checks 1–9 PASS, timed out at 602.5 s before
  check 10, `exitCode=1`, no marker) are superseded by this run8 PASS.

---

## 4. Independent verification and mechanism support

- Generator: GRI-Mech 3.0, 53 species / 325 reactions / 0 unsupported;
  Pyrometheus codegen PASS (`1966076` bytes); digest pinned above.
- Independent JS evaluator reproduces Cantera: thermo rel `1.84e-11`, rates rel
  `9.823e-17` @800 K / `1.843e-11` @1500 K; live gate max rate rel `7.28e-15`.
- Cantera is the oracle for thermo, rates, species evolution, energy, elemental
  conservation, integration error, nonreacting transport, and coupled reactive
  fluid. Coupled heat reference is `-dot(wdot, h_molar)` evaluated at each oracle
  row state `(T, P, Y)`, never from the shader under test.
- Determinism: checkpoint/restore reproduced identical GPU state and replay.

Blacklist audit (`node scripts/verify_independent_blacklist.mjs`) after these
changes was re-run and required to hold at **74 PASS / 0 FAIL / 12 INFO**,
`PHYSX_INDEPENDENT_AUDIT_PASS`, exit 0. Historical ROADMAP strings required by
that audit are preserved verbatim (including the status-only chemistry line).

---

## 5. Native chemistry stack

Built in WSL2/Debian 12 with OpenBLAS 0.3.26, Kokkos 3.7.01, googletest 1.12.1,
yaml-cpp 0.6.3, Tines `a718f2c`, TChem 2.2.1. All dependency builds/installs
passed; GRI batch/thermal/ignition all exited 0 with `COMPARE_RESULT=PASS`,
omega 53/53, max abs/rel error `0.0`. Full evidence:
`D:\TEMP\chem-native\REPORT.md`.

Honest failures (not hidden, not claimed as PASS):

- Tines ctest 13/14 (`Sacado.ToySacado` upstream gtest harness defect).
- TChem ctest 2/4 (numeric reference mismatches, `4.35e-4` / `8.57e-5` /
  `3.72e-4` vs ~1e-16 reference thresholds).
- CUDA attempt: `FINAL_CUDA_EXIT=1` — nvcc 11.8.89 cannot parse Debian 12
  libstdc++ 12 headers. **No native-GPU chemistry PASS is claimed.**

---

## 6. Final classification

| Area | Classification | Evidence |
|---|---|---|
| Cantera | **INTEGRATED (oracle + mechanism source)** | Cantera 3.2.0 oracle, digest pinned, independent evaluator agrees |
| TChem / Tines | **INTEGRATED natively (CPU)** | build/install PASS, GRI 53/53 omega, ignition/thermal PASS; see §5 honest ctest failures |
| Browser route (single SDK/scene/scheduler) | **PASS** | chemistry added inside existing M30 fluid lab; no separate app |
| Native GPU chemistry | **NOT ACHIEVED (BLOCKER — EXTENDED)** | CUDA attempt FAIL; no native-GPU PASS claimed |
| Browser WASM chemistry | **WASM-host compatibility path only (`DETAILED_CPU`)** | `DETAILED_CPU` max relT `4.62e-4`; no distinct WASM-GPU chemistry route |
| Browser WebGPU chemistry | **FUNCTIONAL PASS** | real `intel/gen-12lp`, 10/10, `PHYSX_M30_GPU_CHEMISTRY_PASS`, exit 0 |
| Mechanism support | **GRI-Mech 3.0, 53 species / 325 reactions, 0 unsupported** | generator + checker digest |
| Validation | **PASS (independent oracle, tolerances not weakened)** | §2–§4 |
| Fluid integration | **PASS (authoritative state binding, generation guard, sparse coupling)** | `getChemistryBuffers()` + `assertCurrent()`; 3/512 cells coupled |
| Sparse residency | **PASS** | 185116 bytes resident; only cells 3,17,42 active of 512 |
| Determinism / replay | **PASS (exact)** | checkpoint/restore reproduced identical state, replay delta `0` |
| Clean-checkout gate | **PASSED** | detached checkout at committing HEAD `5220ca6`, real `intel/gen-12lp`, terminal `PHYSX_M30_GPU_CHEMISTRY_PASS`, exit 0, 10/10 in 269.6s (`D:\TEMP\chem-clean-5220ca60c314-gate.log`, `EXITCODE=0`) |
| Prior regressions (M0–M30 CORE closure) | **PRESERVED** | every gate re-run serially at HEAD `5220ca6`, no weakened assertions; gate isolation initially hit a transient single-GPU driver contention, then a clean re-run passed 43/43 with `PHYSX_GATE_ISOLATION_PASS`, exit 0 (§7); M31 NOT STARTED |
| Commit hashes | **`5220ca60c314d6a664b2ead260fd5fa379728581`** | one explicit-path commit, 19 files; nothing staged, nothing pushed |

### Open items (unchanged, EXTENDED, not silently reclassified)

- Native GPU chemistry (CUDA) — blocked by nvcc 11.8 / libstdc++ 12 toolchain
  mismatch. Requires g++ ≤ 11 or newer CUDA toolkit.
- Distinct browser WASM chemistry route — `DETAILED_CPU` is documented only as
  a WASM-host compatibility path, not a separate WASM-GPU solver.

Resolved since the earlier classification (recorded, not silently reclassified):

- Clean detached-checkout functional gate — executed from a detached checkout
  at the committing HEAD `5220ca6`; emitted `PHYSX_M30_GPU_CHEMISTRY_PASS`, 10/10,
  exit 0 (`D:\TEMP\chem-clean-5220ca60c314-gate.log`). No longer open.

---

## 7. Clean-checkout and serial regression evidence (2026-11-28)

All runs below were executed at committed-source HEAD
`5220ca60c314d6a664b2ead260fd5fa379728581` on real hardware-backed WebGPU
(`intel/gen-12lp`), serially, with terminal markers and exit 0. No assertion
was relaxed and no PASS is claimed without a real run, marker and exit 0.

| Gate | Result | Evidence |
|---|---|---|
| Clean detached-checkout chemistry gate | `PHYSX_M30_GPU_CHEMISTRY_PASS`, 10/10, exit 0, 269.6s | `D:\TEMP\chem-clean-5220ca60c314-gate.log` |
| M0 native baseline | `M0 native PASS`, exit 0 | `D:\TEMP\regress-5220ca6-m0.log` |
| M30 Navier–Stokes fluids | `M30_NAVIER_STOKES_FLUIDS_PASS`, 49/49, exit 0 | `D:\TEMP\regress-5220ca6-m30.log` |
| M30 bounded MacCormack fluid numerics | `M30_FLUID_NUMERICS_PASS`, exit 0 | `D:\TEMP\regress-5220ca6-fluidnum.log` |
| Fluid extensions / M28 kernels | `VERIFY_FLUID_EXTENSIONS_PASS` (23 checks), `M28_USER_WGSL_PHYSICS_PASS` 37/37, exit 0 | `D:\TEMP\regress-5220ca6-fluidext.log` |
| M29 distributed world | `M29_DISTRIBUTED_WORLD_PASS`, 7/7, exit 0 | `D:\TEMP\regress-5220ca6-distributed.log` |
| Full mixed-world determinism | `MIXED_WORLD_DETERMINISM_PASS`, 9/9, exit 0 | `D:\TEMP\regress-5220ca6-mixed.log` |
| Gate isolation (phases a–e) | `PHYSX_GATE_ISOLATION_PASS`, 43/43, exit 0 | `D:\TEMP\regress-5220ca6-gateiso-retry1.log` |

Gate-isolation honesty note: the first run at this HEAD
(`D:\TEMP\regress-5220ca6-gateiso.log`) recorded a single phase-(c) failure —
`FAILED CHECK: (c) M29 passed code=1 marker=false`, caused by a transient
single-GPU driver error (`DXGI_ERROR_DRIVER_INTERNAL_ERROR 0x887A0020`) while
M28 and M29 held concurrent WebGPU devices on the integrated adapter. Ports
and profiles were disjoint (no resource overlap), and the phase-(e) re-run
passed. The chemistry commit touched only M30 fluid-lab files and docs; no
M28/M29 source changed. A bounded clean re-run (no assertion change, no
injection) passed 43/43 with `PHYSX_GATE_ISOLATION_PASS` and exit 0. The
earlier exit-1 log is preserved, not relabelled.

M31 remains **NOT STARTED**. No push without authorization.
