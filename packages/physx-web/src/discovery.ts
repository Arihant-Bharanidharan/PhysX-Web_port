/** Unified backend discovery. The same function is exported from the SIMPLE
 *  entry and the capabilities entry. It probes the real WebGPU backend, reports
 *  WASM runtime presence, and loads the packaged Node-API PhysX host only in
 *  Node. No capability is inferred from docs. */

import { BackendUnavailableError } from "./errors.js";
import { loadModule, VENDOR } from "./loader.js";
import type { WebGPUBackendModule } from "./loader.js";
import type { BackendReport, BackendSelection } from "./types.js";

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function discoverBackends(): Promise<BackendReport[]> {
  const reports: BackendReport[] = [];

  // 1. WebGPU — probe the real vendored backend (never a JS simulation).
  try {
    const module = await loadModule<WebGPUBackendModule>(VENDOR.webgpuBackend);
    const probe = await module.requestWebGPUBackend();
    reports.push({
      kind: "webgpu",
      selection: "webgpu",
      available: probe.available === true,
      reason: probe.available === true ? undefined : (probe.unavailableReason ?? "WebGPU adapter unavailable."),
      capabilities: {
        backend: "webgpu",
        available: probe.available === true,
        physicsFeatures: probe.physicsFeatures ?? [],
        computeFeatures: probe.computeFeatures ?? [],
        supportsWebgpuBroadphase: probe.supportsWebgpuBroadphase === true,
        supportsWebgpuRenderInterop: probe.supportsWebgpuRenderInterop === true,
        limits: probe.limits ?? {},
      },
    });
  } catch (error) {
    reports.push({
      kind: "webgpu",
      selection: "webgpu",
      available: false,
      reason: `WebGPU backend module could not be loaded: ${describe(error)}`,
      capabilities: { backend: "webgpu", available: false },
    });
  }

  // 2. WASM — real upstream PhysX WASM runtime presence (scalar build).
  const wasmAvailable = typeof WebAssembly !== "undefined";
  const scope = globalThis as { process?: { versions?: { node?: string } } };
  const onNode = typeof scope.process?.versions?.node === "string";
  reports.push({
    kind: "cpu-wasm",
    selection: "wasm",
    available: wasmAvailable,
    reason: wasmAvailable
      ? onNode
        ? "Scalar WASM runtime present; Node loads the packaged binary automatically via fs (override: wasmBinary / wasmFactory / PHYSX_WASM_PATH)."
        : "Scalar WASM runtime present with its co-located binary."
      : "WebAssembly is not available in this runtime.",
    capabilities: { backend: "cpu-wasm", available: wasmAvailable },
  });

  // 3. Native PhysX. CUDA is reported only by an addon that initialized a
  // genuine context; otherwise the installed CPU addon is selected.
  let native: BackendReport = {
    kind: "native-cpu", selection: "native", available: false,
    reason: "No packaged Node-API PhysX host is available in this runtime.",
    capabilities: { backend: "native-cpu", available: false },
  };
  if (onNode) {
    try {
      const { loadPackagedNativeHost } = await import("./node-native-host.js");
      const host = await loadPackagedNativeHost();
      if (host) {
        const capabilities = await host.getCapabilities();
        native = {
          kind: host.kind, selection: "native", available: capabilities.available === true,
          reason: capabilities.available === true ? undefined : "Packaged native host reported unavailable.",
          capabilities,
        };
      }
    } catch (error) {
      native.reason = `Packaged Node-API host probe failed: ${describe(error)}`;
    }
  }
  reports.push(native);

  return reports;
}

/** Select a backend report according to the documented fallback policy:
 *  explicit selections fail closed; only `auto` may fall back from WebGPU to
 *  WASM, and the chosen report is returned explicitly so it can be surfaced on
 *  the session as `backendDetail`. */
export function selectBackend(
  selection: BackendSelection,
  reports: readonly BackendReport[],
  nativeHostInjected = false,
): BackendReport {
  if (selection === "auto") {
    const chosen = reports.find((r) => r.selection === "webgpu" && r.available)
      ?? reports.find((r) => r.selection === "wasm" && r.available);
    if (!chosen) throw new BackendUnavailableError("auto", "no backend is available in this environment");
    return chosen;
  }

  const report = reports.find((r) => r.selection === selection);
  if (!report) throw new BackendUnavailableError(selection, "unknown backend selection");

  if (selection === "native" && nativeHostInjected) {
    // An injected native host is authoritative for availability; capabilities
    // are filled in by native-session.ts from host.getCapabilities().
    return { ...report, available: true, reason: undefined };
  }

  if (!report.available) {
    throw new BackendUnavailableError(selection, report.reason);
  }
  return report;
}
