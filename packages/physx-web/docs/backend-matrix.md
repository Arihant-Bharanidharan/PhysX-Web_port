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
| `"native"` | `"native-cuda"` or `"native-cpu"` | Node tries packaged CUDA then CPU; throws if no packaged addon or `nativeHost` is available |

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
- In Node, `backend: "native"` dynamically tries the packaged CUDA addon and
  then the packaged CPU addon. An injected `nativeHost` overrides automatic
  loading. Browsers have no native-addon loader; they require an injected host.

## Chemistry backends

Chemistry uses its own numeric backend ids, independent of the physics `BackendKind`.

| Id | Name | Verified mask | Notable bits |
|---|---|---|---|
| 0 | `NATIVE_CPU` | `0x180f` | GAS_MECHANISM, THERMO, NET_PRODUCTION, RATE_OF_PROGRESS, BATCH, ENERGY_EXCHANGE |
| 1 | `NATIVE_GPU` | `0x280d` | Native TChem C ABI: GAS_MECHANISM, NET_PRODUCTION, RATE_OF_PROGRESS, BATCH, device-buffer ABI |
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
`ENERGY_EXCHANGE` remain withheld. The native C ABI includes the versioned
`0x2000` device-buffer bit. The Genesis TypeScript `PhysX.chemistry.native`
factory wraps native model and device-buffer ownership; it requires an
optional matching Node-API addon and does not silently fall back across backends.

### Oracle availability

`CANTERA_ORACLE` is **Node-only by default**. It is the only backend that advertises
Jacobian, reactor, and sensitivity capability, and it is not available in the
browser by default. Its separately gated `PhysX.chemistry.surface` route also
supports Cantera `Interface` / `ReactorSurface`; this does not set the shared
`SURFACE_KINETICS` bit. A separate native CPU factory wraps TChem SimpleSurface;
native CUDA, WebGPU and WASM surface execution remain unsupported.
`BROWSER_GPU` and `WASM_HOST` run the same generated mechanism; there is no
distinct browser WASM-GPU chemistry route.

## Capability and API-inventory route coverage

Two machine-readable registries describe what is actually reachable and what is
verified. They are separate subpath exports — do not conflate them:

- `getCapabilities()` from `physx-web/capabilities` (also exported from the root
  `physx-web` entry point) returns scope-qualified milestones, derived stats, the
  verification posture and every unresolved route.
- `getApiInventory()` from `physx-web/api-inventory` returns the per-route
  exposure and verification evidence. It is **not** re-exported from
  `physx-web` or `physx-web/capabilities`; import it from the `api-inventory`
  subpath.

```js
import { getCapabilities } from "physx-web/capabilities";
import { getApiInventory } from "physx-web/api-inventory";

const caps = getCapabilities();
const inventory = getApiInventory();
console.log(caps.milestones);        // M31.A/M31.C PASS (qualified), M31.B/M32 PARTIAL, M33 Deferred, regression NOT RUN
console.log(inventory.stats);        // totals computed from entries, never hardcoded
console.log(caps.unsupportedRoutes); // one row per missing binding / unsupported route
```

### Exposure is not verification

A status describes the API contract and never follows from a successful import
or constructor call:

- `VERIFIED CALLABLE` — the exact public route is qualified by its own executed
  gate or selftest in the inventory. This is a narrow, per-route claim.
- `EXPOSED BUT NOT FULLY QUALIFIED` — the symbol is reachable on the public
  facade, but no real-frame gate has qualified that exact route. Aliases and
  thin declarative front-ends stay here even though they resolve at runtime.
- `RAW UPSTREAM ACCESS` — reachable only through the lazy upstream loader; not
  a production, qualified route.
- `EXPERIMENTAL`, `MISSING BINDING`, `BACKEND UNSUPPORTED`, `NOT INTEGRATED` and
  `V2 DEFERRED` are recorded honestly and are never promoted by symbol presence.

