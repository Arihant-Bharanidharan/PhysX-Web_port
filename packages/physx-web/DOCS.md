# PhysX-Web SDK manual

PhysX-Web is an early development ESM SDK that routes physics and related systems through one TypeScript facade. Version 0.1.1 is not production-ready V1.0. The facade unifies the APIs; it does not make every backend or subsystem available on every platform.

## Install

The package is published as physx-web on the npm registry. Node.js 20 or newer is required.

    npm install physx-web@0.1.1

Bun installs the same npm package:

    bun add physx-web@0.1.1

Both package managers resolve the npm registry package. The SDK is ESM; use import syntax. CommonJS require is not supported.

For a source checkout, install Git LFS before cloning so the repository's tracked large files are available. In either checkout or the buildable source archive, run these commands from packages/physx-web:

    npm ci --legacy-peer-deps
    npm run typecheck
    npm run build

Use the legacy peer resolution flag because optional Three.js integrations currently declare peer ranges that conflict with the pinned Three.js version. The source build emits JavaScript and declarations and copies the committed runtime assets. Native addons are separately built artifacts; see docs/native-guide.md.

## First simulation

This Node example uses the real packaged PhysX WebAssembly module. It creates a world, adds a floor and dynamic sphere, advances fixed simulation steps, reads the resulting state, and releases resources.

    import { PhysX } from "physx-web";

    const world = await PhysX.simple.createWorld({
      backend: "wasm",
      gravity: [0, -9.81, 0],
    });

    try {
      await PhysX.simple.addGround(world);
      const sphere = await PhysX.simple.addSphere(world, {
        position: [0, 3, 0],
        radius: 0.5,
        mass: 1,
      });

      for (let i = 0; i < 120; i += 1) {
        await PhysX.simple.step(world, 1 / 60);
      }

      const bodies = await PhysX.simple.getBodies(world);
      console.log(bodies.find((body) => body.id === sphere.id));
    } finally {
      await PhysX.simple.dispose(world);
    }

Runnable copies are in examples/node-wasm-quickstart.mjs. The package also exports version, discoverBackends, createPhysics, and getCapabilities from the root entrypoint.

## Unified API access

The SDK has three access tiers. Their property names in JavaScript are lowercase.

| Tier | Entry | Use |
|---|---|---|
| Simple | PhysX.simple | Common physics operations with direct methods and defaults. |
| Advanced | PhysX.physics and the flat subsystem namespaces | Session configuration and specific physics, graphics, chemistry, streaming, asset, audio, geometry, animation, and authoring routes. |
| Raw | PhysX.raw | Lazy access to upstream modules where a stable wrapper is not available. |

PhysX.access.simple, PhysX.access.advanced, and PhysX.access.raw expose the same access groups for tooling that wants an explicit tier. Nested namespace paths are aliases of the same frozen routes, not separate physics engines or duplicate implementations.

Common PhysX.simple routes include:

- createWorld, addGround, addBox, addSphere, addCapsule, addTriangleMesh, addConvexMesh, and addCompound.
- step, getBodies, setTransform, setVelocity, apply forces and impulses, sleep/wake, and body controls when the chosen backend implements them.
- createMaterial, setMaterial, setCollisionFilter, overlapSphere, raycast, raycastBatch, and sweepSphere.
- fixed and revolute joint creation, configuration, queries, and destruction.
- chemistry.native and chemistry.surface factories.
- render and lighting helpers.

A route can be exposed in TypeScript while unsupported by the selected backend. A missing operation fails with a capability error; it is never replaced by a JavaScript physics approximation. PhysX.simple.supported(session) lists supported body-control methods for a session.

For compound and mesh descriptors, material/filter/query types, joints, rendering, solver controls, and route-by-route signatures, see docs/api-reference.md and docs/examples.md.

## Backend selection and capability checks

Discover candidates before choosing a backend:

    import { discoverBackends, getCapabilities } from "physx-web";

    const reports = await discoverBackends();
    console.log(reports);
    console.log(getCapabilities());

Backend selections include auto, webgpu, wasm, and native. An explicit backend request fails with BackendUnavailableError if that backend cannot initialize; it does not silently switch to another one. Query the API inventory from physx-web/api-inventory and read each route's exposure and verification status before depending on it.

In Node.js, the package attempts automatic native addon discovery when the native route is selected; PhysicsOptions.nativeHost remains an advanced override. WASM is the portable route. The package's Linux x64 native addon qualification is limited to Debian 12 in WSL2, Node.js 22.4, and the documented MX450/CUDA configuration. This does not qualify bare-metal Linux or other drivers, GPUs, operating systems, or Node ABIs.

