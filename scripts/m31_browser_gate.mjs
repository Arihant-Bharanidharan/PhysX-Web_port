// Reusable real-browser gate for M31.1 / M31.2 functional drivers.
//
// Starts an isolated static server + an ephemeral headless Chrome with real
// WebGPU flags, attaches over CDP, and waits for a terminal marker written by
// the fixture page into <pre id="output">. Tracks and kills ONLY processes it
// spawned; uses an isolated profile directory. No software WebGPU fallback.
//
// Usage from a driver:
//   const result = await runBrowserGate({ tag: "m31-1", exampleRelPath:
//     "examples/m31-1-rendering-lab", passMarker: "PHYSX_M31_1_RENDERING_INTEGRATION_PASS",
//     failMarker: "PHYSX_M31_1_RENDERING_INTEGRATION_FAIL" });
//   process.exitCode = result.passed ? 0 : 1;

import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GateSession, findChrome } from "./lib_gate_runner.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function startServer(session) {
  const port = await session.port();
  const child = session.spawn(process.execPath,
    [path.join(repoRoot, "scripts", "m19_local_server.js"), repoRoot, String(port)],
    { stdio: ["ignore", "pipe", "pipe"] });
  const url = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(
      () => reject(new Error(`server did not report a URL in 20s; saw: ${buffer}`)), 20000);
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
  return { child, url };
}

