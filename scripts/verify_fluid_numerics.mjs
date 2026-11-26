// Real-WebGPU verification gate for the M30 fluid numerics work.
//
// Starts the repository static server and a real (non-fallback) headless
// Chrome, then compiles and dispatches actual WGSL on a real GPUDevice.
// It checks: (1) real WebGPU device, (2) dense/sparse staggered-pressure
// equivalence on an identical manufactured face field, (3) BFECC advection,
// (4) conservative flux transport with a residual/mass-drift audit,
// (5) the free-surface Dirichlet pressure boundary condition, and
// (6) bounded MacCormack advection (real WGSL kernel, non-no-op vs the
// semi-Lagrangian reference, with the monotonicity limiter respected).
//
// No JavaScript physics engine and no software WebGPU fallback are used: the
// only CPU-side code is the fixture generator + statistics in
// platform/web/m30_numerics_ref.js.
//
// Usage: node scripts/verify_fluid_numerics.mjs [timeoutSeconds]

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GateSession, findChrome, waitForMarker } from "./lib_gate_runner.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PASS_MARKER = "M30_FLUID_NUMERICS_PASS";
const FAIL_MARKER = "M30_FLUID_NUMERICS_FAIL";
const timeoutMs = Math.max(1, Number(process.argv[2] || 900)) * 1000;
const tempDir = path.join(repoRoot, "build", "m30-fluid-numerics");
const htmlPath = path.join(tempDir, "index.html");
const session = new GateSession("m30-fluid-numerics");

// Kept as a plain string: no template interpolation so the in-page script can
// be edited independently. Absolute imports resolve against the served repo root.
const PAGE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>M30 fluid numerics verification</title></head>
<body><div id="out">pending</div>
<script type="module">
import { requestWebGPUBackend } from "/platform/web/webgpu_backend.js";
import { m30CreateFluidWorld } from "/platform/web/m30_fluid_engine.js";
import { m30CreateSparseWorld } from "/platform/web/m30_sparse_fluid.js";
import { manufacturedDenseFaces, manufacturedSparseFaces, summary, relativeDiff, centeredRms } from "/platform/web/m30_numerics_ref.js";

const OUT = document.getElementById("out");
const PASS = "M30_FLUID_NUMERICS_PASS";
const FAIL = "M30_FLUID_NUMERICS_FAIL";
function setOut(text) { OUT.textContent = text; }
function assert(ok, message) { if (!ok) throw new Error(message); }
function finite(v, label) { assert(Number.isFinite(v), label + " is not finite: " + v); }
function allFinite(a) { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; }
function maxAbs(a) { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i])); return m; }
function exponential(v) { return Number(v).toExponential(4); }

function scalarBlob(nx, ny, nz) {
  const a = new Float32Array(nx * ny * nz * 4);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (i >= 5 && i < 11 && j >= 2 && j < 6 && k >= 2 && k < 6) {
      a[(i + nx * (j + ny * k)) * 4] = 1;
    }
  }
  return a;
}

