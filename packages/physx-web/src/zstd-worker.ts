/** Per-request worker for the optional pinned lossless decoders. */
type Request = { decoderUrl: string; payload: ArrayBuffer; size: number; kind?: 'zstd'|'meshopt'; stride?: number };
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};
scope.onmessage = (event) => {
  void (async () => {
    try {
      const mod = await import(event.data.decoderUrl);
      let bytes:Uint8Array;
      if(event.data.kind==='meshopt') {
        const stride=event.data.stride!;
        await mod.MeshoptDecoder.ready;
        bytes=new Uint8Array(event.data.size);
        mod.MeshoptDecoder.decodeVertexBuffer(bytes,event.data.size/stride,stride,new Uint8Array(event.data.payload));
      } else {
        const decoder = new mod.ZSTDDecoder();
        await decoder.init();
        bytes = decoder.decode(new Uint8Array(event.data.payload), event.data.size);
      }
      const result = bytes.slice().buffer as ArrayBuffer;
      scope.postMessage({ bytes: result }, [result]);
    } catch (error) {
      scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
  })();
};
