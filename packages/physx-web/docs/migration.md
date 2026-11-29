# Migration

This guide moves existing PhysX-Web code onto the unified `physx-web` npm ESM
package. The package is **ESM-only**, has **no default export**, and exposes all
symbols through named exports from its declared subpaths.

## Declared entry points

| Import specifier | Contents |
|---|---|
| `physx-web` | Session API, backend discovery, capability inventory, error classes, shared types |
| `physx-web/advanced` | WebGPU backend factory, advanced scene, streaming/sparse worlds, recording, render interop, subsystem loaders |
| `physx-web/editor` | Transactional editor adapter |
| `physx-web/chemistry` | Chemistry backend ids, masks, capability checks, oracle path |
| `physx-web/capabilities` | Machine-readable inventory, verified masks, withheld bits, gate markers, known limitations |
| `physx-web/package.json` | Package manifest |

```js
import { createPhysics, discoverBackends, version } from "physx-web";
import { requestWebGPUBackend, createAdvancedScene } from "physx-web/advanced";
import { createEditor } from "physx-web/editor";
import { assertCapability } from "physx-web/chemistry";
import { CAPABILITY_INVENTORY } from "physx-web/capabilities";

console.log(version, CAPABILITY_INVENTORY.length);
```

`physx-web/advanced` and `physx-web/editor` also re-export the root surface
(`export * from "physx-web"`), so you can import session symbols from either.

## From upstream PhysX C++

Upstream `PxPhysics`/`PxScene` construction and the C ABI
(`pxwCreateWorld`, `pxwStep`, `pxwRaycast`, …) are replaced by the async session
API. The package still uses real upstream PhysX underneath (WASM/C-ABI, WebGPU
compute, or an injected native host) — there is no JS physics replacement.

| Earlier pattern | Package replacement |
|---|---|
| C++ world creation / `pxwCreateWorld` | `createPhysics()` → `PhysicsSession` |
| `pxwStep(world, dt)` | `await physics.step(dt)` |
| `pxwRaycast` / `pxwSweepSphere` | `await physics.raycast(from, to)` |
| Body creation helpers | `addBox`, `addSphere`, `addCapsule`, `addGroundPlane` |
| Manual C-ABI handle lifecycle | `removeBody`, `dispose` |

```js
import { createPhysics } from "physx-web";

const physics = await createPhysics(); // "auto": WebGPU, then WASM (reported)
await physics.addGroundPlane();
const box = await physics.addBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
await physics.step(1 / 60);
await physics.dispose();
```

## From raw milestone imports

Repository code imported vendored files by relative path. Replace those with
package exports:

| Raw / internal import | Package replacement |
|---|---|
| `platform/web/webgpu_backend.js` → `requestWebGPUBackend` | `import { requestWebGPUBackend } from "physx-web/advanced"` |
| `platform/web/m27_render_interop.js` | `renderInterop` or `subsystems.renderInterop()` from `physx-web/advanced` |
| `platform/web/m28_kernel_engine.js`, `m28_wgsl_structural.js` | `subsystems.kernelEngine()`, `subsystems.wgslStructural()` |
| `platform/web/pxw_chemistry.js` and contract modules | `physx-web/chemistry` |
| `build/wasm/physx-web.js` + cwrap facade | `createPhysics({ backend: "wasm" })` or inject `wasmFactory` from `physx-web` |

```js
import { createPhysics } from "physx-web";
import { renderInterop, subsystems } from "physx-web/advanced";

// A real injected WASM module, if you previously supplied one directly.
const physics = await createPhysics({ backend: "wasm", wasmFactory: myWasmFactory });
const m27 = await subsystems.renderInterop();
console.log(physics.backend, typeof renderInterop.initializeWebGPUDevice, !!m27);
```

## Milestone scenes are not copy-ready labs

The repository's `examples/webgpu-*` directories are **internal gate harnesses**.
Every one imports repo-internal paths (`platform/web/*`, `build/wasm/*`,
`tests/gpu/reference/*`, or sibling `scenarios.js` / oracle helpers). None
imports the published package name. Re-author them against the declared exports
above; do not copy the internal imports, and never copy the three
`m19_capsule_box_*_oracle.js` test oracles into a public lab.

## Release-boundary note

At the audited tree, `dist/` was absent and no built artifact was available to
verify the exports at runtime. Install and smoke-test against a real published
build. No gate was executed for this documentation set. See
[limitations](limitations.md).
