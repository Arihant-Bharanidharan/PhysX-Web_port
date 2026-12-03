/** Node-ONLY native backend probe (OPERATION ABSOLUTE).
 *
 * This helper stats real packaged files and invokes nvidia-smi for driver-visible
 * inventory. It never binds a driver or downloads a binary. An injected
 * `NativePhysicsHost` remains the sole authority for device availability: a
 * file on disk proves an integration is SHIPPED, never that a CUDA device is
 * present. All Node builtins are confined to this file; `native-discovery.ts`
 * imports it DYNAMICALLY and only on Node, so browser entries never evaluate
 * it and no `node:` specifier enters a browser frontend's static graph.
 */

import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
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
  /** NVIDIA Management Library inventory from the driver's nvidia-smi tool.
   *  This detects a driver-visible device; it does not prove CUDA execution. */
  readonly nvidiaSmi: NvidiaSmiProbe;
}

export interface NvidiaSmiProbe {
  readonly available: boolean;
  readonly driverVersion: string | null;
  readonly devices: readonly { ordinal: number; name: string; memoryBytes: number | null }[];
  readonly reason: string | null;
}

function probeNvidiaSmi(): Promise<NvidiaSmiProbe> {
  return new Promise((resolve) => {
    execFile("nvidia-smi", ["--query-gpu=name,driver_version,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 2500, maxBuffer: 32 * 1024, windowsHide: true }, (error, stdout, stderr) => {
        if (error) {
          const detail = stderr.trim() || error.message;
          resolve({ available: false, driverVersion: null, devices: [], reason: `nvidia-smi unavailable: ${detail}` });
          return;
        }
        const rows = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const parsed = rows.map((row, ordinal) => {
          const [name, version, memory] = row.split(",").map((field) => field.trim());
          const memoryMiB = Number(memory);
          return {
            ordinal,
            name: name ?? "",
            driverVersion: version ?? "",
            memoryBytes: Number.isFinite(memoryMiB) && memoryMiB > 0 ? Math.round(memoryMiB * 1024 * 1024) : null,
          };
        }).filter((device) => device.name.length > 0);
        resolve({
          available: parsed.length > 0,
          driverVersion: parsed[0]?.driverVersion || null,
          devices: parsed.map(({ ordinal, name, memoryBytes }) => ({ ordinal, name, memoryBytes })),
          reason: parsed.length > 0 ? null : "nvidia-smi returned no GPU rows",
        });
      });
  });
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
        "artifact presence does not prove loadability; explicit Node native selection validates the packaged addon, and nativeHost remains an override",
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      reasons.push(`no native artifact at ${candidate}: ${detail}`);
    }
  }

  if (!override) {
    reasons.push("PHYSX_NATIVE_LIBRARY_PATH is not set; default package locations were probed");
  }
  const nvidiaSmi = await probeNvidiaSmi();
  reasons.push(nvidiaSmi.available
    ? `nvidia-smi reports ${nvidiaSmi.devices.length} NVIDIA device(s), driver ${nvidiaSmi.driverVersion}; this does not prove CUDA execution`
    : (nvidiaSmi.reason ?? "NVIDIA device probe unavailable"));
  return { runtime: "node", artifacts, probedPaths, reasons, nvidiaSmi };
}
