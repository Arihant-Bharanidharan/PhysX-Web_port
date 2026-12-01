import { PhysX } from 'physx-web';

const output=document.querySelector('#output'), canvas=document.querySelector('#view');
const params=new URLSearchParams(location.search), fixture=params.get('fixture'), automated=params.has('test');
const base=`/build/${fixture}/assets`, started=0;
const mode=params.get('mode') ?? 'progressive';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const assert=(condition,message)=>{ if(!condition) throw Error(message); };

async function main() {
  const manifest=await (await fetch(`${base}/manifest.json`)).json();
  const cache=await PhysX.assets.createIndexedDBAssetCache({name:'m32-3-play-cache',budgetBytes:2*1024*1024});
  if(automated && mode!=='warm') await cache.clear();
  const delivery=await PhysX.assets.createProgressiveDelivery(manifest,{persistentCache:cache,maxConcurrent:2});
  if(mode==='eager') await Promise.all(manifest.assets.map(asset=>delivery.load(asset.id)));
  const descriptors=Object.fromEntries(Object.entries(manifest.worldRegions).map(([key,value])=>[key,value.collision]));
  const provider=await PhysX.streaming.createDeliveryRegionProvider(delivery,descriptors);
  const m27=await PhysX.raw.modules.renderInterop();
  const device=await m27.initializeWebGPUDevice({powerPreference:'high-performance'});
  const backend=await m27.getDeviceBackend(device);
  assert(!backend.adapter?.isFallbackAdapter,'fallback WebGPU adapter is not qualified');
  const world=await PhysX.streaming.createWorld({backend,regionSize:12,activeRadius:0,preloadRadius:0,
    maxResidentRegions:3,gpuMemoryBudgetBytes:32768,deterministic:true});
  world.registerRegionProvider(provider);
  world.setInterestPoint('player',{position:[1,1,3],priority:100});
  const ensure=async key=>{
    for(let i=0;i<500;i++) {
      await world.updateStreaming();
      const state=world.getRegionResidency(key).state;
      if(state==='ACTIVE') return;
      if(state==='FAILED') throw Error(`region ${key} failed`);
      await sleep(5);
    }
    throw Error(`region ${key} did not activate`);
  };
  await ensure('0,0,0');
  const player=await world.scene.createBody({mass:1,position:[1,1,3],shape:{type:'sphere',radius:.5},
    restitution:.1,staticFriction:.6,dynamicFriction:.5});
  const T=await PhysX.raw.modules.threeWebGPU();
  const renderer=new T.WebGPURenderer({canvas,device,antialias:true});
  await renderer.init();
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
  let uploadTail=Promise.resolve();
  const loadVisual=async key=>{
    if(visualRegions.has(key)) return;
    const descriptor=manifest.worldRegions[key];
    const pixels=await delivery.loadChunks(descriptor.visual.chunks,descriptor.visual.sha256,descriptor.visual.byteLength);
    const upload=uploadTail.then(async()=>{
      const texture=new T.DataTexture(pixels,64,64,T.RGBAFormat); texture.needsUpdate=true;
      renderer.initTexture(texture); await device.queue.onSubmittedWorkDone();
      const x=Number(key.split(',')[0])*12;
      const ground=new T.Mesh(new T.BoxGeometry(12,.15,12),new T.MeshStandardMaterial({map:texture}));
      ground.position.set(x+6,-.1,6); scene.add(ground);
      const obstacle=new T.Mesh(new T.SphereGeometry(1,24,16),new T.MeshStandardMaterial({map:texture,roughness:.7}));
      obstacle.position.set(x+8,1,3); scene.add(obstacle);
      visualRegions.add(key);
    });
    uploadTail=upload; await upload;
  };
  await loadVisual('0,0,0');
  let frameCount=0, spikes=0, maxFrame=0, completedFrameMs=0, firstRenderAt=null,
    last=performance.now(), peakJsHeap=performance.memory?.usedJSHeapSize ?? null;
  let agentMemoryBytes=null, memoryMeasurementError=null;
  const sampleMemory=async()=>{
    if(!performance.measureUserAgentSpecificMemory) return;
    try {
      const sample=await performance.measureUserAgentSpecificMemory();
      agentMemoryBytes=sample.bytes;
    } catch(error) { memoryMeasurementError=String(error); }
  };
  async function frame(force=[0,0,0], impulse=false) {
    const tick=performance.now();
    await world.step(1/60,[impulse ? {body:player,impulse:force} : {body:player,force}]);
    const state=await world.scene.getState();
    const index=world.scene.getBodyIdentities().findIndex(x=>x.id===player.id);
    assert(index>=0,'player disappeared');
    const p=state.bodies[index];
    playerMesh.position.set(p.posX,p.posY,p.posZ);
    camera.position.set(p.posX-5,p.posY+6,p.posZ+10); camera.lookAt(p.posX+3,p.posY,p.posZ);
    renderer.render(scene,camera);
    await device.queue.onSubmittedWorkDone();
    if(firstRenderAt===null) firstRenderAt=performance.now()-started;
    const elapsed=performance.now()-tick, gap=performance.now()-last; last=performance.now();
    maxFrame=Math.max(maxFrame,elapsed,gap); if(gap>50) spikes++; frameCount++; completedFrameMs+=elapsed;
    if(peakJsHeap!==null) peakJsHeap=Math.max(peakJsHeap,performance.memory.usedJSHeapSize);
    return p;
  }
  let current=await frame();
  const firstPlayableMs=performance.now()-started;
  const startupBytes=delivery.getTelemetry().transferredBytes;
  const startupNetworkBytes=performance.getEntriesByType('resource').reduce((n,r)=>n+r.transferSize,0);
  output.textContent=`Playable: ${firstPlayableMs.toFixed(0)} ms; ${startupBytes} asset bytes.`;
  // Predict the next region from motion, then finish the rest of this small
  // world in the background. Fetching does not activate collision regions.
  const prefetches=new Map(), prefetchOrder=[];
  const prefetch=key=>{
    if(!manifest.worldRegions[key] || key==='0,0,0') return Promise.resolve();
    if(!prefetches.has(key)) {
      prefetchOrder.push(key);
      prefetches.set(key,Promise.all([delivery.stageRegion(key),delivery.prefetchRegion(key)]).then(()=>loadVisual(key)));
    }
    return prefetches.get(key);
  };
  const predict=p=>{
    const region=Math.max(0,Math.min(2,Math.floor(p.posX/12)));
    const direction=p.linVelX<-.05?-1:1;
    return `${Math.max(0,Math.min(2,region+direction))},0,0`;
  };
  const next=predict(current);
  const background=prefetch(next).then(()=>Promise.all(['1,0,0','2,0,0'].map(prefetch)));
  if(automated) {
    const target=new T.RenderTarget(64,64);
    renderer.setRenderTarget(target); renderer.render(scene,camera);
    await device.queue.onSubmittedWorkDone();
    const pixels=await renderer.readRenderTargetPixelsAsync(target,0,0,64,64);
    renderer.setRenderTarget(null); target.dispose();
    const colors=new Set();
    for(let i=0;i<pixels.length;i+=4) colors.add(`${pixels[i]},${pixels[i+1]},${pixels[i+2]}`);
    assert(colors.size>2,`WebGPU render target lacks visible geometry (${colors.size} colors)`);
    await background;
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
    await sampleMemory();
    const entries=mode==='progressive'?{}:JSON.parse(sessionStorage.getItem('m32-3-comparison') || '{}');
    entries[mode]={firstRenderedMs:firstRenderAt,firstPlayableMs,startupBytes,startupNetworkBytes,
      completeBytes:delivery.getTelemetry().transferredBytes,telemetry:delivery.getTelemetry(),frameCount,spikes,maxFrame,peakJsHeap,
      agentMemoryBytes,memoryMeasurementError,
      completedFrameMs,completedFramesPerSecond:frameCount*1000/completedFrameMs,renderedColors:colors.size,
      playerStartX:before.posX,playerEndX:current.posX,playerEndZ:current.posZ,collisionVelocity,
      active:world.listResidentRegions(),visualRegions:[...visualRegions],
      prefetchOrder,adapter:backend.device,cache:await cache.inspect(),engineMemory:world.getStreamingStats().memory};
    sessionStorage.setItem('m32-3-comparison',JSON.stringify(entries));
    if(mode==='warm') {
      assert(entries.progressive && entries.eager && entries.warm,'comparison is incomplete');
      assert(entries.progressive.startupBytes<entries.progressive.completeBytes,'progressive startup loaded the whole world');
      assert(entries.eager.startupBytes===entries.progressive.completeBytes,'eager did not load the same world');
      assert(entries.warm.startupBytes===0 && entries.warm.telemetry.persistentHits===6,'warm cache was not reused');
      assert(entries.progressive.frameCount===entries.eager.frameCount && entries.eager.frameCount===entries.warm.frameCount,
        'gameplay trajectories had different frame counts');
      output.textContent='M32_3_PLAY_INTEGRATION_PASS\n'+JSON.stringify(entries);
      await world.destroy(); renderer.dispose(); cache.close(); return;
    }
    await world.destroy(); renderer.dispose(); cache.close();
    location.replace(`?fixture=${fixture}&test=1&mode=${mode==='progressive'?'eager':'warm'}`); return;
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
