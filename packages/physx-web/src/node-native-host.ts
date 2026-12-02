/** Node-only packaged PhysX host. This file is dynamically imported only in
 * Node, so `node:` modules and `.node` addons never enter a browser runtime. */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { BackendCapabilitiesLike, BodyDesc, BodyHandle, BodyState, NativeAuthoringHost, QueryHit, Vec3 } from "./types.js";

interface NativeAddon {
  getCapabilities(): BackendCapabilitiesLike;
  createWorld(gravity: Vec3): number;
  destroyWorld(world: number): boolean;
  step(world: number, dt: number): boolean;
  addBox(world: number, desc: BodyDesc): BodyHandle;
  addSphere(world: number, desc: BodyDesc): BodyHandle;
  addCapsule(world: number, desc: BodyDesc): BodyHandle;
  addGroundPlane(world: number, desc?: Partial<BodyDesc>): BodyHandle;
  removeBody(world: number, body: BodyHandle): boolean;
  setVelocity(world: number, body: BodyHandle, velocity: Vec3): boolean;
  getBodies(world: number): BodyState[];
  raycast(world: number, from: Vec3, to: Vec3): QueryHit | null | false;
  serialize(world: number): ArrayBuffer;
  restore(world: number, snapshot: ArrayBuffer): boolean;
}

const require = createRequire(import.meta.url);
let checkpointSerial = 1;

function makeHost(addon: NativeAddon, kind: "native-cpu" | "native-cuda"): NativeAuthoringHost {
  const checkpoints = new Map<number, ArrayBuffer>();
  return {
    kind,
    getCapabilities: () => addon.getCapabilities(),
    createWorld: ({ gravity }) => addon.createWorld(gravity),
    step: (world, dt) => { if (!addon.step(world, dt)) throw new Error("native PhysX step failed"); },
    destroyWorld: (world) => { if (!addon.destroyWorld(world)) throw new Error("native PhysX world destruction failed"); },
    addBox: (world, desc) => addon.addBox(world, desc),
    addSphere: (world, desc) => addon.addSphere(world, desc),
    addCapsule: (world, desc) => addon.addCapsule(world, desc),
    addGroundPlane: (world, desc) => addon.addGroundPlane(world, desc),
    removeBody: (world, body) => { if (!addon.removeBody(world, body)) throw new Error("native PhysX body removal failed"); },
    setVelocity: (world, body, velocity) => { if (!addon.setVelocity(world, body, velocity)) throw new Error("native PhysX velocity update failed"); },
    getBodies: (world) => addon.getBodies(world),
    raycast: (world, from, to) => {
      const hit = addon.raycast(world, from, to);
      return hit === false ? null : hit;
    },
    createCheckpoint: (world) => {
      const id = checkpointSerial++;
      checkpoints.set(id, addon.serialize(world));
      return { id, generation: 1 };
    },
    restoreCheckpoint: (world, handle) => {
      const bytes = checkpoints.get(handle.id);
      if (!bytes || handle.generation !== 1 || !addon.restore(world, bytes)) {
        throw new Error("native PhysX checkpoint is invalid or incompatible with this world");
      }
    },
    serialize: (world) => new Uint8Array(addon.serialize(world)),
  };
}

/** CUDA is tried first; the addon reports available only after its real native
 * backend has passed initialization. CPU PhysX remains the supported fallback. */
export async function loadPackagedNativeHost(): Promise<NativeAuthoringHost | null> {
  const directory = new URL("./native/", import.meta.url);
  for (const [file, kind] of [
    ["physx_native_cuda.node", "native-cuda"],
    ["physx_native_cpu.node", "native-cpu"],
  ] as const) {
    try {
      const path = fileURLToPath(new URL(file, directory));
      const addon = require(path) as NativeAddon;
      const capabilities = addon.getCapabilities();
      if (capabilities.available === true && capabilities.backend === kind) return makeHost(addon, kind);
    } catch {
      // Missing library, incompatible Node ABI, or an unavailable GPU is a
      // concrete failure of this candidate; try the next packaged variant.
    }
  }
  return null;
}
