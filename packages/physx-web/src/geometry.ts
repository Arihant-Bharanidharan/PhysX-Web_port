/** Optional `physx-web/geometry` entry point — Manifold WASM solid booleans.
 *
 * This module is intentionally never imported by the headless core. The third
 * party kernel is loaded through `loadModule()` on first use, so importing this
 * file evaluates no vendor code. All structural types below are declared
 * locally: this lane does not import from another optional lane.
 *
 * `createCollider()` returns a plain triangle-mesh *descriptor*. The current
 * SDK exposes no mesh-cooking/collider construction entry point, so this module
 * never pretends to have cooked a PhysX shape: the host must feed the descriptor
 * to an existing PhysX mesh-cooking API. No physics is reimplemented here.
 */

import { loadModule } from "./loader.js";

export type GeometryLoadFn = <T>(specifier: string) => Promise<T>;

export interface GeometryDeps {
  /** Injectable loader. Defaults to `loadModule` from `./loader.js`. */
  load?: GeometryLoadFn;
}

/** Flat xyz triples. */
export type Vec3 = readonly [number, number, number];

/** Flat triangle soup: `vertices` are xyz triples, `indices` are vertex indices. */
export interface MeshInput {
  readonly vertices: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
}

export interface GeometryValidation {
  readonly valid: boolean;
  readonly status: string;
}

export interface GeometryResult extends GeometryValidation {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly volume: number;
  readonly surfaceArea: number;
}

/** Data-only descriptor for an existing PhysX mesh-cooking API. */
export interface ColliderDescriptor {
  readonly kind: "triangle-mesh-descriptor";
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly target: "existing-physx-cooking-api";
}

export interface GeometryEngine {
  union(a: MeshInput, b: MeshInput): Promise<GeometryResult>;
  subtract(a: MeshInput, b: MeshInput): Promise<GeometryResult>;
  intersect(a: MeshInput, b: MeshInput): Promise<GeometryResult>;
  volume(mesh: MeshInput): Promise<number>;
  surfaceArea(mesh: MeshInput): Promise<number>;
  validate(mesh: MeshInput): Promise<GeometryValidation>;
  createCollider(desc: MeshInput): ColliderDescriptor;
}

/** Typed failure for an absent/rejected optional geometry kernel. */
export class GeometryUnavailableError extends Error {
  readonly code = "GEOMETRY_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional geometry module "${module}" is unavailable: ${reason}. No fallback kernel was used.`);
    this.name = "GeometryUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, GeometryUnavailableError.prototype);
  }
}

/* ---- local structural view of manifold-3d 3.5.5 (no static import) ---- */

interface ManifoldMesh {
  numProp: number;
  vertProperties: Float32Array;
  triVerts: Uint32Array;
}

interface ManifoldInstance {
  add(other: ManifoldInstance): ManifoldInstance;
  subtract(other: ManifoldInstance): ManifoldInstance;
  intersect(other: ManifoldInstance): ManifoldInstance;
  volume(): number;
  surfaceArea(): number;
  status(): string;
  getMesh(): ManifoldMesh;
  delete(): void;
}

interface ManifoldCtor {
  ofMesh(mesh: ManifoldMesh): ManifoldInstance;
}

interface ManifoldModule {
  setup(): void;
  Manifold: ManifoldCtor;
}

type BooleanOp = "add" | "subtract" | "intersect";

const MANIFOLD_SPECIFIER = "manifold-3d";
const SUCCESS_STATUS = "NoError";

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toManifoldMesh(input: MeshInput): ManifoldMesh {
  return {
    numProp: 3,
    vertProperties: Float32Array.from(input.vertices),
    triVerts: Uint32Array.from(input.indices),
  };
}

/** Create the optional geometry engine. Does not load Manifold until an
 * operation actually needs it. */
