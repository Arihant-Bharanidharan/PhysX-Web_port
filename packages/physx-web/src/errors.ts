/** Public error classes. Every failure to satisfy an explicit backend request
 *  or an unverified capability must surface through one of these, never as a
 *  silent CPU downgrade or a JS physics fallback. */

import type { BackendSelection } from "./types.js";

export class BackendUnavailableError extends Error {
  readonly selection: BackendSelection | undefined;
  readonly reason: string | undefined;

  constructor(selection?: BackendSelection, reason?: string) {
    const suffix = reason ? `: ${reason}` : "";
    super(`Backend "${selection ?? "unknown"}" is unavailable${suffix}. No silent downgrade was performed.`);
    this.name = "BackendUnavailableError";
    this.selection = selection;
    this.reason = reason;
    Object.setPrototypeOf(this, BackendUnavailableError.prototype);
  }
}

export class CapabilityError extends Error {
  readonly capability: string | undefined;

  constructor(capability?: string, detail?: string) {
    const what = capability ? `Capability "${capability}"` : "Capability";
    super(detail ? `${what} is not available: ${detail}` : `${what} is not available on the selected backend.`);
    this.name = "CapabilityError";
    this.capability = capability;
    Object.setPrototypeOf(this, CapabilityError.prototype);
  }
}

export class StaleHandleError extends Error {
  readonly id: number;
  readonly generation: number;
  readonly expected: number;

  constructor(id: number, generation: number, expected: number, label = "handle") {
    super(`${label} ${id} has generation ${generation}; expected ${expected} (stale or foreign handle).`);
    this.name = "StaleHandleError";
    this.id = id;
    this.generation = generation;
    this.expected = expected;
    Object.setPrototypeOf(this, StaleHandleError.prototype);
  }
}
