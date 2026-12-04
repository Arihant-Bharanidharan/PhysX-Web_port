# Troubleshooting

This page catalogs the failures the public API is designed to surface. The
package deliberately **fails loudly** for explicit backend requests: there is no
silent downgrade and no JavaScript physics fallback.

## Backend availability

Inspect what the runtime actually reports before requesting a backend. A failed
adapter/device request on the low-level WebGPU factory yields an object with
`available: false` and `unavailableReason`; it never returns a CPU simulation.
High-level `discoverBackends()` entries use `reason` (and may include
`capabilities`).

```js
import {
  discoverBackends, createPhysics, BackendUnavailableError,
} from "physx-web";

for (const report of await discoverBackends()) {
  if (!report.available) {
    console.warn(report.kind, report.reason ?? "no reason reported");
  }
}

try {
  const physics = await createPhysics({ backend: "webgpu" });
  console.log(physics.backendDetail);
  await physics.dispose();
} catch (err) {
  if (err instanceof BackendUnavailableError) {
    console.error("Explicit WebGPU request failed:", err.message);
  } else {
    throw err;
  }
}
```

WebGPU needs a **secure context** (HTTPS or `localhost`) and `navigator.gpu`.
If `"webgpu"` fails, check both before assuming a package defect. With
`backend: "auto"`, WASM may be selected after WebGPU is unavailable, and the
choice is reported in `physics.backendDetail` — it is never silent. Explicit
`"webgpu"`, `"wasm"`, or `"native"` requests throw instead of switching.

## Error catalog

| Error | Thrown by | Typical cause | What to do |
|---|---|---|---|
| `BackendUnavailableError` | `createPhysics` | Explicit backend cannot be satisfied (e.g. no WebGPU device, or `"native"` without a usable packaged Node addon or injected host) | Check `discoverBackends()`, secure context, `navigator.gpu`, install a supported native addon, or inject a real host |
| `CapabilityError` | `assertCapability` in `physx-web/chemistry` | Requested chemistry bit is withheld on the chosen backend | Pick a backend that advertises the bit; see [chemistry guide](chemistry-guide.md) |
| `StaleHandleError` | Editor handle mutations | Handle generation no longer matches after a topology-changing commit | Reacquire the handle; use `onGenerationChange` to observe changes |

```js
import { CapabilityError } from "physx-web";
import {
  PXW_CHEM_BACKEND, PXW_CHEM_CAPS,
  capabilitiesFor, assertCapability, chemistryStatus,
} from "physx-web/chemistry";

console.log(capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_GPU));
try {
  // THERMO is intentionally withheld on NATIVE_GPU (mask 0x280d).
  assertCapability(PXW_CHEM_BACKEND.NATIVE_GPU, PXW_CHEM_CAPS.THERMO);
} catch (err) {
  if (err instanceof CapabilityError) console.warn(chemistryStatus());
}
```

`CANTERA_ORACLE` is the only backend advertising JACOBIAN, reactors, and
SENSITIVITY, and it is **Node-only by default**. A capability failure in a
browser is expected for those bits, not a bug. `thermo`, heat release,
JACOBIAN, reactors, SENSITIVITY, and SURFACE_KINETICS are withheld on
`NATIVE_GPU`; see [backend matrix](backend-matrix.md).

## Generation and stale handles

Every handle carries `id`, `generation`, and `kind`; mutations validate
`handle.generation`. The editor increments generation on topology-changing
commits and on `load()`. Undo/redo restores state and generation consistently.

```js
import { createEditor } from "physx-web/editor";
import { StaleHandleError } from "physx-web";

const editor = await createEditor();
const body = editor.createBody({ position: [0, 1, 0] });
editor.onGenerationChange((generation) => console.log("generation", generation));

editor.beginTransaction("reset");
editor.destroyBody(body);
editor.commitTransaction(); // topology change increments generation

try {
  editor.updateBody(body, { position: [0, 2, 0] });
} catch (err) {
  if (err instanceof StaleHandleError) console.warn("stale handle:", err.message);
}
```

## Advanced scene initialization

`requestWebGPUBackend()` resolves a real GPU adapter/device and returns
`available: false` plus `unavailableReason` on any precondition failure. Heavy
subsystems load on first use, so first calls may be slower. Keep generation and
checkpoint handles from the same session; a session's `generation` changes on
topology updates. See [advanced solvers](advanced-solvers.md) and
[limitations](limitations.md).
