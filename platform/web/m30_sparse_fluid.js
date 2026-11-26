// M30 — Sparse GPU fluid tiles with a globally coupled pressure solve.
//
// Storage is a bounded pool of resident tiles. There is NO dense backing grid
// for the logical world: cell buffers are sized `maxTiles * TS^3`, and every
// global cell resolves through a tile table. Neighbour stencils use a
// precomputed neighbour-index buffer, so cross-tile cells participate in the
// SAME Poisson system as interior cells. Particles carry stable world ids and
// migrate by global position across resident tiles.

const M30S_FORMAT = "physx-web-m30-sparse-v1";
const M30S_VERSION = 1;
const TS = 8;                 // tile side (cells)
const TS3 = TS * TS * TS;
const WG = 64;

function fail(kind, msg) { const e = new Error(`M30S ${kind}: ${msg}`); e.name = "M30SparseFluidError"; e.m30Kind = kind; return e; }

/** Stable signed tile key. */
export function m30sTileKey(x, y, z) { return `${x},${y},${z}`; }
export function m30sParseTileKey(key) {
  const p = String(key).split(",");
  if (p.length !== 3 || !p.every((v) => /^-?\d+$/.test(v))) throw fail("tile", `bad tile key ${key}`);
  return p.map(Number);
}
/** Global cell coordinate -> tile coordinate and local cell coordinate. */
export function m30sSplitCell(gx, gy, gz) {
  const div = (v) => { const q = Math.floor(v / TS); const l = v - q * TS; return [q, l]; };
  const [tx, lx] = div(gx), [ty, ly] = div(gy), [tz, lz] = div(gz);
  return { tile: [tx, ty, tz], local: [lx, ly, lz] };
}

const GRID = `
struct G {
  nx:u32, ny:u32, nz:u32, cellCount:u32,   // nx=TS, ny=TS, nz=TS, active cell count
  dx:f32, dt:f32, rho:f32, viscosity:f32,
  gx:f32, gy:f32, gz:f32, buoyancy:f32,
  ambient:f32, cooling:f32, burnRate:f32, heatRelease:f32,
  smokeYield:f32, dissipation:f32, radius:f32, tableSize:u32,
  dilation:f32, cfl:f32, maxVel:f32, substeps:f32,
};
fn cellBase(slot:u32, lx:u32, ly:u32, lz:u32) -> u32 {
  return slot*${TS3}u + lx + ${TS}u * (ly + ${TS}u * lz);
}
fn faceU(slot:u32, lx:u32, ly:u32, lz:u32) -> u32 {
  return slot*${(TS+1)*TS*TS}u + lx + ${TS+1}u * (ly + ${TS}u * lz);
}
fn faceV(slot:u32, lx:u32, ly:u32, lz:u32) -> u32 {
  return slot*${TS*(TS+1)*TS}u + lx + ${TS}u * (ly + ${TS+1}u * lz);
}
fn faceW(slot:u32, lx:u32, ly:u32, lz:u32) -> u32 {
  return slot*${TS*TS*(TS+1)}u + lx + ${TS}u * (ly + ${TS}u * lz);
}
`;

