# OPERATION BLACKLIST — Final CORE vs EXTENDED Acceptance Report

**Status:** CORE-COMPLETE for the frozen M28–M30 corrective contract.
**Final verified committed-source HEAD:** `da61ace7e9494f11880083d4da379ffc16c200e8`
**Date:** 2026-11-27
**Nothing pushed.** All evidence below is documented-orchestrator evidence: real gate
runs were executed, produced a terminal marker and exit 0, and are recorded with their
log paths. The offline independent audit is a static check and never claims a browser
WebGPU PASS on its own (F13 honesty invariant).

## 1. Classification rule

- **CORE** — a requirement of the frozen M28–M30 corrective contract. CORE items must be
  evidence-backed by a real gate with a terminal marker and exit 0. All CORE items below
  are CLOSED.
- **EXTENDED** — work explicitly outside the frozen contract (future milestones M31/M32
  or dependency-blocked features). EXTENDED items are listed with their real status and
  are **not** counted toward closure. No EXTENDED item was silently reclassified as CORE,
  and no CORE item was dropped to reach a PASS.

## 2. CORE requirements — evidence table (all CLOSED)

| # | CORE requirement | Terminal marker / result | Exit | Evidence |
|---|---|---|---|---|
| C1 | M28 custom user WGSL (frozen contract) | `M28_USER_WGSL_PHYSICS_PASS` 37/37 | 0 | `D:/TEMP/final2-m28.log` (HEAD `19e3a36…`, real `intel/gen-12lp`) |
| C2 | M29 streaming / sparse worlds (frozen contract) | `M29_STREAMING_WORLDS_PASS` 50/50 (Edge x86) | 0 | `D:/TEMP/final4-m29-edge.log` (HEAD `19e3a36…`) |
| C3 | M30 Navier–Stokes fluids (frozen contract) | `M30_NAVIER_STOKES_FLUIDS_PASS` 49/49 (Chrome) | 0 | `D:/TEMP/final2b-m30.log` (HEAD `19e3a36…`) |
| C4 | Fluid numerics / bounded MacCormack | `M30_FLUID_NUMERICS_PASS` (adapter `intel/gen-12lp`, `adapterFallback=false`) | 0 | `D:/TEMP/support-fluidnum-da61ace.log`, `D:/TEMP/support-fluidnum-da61ace-exit.txt` (HEAD `da61ace`) |
| C5 | Fluid-extension ABI (23 checks) | `VERIFY_FLUID_EXTENSIONS_PASS` 23 checks (plain `node`) | 0 | recorded from HEAD `d024d70` |
| C6 | Distributed world determinism | `M29_DISTRIBUTED_WORLD_PASS` 7/7 | 0 | `D:/TEMP/support-distributed-da61ace.log`, `D:/TEMP/support-distributed-da61ace-exit.txt` (HEAD `da61ace`) |
| C7 | Mixed-world Tier A determinism (two independent worlds) | `MIXED_WORLD_DETERMINISM_PASS` 9/9 | 0 | `D:/TEMP/mxw-run1.log` (HEAD `434bbfe`, `PASS in 2052.6s`) **and** `D:/TEMP/support-mixed-da61ace.log` + `-exit.txt` (re-verified at final gate-isolation HEAD `da61ace`, exit 0, `PASS in 2609.3s`, all four checkpoints 60/240/600/1200 MATCH, device `intel/gen-12lp`) |
| C8 | Chemistry status honesty (status-only, no fake PASS) | `PHYSX_M30_CHEMISTRY_STATUS_PASS` | 0 | recorded from HEAD `d024d70` |
| C9 | **Controlled fluid WGSL writes** (user WGSL → private contribution buffer → validation → deterministic trusted application → production state → projection) | `FLUID_KERNEL_WGSL_PASS` | 0 | `D:/TEMP/fluidkernel-rerun3.log` (HEAD `434bbfe`, real adapter) — see §3 |
| C10 | **Gate isolation** (sequential / fresh / parallel / injected-failure / re-run, owned cleanup, unique profiles) | `PHYSX_GATE_ISOLATION_PASS` `checks=43 passed=43 failed=0` | 0 | `D:/TEMP/gate-iso-da61ace-rerun.log`, `D:/TEMP/gate-iso-da61ace-rerun-exit.txt` (single HEAD `da61ace`) — see §4 |
| C11 | Gate supervisor owned-process cleanup selftest | `GATE_SUPERVISOR_SELFTEST_PASS` 11/11 | 0 | `D:/TEMP/supervisor-selftest-final.log` |
| C12 | Gate retry wrapper (injected failure ⇒ FAIL + cleanup, then clean re-run) | smoke PASS (fail marker observed, `passed:false`, `forced:false`) | 0 | `D:/TEMP/gate-retry-smoke.log` |
| C13 | M0 native regression baseline (WSL2 canonical reference) | `./scripts/test-m0.sh` exit 0 | 0 | `D:/TEMP/m0-d024d70-exit.txt` |
| C14 | Independent offline blacklist audit | `PHYSX_INDEPENDENT_AUDIT_PASS` 74 PASS / 0 FAIL / 12 INFO | 0 | `D:/TEMP/independent-audit-final3.log` (HEAD `da61ace`) |

