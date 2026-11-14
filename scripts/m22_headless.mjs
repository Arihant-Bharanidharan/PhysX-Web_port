// Headless-Chrome driver for the M22 WebGPU FEM / Deformable Bodies gate.
//
// Owns the whole lifetime of the static server + headless Chrome:
//   1. starts scripts/m19_local_server.js rooted at the repository
//   2. starts headless Chrome with WebGPU enabled (no CPU fallback)
//   3. drives it over the DevTools protocol using Node 22's global WebSocket
//   4. polls <pre id="output"> until the page publishes a terminal marker
//
// Exit codes: 0 = M22_WEBGPU_FEM_DEFORMABLES_PASS observed, 1 = FAIL or timeout.
// Usage: node scripts/m22_headless.mjs [exampleDir] [timeoutSeconds]

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exampleDir = path.resolve(process.argv[2] || path.join(repoRoot, "examples", "webgpu-m22-deformables"));
const timeoutMs = Math.max(1, Number(process.argv[3] || 300)) * 1000;

// Serve the repository root and address the example by its repo-relative path.
const serveRoot  = repoRoot;
const pageRelPath = `${path.relative(serveRoot, exampleDir).split(path.sep).join("/")}/index.html?m22_headless=1`;

const PASS_MARKER = "M22_WEBGPU_FEM_DEFORMABLES_PASS";
const FAIL_MARKER = "M22_WEBGPU_FEM_DEFORMABLES_FAIL";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

const children = [];
function spawnManaged(command, args, options) {
  const child = spawn(command, args, options);
  children.push(child);
  return child;
}

async function cleanup() {
  for (const child of children) {
    if (!child.killed) {
      try { child.kill(); } catch { /* already gone */ }
    }
  }
}

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function startServer() {
  const child = spawnManaged(process.execPath,
    [path.join(repoRoot, "scripts", "m19_local_server.js"), serveRoot, "8089"],
    { stdio: ["ignore", "pipe", "pipe"] });

  const url = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`M22 server did not report a URL in 20s; saw: ${buffer}`)), 20000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    child.stderr.on("data", (chunk) => { buffer += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`M22 server exited with ${code}; saw: ${buffer}`)); });
  }).catch((error) => { throw error; });

  return { child, url };
}

async function startChrome(chromePath, pageUrl) {
  const profileDir = path.join(repoRoot, "build", "m22-chrome-profile");
  fs.mkdirSync(profileDir, { recursive: true });
  const devtoolsPortFile = path.join(profileDir, "DevToolsActivePort");
  try { fs.rmSync(devtoolsPortFile, { force: true }); } catch { /* not present */ }

  const child = spawnManaged(chromePath, [
    "--headless=new",
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--no-sandbox",
    // Real GPU only. Never enable a software/CPU backend here.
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
    if (fs.existsSync(devtoolsPortFile)) {
      const text = fs.readFileSync(devtoolsPortFile, "utf8");
      const port = Number.parseInt(text.split(/\r?\n/)[0], 10);
      if (Number.isInteger(port) && port > 0) return { child, port, profileDir };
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
    } catch (error) {
      lastError = error;
    }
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

  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    socket.send(JSON.stringify(payload));
  });

  return { socket, send, addListener: (listener) => listeners.add(listener) };
}

async function evaluate(socket, send, sessionId, expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(`CDP evaluate threw: ${result.exceptionDetails?.exception?.description ?? "unknown"}`);
  }
  return result.result?.value;
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) {
    process.stdout.write(`[m22-headless] FATAL: No Chrome/Edge found. Checked:\n${CHROME_CANDIDATES.map((p) => `  ${p}`).join("\n")}\n`);
    process.exitCode = 1;
    process.exit(1);
  }

  let server;
  try {
    server = await startServer();
  } catch (error) {
    process.stdout.write(`[m22-headless] FATAL: Server failed: ${error.message}\n`);
    process.exitCode = 1;
    process.exit(1);
  }

  process.stdout.write(`[m22-headless] server: ${server.url}\n[m22-headless] chrome:  ${chromePath}\n`);

  const pageUrl = `${server.url}/${pageRelPath}`;
  let chrome;
  try {
    chrome = await startChrome(chromePath, pageUrl);
  } catch (error) {
    process.stdout.write(`[m22-headless] FATAL: Chrome failed: ${error.message}\n`);
    await cleanup();
    process.exitCode = 1;
    process.exit(1);
  }

  process.stdout.write(`[m22-headless] cdp port: ${chrome.port}\n[m22-headless] page:    ${pageUrl}\n`);

  let target;
  try {
    target = await findPageTarget(chrome.port);
  } catch (error) {
    process.stdout.write(`[m22-headless] FATAL: No page target: ${error.message}\n`);
    await cleanup();
    process.exitCode = 1;
    process.exit(1);
  }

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
      if (response && response.status >= 400) {
        consoleErrors.push(`[network] ${response.status} ${response.url}`);
      }
    }
  });

  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await cdp.send("Log.enable");
  await cdp.send("Network.enable");

  await cdp.send("Page.navigate", { url: pageUrl });

  const diagnostics = 'JSON.stringify({gpu: typeof navigator !== "undefined" && !!navigator.gpu, url: location.href, ready: document.readyState, out: (document.getElementById("output")?.textContent ?? "").slice(0, 120)})';

  const started = Date.now();
  let lastText = "";
  let lastHeartbeat = 0;
  while (Date.now() - started < timeoutMs) {
    const text = await evaluate(cdp.socket, cdp.send, undefined,
      'document.getElementById("output") ? document.getElementById("output").textContent : null');
    if (typeof text === "string" && text !== lastText) {
      lastText = text;
      process.stdout.write(`[m22-headless] output @ ${((Date.now() - started) / 1000).toFixed(1)}s: ${text.slice(0, 200).replace(/\n/g, " | ")}\n`);
    }

    if (lastText.startsWith(PASS_MARKER) || lastText.startsWith(FAIL_MARKER)) break;

    const now = Date.now();
    if (now - lastHeartbeat > 20000) {
      lastHeartbeat = now;
      try {
        process.stdout.write(`[m22-headless] diag @ ${((now - started) / 1000).toFixed(1)}s: ${await evaluate(cdp.socket, cdp.send, undefined, diagnostics)}\n`);
      } catch { /* page may be mid-navigation */ }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  process.stdout.write("\n===== M22 BROWSER REPORT =====\n");
  process.stdout.write(`${lastText}\n`);
  process.stdout.write("===== END M22 BROWSER REPORT =====\n");

  if (consoleErrors.length) {
    process.stdout.write("\n[m22-headless] page console errors:\n");
    for (const line of consoleErrors.slice(-40)) process.stdout.write(`  ${line}\n`);
  }

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const passed = lastText.startsWith(PASS_MARKER);
  const timedOut = !lastText.startsWith(PASS_MARKER) && !lastText.startsWith(FAIL_MARKER);
  if (timedOut) {
    process.stdout.write(`\n[m22-headless] TIMEOUT after ${elapsed}s (no terminal marker; last output above).\n`);
  } else {
    process.stdout.write(`\n[m22-headless] ${passed ? "PASS" : "FAIL"} in ${elapsed}s\n`);
  }
  process.exitCode = passed ? 0 : 1;

  await cleanup();
  process.exit(process.exitCode);
}

main().catch(async (error) => {
  process.stderr.write(`[m22-headless] ERROR: ${error?.stack ?? error}\n`);
  await cleanup();
  process.exit(1);
});
