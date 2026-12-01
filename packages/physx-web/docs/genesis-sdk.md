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

### Eight honest statuses

The vocabulary is closed and canonicalized (the old label
`AVAILABLE THROUGH RAW UPSTREAM API` is retired; use `RAW UPSTREAM ACCESS`).

| Status | Meaning |
|---|---|
| `VERIFIED CALLABLE` | A real terminal gate or executed selftest backs the route. |
| `EXPOSED BUT NOT FULLY QUALIFIED` | The symbol is reachable on the public facade, but the route has not passed the specific functional gate required to call it fully qualified. Exposure alone never promotes it. |
| `RAW UPSTREAM ACCESS` | Reachable only via a lazy loader to the genuine upstream module; the caller owns the returned object and no native pointer crosses the boundary. |
| `EXPERIMENTAL` | Wired to confirmed upstream hooks, but no functional gate has passed for this route (a gate on a different/direct route does not promote it). |
| `MISSING BINDING` | The capability exists upstream but has no safe browser binding here. |
| `BACKEND UNSUPPORTED` | No backend implementation exists in this package. |
| `NOT INTEGRATED` | Exposed as a status/loader only; no verified integration exists. |
| `V2 DEFERRED` | Deliberately out of scope for the current release line; no implementation or gate is claimed. |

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
| `pathtracing.create`, `pathtracing.status`, `graphics.pathtracing` | `VERIFIED CALLABLE` (gate) | A **separate** real-frame gate, `PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS`, drove the SAME production wrapper through `PhysX.graphics.pathtracing` / `PhysX.pathtracing` (64×64, 6 accumulated `render()` calls, GPU sample-count readback `min=4`, `renderTimeMs≈11169`, presented PNG framebuffer). The earlier `PHYSX_PATH_TRACING_REAL_FRAME_PASS` drove upstream directly and does **not** promote these entries. The runtime status probe still reports `EXPERIMENTAL` and never self-upgrades; verification is recorded in this inventory. |
| `pathtracing.createPipeline` | `VERIFIED CALLABLE` (gate) | `PHYSX_OIDN_WEBGPU_FRAME_PASS` drove this composed route in a real browser frame: `getModelName()` reported `rt_ldr_small` before and `rt_hdr_small` after `denoiseNow()`, sample counts `min=max=avg=6`, `renderTimeMs≈713`, output `[64,64]`. It composes the wrapper with the `DenoiserPass` from `src/reconstruction.ts` (**not** the OIDN wrapper); denoising stays explicit (`denoiseCadence: 0` by default), with no real-time, per-interactive-sample or reconstruction-time claim. |
| `cinematic.pass`, `cinematic.cascadedShadows`, `cinematic.reflectionProbe`, `cinematic.applyLightmap` | `VERIFIED CALLABLE` (gate) | `PHYSX_GRAPHICS_SURFACE_FRAMES_PASS` drove sepia/rgb-shift/bloom TSL passes, a real upstream CSM instance (3 directional lights, `USE_CSM`/`CSM_CASCADES`/`CSM_FADE` defines), a PMREM baked probe and a channel-0 lightmap in real browser frames with pixel readbacks. CSM's frame delta is informational only (WebGPU maps `PCFSoftShadowMap` to `PCFShadowMap`; the WebGL `onBeforeCompile` patch is not consumed by WebGPU NodeMaterials); GTAO stays screen-space AO, not contact shadows. |
| `oidn.createDenoiser` | `VERIFIED CALLABLE` (gate) | `PHYSX_OIDN_WEBGPU_FRAME_PASS` separately drove the real `OIDNDenoiser` (bundled `oidn-webgpu@0.6.1` + vendored `.tza` weights) in color-only mode: `complete:true`, noise `~0.1714 → ~0.0117`, `colorOnlyFallbacks=1`, `auxInputsUsed=0`. Albedo+normal HDR guides are supported but were not used in that frame. The working `DenoiserPass` under `PhysX.reconstruction` is preserved, not replaced. |
| `volumetricClouds.create` | `VERIFIED CALLABLE` (gate) | `PHYSX_VOLUMETRIC_CLOUDS_PASS` drove the real upstream `@yong_three/three-clouds@0.1.3` WebGPU `CloudsNode` raymarch through this production wrapper in a real browser frame (64×64, 7 readbacks, including two genuine throwaway warm-up frames because upstream `CloudsResolveNode` reprojects from the previous frame). Density signature `111225`, sun-illumination delta `86097`, cloud-shadow delta `6342`. A finite-resolution, temporally reprojected upstream raymarch — not an analytic or decorative cloud approximation. |
| `atmosphericTransport.create` | `VERIFIED CALLABLE` (gate) | `PHYSX_ATMOSPHERIC_TRANSPORT_PASS` drove the real upstream `@takram/three-atmosphere@0.19.1` Bruneton aerial-perspective pipeline through the public facade. `PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS` additionally passed 9 real 64×64 WebGPU readbacks: coefficient/scale update changed the framebuffer by `125946`, halved LUT dimensions changed it by `103050`, and restoring canonical settings converged exactly (`delta=0`, tolerance `256`). Coefficient/world-to-unit updates, ray-scattering sample counts, LUT inspection, resizing and upstream recomputation are public. LUT textures are reused within the context; no persistent cross-context/disk cache is claimed. Finite wavelengths `680/550/440 nm`, finite LUTs and small-scene irradiance approximations remain: **not** unrestricted spectral atmospheric transport. GPU time/memory remain unmeasured and the resolved-features verified flag stays false. |
| `contactShadows.create` | `VERIFIED CALLABLE` (gate) | `PHYSX_CONTACT_SHADOWS_PASS` drove a dedicated depth `RenderTarget` plus upstream `three@0.187.0` `GaussianBlurNode` (`gaussianBlur`, sigma 4 → kernel 11) in a real browser frame (64×64, 5 readbacks). Adding a shadow-casting group changed the framebuffer, a closer blocker darkened pixels, and `setBlur(8)` caused a further measurable change; the shared `GPUDevice` was never destroyed. Depth-target contact shadows only: no GTAO, no SSAO, no CSM quality is claimed. |
| `oidn.capabilities`, `oidn.raw`, `cinematic.capabilities`, `graphics.resolvedFeatures` | `EXPERIMENTAL` / `RAW UPSTREAM ACCESS` | Capability probes, RAW loaders and the provenance registry are exposure, not a rendered frame; they never self-promote just because a sibling route was framed. The `verified` flag in `RESOLVED_GRAPHICS_FEATURES` stays `false` by design, also for the three newly resolved blockers above. |
| `joints.status`, `vehicles.status` | `MISSING BINDING` | Upstream constructors exist, but no typed browser-safe binding is exposed. Use RAW upstream access. |
| `destruction.status`, `effects.hardwareRayTracing` | `BACKEND UNSUPPORTED` | Blast is native-only; no RTX/DXR backend is implemented or measured. |
| `effects.volumetricFog`, `effects.atmosphericScattering`, `effects.decals`, `effects.createSky`, `effects.createFog`, `effects.createVolumetricFog`, `effects.createDecal`, `effects.capabilities` | `EXPERIMENTAL` | Real lazy upstream-backed factories now exist (analytic `SkyMesh`, TSL fog / height-fog / godrays, projected `DecalGeometry`). They are **decorative approximations**, not participating-media ray marching or full spectral atmospheric transport; missing upstream modules return `null`, never a fabricated mesh. Exposure is not proof of a rendered effect, so no gate marker or `VERIFIED` status is attached. |
| `reconstruction.*` | `VERIFIED CALLABLE` (gate) | Provider availability is explicit; no real-time denoise cost is claimed. |

