# Limitations

These boundaries are **extended and explicit**. They are drawn from production
source and audited evidence, not from planning documents. A capability not
listed here as supported should be treated as unverified.

## Chemistry

- **Cross-GPU verification is open beyond the recorded device.** Native-GPU
  chemistry evidence is limited to a single NVIDIA MX450 (compute capability
  7.5) with GRI-Mech 3.0 (53 species / 325 reactions, batch `n=12`). No
  cross-GPU result is claimed.
- **No distinct browser WASM-GPU chemistry route exists.** `BROWSER_GPU` and
  `WASM_HOST` (mask `0x180f` each) run the same generated WGSL mechanism; the
  WASM host is the `DETAILED_CPU` compatibility path, not a separate
  GPU-through-WASM solver.
- **The shared gas-phase `SURFACE_KINETICS` (`0x20`) bit remains unset.**
  Separate, backend-specific APIs are implemented: Node Cantera
  `Interface`/`ReactorSurface` and native CPU TChem SimpleSurface support
  reaction rates, surface coverage, and tested gas coupling. The native CPU
  route was differentially checked against Cantera; native CUDA surface
  execution, WebGPU surface execution, and WASM surface execution are not
  implemented or qualified. Do not infer surface support from the shared
  gas-phase capability masks.
- **The sensitivity partial derivative `ddX` is unvalidated and reported with
  `claimed: false`.** The advanced oracle's Jacobian FD self-check validates
  the analytic T and concentration columns; `ddX` is reported but deliberately
  not claimed.
- **TChem analytic-Jacobian FD self-check has known column behavior.** The P
  column is zero by construction; the T column is convention-sensitive and
  step-size independent; the Y (concentration) columns are FD-exact. Upstream
  `pxwChemJacobian` is bound but unadvertised on the four gas-phase backends,
  so it must not be advertised as a verified Newton/gradient input there.
- **`ReactorNet` is never pickled.** Checkpoint/replay uses serialization-based
  explicit state capture only: phase state + volume + `syncState()` +
  `reinitialize()`. Do not assume a reactor network object itself can be
  persisted.
- **Chemistry device-buffer routes are backend-specific.** M30 can run on
  caller-owned WebGPU storage buffers and exposes a borrowed view of its own
  persistent buffers. A versioned native CUDA device-buffer C ABI is also
  implemented and qualified on the WSL2 MX450 test system, with explicit
  ownership, synchronization, transfer counts, numerical parity, and CUDA
  event timing. This does not establish cross-GPU or bare-metal Linux support.
- **`CANTERA_ORACLE` is Node-only by default**, and the Cantera bridge reports
  the kinetics Jacobian as `UNSUPPORTED`; verified Jacobians come from the
  advanced Cantera path, not that bridge.

## Physics and packaging

- **No JavaScript physics fallback.** Advanced features dispatch to WGSL compute
  on a real WebGPU device or to native C++ through the C ABI. Failed
  preconditions report `available: false` with an `unavailableReason` rather
  than a CPU simulation.
- **WebGPU requires a secure context and `navigator.gpu`.** Probe flags and
  capability descriptions are deliberately narrow; they do not imply broad
  custom-filter or full-manifold support.
- **No default export and no milestone barrel.** All symbols are named exports
  from the declared package subpaths.
- **Distinct code paths must not be conflated.** The synchronous native/WASM C
  ABI, the TypeScript cwrap facade, and the WebGPU backend are separate; none
  is a wrapper around another.
- **The V0.1 build emits ESM, declarations, WASM and decoder assets.** A
  tarball presence or successful import is not browser-runtime or hardware
  qualification; use the release-specific gate results and backend matrix.

## Graphics (OPERATION GRAPHICS CLOSURE)

