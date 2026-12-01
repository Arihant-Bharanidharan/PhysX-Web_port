// Generate independently addressable canonical M29 regions and RGBA textures.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { m29EncodeRegion } from '../packages/physx-web/dist/vendor/platform/web/m29_streaming_world.js';

const output = resolve(process.argv[2]);
const url = process.argv[3];
const tier = process.argv[4] ?? 'small';
if (!['small','medium','large'].includes(tier)) throw Error('tier must be small, medium, or large');
const chunkBytes=Number(process.env.PHYSX_M31_B_CHUNK_BYTES || 4*1024*1024);
if(!Number.isSafeInteger(chunkBytes) || chunkBytes<65536 || chunkBytes>16*1024*1024) throw Error('invalid chunk size');
const meshopt=tier==='small'?null:(await import('../packages/physx-web/node_modules/meshoptimizer/meshopt_encoder.js')).MeshoptEncoder;
if(meshopt) await meshopt.ready;
if (!process.argv[2] || !url) throw Error('usage: node m32_3_play_fixture.mjs OUTPUT URL_PREFIX');
mkdirSync(output, { recursive: true });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = { version: 1, assets: [], regions: [] };
const regions = {};
function store(bytes) {
  const hash = sha(bytes), encoded = gzipSync(bytes, { level: 9 });
  writeFileSync(join(output, hash + '.gz'), encoded, { flag: 'wx' });
  let identityUrl;
  if(bytes.length<=65536) {
    writeFileSync(join(output, hash + '.bin'), bytes, {flag:'wx'});
    identityUrl=`${url}/${hash}.bin`;
  }
  manifest.assets.push({ id: hash, url: `${url}/${hash}.gz`, sha256: hash,
    byteLength: bytes.length, encodedByteLength: encoded.length, encoding: 'gzip', identityUrl });
  return { chunks: [hash], sha256: hash, byteLength: bytes.length };
}
function chunked(bytes) {
  const chunks=[];
  for(let offset=0;offset<bytes.length;offset+=chunkBytes) chunks.push(...store(bytes.subarray(offset,offset+chunkBytes)).chunks);
  return {chunks,sha256:sha(bytes),byteLength:bytes.length};
}
function meshChunked(bytes,stride) {
  const chunks=[], size=Math.floor(chunkBytes/stride)*stride;
  for(let offset=0;offset<bytes.length;offset+=size) {
    const part=bytes.subarray(offset,Math.min(bytes.length,offset+size)), id=sha(part);
    const mesh=meshopt.encodeVertexBuffer(new Uint8Array(part.buffer,part.byteOffset,part.byteLength),part.length/stride,stride);
    const gzip=gzipSync(part,{level:9}), useMesh=mesh.length<gzip.length, encoded=useMesh?mesh:gzip;
    const extension=useMesh?'meshopt':'gz';
    writeFileSync(join(output,`${id}.${extension}`),encoded,{flag:'wx'});
    manifest.assets.push({id,url:`${url}/${id}.${extension}`,sha256:id,byteLength:part.length,
      encodedByteLength:encoded.length,encoding:useMesh?'meshopt':'gzip',...(useMesh?{meshoptStride:stride}:{})});
    chunks.push(id);
  }
  return {chunks,sha256:sha(bytes),byteLength:bytes.length};
}
function makeTexture(size, region, seed) {
  const texture=Buffer.alloc(size*size*4);
  let random=seed;
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const o=(y*size+x)*4, pattern=((x>>3)+(y>>3))%2;
    random^=random<<13; random^=random>>>17; random^=random<<5;
    const grain=size===64?0:(random>>>26);
    texture[o]=35+region*45+pattern*26+grain; texture[o+1]=105+region*18+pattern*28+grain;
    texture[o+2]=65+region*30+pattern*22+grain; texture[o+3]=255;
  }
  const result=size===64?store(texture):chunked(texture);
  return {...result,width:size,height:size};
}
function makeExtras() {
  // Original generated fixtures: triangle positions, 16-bit PCM WAV and a
  // full keyframe sequence. No third-party assets or lossy encoding.
  const side=256, vertexCount=side*side*6;
  const positions=Buffer.alloc(vertexCount*3*4);
  let offset=0;
  const vertex=(x,z)=>{positions.writeFloatLE(x*12/side,offset); offset+=4;
    positions.writeFloatLE(.03,offset); offset+=4; positions.writeFloatLE(z*12/side,offset); offset+=4;};
  for(let z=0;z<side;z++) for(let x=0;x<side;x++) {
    vertex(x,z); vertex(x,z+1); vertex(x+1,z); vertex(x+1,z); vertex(x,z+1); vertex(x+1,z+1);
  }
  const audio=Buffer.alloc(44+2*1024*1024);
  audio.write('RIFF',0); audio.writeUInt32LE(audio.length-8,4); audio.write('WAVEfmt ',8);
  audio.writeUInt32LE(16,16); audio.writeUInt16LE(1,20); audio.writeUInt16LE(1,22);
  audio.writeUInt32LE(44100,24); audio.writeUInt32LE(88200,28); audio.writeUInt16LE(2,32); audio.writeUInt16LE(16,34);
  audio.write('data',36); audio.writeUInt32LE(audio.length-44,40);
  for(let i=0;i<(audio.length-44)/2;i++) audio.writeInt16LE(Math.round(11000*Math.sin(i*.063)+3000*Math.sin(i*.019)),44+i*2);
  const keys=Array.from({length:12000},(_,i)=>[i/60,Math.sin(i/120)]);
  const animation=Buffer.from(JSON.stringify({format:'physx-benchmark-keyframes-v1',keys}));
  return {geometry:meshChunked(positions,12),audio:chunked(audio),animation:chunked(animation)};
}
for (let i = 0; i < 3; i++) {
  const key = `${i},0,0`;
  const object = (wid, position, shape) => ({ wid, generation: 1, kind: 'body', owner: key,
    state: { position, rotation: [0,0,0,1], linearVelocity: [0,0,0], angularVelocity: [0,0,0],
      mass: 0, inertia: [1,1,1], shape, staticFriction: .5, dynamicFriction: .4, restitution: .1 } });
  const objects = [object(100+i, [i*12+8,1,3], { type:'sphere', radius:1 })];
  if (i === 0) objects.push(object(1, [0,0,0], { type:'plane', normal:[0,1,0] }));
  const collision = store(Buffer.from(m29EncodeRegion({ key, regionSize:12, objects }).bytes));
  const size=tier!=='small' && i===2?2048:64;
  const visual=makeTexture(size,i,0x12345678);
  const extraVisuals=[];
  if(tier==='large' && i===2) for(let n=0;n<6;n++) extraVisuals.push(makeTexture(size,i,0x31415926+n));
  const extras=tier!=='small' && i===2?makeExtras():{};
  regions[key] = { collision, visual, extraVisuals, extras };
  manifest.regions.push({ id:key, required:collision.chunks, optional:[...visual.chunks,...extraVisuals.flatMap(v=>v.chunks),
    ...Object.values(extras).flatMap(value=>value.chunks)] });
}
writeFileSync(join(output,'manifest.json'), JSON.stringify({ ...manifest, tier, chunkBytes, worldRegions:regions }));
console.log(JSON.stringify({ regions:Object.keys(regions).length, assets:manifest.assets.length,
  canonicalBytes:manifest.assets.reduce((n,a)=>n+a.byteLength,0), encodedBytes:manifest.assets.reduce((n,a)=>n+a.encodedByteLength,0) }));
