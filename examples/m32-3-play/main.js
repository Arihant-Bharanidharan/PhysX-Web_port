import { PhysX } from 'physx-web';

const output=document.querySelector('#output'), canvas=document.querySelector('#view');
const params=new URLSearchParams(location.search), fixture=params.get('fixture'), automated=params.has('test');
const isolation=params.get('isolation');
const isolationConcurrency=Number(params.get('isolationConcurrency')??2);
const base=`/build/${fixture}/assets`, started=0;
const order=params.get('order')==='eager-first'?['eager','progressive','warm']:['progressive','eager','warm'];
let mode=params.get('mode') ?? (automated?order[0]:'auto');
if(isolation) mode='progressive';
const requestedMode=isolation?`isolation-${isolation}`:mode;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const assert=(condition,message)=>{ if(!condition) throw Error(message); };
const startupMarks={moduleGraphReady:performance.now()};
const mark=name=>{startupMarks[name]=performance.now();};
const gcEvents=[];
let gcInstrumentationSupported=false;
try {
  if(PerformanceObserver.supportedEntryTypes?.includes('gc')) {
    const observer=new PerformanceObserver(list=>{for(const entry of list.getEntries()) gcEvents.push({startTime:entry.startTime,duration:entry.duration,kind:entry.detail?.kind??null});});
    observer.observe({type:'gc',buffered:true}); gcInstrumentationSupported=true;
  }
} catch {}