The former non-V2 graphics blacklist was resolved with **existing pinned upstream
implementations only** — no new engine, no JS physics fallback, no re-invented
algorithm. The machine-readable registries are `RESOLVED_GRAPHICS_FEATURES` and
`UNSUPPORTED_FEATURES` from `physx-web/graphics-presets`, surfaced as
`PhysX.graphics.resolvedFeatures` / `PhysX.graphics.unsupportedFeatures`.

**Resolved (provenance, not itself a rendered-frame claim).** Each maps to a real
pinned upstream export and a Genesis route. The `verified` flag in this registry
stays `false` by design (the `verify_ultra_graphics` gate asserts it); promotion
is recorded separately in the machine-readable API inventory, and only for the
exact routes a real browser frame actually drove:

| Effect | Pinned upstream | Genesis route | Framed route? |
|---|---|---|---|
| `depth-of-field` | `three/addons/tsl/display/DepthOfFieldNode.js#dof` | `PhysX.cinematic.pass('depth-of-field')` | no |
| `motion-blur` | `three/addons/tsl/display/MotionBlur.js#motionBlur` | `PhysX.cinematic.pass('motion-blur')` | no |
| `cascaded-shadows` | `three/addons/csm/CSM.js#CSM + CSMShadowNode` | `PhysX.cinematic.cascadedShadows()` | yes (delta informational only) |
| `screen-space-ambient-occlusion` | `three/addons/tsl/display/GTAONode.js#ao` | `PhysX.cinematic.pass('ao')` | no |
| `screen-space-global-illumination` | `three/addons/tsl/display/SSGINode.js#ssgi` | `PhysX.cinematic.pass('ssgi')` | no |
| `subsurface-scattering` | `three/addons/tsl/display/SSSNode.js#sss` | `PhysX.cinematic.pass('sss')` | no |
| `volumetric-clouds` | `@yong_three/three-clouds/webgpu#CloudsNode + CloudShadowNode` | `PhysX.volumetricClouds.create` | yes (`PHYSX_VOLUMETRIC_CLOUDS_PASS`) |
| `full-atmospheric-transport` | `@takram/three-atmosphere/webgpu#aerialPerspective` (RenderPipeline) | `PhysX.atmosphericTransport.create` | yes (`PHYSX_ATMOSPHERIC_TRANSPORT_PASS`) |
| `contact-shadows` | `three/addons/tsl/display/GaussianBlurNode.js#gaussianBlur` + depth RenderTarget | `PhysX.contactShadows.create` | yes (`PHYSX_CONTACT_SHADOWS_PASS`) |

The last three rows are the former blockers, now resolved through their own
real rendered-frame gates. All nine `verified` flags stay `false` by design;
only the exact production wrapper route a gate actually drove is promoted in
the API inventory. The three new subpath exports are lazy and use the existing
shared `GPUDevice`; no physics fallback and no locally re-invented renderer was
introduced. Pinned versions and license metadata are recorded in
`THIRD_PARTY_NOTICES.md`.

`PHYSX_GRAPHICS_SURFACE_FRAMES_PASS` drove the sepia, rgb-shift and bloom TSL
passes (`PhysX.cinematic.pass`), a real upstream CSM instance
(`cinematic.cascadedShadows`), a PMREM baked probe (`cinematic.reflectionProbe`)
and a channel-0 lightmap (`cinematic.applyLightmap`) in real browser frames with
pixel readbacks; those four inventory entries are `VERIFIED CALLABLE`. The CSM
frame delta is informational only — WebGPURenderer maps `PCFSoftShadowMap` to
`PCFShadowMap` and the WebGL `onBeforeCompile` patch is not consumed by WebGPU
NodeMaterials — and GTAO stays screen-space AO, never contact shadows. A probe
bake contributes to an image; it is not a light-transport claim.

