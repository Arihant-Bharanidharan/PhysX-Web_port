# M31.1 — assets, lighting and animation (Lane B)

## What it is

Three additive modules under `src/` that give the unified SDK optional visual
assets, preset lighting and an advisory animation mixer. They do **not** touch
physics state, do not create a renderer or scene of their own, and do not ship a
JavaScript physics fallback.

| Module | Entry | Purpose |
|---|---|---|
| `./assets` | `createAssetManager` / `exportGLB` (`src/assets.ts:166`, `src/assets.ts:407`) | Refcounted GLB loading with optional Draco/KTX2/meshopt decoders; GLB serialisation |
| `./lighting` | `configureLighting` / `applyPostProcessing` (`src/lighting.ts:173`, `src/lighting.ts:295`) | Four plain-data light presets applied to an existing renderer scene; declarative TSL post descriptor |
| `./animation` | `createAnimationController` / `sampleClipDescriptor` (`src/animation.ts:188`, `src/animation.ts:132`) | Real `AnimationMixer` wrapper plus a deterministic, renderer-free numeric clip sampler |

## Why it matters

All heavy third-party modules are resolved **on demand** through the shared
`loadModule` (`src/loader.ts:19`). The three entry files contain no static
`three` import; the selftest asserts this structurally. Missing modules produce
typed errors or explicit statuses, so a host without Three/WebGPU gets a clear
"unavailable" instead of a fake object, a blank render or a fabricated metric.

## How to run / verify

From `packages/physx-web` (Node 22, local `typescript@5.6.3`):

```powershell
npx tsc --noEmit --strict --skipLibCheck --target ES2022 --module NodeNext --moduleResolution NodeNext --lib "es2022,dom" src/loader.ts src/assets.ts src/lighting.ts src/animation.ts
node scripts/m31-1-assets-selftest.mjs
```

Both commands were run in the Lane B worktree. Real output:

```text
TSC_EXIT=0
PASS assets: missing gltfLoader is a typed error, no fabricated manager
PASS assets: decoder availability is explicit (disabled / available)
PASS assets: refcounts, in-flight joins, cache hits and disposals are counted
PASS assets: cancel rejects with typed error and increments telemetry
PASS assets: exportGLB copies into a Uint8Array, exporter absence is typed
PASS lighting: studio preset builds real lights on the existing scene
PASS lighting: environment is provided / unavailable, never invented
PASS lighting: post preset is declarative, verified:false, typed failures
PASS animation: real mixer actions, ownership, time and typed clip errors
PASS animation: bakeToClip is deterministic, step-aware and independent of the mixer
PASS animation: missing three module fails closed with a typed error
PASS contract: no static three import, and loader cache is shared
ALL M31.1 LANE-B SELFTESTS PASSED (12/12)
SELFTEST_EXIT=0
```

The selftest transpiles the owned `.ts` files with `typescript.transpileModule`
into a temporary ESM package and injects `deps.load` stubs. It therefore
executes the shipped code, not a mirror of it. No browser, WebGPU device or GPU
is involved.

## How it works

### Assets (`src/assets.ts`)

- Specifiers and decoder directories are declared as data
  (`ASSET_MODULE_SPECIFIERS`, `ASSET_DECODER_PATHS`, lines 22–36). Callers can
  override specifiers or pass `null` to disable a decoder; disabled decoders
  report `"disabled"` with a reason rather than silently "available".
- `GLTFLoader` is mandatory: if the injected loader rejects, creation throws
  `OptionalModuleUnavailableError` (`src/assets.ts:97`, `:202`). Draco, KTX2 and
  meshopt are optional and their availability is reported in `getStatus()`
  (`src/assets.ts:252`).
- `load()`/`loadAsync()` share one in-flight promise per URL; a cache hit or an
  in-flight join increments `refcount` and `cacheHits` (`src/assets.ts:285`).
  On completion `loads` increments and the entry's refcount becomes
  `1 + waiters`. `cancel(url)` rejects with `AssetLoadCancelledError`
  (`src/assets.ts:111`) and increments `cancels`; `dispose(url)` decrements the
  refcount and only calls the value's `dispose()`/`traverse()` hooks and
  increments `disposals` when it reaches zero (`src/assets.ts:347`).
