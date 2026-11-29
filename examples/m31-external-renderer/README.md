# M31 External Renderer Interop Example

An **integration example**, not a new renderer. It shows how external code
creates one WebGPU device, creates a physics scene on that *same* device through
the public SDK, creates a renderer, and binds physics to rendering with
`path: "direct"` — the verified zero-copy path.

This example implements **no physics engine and no rendering engine of its
own**. It consumes the helpers exported by `physx-web/advanced`:

- `renderInterop.initializeWebGPUDevice()` — the single shared `GPUDevice`;
- `createAdvancedScene({ device, ... })` — physics scene on that device;
- `renderInterop.attachSceneToDevice(scene, device)` — re-validates the binding;
- `renderInterop.createRenderer({ device, canvas })` — SDK renderer;
- `renderInterop.createRenderInterop({ device, physics, renderer, path: "direct" })` — binding;
- `renderInterop.getDeviceBackend()` / `getDeviceOwnership()` — identity checks;
- `renderer.renderScene(interop, ...)` — draw a minimal frame.

There are **no repository-internal imports** (no `../../platform`, no
`../../build`, no test oracles), no absolute paths, and no invented API symbols
outside `packages/physx-web/API-CONTRACT.md`. The only import in `main.js` is
`physx-web/advanced`.

## Fail-closed device binding

- The device comes from `renderInterop.initializeWebGPUDevice()`, which
  registers that exact device object. Calling `navigator.gpu.requestDevice()`
  directly would produce an unregistered device, and the SDK helpers would
  reject it.
- The physical device identity of the backend and of the scene is compared to
  the shared device before binding. A mismatch aborts with a visible
  `FAILED CLOSED` message; there is no silent device switching and no fallback
  renderer.
- `attachSceneToDevice()` and `createRenderInterop()` perform their own
  ownership checks as a second layer.
- The **Check device binding** button re-runs the identity check and prints the
  ownership record.

## Running from this repository

`dist/` is a build artifact and is not committed. Build the package first:

```bash
cd packages/physx-web
npm install
npm run build
```

`index.html` maps `physx-web/advanced` to
`../../packages/physx-web/dist/advanced.js`. If that module cannot load, the
page prints an explicit startup error.

### Alternative: installed from npm

After `npm install physx-web`, change the import map to the installed file,
for example:

```json
{
  "imports": {
    "physx-web/advanced": "./node_modules/physx-web/dist/advanced.js"
  }
}
```

(Adjust the prefix to where `node_modules/` lives.) A bundler may resolve the
public specifier instead; `main.js` needs no changes.

## Serving

This is a static page. Serve the repository root over plain HTTP; **no
mandatory backend server and no custom server routes are required**:

```bash
cd D:/physx-web
python3 -m http.server 8088
# open http://127.0.0.1:8088/examples/m31-external-renderer/
```

Do not use `file://`.

## Secure context / WebGPU availability

- WebGPU requires a **secure context**: `https://`, or `http://localhost`. The
  page checks `globalThis.isSecureContext` and `navigator.gpu` and fails closed
  with an explicit message if either is missing.
- A current Chromium-based browser with WebGPU enabled and a usable adapter is
  required. There is no WebGL, CPU, or WASM fallback in this example: if the
  device cannot be created or is mismatched, initialization stops.
- WebGPU may be disabled or unavailable in virtualized/software environments;
  that is a configuration failure, not a gate result.

## Verification boundary

**No gates were run by the author of this example.** Drawing a frame here is
not a gate and not a PASS claim. WebGPU gates must be run **separately**, in
their own serial browser-driven runs (see the repository gate scripts and
the M31 gates/docs audit note for exact markers and isolation rules) before any
PASS can be claimed. This integration example neither runs nor replaces those gates.
