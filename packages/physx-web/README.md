# PhysX-Web — Genesis SDK

**Version 0.1.0 is an early public development pre-release, not a production-ready V1.0.** It is distributed as a GitHub Release tarball; this version has not been published to the npm registry.

PhysX-Web is an ESM TypeScript SDK for NVIDIA PhysX and selected real-time simulation and rendering systems. The unified `PhysX` facade provides `SIMPLE`, `ADVANCED`, and lazy `RAW` access. Backend capability and API registries report both exposure and verification status.

## Install

Download the tarball and `SHA256SUMS.txt` from the [v0.1.0 GitHub pre-release](https://github.com/Arihant-Bharanidharan/PhysX-Web_port/releases/tag/v0.1.0), verify its checksum, then install the local tarball:

```sh
sha256sum -c SHA256SUMS.txt
npm install ./physx-web-0.1.0.tgz
```

Node.js 20 or newer is required. Browser WebGPU requires HTTPS or `localhost`, a browser that exposes `navigator.gpu`, and a compatible adapter.

## Quickstart

```js
import { PhysX } from "physx-web";

const world = await PhysX.simple.createWorld({ backend: "wasm" });
await PhysX.simple.addGround(world);
const ball = await PhysX.simple.addSphere(world, {
  position: [0, 3, 0], radius: 0.5, mass: 1,
});
for (let i = 0; i < 120; i += 1) await PhysX.simple.step(world, 1 / 60);
console.log((await PhysX.simple.getBodies(world)).find((body) => body.id === ball.id));
await PhysX.simple.dispose(world);
```

This runs the packaged upstream PhysX WASM runtime without a custom `wasmFactory` or `wasmBinary`. See [`examples/node-wasm-quickstart.mjs`](examples/node-wasm-quickstart.mjs) for the runnable example.

## Backend qualification

| Configuration | V0.1 evidence |
|---|---|
| Windows Node.js 22.4, scalar WASM | Fresh packed-consumer simulation and targeted package gates passed. |
| Debian 12 in WSL2, Node.js 22.4, Linux x64 | Committed-source native CPU and scalar WASM builds executed. On an NVIDIA MX450 (driver 617.14, compute capability 7.5), the fresh package consumer auto-loaded native PhysX CUDA and passed simulation/checkpoint restore; TChem CPU surface, CUDA device-buffer parity, transfer accounting, and CUDA-event timing gates passed. |
| Chrome WebGPU on one Intel Gen12LP integrated adapter | Selected WebGPU feature and rendered-frame tests passed; this is not broad hardware qualification. |
| Bare-metal Linux, Linux browser WebGPU, macOS, other Node ABIs, and other GPU/driver combinations | Not qualified. WSL2 results do not qualify bare-metal Linux. |

The tarball includes Linux x64 Node native addons. Their verified runtime scope is the WSL2 configuration above; the package does not claim general bare-metal or cross-platform native support. WASM remains the portable path.

### WASM variants

`wasmVariant: "auto"` selects SIMD128 when supported and otherwise scalar. Explicit variants are `"scalar"`, `"simd128"`, `"threaded"`, and `"simd128-threaded"`; `wasmWorkerCount` controls the bounded PhysX dispatcher pool. Explicit requests fail closed when a requested variant is unsupported or absent. Browser threads require `SharedArrayBuffer` and cross-origin isolation (COOP/COEP).

The 48-body, 240-step Node fixture produced the same exact state hash for scalar, SIMD128, two-worker threaded, and combined modules: `3867fae7c3ce62f47a0aa90398ecc80d820e3f7d70cc4edeed598a2e209f9744`. Eleven counterbalanced runs measured median step times of 0.346 ms (scalar), 0.242 ms (SIMD128), 0.662 ms (two workers), and 0.552 ms (combined). This fixture measured SIMD128 about 30% faster; threads were slower in this workload. These values are not general performance guarantees.

## Subsystems

- **Physics:** upstream PhysX through real WASM, selected WebGPU routes, or optional Node native addons. No JavaScript simulation fallback is used.
- **Multiphysics and thermochemistry:** exposed FLIP/APIC and solver APIs; gas-phase chemistry with caller-supplied mechanisms; Node Cantera oracle routes (no mechanism dataset is bundled); native CPU TChem SimpleSurface and the versioned CUDA device-buffer ABI. Surface execution on CUDA, WebGPU, and WASM is unsupported.
- **Graphics and geometry:** WebGPU rendering/lighting integrations, selected effects, mesh processing, BVH, navigation, and animation APIs. Each API's inventory status defines the tested claim.
- **Audio and acoustics:** browser Web Audio and selected propagation APIs; optional modules remain experimental or unavailable where upstream support is absent.
- **Lossless asset delivery:** canonical SHA-256 verification, progressive regions, persistent cache, worker decoding, interrupted-transfer recovery, and preemption. Fixed scheduling is the default. HYPERSTREAM frame-pacing qualification remains incomplete; no frame-stall guarantee is made.

## Documentation

Start at [`docs/README.md`](docs/README.md). Key references include the [quickstart](docs/quickstart.md), [API reference](docs/api-reference.md), [backend matrix](docs/backend-matrix.md), [limitations](docs/limitations.md), [native guide](docs/native-guide.md), and [chemistry guide](docs/chemistry-guide.md). Examples are under [`examples/`](examples/).

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run verify
```

Release validation uses a fresh tarball and an installed clean consumer. Native addons are optional build artifacts and can be rebuilt from the committed sources using the instructions in [`docs/native-guide.md`](docs/native-guide.md). Do not infer support from a symbol or binary's presence; consult the registries and limitations.

## License and notices

See [`LICENSE.md`](LICENSE.md), [`LICENSES/`](LICENSES/), and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for package and redistributed component terms and provenance. The upstream PhysX sources retain NVIDIA's BSD-3-Clause license.
