import { readFile } from 'node:fs/promises';
import { createPhysics } from '../dist/index.js';
import glue from '../dist/vendor/wasm/physx-web.js';
const binary = await readFile(new URL('../dist/vendor/wasm/physx-web.wasm', import.meta.url));
const session = await createPhysics({ backend: 'wasm', wasmFactory: () => glue({ wasmBinary: binary }) });
try {
  const first = await session.addBox({ position: [0, 2, 0] });
  const oldState = (await session.getBodies())[0];
  await session.getBodies();
  await session.removeBody(first);
  const second = await session.addBox({ position: [0, 3, 0] });
  const current = (await session.getBodies())[0];
  if (current.id !== second.id || current.id === oldState.id) throw new Error('stale cached handle returned');
  await session.setVelocity(current, [1, 0, 0]);
  let rejected = false;
  try { await session.setVelocity(oldState, [0, 0, 0]); } catch { rejected = true; }
  if (!rejected) throw new Error('stale handle accepted');
  console.log('M32_HANDLE_CACHE_TEST_PASS');
} finally { await session.dispose(); }
