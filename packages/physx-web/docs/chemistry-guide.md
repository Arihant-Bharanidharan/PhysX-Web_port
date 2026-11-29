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
| `NATIVE_GPU` | 1 | `0x080d` |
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
| `0x20` | `SURFACE_KINETICS` | Unclaimed on **every** backend |
| `0x40` | `CONST_VOLUME_REACTOR` | `CANTERA_ORACLE` only |
| `0x80` | `CONST_PRESSURE_REACTOR` | `CANTERA_ORACLE` only |
| `0x100` | `CSTR` | `CANTERA_ORACLE` only |
| `0x200` | `PFR` | `CANTERA_ORACLE` only |
| `0x400` | `SENSITIVITY` | `CANTERA_ORACLE` only |
| `0x800` | `BATCH` | All five; host SoA buffers |
| `0x1000` | `ENERGY_EXCHANGE` | All except `NATIVE_GPU` |

The proposed `0x2000` device-buffer ABI bit is **not defined or implemented**; this
binding marshals host SoA buffers only. Do not use it.

## `NATIVE_GPU` boundary

Mask `0x080d` advertises only `GAS_MECHANISM`, `NET_PRODUCTION`, `RATE_OF_PROGRESS`,
and `BATCH`. Withheld: `THERMO`, `JACOBIAN`, `SURFACE_KINETICS`, all four reactors,
`SENSITIVITY`, `ENERGY_EXCHANGE`, and `0x2000`. Thermal scalars and heat output are
zero on the device, which is why those bits stay clear.

```js
import { capabilitiesFor, assertCapability, PXW_CHEM_BACKEND, PXW_CHEM_CAPS } from "physx-web/chemistry";

const caps = capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_GPU);
console.log(caps.caps.toString(16)); // "80d"
console.log(caps.withheld);          // names of all withheld capabilities
assertCapability(PXW_CHEM_BACKEND.NATIVE_GPU, PXW_CHEM_CAPS.BATCH); // ok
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
