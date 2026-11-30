/** Per-request worker for the optional pinned Three.js Zstandard decoder. */
type Request = { decoderUrl: string; payload: ArrayBuffer; size: number };
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};
scope.onmessage = (event) => {
  void (async () => {
    try {
      const mod = await import(event.data.decoderUrl) as { ZSTDDecoder: new () => {
        init(): Promise<unknown>; decode(input: Uint8Array, size: number): Uint8Array;
      } };
      const decoder = new mod.ZSTDDecoder();
      await decoder.init();
      const bytes = decoder.decode(new Uint8Array(event.data.payload), event.data.size);
      const result = bytes.slice().buffer as ArrayBuffer;
      scope.postMessage({ bytes: result }, [result]);
    } catch (error) {
      scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
  })();
};
