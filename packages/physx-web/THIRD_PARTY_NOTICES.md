# Third-party notices for PhysX-Web V0.1

This inventory records components used or redistributed by the V0.1 package. It is a technical provenance/license review, not legal advice. License files for bundled components are included in `LICENSE.md`, `LICENSES/`, or the adjacent `dist/vendor/**/NOTICE.md` files as noted below. Optional npm dependencies are not copied into this tarball; npm installs those packages separately when present and their own license files remain with their distributions.

## Bundled runtime artifacts

| Component | Version/source | Included files | License / notice |
|---|---|---|---|
| NVIDIA PhysX | This repository's upstream PhysX source | `dist/vendor/wasm/physx-web.js`, `dist/vendor/wasm/physx-web.wasm` and derived bindings | BSD 3-Clause; see `LICENSE.md` and the relevant upstream PhysX notices. |
| Draco decoder | Three.js `0.187.0` decoder distribution; upstream Google Draco | `dist/decoders/draco/*` | Apache-2.0; full text in `LICENSES/Apache-2.0.txt`. Upstream attribution is in the decoder README at `three/examples/jsm/libs/draco/README.md`. |
| Basis Universal transcoder | Three.js `0.187.0`; upstream Binomial LLC | `dist/decoders/basis/*` | Apache-2.0; full text in `LICENSES/Apache-2.0.txt`, required attribution in `LICENSES/BASIS-UNIVERSAL-NOTICE.txt`. The transcoder is used for decoding only; no lossy transformation is performed by the lossless delivery API. |
| Intel Open Image Denoise model weights | `pmndrs/denoiser-weights`, immutable `models-v3` source noted in `src/vendor/reconstruction/NOTICE.md` | four `.tza` blobs under `dist/vendor/reconstruction/tzas/` | Apache-2.0, copyright Intel Corporation; full text in `LICENSES/Apache-2.0.txt`, model provenance and SHA-256 digests in the adjacent notice. The upstream weights repository identifies these models as Apache-2.0. |
| GRI-Mech 3.0 mechanism data | Transformed from Cantera `gri30.yaml` / the GRI-Mech 3.0 mechanism, via Cantera 3.2.0 generator | Generated mechanism constants in the WebGPU chemistry implementation | Source and provenance are identified in `platform/web/m30_chemistry.js` and `tools/chemistry/data/gri30.mechanism.json`. Cantera's pinned `License.txt` is included as `LICENSES/Cantera-License.txt`. The mechanism's original README/disclaimer is referenced by the source data; no separate upstream GRI-Mech SPDX identifier was established in this review. |

## Optional runtime dependencies (not vendored into this tarball)

Versions and SPDX expressions below are from the package-lock-resolved `package.json` metadata. They are lazy or optional integrations; they do not become qualified merely by installation.

| Package | Locked version | License |
|---|---:|---|
| `@pmndrs/upscaler` | 0.5.0 | MIT |
| `@recast-navigation/core` | 0.44.0 | MIT |
| `@recast-navigation/generators` | 0.44.0 | MIT |
| `@takram/three-atmosphere` | 0.19.1 | MIT |
| `@yong_three/three-clouds` | 0.1.3 | MIT |
| `denoiser` | 2.1.0 | MIT |
| `draco3d` | 1.5.9 | Apache-2.0 |
| `ktx-parse` | 2.0.0 | MIT |
| `manifold-3d` | 3.5.5 | Apache-2.0 |
| `meshoptimizer` | 1.3.0 | MIT |
| `oidn-webgpu` | 0.6.1 | MIT |
| `recast-navigation` | 0.44.0 | MIT |
| `three` | 0.187.0 | MIT |
| `three-gpu-pathtracer` | 0.0.28 | MIT |
| `three-mesh-bvh` | 0.9.18 | MIT |
| `three-steam-audio` | 0.1.0-beta.3 | Apache-2.0 |
| `xatlas-web` | 0.1.0 | MIT |
| `xstate` | 5.33.4 | MIT |

`LICENSES/THREE-MIT.txt` retains the Three.js MIT notice. Optional package sources are not copied into `dist/`; dynamic import and capability checks preserve the optional boundary. Their own transitive notices are governed by those dependency packages.

## Build-time chemistry sources

Cantera 3.2.0 (`BSD-3-Clause`), TChem 2.2.1, and Tines (BSD-2-Clause) were used in the repository's chemistry integration and validation workflow. Their upstream implementation sources are not included in the npm package. The Cantera license text is retained because the generated GRI-Mech data was produced from Cantera's bundled mechanism file. The generated chemistry implementation and capability masks remain scoped to the gas-phase routes described in the docs; surface kinetics and device-buffer ABI are not advertised as supported.

## Review scope

- `npm pack --dry-run` is used to inspect the exact tarball contents; `node_modules`, temporary benchmark output, native build trees, credentials, and local configuration are excluded by the package file allow-list.
- Native CUDA artifacts are absent from the npm package. The SDK supports an injected native-host interface; it does not bundle or launch native binaries.
- SIMD128 and pthread WASM modules are generated from the included PhysX sources and pass exact Node trajectory checks; device-specific speedups are not guaranteed. Surface kinetics and the public device-buffer ABI remain unqualified.
