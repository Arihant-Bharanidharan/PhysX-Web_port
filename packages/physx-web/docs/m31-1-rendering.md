# M31.1 — `physx-web/rendering` (Three.js WebGPU entry)

This page documents the optional `physx-web/rendering` entry point shipped in
`src/rendering.ts`. It is a reader-facing description of the code that actually
exists, not a design proposal. Every capability claim below is tied to a line in
that file.

## What it is

`src/rendering.ts` is a deliberately lazy, optional rendering entry. Importing
the headless core does not import it, and importing it does not evaluate Three.js
or the M27 render-interop vendor module — both are fetched through `loadModule`
on first use and can be replaced by an injected `load` for deterministic tests
(`src/rendering.ts:1-6`, `:19`, `:295-315`). Third-party libraries are never
statically imported; callers pass bare specifiers (`"three/webgpu"`, `"three"`,
and the vendored M27 render-interop path) through `load<T>(specifier)`.

Ownership follows the frozen OMNIVERSE contract: there is exactly one M27
`GPUDevice` and exactly one visual renderer. A supplied device is **adopted**,
never re-initialized — M27's `initializeWebGPUDevice({device})` requires a device
that is already registered (`src/rendering.ts:8-11`, `:231-237`). A second,
different device or a second simultaneous renderer is rejected with a typed
error rather than silently creating parallel GPU resources.

## Public exports

Contract exports (`src/rendering.ts`):

- `resolveSharedDevice(options?)` — resolve/adopt the one device (`:266-291`).
  Caches a single `resolution` promise and a stable `generation` (`:204-211`).
- `createThreeRenderer(options)` — create the one `RendererHandle` (`:321-449`).
- `RendererHandle` — the renderer interface: `scene`, `camera`, `renderer`,
  `device`, `importPath`, size/pixel-ratio/render methods, `syncBodyTransform`,
  `getTransferTelemetry`, `getZeroCopyPaths`, `dispose` (`:74-91`).
- `createPerspectiveCamera(options?)` and `createOrthographicCamera(options?)`
  — thin, lazily-loaded Three.js camera wrappers (`:451-485`).

Additive exports used by tests and callers: `getSharedDeviceGeneration()`
(`:209-211`), `loadThreeRuntime(deps?)` (`:295-315`), `DeviceLike` (`:25-30`),
`RenderingError` (`:49-58`), `OptionalModuleUnavailableError` (`:61-72`), and
`ThreeRuntime` (`:146-149`). `RendererHandle` also carries `readonly
importPath: string`, reporting which bare specifier actually supplied the
runtime (`:80-81`).

## Failure modes (fail-closed, typed)

All errors are `RenderingError` subclasses with a `code`
(`src/rendering.ts:40-72`):

- `OPTIONAL_MODULE_UNAVAILABLE` — a required `@physx/three`-style entry could not
  be loaded or lacks its export (`:221-227`, `:240-243`, `:311-314`,
  `:341-345`, `:457-459`, `:474-476`).
- `WEBGPU_UNAVAILABLE` — supplied object is not device-like, or
  `initializeWebGPUDevice` failed / returned something unusable
  (`:235`, `:249`, `:252`).
- `SECOND_DEVICE_REJECTED` — a different `GPUDevice` than the cached one was
  supplied (`:270-275`, `:284-289`).
- `SECOND_RENDERER_REJECTED` — a renderer is already active; call `dispose()`
  first (`:322-327`).
- `RENDERER_INIT_FAILED` — missing canvas, renderer construction or `init()`
  failure, or invalid body id (`:328-330`, `:358`, `:364`, `:420-422`).
- `RENDERER_DISPOSED` — a method was used after `dispose()` (`:379-381`).

`loadThreeRuntime` tries `"three/webgpu"` first, then `"three"`, and requires a
`WebGPURenderer` export; there is **no** silent WebGL fallback, which would break
the shared-device invariant (`src/rendering.ts:293-315`). The specifier that
worked is returned honestly in `importPath`.

## Telemetry (what is actually counted)

`getTransferTelemetry()` returns a copy (`src/rendering.ts:430-432`) of these
numeric counters, initialized at `:368-376`:

| Key | Meaning |
|---|---|
| `renderCalls` | `render()` invocations (`:412-416`) |
| `resizeCalls` | `setSize()` invocations (`:400-404`) |
| `pixelRatioCalls` | `setPixelRatio()` invocations (`:406-410`) |
| `transformUploads` | `syncBodyTransform()` calls (`:418-428`) |
| `transformBytesUploaded` | Sum of matrix byte lengths from those calls (`:423-427`) |
| `deviceLossEvents` | Settlements of `device.lost` (`:383-391`) |
| `disposeCalls` | `dispose()` invocations; idempotent (`:438-444`) |

`syncBodyTransform` records a **logical** upload (a counter and a byte total) for
a body id and `Float32Array`; it does **not** perform a CPU readback and does not
claim a direct GPU-buffer write (`src/rendering.ts:85-86`, `:418-428`).

## Proven vs unproven capabilities

**Proven by the deterministic Node self-test** (`scripts/m31-1-rendering-selftest.mjs`,
with stubbed Three.js and M27 modules):

- First resolution initializes once; the same device is reused on subsequent
  calls; `generation` stays stable; a second, different device is refused.
- One scene/camera/renderer is created; telemetry increments; `getZeroCopyPaths()`
  returns `[]`; a `device.lost` handler is registered; `dispose()` is idempotent.
- Perspective/orthographic camera wrappers construct correctly, and the honest
  `"three"` fallback path is reported when `"three/webgpu"` is unavailable.

**Not proven here (explicitly):**

- **Zero-copy is unproven.** `getZeroCopyPaths()` returns an empty, frozen list by
  default (`src/rendering.ts:151`, `:434-436`). No direct-GPU-buffer path is
  claimed until a real browser gate proves one.
- No real browser/WebGPU execution, no physical GPU buffer sharing, and no
  native-WASM interop were exercised by the Node self-test.
- `device.lost` is observed only as a counter increment; the module does not
  destroy the device/renderer or recreate resources on loss (`src/rendering.ts:383-391`).

## How to verify

From `packages/physx-web`:

```powershell
# Strict, isolated typecheck of the single entry (quote the lib list under PowerShell).
npx tsc --noEmit --strict --skipLibCheck --target ES2022 --module NodeNext --moduleResolution NodeNext --lib 'ES2022,DOM' src/rendering.ts

# Deterministic Node self-test (transpiles loader.ts + rendering.ts in-process,
# imports them with stubbed optional modules, and cleans up its temp dir).
node scripts/m31-1-rendering-selftest.mjs
```

The self-test requires a local `typescript` devDependency in
`packages/physx-web/package.json`; it fails loudly if absent. It writes
transpiled output to `scripts/.m31-1-rendering-tmp` and removes it in a `finally`
block.