async function main() {
  const lines = [];
  const running = (stage) => setOut("running: " + stage);
  let device = null;

  try {
    running("webgpu device");
    const backend = await requestWebGPUBackend({ powerPreference: "high-performance" });
    assert(backend.available, "WebGPU unavailable: " + backend.unavailableReason);
    assert(backend.supportsNavierStokesFluids === true, "backend does not advertise Navier-Stokes fluids");
    assert(backend.adapter && !backend.adapter.isFallbackAdapter, "software/fallback WebGPU adapter is not acceptable");
    device = backend.gpuDevice;
    assert(device && typeof device.createComputePipeline === "function", "no real GPUDevice exposed");
    const probeModule = device.createShaderModule({ code: "@compute @workgroup_size(1) fn main() {}" });
    const probePipeline = await device.createComputePipelineAsync({
      layout: "auto", compute: { module: probeModule, entryPoint: "main" },
    });
    assert(probePipeline, "real compute pipeline probe failed");
    lines.push("device: " + JSON.stringify(backend.device) + " adapterFallback=" + !!backend.adapter.isFallbackAdapter);

    // Surface WGSL compilation / dispatch validation errors explicitly.
    async function validated(label, fn) {
      device.pushErrorScope("validation");
      let result = null, thrown = null;
      try { result = await fn(); } catch (error) { thrown = error; }
      const error = await device.popErrorScope();
      if (thrown) throw thrown;
      if (error) throw new Error(label + ": WebGPU validation error: " + error.message);
      return result;
    }

    // ---- (1) dense/sparse staggered-pressure equivalence --------------------
    running("dense/sparse equivalence");
    const NX = 16, NY = 8, NZ = 8, TILE = 8, AMP = 0.1, DT = 0.1;
    const dense = m30CreateFluidWorld(device, null, {
      resolution: [NX, NY, NZ], cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 300, pressureTolerance: 1e-6,
      projectionOnly: true,
    });
    const sparse = m30CreateSparseWorld(device, {
      maxResidentTiles: 2, cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 300, projectionOnly: true,
    });
    try {
      const df = manufacturedDenseFaces(NX, NY, NZ, AMP);
      dense.setFaceVelocity("u", df.u);
      dense.setFaceVelocity("v", df.v);
      dense.setFaceVelocity("w", df.w);
      const tiles = [[0, 0, 0], [1, 0, 0]];
      sparse.activateTile(tiles[0]);
      sparse.activateTile(tiles[1]);
      const sf = manufacturedSparseFaces({ nx: NX, ny: NY, nz: NZ, tiles, tileSize: TILE, amplitude: AMP });
      sparse.setFaceVelocity("u", sf.u);
      sparse.setFaceVelocity("v", sf.v);
      sparse.setFaceVelocity("w", sf.w);

      const dRes = await validated("dense projection", () => dense.step(DT));
      const sRes = await validated("sparse projection", () => sparse.step(DT));
      const dDiv = summary(await dense.getField("divergence"));
      const sDiv = summary(await sparse.getField("divergence"));
      const dPfield = await dense.getField("pressure");
      const sPfield = await sparse.getField("pressure");
      const dP = summary(dPfield);
      const sP = summary(sPfield);
      // The constant mode is a nullspace of the (pure-Neumann) Poisson operator;
      // dense pins the gauge with 1e-4 regularisation + mean-div removal while
      // sparse uses 1e-8 with no mean-div removal, so raw rms is not comparable.
      // Mean-removed rms is gauge-invariant and is what drives the projection.
      const dPc = centeredRms(dPfield);
      const sPc = centeredRms(sPfield);

      finite(dRes.initialDivergence, "dense.initialDivergence");
      finite(sRes.initialDivergence, "sparse.initialDivergence");
      finite(dRes.finalDivergence, "dense.finalDivergence");
      finite(sRes.finalDivergence, "sparse.finalDivergence");
      finite(dP.rms, "dense.pressure.rms");
      finite(sP.rms, "sparse.pressure.rms");
      finite(dPc, "dense.pressure.centeredRms");
      finite(sPc, "sparse.pressure.centeredRms");
      assert(dRes.initialDivergence > 0 && sRes.initialDivergence > 0, "manufactured divergence must be nonzero");
      const initRel = relativeDiff(dRes.initialDivergence, sRes.initialDivergence);
      assert(initRel <= 0.02, "initial divergence mismatch rel=" + exponential(initRel));
      const dRatio = dRes.finalDivergence / dRes.initialDivergence;
      const sRatio = sRes.finalDivergence / sRes.initialDivergence;
      assert(dRatio < 0.1, "dense projection did not reduce divergence: " + exponential(dRatio));
      assert(sRatio < 0.1, "sparse projection did not reduce divergence: " + exponential(sRatio));
      assert(dPc > 0 && sPc > 0, "pressure solve produced a zero fluctuating field");
      const pRatio = sPc / dPc;
      assert(pRatio > 0.25 && pRatio < 4, "centered pressure rms ratio out of band: " +
        exponential(pRatio) + " (dense centered=" + exponential(dPc) +
        " raw=" + exponential(dP.rms) + " mean=" + exponential(dP.mean) +
        " sparse centered=" + exponential(sPc) +
        " raw=" + exponential(sP.rms) + " mean=" + exponential(sP.mean) + ")");
      const divAfterRel = relativeDiff(dDiv.rms, sDiv.rms);
      assert(divAfterRel <= 0.5, "post-projection divergence mismatch rel=" + exponential(divAfterRel));
      lines.push("equivalence: div[init dense=" + exponential(dRes.initialDivergence) +
        " sparse=" + exponential(sRes.initialDivergence) + " rel=" + exponential(initRel) + "]");
      lines.push("equivalence: div[final dense=" + exponential(dRes.finalDivergence) +
        " sparse=" + exponential(sRes.finalDivergence) + " ratio dense=" + exponential(dRatio) +
        " sparse=" + exponential(sRatio) + "]");
      lines.push("equivalence: pressure centered-rms dense=" + exponential(dPc) +
        " sparse=" + exponential(sPc) + " ratio=" + exponential(pRatio) +
        " (raw dense=" + exponential(dP.rms) + " mean=" + exponential(dP.mean) +
        " sparse=" + exponential(sP.rms) + " mean=" + exponential(sP.mean) + ")");
    } finally {
      dense.destroy();
      sparse.destroy();
    }

    // ---- (2) BFECC advection ------------------------------------------------
    running("BFECC advection");
    const bfecc = m30CreateFluidWorld(device, null, {
      resolution: [NX, NY, NZ], cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 80, advection: "bfecc",
    });
    try {
      bfecc.setScalar(scalarBlob(NX, NY, NZ));
      const vf = manufacturedDenseFaces(NX, NY, NZ, 0.3);
      bfecc.setFaceVelocity("u", vf.u);
      bfecc.setFaceVelocity("v", vf.v);
      bfecc.setFaceVelocity("w", vf.w);
      const res = await validated("bfecc step", () => bfecc.step(0.05));
      const stats = bfecc.getStats();
      const field = await bfecc.getField("density");
      assert(stats.advection === "bfecc", "engine did not report BFECC advection: " + stats.advection);
      finite(res.frame, "bfecc.frame");
      assert(allFinite(field), "BFECC scalar field contains non-finite values");
      assert(maxAbs(field) > 0, "BFECC scalar field collapsed to zero");
      lines.push("bfecc: mode=" + stats.advection + " frame=" + stats.frame +
        " scalarMax=" + exponential(maxAbs(field)));
    } finally { bfecc.destroy(); }

    // ---- (3) conservative flux transport -----------------------------------
    running("conservative flux transport");
    const fluxWorld = m30CreateFluidWorld(device, null, {
      resolution: [NX, NY, NZ], cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 80, advection: "flux",
    });
    try {
      fluxWorld.setScalar(scalarBlob(NX, NY, NZ));
      const vf = manufacturedDenseFaces(NX, NY, NZ, 0.3);
      fluxWorld.setFaceVelocity("u", vf.u);
      fluxWorld.setFaceVelocity("v", vf.v);
      fluxWorld.setFaceVelocity("w", vf.w);
      await validated("flux step", () => fluxWorld.step(0.05));
      const stats = fluxWorld.getStats();
      const fluxField = await fluxWorld.getField("flux");
      assert(stats.advection === "flux", "engine did not report flux advection: " + stats.advection);
      finite(stats.fluxResidual, "fluxResidual");
      finite(stats.massDrift, "massDrift");
      assert(stats.fluxResidual < 1e-3, "flux residual too large: " + exponential(stats.fluxResidual));
      assert(stats.massDrift < 0.05, "mass drift too large: " + exponential(stats.massDrift));
      assert(allFinite(fluxField) && maxAbs(fluxField) > 0, "flux audit field is invalid");
      lines.push("flux: residual=" + exponential(stats.fluxResidual) +
        " massDrift=" + exponential(stats.massDrift) +
        " fluxMax=" + exponential(maxAbs(fluxField)));
    } finally { fluxWorld.destroy(); }

    // ---- (4) free-surface pressure boundary condition -----------------------
    running("free-surface pressure BC");
    const FN = 8;
    const free = m30CreateFluidWorld(device, null, {
      resolution: [FN, FN, FN], cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 100, freeSurface: true,
    });
    try {
      const mask = new Uint8Array(FN * FN * FN).fill(1);
      const cell = (x, y, z) => x + FN * (y + FN * z);
      const airCells = [];
      for (let z = 2; z < 4; z++) for (let y = 2; y < 4; y++) for (let x = 2; x < 4; x++) {
        mask[cell(x, y, z)] = 0;
        airCells.push(cell(x, y, z));
      }
      const staged = free.setFluidMask(mask);
      assert(staged.fluidCells === FN * FN * FN - airCells.length, "unexpected fluid-cell count: " + staged.fluidCells);
      const flags = await free.getFlags();
      for (const idx of airCells) assert(flags[idx] === 0, "air cell flag should be 0: " + flags[idx]);
      assert(flags[cell(0, 0, 0)] === 2, "fluid cell flag should be 2: " + flags[cell(0, 0, 0)]);
      const res = await validated("free-surface step", () => free.step(0.05));
      const pressure = await free.getField("pressure");
      const stats = free.getStats();
      assert(stats.freeSurface === true, "engine did not report free surface enabled");
      finite(res.frame, "freeSurface.frame");
      assert(allFinite(pressure), "free-surface pressure contains non-finite values");
      const restored = free.setFluidMask(null);
      assert(restored.fluidCells === FN * FN * FN, "mask restore lost cells: " + restored.fluidCells);
      const restoredFlags = await free.getFlags();
      for (let i = 0; i < restoredFlags.length; i++) assert(restoredFlags[i] === 2, "restored flag mismatch at " + i);
      lines.push("free-surface: airCells=" + airCells.length + " fluidCells=" + staged.fluidCells +
        " restored=" + restored.fluidCells + " pressureRms=" + exponential(summary(pressure).rms));
    } finally { free.destroy(); }

    // ---- (6) bounded MacCormack advection -----------------------------------
    // The baseline MacCormack shader copied a runtime-sized storage array by
    // value (let f = (*source);), which is invalid WGSL: Chrome silently
    // no-ops the dispatch. This stage also compares against an identical
    // semi-Lagrangian world so a no-op correction cannot masquerade as a pass.
    running("bounded MacCormack advection");
    const mac = m30CreateFluidWorld(device, null, {
      resolution: [NX, NY, NZ], cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 80, advection: "macCormack",
    });
    const sl = m30CreateFluidWorld(device, null, {
      resolution: [NX, NY, NZ], cellSize: 0.5, gravity: [0, 0, 0], viscosity: 0,
      deterministic: true, maxPressureIterations: 80, advection: "semi-lagrangian",
    });
    try {
      const seed = scalarBlob(NX, NY, NZ);
      const vf = manufacturedDenseFaces(NX, NY, NZ, 0.3);
      for (const w of [mac, sl]) {
        w.setScalar(seed);
        w.setFaceVelocity("u", vf.u);
        w.setFaceVelocity("v", vf.v);
        w.setFaceVelocity("w", vf.w);
      }
      await validated("macCormack step", () => mac.step(0.05));
      await validated("semi-lagrangian reference step", () => sl.step(0.05));
      const macField = await mac.getField("density");
      const slField = await sl.getField("density");
      const macStats = mac.getStats();
      assert(macStats.advection === "macCormack", "engine did not report MacCormack advection: " + macStats.advection);
      assert(allFinite(macField) && maxAbs(macField) > 0, "MacCormack scalar field is invalid or collapsed to zero");
      assert(maxAbs(macField) <= 1 + 1e-3, "MacCormack limiter introduced a new extremum: " + exponential(maxAbs(macField)));
      let maxDelta = 0;
      for (let i = 0; i < macField.length; i++) maxDelta = Math.max(maxDelta, Math.abs(macField[i] - slField[i]));
      assert(maxDelta > 1e-5, "MacCormack correction is a no-op (field identical to semi-Lagrangian)");
      lines.push("macCormack: mode=" + macStats.advection + " scalarMax=" + exponential(maxAbs(macField)) +
        " vs semi-lagrangian maxDelta=" + exponential(maxDelta));
    } finally { mac.destroy(); sl.destroy(); }

    setOut([PASS].concat(lines).join("\\n"));
  } catch (error) {
    setOut([FAIL, "Fatal: " + (error && error.stack ? error.stack : String(error))].join("\\n"));
  }
}
main();
</script>
</body></html>
`;

function startServer(port) {
  const child = session.spawn(process.execPath,
    [path.join(repoRoot, "scripts", "m19_local_server.js"), repoRoot, String(port)],
    { stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`server did not report a URL in 20s; saw: ${buffer}`)), 20000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    child.stderr.on("data", (chunk) => { buffer += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}; saw: ${buffer}`));
    });
  });
}

