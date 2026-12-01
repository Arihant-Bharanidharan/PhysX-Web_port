/** Inspectable estimates for choosing lossless delivery work. All sizes are bytes. */
export interface AdaptiveAsset {
  id: string;
  canonicalBytes: number;
  compressedBytes?: number;
  decodeBytesPerSecond?: number;
  /** Set false when the manifest has no canonical identity representation. */
  identityAvailable?: boolean;
  cached?: boolean;
  requiredForStart?: boolean;
  priority?: number;
}
export interface AdaptiveDeliveryInputs {
  assets: readonly AdaptiveAsset[];
  bandwidthBytesPerSecond: number;
  latencyMs: number;
  maxConcurrent?: number;
  availableMemoryBytes: number;
  /** Maximum extra predicted latency for eager loading, default 100 ms. */
  eagerToleranceMs?: number;
}
export interface AdaptiveDeliveryDecision {
  mode: 'eager' | 'progressive';
  eagerMs: number;
  progressiveMs: number;
  assets: ReadonlyArray<{ id: string; encoding: 'cached' | 'identity' | 'compressed';
    transferredBytes: number; estimatedMs: number; priority: number; requiredForStart: boolean }>;
  blockedByMemory: readonly string[];
  assumptions: readonly string[];
}

export interface LosslessRepresentations {
  identity?: { url: string };
  compressed?: { url: string; encoding: 'gzip' | 'zstd' | 'meshopt'; encodedByteLength: number; meshoptStride?: number };
}

/** Apply a decision only to explicitly supplied lossless representations. The
 * canonical digest, byte length, dependencies and region metadata are retained. */
export function selectAdaptiveRepresentations(
  manifest: import('./lossless-delivery.js').DeliveryManifest,
  decision: AdaptiveDeliveryDecision,
  representations: Readonly<Record<string, LosslessRepresentations>>,
): import('./lossless-delivery.js').DeliveryManifest {
  const choices=new Map(decision.assets.map(choice=>[choice.id,choice]));
  const assets=manifest.assets.map(asset=>{
    const choice=choices.get(asset.id);
    if(!choice) throw new TypeError(`missing adaptive decision for ${asset.id}`);
    if(choice.encoding==='cached') return {...asset};
    const available=representations[asset.id];
    if(choice.encoding==='identity') {
      if(!available?.identity?.url) throw new TypeError(`identity representation unavailable for ${asset.id}`);
      return {...asset,url:available.identity.url,encoding:'identity' as const,encodedByteLength:asset.byteLength};
    }
    const compressed=available?.compressed;
    if(!compressed?.url || !['gzip','zstd','meshopt'].includes(compressed.encoding) ||
      !Number.isSafeInteger(compressed.encodedByteLength) || compressed.encodedByteLength<0 ||
      (compressed.encoding==='meshopt' && (!Number.isInteger(compressed.meshoptStride) ||
        compressed.meshoptStride!<4 || compressed.meshoptStride!>256 || compressed.meshoptStride!%4!==0 ||
        asset.byteLength%compressed.meshoptStride! !== 0)))
      throw new TypeError(`compressed representation unavailable for ${asset.id}`);
    return {...asset,url:compressed.url,encoding:compressed.encoding,encodedByteLength:compressed.encodedByteLength,
      ...(compressed.encoding==='meshopt'?{meshoptStride:compressed.meshoptStride}:{})};
  });
  return {...manifest,assets};
}

/** A conservative prediction, not a network guarantee. Callers provide measured
 * bandwidth, latency, cache state and decode throughput; no fidelity is changed. */
export function chooseAdaptiveDelivery(input: AdaptiveDeliveryInputs): AdaptiveDeliveryDecision {
  const { assets, bandwidthBytesPerSecond, latencyMs, availableMemoryBytes } = input;
  const concurrency=input.maxConcurrent ?? 2, tolerance=input.eagerToleranceMs ?? 100;
  if (!Array.isArray(assets) || !Number.isFinite(bandwidthBytesPerSecond) || bandwidthBytesPerSecond<=0 ||
      !Number.isFinite(latencyMs) || latencyMs<0 || !Number.isSafeInteger(availableMemoryBytes) || availableMemoryBytes<0 ||
      !Number.isInteger(concurrency) || concurrency<1 || concurrency>4 || !Number.isFinite(tolerance) || tolerance<0)
    throw new RangeError('invalid adaptive delivery inputs');
  const seen=new Set<string>();
  const choices=assets.map(asset=>{
    if(!asset || typeof asset.id!=='string' || !asset.id || seen.has(asset.id) ||
      !Number.isSafeInteger(asset.canonicalBytes) || asset.canonicalBytes<0 ||
      (asset.compressedBytes!==undefined && (!Number.isSafeInteger(asset.compressedBytes) || asset.compressedBytes<0)) ||
      (asset.identityAvailable===false && (asset.compressedBytes===undefined || asset.decodeBytesPerSecond===undefined)) ||
      (asset.decodeBytesPerSecond!==undefined && (!Number.isFinite(asset.decodeBytesPerSecond) || asset.decodeBytesPerSecond<=0)) ||
      (asset.priority!==undefined && !Number.isFinite(asset.priority))) throw new TypeError('invalid adaptive asset');
    seen.add(asset.id);
    const direct=asset.identityAvailable===false?Infinity:1000*asset.canonicalBytes/bandwidthBytesPerSecond;
    const compressed=asset.compressedBytes===undefined || asset.decodeBytesPerSecond===undefined ? Infinity :
      1000*asset.compressedBytes/bandwidthBytesPerSecond+1000*asset.canonicalBytes/asset.decodeBytesPerSecond;
    const encoding:'cached'|'compressed'|'identity'=asset.cached?'cached':compressed<direct?'compressed':'identity';
    return {id:asset.id,encoding,transferredBytes:encoding==='cached'?0:encoding==='compressed'?asset.compressedBytes!:asset.canonicalBytes,
      estimatedMs:encoding==='cached'?0:latencyMs+Math.min(direct,compressed),priority:asset.priority??0,
      requiredForStart:asset.requiredForStart===true,canonicalBytes:asset.canonicalBytes};
  }).sort((a,b)=>Number(b.requiredForStart)-Number(a.requiredForStart) || b.priority-a.priority || a.id.localeCompare(b.id));
  // Conservative bounded-worker estimate; each lane executes serially, with
  // a shared bandwidth model intentionally treated as an estimate, not proof.
  const estimate=(list:typeof choices)=>{
    const lanes=Array<number>(concurrency).fill(0);
    for(const item of list) { const i=lanes.indexOf(Math.min(...lanes)); lanes[i]+=item.estimatedMs; }
    return Math.max(...lanes);
  };
  const required=choices.filter(x=>x.requiredForStart), progressiveMs=estimate(required), eagerMs=estimate(choices);
  let remaining=availableMemoryBytes;
  const blockedByMemory:string[]=[];
  for(const item of choices) {
    if(item.canonicalBytes>remaining) blockedByMemory.push(item.id);
    else remaining-=item.canonicalBytes;
  }
  const mode=blockedByMemory.length===0 && eagerMs-progressiveMs<=tolerance?'eager':'progressive';
  return { mode,eagerMs,progressiveMs,blockedByMemory,
    assets:choices.map(({canonicalBytes:_canonicalBytes,...item})=>item),
    assumptions:['Measured inputs supplied by caller','Independent requests; no automatic server bundling',
      'Bandwidth sharing and browser scheduling are approximate','Canonical bytes remain unchanged'] };
}
