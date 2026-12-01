// Generate independently addressable canonical M29 regions and RGBA textures.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { m29EncodeRegion } from '../packages/physx-web/dist/vendor/platform/web/m29_streaming_world.js';

const output = resolve(process.argv[2]);
const url = process.argv[3];
if (!process.argv[2] || !url) throw Error('usage: node m32_3_play_fixture.mjs OUTPUT URL_PREFIX');
mkdirSync(output, { recursive: true });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = { version: 1, assets: [], regions: [] };
const regions = {};
function store(bytes) {
  const hash = sha(bytes), encoded = gzipSync(bytes, { level: 9 });
  writeFileSync(join(output, hash + '.gz'), encoded, { flag: 'wx' });
  manifest.assets.push({ id: hash, url: `${url}/${hash}.gz`, sha256: hash,
    byteLength: bytes.length, encodedByteLength: encoded.length, encoding: 'gzip' });
  return { chunks: [hash], sha256: hash, byteLength: bytes.length };
}
for (let i = 0; i < 3; i++) {
  const key = `${i},0,0`;
  const object = (wid, position, shape) => ({ wid, generation: 1, kind: 'body', owner: key,
    state: { position, rotation: [0,0,0,1], linearVelocity: [0,0,0], angularVelocity: [0,0,0],
      mass: 0, inertia: [1,1,1], shape, staticFriction: .5, dynamicFriction: .4, restitution: .1 } });
  const objects = [object(100+i, [i*12+8,1,3], { type:'sphere', radius:1 })];
  if (i === 0) objects.push(object(1, [0,0,0], { type:'plane', normal:[0,1,0] }));
  const collision = store(Buffer.from(m29EncodeRegion({ key, regionSize:12, objects }).bytes));
  const texture = Buffer.alloc(64*64*4);
  for (let y=0; y<64; y++) for (let x=0; x<64; x++) {
    const o=(y*64+x)*4, pattern=((x>>3)+(y>>3))%2;
    texture[o]=35+i*45+pattern*26; texture[o+1]=105+i*18+pattern*28;
    texture[o+2]=65+i*30+pattern*22; texture[o+3]=255;
  }
  const visual = store(texture);
  regions[key] = { collision, visual };
  manifest.regions.push({ id:key, required:collision.chunks, optional:visual.chunks });
}
writeFileSync(join(output,'manifest.json'), JSON.stringify({ ...manifest, worldRegions:regions }));
console.log(JSON.stringify({ regions:Object.keys(regions).length, assets:manifest.assets.length,
  canonicalBytes:manifest.assets.reduce((n,a)=>n+a.byteLength,0), encodedBytes:manifest.assets.reduce((n,a)=>n+a.encodedByteLength,0) }));
