/** Hand-authored declarations for m28_wgsl_structural.js (verbatim vendor copy). */
export declare const M28S_FORMAT: string;
export declare const M28S_VERSION: number;
export declare function m28sNormalize(source: string): string;
export declare function m28sBalance(source: string): string;
export declare function m28sCheckBoundedLoops(source: string, maxBound?: number): Record<string, unknown>;
export declare function m28sExtract(source: string): Record<string, unknown>;
export declare function m28sValidate(source: string, options?: Record<string, unknown>): Record<string, unknown>;
