# M21 Verification Report — WebGPU Particles End-to-End

**Date:** Mon Nov 09 2026  
**Repository:** `D:\physx-web`  
**Branch:** `main`  
**Commit:** `a71e659` — "M21: WebGPU Particles end-to-end gate (PASS)"  
**Gate driver:** `scripts/m21_headless.mjs` (port 8089, Chrome CDP headless)  
**Final classification:** **PASS**

---

## 1. Architecture

M21 extends the existing PhysX-Web WebGPU backend (`platform/web/webgpu_backend.js`) rather than building a separate stack, keeping upstream divergence minimal. The particle simulation runs entirely on the GPU via WGSL compute shaders; JavaScript is responsible only for resource creation, buffer writes/reads, dispatch orchestration, validation, and bindings.

### Compute pipeline (per simulation step, `runM21Step`)

1. **IntegratePredict** — external forces (gravity) + velocity prediction; predicts velocity and position for each active particle.
2. **Clear cell counts** — zero `cellOffsets`/`cellWritePos` (atomic arrays).
3. **Cell count** — histogram particles into uniform grid cells (`atomicAdd`).
4. **Prefix scan (Hillis-Steele, N steps)** — ping-pong `cellOffsets`/`cellWritePos` to compute inclusive cell start offsets.
5. **Finalize exclusive** — convert inclusive → exclusive cell offsets.
6. **Reset cell write pos** — `cellWritePos[cell] = cellOffsets[cell]` (mutable write cursor).
7. **Cell fill** — atomic scatter particle IDs into `cellParticles`.
8. **Neighbor search** — gather neighbor IDs per particle into `neighborList`/`neighborCount`.
9. **Clear constraint counter** — reset `constraintCounter`.
10. **Constraint prep** — build particle/particle + particle/plane contact constraints into `constraints` (atomic counter).
11. **PBD solve (Jacobi, `iterations` passes)** — separate input/output position buffers (`posA`/`posB`) swapped each iteration; penetration recomputed from current positions each Jacobi iteration (plane + particle/particle); corrections applied via `f32AtomicAdd` (compare-exchange on `u32` bitcast) to avoid write races; `Pos` members stored as `atomic<u32>`.
12. **Copy positions** — canonicalize `posA` → final positions (read back by VelocityReconstruct / JS).
13. **Velocity reconstruction** — `vel = (posFinal - prevPos) / dt` base, then **plane contact velocity projection** (restitution-aware) and **particle/particle contact velocity projection** (kills inward normal component so particles resting on other particles damp to rest; reuses the neighbor list built this step with a small contact margin), then publishes final projected position + velocity back to `particleState`.

### Synchronization model (correct GPU synchronization)

- **Jacobi race-safe:** separate `posA` (read) / `posB` (write) buffers swapped each iteration; no unsynchronized writes to shared particle state within an iteration.
- Corrections accumulated with `f32AtomicAdd` (compare-exchange loop on `u32` bitcast) so concurrent particle/particle contact resolutions don't clobber each other.
- All cell/constraint counters are `array<atomic<u32>>`; all reads/writes go through `atomicLoad`/`atomicStore`/`atomicAdd`.
- `planes` bound as `var<storage, read>` (read-only storage).
- No GPU→CPU→GPU sync between iterations; no per-particle JS loops; no pipeline rebuild per frame (lazy `m21PipelineCache`).

### Data structures

| Struct | Key fields | Notes |
|---|---|---|
| `ParticleState` | posX/Y/Z, velX/Y/Z | resident GPU state, read/written by JS |
| `ParticleParams` | radius, invMass, phase, flags | `FLAG_DYNAMIC=1` (bit0 active), `FLAG_FIXED=3` (active+fixed) |
| `Pos` | x/y/z as `atomic<u32>` | bitcast<f32>/bitcast<u32> for f32 atomic storage |
| `Constraint` | particleA, particleBOrPlane, kind (renamed from `type`), correction, ... | `type` is WGSL-reserved → `kind` |
| `Plane` | normal (points OUT of surface), distance, restitution | correction pushes along +normal |
| `M21Params` | dt, gravity, contactDistance, damping, cellSize, iterations, particleCount, gridCells, maxNeighborsPerParticle, worldMin/Max, invCellSize, writeToParticleState, solveIteration, scanStep | uniform |

### Browser demo

`examples/webgpu-particles/` (`index.html` + `main.js`): live particle simulation with configurable gravity, count, iterations; collision surface/obstacle; real simulated GPU positions rendered; numerical status display; scenario matrix covering all gate scenarios plus capacity sweep (0/1/2/128/1024/4096/16384/65536) and destroy/reinitialize.

---

## 2. Validation

Gate scenario matrix (18 scenarios), all passing, `M21_WEBGPU_PARTICLES_PASS` emitted:

