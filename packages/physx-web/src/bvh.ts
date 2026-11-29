/** `physx-web/bvh` — OPTIONAL visual-only three-mesh-bvh queries.
 *
 *  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
 *  !!  VISUAL QUERIES ONLY — NOT PHYSICS, NOT M23 SCENE QUERIES            !!
 *  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
 *
 *  A VisualBVH answers "where does a camera / picking / render ray hit the
 *  triangles that are currently displayed?" It is an advisory acceleration
 *  structure derived from a Three.js geometry snapshot. It is NOT a PhysX
 *  query, NOT an M23 scene query, and MUST NEVER be used for collision
 *  detection, contact generation, sweeps, overlap tests, or any authoritative
 *  physics state. The single authoritative physics state is the M31
 *  session/scene and its stable-handle registry; physics stays authoritative
 *  for collision. A VisualBVH may be stale the instant a mesh moves — call
 *  `refit()` after visual geometry changes, and never treat its hits as
 *  collision results.
 *
 *  This is a lazy ESM entry: importing it does not import Three.js or
 *  three-mesh-bvh. The library is loaded on demand through `loadModule` (or an
 *  injected `load`). It creates no GPU device, scene, renderer or resource
 *  manager; it consumes an existing mesh supplied by the caller.
 *
 *  NOTE: `buildVisualBVH` is async (returns a Promise) because true lazy ESM
 *  loading cannot be done synchronously without fabricating a module. The
 *  frozen contract lists it as synchronous; this is a deliberate, documented
 *  deviation required by the mandatory `loadModule` pattern.
 */

import { loadModule } from "./loader.js";

export interface ModuleDeps {
  load?: <T>(specifier: string) => Promise<T>;
}

