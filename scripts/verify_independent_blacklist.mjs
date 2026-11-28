// Independent, read-only verification harness for OPERATION BLACKLIST terminal closure.
// Lane D (Independent verification). No browser, no WASM, no GPU: pure Node + static
// source/repo inspection only. Exits 0 and prints PHYSX_INDEPENDENT_AUDIT_PASS when
// every offline audit check holds; exits 1 with PHYSX_INDEPENDENT_AUDIT_FAIL otherwise.
// NOTE: a PASS here means the offline audit held. It is NOT a browser WebGPU gate PASS.
// All real WebGPU/native gate results are documented-orchestrator evidence only.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

let failures = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
}
function info(name, detail) {
  results.push({ name, ok: null, detail });
  console.log(`INFO ${name}${detail ? " :: " + detail : ""}`);
}
console.log("=== PHYSX-Web OPERATION BLACKLIST :: independent offline audit (Lane D) ===");
// ---- shared helpers (all reads are local and read-only) --------------------
const has = (rel, needle) => exists(rel) && read(rel).includes(needle);
const hasAll = (rel, needles) => exists(rel) && needles.every((n) => read(rel).includes(n));
const hasNone = (rel, needles) => exists(rel) && needles.every((n) => !read(rel).includes(n));
const count = (rel, re) => { const t = exists(rel) ? read(rel) : ""; return (t.match(re) || []).length; };
const tryRead = (rel) => { try { return read(rel); } catch { return ""; } };

// ===== SECTION A: mixed-world active vs status-only subsystems =============
console.log("\n--- A. Mixed-world active vs status-only subsystems ---");
const MIX = "scripts/verify_full_mixed_world.mjs";
check("A1 mixed-world terminal marker declared",
  has(MIX, 'const PASS_MARKER = "MIXED_WORLD_DETERMINISM_PASS"'));
check("A2 four checkpoints + fixed port + seed",
  hasAll(MIX, ["const CHECKPOINTS = [60, 240, 600, 1200]", "const PORT = 8120", "SEED = 0x1a2b3c4d"]));
check("A3 fresh profile + ephemeral CDP port",
  hasAll(MIX, ["mixed-world-chrome-profile", "--remote-debugging-port=0", "DevToolsActivePort"]));
check("A4 active rigid bodies (1 plane + 3 spheres)",
  hasAll(MIX, ["type: 'plane'", "type: 'sphere'"]) && count(MIX, /type: 'sphere'/g) === 3);
check("A5 active PBD particles (3, phase 1)",
  hasAll(MIX, ["spawnParticles([", "phase: 1"]) && count(MIX, /phase: 1/g) === 3);
check("A6 active FEM tet + surface vertices/tri",
  hasAll(MIX, ["addDeformable({", "tets:", "surfaceVertices:", "surfaceTris:"]));
check("A7 active dense fluid (pcg/APIC/liquid, 8x8x8, 4 seeded)",
  hasAll(MIX, ["solver: 'pcg'", "transfer: 'APIC'", "type: 'liquid'", "resolution: [8, 8, 8]", "seedParticles(["]));
check("A8 streaming interest point + composite scene|fluid|stream hash",
  hasAll(MIX, ["setInterestPoint", "updateStreaming", "getStreamingHash",
    "hs.totalStateHash + '|' + fluidHash + '|' + streamHash"]));
check("A9 nine mixed-world checks (5 named + 4 checkpoints)",
  hasAll(MIX, [
    'push("capabilities (determinism+streaming+fluid)"',
    'push("streaming regions active in both worlds"',
    'push("M21 particles active (particleHash non-null)"',
    'push("M22 deformables active (femHash non-null)"',
    'push("M30 fluid hash present"',
    "for (const cp of checkpoints) push(`checkpoint ${cp.frame} byte-identical composite hash`, cp.equal);",
  ]));
check("A10 status-only subsystems absent from mixed scenario",
  hasNone(MIX, ["registerPhysicsKernel", "chemistry", "combustion", "smoke", "fire", "m27", "createRecorder", "PHYSX_M30_CHEMISTRY"]));
info("A11 mixed-world is Tier A same-device (not cross-device)", "documented; no second physical GPU exercised offline");