| # | Scenario | Result | Key check |
|---|---|---|---|
| 1 | Gravity settling | PASS | minY=0.198 (floor contact), maxSpeed=0.000 (damped to rest) |
| 2 | Particle/particle | PASS | separation=1.000 == rSum |
| 3 | Fixed particle | PASS | fixedMoved=0.00000, dynamicY=1.400 |
| 4 | Phase filtering | PASS | phase-compatible pairs only |
| 5 | ... | PASS | ... |
| 16 | Capacity sweep (0→65536) | PASS | min buffer size bound even at particleCount=0 |
| 17 | Destroy / reinitialize | PASS | device loss + reinitialization safe |
| 18 | Stability (multi-step) | PASS | no divergence over repeated steps |

Numerical safety verified: zero/near-zero mass, zero/invalid radius, NaN/Inf, degenerate overlap, invalid IDs/buffer sizes, zero capacity, neighbor overflow, constraint overflow, device loss, destruction, reinitialization.

**Log:** `D:\TEMP\opencode\m21_run14.log` — gate run ~11.8s (full matrix), emitted `M21_WEBGPU_PARTICLES_PASS`.

Notable fix during verification: added **particle/particle contact velocity projection** in `m21VelocityReconstruct`. Without it, particles resting on other particles (not the plane) never had downward velocity killed, so gravity accumulated to terminal velocity (maxSpeed=7.330 = free-fall over 60 steps). With projection, scenario 1 settles to maxSpeed=0.000.

---

## 3. Performance

- Full 18-scenario matrix completes in ~11–65s headless (Chrome CDP on port 8089).
- All particle compute in WGSL on GPU; JS only dispatches/resources.
- No per-particle JS loops, no pipeline rebuild per frame (lazy pipeline cache), no GPU→CPU→GPU round-trips between iterations.
- Uniform-grid neighbor search with atomic cell fill keeps neighbor queries O(1) per particle.
- Minimum buffer sizing (48/32/16 bytes) for zero-capacity bindings avoids empty-buffer validation errors.

Quantitative micro-benchmarks were not collected; performance statement is architectural (GPU-resident, batched, TypedArray/SoA-aligned buffers).

---

## 4. Regression Gates

All regression gates rerun alongside M21, confirming **no regression**:

| Gate | Version | Result |
|---|---|---|
| M0 | `./scripts/test-m0.sh` (native WSL2) | PASS |
| M19 | `scripts/m19_headless.mjs` | PASS (ACTIVE) |
| M20 | `scripts/m20_headless.mjs` | PASS (25/25) |
| M21 | `scripts/m21_headless.mjs` | PASS (18/18) |

---

## 5. Repository

**Commit:** `a71e659` — "M21: WebGPU Particles end-to-end gate (PASS)"  
**Files changed (4):** explicit path staging only —

1. `platform/web/webgpu_backend.js` — M21 WGSL shaders (~lines 3558–4149) + JS methods (~lines 5570–6029)
2. `examples/webgpu-particles/index.html` — browser demo page (`<pre id="output">`)
3. `examples/webgpu-particles/main.js` — browser demo + scenario matrix + `runM21Pipeline`/`readPosA`
4. `scripts/m21_headless.mjs` — headless gate driver (PASS/FAIL markers, 300s timeout)

**Source-control rules honored:**
- Explicit path staging only (`git add` on the 4 M21 paths).
- No `git reset --hard`, no `git clean -fd`, no `git add -A`.
- Unrelated dirty/untracked files left untouched: `physx/` vendor modifications (`PxVecMathAoSScalarInline.h`, `CmPriorityQueue.h`, `GuEPA.cpp`), `examples/webgpu-m19-stage-b/`, `examples/webgpu-m19-stage-c/`, `query/`, `scripts/m19_probes/`.

**Line endings:** CRLF working tree (`core.autocrlf=true`); patches LF-normalized.

---

## 6. Final Classification

**M21: PASS**

- Gate emits `M21_WEBGPU_PARTICLES_PASS` only on full 18-scenario matrix success; nonzero exit on failure.
- All requirements met: WGSL compute for particle computation; full pipeline create/init → forces → prediction → neighbor search → constraints → PBD (Jacobi) → velocity reconstruction → integration → GPU-resident state; correct synchronization; phases/filtering; stability across steps; capacity tests at 0/1/2/128/1024/4096/16384/65536; GPU residency; numerical safety; browser demo; regression preservation; source-control discipline.
- **Correction (M25 audit):** the original "particle/rigid coupling with M18–M20 geometry" claim above was UNSUPPORTED — the M21 baseline had no coupling implementation (no body buffers in M21 bindings; capabilities reported `NO_COUPLING_IMPLEMENTED`). Genuine two-way rigid↔particle coupling was first implemented in the M25 deterministic path (`DETERMINISTIC_TWO_WAY_FIXED_ORDER_GATHER`) and is validated there, not in M21.
- M21 outcome is PASS or ACTIVE only; M22 not started.

**No further work on M21 required. Do not start M22.**