async function startChrome(session, chromePath, pageUrl) {
  const profileDir = session.profile();
  const portFile = path.join(profileDir, "DevToolsActivePort");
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
  child.once("exit", (code) => {
    if (code !== null) stderr += `\n[chrome exited early with code ${code}]`;
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (fs.existsSync(portFile)) {
      // Chrome writes DevToolsActivePort incrementally. On Windows the file can
      // be locked (EBUSY) or momentarily empty while it is being written, so
      // tolerate both and let the polling loop retry.
      try {
        const port = Number.parseInt(fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0], 10);
        if (Number.isInteger(port) && port > 0) return { child, port };
      } catch (error) {
        if (error?.code !== "EBUSY" && error?.code !== "ENOENT") throw error;
      }
    }
    await new Promise((r) => setTimeout(r, 250));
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
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No CDP page target on port ${port}: ${lastError?.message ?? "none"}`);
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
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    socket.send(JSON.stringify(payload));
  });
  return { socket, send, addListener: (listener) => listeners.add(listener) };
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`CDP evaluate threw: ${result.exceptionDetails?.exception?.description ?? "unknown"}`);
  }
  return result.result?.value;
}

export async function runBrowserGate({
  tag = "m31-gate",
  exampleRelPath,
  passMarker,
  failMarker,
  timeoutMs = 300000,
  query = "m31_headless=1",
  blockExternal = true,
  traceFile,
  traceCategories = "devtools.timeline,blink.user_timing,v8,disabled-by-default-v8.gc,renderer.scheduler,cc,gpu,disabled-by-default-memory-infra,loading",
} = {}) {
  if (!exampleRelPath || !passMarker || !failMarker) {
    throw new Error("runBrowserGate requires exampleRelPath, passMarker and failMarker");
  }
  const session = new GateSession(tag);
  try {
    const chromePath = findChrome();
    if (!chromePath) throw new Error("No Chrome/Edge executable found");
    const server = await startServer(session);
    const pageRel = `${exampleRelPath.split(path.sep).join("/")}/index.html?${query}`;
    const pageUrl = `${server.url}/${pageRel}`;
    process.stdout.write(`[${tag}] server: ${server.url}\n[${tag}] chrome: ${chromePath}\n[${tag}] page: ${pageUrl}\n`);
    // Attach before the first navigation. Opening the target here and then
    // navigating again could warm HTTP/module/GPU caches before measurement.
    const chrome = await startChrome(session, chromePath, 'about:blank');
    const target = await findPageTarget(chrome.port);
    const cdp = connectCdp(target.webSocketDebuggerUrl);
    await once(cdp.socket, "open");
    const consoleLines = [];
    const traceEvents = [];
    let finishTrace;
    const traceComplete = new Promise((resolve) => { finishTrace = resolve; });
    cdp.addListener((message) => {
      if (message.method === "Tracing.dataCollected") traceEvents.push(...(message.params?.value ?? []));
      if (message.method === "Tracing.tracingComplete") finishTrace?.();
      if (message.method === "Runtime.consoleAPICalled") {
        const line = (message.params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ");
        consoleLines.push(`[${message.params.type}] ${line}`);
      }
      if (message.method === "Runtime.exceptionThrown") {
        const d = message.params?.exceptionDetails;
        consoleLines.push(`exception: ${d?.exception?.description ?? d?.text ?? "unknown"}`);
      }
      if (message.method === "Log.entryAdded") {
        consoleLines.push(`[log.${message.params?.entry?.level}] ${message.params?.entry?.text}`);
      }
      if (message.method === "Network.loadingFailed") {
        consoleLines.push(`[network] ${message.params?.errorText} ${message.params?.type ?? ""}`);
      }
      if (message.method === "Network.responseReceived") {
        const response = message.params?.response;
        if (response && response.status >= 400) consoleLines.push(`[network] ${response.status} ${response.url}`);
        // Diagnose module-script MIME failures with the exact URL. This is
        // diagnostic logging only; it never alters the gate verdict.
        if (response && /octet-stream/i.test(response.mimeType ?? "") &&
            /\.(js|mjs)(\?|$)/i.test(response.url ?? "")) {
          consoleLines.push(`[network] OCTET-STREAM MODULE ${response.url}`);
        }
      }
    });
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Log.enable");
    await cdp.send("Network.enable");
    if (traceFile) await cdp.send("Tracing.start", { categories: traceCategories, transferMode: "ReportEvents" });
    // Prove the package needs no mandatory CDN: fail every page request that
    // is not same-origin (plus inline data:/blob: URLs). If any decoder or
    // module resolves only through the network, the page cannot pass.
    if (blockExternal) {
      await cdp.send("Fetch.enable", {
        patterns: [{ urlPattern: "*", requestStage: "Request" }],
      });
      cdp.addListener((message) => {
        if (message.method !== "Fetch.requestPaused") return;
        const url = message.params?.request?.url ?? "";
        const requestId = message.params?.requestId;
        const local = url.startsWith(server.url) || url.startsWith("data:") ||
          url.startsWith("blob:") || url.startsWith("about:");
        const method = local ? "Fetch.continueRequest" : "Fetch.failRequest";
        cdp.send(method, local ? { requestId } : { requestId, errorReason: "Failed" })
          .catch(() => {});
        if (!local) consoleLines.push(`[external-blocked] ${url}`);
      });
    }
    await cdp.send("Page.navigate", { url: pageUrl });

    const started = Date.now();
    let text = "";
    const diagnostics = `JSON.stringify({gpu:typeof navigator!=="undefined"&&!!navigator.gpu,url:location.href,ready:document.readyState,out:(document.getElementById("output")?.textContent??"").slice(0,400),fatal:(document.getElementById("fatal")?.textContent??"").slice(0,400)})`;
    let lastHeartbeat = 0;
    while (Date.now() - started < timeoutMs) {
      text = (await evaluate(cdp.send,
        'document.getElementById("output")?.textContent ?? ""')) ?? "";
      if (text.startsWith(passMarker) || text.startsWith(failMarker)) break;
      const now = Date.now();
      if (now - lastHeartbeat > 20000) {
        lastHeartbeat = now;
        try {
          process.stdout.write(`[${tag}] diag @ ${((now - started) / 1000).toFixed(1)}s: ${await evaluate(cdp.send, diagnostics)}\n`);
        } catch { /* mid-navigation */ }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (traceFile) {
      await cdp.send("Tracing.end");
      await Promise.race([traceComplete, new Promise((resolve) => setTimeout(resolve, 15000))]);
      fs.mkdirSync(path.dirname(path.resolve(traceFile)), { recursive: true });
      fs.writeFileSync(traceFile, JSON.stringify({ traceEvents }));
      process.stdout.write(`[${tag}] wrote ${traceEvents.length} Chrome trace events to ${traceFile}\n`);
    }
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);
    const passed = text.startsWith(passMarker);
    const timedOut = !passed && !text.startsWith(failMarker);
    process.stdout.write(`\n===== ${tag} BROWSER REPORT =====\n${text}\n===== END ${tag} BROWSER REPORT =====\n`);
    if (consoleLines.length) {
      process.stdout.write(`\n[${tag}] page log (last 60):\n`);
      for (const line of consoleLines.slice(-60)) process.stdout.write(`  ${line}\n`);
    }
    process.stdout.write(`\n[${tag}] ${passed ? "PASS" : timedOut ? "TIMEOUT" : "FAIL"} in ${elapsed}s\n`);
    return { passed, timedOut, text, consoleLines, elapsed, pageUrl, traceFile, traceEventCount: traceEvents.length };
  } finally {
    session.cleanup();
  }
}
