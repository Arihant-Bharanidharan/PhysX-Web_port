/** `physx-web/audio-buses` — native Web Audio mixer buses (optional).
 *
 *  Every node here is a real Web Audio node created by the injected context:
 *  GainNode, BiquadFilterNode (low/mid/high EQ), DynamicsCompressorNode, and a
 *  dry/wet ConvolverNode send fed by a caller-supplied AudioBuffer-like IR.
 *  There is no JavaScript replacement mixer and no implicit AudioContext
 *  construction: the context must be supplied by the caller. If a platform
 *  lacks a required node type, the missing capability fails closed with a
 *  typed error instead of silently pretending the node exists.
 *
 *  AUDIO IS ADVISORY: PhysX bodies, their stable handles and the simulation
 *  scene remain authoritative. Nothing in this module drives physics state.
 *
 *  Only structural types are imported from `./audio.js`; the import is erased
 *  at runtime so this entry stays independent of the audio facade (no cycle).
 */

import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  GainNodeLike,
} from "./audio.js";

/** Capability failure with the same programmatic code as `AudioCapabilityError`. */
export class MixerBusCapabilityError extends Error {
  readonly code = "AUDIO_CAPABILITY" as const;
  readonly capability: string;
  readonly reason: string;

  constructor(capability: string, reason: string) {
    super(`Web Audio capability "${capability}" is not available: ${reason}`);
    this.name = "MixerBusCapabilityError";
    this.capability = capability;
    this.reason = reason;
    Object.setPrototypeOf(this, MixerBusCapabilityError.prototype);
  }
}

/** Lifecycle failure with the same programmatic code as `AudioStateError`. */
export class MixerBusStateError extends Error {
  readonly code = "AUDIO_STATE" as const;

  constructor(reason: string) {
    super(`Invalid mixer bus state: ${reason}`);
    this.name = "MixerBusStateError";
    Object.setPrototypeOf(this, MixerBusStateError.prototype);
  }
}

/** EQ band gains in decibels (the native BiquadFilterNode `gain` unit). */
export interface BusEQ {
  low?: number;
  mid?: number;
  high?: number;
}

export interface BusCompression {
  /** dB, -100..0. */ threshold?: number;
  /** dB, 0..40. */ knee?: number;
  /** 1..20. */ ratio?: number;
  /** seconds, 0..1. */ attack?: number;
  /** seconds, 0..1. */ release?: number;
}

export interface BusDryWet {
  /** Linear dry gain, 0..1. */ dry?: number;
  /** Linear wet gain, 0..1. */ wet?: number;
}

export interface BusOptions {
  /** Linear output gain; default 1. */
  gain?: number;
  /** Where the bus output connects; default is the context destination. */
  destination?: AudioNodeLike;
  eq?: BusEQ;
  compression?: BusCompression;
  dryWet?: BusDryWet;
  /** Caller-supplied impulse response for the ConvolverNode wet send. */
  ir?: AudioBufferLike;
}

export interface MixerBusStatus {
  readonly name: string;
  readonly gain: number;
  readonly eq: Readonly<{ low: number; mid: number; high: number }>;
  readonly compression: Readonly<BusCompression>;
  readonly compressionEnabled: boolean;
  readonly dry: number;
  readonly wet: number;
  readonly sendCount: number;
  readonly hasIR: boolean;
  readonly capabilities: Readonly<{
    eq: boolean;
    compression: boolean;
    convolver: boolean;
    bufferCreation: boolean;
  }>;
  readonly disposed: boolean;
}