export class OptionalModuleUnavailableError extends Error {
  readonly code = "OPTIONAL_MODULE_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional module "${module}" is unavailable: ${reason}`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

export type Vec3Tuple = readonly [number, number, number];
export interface Vec3Like { x: number; y: number; z: number }

/** Caller-supplied ray. Tuples and {x,y,z} objects are both accepted; the
 *  normalised ray handed to three-mesh-bvh uses plain {x,y,z} members. */
export interface VisualRay {
  origin: Vec3Tuple | Vec3Like;
  direction: Vec3Tuple | Vec3Like;
}

export interface VisualRayHit {
  distance: number;
  point: Vec3Tuple;
  faceIndex: number;
}

export interface VisualBVHStats {
  triangles: number | null;
  nodes: number | null;
  depth: number | null;
  generatedBy: "three-mesh-bvh";
  advisoryOnly: true;
}

export interface SerializedVisualBVH {
  format: "m31-1-visual-bvh";
  version: 1;
  payload: unknown;
}

export interface VisualBVHTelemetry {
  raycastCalls: number;
  refitCalls: number;
  serializeCalls: number;
  deserializeCalls: number;
}

export interface VisualBVH {
  readonly source: "three-mesh-bvh";
  /** VISUAL ray intersections only. Returns a deterministic array (possibly empty). */
  raycast(ray: VisualRay, side?: number): VisualRayHit[];
  /** Rebuild the visual acceleration structure after geometry changes. */
  refit(): void;
  /** Snapshot the structure into a deterministic serialisable envelope. */
  serialize(): SerializedVisualBVH;
  /** Replace the internal structure from a previously serialised envelope. */
  deserialize(data: SerializedVisualBVH): void;
  getStats(): VisualBVHStats;
  getQueryTelemetry(): Readonly<VisualBVHTelemetry>;
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return `${error.name}: ${error.message}`;
  return String(error);
}

function toXYZ(v: Vec3Tuple | Vec3Like): Vec3Like {
  if (Array.isArray(v)) return { x: v[0], y: v[1], z: v[2] };
  const p = v as Vec3Like;
  return { x: p.x, y: p.y, z: p.z };
}

function toTuple(v: unknown): Vec3Tuple {
  if (Array.isArray(v)) return [Number(v[0]), Number(v[1]), Number(v[2])];
  const p = v as Partial<Vec3Like> | null | undefined;
  return [Number(p?.x ?? 0), Number(p?.y ?? 0), Number(p?.z ?? 0)];
}

/** Build a VISUAL-only BVH over a mesh's geometry via lazy `three-mesh-bvh`.
 *
 *  Throws `OptionalModuleUnavailableError` when the dependency cannot be
 *  loaded or does not expose a usable `MeshBVH` constructor; it never returns
 *  a fake/empty acceleration structure that could be mistaken for a hit test.
 */
export async function buildVisualBVH(
  mesh: any,
  deps: ModuleDeps = {},
): Promise<VisualBVH> {
  const load = deps.load ?? loadModule;
  let mod: any;
  try {
    mod = await load<any>("three-mesh-bvh");
  } catch (error) {
    throw new OptionalModuleUnavailableError("three-mesh-bvh", describeError(error));
  }

  const MeshBVH: unknown = mod?.MeshBVH ?? mod?.default?.MeshBVH;
  if (typeof MeshBVH !== "function") {
    throw new OptionalModuleUnavailableError("three-mesh-bvh", "module exposes no MeshBVH constructor");
  }

  const geometry = mesh?.geometry ?? mesh;
  let bvh: any;
  try {
    bvh = new (MeshBVH as new (geom: any, options?: any) => any)(geometry);
  } catch (error) {
    throw new OptionalModuleUnavailableError("three-mesh-bvh", `MeshBVH constructor threw: ${describeError(error)}`);
  }

  // three-mesh-bvh's raycast requires a real THREE.Ray (it calls
  // ray.intersectTriangle and ray.origin.distanceTo). Obtain the constructor
  // lazily through the same injected loader; injected stubs that only provide
  // MeshBVH keep working via the structural fallback below. No Three.js module
  // is statically imported by this entry point.
  let RayCtor: unknown = (mod as any).Ray ?? (mod as any).default?.Ray;
  let VectorCtor: unknown = (mod as any).Vector3 ?? (mod as any).default?.Vector3;
  if (typeof RayCtor !== "function" || typeof VectorCtor !== "function") {
    try {
      const threeMod: any = await load<any>("three");
      RayCtor = threeMod?.Ray ?? threeMod?.default?.Ray;
      VectorCtor = threeMod?.Vector3 ?? threeMod?.default?.Vector3;
    } catch {
      // No Three runtime is injected: the structural ray below is still a
      // valid input for injected/stub MeshBVH implementations (selftests).
    }
  }

  const telemetry: VisualBVHTelemetry = {
    raycastCalls: 0,
    refitCalls: 0,
    serializeCalls: 0,
    deserializeCalls: 0,
  };

  const handle: VisualBVH = {
    source: "three-mesh-bvh",

    raycast(ray: VisualRay, side?: number): VisualRayHit[] {
      telemetry.raycastCalls += 1;
      const o = toXYZ(ray.origin);
      const d = toXYZ(ray.direction);
      let request: any = { origin: o, direction: d };
      if (typeof RayCtor === "function" && typeof VectorCtor === "function") {
        const origin = new (VectorCtor as new (x: number, y: number, z: number) => any)(o.x, o.y, o.z);
        const direction = new (VectorCtor as new (x: number, y: number, z: number) => any)(d.x, d.y, d.z);
        request = new (RayCtor as new (o: any, d: any) => any)(origin, direction.normalize());
      }
      const raw: any[] = bvh.raycast(request, side);
      if (!Array.isArray(raw)) return [];
      return raw.map((hit: any) => ({
        distance: Number(hit?.distance),
        point: toTuple(hit?.point ?? hit?.p),
        faceIndex: Number(hit?.faceIndex ?? -1),
      }));
    },

    refit(): void {
      telemetry.refitCalls += 1;
      if (typeof bvh.refit === "function") {
        bvh.refit();
      } else if (typeof mod.refit === "function") {
        mod.refit(bvh);
      } else {
        throw new OptionalModuleUnavailableError("three-mesh-bvh", "loaded module has no refit implementation");
      }
    },

    serialize(): SerializedVisualBVH {
      telemetry.serializeCalls += 1;
      let payload: unknown;
      // three-mesh-bvh exposes serialization as a static MeshBVH method; older
      // or injected implementations may expose it on the instance/module.
      if (typeof (MeshBVH as any).serialize === "function") {
        payload = (MeshBVH as any).serialize(bvh);
      } else if (typeof bvh.serialize === "function") payload = bvh.serialize();
      else if (typeof mod.serialize === "function") payload = mod.serialize(bvh);
      else throw new OptionalModuleUnavailableError("three-mesh-bvh", "loaded module has no serialize implementation");
      return { format: "m31-1-visual-bvh", version: 1, payload };
    },

    deserialize(data: SerializedVisualBVH): void {
      if (data?.format !== "m31-1-visual-bvh" || data.version !== 1) {
        throw new Error(`Unsupported VisualBVH envelope: ${JSON.stringify({ format: data?.format, version: data?.version })}`);
      }
      telemetry.deserializeCalls += 1;
      const deserializeFn: unknown = (MeshBVH as any).deserialize ?? mod.deserialize;
      if (typeof deserializeFn !== "function") {
        throw new OptionalModuleUnavailableError("three-mesh-bvh", "loaded module has no deserialize implementation");
      }
      // The real API is MeshBVH.deserialize(payload, geometry) and returns a
      // new BVH; injected stubs may mutate a supplied target instead.
      const rebuilt = (deserializeFn as (payload: unknown, target: any) => any)(data.payload, geometry);
      if (rebuilt && typeof rebuilt.raycast === "function") bvh = rebuilt;
    },

    getStats(): VisualBVHStats {
      const indexCount = geometry?.index?.count;
      const positionCount = geometry?.attributes?.position?.count;
      const triangles = indexCount != null ? Number(indexCount) / 3
        : positionCount != null ? Number(positionCount) / 3 : null;

      // Use only SUPPORTED upstream inspection APIs. three-mesh-bvh exposes
      // getBVHExtremes(bvh): ExtremeInfo[] with per-root nodeCount / depth;
      // never invent node counts from private buffers or assumptions.
      let nodes: number | null = null;
      let depth: number | null = null;
      const extremesFn = (mod as { getBVHExtremes?: (target: any) => any }).getBVHExtremes;
      if (typeof extremesFn === "function") {
        try {
          const extremes = extremesFn(bvh);
          if (Array.isArray(extremes) && extremes.length > 0) {
            let total = 0;
            let maxDepth = 0;
            for (const info of extremes) {
              total += Number(info?.nodeCount ?? 0);
              const d = Number(info?.depth?.max ?? -1);
              if (Number.isFinite(d) && d > maxDepth) maxDepth = d;
            }
            nodes = total;
            depth = maxDepth;
          }
        } catch {
          nodes = null;
          depth = null;
        }
      } else if (bvh?.nodeCount != null || bvh?.depth != null) {
        // Injected/stub implementations may expose their own counts directly.
        // For real three-mesh-bvh 0.10.0 those instance fields do NOT exist, so
        // this branch is never taken in production and no value is fabricated.
        nodes = bvh?.nodeCount != null ? Number(bvh.nodeCount) : null;
        depth = bvh?.depth != null ? Number(bvh.depth) : null;
      }
      return { triangles, nodes, depth, generatedBy: "three-mesh-bvh", advisoryOnly: true };
    },

    getQueryTelemetry(): Readonly<VisualBVHTelemetry> {
      return { ...telemetry };
    },
  };

  return handle;
}