Visual quality and physical/chemical accuracy are separate concerns. Graphics
presets expose **applied** settings plus an explicit `UNSUPPORTED_FEATURES`
list; they never mutate physics or chemistry. GPU frame time, GPU memory and
denoise cost remain unmeasured (`null`) in the showcase telemetry. Remote-effect
routes such as `effects.water` and `effects.vegetationInstancing` are upstream
visual assets, not fluid solvers or virtualized-geometry (Nanite-equivalent)
claims.

### OPERATION PRISM: path tracing, neural denoise, effects

Additive subpath exports are available; all are lazy and never evaluated on
import of `physx-web`:

```ts
import { createPathTracer } from "physx-web/pathtracing";
import { createPathTracingPipeline } from "physx-web/pathtracing-pipeline";
import { createSky, createFog, createVolumetricFog, createDecal,
         getEffectsCapabilities } from "physx-web/effects";
import { createCinematicPass, createCascadedShadows, createReflectionProbe,
         applyLightmap, getCinematicCapabilities } from "physx-web/cinematic";
import { createOidnDenoiser, getOidnCapabilities } from "physx-web/oidn-denoiser";
```

- `createPathTracer(renderer, opts)` wraps the one shared-device upstream
  `WebGPUPathTracer`. It exposes `configure` (requested-vs-applied reporting),
  `render`, `renderSamples`, `getHDRTexture`, `changeCamera`, `updateCamera`,
  `updateScene`, `reset`, `pause`, `resume`, `cancel`, `exportImage`, `dispose`
  and telemetry. It returns `null` when the module is unavailable and always
  reports `EXPERIMENTAL` from `getStatus()`.
