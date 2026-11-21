// Synchronous native PhysX (WASM) oracle for the asynchronous WebGPU M23 path.
// The pxw scene-query entry points deliberately expose the default PhysX query
// filter data (eSTATIC|eDYNAMIC, no callbacks), exactly the mode differentiated
// by the randomized gate. Unsupported callback/filter modes are tested on the
// GPU API separately and never silently approximated here.

const ROW_BYTES = 160;

function bind(module, name, arity) {
  return module.cwrap(name, "number", Array(arity).fill("number"));
}

function finiteVec(values, label) {
  if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite)) {
    throw new TypeError(`${label} must contain three finite numbers`);
  }
}

export class NativeQueryOracle {
  constructor(module) {
    this.module = module;
    this.fn = {
      createWorld: bind(module, "pxwCreateWorld", 3),
      createBox: bind(module, "pxwCreateBox", 9),
      createSphere: bind(module, "pxwCreateSphere", 7),
      createCapsule: bind(module, "pxwCreateCapsule", 8),
      createPlane: bind(module, "pxwCreatePlane", 7),
      setTransform: bind(module, "pxwSetBodyTransform", 5),
      snapshotCount: bind(module, "pxwGetShapeSnapshotCount", 1),
      snapshotV2: bind(module, "pxwGetShapeSnapshotV2", 3),
      raycast: bind(module, "pxwRaycast", 5),
      raycastBatch: bind(module, "pxwRaycastBatch", 6),
      sweepSphere: bind(module, "pxwSweepSphere", 6),
      overlapSphere: bind(module, "pxwOverlapSphere", 4),
      destroyWorld: bind(module, "pxwDestroyWorld", 1),
      lastError: bind(module, "pxwGetLastError", 0),
    };
    this.hitPtr = module._malloc(36);
    this.aPtr = module._malloc(12);
    this.bPtr = module._malloc(12);
    this.qPtr = module._malloc(16);
    if (!this.hitPtr || !this.aPtr || !this.bPtr || !this.qPtr) throw new Error("native oracle allocation failed");
    this.worlds = new Set();
  }

  createWorld() {
    const handle = this.fn.createWorld(0, 0, 0);
    if (!handle) throw new Error(`pxwCreateWorld failed (${this.fn.lastError()})`);
    const world = new NativeWorld(this, handle);
    this.worlds.add(world);
    return world;
  }

  write3(ptr, value) {
    finiteVec(value, "native query vector");
    new Float32Array(this.module.HEAPU8.buffer, ptr, 3).set(value);
  }

  write4(ptr, value) {
    if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) {
      throw new TypeError("native quaternion must contain four finite numbers");
    }
    new Float32Array(this.module.HEAPU8.buffer, ptr, 4).set(value);
  }

  readHit() {
    const view = new DataView(this.module.HEAPU8.buffer, this.hitPtr, 36);
    return {
      hit: view.getInt32(0, true) !== 0,
      actorId: view.getUint32(4, true),
      position: [view.getFloat32(8, true), view.getFloat32(12, true), view.getFloat32(16, true)],
      normal: [view.getFloat32(20, true), view.getFloat32(24, true), view.getFloat32(28, true)],
      distance: view.getFloat32(32, true),
    };
  }

  close() {
    for (const world of [...this.worlds]) world.destroy();
    for (const ptr of [this.hitPtr, this.aPtr, this.bPtr, this.qPtr]) this.module._free(ptr);
    this.worlds.clear();
  }
}

export class NativeWorld {
  constructor(oracle, handle) {
    this.oracle = oracle;
    this.handle = handle;
    this.records = [];
    this.alive = true;
  }

