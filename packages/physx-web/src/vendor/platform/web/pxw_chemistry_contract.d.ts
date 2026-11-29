/** Hand-authored declarations for pxw_chemistry_contract.js (verbatim vendor copy). */
export declare const PXW_CHEM_CAPS: Readonly<{
  GAS_MECHANISM: number;
  THERMO: number;
  NET_PRODUCTION: number;
  RATE_OF_PROGRESS: number;
  JACOBIAN: number;
  SURFACE_KINETICS: number;
  CONST_VOLUME_REACTOR: number;
  CONST_PRESSURE_REACTOR: number;
  CSTR: number;
  PFR: number;
  SENSITIVITY: number;
  BATCH: number;
  ENERGY_EXCHANGE: number;
}>;
export declare const PXW_CHEM_BACKEND: Readonly<{
  NATIVE_CPU: number;
  NATIVE_GPU: number;
  BROWSER_GPU: number;
  WASM_HOST: number;
  CANTERA_ORACLE: number;
}>;
export declare const PXW_CHEM_VERIFIED_CAPS: Readonly<Record<number, number>>;
export declare const PXW_CHEM_STATE: Readonly<{
  RHO: number;
  PRESSURE: number;
  TEMPERATURE: number;
  Y0: number;
  strideFor(nSpecies: number): number;
}>;
export declare const PXW_CHEM_STATUS: Readonly<Record<string, number>>;
export declare function pxwChemCapsFor(backend: number): number;
export declare function pxwChemHasCap(backend: number, cap: number): boolean;