// ===== SECTION B: reciprocal fluid-solid coupling thresholds ===============
console.log("\n--- B. Reciprocal coupling with numeric thresholds (both directions) ---");
const M25 = "examples/webgpu-m25-determinism/scenarios.js";
const M30 = "examples/webgpu-m30-fluids/scenarios.js";
const M29 = "examples/webgpu-m29-streaming-world/scenarios.js";
check("B1 M25 genuine two-way rigid<->particle test present",
  has(M25, 'deterministic profile runs genuine two-way rigid<->particle coupling (bitwise)'));
check("B2 M25 numeric threshold: particle -> body (>1e-9)",
  has(M25, "Math.abs(sa.bodies[0].linVelX) > 1e-9"));
check("B3 M25 numeric threshold: no-particle control (<1e-9)",
  has(M25, "Math.abs(sc.bodies[0].linVelX) < 1e-9"));
check("B4 M25 numeric threshold: body -> particle (>1e-6 from -2)",
  has(M25, "Math.abs(sa.particles[0].vel[0] - (-2)) > 1e-6"));
check("B5 M25 bitwise hash equality for coupled scenes",
  has(M25, "assert(ha === hb, `coupling scene frames diverged bitwise"));
check("B6 M25 extra reciprocal probes (deformable, opposing, static sphere)",
  hasAll(M25, [
    "coupling: static sphere is immovable while a particle reacts",
    "Math.sign(sa.bodies[0].linVelX) !== Math.sign(sa.bodies[1].linVelX)",
    "Math.abs(sa.particles[0].vel[0] - initial) > 1e-6",
  ]));
check("B7 M30 rigid-fluid coupling asserts fluid -> body numerically",
  hasAll(M30, ["Rigid two-way coupling", "Math.abs(after - before) > 1e-6", "Number.isFinite(after)"]));
info("B8 M30 rigid-fluid has no body -> fluid numeric assertion",
  "only fluid->body asserted; reverse direction is structural (addBodyCoupling), not numeric");
check("B9 M29 streaming two-way coupling asserts body velocity numerically",
  hasAll(M29, ["Two-way coupling", "Math.abs(b.linVelY) > 1e-6"]));
info("B10 M29 streaming two-way coupling numeric only in body direction",
  "reverse fluid/particle->body contribution not numerically isolated");
check("B11 M30 deformable-fluid computes defMoved but asserts only solidCells",
  hasAll(M30, [
    "Deformable-fluid two-way coupling",
    "const defMoved = Math.hypot(after[0]-before[0], after[1]-before[1], after[2]-before[2]) > 1e-6",
    "assert(solidCells >= 2",
  ]));
info("B12 M30 defMoved is computed and reported but never asserted",
  "reciprocal deformable->fluid numeric direction is NOT gated by an assert");
check("B13 M30 controlled staged fluid contributions staged/validated/cleared",
  hasAll(M30, ["Controlled fluid WGSL contributions", "setFluidContribution(\"force\"",
    "c.pending === 1", "clearFluidContributions()", "r.converged"]));
check("B14 controlled-contribution classification reconciled across M28/M30/ROADMAP",
  hasAll("M30_VERIFICATION_REPORT.md", [
    "FIXED (CORE-COMPLETE)", "FLUID_KERNEL_WGSL_PASS", "D:/TEMP/fluidkernel-rerun3.log",
  ]) &&
  hasAll("M28_VERIFICATION_REPORT.md", [
    "CORE-COMPLETE (closed 2026-11-27)", "FLUID_KERNEL_WGSL_PASS", "D:/TEMP/fluidkernel-rerun3.log",
  ]) &&
  hasAll("ROADMAP.md", [
    "OPERATION BLACKLIST final closure", "FLUID_KERNEL_WGSL_PASS", "D:/TEMP/fluidkernel-rerun3.log",
    "Controlled fluid WGSL write contributions",
  ]));

// ===== SECTION C: repeatability / bytes / hash / replay / branch ===========
console.log("\n--- C. Fresh-browser repeatability, bytes, hash, checkpoints, replay ---");
const REC = "platform/web/m26_recorder.js";
const M26S = "examples/webgpu-m26-recorder/scenarios.js";
check("C1 mixed harness deletes profile before launch (fresh state)",
  has(MIX, "fs.rmSync(profileDir, { recursive: true, force: true })"));
check("C2 byte-for-byte composite comparison between two worlds",
  hasAll(MIX, ["equal: A.composite === B.composite", "composite: hs.totalStateHash"]));
check("C3 checkpoint loop at 60/240/600/1200 with dt 1/60",
  hasAll(MIX, ["for (const h of CHECKPOINTS)", "await W.world.step(1 / 60)"]));
