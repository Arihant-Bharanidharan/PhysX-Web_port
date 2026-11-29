/** `physx-web/audio` — optional positional audio over the Web Audio platform API.
 *
 * No third-party audio engine, no network fetch, no mandatory server: sounds are
 * caller-supplied `AudioBuffer`-like values and the AudioContext is either
 * injected or taken from the host global. Every capability that is absent fails
 * closed with a typed error; no success is fabricated. The registry here is
 * advisory — physics bodies and their stable handles stay authoritative.
 */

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
  positionX?: AudioParamLike;
  positionY?: AudioParamLike;
  positionZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
}

export interface AudioBufferLike {
  readonly duration: number;
  readonly numberOfChannels: number;
  [key: string]: unknown;
}

export interface BufferSourceNodeLike extends AudioNodeLike {
  buffer?: AudioBufferLike;
  loop?: boolean;
  onended?: (() => void) | null;
  start(when?: number): void;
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
}

export interface SpatialAudio {
  registerSound(id: string, buffer: AudioBufferLike): void;
  unregisterSound(id: string): boolean;
  addSource(desc: SpatialSourceDesc): AudioSourceHandle;
  removeSource(handle: AudioSourceHandle): boolean;
  setSourcePosition(handle: AudioSourceHandle, position: AudioVec3): void;
  setSourceVolume(handle: AudioSourceHandle, volume: number): void;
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
}

interface VoiceRecord {
  readonly node: BufferSourceNodeLike;
  readonly sourceId: number;
}

function setParam(param: AudioParamLike | undefined, value: number, time: number): void {
  if (!param) return;
  if (typeof param.setValueAtTime === "function") param.setValueAtTime(value, time);
  else param.value = value;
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
    panner.distanceModel = "inverse";
    panner.refDistance = desc.refDistance ?? 1;
    panner.maxDistance = desc.maxDistance ?? 10000;
    panner.rolloffFactor = desc.rolloffFactor ?? 1;
    const position = checkVec3(desc.position ?? [0, 0, 0], "position");
    const volume = checkVolume(desc.volume, 1);
    setPannerPosition(panner, position);
    setParam(gain.gain, volume, this.ctx.currentTime);
    panner.connect(gain);
    gain.connect(this.master);

    const id = this.nextSourceId++;
    const handle: AudioSourceHandle = Object.freeze({ id, generation: 1, kind: "spatial-source" as const });
    this.sources.set(id, {
      handle, label: desc.id ?? desc.soundId, soundId: desc.soundId, gain, panner,
      position, volume, loop: desc.loop === true,
    });
    return handle;
  }

  removeSource(handle: AudioSourceHandle): boolean {
    if (!handle || !Number.isInteger(handle.id)) throw new TypeError("invalid audio source handle");
    const record = this.sources.get(handle.id);
    if (!record || record.handle.generation !== handle.generation) return false;
    for (const [voiceId, voice] of this.voices) {
      if (voice.sourceId !== record.handle.id) continue;
      if (typeof voice.node.stop === "function") voice.node.stop(this.ctx.currentTime);
      this.voices.delete(voiceId);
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
    const buffer = this.sounds.get(record.soundId);
    if (!buffer) { this.droppedEvents += 1; return null; }
    const node = this.ctx.createBufferSource();
    if (!node || typeof node.start !== "function" || typeof node.connect !== "function") {
      throw new AudioCapabilityError("bufferSource", "createBufferSource() did not return a usable node");
    }
    node.buffer = buffer;
    node.loop = record.loop;
    const id = this.nextVoiceId++;
    node.onended = () => { this.voices.delete(id); };
    node.connect(record.panner);
    node.start(this.ctx.currentTime);
    this.voices.set(id, { node, sourceId: record.handle.id });
    this.playedVoices += 1;
    return id;
  }

  stop(voiceId: number): boolean {
    this.assertOpen();
    const voice = this.voices.get(voiceId);
    if (!voice) return false;
    if (typeof voice.node.stop === "function") voice.node.stop(this.ctx.currentTime);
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
      if (typeof voice.node.stop === "function") voice.node.stop(this.ctx.currentTime);
      this.voices.delete(voiceId);
    }
    for (const record of this.sources.values()) {
      try { record.panner.disconnect?.(); } catch { /* ignore */ }
      try { record.gain.disconnect?.(); } catch { /* ignore */ }
    }
    try { this.master.disconnect?.(); } catch { /* ignore */ }
    await this.ctx.close();
    this.state = "closed";
  }

  getStatus(): SpatialAudioStatus {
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
      activeVoices: this.voices.size,
      playedVoices: this.playedVoices,
      droppedEvents: this.droppedEvents,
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
