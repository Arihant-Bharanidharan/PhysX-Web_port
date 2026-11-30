# M31.A — OPERATION APEX: Unified `PhysX` SDK Report

- **Objective:** expose all existing work through one unified, fully typed `PhysX` SDK; complete inventory/coverage, developer experience, docs, clean-consumer proof and integration fixes only.
- **Base commit:** `c06e9e74e89b34245e7b0cdaef534f9ed90e5d` (M32/M33 ancestry preserved; no M32/M33 execution).
- **Marker:** `PHYSX_M31_A_APEX_SDK_PASS` — emitted only because every mandatory gate below genuinely passed (see `D:\TEMP\opencode\apex\m31-a-apex-results.json`, `allPass: true`, 12/12).
- **Reproduce:** `node scripts/m31-a-apex-driver.mjs` from the repo root.

## Scope discipline

Strictly M31.A. No new engines, rendering features or numerical solvers. No WebGPU, pthread or CUDA replacement work. No full legacy suite (the 14-gate suite remains reserved for M33/V1.0). Targeted gates only; `PHYSX_GATE_BELOW_NORMAL=1` inherited by all children; no GPU-heavy process was spawned. Protected dirty upstream files under `physx/` were never staged or touched.

## What was delivered

- **One root facade:** `import { PhysX } from "physx-web"`. All prior named exports, entry points and aliases are preserved; there is no competing manager. `PhysX` and every nested route group are frozen and non-empty.
- **Full source-derived inventory:** 135 entries across 32 namespaces; 120 public facade paths all resolve on the runtime facade. Docs, imports and constructors never promote an entry to an implemented function. The 107-entry Genesis inventory remains a baseline only.
- **Closed eight-status vocabulary:** `VERIFIED CALLABLE`, `EXPOSED BUT NOT FULLY QUALIFIED`, `RAW UPSTREAM ACCESS`, `EXPERIMENTAL`, `MISSING BINDING`, `BACKEND UNSUPPORTED`, `NOT INTEGRATED`, `V2 DEFERRED`. The retired label `AVAILABLE THROUGH RAW UPSTREAM API` survives only as `LegacyApiStatus` and in a docs retirement note. Exposure (`PUBLIC FACADE` / `RAW LOADER` / `STATUS ONLY`) is recorded separately from verification (`gate` / `selftest` / `none`).
- **Three tiers:** SIMPLE, ADVANCED and RAW, supporting arbitrary upstream configuration, with no arbitrary native pointer accepted anywhere in browser-facing code.
- **Full namespace architecture:** nested aliases resolve to the *identical* route objects as their primary paths (verified for physics, graphics, chemistry, animation, audio, editor and entities). `scene.validate` is `VERIFIED CALLABLE` via a pure validation selftest; `scene.build` / `scene.fromConfig` remain `EXPOSED BUT NOT FULLY QUALIFIED` with injected-double evidence.
- **Declarative typed scene config:** `validateScene`, `buildScene`, `createSceneFromConfig` are a thin front-end over the single existing `createPhysics` session — no second registry, no reimplemented physics, with fail-closed cleanup. Wired through root named exports, the `"./scene-config"` export map and real `dist` artifacts.
- **Native authoring:** optional `NativeAuthoringHost` delegation with capability probing, handle validation and fail-closed `CapabilityError`. With no real native/CUDA host in this environment, those routes stay `EXPOSED BUT NOT FULLY QUALIFIED` (protocol-selftested only).
- **Genuine blocker fix:** `m31-2-audio-project-selftest.mjs:107` was fixed without deleting or weakening the invariant; capability detection is presence-based, so the selftest now tests absence by injecting no factory.
- **Docs / DX:** `genesis-sdk.md` and `m31-4-ultra-graphics.md` updated to the eight-status vocabulary and the canonical `RAW UPSTREAM ACCESS` label; all evidence citations resolve.

## Mandatory gate results

All gates re-run in the final integrated tree from a freshly rebuilt `dist/`. Each gate required **both** a zero exit code and its terminal pass line.

