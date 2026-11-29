/** Hand-authored declarations for m30_sparse_fluid.js (verbatim vendor copy). */
export declare function m30sTileKey(x: number, y: number, z: number): string;
export declare function m30sParseTileKey(key: string): { x: number; y: number; z: number };
export declare function m30sSplitCell(gx: number, gy: number, gz: number): Record<string, unknown>;
export declare function m30CreateSparseWorld(device: object, options?: Record<string, unknown>): Record<string, unknown>;
export declare const M30S_INFO: Readonly<Record<string, unknown>>;
