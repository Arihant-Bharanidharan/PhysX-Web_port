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

## Feature guide: what each subsystem does

The unified facade groups related systems under one `PhysX` object. Namespaces make the code discoverable; they do not promise that every route is implemented by every backend. The API inventory and capability report are the source of truth for a particular function, device, and platform.

| Feature area | Main entry points | What you can do | Important boundary |
|---|---|---|---|
| Runtime and backend discovery | `version`, `discoverBackends`, `createPhysics`, `getCapabilities`, `PhysX.physics` | Inspect candidate runtimes, choose `auto`, `webgpu`, `wasm`, or `native`, create a physics session, and read the selected backend report. | Explicit backend selection fails if initialization is unavailable; it does not silently fall back. |
| SIMPLE physics | `PhysX.simple` | Create a world; add box, sphere, capsule, ground, triangle-mesh, convex-mesh, and compound bodies; set transforms and velocities; apply forces and impulses; step; read state; dispose. | The common route is portable through scalar WASM. Check `PhysX.simple.supported(session)` for session-specific controls. |
| Collision and constraints | `PhysX.collision`, `PhysX.joints`, `PhysX.simple` | Set material and collision-filter data; run raycasts, batched raycasts, sphere-overlap and sphere-sweep queries; create and inspect fixed or revolute joints. | Queries and joint operations are backend-dependent. Use capability errors and the route inventory rather than assuming parity. |
| Advanced rigid-body systems | `PhysX.rigid`, `PhysX.vehicles`, `PhysX.characters`, `PhysX.particles` | Reach specialized rigid-body lifecycle operations, vehicle and character controllers, and particle-system routes. | These are separate advanced routes; exposure does not mean they run on every backend. |
| Deformables and destruction | `PhysX.deformables`, `PhysX.destruction` | Reach deformable/FEM and destruction integration routes where their upstream implementation and selected backend are available. | Qualification and supported operations vary. Consult each route's status before use. |
| Fluid simulation | `PhysX.fluids` | Create the M30 sparse-fluid world and access its Navier–Stokes-based FLIP/APIC simulation and numerical-reference routes. | This is a specialized solver path, not a guarantee of general fluid support on every device. Keep the solver configuration and measured workload in view. |
| Chemistry and thermochemistry | `PhysX.chemistry` | Query chemistry capabilities, create supported chemistry contexts, evaluate surface-kinetics routes, and use the native TChem model and device-buffer APIs where qualified. | Native TChem CPU/surface and CUDA device-buffer qualification is limited to the documented Debian 12 WSL2/MX450 setup. Browser/WASM surface chemistry is unsupported. Mechanism files are supplied by the application. |
| WebGPU rendering and interop | `PhysX.graphics`, `PhysX.simple.render` | Resolve or share a GPU device, create the Three.js WebGPU renderer, create camera helpers, and connect rendering resources using the documented direct or copy path. | Requires a secure browser origin, WebGPU, a compatible adapter, and explicit resource ownership. Rendering and physics sessions have separate lifecycles. |
| Materials, lighting, and effects | `PhysX.materials`, `PhysX.lighting`, `PhysX.effects`, `PhysX.cinematic`, `PhysX.contactShadows` | Configure PBR-oriented materials, lighting controls, effects, cascaded shadows, and contact-shadow helpers. | Optional graphics integrations and individual effects have different evidence levels and adapter requirements. |
| Path tracing and reconstruction | `PhysX.pathtracing`, `PhysX.reconstruction`, `PhysX.oidn` | Access the optional compute path-tracing pipeline, reconstruction and denoising interfaces, and OIDN-related routes. | These are optional advanced graphics paths; do not infer that every denoiser or feature runs on a given browser GPU. Unsupported telemetry remains unavailable rather than being estimated. |
| Atmosphere and clouds | `PhysX.atmosphericTransport`, `PhysX.volumetricClouds` | Configure atmospheric transport/scattering and volumetric-cloud integrations for a renderer. | These optional rendering routes need compatible GPU resources and their optional package dependencies. |
| Geometry and navigation | `PhysX.geometry`, `PhysX.navigation` | Create geometry utilities, build a visual BVH, use optional mesh-processing routes, and connect the Recast navigation adapter. | A visual BVH or navigation descriptor is not a cooked PhysX collider. Use `PhysX.assets.cookColliders` for supported collider preparation and verify that route separately. |
| Animation | `PhysX.animation` | Work with skeletons, clips, controller/state-machine routes, inverse kinematics, and retargeting helpers. | Each animation route has its own inventory status; this package does not promise full DCC or game-engine feature parity. |
| Audio and acoustics | `PhysX.audio`, `PhysX.acoustics` | Create spatial-audio routes and mixer buses, inspect acoustic material presets, and evaluate geometric sound-propagation helpers. | Optional audio integrations may require their own packages and browser audio support. They are not a replacement for a complete DAW or audio middleware. |
| Assets and streaming | `PhysX.assets`, `PhysX.streaming` | Load/export supported assets, prepare colliders, apply adaptive lossless delivery, stream regions, use providers and persistent caches, and inspect delivery telemetry. | Canonical bytes are integrity-checked and delivery is reversible. HYPERSTREAM frame-pacing is not qualified; no bound on streaming-induced frame stalls is promised. |
| Authoring and replay | `PhysX.project`, `PhysX.editor`, `PhysX.entities`, `PhysX.timeline` | Store project data, work with generation-aware entities and editor transactions, use undo/redo, create timeline checkpoints, and serialize supported documents. | Persistence and scene documents are versioned formats; see the serialization and editor guides before relying on long-term compatibility. |
| Kernels, native hosts, and diagnostics | `PhysX.kernels`, `PhysX.native`, `PhysX.diagnostics` | Access the WGSL kernel engine and structural checks, discover native CPU/CUDA hosts, create native sessions, and inspect capability/telemetry reports. | Kernel creation is not a guarantee of device execution. Native add-ons need their matching OS, Node ABI, runtime libraries, and hardware. |
| Raw upstream access | `PhysX.raw`, `PhysX.access.raw` | Lazily load an upstream module when the stable facade does not expose the needed route. | Raw objects retain upstream API and lifecycle semantics. Prefer the typed facade when it covers your use case. |

