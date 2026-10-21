export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];
export type BodyMode = "static" | "dynamic" | "kinematic";
export type QueryHit = { hit: boolean; body: number; position: Vec3; normal: Vec3; distance: number };

type WasmModule = {
  cwrap(name: string, returnType: string | null, argumentTypes: string[]): (...args: number[]) => number;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
  HEAPF32: Float32Array;
};

export type PhysXWebFactory = () => Promise<WasmModule>;

export class PhysXWeb {
  private constructor(private readonly wasm: WasmModule) {}

  static async create(factory: PhysXWebFactory): Promise<PhysXWeb> {
    return new PhysXWeb(await factory());
  }

  createWorld(options: { gravity?: Vec3 } = {}): World {
    const gravity = options.gravity ?? [0, -9.81, 0] as const;
    const create = this.wasm.cwrap("pxwCreateWorld", "number", ["number", "number", "number"]);
    const handle = create(...gravity);
    if (!handle) throw new Error(`pxwCreateWorld failed (${this.lastError()})`);
    return new World(this, handle);
  }

  lastError(): number { return this.wasm.cwrap("pxwGetLastError", "number", [])(); }
  call(name: string, result: string | null, args: string[]): (...values: number[]) => number { return this.wasm.cwrap(name, result, args); }
  get module(): WasmModule { return this.wasm; }
}

export class World {
  private disposed = false;
  constructor(private readonly physics: PhysXWeb, private readonly handle: number) {}
  createGroundPlane(): void { this.assert(this.physics.call("pxwCreateGroundPlane", "number", ["number"])(this.handle)); }
  createMaterial(staticFriction: number, dynamicFriction: number, restitution: number): Material {
    const handle = this.physics.call("pxwCreateMaterial", "number", ["number", "number", "number", "number"])(this.handle, staticFriction, dynamicFriction, restitution);
    this.assert(handle); return new Material(this.physics, this.handle, handle);
  }
  createPlane(position: Vec3 = [0, 0, 0], normal: Vec3 = [0, 1, 0]): Body {
    const [x, y, z] = position; const [nx, ny, nz] = normal;
    const body = this.physics.call("pxwCreatePlane", "number", ["number", "number", "number", "number", "number", "number", "number"])(this.handle, x, y, z, nx, ny, nz);
    this.assert(body); return new Body(this.physics, this.handle, body);
  }
  createBox(options: { position: Vec3; halfExtents: Vec3; density?: number; mode?: BodyMode }): Body {
    const [x, y, z] = options.position; const [hx, hy, hz] = options.halfExtents;
    const modes: Record<BodyMode, number> = { static: 0, dynamic: 1, kinematic: 2 };
    const body = this.physics.call("pxwCreateBox", "number", ["number", "number", "number", "number", "number", "number", "number", "number", "number"])(this.handle, modes[options.mode ?? "dynamic"], x, y, z, hx, hy, hz, options.density ?? 1);
    this.assert(body); return new Body(this.physics, this.handle, body);
  }
  createSphere(options: { position: Vec3; radius: number; density?: number; mode?: BodyMode }): Body {
    const [x, y, z] = options.position; const modes: Record<BodyMode, number> = { static: 0, dynamic: 1, kinematic: 2 };
    const body = this.physics.call("pxwCreateSphere", "number", ["number", "number", "number", "number", "number", "number", "number"])(this.handle, modes[options.mode ?? "dynamic"], x, y, z, options.radius, options.density ?? 1);
    this.assert(body); return new Body(this.physics, this.handle, body);
  }
  createCapsule(options: { position: Vec3; radius: number; halfHeight: number; density?: number; mode?: BodyMode }): Body {
    const [x, y, z] = options.position; const modes: Record<BodyMode, number> = { static: 0, dynamic: 1, kinematic: 2 };
    const body = this.physics.call("pxwCreateCapsule", "number", ["number", "number", "number", "number", "number", "number", "number", "number"])(this.handle, modes[options.mode ?? "dynamic"], x, y, z, options.radius, options.halfHeight, options.density ?? 1);
    this.assert(body); return new Body(this.physics, this.handle, body);
  }
  step(dt: number): void { this.assert(this.physics.call("pxwStep", "number", ["number", "number"])(this.handle, dt)); }
  raycast(origin: Vec3, direction: Vec3, maxDistance: number): QueryHit { return this.query("pxwRaycast", [origin, direction, maxDistance]); }
  sweepSphere(radius: number, origin: Vec3, direction: Vec3, maxDistance: number): QueryHit { return this.query("pxwSweepSphere", [radius, origin, direction, maxDistance]); }
  overlapSphere(radius: number, center: Vec3): QueryHit { return this.query("pxwOverlapSphere", [radius, center]); }
  dispose(): void { if (!this.disposed) { this.assert(this.physics.call("pxwDestroyWorld", "number", ["number"])(this.handle)); this.disposed = true; } }
  private assert(ok: number): void { if (!ok) throw new Error(`PhysX-Web failed (${this.physics.lastError()})`); }
  private query(name: string, values: Array<number | Vec3>): QueryHit {
    const wasm = this.physics.module; const memory = wasm._malloc(60); const origin = memory; const direction = memory + 12; const out = memory + 24;
    try {
      const vectors = values.filter((value): value is Vec3 => Array.isArray(value)); vectors.forEach((value, index) => wasm.HEAPF32.set(value, (index ? direction : origin) / 4));
      const scalars = values.filter((value): value is number => typeof value === "number");
      const args = name === "pxwRaycast" ? [this.handle, origin, direction, scalars[0], out] : name === "pxwSweepSphere" ? [this.handle, scalars[0], origin, direction, scalars[1], out] : [this.handle, scalars[0], origin, out];
      this.assert(this.physics.call(name, "number", args.map(() => "number"))(...args)); const i = out / 4; const ints = new Int32Array(wasm.HEAPF32.buffer);
      return { hit: ints[i] !== 0, body: ints[i + 1], position: [wasm.HEAPF32[i + 2], wasm.HEAPF32[i + 3], wasm.HEAPF32[i + 4]], normal: [wasm.HEAPF32[i + 5], wasm.HEAPF32[i + 6], wasm.HEAPF32[i + 7]], distance: wasm.HEAPF32[i + 8] };
    } finally { wasm._free(memory); }
  }
}

