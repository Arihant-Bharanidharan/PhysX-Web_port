/**
 * OPERATION CHEM — unified thermochemistry ABI declarations.
 *
 * Generated companion to `pxw_chemistry_contract.js`, `pxw_chemistry.js` and
 * `pxw_chemistry_backend.js`. The runtime modules are the source of truth;
 * these declarations mirror their exact numeric contract so TypeScript clients
 * cannot drift from the C ABI in `bindings/c/pxw_chemistry.h`.
 *
 * Trust model: CAPABILITY_BASED. A capability bit appears in a verified mask
 * only after a real executed gate on that backend. JACOBIAN (0x10) is withheld
 * from the TChem/generated backends but IS advertised on CANTERA_ORACLE (4),
 * where it was reproduced by an independent central finite-difference check.
 * An explicit backend/profile request never silently falls back to another
 * library or to the CPU.
 *
 * This file MUST be updated in lockstep with `PXW_CHEM_VERIFIED_CAPS` when a
 * lane supplies independently verified capability evidence.
 */

// ---------------------------------------------------------------------------
// Canonical contract constants (bit-for-bit identical to the C header)
// ---------------------------------------------------------------------------

/** Capability bits — identical to PXW_CHEM_CAP_* in pxw_chemistry.h. */
export declare const PXW_CHEM_CAPS: Readonly<{
  GAS_MECHANISM: 0x00000001;
  THERMO: 0x00000002;
  NET_PRODUCTION: 0x00000004;
  RATE_OF_PROGRESS: 0x00000008;
  /** Withheld on TChem/generated; verified on CANTERA_ORACLE (4). */
  JACOBIAN: 0x00000010;
  SURFACE_KINETICS: 0x00000020;
  CONST_VOLUME_REACTOR: 0x00000040;
  CONST_PRESSURE_REACTOR: 0x00000080;
  CSTR: 0x00000100;
  PFR: 0x00000200;
  SENSITIVITY: 0x00000400;
  BATCH: 0x00000800;
  ENERGY_EXCHANGE: 0x00001000;
}>;

/** Backend identifiers — identical to PXW_CHEM_BACKEND_* in pxw_chemistry.h. */
export declare const PXW_CHEM_BACKEND: Readonly<{
  /** TChem/Tines Kokkos host execution. */
  NATIVE_CPU: 0;
  /** TChem/Tines Kokkos device execution. Verified kinetic subset (0x080d)
   * on a CUDA build; see PXW_CHEM_VERIFIED_CAPS. */
  NATIVE_GPU: 1;
  /** WGSL translation of the generated mechanism on WebGPU. */
  BROWSER_GPU: 2;
  /** The same generated mechanism on the WASM host (compatibility path). */
  WASM_HOST: 3;
  /** Real Cantera 3.2.0 oracle; independently verified advanced capabilities. */
  CANTERA_ORACLE: 4;
}>;

/** Verified mask per backend. 0x180f = GAS_MECHANISM | THERMO |
 * NET_PRODUCTION | RATE_OF_PROGRESS | BATCH | ENERGY_EXCHANGE (NATIVE_CPU,
 * BROWSER_GPU, WASM_HOST). NATIVE_GPU is 0x080d = GAS_MECHANISM |
 * NET_PRODUCTION | RATE_OF_PROGRESS | BATCH: only the kinetic operations
 * actually executed on an NVIDIA GPU through the CUDA production binding and
 * compared against the Cantera oracle; THERMO/ENERGY_EXCHANGE/JACOBIAN/
 * reactors/sensitivity/surface kinetics are withheld.
 * CANTERA_ORACLE is 0x1fdf: baseline + JACOBIAN + reactors + PFR/CSTR +
 * SENSITIVITY; SURFACE_KINETICS (0x20) remains unclaimed. */
export declare const PXW_CHEM_VERIFIED_CAPS: Readonly<Record<0 | 1 | 2 | 3 | 4, number>>;

/** State layout: [rho, P, T, Y[0..nSpecies-1]] with real_type = double. */
export declare const PXW_CHEM_STATE: Readonly<{
  RHO: 0;
  PRESSURE: 1;
  TEMPERATURE: 2;
  Y0: 3;
  strideFor(nSpecies: number): number;
}>;

/** Return codes — identical to PXW_CHEM_* in pxw_chemistry.h. */
export declare const PXW_CHEM_STATUS: Readonly<{
  OK: 0;
  ARG: -1;
  HANDLE: -2;
  CAPABILITY: -3;
  MECHANISM: -4;
  BACKEND: -5;
  INTERNAL: -6;
}>;

export declare function pxwChemCapsFor(backend: number): number;
export declare function pxwChemHasCap(backend: number, cap: number): boolean;

