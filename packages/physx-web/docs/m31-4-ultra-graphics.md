# M31.4 — PRISM ULTRA graphics: PBR materials, presets, integrated showcase

This page documents the M31.4 increment of OPERATION PRISM ULTRA: two new public
entries (`physx-web/materials`, `physx-web/graphics-presets`) and one integrated,
real-browser showcase. Every claim below is tied to code that exists on disk and
to a measurement that was actually executed. Capabilities that are **not**
implemented are listed explicitly; nothing is presented as VERIFIED that is
EXPERIMENTAL.

## Scope and policy

PRISM ULTRA pushes visual quality by **reusing proven upstream libraries**, not
by writing a new engine. This increment reuses:

- `three@0.187.0` `MeshPhysicalMaterial` for PBR materials (`"three"` specifier).
- `three/webgpu` `MeshPhysicalNodeMaterial` plus the real `three/tsl` namespace
  for node-material/TSL graphs.
- The existing M27 shared `GPUDevice` + `physx-web/rendering` `WebGPURenderer`
  and `physx-web/lighting` studio lighting.
- The M31.3 `reconstruction.QualityMode` + `QUALITY_RENDER_SCALE` vocabulary for
  preset render-scale/upscale settings.

Third-party modules are **never statically imported** into the public entries:
they are resolved through `loadModule` on first use, following the lazy,
fail-closed pattern of `rendering.ts` / `lighting.ts`. A missing constructor or
namespace produces a typed error, never a fabricated material.

Simulation accuracy is never traded for FPS. Every resolved graphics preset
carries `simulationUntouched: true`, `physicsParameterKeys: []`, and status
`EXPERIMENTAL` — visual quality and physics/chemistry fidelity are separate
concerns.

## Public exports

### `physx-web/materials` (`src/materials.ts`)

- Seven named presets: `glass`, `polished-metal`, `concrete`, `wet-surface`,
  `skin`, `rubber`, `water`. Each is a frozen plain-data `PhysicalMaterialSpec`
  whose keys are documented `THREE.MeshPhysicalMaterial` constructor parameters
  in three@0.187.0 with deterministic constant values (not measured data).
- `createMaterial(preset, options?)` — lazily loads `"three"`, constructs a real
  `MeshPhysicalMaterial`, and returns a `MaterialHandle`.
- `createPhysicalMaterial(spec, options?)` — passes every caller key through; no
  silent filtering.
- `createNodeMaterial(spec, options?)` — lazily loads `"three/webgpu"` and the
  real `MeshPhysicalNodeMaterial`; fails closed if either is unavailable.
- `getTslAccess()` — returns the real `three/tsl` namespace, an honest
  `nodeMaterialAvailable` flag, and the pinned specifiers.
- `applyPreset()` on a handle calls the real `material.setValues(...)` and
  updates the reported current preset.
- `getMaterialTelemetry()` — counts only real constructions/disposals and preset
  applications.

`skin` is an **approximation** using real `transmission`, `thickness`,
`attenuationColor`, `attenuationDistance`, and `sheen` parameters. Three.js has
no dedicated subsurface-scattering BRDF; the doc comment and the Node gate both
state this. It is not true SSS.

Typed errors: `INVALID_MATERIAL_SPEC`, `UNKNOWN_MATERIAL_PRESET`,
`OPTIONAL_MODULE_UNAVAILABLE`, `MATERIAL_DISPOSED`.

### `physx-web/graphics-presets` (`src/graphics-presets.ts`)

- Five frozen named presets — `performance`, `balanced`, `high`, `ultra`,
  `cinematic` — plus individually configurable `Custom`.
- `detectGraphicsHardware(device)` — reads real `GPUDevice.limits`
  (`maxTextureDimension2D`, `maxBufferSize`, `maxStorageBufferBindingSize`,
  `maxComputeInvocationsPerWorkgroup`, `maxComputeWorkgroupStorageSize`,
  `maxTextureArrayLayers`). Without a real `limits` object it reports
  `detected: false` / tier `unknown`; it never fabricates capabilities.