async function main() {
  // These module and network operations are independent of the manifest and
  // can proceed while the delivery cache and GPU device are being prepared.
  const interopPromise=PhysX.raw.modules.renderInterop();
  const threePromise=PhysX.raw.modules.threeWebGPU();
  const devicePromise=interopPromise.then(async m27=>{
    mark('interopModuleReady');
    const device=await m27.initializeWebGPUDevice({powerPreference:'high-performance',deferFluid:true});
    mark('gpuDeviceReady'); return device;
  });
  void devicePromise.catch(()=>{}); void threePromise.catch(()=>{});
  const manifest=await (await fetch(`${base}/manifest.json`)).json();
  mark('manifestParsed');
  const connection=navigator.connection;
  const bandwidthOverride=automated&&params.has('testBandwidth')?Number(params.get('testBandwidth')):NaN;
  const latencyOverride=automated&&params.has('testLatency')?Number(params.get('testLatency')):NaN;
  const estimatedBandwidth=Number.isFinite(bandwidthOverride)&&bandwidthOverride>0?bandwidthOverride:
    Number.isFinite(connection?.downlink) && connection.downlink>0 ? connection.downlink*125000 : 10_000_000;
  const estimatedLatency=Number.isFinite(latencyOverride)&&latencyOverride>=0?latencyOverride:
    Number.isFinite(connection?.rtt) ? connection.rtt : 20;
  const automatic=mode==='auto';
  const cacheBudget=manifest.tier==='large'?192*1024*1024:manifest.tier==='medium'?64*1024*1024:2*1024*1024;
  const cache=await PhysX.assets.createIndexedDBAssetCache({name:'m32-3-play-cache',budgetBytes:cacheBudget});
  if(automated && mode!=='warm') await cache.clear();
  const hints=automatic && cache.has?await Promise.all(manifest.assets.map(asset=>cache.has(asset.sha256))):[];
  const adaptive=PhysX.assets.chooseAdaptiveDelivery({assets:manifest.assets.map((asset,index)=>({id:asset.id,
    canonicalBytes:asset.byteLength,compressedBytes:asset.encodedByteLength,identityAvailable:!!asset.identityUrl,
    cached:hints[index]===true,
    decodeBytesPerSecond:100_000_000,requiredForStart:manifest.regions[0].required.includes(asset.id) ||
      manifest.regions[0].optional.includes(asset.id)})),bandwidthBytesPerSecond:estimatedBandwidth,latencyMs:estimatedLatency,
    availableMemoryBytes:64*1024*1024,maxConcurrent:2});
  if(automatic) mode=adaptive.mode;
  const representations=Object.fromEntries(manifest.assets.map(asset=>[asset.id,{
    ...(asset.identityUrl?{identity:{url:asset.identityUrl}}:{}),
    compressed:{url:asset.url,encoding:asset.encoding,encodedByteLength:asset.encodedByteLength,meshoptStride:asset.meshoptStride}}]));
  const selectedManifest=automatic?PhysX.assets.selectAdaptiveRepresentations(manifest,adaptive,representations):manifest;
  const assetsById=new Map(selectedManifest.assets.map(asset=>[asset.id,asset]));
  const regionVisualAssetIds=key=>{
    const region=manifest.worldRegions[key]; if(!region) return [];
    return [...region.visual.chunks,...(region.extraVisuals??[]).flatMap(item=>item.chunks),
      ...Object.values(region.extras??{}).flatMap(item=>item.chunks)];
  };
  const initialVisualIds=new Set(regionVisualAssetIds('0,0,0'));
  const isolationVisualIds=[...new Set(manifest.regions.filter(region=>region.id!=='0,0,0')
    .flatMap(region=>region.optional??[]).filter(id=>!initialVisualIds.has(id)))];
  const delivery=await PhysX.assets.createProgressiveDelivery(selectedManifest,{persistentCache:params.has('profileDisableIdb')?undefined:cache,
    maxConcurrent:isolation?isolationConcurrency:2,
    resourceProfile:params.get('resourceProfile')??'auto',
    backgroundPolicy:params.get('backgroundPolicy')??'fixed',
    gzipMode:params.get('decodeMode')??'auto',zstdMode:params.get('decodeMode')??'auto',meshoptMode:params.get('decodeMode')??'auto',
    maxBackgroundConcurrency:params.has('backgroundConcurrency')?Number(params.get('backgroundConcurrency')):undefined,
    maxBackgroundBytesInFlight:params.has('backgroundBytes')?Number(params.get('backgroundBytes')):undefined,
    cacheBudgetBytes:manifest.tier==='large'?192*1024*1024:64*1024*1024});
  mark('cacheAndDeliveryReady');
  const eagerAssets=mode==='eager'?Promise.all(manifest.assets.map(asset=>delivery.load(asset.id))):Promise.resolve();
  const initialVisual=manifest.worldRegions['0,0,0'].visual;
  const criticalAssets=Promise.all([delivery.stageRegion('0,0,0'),
    delivery.loadChunks(initialVisual.chunks,initialVisual.sha256,initialVisual.byteLength)]);
  void eagerAssets.catch(()=>{}); void criticalAssets.catch(()=>{});
  const descriptors=Object.fromEntries(Object.entries(manifest.worldRegions).map(([key,value])=>[key,value.collision]));
  const provider=await PhysX.streaming.createDeliveryRegionProvider(delivery,descriptors);
  const m27=await interopPromise;
  const device=await devicePromise;
  const backend=await m27.getDeviceBackend(device);
  assert(!backend.adapter?.isFallbackAdapter,'fallback WebGPU adapter is not qualified');
  const world=await PhysX.streaming.createWorld({backend,regionSize:12,activeRadius:0,preloadRadius:0,
    maxResidentRegions:3,gpuMemoryBudgetBytes:32768,deterministic:true});
  world.registerRegionProvider(provider);
  world.setInterestPoint('player',{position:[1,1,3],priority:100});
  const regionActivationMs=[];
  const ensure=async key=>{
    const ensureStarted=performance.now();
    for(let i=0;i<500;i++) {
      await world.updateStreaming();
      const state=world.getRegionResidency(key).state;
      if(state==='ACTIVE') { const end=performance.now(); regionActivationMs.push({region:key,start:ensureStarted,end,durationMs:end-ensureStarted}); return; }
      if(state==='FAILED') throw Error(`region ${key} failed`);
      await sleep(5);
    }
    throw Error(`region ${key} did not activate`);
  };
  await ensure('0,0,0');
  mark('firstRegionActive');
  mark('pipelinePreparationStarted');
  const pipelinePreparation=world.scene?.preparePipelines?.();
  const player=await world.scene.createBody({mass:1,position:[1,1,3],shape:{type:'sphere',radius:.5},
    restitution:.1,staticFriction:.6,dynamicFriction:.5});
  const T=await threePromise;
  mark('rendererModuleReady');
  const renderer=new T.WebGPURenderer({canvas,device,antialias:true});
  await renderer.init();
  mark('rendererInitialized');
  assert(renderer.backend.isWebGPUBackend === true,'renderer is not WebGPU');
  renderer.setSize(640,360,false);
  const scene=new T.Scene(); scene.background=new T.Color(0x172832);
  const camera=new T.PerspectiveCamera(50,640/360,.1,150);
  scene.add(new T.HemisphereLight(0xddeeff,0x38421d,2));
  const sun=new T.DirectionalLight(0xffffff,2); sun.position.set(4,12,7); scene.add(sun);
  const playerMesh=new T.Mesh(new T.SphereGeometry(.5,24,16),new T.MeshStandardMaterial({color:0xf5bd47}));
  scene.add(playerMesh);
  const keys=new Set();
  addEventListener('keydown',e=>keys.add(e.key.toLowerCase()));
  addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
  const controlForce=()=>{
    const x=(keys.has('d')||keys.has('arrowright')?1:0)-(keys.has('a')||keys.has('arrowleft')?1:0);
    const z=(keys.has('s')||keys.has('arrowdown')?1:0)-(keys.has('w')||keys.has('arrowup')?1:0);
    return [x*35,0,z*35];
  };
  const visualRegions=new Set();
  const parsedExtras={};
  const striped=params.get('whole')!=='1', ownedGpuTextures=[];
  const uploader=striped?await PhysX.assets.createBoundedTextureUploader(device,{maxBytesPerFrame:1024*1024}):null;
  let maxUploadBytes=0, uploadCalls=0, readbackFixture=null, largeReadbackFixture=null;
  let workerParsingMs=0, textureUploadSubmitMs=0;
  const preparationEvents=[];
  const recordPreparation=(kind,start,end)=>preparationEvents.push({kind,start,end,durationMs:end-start});
  async function parseExtra(kind,bytes) {
    const started=performance.now();
    const worker=new Worker(new URL('./asset-worker.js',import.meta.url),{type:'module'});
    try {
      return await new Promise((resolve,reject)=>{
        worker.onmessage=event=>event.data.error?reject(Error(event.data.error)):resolve(event.data);
        worker.onerror=event=>reject(Error(event.message));
        const buffer=bytes.buffer;
        worker.postMessage({kind,bytes:buffer},[buffer]);
      });
    } finally { worker.terminate(); const end=performance.now(); workerParsingMs+=end-started; recordPreparation(`parse:${kind}`,started,end); }
  }
  let uploadTail=Promise.resolve();
  const loadVisual=async (key,activate=true)=>{
    if(visualRegions.has(key)) return;
    const descriptor=manifest.worldRegions[key];
    const visuals=[descriptor.visual,...(descriptor.extraVisuals??[])], textures=[];
    const regionSceneObjects=[];
    for(const visual of visuals) {
      const pixels=await delivery.loadChunks(visual.chunks,visual.sha256,visual.byteLength,undefined,{priority:-1,background:true});
      if(params.has('profileNoGpuUploads')&&key!=='0,0,0') continue;
      const upload=uploadTail.then(async()=>{
      const uploadStart=performance.now();
      const width=visual.width??64, height=visual.height??64;
      let texture;
      // queue.writeTexture and later renders share one GPU queue; their order is
      // guaranteed without blocking the main thread on a completion fence.
      if(striped) {
        const gpu=device.createTexture({size:[width,height,1],format:'rgba8unorm',
          usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC});
        ownedGpuTextures.push(gpu);
        await delivery.waitForBackgroundSlack();
        await uploader.upload({texture:gpu,width,height,bytes:pixels});
        const stats=uploader.getStats(); textureUploadSubmitMs=stats.submissionMs;
        maxUploadBytes=stats.maxWriteBytes; uploadCalls=stats.writes;
        texture=new T.ExternalTexture(gpu); texture.image={width,height}; texture.flipY=false;
        texture.generateMipmaps=false; texture.magFilter=T.NearestFilter; texture.minFilter=T.NearestFilter;
        texture.needsUpdate=true; renderer.initTexture(texture);
        if(automated && !readbackFixture && width===64) readbackFixture={gpu,pixels:pixels.slice(),width,height};
        if(automated && !largeReadbackFixture && width>64) largeReadbackFixture={gpu,pixels:pixels.slice(),width,height};
      } else {
        texture=new T.DataTexture(pixels,width,height,T.RGBAFormat); texture.needsUpdate=true;
        await new Promise(resolve=>requestAnimationFrame(resolve));
        const uploadStarted=performance.now(); renderer.initTexture(texture);
        textureUploadSubmitMs+=performance.now()-uploadStarted;
        maxUploadBytes=Math.max(maxUploadBytes,pixels.byteLength); uploadCalls++;
      }
      recordPreparation('gpu-upload',uploadStart,performance.now());
      return texture;
      });
      uploadTail=upload.then(()=>{}); textures.push(await upload);
    }
    const x=Number(key.split(',')[0])*12, tileWidth=12/textures.length;
    for(let i=0;i<textures.length;i++) {
      const ground=new T.Mesh(new T.BoxGeometry(tileWidth,.15,12),new T.MeshStandardMaterial({map:textures[i]}));
      ground.position.set(x+(i+.5)*tileWidth,-.1,6); regionSceneObjects.push(ground);
    }
    const obstacle=new T.Mesh(new T.SphereGeometry(1,24,16),new T.MeshStandardMaterial({map:textures[0],roughness:.7}));
    obstacle.position.set(x+8,1,3); regionSceneObjects.push(obstacle);
    for(const [kind,asset] of Object.entries(descriptor.extras??{})) {
      const bytes=await delivery.loadChunks(asset.chunks,asset.sha256,asset.byteLength,undefined,{priority:-1,background:true});
      const parsed=await parseExtra(kind,bytes);
      if(kind==='geometry') {
        const geometry=new T.BufferGeometry();
        geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(parsed.bytes),3));
        geometry.setAttribute('normal',new T.BufferAttribute(new Float32Array(parsed.normals),3));
        const terrain=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x5d784b}));
        terrain.position.x=x; regionSceneObjects.push(terrain);
        parsedExtras.geometryVertices=parsed.vertices;
      } else if(kind==='audio') parsedExtras.audioSamples=parsed.samples;
      else if(kind==='animation') parsedExtras.animationKeyframes=parsed.keyframes;
    }
    if(activate) for(const object of regionSceneObjects) scene.add(object);
    visualRegions.add(key);
  };
  await Promise.all([eagerAssets,criticalAssets]); mark('eagerAssetsReady');
  await loadVisual('0,0,0');
  let residentPreloadMs=0, allAssetsResidentBeforeFrames=false;
  if(isolation) {
    const preloadStart=performance.now();
    // Collision payloads are staged identically before the measured frame
    // window so the four conditions compare the same physics trajectory.
    await Promise.all(manifest.regions.filter(region=>region.id!=='0,0,0')
      .map(region=>delivery.stageRegion(region.id)));
    if(isolation==='A') {
      await Promise.all(selectedManifest.assets.map(asset=>delivery.load(asset.id)));
      await Promise.all(['1,0,0','2,0,0'].map(key=>loadVisual(key,false)));
      allAssetsResidentBeforeFrames=true;
      delivery.cancel();
    }
    residentPreloadMs=performance.now()-preloadStart;
  }
  if(pipelinePreparation) await pipelinePreparation;
  mark('pipelinePreparationDone');
  mark('firstVisualUploaded');
  let frameCount=0, spikes=0, maxFrame=0, frameSubmissionWorkMs=0, firstRenderAt=null, firstFrameStarted=null,
    last=performance.now(), lastRafTimestamp=null, peakJsHeap=performance.memory?.usedJSHeapSize ?? null;
  const frameTimes=[], rafIntervals=[], rafSamples=[], frameTimelines=[], trajectorySamples=[], gpuFences=[],
    framePhases={simulationMs:[],stateReadbackMs:[],renderSubmitMs:[],gpuCompletionMs:[]};
  let agentMemoryBytes=null, memoryMeasurementError=null;
  const sampleMemory=async()=>{
    if(!performance.measureUserAgentSpecificMemory) return;
    try {
      const sample=await performance.measureUserAgentSpecificMemory();
      agentMemoryBytes=sample.bytes;
    } catch(error) { memoryMeasurementError=String(error); }
  };
  async function frame(force=[0,0,0], impulse=false) {
    const rafTimestamp=automated?await new Promise(resolve=>requestAnimationFrame(resolve)):performance.now();
    const tick=performance.now();
    const timeline={rafTimestamp,phases:{}};
    if(firstFrameStarted===null) firstFrameStarted=tick;
    const phaseStart=performance.now();
    await world.step(1/60,[impulse ? {body:player,impulse:force} : {body:player,force}]);
    timeline.phases.simulation={start:phaseStart,end:performance.now()};
    framePhases.simulationMs.push(timeline.phases.simulation.end-phaseStart);
    if(frameCount===0) mark('firstPhysicsStepDone');
    const readbackStart=performance.now();
    const state=await world.scene.getState();
    timeline.phases.stateReadback={start:readbackStart,end:performance.now()};
    framePhases.stateReadbackMs.push(timeline.phases.stateReadback.end-readbackStart);
    if(frameCount===0) mark('firstPhysicsReadbackDone');
    const index=world.scene.getBodyIdentities().findIndex(x=>x.id===player.id);
    assert(index>=0,'player disappeared');
    const p=state.bodies[index];
    if(isolation) trajectorySamples.push([p.posX,p.posY,p.posZ,p.linVelX,p.linVelY,p.linVelZ]);
    playerMesh.position.set(p.posX,p.posY,p.posZ);
    camera.position.set(p.posX-5,p.posY+6,p.posZ+10); camera.lookAt(p.posX+3,p.posY,p.posZ);
    const renderStart=performance.now(); renderer.render(scene,camera);
    timeline.phases.renderSubmit={start:renderStart,end:performance.now()};
    framePhases.renderSubmitMs.push(timeline.phases.renderSubmit.end-renderStart);
    if(isolation && frameCount>0 && frameCount%30===0) {
      const submittedAt=performance.now();
      const fence={submittedAt,completedAt:null,latencyMs:null};
      fence.done=device.queue.onSubmittedWorkDone().then(()=>{
        fence.completedAt=performance.now(); fence.latencyMs=fence.completedAt-fence.submittedAt;
      });
      gpuFences.push(fence);
    }
    if(frameCount===0) mark('firstRenderSubmitted');
    // First-playable measurement requires a completed frame. Later frames can
    // queue in order; the benchmark fences the entire run before reporting.
    const gpuWaitStart=performance.now();
    if(frameCount===0 || params.get('sync')==='1') await device.queue.onSubmittedWorkDone();
    timeline.phases.gpuCompletion={start:gpuWaitStart,end:performance.now(),waited:frameCount===0||params.get('sync')==='1'};
    framePhases.gpuCompletionMs.push(timeline.phases.gpuCompletion.waited?timeline.phases.gpuCompletion.end-gpuWaitStart:0);
    if(firstRenderAt===null) firstRenderAt=performance.now()-started;
    const elapsed=performance.now()-tick, gap=performance.now()-last;
    const previousRafTimestamp=lastRafTimestamp;
    const rafGap=automated&&previousRafTimestamp!==null?rafTimestamp-previousRafTimestamp:null;
    last=performance.now(); lastRafTimestamp=rafTimestamp;
    maxFrame=Math.max(maxFrame,elapsed,gap,rafGap??0); if(rafGap!==null&&rafGap>50) spikes++; frameCount++; frameSubmissionWorkMs+=elapsed; frameTimes.push(elapsed);
    if(rafGap!==null) { rafIntervals.push(rafGap); rafSamples.push({start:previousRafTimestamp,end:rafTimestamp,intervalMs:rafGap}); }
    delivery.reportFrameMetrics({frameIntervalMs:rafGap??elapsed,
      simulationMs:timeline.phases.simulation.end-timeline.phases.simulation.start,
      stateReadbackMs:timeline.phases.stateReadback.end-timeline.phases.stateReadback.start,
      renderSubmitMs:timeline.phases.renderSubmit.end-timeline.phases.renderSubmit.start,
      memoryUsedBytes:performance.memory?.usedJSHeapSize,
      memoryLimitBytes:performance.memory?.jsHeapSizeLimit});
    if(peakJsHeap!==null) peakJsHeap=Math.max(peakJsHeap,performance.memory.usedJSHeapSize);
    frameTimelines.push(timeline);
    return p;
  }
  let current=await frame();
  const firstPlayableMs=performance.now()-started;
  mark('firstPlayable');
  const startupBytes=delivery.getTelemetry().transferredBytes;
  const startupNetworkBytes=performance.getEntriesByType('resource').reduce((n,r)=>n+r.transferSize,0);
  const runtimeEntries=performance.getEntriesByType('resource').filter(r=>r.name.includes('/node_modules/'));
  const runtimeTransferBytes=runtimeEntries.reduce((n,r)=>n+r.transferSize,0);
  const runtimeCacheHits=runtimeEntries.filter(r=>r.transferSize===0).length;
  const gpuStartupCalls=(globalThis.__m31GpuCalls??[]).filter(call=>call.start<=firstPlayableMs);
  const fluidLoadedAtStartup=performance.getEntriesByType('resource').some(r=>r.name.includes('/m30_fluid_engine.js'));
  output.textContent=`Playable: ${firstPlayableMs.toFixed(0)} ms; ${startupBytes} asset bytes.`;
  // Predict the next region from motion, then finish the rest of this small
  // world in the background. Fetching does not activate collision regions.
  const prefetches=new Map(), prefetchOrder=[];
  const prefetch=key=>{
    if(!manifest.worldRegions[key] || key==='0,0,0') return Promise.resolve();
    if(!prefetches.has(key)) {
      prefetchOrder.push(key);
      prefetches.set(key,Promise.all([delivery.stageRegion(key,undefined,{priority:-1,background:true}),delivery.prefetchRegion(key)])
        .then(()=>loadVisual(key,!isolation)));
    }
    return prefetches.get(key);
  };
  const predict=p=>{
    const region=Math.max(0,Math.min(2,Math.floor(p.posX/12)));
    const direction=p.linVelX<-.05?-1:1;
    return `${Math.max(0,Math.min(2,region+direction))},0,0`;
  };
  const next=predict(current);
  let downloadOnlyMetrics={requests:0,encodedBytes:0,elapsedMs:0};
  let decodeOnlyMetrics={assetCount:0,elapsedMs:0};
  const runDownloadOnly=async()=>{
    const begin=performance.now();
    for(let offset=0;offset<isolationVisualIds.length;offset+=2) {
      const batch=isolationVisualIds.slice(offset,offset+2);
      const values=await Promise.all(batch.map(async id=>{
        const asset=assetsById.get(id); if(!asset) throw Error(`missing isolation asset ${id}`);
        const response=await fetch(asset.url,{cache:'no-store'});
        if(!response.ok) throw Error(`asset fetch ${id} failed: ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
      }));
      downloadOnlyMetrics.requests+=batch.length;
      downloadOnlyMetrics.encodedBytes+=values.reduce((sum,bytes)=>sum+bytes.byteLength,0);
    }
    downloadOnlyMetrics.elapsedMs=performance.now()-begin;
  };
  const runDecodeOnly=async()=>{
    const begin=performance.now();
    for(let offset=0;offset<isolationVisualIds.length;offset+=2) {
      const batch=isolationVisualIds.slice(offset,offset+2);
      await Promise.all(batch.map(id=>delivery.load(id,undefined,{priority:-1,background:true})));
    }
    decodeOnlyMetrics={assetCount:isolationVisualIds.length,elapsedMs:performance.now()-begin};
  };
  const productionBackground=()=>prefetch(next).then(()=>Promise.all(['1,0,0','2,0,0'].map(prefetch)));
  const backgroundStart=performance.now();
  const backgroundTelemetryStart=delivery.getTelemetry();
  const background=isolation==='A'?Promise.resolve()
    :isolation==='B'?runDownloadOnly()
    :isolation==='C'?runDecodeOnly()
    :productionBackground();
  let backgroundDone=false;
  let backgroundFinishedAt=null;
  let backgroundTelemetryEnd=null;
  void background.then(()=>{backgroundDone=true;backgroundFinishedAt=performance.now();backgroundTelemetryEnd=delivery.getTelemetry();},()=>{
    backgroundDone=true;backgroundFinishedAt=performance.now();backgroundTelemetryEnd=delivery.getTelemetry();
  });
  if(automated) {
    const verifyTexture=async fixture=>{
      assert(fixture,'missing upload verification texture');
      const {gpu,pixels,width,height}=fixture;
      const buffer=device.createBuffer({size:pixels.byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      const encoder=device.createCommandEncoder();
      encoder.copyTextureToBuffer({texture:gpu},{buffer,bytesPerRow:width*4},{width,height,depthOrArrayLayers:1});
      device.queue.submit([encoder.finish()]); await buffer.mapAsync(GPUMapMode.READ);
      const copied=new Uint8Array(buffer.getMappedRange());
      assert(pixels.every((value,i)=>value===copied[i]),'GPU texture upload changed canonical bytes');
      buffer.unmap(); buffer.destroy();
    };
    const target=new T.RenderTarget(64,64);
    renderer.setRenderTarget(target); renderer.render(scene,camera);
    await device.queue.onSubmittedWorkDone();
    const pixels=await renderer.readRenderTargetPixelsAsync(target,0,0,64,64);
    renderer.setRenderTarget(null); target.dispose();
    const frameDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels)))
      .map(value=>value.toString(16).padStart(2,'0')).join('');
    const colors=new Set();
    for(let i=0;i<pixels.length;i+=4) colors.add(`${pixels[i]},${pixels[i+1]},${pixels[i+2]}`);
    assert(colors.size>2,`WebGPU render target lacks visible geometry (${colors.size} colors)`);
    const before=current;
    dispatchEvent(new KeyboardEvent('keydown',{key:'d'}));
    current=await frame(controlForce());
    dispatchEvent(new KeyboardEvent('keyup',{key:'d'}));
    assert(current.posX>before.posX,'keyboard input did not move the player');
    let collision=false, collisionVelocity=null;
    for(let i=0;i<65;i++) {
      current=await frame([8-current.linVelX,0,-current.linVelZ],true);
      if(current.posX>5 && current.posX<8 && current.linVelX<5) {
        collision=true; collisionVelocity=current.linVelX; break;
      }
    }
    assert(collision,`collision impulse was not observed: ${JSON.stringify(current)}`);
    for(let i=0;i<35;i++) current=await frame([-current.linVelX,0,6-current.linVelZ],true);
    for(let i=0;i<90 && current.posX<12.1;i++) {
      if(current.posX>10 && world.getRegionResidency('1,0,0').state!=='ACTIVE') {
        world.setInterestPoint('player',{position:[13,1,3],priority:100});
        await ensure('1,0,0');
      }
      current=await frame([8-current.linVelX,0,-current.linVelZ],true);
    }
    assert(current.posX>=12,`player failed to cross region boundary: ${JSON.stringify(current)}`);
    world.setInterestPoint('player',{position:[current.posX,1,3],priority:100});
    await ensure('1,0,0');
    assert(world.getRegionResidency('1,0,0').state==='ACTIVE','second collision region did not activate');
    await frame();
    const scenarioFrames=frameCount;
    if(isolation) await background;
    else while(!backgroundDone) await frame();
    await background;
    await Promise.all(gpuFences.map(fence=>fence.done));
    await device.queue.onSubmittedWorkDone();
    const completedFrameMs=performance.now()-firstFrameStarted;
    if(striped && !isolation) {
      await verifyTexture(readbackFixture);
      if(manifest.tier!=='small' && !isolation) await verifyTexture(largeReadbackFixture);
    }
    await sampleMemory();
    const entries=mode===order[0]?{}:JSON.parse(sessionStorage.getItem('m32-3-comparison') || '{}');
    const sortedFrames=[...frameTimes].sort((a,b)=>a-b);
    const sortedRaf=[...rafIntervals].sort((a,b)=>a-b);
    const summarize=samples=>{const sorted=[...samples].sort((a,b)=>a-b);return {count:sorted.length,
      medianMs:sorted.length?sorted[Math.floor((sorted.length-1)*.5)]:null,
      p95Ms:sorted.length?sorted[Math.floor((sorted.length-1)*.95)]:null,maxMs:sorted.length?sorted[sorted.length-1]:null};};
    const framePhaseSummary=Object.fromEntries(Object.entries(framePhases).map(([key,value])=>[key,summarize(value)]));
    const resources=performance.getEntriesByType('resource').map(r=>({name:new URL(r.name).pathname,
      transferSize:r.transferSize,duration:r.duration})).sort((a,b)=>b.transferSize-a.transferSize).slice(0,15);
    const rafStallDiagnostics=rafSamples.filter(sample=>sample.intervalMs>50).map(sample=>({
      ...sample,
      overlappingFramePhases:frameTimelines.flatMap(frame=>Object.entries(frame.phases)
        .filter(([,phase])=>phase.start<sample.end&&phase.end>sample.start)
        .map(([kind,phase])=>({frameRafTimestamp:frame.rafTimestamp,kind,durationMs:phase.end-phase.start,waited:phase.waited??undefined}))),
      overlappingPreparation:preparationEvents.filter(event=>event.start<sample.end&&event.end>sample.start),
      overlappingLongTasks:(globalThis.__m32LongTasks??[]).filter(task=>task.start<sample.end&&task.start+task.duration>sample.start),
      overlappingGcEvents:gcEvents.filter(event=>event.startTime<sample.end&&event.startTime+event.duration>sample.start),
      overlappingAssetRequests:performance.getEntriesByType('resource').filter(resource=>
        new URL(resource.name).pathname.includes('/assets/')&&resource.startTime<sample.end&&resource.responseEnd>sample.start)
        .map(resource=>({name:new URL(resource.name).pathname,transferSize:resource.transferSize,duration:resource.duration})),
    }));
    const deliveryTelemetry=delivery.getTelemetry();
    const pipelineCalls=(globalThis.__m31GpuCalls??[]).filter(call=>call.name==='createComputePipelineAsync');
    const hitCount=deliveryTelemetry.cacheHits+deliveryTelemetry.persistentHits;
    const cacheHitRate=hitCount/(hitCount+deliveryTelemetry.requests||1);
    const decompressionBytesPerSecond=deliveryTelemetry.decompressionMs>0?
      deliveryTelemetry.decompressedBytes*1000/deliveryTelemetry.decompressionMs:null;
    const resultKey=requestedMode==='auto'?'auto':mode;
    entries[resultKey]={requestedMode,selectedMode:mode,firstRenderedMs:firstRenderAt,firstPlayableMs,startupBytes,startupNetworkBytes,runtimeTransferBytes,runtimeCacheHits,startupMarks,
      gpuStartupCalls,pipelineCallsAfterFirstPlayable:pipelineCalls.filter(call=>call.start>firstPlayableMs),cacheHitRate,decompressionBytesPerSecond,
      adaptiveInputs:{bandwidthBytesPerSecond:estimatedBandwidth,latencyMs:estimatedLatency,decodeBytesPerSecond:100_000_000},adaptive,
      longTasks:globalThis.__m32LongTasks,gcEvents,gcInstrumentationSupported,largestResources:resources,rafStallDiagnostics,
      completeBytes:deliveryTelemetry.transferredBytes,telemetry:deliveryTelemetry,frameCount,scenarioFrames,spikes,maxFrame,peakJsHeap,
      frameMedianMs:sortedFrames[Math.floor((sortedFrames.length-1)*.5)],frameP95Ms:sortedFrames[Math.floor((sortedFrames.length-1)*.95)],
      rafIntervalMedianMs:summarize(sortedRaf).medianMs,
      rafIntervalP95Ms:summarize(sortedRaf).p95Ms,
      largestRafIntervalMs:summarize(sortedRaf).maxMs,
      streamingIntervalsOver50Ms:spikes,framePhaseSummary,
      agentMemoryBytes,memoryMeasurementError,
      frameSubmissionWorkMs,completedFrameMs,completedFramesPerSecond:frameCount*1000/completedFrameMs,renderedColors:colors.size,frameDigest,
      workerParsingMs,textureUploadSubmitMs,maxUploadBytes,uploadCalls,striped,
      wasmInitialization:'not used',physicsCooking:'not performed: serialized region payloads',
      playerStartX:before.posX,playerEndX:current.posX,playerEndZ:current.posZ,collisionVelocity,
      active:world.listResidentRegions(),visualRegions:[...visualRegions],
      prefetchOrder,parsedExtras,adapter:backend.device,cache:await cache.inspect(),engineMemory:world.getStreamingStats().memory,
      runtimeResources:{hardwareConcurrency:navigator.hardwareConcurrency??null,
        deviceMemoryGiB:navigator.deviceMemory??null,jsHeapLimitBytes:performance.memory?.jsHeapSizeLimit??null}};
    entries[resultKey].regionActivationMs=regionActivationMs;
    entries[resultKey].preparationEvents=preparationEvents;
    sessionStorage.setItem('m32-3-comparison',JSON.stringify(entries));
    if(isolation) {
      backgroundTelemetryEnd??=delivery.getTelemetry();
      const backgroundWorkerTelemetry={workerDecodes:backgroundTelemetryEnd.workerDecodes-backgroundTelemetryStart.workerDecodes,
        workerDecodedBytes:backgroundTelemetryEnd.workerDecodedBytes-backgroundTelemetryStart.workerDecodedBytes,
        workerBusyMs:backgroundTelemetryEnd.workerBusyMs-backgroundTelemetryStart.workerBusyMs,
        activePeak:backgroundTelemetryEnd.workerDecodesInFlightPeak,
        workerBufferBytesPeak:backgroundTelemetryEnd.workerBufferBytesPeak};
      const trajectoryDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(JSON.stringify(trajectorySamples)))))
        .map(value=>value.toString(16).padStart(2,'0')).join('');
      entries[resultKey]={...entries[resultKey],isolation,isolationConcurrency,allAssetsResidentBeforeFrames,residentPreloadMs,
        backgroundDurationMs:isolation==='A'?0:backgroundFinishedAt-backgroundStart,
        backgroundStartEpochMs:performance.timeOrigin+backgroundStart,
        backgroundFinishedEpochMs:performance.timeOrigin+(backgroundFinishedAt??backgroundStart),
        backgroundWorkerTelemetry,
        backgroundDownload:downloadOnlyMetrics,
        backgroundDecode:decodeOnlyMetrics,gpuCompletionFenceLatencyMs:gpuFences.map(fence=>fence.latencyMs),
        gpuCompletionFenceCount:gpuFences.length,trajectoryDigest,trajectorySamples,
        longTaskSummary:{count:(globalThis.__m32LongTasks??[]).length,
          totalDurationMs:(globalThis.__m32LongTasks??[]).reduce((sum,task)=>sum+task.duration,0),
          maximumMs:Math.max(0,...(globalThis.__m32LongTasks??[]).map(task=>task.duration))},
        assetProcessingSummary:preparationEvents.reduce((result,event)=>{
          result[event.kind]=(result[event.kind]??0)+event.durationMs; return result;
        },{}),streamingAssetProcessingSummary:preparationEvents.filter(event=>event.start>=backgroundStart)
          .reduce((result,event)=>{result[event.kind]=(result[event.kind]??0)+event.durationMs;return result;},{})};
      output.textContent='M31_B_ISOLATION_PASS\n'+JSON.stringify(entries[resultKey]);
      await world.destroy(); renderer.dispose(); for(const texture of ownedGpuTextures) texture.destroy(); cache.close(); return;
    }
    if(params.has('single')) {
      assert(requestedMode==='auto','single mode is reserved for automatic-selection measurements');
      assert(entries.auto.adaptive?.mode===entries.auto.selectedMode,'automatic selection was not applied to execution');
      output.textContent='M31_B_AUTO_MODE_PASS\n'+JSON.stringify(entries.auto);
      await world.destroy(); renderer.dispose(); for(const texture of ownedGpuTextures) texture.destroy(); cache.close(); return;
    }
    if(mode===order[order.length-1]) {
      assert(entries.progressive && entries.eager && entries.warm,'comparison is incomplete');
      assert(entries.progressive.startupBytes<entries.progressive.completeBytes,'progressive startup loaded the whole world');
      assert(entries.eager.startupBytes===entries.progressive.completeBytes,'eager did not load the same world');
      assert(entries.warm.startupBytes===0 && entries.warm.telemetry.persistentHits===manifest.assets.length,'warm cache was not reused');
      assert(entries.progressive.frameDigest===entries.eager.frameDigest && entries.eager.frameDigest===entries.warm.frameDigest,
        'initial rendered image differed between delivery modes');
      if(params.has('runtimeCache')) assert(entries.warm.runtimeCacheHits>0 &&
        entries.warm.runtimeTransferBytes<entries.progressive.runtimeTransferBytes,'immutable runtime cache was not reused');
      if(striped) assert(maxUploadBytes<=1024*1024,'GPU upload exceeded per-frame byte budget');
      if(manifest.tier!=='small') assert(parsedExtras.geometryVertices>0 && parsedExtras.audioSamples>0 && parsedExtras.animationKeyframes>0,
        'mixed benchmark assets did not parse');
      assert(entries.progressive.scenarioFrames===entries.eager.scenarioFrames && entries.eager.scenarioFrames===entries.warm.scenarioFrames,
        'gameplay trajectories had different frame counts');
      assert(!fluidLoadedAtStartup,'deferred fluid module loaded during rigid-body startup');
      await backend.loadFluid();
      const fluid=world.scene.createFluidDomain({type:'liquid',resolution:[4,4,4],cellSize:.5,maxParticles:8});
      assert(fluid.__m30Fluid===true,'deferred M30 creation failed');
      fluid.destroy();
      const candidate=manifest.assets.find(asset=>asset.identityUrl);
      if(candidate) {
        const directDecision=PhysX.assets.chooseAdaptiveDelivery({assets:[{id:candidate.id,
          canonicalBytes:candidate.byteLength,compressedBytes:candidate.encodedByteLength,
          decodeBytesPerSecond:1,requiredForStart:true}],bandwidthBytesPerSecond:1_000_000,
          latencyMs:20,availableMemoryBytes:1_000_000});
        const directManifest=PhysX.assets.selectAdaptiveRepresentations({version:1,assets:[candidate],regions:[]},
          directDecision,{[candidate.id]:representations[candidate.id]});
        assert(directManifest.assets[0].encoding==='identity','small identity representation was not selected');
        const directLoader=await PhysX.assets.createProgressiveDelivery(directManifest);
        await directLoader.load(candidate.id);
        assert(directLoader.getTelemetry().integrityFailures===0,'identity representation failed integrity');
      }
      output.textContent='M32_3_PLAY_INTEGRATION_PASS\n'+JSON.stringify(entries);
      await world.destroy(); renderer.dispose(); for(const texture of ownedGpuTextures) texture.destroy(); cache.close(); return;
    }
    await world.destroy(); renderer.dispose(); for(const texture of ownedGpuTextures) texture.destroy(); cache.close();
    const nextMode=order[order.indexOf(mode)+1];
    location.replace(`?fixture=${fixture}&test=1&mode=${nextMode}&order=${params.get('order')??'progressive-first'}${params.get('sync')==='1'?'&sync=1':''}${striped?'':'&whole=1'}${params.has('runtimeCache')?'&runtimeCache=1':''}${params.has('gpuProfile')?'&gpuProfile=1':''}`); return;
  } else {
    background.catch(error=>{output.textContent=`Background load failed: ${error.message}`;});
    const loop=async()=>{
      try {
        const p=await frame(controlForce());
        prefetch(predict(p)).catch(error=>{output.textContent=`Prefetch failed: ${error.message}`;});
        const region=Math.max(0,Math.min(2,Math.floor(p.posX/12)));
        const ahead=p.linVelX>0 && p.posX>(region+1)*12-2 ? Math.min(2,region+1)
          : p.linVelX<0 && p.posX<region*12+2 ? Math.max(0,region-1) : region;
        world.setInterestPoint('player',{position:[ahead*12+1,1,3],priority:100});
        if(ahead!==region && world.getRegionResidency(`${ahead},0,0`).state!=='ACTIVE') await ensure(`${ahead},0,0`);
        requestAnimationFrame(loop);
      } catch(error) { output.textContent=`FAILED: ${error.stack}`; }
    };
    requestAnimationFrame(loop);
  }
}
main().catch(error=>{output.textContent=`M32_3_PLAY_INTEGRATION_FAIL\n${error.stack}`;});
