# physx-web

A single ESM package for real PhysX physics on the web: rigid bodies, scene queries,
deterministic replay, renderer interop, streaming worlds, fluids, and verified
gas-phase chemistry. `physx-web` is backed by upstream PhysX through WebGPU compute,
a real C ABI (native or WASM), or an injected native host — **there is no JavaScript
physics fallback**.

## Install

```bash
npm install physx-web
```

The package is ESM-only and targets Node 20+ for tooling. Browser WebGPU requires a
secure context (HTTPS or `localhost`) and `navigator.gpu`.

## Five-minute quickstart

```js
import { createPhysics, discoverBackends } from "physx-web";

// Optional: see what the runtime can actually provide.
console.log(await discoverBackends());

// "auto" (the default) tries WebGPU first, then WASM, and reports the choice.
const physics = await createPhysics({ backend: "auto" });
console.log(physics.backend);        // "webgpu" | "cpu-wasm" | "native-cuda"
console.log(physics.backendDetail);  // includes availability and reason

await physics.addGroundPlane();
const box = await physics.addBox({
  position: [0, 2, 0],
  halfExtents: [0.5, 0.5, 0.5],
  mode: "dynamic",
  mass: 1,
});

for (let i = 0; i < 120; i++) await physics.step(1 / 60);

const bodies = await physics.getBodies();
console.log(bodies.find((b) => b.id === box.id)?.position);

const hit = await physics.raycast([0, 2, 5], [0, 2, -5]);
if (hit?.hit) console.log("hit at", hit.position, "distance", hit.distance);

await physics.dispose();
```

## Backend selection policy

| `backend` | Resolves to | If unavailable |
|---|---|---|
| `"auto"` (default) | WebGPU first, then WASM | Selects WASM and **reports the choice** in `physics.backendDetail` |
| `"webgpu"` | `webgpu` | Throws `BackendUnavailableError` — never silently downgrades |
| `"wasm"` | `cpu-wasm` | Throws if the real WASM module cannot load |
| `"native"` | `native-cuda` | Requires an injected `nativeHost`; throws otherwise |

An explicit request is never silently downgraded. Native CUDA is reachable **only**
through an injected `NativePhysicsHost` (see [native guide](docs/native-guide.md));
there is no browser-side CUDA path.

```js
import { createPhysics } from "physx-web";

// Explicit requests fail loudly instead of falling back.
const gpu = await createPhysics({ backend: "webgpu" });
```

## Entry points

| Import | Contents |
|---|---|
| `physx-web` | `createPhysics`, `discoverBackends`, `getCapabilities`, error classes, shared types |
| `physx-web/advanced` | WebGPU backend factory, advanced scene, streaming/sparse worlds, recording, render interop, subsystem loaders |
| `physx-web/editor` | Transactional editor adapter with undo/redo and generation-checked handles |
| `physx-web/chemistry` | Chemistry backend masks, capability checks, and the Cantera-backed oracle path |
| `physx-web/capabilities` | Machine-readable capability inventory, verified masks, withheld bits, gate markers, known limitations |

See the [documentation index](docs/README.md), and start with
[installation](docs/installation.md), [quickstart](docs/quickstart.md),
[API reference](docs/api-reference.md), and
[backend matrix](docs/backend-matrix.md).

## Verified vs. unverified

The public surface is defined by the frozen `API-CONTRACT.md` in this package's source
tree. Capability claims are drawn from production source and script-defined gate
**markers**; a marker is a literal terminal string in a gate script, not a result
produced by these docs. Documented run logs predate the audited tree and are cited
with provenance only. Hardware evidence is limited to a single NVIDIA MX450
(compute capability 7.5) for native-GPU chemistry; no cross-GPU result is claimed.
Built `dist/` artifacts and browser verification were not available in the audited
source tree, so installation and runtime behavior must be confirmed against a real
published build. **No gate was executed to produce this documentation set.**

## License

BSD-3-Clause, Copyright (c) 2008–2025 NVIDIA Corporation. See [LICENSE.md](LICENSE.md)
and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
