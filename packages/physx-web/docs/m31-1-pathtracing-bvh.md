# M31.1 — Optional Lane-C entries: `./pathtracing` and `./bvh`

This document describes the two **optional, lazy ESM entries** added for M31.1.
Both entries are third-party adapters only. They create no `GPUDevice`, scene,
renderer, or resource manager: those remain owned by M27 render-interop / Lane A.
Every external module is loaded on demand through `loadModule` from
`./loader.js` (`src/pathtracing.ts:20`, `src/bvh.ts:29`), never via a static
import, so importing either entry does **not** pull in Three.js,
`three-gpu-pathtracer`, `xatlas-web`, or `three-mesh-bvh`.

Source of truth for this document is the shipped code:

- `packages/physx-web/src/pathtracing.ts`
- `packages/physx-web/src/bvh.ts`
- `packages/physx-web/scripts/m31-1-bvh-selftest.mjs`

---

## 1. Honesty / status contract

The frozen M31.1 contract's honesty rule is enforced in code, not just prose:

- **An import probe is not a capability proof.** `getPathTracingStatus()`
  probes `three-gpu-pathtracer`, `xatlas-web`, and `three-mesh-bvh`
  (`src/pathtracing.ts:71`, `:108-130`). A resolved module adds a reason that
  explicitly says *"presence only, NOT proof of WebGPU path-tracing
  capability"* (`:116`). The function's reachable statuses are `EXPERIMENTAL`
  (all imports resolved) and `BLOCKED` (any import rejected); **`VERIFIED` is
  deliberately unreachable** from it (`:128-129`). Two extra reasons state that
  browser WebGPU qualification with `three@0.187.0` was not executed and that an
  import probe alone can never yield `VERIFIED` (`:122-126`).
- **Missing dependencies never fabricate a PASS.** `createPathTracer()` returns
  `null` on a blocked probe, a failed renderer load, a missing renderer class
  export, or a throwing constructor (`src/pathtracing.ts:161-211`). The explicit
  reason is delivered through `opts.onStatus` and recorded by
  `getLastCreatePathTracerStatus()` (`:88-97`), because a `null` wrapper cannot
  be queried after the fact.
- A successfully built wrapper still reports `EXPERIMENTAL` from `getStatus()`
  (`:213-221`, `:266-268`); construction/import is not browser qualification.

`OptionalModuleUnavailableError` is a locally defined typed error with
`code = "OPTIONAL_MODULE_UNAVAILABLE"`, `module`, and `reason`
(`src/pathtracing.ts:56-68`, `src/bvh.ts:35-47`).

---

## 2. `./pathtracing` API

```ts
getPathTracingStatus(deps?: { load?: <T>(spec: string) => Promise<T> })
  : Promise<{ status: "EXPERIMENTAL" | "BLOCKED" | "VERIFIED";
              blockers: string[]; reasons: string[] }>

createPathTracer(renderer, opts?: {
    quality?: "low" | "medium" | "high" | "ultra";
    onStatus?: (s: PathTracingStatus) => void;
  }, deps?): Promise<PathTracer | null>

getLastCreatePathTracerStatus(): PathTracingStatus | null
```

`PathTracer` (`:43-53`) exposes `setQuality`, `render`, `dispose`, `getStatus`,
`getTransferTelemetry`, and `getZeroCopyPaths`.

- The renderer object passed to `createPathTracer` is the Lane-A
  `RendererHandle` and is forwarded to the underlying renderer constructor
  untouched (`src/pathtracing.ts:199-202`). `onStatus` and `quality` are
  stripped from the constructor options (`:139-144`).
- Quality profiles are **advisory numeric settings**, not verified
  capabilities: `low` 8 samples/2 bounces, `medium` 16/3, `high` 32/4, `ultra`
  64/6 (`:73-78`). They are applied via a `setQuality(profile)` hook, falling
  back to `setDefine("samples", n)`, and a missing hook is tolerated
  (`:227-240`).
- `render()` and `dispose()` delegate to the underlying instance; `dispose()`
  is idempotent via a local `disposed` flag (`:250-265`).
- `getTransferTelemetry()` counts **wrapper work only** — render calls, quality
  changes, dispose calls — with no GPU readback (`:37-41`, `:224`, `:269-271`).
- `getZeroCopyPaths()` always returns `[]` (`:51-52`, `:272-274`): no direct
  GPU-buffer path is proven for this wrapper.

---

## 3. `./bvh` API — VISUAL ONLY

