const out = document.getElementById('output');
async function run(url, mode) {
  const mod = await import(url);
  const backend = await mod.requestWebGPUBackend({ powerPreference: 'low-power' });
  if (!backend.available || backend.device.vendor !== 'intel') throw new Error(`Intel backend unavailable: ${JSON.stringify(backend.device)}`);
  const scene = await backend.createPhysicsScene({ timestep: 1/60, contactMode: 'spheres', maxBodies: 16,
    maxContacts: 64, maxJoints: 4, solverIterations: 4, particleCapacity: 0, maxDeformables: 0,
    physicsMode: mode, fixedTimeStep: true, seed: 1234 });
  try {
    for (let i=0; i<8; i++) await scene.createBody({ mass: 1, position: [(i%4)*0.8, 2+Math.floor(i/4)*0.8, 0],
      shape: { type:'sphere', radius: 0.5 }, restitution:0.2, staticFriction:0.4, dynamicFriction:0.3 });
    const frames=[];
    for (let i=0;i<10;i++) {
      await scene.simulate();
      if (i===4 || i===9) frames.push((await scene.getState()).bodies);
    }
    return frames;
  } finally { await scene.destroy(); await backend.destroy(); }
}
try {
  const results={};
  for (const mode of ['fast','deterministic']) {
    const before=await run('../../packages/physx-web/dist/vendor/platform/web/m32-2-baseline.js',mode);
    const after=await run('../../packages/physx-web/dist/vendor/platform/web/webgpu_backend.js',mode);
    if (JSON.stringify(before)!==JSON.stringify(after)) throw new Error(`${mode} body state differs between baseline and optimized`);
    results[mode]={frames:before.length,bodies:before[0].length,exactBodyStateMatch:true};
  }
  out.textContent='M32_2_WEBGPU_EQUIVALENCE_PASS\n'+JSON.stringify(results);
} catch(error) { out.textContent='M32_2_WEBGPU_EQUIVALENCE_FAIL\n'+(error?.stack??String(error)); }
