/** Bounded per-request worker for lossless gzip, Zstandard, and Meshoptimizer decoding. */
type Request = { decoderUrl?: string; payload: ArrayBuffer; size: number; kind: 'gzip'|'zstd'|'meshopt'; stride?: number };
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};
scope.onmessage = (event) => {
  void (async () => {
    try {
      let bytes:Uint8Array;
      if(event.data.kind==='gzip') {
        if(typeof DecompressionStream==='undefined') throw new Error('gzip DecompressionStream unavailable in worker');
        // Feed the transferred buffer as a single stream chunk. Blob construction
        // can clone the complete input and double the worker's compressed memory.
        const source=new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(new Uint8Array(event.data.payload)); controller.close(); },
        });
        const stream=source.pipeThrough(new DecompressionStream('gzip'));
        const reader=stream.getReader();
        bytes=new Uint8Array(event.data.size);
        let offset=0;
        try {
          for(;;) {
            const next=await reader.read();
            if(next.done) break;
            if(next.value.byteLength>bytes.byteLength-offset) throw new RangeError('gzip output exceeds declared byte length');
            bytes.set(next.value,offset); offset+=next.value.byteLength;
          }
        } catch(error) {
          await reader.cancel().catch(()=>undefined);
          throw error;
        } finally { reader.releaseLock(); }
        if(offset!==event.data.size) throw new Error('gzip output length mismatch');
      } else {
        if(!event.data.decoderUrl) throw new Error('decoder URL required');
        const mod = await import(event.data.decoderUrl);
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
      }
      const result = bytes.byteOffset===0 && bytes.byteLength===bytes.buffer.byteLength
        ? bytes.buffer as ArrayBuffer : bytes.slice().buffer as ArrayBuffer;
      scope.postMessage({ bytes: result }, [result]);
    } catch (error) {
      scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
  })();
};
