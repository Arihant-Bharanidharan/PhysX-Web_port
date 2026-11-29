/** Hand-authored declarations for broadphase_reference.js (verbatim vendor copy). */
export interface BroadphaseBounds {
  id: number;
  flags: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}
export type BroadphasePair = readonly [number, number];
export interface PairSetComparison {
  pass: boolean;
  expectedCount: number;
  actualCount: number;
  missing: string[];
  extra: string[];
  duplicates: number;
  selfPairs: number;
  overflow: boolean;
}
export declare function validateBounds(
  bounds: ReadonlyArray<BroadphaseBounds>,
): BroadphaseBounds[];
export declare function cpuBroadphase(
  bounds: ReadonlyArray<BroadphaseBounds>,
): BroadphasePair[];
export declare function comparePairSets(
  expected: ReadonlyArray<BroadphasePair>,
  actual: ReadonlyArray<BroadphasePair>,
  overflow?: boolean,
): PairSetComparison;
export declare function deterministicBounds(
  seed: number,
  count: number,
  options?: { dense?: boolean },
): BroadphaseBounds[];
