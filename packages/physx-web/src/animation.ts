/** `physx-web/animation` — advisory AnimationMixer wrapper.
 *
 * Physics and the M31 stable-handle registry remain authoritative; nothing
 * here drives collision. Three.js is lazy-loaded through the injected `load`.
 * `bakeToClip` samples plain numeric keyframes deterministically and does not
 * require a renderer or a GPU.
 */

import { loadModule } from "./loader.js";

export type ModuleLoader = <T>(specifier: string) => Promise<T>;

export interface AnimationDeps {
  load?: ModuleLoader;
  options?: AnimationOptions;
}

export interface AnimationOptions {
  /** Object passed to AnimationMixer; defaults to renderer.scene. */
  root?: unknown;
  /** Clips created from descriptors are controller-owned by default. */
  ownedByDefault?: boolean;
  /** Decimal places used by bakeToClip (default 6). */
  sampleDecimals?: number;
}

export interface NumericTrack {
  name: string;
  times: readonly number[];
  values: readonly number[];
  interpolation?: "linear" | "step" | "smooth";
}

export interface ClipDescriptor {
  name: string;
  duration: number;
  tracks: readonly NumericTrack[];
}

export type ClipSource = ClipDescriptor | unknown;

export interface RegisterOptions {
  /** Track ownership for dispose(); descriptor clips default to true. */
  owned?: boolean;
}

export interface PlayOptions {
  loop?: "once" | "loop" | "pingpong";
  clampWhenFinished?: boolean;
}

export interface BakeOptions {
  /** Samples per second (default 30). */
  sampleRate?: number;
  duration?: number;
  decimals?: number;
}

export interface BakedClip {
  name: string;
  duration: number;
  sampleRate: number;
  decimals: number;
  times: number[];
  tracks: Array<{ name: string; times: number[]; values: number[] }>;
}

export interface AnimationStatus {
  mixerAvailable: boolean;
  clipCount: number;
  clips: readonly string[];
  ownedClips: readonly string[];
  activeActions: readonly string[];
  time: number;
  timeScale: number;
  ownership: "controller";
  advisory: true;
}

export interface AnimationController {
  registerClip(name: string, clip: ClipSource, options?: RegisterOptions): void;
  unregisterClip(name: string): boolean;
  play(name: string, options?: PlayOptions): unknown;
  pause(name?: string): void;
  stop(name?: string): void;
  seek(time: number, name?: string): void;
  update(dt: number): void;
  setTimeScale(scale: number): void;
  bakeToClip(name: string, options?: BakeOptions): BakedClip;
  getStatus(): AnimationStatus;
  dispose(): void;
}

