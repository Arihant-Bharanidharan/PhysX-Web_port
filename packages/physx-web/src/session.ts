/** `createPhysics` — the single real backend session factory.
 *
 * Extracted from `index.ts` so the unified `PhysX` facade and the SIMPLE entry
 * share one implementation without an ESM import cycle. Behaviour is byte-for-
 * byte unchanged from the M31 entry point; no JavaScript physics fallback.
 */

import { discoverBackends, selectBackend } from "./discovery.js";
import { BackendUnavailableError } from "./errors.js";
import { createNativeSession } from "./native-session.js";
import { createWasmSession } from "./wasm-runtime.js";
import { createWebGPUSession } from "./webgpu-session.js";
import type { BackendSelection, PhysicsOptions, PhysicsSession } from "./types.js";

async function nativeOptions(options: PhysicsOptions, selection: BackendSelection): Promise<PhysicsOptions> {
  if (selection !== "native" || options.nativeHost) return options;
  const scope = globalThis as { process?: { versions?: { node?: string } } };
  if (typeof scope.process?.versions?.node !== "string") return options;
  const loader = await import("./node-native-host.js");
  const nativeHost = await loader.loadPackagedNativeHost();
  return nativeHost ? { ...options, nativeHost } : options;
}

/** Create a physics session using one real backend.
 *
 *  - `auto` (default) prefers WebGPU, then WASM; the chosen backend is reported
 *    on `session.backendDetail` (never a silent downgrade).
 *  - explicit `webgpu` / `wasm` / `native` selections fail closed when the
 *    backend is unavailable.
 *  - Node `native` uses the packaged Node-API bridge when present. It never
 *    downloads or executes an external process. A supplied `nativeHost` wins.
 */
export async function createPhysics(options: PhysicsOptions = {}): Promise<PhysicsSession> {
  const selection: BackendSelection = options.backend ?? "auto";
  const resolvedOptions = await nativeOptions(options, selection);
  if (selection === "native" && !resolvedOptions.nativeHost) {
    throw new BackendUnavailableError("native", "no packaged Node-API addon or supplied nativeHost is available");
  }
  const reports = await discoverBackends();
  const detail = selectBackend(
    selection,
    reports,
    Boolean(resolvedOptions.nativeHost),
  );

  switch (detail.kind) {
    case "webgpu":
      return createWebGPUSession(detail, options);
    case "cpu-wasm":
      return createWasmSession(detail, options);
    case "native-cuda":
    case "native-cpu":
      return createNativeSession(detail, resolvedOptions);
    default:
      throw new BackendUnavailableError(selection, `unsupported backend kind: ${String(detail.kind)}`);
  }
}
