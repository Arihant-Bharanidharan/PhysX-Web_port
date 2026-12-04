/** Node-only loader for the optional TChem Node-API adapter. This module is
 * imported dynamically by native-chemistry.ts and must stay out of browser
 * static import graphs. */

import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type NativeChemistryBackend = "native-cpu" | "native-cuda";

export interface NativeChemistryAddon {
  initialize(): { version: string };
  version(): string;
  createModel(chemFile: string, thermFile: string | null): number;
  createSurfaceModel?(gasChemFile: string, gasThermFile: string, surfaceChemFile: string, surfaceThermFile: string): number;
  destroyModel(model: number): boolean;
  capabilities(model: number): {
    backend: number; caps: number; species: number; reactions: number; stateStride: number;
  };
  surfaceCapabilities?(model: number): {
    version: number; gasSpecies: number; surfaceSpecies: number; surfaceReactions: number; gasStateStride: number;
  };
  surfaceRates?(model: number, batch: number, gasState: Float64Array, surfaceState: Float64Array): {
    gasProductionRates: Float64Array; surfaceProductionRates: Float64Array;
    forwardRatesOfProgress: Float64Array; reverseRatesOfProgress: Float64Array;
  };
  surfaceAdvance?(model: number, batch: number, gasState: Float64Array, surfaceState: Float64Array,
    endTime: number, initialStep: number, absoluteTolerance: number, relativeTolerance: number): {
    surfaceState: Float64Array; timeReached: Float64Array; stepReached: Float64Array;
  };
  deviceBufferCreate(model: number, kind: number, rows: number): NativeChemistryDeviceDescriptor;
  deviceBufferDescribe(model: number, buffer: number): NativeChemistryDeviceDescriptor;
  deviceBufferRelease(model: number, buffer: number): boolean;
  deviceBufferUpload(model: number, buffer: number, values: Float64Array): bigint;
  deviceBufferDownload(model: number, buffer: number): Float64Array;
  deviceNetProduction(model: number, state: number, output: number): boolean;
  deviceRateOfProgress(model: number, state: number, forward: number, reverse: number): boolean;
  deviceSynchronize(model: number): boolean;
  transferTelemetry(model: number): {
    version: number; hostToDeviceBytes: bigint; deviceToHostBytes: bigint;
  };
  executionTelemetry(model: number): {
    version: number; supported: boolean; completedSamples: number; lastGpuExecutionMs: number | null;
  };
  finalize(): void;
}

export interface NativeChemistryDeviceDescriptor {
  version: 1;
  handle: number;
  kind: number;
  rows: number;
  columns: number;
  elementBytes: number;
  byteLength: bigint;
  devicePointer: bigint;
  executionStream: bigint;
  deviceOrdinal: number;
}

const require = createRequire(import.meta.url);
const nativeDirectory = new URL("./native/", import.meta.url);
const hostProcess = (globalThis as { process?: { platform?: string; arch?: string } }).process;
const supportedNativeAbi = hostProcess?.platform === "linux" && hostProcess.arch === "x64";
const candidateNames: Record<NativeChemistryBackend, readonly string[]> = {
  "native-cpu": ["physx_chemistry_cpu.node", "physx_chemistry.node"],
  "native-cuda": ["physx_chemistry_cuda.node", "physx_chemistry.node"],
};

export function availableNativeChemistryBackends(): NativeChemistryBackend[] {
  if (!supportedNativeAbi) return [];
  const available: NativeChemistryBackend[] = [];
  for (const backend of ["native-cpu", "native-cuda"] as const) {
    if (candidateNames[backend].some((name) => existsSync(fileURLToPath(new URL(name, nativeDirectory))))) {
      available.push(backend);
    }
  }
  return available;
}

export function loadNativeChemistryAddon(backend: NativeChemistryBackend): NativeChemistryAddon {
  if (!supportedNativeAbi) {
    throw new Error("Packaged TChem Node-API addons are currently qualified only for Linux x64");
  }
  const name = candidateNames[backend].find((candidate) => existsSync(fileURLToPath(new URL(candidate, nativeDirectory))));
  if (!name) throw new Error(`Packaged TChem ${backend} Node-API addon is not present`);
  const addon = require(fileURLToPath(new URL(name, nativeDirectory))) as NativeChemistryAddon;
  const version = addon.version();
  const actual = version.includes("native-cuda") ? "native-cuda" : version.includes("native-cpu") ? "native-cpu" : null;
  if (actual !== backend) throw new Error(`TChem addon backend mismatch: requested ${backend}, artifact reports ${actual ?? version}`);
  return addon;
}
