/** Optional `physx-web/navigation` entry point — Recast navmesh + crowd.
 *
 * Never statically imported by the headless core. `@recast-navigation/core`
 * and `@recast-navigation/generators` are loaded through `loadModule()` on
 * first use. The SDK surface uses flat `[x, y, z]` tuples and opaque stable
 * handles; upstream Recast `{x, y, z}` objects are converted at the boundary.
 *
 * Navigation agents are ADVISORY. The PhysX session/scene remains the single
 * authoritative physics state and the M31 entity registry remains the single
 * entity registry. This module neither simulates physics nor creates handles
 * in that registry; `createAdapter()` only maps caller-owned stable handles to
 * Recast crowd agents.
 */

import { loadModule } from "./loader.js";

export type NavigationLoadFn = <T>(specifier: string) => Promise<T>;

export interface NavigationDeps {
  /** Injectable loader. Defaults to `loadModule` from `./loader.js`. */
  load?: NavigationLoadFn;
}

export type Vec3 = readonly [number, number, number];

export interface StableHandle {
  readonly id: number;
  readonly generation: number;
}

export interface NavMeshHandle extends StableHandle {
  readonly __kind: "navmesh";
}

export interface CrowdHandle extends StableHandle {
  readonly __kind: "crowd";
}

export interface AgentHandle extends StableHandle {
  readonly __kind: "agent";
}

export interface BuildInput {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
  readonly config?: Record<string, unknown>;
}

export interface PathResult {
  readonly success: boolean;
  readonly path: readonly Vec3[];
  readonly error?: string;
}

export interface NearestResult {
  readonly success: boolean;
  readonly status: number;
  readonly point: Vec3;
  readonly polyRef: number;
  readonly isPointOverPoly: boolean;
}

export interface CrowdOptions {
  readonly maxAgents?: number;
  readonly maxAgentRadius?: number;
}

/** Partial upstream `CrowdAgentParams`; omitted fields keep upstream defaults. */
export interface AgentParams {
  readonly radius?: number;
  readonly height?: number;
  readonly maxAcceleration?: number;
  readonly maxSpeed?: number;
  readonly collisionQueryRange?: number;
  readonly pathOptimizationRange?: number;
  readonly separationWeight?: number;
  readonly updateFlags?: number;
  readonly obstacleAvoidanceType?: number;
  readonly queryFilterType?: number;
  readonly userData?: unknown;
}

export interface NavAdapter {
  /** Bind a caller-owned stable entity handle to a new crowd agent. */
  addAgent(entity: number, position: Vec3, params?: AgentParams): Promise<AgentHandle>;
  removeAgent(entity: number): boolean;
  getAgentHandle(entity: number): AgentHandle | undefined;
  getPosition(entity: number): Vec3 | undefined;
  update(dt: number): void;
  readonly size: number;
}

export interface Navigation {
  build(input: BuildInput): Promise<NavMeshHandle>;
  findPath(nav: NavMeshHandle, start: Vec3, end: Vec3): Promise<PathResult>;
  nearestPoint(nav: NavMeshHandle, point: Vec3): Promise<NearestResult>;
  crowd(options?: CrowdOptions): Promise<CrowdHandle>;
  addAgent(crowd: CrowdHandle, position: Vec3, params?: AgentParams): AgentHandle;
  update(crowd: CrowdHandle, dt: number, timeSinceLastCalled?: number, maxSubSteps?: number): void;
  removeAgent(crowd: CrowdHandle, agent: AgentHandle): void;
  serialize(nav: NavMeshHandle): Promise<Uint8Array>;
  deserialize(data: Uint8Array): Promise<NavMeshHandle>;
  createAdapter(crowd?: CrowdHandle): NavAdapter;
}

/** Typed failure for an absent/rejected optional navigation dependency. */
export class NavigationUnavailableError extends Error {
  readonly code = "NAVIGATION_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional navigation module "${module}" is unavailable: ${reason}. No path was fabricated.`);
    this.name = "NavigationUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, NavigationUnavailableError.prototype);
  }
}

/* ---- local structural views of recast-navigation 0.44.0 (no static import) ---- */

interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

