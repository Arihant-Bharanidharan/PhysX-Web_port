/** Hand-authored declarations for m29_streaming_world.js (verbatim vendor copy). */
export declare const M29_REGION_STATES: readonly string[];
export declare function m29RegionKey(x: number, y: number, z: number): string;
export declare function m29ParseRegionKey(key: string): { x: number; y: number; z: number };
export declare function m29RegionForPosition(position: readonly number[], regionSize: number): { x: number; y: number; z: number };
export declare function m29EncodeRegion(record: Record<string, unknown>): Uint8Array;
export declare function m29DecodeRegion(buffer: Uint8Array | ArrayBuffer, label?: string): Record<string, unknown>;
export declare function m29ProceduralProvider(options?: Record<string, unknown>): Record<string, unknown>;
export declare function m29MemoryProvider(options?: Record<string, unknown>): Record<string, unknown>;
export declare function m29SerializedProvider(options?: Record<string, unknown>): Record<string, unknown>;
export declare function m29CreateStreamingWorld(backend: object, options?: Record<string, unknown>): Record<string, unknown>;
export declare const M29_FORMAT_INFO: Readonly<Record<string, unknown>>;