export interface MixerBus {
  readonly name: string;
  /** Input node: sources connect here instead of directly to the master. */
  readonly input: GainNodeLike;
  /** Output node, after EQ/compression/dry-wet and bus gain. */
  readonly output: GainNodeLike;
  connect(dest: AudioNodeLike): void;
  setGain(gain: number): void;
  setEQ(bands: BusEQ): void;
  setCompression(cfg: BusCompression | null): void;
  setSend(bus: MixerBus, gain: number): void;
  setDryWet(dry: number, wet: number): void;
  getStatus(): MixerBusStatus;
  dispose(): void;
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

interface MixerContextLike extends AudioContextLike {
  createBiquadFilter?(): BiquadNodeLike;
  createDynamicsCompressor?(): CompressorNodeLike;
  createConvolver?(): ConvolverNodeLike;
  createBuffer?(channels: number, length: number, sampleRate: number): WritableAudioBufferLike;
}

function param(node: object, key: string): AudioParamLike {
  const value = (node as unknown as Record<string, unknown>)[key];
  if (!value || typeof (value as AudioParamLike).value !== "number") {
    throw new MixerBusCapabilityError(key, `node does not expose a usable ${key} AudioParam`);
  }
  return value as AudioParamLike;
}

function writeParam(target: AudioParamLike | undefined, value: number, label: string): void {
  if (!target) throw new MixerBusCapabilityError(label, "AudioParam is missing");
  if (typeof target.setValueAtTime === "function") target.setValueAtTime(value, 0);
  else target.value = value;
}

function checkFinite(value: number | undefined, fallback: number, label: string, min: number, max: number): number {
  const next = value ?? fallback;
  if (typeof next !== "number" || !Number.isFinite(next) || next < min || next > max) {
    throw new RangeError(`${label} must be a finite number in [${min}, ${max}]`);
  }
  return next;
}

function checkLinearGain(value: number | undefined, fallback: number, label: string): number {
  const next = value ?? fallback;
  if (typeof next !== "number" || !Number.isFinite(next) || next < 0) {
    throw new RangeError(`${label} must be a finite non-negative number`);
  }
  return next;
}

function describeIR(ir: AudioBufferLike | undefined): boolean {
  return !!ir && typeof ir.duration === "number" && Number.isFinite(ir.duration) && ir.duration > 0;
}

/** Generate a short deterministic decaying IR on a real AudioBuffer.
 *  Used only when the caller did not supply an IR and the context can create
 *  buffers; it is never presented as a measured room impulse response. */
function makeFallbackIR(ctx: MixerContextLike): WritableAudioBufferLike | undefined {
  if (typeof ctx.createBuffer !== "function") return undefined;
  const rate = ctx.sampleRate > 0 ? ctx.sampleRate : 48000;
  const length = Math.max(1, Math.floor(rate * 0.12));
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer?.getChannelData?.(0);
  if (!data || typeof data.length !== "number") return undefined;
  let seed = 0x2f6e2b1;
  for (let i = 0; i < data.length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = (seed / 0xffffffff) * 2 - 1;
    data[i] = noise * Math.exp((-6 * i) / data.length);
  }
  return buffer;
}

class MixerBusImpl implements MixerBus {
  readonly name: string;
  readonly input: GainNodeLike;
  readonly output: GainNodeLike;

  private readonly ctx: MixerContextLike;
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
  private readonly canCreateBuffer: boolean;
  private eqValues = { low: 0, mid: 0, high: 0 };
  private compressionValues: BusCompression = { threshold: 0, knee: 0, ratio: 1, attack: 0, release: 0 };
  private compressionEnabled = false;
  private gain: number;
  private dry: number;
  private wet: number;
  private hasIR: boolean;
  private disposed = false;