export class OptionalModuleUnavailableError extends Error {
  readonly code = "OPTIONAL_MODULE_UNAVAILABLE" as const;
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super(`Optional module "${module}" is unavailable: ${reason}. No animation was fabricated.`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

export class UnknownClipError extends Error {
  readonly code = "UNKNOWN_CLIP" as const;
  readonly clipName: string;

  constructor(clipName: string) {
    super(`Animation clip "${clipName}" is not registered.`);
    this.name = "UnknownClipError";
    this.clipName = clipName;
    Object.setPrototypeOf(this, UnknownClipError.prototype);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDescriptor(clip: ClipSource): clip is ClipDescriptor {
  if (!clip || typeof clip !== "object") return false;
  const candidate = clip as Partial<ClipDescriptor>;
  return Array.isArray(candidate.tracks) && typeof candidate.duration === "number";
}

/** Deterministic numeric keyframe sampler. Independent of Three.js so the
 *  output can be asserted byte-for-byte in a Node self-test. */
export function sampleClipDescriptor(
  descriptor: ClipDescriptor,
  options: BakeOptions = {},
): BakedClip {
  const rate = options.sampleRate ?? 30;
  const decimals = options.decimals ?? 6;
  if (!Number.isFinite(rate) || rate <= 0) throw new RangeError("sampleRate must be a positive finite number");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) {
    throw new RangeError("decimals must be an integer in [0, 12]");
  }
  const duration = options.duration ?? descriptor.duration;
  if (!Number.isFinite(duration) || duration < 0) throw new RangeError("duration must be finite and non-negative");

  const count = Math.floor(duration * rate);
  const times: number[] = [];
  for (let i = 0; i <= count; i++) times.push(Number((i / rate).toFixed(decimals)));
  if (times.length === 0 || times[times.length - 1]! < duration) {
    times.push(Number(duration.toFixed(decimals)));
  }

  const round = (value: number): number => Number(value.toFixed(decimals));
  const tracks = descriptor.tracks.map((track) => {
    const componentCount = track.times.length > 0
      ? Math.round(track.values.length / track.times.length)
      : 0;
    const out: number[] = [];
    for (const t of times) {
      const end = track.times.length - 1;
      if (end < 0 || componentCount === 0) {
        for (let c = 0; c < componentCount; c++) out.push(0);
        continue;
      }
      const clamped = Math.min(Math.max(t, track.times[0]!), track.times[end]!);
      let i = 0;
      // Advance onto the keyframe when t lands exactly on it. This keeps
      // linear sampling continuous and gives "step" the correct value at t1.
      while (i < end && track.times[i + 1]! <= clamped) i++;
      const t0 = track.times[i]!;
      const t1 = track.times[Math.min(i + 1, end)]!;
      const span = t1 - t0;
      const alpha = span > 0 ? (clamped - t0) / span : 0;
      for (let c = 0; c < componentCount; c++) {
        const v0 = track.values[i * componentCount + c] ?? 0;
        const v1 = track.values[Math.min(i + 1, end) * componentCount + c] ?? 0;
        const value = track.interpolation === "step" ? v0 : v0 + (v1 - v0) * alpha;
        out.push(round(value));
      }
    }
    return { name: track.name, times: [...times], values: out };
  });

  return { name: descriptor.name, duration, sampleRate: rate, decimals, times, tracks };
}

/** Create a real AnimationMixer wrapper. Async because Three.js is lazy-loaded;
 *  the caller must await it. */
export async function createAnimationController(
  renderer: unknown,
  deps: AnimationDeps = {},
): Promise<AnimationController> {
  const load: ModuleLoader = deps.load ?? loadModule;
  const options: AnimationOptions = deps.options ?? {};
  const decimals = options.sampleDecimals ?? 6;

  let threeModule: unknown;
  try {
    threeModule = await load<unknown>("three");
  } catch (error) {
    throw new OptionalModuleUnavailableError("three", errorMessage(error));
  }
  if (!threeModule || typeof threeModule !== "object") {
    throw new OptionalModuleUnavailableError("three", "module did not export AnimationMixer");
  }
  const THREE = threeModule as Record<string, any>;
  const Mixer = THREE.AnimationMixer;
  if (typeof Mixer !== "function") {
    throw new OptionalModuleUnavailableError("three", "module did not export AnimationMixer");
  }

  const root = options.root ?? (renderer as { scene?: unknown } | null)?.scene;
  if (root == null) {
    throw new TypeError("renderer.scene is missing and no options.root was supplied; no root was invented.");
  }
  const mixer = new Mixer(root);

  const clips = new Map<string, { clip: ClipSource; owned: boolean; descriptor: ClipDescriptor | null }>();
  const actions = new Map<string, any>();
  let clock = 0;
  let disposed = false;

  function requireClip(name: string) {
    const entry = clips.get(name);
    if (!entry) throw new UnknownClipError(name);
    return entry;
  }

  function materialise(descriptor: ClipDescriptor): unknown {
    const tracks = descriptor.tracks.map((track) => {
      const componentCount = track.times.length > 0
        ? Math.round(track.values.length / track.times.length)
        : 1;
      const CtorName = componentCount === 1 ? "NumberKeyframeTrack"
        : componentCount === 3 ? "VectorKeyframeTrack"
        : componentCount === 4 ? "QuaternionKeyframeTrack"
        : "KeyframeTrack";
      const Ctor = THREE[CtorName] ?? THREE.KeyframeTrack;
      if (typeof Ctor !== "function") {
        throw new OptionalModuleUnavailableError("three", `${CtorName} constructor is missing`);
      }
      return new Ctor(track.name, [...track.times], [...track.values], track.interpolation ?? "linear");
    });
    const ClipCtor = THREE.AnimationClip;
    if (typeof ClipCtor !== "function") {
      throw new OptionalModuleUnavailableError("three", "AnimationClip constructor is missing");
    }
    return new ClipCtor(descriptor.name, descriptor.duration, tracks);
  }

  function resolveClip(entry: { clip: ClipSource; descriptor: ClipDescriptor | null }): unknown {
    if (!entry.descriptor) return entry.clip;
    return materialise(entry.descriptor);
  }

  return {
    registerClip(name: string, clip: ClipSource, register: RegisterOptions = {}): void {
      if (disposed) throw new Error("AnimationController has been disposed");
      const descriptor = isDescriptor(clip) ? clip : null;
      const owned = register.owned ?? (descriptor !== null ? (options.ownedByDefault ?? true) : false);
      clips.set(name, { clip, owned, descriptor });
    },
    unregisterClip(name: string): boolean {
      const entry = requireClip(name);
      if (actions.has(name)) {
        actions.get(name).stop();
        actions.delete(name);
      }
      if (entry.owned && entry.descriptor) {
        // Descriptor clips are plain data; no GPU/JS resource to free.
      }
      return clips.delete(name);
    },
    play(name: string, playOptions: PlayOptions = {}): unknown {
      const entry = requireClip(name);
      const clip = resolveClip(entry);
      const action = mixer.clipAction(clip);
      if (!action) throw new Error(`clipAction() returned no action for "${name}"`);
      if (playOptions.loop === "once") action.setLoop?.(THREE.LoopOnce ?? 2200, 1);
      else if (playOptions.loop === "pingpong") action.setLoop?.(THREE.LoopPingPong ?? 2202, Infinity);
      else action.setLoop?.(THREE.LoopRepeat ?? 2201, Infinity);
      if (playOptions.clampWhenFinished !== undefined && action.clampWhenFinished !== undefined) {
        action.clampWhenFinished = playOptions.clampWhenFinished;
      }
      action.play?.();
      actions.set(name, action);
      return action;
    },
    pause(name?: string): void {
      if (name !== undefined) {
        requireClip(name);
        actions.get(name)?.pause?.();
        return;
      }
      for (const action of actions.values()) action?.pause?.();
    },
    stop(name?: string): void {
      const keys = name !== undefined ? [name] : [...actions.keys()];
      for (const key of keys) {
        requireClip(key);
        actions.get(key)?.stop?.();
        actions.delete(key);
      }
    },
    seek(time: number, name?: string): void {
      if (!Number.isFinite(time)) throw new RangeError("time must be finite");
      if (name !== undefined) {
        const action = actions.get(name);
        if (!action) throw new UnknownClipError(name);
        const duration = typeof action.getClip === "function"
          ? (action.getClip()?.duration ?? 0) : 0;
        action.time = Math.min(Math.max(time, 0), duration || time);
        action.paused = true;
      } else {
        mixer.setTime?.(time);
      }
      clock = time;
    },
    update(dt: number): void {
      if (!Number.isFinite(dt)) throw new RangeError("dt must be finite");
      mixer.update?.(dt);
      clock += dt;
    },
    setTimeScale(scale: number): void {
      if (!Number.isFinite(scale)) throw new RangeError("scale must be finite");
      mixer.timeScale = scale;
    },
    bakeToClip(name: string, bakeOptions: BakeOptions = {}): BakedClip {
      const entry = requireClip(name);
      if (entry.descriptor) return sampleClipDescriptor(entry.descriptor, bakeOptions);
      // External Three.js clips expose plain numeric times/values on their tracks.
      const source = entry.clip as {
        name?: string; duration?: number;
        tracks?: Array<{ name: string; times: number[]; values: number[] }>;
      };
      const descriptor: ClipDescriptor = {
        name: source.name ?? name,
        duration: source.duration ?? 0,
        tracks: (source.tracks ?? []).map((track) => ({
          name: track.name, times: [...(track.times ?? [])], values: [...(track.values ?? [])],
        })),
      };
      return sampleClipDescriptor(descriptor, { decimals, ...bakeOptions });
    },
    getStatus(): AnimationStatus {
      return {
        mixerAvailable: true,
        clipCount: clips.size,
        clips: [...clips.keys()],
        ownedClips: [...clips.entries()].filter(([, v]) => v.owned).map(([k]) => k),
        activeActions: [...actions.keys()],
        time: clock,
        timeScale: mixer.timeScale ?? 1,
        ownership: "controller",
        advisory: true,
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const action of actions.values()) action?.stop?.();
      actions.clear();
      mixer.stopAllAction?.();
      mixer.uncacheRoot?.(root);
      clips.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// M31 advanced character animation (Lane C).
//
// Every vendor module stays lazy — there is no static `three` / `xstate`
// import anywhere in this file. The advanced controller wraps a single
// `createAnimationController` instance, so there is exactly one mixer.
//
// TRANSFORM OWNERSHIP: PhysX bodies remain authoritative. Animation is
// advisory and must never drive a physics-owned transform. `update()` below
// snapshots every physics-owned object before the mixer runs and restores it
// afterwards. The complementary direction (physics must not overwrite an
// animation-owned transform) is enforced by callers consulting
// `getTransformOwner()` before writing; the WeakMap is the authoritative
// registry of who owns a given object.

export type TransformOwner = "animation" | "physics";

export interface CharacterState {
  value: "Idle" | "Walk" | "Run" | "Jump" | "Land";
  context?: Record<string, unknown>;
}

export interface IKChainDesc {
  target: unknown;
  effector: unknown;
  joints?: readonly unknown[];
  chainLength?: number;
  iterations?: number;
  minDistance?: number;
  maxDistance?: number;
}

export interface IKResult {
  solved: boolean;
  iterations: number;
  endEffectorError: number;
  beforeError: number;
  afterError: number;
}

export interface RetargetResult {
  clip: unknown;
  jointError: number;
  sourceJointCount: number;
  targetJointCount: number;
}

export interface IKHandle {
  readonly id: number;
  solver: unknown;
  chain: IKChainDesc;
}

export interface CharacterStateMachine {
  send(event: "idle" | "walk" | "run" | "jump" | "land", payload?: Record<string, unknown>): CharacterState;
  getState(): CharacterState;
  start(): void;
  stop(): void;
  getActor(): unknown;
}

export interface AdvancedAnimationController extends AnimationController {
  createIK(desc: IKChainDesc): Promise<IKHandle>;
  solveIK(handle: IKHandle): IKResult;
  createStateMachine(initial?: CharacterState["value"]): Promise<CharacterStateMachine>;
  retargetClip(
    clip: unknown,
    sourceRig: unknown,
    targetRig: unknown,
    options?: { preservePosition?: boolean; hip?: string },
  ): Promise<RetargetResult>;
  setTransformOwner(object: unknown, owner: TransformOwner): void;
  getTransformOwner(object: unknown): TransformOwner | undefined;
  captureFrame(): {
    time: number;
    joints: Array<{ name: string; position: [number, number, number] }>;
    bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  };
}

/** A malformed/unresolvable IK or retarget configuration. */
export class IKConfigurationError extends Error {
  readonly code = "IK_CONFIGURATION_ERROR" as const;

  constructor(reason: string) {
    super(`Invalid advanced-animation configuration: ${reason}`);
    this.name = "IKConfigurationError";
    Object.setPrototypeOf(this, IKConfigurationError.prototype);
  }
}

type AnyRecord = Record<string, any>;

function asRecord(value: unknown): AnyRecord {
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : {};
}

function readFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Wrap a single real AnimationMixer controller with IK, XState, retargeting,
 *  transform ownership and real frame capture. */
export async function createAdvancedAnimationController(
  renderer: unknown,
  deps: AnimationDeps = {},
): Promise<AdvancedAnimationController> {
  const load: ModuleLoader = deps.load ?? loadModule;
  // One mixer, owned by the base controller — no duplicate is created here.
  const base = await createAnimationController(renderer, deps);

  // Reuse the lazily-loaded THREE instance (loadModule caches by specifier).
  let threeModule: unknown;
  try {
    threeModule = await load<unknown>("three");
  } catch (error) {
    throw new OptionalModuleUnavailableError("three", errorMessage(error));
  }
  const THREE = asRecord(threeModule);
  if (typeof THREE.Vector3 !== "function") {
    throw new OptionalModuleUnavailableError("three", "module did not export Vector3");
  }

  const root: unknown = deps.options?.root ?? (renderer as AnyRecord | null)?.scene;

  // --- transform ownership --------------------------------------------------
  const transformOwners = new WeakMap<object, TransformOwner>();
  // Strong refs are needed only to enumerate physics-owned objects for the
  // mixer guard; the WeakMap remains the authoritative ownership registry.
  const physicsOwned = new Set<object>();

  interface TransformSnapshot {
    object: AnyRecord;
    position: readonly [number, number, number] | null;
    quaternion: readonly [number, number, number, number] | null;
    scale: readonly [number, number, number] | null;
  }

  function snapshotTransform(object: object): TransformSnapshot {
    const o = asRecord(object);
    const p = asRecord(o.position);
    const q = asRecord(o.quaternion);
    const s = asRecord(o.scale);
    return {
      object: o,
      position: Number.isFinite(p.x) ? [p.x, p.y, p.z] : null,
      quaternion: Number.isFinite(q.w) ? [q.x, q.y, q.z, q.w] : null,
      scale: Number.isFinite(s.x) ? [s.x, s.y, s.z] : null,
    };
  }

  function restoreTransform(snap: TransformSnapshot): void {
    const o = snap.object;
    if (snap.position && o.position) {
      o.position.x = snap.position[0];
      o.position.y = snap.position[1];
      o.position.z = snap.position[2];
    }
    if (snap.quaternion && o.quaternion) {
      o.quaternion.x = snap.quaternion[0];
      o.quaternion.y = snap.quaternion[1];
      o.quaternion.z = snap.quaternion[2];
      o.quaternion.w = snap.quaternion[3];
    }
    if (snap.scale && o.scale) {
      o.scale.x = snap.scale[0];
      o.scale.y = snap.scale[1];
      o.scale.z = snap.scale[2];
    }
    if (typeof o.updateMatrix === "function") o.updateMatrix();
  }

  // --- shared bone helpers --------------------------------------------------
  function bonesOf(skeleton: unknown): any[] {
    const bones = asRecord(skeleton).bones;
    return Array.isArray(bones) ? bones : [];
  }

  function resolveBoneIndex(bones: any[], ref: unknown): number {
    if (typeof ref === "number") {
      if (!Number.isInteger(ref) || ref < 0 || ref >= bones.length) {
        throw new IKConfigurationError(`bone index ${ref} is outside [0, ${bones.length})`);
      }
      return ref;
    }
    if (typeof ref === "string") {
      const index = bones.findIndex((bone) => bone && bone.name === ref);
      if (index < 0) throw new IKConfigurationError(`bone "${ref}" was not found in the skeleton`);
      return index;
    }
    if (ref !== null && typeof ref === "object") {
      const identity = bones.indexOf(ref as any);
      if (identity >= 0) return identity;
      const name = asRecord(ref).name;
      if (typeof name === "string") {
        const byName = bones.findIndex((bone) => bone && bone.name === name);
        if (byName >= 0) return byName;
      }
    }
    throw new IKConfigurationError("bone reference could not be resolved to a real skeleton bone");
  }

  function tryBoneIndex(bones: any[], ref: unknown): number | null {
    try {
      return resolveBoneIndex(bones, ref);
    } catch {
      return null;
    }
  }

  function collectSkinnedMeshes(): any[] {
    const found: any[] = [];
    const add = (object: unknown): void => {
      if (object === null || typeof object !== "object") return;
      const r = asRecord(object);
      if ((r.isSkinnedMesh || r.skeleton) && Array.isArray(asRecord(r.skeleton).bones) && !found.includes(r)) {
        found.push(r);
      }
    };
    add(root);
    if (root !== null && typeof asRecord(root).traverse === "function") {
      asRecord(root).traverse((node: unknown) => add(node));
    }
    return found;
  }

  function meshForRefs(refs: readonly unknown[], explicit: unknown): any {
    const candidates: any[] = [];
    const push = (value: unknown): void => {
      if (value === null || typeof value !== "object") return;
      const r = asRecord(value);
      let mesh: any = null;
      if (Array.isArray(r.bones) && !r.skeleton) mesh = { skeleton: r }; // bare Skeleton
      else if (r.skeleton && Array.isArray(asRecord(r.skeleton).bones)) mesh = r;
      else if (r.object && Array.isArray(asRecord(asRecord(r.object).skeleton).bones)) mesh = asRecord(r.object);
      if (mesh && !candidates.includes(mesh)) candidates.push(mesh);
    };
    push(explicit);
    const descriptor = asRecord(explicit);
    for (const key of ["mesh", "object", "skeleton"] as const) {
      if (key in descriptor) push(descriptor[key]);
    }
    for (const mesh of collectSkinnedMeshes()) {
      if (!candidates.includes(mesh)) candidates.push(mesh);
    }
    for (const mesh of candidates) {
      const bones = bonesOf(asRecord(mesh).skeleton);
      if (bones.length > 0 && refs.every((ref) => tryBoneIndex(bones, ref) !== null)) return mesh;
    }
    if (candidates.length > 0) return candidates[0];
    throw new IKConfigurationError("no SkinnedMesh (or object exposing a skeleton) exists on the animation root");
  }

  // --- IK -------------------------------------------------------------------
  let CCDIKSolverCtor: any = null;

  async function loadCCDIKSolver(): Promise<any> {
    let moduleValue: unknown;
    try {
      moduleValue = await load<unknown>("three/examples/jsm/animation/CCDIKSolver.js");
    } catch (error) {
      throw new OptionalModuleUnavailableError(
        "three/examples/jsm/animation/CCDIKSolver.js", errorMessage(error),
      );
    }
    const module = asRecord(moduleValue);
    if (typeof module.CCDIKSolver !== "function") {
      throw new OptionalModuleUnavailableError(
        "three/examples/jsm/animation/CCDIKSolver.js", "module did not export CCDIKSolver",
      );
    }
    return module.CCDIKSolver;
  }

  interface IKInternal {
    mesh: AnyRecord;
    effectorBone: any;
    targetBone: any;
    iterations: number;
  }
  const ikInternal = new WeakMap<object, IKInternal>();
  let nextIKId = 0;

  async function createIK(desc: IKChainDesc): Promise<IKHandle> {
    if (desc === null || typeof desc !== "object") {
      throw new IKConfigurationError("IK descriptor must be an object");
    }
    if (CCDIKSolverCtor === null) CCDIKSolverCtor = await loadCCDIKSolver();

    const jointRefs = desc.joints ?? [];
    const mesh = meshForRefs([desc.target, desc.effector, ...jointRefs], desc);
    const bones = bonesOf(asRecord(mesh).skeleton);
    const targetIndex = resolveBoneIndex(bones, desc.target);
    const effectorIndex = resolveBoneIndex(bones, desc.effector);

    let links: Array<{ index: number }>;
    if (jointRefs.length > 0) {
      links = jointRefs.map((joint) => ({ index: resolveBoneIndex(bones, joint) }));
    } else {
      const count = readFiniteNumber(desc.chainLength, 2);
      if (!Number.isInteger(count) || count < 1) {
        throw new IKConfigurationError("chainLength must be a positive integer");
      }
      links = [];
      let link = bones[effectorIndex];
      for (let i = 0; i < count; i++) {
        const parent = link?.parent;
        if (!parent) {
          throw new IKConfigurationError(
            `chainLength ${count} exceeds the parent chain of "${bones[effectorIndex]?.name ?? effectorIndex}"`,
          );
        }
        let index = bones.indexOf(parent);
        if (index < 0) index = bones.findIndex((bone) => bone && bone.name === parent.name);
        if (index < 0) throw new IKConfigurationError("an IK chain parent is not part of the skeleton");
        links.push({ index });
        link = parent;
      }
    }

    const iterations = readFiniteNumber(desc.iterations, 10);
    if (!Number.isInteger(iterations) || iterations < 1) {
      throw new IKConfigurationError("iterations must be a positive integer");
    }
    // CCDIKSolver's IK record: target/effector are real skeleton bone indices.
    const ik = { target: targetIndex, effector: effectorIndex, links, iteration: iterations };
    let solver: any;
    try {
      solver = new CCDIKSolverCtor(mesh, [ik]);
    } catch (error) {
      throw new IKConfigurationError(`CCDIKSolver rejected the chain: ${errorMessage(error)}`);
    }
    if (!solver || typeof solver.update !== "function") {
      throw new OptionalModuleUnavailableError(
        "three/examples/jsm/animation/CCDIKSolver.js", "solver.update() is unavailable",
      );
    }

    const handle: IKHandle = { id: ++nextIKId, solver, chain: desc };
    ikInternal.set(handle, {
      mesh: asRecord(mesh),
      effectorBone: bones[effectorIndex],
      targetBone: bones[targetIndex],
      iterations,
    });
    return handle;
  }

  function worldDistance(a: any, b: any): number {
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    a.getWorldPosition(pa);
    b.getWorldPosition(pb);
    return pa.distanceTo(pb);
  }

  function solveIK(handle: IKHandle): IKResult {
    const internal = handle && ikInternal.get(handle);
    if (!internal) throw new IKConfigurationError("IK handle was not created by this controller");
    const solver = asRecord(handle).solver;
    if (typeof solver?.update !== "function") {
      throw new OptionalModuleUnavailableError(
        "three/examples/jsm/animation/CCDIKSolver.js", "solver.update() is unavailable",
      );
    }
    const { mesh, effectorBone, targetBone, iterations } = internal;
    if (typeof effectorBone?.getWorldPosition !== "function" || typeof targetBone?.getWorldPosition !== "function") {
      throw new IKConfigurationError("IK effector/target must expose getWorldPosition()");
    }
    if (typeof mesh.updateMatrixWorld === "function") mesh.updateMatrixWorld(true);
    const beforeError = worldDistance(effectorBone, targetBone);
    solver.update(1);
    if (typeof mesh.updateMatrixWorld === "function") mesh.updateMatrixWorld(true);
    const afterError = worldDistance(effectorBone, targetBone);
    const configuredMax = handle.chain.maxDistance;
    const tolerance = typeof configuredMax === "number" && Number.isFinite(configuredMax)
      ? configuredMax : 1e-3;
    return {
      solved: afterError <= tolerance,
      iterations,
      endEffectorError: afterError,
      beforeError,
      afterError,
    };
  }

  // --- XState character state machine --------------------------------------
  let xstateModule: AnyRecord | null = null;

  async function loadXState(): Promise<AnyRecord> {
    if (xstateModule) return xstateModule;
    let moduleValue: unknown;
    try {
      moduleValue = await load<unknown>("xstate");
    } catch (error) {
      throw new OptionalModuleUnavailableError("xstate", errorMessage(error));
    }
    const module = asRecord(moduleValue);
    if (typeof module.createMachine !== "function" || typeof module.createActor !== "function") {
      throw new OptionalModuleUnavailableError("xstate", "module did not export createMachine/createActor");
    }
    xstateModule = module;
    return module;
  }

  async function createStateMachine(initial: CharacterState["value"] = "Idle"): Promise<CharacterStateMachine> {
    const XS = await loadXState();
    const values: CharacterState["value"][] = ["Idle", "Walk", "Run", "Jump", "Land"];
    if (!values.includes(initial)) {
      throw new TypeError(`initial state must be one of ${values.join(", ")}`);
    }
    // A real XState v5 machine. Event names match CharacterStateMachine.send.
    const machine = XS.createMachine({
      id: "character",
      initial,
      context: {},
      states: {
        Idle: { on: { walk: "Walk" } },
        Walk: { on: { idle: "Idle", run: "Run" } },
        Run: { on: { walk: "Walk", jump: "Jump" } },
        Jump: { on: { land: "Land" } },
        Land: { on: { idle: "Idle" } },
      },
    });
    const actor = XS.createActor(machine);
    let started = false;
    let snapshot: AnyRecord | null = actor?.getSnapshot?.() ?? null;
    let lastPayload: Record<string, unknown> = {};
    let lastEvent = "";

    function toState(): CharacterState {
      const snap = snapshot ?? actor?.getSnapshot?.() ?? null;
      let value: CharacterState["value"] = initial;
      const raw = snap?.value;
      if (typeof raw === "string" && values.includes(raw as CharacterState["value"])) {
        value = raw as CharacterState["value"];
      } else if (raw !== null && typeof raw === "object") {
        const key = Object.keys(raw as object)[0];
        if (key && values.includes(key as CharacterState["value"])) value = key as CharacterState["value"];
      }
      const context: Record<string, unknown> = { ...asRecord(snap?.context), ...lastPayload };
      if (lastEvent) context.event = lastEvent;
      context.payload = lastPayload;
      return { value, context };
    }

    try {
      actor?.subscribe?.((next: AnyRecord) => { snapshot = next ?? null; });
    } catch {
      // A broken subscription must not fabricate a state; getSnapshot() is used.
    }

    const ensureStarted = (): void => {
      if (!started && typeof actor?.start === "function") {
        actor.start();
        started = true;
      }
    };

    return {
      send(event, payload = {}) {
        ensureStarted();
        lastEvent = event;
        lastPayload = { ...payload };
        if (typeof actor?.send === "function") actor.send({ type: event, payload: lastPayload });
        return toState();
      },
      getState() { return toState(); },
      start() { ensureStarted(); },
      stop() {
        if (started && typeof actor?.stop === "function") {
          actor.stop();
          started = false;
        }
      },
      getActor() { return actor; },
    };
  }

  // --- retargeting ----------------------------------------------------------
  let skeletonUtils: AnyRecord | null = null;

  async function loadSkeletonUtils(): Promise<AnyRecord> {
    if (skeletonUtils) return skeletonUtils;
    let moduleValue: unknown;
    try {
      moduleValue = await load<unknown>("three/examples/jsm/utils/SkeletonUtils.js");
    } catch (error) {
      throw new OptionalModuleUnavailableError(
        "three/examples/jsm/utils/SkeletonUtils.js", errorMessage(error),
      );
    }
    const module = asRecord(moduleValue);
    if (typeof module.retargetClip !== "function") {
      throw new OptionalModuleUnavailableError(
        "three/examples/jsm/utils/SkeletonUtils.js", "module did not export retargetClip",
      );
    }
    skeletonUtils = module;
    return module;
  }

  function skeletonOf(rig: unknown): any {
    const r = asRecord(rig);
    if (Array.isArray(r.bones)) return r; // bare Skeleton (valid source)
    if (r.skeleton && Array.isArray(asRecord(r.skeleton).bones)) return asRecord(r.skeleton);
    return null;
  }

  function normaliseBoneName(name: string): string {
    return name
      .replace(/^mixamorig:/i, "")
      .replace(/^Armature[|_]/i, "")
      .replace(/[\s_\-.]/g, "")
      .toLowerCase();
  }

  function buildNameMap(sourceBones: any[], targetBones: any[]): Record<string, string> {
    const byNormalised = new Map<string, string>();
    for (const bone of sourceBones) {
      const name = bone?.name;
      if (typeof name === "string") byNormalised.set(normaliseBoneName(name), name);
    }
    const names: Record<string, string> = {};
    for (const bone of targetBones) {
      const name = bone?.name;
      if (typeof name !== "string") continue;
      const sourceName = byNormalised.get(normaliseBoneName(name));
      if (sourceName) names[name] = sourceName;
    }
    return names;
  }

  async function retargetClip(
    clip: unknown,
    sourceRig: unknown,
    targetRig: unknown,
    options: { preservePosition?: boolean; hip?: string } = {},
  ): Promise<RetargetResult> {
    const utils = await loadSkeletonUtils();
    const sourceSk = skeletonOf(sourceRig);
    const targetSk = skeletonOf(targetRig);
    if (!sourceSk || !targetSk || !asRecord(targetRig).skeleton) {
      throw new IKConfigurationError("retargetClip requires skinned rigs (or a source Skeleton) with real bones");
    }
    const sourceBones = bonesOf(sourceSk);
    const targetBones = bonesOf(targetSk);
    if (sourceBones.length === 0 || targetBones.length === 0) {
      throw new IKConfigurationError("both rigs must expose skeleton bones");
    }

    const names = buildNameMap(sourceBones, targetBones);
    const requestedHip = options.hip ?? "hip";
    const matchedHip = Object.values(names).find(
      (name) => normaliseBoneName(name) === normaliseBoneName(requestedHip),
    );
    const utilsOptions: AnyRecord = {
      names,
      hip: matchedHip ?? requestedHip,
      useFirstFramePosition: options.preservePosition ?? false,
    };

    // Real SkeletonUtils.retarget aligns the target rest pose to the source.
    if (typeof utils.retarget === "function") {
      try {
        utils.retarget(targetRig, sourceRig, utilsOptions);
      } catch {
        // retargetClip below is the authoritative clip producer.
      }
    }

    // Measure a real joint error from corresponding bones' world transforms.
    const pairs: Array<[any, any]> = [];
    for (const targetBone of targetBones) {
      const sourceName = names[targetBone?.name] ?? targetBone?.name;
      const sourceBone = sourceBones.find((bone) => bone && bone.name === sourceName);
      if (sourceBone) pairs.push([sourceBone, targetBone]);
    }
    if (pairs.length === 0) {
      const count = Math.min(sourceBones.length, targetBones.length);
      for (let i = 0; i < count; i++) pairs.push([sourceBones[i], targetBones[i]]);
    }
    let sumOfSquares = 0;
    let measured = 0;
    for (const [sourceBone, targetBone] of pairs) {
      if (typeof sourceBone?.getWorldPosition !== "function" || typeof targetBone?.getWorldPosition !== "function") {
        continue;
      }
      const difference = worldDistance(sourceBone, targetBone);
      if (Number.isFinite(difference)) {
        sumOfSquares += difference * difference;
        measured++;
      }
    }
    if (measured === 0) {
      throw new IKConfigurationError("joint error could not be measured: no corresponding bones expose getWorldPosition()");
    }
    const jointError = Math.sqrt(sumOfSquares / measured);

    const retargeted = utils.retargetClip(targetRig, sourceRig, clip, utilsOptions);
    return {
      clip: retargeted,
      jointError,
      sourceJointCount: sourceBones.length,
      targetJointCount: targetBones.length,
    };
  }

  // --- real frame capture ---------------------------------------------------
  function captureFrame(): {
    time: number;
    joints: Array<{ name: string; position: [number, number, number] }>;
    bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  } {
    const time = base.getStatus().time;
    const joints: Array<{ name: string; position: [number, number, number] }> = [];
    const seen = new Set<any>();
    const addBone = (bone: any): void => {
      if (!bone || seen.has(bone) || typeof bone.getWorldPosition !== "function") return;
      seen.add(bone);
      const point = new THREE.Vector3();
      bone.getWorldPosition(point);
      joints.push({ name: typeof bone.name === "string" ? bone.name : "", position: [point.x, point.y, point.z] });
    };
    const visit = (object: unknown): void => {
      if (object === null || typeof object !== "object") return;
      const r = asRecord(object);
      if (r.skeleton && Array.isArray(asRecord(r.skeleton).bones)) asRecord(r.skeleton).bones.forEach(addBone);
      if (r.isBone) addBone(r);
      if (typeof r.traverse === "function") {
        r.traverse((node: any) => {
          if (node?.skeleton && Array.isArray(asRecord(node.skeleton).bones)) asRecord(node.skeleton).bones.forEach(addBone);
          if (node?.isBone) addBone(node);
        });
      }
    };
    visit(root);

    let bounds: { min: [number, number, number]; max: [number, number, number] } | null = null;
    if (typeof THREE.Box3 === "function") {
      try {
        const box = new THREE.Box3();
        if (typeof box.setFromObject === "function") {
          box.setFromObject(root);
          if (typeof box.isEmpty !== "function" || !box.isEmpty()) {
            bounds = { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
          }
        }
      } catch {
        bounds = null;
      }
    }
    return { time, joints, bounds };
  }

  const advanced: AdvancedAnimationController = {
    ...base,
    update(dt: number): void {
      // Animation must never overwrite a physics-owned transform.
      const snapshots = [...physicsOwned].map(snapshotTransform);
      base.update(dt);
      for (const snapshot of snapshots) restoreTransform(snapshot);
    },
    createIK,
    solveIK,
    createStateMachine,
    retargetClip,
    setTransformOwner(object: unknown, owner: TransformOwner): void {
      if (object === null || (typeof object !== "object" && typeof object !== "function")) {
        throw new TypeError("object must be an object to have a transform owner");
      }
      if (owner !== "animation" && owner !== "physics") {
        throw new TypeError("owner must be \"animation\" or \"physics\"");
      }
      transformOwners.set(object as object, owner);
      if (owner === "physics") physicsOwned.add(object as object);
      else physicsOwned.delete(object as object);
    },
    getTransformOwner(object: unknown): TransformOwner | undefined {
      if (object === null || (typeof object !== "object" && typeof object !== "function")) return undefined;
      return transformOwners.get(object as object);
    },
    captureFrame,
    dispose(): void {
      base.dispose();
      physicsOwned.clear();
    },
  };
  return advanced;
}
