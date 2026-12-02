/** Native CUDA discovery (OPERATION ABSOLUTE).
 *
 * This qualifies DISCOVERY LOGIC, not the presence of a CUDA device on the
 * host. The only authoritative signal for device-backed availability is a real
 * caller-injected `NativePhysicsHost`: its `getCapabilities()` result is
 * reported verbatim. On Node, real on-disk artifacts are stat'ed and
 * nvidia-smi reports driver-visible inventory. That inventory is not proof of
 * CUDA execution. Host identity, memory and timing fields are `null` unless an
 * injected host actually reported them. No driver binding or automatic
 * download is performed.
 */

import type { BackendCapabilitiesLike, NativePhysicsHost } from "./types.js";
import type { NativeArtifact } from "./node-native-probe.js";
import type { NvidiaSmiProbe } from "./node-native-probe.js";

export type { NativeArtifact } from "./node-native-probe.js";
export type { NvidiaSmiProbe } from "./node-native-probe.js";

export interface NativeDiscoveryOptions {
  /** A real caller-supplied native host. Omitting it keeps availability false. */
  nativeHost?: NativePhysicsHost;
}

export interface NativeDiscoveryReport {
  readonly kind: "native-cuda";
  readonly available: boolean;
  readonly runtime: "node" | "browser" | "unknown";
  readonly reasons: readonly string[];
  /** True only when a real injected host reported capabilities. */
  readonly hostInjected: boolean;
  /** True when real on-disk artifacts were found (Node only). */
  readonly integrationPresent: boolean;
  readonly artifacts: readonly NativeArtifact[];
  /** Driver-visible NVIDIA inventory; it is not a CUDA execution result. */
  readonly nvidiaSmi: NvidiaSmiProbe | null;
  /** Verbatim host capabilities, or null when no host was injected. */
  readonly capabilities: BackendCapabilitiesLike | null;
  /** Native-host telemetry stays null unless an injected host reports it. */
  readonly device: string | null;
  readonly memoryBytes: number | null;
  readonly frameTimeMs: number | null;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function runtimeKind(): "node" | "browser" | "unknown" {
  const scope = globalThis as {
    process?: { versions?: { node?: string } };
    navigator?: unknown;
  };
  if (typeof scope.process?.versions?.node === "string") return "node";
  if (typeof scope.navigator !== "undefined") return "browser";
  return "unknown";
}

/** Read a reported value verbatim; never synthesize a plausible one. */
function reportedString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
function reportedNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Discover the native backend without claiming device presence we cannot prove. */
export async function discoverNativePhysics(
  options: NativeDiscoveryOptions = {},
): Promise<NativeDiscoveryReport> {
  const host = options.nativeHost;
  const hostInjected = Boolean(host && host.kind === "native-cuda");
  const runtime = runtimeKind();

  let artifacts: NativeArtifact[] = [];
  let nvidiaSmi: NvidiaSmiProbe | null = null;
  let reasons: string[] = [];

  if (runtime === "node") {
    // Dynamic import keeps node: builtins out of every browser frontend and out
    // of the static module graph of the facade.
    try {
      const probe = await import("./node-native-probe.js");
      const result = await probe.probeNativeArtifacts();
      artifacts = [...result.artifacts];
      reasons = [...result.reasons];
      nvidiaSmi = result.nvidiaSmi;
    } catch (error) {
      reasons.push(`native artifact probe failed: ${describe(error)}`);
    }
  } else {
    reasons.push(`runtime=${runtime}: on-disk native artifact probing is Node-only`);
  }

  let capabilities: BackendCapabilitiesLike | null = null;
  let available = false;

  if (hostInjected && host) {
    try {
      const reported = await host.getCapabilities();
      if (reported && typeof reported === "object") {
        capabilities = reported;
        available = reported.available === true;
        reasons.push(
          available
            ? "injected nativeHost reported an available native-cuda backend; device-backed availability is host-authoritative"
            : "injected nativeHost did not report an available native-cuda backend",
        );
      } else {
        reasons.push("injected nativeHost.getCapabilities() returned no capabilities object");
      }
    } catch (error) {
      reasons.push(`injected nativeHost.getCapabilities() failed: ${describe(error)}`);
    }
  } else {
    reasons.push("no injected nativeHost with kind 'native-cuda'; device availability is unverified");
  }

  const device = capabilities ? reportedString(capabilities.device) : null;
  const memoryBytes = capabilities ? reportedNumber(capabilities.memoryBytes) : null;
  const frameTimeMs = capabilities ? reportedNumber(capabilities.frameTimeMs) : null;

  return {
    kind: "native-cuda",
    available,
    runtime,
    reasons,
    hostInjected,
    integrationPresent: artifacts.length > 0,
    artifacts,
    nvidiaSmi,
    capabilities,
    device,
    memoryBytes,
    frameTimeMs,
  };
}

/** Stable human-readable diagnostics built ONLY from a real report. */
export function describeNativeDiscovery(report: NativeDiscoveryReport): readonly string[] {
  return [
    `native-cuda: ${report.available ? "available" : "unavailable"} (runtime=${report.runtime})`,
    `hostInjected=${report.hostInjected} integrationPresent=${report.integrationPresent} artifacts=${report.artifacts.length}`,
    `device=${report.device ?? "unknown"} memoryBytes=${report.memoryBytes ?? "unknown"} frameTimeMs=${report.frameTimeMs ?? "unknown"}`,
    ...report.reasons.map((reason) => `- ${reason}`),
  ];
}