- `autoGraphicsPreset(hardware)` — conservative mapping; unknown hardware maps
  to `balanced`.
- `resolveGraphicsPreset(name, hardware, overrides?)` — clamps out-of-range
  overrides to valid ranges, reports every clamp/override for audit, disables
  FXAA while spatial upscaling is active, and clamps shadow-map size to the
  device's real `maxTextureDimension2D`.
- `GRAPHICS_PRESET_NAMES`, `UNSUPPORTED_FEATURES`, and the preset settings are
  frozen plain data.

Individually configurable settings: render scale, DPR cap, shadows, shadow-map
size, bloom, tone mapping, vignette, FXAA, denoise, denoise effect, upscale
quality, anisotropy, mipmaps, instancing, LOD, environment intensity.

Expensive OIDN denoise is **opt-in for `cinematic` only**, never an interactive
default. Interactive tiers keep reconstruction spatial upscaling; `ultra` and
`cinematic` stay native resolution.

Blacklist resolution (see `OPERATION GRAPHICS CLOSURE` below): six formerly
blacklisted effects are now **resolved through pinned, real upstream
implementations** and exposed via `PhysX.cinematic` — depth-of-field,
motion-blur, cascaded shadows, screen-space ambient occlusion (AO), screen-space
global illumination, and subsurface scattering. The AO entry is screen-space AO
only: it is **not** contact shadows, and no contact-shadow claim is made
(`packages/physx-web/src/graphics-presets.ts:205`). Each entry in
`RESOLVED_GRAPHICS_FEATURES` names its exact pinned upstream export and Genesis
route; its `verified` flag stays `false` by design. Frame-level evidence lives in
the API inventory, not in that provenance flag.

Only six items remain **explicitly unsupported**, each with an exact blocker in
`UNSUPPORTED_FEATURES` (never silently enabled):

| Blocker | Exact reason |
|---|---|
| `volumetric-clouds` | No compatible established upstream volumetric-cloud implementation is pinned. Upstream `Sky.js` clouds are a procedural sky approximation, not ray-marched volumetric clouds. |
| `full-atmospheric-transport` | Only the analytic `Sky.js` model is integrated (decorative); no full spectral atmospheric-transport simulation exists in the pinned three.js tree. |
| `hardware-ray-tracing` | V2 exclusion (mission scope): no native DXR / Vulkan RT / OptiX backend is permitted and no WebGPU hardware RT API exists to bind. |
| `native-dlss-ray-reconstruction` | V2 exclusion: NVIDIA DLSS / DLSS Ray Reconstruction are native-driver features with no open WebGPU upstream implementation. |
| `amd-ray-regeneration` | V2 exclusion: AMD Ray Regeneration is a native-driver feature with no open WebGPU upstream implementation. |
| `contact-shadows` | `three/addons/tsl/display/GTAONode.js` is depth/normal-based screen-space ambient occlusion, not dedicated contact shadows (no shadow-map or ray-traced contact-shadow term); it is registered separately as `screen-space-ambient-occlusion` and never claimed as contact shadows (`packages/physx-web/src/graphics-presets.ts:205`). |

## Verification actually executed

Date: 2026-11-29. Environment: Windows, real Chrome
(`C:\Program Files\Google\Chrome\Application\chrome.exe`), real WebGPU device,
MX450-class hardware. Fixture resolution 64×64, two meshes / 12 triangles, zero
external textures (resource-conscious; heavy benchmarks reserved for RTX 5090).

Commands executed and results:

