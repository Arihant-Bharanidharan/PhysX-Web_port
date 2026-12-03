# Chemistry guide

`physx-web/chemistry` exposes first-class gas-phase thermochemistry and an oracle
path for advanced operations. Capabilities are **bitmasks**; check them before use.

## Backend ids and masks

```js
import {
  PXW_CHEM_BACKEND, PXW_CHEM_CAPS,
  capabilitiesFor, assertCapability, chemistryStatus,
} from "physx-web/chemistry";

console.log(PXW_CHEM_BACKEND);
// { NATIVE_CPU: 0, NATIVE_GPU: 1, BROWSER_GPU: 2, WASM_HOST: 3, CANTERA_ORACLE: 4 }

for (const [name, id] of Object.entries(PXW_CHEM_BACKEND)) {
  console.log(name, capabilitiesFor(id));
}
console.log(chemistryStatus());
```

| Name | Value | Mask |
|---|---|---|
| `NATIVE_CPU` | 0 | `0x180f` |
| `NATIVE_GPU` | 1 | `0x280d` |
| `BROWSER_GPU` | 2 | `0x180f` |
| `WASM_HOST` | 3 | `0x180f` |
| `CANTERA_ORACLE` | 4 | `0x1fdf` |

`capabilitiesFor(id)` returns `{ backend, caps, withheld: string[] }`.
`assertCapability(backend, bit)` throws `CapabilityError` when the bit is absent.
Use these instead of assuming a backend supports an operation.

## Capability bits

| Bit | Name | Notes |
|---|---|---|
| `0x1` | `GAS_MECHANISM` | All five backends; GRI-Mech 3.0, 53 species / 325 reactions |
| `0x2` | `THERMO` | All except `NATIVE_GPU` |
| `0x4` | `NET_PRODUCTION` | All five |
| `0x8` | `RATE_OF_PROGRESS` | All five |
| `0x10` | `JACOBIAN` | `CANTERA_ORACLE` only |
| `0x20` | `SURFACE_KINETICS` | Unclaimed in the shared gas-phase C ABI on every backend. A separate Node-only Cantera surface route is qualified below. |
| `0x40` | `CONST_VOLUME_REACTOR` | `CANTERA_ORACLE` only |
| `0x80` | `CONST_PRESSURE_REACTOR` | `CANTERA_ORACLE` only |
| `0x100` | `CSTR` | `CANTERA_ORACLE` only |
| `0x200` | `PFR` | `CANTERA_ORACLE` only |
| `0x400` | `SENSITIVITY` | `CANTERA_ORACLE` only |
| `0x800` | `BATCH` | All five; host SoA buffers |
| `0x1000` | `ENERGY_EXCHANGE` | All except `NATIVE_GPU` |

### M30 WebGPU device-buffer ABI V1

The unified `PhysX.chemistry` facade exposes `deviceBuffersV1(handle)` and
`advanceDeviceBuffersV1(handle, request)` for the real M30 `DETAILED_GPU`
backend. V1 consumes caller-owned WebGPU `GPUBuffer`s for state, initial-energy
scratch (`e0`) and heat output; it updates the state buffer in place, validates
storage usage/size and device compatibility, and resolves only after chemistry
and any bound fluid coupling complete. The handle also exposes an
`engine-owned-borrowed` view of its persistent internal buffers. Borrowed buffers
must not be destroyed by the caller; caller-owned request buffers remain the
caller's responsibility.

The state layout is float32 with stride 72: `Y[0..63]`, temperature at 64,
density at 65, heat at 67. Species count is returned by the ABI descriptor; only
the first 53 GRI-Mech lanes are active in the qualified mechanism. The gate
compared the WebGPU output bit-for-bit with the existing solver under identical
integration settings. For that tested single-cell step, the host-marshalled
comparison read back 73,728 bytes, while the V1 compute call staged 0 state
bytes and read back 0 bytes; it uploaded 196 bytes of control/coupling data. The
caller-provided initial state upload (288 bytes) is explicitly excluded from
those per-call counts. This is not a claim of zero transfer across the whole
application or a zero-copy CUDA path.

Run the focused real-WebGPU check with
`node scripts/verify_chem_device_buffer_abi.mjs examples/webgpu-m30-fluids 60`.
It exits after the V1 buffer parity case instead of running the longer ignition
trajectory suite.

The native CUDA C device-pointer ABI remains unimplemented and unqualified. The
proposed `0x2000` capability bit stays withheld on every native backend; the
WebGPU-specific V1 methods do not imply CUDA support.