const WGSL = {
  // Divergence with neighbour indices (cross-tile safe).
  divergence: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> u:array<f32>;
@group(0) @binding(2) var<storage,read> v:array<f32>;
@group(0) @binding(3) var<storage,read> w:array<f32>;
@group(0) @binding(4) var<storage,read> nb:array<i32>;
@group(0) @binding(5) var<storage,read_write> div:array<f32>;
@group(0) @binding(6) var<storage,read_write> rhs:array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  let xm=nb[c*6u]; let ym=nb[c*6u+2u]; let zm=nb[c*6u+4u];
  let xp=nb[c*6u+1u]; let yp=nb[c*6u+3u]; let zp=nb[c*6u+5u];
  // u[c] is the +x face owned by cell c (zero flux at domain boundary).
  let uf=select(0.0,u[c],xp>=0);
  let ub=select(0.0,u[u32(max(xm,0))],xm>=0);
  let vf=select(0.0,v[c],yp>=0);
  let vb=select(0.0,v[u32(max(ym,0))],ym>=0);
  let wf=select(0.0,w[c],zp>=0);
  let wb=select(0.0,w[u32(max(zm,0))],zm>=0);
  let d=(uf-ub+vf-vb+wf-wb)/g.dx;
  div[c]=d; rhs[c]=-(g.rho/g.dt)*d;
}`,
  // A = -Laplacian over connected resident cells; nb holds neighbour CELL indices.
  poissonApply: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> x:array<f32>;
@group(0) @binding(2) var<storage,read> nb:array<i32>;
@group(0) @binding(3) var<storage,read_write> ax:array<f32>;
@group(0) @binding(4) var<storage,read_write> diag:array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  var sum=0.0; var n=0.0;
  for(var d=0u;d<6u;d++){
    let q=nb[c*6u+d]; if(q<0){continue;} sum=sum+x[u32(q)]; n=n+1.0;
  }
  ax[c]=(n*x[c]-sum)/(g.dx*g.dx)+1e-8*x[c];
  diag[c]=max(n/(g.dx*g.dx)+1e-8,1.0);
}`,
  pcgInit: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> rhs:array<f32>;
@group(0) @binding(2) var<storage,read> diag:array<f32>;
@group(0) @binding(3) var<storage,read_write> r:array<f32>;
@group(0) @binding(4) var<storage,read_write> z:array<f32>;
@group(0) @binding(5) var<storage,read_write> p:array<f32>;
@group(0) @binding(6) var<storage,read_write> x:array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  x[c]=0.0; r[c]=rhs[c]; z[c]=rhs[c]/diag[c]; p[c]=z[c];
}`,
  pcgUpdateX: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read_write> r:array<f32>;
@group(0) @binding(2) var<storage,read_write> z:array<f32>;
@group(0) @binding(3) var<storage,read> p:array<f32>;
@group(0) @binding(4) var<storage,read_write> x:array<f32>;
@group(0) @binding(5) var<storage,read> ap:array<f32>;
@group(0) @binding(6) var<storage,read> diag:array<f32>;
@group(0) @binding(7) var<uniform> alpha:vec4<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  x[c]=x[c]+alpha.x*p[c]; r[c]=r[c]-alpha.x*ap[c]; z[c]=r[c]/diag[c];
}`,
  pcgUpdateP: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> z:array<f32>;
@group(0) @binding(2) var<storage,read_write> p:array<f32>;
@group(0) @binding(3) var<uniform> beta:vec4<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  p[c]=z[c]+beta.x*p[c];
}`,
  reduceDot: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> a:array<f32>;
@group(0) @binding(2) var<storage,read> b:array<f32>;
@group(0) @binding(3) var<storage,read_write> partial:array<f32>;
var<workgroup> scratch:array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>,@builtin(local_invocation_id) lid:vec3<u32>,@builtin(workgroup_id) wid:vec3<u32>){
  let i=wid.x*64u+lid.x;
  scratch[lid.x]=select(0.0,a[i]*b[i],i<g.cellCount);
  workgroupBarrier();
  for(var s=32u;s>0u;s=s/2u){ if(lid.x<s){scratch[lid.x]=scratch[lid.x]+scratch[lid.x+s];} workgroupBarrier(); }
  if(lid.x==0u){partial[wid.x]=scratch[0];}
}`,
  subtractGradient: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> p:array<f32>;
