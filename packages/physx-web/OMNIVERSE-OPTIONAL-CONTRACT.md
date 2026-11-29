# OPERATION OMNIVERSE — optional SDK contract (FROZEN for M31.1 / M31.2)

This file is the shared interface contract for all OMNIVERSE lanes. Do not change
it without re-briefing every lane. It **extends but never modifies** the frozen
M31 contract in `API-CONTRACT.md`. All paths are relative to `packages/physx-web/`.

## Non-negotiable invariants

1. The M31 public surface (`.`, `./advanced`, `./editor`, `./chemistry`,
   `./capabilities`, `./package.json`) and every M0–M31 gate remain unchanged.
2. New integrations are **optional ESM entry points** loaded on demand. Importing
   the headless core MUST NOT fetch or evaluate Three.js, path tracing, Manifold,
   Recast, meshoptimizer, Draco, KTX2 or audio code.
3. Exactly **one** GPUDevice owner (the existing M27 `render-interop` module via
   `src/loader.ts` → `VENDOR.renderInterop` / `initializeWebGPUDevice`). No lane
   creates a second device, scene graph, renderer or resource manager.
4. Exactly **one** authoritative physics state (the session/scene) and **one**
   entity registry (M31 stable-handle registry). Visual BVH / navigation agents /
   animation are advisory; physics stays authoritative for collision.
5. Reuse upstream libraries only. No replacement renderer, lighting engine,
   geometry kernel, skeleton animator, navigation stack or audio engine.
   No JavaScript physics fallback.
6. Advertise only what is actually executed and measured. Report copies,
   readbacks and staging explicitly. Never claim zero-copy without a proven,
   deterministic direct-GPU-buffer path. Path tracing is EXPERIMENTAL/BLOCKED
   unless qualified; never a false PASS.
7. Pin mutually compatible versions (see capsule). Preserve all upstream
   licenses/notices. No absolute dev paths, no mandatory CDN, no mandatory server.

## Pinned, mutually compatible dependency set (verified against npm registry 2026-11-29)

| library | version | license | compatibility note |
|---|---|---|---|
| three | 0.187.0 | MIT | WebGPURenderer + TSL |
| three-gpu-pathtracer | 0.0.28 | MIT | peer three >=0.187.0, three-mesh-bvh >=0.9.17, xatlas-web ^0.1.0 |
| three-mesh-bvh | 0.9.18 | MIT | peer three >=0.159.0; 0.10.0 removed `getBVHExtremes()` used by `bvh.ts` stats |
| xatlas-web | 0.1.0 | MIT | pathtracer peer |
| manifold-3d | 3.5.5 | Apache-2.0 | WASM solid geometry |
| recast-navigation (+ @recast-navigation/core, @recast-navigation/generators) | 0.44.0 | MIT | navmesh + crowd |
| meshoptimizer | 1.3.0 | MIT | mesh/vertex compression |
| draco3d | 1.5.9 | Apache-2.0 | Draco decoder/encoder |
| ktx-parse | 2.0.0 | MIT | KTX2 container parsing |
| bitecs | 0.4.0 | MPL-2.0 | ONLY if current registry cannot satisfy a need |
| Web Audio API | platform | — | no third-party audio engine |
| OPFS / IndexedDB | platform | — | project persistence |

Basis Universal transcoder is obtained from three's own `examples/jsm/libs/basis/`
files, not a separate npm package.

## Optional entry points and module ownership (file ownership is exclusive)