All real WebGPU gates ran on the real `intel/gen-12lp` adapter (24 features,
`maxStorageBufferBindingSize=2147483644`, `maxComputeWorkgroupStorageSize=32768`); no
software adapter is claimed. M29 headless uses Edge x86; M28/M30 use Chrome; explicit
`CHROME_PATH` wins.

## 3. C9 — controlled fluid WGSL writes (closing evidence)

`FLUID_KERNEL_WGSL_PASS`, exit 0 (`D:/TEMP/fluidkernel-rerun3.log`). Measured terminal
values:

- `FORCE deltaU=0.150000 applied=1`
- `PARTICLE_FORCE deltaU=0.075327 applied=1`
- `HEAT delta=0.349417 applied=1`, `SMOKE delta=0.419650 applied=1`, `FUEL delta=0.370000 applied=1`
- `BUOYANCY deltaV=0.003494`, `VISCOSITY deltaU=0.076537 applied=1`
- `ALIAS materialPropertyConflictRejected=true`
- `GENERATION staleDrops=1 gen0=1`
- `LIFECYCLE gen=1->2->3 appliedAfterReset=0`
- `NON_FINITE drops=1 applied=0` (non-finite contribution rejected, not applied)
- `DETERMINISTIC deltaU=0.000000 deltaScalar=0.000000`

The path is: user WGSL writes into a private contribution buffer; contributions are
validated (unsupported bindings, stale generations, unauthorized writes, invalid phases,
non-finite values and resource-limit violations rejected); a deterministic trusted
applier commits them to production fluid state; projection follows. The M28
registry/ABI is reused. **No JavaScript physics fallback** and no hidden CPU solver was
introduced. Real kernels are exercised and measurable (non-zero applied deltas above).

## 4. C10 — gate isolation (closing evidence)

`node scripts/verify_gate_isolation.mjs 300` from single committed HEAD `da61ace` exited
0 with `PHYSX_GATE_ISOLATION_PASS` (`checks=43 passed=43 failed=0`, 43 `[check] PASS` /
0 FAIL). Five phases plus a global uniqueness check all passed:

- (a) sequential M28 → M29 → M30
- (b) same sequence with fresh ports/profiles
- (c) parallel M28 + M29
- (d) intentional M29 failure with owned cleanup and an unrelated sentinel left alive
- (e) successful M29 re-run
- global: all 10 execution profiles unique

Isolation properties exercised: OS-assigned ports, unique temp profiles,
owned browser/server processes with PID-tree cleanup, explicit HTTP/CDP shutdown,
bounded wall-clock timeouts, WebGPU adapter identity check, and PowerShell/WSL-neutral
process handling (no shell builtins). One transient M29 headless no-marker stall
(`internalTimeout=true`, `markerFound=false`) was recovered once with a **fresh port and
profile** under a bounded retry; the pass invariant
`const passed = code === 0 && markerFound && !forced && !spawnError` was **unchanged** and
no assertion was relaxed. No unrelated browser or sentinel process was killed.

