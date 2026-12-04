# Backend matrix

Backend selection and platform qualification are separate questions. Use runtime discovery and the capability registry for the current device.

## Physics backends

| Requested backend | Behavior | Requirements |
|---|---|---|
| auto | Chooses an available WebGPU route, otherwise the reported WASM route. | Browser WebGPU prerequisites when selected. |
| webgpu | Requests WebGPU and fails closed if initialization is unavailable. | Secure browser context, navigator.gpu, compatible adapter/device. |
| wasm | Loads the real PhysX C-ABI WebAssembly runtime. | Node.js 20+ or a supported browser. |
| native | In Node.js, attempts packaged CUDA and then CPU native addons; explicit nativeHost remains an advanced override. | Qualified Linux x64 runtime and its system libraries. |

There is no JavaScript physics fallback. An explicit request is not silently downgraded.

## Verified configurations

| Configuration | Qualification boundary |
|---|---|
| Windows Node.js 22.4, scalar WASM | A fresh packaged consumer ran a PhysX simulation. This does not qualify every Windows or Node combination. |
| Debian 12 under WSL2, Node.js 22.4, Linux x64 | Committed-source native CPU and scalar WASM builds executed. Native PhysX CUDA and TChem CUDA device-buffer routes were run on an NVIDIA MX450 with the documented driver/runtime. |
| Chrome WebGPU on one Intel Gen12LP integrated adapter | Selected rendering and feature routes were exercised. This is not broad GPU or browser qualification. |
| Bare-metal Linux, Linux browser WebGPU, macOS, other GPUs/drivers/Node ABIs | Not qualified by this release. WSL2 is not bare-metal Linux. |

## Discovery example

    import { discoverBackends, createPhysics } from "physx-web";

    const reports = await discoverBackends();
    console.log(reports);

    const physics = await createPhysics({ backend: "wasm" });
    console.log(physics.backend, physics.backendDetail);
    await physics.dispose();

Check each report's available field and reason before selecting an explicit route. Capability status is backend-specific; the presence of a declaration or native file is not proof of successful device execution.

## WASM variants

The runtime supports scalar, SIMD128, threaded, and SIMD128-threaded variants where the packaged build and environment permit. Auto selection uses SIMD when supported and otherwise scalar. Browser threading requires SharedArrayBuffer and COOP/COEP cross-origin isolation. SIMD/thread timing results are fixture-specific and do not establish universal performance.

## Chemistry backends

Chemistry has a separate registry. Browser/WebGPU gas-phase APIs accept caller-supplied mechanism data. The Cantera oracle is Node-oriented and does not bundle mechanism data. Native TChem SimpleSurface is qualified on the documented WSL2 CPU path; CUDA surface chemistry, WebGPU surface chemistry, and WASM surface chemistry are unsupported. Consult DOCS.md and the chemistry guide before relying on a route.