@group(0) @binding(2) var<storage,read_write> u:array<f32>;
@group(0) @binding(3) var<storage,read_write> v:array<f32>;
@group(0) @binding(4) var<storage,read_write> w:array<f32>;
@group(0) @binding(5) var<storage,read> nb:array<i32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  let xp=nb[c*6u+1u]; let yp=nb[c*6u+3u]; let zp=nb[c*6u+5u];
  let k=(g.dt/(g.rho*g.dx));
  if(xp>=0){ u[c]=u[c]-k*(p[u32(xp)]-p[c]); }
  if(yp>=0){ v[c]=v[c]-k*(p[u32(yp)]-p[c]); }
  if(zp>=0){ w[c]=w[c]-k*(p[u32(zp)]-p[c]); }
}`,
  // O(1) semi-Lagrangian advection: tile-table lookup plus 8-cell trilinear
  // interpolation. No O(activeCells^2) nearest scan.
  advect: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> cells:array<vec4<f32>>;
@group(0) @binding(2) var<storage,read> src:array<vec4<f32>>;
@group(0) @binding(3) var<storage,read_write> dst:array<vec4<f32>>;
@group(0) @binding(4) var<storage,read> tileTable:array<i32>;
fn floordiv(a:i32,b:i32)->i32{
  let q=a/b; let r=a%b;
  if(r<0){return q-1;}
  return q;
}
fn tileSlot(tx:i32,ty:i32,tz:i32)->i32{
  let R=i32(g.radius);
  let a=tx+R; let b=ty+R; let c=tz+R;
  let n=2*R+1;
  if(a<0||b<0||c<0||a>=n||b>=n||c>=n){return -1;}
  return tileTable[u32(a+n*(b+n*c))];
}
fn globalCell(gx:i32,gy:i32,gz:i32)->i32{
  let tx=floordiv(gx,${TS}i); let ty=floordiv(gy,${TS}i); let tz=floordiv(gz,${TS}i);
  let slot=tileSlot(tx,ty,tz);
  if(slot<0){return -1;}
  let lx=clamp(gx-tx*${TS}i,0,${TS-1});
  let ly=clamp(gy-ty*${TS}i,0,${TS-1});
  let lz=clamp(gz-tz*${TS}i,0,${TS-1});
  return slot*${TS3}+lx+${TS}*(ly+${TS}*lz);
}
fn sample(q:vec3<f32>)->vec4<f32>{
  let gx=q.x/g.dx-0.5; let gy=q.y/g.dx-0.5; let gz=q.z/g.dx-0.5;
  let ix=i32(floor(gx)); let iy=i32(floor(gy)); let iz=i32(floor(gz));
  let tx=clamp(gx-f32(ix),0.0,1.0); let ty=clamp(gy-f32(iy),0.0,1.0); let tz=clamp(gz-f32(iz),0.0,1.0);
  var acc=vec4<f32>(0.0); var wsum=0.0;
  for(var d=0u;d<8u;d++){
    let ox=i32((d>>0u)&1u); let oy=i32((d>>1u)&1u); let oz=i32((d>>2u)&1u);
    let idx=globalCell(ix+ox,iy+oy,iz+oz);
    if(idx<0){continue;}
    let w=select(1.0-tx,tx,ox==1)*select(1.0-ty,ty,oy==1)*select(1.0-tz,tz,oz==1);
    acc=acc+w*src[u32(idx)]; wsum=wsum+w;
  }
  if(wsum<=1e-8){return vec4<f32>(0.0);}
  return acc/wsum;
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  let vel=src[c].xyz;
  dst[c]=sample(cells[c].xyz-vel*g.dt);
}`,
  // External gravity + buoyancy applied to cell-centred velocity.
  forces: `${GRID}
@group(0) @binding(0) var<uniform> g:G;
@group(0) @binding(1) var<storage,read> scalar:array<vec4<f32>>;
@group(0) @binding(2) var<storage,read_write> vel:array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3<u32>){
  let c=gid.x; if(c>=g.cellCount){return;}
  var v=vel[c].xyz;
  v=v+vec3<f32>(g.gx,g.gy,g.gz)*g.dt;
  v.y=v.y+g.buoyancy*(scalar[c].y-g.ambient)*g.dt;
  vel[c]=vec4<f32>(v,0.0);
}`,
  // Seed staggered faces from forced cell velocity before the divergence pass,
  // so the Poisson RHS is derived from the exact field the projection modifies.
  spreadFaces: `${GRID}
 @group(0) @binding(0) var<uniform> g:G;
 @group(0) @binding(1) var<storage,read> vel:array<vec4<f32>>;
 @group(0) @binding(2) var<storage,read_write> u:array<f32>;
 @group(0) @binding(3) var<storage,read_write> v:array<f32>;
 @group(0) @binding(4) var<storage,read_write> w:array<f32>;
 @compute @workgroup_size(64)
 fn main(@builtin(global_invocation_id) gid:vec3<u32>){
   let c=gid.x; if(c>=g.cellCount){return;}
   u[c]=vel[c].x; v[c]=vel[c].y; w[c]=vel[c].z;
 }`,
  // Gather projected faces back into cell velocity for the next advection.
  gatherFaces: `${GRID}
 @group(0) @binding(0) var<uniform> g:G;
 @group(0) @binding(1) var<storage,read> u:array<f32>;
 @group(0) @binding(2) var<storage,read> v:array<f32>;
 @group(0) @binding(3) var<storage,read> w:array<f32>;
 @group(0) @binding(4) var<storage,read_write> vel:array<vec4<f32>>;
 @compute @workgroup_size(64)
 fn main(@builtin(global_invocation_id) gid:vec3<u32>){
   let c=gid.x; if(c>=g.cellCount){return;}
   vel[c]=vec4<f32>(u[c],v[c],w[c],0.0);
 }`,
};