> **!! VISUAL QUERIES ONLY — NOT PHYSICS, NOT M23 SCENE QUERIES !!**
>
> A `VisualBVH` answers *"where does a camera / picking / render ray hit the
> triangles currently displayed?"* It is an advisory acceleration structure
> derived from a Three.js geometry snapshot. It is **NOT** a PhysX query, **NOT**
> an M23 scene query, and must **never** be used for collision detection,
> contact generation, sweeps, overlap tests, or any authoritative physics
> state. The single authoritative physics state is the M31 session/scene and its
> stable-handle registry. A `VisualBVH` may be stale the instant a mesh moves —
> call `refit()` after visual geometry changes, and never treat its hits as
> collision results. This warning is stated in the source header
> (`src/bvh.ts:1-16`) and encoded in the return type: `getStats()` reports
> `generatedBy: "three-mesh-bvh"` and `advisoryOnly: true` (`:65-71`, `:210`).

```ts
buildVisualBVH(mesh, deps?: { load?: <T>(spec: string) => Promise<T> })
  : Promise<VisualBVH>
```

`VisualBVH` (`:86-98`) exposes:

- `raycast(ray, side?)` — accepts tuple or `{x,y,z}` rays, normalises them to
  `{x,y,z}` for `three-mesh-bvh`, and returns deterministic
  `{ distance, point, faceIndex }[]` (`:158-168`).
- `refit()` — rebuilds via the instance or module hook, or throws a typed error
  if neither exists (`:170-179`).
- `serialize()` / `deserialize()` — a deterministic envelope
  `{ format: "m31-1-visual-bvh", version: 1, payload }`; `deserialize` rejects
  any other envelope (`:181-201`).
- `getStats()` — triangle count from the geometry, node count/depth from the
  underlying BVH, with nulls when unavailable (`:203-211`).
- `getQueryTelemetry()` — wrapper call counts for raycast/refit/serialize/
  deserialize (`:79-84`, `:148-153`, `:213-215`).

`buildVisualBVH` throws `OptionalModuleUnavailableError` when
`three-mesh-bvh` cannot be loaded, exposes no `MeshBVH`, or throws at
construction; it never returns a fake/empty structure that could be mistaken
for a real hit test (`:117-146`).

**Documented deviation from the frozen contract:** the contract lists
`buildVisualBVH` as synchronous. It is implemented as `async` (`:123-126`)
because true lazy ESM loading cannot be performed synchronously without
fabricating a module. This is a deliberate, required consequence of the
mandatory `loadModule` pattern and is flagged in the source header (`:23-26`)
and in the LANE-C handoff below.

---

## 4. Deterministic self-test

`scripts/m31-1-bvh-selftest.mjs` needs no installed graphics dependencies. It
transpiles the three owned TypeScript files with the locally installed
TypeScript, loads them from a temporary ESM-scoped directory, and injects stub
`load` functions. It asserts status honesty, wrapper delegation, BVH call order
and exact numeric hits, and typed failures.

Actual output from
`node scripts/m31-1-bvh-selftest.mjs` (run from `packages/physx-web/`):

```
PASS  status: all imports resolved => EXPERIMENTAL, never VERIFIED — status=EXPERIMENTAL, probed=3 modules, reasons=5
PASS  status: rejected dependency => BLOCKED, never VERIFIED — status=BLOCKED, blocker=xatlas-web: Error: stub: xatlas-web missing
PASS  status: default load (no graphics deps installed) never VERIFIED — status=BLOCKED, blockers=3
PASS  createPathTracer: delegates work, stays EXPERIMENTAL — renderCalls=2, disposeCalls=1, status=EXPERIMENTAL
PASS  createPathTracer: unavailable deps => null + explicit status — null + status=BLOCKED
PASS  buildVisualBVH: raycast/refit/serialize/deserialize order + numeric hits — hits=1 distance=2.5 callOrder=construct>raycast>refit>serialize>deserialize
PASS  buildVisualBVH: missing dependency throws typed error — OptionalModuleUnavailableError code=OPTIONAL_MODULE_UNAVAILABLE module=three-mesh-bvh

m31-1-bvh-selftest: PASS (0 failure(s)).
```

### Reproducing

From `packages/physx-web/`:

1. Ensure `node_modules/typescript` is available (installed here with
   `npm install --no-save typescript@5.6.3`; not committed).
2. Isolated typecheck:
   ```
   node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck \
     --target ES2022 --module NodeNext --moduleResolution NodeNext \
     --lib ES2022,DOM src/pathtracing.ts src/bvh.ts
   ```
   Result: exit 0, no diagnostics.
3. `node scripts/m31-1-bvh-selftest.mjs` — result: PASS (0 failures), above.

No full build, package verification, or browser/CDP run was performed for this
lane; browser qualification remains the gate before any `VERIFIED` claim.