  constructor(ctx: MixerContextLike, name: string, options: BusOptions) {
    if (!ctx || typeof ctx.createGain !== "function") {
      throw new MixerBusCapabilityError("createGain", "the supplied context cannot create gain nodes");
    }
    if (typeof name !== "string" || name.length === 0) throw new TypeError("bus name must be a non-empty string");
    this.ctx = ctx;
    this.name = name;
    this.canCreateBuffer = typeof ctx.createBuffer === "function";

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.wetReturn = ctx.createGain();
    if (!this.input?.gain || !this.output?.gain || !this.dryGain?.gain || !this.wetGain?.gain || !this.wetReturn?.gain) {
      throw new MixerBusCapabilityError("createGain", "createGain() returned nodes without a usable gain AudioParam");
    }

    this.low = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    this.mid = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    this.high = typeof ctx.createBiquadFilter === "function" ? ctx.createBiquadFilter() : null;
    this.compressor = typeof ctx.createDynamicsCompressor === "function" ? ctx.createDynamicsCompressor() : null;
    this.convolver = typeof ctx.createConvolver === "function" ? ctx.createConvolver() : null;

    if (this.low) {
      this.low.type = "lowshelf";
      writeParam(this.low.frequency, 250, "low EQ frequency");
    }
    if (this.mid) {
      this.mid.type = "peaking";
      writeParam(this.mid.frequency, 1000, "mid EQ frequency");
      writeParam(this.mid.Q, 0.7, "mid EQ Q");
    }
    if (this.high) {
      this.high.type = "highshelf";
      writeParam(this.high.frequency, 4000, "high EQ frequency");
    }

    // Build the real node chain: input -> compressor -> low -> mid -> high ->
    // (dry gain | wet gain -> convolver -> wet return) -> output -> destination.
    let tail: AudioNodeLike = this.input;
    if (this.compressor) {
      tail.connect(this.compressor);
      tail = this.compressor;
    }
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

    this.gain = checkLinearGain(options.gain, 1, "bus gain");
    writeParam(this.output.gain, this.gain, "bus gain");
    const dryWet = options.dryWet ?? {};
    this.dry = checkFinite(dryWet.dry, 1, "dry", 0, 1);
    this.wet = checkFinite(dryWet.wet, 0, "wet", 0, 1);
    writeParam(this.dryGain.gain, this.dry, "dry gain");
    writeParam(this.wetGain.gain, this.convolver ? this.wet : 0, "wet gain");

    this.hasIR = describeIR(options.ir);
    if (this.hasIR && this.convolver && options.ir) this.convolver.buffer = options.ir;
    else if (this.convolver && this.wet > 0 && !this.hasIR) {
      const generated = makeFallbackIR(ctx);
      if (generated) {
        this.convolver.buffer = generated;
        this.hasIR = true;
      }
    }
    if (this.wet > 0 && !this.convolver) {
      throw new MixerBusCapabilityError("ConvolverNode", "createConvolver() is unavailable; wet send cannot be routed");
    }
    if (this.wet > 0 && !this.hasIR) {
      throw new MixerBusCapabilityError("convolver.buffer", "no caller-supplied IR and the context cannot create one");
    }

    if (options.eq) this.setEQ(options.eq);
    if (options.compression) this.setCompression(options.compression);

    const destination = options.destination ?? ctx.destination;
    if (!destination) throw new MixerBusCapabilityError("destination", "context has no destination node");
    this.output.connect(destination);
    this.connections.push(destination);
  }

  private assertOpen(): void {
    if (this.disposed) throw new MixerBusStateError(`bus "${this.name}" is disposed`);
  }

  connect(dest: AudioNodeLike): void {
    this.assertOpen();
    if (!dest || typeof dest.connect !== "function") throw new TypeError("destination must be an audio node");
    this.output.connect(dest);
    this.connections.push(dest);
  }

  setGain(gain: number): void {
    this.assertOpen();
    const next = checkLinearGain(gain, 1, "bus gain");
    writeParam(this.output.gain, next, "bus gain");
    this.gain = next;
  }

