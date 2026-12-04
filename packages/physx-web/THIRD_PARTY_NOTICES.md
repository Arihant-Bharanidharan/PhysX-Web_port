# Third-party notices — PhysX-Web 0.1.0

This inventory describes third-party material copied into the release tarball, including platform-specific native binaries. The full license texts are in [`LICENSE.md`](LICENSE.md) and [`LICENSES/`](LICENSES/). Optional npm dependencies are declared in `package.json` but are not vendored into the tarball; npm installs those packages separately, with their own notices.

## Redistributed runtime files

| Component | Included material | Terms and attribution |
|---|---|---|
| NVIDIA PhysX | WASM runtime and Linux Node-API CPU/CUDA addons; `libPhysXGpu_64.so` | BSD 3-Clause. See `LICENSE.md` and the included upstream source notices. The native binaries are Linux x64; runtime qualification is limited to Debian 12 under WSL2, Node 22.4. |
| TChem 2.2.1 (`7ac5f7e84fc3ddab2abf4a7f8d074237b38d18cb`) | Code statically linked into `physx_chemistry_cpu.node` and `physx_chemistry_cuda.node` | BSD 2-Clause; full text in `LICENSES/TChem-BSD-2-Clause.txt`. |
| Tines (`a718f2c67e9e77059ccf39558846f69e18fa9737`) | Code statically linked into the TChem addons | BSD 2-Clause; full text in `LICENSES/Tines-BSD-2-Clause.txt`. |
| Kokkos 3.7.01 (`5ad609661e570ba6aa7716a26a91cb67d559f8a2`) | Code statically linked into the TChem addons | BSD 3-Clause; full text in `LICENSES/Kokkos-BSD-3-Clause.txt`. |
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

Cantera 3.2.0, TChem 2.2.1, Tines, Kokkos, yaml-cpp 0.6.3, and OpenBLAS 0.3.26 sources are not included as source trees in the package. The TChem/Tines/Kokkos/yaml-cpp/OpenBLAS/LAPACK notices are included because their code is statically linked into the distributed Linux addons. The Cantera BSD-3-Clause notice accompanies the optional Node oracle bridge code. Neither Cantera nor its mechanism datasets are bundled.

The package allow-list includes compiled JavaScript, TypeScript declarations, the PhysX WASM variants, the Linux x64 native artifacts, decoder/model runtime assets, docs, examples, and notices. Development-only mechanism generators, temporary benchmarks, native build trees, credentials, and local configuration are excluded. No GRI-Mech mechanism data is included; callers supply an appropriately licensed mechanism.