interface NavMeshLike {
  readonly [key: string]: unknown;
}

interface NavMeshQueryLike {
  computePath(start: Vec3Like, end: Vec3Like): {
    success: boolean;
    path: Vec3Like[];
    error?: { name: string; status?: number };
  };
  findClosestPoint(position: Vec3Like): {
    success: boolean;
    status: number;
    polyRef: number;
    point: Vec3Like;
    isPointOverPoly: boolean;
  };
  destroy(): void;
}

interface CrowdAgentLike {
  requestMoveTarget(position: Vec3Like): boolean;
  position(): Vec3Like;
}

interface CrowdLike {
  addAgent(position: Vec3Like, params: Partial<AgentParams>): CrowdAgentLike;
  update(dt: number, timeSinceLastCalled?: number, maxSubSteps?: number): void;
  removeAgent(agent: CrowdAgentLike): void;
  destroy(): void;
}

interface RecastCore {
  NavMeshQuery: new (navMesh: NavMeshLike) => NavMeshQueryLike;
  Crowd: new (navMesh: NavMeshLike, params: { maxAgents: number; maxAgentRadius: number }) => CrowdLike;
  exportNavMesh(navMesh: NavMeshLike): Uint8Array;
  importNavMesh(data: Uint8Array): { navMesh: NavMeshLike };
}

interface RecastGenerators {
  generateSoloNavMesh(
    positions: ArrayLike<number>,
    indices: ArrayLike<number>,
    config?: Record<string, unknown>,
  ): { success: boolean; navMesh?: NavMeshLike; error?: string };
}

const CORE_SPECIFIER = "@recast-navigation/core";
const GENERATORS_SPECIFIER = "@recast-navigation/generators";
const DEFAULT_CROWD: Required<CrowdOptions> = { maxAgents: 32, maxAgentRadius: 1 };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toVec3Like(value: Vec3): Vec3Like {
  return { x: value[0], y: value[1], z: value[2] };
}

function toVec3(value: Vec3Like): Vec3 {
  return [value.x, value.y, value.z];
}

interface RegistryEntry<T> {
  generation: number;
  value: T;
}

function createRegistry<T>(kind: string, module: string) {
  const entries = new Map<number, RegistryEntry<T>>();
  let nextId = 1;

  const get = (handle: StableHandle): T => {
    const entry = entries.get(handle.id);
    if (!entry || entry.generation !== handle.generation) {
      throw new NavigationUnavailableError(module, `stale or foreign ${kind} handle ${handle.id}`);
    }
    return entry.value;
  };

  return {
    add(value: T): StableHandle {
      const id = nextId++;
      entries.set(id, { generation: 1, value });
      // Stamp the declared __kind tag so callers can discriminate handles at
      // runtime (NavMeshHandle/CrowdHandle/AgentHandle all extend StableHandle).
      return { id, generation: 1, __kind: kind } as StableHandle;
    },
    get,
    remove(handle: StableHandle): boolean {
      const entry = entries.get(handle.id);
      if (!entry || entry.generation !== handle.generation) return false;
      entries.delete(handle.id);
      return true;
    },
  };
}

interface CrowdEntry {
  crowd: CrowdLike;
  navMesh: NavMeshLike;
}

interface AgentEntry {
  agent: CrowdAgentLike;
  crowdId: number;
  crowdGeneration: number;
}

/** Create the optional navigation engine. Neither dependency is loaded until
 * the corresponding operation is called. */
