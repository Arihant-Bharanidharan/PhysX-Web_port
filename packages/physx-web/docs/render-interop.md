# Render interop

`physx-web/advanced` exposes the M27 render-interop surface. It shares a **real
WebGPU device** between the physics scene and your renderer; it does not create a
second, simulated device. Confirm the device and its ownership through the API
before relying on zero-copy access.

## Public surface

From `physx-web/advanced`:

| Symbol | Purpose |
|---|---|
| `renderInterop.initializeWebGPUDevice(options?)` | Request a WebGPU device |
| `renderInterop.createRenderer({ device, canvas })` | Create a renderer bound to that device |
| `renderInterop.createRenderInterop({ device, physics, renderer, path?, materials? })` | Bind physics and renderer together; `path` is `"direct" \| "copy"` |
| `renderInterop.attachSceneToDevice(scene, device)` | Attach a scene to a shared device |
| `renderInterop.getDeviceBackend(device)` | Report the device's backend |
| `renderInterop.getDeviceOwnership(device)` | Report who owns the device |
| `renderInterop.getFormats()` | Returns `M27_FORMAT`, `M27_NORMALS_STRATEGY`, `M27_WGSL_SOURCES` |
| `getFormats()` | General format-descriptor accessor |

Through the unified RAW route, `PhysX.raw.renderInterop.createRenderer` accepts
`gpuTelemetry: true`. On a frame where `renderScene(..., { gpuTelemetry: true })`
is also set, `result.telemetry` and `renderer.getGpuTelemetry()` report render-pass
GPU time from `timestamp-query` when supported, queue completion latency,
renderer-owned GPU buffer count/bytes, and tracked upload/readback bytes. A
sample waits for queue completion and reads back 16 timestamp bytes, so leave
sampling off during ordinary frames. Unsupported timestamp queries return
`gpuExecutionMs: null` with a reason. These measurements cover the M27 render
pass only; they do not qualify Three.js rendering, denoising, reconstruction,
or CUDA execution.

The advanced scene also provides `getRenderInteropResources()`, which requires an
attached renderer/device.

```js
import { renderInterop, getFormats } from "physx-web/advanced";

const device = await renderInterop.initializeWebGPUDevice();
console.log(await renderInterop.getDeviceBackend(device));
console.log(await renderInterop.getDeviceOwnership(device));

const canvas = document.querySelector("canvas");
const renderer = await renderInterop.createRenderer({ device, canvas });

// `advancedScene` is a scene created with createAdvancedScene() that shares `device`.
const interop = await renderInterop.createRenderInterop({
  device,
  physics: advancedScene,
  renderer,
  path: "direct", // or "copy"
});

const { M27_FORMAT, M27_NORMALS_STRATEGY, M27_WGSL_SOURCES } =
  await renderInterop.getFormats();
console.log(M27_FORMAT, M27_NORMALS_STRATEGY, M27_WGSL_SOURCES);
console.log(await getFormats());
```

```js
import { renderInterop } from "physx-web/advanced";

const attached = await renderInterop.attachSceneToDevice(scene, device);
console.log(await scene.getRenderInteropResources());
```

## Direct vs copy path

`path: "direct"` is the shared-resource route used by the repository's zero-copy
interop harness; `path: "copy"` stages through a copied buffer. The returned
objects are typed `any` in the declarations, so validate the exact behavior
against your published build rather than relying on these names alone.

## Underlying module

`subsystems.renderInterop()` lazily loads the implementation module, whose own
ESM exports include `initializeWebGPUDevice`, `getDeviceBackend`,
`getDeviceOwnership`, `createPhysicsScene`, `attachSceneToDevice`,
`createRenderer`, `createRenderInterop`, `M27_FORMAT`, `M27_NORMALS_STRATEGY`,
and `M27_WGSL_SOURCES`.

```js
import { subsystems } from "physx-web/advanced";

const m27 = await subsystems.renderInterop();
console.log(m27.M27_FORMAT, m27.M27_WGSL_SOURCES);
```

## Preconditions and markers

WebGPU requires a secure context and `navigator.gpu`. Failure to obtain a real
device is reported as `available: false` with an `unavailableReason` on the
low-level factory; there is no CPU simulation substituted for the device.

Source scripts define the terminal markers `M27_RENDER_INTEROP_PASS` and
`M26_M27_INTEGRATION_PASS`. These are literal strings in gate scripts, **not**
execution results; no gate was run for this documentation set. See
[limitations](limitations.md).
