/** `physx-web/audio` — optional positional audio over the Web Audio platform API.
 *
 * No third-party audio engine, no network fetch, no mandatory server: sounds are
 * caller-supplied `AudioBuffer`-like values and the AudioContext is either
 * injected or taken from the host global. Every capability that is absent fails
 * closed with a typed error; no success is fabricated. The registry here is
 * advisory — physics bodies and their stable handles stay authoritative.
 *
 * M31 extensions add mixer buses, source cones/orientation/rate and a small
 * buffer-source voice pool. They are additive: the original graph and every
 * pre-existing export keep working. Type-only imports keep this entry free of
 * any runtime dependency on the bus module (important for headless fixtures).
 */

import type {
  BusCompression, BusDryWet, BusEQ, BusOptions, MixerBus, MixerBusStatus,
} from "./audio-buses.js";

export type { BusOptions, MixerBus } from "./audio-buses.js";

export type AudioVec3 = readonly [number, number, number];

/** Minimal structural view of the Web Audio pieces this module touches. */
export interface AudioParamLike {
  value: number;
  setValueAtTime?(value: number, time: number): void;
}

export interface AudioNodeLike {
  connect(destination: unknown): unknown;
  disconnect?(): void;
}

export interface GainNodeLike extends AudioNodeLike { gain: AudioParamLike }

export interface PannerNodeLike extends AudioNodeLike {
  panningModel?: string;
  distanceModel?: string;
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  coneInnerAngle?: number;
  coneOuterAngle?: number;
  coneOuterGain?: number;
  positionX?: AudioParamLike;
  positionY?: AudioParamLike;
  positionZ?: AudioParamLike;
  orientationX?: AudioParamLike;
  orientationY?: AudioParamLike;
  orientationZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
  setOrientation?(fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): void;
}

export interface AudioBufferLike {
  readonly duration: number;
  readonly numberOfChannels: number;
  [key: string]: unknown;
}

export interface BufferSourceNodeLike extends AudioNodeLike {
  buffer?: AudioBufferLike;
  loop?: boolean;
  playbackRate?: AudioParamLike;
  onended?: (() => void) | null;
  /** The offset argument is used by resumeVoice() after a real stop(). */
  start(when?: number, offset?: number): void;
  stop?(when?: number): void;
}

export interface AudioListenerLike {
  positionX?: AudioParamLike;
  positionY?: AudioParamLike;
  positionZ?: AudioParamLike;
  forwardX?: AudioParamLike;
  forwardY?: AudioParamLike;
  forwardZ?: AudioParamLike;
  upX?: AudioParamLike;
  upY?: AudioParamLike;
  upZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
  setOrientation?(fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): void;
}

export interface AudioContextLike {
  readonly state: string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  readonly listener: AudioListenerLike;
  createGain(): GainNodeLike;
  createPanner(): PannerNodeLike;
  createBufferSource(): BufferSourceNodeLike;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
}

export interface SpatialAudioErrorLike extends Error {
  readonly code: string;
}

export class AudioCapabilityError extends Error implements SpatialAudioErrorLike {
  readonly code = "AUDIO_CAPABILITY";
  readonly capability: string;
  readonly reason: string;

  constructor(capability: string, reason: string) {
    super(`Web Audio capability "${capability}" is not available: ${reason}`);
    this.name = "AudioCapabilityError";
    this.capability = capability;
    this.reason = reason;
    Object.setPrototypeOf(this, AudioCapabilityError.prototype);
  }
}

export class AudioStateError extends Error implements SpatialAudioErrorLike {
  readonly code = "AUDIO_STATE";

  constructor(reason: string) {
    super(`Invalid spatial audio state: ${reason}`);
    this.name = "AudioStateError";
    Object.setPrototypeOf(this, AudioStateError.prototype);
  }
}

export type SpatialDistanceModel = "linear" | "inverse" | "exponential";

/** Optional PannerNode cone. Angles are degrees, outerGain is linear [0,1]. */
export interface SpatialSourceCone {
  innerAngle?: number;
  outerAngle?: number;
  outerGain?: number;
}

export interface SpatialSourceOrientation {
  forward: AudioVec3;
  up?: AudioVec3;
}

export interface SpatialSourceDesc {
  /** Caller-facing label; the returned handle is an opaque id/generation pair. */
  id?: string;
  soundId: string;
  position?: AudioVec3;
  volume?: number;
  loop?: boolean;
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  /** PannerNode.distanceModel; default "inverse". */
  distanceModel?: SpatialDistanceModel;
  coneInnerAngle?: number;
  coneOuterAngle?: number;
  coneOuterGain?: number;
  orientation?: SpatialSourceOrientation;
  /** Initial BufferSourceNode.playbackRate (default 1). */
  playbackRate?: number;
  /** Mixer bus name; the source keeps routing to master when omitted. */
  bus?: string;
  /** Number of ready one-shot buffer sources pre-allocated for this source.
   *  Web Audio buffer sources cannot be restarted, so the pool pre-allocates
   *  rather than recycling a node after it has ended. */
  poolSize?: number;
}

export interface SpatialAudioOptions {
  masterVolume?: number;
  sounds?: Readonly<Record<string, AudioBufferLike>>;
  sources?: readonly SpatialSourceDesc[];
  eventMap?: Readonly<Record<string, string>>;
  listenerPosition?: AudioVec3;
  listenerOrientation?: { forward: AudioVec3; up: AudioVec3 };
}

/** Dependency injection seam — a fake factory makes the platform deterministic. */
export interface SpatialAudioDeps {
  createAudioContext?: () => AudioContextLike | Promise<AudioContextLike>;
}

export interface AudioSourceHandle {
  readonly id: number;
  readonly generation: number;
  readonly kind: "spatial-source";
}

