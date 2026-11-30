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

## One facade, flat paths

All subsystems are also reachable from a single frozen `PhysX` export. Use the flat
paths present in the published build:

```js
import { PhysX } from "physx-web";

const session = await PhysX.simple.createWorld({ backend: "auto" });
const box = await PhysX.rigid.addBox(session, { position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
await PhysX.simple.step(session, 1 / 60);
const hit = await PhysX.collision.raycast(session, [0, 2, 5], [0, 2, -5]);
const capabilities = PhysX.diagnostics.capabilities();
await PhysX.simple.dispose(session);
```

Other flat namespaces include `physics`, `geometry`, `navigation`, `chemistry`,
`project`, `editor`, `graphics`, `animation`, `audio`, `pathtracing`, `reconstruction`,
`native`, `raw`, and `access`. See the
[API reference](docs/api-reference.md#unified-physx-facade-canonical-flat-paths) for the
full route table and the flat-to-nested alias map. Some source-tree nested aliases
(for example `physics.rigid`, `graphics.rendering`, `animation.skeleton`) are not in
the canonical tarball; pinned consumers should use the flat paths.

Capability status uses exactly eight values — `VERIFIED CALLABLE`,
`EXPOSED BUT NOT FULLY QUALIFIED`, `RAW UPSTREAM ACCESS`, `EXPERIMENTAL`,
`MISSING BINDING`, `BACKEND UNSUPPORTED`, `NOT INTEGRATED`, `V2 DEFERRED` — defined in
`src/types.ts:184-192`. Exposure (how a symbol is reached) is separate from
verification (what evidence backs it); the retired
`AVAILABLE THROUGH RAW UPSTREAM API` label still found in built `dist/` files is not
used in this documentation.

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
The canonical `0.31.0` tarball was installed into a fresh temporary project by the
[clean-consumer demo](scripts/m31-a-unified-consumer.mjs), which exercised the headless
flat routes and recorded its output in the Lane D handoff report. That is a
reproduction, not an official gate, and it is not browser verification: GPU, audio,
and native-host routes are reported as `NOT-DEMONSTRABLE`. Built `dist/` files still
carry a retired status label; the canonical eight-value vocabulary above is the
source contract. **No official gate was executed to produce this documentation set.**

## License

BSD-3-Clause, Copyright (c) 2008–2025 NVIDIA Corporation. See [LICENSE.md](LICENSE.md)
and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