### Read capability and qualification status

The machine-readable `API_INVENTORY_ENTRIES` export gives each route an exposure level, status, and supporting evidence. The statuses are `VERIFIED CALLABLE`, `EXPOSED BUT NOT FULLY QUALIFIED`, `RAW UPSTREAM ACCESS`, `EXPERIMENTAL`, `MISSING BINDING`, `BACKEND UNSUPPORTED`, `NOT INTEGRATED`, and `V2 DEFERRED`. A verified gate supports only the route and configuration it actually exercised; it is not a blanket promise for other hardware or operating systems. See [the API reference](docs/api-reference.md), [backend matrix](docs/backend-matrix.md), and [limitations](docs/limitations.md).

### A typical application flow

1. Call `discoverBackends()` and inspect `getCapabilities()` before selecting a route.
2. Create a physics session or `PhysX.simple` world with explicit gravity, backend, and deterministic settings appropriate for your application.
3. Create bodies and materials, then step at a fixed simulation interval. Keep simulation state authoritative in the physics session.
4. Create rendering separately. Resolve a shared WebGPU device only when using the documented renderer/interop path; otherwise keep GPU resources owned by their creator.
5. Use route-level capability checks for specialized systems such as chemistry, fluids, audio, navigation, or asset delivery.
6. Dispose worlds, sessions, renderers, workers, caches, and subsystem handles when their owners shut down.

The routes do not silently substitute JavaScript physics for a missing native, WASM, or GPU operation. `CapabilityError` and `BackendUnavailableError` indicate that the requested path cannot be honored.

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
