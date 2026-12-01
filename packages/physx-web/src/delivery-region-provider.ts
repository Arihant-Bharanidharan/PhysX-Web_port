import type { ProgressiveDelivery } from './lossless-delivery.js';

/** An immutable canonical M29 region assembled from individually verified chunks. */
export interface DeliveredRegion {
  chunks: readonly string[];
  sha256: string;
  byteLength: number;
}

export interface DeliveryRegionProviderOptions {
  id?: string;
  /** Bound for mutable simulation snapshots. These are not canonical assets. */
  snapshotBudgetBytes?: number;
}

/**
 * Adapts verified delivery to M29's existing provider interface. Canonical
 * regions are fetched and verified before M29 can stage or activate them.
 * M29's mutable saved state is kept separately from the immutable asset cache.
 */
export function createDeliveryRegionProvider(delivery: ProgressiveDelivery,
  regions: Readonly<Record<string, DeliveredRegion>>,
  options: DeliveryRegionProviderOptions = {}) {
  const id = options.id ?? 'verified-delivery';
  const budget = options.snapshotBudgetBytes ?? 16 * 1024 * 1024;
  if (!id || !Number.isSafeInteger(budget) || budget < 0) throw new RangeError('invalid region provider options');
  const descriptors = new Map<string, DeliveredRegion>();
  for (const [key, region] of Object.entries(regions)) {
    if (!key || !region || !Array.isArray(region.chunks) || !region.chunks.every(x => typeof x === 'string' && x)
      || !/^[0-9a-f]{64}$/.test(region.sha256) || !Number.isSafeInteger(region.byteLength) || region.byteLength < 0)
      throw new TypeError(`invalid region descriptor: ${key}`);
    descriptors.set(key, { chunks: [...region.chunks], sha256: region.sha256, byteLength: region.byteLength });
  }
  const snapshots = new Map<string, ArrayBuffer>();
  let snapshotBytes = 0;
  return Object.freeze({
    id, kind: 'verified-delivery',
    async load(key: string): Promise<ArrayBuffer> {
      const saved = snapshots.get(key);
      if (saved) return saved.slice(0);
      const region = descriptors.get(key);
      if (!region) throw new Error(`region ${key} is not in the delivery manifest`);
      const bytes = await delivery.loadChunks(region.chunks, region.sha256, region.byteLength);
      return bytes.slice().buffer as ArrayBuffer;
    },
    async save(key: string, bytes: ArrayBuffer): Promise<{ saved: true; bytes: number }> {
      if (!descriptors.has(key)) throw new Error(`region ${key} is not in the delivery manifest`);
      if (!(bytes instanceof ArrayBuffer)) throw new TypeError('region snapshot must be an ArrayBuffer');
      const previous = snapshots.get(key)?.byteLength ?? 0;
      if (snapshotBytes - previous + bytes.byteLength > budget) throw new RangeError('region snapshot budget exceeded');
      snapshots.set(key, bytes.slice(0));
      snapshotBytes += bytes.byteLength - previous;
      return { saved: true as const, bytes: bytes.byteLength };
    },
    has(key: string): boolean { return descriptors.has(key); },
    get stats() { return { id, regions: descriptors.size, snapshots: snapshots.size, snapshotBytes, snapshotBudgetBytes: budget }; },
  });
}