export type PxwChemCapabilityName = keyof typeof PXW_CHEM_CAPS;
export type PxwChemBackendId = typeof PXW_CHEM_BACKEND[keyof typeof PXW_CHEM_BACKEND];
export type PxwChemStatus = typeof PXW_CHEM_STATUS[keyof typeof PXW_CHEM_STATUS];

// ---------------------------------------------------------------------------
// Unified API (pxw_chemistry.js)
// ---------------------------------------------------------------------------

export interface PxwChemCapabilities {
  readonly backend: number;
  readonly caps: number;
  readonly nSpecies: number;
  readonly nReactions: number;
  readonly stateStride: number;
  readonly reserved: number;
}

export interface PxwChemBackendInfo {
  readonly backend: number;
  readonly name: string;
  readonly caps: number;
  readonly mechanism: string | null;
}

/** Concrete backend handle returned by registered factories. */
export interface PxwChemistryHandle {
  initialize(mechanism: unknown): Promise<void> | void;
  setActiveCells(cells: readonly number[]): void;
  setCellState?(slot: number, state: ArrayLike<number>): void;
  bindFluidBuffers?(buffers: unknown): void;
  advance(target: unknown, state: unknown, dt: number): Promise<unknown> | unknown;
  readState(): Promise<unknown> | unknown;
  getCapabilities(): PxwChemistryRuntimeCapabilities;
  getDiagnostics?(): Record<string, unknown>;
  getDeviceBufferAbiV1?(): PxwChemistryDeviceBufferAbiV1;
  advanceDeviceBufferV1?(request: PxwChemistryDeviceBufferRequestV1): Promise<PxwChemistryDeviceBufferResultV1>;
  checkpoint(): Promise<unknown> | unknown;
  restore(handle: unknown): Promise<unknown> | unknown;
  destroy(): unknown;
}

export interface PxwChemistryDeviceBufferSetV1 {
  readonly state: unknown;
  readonly e0: unknown;
  readonly heat: unknown;
}
export interface PxwChemistryDeviceBufferRequestV1 {
  readonly version: 1;
  readonly dt: number;
  readonly buffers: PxwChemistryDeviceBufferSetV1;
}
export interface PxwChemistryDeviceBufferAbiV1 {
  readonly version: 1;
  readonly backend: "webgpu";
  readonly ownership: "engine-owned-borrowed";
  readonly device: unknown;
  readonly buffers: PxwChemistryDeviceBufferSetV1;
  readonly state: Readonly<Record<string, string | number>>;
  readonly activeCells: number;
  readonly capacity: number;
  readonly synchronizedBy: string;
}
export interface PxwChemistryDeviceBufferResultV1 {
  readonly version: 1;
  readonly backend: "webgpu";
  readonly stateUpdatedInPlace: true;
  readonly hostStateBytesStaged: 0;
  readonly hostToDeviceBytes: number;
  readonly deviceToHostBytes: 0;
  readonly callerBufferInitializationBytesExcluded: true;
  readonly queueCompleted: true;
  readonly diagnostics: Record<string, unknown>;
}

export interface PxwChemistryRuntimeCapabilities {
  readonly profile?: string;
  readonly backend?: string | number;
  readonly backendId?: number;
  readonly caps: number;
  readonly mechanism?: string | null;
  readonly mechanismDigest?: string | null;
  readonly canteraVersion?: string | null;
  readonly species?: number;
  readonly reactions?: number;
  readonly reactionTypes?: readonly string[];
  readonly unsupportedFeatures?: readonly unknown[];
  readonly activeCells?: number;
  readonly maxActiveCells?: number;
  readonly substeps?: number;
  readonly gpuResident?: boolean;
  readonly sparse?: boolean;
  readonly [key: string]: unknown;
}

/** M30 target: { device, fluid } for the gas-phase backend; other domains
 * define their own target shapes. */
export interface PxwChemTarget {
  readonly device?: GPUDeviceLike;
  readonly fluid?: unknown;
  readonly [key: string]: unknown;
}

/** Minimal WebGPU device shape required by the built-in generated backend. */
export interface GPUDeviceLike {
  createBuffer(descriptor: unknown): unknown;
  readonly queue: { writeBuffer(buffer: unknown, offset: number, data: unknown): void };
  readonly [key: string]: unknown;
}

export interface PxwChemCreateOptions {
  /** Checked against PXW_CHEM_VERIFIED_CAPS before creation; an unverified
   * request is rejected rather than silently running an unadvertised path. */
  readonly requiredCaps?: number;
  readonly profile?: string;
  readonly maxActiveCells?: number;
  readonly substeps?: number;
  readonly maxStep?: number;
  readonly [key: string]: unknown;
}

export declare function pxwChemRegisterBackend(
  backend: number,
  factory: (target: PxwChemTarget, options: PxwChemCreateOptions) => PxwChemistryHandle,
  meta?: { name?: string; mechanism?: string; [key: string]: unknown },
): { backend: number; factory: unknown; meta: Readonly<Record<string, unknown>> };