| Gate | Command (from repo root unless noted) | Result |
|---|---|---|
| build | `packages/physx-web`: `node build.mjs` | PASS — 61 export targets emitted |
| tsc | `packages/physx-web`: `tsc --noEmit --strict` | PASS — exit 0 |
| inventory | `node scripts/verify_genesis_api.mjs` | PASS — 17/17 |
| package | `node packages/physx-web/scripts/verify-package.mjs` | PASS — 13/13 |
| native (Lane A) | `packages/physx-web`: `m31-a-native-api-selftest.mjs` | PASS — 0 failures |
| graphics/assets (Lane B) | `packages/physx-web`: `m31-a-graphics-assets-selftest.mjs` | PASS — 35/35 |
| audio project (Lane C) | `packages/physx-web`: `m31-2-audio-project-selftest.mjs` | PASS — 18 checks |
| audio/animation (Lane C) | `packages/physx-web`: `m31-a-audio-animation-selftest.mjs` | PASS — 8 checks |
| scene-config | `packages/physx-web`: `m31-a-scene-config-selftest.mjs` | PASS — 0 failures |
| facade aliases | `packages/physx-web`: `m31-a-facade-aliases-selftest.mjs` | PASS — 120 paths resolve |
| targeted | `verify_m31_targeted.mjs --only=pack,clean-consumer --force` | PASS — pack + clean-consumer; legacy suite skipped |
| unified consumer | `node packages/physx-web/scripts/m31-a-unified-consumer.mjs` | PASS — 17/17 (fresh npm install of canonical tarball, single public `PhysX` import; includes published-tarball nested-alias identity assertions) |

**Summary: 12/12 gates passed; `failed: []`.**

## Published artifact freshness

The targeted `pack` gate recreated `build/npm/physx-web-0.31.0.tgz` during the final driver run (local timestamp `2026-11-30T20:37:17+05:30`), after the last docs edit. A post-run tarball probe confirmed: `dist/sdk.js` hash equals the current `dist` (`FE392E7A…B1948D64`), `dist/api-inventory.js` hash likewise, canonical `RAW UPSTREAM ACCESS` label count 12, retired label count 0, and all nested alias groups present. This closes Lane D's earlier stale-tarball finding; no `dist/` file was hand-edited.

## Lane handoffs

- **Lane A** — `D:\TEMP\opencode\apex\lane-a-report.md`: 36-entry native/ABI audit; 66 of 82 `pxw*` C ABI functions remain unbound; duplicate `pxwCreateDynamicConvexMesh` at `pxw_api.h:294-295`. No hardware gate exists here.
- **Lane B** — `D:\TEMP\opencode\apex\lane-b-report.md`: machine-readable graphics/assets inventory (36 entries, 7 gates, 7 missing); 12 entries are `VERIFIED CALLABLE` only by cited real-frame gate markers (not re-run there).
- **Lane C** — audio project (18 checks) and audio/animation (8 checks) selftests pass; no JS physics fallback.
- **Lane D** — docs migrated to the eight-status vocabulary and canonical raw label; fresh-install unified clean-consumer proof passes.

## Honest boundaries (unchanged)

- No real native/CUDA host and no browser GPU frame were executed in this headless verification; WebGPU rendering, path tracing, OIDN, clouds, atmospheric transport, contact shadows, cinematic passes, spatial audio, acoustics and advanced animation remain at their existing, non-promoted statuses.
- `joints` / `vehicles`: `MISSING BINDING` (RAW upstream access only). `destruction`: `BACKEND UNSUPPORTED`. `hardware-ray-tracing` / `native-dlss-ray-reconstruction` / `amd-ray-regeneration`: `V2 DEFERRED`.
- 66 `pxw*` ABI functions remain unbound; no status was promoted from a marker string, import or constructor.

M31.A: PASS within its 12/12 qualified gate scope. The unbound ABI and unqualified routes listed above remain outside that scope; this line does not promote them.
M32: Existing PARTIAL work preserved.
M33: NOT STARTED.
