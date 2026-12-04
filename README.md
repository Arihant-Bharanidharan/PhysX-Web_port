# PhysX-Web — Genesis SDK

**V0.1.0 is an early public development pre-release, not a production-ready V1.0.** The GitHub pre-release contains the installable ESM SDK and its exact declarations, WASM assets, release notes, checksums, and build provenance. This version is distributed through GitHub Releases; it is **not published to npm**.

PhysX-Web combines NVIDIA PhysX with browser and Node access through one TypeScript SDK. The `PhysX` facade exposes `SIMPLE`, `ADVANCED`, and lazy `RAW` access. Capability and API inventories distinguish implemented routes from routes actually verified on a specific backend.

## Install the release package

Download and verify the tarball before installing it:

```sh
curl -L -o physx-web-0.1.0.tgz https://github.com/Arihant-Bharanidharan/PhysX-Web_port/releases/download/v0.1.0/physx-web-0.1.0.tgz
curl -L -o SHA256SUMS.txt https://github.com/Arihant-Bharanidharan/PhysX-Web_port/releases/download/v0.1.0/SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt
npm install ./physx-web-0.1.0.tgz
```

The package requires Node.js 20 or later. For the API overview and copyable recipes, see [`packages/physx-web/docs/README.md`](packages/physx-web/docs/README.md) and [`packages/physx-web/docs/quickstart.md`](packages/physx-web/docs/quickstart.md).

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

This uses the real packaged PhysX WASM runtime. It does not require a custom loader, `wasmBinary`, or a JavaScript physics fallback. A runnable version is in [`packages/physx-web/examples/node-wasm-quickstart.mjs`](packages/physx-web/examples/node-wasm-quickstart.mjs).

## Architecture

```text
                         PhysX unified facade
                      SIMPLE | ADVANCED | RAW
                                  |
          +-----------------------+-----------------------+
          |                       |                       |
      PhysX C ABI             WebGPU compute       Browser rendering
          |                       |                       |
  scalar/SIMD/threaded       fluid and chemistry   lighting and effects
        WASM                 backend-specific       optional integrations
          |
  optional Node native CPU/CUDA add-ons (platform-specific)
                                  |
       lossless assets | verified cache | streamed M29 regions
```

The repository also contains the upstream PhysX source tree, integration code, tests, examples, and development tooling. Optional subsystems load lazily; inclusion in the API does not imply that every route is qualified.

## What is included

- **Physics:** real upstream PhysX through WebAssembly, selected WebGPU paths, and optional Node native addons. There is no JavaScript physics substitute.
- **WASM:** scalar, SIMD128, threaded, and combined modules. A bounded Node trajectory fixture preserved an exact state hash across the variants; SIMD128 was faster in that fixture and threaded modes were slower, so configure variants against your workload. Browser threads require cross-origin isolation.
- **Multiphysics:** FLIP/APIC and other exposed solver routes, with support and evidence recorded per API and backend.
- **Thermochemistry:** backend-specific gas-phase chemistry, Node Cantera oracle operations, native CPU TChem SimpleSurface, and a versioned CUDA device-buffer route. CUDA surface kinetics and browser surface kinetics are unsupported.
- **Graphics, geometry, audio, and animation:** WebGPU rendering integrations, selected effects, mesh/navigation/animation APIs, browser audio, and optional upstream modules. Read the route-level inventory before relying on a feature.
- **Lossless asset delivery:** SHA-256 verified canonical assets, progressive regions, persistent caching, worker decoding, interrupted-transfer recovery, and request preemption. Fixed scheduling remains the default; HYPERSTREAM frame-pacing qualification is incomplete.

## Tested configurations

| Configuration | Evidence and boundary |
|---|---|
| Node.js 22.4 on Windows, scalar PhysX WASM | Fresh packed-consumer simulation and package gates passed. This is not a claim for every Windows/Node combination. |
| Debian 12 under WSL2, Node.js 22.4, Linux x64 | Committed-source native CPU and scalar WASM builds executed. A fresh packaged consumer loaded the native PhysX CUDA addon and ran on an NVIDIA MX450, driver 617.14, compute capability 7.5; TChem CPU surface, CUDA buffers, and CUDA-event timing gates passed. |
| Chrome WebGPU on one Intel Gen12LP integrated adapter | Selected browser feature and rendered-frame gates passed; no broad Intel or browser qualification is implied. |
| Bare-metal Linux, Linux browser WebGPU, macOS, other Node ABIs, and other GPU/driver combinations | Unqualified. The WSL2 results do not qualify bare-metal Linux. |

The targeted SIMD/threaded trajectory fixture is not a general performance guarantee. Native addons included in this package are Linux x64 artifacts whose runtime qualification is limited to the WSL2 configuration above. Applications should use capability discovery and explicitly request only routes available in their environment.

## Release status

- M31.A and M31.C passed within their documented qualification scope.
- M31.B HYPERSTREAM and M32 remain **PARTIAL**. In particular, no streaming frame-stall threshold is guaranteed.
- The full legacy regression was not run.
- M33 is deferred to V1.1.

See [`packages/physx-web/docs/backend-matrix.md`](packages/physx-web/docs/backend-matrix.md), [`packages/physx-web/docs/limitations.md`](packages/physx-web/docs/limitations.md), and [`packages/physx-web/RELEASE_NOTES_v0.1.0.md`](packages/physx-web/RELEASE_NOTES_v0.1.0.md). License and component provenance is documented in [`packages/physx-web/THIRD_PARTY_NOTICES.md`](packages/physx-web/THIRD_PARTY_NOTICES.md). The upstream PhysX source is distributed under the included NVIDIA BSD-3-Clause license.

## Development

From `packages/physx-web`:

```sh
npm ci
npm run typecheck
npm run build
npm run verify
```

For source-checkout work with large upstream files, install Git LFS before cloning:

```sh
git lfs install
git clone https://github.com/Arihant-Bharanidharan/PhysX-Web_port.git
```

The package-specific instructions are in [`packages/physx-web/docs/installation.md`](packages/physx-web/docs/installation.md) and [`packages/physx-web/docs/native-guide.md`](packages/physx-web/docs/native-guide.md). Contributions should follow [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Acknowledgements

PhysX-Web builds on NVIDIA PhysX and upstream projects including Three.js, Cantera, TChem, Tines, Draco, Basis Universal, Meshoptimizer, and the WebGPU ecosystem. See the included third-party notices and licenses for the components redistributed by V0.1.0.
