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
- **`SURFACE_KINETICS` (`0x20`) is unclaimed on every backend**, including
  `CANTERA_ORACLE` (`0x1fdf`). No backend mask contains that bit.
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
- **The proposed `0x2000` device-buffer ABI bit is not defined or implemented.**
  This binding marshals host SoA buffers only; do not promote the bit or assume
  device-buffer ownership.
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
- **The built `dist/` directory was absent at the audited tree** (HEAD
  `95e9d53aedc9872a3938901d239c9b46d7798681`). The declared export subpaths
  point into `dist/`, so runtime behavior must be confirmed against a real
  published build.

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

**The only six items that remain unsupported**, each with an exact blocker and
never silently enabled:

- **`contact-shadows`** — upstream `GTAONode.js#ao` is Ground Truth Ambient
  Occlusion, a depth/normal-based **screen-space** ambient-occlusion post-process,
  **not** dedicated contact shadows (no shadow-map or ray-traced contact-shadow
  term). Registered separately as `screen-space-ambient-occlusion`; never claimed
  as contact shadows.
- **`volumetric-clouds`** — no compatible established upstream ray-marched
  volumetric-cloud implementation is pinned. `three/addons/objects/Sky.js`
  exposes only procedural cloud uniforms (`cloudScale`/`cloudSpeed`/
  `cloudCoverage`/`cloudDensity`/`cloudElevation`) in its analytic sky shader;
  `SkyMesh.js` is a Preetham analytic skydome; and the path tracer's fog-volume
  branch is commented out at `PathtracerBVHComputeData.js:670-706`. Not claimed
  equivalent to ray-marched volumetric clouds.
- **`full-atmospheric-transport`** — only an analytic sky approximation is
  integrated: `Sky.js` / `SkyMesh.js` implement the Preetham analytic daylight
  model, and `three-gpu-pathtracer`'s `medium.wgsl.js` models participating-media
  subsurface scattering, not spectral atmospheric transport. No full spectral
  atmospheric-transport simulation exists in the pinned trees or is claimed.
- **`hardware-ray-tracing`** — V2 exclusion (mission scope): no native DXR /
  Vulkan RT / OptiX backend is permitted, and no WebGPU hardware-RT API exists
  to bind.
- **`native-dlss-ray-reconstruction`** — V2 exclusion: NVIDIA DLSS / DLSS Ray
  Reconstruction are native-driver features with no open WebGPU upstream.
- **`amd-ray-regeneration`** — V2 exclusion: AMD Ray Regeneration is a
  native-driver feature with no open WebGPU upstream.

Scope boundaries: M32 performance/hardware tuning and M33 cross-platform
qualification plus full legacy regression have not started. Graphics presets
never mutate physics or chemistry; every preset is `simulationUntouched: true`
with an empty `physicsParameterKeys`.

## Evidence honesty

- Gate names cited throughout these docs (for example `M27_RENDER_INTEROP_PASS`,
  `M28_USER_WGSL_PHYSICS_PASS`, `PHYSX_CHEMISTRY_JACOBIAN_PASS`) are
  **script-defined terminal markers** whose literal presence was verified in
  source. They are not execution results.
- Documented run logs predate the audited HEAD and are cited with provenance
  only; no hardware result beyond the single MX450 record is asserted.
- **No gate was executed to produce this documentation set.** No build, pack,
  publish, commit, or browser verification was performed by this lane.

The machine-readable form of these boundaries is available as
`KNOWN_LIMITATIONS` from `physx-web/capabilities`.

```js
import { KNOWN_LIMITATIONS, GATE_MARKERS } from "physx-web/capabilities";

console.log(KNOWN_LIMITATIONS); // explicit, extended boundaries
console.log(GATE_MARKERS);      // script-defined markers, not results
```
