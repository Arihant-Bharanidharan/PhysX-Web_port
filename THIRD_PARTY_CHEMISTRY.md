# Third-party chemistry dependency investigation — evidence

All commands below were actually executed in this environment on 2026-11-26. Adapter/runtime independent.

## Acquisition (network works)

```
git ls-remote https://github.com/Cantera/cantera.git HEAD
  -> 4e2d5c5b6fe0f1c59af2d3f373e3227e109a507d
```

Shallow clones into `tools/chemistry/vendor/` succeeded:

| Upstream | Pinned HEAD | Version | License | Files |
|---|---|---|---|---:|
| Cantera | `4a8358eb80cfeb50474386b5f9ec0b3a83519889` | v3.2.0 | `License.txt` | 1444 |
| TChem | `7ac5f7e84fc3ddab2abf4a7f8d074237b38d18cb` | v2.2.1 | `LICENSE` | 1043 |
| Tines | `a718f2c67e9e77059ccf39558846f69e18fa9737` | (untagged) | `LICENSE` | 385 |

Evidence source: `tools/chemistry/inspect_sources.sh` (run via WSL bash; output captured in this session).

## GRI-Mech 3.0 present in pinned sources

```
TChem/src/example/data/ignition-zero-d/gri3.0
TChem/src/example/runs/gri3.0_IgnDelay
cantera/data/gri30.yaml
cantera/data/gri30_highT.yaml
cantera/data/gri30_ion.yaml
```

## Toolchain inventory (WSL2 Debian 12, `probe_toolchain.sh`)

| Tool | Status |
|---|---|
| cmake | FOUND 3.25.1 (+ portable 3.31.6 at /mnt/d/dev/cmake-.../bin/cmake) |
| ninja | FOUND 1.11.1 |
| python3 | FOUND 3.11.2 |
| pip3 / python | MISSING |
| gcc / g++ / cc | FOUND 12.2.0 |
| nvcc | FOUND (NVIDIA CUDA compiler driver) |
| clang / clang++ | MISSING |
| emcc / emcmake (PATH) | MISSING (emsdk scripts exist at /mnt/d/dev/emsdk) |
| scons | not probed successfully; Cantera's build is SCons-based (`SConstruct`, `site_scons`) |
| node | FOUND v18.20.4 (WSL) |
| cantera / numpy / scipy python modules | none |

## Build blockers (real, not assumed)

- **Cantera v3.2.0** uses SCons (`SConstruct`) with git submodules: fmt, googletest, sundials, eigen, yaml-cpp, HighFive, doxygen-awesome-css, cantera-example-data. Submodules are NOT initialized in the shallow clone (only `.gitmodules` present). `python3 -m pip` is MISSING, so the documented Cython/SCons Python dependency path cannot be resolved with available tooling.
- **TChem v2.2.1** uses CMake with `FindKokkos.cmake`, `FindTines.cmake`, `FindYAML.cmake`, `FindGtest.cmake`. Kokkos is NOT vendored. A native reference build therefore requires acquiring and configuring Kokkos plus YAML and GTest — not attempted to completion in this lane before orchestration interruption.
- **Tines** uses CMake, no submodules, no dependency manifests found at top level.

## Classification

Detailed chemistry is a **DEPENDENCY BLOCKER**, not a platform constraint: the upstream source is present and pinned, network acquisition works, CUDA compiler and CMake/Ninja exist, but a complete dependency graph (SCons/pip+submodules for Cantera; Kokkos/YAML/GTest for TChem) was not resolved or built, and no browser-portable chemistry build exists in the repository. The GRAPHICS combustion profile in M30 remains the supported lightweight model; no fake chemistry was added.

## Required next steps (not performed)

1. Initialize Cantera submodules and install SCons/Cython/numpy via a working Python package manager, then build native Cantera and run `cttest`.
2. Or acquire Kokkos + YAML + GTest and build TChem native; run its GRI-Mech 3.0 ignition sample as an oracle.
3. Only after a native oracle exists, port the appropriate kernels to a WebGPU backend; do not claim native CUDA executes in browser WASM.