| entry point | source module | owning lane | responsibility |
|---|---|---|---|
| `./rendering` | `src/rendering.ts` (+ `src/rendering/*.ts`) | A | Three.js WebGPURenderer, shared device/M27, dynamic sync, cameras |
| `./assets` | `src/assets.ts` (+ `src/assets/*.ts`) | B | loaders/Draco/KTX2/meshoptimizer, cache/refcount, GLB export |
| `./lighting` | `src/lighting.ts` | B | lights, PBR, HDR env, shadows, TSL post presets |
| `./animation` | `src/animation.ts` | B | AnimationMixer/clips/morph, ownership, baking |
| `./pathtracing` | `src/pathtracing.ts` | C | three-gpu-pathtracer status + control surface |
| `./bvh` | `src/bvh.ts` | C | three-mesh-bvh visual queries (distinct from M23) |
| `./geometry` | `src/geometry.ts` | D | manifold-3d booleans, volume/area, collider bridge |
| `./navigation` | `src/navigation.ts` | D | recast-navigation build/path/crowd + adapter |
| `./audio` | `src/audio.ts` | E | Web Audio positional sources/listener/lifecycle |
| `./project` | `src/project.ts` | E | OPFS/IndexedDB versioned save/load |
| `./editor` | existing `src/editor.ts` | E (additive only) | entity composition via existing registry |
| package.json, build.mjs, tsconfig.json, API-CONTRACT.md, reports, gate drivers | — | F (orchestrator) | integration, verification, reports |

Lanes MUST NOT edit files owned by another lane or the shared files above. Lanes
may add `docs/<lane-topic>.md` and a focused self-test script under `scripts/`.

## Public API shape (drivers are written against this)

```ts
// physx-web/rendering  (Lane A)
export function resolveSharedDevice(options?: {device?: GPUDevice}): Promise<{device: GPUDevice; backend: string; ownership: string}>;
export function createThreeRenderer(options: {canvas: HTMLCanvasElement; device?: GPUDevice; quality?: "low"|"medium"|"high"|"ultra"|"custom"; shadows?: boolean}): Promise<RendererHandle>;
export interface RendererHandle {
  readonly scene: any; readonly camera: any; readonly renderer: any; readonly device: GPUDevice;
  setSize(w: number, h: number): void; setPixelRatio(r: number): void; render(): void;
  syncBodyTransform(id: number, matrix: Float32Array): void;
  getTransferTelemetry(): Record<string, number>;
  getZeroCopyPaths(): readonly string[];
  dispose(): void;
}
export function createPerspectiveCamera(...): any;
export function createOrthographicCamera(...): any;

// physx-web/assets / ./lighting / ./animation (Lane B)
export function createAssetManager(renderer: RendererHandle): Promise<AssetManager>;   // load(url, opts), dispose, cache, refcount, progress, cancel
export function exportGLB(scene: any): Promise<Uint8Array>;
export async function configureLighting(renderer: RendererHandle, preset: string): Promise<void>;
export async function applyPostProcessing(renderer: RendererHandle, preset: string): Promise<void>;
export function createAnimationController(renderer: RendererHandle): AnimationController; // mixer/clips/seek/ownership/bake

// physx-web/pathtracing / ./bvh (Lane C)
export async function getPathTracingStatus(): Promise<{status: "EXPERIMENTAL"|"BLOCKED"|"VERIFIED"; blockers: string[]; reasons: string[]}>;
export function createPathTracer(renderer: RendererHandle, opts?: any): Promise<PathTracer | null>;
export function buildVisualBVH(mesh: any): VisualBVH;  // raycast/refit/serialize; NOT a PhysX query

// physx-web/geometry / ./navigation (Lane D)
export function createGeometryEngine(): Promise<GeometryEngine>; // union/subtract/intersect/volume/surfaceArea/validate/createCollider
export function createNavigation(): Promise<Navigation>;         // build/findPath/nearestPoint/crowd/agent/serialize/adapter

// physx-web/audio / ./project (Lane E)
export function createSpatialAudio(opts?: any): Promise<SpatialAudio>; // listener/sources/events/volume/lifecycle
export function createProjectStore(opts?: {backend?: "opfs"|"indexeddb"}): Promise<ProjectStore>; // save/load/version/digest

// Optional additive editor helpers only — keep M31 registry authoritative.
```

Every function that cannot be genuinely verified must throw a typed error or return
an explicit status; it must never silently succeed or fabricate a PASS.

## Relay

Run id `run_mx1mfvr5etl84p`. Relay file
`C:\Users\B.Shanker\.config\opencode\swarm-relay\run_mx1mfvr5etl84p.md`.
Append findings/handoffs as `### [wave-N/lane-K role]` blocks. Do not edit other runs' files.
