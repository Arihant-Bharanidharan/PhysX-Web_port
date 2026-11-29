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

Explicitly **unsupported / future** (listed with reasons, never silently
enabled): depth-of-field, motion-blur, volumetric clouds, cascaded shadows,
contact shadows, screen-space global illumination, subsurface scattering,
atmospheric scattering, hardware ray tracing, native DLSS ray reconstruction,
AMD ray regeneration. Native NVIDIA/AMD providers and hardware RT remain future
backends — fail-closed descriptors only in this increment.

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

## Limitations

- Status is `EXPERIMENTAL`, not `VERIFIED`. No full legacy regression suite was
  run; 13 legacy gates remain reserved for M33 / V1.0 release qualification.
- No compute path tracing, native DLSS RR, AMD Ray Regeneration, hardware RT,
  SSS, GI, motion-blur, DOF, or volumetric effects are implemented here.
- The showcase uses a small 64×64 fixture on an MX450-class GPU; these numbers
  are not representative of high-resolution/RTX-class performance. No
  GPU-heavy process was run concurrently; heavy benchmarks are deferred to
  RTX 5090.
- Native NVIDIA/AMD providers are fail-closed descriptors only. Unrelated dirty
  files under `physx/` were preserved and are outside this increment.
