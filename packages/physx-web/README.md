# PhysX-Web

**PhysX-Web V0.1 is an early development pre-release. It is not production-ready V1.0.** APIs, capability coverage, numerical qualification, and platform support are intentionally limited. Check the capability registry and limitations before relying on a subsystem.

PhysX-Web is a unified ESM SDK over NVIDIA PhysX and related real-time simulation and rendering systems. The `PhysX` facade offers three access levels: **SIMPLE** convenience methods, **ADVANCED** subsystem APIs, and **RAW** lazy access to upstream APIs. These routes share implementations; importing the root package does not eagerly load every optional engine.

## What is included

- **Rigid-body physics:** real upstream PhysX through scalar WebAssembly in Node and WebGPU compute paths in supported browsers. There is no JavaScript physics fallback. WebGPU support is experimental and only individually tested routes should be treated as verified.
- **Fluids and multiphysics:** FLIP/APIC fluid and solid coupling modules, custom WGSL kernels, deterministic recording, geometry, navigation, animation, and project/editor APIs. Feature availability varies by backend and is not a general accuracy or performance guarantee.
- **Thermochemistry:** gas-phase GRI-Mech 3.0 paths for WebGPU, WASM host, native CPU/GPU contracts, plus a Node-only Cantera oracle path. Surface kinetics is not implemented or advertised. Native CUDA chemistry has only narrow MX450 evidence and is not a supported general configuration.
- **Graphics and lighting:** WebGPU materials, lighting, rendering, path-tracing and post-processing integrations, plus selected real-frame verified effects. Hardware ray tracing, DLSS ray reconstruction, and AMD ray regeneration are unsupported.
- **Audio and acoustics:** browser Web Audio buses and selected propagation APIs. Steam Audio and effects that lack upstream support remain experimental or unavailable.
- **Geometry and animation:** mesh processing, BVH, skeleton/IK, and navigation integrations are optional and dependency-gated.
- **Lossless asset delivery:** progressive regions, exact SHA-256 verification, worker decoding, persistent cache, interruption recovery and urgent-request preemption. Fixed scheduling is the default. HYPERSTREAM frame-pacing qualification is incomplete; no streaming-stall guarantee is made.

## Architecture

```text
PhysX (SIMPLE | ADVANCED | RAW facade)
  ├─ physics sessions: WebGPU | scalar/SIMD/pthread WASM | injected native host
  ├─ multiphysics: fluids | chemistry | custom WGSL
  ├─ graphics: WebGPU renderer integrations and optional effects
  ├─ content: lossless delivery | verified cache | region providers
  └─ support: capability inventory | API inventory | typed errors
```

The facade reports backend selection and capabilities; it does not silently substitute a fake implementation. Native execution is supplied by an application host implementing the public native interface. The package does not install or auto-launch a CUDA runtime.

## Install

```sh
npm install physx-web@0.1.0
```

Node examples require Node.js 20 or later. Browser WebGPU requires a secure context (`https://` or `localhost`) and a browser/device exposing `navigator.gpu`.

## Quickstart (Node.js)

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

This uses the packaged upstream PhysX WASM binary; it does not require `wasmFactory`, `wasmBinary`, or an environment variable override. The matching runnable example is in [`examples/node-wasm-quickstart.mjs`](examples/node-wasm-quickstart.mjs).

## Backends and qualification

| Configuration | V0.1 status |
|---|---|
| Node 22 on Windows, scalar PhysX WASM | Clean packed-consumer physics gate passed |
| Chrome WebGPU on Intel gen-12lp integrated graphics | Selected browser demos and feature gates passed; not broad device qualification |
| WASM scalar / SIMD128 / pthread variants | Packaged; auto selects SIMD128 where supported, scalar remains the fallback |
| Native CPU / CUDA artifacts | No distributable native artifact in this package; injected host interface only |
| Debian WSL2 / bare-metal Linux | Not qualified for this release; current execution environment denied WSL startup |
| Intel Iris Xe / NVIDIA MX450 GPU performance | Not generally qualified; M31.B remains partial and the MX450 gate is unavailable |

The API inventory and [`docs/limitations.md`](docs/limitations.md) distinguish verified routes from exposed, experimental, raw, unsupported, and deferred routes. A symbol being present does not imply that its backend or hardware has been qualified.

### Selecting WASM variants

`wasmVariant: "auto"` selects SIMD128 when supported and otherwise selects scalar. To choose a specific module, use `"scalar"`, `"simd128"`, `"threaded"`, or `"simd128-threaded"`. Set `wasmWorkerCount` to request a bounded PhysX dispatcher pool; auto mode chooses the combined module when SIMD and threads are available, or threaded scalar otherwise. `wasmFactory` remains the highest-priority override. Explicit variants fail closed if unsupported or missing. Browser threads require `SharedArrayBuffer` and cross-origin isolation (COOP/COEP); without it, select a zero-worker variant. The SDK never silently ignores an explicit worker request.

All four modules preserve exact state for the 48-body, 240-step Node trajectory (SHA-256 `3867fae7c3ce62f47a0aa90398ecc80d820e3f7d70cc4edeed598a2e209f9744`). Eleven counterbalanced rounds measured median step times of 0.346 ms scalar, 0.242 ms SIMD128, 0.662 ms with two workers, and 0.552 ms combined. SIMD128 was about 30% faster in this fixture; threading added overhead here. Hardware and scene-specific benchmarking is still required before opting in to threads.

## Documentation and examples

Start with [`docs/README.md`](docs/README.md), [`docs/installation.md`](docs/installation.md), [`docs/quickstart.md`](docs/quickstart.md), [`docs/api-reference.md`](docs/api-reference.md), and [`docs/backend-matrix.md`](docs/backend-matrix.md). Runnable package examples are under [`examples/`](examples/).

## Development

From `packages/physx-web`:

```sh
npm ci
npm run typecheck
npm run build
npm run verify
node scripts/verify-node-wasm.mjs
```

The package build emits ESM JavaScript and TypeScript declarations, copies the required WASM and decoder assets, and verifies export targets. Release checks also create a fresh tarball and install it into a clean consumer.

## Roadmap

V0.1 focuses on a coherent package boundary and a small set of tested paths. Follow-on work is expected to complete more SIMPLE shapes/queries/joints, platform-specific WASM and native qualification, GPU telemetry, device-resident chemistry, surface kinetics, and numerical controls. M31.B frame pacing remains open. M33 is deferred to V1.1. Unqualified features remain explicitly unsupported or experimental until independently verified.

## Acknowledgements

PhysX-Web builds on NVIDIA PhysX and community/upstream projects including Three.js, Cantera, TChem, Tines, Draco, Basis Universal, Meshoptimizer, and the WebGPU graphics and chemistry ecosystem. See [`LICENSE.md`](LICENSE.md), [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), and the per-component notices for license and provenance details.
