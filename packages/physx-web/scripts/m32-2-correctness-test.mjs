import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPhysics } from '../dist/index.js';
import glue from '../dist/vendor/wasm/physx-web.js';
import { WebGPUSession } from '../dist/webgpu-session.js';
import { HandleTable } from '../dist/handles.js';
const wasmBinary = await readFile(new URL('../dist/vendor/wasm/physx-web.wasm', import.meta.url));
const module = await glue({ wasmBinary });
const destroy = module._pxwDestroyBody;
let failDestroy = false;
module._pxwDestroyBody = (...args) => failDestroy ? 0 : destroy(...args);
const a = await createPhysics({ backend: 'wasm', wasmFactory: async () => module });
const b = await createPhysics({ backend: 'wasm', wasmFactory: async () => glue({ wasmBinary }) });
try {
  const ha = await a.addBox({ position: [0, 3, 0] });
  const hb = await b.addBox({ position: [0, 3, 0] });
  assert.equal(ha.id, hb.id);
  assert.notEqual(ha.generation, hb.generation);
  await assert.rejects(() => b.setVelocity(ha, [1, 0, 0]));
  await assert.rejects(() => a.setVelocity({ ...ha, kind: 'sphere' }, [1, 0, 0]));
  const checkpoint = await a.createCheckpoint();
  const otherCheckpoint = await b.createCheckpoint();
  assert.notEqual(checkpoint.generation, otherCheckpoint.generation);
  await assert.rejects(() => b.restoreCheckpoint(checkpoint));
  await a.getBodies(); // prime the lookup cache
  failDestroy = true;
  await assert.rejects(() => a.removeBody(ha), /pxwDestroyBody failed/);
  assert.equal((await a.getBodies())[0].id, ha.id);
  await a.setVelocity(ha, [1, 0, 0]);
  failDestroy = false;
  await a.removeBody(ha);
  await assert.rejects(() => a.setVelocity(ha, [1, 0, 0]));
  await assert.rejects(() => a.restoreCheckpoint(checkpoint), /rejected the checkpoint/);
  console.log('M32_2_CORRECTNESS_PASS');
} finally { await a.dispose(); await b.dispose(); }

let shouldFail = true;
let releaseRemoval;
let delayRemoval = false;
const fakeScene = {
  createBody: async () => ({ id: 73, generation: 5 }),
  destroyBody: async () => {
    if (shouldFail) throw new Error('injected device failure');
    if (delayRemoval) await new Promise((resolve) => { releaseRemoval = resolve; });
  },
  getState: async () => ({ bodies: [{ posX: 0, posY: 3, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, rotW: 1,
    linVelX: 0, linVelY: 0, linVelZ: 0, angVelX: 0, angVelY: 0, angVelZ: 0 }] }),
  getBodyIdentities: () => [{ id: 73, generation: 5 }],
  destroy: async () => {},
};
const gpu = new WebGPUSession(fakeScene, { kind: 'webgpu', available: true });
try {
  const handle = await gpu.addSphere({ position: [0, 3, 0] });
  const state = (await gpu.getBodies())[0];
  assert.deepEqual({ id: state.id, generation: state.generation, kind: state.kind }, handle);
  await assert.rejects(() => gpu.removeBody(handle), /injected device failure/);
  assert.equal((await gpu.getBodies())[0].id, handle.id);
  shouldFail = false;
  delayRemoval = true;
  const removal = gpu.removeBody(handle);
  await assert.rejects(() => gpu.removeBody(handle), /already in progress/);
  releaseRemoval();
  await removal;
  await assert.rejects(() => gpu.removeBody(handle));
  console.log('M32_2_WEBGPU_HANDLE_CONTRACT_PASS');
} finally { await gpu.dispose(); }

const sourceTable = new HandleTable();
const destinationTable = new HandleTable();
const foreign = sourceTable.create(123, 'body');
destinationTable.restore(sourceTable.snapshot());
assert.throws(() => destinationTable.get(foreign));
assert.equal(destinationTable.get(destinationTable.handles()[0]), 123);
const ownSnapshot = destinationTable.snapshot();
const ownHandle = destinationTable.handles()[0];
destinationTable.restore(ownSnapshot);
assert.equal(destinationTable.get(ownHandle), 123);
console.log('M32_2_RESTORED_HANDLE_OWNERSHIP_PASS');
