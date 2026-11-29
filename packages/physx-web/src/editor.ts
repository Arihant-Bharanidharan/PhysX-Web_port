/** `physx-web/editor` — synchronous transactional document adapter over an
 *  asynchronous real physics session. Authoring is document-local (stable,
 *  generation-checked handles); simulation and timeline data come only from the
 *  chosen backend's real step/checkpoint/serialize operations. */

export * from "./index.js";

import { CapabilityError, StaleHandleError } from "./errors.js";
import { HandleTable } from "./handles.js";
import { createPhysics } from "./index.js";
import type {
  BodyDesc,
  BodyHandle,
  CheckpointHandle,
  EditorDocument,
  PhysicsOptions,
  PhysicsSession,
} from "./types.js";

export interface EditorAdapter {
  readonly generation: number;
  readonly document: EditorDocument;
  createBody(desc: BodyDesc): BodyHandle;
  destroyBody(handle: BodyHandle): void;
  updateBody(handle: BodyHandle, patch: Partial<BodyDesc>): void;
  bulkCreateBodies(descs: BodyDesc[]): BodyHandle[];
  bulkDestroyBodies(handles: BodyHandle[]): void;
  beginTransaction(label: string): void;
  commitTransaction(): void;
  rollbackTransaction(): void;
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  seek(frame: number): Promise<void>;
  replay(fromFrame: number, toFrame: number): Promise<void>;
  bake(fromFrame: number, toFrame: number): Promise<Uint8Array>;
  serialize(): EditorDocument;
  load(document: EditorDocument): void;
  onGenerationChange(listener: (generation: number) => void): () => void;
  dispose(): Promise<void>;
}

type Shape = "box" | "sphere" | "capsule" | "plane";
interface BodyRecord { desc: BodyDesc; shape: Shape }
type HandleSnapshot = ReturnType<HandleTable<BodyRecord>["snapshot"]>;
interface EditorState { handles: HandleSnapshot; generation: number; frame: number }
interface UndoEntry { before: EditorState; after: EditorState }
interface Transaction { label: string; before: EditorState }

function inferShape(desc: BodyDesc): Shape {
  if (desc.halfExtents) return "box";
  if (desc.halfHeight !== undefined) return "capsule";
  return "sphere";
}

function cloneDesc(desc: BodyDesc): BodyDesc {
  const out: BodyDesc = { ...desc };
  if (desc.position) out.position = [...desc.position];
  if (desc.rotation) out.rotation = [...desc.rotation];
  if (desc.halfExtents) out.halfExtents = [...desc.halfExtents];
  return out;
}

class EditorAdapterImpl implements EditorAdapter {
  private readonly session: PhysicsSession;
  private readonly handles = new HandleTable<BodyRecord>();
  private readonly checkpoints = new Map<number, CheckpointHandle>();
  private readonly materialized = new Map<number, BodyHandle>();
  private readonly undoStack: UndoEntry[] = [];
  private readonly redoStack: UndoEntry[] = [];
  private readonly listeners = new Set<(generation: number) => void>();
  private readonly createdAt: string;

  private currentGeneration = 1;
  private frame = 0;
  private materializedDirty = true;
  private disposedFlag = false;
  private transaction: Transaction | null = null;

  constructor(session: PhysicsSession) {
    this.session = session;
    this.createdAt = new Date().toISOString();
  }

  get generation(): number { return this.currentGeneration; }
  get document(): EditorDocument { return this.serialize(); }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  private notify(): void {
    for (const listener of this.listeners) listener(this.currentGeneration);
  }

  private touch(): void {
    this.materializedDirty = true;
  }

  private snapshotState(): EditorState {
    return { handles: this.handles.snapshot(), generation: this.currentGeneration, frame: this.frame };
  }

  private restoreState(state: EditorState): void {
    const previous = this.currentGeneration;
    this.handles.restore(state.handles);
    this.currentGeneration = state.generation;
    this.frame = state.frame;
    this.touch();
    if (previous !== this.currentGeneration) this.notify();
  }

