const out = document.getElementById('output');
let trackCopies=false, copiedBytes=0;
const originalCopy=GPUCommandEncoder.prototype.copyBufferToBuffer;
GPUCommandEncoder.prototype.copyBufferToBuffer=function(source, sourceOffset, destination, destinationOffset, size) {
  if (trackCopies) copiedBytes += size ?? Math.min(source.size-sourceOffset,destination.size-destinationOffset);
  return originalCopy.call(this,source,sourceOffset,destination,destinationOffset,size);
};
async function run(url, mode) {
  const mod = await import(url);
  const backend = await mod.requestWebGPUBackend({ powerPreference: 'low-power' });
  if (!backend.available || backend.device.vendor !== 'intel') throw new Error(`Intel backend unavailable: ${JSON.stringify(backend.device)}`);
  const scene = await backend.createPhysicsScene({ timestep: 1/60, contactMode: 'spheres', maxBodies: 16,
    maxContacts: 64, maxJoints: 4, solverIterations: 4, particleCapacity: 0, maxDeformables: 0,
    physicsMode: mode, fixedTimeStep: true, seed: 1234 });
  try {
    if ((await scene.getState()).bodies.length !== 0) throw new Error('empty scene returned bodies');
    for (let i=0; i<8; i++) await scene.createBody({ mass: 1, position: [(i%4)*0.8, 2+Math.floor(i/4)*0.8, 0],
      shape: { type:'sphere', radius: 0.5 }, restitution:0.2, staticFriction:0.4, dynamicFriction:0.3 });
    const frames=[];
    copiedBytes=0;
    let completedMs=0;
    for (let i=0;i<20;i++) {
      const start=performance.now();
      await scene.simulate();
      // Include GPU completion explicitly so deferred waits cannot shift work
      // outside the timing interval. Five warmup steps are excluded.
      await backend.gpuDevice.queue.onSubmittedWorkDone();
      if(i>=5) completedMs+=performance.now()-start;
      if (i===9 || i===19) {
        trackCopies=true;
        frames.push((await scene.getState()).bodies);
        trackCopies=false;
      }
    }
    return { frames, copiedBytes, completedSteps:15, completedMs, stepsPerSecond:15000/completedMs };
  } finally { await scene.destroy(); await backend.destroy(); }
}
try {
  const results={};
  for (const mode of ['fast','deterministic']) {
    const before=await run('../../packages/physx-web/dist/vendor/platform/web/m32-2-baseline.js',mode);
    const after=await run('../../packages/physx-web/dist/vendor/platform/web/webgpu_backend.js',mode);
    if (JSON.stringify(before.frames)!==JSON.stringify(after.frames)) throw new Error(`${mode} body state differs between baseline and optimized`);
    if (before.copiedBytes!==2*16*88 || after.copiedBytes!==2*8*88) throw new Error(`unexpected copied bytes: ${JSON.stringify({before:before.copiedBytes,after:after.copiedBytes})}`);
    results[mode]={frames:before.frames.length,bodies:before.frames[0].length,exactBodyStateMatch:true,
      baselineBytesPerRead:before.copiedBytes/2, optimizedBytesPerRead:after.copiedBytes/2,
      baselineCompletedMs:before.completedMs,optimizedCompletedMs:after.completedMs,
      baselineStepsPerSecond:before.stepsPerSecond,optimizedStepsPerSecond:after.stepsPerSecond,
      completedSteps:before.completedSteps};
  }
  out.textContent='M32_2_WEBGPU_EQUIVALENCE_PASS\n'+JSON.stringify(results);
} catch(error) { out.textContent='M32_2_WEBGPU_EQUIVALENCE_FAIL\n'+(error?.stack??String(error)); }
