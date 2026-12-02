/** OPERATION APEX (M31.A) — declarative, fully typed scene configuration.
 *
 * This is a THIN declarative front-end, not a competing scene/entity manager.
 * `buildScene` creates exactly one authoritative `PhysicsSession` through the
 * existing `createPhysics` production path and adds entities through that same
 * session's real shape methods. It keeps no registry of its own: the returned
 * handle map is only a convenience view over handles the session owns, and
 * `dispose()` delegates straight to `session.dispose()`. No physics, rendering
 * or asset logic is reimplemented here.
 */

import { createPhysics } from "./session.js";
import type { EntityMetadata } from "./editor.js";
import type {
  BackendSelection, BodyDesc, BodyHandle, PhysicsOptions, PhysicsSession, Quat, Vec3,
} from "./types.js";

/** Shape descriptors map 1:1 onto real `PhysicsSession` add methods. */
export interface BoxShape {
  readonly kind: "box";
  readonly halfExtents: Vec3;
}
export interface SphereShape {
  readonly kind: "sphere";
  readonly radius: number;
}
export interface CapsuleShape {
  readonly kind: "capsule";
  readonly radius: number;
  readonly halfHeight: number;
}
export interface GroundShape {
  readonly kind: "ground";
}
export type SceneShape = BoxShape | SphereShape | CapsuleShape | GroundShape;

/** One declarative entity. Optional `metadata` is advisory editor-contract
 *  data: it stays in the caller's config and is never treated as authoritative
 *  physics state. Entity composition uses the existing `entities.compose` /
 *  `editor.composeEntity` routes instead. */
export interface SceneEntity {
  /** Stable caller-facing name used as the key in `BuiltScene.handles`. */
  readonly id?: string;
  readonly shape: SceneShape;
  readonly position?: Vec3;
  readonly rotation?: Quat;
  readonly mode?: BodyDesc["mode"];
  readonly mass?: number;
  /** Applied after creation through the real `setVelocity` session method. */
  readonly velocity?: Vec3;
  readonly metadata?: EntityMetadata;
}

/** A complete scene expressed as data. No imperative calls until `buildScene`. */
export interface DeclarativeScene {
  readonly backend?: BackendSelection;
  readonly gravity?: Vec3;
  /** Optional already-registered WebGPU device (M27 shared-ownership rules). */
  readonly device?: object;
  readonly nativeHost?: PhysicsOptions["nativeHost"];
  readonly wasmFactory?: PhysicsOptions["wasmFactory"];
  readonly wasmVariant?: PhysicsOptions["wasmVariant"];
  readonly wasmWorkerCount?: PhysicsOptions["wasmWorkerCount"];
  readonly wasmBinary?: PhysicsOptions["wasmBinary"];
  readonly entities: readonly SceneEntity[];
}

/** The one authoritative session plus a read-only convenience view of the
 *  handles it created. This is not a second scene graph. */
export interface BuiltScene {
  readonly session: PhysicsSession;
  readonly handles: Readonly<Record<string, BodyHandle>>;
  readonly byIndex: readonly BodyHandle[];
  dispose(): Promise<void>;
}

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const isPositiveVec3 = (v: unknown): v is Vec3 =>
  isVec3(v) && v.every((n) => n > 0);
const isQuat = (v: unknown): v is Quat =>
  Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Validate a declarative scene WITHOUT creating a session or loading a module.
 *  Returns a list of human-readable problems (empty means valid). */
