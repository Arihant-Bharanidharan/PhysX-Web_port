# PhysX-Web SDK documentation

PhysX-Web is an early development TypeScript SDK that places physics, multiphysics, graphics, and related tools behind one facade. Begin with [DOCS.md](../DOCS.md) for the feature catalog and supported usage patterns. The API is capability-reported: a namespace or exported function is not a promise that every backend implements it.

## Start here

- [SDK manual](../DOCS.md): installation, access tiers, subsystem catalog, backend discovery, rendering, assets, errors, and support limits.
- [Quickstart](quickstart.md): discover backends, create a session, add bodies, step, query, checkpoint, serialize, and dispose.
- [Examples](examples.md): copyable examples for rigid-body simulation, raycasts, checkpointing, WebGPU scenes, chemistry checks, and editor use.
- [Installation](installation.md): Node/browser requirements, native add-ons, and package exports.

## API contracts and support

- [API reference](api-reference.md): shared types, the unified `PhysX` facade, aliases, session methods, and status vocabulary.
- [Backend matrix](backend-matrix.md): backend choices, WASM variants, available configurations, and qualification boundaries.
- [Limitations](limitations.md): explicit unsupported routes and release-level constraints.
- [Troubleshooting](troubleshooting.md): initialization errors, unavailable backends, threading requirements, handles, and recovery steps.

## Subsystem guides

- [Advanced solvers](https://github.com/Arihant-Bharanidharan/PhysX-Web_port/blob/main/packages/physx-web/docs/advanced-solvers.md): extended scenes, solver routes, fluids, recording, and supporting subsystems.
- [Chemistry](chemistry-guide.md): Cantera/TChem routes, capability checks, surface kinetics, device buffers, and user-provided mechanisms.
- [Native runtime](native-guide.md): automatic Node host discovery, lifecycle, runtime libraries, and qualified platform scope.
- [Render interop](render-interop.md): shared WebGPU device, direct versus copy paths, ownership, and disposal.
- [Custom WGSL kernels](https://github.com/Arihant-Bharanidharan/PhysX-Web_port/blob/main/packages/physx-web/docs/custom-wgsl.md): kernel creation, structural validation, binding, and capability evidence.
- [Editor](https://github.com/Arihant-Bharanidharan/PhysX-Web_port/blob/main/packages/physx-web/docs/editor-guide.md): generation-aware handles, transactions, undo/redo, and documents.
- [Serialization](https://github.com/Arihant-Bharanidharan/PhysX-Web_port/blob/main/packages/physx-web/docs/serialization.md): snapshots, checkpoints, recordings, editor documents, and compatibility rules.

## Feature-specific references

The GitHub source tree also contains implementation notes for asset delivery, lighting/animation, path tracing, rendering, audio/project/editor, geometry/navigation, graphics presets, acoustic propagation, and Linux qualification. These pages explain the bounded routes behind the public API; they are not claims that every route is supported on every device. The machine-readable inventory shipped as `physx-web/api-inventory` remains the route-level reference.

## Choosing a route

1. Use `discoverBackends()` and `getCapabilities()` before selecting a backend.
2. Start with `PhysX.simple` for common rigid-body work.
3. Use a subsystem namespace when the task needs a specialized route such as fluids, chemistry, animation, or streaming.
4. Check the route's inventory status and tested configuration before depending on it.
5. Use `PhysX.raw` only when an upstream interface is required and no stable facade route covers the task.
6. Dispose sessions and owned subsystem resources when finished.

See [third-party notices](../THIRD_PARTY_NOTICES.md) and [licenses](../LICENSES/) for upstream credit and redistribution terms. PhysX-Web does not imply endorsement by NVIDIA or other upstream projects.