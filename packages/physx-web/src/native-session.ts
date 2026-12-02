/** Native PhysX session. A caller-injected `NativePhysicsHost` takes
 *  precedence; supported Node installs may load a packaged Node-API host.
 *
 *  M31.A (OPERATION APEX): the host protocol is extended *locally* with
 *  OPTIONAL authoring/serialization methods so the already-public
 *  `PhysicsSession` routes can delegate to a real native host when that host
 *  implements them. The `NativeAuthoringHost` protocol is formalised in the
 *  orchestrator-owned `types.ts`; the minimal `NativePhysicsHost` remains
 *  structurally assignable. Every method is optional: a host that does not
 *  implement one fails closed with `CapabilityError`. There is still no
 *  JavaScript physics fallback and no arbitrary native pointer in this module.
 */

import { BackendUnavailableError, CapabilityError } from "./errors.js";
import type {
  BackendReport,
  BodyDesc,
  BodyHandle,
  BodyState,
  CheckpointHandle,
  GpuTelemetrySnapshot,
  NativeAuthoringHost,
  NativePhysicsHost,
  PhysicsOptions,
  PhysicsSession,
  QueryHit,
  Vec3,
} from "./types.js";

/** Re-exported so existing imports from `native-session` keep working. */
export type { NativeAuthoringHost } from "./types.js";

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Names of the optional host methods, used for honest capability reporting. */
export const NATIVE_AUTHORING_METHODS: readonly string[] = Object.freeze([
  "addBox", "addSphere", "addCapsule", "addGroundPlane", "removeBody",
  "setVelocity", "createCheckpoint", "restoreCheckpoint", "serialize",
]);

function requireBodyHandle(value: BodyHandle, capability: string): BodyHandle {
  if (!value || !Number.isFinite(value.id) || !Number.isFinite(value.generation)) {
    throw new CapabilityError(capability, "host returned an invalid body handle");
  }
  return value;
}

function requireCheckpoint(value: CheckpointHandle, capability: string): CheckpointHandle {
  if (!value || !Number.isFinite(value.id) || !Number.isFinite(value.generation)) {
    throw new CapabilityError(capability, "host returned an invalid checkpoint handle");
  }
  return value;
}

/** Create a native session from a caller-supplied real native host. */
export async function createNativeSession(
  detail: BackendReport,
  options: PhysicsOptions,
): Promise<PhysicsSession> {
  const host: NativeAuthoringHost | undefined = options.nativeHost;
  if (!host || (host.kind !== "native-cuda" && host.kind !== "native-cpu")) {
    throw new BackendUnavailableError(
      "native",
      "no packaged or caller-provided native PhysX host is available",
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
  return new NativeSession(host, world, { ...detail, kind: host.kind, available: true, capabilities });
}

export class NativeSession implements PhysicsSession {
  readonly backend: "native-cpu" | "native-cuda";
  readonly backendDetail: BackendReport;
  readonly generation = 1;

  getGpuTelemetry(): GpuTelemetrySnapshot {
    return { backend: this.backend, operation: null, gpuTimingSupported: false,
      gpuExecutionMs: null, gpuCompletionLatencyMs: null, gpuOwnedBufferBytes: null,
      gpuBufferCount: null, gpuUploadBytes: null, gpuReadbackBytes: null,
      reason: "the configured native host does not expose verified CUDA telemetry" };
  }

  private readonly host: NativeAuthoringHost;
  private readonly world: number;
  private disposed = false;

  constructor(host: NativePhysicsHost, world: number, detail: BackendReport) {
    // A minimal NativePhysicsHost is structurally assignable: the extension
    // members are all optional and checked individually before use.
    this.host = host;
    this.backend = host.kind;
    this.world = world;
    this.backendDetail = detail;
  }

  private assertAlive(): void {
    if (this.disposed) throw new CapabilityError("native.session", "session has been disposed");
  }

  /** Which optional host operations are actually backed by this host.
   *  Exposure of this list is NOT functional verification of a physics gate. */
  supportedAuthoringMethods(): readonly string[] {
    return NATIVE_AUTHORING_METHODS.filter((name) => typeof this.host[name as keyof NativeAuthoringHost] === "function");
  }

  async step(dt = 1 / 60): Promise<void> {
    this.assertAlive();
    await this.host.step(this.world, dt);
  }

  async addBox(desc: BodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    if (typeof this.host.addBox !== "function") {
      throw new CapabilityError("native.addBox", "injected nativeHost does not implement addBox");
    }
    return requireBodyHandle(await this.host.addBox(this.world, desc), "native.addBox");
  }

  async addSphere(desc: BodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    if (typeof this.host.addSphere !== "function") {
      throw new CapabilityError("native.addSphere", "injected nativeHost does not implement addSphere");
    }
    return requireBodyHandle(await this.host.addSphere(this.world, desc), "native.addSphere");
  }

  async addCapsule(desc: BodyDesc): Promise<BodyHandle> {
    this.assertAlive();
    if (typeof this.host.addCapsule !== "function") {
      throw new CapabilityError("native.addCapsule", "injected nativeHost does not implement addCapsule");
    }
    return requireBodyHandle(await this.host.addCapsule(this.world, desc), "native.addCapsule");
  }

  async addGroundPlane(desc?: Partial<BodyDesc>): Promise<BodyHandle> {
    this.assertAlive();
    if (typeof this.host.addGroundPlane !== "function") {
      throw new CapabilityError(
        "native.addGroundPlane",
        "injected nativeHost does not implement addGroundPlane",
      );
    }
    return requireBodyHandle(await this.host.addGroundPlane(this.world, desc), "native.addGroundPlane");
  }

  async removeBody(handle: BodyHandle): Promise<void> {
    this.assertAlive();
    if (typeof this.host.removeBody !== "function") {
      throw new CapabilityError("native.removeBody", "injected nativeHost does not implement removeBody");
    }
    await this.host.removeBody(this.world, handle);
  }

  async setVelocity(handle: BodyHandle, velocity: Vec3): Promise<void> {
    this.assertAlive();
    if (typeof this.host.setVelocity !== "function") {
      throw new CapabilityError("native.setVelocity", "injected nativeHost does not implement setVelocity");
    }
    await this.host.setVelocity(this.world, handle, velocity);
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
    this.assertAlive();
    if (typeof this.host.createCheckpoint !== "function") {
      throw new CapabilityError("native.checkpoint", "injected nativeHost does not implement createCheckpoint");
    }
    return requireCheckpoint(await this.host.createCheckpoint(this.world), "native.checkpoint");
  }

  async restoreCheckpoint(checkpoint: CheckpointHandle): Promise<void> {
    this.assertAlive();
    if (typeof this.host.restoreCheckpoint !== "function") {
      throw new CapabilityError(
        "native.restoreCheckpoint",
        "injected nativeHost does not implement restoreCheckpoint",
      );
    }
    await this.host.restoreCheckpoint(this.world, checkpoint);
  }

  async serialize(): Promise<Uint8Array> {
    this.assertAlive();
    if (typeof this.host.serialize !== "function") {
      throw new CapabilityError("native.serialize", "injected nativeHost does not implement serialize");
    }
    return await this.host.serialize(this.world);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.host.destroyWorld(this.world);
  }
}
