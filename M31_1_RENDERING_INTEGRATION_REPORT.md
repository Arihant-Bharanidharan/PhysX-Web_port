# M31.1 — Rendering integration (OPERATION OMNIVERSE)

**Status:** `PHYSX_M31_1_RENDERING_INTEGRATION_PASS`

This marker is an **orchestrator-only declaration**. It is emitted here, once, by
the orchestrator after the final targeted evidence below was genuinely produced.
No fixture, lane, selftest or third-party module invented it. The marker is not a
claim that the legacy 14-gate suite ran (it did not) and not a claim of a release
qualification.

Date: 2026-11-29. Repo: `D:\physx-web`. HEAD at baseline: `6c81efe`.
Run id: `run_mx1mfvr5etl84p`.

---

## 1. Scope

M31.1 adds optional, lazily loaded graphics integrations on top of the frozen M31
SDK. It covers:

| Entry point | Source | Function |
|---|---|---|
| `physx-web/rendering` | `src/rendering.ts` | Three.js `WebGPURenderer` on the existing shared device, dynamic body-transform sync, cameras |
| `physx-web/assets` | `src/assets.ts` | GLTF/GLB load, cache + refcount, deterministic GLB export |
| `physx-web/lighting` | `src/lighting.ts` | lights / PBR / HDR / TSL post presets |
| `physx-web/animation` | `src/animation.ts` | `AnimationMixer` clips, ownership, sampling/bake |
| `physx-web/pathtracing` | `src/pathtracing.ts` | `three-gpu-pathtracer` status + control surface (status only — see §6) |
| `physx-web/bvh` | `src/bvh.ts` | `three-mesh-bvh` **visual/query** BVH (distinct from M23) |

Invariants preserved (frozen contract `packages/physx-web/API-CONTRACT.md` and
`OMNIVERSE-OPTIONAL-CONTRACT.md`): public entries `.`, `./advanced`, `./editor`,
`./chemistry`, `./capabilities`, `./package.json` unchanged; headless core loads
without fetching/evaluating any third-party graphics module; exactly one GPUDevice;
exactly one authoritative physics state and entity registry; no JavaScript physics
fallback.

Pinned versions: `three@0.187.0`, `three-gpu-pathtracer@0.0.28`,
`three-mesh-bvh@0.10.0`, `xatlas-web@0.1.0`, `meshoptimizer@1.3.0`,
`draco3d@1.5.9`, `ktx-parse@2.0.0`, `bitecs@0.4.0`.

---

## 2. Verification method (resource-conscious, targeted only)

- Runner: `node scripts/verify_m31_targeted.mjs` (default **quick** mode).
- CPU priority: **BelowNormal** for the runner and inherited children.
- One GPU-heavy browser process at a time; GPU lock `physx-m31-targeted-gpu.lock`.
- Per-gate process/profile cleanup plus a final sweep; all counts zero.
- Hash cache `build/m31-targeted-cache.json`: a gate whose inputs are unchanged is
  reported `RESUME` and **never** reported as `PASS`. A `RESUME` is only accepted
  when the cached entry is a prior genuine PASS for the same hash.
- The legacy 14-gate suite was **not** rerun. `D:\TEMP\chem-closure\m31_gates.ps1`
  was not launched; it is reserved for M33 / V1.0 release qualification.

### 2.1 Final quick-suite result (2026-11-29 11:07:34–11:08:08 Z)

Terminal record: `D:\TEMP\opencode\m31-final-quick.log`.

| Gate | Status | Basis |
|---|---|---|
| `audit` | `RESUME` | prior genuine PASS, unchanged inputs |
| `contract` | `RESUME` | prior genuine PASS (13/13), unchanged inputs |
| `strict-tsc` | `RESUME` | prior genuine PASS (exit 0), unchanged inputs |
| `build` | `RESUME` | prior genuine PASS (31 targets), unchanged inputs |
| `m27-interop` | `PASS` | fresh; real-browser self-test evidence reused for unchanged interop |
| `m31-1-driver` | `PASS` | **fresh genuine run**, 11:07:51, hash `aa96648b…` |
| `m31-2-driver` | `RESUME` | prior genuine PASS 11:06:18, unchanged inputs |
| `pack` | `RESUME` | prior genuine PASS, unchanged inputs |
| `clean-consumer` | `RESUME` | prior genuine PASS, unchanged inputs |

