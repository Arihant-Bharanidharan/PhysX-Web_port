// Independent distributed-world verification gate. Real WebGPU, real assertions.
// Usage: node scripts/verify_distributed_world.mjs
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PASS = "M29_DISTRIBUTED_WORLD_PASS";
const FAIL = "M29_DISTRIBUTED_WORLD_FAIL";
const CHROME = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].find((p) => fs.existsSync(p));
const children = [];
let count = 0, passed = 0;
const failures = [], notes = [];
function assert(c, m) { if (!c) throw new Error(m); }
async function test(name, fn) { count++; try { await fn(); passed++; console.log(`ok ${count} - ${name}`); } catch (e) { failures.push(`${name}: ${e.message}`); console.log(`NOT ok ${count} - ${name}: ${e.message}`); } }

async function main() {
  if (!CHROME) throw new Error("no Chrome/Edge found");
  const server = spawn(process.execPath, [path.join(root, "scripts", "m19_local_server.js"), root, "8110"], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(server);
  const serverUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const t = setTimeout(() => reject(new Error("server timeout " + buf)), 20000);
    server.stdout.on("data", (c) => { buf += c; const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(t); resolve(m[0]); } });
    server.once("exit", (code) => { clearTimeout(t); reject(new Error("server exit " + code)); });
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "m29dist-"));
  children.push({ kill: () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} } });
  const page = `${serverUrl}/examples/webgpu-m29-streaming-world/index.html?m29_dist_verify=1`;
  const chrome = spawn(CHROME, ["--headless=new", `--user-data-dir=${profile}`, "--remote-debugging-port=0",
    "--no-first-run", "--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan,UseSkiaRenderer",
    "--use-webgpu-adapter=high-performance", page], { stdio: ["ignore", "ignore", "pipe"] });
  children.push(chrome);
  const portFile = path.join(profile, "DevToolsActivePort");
  let port = 0;
  for (let i = 0; i < 120; i++) { if (fs.existsSync(portFile)) { port = parseInt(fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0], 10); if (port) break; } await new Promise((r) => setTimeout(r, 250)); }
  assert(port > 0, "chrome DevTools port not available");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const wsUrl = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
  assert(wsUrl, "no CDP page target");
  const ws = new WebSocket(wsUrl);
  await once(ws, "open");
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
  await send("Page.navigate", { url: page });
  await new Promise((r) => setTimeout(r, 2500));
  const adapter = await evaluate(`(() => { const c=document.createElement('canvas'); return navigator.gpu ? 'webgpu' : 'none'; })()`);
  notes.push(`adapter=${adapter}`);

  const result = await evaluate(`(async () => { try {
    const mod = await import('/platform/web/m29_fem_partition.js');
    const out = [];
    const logical = {
      id: 'span-tet', wid: 9001,
      vertices: [0,1,2,3,4,5,6].map(i => ({ id:i, pos:[i*0.3,1,0], vel:[0,0,0], invMass:1, flags:2 })),
      elements: [
        { id:0, indices:[0,1,2,3], invDm:[1,0,0,0,1,0,0,0,1], restVolume:1/6 },
        { id:1, indices:[1,4,5,6], invDm:[1,0,0,0,1,0,0,0,1], restVolume:1/6 },
      ],
      surfaceTris: [{ id:0, indices:[0,1,2] }],
      assignments: { 0: '-1,0,0', 1: '0,0,0' },
      vertexOwners: { 1:'0,0,0' },
      gravity:[0,0,0], damping:1,
    };
    const m = mod.m29CreateFemPartitionManager(logical, { allowArbitraryRegionKeys: true });
    out.push(['integrity', JSON.stringify(m.verifyIntegrity())]);
    out.push(['partitions', JSON.stringify(m.getPartitions())]);
    out.push(['assembly', JSON.stringify(m.getAssemblyPlan().map(c=>c.dofId))]);
    out.push(['dupes', JSON.stringify(m.verifyNoDuplicates())]);
    out.push(['dupeKeys', JSON.stringify(m.getContributionKeys())]);
    const snap = m.snapshot(); const m2 = mod.m29CreateFemPartitionManager(logical, { allowArbitraryRegionKeys:true });
    m2.restore(snap);
    out.push(['restore', JSON.stringify(m2.verifyIntegrity())]);
    const hurt = m2.verifyAssemblyOrder(m2.getAssemblyPlan().map(c=>c.dofId).reverse());
    out.push(['tamper', JSON.stringify({ok:hurt.ok, mismatches:hurt.mismatchCount})]);
    return out;
  } catch (e) { return { error: String(e && e.message || e), stack: String(e && e.stack || '') }; } })()`);
  if (!Array.isArray(result)) { failures.push(`page returned non-array: ${JSON.stringify(result)} msg=${result?.message ?? ""}`); }
  for (const [k, v] of Array.isArray(result) ? result : []) {
    await test(`FEM ${k}`, async () => {
      assert(v && v.length > 0, `empty ${k}`);
      if (k === "tamper") { const o = JSON.parse(v); assert(o.ok === false && o.mismatches > 0, "tampered assembly order accepted"); }
      if (k === "integrity") { const o = JSON.parse(v); assert(o.ok === true, `integrity failed: ${o.problems}`); }
      if (k === "restore") { const o = JSON.parse(v); assert(o.ok === true, `restore integrity failed: ${o.problems}`); }
      notes.push(`${k}=${v.slice(0, 180)}`);
    });
  }
  process.stdout.write([failures.length ? FAIL : PASS, `Scenarios: ${count} / Passed: ${passed} / Failed: ${failures.length}`,
    ...notes, ...failures.map((f) => `FAILURE: ${f}`)].join("\n") + "\n");
  process.exitCode = failures.length ? 1 : 0;
}

main().catch((e) => { process.stdout.write(`${FAIL}\nFatal: ${e.stack ?? e}\n`); process.exitCode = 1; })
  .finally(() => { for (const c of children) { try { c.kill(); } catch {} } });