  createBody(desc: BodyDesc): BodyHandle {
    const record: BodyRecord = { desc: cloneDesc(desc ?? {}), shape: inferShape(desc ?? {}) };
    const handle = this.handles.create(record, "body");
    this.touch();
    return handle;
  }

  destroyBody(handle: BodyHandle): void {
    this.handles.remove(handle);
    this.touch();
  }

  updateBody(handle: BodyHandle, patch: Partial<BodyDesc>): void {
    const record = this.handles.get(handle);
    record.desc = cloneDesc({ ...record.desc, ...patch });
    record.shape = inferShape(record.desc);
    this.touch();
  }

  bulkCreateBodies(descs: BodyDesc[]): BodyHandle[] {
    if (!Array.isArray(descs)) throw new TypeError("bulkCreateBodies expects an array");
    return descs.map((desc) => this.createBody(desc));
  }

  bulkDestroyBodies(handles: BodyHandle[]): void {
    if (!Array.isArray(handles)) throw new TypeError("bulkDestroyBodies expects an array");
    for (const handle of handles) this.handles.validate(handle);
    for (const handle of handles) this.handles.remove(handle);
    if (handles.length) this.touch();
  }

  beginTransaction(label: string): void {
    if (this.transaction) throw new Error(`transaction "${this.transaction.label}" is already active`);
    this.transaction = { label, before: this.snapshotState() };
  }

  commitTransaction(): void {
    if (!this.transaction) throw new Error("no active transaction to commit");
    const { before } = this.transaction;
    this.transaction = null;
    const after = this.snapshotState();
    const changed = JSON.stringify(before.handles) !== JSON.stringify(after.handles);
    if (changed) {
      this.currentGeneration += 1;
      after.generation = this.currentGeneration;
      this.notify();
    }
    this.undoStack.push({ before, after });
    this.redoStack.length = 0;
  }

  rollbackTransaction(): void {
    if (!this.transaction) throw new Error("no active transaction to roll back");
    const { before } = this.transaction;
    this.transaction = null;
    this.restoreState(before);
  }

  undo(): void {
    if (this.transaction) throw new Error("cannot undo while a transaction is active");
    const entry = this.undoStack.pop();
    if (!entry) return;
    this.restoreState(entry.before);
    this.redoStack.push(entry);
  }

  redo(): void {
    if (this.transaction) throw new Error("cannot redo while a transaction is active");
    const entry = this.redoStack.pop();
    if (!entry) return;
    this.restoreState(entry.after);
    this.undoStack.push(entry);
  }

  serialize(): EditorDocument {
    const bodies = this.handles.handles().map((handle) => ({
      handle,
      desc: cloneDesc(this.handles.get(handle).desc),
      shape: this.handles.get(handle).shape,
    }));
    return {
      format: "physx-web-editor",
      version: 1,
      createdAt: this.createdAt,
      scene: { generation: this.currentGeneration, bodies },
      timeline: { frame: this.frame, checkpointFrames: Array.from(this.checkpoints.keys()).sort((a, b) => a - b) },
    };
  }

