# Installation

## Requirements

```bash
npm install physx-web
```

- **ESM only.** The package is `"type": "module"`; use `import`, not `require`.
- **Node 20+** for tooling and the Node-only chemistry oracle path.
- **Browser WebGPU** requires a secure context (HTTPS or `localhost`) and
  `navigator.gpu`. Without these, a `"webgpu"` request throws
  `BackendUnavailableError`; it does not silently fall back.
- **Native CUDA** requires you to inject a `NativePhysicsHost`. The package does not
  ship or discover a native CUDA runtime by itself.

## Export map

| Specifier | Purpose |
|---|---|
| `physx-web` | Simple session API, capability discovery, error classes |
| `physx-web/advanced` | WebGPU backend, advanced scene, streaming/sparse worlds, recording, render interop, subsystem loaders |
| `physx-web/editor` | Transactional editor adapter |
| `physx-web/chemistry` | Chemistry masks, capability checks, oracle client |
| `physx-web/capabilities` | Machine-readable inventory and known limitations |
| `physx-web/package.json` | Package metadata |

```ts
import { createPhysics, discoverBackends, getCapabilities } from "physx-web";
import { requestWebGPUBackend, renderInterop } from "physx-web/advanced";
import { createEditor } from "physx-web/editor";
import { capabilitiesFor, assertCapability } from "physx-web/chemistry";
import { CAPABILITY_INVENTORY, KNOWN_LIMITATIONS } from "physx-web/capabilities";
```

## What ships

The package manifest declares `dist/`, `docs/`, `README.md`, `LICENSE.md`, and
`THIRD_PARTY_NOTICES.md`. The WASM glue and binary are colocated under
`dist/vendor/wasm/` so `new URL("physx-web.wasm", import.meta.url)` resolves without
a server route or absolute path. Heavy modules are loaded with dynamic `import()` on
first use.

## No physics fallback

`physx-web` does not provide a JavaScript physics implementation. Every simulation
runs on a real WebGPU device, a real WASM/C-ABI module, or an injected native host.
An explicit backend request that cannot be satisfied throws; only `"auto"` may
choose WASM after WebGPU is unavailable, and that choice is reported.

## Verifying an install

```js
import { version, discoverBackends, getCapabilities } from "physx-web";

console.log(version);
console.log(await discoverBackends());
console.log(getCapabilities());
```

Each `BackendReport` contains `kind`, `available`, `selection`, and an optional
`reason` and `capabilities`. Check `available` rather than assuming a backend.

> The built `dist/` tree was absent in the audited source tree. Treat the export map
> above as the frozen contract; verify it against a real published build before
> relying on it in production. See [limitations](limitations.md).
