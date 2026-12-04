# Installation

## Install from npm

    npm install physx-web@0.1.1

Or install from Bun, which resolves the same npm registry package:

    bun add physx-web@0.1.1

Node.js 20 or newer is required. The package is ESM-only; use import syntax rather than require.

## Browser requirements

WebGPU requires a secure context (HTTPS or localhost), a browser that exposes navigator.gpu, and a compatible adapter. An explicit backend: "webgpu" request fails with BackendUnavailableError when those preconditions are not met; it does not silently change the requested backend.

Threaded WASM in a browser requires SharedArrayBuffer and cross-origin isolation through COOP/COEP headers. Scalar and SIMD128 WASM do not require cross-origin isolation.

## Native addons

The release tarball includes Linux x64 native PhysX and TChem Node-API addons. Automatic Node discovery tries the packaged native backends when the native route is selected; an explicit nativeHost remains an advanced override. Native execution was verified only on Debian 12 under WSL2 with Node 22.4 and the NVIDIA MX450/CUDA configuration recorded in the release notes. Bare-metal Linux, other Node ABIs, and other GPU/driver combinations are unqualified.

Native CPU addons require compatible Linux C++/Fortran/OpenMP runtime libraries. Native CUDA addons also require a compatible CUDA 11 runtime and NVIDIA driver. Those system runtimes are not included in the package. PhysX-Web does not install or modify system drivers. Use WASM when the native runtime is unavailable.

## Package exports

The full export map is in package.json. Main entries include:

| Specifier | Purpose |
|---|---|
| physx-web | Unified PhysX facade, SIMPLE API, discovery, errors |
| physx-web/advanced | Advanced physics, scenes, streaming, recording, and render interop |
| physx-web/sdk | Unified SDK facade |
| physx-web/chemistry | Chemistry factories and capability checks |
| physx-web/capabilities | Machine-readable capability and limitation registry |
| physx-web/api-inventory | Per-route exposure and verification inventory |
| physx-web/rendering | Renderer and shared GPU device helpers |
| physx-web/assets | Universal asset I/O |
| physx-web/scene-config | Typed declarative scene configuration |

Generated declaration files ship with the package.

## Verify an installation

    import { version, discoverBackends, getCapabilities } from "physx-web";

    console.log(version);
    console.log(await discoverBackends());
    console.log(getCapabilities());

Check the reported available status and selected backend. A route's presence in declarations is not evidence of platform or hardware qualification. See backend-matrix.md and limitations.md.