/** Hand-authored declarations for m26_recorder.js (verbatim vendor copy). */
export interface M26RecorderOptions {
  checkpointInterval?: number;
  hashInterval?: number;
  mode?: "deterministic" | "state" | "state-playback";
}
/** The recorder/playback objects are intentionally duck-typed at runtime. */
export interface M26RecordingHandle {
  readonly [key: string]: unknown;
}
export declare function m26CreateRecorder(
  scene: object,
  backend: object,
  incoming?: M26RecorderOptions,
): M26RecordingHandle;
export declare function m26LoadRecording(
  backend: object,
  bytes: Uint8Array | ArrayBuffer,
  options?: Record<string, unknown>,
): Promise<M26RecordingHandle>;
export declare const M26_FORMAT: Readonly<{
  MAGIC: number;
  FORMAT_VERSION: number;
  HEADER_BYTES: number;
  MAX_SECTIONS: number;
  SECTION: Readonly<Record<string, number>>;
  MODE: Readonly<Record<string, string>>;
}>;
