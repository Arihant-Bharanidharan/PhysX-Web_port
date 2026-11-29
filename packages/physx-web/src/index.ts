/** `physx-web` — SIMPLE entry point.
 *
 * Five-minute API: discover backends, create one session, add bodies, step.
 * Every backend is real (WebGPU / scalar WASM / injected native host); there is
 * no JavaScript physics fallback anywhere in this package.
 */

export { VERSION as version } from "./version.js";
export { discoverBackends } from "./discovery.js";
export { getCapabilities } from "./capabilities.js";
export { BackendUnavailableError, CapabilityError, StaleHandleError } from "./errors.js";
export type * from "./types.js";

import { discoverBackends, selectBackend } from "./discovery.js";
import { BackendUnavailableError } from "./errors.js";
import { createNativeSession } from "./native-session.js";
import { createWasmSession } from "./wasm-runtime.js";
import { createWebGPUSession } from "./webgpu-session.js";
import type { BackendSelection, PhysicsOptions, PhysicsSession } from "./types.js";

/** Create a physics session using one real backend.
 *
 *  - `auto` (default) prefers WebGPU, then WASM; the chosen backend is reported
 *    on `session.backendDetail` (never a silent downgrade).
 *  - explicit `webgpu` / `wasm` / `native` selections fail closed when the
 *    backend is unavailable.
 *  - `native` requires an injected `nativeHost`; it is never auto-launched.
 */
export async function createPhysics(options: PhysicsOptions = {}): Promise<PhysicsSession> {
  const selection: BackendSelection = options.backend ?? "auto";
  if (selection === "native" && !(options.nativeHost && options.nativeHost.kind === "native-cuda")) {
    throw new BackendUnavailableError(
      "native",
      "an injected nativeHost with kind 'native-cuda' is required; never auto-launched",
    );
  }
  const reports = await discoverBackends();
  const detail = selectBackend(
    selection,
    reports,
    Boolean(options.nativeHost && options.nativeHost.kind === "native-cuda"),
  );

  switch (detail.kind) {
    case "webgpu":
      return createWebGPUSession(detail, options);
    case "cpu-wasm":
      return createWasmSession(detail, options);
    case "native-cuda":
      return createNativeSession(detail, options);
    default:
      throw new BackendUnavailableError(selection, `unsupported backend kind: ${String(detail.kind)}`);
  }
}
