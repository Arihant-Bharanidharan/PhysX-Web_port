import { createPhysics } from '../../packages/physx-web/dist/index.js';
const out = document.getElementById('output');
let session;
let trackCopies = false, readbackBytes = 0;
const originalCopy = GPUCommandEncoder.prototype.copyBufferToBuffer;
GPUCommandEncoder.prototype.copyBufferToBuffer = function(source, sourceOffset, destination, destinationOffset, size) {
  if (trackCopies) readbackBytes += size ?? (source.size - sourceOffset);
  return originalCopy.call(this, source, sourceOffset, destination, destinationOffset, size);
};
try {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'low-power' });
  if (!adapter || adapter.info?.vendor !== 'intel') throw new Error(`Intel adapter unavailable: ${JSON.stringify(adapter?.info)}`);
  session = await createPhysics({ backend: 'webgpu' });
  const bodies = [];
  for (let i = 0; i < 24; i++) bodies.push(await session.addSphere({ position: [(i % 6) * 2, 3 + Math.floor(i / 6) * 2, 0], radius: 0.5 }));
  const step = [], read = [], snapshot = [];
  for (let i = 0; i < 15; i++) {
    let t = performance.now();
    await session.step();
    const stepMs = performance.now() - t;
    t = performance.now();
    trackCopies = true;
    const state = await session.getBodies();
    trackCopies = false;
    const readMs = performance.now() - t;
    if (state.length !== bodies.length || state.some((body) => !Number.isFinite(body.position[1]))) throw new Error('invalid body state');
    t = performance.now();
    const bytes = await session.serialize();
    const snapshotMs = performance.now() - t;
    if (!bytes.byteLength) throw new Error('empty snapshot');
    if (i >= 5) { step.push(stepMs); read.push(readMs); snapshot.push(snapshotMs); }
  }
  const stats = (samples) => { samples.sort((a,b) => a-b); return { medianMs: (samples[4]+samples[5])/2, p95Ms: samples[9] }; };
  const state = await session.getBodies();
  const first = state[0];
  if (first.id !== bodies[0].id || first.generation !== bodies[0].generation) throw new Error('public handle mismatch');
  await session.removeBody(first);
  if ((await session.getBodies()).length !== 23) throw new Error('body removal failed');
  const info = adapter.info;
  if (readbackBytes !== 15 * 24 * 88) throw new Error(`unexpected body readback copy bytes ${readbackBytes}`);
  out.textContent = 'M32_2_WEBGPU_PROFILE_PASS\n' + JSON.stringify({ adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description }, bodies: 24, warmup: 5, trials: 10,
    scope: 'CPU wall time awaiting production SDK operations; includes GPU synchronization', step: stats(step), readBodies: stats(read), checkpoint: stats(snapshot), bodyReadbackBytesPerCall: readbackBytes / 15 });
} catch (error) {
  out.textContent = 'M32_2_WEBGPU_PROFILE_FAIL\n' + (error?.stack ?? String(error));
} finally { await session?.dispose(); }
