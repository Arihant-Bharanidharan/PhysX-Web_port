# Third-party notices — PhysX-Web 0.1.1

This inventory describes third-party material copied into the release tarball, including platform-specific native binaries. The full license texts are in [`LICENSE.md`](LICENSE.md) and [`LICENSES/`](LICENSES/). Optional npm dependencies are declared in `package.json` but are not vendored into the tarball; npm installs those packages separately, with their own notices.

## Redistributed runtime files

| Component | Included material | Terms and attribution |
|---|---|---|
| NVIDIA PhysX | WASM runtime and Linux Node-API CPU/CUDA addons; `libPhysXGpu_64.so` | BSD 3-Clause. See `LICENSE.md` and the included upstream source notices. The native binaries are Linux x64; runtime qualification is limited to Debian 12 under WSL2, Node 22.4. |
| TChem 2.2.1 (`7ac5f7e84fc3ddab2abf4a7f8d074237b38d18cb`) | Code statically linked into `physx_chemistry_cpu.node` and `physx_chemistry_cuda.node` | BSD 2-Clause; developed and maintained through Sandia National Laboratories; full text in LICENSES/TChem-BSD-2-Clause.txt. Upstream project: https://github.com/sandialabs/TChem. |
| Tines (`a718f2c67e9e77059ccf39558846f69e18fa9737`) | Code statically linked into the TChem addons | BSD 2-Clause; Sandia National Laboratories project. The upstream Tines citation names Kyungjoo Kim, Oscar Diaz-Ibarra, Cosmin Safta, and Habib Najm; full text in LICENSES/Tines-BSD-2-Clause.txt. Upstream project: https://github.com/sandialabs/Tines. |
| Kokkos 3.7.01 (`5ad609661e570ba6aa7716a26a91cb67d559f8a2`) | Code statically linked into the TChem addons | BSD 3-Clause; Kokkos is part of the Linux Foundation Kokkos C++ Performance Portability Ecosystem; full text in LICENSES/Kokkos-BSD-3-Clause.txt. Upstream project: https://github.com/kokkos/kokkos. |
| yaml-cpp 0.6.3 | Code statically linked into the TChem addons | MIT; full text in `LICENSES/yaml-cpp-MIT.txt`. |
| OpenBLAS 0.3.26 and bundled LAPACK/LAPACKE | BLAS/LAPACK objects statically linked into the TChem CPU addon | OpenBLAS BSD-3-Clause, LAPACK BSD terms, and LAPACKE BSD-3-Clause notices are retained in `LICENSES/OpenBLAS-BSD-3-Clause.txt`, `LICENSES/LAPACK-BSD-3-Clause.txt`, and `LICENSES/LAPACKE-BSD-3-Clause.txt`. |
| Draco decoder | Three.js 0.187.0 decoder distribution under `dist/decoders/draco/` | Apache-2.0; text in `LICENSES/Apache-2.0.txt`; upstream attribution is in the decoder README distributed by Three.js. |
| Basis Universal transcoder | Three.js 0.187.0 decoder distribution under `dist/decoders/basis/` | Apache-2.0; text in `LICENSES/Apache-2.0.txt` and required attribution in `LICENSES/BASIS-UNIVERSAL-NOTICE.txt`. This delivery path does not perform lossy asset transformation. |
| Intel Open Image Denoise weights | Four `.tza` files under `dist/vendor/reconstruction/tzas/` | Apache-2.0, copyright Intel Corporation. Model provenance and individual SHA-256 digests are in `dist/vendor/reconstruction/NOTICE.md`; license text is in `LICENSES/Apache-2.0.txt`. |

The two CUDA native addons dynamically link to the CUDA 11 runtime; that runtime is not redistributed in this package. Applications opting into native CUDA must supply a compatible NVIDIA runtime and driver. The release does not install or modify host drivers. Native CPU artifacts also expect compatible Linux system C++/Fortran/OpenMP runtimes. These native dependencies are outside the Windows/WASM path.

## Excluded mechanism data

