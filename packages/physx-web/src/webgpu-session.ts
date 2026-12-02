/** SIMPLE session backed by the real M20–M27 WebGPU scene.
 *
 * Every operation delegates to the vendored production backend. There is no
 * CPU mirror used for simulation and no JavaScript physics fallback. The only
 * CPU data here are curated verification snapshots (`getState()`) and the
 * public handle bookkeeping.
 */

import { CapabilityError } from "./errors.js";
import { CheckpointTable, HandleTable } from "./handles.js";
import { loadModule, VENDOR } from "./loader.js";
import type { RenderInteropModule, WebGPUCheckpointLike, WebGPUSceneLike } from "./loader.js";
import type {
  BackendReport,
  BodyDesc,
  BodyHandle,
  BodyState,
  CheckpointHandle,
  GpuTelemetrySnapshot,
  PhysicsOptions,
  PhysicsSession,
  QueryHit,
  Vec3,
} from "./types.js";

interface WebGPUBody {
  readonly id: number;
  readonly generation: number;
  readonly shape: "sphere" | "plane";
  readonly radius: number;
  readonly position: Vec3;
  readonly rotation: readonly [number, number, number, number];
}

const asVec3 = (values: readonly number[]): Vec3 =>
  [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0] as Vec3;

const asQuat = (values: readonly number[]): readonly [number, number, number, number] =>
  [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 1] as readonly [number, number, number, number];

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Create a WebGPU session on an M27-registered device. Raw/unregistered
 *  devices are rejected by initializeWebGPUDevice() — no silent switching. */
export async function createWebGPUSession(
  detail: BackendReport,
  options: PhysicsOptions,
): Promise<PhysicsSession> {
  const m27 = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
  const device = options.device != null
    ? await m27.initializeWebGPUDevice({ device: options.device })
    : await m27.initializeWebGPUDevice({ powerPreference: "high-performance" });

  const sceneOptions: Record<string, unknown> = {};
  if (options.gravity) sceneOptions.gravity = [...options.gravity];
  const scene = await m27.createPhysicsScene({ device, ...sceneOptions });
  return new WebGPUSession(scene, detail);
}

export class WebGPUSession implements PhysicsSession {
  readonly backend = "webgpu" as const;
  readonly backendDetail: BackendReport;
  private readonly scene: WebGPUSceneLike;
  private readonly handles = new HandleTable<WebGPUBody>();
  private readonly removing = new Set<number>();
  private readonly checkpoints = new CheckpointTable();
  private lastGpuTelemetry: GpuTelemetrySnapshot = {
    backend: "webgpu", operation: null, gpuTimingSupported: false,
    gpuExecutionMs: null, gpuCompletionLatencyMs: null,
    gpuOwnedBufferBytes: null, gpuBufferCount: null, gpuUploadBytes: null,
    gpuReadbackBytes: null, reason: "no supported WebGPU scene-query operation has completed",
  };

  constructor(scene: WebGPUSceneLike, detail: BackendReport) {
    this.scene = scene;
    this.backendDetail = detail;
  }

  get generation(): number {
    return this.scene.sceneGeneration;
  }

  getGpuTelemetry(): GpuTelemetrySnapshot {
    return { ...this.lastGpuTelemetry };
  }

  async step(dt?: number): Promise<void> {
    if (dt !== undefined && Math.fround(dt) !== Math.fround(this.scene.timestep)) {
      throw new CapabilityError(
        "physics.step.fixed-timestep",
        `WebGPU scene timestep is fixed at ${this.scene.timestep}; received ${dt}`,
      );
    }
    await this.scene.simulate();
  }

  async addBox(_desc: BodyDesc): Promise<BodyHandle> {
    throw new CapabilityError(
      "physics.addBox",
      "WebGPU createBody accepts sphere and plane shapes only (verified production descriptor); use addSphere or addGroundPlane.",
    );
  }

  async addSphere(desc: BodyDesc): Promise<BodyHandle> {
    const mass = desc.mode === "static" ? 0 : (desc.mass ?? 1);
    const shape = { type: "sphere", radius: desc.radius ?? 1 };
    const created = await this.scene.createBody({
      position: [...(desc.position ?? [0, 0, 0])],
      rotation: [...(desc.rotation ?? [0, 0, 0, 1])],
      mass,
      kinematic: desc.mode === "kinematic",
      static: desc.mode === "static",
      shape,
    });
    const body: WebGPUBody = {
      id: created.id,
      generation: created.generation,
      shape: "sphere",
      radius: desc.radius ?? 1,
      position: asVec3(desc.position ?? [0, 0, 0]),
      rotation: asQuat(desc.rotation ?? [0, 0, 0, 1]),
    };
    return this.handles.create(body, "sphere");
  }

  async addCapsule(_desc: BodyDesc): Promise<BodyHandle> {
    throw new CapabilityError(
      "physics.addCapsule",
      "WebGPU createBody accepts sphere and plane shapes only (verified production descriptor).",
    );
  }

  async addGroundPlane(desc: Partial<BodyDesc> = {}): Promise<BodyHandle> {
    const created = await this.scene.createBody({
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      mass: 0,
      static: true,
      shape: {
        type: "plane",
        normal: [0, 1, 0],
        offset: [...(desc.position ?? [0, 0, 0])],
      },
    });
    const body: WebGPUBody = {
      id: created.id,
      generation: created.generation,
      shape: "plane",
      radius: 0,
      position: asVec3(desc.position ?? [0, 0, 0]),
      rotation: [0, 0, 0, 1],
    };
    return this.handles.create(body, "plane");
  }

