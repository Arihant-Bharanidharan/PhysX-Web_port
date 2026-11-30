/** Deterministic canonical assets and gzip transport payloads for the M32
 * localhost browser delivery gate. Generated files remain under ignored build/. */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const directory = resolve('build/m32-delivery-fixture');
mkdirSync(directory, { recursive: true });
function bytes(size, seed) {
  const out = new Uint8Array(size);
  let state = seed;
  for (let i = 0; i < size; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (i % 97 < 80) ? seed : state & 255;
  }
  return out;
}
const sources = new Map([
  ['collision-a', bytes(4096, 1)], ['navigation-a', bytes(2048, 2)],
  ['collision-b', bytes(4096, 3)], ['navigation-b', bytes(2048, 4)],
  ['shared-mesh', bytes(65536, 5)], ['texture-a', bytes(524288, 6)],
  ['texture-b', bytes(524288, 7)], ['animation', bytes(8192, 8)],
  ['audio', bytes(32768, 9)],
]);
const assets = [];
let encodedBytes = 0;
let canonicalBytes = 0;
for (const [id, source] of sources) {
  const payload = gzipSync(source, { mtime: 0 });
  writeFileSync(resolve(directory, `${id}.gz`), payload);
  assets.push({ id, url: `/build/m32-delivery-fixture/${id}.gz`,
    sha256: createHash('sha256').update(source).digest('hex'),
    byteLength: source.byteLength, encoding: 'gzip' });
  encodedBytes += payload.byteLength;
  canonicalBytes += source.byteLength;
}
const manifest = { version: 1, assets, regions: [
  { id: 'a', required: ['collision-a', 'navigation-a'], optional: ['shared-mesh', 'texture-a', 'animation', 'audio'] },
  { id: 'b', required: ['collision-b', 'navigation-b'], optional: ['shared-mesh', 'texture-b', 'animation', 'audio'] },
] };
writeFileSync(resolve(directory, 'manifest.json'), JSON.stringify(manifest));
console.log(JSON.stringify({ directory, assets: assets.length, canonicalBytes, encodedBytes }));
