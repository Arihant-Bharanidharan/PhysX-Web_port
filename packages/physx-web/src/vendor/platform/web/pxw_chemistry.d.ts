/** Hand-authored declarations for pxw_chemistry.js (verbatim vendor copy). */
export * from "./pxw_chemistry_contract.js";
export {
  m30CreateChemistryBackend,
  buildMechanism,
  cpuAdvance,
  M30_CHEMISTRY_PROFILES,
  M30_CHEMISTRY_FORMAT,
} from "./m30_chemistry.js";
export {
  pxwChemAdvancedCreate,
  pxwChemAdvancedCaps,
  pxwChemAdvancedStatus,
  CANTERA_ORACLE_BACKEND,
  LANE_D_VERIFIED_CAPS,
} from "./pxw_chemistry_advanced.js";
export interface PxwChemBackendDescriptor {
  backend: number;
  name: string;
  caps: number;
  mechanism: string | null;
}
export interface PxwChemCapabilities {
  backend: number;
  caps: number;
  nSpecies: number;
  nReactions: number;
  stateStride: number;
  reserved: number;
}
export declare function pxwChemRegisterBackend(
  backend: number,
  factory: (target: any, options: Record<string, unknown>) => any,
  meta?: Record<string, unknown>,
): { backend: number; factory: Function; meta: Readonly<Record<string, unknown>> };
export declare function pxwChemListBackends(): PxwChemBackendDescriptor[];
export declare function pxwChemGetCapabilities(backend: number, info?: Record<string, unknown>): PxwChemCapabilities;
export declare function pxwChemHasCapability(backend: number, cap: number): boolean;
export declare function pxwChemCreate(backend: number, target: any, options?: { requiredCaps?: number; [key: string]: unknown }): any;
export declare function pxwChemStatus(): string;
