# Installation

## Install V0.1.0

V0.1.0 is available as a GitHub Release tarball and is not published to the npm registry. Download `physx-web-0.1.0.tgz` and `SHA256SUMS.txt` from the [v0.1.0 pre-release](https://github.com/Arihant-Bharanidharan/PhysX-Web_port/releases/tag/v0.1.0), then verify and install the local tarball:

```sh
sha256sum -c SHA256SUMS.txt
npm install ./physx-web-0.1.0.tgz
```

Node.js 20 or newer is required. The package is ESM only; use `import`, not `require`.

## Browser requirements

WebGPU requires a secure context (`https://` or `localhost`), a browser that exposes `navigator.gpu`, and a compatible adapter. An explicit `backend: "webgpu"` request fails with `BackendUnavailableError` when those preconditions are not met; it does not silently change the requested backend.

Threaded WASM in a browser requires `SharedArrayBuffer` and cross-origin isolation through COOP/COEP headers. Scalar and SIMD128 WASM do not require cross-origin isolation.

## Native addons

The release tarball includes Linux x64 native PhysX and TChem Node-API addons. Automatic Node selection tries CUDA and then CPU; an explicit `nativeHost` remains an advanced override. Native execution was verified only on Debian 12 under WSL2 with Node 22.4.0 and the NVIDIA MX450/driver configuration documented in the release notes. Bare-metal Linux, other Node ABIs, and other GPU/driver combinations are unqualified.

Native CPU addons require compatible Linux C++/Fortran/OpenMP runtime libraries. Native CUDA addons also require a compatible CUDA 11 runtime and NVIDIA driver. Those system runtimes are not included in the package. PhysX-Web does not install or modify system drivers. Use the packaged WASM backend when a native runtime is unavailable.

## Export map

The package exports named ESM modules:

| Specifier | Purpose |
|---|---|
| `physx-web` | Unified PhysX facade, SIMPLE API, backend discovery, errors |
| `physx-web/advanced` | Advanced physics, scenes, streaming, recording, and render interop |
| `physx-web/editor` | Transactional editor adapter |
| `physx-web/chemistry` | Chemistry masks, public factories, and capability checks |
| `physx-web/capabilities` | Machine-readable capability and limitation registry |
| `physx-web/api-inventory` | Per-route exposure and verification inventory |
| `physx-web/package.json` | Package metadata |

The complete export map is in [`package.json`](../package.json); the generated declaration files are in `dist/`.

## Verify an installation

```js
import { version, discoverBackends, getCapabilities } from "physx-web";

console.log(version);
console.log(await discoverBackends());
console.log(getCapabilities());
```

Check the reported `available` status and selected backend. A route's presence in TypeScript declarations is not evidence of platform or hardware qualification. See the [backend matrix](backend-matrix.md) and [limitations](limitations.md).