  setEQ(bands: BusEQ): void {
    this.assertOpen();
    if (!bands || typeof bands !== "object") throw new TypeError("EQ bands must be an object");
    if (!this.low || !this.mid || !this.high) {
      throw new MixerBusCapabilityError("BiquadFilterNode", "createBiquadFilter() is unavailable on this context");
    }
    const low = checkFinite(bands.low, this.eqValues.low, "low EQ", -40, 40);
    const mid = checkFinite(bands.mid, this.eqValues.mid, "mid EQ", -40, 40);
    const high = checkFinite(bands.high, this.eqValues.high, "high EQ", -40, 40);
    writeParam(param(this.low, "gain"), low, "low EQ gain");
    writeParam(param(this.mid, "gain"), mid, "mid EQ gain");
    writeParam(param(this.high, "gain"), high, "high EQ gain");
    this.eqValues = { low, mid, high };
  }

  setCompression(cfg: BusCompression | null): void {
    this.assertOpen();
    const active = cfg !== null;
    if (active && (!cfg || typeof cfg !== "object")) throw new TypeError("compression must be a config object or null");
    if (active && !this.compressor) {
      throw new MixerBusCapabilityError("DynamicsCompressorNode", "createDynamicsCompressor() is unavailable on this context");
    }
    const next: BusCompression = active ? {
      threshold: checkFinite(cfg!.threshold, -24, "threshold", -100, 0),
      knee: checkFinite(cfg!.knee, 30, "knee", 0, 40),
      ratio: checkFinite(cfg!.ratio, 4, "ratio", 1, 20),
      attack: checkFinite(cfg!.attack, 0.003, "attack", 0, 1),
      release: checkFinite(cfg!.release, 0.25, "release", 0, 1),
    } : { threshold: 0, knee: 0, ratio: 1, attack: 0, release: 0 };
    if (this.compressor) {
      writeParam(param(this.compressor, "threshold"), next.threshold!, "compressor threshold");
      writeParam(param(this.compressor, "knee"), next.knee!, "compressor knee");
      writeParam(param(this.compressor, "ratio"), next.ratio!, "compressor ratio");
      writeParam(param(this.compressor, "attack"), next.attack!, "compressor attack");
      writeParam(param(this.compressor, "release"), next.release!, "compressor release");
    }
    this.compressionValues = next;
    this.compressionEnabled = active;
  }

  setSend(bus: MixerBus, gain: number): void {
    this.assertOpen();
    if (!bus || !bus.input || typeof bus.input.connect !== "function") {
      throw new TypeError("send target must be a MixerBus");
    }
    const sendGain = checkLinearGain(gain, 0, "send gain");
    const existing = this.sends.get(bus);
    if (existing) {
      existing.disconnect?.();
      this.sends.delete(bus);
    }
    if (sendGain === 0) return;
    const node = this.ctx.createGain();
    if (!node || typeof node.connect !== "function" || !node.gain) {
      throw new MixerBusCapabilityError("createGain", "send gain node is not usable");
    }
    writeParam(node.gain, sendGain, "send gain");
    this.output.connect(node);
    node.connect(bus.input);
    this.sends.set(bus, node);
  }

  setDryWet(dry: number, wet: number): void {
    this.assertOpen();
    const nextDry = checkFinite(dry, 1, "dry", 0, 1);
    const nextWet = checkFinite(wet, 0, "wet", 0, 1);
    if (nextWet > 0 && !this.convolver) {
      throw new MixerBusCapabilityError("ConvolverNode", "createConvolver() is unavailable on this context");
    }
    if (nextWet > 0 && !this.hasIR) {
      const generated = makeFallbackIR(this.ctx);
      if (!generated) {
        throw new MixerBusCapabilityError("convolver.buffer", "no IR is available for a non-zero wet send");
      }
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
        bufferCreation: this.canCreateBuffer,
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

/** Create a mixer bus backed exclusively by real Web Audio nodes.
 *  The context is supplied by the caller; this function never constructs one. */
export function createMixerBus(
  ctx: AudioContextLike,
  name: string,
  options: BusOptions = {},
): MixerBus {
  return new MixerBusImpl(ctx as MixerContextLike, name, options);
}
