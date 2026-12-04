# PhysX-Web — Genesis SDK

**Version 0.1.1 is an early development release, not a production-ready V1.0.** PhysX-Web is an ESM TypeScript SDK that brings upstream NVIDIA PhysX and selected simulation, chemistry, geometry, and rendering routes behind one facade.

## Install

    npm install physx-web@0.1.1

    bun add physx-web@0.1.1

Both commands install from npm. Node.js 20 or newer is required.

## Quickstart

    import { PhysX } from "physx-web";

    const world = await PhysX.simple.createWorld({ backend: "wasm" });
    try {
      await PhysX.simple.addGround(world);
      const ball = await PhysX.simple.addSphere(world, {
        position: [0, 3, 0], radius: 0.5, mass: 1,
      });
      for (let i = 0; i < 120; i += 1) await PhysX.simple.step(world, 1 / 60);
      const bodies = await PhysX.simple.getBodies(world);
      console.log(bodies.find((body) => body.id === ball.id));
    } finally {
      await PhysX.simple.dispose(world);
    }

This uses the packaged upstream PhysX WASM binary, not a JavaScript physics substitute.

## Architecture and scope

The Genesis facade provides a SIMPLE API, advanced subsystem namespaces, and lazy RAW upstream access. The package includes real WASM physics, selected WebGPU paths, optional Node native CPU/CUDA artifacts, fluid and chemistry routes, browser rendering integrations, geometry/navigation/animation, audio/acoustics, and strictly lossless asset delivery.

Every route is capability-reported. API presence does not guarantee backend support or platform qualification. Optional subsystems load only when requested. See the route inventory and limitations before choosing a production workload.

**Copyright and license:** Original PhysX-Web SDK integration and authored documentation (c) 2026 Arihant Bharanidharan are licensed under BSD-3-Clause; see [LICENSE-PHYSX-WEB.md](LICENSE-PHYSX-WEB.md). NVIDIA PhysX and other upstream components retain their own copyrights and license terms; see the root LICENSE.md and packages/physx-web/THIRD_PARTY_NOTICES.md.

## Tested platform boundaries

| Configuration | Verified scope |
|---|---|
| Windows Node.js 22.4 | Scalar PhysX WASM packed-consumer simulation and package checks. |
| Debian 12 in WSL2, Node.js 22.4, Linux x64 | Native CPU and scalar WASM build/execution. NVIDIA MX450 native CUDA and TChem CPU/CUDA device-buffer gates passed with the documented runtime. |
| Chrome WebGPU on one Intel Gen12LP integrated adapter | Selected browser feature and rendered-frame checks. |
| Bare-metal Linux, macOS, browser WebGPU on Linux, other drivers and hardware | Not qualified. WSL2 qualification does not imply bare-metal Linux support. |

## Release limitations

M31.A and M31.C passed within their recorded scope. M31.B HYPERSTREAM and M32 remain PARTIAL; streaming frame-pacing has no guaranteed stall threshold. The full legacy regression suite was not run for this development release. M33 is deferred to V1.1. Native Linux addon qualification is limited to the WSL2 setup above.

## Documentation and development

- [Unified SDK manual](packages/physx-web/DOCS.md)
- [Package overview](packages/physx-web/README.md)
- [API reference](packages/physx-web/docs/api-reference.md)
- [Backend matrix](packages/physx-web/docs/backend-matrix.md)
- [Limitations](packages/physx-web/docs/limitations.md)
- [Native guide](packages/physx-web/docs/native-guide.md)
- [Chemistry guide](packages/physx-web/docs/chemistry-guide.md)
- [Third-party notices](packages/physx-web/THIRD_PARTY_NOTICES.md)

To build from a checkout, install Git LFS before cloning. In packages/physx-web, run npm ci --legacy-peer-deps, npm run typecheck, npm run build, and npm run verify. See CONTRIBUTING.md for repository workflow.

## Project contributors

- [Tactmax](https://github.com/Tactmax)

## Acknowledgements

PhysX-Web relies on open-source projects and research contributions including NVIDIA PhysX, Sandia National Laboratories TChem and Tines, Kokkos, Cantera, Three.js, Draco, Basis Universal, and the optional integrations listed in the package notices. Their licenses and attribution details are retained in the distribution. PhysX-Web is not endorsed by these upstream organizations.