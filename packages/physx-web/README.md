# PhysX-Web — Genesis SDK

**Version 0.1.1 is an early public development release, not a production-ready V1.0.** Install it from npm or Bun; both use the npm registry.

PhysX-Web combines NVIDIA PhysX with browser and Node access through one ESM TypeScript SDK. The unified PhysX facade exposes SIMPLE, ADVANCED, and lazy RAW access. Capability and API inventories distinguish API exposure from verified backend support.

**Copyright and license:** Original PhysX-Web SDK integration and authored documentation (c) 2026 Arihant Bharanidharan, licensed under BSD-3-Clause. NVIDIA PhysX and other upstream components retain their own notices and license terms; see `LICENSE.md` and `THIRD_PARTY_NOTICES.md`.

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

## Included systems and how they fit together

| Area | Features and typical use |
|---|---|
| Runtime and backend selection | `discoverBackends`, `createPhysics`, and `getCapabilities` let an application inspect WebGPU, WASM, and native routes before creating a session. Backend selection is explicit and fail-closed. |
| SIMPLE rigid-body simulation | `PhysX.simple` creates worlds, ground planes, primitive/mesh/compound bodies, materials, filters, and joints; it steps simulation and provides body state and collision queries. |
| Advanced physics | `PhysX.physics`, `rigid`, `collision`, `joints`, `vehicles`, `characters`, `particles`, `deformables`, `destruction`, and `fluids` expose specialized routes. Operation availability depends on the selected backend and is reported in the API inventory. |
| Fluids and continuum methods | The M30 fluid route exposes sparse Navier–Stokes/FLIP/APIC simulation and numerical references. Deformable/FEM routes are separately capability-reported. These are specialized paths rather than a promise of general-purpose support on all devices. |
| Chemistry | Chemistry contexts, capability checks, Cantera oracle integration, native TChem models, and surface-kinetics routes are exposed through `PhysX.chemistry`. Native TChem/CUDA qualification and limitations are described in the chemistry guide. Mechanism data is supplied by the application. |
| WebGPU and rendering | `PhysX.graphics` resolves shared devices and builds the Three.js WebGPU renderer path. Physics and rendering resources have separate lifetimes; the render-interop guide describes ownership and copy/direct paths. |
| Lighting and optional graphics | Materials, lighting, effects, cascaded/contact shadows, atmosphere, clouds, path tracing, reconstruction, and denoising have dedicated namespaces. Optional dependencies and GPU support vary; consult each route status. |
| Geometry and navigation | Geometry utilities, visual BVH construction, mesh integrations, and a Recast navigation adapter support scene preparation and spatial queries. Visual BVHs are distinct from cooked physics colliders. |
| Animation | Skeleton, clip, controller/state-machine, IK, and retargeting routes help connect animated data to applications. Feature maturity is route-specific. |
| Audio and acoustics | Spatial audio, mixer buses, material presets, and geometric propagation routes are optional integrations; they do not replace general-purpose audio middleware. |
| Assets and streaming | Supported import/export, collider preparation, region providers, adaptive strictly lossless delivery, SHA-256 reconstruction checks, persistent caching, and interrupted-transfer recovery are available. HYPERSTREAM frame-pacing remains unqualified. |
| Authoring and diagnostics | Project persistence, editor transactions, entities, timeline checkpoints, WGSL structural checks, native discovery, and capability/telemetry reporting are grouped under their respective namespaces. |

The public surface is organized into three access levels:

- **SIMPLE:** concise common operations through `PhysX.simple`.
- **ADVANCED:** subsystem-specific methods and configuration through `PhysX.physics` and the flat or nested namespace aliases.
- **RAW:** lazy access to upstream modules through `PhysX.raw` when a stable facade does not cover the required function.

Use the [full SDK manual](DOCS.md) for the feature-by-feature guide, [API reference](docs/api-reference.md) for signatures, [backend matrix](docs/backend-matrix.md) for verified configurations, and [limitations](docs/limitations.md) before choosing a production route.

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