export declare function pxwChemListBackends(): readonly PxwChemBackendInfo[];

export declare function pxwChemGetCapabilities(
  backend: number,
  info?: { nSpecies?: number; nReactions?: number; [key: string]: unknown },
): PxwChemCapabilities;

export declare function pxwChemHasCapability(backend: number, cap: number): boolean;

export declare function pxwChemCreate(
  backend: number,
  target: PxwChemTarget,
  options?: PxwChemCreateOptions,
): PxwChemistryHandle;

export declare function pxwChemStatus(): string;

// ---------------------------------------------------------------------------
// Generated mechanism engine (m30_chemistry.js), re-exported by the facade
// ---------------------------------------------------------------------------

export declare const M30_CHEMISTRY_PROFILES: readonly ["GRAPHICS", "DETAILED_CPU", "DETAILED_GPU"];
export declare const M30_CHEMISTRY_FORMAT: "physx-web-chemistry-v1";

export interface PxwMechanism {
  readonly format: typeof M30_CHEMISTRY_FORMAT;
  readonly name: string;
  readonly digest?: string;
  readonly canteraVersion?: string;
  readonly elements: readonly string[];
  readonly atomicMasses?: Readonly<Record<string, number>>;
  readonly species: readonly unknown[];
  readonly reactions: readonly unknown[];
  readonly unsupported: readonly unknown[];
  readonly referenceState?: { rho?: number; P?: number; T?: number; [key: string]: unknown };
}

export interface BuiltMechanism {
  readonly mechanism: PxwMechanism;
  readonly nSp: number;
  readonly nRx: number;
  readonly elements: number;
  readonly thermo: Float32Array;
  readonly composition: Uint32Array;
  readonly stoich: Uint32Array;
  readonly meta: Uint32Array;
  readonly kfArr: Float32Array;
  readonly k0Arr: Float32Array;
  readonly troeArr: Float32Array;
  readonly eff: Float32Array;
  readonly digest: string;
}

export declare function buildMechanism(mechanism: PxwMechanism): BuiltMechanism;

/** Host implementation of the identical generated algorithm (DETAILED_CPU).
 * Mutates Y in place and returns the advanced state plus heat-release rate. */
export interface PxwCpuAdvanceResult {
  readonly T: number;
  readonly Y: Float64Array;
  readonly heat: number;
}

export declare function cpuAdvance(
  M: BuiltMechanism,
  Y: Float64Array | number[],
  T: number,
  rho: number,
  dt: number,
  nSub: number,
  pRef: number,
): PxwCpuAdvanceResult;

export declare function m30CreateChemistryBackend(
  device: GPUDeviceLike,
  fluid: unknown,
  options?: PxwChemCreateOptions,
): PxwChemistryHandle;

// ---------------------------------------------------------------------------
// Backend selection / capability discovery (pxw_chemistry_backend.js)
// ---------------------------------------------------------------------------

/** Descriptive execution selectors, NOT capability claims. */
export declare const PXW_CHEM_PROFILE: Readonly<{
  AUTO: "auto";
  CANTERA_NATIVE_CPU: "cantera-native-cpu";
  CANTERA_WASM_CPU: "cantera-wasm-cpu";
  TCHEM_NATIVE_CPU: "tchem-native-cpu";
  TCHEM_NATIVE_GPU: "tchem-native-gpu";
  WEBGPU_CHEMISTRY: "webgpu-chemistry";
  GRAPHICS_COMBUSTION: "graphics-combustion";
  /** Real Cantera 3.2.0 oracle; host-only, last in AUTO priority. */
  CANTERA_ORACLE: "cantera-oracle";
}>;
export type PxwChemProfile = typeof PXW_CHEM_PROFILE[keyof typeof PXW_CHEM_PROFILE];
export type PxwChemErrorCode =
  | "CAPABILITY" | "BACKEND" | "MECHANISM" | "RESOURCE" | "DEVICE" | "PROFILE";

export declare class PxwChemistryBackendError extends Error {
  readonly name: "PxwChemistryBackendError";
  readonly code: PxwChemErrorCode;
  readonly detail: Readonly<Record<string, unknown>>;
  constructor(code: PxwChemErrorCode, message: string, detail?: Record<string, unknown>);
}

export interface PxwChemAdapterDescriptor {
  /** Canonical backend id; caps are clamped to its verified mask. */
  readonly backend: number;
  /** "cantera" | "tchem" | "generated" | "graphics" (informational). */
  readonly library?: string;
  readonly caps?: number;
  readonly mechanisms?: ReadonlyArray<{ name?: string; digest?: string }>;
  readonly maxCells?: number;
  readonly discover?: () => boolean | { ok: boolean; reason?: string };
  readonly factory?: ((...args: unknown[]) => unknown) | null;
}

