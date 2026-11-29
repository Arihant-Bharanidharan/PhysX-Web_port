/** Native CUDA session. The backend is reachable ONLY through an injected
 *  `NativePhysicsHost`; there is no process launch, no driver binding and no
 *  automatic download in this ESM package. Authoring and serialization APIs
 *  are deliberately refused so no caller can mistake this thin adapter for a
 *  complete CPU/GPU physics implementation. */

import { BackendUnavailableError, CapabilityError } from "./errors.js";
import type {
  BackendReport,
  BodyDesc,
  BodyHandle,
  BodyState,
  CheckpointHandle,
  NativePhysicsHost,
  PhysicsOptions,
  PhysicsSession,
  QueryHit,
  Vec3,
} from "./types.js";

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Create a native session from a caller-supplied real native host. */
export async function createNativeSession(
  detail: BackendReport,
  options: PhysicsOptions,
): Promise<PhysicsSession> {
  const host = options.nativeHost;
  if (!host || host.kind !== "native-cuda") {
    throw new BackendUnavailableError(
      "native",
      "a nativeHost with kind 'native-cuda' must be injected by the caller",
    );
  }
  let capabilities = detail.capabilities;
  try {
    const probed = await host.getCapabilities();
    capabilities = probed ?? capabilities;
  } catch (error) {
    throw new BackendUnavailableError("native", `nativeHost.getCapabilities() failed: ${describe(error)}`);
  }
  const gravity: Vec3 = options.gravity ?? [0, -9.81, 0];
  let world: number;
  try {
    world = await host.createWorld({ gravity });
  } catch (error) {
    throw new BackendUnavailableError("native", `nativeHost.createWorld() failed: ${describe(error)}`);
  }
  if (!Number.isFinite(world)) {
    throw new BackendUnavailableError("native", "nativeHost.createWorld() did not return a finite world handle");
  }
  return new NativeSession(host, world, { ...detail, available: true, capabilities });
}

export class NativeSession implements PhysicsSession {
  readonly backend = "native-cuda" as const;
  readonly backendDetail: BackendReport;
  readonly generation = 1;

  private readonly host: NativePhysicsHost;
  private readonly world: number;
  private disposed = false;

  constructor(host: NativePhysicsHost, world: number, detail: BackendReport) {
    this.host = host;
    this.world = world;
    this.backendDetail = detail;
  }

  private assertAlive(): void {
    if (this.disposed) throw new CapabilityError("native.session", "session has been disposed");
  }

  async step(dt = 1 / 60): Promise<void> {
    this.assertAlive();
    await this.host.step(this.world, dt);
  }

  async addBox(_desc: BodyDesc): Promise<BodyHandle> {
    throw new CapabilityError(
      "native.addBox",
      "the injected native host protocol exposes stepping/queries only; author bodies in the host",
    );
  }

  async addSphere(_desc: BodyDesc): Promise<BodyHandle> {
    throw new CapabilityError(
      "native.addSphere",
      "the injected native host protocol exposes stepping/queries only; author bodies in the host",
    );
  }

  async addCapsule(_desc: BodyDesc): Promise<BodyHandle> {
    throw new CapabilityError(
      "native.addCapsule",
      "the injected native host protocol exposes stepping/queries only; author bodies in the host",
    );
  }

  async addGroundPlane(_desc?: Partial<BodyDesc>): Promise<BodyHandle> {
    throw new CapabilityError(
      "native.addGroundPlane",
      "the injected native host protocol exposes stepping/queries only; author bodies in the host",
    );
  }

  async removeBody(_handle: BodyHandle): Promise<void> {
    throw new CapabilityError("native.removeBody", "native bodies are owned by the injected host");
  }

  async setVelocity(_handle: BodyHandle, _velocity: Vec3): Promise<void> {
    throw new CapabilityError("native.setVelocity", "native bodies are owned by the injected host");
  }

  async getBodies(): Promise<BodyState[]> {
    this.assertAlive();
    if (typeof this.host.getBodies !== "function") {
      throw new CapabilityError("native.getBodies", "injected nativeHost does not implement getBodies");
    }
    return this.host.getBodies(this.world);
  }

  async raycast(from: Vec3, to: Vec3): Promise<QueryHit | null> {
    this.assertAlive();
    if (typeof this.host.raycast !== "function") {
      throw new CapabilityError("native.raycast", "injected nativeHost does not implement raycast");
    }
    return this.host.raycast(this.world, from, to);
  }

  async createCheckpoint(): Promise<CheckpointHandle> {
    throw new CapabilityError("native.checkpoint", "native checkpoints are owned by the injected host");
  }

  async restoreCheckpoint(_checkpoint: CheckpointHandle): Promise<void> {
    throw new CapabilityError("native.restoreCheckpoint", "native checkpoints are owned by the injected host");
  }

  async serialize(): Promise<Uint8Array> {
    throw new CapabilityError("native.serialize", "native serialization is owned by the injected host");
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.host.destroyWorld(this.world);
  }
}