| Command | Result |
|---|---|
| `npm run build` (packages/physx-web) | PASS — 37 export targets, verbatim vendor tree |
| `npm run typecheck` (packages/physx-web) | PASS — `tsc --noEmit --strict` |
| `npm run verify` (packages/physx-web) | PASS — 13/13 checks |
| `node scripts/verify_ultra_graphics.mjs` | PASS — `PHYSX_ULTRA_GRAPHICS_PASS`, `failedAsserts: 0` (83 checks) |
| `node scripts/m31_4_ultra_showcase_driver.mjs` | PASS — browser gate passed, 30/30 driver asserts, `failedAsserts: 0` |
| `node scripts/verify_m31_targeted.mjs --only=ultra-graphics-node,m31-4-ultra-showcase-driver --force` | PASS — 2/2 gates, legacy suite not enabled |
| `node scripts/m31_graphics_surface_frames_gate.mjs` | PASS (orchestrator-measured in real headless Chrome, not re-run by this documentation lane) — `PHYSX_GRAPHICS_SURFACE_FRAMES_PASS`, 10 readbacks, `fatal:null`; runner id `m31-graphics-surface-frames-driver` |
| `node scripts/m31_oidn_webgpu_frame_gate.mjs` | PASS (orchestrator-measured in real headless Chrome, not re-run by this documentation lane) — `PHYSX_OIDN_WEBGPU_FRAME_PASS`, color-only OIDN `complete:true`, `fatal:null`; runner id `m31-oidn-webgpu-frame-driver` |
| `node scripts/verify_m31_targeted.mjs --only=m31-graphics-surface-frames-driver,m31-oidn-webgpu-frame-driver --force` | Reproduction command for the two new gates (`--only`/`--force` parsed at `scripts/verify_m31_targeted.mjs:47-72`; ids at `:483-497`). Not re-run by this documentation lane. |

### Measured showcase results (real framebuffer readback)

- Backend: `webgpu`; renderer import path `three/webgpu`; one shared device
  (`m27:token=1`) adopted by the `WebGPURenderer`.
- Hardware detected from real `GPUDevice.limits`: tier `high`,
  `maxTextureDimension2D=8192`, `maxBufferSize=268435456`,
  `maxStorageBufferBindingSize=134217728`,
  `maxComputeInvocationsPerWorkgroup=256`,
  `maxComputeWorkgroupStorageSize=16384`, `maxTextureArrayLayers=256`.
- Auto-selected preset: `ultra`; resolved settings `renderScale=1`,
  `dprCap=2`, shadows on, `shadowMapSize=2048`, `bloom=0.35`,
  `toneMapping=aces`, `vignette=0.22`, FXAA off, denoise off,
  `upscaleQuality=native-aa`, `anisotropy=16`, mipmaps/instancing on, LOD off,
  `envMapIntensity=1.3`. `simulationUntouched=true`,
  `physicsParameterKeys=[]`, status `EXPERIMENTAL`.
- Studio lighting: 5 real light objects (1 ambient, 1 hemisphere, 1 directional,
  2 point), shadows requested; no HDR environment map is bundled.
- Six real `MeshPhysicalMaterial` instances constructed; TSL access probe found
  the real `three/tsl` `vec3` export and `MeshPhysicalNodeMaterial`.
- Frame timing over 25 real renderer calls at 64×64: CPU
  **P50 = 0.80 ms**, **P95 = 4.70 ms** (min 0.5 ms, max 75 ms on the cold
  first frame). **2 real `readRenderTargetPixelsAsync` readbacks**; last
  readback 15.5 ms.
- Rendered output (frame A): non-black fraction 0.539, max channel 110, 8
  distinct quantized colors. After `applyPreset('water')` on the right mesh,
  frame B right-half average dropped from 98.4 to 9.4 — a measured delta of
  **89.03**, proving the pixel change came from a real material mutation.
- All six materials disposed exactly once; telemetry counted 6 constructions /
  6 disposals.

Honestly **unmeasured** in this showcase (reported as `null`, not fabricated):

- GPU frame time — no GPU timer query is integrated; CPU wall time is not GPU
  time.
- Denoise/reconstruction cost — no denoiser/upscaler pass is wired into this
  showcase; see the M31.3 reconstruction gate for that measurement.
