/** Stable, generation-checked handles shared by every backend session.
 *
 * IDs are monotonically increasing — an id is never recycled — and each entry
 * carries a generation that is bumped on destruction. A handle produced by a
 * destroyed body (or by a different session) therefore always fails validation
 * with `StaleHandleError` instead of silently addressing a live body.
 */

import { StaleHandleError } from "./errors.js";
import type { BodyHandle, CheckpointHandle } from "./types.js";

interface Entry<T> {
  readonly id: number;
  readonly generation: number;
  readonly kind: string;
  readonly value: T;
  live: boolean;
}

// A generation identifies its owning table as well as the lifetime of a
// handle. Numeric ids remain local to each table and may be serialized.
let nextTableGeneration = 1;
function allocateTableGeneration(): number {
  if (!Number.isSafeInteger(nextTableGeneration)) throw new RangeError("handle table generation exhausted");
  return nextTableGeneration++;
}

export class HandleTable<T> {
  private readonly entries = new Map<number, Entry<T>>();
  private nextId = 1;
  private readonly tableGeneration = allocateTableGeneration();
  private revisionValue = 0;

  get revision(): number { return this.revisionValue; }

  /** Create a new handle around an opaque backend value. */
  create(value: T, kind: string): BodyHandle {
    const id = this.nextId++;
    const entry: Entry<T> = { id, generation: this.tableGeneration, kind, value, live: true };
    this.entries.set(id, entry);
    this.revisionValue++;
    return Object.freeze({ id, generation: entry.generation, kind });
  }

  /** Validate a caller-supplied handle and return its opaque value. */
  get(handle: BodyHandle): T {
    const entry = this.entries.get(handle.id);
    if (!entry || !entry.live || entry.generation !== handle.generation || entry.kind !== handle.kind) {
      const expected = entry ? (entry.live ? entry.generation : entry.generation + 1) : -1;
      throw new StaleHandleError(handle.id, handle.generation, expected, handle.kind || "body");
    }
    return entry.value;
  }

  /** Validate without returning a value (used by editor mutations). */
  validate(handle: BodyHandle): void {
    this.get(handle);
  }

  /** Destroy a body. Rejects stale handles. */
  remove(handle: BodyHandle): T {
    const entry = this.entries.get(handle.id);
    if (!entry || !entry.live || entry.generation !== handle.generation || entry.kind !== handle.kind) {
      const expected = entry ? (entry.live ? entry.generation : entry.generation + 1) : -1;
      throw new StaleHandleError(handle.id, handle.generation, expected, handle.kind || "body");
    }
    entry.live = false;
    this.entries.delete(handle.id);
    this.revisionValue++;
    return entry.value;
  }

  /** All live opaque values, in creation order. */
  values(): T[] {
    const out: T[] = [];
    for (const entry of this.entries.values()) if (entry.live) out.push(entry.value);
    return out;
  }

  /** All live handles, in creation order. */
  handles(): BodyHandle[] {
    const out: BodyHandle[] = [];
    for (const entry of this.entries.values()) {
      if (entry.live) out.push(Object.freeze({ id: entry.id, generation: entry.generation, kind: entry.kind }));
    }
    return out;
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.revisionValue++;
  }

  /** Full live-entry snapshot, used by the editor's undo/redo stack. */
  snapshot(): Array<{ id: number; generation: number; kind: string; value: T }> {
    const out: Array<{ id: number; generation: number; kind: string; value: T }> = [];
    for (const entry of this.entries.values()) {
      if (entry.live) out.push({ id: entry.id, generation: entry.generation, kind: entry.kind, value: entry.value });
    }
    return out;
  }

  /** Restore ids and values under this table's generation. Snapshots from the
   * same table keep valid handles; imported documents cannot import ownership. */
  restore(entries: Array<{ id: number; generation: number; kind: string; value: T }>): void {
    this.entries.clear();
    this.revisionValue++;
    for (const entry of entries) {
      this.entries.set(entry.id, {
        id: entry.id, generation: this.tableGeneration, kind: entry.kind, value: entry.value, live: true,
      });
      if (entry.id >= this.nextId) this.nextId = entry.id + 1;
    }
  }
}

/** Checkpoint handles use the same monotonic/generation discipline. */
export class CheckpointTable {
  private readonly entries = new Map<number, { generation: number; value: unknown; live: boolean }>();
  private nextId = 1;
  private readonly tableGeneration = allocateTableGeneration();

  create(value: unknown): CheckpointHandle {
    const id = this.nextId++;
    this.entries.set(id, { generation: this.tableGeneration, value, live: true });
    return Object.freeze({ id, generation: this.tableGeneration });
  }

  get(handle: CheckpointHandle): unknown {
    const entry = this.entries.get(handle.id);
    if (!entry || !entry.live || entry.generation !== handle.generation) {
      const expected = entry ? (entry.live ? entry.generation : entry.generation + 1) : -1;
      throw new StaleHandleError(handle.id, handle.generation, expected, "checkpoint");
    }
    return entry.value;
  }

  clear(): void {
    this.entries.clear();
  }
}
