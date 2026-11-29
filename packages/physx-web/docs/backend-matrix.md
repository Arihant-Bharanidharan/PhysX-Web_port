# Backend matrix

There are two distinct backend namespaces. Do not conflate them.

## Physics session backends

`BackendSelection` is what you request from `createPhysics`; `BackendKind` is what
you get in `PhysicsSession.backend`.

| Request (`backend`) | Resulting `BackendKind` | When it cannot be satisfied |
|---|---|---|
| `"auto"` (default) | `"webgpu"` if available, otherwise `"cpu-wasm"` | Falls back to WASM and **reports the selection** in `backendDetail` |
| `"webgpu"` | `"webgpu"` | Throws `BackendUnavailableError`; no silent downgrade |
| `"wasm"` | `"cpu-wasm"` | Throws if the real WASM module cannot load |
| `"native"` | `"native-cuda"` | Throws unless `nativeHost` is injected |

```js
import { discoverBackends, createPhysics } from "physx-web";

const reports = await discoverBackends();
const webgpu = reports.find((r) => r.kind === "webgpu" && r.available);
const physics = await createPhysics({ backend: webgpu ? "webgpu" : "wasm" });
console.log("selected:", physics.backend, physics.backendDetail.reason ?? "explicit");
```

Notes:

- WebGPU needs a secure context and `navigator.gpu`. A failed adapter/device request
  yields `available: false` with `unavailableReason` on the low-level factory and a
  thrown `BackendUnavailableError` from `createPhysics` when explicitly requested.
- There is **no JavaScript physics fallback**. `"cpu-wasm"` is a real WASM/C-ABI
  module, not a JS simulation.
- Native CUDA is reachable only via an injected `NativePhysicsHost`
  ([native guide](native-guide.md)). There is no browser CUDA path.

## Chemistry backends

Chemistry uses its own numeric backend ids, independent of the physics `BackendKind`.

| Id | Name | Verified mask | Notable bits |
|---|---|---|---|
| 0 | `NATIVE_CPU` | `0x180f` | GAS_MECHANISM, THERMO, NET_PRODUCTION, RATE_OF_PROGRESS, BATCH, ENERGY_EXCHANGE |
| 1 | `NATIVE_GPU` | `0x080d` | GAS_MECHANISM, NET_PRODUCTION, RATE_OF_PROGRESS, BATCH only |
| 2 | `BROWSER_GPU` | `0x180f` | generated WGSL mechanism on the device |
| 3 | `WASM_HOST` | `0x180f` | same generated mechanism evaluated on the host |
| 4 | `CANTERA_ORACLE` | `0x1fdf` | only backend with JACOBIAN, reactors, SENSITIVITY |

Verified masks are also exported as `CHEMISTRY_VERIFIED_MASKS` from
`physx-web/capabilities`.

```ts
import {
  PXW_CHEM_BACKEND, PXW_CHEM_CAPS,
  capabilitiesFor, assertCapability,
} from "physx-web/chemistry";
import { CHEMISTRY_WITHHELD_NATIVE_GPU } from "physx-web/capabilities";

console.log(capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_GPU));
console.log(CHEMISTRY_WITHHELD_NATIVE_GPU);

// Throws CapabilityError on NATIVE_GPU: THERMO is withheld there.
assertCapability(PXW_CHEM_BACKEND.NATIVE_GPU, PXW_CHEM_CAPS.THERMO);
```

### Withheld on `NATIVE_GPU`

`THERMO`, `JACOBIAN`, `SURFACE_KINETICS`, all four reactors
(`CONST_VOLUME_REACTOR`, `CONST_PRESSURE_REACTOR`, `CSTR`, `PFR`), `SENSITIVITY`,
`ENERGY_EXCHANGE`, and the unimplemented `0x2000` device-buffer bit. Thermal scalars
and heat output are zero on the device, so those bits are deliberately clear.

### Oracle availability

`CANTERA_ORACLE` is **Node-only by default**. It is the only backend that advertises
Jacobian, reactor, and sensitivity capability, and it is not available in the
browser by default. `BROWSER_GPU` and `WASM_HOST` run the same generated mechanism;
there is no distinct browser WASM-GPU chemistry route.