- GPU memory usage — WebGPU exposes no GPU-memory query; real device limits are
  recorded instead.

Browser notes: a harmless `favicon.ico` 404 and a Chrome warning that
`powerPreference` is ignored on Windows. Neither affects the rendered output.

## Reproducing

```bash
cd packages/physx-web
npm run build && npm run typecheck && npm run verify
cd ../..
node scripts/verify_ultra_graphics.mjs
node scripts/m31_4_ultra_showcase_driver.mjs
node scripts/verify_m31_targeted.mjs \
  --only=ultra-graphics-node,m31-4-ultra-showcase-driver --force
```

The showcase is `examples/m31-4-ultra-showcase/`. It writes a marker as the
first line of `<pre id="output">` (`PHYSX_M31_4_ULTRA_SHOWCASE_PASS`) followed by
one JSON payload with `results`, `checks`, and `fatal`.

## OPERATION GRAPHICS CLOSURE — blacklist resolution (this increment)

This increment resolves the documented non-V2 graphics blacklist using existing
upstream implementations only. No new physics engine was introduced, no JS
physics fallback was added, and no algorithm was re-invented.

**Verified through a real browser frame**

- `PhysX.graphics.pathtracing` and `PhysX.pathtracing.create` /
  `PhysX.pathtracing.status` are `VERIFIED CALLABLE` in the API inventory. The
  new gate `scripts/m31_pathtracing_public_gate.mjs`
  (`PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS`) drove the **same production wrapper**
  through the unified Genesis facade in headless Chrome: 64×64, 6 accumulated
  `render()` calls, GPU sample-count readback `min=4`, `renderTimeMs≈11169`, and a
  presented PNG framebuffer. The earlier `PHYSX_PATH_TRACING_REAL_FRAME_PASS`
  gate drove upstream directly and remains intact but does **not** promote these
  public entries. Import/constructor success alone never qualifies a route.

**Verified through their own real browser frames (M31 close-out)**

- `PhysX.cinematic.pass`, `cinematic.cascadedShadows`,
  `cinematic.reflectionProbe` and `cinematic.applyLightmap` are `VERIFIED CALLABLE`
  in the API inventory. `scripts/m31_graphics_surface_frames_gate.mjs`
  (`PHYSX_GRAPHICS_SURFACE_FRAMES_PASS`) drove sepia/rgb-shift/bloom TSL passes,
  a real upstream `CSM` instance (3 directional lights,
  `USE_CSM`/`CSM_CASCADES`/`CSM_FADE` defines), a PMREM baked probe and a
  channel-0 lightmap in real headless-Chrome frames with pixel readbacks
  (10 readbacks, `fatal:null`; deltas: sepia 43229, rgb-shift 307, bloom 1396394,
  probe 1115251, lightmap 726768). CSM's delta is informational only (WebGPU
  maps `PCFSoftShadowMap` to `PCFShadowMap`; the WebGL `onBeforeCompile` patch is
  not consumed by WebGPU NodeMaterials); GTAO is screen-space AO, not contact
  shadows. GPU frame time and GPU memory stay `null`.
- `PhysX.oidn.createDenoiser` and `PhysX.pathtracing.createPipeline` are
  `VERIFIED CALLABLE` in the API inventory.
  `scripts/m31_oidn_webgpu_frame_gate.mjs` (`PHYSX_OIDN_WEBGPU_FRAME_PASS`) drove
  the real `OIDNDenoiser` (`oidn-webgpu@0.6.1` runtime + four vendored `.tza`
  weights) in color-only mode: `complete:true`, `progressEvents:1`,
  `errorEvents:0`, `colorOnlyFallbacks:1`, `auxInputsUsed:0`, noise ~0.1714 →
  ~0.0117, `fatal:null`. Albedo+normal HDR guides are supported by the wrapper
  but were not used in that frame. The composed pipeline used `DenoiserPass`
  from `src/reconstruction.ts` (**not** the OIDN wrapper): `getModelName()`
  reported `rt_ldr_small` before and `rt_hdr_small` after `denoiseNow()`, sample
  counts `min=max=avg=6`, `renderTimeMs≈713`, output `[64,64]`,
  `reconstructionMs:null`. Denoising stays explicit (`denoiseCadence: 0`); the
  working `DenoiserPass` under `PhysX.reconstruction` is preserved, and no
  real-time claim is made.

