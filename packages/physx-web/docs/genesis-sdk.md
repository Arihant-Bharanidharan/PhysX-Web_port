# Genesis unified SDK

`OPERATION GENESIS` publishes **one callable PhysX-Web SDK** from a single
installable package. It is a routing layer over the same production modules and
gates that already ship — it does not re-implement physics, rendering, or
denoising, and it does not introduce a second renderer or a JS physics fallback.

```ts
import { PhysX, createPhysics, getCapabilities } from "physx-web";
```

The M31 named exports are preserved from the same entry point: `createPhysics`
is the exact function backing `PhysX.simple.createWorld` and `PhysX.physics.create`.
For the full machine-readable contract, import the inventory:

```ts
import { getApiInventory, API_INVENTORY_ENTRIES } from "physx-web/api-inventory";
```

## Access tiers

| Tier | Entry | Use |
|---|---|---|
| SIMPLE | `PhysX.simple.*` | opinionated defaults: one session, shapes, step, raycast, render, presets |
| ADVANCED | `PhysX.<namespace>.*` | per-subsystem configuration (physics, graphics, chemistry, reconstruction, …) |
| RAW | `PhysX.raw.*`, `PhysX.<ns>.backend()`, `PhysX.native.modules.*` | lazy access to the real upstream public APIs |

`PhysX.access.{simple,advanced,raw}` are aliases of the same implementations,
not separate code paths. The facade and its namespaces are frozen: consumer code
cannot replace a subsystem and invalidate the single-device / handle-ownership
invariants.

All third-party engines (three.js, the path tracer, denoiser/upscaler, Manifold,
BVH, Recast, meshoptimizer, Draco, KTX2, …) are reached through the same cached
lazy `loadModule` used by the M31 gates. Importing `physx-web` evaluates none of
them, and no facade method accepts or returns an arbitrary native pointer.

## Machine-readable API inventory

`physx-web/api-inventory` returns `physx-web-api-inventory-v1`:

```ts
type ApiInventoryEntry = {
  id: string;            // e.g. "pathtracing.create"
  path: string;          // e.g. "PhysX.pathtracing.create"
  namespace: string;     // one of 32 covered namespaces
  status: ApiStatus;
  exposure: ApiExposure;
  verification: ApiVerification;
  limitation: string;    // explicit boundary, never a marketing claim
};
```

### Six honest statuses

| Status | Meaning |
|---|---|
| `VERIFIED CALLABLE` | A real terminal gate or executed selftest backs the route. |
| `AVAILABLE THROUGH RAW UPSTREAM API` | Reachable only via a lazy loader to the genuine upstream module. |
| `EXPERIMENTAL` | Wired to confirmed upstream hooks, but no functional gate has passed for this route (a gate on a different/direct route does not promote it). |
| `MISSING BINDING` | The capability exists upstream but has no safe browser binding here. |
| `BACKEND UNSUPPORTED` | No backend implementation exists in this package. |
| `NOT INTEGRATED` | Exposed as a status/loader only; no verified integration exists. |

### Exposure is not verification

`exposure` (`PUBLIC FACADE` / `RAW LOADER` / `STATUS ONLY`) says **how** an API
is reached. `verification` says **whether it actually ran**:

- `verification.kind === "gate"` — `marker` is an exact terminal gate marker
  (for example `PHYSX_M31_4_ULTRA_SHOWCASE_PASS`), grounded in real repo source;
- `kind === "selftest"` — an executed Node/browser selftest, with `marker: null`;
- `kind === "none"` — no functional evidence, `marker: null`.

A successful `import()` or constructor call is **never** evidence. RAW LOADER
and STATUS ONLY entries never claim a passing gate. Every `evidence` string is a
real `file#symbol` citation into production source, and every gate marker is
grounded by scanning the repository — no marker is invented for this document.

`node scripts/verify_genesis_api.mjs` checks the inventory shape, closed
vocabularies, marker grounding and non-conflation, evidence resolution, honest
statuses, namespace coverage, frozen-facade path resolution, absence of native
pointers, and preservation of the M31 named exports.

