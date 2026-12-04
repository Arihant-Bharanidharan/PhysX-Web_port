# Native guide

## Packaged Node host and advanced injection

In Node, `backend: "native"` automatically tries the packaged CUDA addon and then
the packaged CPU addon. It does not start an external process or install a
runtime. A supplied `nativeHost` takes precedence and remains available as an
advanced override. Browsers have no native-addon loader and require an injected
host. To provide one:

```ts
import { createPhysics, type NativePhysicsHost } from "physx-web";

const nativeHost: NativePhysicsHost = {
  readonly kind: "native-cuda",

  getCapabilities() {
    return myNativeModule.queryCapabilities(); // structurally a BackendCapabilitiesLike
  },

  async createWorld({ gravity }) {
    return myNativeModule.createWorld(gravity); // opaque native handle (number)
  },

  async step(world, dt) {
    myNativeModule.step(world, dt);
  },

  async destroyWorld(world) {
    myNativeModule.destroyWorld(world);
  },

  async raycast(world, from, to) {
    return myNativeModule.raycast(world, from, to); // QueryHit | null
  },

  async getBodies(world) {
    return myNativeModule.getBodies(world); // BodyState[]
  },
};

const physics = await createPhysics({ backend: "native", nativeHost });
console.log(physics.backend); // "native-cuda"
```

`raycast` and `getBodies` are optional; omit them if your host does not implement
scene queries or body enumeration. Every method may return a promise or a value.

## Lifecycle rules

- `createWorld` returns an opaque numeric handle. `destroyWorld` must be paired with
  it; `physics.dispose()` drives that teardown through the host.
- The `gravity` passed to `createWorld` comes from `PhysicsOptions.gravity`.
- An explicit `"native"` request without a usable packaged Node addon or injected
  `nativeHost` throws rather than selecting a different backend.
- In Node, automatic discovery tries CUDA first and uses the CPU addon only when
  CUDA cannot initialize. The selected `physics.backend` is reported to the caller.
- No browser-side CUDA execution exists. Browser native code must be supplied by
  an injected host.

## Capabilities

`getCapabilities()` on the host returns `BackendCapabilitiesLike`. The shared
`BackendKind` values are `"cpu-wasm"`, `"native-cpu"`, `"native-cuda"`, and `"webgpu"`. Use
`discoverBackends()` and `physics.backendDetail` to confirm what was actually
selected before relying on a feature.

## Chemistry on native

Native chemistry is a separate C ABI path with masks `0x180f` (CPU) and `0x280d`
(GPU). An optional Node-API addon exposes typed Genesis factories for TChem gas
models, native CPU `SimpleSurface`, and the CUDA versioned device-buffer ABI.
Cantera remains a separate YAML-based surface route. See
[chemistry guide](chemistry-guide.md) for addon build and ownership details.

Recorded device evidence is limited to one NVIDIA MX450 (compute capability 7.5)
with GRI 3.0 (53 species / 325 reactions, batch `n=12`). Cross-GPU behavior is an
open limitation; see [limitations](limitations.md).

The optional TChem Node-API artifacts currently qualify Linux x64 only, with
runtime evidence from Debian WSL2. Bare-metal Linux and other operating systems
remain outside this qualification. The CUDA addon requires a compatible CUDA
runtime/driver and the MX450 result does not establish support for other GPUs.

## Scope note

The native Blast ABI (fracture assets and radial damage) is native-only and is not
part of the ESM export surface described here. The WASM/cwrap facade and the WebGPU
backend are separate code paths and must not be treated as wrappers around each
other.

## Native artifact provenance

The buildable SDK source archive contains the TypeScript and committed WebAssembly runtime sources plus the qualified Linux x64 native binaries. The Node-API binaries are prebuilt artifacts; their C++/TChem source trees are not part of this package archive. To rebuild or modify native addons, use the full GitHub source repository and its native build instructions. The ordinary SDK build without native artifacts remains usable through WASM and applicable browser WebGPU routes.