This package does not redistribute GRI-Mech 3.0 or another chemistry mechanism dataset. The WebGPU gas solver accepts caller-supplied `physx-web-chemistry-v1` mechanism data. The optional Cantera provider resolves `gri30.yaml` from the user-installed Cantera data by default, or accepts an explicitly supplied mechanism. Cantera states that it is not the original author of mechanisms in its example-data collection and does not grant rights to those mechanisms; users must verify rights for any data they provide. See the [Cantera mechanism-data notice](https://github.com/Cantera/cantera-example-data#licensing-and-attribution-notice).
## Optional runtime dependencies

The following optional integrations are resolved by the package lockfile and are not copied into `dist/`. Their own package distributions retain their license files:

| Package | Locked version | SPDX expression |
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

The Three.js MIT notice is retained in `LICENSES/THREE-MIT.txt`. Optional installation does not qualify a subsystem or backend.

## Build-time sources and review boundary

Cantera 3.2.0, TChem 2.2.1, Tines, Kokkos, yaml-cpp 0.6.3, and OpenBLAS 0.3.26 sources are not included as source trees in the package. The TChem/Tines/Kokkos/yaml-cpp/OpenBLAS/LAPACK notices are included because their code is statically linked into the distributed Linux addons. The Cantera BSD-3-Clause notice accompanies the optional Node oracle bridge code. Cantera carries copyright notices for California Institute of Technology (2001-2009), Sandia Corporation (2009), and Cantera Developers (2011-2026); see https://github.com/Cantera/cantera and the bundled license. Neither Cantera nor its mechanism datasets are bundled.

The package allow-list includes compiled JavaScript, TypeScript declarations, the PhysX WASM variants, the Linux x64 native artifacts, decoder/model runtime assets, docs, examples, and notices. Development-only mechanism generators, temporary benchmarks, native build trees, credentials, and local configuration are excluded. No GRI-Mech mechanism data is included; callers supply an appropriately licensed mechanism.

## PhysX-Web project copyright and license

The original PhysX-Web SDK integration code and authored documentation in this package are copyright (c) 2026 Arihant Bharanidharan and licensed under BSD-3-Clause, as set out in `LICENSE.md`. This project copyright excludes NVIDIA PhysX and all other third-party material; each upstream component retains its own copyright and license listed below or in `LICENSES/`.

## Upstream acknowledgements and contributors

This SDK is an integration and distribution; it does not claim authorship of the upstream systems below. Their source, binaries, interfaces, or optional integrations are used under their own licenses. Required full license and notice files are included in this package. Project and institutional credits identify upstream work; they are not endorsements of PhysX-Web.

- NVIDIA PhysX: NVIDIA Corporation and the contributors to the upstream PhysX SDK. The distributed PhysX runtime and source retain the NVIDIA BSD-3-Clause license and notices. https://github.com/NVIDIA-Omniverse/PhysX
- TChem and Tines: Sandia National Laboratories and their upstream contributors. The pinned TChem AUTHORS record names Kyngjoo Kim, Oscar Diaz-Ibarra, Cosmin Safta, Habib Najm, and Omar Knio, and notes Fazle Rob contributions to the v2 conversion and early Kokkos structures: https://github.com/sandialabs/TChem/blob/7ac5f7e84fc3ddab2abf4a7f8d074237b38d18cb/AUTHORS. Tines documents citation credit for Kyungjoo Kim, Oscar Diaz-Ibarra, Cosmin Safta, and Habib Najm. See the pinned TChem and Tines revisions and included licenses. https://github.com/sandialabs/TChem and https://github.com/sandialabs/Tines
- Kokkos: the Kokkos project contributors and Linux Foundation Kokkos ecosystem. https://github.com/kokkos/kokkos
- Cantera: the Cantera project, its contributors, and its institutional collaborators. Cantera is used by the optional oracle bridge; Cantera itself and mechanism datasets are not bundled. https://github.com/Cantera/cantera
- Three.js: Three.js contributors; the MIT notice is retained in LICENSES/THREE-MIT.txt. The copied Draco and Basis decoder distributions retain their Apache-2.0 and Basis notices.
- Draco: Google and contributors to the Draco 3D compression library; the Three.js decoder distribution is under Apache-2.0. https://github.com/google/draco
- Basis Universal: Binomial LLC and contributors to the Basis Universal texture library; the Three.js decoder distribution and required notice are retained. https://github.com/BinomialLLC/basis_universal
- Intel Open Image Denoise: Intel Corporation and OIDN contributors; model attribution and hashes are in the bundled dist/vendor/reconstruction/NOTICE.md. https://github.com/RenderKit/oidn
### Direct optional package authors and projects

| Integration | Upstream maintainer / project credit | Source |
|---|---|---|
| pmndrs upscaler and denoiser | pmndrs; package metadata credits Dennis Smolek | https://github.com/pmndrs/upscaler and https://github.com/pmndrs/denoiser |
| Recast Navigation packages | Isaac Mason | https://github.com/isaac-mason/recast-navigation-js |
| Takram Three atmosphere | Shota Matsuda / Takram Design Engineering | https://github.com/takram-design-engineering/three-geospatial |
| three-clouds | Shota Matsuda; repository maintained in the three-geospatial project | https://github.com/ly05010419/three-geospatial |
| Draco package | Google Draco Team | https://github.com/google/draco |
| ktx-parse | Don McCurdy | https://github.com/donmccurdy/ktx-parse |
| Manifold | Manifold project contributors | https://github.com/elalish/manifold |
| Meshoptimizer | Arseny Kapoulkine | https://github.com/zeux/meshoptimizer |
| OIDN WebGPU | pissang and contributors | https://github.com/pissang/oidn-webgpu |
| Three.js | mrdoob and Three.js contributors | https://github.com/mrdoob/three.js |
| Three.js GPU Pathtracer and Mesh BVH | Garrett Johnson and contributors | https://github.com/gkjohnson/three-gpu-pathtracer and https://github.com/gkjohnson/three-mesh-bvh |
| Three Steam Audio integration | kwaa and project contributors | https://github.com/kwaa/three-steam-audio |
| xatlas-web | Robert Long and Mozilla Reality contributors | https://github.com/MozillaReality/xatlas-web |
| XState | David Khourshid and Stately contributors | https://github.com/statelyai/xstate |

Exact locked package versions and license identifiers are listed in the dependency table above. Optional package distributions retain their own license files and notices.
- Numerical and rendering standards: WebGPU and WGSL interfaces follow the W3C WebGPU specifications and browser implementations. https://www.w3.org/TR/webgpu/

These credits are not a complete list of every contributor to every transitive dependency. The upstream projects' own contributor and license records remain authoritative. PhysX-Web does not imply endorsement by NVIDIA, Sandia National Laboratories, Linux Foundation, Caltech, Intel, or any listed project.