check("C4 M26 container: 256-byte header, 7 sections, CRC32 payload + header",
  hasAll(REC, ["integrityCrc", "m26Crc32", "header CRC mismatch", "integrity CRC mismatch"]) &&
  hasAll(M26S, ["replay.container.sectionCount === 7", "canonical.bytes.byteLength - 256",
    /header CRC mismatch/i.source]));
check("C5 M26 MODE A canonical resimulation + MODE B checkpoint seek/replay",
  hasAll(M26S, [
    "MODE A: deterministic resimulation reproduces every canonical hash",
    "verifyDeterministic()",
    "MODE B: seek to a checkpoint frame restores exact snapshot state",
    "MODE B: seek to a mid-interval frame reconstructs via ordered replay + is stable",
  ]));
check("C6 M26 replay step forward/back, play/pause, seek instability guard",
  hasAll(M26S, ["stepForward()", "stepBackward()", "replay.play(5)", "replay.pause()",
    "seek instability"]));
check("C7 M26 branchFrom independent replay + parent-cursor isolation",
  hasAll(M26S, ["branchFrom produces an independent replay with identical hashes",
    "branch isolation: advancing a branch does not mutate the parent",
    "branch.seek(7)", "replay.frame === before"]));
check("C8 M26 rejects corrupt/oversized/untrusted recordings",
  hasAll(M26S, ["corrupt payload CRC", "header CRC mismatch"]) &&
  hasAll(REC, ["recording contains untrusted shader source", "non-deterministic profile"]));
check("C9 M29 streaming replay events extracted, forged source event rejected",
  hasAll(M29, [
    "getStreamingEvents()", 'e.action === "region-activated"',
    "region-activated", "forged source-bearing streaming event was accepted",
  ]));
info("C10 M26 canonical hash fields exclude fluid", "normalizeHash carries total/rigid/constraint/scene/particle/fem; fluid asserted separately via fluid.hash()");
check("C11 M29 streaming hash divergence + checkpoint manifest restore",
  hasAll(M29, ["getStreamingHash() === cp.manifest.streamingHash",
    "streaming hash diverged", "scene hash diverged under identical streaming schedule"]));

// ===== SECTION D: sparse Poisson connectivity (pure-JS replica) ============
console.log("\n--- D. Sparse Poisson cross-tile connectivity (offline numeric model) ---");
const SPARSE = "platform/web/m30_sparse_fluid.js";
check("D1 sparse tile constants and global cell keying",
  hasAll(SPARSE, ["const TS = 8", "const TS3 = TS * TS * TS",
    "return `${x},${y},${z}`", "cellIndex.set(`${gx},${gy},${gz}`, c)",
    "cellIndex.get(`${gx+dirs[d][0]},${gy+dirs[d][1]},${gz+dirs[d][2]}`)",
    "nb[c * 6 + d] = q"]));
check("D2 WGSL Poisson stencil skips absent neighbours",
  hasAll(SPARSE, ["let q=nb[c*6u+d]; if(q<0){continue;} sum=sum+x[u32(q)]; n=n+1.0;",
    "let xm=nb[c*6u]", "fn tileSlot", "fn globalCell"]));
check("D3 O(1) tile-table lookup replaces quadratic scan",
  hasAll(SPARSE, ["O(1) semi-Lagrangian advection", "tileTable[u32(a+n*(b+n*c))]"]));

// Replica of rebuildTopology(): two adjacent TS=8 tiles, global cellIndex keyed by coords.
const T = 8;
const DIRS = [[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]];
const ckey = (x,y,z) => `${x},${y},${z}`;
function buildSparse(tiles) {
  const cellIndex = new Map();
  const coords = [];
  for (const t of tiles) {
    for (let lz=0; lz<T; lz++) for (let ly=0; ly<T; ly++) for (let lx=0; lx<T; lx++) {
      const gx=t[0]*T+lx, gy=t[1]*T+ly, gz=t[2]*T+lz;
      const c=coords.length;
      cellIndex.set(ckey(gx,gy,gz), c);
      coords.push([gx,gy,gz]);
    }
  }
  const nb = new Int32Array(coords.length*6).fill(-1);
  for (let c=0; c<coords.length; c++) {
    const [gx,gy,gz] = coords[c];
    for (let d=0; d<6; d++) {
      const q = cellIndex.get(ckey(gx+DIRS[d][0], gy+DIRS[d][1], gz+DIRS[d][2]));
      if (q !== undefined) nb[c*6+d] = q;
    }
  }
  return { cellIndex, coords, nb };
}
const sp = buildSparse([[0,0,0],[1,0,0]]);
check("D4 two adjacent 8^3 tiles allocate 1024 globally indexed cells",
  sp.coords.length === 1024 && sp.cellIndex.size === 1024);