- `getTransferTelemetry()` (`src/assets.ts:382`) reports `loads`, `cacheHits`,
  `cancels`, `disposals`, and explicitly `gpuReadbacks: 0`, `gpuUploads: 0`,
  `zeroCopyPaths: []`. These zeros mean **"no GPU path is proven by this
  module"**, not a measured zero-copy claim. Asset bytes arrive as ordinary JS
  objects through Three.js; `exportGLB` is a full in-memory copy and is never
  described as zero-copy (`src/assets.ts:407`).
- `exportGLB()` calls the real `GLTFExporter.parse` with deterministic defaults
  (`binary: true`, `onlyVisible: true`, `truncateDrawRange: true`,
  `includeCustomExtensions: false`) and accepts both `Uint8Array` and
  `ArrayBuffer` results.

### Lighting (`src/lighting.ts`)

- `LIGHTING_PRESETS` (lines 46–88) are deterministic plain data for `studio`,
  `sunset`, `neutral` and `night`. An unknown name throws
  `UnknownLightingPresetError` (`:90`).
- `configureLighting()` loads `three`, then constructs real `AmbientLight`,
  `HemisphereLight`, `DirectionalLight` and `PointLight` objects on the
  **existing** `renderer.scene` (`:191`–`:223`). It never creates a scene; a
  renderer without `scene.add` raises `TypeError`. Returned `LightingHandle`
  removes and disposes exactly the lights it created (`:265`).
- Environment textures are either already-decoded (`envTexture`, status
  `"provided"`) or loaded through `RGBELoader` from `envUrl` (status `"loaded"`
  or `"unavailable"` with a reason). A failure is reported in
  `getStatus()`; it does not fail the whole preset and does not invent a
  texture (`:235`–`:259`).
- `shadowMapEnabled` is `false` when the preset disables shadows and `null`
  when the renderer exposes no `shadowMap` object to configure (`:226`).
- `applyPostProcessing()` loads `three/tsl`, lists which TSL nodes actually
  exist, and passes a descriptor to an optional `renderer.setPostProcessing`
  hook. Its result always has `verified: false` (`:148`, `:329`) because no
  WebGPU browser gate ran in this lane. `applied: true` only means the
  descriptor was handed to the hook — **no visual result is claimed**.

### Animation (`src/animation.ts`)

- `createAnimationController()` loads `three` and wraps a real
  `AnimationMixer` created on `renderer.scene` (or `options.root`). Missing
  module → `OptionalModuleUnavailableError` (`:94`); missing root → `TypeError`.
  The status is permanently `ownership: "controller"`, `advisory: true`
  (`:68`) — animation never drives physics or the stable-handle registry.
- Plain numeric `ClipDescriptor` clips are materialised lazily on `play()`
  into the matching Three.js keyframe-track constructor (`:228`). Playback,
  pause, stop, seek, time scale and `update(dt)` all delegate to the real
  mixer/action.
- `sampleClipDescriptor()` / `bakeToClip()` are pure numeric samplers:
  default `sampleRate: 30`, `decimals: 6`, linear or step interpolation,
  deterministic rounded output. Two identical calls produce byte-identical
  JSON; no renderer or GPU is needed. The selftest pins
  `[0, 0.5, 1, 1.5, 2]` values and step values `[5, 5, 9]`.

## Proven vs not proven

**Proven in this lane:** isolated strict TypeScript compile; typed failures for
missing optional modules; refcount/cache/cancel/dispose telemetry; deterministic
clip sampling; lazy-loading structure; light construction against a stub scene.

**Not proven in this lane:** any rendered image, WebGPU/TSL visual result, GPU
readback or zero-copy path, browser/CDP integration, and package `exports` map
or `optionalDependencies` wiring (owned by the integration lane). Status
`verified: false` and `zeroCopyPaths: []` stand until a real browser gate runs.

## Next

- Integration lane: add the module entries to `package.json` `exports`, pin
  optional Three.js dependencies, and confirm the frozen contract's sync
  signatures against the async factories below.
- Qualification lane: execute a real browser/WebGPU gate before changing
  `PostProcessingStatus.verified` or claiming any zero-copy path.

### Handoff: contract signature deviation

`configureLighting`, `applyPostProcessing` and `createAnimationController` are
`async` (return `Promise`) in the shipped code. The frozen
`OMNIVERSE-OPTIONAL-CONTRACT.md` (lines 90–92) lists them as synchronous
`void`/handle returns. ESM dynamic import cannot be made synchronous without
faking a module, so this mirrors the Lane C `buildVisualBVH` sync→async handoff.
No other contract surface was changed.