`failed: []`. `chromeKilled: 0`, `orphanServersKilled: 0`, `profilesRemoved: 0`,
`remaining: 0`.

Because the shared gate driver `scripts/m31_browser_gate.mjs` was updated with
URL-level MIME diagnostics after an earlier M31.1 run, the `m31-1-driver` cache
hash went stale and was **re-executed** in the final suite. The fresh result
(`gatePassed: true`, `failedAsserts: 0`) is evidence against the final sources.

### 2.2 Independent evidence also recorded earlier in this operation

- Lane A rendering selftest: 3 PASS.
- Lane B asset selftest: 12/12; BVH selftest: PASS.
- Real Node BVH probe (`dist/bvh.js`): 2 hits at distance 2; serialize/deserialize
  round-trip; telemetry `{"raycastCalls":2,"refitCalls":1,"serializeCalls":1,"deserializeCalls":1}`;
  exit 0.
- M27 browser-gate self-test PASS against the unchanged interop fixture: real
  adapter `intel/gen-12lp`, 26.3 s, `GATE_SELFTEST_EXIT=0`.
- Package `verify-package.mjs`: 13/13.
- Clean consumer: `verify.mjs` 12/12, `functional.mjs` 28/28, strict `tsc --noEmit`
  exit 0 using `D:\physx-web\packages\physx-web\node_modules\typescript\bin\tsc`
  (not a consumer-local `node_modules`).

---

## 3. What the real browser gate executed

`examples/m31-1-rendering-lab/` is a deterministic fixture using only public SDK
specifiers and real vendor modules. Its leading marker plus JSON were captured by
`scripts/m31_1_rendering_integration_driver.mjs`; the driver asserts
`gatePassed: true` and `failedAsserts: 0` on the gate result.

Real results (from the final fresh run):

- WebGPU device resolved; backend `webgpu`; ownership `m27:token=1`.
- A **second** device request was rejected (`SECOND_DEVICE_REJECTED`) and a
  **second** renderer request was rejected (`SECOND_RENDERER_REJECTED`) — no second
  device or renderer was created.
- Renderer reuses the exact shared `GPUDevice`; three import path is `three/webgpu`.
- No transform uploads before `syncBodyTransform`; one logical upload after it.
- Visual BVH built from a real mesh; hit and miss queries returned real results;
  serialize/deserialize round-tripped; telemetry counted the operations.
- Real `GLTFLoader` loaded a deterministic 484-byte GLB (36-byte BIN chunk);
  export produced 136 bytes; cache get/view confirmed.
- Studio lighting produced real light objects.
- Real `AnimationMixer` registered and played one clip; bake produced 11 samples.
- Renderer dispose counted exactly once.

---

## 4. Explicit copy / readback accounting

No GPU readback or GPU upload staging was proven, so none is advertised.
`getZeroCopyPaths()` returns a frozen empty array; zero-copy is **not** claimed.

| Path | Bytes / count | Disposition |
|---|---|---|
| `syncBodyTransform` → renderer | 1 logical upload, 64 bytes (16 float32) | explicit JS→renderer transform staging; counted in telemetry |
| GPU readbacks | 0 | none executed |
| GPU uploads (besides the one transform staging) | 0 | none executed |
| Zero-copy direct-GPU-buffer paths | 0 | `getZeroCopyPaths()` frozen empty |
| GLB input / BIN / export | 484 / 36 / 136 bytes | `jsCopy=true`; explicit JS byte copies only |
| Asset GPU readbacks / uploads | 0 / 0 | `ASSET_ACCOUNTING` line: `gpuReadbacks=0|gpuUploads=0|zeroCopyPaths=0` |

Render accounting line (verbatim from fixture):
`RENDER_ACCOUNTING|deviceShared=true|jsTransformUploads=1|transformBytes=64|zeroCopyPaths=0|gpuReadbacks=0|gpuUploads=0`.
Asset accounting line:
`ASSET_ACCOUNTING|inputBytes=484|binBytes=36|exportBytes=136|jsCopy=true|gpuReadbacks=0|gpuUploads=0|zeroCopyPaths=0`.

---

## 5. M27 shared-device interop (ownership / ordering / sync / lifetime)

- One owner: the existing M27 `render-interop` module via `src/loader.ts` →
  `VENDOR.renderInterop` / `initializeWebGPUDevice`. M31.1 renders on that device;
  it never calls `device.destroy()` and never creates a competing device.