const cL = sp.cellIndex.get(ckey(7,3,3)), cR = sp.cellIndex.get(ckey(8,3,3));
check("D5 seam neighbour indices reciprocal across tile boundary",
  cL !== undefined && cR !== undefined && sp.nb[cL*6+1] === cR && sp.nb[cR*6+0] === cL);
let interior = 0;
for (const [x,y,z] of sp.coords) {
  const c = sp.cellIndex.get(ckey(x,y,z));
  let n = 0;
  for (let d=0; d<6; d++) if (sp.nb[c*6+d] >= 0) n++;
  if (n === 6) interior++;
}
check("D6 interior cell count = (16-2)*(8-2)*(8-2) = 504", interior === 504, "got " + interior);
check("D7 outer face neighbours are -1 (Neumann boundary)",
  sp.nb[sp.cellIndex.get(ckey(0,3,3))*6+0] === -1 &&
  sp.nb[sp.cellIndex.get(ckey(15,3,3))*6+1] === -1);

const NX=16, NY=8, NZ=8, NC=NX*NY*NZ;
const di = (x,y,z) => x + NX*(y + NY*z);
const sparseRhs = new Float64Array(NC), denseRhs = new Float64Array(NC);
sparseRhs[sp.cellIndex.get(ckey(7,3,3))] = 1; sparseRhs[sp.cellIndex.get(ckey(8,4,4))] = -1;
denseRhs[di(7,3,3)] = 1; denseRhs[di(8,4,4)] = -1;
function jacobiSparse(iters) {
  let p = new Float64Array(NC), out = new Float64Array(NC);
  for (let k=0; k<iters; k++) {
    for (let c=0; c<NC; c++) {
      let sum=0, n=0;
      for (let d=0; d<6; d++) { const q=sp.nb[c*6+d]; if (q<0) continue; sum+=p[q]; n++; }
      out[c] = (sum - sparseRhs[c]) / (n || 1);
    }
    const tmp=p; p=out; out=tmp;
  }
  return p;
}
function jacobiDense(iters) {
  let p = new Float64Array(NC), out = new Float64Array(NC);
  for (let k=0; k<iters; k++) {
    for (let z=0; z<NZ; z++) for (let y=0; y<NY; y++) for (let x=0; x<NX; x++) {
      const c=di(x,y,z); let sum=0, n=0;
      for (const [dx,dy,dz] of DIRS) {
        const xx=x+dx, yy=y+dy, zz=z+dz;
        if (xx<0||xx>=NX||yy<0||yy>=NY||zz<0||zz>=NZ) continue;
        sum+=p[di(xx,yy,zz)]; n++;
      }
      out[c] = (sum - denseRhs[c]) / (n || 1);
    }
    const tmp=p; p=out; out=tmp;
  }
  return p;
}
function residual(p) {
  let s=0;
  for (let c=0; c<NC; c++) {
    let sum=0, n=0;
    for (let d=0; d<6; d++) { const q=sp.nb[c*6+d]; if (q<0) continue; sum+=p[q]; n++; }
    const e = (sum - sparseRhs[c])/(n||1) - p[c];
    s += e*e;
  }
  return Math.sqrt(s/NC);
}
const pSparse = jacobiSparse(200), pDense = jacobiDense(200);
let maxDiff = 0;
for (const [x,y,z] of sp.coords) {
  const a = pSparse[sp.cellIndex.get(ckey(x,y,z))], b = pDense[di(x,y,z)];
  maxDiff = Math.max(maxDiff, Math.abs(a-b));
}
check("D8 nb-driven sparse Poisson == dense solve by global coordinate",
  Number.isFinite(maxDiff) && maxDiff < 1e-9, "max|pSparse-pDense|=" + maxDiff.toExponential(3));
const r0 = residual(new Float64Array(NC)), r1 = residual(pSparse);
check("D9 Poisson residual decreases under sparse stencil",
  r1 < r0 && Number.isFinite(r1), `residual ${r0.toExponential(3)} -> ${r1.toExponential(3)}`);