export interface SpatialAudioStatus {
  readonly state: "running" | "suspended" | "closed";
  readonly contextState: string;
  readonly sampleRate: number;
  readonly masterVolume: number;
  readonly listenerPosition: readonly number[];
  readonly listenerForward: readonly number[];
  readonly listenerUp: readonly number[];
  readonly sourceCount: number;
  readonly soundCount: number;
  readonly eventMappingCount: number;
  readonly activeVoices: number;
  readonly playedVoices: number;
  readonly droppedEvents: number;
  /** New in M31: mixer bus and pooling capability/status fields. */
  readonly busCount: number;
  readonly busNames: readonly string[];
  readonly pooledVoices: number;
  readonly poolCapacity: number;
  readonly pausedVoices: number;
  readonly coneSupported: boolean;
  readonly orientationSupported: boolean;
  readonly rateSupported: boolean;
  readonly distanceModelSupported: boolean;
}

export interface SpatialAudio {
  registerSound(id: string, buffer: AudioBufferLike): void;
  unregisterSound(id: string): boolean;
  addSource(desc: SpatialSourceDesc): AudioSourceHandle;
  removeSource(handle: AudioSourceHandle): boolean;
  setSourcePosition(handle: AudioSourceHandle, position: AudioVec3): void;
  setSourceVolume(handle: AudioSourceHandle, volume: number): void;
  /** PannerNode.distanceModel — linear | inverse | exponential. */
  setSourceDistanceModel(handle: AudioSourceHandle, model: SpatialDistanceModel): void;
  /** PannerNode cone angles (degrees) / outer gain (linear). */
  setSourceCone(handle: AudioSourceHandle, cone: SpatialSourceCone): void;
  /** PannerNode source orientation; up defaults to world +Y. */
  setSourceOrientation(handle: AudioSourceHandle, forward: AudioVec3, up?: AudioVec3): void;
  /** Playback rate for current and future voices of this source. */
  setSourceRate(handle: AudioSourceHandle, rate: number): void;
  /** Route this source's gain into a named bus instead of the master. */
  setSourceBus(handle: AudioSourceHandle, name: string): void;
  /** AudioBufferSourceNode cannot pause in place: stop + restart at offset. */
  pauseVoice(voiceId: number): boolean;
  resumeVoice(voiceId: number): boolean;
  createBus(name: string, options?: BusOptions): MixerBus;
  getBus(name: string): MixerBus | undefined;
  setBusGain(name: string, gain: number): void;
  setListenerPosition(position: AudioVec3): void;
  setListenerOrientation(forward: AudioVec3, up: AudioVec3): void;
  setMasterVolume(volume: number): void;
  mapEvent(event: string, soundId: string | null): void;
  /** Returns a voice id, or null when the event is unmapped / cannot be played. */
  emitEvent(event: string): number | null;
  play(handle: AudioSourceHandle): number | null;
  stop(voiceId: number): boolean;
  suspend(): Promise<void>;
  resume(): Promise<void>;
  close(): Promise<void>;
  getStatus(): SpatialAudioStatus;
}

interface SourceRecord {
  readonly handle: AudioSourceHandle;
  readonly label: string;
  readonly soundId: string;
  readonly gain: GainNodeLike;
  readonly panner: PannerNodeLike;
  position: AudioVec3;
  volume: number;
  loop: boolean;
  /** Playback rate applied to new voices and to live voices when changed. */
  rate: number;
  /** When set, the source gain feeds this bus instead of the master. */
  bus: MixerBus | null;
  /** Ready one-shot buffer sources; Web Audio sources cannot be restarted. */
  pool: BufferSourceNodeLike[];
  poolCapacity: number;
}

interface VoiceRecord {
  readonly id: number;
  readonly sourceId: number;
  node: BufferSourceNodeLike;
  /** Invalidates onended callbacks belonging to a previous node incarnation. */
  token: number;
  /** Buffer offset used by resumeVoice() after a real stop(). */
  offset: number;
  state: "playing" | "paused";
  pooled: boolean;
}

interface BiquadNodeLike extends AudioNodeLike {
  type?: string;
  frequency?: AudioParamLike;
  Q?: AudioParamLike;
  gain?: AudioParamLike;
}

interface CompressorNodeLike extends AudioNodeLike {
  threshold?: AudioParamLike;
  knee?: AudioParamLike;
  ratio?: AudioParamLike;
  attack?: AudioParamLike;
  release?: AudioParamLike;
}

interface ConvolverNodeLike extends AudioNodeLike {
  buffer?: AudioBufferLike;
}

interface WritableAudioBufferLike extends AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

interface AudioBusContextLike extends AudioContextLike {
  createBiquadFilter?(): BiquadNodeLike;
  createDynamicsCompressor?(): CompressorNodeLike;
  createConvolver?(): ConvolverNodeLike;
  createBuffer?(channels: number, length: number, sampleRate: number): WritableAudioBufferLike;
}

function setParam(param: AudioParamLike | undefined, value: number, time: number): void {
  if (!param) return;
  if (typeof param.setValueAtTime === "function") param.setValueAtTime(value, time);
  else param.value = value;
}

function writeParam(param: AudioParamLike | undefined, value: number, label: string): void {
  if (!param || typeof param.value !== "number") {
    throw new AudioCapabilityError(label, "the node does not expose a usable AudioParam");
  }
  setParam(param, value, 0);
}

function setPannerPosition(panner: PannerNodeLike, pos: AudioVec3): void {
  if (panner.positionX && panner.positionY && panner.positionZ) {
    const t = 0;
    setParam(panner.positionX, pos[0], t);
    setParam(panner.positionY, pos[1], t);
    setParam(panner.positionZ, pos[2], t);
  } else if (typeof panner.setPosition === "function") {
    panner.setPosition(pos[0], pos[1], pos[2]);
  } else {
    throw new AudioCapabilityError("panner.position", "no AudioParams and no setPosition() on the panner");
  }
}

function hasDistanceModel(panner: PannerNodeLike): boolean {
  return typeof panner.distanceModel === "string";
}

function hasCone(panner: PannerNodeLike): boolean {
  return typeof panner.coneInnerAngle === "number"
    && typeof panner.coneOuterAngle === "number"
    && typeof panner.coneOuterGain === "number";
}