`getCapabilities().verificationPosture` keeps `knownGateMarkers` (script-defined
terminal strings that exist in source) separate from `executedGates` and
`executedSelftests` (recorded evidence). A `_PASS` string in a driver is a
contract, not proof that the gate ran. Freshly executed evidence includes
`PHYSX_M31_A_APEX_SDK_PASS`, the M31.B cache-restart and deferred-fluid gates,
the packaged cache/recovery and browser-streaming gates, plus the packaged
Node WASM and SIMPLE controls gates, and the fresh native PhysX/TChem tarball
consumer gates. The full legacy regression was **NOT RUN**.

Milestone status is scope-qualified: `M31.A` PASS within qualified scope,
`M31.B` PARTIAL (startup gain verified; frame-stall acceptance open), `M31.C`
PASS within qualified scope (Debian WSL2 Node 22.4.0 package consumer auto-loaded
native PhysX CUDA on MX450 cc 7.5 without nativeHost and passed simulation plus
checkpoint restore; packaged TChem CPU SimpleSurface and CUDA device-buffer
parity/transfer/event-timing routes passed; committed-source Linux native CPU
and scalar WASM builds executed in WSL2; reconstruction GPU timestamps are
reported only when the provider exposes completed timing), `M32` PARTIAL,
`M33` Deferred to V1.1, full legacy regression NOT RUN.
All counts in `stats` are derived from the inventory entries themselves (174
entries: `VERIFIED CALLABLE` 104, `EXPOSED BUT NOT FULLY QUALIFIED` 40,
`RAW UPSTREAM ACCESS` 15, `EXPERIMENTAL` 11, `MISSING BINDING` 2,
`BACKEND UNSUPPORTED` 2; verification kinds gate 102, selftest 46, none 26).
An earlier manual audit tally recorded 65/44/33; those figures were superseded
by the counts derived from the authoritative machine-readable entries and are
not used by any runtime API.

### Unresolved routes by backend

Every missing binding and unsupported route is recorded individually, with its
applicable backend and reason, in `getCapabilities().unsupportedRoutes` and in
`getApiInventory().unsupportedRoutes`:

| Route | Status | Backend | Reason |
|---|---|---|---|
| `PhysX.joints.status` | `MISSING BINDING` | `cpu-wasm` | Upstream joint construction exists but no safe browser binding is exposed. |
| `PhysX.vehicles.status` | `MISSING BINDING` | `cpu-wasm` | No typed vehicle controller binding is exposed in the browser package. |
| `PhysX.destruction.status` | `BACKEND UNSUPPORTED` | `native-cuda` | Blast is a native SDK with no verified browser gate. |
| `PhysX.effects.hardwareRayTracing` | `BACKEND UNSUPPORTED` | `webgpu` | No hardware ray tracing (RTX/DXR) backend is implemented or measured; symbol resolution alone is not evidence. |

### M31.B HYPERSTREAM (Partial)

The adaptive-delivery routes remain `EXPOSED BUT NOT FULLY QUALIFIED`; the
individual policy, integrity, cache, upload and browser-streaming paths now cite
their executed selftests or gates in the API inventory. Full performance closure
is still open because streaming frame-time spikes remain:

- `PhysX.assets.chooseAdaptiveDelivery` and
  `PhysX.assets.selectAdaptiveRepresentations` return an inspectable estimate and
  rewrite only caller-supplied identity, gzip or Zstandard URLs while retaining
  canonical digests. They are not a transfer manager and do not bundle HTTP
  requests.
- `PhysX.assets.createBoundedTextureUploader`,
  `PhysX.assets.createIndexedDBAssetCache`,
  `PhysX.assets.createProgressiveDelivery` and
  `PhysX.streaming.createProgressiveDelivery` remain scoped claims, not an
  end-to-end performance guarantee. IndexedDB recency touches are eventually
  consistent, and overlapping
  progressive-loader operations make telemetry sums non-additive wall-clock
  startup time.

Measured startup, frame-time, memory and hardware limits are recorded in
`m31-b-hyperstream.md`.

HYPERSTREAM selftest markers (`M31_B_*_SELFTEST_PASS`) are known script
contracts, not recorded executions; no timing, memory or denoise value was
fabricated for them.