- `createPathTracingPipeline(tracer, renderer, opts)` composes the tracer's
  genuine accumulated HDR texture with the verified OIDN `DenoiserPass`.
  Denoising is never implicit per interactive sample: `denoiseCadence: 0` is the
  default and `denoiseNow()` / `sampleNow()` are explicit. Timings
  (`init`, `shaderCompile`, `firstFrame`, `steadySample`, `denoise`,
  `reconstruction`) are measured around real calls and stay `null` until then;
  no real-time claim is made.
- Effects factories are thin wrappers over upstream `SkyMesh`, TSL fog nodes and
  projected `DecalGeometry`. `getEffectsCapabilities()` reports which upstream
  modules resolved; a capability is exposure, not a rendered frame. These
  decorative effects are **not** participating-media ray marching or spectral
  atmospheric transport. Those two capabilities are separate, now-gated routes
  (`PhysX.volumetricClouds.create` and `PhysX.atmosphericTransport.create`,
  described below) driven by real upstream nodes — the decorative factories
  themselves still carry no gate. `graphics.unsupportedFeatures` now contains
  only the three V2 exclusions.
- `createVolumetricClouds`, `createAtmosphericTransport` and `createContactShadows`
  are additive lazy subpath exports (`physx-web/volumetric-clouds`,
  `physx-web/atmospheric-transport`, `physx-web/contact-shadows`). They wrap the
  pinned upstream modules documented in `THIRD_PARTY_NOTICES.md` and are each
  backed by their own real rendered-frame gate. The upstream clouds package
  declares a `three` peer of `>=0.184.0 <0.185.0` while this repository pins
  `three@0.187.0`; the drift is surfaced, not hidden, and bridged only by a TSL
  `struct` re-export shim that overrides nothing but `struct`.

`graphics.cinematicPathTracing` publishes the visual-only cinematic still
settings (`denoise: true`, `denoiseCadence: 0`); it never names a physics or
chemistry parameter.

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
// status.status === "VERIFIED CALLABLE", backed by the real-frame gate
// PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS — see the verification section below.
// The cinematic surface routes, oidn.createDenoiser and createPipeline are
// likewise VERIFIED CALLABLE, each by its OWN real-frame gate marker.