export interface PxwChemRegisteredAdapter {
  readonly profile: PxwChemProfile;
  readonly backend: number;
  readonly library: string;
  readonly caps: number;
  readonly mechanisms: ReadonlyArray<Readonly<{ name?: string; digest?: string }>>;
  readonly maxCells: number;
  readonly discover: () => boolean | { ok: boolean; reason?: string };
  readonly factory: ((...args: unknown[]) => unknown) | null;
  readonly capsClampedFrom: number | null;
}

export interface PxwChemSelectionRequest {
  readonly profile?: PxwChemProfile;
  readonly library?: string;
}

export interface PxwChemRequirements {
  readonly caps?: number;
  readonly mechanism?: { name?: string; digest?: string };
  readonly cells?: number;
}

export interface PxwChemSelection {
  readonly profile: PxwChemProfile;
  readonly backend: number;
  readonly library: string;
  readonly caps: number;
  readonly adapter: PxwChemRegisteredAdapter;
  readonly diagnostics: string;
}

export declare function pxwChemRegisterAdapter(
  profile: Exclude<PxwChemProfile, "auto"> | string,
  descriptor: PxwChemAdapterDescriptor,
): PxwChemRegisteredAdapter;

/** Resolves to a concrete verified adapter or throws PxwChemistryBackendError.
 * An explicit request never silently falls back to a different backend. */
export declare function pxwChemSelectBackend(
  request?: PxwChemSelectionRequest,
  requirements?: PxwChemRequirements,
): PxwChemSelection;

export declare function pxwChemBackendMatrix(): readonly string[];
export declare function pxwChemListProfiles(): readonly PxwChemProfile[];
export declare function pxwChemForgetAdaptersForTest(): void;

// ---------------------------------------------------------------------------
// Advanced chemistry facade (pxw_chemistry_advanced.js) — CANTERA_ORACLE (4)
// ---------------------------------------------------------------------------

/** Canonical backend id adopted after independent verification. */
export declare const CANTERA_ORACLE_BACKEND: 4;
/** Verified CANTERA_ORACLE mask (0x1fdf), derived from PXW_CHEM_VERIFIED_CAPS. */
export declare const LANE_D_VERIFIED_CAPS: number;

export interface PxwChemAdvancedCapability {
  readonly name: string;
  readonly bit: number;
}

export interface PxwChemAdvancedCapsInfo {
  readonly backend: number;
  readonly caps: number;
  readonly advancedCaps: readonly PxwChemAdvancedCapability[];
  readonly unclaimed: readonly string[];
  readonly note: string;
}

export declare function pxwChemAdvancedCaps(): PxwChemAdvancedCapsInfo;
export declare function pxwChemAdvancedStatus(): string;

/** Bridge injected into pxwChemAdvancedCreate (see scripts/chem_advanced_bridge.mjs). */
export interface PxwChemAdvancedBridge {
  request(req: Readonly<Record<string, unknown>>): Promise<{
    json?: Record<string, unknown> | null;
    raw?: string;
    error?: string;
    parseError?: string;
  }>;
  close?(): void;
}

export interface PxwChemAdvancedCreateOptions {
  readonly bridge?: PxwChemAdvancedBridge;
  readonly interpreter?: string;
  readonly module?: string;
  readonly mechanism?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly [key: string]: unknown;
}

/** Every method resolves to the oracle's JSON response object. */
export interface PxwChemAdvancedClient {
  readonly backend: number;
  info(): Promise<Record<string, unknown>>;
  selftest(): Promise<Record<string, unknown>>;
  jacobian(T: number, P: number, Y: readonly number[]): Promise<Record<string, unknown>>;
  jacobianFdCheck(T: number, P: number, Y: readonly number[]): Promise<Record<string, unknown>>;
  sensitivity(
    T: number, P: number, Y: readonly number[], reactionIndex: number, tEnd: number,
  ): Promise<Record<string, unknown>>;
  sensitivityFdCheck(
    T: number, P: number, Y: readonly number[], reactionIndex: number, tEnd: number,
  ): Promise<Record<string, unknown>>;
  reactorCreate(
    kind: string, T: number, P: number, Y: readonly number[], cfg?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  reactorAdvance(handle: unknown, tEnd: number): Promise<Record<string, unknown>>;
  reactorCheckpoint(handle: unknown): Promise<Record<string, unknown>>;
  reactorReplay(checkpoint: unknown): Promise<Record<string, unknown>>;
  reactorStepContinue(handle: unknown, tEnd: number): Promise<Record<string, unknown>>;
  hasCap(cap: number): boolean;
  caps(): PxwChemAdvancedCapsInfo;
  close(): void;
}

export declare function pxwChemAdvancedCreate(
  options?: PxwChemAdvancedCreateOptions,
): Promise<PxwChemAdvancedClient>;