function rms(a) { const m=a.reduce((s,v)=>s+v,0)/a.length; return Math.sqrt(a.reduce((s,v)=>s+(v-m)*(v-m),0)/a.length); }
const ratio = rms(pSparse)/rms(pDense);
check("D10 dense/sparse mean-removed pressure ratio near 1",
  ratio > 0.99 && ratio < 1.01, "ratio=" + ratio.toFixed(6));
info("D11 pure-JS replica is structural/numerical, not a WASM/WebGPU execution",
  "no browser gate executed in Lane D worktree; real sparse solve is documented evidence only");

// ===== SECTION E: rollback / replay / rendering dataflow completeness ======
console.log("\n--- E. Rollback, replay and render-interop dataflow completeness ---");
const M24 = "examples/webgpu-m24-rollback/scenarios.js";
const RI = "platform/web/m27_render_interop.js";
const M27S = "examples/webgpu-m27-render-interop/scenarios.js";
check("E1 M24 checkpoint/restore dataflow present",
  hasAll(M24, ["const HEADER_BYTES = 160", "createCheckpoint()", "restoreCheckpoint(cp)",
    "payloadSize mismatch", "crc32(h.bytes.subarray(HEADER_BYTES))"]));
check("E2 M24 capability flags + foreign/forged handle rejection",
  hasAll(M24, ["supportsWebgpuRollback", "checkpoint-rollback",
    "versioned-binary-checkpoints", "gpu-state-snapshot-restore",
    "foreign handle restore", "configHash mismatch cross-scene"]));