- Explicit ownership token `m27:token=1`; second-device and second-renderer
  requests fail closed.
- Synchronization is explicit: body transforms are staged through
  `syncBodyTransform` and accounted; ordering is caller-controlled.
- Generation/lifetime: handles remain governed by the M31 stable-handle registry;
  dispose is counted and idempotent-checked, not implicit.
- Device loss: reported as typed failure/status; no silent fallback to a JS
  physics path and no fabricated PASS.
- Interop inputs were re-hashed on the final run; unchanged evidence was reused
  in quick mode and labeled as such, not re-claimed as a fresh execution.

---

## 6. Path tracing — EXPERIMENTAL / BLOCKED (no VERIFIED claim)

- `getPathTracingStatus()` reported `status: EXPERIMENTAL`, reported status line
  `BLOCKED`, and `createPathTracer()` returned `null` with an explicit
  non-VERIFIED status. This is an **import probe only** — it has no rendering or
  measurement path, so an import success is *presence*, never proof of capability.
- Optional deps honestly unavailable in this environment: `oidn-webgpu` and
  `@pmndrs/upscaler` (`Failed to resolve module specifier`).
- `three-gpu-pathtracer@0.0.28` WebGPU support/stability with `three@0.187.0` is
  **not qualified** here. A real-browser CDP gate that executes and measures a
  path-traced frame is required before any `VERIFIED` claim. No such gate ran.
- No fake fluid/chemistry shaders, no solver-state claim, no RTX claim, and no
  zero-copy claim were made for path tracing.

Recorded reasons include: "an import probe alone can never produce VERIFIED",
and "presence only, NOT proof of WebGPU path-tracing capability".

---

## 7. BVH and post-processing honesty

- `BVH_STATS|triangles=1|nodes=null|depth=null|generatedBy=three-mesh-bvh|advisoryOnly=true`.
  `three-mesh-bvh@0.10.0` `getStats()` returns `nodes:null, depth:null` here; the
  instance `refit()` works. These nulls are reported, not hidden.
- The visual BVH is advisory; physics/collision remain authoritative. `buildVisualBVH`
  is `async` (documented deviation from the illustrative contract signature).
- Post-processing: `POST_PROCESSING|renderer has no setPostProcessing hook; nothing was applied.`
  Reported `applied=false, verified=false` with an explicit reason — **not** a
  fabricated preset success. `configureLighting`, `applyPostProcessing` and
  `createAnimationController` are `async` (documented deviations).
- `meshopt` decoder is honestly `unavailable`: `three@0.187.0` does not ship
  `examples/jsm/libs/meshoptimizer.module.js` (the gate logged a 404 for it).

---

## 8. Skipped legacy gates (13) — not rerun, not claimed

`M0`, `M19`, `M20`, `M21`, `M22`, `M23`, `M24`, `M25`, `M26`, `M28`, `M29`, `M30`,
`CHEM-CLOSURE`.

The legacy 14-gate suite was not launched; `legacySuiteRun: false`. These gates
remain M0–M30 / CHEM regressions preserved as invariants, not as claimed results
of this operation.

---

## 9. Negative assertions / delivery status

- **Push performed: NO** — nothing was pushed to any remote.
- **npm published: NO** — nothing was published to any registry.
- No JavaScript physics fallback was added; only real upstream PhysX / vendor
  modules are used.
- No static third-party imports from public entries; optional entries use lazy
  `loadModule<T>` with local structural types and `deps?.load` injection.
- No device destruction, no second GPUDevice, no fake shaders, no glTF/solver-state/
  RTX/zero-copy claims.
- Terminal markers are orchestrator-only and appear only here after genuine evidence.
- **M32: PARTIAL** — committed hardware-optimization work at `b2f7862`
  (preceded by `e3c37f4`); native/browser performance tuning is partially
  landed but not milestone-complete. **M33: NOT STARTED.** (Corrected from an
  earlier "M32: NOT STARTED" line; the optimization commits are preserved.)

Canonical repacked tarball: `build/npm/physx-web-0.31.0.tgz`, SHA-256
`FBB9A7FBC03FE250576EE2DC4987A7EB236A8C70346B24AD380FF1F44DB0DFD9`, 1,640,240
bytes. (Historical canonical M31 tarball `0D2ADC…`, 1,583,135 bytes, remains the
M31 baseline; this repacked tarball is the M31.1/M31.2 build.)