  load(document: EditorDocument): void {
    if (!document || document.format !== "physx-web-editor") {
      throw new TypeError("load() expects a physx-web-editor document");
    }
    if (document.version !== 1) {
      throw new CapabilityError(
        "editor.document.version",
        `unsupported editor document version ${String(document.version)}`,
      );
    }
    const scene = document.scene as {
      generation?: number;
      bodies?: Array<{ handle: BodyHandle; desc: BodyDesc; shape?: Shape }>;
    };
    const timeline = document.timeline as { frame?: number } | undefined;
    const bodies = Array.isArray(scene?.bodies) ? scene.bodies : [];
    const seen = new Set<number>();
    const entries = bodies.map((body) => {
      const id = body?.handle?.id;
      if (!Number.isInteger(id) || id < 1 || seen.has(id)) {
        throw new TypeError("editor document contains an invalid or duplicate body handle id");
      }
      seen.add(id);
      const desc = cloneDesc(body.desc ?? {});
      return {
        id,
        generation: body.handle.generation,
        kind: body.handle.kind || "body",
        value: { desc, shape: body.shape ?? inferShape(desc) },
      };
    });
    this.handles.restore(entries);
    this.currentGeneration = Math.max(this.currentGeneration, scene?.generation ?? 0) + 1;
    this.frame = Number.isInteger(timeline?.frame) && (timeline?.frame ?? -1) >= 0 ? timeline!.frame! : 0;
    this.checkpoints.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.transaction = null;
    this.touch();
    this.notify();
  }

