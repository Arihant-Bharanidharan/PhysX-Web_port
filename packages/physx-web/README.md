# PhysX-Web — Genesis SDK

**Version 0.1.1 is an early public development release, not a production-ready V1.0.** Install it from npm or Bun; both use the npm registry.

PhysX-Web combines NVIDIA PhysX with browser and Node access through one ESM TypeScript SDK. The unified PhysX facade exposes SIMPLE, ADVANCED, and lazy RAW access. Capability and API inventories distinguish API exposure from verified backend support.

## Install

    npm install physx-web@0.1.1

    bun add physx-web@0.1.1

Node.js 20 or later is required. See DOCS.md for the unified SDK manual, API calling patterns, build instructions, and platform boundaries.

## Quickstart

    import { PhysX } from "physx-web";

    const world = await PhysX.simple.createWorld({ backend: "wasm" });
    try {
      await PhysX.simple.addGround(world);
      const ball = await PhysX.simple.addSphere(world, {
        position: [0, 3, 0], radius: 0.5, mass: 1,
      });
      for (let i = 0; i < 120; i += 1) {
        await PhysX.simple.step(world, 1 / 60);
      }
      console.log((await PhysX.simple.getBodies(world)).find((body) => body.id === ball.id));
    } finally {
      await PhysX.simple.dispose(world);
    }

This uses the real packaged PhysX WASM runtime. It does not require a custom loader, wasmBinary, or JavaScript physics fallback. A runnable copy is in examples/node-wasm-quickstart.mjs.

## Included systems

- Physics: upstream PhysX through real WebAssembly, selected WebGPU routes, and optional Node native addons. No JavaScript physics substitute is used.
- WASM: scalar, SIMD128, threaded, and combined modules. Exact trajectory parity was verified on a bounded fixture; SIMD was faster in that fixture while threaded modes were slower. Results are workload-specific.
- Multiphysics and chemistry: selected fluid and solver routes, caller-supplied gas chemistry mechanisms, Cantera oracle routes, native CPU TChem surface chemistry, and a versioned CUDA device-buffer route. CUDA surface chemistry and browser/WASM surface execution are unsupported.
- Graphics, geometry, audio, and animation: WebGPU integrations and optional upstream modules with route-level capability reporting.
- Lossless asset delivery: canonical SHA-256 verification, progressive regions, persistent caching, worker decoding, interrupted-transfer recovery, and preemption. Fixed scheduling is the default; HYPERSTREAM frame-pacing qualification is incomplete.

## Tested configurations and boundaries

| Configuration | Evidence and boundary |
|---|---|
| Windows Node.js 22.4, scalar PhysX WASM | Fresh packed-consumer simulation and targeted package gates passed. This does not qualify all Windows or Node combinations. |
| Debian 12 under WSL2, Node.js 22.4, Linux x64 | Committed-source native CPU and scalar WASM builds executed. On an NVIDIA MX450, the packaged consumer loaded native PhysX CUDA and passed simulation/checkpoint restore; TChem CPU surface, CUDA device buffers, transfer accounting, and CUDA-event timing gates passed. |
| Chrome WebGPU on one Intel Gen12LP integrated adapter | Selected browser feature and rendered-frame gates passed; this is not broad hardware qualification. |
| Bare-metal Linux, Linux browser WebGPU, macOS, other Node ABIs, other GPU/driver combinations | Unqualified. WSL2 results do not qualify bare-metal Linux. |

The included Linux x64 native addons are only runtime-qualified in the WSL2 configuration above. Applications should use capability discovery and explicitly request only routes available in their environment.

## Release status

M31.A and M31.C passed within their documented qualification scope. M31.B HYPERSTREAM and M32 remain PARTIAL. No streaming frame-stall threshold is guaranteed. The full legacy regression suite was not run. M33 is deferred to V1.1.

Read DOCS.md first, then docs/README.md, docs/api-reference.md, docs/backend-matrix.md, docs/limitations.md, docs/native-guide.md, and docs/chemistry-guide.md. Examples are under examples/. The GitHub release includes a buildable SDK source archive; run npm ci --legacy-peer-deps, npm run typecheck, and npm run build from its packages/physx-web directory.

See LICENSE.md, LICENSES/, and THIRD_PARTY_NOTICES.md for package and component terms, source provenance, acknowledgements, and redistribution notices. PhysX-Web is not endorsed by NVIDIA or upstream projects.