## Explicit honest boundaries

These statuses are deliberate and must not be promoted without new evidence:

| Surface | Status | Why |
|---|---|---|
| `pathtracing.create`, `pathtracing.status` | `EXPERIMENTAL` | The bounded `PHYSX_PATH_TRACING_REAL_FRAME_PASS` gate executed real frames through the DIRECT upstream `WebGPUPathTracer` (64×64, 6 samples, ~24.7 s on this host, GPU sample-count readback `min=4`), NOT through this wrapper route. Import/constructor success never qualifies. `OIDNDenoiser` is blocked by the missing `oidn-webgpu` package. |
| `joints.status`, `vehicles.status` | `MISSING BINDING` | Upstream constructors exist, but no typed browser-safe binding is exposed. Use RAW upstream access. |
| `destruction.status`, `effects.hardwareRayTracing` | `BACKEND UNSUPPORTED` | Blast is native-only; no RTX/DXR backend is implemented or measured. |
| `effects.volumetricFog`, `effects.atmosphericScattering`, `effects.decals` | `NOT INTEGRATED` | Loader/status only; no verified integration exists. |
| `reconstruction.*` | `VERIFIED CALLABLE` (gate) | Provider availability is explicit; no real-time denoise cost is claimed. |

Visual quality and physical/chemical accuracy are separate concerns. Graphics
presets expose **applied** settings plus an explicit `UNSUPPORTED_FEATURES`
list; they never mutate physics or chemistry. GPU frame time, GPU memory and
denoise cost remain unmeasured (`null`) in the showcase telemetry. Remote-effect
routes such as `effects.water` and `effects.vegetationInstancing` are upstream
visual assets, not fluid solvers or virtualized-geometry (Nanite-equivalent)
claims.

## Minimal examples

```ts
import { PhysX } from "physx-web";

// SIMPLE: one real backend session (auto → webgpu → wasm, never a JS fallback).
const world = await PhysX.simple.createWorld();
PhysX.simple.addGround(world, {});
const body = PhysX.simple.addSphere(world, { position: [0, 2, 0], radius: 0.5 });
PhysX.simple.step(world, 1 / 60);
const hit = PhysX.simple.raycast(world, [0, 2, 0], [0, 2, 10]);
PhysX.simple.dispose(world);

// ADVANCED: read the honest contract before depending on a surface.
const inventory = getApiInventory();
const status = inventory.entries.find((e) => e.id === "pathtracing.create");
// status.status === "EXPERIMENTAL" — do not build production UI around a frame claim.

// RAW: lazy upstream access, caller owns the returned object, no native pointer.
const three = await PhysX.raw.modules.three();
```

## Verification for this surface

- Package/installability gate: `npm run verify` in `packages/physx-web`
  (13 structural checks over `dist/`).
- Genesis exposure gate: `node scripts/verify_genesis_api.mjs` from the repo root
  (12 checks; structural — it never executes physics, rendering, or a tracer).
- Bounded real path-tracing gate: `node scripts/m31_pathtracing_gate.mjs` from the
  repo root (`PHYSX_PATH_TRACING_REAL_FRAME_PASS`). A real headless-Chrome WebGPU
  session drove the DIRECT upstream `WebGPUPathTracer` on one 64×64 canvas for 6
  `renderSample()` calls, with a genuine GPU sample-count readback (`min=4`,
  `max=4`, `avg=4`) and `renderTimeMs≈24655` (~24.7 s — far from real time).
  `gpuFrameTimeMs`, `gpuMemoryBytes` and `denoiseReconstructionMs` stay `null`.
  This gate qualifies the upstream tracer only: `pathtracing.create` /
  `pathtracing.status` remain `EXPERIMENTAL` and are never promoted by it.
- Browser gates remain the authority for functional claims. Gate markers cited
  in the inventory point at those existing drivers; they are not re-run by the
  structural verifiers and are never upgraded on import success.