export function validateScene(scene: DeclarativeScene): readonly string[] {
  const problems: string[] = [];
  if (!scene || typeof scene !== "object") return ["scene must be an object"];
  if (scene.gravity !== undefined && !isVec3(scene.gravity)) problems.push("gravity must be a finite [x,y,z] tuple");
  if (!Array.isArray(scene.entities)) return [...problems, "entities must be an array"];
  const ids = new Set<string>();
  scene.entities.forEach((entity, i) => {
    const where = `entities[${i}]`;
    if (!entity || typeof entity !== "object") { problems.push(`${where} must be an object`); return; }
    if (entity.id !== undefined) {
      if (typeof entity.id !== "string" || entity.id.length === 0) problems.push(`${where}.id must be a non-empty string`);
      else if (ids.has(entity.id)) problems.push(`${where}.id duplicates "${entity.id}"`);
      else ids.add(entity.id);
    }
    const shape = entity.shape;
    if (!shape || typeof shape !== "object") { problems.push(`${where}.shape is required`); return; }
    switch (shape.kind) {
      case "box":
        if (!isPositiveVec3(shape.halfExtents))
          problems.push(`${where}.halfExtents must be a positive finite [x,y,z] tuple`);
        break;
      case "sphere":
        if (!isFiniteNumber(shape.radius) || shape.radius <= 0) problems.push(`${where}.radius must be > 0`);
        break;
      case "capsule":
        if (!isFiniteNumber(shape.radius) || shape.radius <= 0) problems.push(`${where}.radius must be > 0`);
        if (!isFiniteNumber(shape.halfHeight) || shape.halfHeight < 0) problems.push(`${where}.halfHeight must be >= 0`);
        break;
      case "ground":
        break;
      default:
        problems.push(`${where}.shape.kind is not a supported shape`);
    }
    if (entity.position !== undefined && !isVec3(entity.position)) problems.push(`${where}.position must be a finite [x,y,z] tuple`);
    if (entity.rotation !== undefined && !isQuat(entity.rotation)) problems.push(`${where}.rotation must be a finite [x,y,z,w] tuple`);
    if (entity.mass !== undefined && (!isFiniteNumber(entity.mass) || entity.mass <= 0)) problems.push(`${where}.mass must be > 0`);
    if (entity.velocity !== undefined && !isVec3(entity.velocity)) problems.push(`${where}.velocity must be a finite [x,y,z] tuple`);
  });
  return Object.freeze(problems);
}

function toBodyDesc(entity: SceneEntity): BodyDesc {
  const desc: BodyDesc = {};
  if (entity.position !== undefined) desc.position = entity.position;
  if (entity.rotation !== undefined) desc.rotation = entity.rotation;
  if (entity.mode !== undefined) desc.mode = entity.mode;
  if (entity.mass !== undefined) desc.mass = entity.mass;
  switch (entity.shape.kind) {
    case "box": desc.halfExtents = entity.shape.halfExtents; break;
    case "sphere": desc.radius = entity.shape.radius; break;
    case "capsule":
      desc.radius = entity.shape.radius;
      desc.halfHeight = entity.shape.halfHeight;
      break;
    case "ground": break;
  }
  return desc;
}

/** Build a scene through the ONE authoritative session path. Rejects an invalid
 *  config before any session is created. */
export async function buildScene(scene: DeclarativeScene): Promise<BuiltScene> {
  const problems = validateScene(scene);
  if (problems.length > 0) throw new TypeError(`invalid declarative scene:\n - ${problems.join("\n - ")}`);

  const options: PhysicsOptions = {};
  if (scene.backend !== undefined) options.backend = scene.backend;
  if (scene.gravity !== undefined) options.gravity = scene.gravity;
  if (scene.device !== undefined) options.device = scene.device;
  if (scene.nativeHost !== undefined) options.nativeHost = scene.nativeHost;
  if (scene.wasmFactory !== undefined) options.wasmFactory = scene.wasmFactory;
  if (scene.wasmVariant !== undefined) options.wasmVariant = scene.wasmVariant;
  if (scene.wasmWorkerCount !== undefined) options.wasmWorkerCount = scene.wasmWorkerCount;
  if (scene.wasmBinary !== undefined) options.wasmBinary = scene.wasmBinary;

  const session = await createPhysics(options);
  const handles: Record<string, BodyHandle> = {};
  const byIndex: BodyHandle[] = [];

  try {
    for (const entity of scene.entities) {
      const desc = toBodyDesc(entity);
      let handle: BodyHandle;
      switch (entity.shape.kind) {
        case "box": handle = await session.addBox(desc); break;
        case "sphere": handle = await session.addSphere(desc); break;
        case "capsule": handle = await session.addCapsule(desc); break;
        case "ground": handle = await session.addGroundPlane(desc); break;
      }
      byIndex.push(handle);
      if (entity.id !== undefined) handles[entity.id] = handle;
      if (entity.velocity !== undefined) await session.setVelocity(handle, entity.velocity);
    }
  } catch (error) {
    await session.dispose();
    throw error;
  }

  return Object.freeze({
    session,
    handles: Object.freeze(handles),
    byIndex: Object.freeze(byIndex),
    dispose: () => session.dispose(),
  });
}

/** Alias emphasising that this is a config-driven build of the standard world. */
export const createSceneFromConfig = buildScene;