WASM variants can be selected through wasmVariant using auto, scalar, simd128, threaded, or simd128-threaded. wasmWorkerCount controls the bounded dispatcher pool. Browser-threaded WASM requires SharedArrayBuffer and cross-origin isolation (COOP/COEP). SIMD and threaded fixture measurements are workload-specific, not general performance guarantees.

## Browser rendering

Use a secure origin: HTTPS or localhost. Browser WebGPU also requires navigator.gpu and a compatible adapter. Import only the modules needed by the page; optional integrations are loaded lazily.

A shared GPU device can be resolved and supplied to the convenience renderer:

    import { PhysX } from "physx-web";

    const canvas = document.querySelector("canvas");
    const shared = await PhysX.graphics.resolveSharedDevice();
    const renderer = await PhysX.simple.render(canvas, shared.device);

    // Add a Three.js scene and camera using your renderer integration.
    // Dispose renderer and session resources when the page is torn down.

The renderer helper creates a Three.js WebGPU renderer. A physics session and a renderer are separate resources; applications own their lifecycle. See docs/render-interop.md and examples.md for supported direct/copy paths and device ownership rules.

## Optional subsystem APIs

The package root facade exposes the following principal groups. Consult the API inventory and capability registry for exact routes and evidence.

| Group | Facade |
|---|---|
| Rigid physics, collision, joints, vehicles, characters, particles, deformables, destruction, fluids | PhysX.physics, PhysX.rigid, PhysX.collision, PhysX.joints, PhysX.vehicles, PhysX.characters, PhysX.particles, PhysX.deformables, PhysX.destruction, PhysX.fluids |
| Chemistry and thermochemistry | PhysX.chemistry; see docs/chemistry-guide.md |
| Rendering, lighting, effects, path tracing, reconstruction, shadows, atmosphere, clouds | PhysX.graphics and the corresponding top-level namespaces |
| Geometry, BVH, navigation, animation | PhysX.geometry, PhysX.navigation, PhysX.animation |
| Spatial audio and acoustics | PhysX.audio, PhysX.acoustics |
| Asset I/O and lossless streaming | PhysX.assets, PhysX.streaming |
| Project, editor, timeline, kernels, diagnostics, native discovery | PhysX.project, PhysX.editor, PhysX.timeline, PhysX.kernels, PhysX.diagnostics, PhysX.native |

Subsystem presence is not a platform support guarantee. Optional dependencies may not be installed; GPU APIs require a browser/device; some paths remain experimental, unqualified, unsupported, or status-only.

## Lossless asset delivery

The asset-delivery path preserves canonical asset bytes, uses SHA-256 verification, supports persistent cache and interrupted-transfer recovery, and has developer controls for scheduling and priority. Compression is reversible. Fixed scheduling remains the default. HYPERSTREAM frame-pacing qualification is incomplete; no streaming frame-stall guarantee is made. Do not treat a small fixture's transferred-byte count as proof of a production game workload.

See docs/limitations.md for qualification boundaries and THIRD_PARTY_NOTICES.md for redistribution and attribution details.

## Example imports

The package export map includes:

- physx-web for the unified facade and primary physics API.
- physx-web/advanced, physx-web/sdk, and physx-web/scene-config for advanced routes.
- physx-web/chemistry and physx-web/capabilities for chemistry and capability inspection.
- physx-web/api-inventory for machine-readable route status.
- physx-web/rendering, physx-web/lighting, physx-web/materials, physx-web/effects, and graphics-focused optional modules.
- physx-web/assets, physx-web/geometry, physx-web/navigation, physx-web/animation, physx-web/audio, and physx-web/acoustics.
- physx-web/project and physx-web/editor for authoring and editor integrations.

The full export map is in package.json. Generated .d.ts files ship with the package and are the authoritative TypeScript signatures.

## Troubleshooting

- Backend unavailable: call discoverBackends and use a backend reported available; avoid requesting a GPU backend on a system without it.
- Browser WASM threads unavailable: configure COOP and COEP response headers or choose scalar/SIMD WASM.
- Browser WebGPU unavailable: serve from HTTPS or localhost and check adapter/browser support.
- Native addon load error: check the qualified Linux x64 environment and required system runtime libraries; use WASM where native requirements are absent.
- Missing optional module: install the corresponding optional package and consult its upstream terms; module presence does not imply route qualification.
- Stale body handle: reacquire handles after topology changes and respect each handle's generation.

## Legal and upstream acknowledgements

See THIRD_PARTY_NOTICES.md and LICENSES/ for redistribution terms, notices, and upstream project credits. Mechanism datasets are not bundled; users provide data and must confirm its license. PhysX-Web is not endorsed by NVIDIA, Sandia National Laboratories, Cantera, or other upstream projects.