export class Body {
  private disposed = false;
  constructor(private readonly physics: PhysXWeb, private readonly world: number, private readonly handle: number) {}
  get position(): Vec3 {
    const wasm = this.physics.module; const memory = wasm._malloc(7 * Float32Array.BYTES_PER_ELEMENT);
    try {
      const ok = this.physics.call("pxwGetBodyTransform", "number", ["number", "number", "number", "number"])(this.world, this.handle, memory, memory + 3 * 4);
      if (!ok) throw new Error(`pxwGetBodyTransform failed (${this.physics.lastError()})`);
      const index = memory / 4; return [wasm.HEAPF32[index], wasm.HEAPF32[index + 1], wasm.HEAPF32[index + 2]];
    } finally { wasm._free(memory); }
  }
  setLinearVelocity(velocity: Vec3, autowake = true): void { this.vectorCall("pxwSetBodyLinearVelocity", velocity, autowake); }
  setMass(mass: number): void { this.assert("pxwSetBodyMass", this.physics.call("pxwSetBodyMass", "number", ["number", "number", "number"])(this.world, this.handle, mass)); }
  getMass(): number { const wasm = this.physics.module; const memory = wasm._malloc(4); try { this.assert("pxwGetBodyMass", this.physics.call("pxwGetBodyMass", "number", ["number", "number", "number"])(this.world, this.handle, memory)); return wasm.HEAPF32[memory / 4]; } finally { wasm._free(memory); } }
  setDamping(linear: number, angular: number): void { this.assert("pxwSetBodyDamping", this.physics.call("pxwSetBodyDamping", "number", ["number", "number", "number", "number"])(this.world, this.handle, linear, angular)); }
  setGravityScale(scale: number): void { this.assert("pxwSetBodyGravityScale", this.physics.call("pxwSetBodyGravityScale", "number", ["number", "number", "number"])(this.world, this.handle, scale)); }
  getGravityScale(): number { const wasm = this.physics.module; const memory = wasm._malloc(4); try { this.assert("pxwGetBodyGravityScale", this.physics.call("pxwGetBodyGravityScale", "number", ["number", "number", "number"])(this.world, this.handle, memory)); return wasm.HEAPF32[memory / 4]; } finally { wasm._free(memory); } }
  setMaxVelocity(linear: number, angular: number): void { this.assert("pxwSetBodyMaxVelocity", this.physics.call("pxwSetBodyMaxVelocity", "number", ["number", "number", "number", "number"])(this.world, this.handle, linear, angular)); }
  setMaterial(material: Material): void { this.assert("pxwSetBodyMaterial", this.physics.call("pxwSetBodyMaterial", "number", ["number", "number", "number"])(this.world, this.handle, material.handle)); }
  setAngularVelocity(velocity: Vec3, autowake = true): void { this.vectorCall("pxwSetBodyAngularVelocity", velocity, autowake); }
  addForce(force: Vec3, autowake = true): void { this.vectorCall("pxwAddBodyForce", force, autowake); }
  addImpulse(impulse: Vec3, autowake = true): void { this.vectorCall("pxwAddBodyImpulse", impulse, autowake); }
  addTorque(torque: Vec3, autowake = true): void { this.vectorCall("pxwAddBodyTorque", torque, autowake); }
  setKinematicTarget(position: Vec3, rotation: Quat = [0, 0, 0, 1]): void {
    const wasm = this.physics.module; const memory = wasm._malloc(7 * Float32Array.BYTES_PER_ELEMENT);
    try { wasm.HEAPF32.set(position, memory / 4); wasm.HEAPF32.set(rotation, memory / 4 + 3); this.assert("pxwSetKinematicTarget", this.physics.call("pxwSetKinematicTarget", "number", ["number", "number", "number", "number"])(this.world, this.handle, memory, memory + 12)); }
    finally { wasm._free(memory); }
  }
  sleep(): void { this.assert("pxwSleepBody", this.physics.call("pxwSleepBody", "number", ["number", "number"])(this.world, this.handle)); }
  wake(): void { this.assert("pxwWakeBody", this.physics.call("pxwWakeBody", "number", ["number", "number"])(this.world, this.handle)); }
  private vectorCall(name: string, value: Vec3, autowake: boolean): void {
    const wasm = this.physics.module; const memory = wasm._malloc(3 * Float32Array.BYTES_PER_ELEMENT);
    try { wasm.HEAPF32.set(value, memory / 4); this.assert(name, this.physics.call(name, "number", ["number", "number", "number", "number"])(this.world, this.handle, memory, autowake ? 1 : 0)); }
    finally { wasm._free(memory); }
  }
  private assert(operation: string, ok: number): void { if (!ok) throw new Error(`${operation} failed (${this.physics.lastError()})`); }
  dispose(): void {
    if (!this.disposed) {
      const ok = this.physics.call("pxwDestroyBody", "number", ["number", "number"])(this.world, this.handle);
      if (!ok) throw new Error(`pxwDestroyBody failed (${this.physics.lastError()})`);
      this.disposed = true;
    }
  }
}

export class Material {
  private disposed = false;
  constructor(private readonly physics: PhysXWeb, private readonly world: number, readonly handle: number) {}
  dispose(): void {
    if (!this.disposed) {
      const ok = this.physics.call("pxwDestroyMaterial", "number", ["number", "number"])(this.world, this.handle);
      if (!ok) throw new Error(`pxwDestroyMaterial failed (${this.physics.lastError()})`);
      this.disposed = true;
    }
  }
}
