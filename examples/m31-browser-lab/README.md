# M31 Browser Lab

A browser laboratory for the **FROZEN** M31 public `physx-web` API. It displays
backend discovery and the machine-readable capability inventory, creates and
steps a small physics scene, exercises raycasting / checkpoints / serialization,
and drives the transactional editor adapter (stable handles, generation, undo /
redo, stale-handle rejection, seek and replay).

All results are rendered as **DOM text and JSON**. There is deliberately **no
renderer**, no canvas, and no physics or rendering engine implemented here.

## Import surface (hard constraint)

`main.js` imports **only public package specifiers**:

- `physx-web`
- `physx-web/advanced`
- `physx-web/editor`
- `physx-web/capabilities`

There are **no repository-internal imports**: no `../../platform`, no
`../../build`, no `tests/` or gate oracles, no absolute paths, and no invented
symbols beyond `packages/physx-web/API-CONTRACT.md`.

## Running from this repository

`dist/` is a **build artifact**, not source, and is not committed. Build the
package before opening the page:

```bash
cd packages/physx-web
npm install
npm run build
```

The import map in `index.html` then resolves the four public specifiers to:

```
../../packages/physx-web/dist/index.js
../../packages/physx-web/dist/advanced.js
../../packages/physx-web/dist/editor.js
../../packages/physx-web/dist/capabilities.js
```

If any of these modules fails to load, the page prints an explicit startup
error instead of failing silently.

### Alternative: installed from npm

Install `physx-web` (for example `npm install physx-web` in a directory that
also contains this example), then replace the import-map values with the
installed package files, e.g.:

```json
{
  "imports": {
    "physx-web": "./node_modules/physx-web/dist/index.js",
    "physx-web/advanced": "./node_modules/physx-web/dist/advanced.js",
    "physx-web/editor": "./node_modules/physx-web/dist/editor.js",
    "physx-web/capabilities": "./node_modules/physx-web/dist/capabilities.js"
  }
}
```

(Adjust the relative prefix for wherever `node_modules/` sits.) With a bundler,
you can instead delete the import map and let the bundler resolve the public
specifiers from `node_modules`; `main.js` needs no changes either way.

## Serving

This is a static page: serve the repository root (or this directory plus the
built package) over HTTP. **No mandatory backend server and no custom server
routes are required.** `dist/vendor/wasm/physx-web.wasm` is resolved next to
its ESM glue, so a plain static file server is sufficient.

```bash
cd D:/physx-web
python3 -m http.server 8088
# open http://127.0.0.1:8088/examples/m31-browser-lab/
```

Do **not** open via `file://`; module scripts and WASM loading require HTTP.

## Secure context / WebGPU availability

- WebGPU is available only in a **secure context** (`https://` or `localhost`).
  Use a current Chromium-based browser with WebGPU enabled and a usable GPU
  adapter. Remote HTTP origins other than localhost are not secure contexts.
- The lab itself does not create a WebGPU device; it only calls discovery and,
  optionally, `physx-web/advanced` format constants. Selecting the `webgpu`
  backend explicitly requires an available WebGPU backend report. If it is not
  available, the page shows a `BackendUnavailableError` and **does not
  downgrade**. `auto` may select WASM, and that selection is printed with its
  reason rather than being silent.
- A WASM-only session works without WebGPU, provided the WASM artifacts are
  present and the browser supports WebAssembly.

## Verification boundary

**No gates were run by the author of this example.** This page is an
integration/demo surface, not a gate driver and not a status reporter. WebGPU
gates must be run **separately** (in their own serial, browser-driven runs) to
claim a PASS; nothing on this page constitutes such a claim. See the repository
gate scripts (and the M31 gates/docs audit note) for exact markers and isolation rules.

## What the controls exercise

| Area | Public API calls |
|---|---|
| Discovery | `discoverBackends()` from `physx-web` and from `physx-web/capabilities` |
| Capabilities | `getCapabilities()` from both modules; `CAPABILITY_INVENTORY`, `CHEMISTRY_VERIFIED_MASKS`, `CHEMISTRY_WITHHELD_NATIVE_GPU`, `KNOWN_LIMITATIONS`, `GATE_MARKERS`; `renderInterop.getFormats()` |
| Session | `createPhysics()` with `auto`/`webgpu`/`wasm`; `addGroundPlane`, `addBox`, `addSphere`, `addCapsule`, `setVelocity`, `step`, `getBodies`, `raycast`, `createCheckpoint`, `restoreCheckpoint`, `serialize`, `dispose` |
| Editor | `createEditor`, `createBody`, `updateBody`, `beginTransaction`, `commitTransaction`, `rollbackTransaction`, `destroyBody`, `undo`, `redo`, `onGenerationChange`, `generation`, `canUndo`, `canRedo`, `seek`, `replay`, `serialize`, `load`, `dispose`; `StaleHandleError` demonstration |

Backend selection is validated against the latest discovery report before an
explicit request is made, and all failures are written to the corresponding
output panel with their error class and message.
