# Limitations and support boundaries

PhysX-Web 0.1.1 is an early development release, not a production-ready V1.0. Route availability in TypeScript does not imply that the selected backend implements it.

## Platforms

- WASM is the portable physics route. The package's verified Windows consumer configuration used Node.js 22.4 and scalar WASM.
- Linux x64 native qualification is limited to Debian 12 under WSL2, Node.js 22.4, and the recorded MX450/CUDA system. This does not qualify bare-metal Linux.
- Browser GPU checks were run on one Chrome/Intel Gen12LP configuration. Other browser, adapter, OS, and driver combinations remain unqualified.
- The native package requires compatible C++/Fortran/OpenMP runtime libraries. Native CUDA also requires a compatible NVIDIA driver and CUDA 11 runtime; those system dependencies are not installed by the SDK.
- The SDK does not install or modify host GPU drivers. Other Node ABIs and non-Linux native addons are unqualified.

## Physics and numerical routes

- No JavaScript physics substitute is provided. A missing backend operation returns a capability error or unavailable status.
- Explicit backend requests fail closed rather than silently selecting a different backend.
- SIMD and threaded WASM results are qualified on a bounded deterministic fixture only. Threaded execution was slower in that measured workload; performance depends on the scene and environment.
- Native CPU/CUDA and WebGPU support varies by operation. Consult the machine-readable API inventory and capability report for the precise route.

## Chemistry and mechanisms

- Chemistry routes are backend-specific. Cantera oracle use is Node-oriented; native TChem CPU surface chemistry was qualified only in the documented WSL2 setup.
- TChem CUDA device buffers are qualified only on the documented MX450/CUDA runtime. CUDA surface kinetics and browser/WASM surface chemistry are unsupported.
- No reaction mechanism dataset is bundled. Callers provide data and must verify its redistribution and use rights. Cantera does not grant rights to mechanism datasets.

## Graphics and optional integrations

- WebGPU requires HTTPS or localhost, navigator.gpu, and a compatible adapter. Cross-origin isolation is additionally required for browser-threaded WASM.
- Optional integrations may require separately installed optional dependencies and compatible browser/device APIs. Installation alone is not evidence of runtime support.
- Rendering and simulation APIs do not promise equivalent output on all GPU devices. Use getCapabilities and route-level inventory rather than assuming support from a namespace.

## Lossless streaming

Canonical assets are verified by SHA-256 and reversible delivery does not intentionally alter source bytes. Persistent-cache eviction and browser quotas remain controlled by the browser. HYPERSTREAM frame-pacing qualification is incomplete: this release makes no guarantee that background streaming avoids frame intervals over 50 ms. Small synthetic fixtures do not represent a production game workload.

## Release verification

Targeted package and functional checks were run; the full legacy regression suite was not run. M31.B HYPERSTREAM and M32 remain partial. M33 work is deferred to V1.1.