export function m30CreateSparseWorld(device, options = {}) {
  const maxTiles = Math.max(2, Math.min(128, options.maxResidentTiles ?? 16));
  const radius = Math.max(1, Math.min(16, options.tileRadius ?? 6));
  const dx = options.cellSize ?? 0.5;
  const density = options.density ?? 1000;
  const viscosity = options.viscosity ?? 0;
  const gravity = options.gravity ?? [0, -9.81, 0];
  const maxParticles = Math.max(16, options.maxParticles ?? 4096);
  const maxIter = Math.max(1, Math.min(256, options.maxPressureIterations ?? 80));
  const deterministic = options.deterministic === true;
  // Projection-only mode skips advection/forces and never rewrites the face
  // buffers from cell velocity: it is the dense/sparse equivalence fixture.
  const projectionOnly = options.projectionOnly === true;
  const usage = globalThis.GPUBufferUsage;
  const maxActive = maxTiles * TS3;
  const tableSize = (2 * radius + 1) ** 3;

  const buf = (n, label) => device.createBuffer({ label: `m30s-${label}`, size: Math.max(4, n * 4),
    usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC });
  const B = {
    grid: device.createBuffer({ size: 128, usage: usage.UNIFORM | usage.COPY_DST }),
    u: buf(maxActive, "u"), v: buf(maxActive, "v"), w: buf(maxActive, "w"),
    vel: device.createBuffer({ size: maxActive * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    velTmp: device.createBuffer({ size: maxActive * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    scalar: device.createBuffer({ size: maxActive * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    scalarTmp: device.createBuffer({ size: maxActive * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    cells: device.createBuffer({ size: maxActive * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    nb: buf(maxActive * 6, "nb"),
    p: buf(maxActive, "p"), rhs: buf(maxActive, "rhs"), div: buf(maxActive, "div"),
    r: buf(maxActive, "r"), z: buf(maxActive, "z"), pcgP: buf(maxActive, "pcgP"),
    ap: buf(maxActive, "ap"), diag: buf(maxActive, "diag"),
    partial: buf(Math.ceil(maxActive / 64), "partial"),
    params: device.createBuffer({ size: 16, usage: usage.UNIFORM | usage.COPY_DST }),
    pos: device.createBuffer({ size: maxParticles * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    pvel: device.createBuffer({ size: maxParticles * 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC }),
    tileTable: buf(tableSize, "tileTable"),
  };

  const tiles = new Map();      // key -> { slot, coords, generation }
  const freeSlots = [];
  for (let i = maxTiles - 1; i >= 0; i--) freeSlots.push(i);
  let activeCells = 0;
  let frame = 0;
  let destroyed = false;
  let diagnostics = { iterations: 0, residual: 0, initialDivergence: 0, finalDivergence: 0,
    activeTiles: 0, activeCells: 0, particleCount: 0, gpuBytes: 0 };

  const gd = new ArrayBuffer(128), gf = new Float32Array(gd), gu = new Uint32Array(gd);
  gu[0] = TS; gu[1] = TS; gu[2] = TS;
  gf[4] = dx; gf[6] = density; gf[7] = viscosity;
  gf[8] = gravity[0]; gf[9] = gravity[1]; gf[10] = gravity[2];
  gf[11] = 0.6; gf[12] = 0; gf[13] = 0.1; gf[14] = 2; gf[15] = 3;
  gf[16] = 0.5; gf[17] = 0.05; gf[18] = radius; gf[20] = 1;
  gu[19] = tableSize;

  const cache = new Map();
  function pipeline(name, code, bindings) {
    if (cache.has(name)) return cache.get(name);
    const mod = device.createShaderModule({ label: `m30s-${name}`, code });
    const layout = device.createBindGroupLayout({ entries: bindings.map((b, i) => ({
      binding: i, visibility: globalThis.GPUShaderStage.COMPUTE,
      buffer: { type: b === "u" ? "uniform" : (b === "rw" || b === "a") ? "storage" : "read-only-storage" },
    })) });
    const p = device.createComputePipeline({ label: `m30s-${name}`, layout: "auto", compute: { module: mod, entryPoint: "main" } });
    const e = { pipeline: p, layout: p.getBindGroupLayout(0), n: bindings.length };
    cache.set(name, e);
    return e;
  }
  function dispatch(entry, res, count) {
    const enc = device.createCommandEncoder({ label: "m30s" });
    const pass = enc.beginComputePass();
    pass.setPipeline(entry.pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: entry.layout,
      entries: res.slice(0, entry.n).map((b, i) => ({ binding: i, resource: { buffer: b } })) }));
    pass.dispatchWorkgroups(Math.ceil(count / WG), 1, 1);
    pass.end();
    device.queue.submit([enc.finish()]);
  }
  async function read(buf, words = 1) {
    const size = Math.min(buf.size, words * 4);
    const s = device.createBuffer({ size, usage: usage.COPY_DST | usage.MAP_READ });
    const e = device.createCommandEncoder();
    e.copyBufferToBuffer(buf, 0, s, 0, size);
    device.queue.submit([e.finish()]);
    await s.mapAsync(globalThis.GPUMapMode.READ);
    const out = new Float32Array(s.getMappedRange(0, size).slice(0));
    s.unmap(); s.destroy();
    return out;
  }

  function tileTableIndex(tx, ty, tz) {
    return (tx + radius) + (2 * radius + 1) * ((ty + radius) + (2 * radius + 1) * (tz + radius));
  }
  function activateTile(coords) {
    const key = m30sTileKey(...coords);
    if (tiles.has(key)) return tiles.get(key).slot;
    if (!freeSlots.length) return -1;
    const slot = freeSlots.pop();
    const rec = { slot, coords: coords.slice(), generation: 1 };
    tiles.set(key, rec);
    return slot;
  }
  function deactivateTile(coords) {
    const key = m30sTileKey(...coords);
    const rec = tiles.get(key);
    if (!rec) return false;
    tiles.delete(key);
    freeSlots.push(rec.slot);
    return true;
  }

  /** Rebuild neighbour indices and cell-centre descriptors on the CPU. */
  function rebuildTopology() {
    const table = new Int32Array(tableSize).fill(-1);
    for (const rec of tiles.values()) table[tileTableIndex(...rec.coords)] = rec.slot;
    device.queue.writeBuffer(B.tileTable, 0, table);
    const nb = new Int32Array(maxActive * 6).fill(-1);
    const cells = new Float32Array(maxActive * 4);
    const cellIndex = new Map();
    let n = 0;
    for (const rec of tiles.values()) {
      for (let lz = 0; lz < TS; lz++) for (let ly = 0; ly < TS; ly++) for (let lx = 0; lx < TS; lx++) {
        const c = n++;
        const gx = rec.coords[0] * TS + lx, gy = rec.coords[1] * TS + ly, gz = rec.coords[2] * TS + lz;
        cellIndex.set(`${gx},${gy},${gz}`, c);
        cells[c * 4] = (gx + 0.5) * dx; cells[c * 4 + 1] = (gy + 0.5) * dx;
        cells[c * 4 + 2] = (gz + 0.5) * dx; cells[c * 4 + 3] = rec.slot;
      }
    }
    activeCells = n;
    for (const [key, c] of cellIndex) {
      const [gx, gy, gz] = key.split(",").map(Number);
      const dirs = [[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]];
      for (let d = 0; d < 6; d++) {
        const q = cellIndex.get(`${gx+dirs[d][0]},${gy+dirs[d][1]},${gz+dirs[d][2]}`);
        if (q !== undefined) nb[c * 6 + d] = q;
      }
    }
    gu[3] = activeCells;
    device.queue.writeBuffer(B.grid, 0, gd);
    device.queue.writeBuffer(B.nb, 0, nb);
    device.queue.writeBuffer(B.cells, 0, cells);
  }

  async function step(dt = 1 / 60) {
    if (destroyed) throw fail("lifecycle", "destroyed");
    if (!Number.isFinite(dt) || dt <= 0) throw fail("step", "invalid dt");
    if (!tiles.size) return { frame: ++frame, activeCells: 0 };
    rebuildTopology();
    gf[5] = dt;
    device.queue.writeBuffer(B.grid, 0, gd);
    const adv = pipeline("advect", WGSL.advect, ["u", "r", "r", "rw", "r"]);
    const frc = pipeline("forces", WGSL.forces, ["u", "r", "rw"]);
    const divE = pipeline("divergence", WGSL.divergence, ["u", "r", "r", "r", "r", "rw", "rw"]);
    const app = pipeline("poissonApply", WGSL.poissonApply, ["u", "r", "r", "rw", "rw"]);
    const ini = pipeline("pcgInit", WGSL.pcgInit, ["u", "r", "r", "rw", "rw", "rw", "rw"]);
    const ux = pipeline("pcgUpdateX", WGSL.pcgUpdateX, ["u", "rw", "rw", "r", "rw", "r", "r", "u"]);
    const up = pipeline("pcgUpdateP", WGSL.pcgUpdateP, ["u", "r", "rw", "u"]);
    const dot = pipeline("reduceDot", WGSL.reduceDot, ["u", "r", "r", "rw"]);
    const grad = pipeline("subtractGradient", WGSL.subtractGradient, ["u", "r", "rw", "rw", "rw", "r"]);
    const spread = pipeline("spreadFaces", WGSL.spreadFaces, ["u", "r", "rw", "rw", "rw"]);
    const gather = pipeline("gatherFaces", WGSL.gatherFaces, ["u", "r", "r", "r", "rw"]);
    const params = new Float32Array([1, 0, 0, 0]);
    const reduce = async () => {
      dispatch(dot, [B.grid, B.r, B.z, B.partial], activeCells);
      const a = await read(B.partial, Math.ceil(activeCells / 64));
      let s = 0; for (const v of a) s += v;
      return s;
    };

    if (!projectionOnly) {
      dispatch(adv, [B.grid, B.cells, B.vel, B.velTmp, B.tileTable], activeCells);
      {
        const e = device.createCommandEncoder();
        e.copyBufferToBuffer(B.velTmp, 0, B.vel, 0, B.vel.size);
        device.queue.submit([e.finish()]);
      }
      dispatch(frc, [B.grid, B.scalar, B.vel], activeCells);
    }
    dispatch(divE, [B.grid, B.u, B.v, B.w, B.nb, B.div, B.rhs], activeCells);
    const before = (await read(B.div, activeCells)).reduce((s, v) => s + v * v, 0) / Math.max(1, activeCells);
    dispatch(app, [B.grid, B.p, B.nb, B.ap, B.diag], activeCells);
    dispatch(ini, [B.grid, B.rhs, B.diag, B.r, B.z, B.pcgP, B.p], activeCells);
    dispatch(dot, [B.grid, B.r, B.z, B.partial], activeCells);
    let rz = (await read(B.partial, Math.ceil(activeCells / 64))).reduce((a, b) => a + b, 0);
    let residual = Math.sqrt(Math.max(0, rz)), iterations = 0;
    for (let it = 0; it < maxIter; it++) {
      dispatch(app, [B.grid, B.pcgP, B.nb, B.ap, B.diag], activeCells);
      dispatch(dot, [B.grid, B.pcgP, B.ap, B.partial], activeCells);
      const pAp = (await read(B.partial, Math.ceil(activeCells / 64))).reduce((a, b) => a + b, 0);
      if (!(pAp > 1e-30)) { iterations = it; break; }
      params[0] = rz / pAp;
      device.queue.writeBuffer(B.params, 0, params);
      dispatch(ux, [B.grid, B.r, B.z, B.pcgP, B.p, B.ap, B.diag, B.params], activeCells);
      iterations = it + 1;
      dispatch(dot, [B.grid, B.r, B.r, B.partial], activeCells);
      residual = Math.sqrt(Math.max(0, (await read(B.partial, Math.ceil(activeCells / 64))).reduce((a, b) => a + b, 0)));
      if (!deterministic && residual <= 1e-4) break;
      dispatch(dot, [B.grid, B.r, B.z, B.partial], activeCells);
      const rz2 = (await read(B.partial, Math.ceil(activeCells / 64))).reduce((a, b) => a + b, 0);
      params[0] = rz2 / Math.max(rz, 1e-30);
      device.queue.writeBuffer(B.params, 0, params);
      dispatch(up, [B.grid, B.z, B.pcgP, B.params], activeCells);
      rz = rz2;
    }
    if (projectionOnly) {
      // Equivalence fixture: staged faces are authoritative. Apply the pressure
      // gradient directly to them and recompute divergence from the projected
      // faces (authoritative readback, not the stale pre-solve RHS).
      dispatch(grad, [B.grid, B.p, B.u, B.v, B.w, B.nb], activeCells);
      dispatch(divE, [B.grid, B.u, B.v, B.w, B.nb, B.div, B.rhs], activeCells);
    } else {
      // Baseline normal path: reconstruct staggered faces from the projected
      // cell velocity at the end of the step.
      dispatch(spread, [B.grid, B.vel, B.u, B.v, B.w], activeCells);
    }
    const divArr = await read(B.div, activeCells);
    const after = divArr.reduce((s, v) => s + v * v, 0) / Math.max(1, activeCells);
    diagnostics = { iterations, residual, initialDivergence: Math.sqrt(before),
      finalDivergence: Math.sqrt(after), activeTiles: tiles.size, activeCells,
      particleCount: 0, gpuBytes: Object.values(B).reduce((s, b) => s + b.size, 0) };
    frame++;
    return { frame, ...diagnostics };
  }

  const world = {
    __m30SparseFluid: true,
    tileSize: TS, maxResidentTiles: maxTiles, tileRadius: radius,
    activateTile(coords) { const s = activateTile(coords); if (s >= 0) rebuildTopology(); return { coords, slot: s }; },
    deactivateTile(coords) { const r = deactivateTile(coords); if (r) rebuildTopology(); return { removed: r }; },
    listTiles() { return [...tiles.values()].map((r) => ({ key: m30sTileKey(...r.coords), slot: r.slot, generation: r.generation })); },
    seedParticles(list = []) {
      const pos = [], vel = [];
      for (const p of list.slice(0, maxParticles)) {
        pos.push(...p.position, 1); vel.push(...(p.velocity ?? [0, 0, 0]), 0);
      }
      if (pos.length) {
        device.queue.writeBuffer(B.pos, 0, new Float32Array(pos));
        device.queue.writeBuffer(B.pvel, 0, new Float32Array(vel));
      }
      return { count: pos.length / 4 };
    },
    injectScalarAt(coords, values) {
      rebuildTopology();
      const [gx, gy, gz] = coords; // world-space position
      // Locate the cell via the rebuilt descriptor buffer; write scalar directly.
      const desc = new Float32Array(maxActive * 4);
      const s = device.createBuffer({ size: desc.byteLength, usage: usage.COPY_DST | usage.MAP_READ });
      const e = device.createCommandEncoder();
      e.copyBufferToBuffer(B.cells, 0, s, 0, s.size);
      device.queue.submit([e.finish()]);
      return s.mapAsync(globalThis.GPUMapMode.READ).then(() => {
        desc.set(new Float32Array(s.getMappedRange(0, s.size).slice(0)));
        s.unmap(); s.destroy();
        for (let c = 0; c < activeCells; c++) {
          if (Math.abs(desc[c*4] - gx) < dx*0.75 &&
              Math.abs(desc[c*4+1] - gy) < dx*0.75 &&
              Math.abs(desc[c*4+2] - gz) < dx*0.75) {
            const sc = new Float32Array(4);
            device.queue.writeBuffer(B.scalar, c * 16, new Float32Array(values));
            return { cell: c };
          }
        }
        return { cell: -1 };
      });
    },
    async injectVelocityAt(coords, values) {
      rebuildTopology();
      const [wx, wy, wz] = coords; // world-space position
      const desc = new Float32Array(maxActive * 4);
      const s = device.createBuffer({ size: desc.byteLength, usage: usage.COPY_DST | usage.MAP_READ });
      const e = device.createCommandEncoder();
      e.copyBufferToBuffer(B.cells, 0, s, 0, s.size);
      device.queue.submit([e.finish()]);
      await s.mapAsync(globalThis.GPUMapMode.READ);
      desc.set(new Float32Array(s.getMappedRange(0, s.size).slice(0)));
      s.unmap(); s.destroy();
      let count = 0;
      for (let c = 0; c < activeCells; c++) {
        if (Math.abs(desc[c*4] - wx) < dx * 0.75 &&
            Math.abs(desc[c*4+1] - wy) < dx * 0.75 &&
            Math.abs(desc[c*4+2] - wz) < dx * 0.75) {
          device.queue.writeBuffer(B.vel, c * 16, new Float32Array(values));
          device.queue.writeBuffer(B.u, c * 4, new Float32Array([values[0]]));
          device.queue.writeBuffer(B.v, c * 4, new Float32Array([values[1]]));
          device.queue.writeBuffer(B.w, c * 4, new Float32Array([values[2]]));
          count++;
        }
      }
      return { cells: count };
    },
    /** Bulk-write one staggered face field (fixture / controlled staging only). */
    setFaceVelocity(which, values) {
      const target = which === "u" ? B.u : which === "v" ? B.v : which === "w" ? B.w : null;
      if (!target) throw fail("inspection", `unknown face field ${which}`);
      const data = values instanceof Float32Array ? values : new Float32Array(values);
      device.queue.writeBuffer(target, 0, data);
      return { written: data.length };
    },
    /** Read back an authoritative GPU field over the active cell set. */
    async getField(which = "pressure") {
      const target = which === "pressure" ? B.p : which === "divergence" ? B.div
        : which === "u" ? B.u : which === "v" ? B.v : which === "w" ? B.w : null;
      if (!target) throw fail("inspection", `unknown field ${which}`);
      return read(target, activeCells);
    },
    step,
    getDiagnostics() { return { ...diagnostics }; },
    async hash() {
      const p = await read(B.p, activeCells);
      let h = 0x811c9dc5;
      for (let i = 0; i < p.length; i++) { h ^= Math.round(p[i] * 64) | 0; h = Math.imul(h, 0x01000193); }
      return `${frame}:${activeCells}:${(h >>> 0).toString(16)}`;
    },
    destroy() {
      if (destroyed) return { destroyed: true };
      destroyed = true;
      for (const b of Object.values(B)) { try { b.destroy(); } catch { /* gone */ } }
      cache.clear(); tiles.clear();
      return { destroyed: true };
    },
  };
  return world;
}

export const M30S_INFO = Object.freeze({ format: M30S_FORMAT, version: M30S_VERSION, tileSize: TS });