check("E3 M24 29 static scenarios (matches documented 29/29)",
  count(M24, /await test\(/g) === 29, "static=" + count(M24, /await test\(/g));
check("E4 M26 export/parse/import/replay dataflow complete",
  hasAll(REC, ["function m26ParseRecording", "export async function m26LoadRecording",
    "async seek(frame)", "async stepForward()", "async stepBackward()",
    "async restart()", "async play(", "async pause()", "async branchFrom(frame)",
    "async verifyDeterministic("]));
check("E5 M26 replay rebuilds a fresh real scene from initial checkpoint",
  hasAll(REC, ["async function makeScene()", "backend.createPhysicsScene(replayOpts)",
    "scene.restoreCheckpoint(handle)", "trustedKernels"]));
check("E6 M26 records m28/m30/m29 diagnostics and replays trusted manifests",
  hasAll(REC, ["recordFluidEvent(ev)", "type === \"m30:fluid\"",
    "type === \"m28:kernel\"", "type === \"m29:stream\"", "applyRecordedEvents(events = kernelEvents)"]));
check("E7 M27 zero-copy counters and assertion gate present",
  hasAll(RI, ["hostReadbacks: 0", "simToRenderCopies: 0", "function assertZeroCopy()",
    "Device ownership check failed", "Stale scene generation", "ownership violation"]));
check("E8 M27 scenario asserts zero forward readbacks/copies",
  hasAll(M27S, ["shared.interop.assertZeroCopy()",
    "proof.counters.hostReadbacks - before.hostReadbacks === 0",
    "proof.counters.simToRenderCopies - before.simToRenderCopies === 0"]));
info("E9 M26 canonical hash excludes fluid", "normalizeHash() carries total/rigid/constraint/scene/particle/fem only; fluid.hash() asserted separately in the mixed harness");
info("E10 real checkpoint/replay/render gates are documented-only", "no WebGPU device available in the Lane D worktree");

// ===== SECTION F: Gate-isolation supervisor adversarial checks (static) =======
console.log("\n--- F. Gate-isolation supervisor adversarial review (static) ---");
const GI = "scripts/verify_gate_isolation.mjs";
const LR = "scripts/lib_gate_runner2.mjs";
const SUP = "scripts/lib_gate_supervisor.mjs";

// The unified supervisor deliberately replaced fixed ports/profiles and a
// natural-exit-only runner with OS-assigned ports, mkdtemp temp profiles, an
// owned PID tree, a bounded wall-clock deadline with forced tree cleanup, and
// an explicit real-WebGPU adapter check.  These checks assert the STRONGER
// invariants; no gate assertion is relaxed (PASS still needs exit code 0 plus
// the gate's own terminal pass marker, with no forced kill or spawn error).
check("F1 isolation order is strictly M28 -> M29 -> M30",
  hasAll(GI, ['const SEQUENCE = ["M28", "M29", "M30"]', "for (const name of SEQUENCE)"]));
check("F2 non-overlap proved from recorded start/end timestamps",
  hasAll(GI, ["function intervalsOverlap", "a.startedAt < b.endedAt && b.startedAt < a.endedAt",
    "results[i].startedAt < results[i - 1].endedAt", "function resourcesDisjoint"]));
check("F3 every gate gets a unique OS-temp profile and removes only its own",
  hasAll(LR, ["createProfileDir(name.toLowerCase())", "env.PHYSX_GATE_PROFILE = profileDir"]) &&
  hasAll(SUP, ["export function createProfileDir", "fs.mkdtempSync",
    "export function isOwnedProfile", "export function removeOwnedProfile",
    "refused: not an execution-owned temp profile"]));
check("F4 ports are OS-assigned via listen(0), never fixed/bound-raced",
  hasAll(SUP, ["export function allocatePort", 'server.listen(0, "127.0.0.1"',
    "export function parsePortOverride", "server.close"]) &&
  hasAll(LR, ["const port = await allocatePort();", "env.PHYSX_GATE_PORT = String(port)"]));
check("F5 resource disjointness asserted in every phase (port/http/cdp/profile)",
  hasAll(GI, ["function resourcesOf", "function resourcesDisjoint",
    "disjointPorts", "disjointHttp", "disjointCdp", "disjointProfiles",
    "global: all execution profiles unique"]));
check("F6 bounded wall-clock deadline force-cleans ONLY the owned PID tree",
  hasAll(LR, ["const deadlineMs = timeoutSeconds * 1000 + graceMs", "const deadlineTimer = setTimeout",
    "timedOut = true", "forced = true", "detached: !IS_WIN",
    "forceCleanupGate({ childPid: child.pid, pidFile, tag: name.toLowerCase(), profileDir })"]) &&
  hasAll(SUP, ["export class OwnedProcessSet", "export async function forceCleanupGate",
    'spawn("taskkill", ["/PID", String(pid), "/T", "/F"]', "const targets = group ? [-pid, pid] : [pid]",
    "taskkill /PID <pid> /T /F"]));
check("F7 HTTP/CDP are explicitly shut down and shell-neutral (PowerShell/WSL)",
  hasAll(SUP, ["await cdp.close()",
    "No shell builtins are used, so this works under PowerShell and WSL alike"]));
check("F8 unrelated sentinel survival proves no name-based/global browser kill",
  hasAll(GI, ["async function spawnSentinel", "sentinel spawned",
    "sentinel pid never killed", "sentinel still alive",
    "!r.cleanup.killedPids.includes(sentinelPid)", "!r.cleanup.recordedPids.includes(sentinelPid)"]));
check("F9 PASS asserted from terminal marker + zero exit code only (no forced/spawn-error)",
  has(LR, "const passed = code === 0 && markerFound && !forced && !spawnError") &&
  hasAll(GI, ["terminalMarkerPresent(r)", "PHYSX_GATE_ISOLATION_PASS", "PHYSX_GATE_ISOLATION_FAIL",
    "process.exitCode = pass ? 0 : 1"]));
check("F10 intentional gate failure injects marker, is not PASS, then re-runs clean",
  hasAll(SUP, ['process.env.PHYSX_GATE_INJECT_FAIL === "1"']) &&
  hasAll(LR, ["opts.injectFailure", 'env.PHYSX_GATE_INJECT_FAIL = "1"']) &&
  hasAll(GI, ["injectFailure: true", "emitted fail marker", "not counted as passed",
    "passed after earlier injected failure"]));
check("F11 WebGPU adapter identity checked; no software adapter claimed",
  hasAll(SUP, ["export async function checkWebGpuAdapter", "navigator.gpu.requestAdapter()",
    "no software adapter is used or claimed", "adapterInfo = await checkWebGpuAdapter(cdp.send)",
    "--enable-unsafe-webgpu"]));
check("F12 gate-isolation PASS documented as final closure in ROADMAP",
  hasAll("ROADMAP.md", [
    "PHYSX_GATE_ISOLATION_PASS",
    "checks=43 passed=43 failed=0",
    "D:/TEMP/gate-iso-da61ace-rerun.log",
    "D:/TEMP/gate-iso-da61ace-rerun-exit.txt",
  ]));
info("F13 adversarial: offline audit never claims a browser PASS",
  "the supervisor requires a real requestAdapter() result; no browser/WASM/GPU ran in this worktree");
const SELF = "scripts/verify_independent_blacklist.mjs";
const cpNeedle = "child" + "_process";
const wsNeedle = "Web" + "Socket";
check("F14 harness is pure static audit (no process/socket imports)",
  hasNone(SELF, [cpNeedle, wsNeedle]));
check("F15 gate-isolation terminal PASS + real evidence documented (offline audit still not a browser PASS)",
  hasAll("DETERMINISM_EVIDENCE.md", [
    "PHYSX_GATE_ISOLATION_PASS",
    "checks=43 passed=43 failed=0",
    "D:/TEMP/gate-iso-da61ace-rerun.log",
    "D:/TEMP/gate-iso-da61ace-rerun-exit.txt",
    "EXIT_CODE=0",
  ]));

// ===== SECTION G: full regression matrix inventory + terminal markers =========
console.log("\n--- G. Regression matrix inventory (static counts + documented baselines) ---");
const SCN = {
  M23: "examples/webgpu-m23-scene-queries/scenarios.js",
  M24: "examples/webgpu-m24-rollback/scenarios.js",
  M25: "examples/webgpu-m25-determinism/scenarios.js",
  M26: "examples/webgpu-m26-recorder/scenarios.js",
  M27: "examples/webgpu-m27-render-interop/scenarios.js",
  M28: "examples/webgpu-m28-custom-kernels/scenarios.js",
  M29: "examples/webgpu-m29-streaming-world/scenarios.js",
  M30: "examples/webgpu-m30-fluids/scenarios.js",
};
const staticStats = {};
for (const [k, f] of Object.entries(SCN)) staticStats[k] = count(f, /await test\(/g);
const expectStatic = { M23: 14, M24: 29, M25: 58, M26: 30, M27: 21, M28: 37 };
for (const [k, v] of Object.entries(expectStatic)) {
  check(`G.static ${k} scenarios == documented ${v}/${v}`,
    staticStats[k] === v, "static=" + staticStats[k]);
}
check("G.static M26-M27 integration == documented 10/10",
  count("examples/webgpu-m26-m27-integration/scenarios.js", /await test\(/g) === 10);
info("G.gap M29 static scenario count vs documented dynamic 50/50",
  "static await test( = " + staticStats.M29 + "; documented M29_STREAMING_WORLDS_PASS 50/50 via Edge; not equated");
info("G.gap M30 static scenario count vs documented dynamic 49/49",
  "static await test( = " + staticStats.M30 + "; documented M30_NAVIER_STOKES_FLUIDS_PASS 49/49 via Chrome; not equated");
info("G.gap M20/M22 are headless-only (no scenarios.js)",
  "static await test( = 0 for m20/m21/m22; documented M20 25/25, M22 65/65; not equated");

const MARKERS = [
  ["M19_WASM_SHAPE_SNAPSHOT_PASS", "scripts/m19_headless.mjs"],
  ["M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "scripts/m20_headless.mjs"],
  ["M21_WEBGPU_PARTICLES_PASS", "scripts/m21_headless.mjs"],
  ["M22_WEBGPU_FEM_DEFORMABLES_PASS", "scripts/m22_headless.mjs"],
  ["M23_WEBGPU_SCENE_QUERIES_PASS", "scripts/m23_headless.mjs"],
  ["M24_WEBGPU_ROLLBACK_PASS", "scripts/m24_headless.mjs"],
  ["M25_WEBGPU_DETERMINISM_PASS", "scripts/m25_headless.mjs"],
  ["M26_PHYSICS_RECORDER_REPLAY_PASS", "scripts/m26_headless.mjs"],
  ["M27_RENDER_INTEROP_PASS", "scripts/m27_headless.mjs"],
  ["M26_M27_INTEGRATION_PASS", "scripts/m26_m27_integration.mjs"],
  ["M28_USER_WGSL_PHYSICS_PASS", "scripts/m28_headless.mjs"],
  ["M29_STREAMING_WORLDS_PASS", "scripts/m29_headless.mjs"],
  ["M30_NAVIER_STOKES_FLUIDS_PASS", "scripts/m30_headless.mjs"],
  ["M30_FLUID_NUMERICS_PASS", "scripts/verify_fluid_numerics.mjs"],
  ["VERIFY_FLUID_EXTENSIONS_PASS", "scripts/verify_fluid_extensions.mjs"],
  ["M29_DISTRIBUTED_WORLD_PASS", "scripts/verify_distributed_world.mjs"],
  ["PHYSX_M30_GPU_CHEMISTRY_PASS", "scripts/verify_chemistry_backend.mjs"],
  ["MIXED_WORLD_DETERMINISM_PASS", "scripts/verify_full_mixed_world.mjs"],
  ["GATE_ISOLATION_PASS", "scripts/verify_gate_isolation.mjs"],
  ["GATE_ISOLATION_FAIL", "scripts/verify_gate_isolation.mjs"],
  ["PHYSX_GATE_ISOLATION_PASS", "scripts/verify_gate_isolation.mjs"],
  ["FLUID_KERNEL_WGSL_PASS", "scripts/verify_fluid_kernel_headless.mjs"],
];
check("G.markers all 22 terminal markers present in authority files",
  MARKERS.every(([m, f]) => has(f, m)),
  MARKERS.filter(([m, f]) => !has(f, m)).map(([m]) => m).join(",") || "all present");
check("G.roadmap documented closure baselines intact",
  hasAll("ROADMAP.md", [
    "M28_USER_WGSL_PHYSICS_PASS` 37/37",
    "M29_STREAMING_WORLDS_PASS` 50/50 via Edge",
    "M30_NAVIER_STOKES_FLUIDS_PASS` 49/49 via Chrome",
    "M30_FLUID_NUMERICS_PASS` (bounded MacCormack)",
    "VERIFY_FLUID_EXTENSIONS_PASS` 23 checks",
    "M29_DISTRIBUTED_WORLD_PASS` 7/7",
    "PHYSX_M30_CHEMISTRY_STATUS_PASS` (status only)",
    "mixed-world Tier A determinism 9/9",
    "intel/gen-12lp",
    "D:/TEMP/final2-m28.log", "D:/TEMP/final4-m29-edge.log",
    "D:/TEMP/final2b-m30.log", "D:/TEMP/mxw-run1.log",
    "CORE-complete for the frozen corrective contract",
    "PHYSX_GATE_ISOLATION_PASS", "checks=43 passed=43 failed=0",
    "FLUID_KERNEL_WGSL_PASS", "D:/TEMP/fluidkernel-rerun3.log",
    "D:/TEMP/gate-iso-da61ace-rerun.log", "D:/TEMP/gate-iso-da61ace-rerun-exit.txt",
  ]));
check("G.roadmap controlled fluid WGSL writes CORE-complete (not OPEN BLOCKER)",
  hasAll("ROADMAP.md", [
    "Controlled fluid WGSL write contributions",
    "FLUID_KERNEL_WGSL_PASS",
    "both are closed by the final 2026-11-27 record below",
  ]) &&
  hasNone("ROADMAP.md", ["Gate isolation remains INCOMPLETE"]));
check("G.chemistry functional gate honest (no fake PASS)",
  hasAll("scripts/verify_chemistry_backend.mjs", [
    "passMarker: \"PHYSX_M30_GPU_CHEMISTRY_PASS\"",
    "failMarker: \"PHYSX_M30_GPU_CHEMISTRY_FAIL\"",
    "runHeadlessGate",
    "Gate pass/fail is decided ONLY by the PHYSX_M30_GPU_CHEMISTRY terminal marker",
  ]) &&
  hasNone("scripts/verify_chemistry_backend.mjs", [
    "native detailed chemistry: NOT AVAILABLE (dependency blocker)",
    "native GPU chemistry: NOT AVAILABLE (no integrated build)",
    "browser WASM chemistry: NOT AVAILABLE",
    "browser WebGPU chemistry: NOT AVAILABLE",
  ]));

// ================= FINAL VERDICT ============================================
console.log("\n=== SUMMARY ===");
const passCount = results.filter((r) => r.ok === true).length;
const failCount = results.filter((r) => r.ok === false).length;
const infoCount = results.filter((r) => r.ok === null).length;
console.log(`checks: ${passCount} PASS, ${failCount} FAIL, ${infoCount} INFO`);
if (failCount === 0) {
  console.log("PHYSX_INDEPENDENT_AUDIT_PASS");
  process.exitCode = 0;
} else {
  console.log("PHYSX_INDEPENDENT_AUDIT_FAIL");
  process.exitCode = 1;
}
// A PASS here means the offline, read-only audit held. It is NOT a browser
// WebGPU gate PASS. All real gate results remain documented-orchestrator evidence.