### Cantera surface kinetics

Surface kinetics is available as an explicitly separate Cantera API; it does
not set the shared `SURFACE_KINETICS` capability bit. Cantera owns the surface
phase, site density, coverage, reaction rates, gas-surface coupling and reactor
integration. This route is Node-only and requires an installed Cantera Python
environment plus a YAML mechanism containing both requested phases. TChem,
CUDA, WebGPU and WASM surface kinetics are not supported.

```ts
import { PhysX } from "physx-web";
import { PXW_CHEM_BACKEND } from "physx-web/chemistry";

const support = PhysX.chemistry.surface.capabilitiesFor(PXW_CHEM_BACKEND.CANTERA_ORACLE);
if (!support.supported) throw new Error(support.reason ?? "surface chemistry unavailable");
const surface = await PhysX.chemistry.surface.create({
  backend: PXW_CHEM_BACKEND.CANTERA_ORACLE,
  mechanism: "ptcombust.yaml",
  gasPhase: "gas",
  surfacePhase: "Pt_surf",
  temperature: 900,
  composition: "H2:2, O2:1, N2:3.76",
  coverages: "PT(S):0.5, H(S):0.5",
});
try {
  console.log(await surface.rates());
  console.log(await surface.advance(1e-7));
} finally {
  await surface.close();
}
```

`node scripts/verify_surface_kinetics.mjs <package-dist> <python> <mechanism>`
checks the packaged public route, Pt rates, site and elemental conservation,
gas and coverage evolution, and resource disposal.

## `NATIVE_GPU` boundary

The native TChem C ABI reports `0x280d`: `GAS_MECHANISM`, `NET_PRODUCTION`,
`RATE_OF_PROGRESS`, `BATCH`, and the versioned `0x2000` device-buffer ABI.
`THERMO`, `JACOBIAN`, `SURFACE_KINETICS`, reactors, `SENSITIVITY`, and
`ENERGY_EXCHANGE` remain withheld on CUDA. This native route is not yet registered
as a Genesis TypeScript chemistry factory; `createChemistry()` does not create a
TChem CUDA session.

```js
import { capabilitiesFor, assertCapability, PXW_CHEM_BACKEND, PXW_CHEM_CAPS } from "physx-web/chemistry";

const caps = capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_GPU);
console.log(caps.caps.toString(16)); // "280d" (native C ABI mask)
console.log(caps.withheld);          // names of all withheld capabilities
assertCapability(PXW_CHEM_BACKEND.NATIVE_GPU, PXW_CHEM_CAPS.BATCH); // mask check only
// assertCapability(..., PXW_CHEM_CAPS.THERMO); // throws CapabilityError
```

## Creating a chemistry context

```ts
import { createChemistry, PXW_CHEM_BACKEND } from "physx-web/chemistry";

const chem = await createChemistry({
  backend: PXW_CHEM_BACKEND.BROWSER_GPU,
  requiredCaps: 0x4, // NET_PRODUCTION
});
```

`createChemistry` accepts `backend`, `target`, `requiredCaps`, `bridge`,
`interpreter`, `module`, and `mechanism`. Supplying `requiredCaps` makes the capability
requirement explicit at construction time.

## Oracle path (advanced)

`CANTERA_ORACLE` (`0x1fdf`) is backed by real Cantera 3.2.0 through a Node-only,
lazily loaded bridge. It is the only backend advertising `JACOBIAN`, reactors, and
`SENSITIVITY`, and it is **Node-only by default** — do not expect it in a browser.

```ts
import { createChemistry, PXW_CHEM_BACKEND } from "physx-web/chemistry";

const oracle = await createChemistry({ backend: PXW_CHEM_BACKEND.CANTERA_ORACLE });
```

## Appropriate entry points

- Gas-phase kinetics on native CPU/GPU or browser/WASM: use a gas-phase backend and
  gate on its mask.
- Jacobian, sensitivity, reactors (constant volume, constant pressure, CSTR, PFR),
  and checkpoint/replay: use `CANTERA_ORACLE`.
- Discovery: `capabilitiesFor`, `assertCapability`, `chemistryStatus`, and the
  `CHEMISTRY_VERIFIED_MASKS` / `CHEMISTRY_WITHHELD_NATIVE_GPU` exports from
  `physx-web/capabilities`.

See [limitations](limitations.md) for the extended chemistry boundaries.