export function createGeometryEngine(deps: GeometryDeps = {}): Promise<GeometryEngine> {
  const load: GeometryLoadFn = deps.load ?? loadModule;
  let pending: Promise<ManifoldModule> | undefined;

  const getModule = (): Promise<ManifoldModule> => {
    if (!pending) {
      pending = (async (): Promise<ManifoldModule> => {
        try {
          const imported = (await load<unknown>(MANIFOLD_SPECIFIER)) as { default?: unknown };
          const factory = imported?.default ?? imported;
          if (typeof factory !== "function") {
            throw new Error("module has no Emscripten default factory");
          }
          const instance = (await (factory as () => Promise<ManifoldModule>)()) as ManifoldModule;
          // Integration fix (real manifold-3d 3.5.5): Emscripten attaches the
          // static Manifold methods (ofMesh/cube/...) during setup(), so the
          // shape check must run AFTER setup(), not before it.
          if (!instance || typeof instance.setup !== "function" || !instance.Manifold) {
            throw new Error("unexpected manifold-3d module shape");
          }
          instance.setup();
          if (typeof instance.Manifold.ofMesh !== "function") {
            throw new Error("manifold-3d setup() did not provide Manifold.ofMesh");
          }
          return instance;
        } catch (error) {
          pending = undefined;
          throw new GeometryUnavailableError(MANIFOLD_SPECIFIER, reasonOf(error));
        }
      })();
    }
    return pending;
  };

  const assertStatus = (instance: ManifoldInstance, op: string): void => {
    const status = instance.status();
    if (status !== SUCCESS_STATUS) {
      throw new GeometryUnavailableError(MANIFOLD_SPECIFIER, `${op} returned Manifold status "${status}"`);
    }
  };

  const booleanOp = async (op: BooleanOp, a: MeshInput, b: MeshInput): Promise<GeometryResult> => {
    const mod = await getModule();
    const left = mod.Manifold.ofMesh(toManifoldMesh(a));
    let right: ManifoldInstance | undefined;
    let result: ManifoldInstance | undefined;
    try {
      right = mod.Manifold.ofMesh(toManifoldMesh(b));
      result = left[op](right);
      assertStatus(result, op);
      const mesh = result.getMesh();
      return {
        vertices: Float32Array.from(mesh.vertProperties),
        indices: Uint32Array.from(mesh.triVerts),
        volume: result.volume(),
        surfaceArea: result.surfaceArea(),
        valid: true,
        status: SUCCESS_STATUS,
      };
    } finally {
      if (result && result !== left && result !== right) result.delete();
      if (right) right.delete();
      left.delete();
    }
  };

  const measure = async (mesh: MeshInput, what: "volume" | "surfaceArea"): Promise<number> => {
    const mod = await getModule();
    const instance = mod.Manifold.ofMesh(toManifoldMesh(mesh));
    try {
      assertStatus(instance, what);
      return what === "volume" ? instance.volume() : instance.surfaceArea();
    } finally {
      instance.delete();
    }
  };

  const engine: GeometryEngine = {
    union: (a, b) => booleanOp("add", a, b),
    subtract: (a, b) => booleanOp("subtract", a, b),
    intersect: (a, b) => booleanOp("intersect", a, b),
    volume: (mesh) => measure(mesh, "volume"),
    surfaceArea: (mesh) => measure(mesh, "surfaceArea"),
    validate: async (mesh) => {
      const mod = await getModule();
      const instance = mod.Manifold.ofMesh(toManifoldMesh(mesh));
      try {
        const status = instance.status();
        return { valid: status === SUCCESS_STATUS, status };
      } finally {
        instance.delete();
      }
    },
    createCollider: (desc) => {
      if (desc.vertices.length % 3 !== 0 || desc.indices.length % 3 !== 0) {
        throw new Error("createCollider expects flat xyz vertices and triangle indices");
      }
      const vertexCount = desc.vertices.length / 3;
      const triangleCount = desc.indices.length / 3;
      for (let i = 0; i < desc.indices.length; i++) {
        const index = desc.indices[i];
        if (!Number.isInteger(index) || index < 0 || index >= vertexCount) {
          throw new Error(`createCollider index ${i} is out of range`);
        }
      }
      return {
        kind: "triangle-mesh-descriptor",
        vertices: Float32Array.from(desc.vertices),
        indices: Uint32Array.from(desc.indices),
        vertexCount,
        triangleCount,
        target: "existing-physx-cooking-api",
      };
    },
  };

  return Promise.resolve(engine);
}
