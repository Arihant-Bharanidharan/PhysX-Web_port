/** Hand-authored declarations for m30_numerics_ref.js (verbatim vendor copy). */
export declare function faceU(i: number, nx: number, a?: number): number;
export declare function faceV(j: number, ny: number, a?: number): number;
export declare function faceW(): number;
export declare function manufacturedDenseFaces(nx: number, ny: number, nz: number, a?: number): number[];
export declare function manufacturedSparseFaces(options?: Record<string, unknown>): number[];
export declare function mean(a: readonly number[]): number;
export declare function rms(a: readonly number[]): number;
export declare function centeredRms(a: readonly number[]): number;
export declare function maxAbs(a: readonly number[]): number;
export declare function summary(a: readonly number[]): Record<string, number>;
export declare function relativeDiff(a: readonly number[], b: readonly number[]): number;
export declare function compareSummary(actual: Record<string, number>, expected: Record<string, number>, tol: number, label?: string): Record<string, unknown>;
export declare function assertSummaryNear(actual: Record<string, number>, expected: Record<string, number>, tol: number, label?: string): void;
