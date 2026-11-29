/** Hand-authored declarations for pxw_chemistry_advanced.js (verbatim vendor copy). */
export * from "./pxw_chemistry_contract.js";
export declare const CANTERA_ORACLE_BACKEND: number;
export declare const LANE_D_VERIFIED_CAPS: number;
export declare function pxwChemAdvancedCreate(options?: Record<string, unknown>): Promise<any>;
export declare function pxwChemAdvancedCaps(): Record<string, number>;
export declare function pxwChemAdvancedStatus(): string;
