/** Hand-authored declarations for m29_network_provider.js (verbatim vendor copy). */
export declare function m29ContentDigest(bytes: Uint8Array | ArrayBuffer): Promise<string>;
export declare function m29ParseManifest(text: string): Record<string, unknown>;
export declare function m29CreateNetworkProvider(options?: Record<string, unknown>): Record<string, unknown>;
export declare const M29N_INFO: Readonly<Record<string, unknown>>;
