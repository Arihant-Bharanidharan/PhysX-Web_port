# Vendored runtime inventory (M31)

The unified SDK ships **verbatim copies** of already-verified production
modules. Nothing in `src/vendor/` is reimplemented, translated, or patched.
`build.mjs` copies this tree to `dist/vendor/` byte-for-byte, and
`scripts/verify-package.mjs` fails the build if any byte differs. No import
path is rewritten: the relative graph is identical to the upstream repository.

## Policy

- **Real upstream only.** No JavaScript physics fallback and no CPU downgrade
  for an explicit GPU request exist in the vendored tree.
- **Minimal divergence.** Files are copied, never edited. Capability truth is
  read from production code; planning docs are never evidence.
- **Lazy loading.** Public entries import vendored modules only through
  runtime-string `loadModule()` calls (the one exception is the browser-safe
  `pxw_chemistry.js` re-export, whose Node-only Cantera bridge is itself a
  dynamic `import()` on first advanced use).
- **Co-location.** The WASM glue and binary live side by side so
  `new URL("physx-web.wasm", import.meta.url)` resolves with no server route.

## Inventory

| Vendored path | Upstream source | Role |
|---|---|---|
| `platform/web/webgpu_backend.js` | `platform/web/webgpu_backend.js` | Real WebGPU broadphase/constraint scene, queries, checkpoints |
| `platform/web/broadphase_reference.js` | `platform/web/broadphase_reference.js` | Deterministic broadphase oracle used by advanced verification |
| `platform/web/m26_recorder.js` | `platform/web/m26_recorder.js` | Versioned recording/replay (`m26CreateRecorder`, `m26LoadRecording`) |
| `platform/web/m27_render_interop.js` | `platform/web/m27_render_interop.js` | Zero-copy device ownership and renderer interop |
| `platform/web/m28_kernel_engine.js` | `platform/web/m28_kernel_engine.js` | User WGSL kernel engine |
| `platform/web/m28_wgsl_structural.js` | `platform/web/m28_wgsl_structural.js` | WGSL structural validation |
| `platform/web/m29_streaming_world.js` | `platform/web/m29_streaming_world.js` | Streaming world regions |
| `platform/web/m29_network_provider.js` | `platform/web/m29_network_provider.js` | Content-addressed network provider |
| `platform/web/m29_fem_partition.js` | `platform/web/m29_fem_partition.js` | FEM partitioning |
| `platform/web/m30_sparse_fluid.js` | `platform/web/m30_sparse_fluid.js` | Sparse fluid world |
| `platform/web/m30_fluid_engine.js` | `platform/web/m30_fluid_engine.js` | Fluid engine |
| `platform/web/m30_numerics_ref.js` | `platform/web/m30_numerics_ref.js` | Fluid numerics oracle |
| `platform/web/m30_chemistry.js` | `platform/web/m30_chemistry.js` | Verified generated-mechanism chemistry backend |
| `platform/web/pxw_chemistry.js` | `platform/web/pxw_chemistry.js` | Unified thermochemistry facade + capability registry |
| `platform/web/pxw_chemistry_advanced.js` | `platform/web/pxw_chemistry_advanced.js` | Cantera-oracle reactors/Jacobian/sensitivity facade |
| `platform/web/pxw_chemistry_backend.js` | `platform/web/pxw_chemistry_backend.js` | Backend registration helpers |
| `platform/web/pxw_chemistry_contract.js` | `platform/web/pxw_chemistry_contract.js` | Single canonical chemistry contract (bits/backend ids/state) |
| `scripts/chem_advanced_bridge.mjs` | `scripts/chem_advanced_bridge.mjs` | Node-only JSON-line bridge to the Cantera oracle |
| `tools/chemistry/chem_advanced.py` | `tools/chemistry/chem_advanced.py` | Real Cantera 3.2.0 scientific engine |
| `tools/chemistry/generate_mechanism.py` | `tools/chemistry/generate_mechanism.py` | GRI-Mech 3.0 generated-mechanism builder |
| `wasm/physx-web.js` | `build/wasm/physx-web.js` | Scalar Emscripten glue (sole export `default`) |
| `wasm/physx-web.wasm` | `build/wasm/physx-web.wasm` | Scalar upstream PhysX WASM binary |

The `*.d.ts` files beside each vendored module are hand-authored declaration
shims written for this package only; they have no runtime effect and are not
upstream sources. The SIMD build is deliberately **not** shipped (unvalidated).