// RAW: lazy upstream access, caller owns the returned object, no native pointer.
const three = await PhysX.raw.modules.three();
```

## Verification for this surface

- Package/installability gate: `npm run verify` in `packages/physx-web`
  (13 structural checks over `dist/`).
- Genesis exposure gate: `node scripts/verify_genesis_api.mjs` from the repo root
  (12/12 checks; 97 entries, 57 grounded gate markers, 32 namespaces —
  structural, it never executes physics, rendering, or a tracer).
- Blacklist-resolution gate: `node scripts/verify_blacklist_graphics.mjs`
  (`PHYSX_BLACKLIST_GRAPHICS_PASS`, `failedAsserts: 0`). Asserts the **nine**
  resolved effects name pinned upstream modules and that `UNSUPPORTED_FEATURES`
  contains exactly the **three** V2 blockers (no silently enabled feature), with
  all three newly resolved blockers staying `verified === false`.
- Ultra-graphics gate: `node scripts/verify_ultra_graphics.mjs`
  (`PHYSX_ULTRA_GRAPHICS_PASS`, `failedAsserts: 0`, 83 checks), and package gate
  `node packages/physx-web/scripts/verify-package.mjs` (13/13 checks, 55 export
  targets). Both were re-run after the inventory changes.
- Two DISTINCT real path-tracing gates exist and are never conflated:
  - `node scripts/m31_pathtracing_gate.mjs` (`PHYSX_PATH_TRACING_REAL_FRAME_PASS`)
    drove the DIRECT upstream `WebGPUPathTracer` on one 64×64 canvas for 6
    `renderSample()` calls, with a genuine GPU sample-count readback (`min=4`,
    `max=4`, `avg=4`) and `renderTimeMs≈24655` (~24.7 s — far from real time).
    `gpuFrameTimeMs`, `gpuMemoryBytes` and `denoiseReconstructionMs` stay `null`.
    This gate qualifies the upstream tracer only and promotes no public entry.
  - `node scripts/m31_pathtracing_public_gate.mjs`
    (`PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS`) drove the SAME production wrapper
    through `PhysX.graphics.pathtracing` / `PhysX.pathtracing.create` in headless
    Chrome: 64×64, 6 accumulated `render()` calls + `requestAnimationFrame`,
    GPU sample-count readback `min=4`, `renderTimeMs≈11169`, and a presented PNG
    framebuffer. This is the gate that promotes exactly `pathtracing.create`,
    `pathtracing.status` and `graphics.pathtracing` to `VERIFIED CALLABLE`.
- Cinematic surface-frame gate: `node scripts/m31_graphics_surface_frames_gate.mjs`
  (`PHYSX_GRAPHICS_SURFACE_FRAMES_PASS`; runner id
  `m31-graphics-surface-frames-driver` at
  `scripts/verify_m31_targeted.mjs:483-488`). Orchestrator-measured real
  headless-Chrome result: 64×64, 10 framebuffer readbacks, `fatal:null`; sepia
  delta 43229, rgb-shift delta 307, bloom delta 1396394, reflection-probe delta
  1115251, lightmap delta 726768 (channel 0). A real upstream `CSM` instance with
  3 directional lights and `USE_CSM`/`CSM_CASCADES`/`CSM_FADE` defines was
  captured; its delta is informational only (WebGPU maps `PCFSoftShadowMap` to
  `PCFShadowMap`; the WebGL `onBeforeCompile` patch is not consumed by WebGPU
  NodeMaterials). GTAO here is screen-space AO, never contact shadows. GPU frame
  time and GPU memory metrics stay `null`. This gate promotes the four framed
  `cinematic.*` routes only (`scripts/verify_blacklist_graphics.mjs:151-170`).
- OIDN + pipeline gate: `node scripts/m31_oidn_webgpu_frame_gate.mjs`
  (`PHYSX_OIDN_WEBGPU_FRAME_PASS`; runner id `m31-oidn-webgpu-frame-driver` at
  `scripts/verify_m31_targeted.mjs:492-497`). Orchestrator-measured real
  headless-Chrome result: `fatal:null`; OIDN runtime status `EXPERIMENTAL`, mode
  color-only, `complete:true`, `progressEvents:1`, `errorEvents:0`,
  `colorOnlyFallbacks:1`, `auxInputsUsed:0`, noise ~0.1714 → ~0.0117. The composed
  `createPipeline` route reported `getModelName()` `rt_ldr_small` → `rt_hdr_small`
  after `denoiseNow()`, sample counts `min=max=avg=6`, `renderTimeMs≈713`, output
  `[64,64]`, `reconstructionMs:null`. It uses `DenoiserPass` from
  `src/reconstruction.ts`, **not** the OIDN wrapper; no real-time claim is made.
  This gate promotes `oidn.createDenoiser` and `pathtracing.createPipeline`. Both
  new gates can be driven together with
  `node scripts/verify_m31_targeted.mjs --only=m31-graphics-surface-frames-driver,m31-oidn-webgpu-frame-driver --force`
  (`--only` / `--force` are parsed at `scripts/verify_m31_targeted.mjs:47-72` and
  advertised by its `--help` output).
- Volumetric-clouds gate: `node scripts/m31_volumetric_clouds_gate.mjs`
  (`PHYSX_VOLUMETRIC_CLOUDS_PASS`; runner id `m31-volumetric-clouds-driver`).
  Real headless-Chrome result: 64×64, 7 genuine framebuffer readbacks (two
  throwaway raymarched warm-up frames are mandatory because upstream
  `CloudsResolveNode` reprojects from the previous frame), density signature
  `111225`, sun-illumination delta `86097`, upstream `CloudShadowNode`
  cloud-shadow delta `6342`, `gatePassed:true`, `failedAsserts:0`. This gate
  promotes `volumetricClouds.create` only.
- Atmospheric-transport gate: `node scripts/m31_atmospheric_transport_gate.mjs`
  (`PHYSX_ATMOSPHERIC_TRANSPORT_PASS`; runner id
  `m31-atmospheric-transport-driver`). Real headless-Chrome result: 64×64,
  5 readbacks, baseline signature `2706880`, altitude-dependent transport delta
  `1713723`, sunset-coloration delta `16020`, distant-object attenuation
  `farHalfChange=122.66` vs `nearHalfChange=2`; sun direction from upstream
  `getSunDirectionECEF`. Upstream-caught external STBN fetch errors are logged
  but do not affect the gate. This gate promotes `atmosphericTransport.create`
  only.
- Contact-shadows gate: `node scripts/m31_contact_shadows_gate.mjs`
  (`PHYSX_CONTACT_SHADOWS_PASS`; runner id `m31-contact-shadows-driver`).
  `node --check` passed on both the fixture and the driver. Real headless-Chrome
  result: 64×64, 5 genuine RGBA readbacks; adding a shadow-casting group changed
  the framebuffer, a closer blocker darkened pixels, and `setBlur(8)` caused a
  further change; `results.deviceDestroyCalled === false`. Upstream
  `GaussianBlurNode` descriptor:
  `three/addons/tsl/display/GaussianBlurNode.js#gaussianBlur`,
  pinned at `three@0.187.0`. This gate promotes `contactShadows.create` only.
- GPU-heavy gates are serialized by the runner's cross-process lock and inherit
  `BelowNormal` CPU priority on Windows (`scripts/verify_m31_targeted.mjs:107-110`,
  `:228-254`); at most one runs at a time, and the fixtures stay 64×64.
- Browser gates remain the authority for functional claims. Seven distinct
  real-frame gates are documented here: two path-tracing gates (only the public
  route promotes entries), the cinematic surface-frame gate, the OIDN gate, and
  the three newly resolved blocker gates. Gate markers cited in the inventory
  point at those existing drivers; they are not re-run by the structural
  verifiers and are never upgraded on import success. Twelve entries across six
  promoting routes are now `VERIFIED CALLABLE` in the inventory; capability
  probes and RAW loaders (`oidn.capabilities`, `oidn.raw`,
  `cinematic.capabilities`, `graphics.resolvedFeatures`) stay `EXPERIMENTAL` /
  `RAW UPSTREAM ACCESS`, and all `RESOLVED_GRAPHICS_FEATURES`
  entries — including the three newly resolved blockers — keep `verified:false`.
  Unmeasured `gpuFrameTimeMs`, `gpuMemoryBytes` and `denoiseReconstructionMs`
  remain `null` for all routes.
