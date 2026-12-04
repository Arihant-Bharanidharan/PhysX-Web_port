# Chemistry guide

`physx-web/chemistry` exposes first-class gas-phase thermochemistry and an oracle
path for advanced operations. Capabilities are **bitmasks**; check them before use.

The package does not bundle a chemical mechanism dataset. The M30 solver accepts
caller-supplied `physx-web-chemistry-v1` mechanism data. The optional Cantera
provider resolves `gri30.yaml` from the user-installed Cantera data by default,
or accepts an explicit mechanism path. Verify redistribution terms for mechanisms
you provide; this package does not redistribute GRI-Mech files.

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
| `0x1` | `GAS_MECHANISM` | All five backends; validated caller-supplied mechanism data |
| `0x2` | `THERMO` | All except `NATIVE_GPU` |
| `0x4` | `NET_PRODUCTION` | All five |
| `0x8` | `RATE_OF_PROGRESS` | All five |
| `0x10` | `JACOBIAN` | `CANTERA_ORACLE` only |
| `0x20` | `SURFACE_KINETICS` | Not included in the shared gas-phase masks. Separate Cantera and native CPU TChem SimpleSurface APIs are exposed; see below. |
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
the first 53 lanes are active in the externally supplied qualification mechanism. The gate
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

The native TChem CUDA device-buffer ABI is separate from the WebGPU methods.
It is available through the optional Node-API addon and uses library-owned
CUDA allocations; `0x2000` is present only on the native CUDA build. It does
not make CUDA support portable across devices or drivers.

### Cantera surface kinetics

Cantera surface kinetics remains an explicitly separate API and continues to
own the YAML `Interface` / `ReactorSurface` route. A second Node-only route uses
upstream TChem `SimpleSurface` on the native CPU backend; it takes Chemkin gas
and surface mechanism/thermo files. Neither route sets the shared gas-phase
`SURFACE_KINETICS` bit. CUDA surface kinetics remains unqualified.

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

For native TChem SimpleSurface, use the typed native factory. It returns
forward/reverse surface rates of progress, gas and surface production rates,
and integrated coverage/time results. Input state and coverage arrays are
`Float64Array`s in TChem mechanism order; each coverage row must be
nonnegative and sum to one.

```ts
import { PhysX } from "physx-web";

const surface = await PhysX.chemistry.native.createSurface({
  backend: "native-cpu",
  gasChemFile: "chem.inp", gasThermFile: "therm.dat",
  surfaceChemFile: "chemSurf.inp", surfaceThermFile: "thermSurf.dat",
});
try {
  const rates = surface.rates(gasState, coverages);
  const advanced = surface.advance(gasState, coverages, {
    endTime: 1e-12, initialStep: 1e-14,
    absoluteTolerance: 1e-12, relativeTolerance: 1e-6,
  });
  console.log(rates.gasProductionRates, rates.surfaceProductionRates, advanced.coverages);
} finally {
  surface.dispose();
}
```

`PhysX.simple.chemistry.surface.createTChem` and
`PhysX.access.advanced.chemistry.surface.createTChem` route to this factory.
The Cantera API remains `PhysX.chemistry.surface.create`.

`node scripts/verify_surface_kinetics.mjs <package-dist> <python> <mechanism>`
checks the packaged public route, Pt rates, site and elemental conservation,
gas and coverage evolution, and resource disposal.

## `NATIVE_GPU` boundary

The native TChem C ABI reports `0x280d`: `GAS_MECHANISM`, `NET_PRODUCTION`,
`RATE_OF_PROGRESS`, `BATCH`, and the versioned `0x2000` device-buffer ABI.
`THERMO`, `JACOBIAN`, `SURFACE_KINETICS`, reactors, `SENSITIVITY`, and
`ENERGY_EXCHANGE` remain withheld on CUDA. `PhysX.chemistry.native.createModel`
loads the optional packaged `physx_chemistry_cuda.node` addon explicitly,
without `nativeHost` injection. Its `deviceBuffers` namespace wraps ABI v1,
including allocation, explicit `Float64Array` upload/download, direct
net-production/rate-of-progress execution, synchronization, byte telemetry,
CUDA-event telemetry and disposal. Explicit staging is counted by the Node
adapter; the native C ABI gate separately confirms zero implicit transfers
during resident execution. Buffer descriptors expose 64-bit device pointers
and streams as `bigint`; the C ABI owns and frees those allocations. External
CUDA work must use the descriptor's stream. Raw access is available at
`PhysX.raw.chemistry.loadNativeTChemAddon`.

```js
import { capabilitiesFor, assertCapability, PXW_CHEM_BACKEND, PXW_CHEM_CAPS } from "physx-web/chemistry";

const caps = capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_GPU);
console.log(caps.caps.toString(16)); // "280d" (native C ABI mask)
console.log(caps.withheld);          // names of all withheld capabilities
assertCapability(PXW_CHEM_BACKEND.NATIVE_GPU, PXW_CHEM_CAPS.BATCH); // mask check only
// assertCapability(..., PXW_CHEM_CAPS.THERMO); // throws CapabilityError
```

Build an optional native addon from committed sources against an existing pinned
TChem installation with `scripts/build-tchem-node-addon.sh cpu|cuda`.
`nativeTChemBackends()` reports packaged artifacts without initializing Kokkos.
This addon build is qualified on Linux x64 Debian WSL2; bare-metal Linux and
other Node ABIs are unqualified. The CUDA variant was exercised on an NVIDIA
MX450 cc 7.5 with driver 617.14. There is no implicit CPU/GPU fallback in
these native factories.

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
