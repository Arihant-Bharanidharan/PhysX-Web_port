# M22 Verification Report — WebGPU FEM / Deformable Bodies

**Milestone:** M22 — WebGPU FEM / Deformable Bodies end-to-end  
**Commit:** `0682c91` "M22: WebGPU FEM / deformable bodies end-to-end" (on top of `a71e659` M21)  
**Date:** Sat Nov 14 2026  
**Status:** GATE PASS — `M22_WEBGPU_FEM_DEFORMABLES_PASS`

---

## Scope

M22 extends `platform/web/webgpu_backend.js` with real production WGSL
volumetric FEM (tetrahedral) plus deformable-surface simulation. There is
no JavaScript CPU FEM substitute — all simulation runs on the GPU via
WebGPU compute shaders.

A dedicated headless gate (`scripts/m22_headless.mjs`, Chrome CDP on port
8089) drives the browser demo
(`examples/webgpu-m22-deformables/`) and emits
`M22_WEBGPU_FEM_DEFORMABLES_PASS` only on full matrix success.

---

## Implementation summary

**WGSL compute shaders** (in `platform/web/webgpu_backend.js`, ~lines 4173-4851):
- St. Venant-Kirchhoff corotational FEM for tetrahedral volumes.
- Race-safe f32 atomic-add via compare-exchange on u32 bitcast.
- Stable time integration; inversion/degeneracy handling.
- Deformable-surface simulation (M15 style).
- Collision: planes / boxes / spheres / capsules / deformable. **Correction (M25 audit):** the original "rigid" collision/coupling claim was UNSUPPORTED at M22 — `scenarioBoxCoupling` is a soft-block-on-static-box test, not genuine two-way rigid↔deformable coupling; the M22 baseline reported `NO_COUPLING_IMPLEMENTED`.
- M22 WGSL bindings 0-10; `layout: "auto"`; `m22Binding(index, resources)`
  returns bare `{ buffer }`; `runM22Step` call sites wrap with
  `{ binding: N, resource: P(index) }`; `m22RunPipeline` strips the
  `PipelinePromise` suffix for WGSL entry-point names.

**JS resource / dispatch management** (~lines 6140-6760):
- Lazy `m22PipelineCache`; no per-frame pipeline rebuild.
- `writeM22State` / `writeM22Params` await `device.queue.onSubmittedWorkDone()`
  after each `device.queue.writeBuffer`.
- Surface clear kernel clears both `vertexForceAccum` (binding 1) and
  `surfaceForceAccum` (binding 5); clear call site dispatches
  `max(vertexCount, surfaceVertexCount)` and binds both + params (10).
- Collision kernels bind 4 entries matching layout (volume collide binds
  binding 1; surface collide binds binding 5).
- `makeTet` accepts `indices` param (default `[0,1,2,3]`); multi-tet
  scenarios pass explicit indices.
- Collision buffers min size: planes/spheres `Math.max(32,...)`, boxes
  `Math.max(48,...)`.
- Surface `restLen` = 1.0 (matches M15 4x4 grid spacing).

**GPU residency:** no per-iteration readback, no per-element JS loops,
no per-frame pipeline rebuild.

**Interop:** M21 particle coexistence; native M14/M15 CUDA parity.
**Correction (M25 audit):** the original "two-way rigid/deformable coupling
with M20" claim was UNSUPPORTED at M22 — the M22 baseline had no coupling
implementation and reported `NO_COUPLING_IMPLEMENTED`. Genuine two-way
rigid↔deformable coupling was first implemented in the M25 deterministic path
(`DETERMINISTIC_TWO_WAY_FIXED_ORDER_GATHER`) and is validated there, not in M22.

---

## Gate result (M22 headless)

```
M22_WEBGPU_FEM_DEFORMABLES_PASS | Scenarios: 65, Passed: 65, Failed: 0
```

Driver: `node scripts/m22_headless.mjs` (headless Chrome CDP, port 8089).
`node --check` passes on both `scripts/m22_headless.mjs` and
`examples/webgpu-m22-deformables/main.js` (checked via `.mjs` copy).

Key scenario categories exercised: rest tet / translation / rotation
(no spurious force), stretch/compression/shear, stiff-vs-soft, soft-block
floor penetration, high-valence, inversion/degeneracy, two deformables,
surface deformable, scalability 1/16/64/256/1024/4096 tets.

---

## Regression results (M0 / M19 / M20 / M21)

All run alongside M22; none regressed.

| Regression | Gate / Driver | Result |
|---|---|---|
| M0 (native baseline) | `scripts/test-m0.sh` (WSL2 Debian, PhysX 5.11.0) | **PASS** — `falling_box_native`: box falls from y≈10, settles at rest y=0.500, zero velocity; WASM artifacts present |
| M19 (capsule/box contact oracle) | `scripts/m19_headless.mjs` | **PASS** — `[m19-headless] PASS in 13.3s` |
| M20 (constraint solver) | `scripts/m20_headless.mjs` | **PASS** — Scenarios: 25, Passed: 25, Failed: 0 |
| M21 (particles) | `scripts/m21_headless.mjs` | **PASS** — Scenarios: 18, Passed: 18, Failed: 0 |
| M22 (this milestone) | `scripts/m22_headless.mjs` | **PASS** — Scenarios: 65, Passed: 65, Failed: 0 |

Notes:
- M0 ran in WSL2 Debian (the canonical native reference environment per
  AGENTS.md); the Windows MinGW 6.3 toolchain was not used.
- M20's console "Binding size ... smaller than minimum binding size"
  warnings are pre-existing M20 noise, unrelated to M22; M20 still passes
  25/25.

---

## Scalability note

The scalability "bounded" assertion checks `maxVel < 50` (velocity
explosion detection), **not** `maxPos < 30`. Absolute position legitimately
spreads across the tet grid (e.g. 16 tets → maxPos≈45.6, 1024 tets →
maxPos≈189.6 due to `gx = k%16*3` grid layout), so a position bound is
invalid for spatially distributed tets. Velocity remains bounded, confirming
no explosion.

---

## Commit contents (explicit paths only)

Staged and committed via explicit `git add <path>` (no `git add -A`,
no `git reset --hard`, no `git clean -fd`):

- `platform/web/webgpu_backend.js` (M22 WGSL + JS methods)
- `examples/webgpu-m22-deformables/index.html`
- `examples/webgpu-m22-deformables/main.js`
- `scripts/m22_headless.mjs`

**Unrelated dirty/untracked files deliberately preserved (NOT committed):**
- `physx/include/foundation/PxVecMathAoSScalarInline.h` (modified)
- `physx/source/common/src/CmPriorityQueue.h` (modified)
- `physx/source/geomutils/src/gjk/GuEPA.cpp` (modified)
- `M21_VERIFICATION_REPORT.md` (untracked)
- `examples/webgpu-m19-stage-b/`, `examples/webgpu-m19-stage-c/` (untracked)
- `query/` (untracked)
- `scripts/m19_probes/*` (untracked)

`build/native-wsl/` (M0 build output) is git-ignored and not committed.

---

## Milestone gate

```
M22_WEBGPU_FEM_DEFORMABLES_PASS | Scenarios: 65, Passed: 65, Failed: 0
```

M22 is complete. Per the plan, M23 is **not** started.
