# M31.2 — Optional `./geometry` and `./navigation` entries (Lane D)

This document describes the **shipped** code in `src/geometry.ts` and
`src/navigation.ts`. It deliberately states what the modules do *not* do as
clearly as what they do.

## Invariants (from the frozen OMNIVERSE optional contract)

- These are **optional ESM entries**. The headless core never imports them.
  Importing either file evaluates **no third-party code**: the only static
  import is `loadModule` from `./loader.js`.
- Third-party libraries are loaded lazily through `loadModule<T>(specifier)`
  on first use. Every factory accepts optional
  `deps?: { load?: <T>(spec: string) => Promise<T> }`, defaulting to
  `loadModule`. This makes dependency absence testable and deterministic.
- **Geometry and navigation are advisory.** The session/scene is the single
  authoritative physics state and the M31 stable-handle entity registry is the
  single entity registry. Neither module simulates physics, creates entities in
  that registry, mutates PhysX bodies, or claims collision results.
- **No JavaScript physics fallback.** If the kernel/nav stack is missing,
  rejected or malformed, a typed error is thrown. No success or numeric result
  is ever fabricated.
- All structural types are declared **locally**. There are no cross-lane
  imports and no static imports of `manifold-3d`, `@recast-navigation/core` or
  `@recast-navigation/generators`.

Pinned versions (contract): `manifold-3d@3.5.5` (Apache-2.0),
`recast-navigation` / `@recast-navigation/core` /
`@recast-navigation/generators@0.44.0` (MIT).

## `physx-web/geometry` (`src/geometry.ts`)

```ts
createGeometryEngine(deps?: GeometryDeps): Promise<GeometryEngine>
```

`GeometryEngine`:

| method | behaviour |
|---|---|
| `union(a, b)` / `subtract(a, b)` / `intersect(a, b)` | Manifold solid booleans (`Manifold.add` / `.subtract` / `.intersect`). Returns `GeometryResult`. |
| `volume(mesh)` / `surfaceArea(mesh)` | Manifold numeric measures. |
| `validate(mesh)` | Returns `GeometryValidation` from `Manifold.status()` (`valid` is `status === "NoError"`). |
| `createCollider(desc)` | Pure, synchronous construction of a `ColliderDescriptor`. Does **not** load Manifold and does **not** cook a PhysX shape. |

`MeshInput` is a flat triangle soup: `vertices` are xyz triples and `indices`
are vertex indices. `GeometryResult` carries `vertices: Float32Array`,
`indices: Uint32Array`, `volume`, `surfaceArea`, `valid` and `status`.

### `createCollider` is a descriptor, not a cooked shape

The current SDK exposes **no** mesh-cooking / collider-construction entry
point, so this function cannot truthfully create a PhysX collider. It returns
a data-only descriptor:

```ts
{
  kind: "triangle-mesh-descriptor",
  vertices: Float32Array, indices: Uint32Array,
  vertexCount: number, triangleCount: number,
  target: "existing-physx-cooking-api"
}
```

It validates that vertex/index counts are multiples of three and that every
index is in range (throwing a plain `Error` otherwise). The host must feed the
descriptor to an **existing** PhysX cooking API. No fallback physics shape is
created and no PhysX handle is fabricated.

### Failure mode

`GeometryUnavailableError` (`code: "GEOMETRY_UNAVAILABLE"`, `name:
"GeometryUnavailableError"`) carries `module` and `reason`. It is thrown when
`manifold-3d` is absent/rejected, when the Emscripten factory or module shape is
unexpected, or when a Manifold operation reports a non-`NoError` status.

## `physx-web/navigation` (`src/navigation.ts`)

```ts
createNavigation(deps?: NavigationDeps): Promise<Navigation>
```

`Navigation`:

