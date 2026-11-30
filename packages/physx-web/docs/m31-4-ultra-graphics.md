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
motion-blur, cascaded shadows, contact shadows (AO), screen-space global
illumination, and subsurface scattering. Each entry in
`RESOLVED_GRAPHICS_FEATURES` names its exact pinned upstream export and Genesis
route; its `verified` flag stays `false` until a real browser frame drives that
route. They are provenance, not a rendered-frame claim.

Only five items remain **explicitly unsupported**, each with an exact blocker in
`UNSUPPORTED_FEATURES` (never silently enabled):

| Blocker | Exact reason |
|---|---|
| `volumetric-clouds` | No compatible established upstream volumetric-cloud implementation is pinned. Upstream `Sky.js` clouds are a procedural sky approximation, not ray-marched volumetric clouds. |
| `full-atmospheric-transport` | Only the analytic `Sky.js` model is integrated (decorative); no full spectral atmospheric-transport simulation exists in the pinned three.js tree. |
| `hardware-ray-tracing` | V2 exclusion (mission scope): no native DXR / Vulkan RT / OptiX backend is permitted and no WebGPU hardware RT API exists to bind. |
| `native-dlss-ray-reconstruction` | V2 exclusion: NVIDIA DLSS / DLSS Ray Reconstruction are native-driver features with no open WebGPU upstream implementation. |
| `amd-ray-regeneration` | V2 exclusion: AMD Ray Regeneration is a native-driver feature with no open WebGPU upstream implementation. |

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

**Exposed as EXPERIMENTAL (real upstream routes, awaiting their own browser frames)**

- `PhysX.cinematic` — lazy TSL display passes (DOF, motion blur, bloom, LUT,
  SSGI, SSR, SSS, AO, godrays, AA, grading), real upstream `CSM` +
  `CSMShadowNode` cascaded shadows, `PMREMGenerator`/`CubeCamera` reflection
  probes and caller-supplied lightmaps. Missing modules or missing real inputs
  fail closed.
- `PhysX.oidn` — real upstream `OIDNDenoiser` (`three-gpu-pathtracer/webgpu`)
  with the bundled `oidn-webgpu@0.6.1` runtime and four vendored `.tza` weights.
  Supports genuine albedo+normal HDR auxiliary guides and color-only mode. The
  working `DenoiserPass` under `PhysX.reconstruction` is preserved, not replaced.
- `PhysX.pathtracing.createPipeline` — composes the wrapper with the verified
  `DenoiserPass`; `denoiseCadence: 0` by default, no real-time claim.

The public-route gate is registered as `m31-pathtracing-public-driver` in
`scripts/verify_m31_targeted.mjs` and runs sequentially as the single
GPU-heavy process at `BelowNormal` priority with a small 64×64 fixture.

Targeted commands executed and results:

| Command | Result |
|---|---|
| `node scripts/verify_genesis_api.mjs` | PASS — 12/12 checks; 94 entries @ 0.31.0; 48 grounded gate markers |
| `node scripts/verify_blacklist_graphics.mjs` | PASS — `PHYSX_BLACKLIST_GRAPHICS_PASS`, `failedAsserts: 0` |
| `node scripts/m31_pathtracing_public_gate.mjs` | PASS — `PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS`, `failedAsserts: 0` |
| `node scripts/verify_m31_targeted.mjs --only=audit,strict-tsc,build,blacklist-graphics-node,m31-pathtracing-public-driver` | PASS — `TARGETED_EXIT=0`, `failed: []`; legacy suite not enabled |

## Limitations

- Graphics presets remain `EXPERIMENTAL` (configuration, not a rendered-frame
  claim). The verified claim is scoped to the public path-tracing wrapper route.
- `PhysX.cinematic`, `PhysX.oidn` and `PhysX.pathtracing.createPipeline` are
  `EXPERIMENTAL`: real upstream hooks are wired, but no functional browser frame
  has qualified those specific routes yet.
- Only the five exact blockers in the table above remain unsupported; the six
  resolved effects are provenance entries, not verified rendered frames.
- No full legacy regression suite was run; its 14 gates remain reserved for
  M33 / V1.0 release qualification. M32 performance/hardware tuning and M33
  cross-platform qualification have not started.
- Fixtures are small (64×64) on an MX450-class GPU; these numbers are not
  representative of high-resolution/RTX-class performance. No GPU-heavy process
  ran concurrently. Unrelated dirty files under `physx/` were preserved and are
  outside this increment.