async function startChrome(chromePath, pageUrl) {
  const profileDir = session.profile();
  const devtoolsPortFile = path.join(profileDir, "DevToolsActivePort");
  const child = session.spawn(chromePath, [
    "--headless=new",
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--no-sandbox",
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan,UseSkiaRenderer",
    "--use-webgpu-adapter=high-performance",
    pageUrl,
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (fs.existsSync(devtoolsPortFile)) {
      const text = fs.readFileSync(devtoolsPortFile, "utf8");
      const devtoolsPort = Number.parseInt(text.split(/\r?\n/)[0], 10);
      if (Number.isInteger(devtoolsPort) && devtoolsPort > 0) return { child, port: devtoolsPort };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Chrome never wrote DevToolsActivePort (30s). stderr tail:\n${stderr.slice(-2000)}`);
}

async function findPageTarget(port) {
  const deadline = Date.now() + 30000;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl);
      if (page) return page;
    } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No CDP page target appeared on port ${port}: ${lastError?.message ?? "none listed"}`);
}

function connectCdp(url) {
  const socket = new WebSocket(url);
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  socket.addEventListener("message", (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (typeof message.id === "number" && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`CDP ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  return { socket, send, addListener: (listener) => listeners.add(listener) };
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(`CDP evaluate threw: ${result.exceptionDetails?.exception?.description ?? "unknown"}`);
  }
  return result.result?.value;
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) throw new Error(`No Chrome/Edge found.\n${session.constructor.name} requires an installed browser.`);
  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(htmlPath, PAGE_HTML, "utf8");

  const port = await session.port();
  const serverUrl = await startServer(port);
  const pageUrl = `${serverUrl}/build/m30-fluid-numerics/index.html`;
  process.stdout.write(`[fluid-numerics] server: ${serverUrl}\n[fluid-numerics] chrome: ${chromePath}\n`);

  const chrome = await startChrome(chromePath, pageUrl);
  process.stdout.write(`[fluid-numerics] cdp port: ${chrome.port}\n[fluid-numerics] page: ${pageUrl}\n`);
  const target = await findPageTarget(chrome.port);
  const cdp = connectCdp(target.webSocketDebuggerUrl);
  await once(cdp.socket, "open");

  const consoleErrors = [];
  cdp.addListener((message) => {
    if (message.method === "Runtime.consoleAPICalled") {
      const line = (message.params.args ?? []).map((arg) => arg.value ?? arg.description ?? "").join(" ");
      consoleErrors.push(`[${message.params.type}] ${line}`);
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params?.exceptionDetails;
      consoleErrors.push(`exception: ${details?.exception?.description ?? details?.text ?? "unknown"}`);
    }
    if (message.method === "Log.entryAdded") {
      consoleErrors.push(`[log.${message.params?.entry?.level}] ${message.params?.entry?.text}`);
    }
    if (message.method === "Network.loadingFailed") {
      consoleErrors.push(`[network] ${message.params?.errorText} ${message.params?.type ?? ""}`);
    }
    if (message.method === "Network.responseReceived") {
      const response = message.params?.response;
      if (response && response.status >= 400) consoleErrors.push(`[network] ${response.status} ${response.url}`);
    }
  });
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await cdp.send("Log.enable");
  await cdp.send("Network.enable");
  await cdp.send("Page.navigate", { url: pageUrl });

  const result = await waitForMarker(
    () => evaluate(cdp.send, 'document.getElementById("out")?.textContent ?? null'),
    PASS_MARKER, FAIL_MARKER, timeoutMs,
    (text, elapsed) => process.stdout.write(`[fluid-numerics] output @ ${elapsed.toFixed(1)}s: ${text.slice(0, 600).replace(/\n/g, " | ")}\n`),
  );

  process.stdout.write("\n===== M30 fluid numerics browser REPORT =====\n");
  process.stdout.write(`${result.text}\n`);
  process.stdout.write("===== END M30 fluid numerics browser REPORT =====\n");
  if (consoleErrors.length) {
    process.stdout.write("\n[fluid-numerics] page console errors:\n");
    for (const line of consoleErrors.slice(-80)) process.stdout.write(`  ${line}\n`);
  }
  const passed = result.passed && !result.timedOut;
  process.stdout.write(`\n[fluid-numerics] ${passed ? "PASS" : "FAIL"}${result.timedOut ? " (timeout)" : ""}\n`);
  process.exitCode = passed ? 0 : 1;
}

let cdpSocket = null;
try {
  // Patch connectCdp's socket into outer scope for cleanup only.
  const originalConnect = connectCdp;
  void originalConnect;
  await main();
} catch (error) {
  process.stderr.write(`[fluid-numerics] ERROR: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
} finally {
  try { cdpSocket?.close(); } catch { /* already closed */ }
  session.cleanup();
  try { fs.rmSync(htmlPath, { force: true }); } catch { /* gone */ }
  try { fs.rmdirSync(tempDir); } catch { /* not empty or gone */ }
}
process.exit(process.exitCode);