| method | behaviour |
|---|---|
| `build(input)` | `generateSoloNavMesh` → opaque `NavMeshHandle`. |
| `findPath(nav, start, end)` | Wraps upstream `NavMeshQuery.computePath` → `PathResult`. |
| `nearestPoint(nav, point)` | Wraps upstream `NavMeshQuery.findClosestPoint` → `NearestResult`. |
| `crowd(options?)` | Creates a `Crowd` over the most recently built/deserialized navmesh. |
| `addAgent(crowd, position, params?)` / `update(crowd, dt, …)` / `removeAgent(crowd, agent)` | Direct crowd control. |
| `serialize(nav)` / `deserialize(data)` | `exportNavMesh` / `importNavMesh`, both asynchronous. |
| `createAdapter(crowd?)` | `NavAdapter` mapping caller-owned stable entity handles to crowd agents. |

Positions are flat `[x, y, z]` tuples on the SDK surface; upstream `{x, y, z}`
objects are converted at the boundary. Handles (`NavMeshHandle`, `CrowdHandle`,
`AgentHandle`) are `{ id, generation }` plus a `__kind` tag and are validated
against local registries, so stale/foreign handles throw rather than touch the
wrong object.

**Upstream name mapping:** the SDK exposes `findPath` and `nearestPoint` for
the upstream methods `computePath` and `findClosestPoint` respectively; the
upstream names are used only inside the wrapper.

### Advisory adapter

`createAdapter(crowd?)` binds **caller-owned** stable entity handles
(`addAgent(entity, position, params?)`). It never creates or mutates entities in
the authoritative registry. With an explicit `CrowdHandle`, the crowd is bound
synchronously. Without one, a default crowd is created lazily after
`build()`/`deserialize()`; `update(dt)` is synchronous on the SDK surface and
therefore throws `NavigationUnavailableError` if the crowd has not yet been
resolved (call `await addAgent(...)` first, or supply a crowd handle).

`NavAdapter` also exposes `removeAgent(entity)`, `getAgentHandle(entity)`,
`getPosition(entity)` and `size`.

### Failure mode

`NavigationUnavailableError` (`code: "NAVIGATION_UNAVAILABLE"`, `name:
"NavigationUnavailableError"`) carries `module` and `reason`. It is thrown for
a missing/rejected/malformed core or generators module, a failed
`generateSoloNavMesh`, a failed `importNavMesh`, a stale/foreign handle, a
crowd requested before any navmesh exists, or an unresolved adapter crowd. No
path, point or agent is fabricated.

## Verification

`scripts/m31-2-geometry-nav-selftest.mjs` is a deterministic Node self-test. It
transpiles the three owned TypeScript sources with the local `typescript`
devDependency into a temporary directory (as `.mjs`, rewriting `./loader.js`
to `./loader.mjs`), then drives both factories with injected stub loaders. It
asserts lazy loading, boolean-op call order and numeric results, volume/area,
`createCollider` descriptor shape and validation, deterministic `findPath`,
`nearestPoint`, crowd/adapter handle mapping, serialize/deserialize, and typed
errors when dependencies reject. It requires no network and no installed
`manifold-3d` / Recast packages.

```bash
node scripts/m31-2-geometry-nav-selftest.mjs
```

Isolated typecheck (both files pass under `--strict`):

```bash
npx tsc --noEmit --strict --skipLibCheck --target ES2022 \
  --module NodeNext --moduleResolution NodeNext --lib "es2022,dom" \
  src/geometry.ts
npx tsc --noEmit --strict --skipLibCheck --target ES2022 \
  --module NodeNext --moduleResolution NodeNext --lib "es2022,dom" \
  src/navigation.ts
```

## Integration handoff (out of this lane's scope)

`package.json`, `build.mjs` and `tsconfig.json` are owned by the orchestrator
(lane F). This lane did **not** edit them. For the entries to be published,
lane F must add `./geometry` and `./navigation` export maps pointing at the
built `dist/geometry.js` and `dist/navigation.js`, and ensure the vendored
`manifold-3d` / Recast packages are available to `loadModule` at runtime.
Browser verification after that WASM integration remains required.