`PHYSX_OIDN_WEBGPU_FRAME_PASS` separately drove the OIDN wrapper
(`PhysX.oidn.createDenoiser`: bundled `oidn-webgpu@0.6.1` + vendored `.tza`
weights, color-only, noise ~0.1714 -> ~0.0117) and the composed
`PhysX.pathtracing.createPipeline` route (which uses the `DenoiserPass` from
`src/reconstruction.ts`, **not** the OIDN wrapper) in real browser frames; those
two inventory entries are `VERIFIED CALLABLE`. Capability/probe and RAW loader
entries (`cinematic.capabilities`, `oidn.capabilities`, `oidn.raw`,
`graphics.resolvedFeatures`) stay non-VERIFIED: availability is not evidence.
The working `DenoiserPass` under `PhysX.reconstruction` is preserved, not replaced.

**The only three items that remain unsupported**, each a V2 mission-scope
exclusion with an exact blocker, never silently enabled:

- **`hardware-ray-tracing`** — V2 exclusion (mission scope): no native DXR /
  Vulkan RT / OptiX backend is permitted, and no WebGPU hardware-RT API exists
  to bind.
- **`native-dlss-ray-reconstruction`** — V2 exclusion: NVIDIA DLSS / DLSS Ray
  Reconstruction are native-driver features with no open WebGPU upstream.
- **`amd-ray-regeneration`** — V2 exclusion: AMD Ray Regeneration is a
  native-driver feature with no open WebGPU upstream.

### Boundaries of the three newly resolved blockers

The former `contact-shadows`, `volumetric-clouds` and
`full-atmospheric-transport` blockers now have real upstream implementations and
their own rendered-frame gates. Their numerical limits are documented rather
than hidden, and none of them supports an unrestricted accuracy claim:

- **Volumetric clouds (`PHYSX_VOLUMETRIC_CLOUDS_PASS`).** A real upstream WebGPU
  `CloudsNode` raymarch: multi-layer weather → shape → shape-detail 3D noise plus
  turbulence/detail, STBN blue-noise temporal jitter, a `128x128x64` 3D texture,
  and cascaded beer shadow maps via the upstream `CloudShadowNode`. It is a
  **finite-resolution, temporally reprojected** raymarch, not an analytic or
  decorative cloud approximation. Two genuine throwaway warm-up frames are
  required before measurement because the upstream `CloudsResolveNode`
  reprojects from the previous frame. The pinned clouds package declares a
  `three` peer of `>=0.184.0 <0.185.0` while this repository pins `three@0.187.0`;
  the drift is surfaced and bridged only by a TSL `struct` re-export shim.
  `getSunTransmittanceNode` supplies the WebGPU counterpart of the WebGL
  atmosphere-shadow hook. No cloud-accuracy or real-time claim is made.
- **Atmospheric transport (`PHYSX_ATMOSPHERIC_TRANSPORT_PASS`).** The pinned
  upstream model is Eric Bruneton's precomputed atmospheric scattering with a
  4D scattering LUT, plus Sébastien Hillaire's higher-order/multiple-scattering
  LUT, rendered through the upstream `RenderPipeline` and sampled as
  `aerialPerspective` over a real depth node. The three wavelengths are finite
  (`680/550/440 nm`), `worldToUnit=0.001`, `minCosLight=cos(120°)`, with an
  optional camera→object STBN raymarch and an altitude correction above ~10000 m;
  direct/indirect irradiance are approximated for small-scale scenes only. This
  is a **finite-wavelength, finite-LUT numerical model, not unrestricted spectral
  atmospheric transport**. Sun direction comes from upstream
  `getSunDirectionECEF`; supported coefficients, world-to-unit scale,
  ray-scattering samples and LUT dimensions can be changed through the public
  handle, then regenerated through the upstream pipeline. The in-memory LUT
  textures are reused within a context; there is no persistent cross-context
  cache. The decorative `Sky.js` / `SkyMesh.js` factories remain separate
  Preetham approximations.
