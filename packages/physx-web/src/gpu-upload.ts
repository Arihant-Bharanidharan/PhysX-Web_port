/** Bounded RGBA8 texture uploads on an existing WebGPU device and queue. */
export interface TextureUploadDevice {
  queue: { writeTexture(destination: {texture: unknown; origin: {x:number;y:number;z:number}}, data: Uint8Array,
    layout: {offset:number;bytesPerRow:number;rowsPerImage:number}, size: {width:number;height:number;depthOrArrayLayers:number}): void };
}
export interface TextureUploadOptions {
  maxBytesPerFrame?: number;
  maxPending?: number;
  maxQueuedBytes?: number;
  nextFrame?: () => Promise<void>;
}
export interface TextureUploadRequest {
  texture: unknown;
  width: number;
  height: number;
  /** Exact RGBA8 bytes; caller must not mutate them until the promise settles. */
  bytes: Uint8Array;
  signal?: AbortSignal;
}
export function createBoundedTextureUploader(device: TextureUploadDevice, options: TextureUploadOptions = {}) {
  const limit=options.maxBytesPerFrame??1024*1024, maxPending=options.maxPending??8,
    maxQueuedBytes=options.maxQueuedBytes??64*1024*1024;
  if(!device?.queue || typeof device.queue.writeTexture!=='function' || !Number.isSafeInteger(limit) || limit<4 ||
    !Number.isSafeInteger(maxPending) || maxPending<1 || !Number.isSafeInteger(maxQueuedBytes) || maxQueuedBytes<4)
    throw new RangeError('invalid texture upload configuration');
  const nextFrame=options.nextFrame??(()=>new Promise<void>(resolve=>{
    if(typeof requestAnimationFrame==='function') requestAnimationFrame(()=>resolve()); else setTimeout(resolve,0);
  }));
  let tail:Promise<void>=Promise.resolve(), pending=0, queuedBytes=0, submittedBytes=0, writes=0, maxWriteBytes=0, submissionMs=0;
  return Object.freeze({
    upload(request:TextureUploadRequest):Promise<void> {
      const {texture,width,height,bytes,signal}=request;
      if(!texture || !Number.isSafeInteger(width) || width<1 || !Number.isSafeInteger(height) || height<1 ||
        !(bytes instanceof Uint8Array) || !Number.isSafeInteger(width*height*4) || bytes.byteLength!==width*height*4 || width*4>limit)
        return Promise.reject(new RangeError('invalid or over-budget RGBA8 texture'));
      if(signal?.aborted) return Promise.reject(signal.reason);
      if(pending>=maxPending || queuedBytes+bytes.byteLength>maxQueuedBytes)
        return Promise.reject(new RangeError('texture upload queue capacity exceeded'));
      pending++; queuedBytes+=bytes.byteLength;
      const work=tail.then(async()=>{
        const rowBytes=width*4, rowsPerFrame=Math.floor(limit/rowBytes);
        for(let y=0;y<height;y+=rowsPerFrame) {
          if(signal?.aborted) throw signal.reason;
          await nextFrame();
          if(signal?.aborted) throw signal.reason;
          const rows=Math.min(rowsPerFrame,height-y), amount=rows*rowBytes;
          const started=performance.now();
          device.queue.writeTexture({texture,origin:{x:0,y,z:0}},bytes,
            {offset:y*rowBytes,bytesPerRow:rowBytes,rowsPerImage:rows},{width,height:rows,depthOrArrayLayers:1});
          submissionMs+=performance.now()-started;
          submittedBytes+=amount; writes++; maxWriteBytes=Math.max(maxWriteBytes,amount);
        }
      });
      tail=work.then(()=>undefined,()=>undefined);
      return work.finally(()=>{pending--; queuedBytes-=bytes.byteLength;});
    },
    getStats() { return {pending,queuedBytes,submittedBytes,writes,maxWriteBytes,submissionMs,maxBytesPerFrame:limit,maxQueuedBytes}; },
  });
}