**Still exposed, not promoted (no rendered-frame evidence)**

- Capability probes and RAW loaders (`PhysX.oidn.capabilities`, `PhysX.oidn.raw`,
  `PhysX.cinematic.capabilities`, `PhysX.graphics.resolvedFeatures`) stay
  `EXPERIMENTAL` / `AVAILABLE THROUGH RAW UPSTREAM API`. Missing modules or
  missing real inputs still fail closed.
- The remaining cinematic descriptors (DOF, motion blur, LUT, SSGI, SSR, SSS,
  AO, godrays, AA, grading) and the `RESOLVED_GRAPHICS_FEATURES` provenance
  registry carry no rendered-frame gate; their `verified` flag stays `false`.
  Import/constructor success alone never qualifies a route.

The public-route gate is registered as `m31-pathtracing-public-driver` in
`scripts/verify_m31_targeted.mjs`; the two close-out gates are registered as
`m31-graphics-surface-frames-driver` and `m31-oidn-webgpu-frame-driver`
(`scripts/verify_m31_targeted.mjs:473-497`). GPU-heavy gates are serialized by
the runner's cross-process lock and inherit `BelowNormal` CPU priority on Windows
(`scripts/verify_m31_targeted.mjs:107-110`, `:228-254`); at most one runs at a
time, with 64×64 fixtures.

Targeted commands executed and results:

| Command | Result |
|---|---|
| `node scripts/verify_genesis_api.mjs` | PASS — 12/12 checks; 94 entries @ 0.31.0; 48 grounded gate markers |
| `node scripts/verify_blacklist_graphics.mjs` | PASS — `PHYSX_BLACKLIST_GRAPHICS_PASS`, `failedAsserts: 0` |
| `node scripts/m31_pathtracing_public_gate.mjs` | PASS — `PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS`, `failedAsserts: 0` |
| `node scripts/verify_m31_targeted.mjs --only=audit,strict-tsc,build,blacklist-graphics-node,m31-pathtracing-public-driver` | PASS — `TARGETED_EXIT=0`, `failed: []`; legacy suite not enabled |

## Limitations

- Graphics presets remain `EXPERIMENTAL` (configuration, not a rendered-frame
  claim). Verified claims are scoped to the public path-tracing wrapper, the
  four framed cinematic routes and the two OIDN/pipeline routes.
- Capability probes and RAW loaders (`PhysX.cinematic.capabilities`,
  `PhysX.oidn.capabilities`, `PhysX.oidn.raw`,
  `PhysX.graphics.resolvedFeatures`) remain `EXPERIMENTAL` /
  `AVAILABLE THROUGH RAW UPSTREAM API`; only the specific framed routes are
  promoted.
- Only the six exact blockers in the table above remain unsupported, including
  `contact-shadows` (the resolved AO route is screen-space AO only). The six
  resolved effects are provenance entries in `RESOLVED_GRAPHICS_FEATURES`; their
  `verified` flag stays `false` even where a route was separately framed.
- No full legacy regression suite was run; its 14 gates remain reserved for
  M33 / V1.0 release qualification. M32 performance/hardware tuning is PARTIAL
  (commits `b2f7862`, preceded by `e3c37f4`); M33 cross-platform qualification
  is NOT STARTED.
- Fixtures are small (64×64) on an MX450-class GPU; these numbers are not
  representative of high-resolution/RTX-class performance. No GPU-heavy process
  ran concurrently. Unrelated dirty files under `physx/` were preserved and are
  outside this increment.