Superseded (not relabelled): `D:/TEMP/gate-iso-final.log` exit 1 and
`D:/TEMP/gate-iso-d024d70.log` 41/43 (both phases (c) and (e) M29 failing). These remain
historical evidence of earlier failures; the PASS above is the terminal result.

## 5. EXTENDED backlog (explicit, not counted toward closure)

| Item | Real status | Classification / why EXTENDED |
|---|---|---|
| Full distributed FEM assembly | Implemented scope only | OPEN BLOCKER — EXTENDED (future milestone) |
| `LOW_FREQUENCY` / `BACKGROUND` / `FULL_RESIDENT` policies | Inactive | OPEN BLOCKER — EXTENDED (not in frozen contract) |
| Region-spanning deformables | Unsupported | OPEN BLOCKER — EXTENDED |
| BFECC / conservative-flux advection | MacCormack shipped CORE; BFECC/flux implemented but not promoted | IMPROVED — EXTENDED (higher-order advection beyond contract) |
| Naga/Tint full WGSL parser | Structural bounded validator used (`m28ValidateBounded`) | DEPENDENCY BLOCKER — EXTENDED (no pinned parser in repo) |
| Packaged / native / GPU chemistry | Status-only reporter | DEPENDENCY BLOCKER — EXTENDED (no integrated build) |
| Native NVIDIA Flow comparison | Not compared | HARDWARE NOT TESTED — EXTENDED (M32 obligation) |
| Arbitrary WGSL termination guarantee | Capability-based, non-sandboxed | INTENTIONAL SAFEGUARD — not claimed |
| Cross-vendor bitwise identity | Single-adapter determinism proven | INTENTIONAL SAFEGUARD — not claimed |
| Chrome `powerPreference` console warning | Warning present | PLATFORM CONSTRAINT — not a gate failure |

## 6. Honesty / non-regression declarations

- **No PASS without a real run**, terminal marker and exit 0. Every CORE row in §2 has one.
- **Scope freeze:** no gate assertion was relaxed; the transient-recovery retry used fresh
  ports/profiles and left the PASS invariant intact.
- **No silent reclassification:** the two previously open CORE items (C9, C10) were closed
  with real evidence; every remaining limitation is explicitly EXTENDED above.
- **No JS physics fallback / hidden CPU solver / weakened assertion** was introduced.
- **F13 honesty:** the offline audit (`PHYSX_INDEPENDENT_AUDIT_PASS`) does not itself claim
  a browser/WebGPU PASS; all real gate results are the documented-orchestrator evidence
  recorded in this report.
- **Source control:** the three pre-existing `physx/` user modifications and all
  untracked artifacts in the worktree were left untouched; only explicit report/doc/audit
  paths were staged. **Nothing was pushed.**

## 2026-11-28 chemistry functional closure (supersedes the status-only classification above)

This report's earlier chemistry wording was status-only and is retained verbatim
for audit. Detailed chemistry is now functionally integrated and verified inside
the existing M30 fluid laboratory: Cantera 3.2.0 generated GRI-Mech 3.0 (53
species / 325 reactions, 0 unsupported) is the independent oracle and mechanism
source, TChem 2.2.1 / Tines are the native CPU path, and production WGSL lives in
`platform/web/m30_chemistry.js` bound to authoritative fluid state via
`getChemistryBuffers()`/`assertCurrent()`. The functional gate
`node scripts/verify_chemistry_backend.mjs examples/webgpu-m30-fluids 600`
exited 0 with terminal `PHYSX_M30_GPU_CHEMISTRY_PASS` on real `intel/gen-12lp`
WebGPU (10/10, pre-declared tolerances unchanged, `D:/TEMP/chem_gate_run8.log`).
No shader-derived oracle, separate chemistry app, second scientific library,
required native browser server, or JS physics fallback was introduced. Native GPU
chemistry and a distinct browser WASM route remain honest EXTENDED blockers.
Full evidence and final classification: `M30_CHEMISTRY_INTEGRATION_REPORT.md`.