  add(shape) {
    if (!this.alive) throw new Error("native world is destroyed");
    const f = this.oracle.fn;
    const p = shape.position ?? [0, 0, 0];
    const mode = shape.actorType === "dynamic" || shape.actorType === 2 ? 1 : 0;
    let body = 0;
    if (shape.type === "box") {
      body = f.createBox(this.handle, mode, ...p, ...shape.halfExtents, shape.density ?? 1);
    } else if (shape.type === "sphere") {
      body = f.createSphere(this.handle, mode, ...p, shape.radius, shape.density ?? 1);
    } else if (shape.type === "capsule") {
      body = f.createCapsule(this.handle, mode, ...p, shape.radius, shape.halfHeight, shape.density ?? 1);
    } else if (shape.type === "plane") {
      body = f.createPlane(this.handle, ...p, ...(shape.normal ?? [0, 1, 0]));
    } else {
      throw new RangeError(`native oracle cannot construct ${shape.type}`);
    }
    if (!body) throw new Error(`native ${shape.type} creation failed (${f.lastError()})`);
    const record = {
      body, type: shape.type, position: [...p], rotation: [...(shape.rotation ?? [0, 0, 0, 1])],
      radius: shape.radius, halfHeight: shape.halfHeight,
      halfExtents: shape.halfExtents ? [...shape.halfExtents] : undefined,
      actorType: mode === 0 ? 1 : 2,
    };
    this.records.push(record);
    if (shape.rotation && shape.type !== "plane") this.move(record, p, shape.rotation);
    return record;
  }

  move(record, position, rotation = record.rotation) {
    this.oracle.write3(this.oracle.aPtr, position);
    this.oracle.write4(this.oracle.qPtr, rotation);
    if (!this.oracle.fn.setTransform(this.handle, record.body, this.oracle.aPtr, this.oracle.qPtr, 0)) {
      throw new Error(`pxwSetBodyTransform failed (${this.oracle.fn.lastError()})`);
    }
    record.position = [...position];
    record.rotation = [...rotation];
  }

  snapshot() {
    const count = this.oracle.fn.snapshotCount(this.handle);
    if (count < 0) throw new Error(`pxwGetShapeSnapshotCount failed (${this.oracle.fn.lastError()})`);
    const bytes = Math.max(ROW_BYTES, count * ROW_BYTES);
    const ptr = this.oracle.module._malloc(bytes);
    if (!ptr) throw new Error("native snapshot allocation failed");
    try {
      const written = this.oracle.fn.snapshotV2(this.handle, ptr, count);
      if (written !== count) throw new Error(`pxwGetShapeSnapshotV2 wrote ${written}, expected ${count}`);
      // Own the bytes after _free; never expose a view into the WASM heap.
      return new Uint8Array(this.oracle.module.HEAPU8.buffer, ptr, count * ROW_BYTES).slice();
    } finally {
      this.oracle.module._free(ptr);
    }
  }

  raycast(origin, direction, maxDistance = 100) {
    this.oracle.write3(this.oracle.aPtr, origin);
    this.oracle.write3(this.oracle.bPtr, direction);
    const ok = this.oracle.fn.raycast(this.handle, this.oracle.aPtr, this.oracle.bPtr, maxDistance, this.oracle.hitPtr);
    if (!ok) throw new Error(`pxwRaycast failed (${this.oracle.fn.lastError()})`);
    return this.oracle.readHit();
  }

  sweepSphere(radius, origin, direction, maxDistance = 100) {
    this.oracle.write3(this.oracle.aPtr, origin);
    this.oracle.write3(this.oracle.bPtr, direction);
    const ok = this.oracle.fn.sweepSphere(this.handle, radius, this.oracle.aPtr, this.oracle.bPtr, maxDistance, this.oracle.hitPtr);
    if (!ok) throw new Error(`pxwSweepSphere failed (${this.oracle.fn.lastError()})`);
    return this.oracle.readHit();
  }

  overlapSphere(radius, center) {
    this.oracle.write3(this.oracle.aPtr, center);
    const ok = this.oracle.fn.overlapSphere(this.handle, radius, this.oracle.aPtr, this.oracle.hitPtr);
    if (!ok) throw new Error(`pxwOverlapSphere failed (${this.oracle.fn.lastError()})`);
    return this.oracle.readHit();
  }

  destroy() {
    if (!this.alive) return;
    if (!this.oracle.fn.destroyWorld(this.handle)) throw new Error("pxwDestroyWorld failed");
    this.alive = false;
    this.oracle.worlds.delete(this);
  }
}

export function boundingRadius(record) {
  if (record.type === "sphere") return record.radius;
  if (record.type === "capsule") return record.radius + record.halfHeight;
  if (record.type === "box") return Math.hypot(...record.halfExtents);
  return 0;
}
