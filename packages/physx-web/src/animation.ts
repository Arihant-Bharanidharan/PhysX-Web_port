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
