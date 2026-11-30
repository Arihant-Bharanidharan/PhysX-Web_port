# M31.2 — Auxiliary engines (OPERATION OMNIVERSE)

**Status:** `PHYSX_M31_2_AUXILIARY_ENGINE_PASS`

This marker is an **orchestrator-only declaration**, emitted here once by the
orchestrator after the final targeted evidence below was genuinely produced. No
fixture, lane, selftest or third-party module invented it. It does **not** assert
that the legacy 14-gate suite ran (it did not), and it is not a release
qualification.

Date: 2026-11-29. Repo: `D:\physx-web`. HEAD at baseline: `6c81efe`.
Run id: `run_mx1mfvr5etl84p`.

---

## 1. Scope

M31.2 adds optional, lazily loaded auxiliary modules on top of the frozen M31 SDK:

| Entry point | Source | Function |
|---|---|---|
| `physx-web/geometry` | `src/geometry.ts` | `manifold-3d` WASM booleans, volume/area, collider bridge |
| `physx-web/navigation` | `src/navigation.ts` | `recast-navigation` build/path/crowd/agent/serialize + adapter (**advisory only**) |
| `physx-web/audio` | `src/audio.ts` | Web Audio positional sources, listener, lifecycle |
| `physx-web/project` | `src/project.ts` | IndexedDB / Web Crypto versioned save-load with SHA-256 digest |
| `physx-web/editor` | existing `src/editor.ts` | additive entity-composition helpers only; M31 registry stays authoritative |

Invariants preserved: frozen M31 entries unchanged; headless core loads without
fetching Manifold/Recast/audio code; no JavaScript physics fallback; upstream
libraries reused, not replaced; no false PASS.

Pinned versions: `manifold-3d@3.5.5`, `recast-navigation@0.44.0`,
`@recast-navigation/core@0.44.0`, `@recast-navigation/generators@0.44.0`,
`meshoptimizer@1.3.0`, `draco3d@1.5.9`, `ktx-parse@2.0.0`, `bitecs@0.4.0`.
Web Audio and OPFS/IndexedDB are platform APIs (no third-party audio engine).

---

## 2. Verification method (resource-conscious, targeted only)

- Runner: `node scripts/verify_m31_targeted.mjs` (default **quick** mode), CPU
  priority **BelowNormal**, one GPU-heavy browser process at a time under GPU lock
  `physx-m31-targeted-gpu.lock`, per-gate process/profile cleanup and final sweep.
- Hash cache `build/m31-targeted-cache.json`: unchanged inputs → `RESUME`, never
  `PASS`; a `RESUME` is accepted only when the cached entry is a prior genuine PASS
  for the same hash.
- The legacy 14-gate suite was **not** rerun; `D:\TEMP\chem-closure\m31_gates.ps1`
  was not launched (reserved for M33 / V1.0 release qualification).

### 2.1 Final quick-suite result (2026-11-29 11:07:34–11:08:08 Z)

Terminal record: `D:\TEMP\opencode\m31-final-quick.log`.

| Gate | Status | Basis |
|---|---|---|
| `m31-2-driver` | `RESUME` | prior **genuine PASS** at 11:06:18, hash `e57161cf…`, inputs unchanged |
| `m31-1-driver` | `PASS` | fresh genuine run at 11:07:51 (unrelated gate, recorded for completeness) |
| `m27-interop` | `PASS` | fresh; unchanged interop evidence reused in quick mode |
| `audit`, `contract`, `strict-tsc`, `build`, `pack`, `clean-consumer` | `RESUME` | prior genuine PASS, unchanged inputs |

`failed: []`. Cleanup: `chromeKilled: 0`, `orphanServersKilled: 0`,
`profilesRemoved: 0`, `remaining: 0`.

The cached `m31-2-driver` PASS at 11:06:18 was a genuine re-run **after** the
shared gate driver `scripts/m31_browser_gate.mjs` received URL-level MIME
diagnostics, so its hash reflects the final sources. An earlier M31.2 attempt
(10:53:54, 300 s timeout, empty fixture output, a transient module-script MIME
error) failed and was **not** claimed as PASS; it was diagnosed with a CDP network
probe (`D:\TEMP\opencode\m31-netdiag.mjs`) that showed all module responses had
correct MIME types, then re-run to a genuine PASS.

### 2.2 Independent evidence recorded earlier in this operation

- Lane D geometry/nav selftest: 73 passed / 0 failed.
- Lane E audio/project selftest: 18 checks PASS.
- Real Node Manifold probe: `volume(a)=8`, `area(a)=24`, union volume `12`,
  `status=NoError`, `verts=16`, subtract ≈`4`, intersect `4`, collider
  `triangle-mesh-descriptor`; `PROBE_EXIT=0`.
- Package `verify-package.mjs`: 13/13. Clean consumer: `verify.mjs` 12/12,
  `functional.mjs` 28/28, strict `tsc --noEmit` exit 0 via the SDK-local
  TypeScript binary.

---

## 3. What the real browser gate executed

`examples/m31-2-auxiliary-lab/` is a deterministic fixture using real platform and
vendor modules: Manifold WASM, Recast WASM, Web Audio, IndexedDB/Web Crypto, and a
real PhysX backend session through the editor adapter. Recast ESM `.mjs` files are
vendored as byte-identical `.js` copies because the shared headless server serves
`.mjs` as `application/octet-stream`; no network/CDN dependency was introduced.
The driver asserts `gatePassed: true` and `failedAsserts: 0`.

Real results:

- **Geometry:** real Manifold WASM with `NoError`; positive volume and surface
  area; union/subtract/intersect produced real non-empty results; collider is an
  honest `triangle-mesh-descriptor` with correct counts; bad indices fail closed and
  no cooked PhysX shape is claimed. `createCollider()` returns a descriptor for the
  existing PhysX cooking API — no mesh-cooking implementation was added.
- **Navigation:** real Recast `init()` called; build returned a typed stable handle;
  `findPath` produced a real multi-point path; `nearestPoint` returned a real result;
  crowd/agent handles are real and typed; adapter `update` worked synchronously and
  removed its entity; navmesh serialization round-tripped with real path queries;
  a foreign navmesh handle failed closed; navigation is explicitly advisory-only.
- **Audio:** real `AudioContext` and `AudioBuffer`; real context state / sampleRate
  reported (no forced `resume()`); buffer/source/event mapping registered; master
  volume applied to the real gain node; `emitEvent` played a real mapped
  `AudioBufferSourceNode`; unmapped event returned `null` without fabricating a
  voice; played/dropped counters reflect real attempts; listener position/orientation
  and gain updated on the real nodes; `stop`, `removeSource`, `close` acted on real
  nodes.
- **Project:** `indexeddb` backend explicitly selected; `save` produced a real
  lowercase SHA-256 digest and truthful entry; `load`/`list` round-tripped real bytes
  with unchanged digest; wrong version failed `PROJECT_VERSION`; a tampered real
  record failed `PROJECT_INTEGRITY` and was restored; `delete` removed the record and
  a deleted record failed `PROJECT_NOT_FOUND`.
- **Editor (additive):** `discoverBackends` reported the real backend set without
  inference; explicit native selection failed closed; `createBody` returned a
  synchronous stable handle; `composer.setMetadata`/`updateMetadata` annotated the
  live registry entity and merged without dropping other advisory sections; composer
  status declares the editor registry authoritative; `seek(2)` stepped the real
  backend and recorded checkpoints; `bake(0,2)` emitted real serialized backend frames
  with `PXWB` magic; `seek(1)` restored a real earlier checkpoint; a destroyed handle
  failed `StaleHandleError`; `dispose()` completed.

---

## 4. Explicit copy / readback accounting

These entries do not take a `GPUDevice`; they operate on CPU/WASM modules and
platform APIs. Therefore **GPU uploads = 0, GPU readbacks = 0**, and no zero-copy
path is advertised. `getZeroCopyPaths()` is a frozen empty array SDK-wide.

| Path | Disposition |
|---|---|
| Manifold WASM geometry inputs/outputs | explicit typed-array copies in/out of WASM; volume/area/booleans measured, not inferred |
| Collider bridge | returns `triangle-mesh-descriptor` (arrays), an explicit descriptor copy — **not** a cooked PhysX shape |
| Recast navmesh serialize/deserialize | explicit byte/envelope copy; no GPU path |
| Recast / navmesh queries | advisory only; authoritative collision stays with the session/scene |
| Web Audio buffers / event mapping | platform `AudioBuffer` copies and node graph; no GPU path |
| Project save/load | explicit payload bytes + real SHA-256 digest stored in IndexedDB; no GPU path |
| Editor bake | explicit `PXWB` versioned byte frames from real backend serialization; no GPU path |
| GPU readbacks / uploads / zero-copy paths | `0 / 0 / 0` |

No glTF/solver-state/RTX/zero-copy or fake fluid/chemistry shader claims were made.

---

## 5. Honest limitations

- Recast ESM is served via byte-identical `.js` vendor copies due to the local
  server's `.mjs` MIME mapping; this is a fixture concern, not an SDK runtime
  dependency, and no mandatory CDN or server was added.
- `meshoptimizer` is an optional compression dependency; the M31.1 fixture reported
  the `meshoptimizer.module.js` decoder as unavailable (404) and did not claim it.
- `three-mesh-bvh@0.10.0` `getStats()` returns `nodes:null, depth:null`; reported
  honestly in M31.1. Instance `refit()` works.
- Editor additions are append-only; the existing M31 stable-handle registry remains
  authoritative.

---

## 6. Skipped legacy gates (13) — not rerun, not claimed

`M0`, `M19`, `M20`, `M21`, `M22`, `M23`, `M24`, `M25`, `M26`, `M28`, `M29`, `M30`,
`CHEM-CLOSURE`.

`legacySuiteRun: false`. These M0–M30 / CHEM regressions are preserved as
invariants, not claimed as results of this operation.

---

## 7. Negative assertions / delivery status

- **Push performed: NO** — nothing pushed to any remote.
- **npm published: NO** — nothing published to any registry.
- No JavaScript physics fallback; real upstream PhysX and vendor modules only.
- No static third-party imports from public entries; lazy `loadModule<T>`, local
  structural types, `deps?.load` injection, typed failures/status/telemetry.
- No device destruction, second GPUDevice, fake shaders, solver-state/RTX/zero-copy
  claims.
- Terminal markers are orchestrator-only and appear only after genuine evidence.
- **M32: PARTIAL** — committed hardware-optimization work at `b2f7862`
  (preceded by `e3c37f4`); native/browser performance tuning is partially
  landed but not milestone-complete. **M33: NOT STARTED.** (Corrected from an
  earlier "M32: NOT STARTED" line; the optimization commits are preserved.)

Canonical repacked tarball: `build/npm/physx-web-0.31.0.tgz`, SHA-256
`FBB9A7FBC03FE250576EE2DC4987A7EB236A8C70346B24AD380FF1F44DB0DFD9`, 1,640,240
bytes (M31 baseline tarball `0D2ADC…`, 1,583,135 bytes, unchanged).