export function createNavigation(deps: NavigationDeps = {}): Promise<Navigation> {
  const load: NavigationLoadFn = deps.load ?? loadModule;

  let coreModule: RecastCore | undefined;
  let corePending: Promise<RecastCore> | undefined;
  const getCore = (): Promise<RecastCore> => {
    if (coreModule) return Promise.resolve(coreModule);
    if (!corePending) {
      corePending = (async (): Promise<RecastCore> => {
        try {
          const mod = await load<RecastCore>(CORE_SPECIFIER);
          if (!mod || typeof mod.NavMeshQuery !== "function" || typeof mod.Crowd !== "function") {
            throw new Error("unexpected @recast-navigation/core module shape");
          }
          coreModule = mod;
          return mod;
        } catch (error) {
          corePending = undefined;
          throw new NavigationUnavailableError(CORE_SPECIFIER, reasonOf(error));
        }
      })();
    }
    return corePending;
  };

  let generatorsModule: RecastGenerators | undefined;
  let generatorsPending: Promise<RecastGenerators> | undefined;
  const getGenerators = (): Promise<RecastGenerators> => {
    if (generatorsModule) return Promise.resolve(generatorsModule);
    if (!generatorsPending) {
      generatorsPending = (async (): Promise<RecastGenerators> => {
        try {
          const mod = await load<RecastGenerators>(GENERATORS_SPECIFIER);
          if (!mod || typeof mod.generateSoloNavMesh !== "function") {
            throw new Error("unexpected @recast-navigation/generators module shape");
          }
          generatorsModule = mod;
          return mod;
        } catch (error) {
          generatorsPending = undefined;
          throw new NavigationUnavailableError(GENERATORS_SPECIFIER, reasonOf(error));
        }
      })();
    }
    return generatorsPending;
  };

  const navMeshes = createRegistry<NavMeshLike>("navmesh", CORE_SPECIFIER);
  const crowds = createRegistry<CrowdEntry>("crowd", CORE_SPECIFIER);
  const agents = createRegistry<AgentEntry>("agent", CORE_SPECIFIER);
  let lastNavMesh: NavMeshLike | undefined;

  const makeCrowd = async (navMesh: NavMeshLike, options: CrowdOptions = {}): Promise<CrowdHandle> => {
    const core = await getCore();
    const crowd = new core.Crowd(navMesh, {
      maxAgents: options.maxAgents ?? DEFAULT_CROWD.maxAgents,
      maxAgentRadius: options.maxAgentRadius ?? DEFAULT_CROWD.maxAgentRadius,
    });
    return crowds.add({ crowd, navMesh }) as CrowdHandle;
  };

  const build = async (input: BuildInput): Promise<NavMeshHandle> => {
    const generators = await getGenerators();
    const result = generators.generateSoloNavMesh(input.positions, input.indices, input.config);
    if (!result.success || !result.navMesh) {
      throw new NavigationUnavailableError(
        GENERATORS_SPECIFIER,
        result.error ?? "generateSoloNavMesh did not produce a navmesh",
      );
    }
    lastNavMesh = result.navMesh;
    return navMeshes.add(result.navMesh) as NavMeshHandle;
  };

  const findPath = async (nav: NavMeshHandle, start: Vec3, end: Vec3): Promise<PathResult> => {
    const core = await getCore();
    const navMesh = navMeshes.get(nav);
    const query = new core.NavMeshQuery(navMesh);
    try {
      const result = query.computePath(toVec3Like(start), toVec3Like(end));
      return {
        success: result.success,
        path: result.path.map(toVec3),
        ...(result.error ? { error: result.error.name } : {}),
      };
    } finally {
      query.destroy();
    }
  };

  const nearestPoint = async (nav: NavMeshHandle, point: Vec3): Promise<NearestResult> => {
    const core = await getCore();
    const navMesh = navMeshes.get(nav);
    const query = new core.NavMeshQuery(navMesh);
    try {
      const result = query.findClosestPoint(toVec3Like(point));
      return {
        success: result.success,
        status: result.status,
        polyRef: result.polyRef,
        point: toVec3(result.point),
        isPointOverPoly: result.isPointOverPoly,
      };
    } finally {
      query.destroy();
    }
  };

  const addAgent = (crowd: CrowdHandle, position: Vec3, params: AgentParams = {}): AgentHandle => {
    const entry = crowds.get(crowd);
    const agent = entry.crowd.addAgent(toVec3Like(position), { ...params });
    return agents.add({ agent, crowdId: crowd.id, crowdGeneration: crowd.generation }) as AgentHandle;
  };

  const createAdapter = (crowdHandle?: CrowdHandle): NavAdapter => {
    const byEntity = new Map<number, { handle: AgentHandle; agent: CrowdAgentLike }>();
    let resolvedEntry: CrowdEntry | undefined;
    let resolved: Promise<CrowdEntry> | undefined;

    const resolveCrowd = (): Promise<CrowdEntry> => {
      if (crowdHandle) {
        resolvedEntry = crowds.get(crowdHandle);
        return Promise.resolve(resolvedEntry);
      }
      if (resolvedEntry) return Promise.resolve(resolvedEntry);
      if (!resolved) {
        resolved = (async (): Promise<CrowdEntry> => {
          if (!lastNavMesh) {
            throw new NavigationUnavailableError(
              CORE_SPECIFIER,
              "adapter requires a crowd handle or a built/deserialized navmesh",
            );
          }
          const handle = await makeCrowd(lastNavMesh);
          return crowds.get(handle);
        })()
          .then((entry) => {
            resolvedEntry = entry;
            return entry;
          })
          .catch((error: unknown) => {
            resolved = undefined;
            throw error;
          });
      }
      return resolved;
    };

    return {
      addAgent: async (entity, position, params = {}) => {
        const entry = await resolveCrowd();
        const agent = entry.crowd.addAgent(toVec3Like(position), { ...params });
        agent.requestMoveTarget(toVec3Like(position));
        const handle = agents.add({
          agent,
          crowdId: crowdHandle?.id ?? -1,
          crowdGeneration: crowdHandle?.generation ?? -1,
        }) as AgentHandle;
        byEntity.set(entity, { handle, agent });
        return handle;
      },
      removeAgent: (entity) => {
        const bound = byEntity.get(entity);
        if (!bound) return false;
        byEntity.delete(entity);
        return agents.remove(bound.handle);
      },
      getAgentHandle: (entity) => byEntity.get(entity)?.handle,
      getPosition: (entity) => {
        const bound = byEntity.get(entity);
        return bound ? toVec3(bound.agent.position()) : undefined;
      },
      update: (dt) => {
        // `update()` is synchronous on the SDK surface, so the crowd must
        // already be resolved. When a caller-supplied handle is present we can
        // resolve it synchronously; a lazily-created default crowd becomes
        // usable once `addAgent()` (an async call) has resolved it.
        if (!resolvedEntry && crowdHandle) {
          resolvedEntry = crowds.get(crowdHandle);
        }
        if (!resolvedEntry) {
          throw new NavigationUnavailableError(
            CORE_SPECIFIER,
            "adapter crowd is unresolved; await addAgent() first or supply a crowd handle",
          );
        }
        resolvedEntry.crowd.update(dt);
      },
      get size() {
        return byEntity.size;
      },
    };
  };

  const navigation: Navigation = {
    build,
    findPath,
    nearestPoint,
    crowd: (options) => {
      if (!lastNavMesh) {
        return Promise.reject(
          new NavigationUnavailableError(CORE_SPECIFIER, "crowd requires a built or deserialized navmesh"),
        );
      }
      return makeCrowd(lastNavMesh, options);
    },
    addAgent,
    update: (crowd, dt, timeSinceLastCalled, maxSubSteps) => {
      crowds.get(crowd).crowd.update(dt, timeSinceLastCalled, maxSubSteps);
    },
    removeAgent: (crowd, agent) => {
      const entry = agents.get(agent);
      if (entry.crowdId !== crowd.id || entry.crowdGeneration !== crowd.generation) {
        throw new NavigationUnavailableError(CORE_SPECIFIER, `agent ${agent.id} does not belong to crowd ${crowd.id}`);
      }
      crowds.get(crowd).crowd.removeAgent(entry.agent);
      agents.remove(agent);
    },
    serialize: async (nav) => {
      const core = await getCore();
      return Uint8Array.from(core.exportNavMesh(navMeshes.get(nav)));
    },
    deserialize: async (data) => {
      const core = await getCore();
      const result = core.importNavMesh(Uint8Array.from(data));
      if (!result || !result.navMesh) {
        throw new NavigationUnavailableError(CORE_SPECIFIER, "importNavMesh did not produce a navmesh");
      }
      lastNavMesh = result.navMesh;
      return navMeshes.add(result.navMesh) as NavMeshHandle;
    },
    createAdapter,
  };

  return Promise.resolve(navigation);
}
