# M31 — Unified `physx-web` SDK: local completion report

**Status:** `PHYSX_M31_UNIFIED_SDK_PASS` — all mandatory gates passed; all local
verification executed and recorded below. No push, no npm publish, no M32/M33.

Package: `physx-web@0.31.0` (ESM only, `"type": "module"`).
Canonical artifact: `build/npm/physx-web-0.31.0.tgz`
SHA-256 `7736C1E3B0337B5762BB3757CBB030AEE199ADF2C4BE7772672ACB58D320D30C`,
1,582,637 bytes.

---

## 1. What was delivered

One installable ESM SDK at `packages/physx-web/`, with these public entries:

| Specifier | Contents |
|---|---|
| `physx-web` | SIMPLE API — beginner-friendly scene creation, discovery, checkpoint/serialize |
| `physx-web/advanced` | every verified advanced capability (bulk ops, GPU sessions, recorder, query) |
| `physx-web/editor` | stable handles + generation checks, transactions, undo/redo, versioned serialization, timeline seek/replay/bake |
| `physx-web/chemistry` | chemistry facade (capability assertions, reactors, thermo where verified) |
| `physx-web/capabilities` | capability inventory + chemistry mask constants + backend discovery |

Supporting deliverables:

- `examples/m31-browser-lab/` — browser lab that uses **only public SDK** specifiers.
- `examples/m31-external-renderer/` — external-renderer interop example (M27 zero-copy).
- `examples/webgpu-m19-stage-b/`, `examples/webgpu-m19-stage-c/` — staged M19 browser probes.
- `query` — single-file query corpus fixture.
- `scripts/m19_probes/` — three read-only M19 probe drivers.

Source layout: 15 strict TypeScript modules, 16 documentation files, and a
38-file verbatim vendor tree (`src/vendor/`) covering `platform/web/*.js`,
`scripts/chem_advanced_bridge.mjs`, `tools/chemistry/chem_advanced.py`, and the
WASM glue + binary. `allowJs: false` means vendor JavaScript is copied byte-for-byte,
never reinterpreted by tsc. Hand-authored `.d.ts` shims give complete declarations.

---

## 2. Mandatory gate results (serial, no concurrent GPU-heavy work)