function hasOrientation(panner: PannerNodeLike): boolean {
  return !!(panner.orientationX && panner.orientationY && panner.orientationZ)
    || typeof panner.setOrientation === "function";
}

function hasRate(node: BufferSourceNodeLike): boolean {
  return !!node.playbackRate && typeof node.playbackRate.value === "number";
}

function checkRange(value: number, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${label} must be a finite number in [${min}, ${max}]`);
  }
  return value;
}

function checkDistanceModel(model: SpatialDistanceModel): SpatialDistanceModel {
  if (model !== "linear" && model !== "inverse" && model !== "exponential") {
    throw new TypeError("distanceModel must be 'linear', 'inverse' or 'exponential'");
  }
  return model;
}

function applyDistanceModel(panner: PannerNodeLike, model: SpatialDistanceModel): void {
  const next = checkDistanceModel(model);
  if (!hasDistanceModel(panner)) {
    throw new AudioCapabilityError("panner.distanceModel", "this PannerNode has no distanceModel property");
  }
  panner.distanceModel = next;
}

function applyCone(panner: PannerNodeLike, cone: SpatialSourceCone): void {
  if (!cone || typeof cone !== "object") throw new TypeError("cone must be an object");
  if (!hasCone(panner)) {
    throw new AudioCapabilityError("panner.cone", "this PannerNode has no cone properties");
  }
  if (cone.innerAngle !== undefined) panner.coneInnerAngle = checkRange(cone.innerAngle, "coneInnerAngle", 0, 360);
  if (cone.outerAngle !== undefined) panner.coneOuterAngle = checkRange(cone.outerAngle, "coneOuterAngle", 0, 360);
  if (cone.outerGain !== undefined) panner.coneOuterGain = checkRange(cone.outerGain, "coneOuterGain", 0, 1);
}

function coneFromDesc(desc: SpatialSourceDesc): SpatialSourceCone | null {
  if (desc.coneInnerAngle === undefined && desc.coneOuterAngle === undefined && desc.coneOuterGain === undefined) {
    return null;
  }
  return {
    innerAngle: desc.coneInnerAngle,
    outerAngle: desc.coneOuterAngle,
    outerGain: desc.coneOuterGain,
  };
}

function applyOrientation(panner: PannerNodeLike, forward: AudioVec3, up?: AudioVec3): void {
  const f = checkVec3(forward, "source forward");
  const u = checkVec3(up ?? [0, 1, 0], "source up");
  if (panner.orientationX && panner.orientationY && panner.orientationZ) {
    setParam(panner.orientationX, f[0], 0);
    setParam(panner.orientationY, f[1], 0);
    setParam(panner.orientationZ, f[2], 0);
  } else if (typeof panner.setOrientation === "function") {
    panner.setOrientation(f[0], f[1], f[2], u[0], u[1], u[2]);
  } else {
    throw new AudioCapabilityError("panner.orientation", "no orientation AudioParams and no setOrientation()");
  }
}

function checkRate(value: number | undefined, fallback: number): number {
  const rate = value ?? fallback;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    throw new RangeError("playbackRate must be a finite positive number");
  }
  return rate;
}

function applyRate(node: BufferSourceNodeLike, rate: number): void {
  if (!hasRate(node)) {
    throw new AudioCapabilityError("bufferSource.playbackRate", "this BufferSourceNode has no playbackRate AudioParam");
  }
  setParam(node.playbackRate, rate, 0);
}

function busGain(value: number | undefined, fallback: number, label: string): number {
  const next = value ?? fallback;
  if (typeof next !== "number" || !Number.isFinite(next) || next < 0) {
    throw new RangeError(`${label} must be a finite non-negative number`);
  }
  return next;
}

function busRange(value: number | undefined, fallback: number, label: string, min: number, max: number): number {
  return checkRange(value ?? fallback, label, min, max);
}

function makeFallbackIR(ctx: AudioBusContextLike): WritableAudioBufferLike | undefined {
  if (typeof ctx.createBuffer !== "function") return undefined;
  const rate = ctx.sampleRate > 0 ? ctx.sampleRate : 48000;
  const length = Math.max(1, Math.floor(rate * 0.12));
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer?.getChannelData?.(0);
  if (!data || typeof data.length !== "number") return undefined;
  let seed = 0x2f6e2b1;
  for (let i = 0; i < data.length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = ((seed / 0xffffffff) * 2 - 1) * Math.exp((-6 * i) / data.length);
  }
  return buffer;
}

/** Native-Web-Audio mixer bus used by `createSpatialAudio`. Kept local so that
 *  `audio.ts` has no runtime import (headless fixtures transpile it alone). */
class FacadeMixerBus implements MixerBus {
  readonly name: string;
  readonly input: GainNodeLike;
  readonly output: GainNodeLike;

  private readonly ctx: AudioBusContextLike;
  private readonly low: BiquadNodeLike | null;
  private readonly mid: BiquadNodeLike | null;
  private readonly high: BiquadNodeLike | null;
  private readonly compressor: CompressorNodeLike | null;
  private readonly convolver: ConvolverNodeLike | null;
  private readonly dryGain: GainNodeLike;
  private readonly wetGain: GainNodeLike;
  private readonly wetReturn: GainNodeLike;
  private readonly sends = new Map<MixerBus, GainNodeLike>();
  private readonly connections: AudioNodeLike[] = [];
  private eqValues = { low: 0, mid: 0, high: 0 };
  private compressionValues: BusCompression = {};
  private compressionEnabled = false;
  private gain: number;
  private dry: number;
  private wet: number;
  private hasIR: boolean;
  private disposed = false;

  constructor(ctx: AudioBusContextLike, name: string, options: BusOptions, destination: AudioNodeLike) {
    if (typeof name !== "string" || name.length === 0) throw new TypeError("bus name must be a non-empty string");
    this.ctx = ctx;
    this.name = name;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.wetReturn = ctx.createGain();
    if (!this.input?.gain || !this.output?.gain || !this.dryGain?.gain
        || !this.wetGain?.gain || !this.wetReturn?.gain) {
      throw new AudioCapabilityError("createGain", "createGain() returned nodes without a usable gain AudioParam");
    }
    this.low = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    this.mid = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    this.high = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    this.compressor = typeof ctx.createDynamicsCompressor === "function" ? ctx.createDynamicsCompressor() : null;
    this.convolver = typeof ctx.createConvolver === "function" ? ctx.createConvolver() : null;

    if (this.low) { this.low.type = "lowshelf"; writeParam(this.low.frequency, 250, "low EQ frequency"); }
    if (this.mid) {
      this.mid.type = "peaking";
      writeParam(this.mid.frequency, 1000, "mid EQ frequency");
      writeParam(this.mid.Q, 0.7, "mid EQ Q");
    }
    if (this.high) { this.high.type = "highshelf"; writeParam(this.high.frequency, 4000, "high EQ frequency"); }

    let tail: AudioNodeLike = this.input;
    if (this.compressor) { tail.connect(this.compressor); tail = this.compressor; }
    for (const band of [this.low, this.mid, this.high]) {
      if (!band) continue;
      tail.connect(band);
      tail = band;
    }
    tail.connect(this.dryGain);
    this.dryGain.connect(this.output);
    if (this.convolver) {
      tail.connect(this.wetGain);
      this.wetGain.connect(this.convolver);
      this.convolver.connect(this.wetReturn);
      this.wetReturn.connect(this.output);
    }

    this.gain = busGain(options.gain, 1, "bus gain");
    writeParam(this.output.gain, this.gain, "bus gain");
    const dryWet: BusDryWet = options.dryWet ?? {};
    this.dry = busRange(dryWet.dry, 1, "dry", 0, 1);
    this.wet = busRange(dryWet.wet, 0, "wet", 0, 1);
    writeParam(this.dryGain.gain, this.dry, "dry gain");
    writeParam(this.wetGain.gain, this.convolver ? this.wet : 0, "wet gain");

    this.hasIR = !!options.ir && typeof options.ir.duration === "number"
      && Number.isFinite(options.ir.duration) && options.ir.duration > 0;
    if (this.hasIR && this.convolver && options.ir) this.convolver.buffer = options.ir;
    else if (this.convolver && this.wet > 0 && !this.hasIR) {
      const generated = makeFallbackIR(ctx);
      if (generated) { this.convolver.buffer = generated; this.hasIR = true; }
    }
    if (this.wet > 0 && !this.convolver) {
      throw new AudioCapabilityError("ConvolverNode", "createConvolver() is unavailable; wet send cannot be routed");
    }
    if (this.wet > 0 && !this.hasIR) {
      throw new AudioCapabilityError("convolver.buffer", "no caller-supplied IR and the context cannot create one");
    }
    if (options.eq) this.setEQ(options.eq);
    if (options.compression) this.setCompression(options.compression);

    this.output.connect(destination);
    this.connections.push(destination);
  }

  private assertOpen(): void {
    if (this.disposed) throw new AudioStateError(`bus "${this.name}" is disposed`);
  }

  connect(dest: AudioNodeLike): void {
    this.assertOpen();
    if (!dest || typeof dest.connect !== "function") throw new TypeError("destination must be an audio node");
    this.output.connect(dest);
    this.connections.push(dest);
  }

  setGain(gain: number): void {
    this.assertOpen();
    const next = busGain(gain, 1, "bus gain");
    writeParam(this.output.gain, next, "bus gain");
    this.gain = next;
  }

  setEQ(bands: BusEQ): void {
    this.assertOpen();
    if (!bands || typeof bands !== "object") throw new TypeError("EQ bands must be an object");
    if (!this.low || !this.mid || !this.high) {
      throw new AudioCapabilityError("BiquadFilterNode", "createBiquadFilter() is unavailable on this context");
    }
    const low = busRange(bands.low, this.eqValues.low, "low EQ", -40, 40);
    const mid = busRange(bands.mid, this.eqValues.mid, "mid EQ", -40, 40);
    const high = busRange(bands.high, this.eqValues.high, "high EQ", -40, 40);
    const gainOf = (node: BiquadNodeLike, label: string): AudioParamLike => {
      if (!node.gain || typeof node.gain.value !== "number") {
        throw new AudioCapabilityError(label, "filter node has no usable gain AudioParam");
      }
      return node.gain;
    };
    writeParam(gainOf(this.low, "low EQ gain"), low, "low EQ gain");
    writeParam(gainOf(this.mid, "mid EQ gain"), mid, "mid EQ gain");
    writeParam(gainOf(this.high, "high EQ gain"), high, "high EQ gain");
    this.eqValues = { low, mid, high };
  }

  setCompression(cfg: BusCompression | null): void {
    this.assertOpen();
    const active = cfg !== null;
    if (active && (!cfg || typeof cfg !== "object")) throw new TypeError("compression must be a config object or null");
    if (active && !this.compressor) {
      throw new AudioCapabilityError("DynamicsCompressorNode", "createDynamicsCompressor() is unavailable");
    }
    const next: BusCompression = active ? {
      threshold: busRange(cfg!.threshold, -24, "threshold", -100, 0),
      knee: busRange(cfg!.knee, 30, "knee", 0, 40),
      ratio: busRange(cfg!.ratio, 4, "ratio", 1, 20),
      attack: busRange(cfg!.attack, 0.003, "attack", 0, 1),
      release: busRange(cfg!.release, 0.25, "release", 0, 1),
    } : {};
    const paramOf = (key: keyof CompressorNodeLike): AudioParamLike | undefined => {
      return this.compressor?.[key] as AudioParamLike | undefined;
    };
    if (this.compressor) {
      writeParam(paramOf("threshold"), next.threshold ?? 0, "compressor threshold");
      writeParam(paramOf("knee"), next.knee ?? 0, "compressor knee");
      writeParam(paramOf("ratio"), next.ratio ?? 1, "compressor ratio");
      writeParam(paramOf("attack"), next.attack ?? 0, "compressor attack");
      writeParam(paramOf("release"), next.release ?? 0, "compressor release");
    }
    this.compressionValues = next;
    this.compressionEnabled = active;
  }

  setSend(bus: MixerBus, gain: number): void {
    this.assertOpen();
    if (!bus || !bus.input || typeof bus.input.connect !== "function") {
      throw new TypeError("send target must be a MixerBus");
    }
    const sendGain = busGain(gain, 0, "send gain");
    const existing = this.sends.get(bus);
    if (existing) { existing.disconnect?.(); this.sends.delete(bus); }
    if (sendGain === 0) return;
    const node = this.ctx.createGain();
    if (!node || typeof node.connect !== "function" || !node.gain) {
      throw new AudioCapabilityError("createGain", "send gain node is not usable");
    }
    writeParam(node.gain, sendGain, "send gain");
    this.output.connect(node);
    node.connect(bus.input);
    this.sends.set(bus, node);
  }

  setDryWet(dry: number, wet: number): void {
    this.assertOpen();
    const nextDry = busRange(dry, 1, "dry", 0, 1);
    const nextWet = busRange(wet, 0, "wet", 0, 1);
    if (nextWet > 0 && !this.convolver) {
      throw new AudioCapabilityError("ConvolverNode", "createConvolver() is unavailable");
    }
    if (nextWet > 0 && !this.hasIR) {
      const generated = makeFallbackIR(this.ctx);
      if (!generated) throw new AudioCapabilityError("convolver.buffer", "no IR is available for a non-zero wet send");
      if (this.convolver) this.convolver.buffer = generated;
      this.hasIR = true;
    }
    writeParam(this.dryGain.gain, nextDry, "dry gain");
    writeParam(this.wetGain.gain, nextWet, "wet gain");
    this.dry = nextDry;
    this.wet = nextWet;
  }

  getStatus(): MixerBusStatus {
    return {
      name: this.name,
      gain: this.gain,
      eq: { ...this.eqValues },
      compression: { ...this.compressionValues },
      compressionEnabled: this.compressionEnabled,
      dry: this.dry,
      wet: this.wet,
      sendCount: this.sends.size,
      hasIR: this.hasIR,
      capabilities: {
        eq: !!(this.low && this.mid && this.high),
        compression: !!this.compressor,
        convolver: !!this.convolver,
        bufferCreation: typeof this.ctx.createBuffer === "function",
      },
      disposed: this.disposed,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const node of this.sends.values()) node.disconnect?.();
    this.sends.clear();
    for (const node of this.connections) {
      try { this.output.disconnect?.(); } catch { /* already disconnected */ }
      void node;
    }
    this.input.disconnect?.();
    this.output.disconnect?.();
    this.dryGain.disconnect?.();
    this.wetGain.disconnect?.();
    this.wetReturn.disconnect?.();
    this.convolver?.disconnect?.();
    this.low?.disconnect?.();
    this.mid?.disconnect?.();
    this.high?.disconnect?.();
    this.compressor?.disconnect?.();
    this.connections.length = 0;
  }
}

function setListener(listener: AudioListenerLike, position: AudioVec3, forward: AudioVec3, up: AudioVec3): void {
  const params = [
    listener.positionX, listener.positionY, listener.positionZ,
    listener.forwardX, listener.forwardY, listener.forwardZ,
    listener.upX, listener.upY, listener.upZ,
  ];
  const values = [...position, ...forward, ...up];
  if (params.every((param) => param !== undefined)) {
    params.forEach((param, i) => setParam(param as AudioParamLike, values[i]!, 0));
  } else if (typeof listener.setPosition === "function" && typeof listener.setOrientation === "function") {
    listener.setPosition(position[0], position[1], position[2]);
    listener.setOrientation(forward[0], forward[1], forward[2], up[0], up[1], up[2]);
  } else {
    throw new AudioCapabilityError("listener.position", "no AudioParams and no legacy setter on the listener");
  }
}

function defaultContextFactory(): (() => AudioContextLike) | undefined {
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const ctor = g.AudioContext ?? g.webkitAudioContext;
  return ctor ? () => new ctor() : undefined;
}

function checkVec3(value: AudioVec3 | undefined, label: string): AudioVec3 {
  if (!Array.isArray(value) || value.length !== 3 || value.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    throw new TypeError(`${label} must be a finite 3-number tuple`);
  }
  return value;
}

function checkVolume(value: number | undefined, fallback: number): number {
  const volume = value ?? fallback;
  if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0) {
    throw new RangeError("volume must be a finite non-negative number");
  }
  return volume;
}

class SpatialAudioImpl implements SpatialAudio {
  private readonly ctx: AudioContextLike;
  private readonly master: GainNodeLike;
  private readonly sounds = new Map<string, AudioBufferLike>();
  private readonly sources = new Map<number, SourceRecord>();
  private readonly events = new Map<string, string>();
  private readonly voices = new Map<number, VoiceRecord>();
  private readonly buses = new Map<string, MixerBus>();
  /** Optimistic until the first real node is inspected; then observed. */
  private coneSupported = true;
  private orientationSupported = true;
  private rateSupported = true;
  private distanceModelSupported = true;
  private listenerPosition: AudioVec3 = [0, 0, 0];
  private listenerForward: AudioVec3 = [0, 0, -1];
  private listenerUp: AudioVec3 = [0, 1, 0];
  private masterVolume: number;
  private nextSourceId = 1;
  private nextVoiceId = 1;
  private playedVoices = 0;
  private droppedEvents = 0;
  private state: "running" | "suspended" | "closed";

  constructor(ctx: AudioContextLike, master: GainNodeLike, options: SpatialAudioOptions) {
    this.ctx = ctx;
    this.master = master;
    this.masterVolume = checkVolume(options.masterVolume, 1);
    setParam(master.gain, this.masterVolume, ctx.currentTime);

    if (options.sounds) {
      for (const [id, buffer] of Object.entries(options.sounds)) this.registerSound(id, buffer);
    }
    if (options.listenerPosition) this.setListenerPosition(options.listenerPosition);
    if (options.listenerOrientation) {
      this.setListenerOrientation(options.listenerOrientation.forward, options.listenerOrientation.up);
    }
    if (!options.listenerPosition && !options.listenerOrientation) {
      setListener(ctx.listener, this.listenerPosition, this.listenerForward, this.listenerUp);
    }
    if (options.eventMap) {
      for (const [event, soundId] of Object.entries(options.eventMap)) this.mapEvent(event, soundId);
    }
    for (const desc of options.sources ?? []) this.addSource(desc);

    const raw = ctx.state;
    this.state = raw === "suspended" ? "suspended" : raw === "closed" ? "closed" : "running";
    if (this.state === "closed") throw new AudioStateError("the supplied AudioContext is already closed");
  }

  private assertOpen(): void {
    if (this.state === "closed") throw new AudioStateError("audio is closed");
  }

  private getSource(handle: AudioSourceHandle): SourceRecord {
    if (!handle || !Number.isInteger(handle.id)) throw new TypeError("invalid audio source handle");
    const record = this.sources.get(handle.id);
    if (!record || record.handle.generation !== handle.generation) {
      throw new AudioStateError(`stale audio source handle ${String(handle?.id)}`);
    }
    return record;
  }

  registerSound(id: string, buffer: AudioBufferLike): void {
    this.assertOpen();
    if (typeof id !== "string" || id.length === 0) throw new TypeError("sound id must be a non-empty string");
    if (!buffer || typeof buffer.duration !== "number") {
      throw new AudioCapabilityError("sound.buffer", "an AudioBuffer-like value is required");
    }
    this.sounds.set(id, buffer);
  }

  unregisterSound(id: string): boolean {
    this.assertOpen();
    return this.sounds.delete(id);
  }

  addSource(desc: SpatialSourceDesc): AudioSourceHandle {
    this.assertOpen();
    if (!desc || typeof desc.soundId !== "string" || desc.soundId.length === 0) {
      throw new TypeError("addSource requires a non-empty soundId");
    }
    const gain = this.ctx.createGain();
    const panner = this.ctx.createPanner();
    if (!gain || !panner || typeof gain.connect !== "function" || typeof panner.connect !== "function") {
      throw new AudioCapabilityError("source.nodes", "createGain()/createPanner() did not return usable nodes");
    }
    panner.panningModel = "HRTF";
    if (desc.distanceModel !== undefined) applyDistanceModel(panner, desc.distanceModel);
    else panner.distanceModel = "inverse";
    this.distanceModelSupported = hasDistanceModel(panner);
    panner.refDistance = desc.refDistance ?? 1;
    panner.maxDistance = desc.maxDistance ?? 10000;
    panner.rolloffFactor = desc.rolloffFactor ?? 1;
    const position = checkVec3(desc.position ?? [0, 0, 0], "position");
    const volume = checkVolume(desc.volume, 1);
    const rate = checkRate(desc.playbackRate, 1);
    const poolSize = desc.poolSize ?? 0;
    if (!Number.isInteger(poolSize) || poolSize < 0) throw new RangeError("poolSize must be a non-negative integer");
    setPannerPosition(panner, position);
    setParam(gain.gain, volume, this.ctx.currentTime);
    panner.connect(gain);

    const cone = coneFromDesc(desc);
    this.coneSupported = hasCone(panner);
    if (cone) applyCone(panner, cone);
    this.orientationSupported = hasOrientation(panner);
    if (desc.orientation) applyOrientation(panner, desc.orientation.forward, desc.orientation.up);

    let bus: MixerBus | null = null;
    if (desc.bus !== undefined) {
      bus = this.requireBus(desc.bus);
      gain.connect(bus.input);
    } else {
      gain.connect(this.master);
    }

    const id = this.nextSourceId++;
    const handle: AudioSourceHandle = Object.freeze({ id, generation: 1, kind: "spatial-source" as const });
    const pool: BufferSourceNodeLike[] = [];
    for (let i = 0; i < poolSize; i += 1) {
      const node = this.ctx.createBufferSource();
      if (!node || typeof node.start !== "function" || typeof node.connect !== "function") {
        throw new AudioCapabilityError("bufferSource", "createBufferSource() did not return a usable node");
      }
      this.rateSupported = hasRate(node);
      applyRate(node, rate);
      node.connect(panner);
      pool.push(node);
    }
    this.sources.set(id, {
      handle, label: desc.id ?? desc.soundId, soundId: desc.soundId, gain, panner,
      position, volume, loop: desc.loop === true, rate, bus, pool, poolCapacity: poolSize,
    });
    return handle;
  }

  private requireBus(name: string): MixerBus {
    if (typeof name !== "string" || name.length === 0) throw new TypeError("bus name must be a non-empty string");
    const bus = this.buses.get(name);
    if (!bus) throw new AudioStateError(`unknown mixer bus "${name}"`);
    return bus;
  }

  removeSource(handle: AudioSourceHandle): boolean {
    if (!handle || !Number.isInteger(handle.id)) throw new TypeError("invalid audio source handle");
    const record = this.sources.get(handle.id);
    if (!record || record.handle.generation !== handle.generation) return false;
    for (const [voiceId, voice] of this.voices) {
      if (voice.sourceId !== record.handle.id) continue;
      voice.token += 1;
      if (typeof voice.node.stop === "function") voice.node.stop(this.ctx.currentTime);
      this.voices.delete(voiceId);
    }
    for (const node of record.pool) {
      try { node.disconnect?.(); } catch { /* already disconnected */ }
    }
    try { record.panner.disconnect?.(); } catch { /* an already-disconnected node is harmless */ }
    try { record.gain.disconnect?.(); } catch { /* an already-disconnected node is harmless */ }
    return this.sources.delete(record.handle.id);
  }

  setSourcePosition(handle: AudioSourceHandle, position: AudioVec3): void {
    this.assertOpen();
    const record = this.getSource(handle);
    const next = checkVec3(position, "position");
    setPannerPosition(record.panner, next);
    record.position = next;
  }

  setSourceVolume(handle: AudioSourceHandle, volume: number): void {
    this.assertOpen();
    const record = this.getSource(handle);
    const next = checkVolume(volume, 1);
    setParam(record.gain.gain, next, this.ctx.currentTime);
    record.volume = next;
  }

  setSourceDistanceModel(handle: AudioSourceHandle, model: SpatialDistanceModel): void {
    this.assertOpen();
    const record = this.getSource(handle);
    applyDistanceModel(record.panner, model);
    this.distanceModelSupported = true;
  }

  setSourceCone(handle: AudioSourceHandle, cone: SpatialSourceCone): void {
    this.assertOpen();
    const record = this.getSource(handle);
    applyCone(record.panner, cone);
    this.coneSupported = true;
  }

  setSourceOrientation(handle: AudioSourceHandle, forward: AudioVec3, up?: AudioVec3): void {
    this.assertOpen();
    const record = this.getSource(handle);
    applyOrientation(record.panner, forward, up);
    this.orientationSupported = true;
  }

  setSourceRate(handle: AudioSourceHandle, rate: number): void {
    this.assertOpen();
    const record = this.getSource(handle);
    const next = checkRate(rate, 1);
    record.rate = next;
    for (const voice of this.voices.values()) {
      if (voice.sourceId !== record.handle.id) continue;
      if (hasRate(voice.node)) setParam(voice.node.playbackRate, next, this.ctx.currentTime);
    }
    for (const node of record.pool) {
      if (hasRate(node)) setParam(node.playbackRate, next, this.ctx.currentTime);
    }
    this.rateSupported = true;
  }

  setSourceBus(handle: AudioSourceHandle, name: string): void {
    this.assertOpen();
    const record = this.getSource(handle);
    const bus = this.requireBus(name);
    try { record.gain.disconnect?.(); } catch { /* already disconnected */ }
    record.gain.connect(bus.input);
    record.bus = bus;
  }

  createBus(name: string, options: BusOptions = {}): MixerBus {
    this.assertOpen();
    if (typeof name !== "string" || name.length === 0) throw new TypeError("bus name must be a non-empty string");
    if (this.buses.has(name)) throw new AudioStateError(`mixer bus "${name}" already exists`);
    const destination = options.destination ?? this.master;
    const bus = new FacadeMixerBus(this.ctx as AudioBusContextLike, name, options, destination);
    this.buses.set(name, bus);
    return bus;
  }

  getBus(name: string): MixerBus | undefined {
    return this.buses.get(name);
  }

  setBusGain(name: string, gain: number): void {
    this.assertOpen();
    this.requireBus(name).setGain(gain);
  }

  pauseVoice(voiceId: number): boolean {
    this.assertOpen();
    const voice = this.voices.get(voiceId);
    if (!voice || voice.state !== "playing") return false;
    const duration = this.sounds.get(this.sourceSoundId(voice.sourceId))?.duration ?? 0;
    const elapsed = Math.max(0, this.ctx.currentTime - voice.offset);
    voice.offset = voice.node.loop && duration > 0 ? elapsed % duration : elapsed;
    voice.token += 1;
    voice.state = "paused";
    try { voice.node.stop?.(this.ctx.currentTime); } catch { /* already stopped */ }
    return true;
  }

  resumeVoice(voiceId: number): boolean {
    this.assertOpen();
    const voice = this.voices.get(voiceId);
    if (!voice || voice.state !== "paused") return false;
    const acquired = this.acquireNode(voice.sourceId);
    voice.node = acquired.node;
    voice.pooled = acquired.pooled;
    voice.token += 1;
    voice.state = "playing";
    this.bindVoiceNode(voice, acquired.node);
    acquired.node.start(this.ctx.currentTime, voice.offset);
    return true;
  }

  private sourceSoundId(sourceId: number): string {
    return this.sources.get(sourceId)?.soundId ?? "";
  }

  private acquireNode(sourceId: number): { node: BufferSourceNodeLike; pooled: boolean } {
    const record = this.sources.get(sourceId);
    if (!record || this.state === "closed") throw new AudioStateError("cannot allocate a voice for a removed source");
    const pooledNode = record.pool.shift();
    if (pooledNode) {
      this.rateSupported = hasRate(pooledNode);
      applyRate(pooledNode, record.rate);
      return { node: pooledNode, pooled: true };
    }
    const fresh = this.ctx.createBufferSource();
    if (!fresh || typeof fresh.start !== "function" || typeof fresh.connect !== "function") {
      throw new AudioCapabilityError("bufferSource", "createBufferSource() did not return a usable node");
    }
    this.rateSupported = hasRate(fresh);
    applyRate(fresh, record.rate);
    return { node: fresh, pooled: false };
  }

  private bindVoiceNode(voice: VoiceRecord, node: BufferSourceNodeLike): void {
    const record = this.sources.get(voice.sourceId);
    if (!record) throw new AudioStateError("cannot bind a voice to a removed source");
    const token = voice.token;
    node.buffer = this.sounds.get(record.soundId);
    node.loop = record.loop;
    node.onended = () => {
      if (voice.token !== token) return;
      const current = this.voices.get(voice.id);
      if (current !== voice || voice.state !== "playing") return;
      this.voices.delete(voice.id);
    };
    node.connect(record.panner);
  }

  setListenerPosition(position: AudioVec3): void {
    this.assertOpen();
    const next = checkVec3(position, "listener position");
    setListener(this.ctx.listener, next, this.listenerForward, this.listenerUp);
    this.listenerPosition = next;
  }

  setListenerOrientation(forward: AudioVec3, up: AudioVec3): void {
    this.assertOpen();
    const nextForward = checkVec3(forward, "listener forward");
    const nextUp = checkVec3(up, "listener up");
    setListener(this.ctx.listener, this.listenerPosition, nextForward, nextUp);
    this.listenerForward = nextForward;
    this.listenerUp = nextUp;
  }

  setMasterVolume(volume: number): void {
    this.assertOpen();
    const next = checkVolume(volume, 1);
    setParam(this.master.gain, next, this.ctx.currentTime);
    this.masterVolume = next;
  }

  mapEvent(event: string, soundId: string | null): void {
    this.assertOpen();
    if (typeof event !== "string" || event.length === 0) throw new TypeError("event name must be a non-empty string");
    if (soundId === null) { this.events.delete(event); return; }
    if (typeof soundId !== "string" || soundId.length === 0) {
      throw new TypeError("soundId must be a non-empty string or null");
    }
    this.events.set(event, soundId);
  }

  emitEvent(event: string): number | null {
    this.assertOpen();
    const soundId = this.events.get(event);
    if (!soundId) { this.droppedEvents += 1; return null; }
    let target: SourceRecord | undefined;
    for (const record of this.sources.values()) {
      if (record.soundId === soundId) { target = record; break; }
    }
    if (!target || !this.sounds.has(soundId)) { this.droppedEvents += 1; return null; }
    return this.play(target.handle);
  }

  play(handle: AudioSourceHandle): number | null {
    this.assertOpen();
    const record = this.getSource(handle);
    if (!this.sounds.has(record.soundId)) { this.droppedEvents += 1; return null; }
    const acquired = this.acquireNode(record.handle.id);
    const id = this.nextVoiceId++;
    const voice: VoiceRecord = {
      id, sourceId: record.handle.id, node: acquired.node, token: 1,
      offset: 0, state: "playing", pooled: acquired.pooled,
    };
    this.voices.set(id, voice);
    this.bindVoiceNode(voice, acquired.node);
    acquired.node.start(this.ctx.currentTime, 0);
    this.playedVoices += 1;
    return id;
  }

  stop(voiceId: number): boolean {
    this.assertOpen();
    const voice = this.voices.get(voiceId);
    if (!voice) return false;
    voice.token += 1;
    try { voice.node.stop?.(this.ctx.currentTime); } catch { /* already stopped */ }
    this.voices.delete(voiceId);
    return true;
  }

  async suspend(): Promise<void> {
    this.assertOpen();
    await this.ctx.suspend();
    this.state = "suspended";
  }

  async resume(): Promise<void> {
    this.assertOpen();
    await this.ctx.resume();
    this.state = "running";
  }

  async close(): Promise<void> {
    if (this.state === "closed") return;
    for (const voiceId of Array.from(this.voices.keys())) {
      const voice = this.voices.get(voiceId)!;
      voice.token += 1;
      try { voice.node.stop?.(this.ctx.currentTime); } catch { /* ignore */ }
      this.voices.delete(voiceId);
    }
    for (const record of this.sources.values()) {
      for (const node of record.pool) {
        try { node.disconnect?.(); } catch { /* ignore */ }
      }
      try { record.panner.disconnect?.(); } catch { /* ignore */ }
      try { record.gain.disconnect?.(); } catch { /* ignore */ }
    }
    for (const bus of this.buses.values()) bus.dispose();
    this.buses.clear();
    try { this.master.disconnect?.(); } catch { /* ignore */ }
    await this.ctx.close();
    this.state = "closed";
  }

  getStatus(): SpatialAudioStatus {
    let activeVoices = 0;
    let pausedVoices = 0;
    let pooledVoices = 0;
    let poolCapacity = 0;
    for (const voice of this.voices.values()) {
      if (voice.state === "playing") activeVoices += 1;
      else pausedVoices += 1;
    }
    for (const record of this.sources.values()) {
      pooledVoices += record.pool.length;
      poolCapacity += record.poolCapacity;
    }
    return {
      state: this.state,
      contextState: this.ctx.state,
      sampleRate: this.ctx.sampleRate,
      masterVolume: this.masterVolume,
      listenerPosition: [...this.listenerPosition],
      listenerForward: [...this.listenerForward],
      listenerUp: [...this.listenerUp],
      sourceCount: this.sources.size,
      soundCount: this.sounds.size,
      eventMappingCount: this.events.size,
      activeVoices,
      playedVoices: this.playedVoices,
      droppedEvents: this.droppedEvents,
      busCount: this.buses.size,
      busNames: [...this.buses.keys()],
      pooledVoices,
      poolCapacity,
      pausedVoices,
      coneSupported: this.coneSupported,
      orientationSupported: this.orientationSupported,
      rateSupported: this.rateSupported,
      distanceModelSupported: this.distanceModelSupported,
    };
  }
}

/** Create a positional-audio facade backed by one real Web Audio context.
 *  `deps.createAudioContext` is the deterministic injection seam for tests. */
export async function createSpatialAudio(
  options: SpatialAudioOptions = {},
  deps: SpatialAudioDeps = {},
): Promise<SpatialAudio> {
  const factory = deps.createAudioContext ?? defaultContextFactory();
  if (!factory) {
    throw new AudioCapabilityError(
      "AudioContext",
      "no injected factory and no global AudioContext/webkitAudioContext on this host",
    );
  }
  let ctx: AudioContextLike;
  try {
    ctx = await factory();
  } catch (error) {
    throw new AudioCapabilityError("AudioContext", `factory threw: ${String(error)}`);
  }
  if (!ctx || typeof ctx.createGain !== "function" || typeof ctx.createPanner !== "function"
      || typeof ctx.createBufferSource !== "function" || !ctx.destination || !ctx.listener
      || typeof ctx.resume !== "function" || typeof ctx.suspend !== "function" || typeof ctx.close !== "function") {
    throw new AudioCapabilityError(
      "AudioContext",
      "injected context lacks createGain/createPanner/createBufferSource/listener/destination/lifecycle methods",
    );
  }
  const master = ctx.createGain();
  if (!master || typeof master.connect !== "function" || !master.gain) {
    throw new AudioCapabilityError("master.gain", "createGain() did not return a usable gain node");
  }
  master.connect(ctx.destination);
  return new SpatialAudioImpl(ctx, master, options);
}
