import { PhysX } from '../../packages/physx-web/dist/index.js';
const out=document.getElementById('output');
let scene, backend;
try {
  const m27=await PhysX.raw.modules.renderInterop();
  const device=await m27.initializeWebGPUDevice({deferFluid:true});
  backend=await m27.getDeviceBackend(device);
  if(backend.m30Format!==null) throw Error('fluid was not deferred');
  scene=await backend.createPhysicsScene({maxBodies:8,maxContacts:16,maxJoints:1,particleCapacity:8,
    maxDeformables:0,solverIterations:2,physicsMode:'deterministic'});
  let rejected=false;
  try { scene.createFluidDomain({}); } catch(error) { rejected=/loadFluid/.test(error.message); }
  if(!rejected) throw Error('deferred fluid was silently available');
  await backend.loadFluid();
  const fluid=scene.createFluidDomain({type:'liquid',resolution:[4,4,4],cellSize:.5,
    maxParticles:8,maxPressureIterations:4,transfer:'APIC'});
  fluid.seedParticles([{position:[1,1,1],velocity:[0,0,0]}]);
  const step=await fluid.step(1/60);
  await device.queue.onSubmittedWorkDone();
  if(step.particleCount!==1 || !Number.isFinite(step.finalResidual)) throw Error('M30 fluid step failed');
  fluid.destroy(); await scene.destroy(); scene=null; await backend.destroy(); backend=null;
  const regular=await PhysX.raw.modules.backend();
  backend=await regular.requestWebGPUBackend();
  scene=await backend.createPhysicsScene({maxBodies:8,maxContacts:16,maxJoints:1,particleCapacity:8,
    maxDeformables:0,solverIterations:2,physicsMode:'deterministic'});
  const defaultFluid=scene.createFluidDomain({type:'liquid',resolution:[4,4,4],cellSize:.5,maxParticles:8});
  if(!defaultFluid.__m30Fluid) throw Error('default synchronous fluid creation changed');
  defaultFluid.destroy();
  out.textContent='M31_B_DEFERRED_FLUID_REGRESSION_PASS';
} catch(error) { out.textContent='M31_B_DEFERRED_FLUID_REGRESSION_FAIL\n'+(error?.stack??String(error)); }
finally { await scene?.destroy(); await backend?.destroy(); }
