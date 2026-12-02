# PhysX-Web V0.1 — Genesis SDK

V0.1.0 is an early development pre-release. It is not production-ready V1.0. This GitHub pre-release provides an installable unified SDK package and records the exact boundaries of its current qualification.

## Included

- ESM package with strict TypeScript declarations and named exports for the unified `PhysX` facade, SIMPLE, ADVANCED, RAW, capability/API inventories, and optional subsystems.
- Packaged scalar PhysX WebAssembly glue/binary with automatic Node initialization. The clean packed-consumer gate verifies falling-body simulation, checkpoint restore, raycast, serialization and the 21 implemented scalar-WASM SIMPLE body-control operations.
- Browser WebGPU physics and graphics integrations with individual feature gates; capability reporting identifies unqualified routes.
- Lossless progressive asset delivery with persistent caching, worker decoding, download preemption, interruption-safe range resume, exact SHA-256 verification and fixed scheduling as the default.
- Selected fluid, thermochemistry, geometry, navigation, animation, audio/acoustics, rendering, lighting and project/editor APIs, each with the implementation and verification scope recorded in the API inventory and limitations.
- Two package examples, API documentation, license/provenance files, and bundled WASM/decoder/model assets required by the declared package.

## Verification for this release

The release build was checked with strict TypeScript, a fresh package build, package-structure verification, fresh tarball creation, and a clean offline consumer install. The Node consumer tests automatic WASM initialization and the public streaming controls. The shipped examples are run from the installed tarball. Windows Chrome/WebGPU and Node results are device/environment-specific; this is not broad platform qualification.

## Explicit limitations

- **M31.C remains PARTIAL.** The full SIMPLE API is incomplete: unified compound and mesh shape coverage, material friction/restitution, collision filtering, overlap queries and supported joints are not complete and qualified across backends.
- **WASM variants are qualified within a bounded Node fixture.** Scalar, SIMD128, pthread, and combined modules pass exact trajectory comparison. SIMD128 measured faster on the checked workload; pthread variants were slower and remain opt-in. Browser pthread execution still requires cross-origin isolation.
- **Native CUDA is not a packaged execution backend.** The public interface accepts an injected host; automatic native artifact loading and CUDA runtime/device qualification are not complete. No native artifact is bundled.
- **GPU telemetry is incomplete.** Reliable WebGPU timestamp-query and native CUDA timing/usage coverage is not provided for every subsystem.
- **Surface kinetics, a stable device-resident chemistry ABI, and supported atmospheric numerical controls are not implemented/qualified.** Gas-phase chemistry capability masks remain narrow and backend-specific.
- **Linux native/WASM package qualification is unavailable for this release.** WSL2 startup was denied in the current environment; bare-metal Linux is unqualified.
- **HYPERSTREAM frame-pacing qualification is incomplete.** Fixed scheduling is the default because adaptive scheduling was slower in the measured comparison. No maximum-frame-stall guarantee is made.
- The full legacy regression was not run. M33 remains deferred to V1.1.

Do not interpret an exported symbol, a declared capability, or a gate marker as hardware qualification. See `docs/limitations.md`, `docs/backend-matrix.md`, and `docs/api-reference.md` for route-level status.

## Installation

```sh
npm install physx-web@0.1.0
```

Requires Node.js 20+ for Node use. Browser WebGPU requires HTTPS or localhost and a compatible browser/device.

## Checksums

The `.tgz` and detached `.sha256` checksum are attached to the GitHub release. The GitHub release asset digest is the package identity to verify after download.
