/** Hand-authored declarations for m30_chemistry.js (verbatim vendor copy). */
export declare const M30_CHEMISTRY_PROFILES: readonly string[];
export declare const M30_CHEMISTRY_FORMAT: string;
export declare function m30CreateChemistryBackend(
  device: object,
  fluid: object,
  options?: Record<string, unknown>,
): any;
export declare function buildMechanism(
  device: object,
  options?: Record<string, unknown>,
): any;
export declare function cpuAdvance(state: any, dt: number, options?: Record<string, unknown>): any;
