# Native guide

## Native CUDA is injected, not discovered

`physx-web` never loads a CUDA runtime implicitly. To use `backend: "native"`, supply
a `nativeHost` implementing `NativePhysicsHost`:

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
- An explicit `"native"` request without `nativeHost` throws rather than selecting a
  different backend.
- No browser-side CUDA execution exists. Native code runs in your host process; the
  package only defines the interface boundary.

## Capabilities

`getCapabilities()` on the host returns `BackendCapabilitiesLike`. The shared
`BackendKind` values are `"cpu-wasm"`, `"native-cuda"`, and `"webgpu"`. Use
`discoverBackends()` and `physics.backendDetail` to confirm what was actually
selected before relying on a feature.

## Chemistry on native

Native chemistry is a separate C ABI path with masks `0x180f` (CPU) and `0x280d`
(GPU). The CUDA mask includes the versioned device-buffer ABI. TChem surface
kinetics and device buffers are not yet exposed as a Genesis TypeScript provider;
the unified TypeScript surface route remains Cantera. See
[chemistry guide](chemistry-guide.md).

Recorded device evidence is limited to one NVIDIA MX450 (compute capability 7.5)
with GRI 3.0 (53 species / 325 reactions, batch `n=12`). Cross-GPU behavior is an
open limitation; see [limitations](limitations.md).

## Scope note

The native Blast ABI (fracture assets and radial damage) is native-only and is not
part of the ESM export surface described here. The WASM/cwrap facade and the WebGPU
backend are separate code paths and must not be treated as wrappers around each
other.