  onGenerationChange(listener: (generation: number) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private async addSessionBody(record: BodyRecord): Promise<BodyHandle> {
    const desc = record.desc;
    switch (record.shape) {
      case "box": return this.session.addBox(desc);
      case "capsule": return this.session.addCapsule(desc);
      case "plane": return this.session.addGroundPlane(desc);
      default: return this.session.addSphere({ ...desc, radius: desc.radius ?? 1 });
    }
  }

  /** Materialise the current document into the real backend session. */
  private async materialize(): Promise<void> {
    for (const handle of this.materialized.values()) {
      try {
        await this.session.removeBody(handle);
      } catch (error) {
        if (!(error instanceof StaleHandleError)) throw error;
      }
    }
    this.materialized.clear();
    // Re-materialising rebuilds bodies in their initial backend state, but the
    // document may declare a non-zero timeline frame (e.g. after load()). Keep
    // that frame and record this freshly materialised state as its checkpoint;
    // resetting to 0 would silently rewrite the loaded document's timeline.
    this.checkpoints.clear();
    for (const handle of this.handles.handles()) {
      const sessionHandle = await this.addSessionBody(this.handles.get(handle));
      this.materialized.set(handle.id, sessionHandle);
    }
    this.materializedDirty = false;
    await this.recordCheckpoint();
  }

  private async ensureSession(): Promise<void> {
    if (this.disposedFlag) throw new CapabilityError("editor.session", "editor has been disposed");
    if (this.materializedDirty) await this.materialize();
  }

  private async recordCheckpoint(): Promise<void> {
    const checkpoint = await this.session.createCheckpoint();
    this.checkpoints.set(this.frame, checkpoint);
    if (this.checkpoints.size > 4096) {
      const keys = Array.from(this.checkpoints.keys());
      if (keys.length > 1) this.checkpoints.delete(keys[1]);
    }
  }

  private async advanceOneFrame(): Promise<void> {
    await this.session.step();
    this.frame += 1;
    await this.recordCheckpoint();
  }

  async seek(frame: number): Promise<void> {
    await this.ensureSession();
    if (!Number.isInteger(frame) || frame < 0) throw new RangeError("frame must be a non-negative integer");
    if (frame === this.frame) return;
    if (frame < this.frame) {
      const checkpoint = this.checkpoints.get(frame);
      if (!checkpoint) {
        throw new CapabilityError(
          "editor.timeline.rewind",
          `no checkpoint for frame ${frame}; forward-only rewind requires a prior checkpoint`,
        );
      }
      await this.session.restoreCheckpoint(checkpoint);
      this.frame = frame;
      return;
    }
    while (this.frame < frame) await this.advanceOneFrame();
  }

  async replay(fromFrame: number, toFrame: number): Promise<void> {
    if (!Number.isInteger(fromFrame) || !Number.isInteger(toFrame) || fromFrame < 0 || toFrame < fromFrame) {
      throw new RangeError("replay expects 0 <= fromFrame <= toFrame (integers)");
    }
    await this.seek(fromFrame);
    await this.seek(toFrame);
  }

  async bake(fromFrame: number, toFrame: number): Promise<Uint8Array> {
    if (!Number.isInteger(fromFrame) || !Number.isInteger(toFrame) || fromFrame < 0 || toFrame < fromFrame) {
      throw new RangeError("bake expects 0 <= fromFrame <= toFrame (integers)");
    }
    await this.seek(fromFrame);
    const magic = new TextEncoder().encode("PXWB");
    const chunks: Uint8Array[] = [];
    for (let frame = fromFrame; frame <= toFrame; frame += 1) {
      const bytes = await this.session.serialize();
      const header = new Uint8Array(12);
      header.set(magic, 0);
      const view = new DataView(header.buffer);
      view.setUint32(4, frame, true);
      view.setUint32(8, bytes.byteLength, true);
      chunks.push(header, bytes);
      if (frame < toFrame) await this.advanceOneFrame();
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async dispose(): Promise<void> {
    if (this.disposedFlag) return;
    this.disposedFlag = true;
    this.checkpoints.clear();
    this.listeners.clear();
    await this.session.dispose();
  }
}

/** Create an editor adapter on any real backend session. */
export async function createEditor(options: PhysicsOptions = {}): Promise<EditorAdapter> {
  return new EditorAdapterImpl(await createPhysics(options));
}

/* ---- Additive M31.2 composition helpers ---------------------------------
 * These are advisory annotations keyed by the M31 stable-handle registry. The
 * registry, not this metadata, decides whether an entity exists; every access
 * re-validates the handle generation against `adapter.serialize()`.
 */

/** Local structural tuple views (kept local so existing imports stay verbatim). */
type EntityVec3 = readonly number[];
type EntityQuat = readonly number[];

export interface EntityAudioMetadata {
  soundId?: string;
  event?: string;
  volume?: number;
  position?: EntityVec3;
}

export interface EntityNavMetadata {
  agentId?: string;
  area?: string;
  walkable?: boolean;
}

export interface EntityVisualMetadata {
  meshId?: string;
  material?: string;
  visible?: boolean;
  tint?: EntityVec3;
}

/** Advisory composition metadata for one existing registry entity. */
export interface EntityMetadata {
  audio?: EntityAudioMetadata;
  nav?: EntityNavMetadata;
  visual?: EntityVisualMetadata;
}

export interface ComposedEntity {
  readonly handle: BodyHandle;
  readonly generation: number;
  readonly position: EntityVec3 | undefined;
  readonly rotation: EntityQuat | undefined;
  readonly metadata: Readonly<EntityMetadata>;
}

export interface EntityComposerStatus {
  readonly authoritative: "editor-registry";
  readonly generation: number;
  readonly entityCount: number;
  readonly annotatedCount: number;
}

export interface EntityComposer {
  setMetadata(handle: BodyHandle, metadata: EntityMetadata): ComposedEntity;
  updateMetadata(handle: BodyHandle, patch: Partial<EntityMetadata>): ComposedEntity;
  getMetadata(handle: BodyHandle): Readonly<EntityMetadata>;
  clearMetadata(handle: BodyHandle): boolean;
  get(handle: BodyHandle): ComposedEntity;
  list(): readonly ComposedEntity[];
  getStatus(): EntityComposerStatus;
}

interface EntityMetadataEntry { generation: number; metadata: EntityMetadata }

function cloneEntityMetadata(metadata: EntityMetadata): EntityMetadata {
  const out: EntityMetadata = {};
  if (metadata.audio) {
    out.audio = { ...metadata.audio };
    if (metadata.audio.position) out.audio.position = [...metadata.audio.position];
  }
  if (metadata.nav) out.nav = { ...metadata.nav };
  if (metadata.visual) {
    out.visual = { ...metadata.visual };
    if (metadata.visual.tint) out.visual.tint = [...metadata.visual.tint];
  }
  return out;
}

interface SerializedBody { handle: BodyHandle; desc: BodyDesc }

class EntityComposerImpl implements EntityComposer {
  private readonly entries = new Map<number, EntityMetadataEntry>();

  constructor(private readonly adapter: EditorAdapter) {}

  private bodies(): SerializedBody[] {
    const scene = this.adapter.serialize().scene as { bodies?: SerializedBody[] };
    return Array.isArray(scene?.bodies) ? scene.bodies : [];
  }

  private requireBody(handle: BodyHandle): SerializedBody {
    if (!handle || !Number.isInteger(handle.id)) throw new TypeError("expected a valid BodyHandle");
    const found = this.bodies().find((body) => body.handle.id === handle.id);
    const live = found?.handle;
    if (!found || !live || live.generation !== handle.generation || live.kind !== handle.kind) {
      throw new StaleHandleError(handle.id, handle.generation, live?.generation ?? -1, handle.kind || "body");
    }
    return found;
  }

  private compose(body: SerializedBody): ComposedEntity {
    const entry = this.entries.get(body.handle.id);
    const metadata = entry && entry.generation === body.handle.generation ? cloneEntityMetadata(entry.metadata) : {};
    return Object.freeze({
      handle: body.handle,
      generation: body.handle.generation,
      position: body.desc.position ? [...body.desc.position] : undefined,
      rotation: body.desc.rotation ? [...body.desc.rotation] : undefined,
      metadata: Object.freeze(metadata),
    });
  }

  setMetadata(handle: BodyHandle, metadata: EntityMetadata): ComposedEntity {
    const body = this.requireBody(handle);
    if (!metadata || typeof metadata !== "object") throw new TypeError("metadata must be an object");
    const cloned = cloneEntityMetadata(metadata);
    this.entries.set(body.handle.id, { generation: body.handle.generation, metadata: cloned });
    return this.compose(body);
  }

  updateMetadata(handle: BodyHandle, patch: Partial<EntityMetadata>): ComposedEntity {
    const body = this.requireBody(handle);
    if (!patch || typeof patch !== "object") throw new TypeError("patch must be an object");
    const current = this.entries.get(body.handle.id);
    const base = current && current.generation === body.handle.generation ? current.metadata : {};
    const merged: EntityMetadata = {
      audio: patch.audio ? { ...base.audio, ...patch.audio } : base.audio,
      nav: patch.nav ? { ...base.nav, ...patch.nav } : base.nav,
      visual: patch.visual ? { ...base.visual, ...patch.visual } : base.visual,
    };
    this.entries.set(body.handle.id, { generation: body.handle.generation, metadata: merged });
    return this.compose(body);
  }

  getMetadata(handle: BodyHandle): Readonly<EntityMetadata> {
    return Object.freeze(cloneEntityMetadata(this.get(handle).metadata));
  }

  clearMetadata(handle: BodyHandle): boolean {
    const body = this.requireBody(handle);
    return this.entries.delete(body.handle.id);
  }

  get(handle: BodyHandle): ComposedEntity {
    return this.compose(this.requireBody(handle));
  }

  list(): readonly ComposedEntity[] {
    return this.bodies().map((body) => this.compose(body)).sort((a, b) => a.handle.id - b.handle.id);
  }

  getStatus(): EntityComposerStatus {
    const bodies = this.bodies();
    let annotated = 0;
    for (const body of bodies) {
      const entry = this.entries.get(body.handle.id);
      if (entry && entry.generation === body.handle.generation) annotated += 1;
    }
    return {
      authoritative: "editor-registry",
      generation: this.adapter.generation,
      entityCount: bodies.length,
      annotatedCount: annotated,
    };
  }
}

/** Create an advisory metadata composer over an existing editor adapter. */
export function createEntityComposer(adapter: EditorAdapter): EntityComposer {
  if (!adapter || typeof adapter.serialize !== "function") throw new TypeError("createEntityComposer requires an EditorAdapter");
  return new EntityComposerImpl(adapter);
}