- **Contact shadows (`PHYSX_CONTACT_SHADOWS_PASS`).** A dedicated depth-only
  `RenderTarget` plus the upstream `GaussianBlurNode` `gaussianBlur` factory
  (sigma 4 → kernel size 11, `premultipliedAlpha:false`), following the official
  three.js example. **Depth-target contact shadows only: no GTAO, no SSAO, no
  CSM quality is claimed.** The separate `screen-space-ambient-occlusion`
  (`GTAONode.js#ao`) and `cascaded-shadows` provenance entries remain distinct
  effects; the CSM frame delta in the cinematic gate is informational only.

For all three gates, `gpuFrameTimeMs`, `gpuMemoryBytes` and
`denoiseReconstructionMs` stay `null`; no timing or memory value was fabricated.

Scope boundaries (Full Limitations Audit): `M31.A` is **PASS within qualified
scope**, `M31.B` is **PARTIAL** (streaming-stall goal open), `M31.C` is
**PASS within qualified scope**, `M32` is **PARTIAL**, `M33` is **Deferred to
V1.1**, and the **full legacy regression was NOT RUN**. Graphics presets never
mutate physics or chemistry; every preset is `simulationUntouched: true` with an
empty `physicsParameterKeys`.

## Milestone status (Full Limitations Audit)

These are the exact values in `getCapabilities().milestones`. A PASS claim is
always scope-qualified and never implies a full legacy regression:

| Milestone | Status | Meaning |
|---|---|---|
| M31.A | PASS within qualified scope | The 12/12 APEX gate contract was re-executed (`PHYSX_M31_A_APEX_SDK_PASS`). No full legacy regression is implied. |
| M31.B | PARTIAL | Medium/large constrained-network first-playable gains verified; frame-stall goal, locked pre-change comparison, licensed representative assets and MX450 qualification remain open. |
| M31.C | PASS within qualified scope | A fresh Node 22.4.0 Debian WSL2 tarball consumer auto-loaded the packaged native PhysX addon, selected native-cuda, and passed falling-body simulation plus checkpoint restore on MX450 cc 7.5 without nativeHost injection. The same package passed TChem CPU SimpleSurface rates/coverage and CUDA device-buffer parity, explicit transfer accounting, and CUDA-event timing. Linux native CPU and committed-source scalar WASM were built and executed under Debian WSL2. Reconstruction reports provider-returned GPU timestamps where available; OIDN execution timing remains null because the provider does not expose timestamp placement. Bare-metal Linux, other Node ABIs, and other GPU/driver combinations remain unqualified. M31.B frame-pacing remains PARTIAL; M33 remains deferred. |
| M32 | PARTIAL | Lossless delivery, browser-delivery comparison and Linux package paths are recorded; WebGPU equivalence/correctness claims are not promoted here. |
| M33 | Deferred to V1.1 | No M33 capability is advertised in this inventory. |
| Full legacy regression | NOT RUN | No unqualified PASS is inferred from a public symbol resolving. |

API inventory counts are derived directly from the entries and exposed as
`getApiInventory().stats` (mirrored in `getCapabilities().stats`) — they are
never hardcoded. The last M31.B baseline was 142 entries (`VERIFIED CALLABLE`
81, `EXPOSED BUT NOT FULLY QUALIFIED` 35, `RAW UPSTREAM ACCESS` 11,
`EXPERIMENTAL` 11, `MISSING BINDING` 2, `BACKEND UNSUPPORTED` 2; verification
kinds gate 70, selftest 46, none 26). At this M31.C audit the derived inventory
contains 174 entries (`VERIFIED CALLABLE` 104, `EXPOSED BUT NOT FULLY QUALIFIED`
40, `RAW UPSTREAM ACCESS` 15, `EXPERIMENTAL` 11, `MISSING BINDING` 2,
`BACKEND UNSUPPORTED` 2; verification kinds gate 102, selftest 46, none 26).
These are dated audit observations; runtime counts continue to derive from entries.
An earlier manual audit tally recorded 65/44/33; those figures were superseded
by the derived counts and are not used by any runtime API.
All eight declared statuses and all three exposure values are present even
where an individual count is zero.

