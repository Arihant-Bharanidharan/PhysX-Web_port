# physx-web documentation

Installable-SDK documentation for the `physx-web` ESM package. All examples import
only from `physx-web` and its declared export subpaths.

## Start here

1. [Installation](installation.md) — requirements, exports, what ships.
2. [Quickstart](quickstart.md) — first session, stepping, queries, cleanup.
3. [Examples](examples.md) — small copy-paste recipes.
4. [API reference](api-reference.md) — complete public surface, including the
   unified `PhysX` facade, canonical flat paths, and the eight honest statuses.
5. [Backend matrix](backend-matrix.md) — selection policy and capability masks.

## Backends and native hosts

6. [Native guide](native-guide.md) — injected native host contract.
7. [Chemistry guide](chemistry-guide.md) — masks, withheld bits, oracle path.
8. [Advanced solvers](advanced-solvers.md) — WebGPU scenes, fluids, determinism.

## Authoring and integration

9. [Editor guide](editor-guide.md) — transactions, undo/redo, generation.
10. [Serialization](serialization.md) — checkpoints, recordings, editor documents.
11. [Render interop](render-interop.md) — shared device, direct vs copy path.
12. [Custom WGSL](custom-wgsl.md) — kernel engine and structural validation.

## Reference

13. [Genesis unified SDK](genesis-sdk.md) — one facade, access tiers, machine-readable API inventory, honest statuses.
14. [Troubleshooting](troubleshooting.md) — diagnostics and error catalog.
15. [Migration](migration.md) — from upstream PhysX and raw milestone imports.
16. [Limitations](limitations.md) — extended, explicit boundaries.

## Clean-consumer demo

[`scripts/m31-a-unified-consumer.mjs`](../scripts/m31-a-unified-consumer.mjs) is a
Node parent that installs the canonical tarball into a fresh temporary project and
runs a generated child using a single public import:

```js
import { PhysX } from "physx-web";
```

The child uses only that import plus Node builtins; it exercises the flat routes that
work headlessly (physics/WASM, discovery fail-closed, chemistry masks/refusals,
manifold, Recast, project store, editor, dispose, raw upstream access) and prints
`NOT-DEMONSTRABLE` for routes that require a browser GPU, audio device, or native
host. It is a documented reproduction script, **not** an official gate. Run it with
`PHYSX_GATE_BELOW_NORMAL=1` set.

## Honesty note

These documents describe the frozen public API contract and production source. Gate
names cited here are script-defined markers whose literal presence was verified in
source; they are not execution results. Capability claims use the eight canonical
statuses (`VERIFIED CALLABLE`, `EXPOSED BUT NOT FULLY QUALIFIED`, `RAW UPSTREAM ACCESS`,
`EXPERIMENTAL`, `MISSING BINDING`, `BACKEND UNSUPPORTED`, `NOT INTEGRATED`,
`V2 DEFERRED`) defined in `src/types.ts:184-192`; the retired
`AVAILABLE THROUGH RAW UPSTREAM API` label still present in built `dist/` files is not
used here. Exposure is kept separate from verification. The clean-consumer demo above
was executed and its recorded output is in the Lane D handoff report; it is a
reproduction, not a gate. No official gate was run to produce this documentation set.
