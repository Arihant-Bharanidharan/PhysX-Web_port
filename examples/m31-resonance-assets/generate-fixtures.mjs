// Generates real, self-contained asset fixtures for the M31 asset-format gate.
// No external network, no npm packages, no placeholder byte strings: every file
// is written by hand into ./fixtures so the browser gate can load it from disk.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
await mkdir(OUT, { recursive: true });

const VERTICES = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
const TRIS = [
  [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
  [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2],
  [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
];

const enc = new TextEncoder();
const bytes = (s) => enc.encode(s);

async function write(name, data) {
  const body = typeof data === 'string' ? bytes(data) : data;
  await writeFile(join(OUT, name), body);
  return body.length;
}

// ---- ZIP writer (stored entries + CRC32) ----------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(data) {
  let c = 0xFFFFFFFF;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}
function zip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = dosTime(new Date());
  for (const [name, content] of entries) {
    const data = typeof content === 'string' ? bytes(content) : content;
    const nameBytes = bytes(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0, true); // flags
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, now.time, true);
    lv.setUint16(12, now.day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    chunks.push(local, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, now.time, true);
    cv.setUint16(14, now.day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of [...chunks, ...central, end]) { out.set(c, p); p += c.length; }
  return out;
}

const sizes = {};

// ---- glTF 2.0 (.gltf + .glb) ----------------------------------------------
const positions = new Float32Array(VERTICES.flat());
const indices = new Uint16Array(TRIS.flat());
const bin = new Uint8Array(positions.byteLength + indices.byteLength);
bin.set(new Uint8Array(positions.buffer), 0);
bin.set(new Uint8Array(indices.buffer), positions.byteLength);

const gltf = {
  asset: { version: '2.0', generator: 'm31-resonance-fixtures' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'FixtureCube' }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  buffers: [{ byteLength: bin.length, uri: 'fixture.bin' }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
    { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength, target: 34963 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: VERTICES.length, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
    { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
  ],
};
sizes['fixture.gltf'] = await write('fixture.gltf', JSON.stringify(gltf, null, 2));
sizes['fixture.bin'] = await write('fixture.bin', bin);

const gltfForGlb = JSON.parse(JSON.stringify(gltf));
delete gltfForGlb.buffers[0].uri;
const jsonText = JSON.stringify(gltfForGlb);
const jsonPadded = jsonText + ' '.repeat((4 - (jsonText.length % 4)) % 4);
const jsonBytes = bytes(jsonPadded);
const binPadded = new Uint8Array(bin.length + ((4 - (bin.length % 4)) % 4));
binPadded.set(bin);
const glb = new Uint8Array(12 + 8 + jsonBytes.length + 8 + binPadded.length);
const gv = new DataView(glb.buffer);
gv.setUint32(0, 0x46546C67, true); // glTF
gv.setUint32(4, 2, true);
gv.setUint32(8, glb.length, true);
gv.setUint32(12, jsonBytes.length, true);
gv.setUint32(16, 0x4E4F534A, true); // JSON
glb.set(jsonBytes, 20);
const binChunkStart = 20 + jsonBytes.length;
gv.setUint32(binChunkStart, binPadded.length, true);
gv.setUint32(binChunkStart + 4, 0x004E4942, true); // BIN
glb.set(binPadded, binChunkStart + 8);
sizes['fixture.glb'] = await write('fixture.glb', glb);

// ---- Wavefront OBJ + MTL --------------------------------------------------
const objLines = ['# M31 resonance fixture cube', 'mtllib fixture.mtl', 'o FixtureCube'];
for (const v of VERTICES) objLines.push(`v ${v.join(' ')}`);
objLines.push('usemtl FixtureMaterial');
for (const t of TRIS) objLines.push(`f ${t.map((i) => i + 1).join(' ')}`);
sizes['fixture.obj'] = await write('fixture.obj', objLines.join('\n') + '\n');
sizes['fixture.mtl'] = await write('fixture.mtl', 'newmtl FixtureMaterial\nKa 0.2 0.2 0.2\nKd 0.8 0.4 0.2\nKs 0.1 0.1 0.1\nNs 32\n');

// ---- Binary STL -----------------------------------------------------------
const stlTriCount = TRIS.length;
const stl = new Uint8Array(80 + 4 + stlTriCount * 50);
const sv = new DataView(stl.buffer);
bytes('M31 resonance fixture cube').forEach((b, i) => { stl[i] = b; });
sv.setUint32(80, stlTriCount, true);
let sp = 84;
for (const t of TRIS) {
  const a = VERTICES[t[0]], b = VERTICES[t[1]], c = VERTICES[t[2]];
  // normal (unnormalized cross product is accepted by STLLoader)
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  for (const f of [...n, ...a, ...b, ...c]) { sv.setFloat32(sp, f, true); sp += 4; }
  sv.setUint16(sp, 0, true); sp += 2;
}
sizes['fixture.stl'] = await write('fixture.stl', stl);

// ---- ASCII PLY ------------------------------------------------------------
const ply = [
  'ply', 'format ascii 1.0', 'comment M31 resonance fixture cube',
  `element vertex ${VERTICES.length}`,
  'property float x', 'property float y', 'property float z',
  `element face ${TRIS.length}`,
  'property list uchar int vertex_indices', 'end_header',
  ...VERTICES.map((v) => v.join(' ')),
  ...TRIS.map((t) => `3 ${t.join(' ')}`),
].join('\n') + '\n';
sizes['fixture.ply'] = await write('fixture.ply', ply);

// ---- Collada (DAE) --------------------------------------------------------
const daePositions = VERTICES.flat().join(' ');
const daeIndices = TRIS.flat().join(' ');
const dae = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><contributor><authoring_tool>M31 resonance fixtures</authoring_tool></contributor><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
  <library_geometries>
    <geometry id="FixtureCube-geometry" name="FixtureCube">
      <mesh>
        <source id="FixtureCube-positions">
          <float_array id="FixtureCube-positions-array" count="${VERTICES.length * 3}">${daePositions}</float_array>
          <technique_common><accessor source="#FixtureCube-positions-array" count="${VERTICES.length}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common>
        </source>
        <vertices id="FixtureCube-vertices"><input semantic="POSITION" source="#FixtureCube-positions"/></vertices>
        <triangles count="${TRIS.length}"><input semantic="VERTEX" source="#FixtureCube-vertices" offset="0"/><p>${daeIndices}</p></triangles>
      </mesh>
    </geometry>
  </library_geometries>
  <library_visual_scenes><visual_scene id="FixtureScene"><node id="FixtureCube-node"><instance_geometry url="#FixtureCube-geometry"/></node></visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#FixtureScene"/></scene>
</COLLADA>
`;
sizes['fixture.dae'] = await write('fixture.dae', dae);

// ---- 3MF (real stored ZIP with rels + model) ------------------------------
const model3mf = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <object id="1" name="FixtureCube" type="model">
      <mesh>
        <vertices>${VERTICES.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices>
        <triangles>${TRIS.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles>
      </mesh>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>
`;
const rels3mf = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`;
const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`;
sizes['fixture.3mf'] = await write('fixture.3mf', zip([
  ['[Content_Types].xml', contentTypes],
  ['_rels/.rels', rels3mf],
  ['3D/3dmodel.model', model3mf],
]));

// ---- USDA + USDZ ----------------------------------------------------------
const usdaPoints = VERTICES.map((v) => `(${v.join(',')})`).join(', ');
const usdaIndices = TRIS.flat().join(', ');
const usda = `#usda 1.0
(
    defaultPrim = "FixtureCube"
)

def Mesh "FixtureCube"
{
    float3[] points = [${usdaPoints}]
    int[] faceVertexCounts = [${TRIS.map(() => 3).join(', ')}]
    int[] faceVertexIndices = [${usdaIndices}]
}
`;
sizes['fixture.usda'] = await write('fixture.usda', usda);
sizes['fixture.usdz'] = await write('fixture.usdz', zip([['fixture.usda', usda]]));

// ---- FBX 7.3 ASCII (tab-indented, explicit Objects/Connections) -----------
const fbxVerts = VERTICES.flat().join(',');
const fbxPolys = TRIS.flatMap((t) => [t[0] + 1, t[1] + 1, -(t[2] + 1)]).join(',');
const fbx = `; FBX 7.3.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7300
}
GlobalSettings:  {
\tVersion: 1000
}
Definitions:  {
\tVersion: 100
}
Objects:  {
\tGeometry: 1000, "Geometry::FixtureCube", "Mesh" {
\t\tVertices: *24 {
\t\t\ta: ${fbxVerts}
\t\t}
\t\tPolygonVertexIndex: *36 {
\t\t\ta: ${fbxPolys}
\t\t}
\t}
\tModel: 2000, "Model::FixtureCube", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
\t\t}
\t}
}
Connections:  {
\tC: "OO",1000,2000
}
`;
sizes['fixture.fbx'] = await write('fixture.fbx', fbx);

// ---- BVH (skeleton motion) ------------------------------------------------
const bvh = `HIERARCHY
ROOT Hips
{
\tOFFSET 0 0 0
\tCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
\tJOINT Spine
\t{
\t\tOFFSET 0 1 0
\t\tCHANNELS 3 Zrotation Xrotation Yrotation
\t\tEnd Site
\t\t{
\t\t\tOFFSET 0 1 0
\t\t}
\t}
}
MOTION
Frames: 2
Frame Time: 0.033333
0 0 0 0 0 0 0 0 0
0 0.1 0 0 0 0 0.1 0 0
`;
sizes['fixture.bvh'] = await write('fixture.bvh', bvh);

console.log(JSON.stringify({ generated: Object.keys(sizes).sort(), sizes }, null, 2));