## M31.B HYPERSTREAM (Partial)

- `assets.chooseAdaptiveDelivery` and `assets.selectAdaptiveRepresentations`
  return an inspectable estimate and rewrite only caller-supplied identity,
  gzip or Zstandard URLs while retaining canonical digests. They are **not** a
  transfer manager and do not bundle HTTP requests.
- `assets.createBoundedTextureUploader`, `assets.createIndexedDBAssetCache`,
  `assets.createProgressiveDelivery` and `streaming.createProgressiveDelivery`
  remain `EXPOSED BUT NOT FULLY QUALIFIED`, with narrowly scoped gate evidence
  in the API inventory. IndexedDB recency touches are eventually consistent,
  and overlapping progressive-loader operations make telemetry sums
  non-additive wall-clock startup time.
- Adaptive-policy, Meshoptimizer, scheduling, uploader, persistent-cache,
  interrupted-download, runtime-restart and deferred-fluid checks were executed
  in this continuation. The browser benchmark, timing and remaining limitations
  are recorded in `m31-b-hyperstream.md`. No full legacy regression was run.

## Unresolved routes (recorded individually)

Every missing binding and unsupported route is recorded individually, with its
applicable backend and reason, in `getCapabilities().unsupportedRoutes` and in
`getApiInventory().unsupportedRoutes`:

| Route | Status | Backend | Reason |
|---|---|---|---|
| `PhysX.joints.status` | MISSING BINDING | `cpu-wasm` | Upstream joint construction exists but no safe browser binding is exposed. |
| `PhysX.vehicles.status` | MISSING BINDING | `cpu-wasm` | No typed vehicle controller binding is exposed in the browser package. |
| `PhysX.destruction.status` | BACKEND UNSUPPORTED | `native-cuda` | Blast is a native SDK with no verified browser gate. |
| `PhysX.effects.hardwareRayTracing` | BACKEND UNSUPPORTED | `webgpu` | No hardware ray tracing (RTX/DXR) backend is implemented or measured; symbol resolution alone is not evidence. |

## Evidence honesty

- Gate names cited throughout these docs (for example `M27_RENDER_INTEROP_PASS`,
  `M28_USER_WGSL_PHYSICS_PASS`, `PHYSX_CHEMISTRY_JACOBIAN_PASS`) are
  **script-defined terminal markers** whose literal presence was verified in
  source. They are not execution results. `GATE_MARKERS` lists known markers
  only; `getCapabilities().verificationPosture` separates `knownGateMarkers`
  from `executedGates` and `executedSelftests`.
- The APEX gate and named M31.B cache-restart, deferred-fluid, browser-cache and
  streaming checks were executed. M31 graphics/reconstruction, RESONANCE and
  unrelated M32 markers remain **KNOWN contracts**, not recorded runs.
- Documented run logs predate the audited HEAD and are cited with provenance
  only; no hardware result beyond the single MX450 record is asserted.
- The current M31.C closure ran strict TypeScript, a fresh package build,
  `verify-package` (18/18), and `verify:tchem-native` from a new tarball in a
  clean consumer. That consumer exercised native PhysX CUDA auto-loading,
  TChem SimpleSurface, and the TChem CUDA device-buffer path. The full legacy
  regression was not run; no npm publication was performed.

The machine-readable form of these boundaries is available as
`KNOWN_LIMITATIONS` from `physx-web/capabilities`.

```js
import { KNOWN_LIMITATIONS, GATE_MARKERS, getCapabilities } from "physx-web/capabilities";

console.log(KNOWN_LIMITATIONS); // explicit, extended boundaries
console.log(GATE_MARKERS);      // script-defined markers, not results

const caps = getCapabilities();
console.log(caps.milestones);          // scope-qualified statuses
console.log(caps.verificationPosture); // known markers vs executed evidence
console.log(caps.stats);               // derived inventory counts
console.log(caps.unsupportedRoutes);   // every unresolved route, individually
```
