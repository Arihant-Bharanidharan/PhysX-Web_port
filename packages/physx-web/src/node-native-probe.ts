/** Node-ONLY native backend artifact probe (OPERATION ABSOLUTE).
 *
 * The package never launches a process, binds a driver or downloads a binary.
 * This helper only STATS real files that already exist on disk. An injected
 * `NativePhysicsHost` remains the sole authority for device availability: a
 * file on disk proves an integration is SHIPPED, never that a CUDA device is
 * present. All Node builtins are confined to this file; `native-discovery.ts`
 * imports it DYNAMICALLY and only on Node, so browser entries never evaluate
 * it and no `node:` specifier enters a browser frontend's static graph.
 */

import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export interface NativeArtifact {
  readonly path: string;
  readonly sizeBytes: number;
  readonly kind: string;
}

export interface NativeProbeResult {
  readonly runtime: "node";
  readonly artifacts: readonly NativeArtifact[];
  readonly probedPaths: readonly string[];
  readonly reasons: readonly string[];
}

/** Optional host override: PHYSX_NATIVE_LIBRARY_PATH=/abs/or/rel/native-library.
  * Kept structural so no global `process` declaration pollutes browser types. */
function envNativePath(): string | undefined {
  const scope = globalThis as { process?: { env?: Record<string, string | undefined> } };
  const value = scope.process?.env?.PHYSX_NATIVE_LIBRARY_PATH;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Join without a `node:path` dependency; `fileURLToPath` already normalised
  * the base to a platform-native absolute directory string. */
function joinPath(base: string, child: string): string {
  return base.endsWith("/") || base.endsWith("\\") ? base + child : `${base}/${child}`;
}

/** Default candidates are relative to THIS built file, never a server route. */
function defaultCandidates(): string[] {
  const distDir = fileURLToPath(new URL("./", import.meta.url));
  return [joinPath(distDir, "native"), joinPath(distDir, "vendor/native")];
}

function describeKind(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".node")) return "node-addon";
  if (lower.endsWith(".dll")) return "windows-library";
  if (lower.endsWith(".dylib")) return "macos-library";
  if (lower.endsWith(".so")) return "elf-library";
  return "file";
}

/** Probe real on-disk artifacts. Missing paths become concrete reasons; they
  * never become synthesized artifacts or implied device availability. */
export async function probeNativeArtifacts(): Promise<NativeProbeResult> {
  const override = envNativePath();
  const candidates = override ? [override, ...defaultCandidates()] : defaultCandidates();
  const artifacts: NativeArtifact[] = [];
  const probedPaths: string[] = [];
  const reasons: string[] = [];

  for (const candidate of candidates) {
    probedPaths.push(candidate);
    try {
      const info = await stat(candidate);
      if (!info.isFile()) {
        reasons.push(`native artifact path is not a regular file: ${candidate}`);
        continue;
      }
      artifacts.push({ path: candidate, sizeBytes: info.size, kind: describeKind(candidate) });
      reasons.push(
        `native artifact present on disk: ${candidate} (${info.size} bytes) — ` +
        "device availability still requires an injected nativeHost",
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      reasons.push(`no native artifact at ${candidate}: ${detail}`);
    }
  }

  if (!override) {
    reasons.push("PHYSX_NATIVE_LIBRARY_PATH is not set; default package locations were probed");
  }
  return { runtime: "node", artifacts, probedPaths, reasons };
}