  async removeBody(handle: BodyHandle): Promise<void> {
    const body = this.handles.get(handle);
    if (this.removing.has(handle.id)) throw new CapabilityError("webgpu.removeBody", "body removal already in progress");
    this.removing.add(handle.id);
    try {
      await this.scene.destroyBody({ id: body.id, generation: body.generation });
      this.handles.remove(handle);
    } finally {
      this.removing.delete(handle.id);
    }
  }

  async setVelocity(_handle: BodyHandle, _velocity: Vec3): Promise<void> {
    throw new CapabilityError(
      "physics.setVelocity",
      "The verified WebGPU scene exposes no velocity-write method; velocities are initialised at createBody time only.",
    );
  }

  async getBodies(): Promise<BodyState[]> {
    const [state, identities] = await Promise.all([
      this.scene.getState(),
      Promise.resolve(this.scene.getBodyIdentities()),
    ]);
    const byNativeId = new Map(this.handles.snapshot().map((entry) => [entry.value.id, entry]));
    return state.bodies.map((body, index) => {
      const identity = identities[index];
      const stored = byNativeId.get(identity?.id ?? -1);
      return {
        id: stored?.id ?? -1,
        generation: stored?.generation ?? 0,
        kind: stored?.kind ?? "body",
        position: asVec3([body.posX, body.posY, body.posZ]),
        rotation: asQuat([body.rotX, body.rotY, body.rotZ, body.rotW]),
        linearVelocity: asVec3([body.linVelX, body.linVelY, body.linVelZ]),
        angularVelocity: asVec3([body.angVelX, body.angVelY, body.angVelZ]),
      };
    });
  }

  async raycast(from: Vec3, to: Vec3): Promise<QueryHit | null> {
    const delta = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const lengthSq = delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2];
    if (!(lengthSq > 1e-12)) return null;
    const distance = Math.sqrt(lengthSq);
    const direction = asVec3([delta[0] / distance, delta[1] / distance, delta[2] / distance]);

    // Map real M23 query-shape actor ids back to SDK body ids. Only sphere
    // bodies are attached: the WebGPU narrowphase does not support plane query
    // geometry (M23_GEOM.PLANE), which is an advertised limitation.
    const actorToBody = new Map<number, number>();
    const attached: Array<{ id: number }> = [];
    for (const body of this.handles.values()) {
      if (body.shape !== "sphere") continue;
      const query = this.scene.attachQueryShape({
        body: { id: body.id },
        type: "sphere",
        radius: body.radius,
      });
      actorToBody.set(query.id, body.id);
      attached.push(query);
    }

    try {
      const result = await this.scene.raycast({
        origin: [...from],
        direction: [...direction],
        maxDistance: distance,
      });
      const measured = result.telemetry;
      this.lastGpuTelemetry = measured ? {
        backend: "webgpu",
        operation: measured.operation,
        gpuTimingSupported: measured.gpuTimingSupported,
        gpuExecutionMs: measured.gpuExecutionMs,
        gpuCompletionLatencyMs: measured.gpuCompletionLatencyMs,
        gpuOwnedBufferBytes: measured.gpuOwnedBufferBytes,
        gpuBufferCount: measured.gpuBufferCount,
        gpuUploadBytes: measured.gpuUploadBytes,
        gpuReadbackBytes: measured.gpuReadbackBytes,
        reason: measured.gpuTimingReason,
      } : {
        backend: "webgpu", operation: "webgpu.scene-query", gpuTimingSupported: false,
        gpuExecutionMs: null, gpuCompletionLatencyMs: null,
        gpuOwnedBufferBytes: null, gpuBufferCount: null, gpuUploadBytes: null,
        gpuReadbackBytes: null, reason: "the active WebGPU query route did not provide GPU telemetry",
      };
      const hit = result.hits[0];
      if (!hit) return null;
      return {
        hit: true,
        body: actorToBody.get(hit.actorId) ?? 0,
        position: asVec3(hit.position),
        normal: asVec3(hit.normal),
        distance: hit.distance,
      };
    } catch (error) {
      throw new CapabilityError("physics.raycast", describe(error));
    } finally {
      for (const query of attached) this.scene.removeQueryShape(query);
    }
  }

  async createCheckpoint(): Promise<CheckpointHandle> {
    const checkpoint = await this.scene.createCheckpoint();
    return this.checkpoints.create(checkpoint);
  }

  async restoreCheckpoint(checkpoint: CheckpointHandle): Promise<void> {
    const raw = this.checkpoints.get(checkpoint) as WebGPUCheckpointLike;
    await this.scene.restoreCheckpoint(raw);
  }

  async serialize(): Promise<Uint8Array> {
    const checkpoint = await this.scene.createCheckpoint();
    const bytes = checkpoint.bytes.slice();
    this.scene.releaseCheckpoint(checkpoint);
    return bytes;
  }

  async dispose(): Promise<void> {
    this.checkpoints.clear();
    this.handles.clear();
    await this.scene.destroy();
  }
}