Orchestrator: `D:\TEMP\chem-closure\m31_gates.ps1`
Logs: `D:\TEMP\chem-closure\m31-gates\`
Recorded summary: `D:\TEMP\chem-closure\m31-gates\summary.csv`

All gates run **one at a time**; pass/fail decided solely by the terminal marker
plus exit code. Every gate produced exit `0` and its marker.

| Gate | Window (local) | Exit | Marker | Result |
|---|---|---:|---|---|
| M0 | 13:04:40–13:05:20 | 0 | `M0 native PASS` | PASS |
| M19 | 13:05:20–13:05:55 | 0 | `M19_WASM_SHAPE_SNAPSHOT_PASS` | PASS |
| M20 | 13:05:55–13:06:00 | 0 | `M20_WEBGPU_CONSTRAINT_SOLVER_PASS` | PASS |
| M21 | 13:06:00–13:07:12 | 0 | `M21_WEBGPU_PARTICLES_PASS` | PASS |
| M22 | 13:07:12–13:07:56 | 0 | `M22_WEBGPU_FEM_DEFORMABLES_PASS` | PASS |
| M23 | 13:07:56–13:08:06 | 0 | `M23_WEBGPU_SCENE_QUERIES_PASS` | PASS |
| M24 | 13:08:06–13:10:57 | 0 | `M24_WEBGPU_ROLLBACK_PASS` | PASS |
| M25 | 13:10:57–13:18:49 | 0 | `M25_WEBGPU_DETERMINISM_PASS` | PASS |
| M26 | 13:18:49–13:18:57 | 0 | `M26_PHYSICS_RECORDER_REPLAY_PASS` | PASS |
| M27 | 13:18:57–13:19:24 | 0 | `M27_RENDER_INTEROP_PASS` | PASS |
| M28 | 13:19:24–13:19:53 | 0 | `M28_USER_WGSL_PHYSICS_PASS` | PASS |
| M29 | 13:19:53–13:20:18 | 0 | `M29_STREAMING_WORLDS_PASS` | PASS |
| M30 | 13:20:18–13:23:55 | 0 | `M30_NAVIER_STOKES_FLUIDS_PASS` | PASS |
| CHEM-CLOSURE | 13:23:55–13:34:58 | 0 | `OPERATION_CHEM_CLOSURE_PASS` | PASS |

**14 / 14 mandatory gates PASS.**

The chemistry closure sub-gate log contains all seven terminal markers:
`PHYSX_CANTERA_INTEGRATION_PASS`, `PHYSX_TCHEM_NATIVE_GPU_PASS`,
`PHYSX_WEBGPU_CHEMISTRY_PASS`, `PHYSX_CHEMISTRY_REACTORS_PASS`,
`PHYSX_CHEMISTRY_JACOBIAN_PASS`, `PHYSX_CHEMISTRY_SENSITIVITY_PASS`,
`PHYSX_CHEMISTRY_MULTIPHYSICS_PASS`, plus the aggregate
`OPERATION_CHEM_CLOSURE_PASS`.

> Note on the recorded CSV: the first orchestrator pass produced an empty
> `summary.csv` because PowerShell 5.1 does not propagate a variable mutated
> inside a function. The per-gate console/log evidence was correct (each gate
> printed `PASS (exit=0, markerFound=True)`), and `summary.csv` was regenerated
> by parsing that log: 14 rows, 0 failures.

---

## 3. Package-local verification

Run from `packages/physx-web/`:

- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → **PASS** (strict).
- `npm run build` → **PASS** — emitted 11 export targets and the verbatim vendor tree.
- `npm run verify` → **PASS**, **12/12** checks.
- `npm run pack` → **PASS** — 88 files, 1.6 MB packed / 5.8 MB unpacked.

No absolute paths and no mandatory backend server in the distribution.
`sideEffects: false` is set for tree-shaking; all six export conditions carry
`types` + `default`.

---

## 4. Clean consumer install and verification

Consumer directory: `D:\TEMP\opencode\m31-consumer` (fresh directory, installed
from the canonical tarball, not from the source tree).

- `npm install physx-web-0.31.0.tgz` → `INSTALL_EXIT=0`.
- `node --no-warnings verify.mjs` → **PASS, 12/12**.
- strict TypeScript consumer: `tsc -p tsconfig.json --noEmit` → `TSC_EXIT=0`.
- `node --no-warnings functional.mjs` → **PASS, 28/28**.

The installed docs contain the corrected raycast snippet: a `BodyHandle` is
resolved from `getBodies()` before calling `setVelocity()`, because
`QueryHit.body` is a numeric raw id.

---

## 5. Browser verification (installed package, public SDK only)

All browser checks loaded the SDK from the **installed package**, not from source.

### Browser lab — `examples/m31-browser-lab/`
- Loaded with **no load-time console errors**.
- Discovery reports: `webgpu`, `cpu-wasm`, `native-cuda`.
- Capability inventory: ~35 KB, **37 entries**, **28 gate markers**, formats
  `M27_FORMAT` / `M27_NORMALS_STRATEGY` / `M27_WGSL_SOURCES`.

### WASM happy path
`createPhysics()` → backend `cpu-wasm`; bodies 1–4 created; `step(1)` and
`step(10)` advanced; `getBodies()` returned reusable JS handles; `raycast()`
hit box id 2; checkpoint/restore round-tripped; `serialize()` produced 224 bytes.

### Explicit WebGPU fail-closed
`createPhysics({ backend: "webgpu" })` succeeded, but `seedScene()`'s `addBox`
threw `CapabilityError` naming `physics.addBox` — **no silent CPU downgrade**.

### Real WebGPU happy path
Via `import('physx-web')`: `addGroundPlane`, `addSphere`, `step()` moved the
sphere from y `4` to `3.9972751140594482`; checkpoint id 1; `serialize()`
produced 190,928 bytes; `dispose()` clean.

### External renderer interop — `examples/m31-external-renderer/`
One shared `GPUDevice` on Intel `gen-12lp`, `path: "direct"`,
`sameDevice: true`, `zeroCopy: true`, `draws: 2`, `validationErrors: 0`.
`render`, `step-render`, `check-binding`, `dispose` all succeeded; no console
errors; 23 network requests, zero failures. No new renderer was introduced.

---

## 6. Chemistry, masks, and capability inventory

Verified mask constants (exported from `physx-web/capabilities`, **not** from
`physx-web/chemistry`):

| Backend | Mask |
|---|---|
| `NATIVE_CPU` | `0x180f` |
| `NATIVE_GPU` | `0x080d` |
| `BROWSER_GPU` | `0x180f` |
| `WASM_HOST` | `0x180f` |
| `CANTERA_ORACLE` | `0x1fdf` |

`NATIVE_GPU` thermo/energy/Jacobian/reactors/sensitivity/surface/device-buffer
bits are withheld. `CANTERA_ORACLE` is Node-only by default and is the only
backend with JACOBIAN / reactors / sensitivity. `0x1fdf` correctly includes
`CONST_VOLUME_REACTOR (0x40)` while clearing `SURFACE_KINETICS (0x20)` and `0x2000`.
`CHEMISTRY_VERIFIED_MASKS` and `CHEMISTRY_WITHHELD_NATIVE_GPU` are exported from
`physx-web/capabilities`.

Inventory format `physx-web-capability-inventory-v1`, 37 entries, 28 gate
markers. Every entry cites a production `file:line` plus a backend/gate marker
and limitation; **no planning document is used as evidence**.

Native CUDA evidence (recorded earlier, unchanged): MX450 cc `7.5`, driver
`617.14`, runtime/nvcc `11.8`, Kokkos `3.7.01` CUDA+SERIAL, Cantera `3.2.0`,
`VERIFIED_CAPS_GPU=0x080d`, `OVERALL: PASS`. Native CUDA remains available only
through an injected `nativeHost`; discovery reports it unavailable by design
otherwise.

---

## 7. Independent review

A read-only independent reviewer checked the full uncommitted SDK. Result:
**no high- or medium-severity findings**. One low-severity, example-only issue
was found — `examples/m31-browser-lab/main.js` constructed
`BackendUnavailableError` with a single sentence instead of
`(selection, reason)`, producing a doubled message and a non-`BackendSelection`
`.selection` value. It was corrected to pass the selection and reason separately;
ESM syntax re-checked (`JS_SYNTAX_OK`). Fail-closed behavior was unaffected.

The reviewer confirmed as correct: strict typecheck, all 37 citations, masks,
export surface, discovery policy, editor handles/transactions, zero-copy
renderer interop, and absence of any JS physics fallback or silent downgrade.

---

## 8. Invariants preserved

- Real upstream PhysX only; no JavaScript physics fallback.
- M0–M30 CORE and OPERATION CHEM closure intact; all 14 mandatory gates re-passed.
- One engine / one package / one API; no solver reinvention.
- Masked chemistry unchanged; `NATIVE_GPU` withheld bits remain withheld.
- M27 zero-copy renderer interop preserved.
- No push, no npm publish, no M32/M33 work.

---

*Report completed locally. Clean detached committed-source verification results
are appended in the follow-up commit below.*
