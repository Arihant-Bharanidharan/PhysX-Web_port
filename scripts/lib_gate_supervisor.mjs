// Unified gate execution supervisor (infrastructure only, no gate assertion
// is relaxed here).  This module owns the four things the old lib_gate_runner2
// got wrong:
//   1. distinct, OS-assigned ports and unique temporary browser profiles;
//   2. explicit ownership of the exact children we spawn (server + Chrome),
//      with taskkill /PID <pid> /T /F on win32 and detached process groups on
//      POSIX -- never kill by process name, never enumerate other browsers;
//   3. bounded wall-clock deadlines with forced owned-tree cleanup;
//   4. explicit CDP / HTTP shutdown and honest failure diagnostics.
//
// All process/path work uses node:fs, node:path, node:os and node:child_process.
// No shell builtins are used, so this works under PowerShell and WSL alike.

import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

export const IS_WIN = process.platform === "win32";
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_GRACE_MS = 30000;
export const SHORT_GRACE_MS = 1500;
// Bounds for every blocking infrastructure primitive.  A stalled renderer or a
// wedged taskkill must never hold the supervisor open past these limits; the
// wall-clock deadline in the runner remains the ultimate authority.
export const CDP_REQUEST_TIMEOUT_MS = 60000;
export const TASKKILL_TIMEOUT_MS = 15000;

export const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

export function findChrome() {
  return CHROME_CANDIDATES.find((candidate) => {
    try {
      const resolved = path.resolve(candidate);
      return fs.existsSync(resolved) && fs.statSync(resolved).isFile();
    } catch {
      return false;
    }
  }) ?? null;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

/** Ask the OS for a free port, then release it.  Distinct calls get distinct
 *  ports in practice; the supervisor records every allocation so parallel
 *  gates can be checked for non-overlap. */
export function allocatePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

/** Parse an env port override.  "0" is valid: the server then reports the
 *  actual bound port.  Any other value must be an integer in [1,65535]. */
export function parsePortOverride(raw, legacyDefault, gateName) {
  if (raw === undefined || raw === null || raw === "") return legacyDefault;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`[${gateName}] invalid PHYSX_GATE_PORT=${JSON.stringify(raw)} (expected 0 or 1..65535)`);
  }
  return value;
}

/** Create a unique directory under the OS temp dir that this execution owns. */
export function createProfileDir(tag) {
  const prefix = `physx-gate-${String(tag).replace(/[^A-Za-z0-9_-]/g, "")}-`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return path.resolve(dir);
}

/** True only for a directory that matches the mkdtemp prefix we created AND
 *  lives directly under the OS temp dir.  Used to guarantee we never remove a
 *  user profile or a repo build/m*-chrome-profile directory. */
export function isOwnedProfile(dir, tag) {
  try {
    const resolved = path.resolve(dir);
    const tmp = path.resolve(os.tmpdir());
    const prefix = `physx-gate-${String(tag).replace(/[^A-Za-z0-9_-]/g, "")}-`;
    return path.dirname(resolved) === tmp && path.basename(resolved).startsWith(prefix);
  } catch {
    return false;
  }
}

/** Remove a profile only when it is provably one of ours. */
export function removeOwnedProfile(dir, tag) {
  if (!dir) return { removed: false, reason: "no profile path" };
  if (!isOwnedProfile(dir, tag)) {
    return { removed: false, reason: "refused: not an execution-owned temp profile" };
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return { removed: !fs.existsSync(dir), reason: "removed" };
  } catch (error) {
    return { removed: false, reason: error?.message ?? String(error) };
  }
}

/** DevToolsActivePort is written by Chrome and may use CRLF on Windows. */
export function parseDevToolsPort(raw) {
  const firstLine = String(raw).split(/\r?\n/)[0].trim();
  const port = Number.parseInt(firstLine, 10);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

/** Extract the HTTP port from the local server's reported bound URL. */
export function parsePortFromUrl(url) {
  const match = String(url).match(/^http:\/\/127\.0\.0\.1:(\d+)/);
  return match ? Number(match[1]) : null;
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but is not signalable by us.
    return error?.code === "EPERM";
  }
}

/** Kill one owned PID and its descendants.
 *  win32: taskkill /PID <pid> /T /F spawned with windowsHide.
 *  POSIX: process.kill(-pid, sig) for a detached group we created, with a
 *         plain process.kill(pid, sig) fallback.
 *  A missing taskkill is reported, never fatal. */
export async function killOwnedPid(pid, opts = {}) {
  const { force = true, group = false } = opts;
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, detail: "invalid pid", pid };
  if (!isPidAlive(pid)) return { ok: true, detail: "already gone", pid };

  if (IS_WIN) {
    return await new Promise((resolve) => {
      let child;
      try {
        child = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
      } catch (error) {
        resolve({ ok: false, pid, method: "taskkill", detail: error?.message ?? String(error), taskkillUnavailable: true });
        return;
      }
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ pid, method: "taskkill", ...result });
      };
      // taskkill /T can hang while walking a wedged tree.  Bound it so cleanup
      // can never dominate the gate's own wall-clock deadline.
      const timer = setTimeout(() => {
        done({ ok: false, detail: `taskkill exceeded ${TASKKILL_TIMEOUT_MS}ms`, taskkillTimedOut: true });
        try { child.kill(); } catch { /* already gone */ }
      }, TASKKILL_TIMEOUT_MS);
      child.once("error", (error) => done({
        ok: false,
        detail: error?.code ?? error?.message ?? String(error),
        taskkillUnavailable: error?.code === "ENOENT",
      }));
      child.once("close", (code, signal) => done({ ok: code === 0, detail: `exit=${code} signal=${signal ?? "none"}` }));
    });
  }

  const sig = force ? "SIGKILL" : "SIGTERM";
  const targets = group ? [-pid, pid] : [pid];
  let lastError = null;
  for (const target of targets) {
    try {
      process.kill(target, sig);
      return { ok: true, pid, method: `process.kill(${target},${sig})`, detail: "signalled" };
    } catch (error) {
      if (error?.code === "ESRCH") return { ok: true, pid, method: "process.kill", detail: "already gone" };
      lastError = error;
    }
  }
  return { ok: false, pid, method: "process.kill", detail: lastError?.code ?? lastError?.message ?? String(lastError) };
}

/** Track the exact children this execution spawns, and persist their PIDs so a
 *  supervisor in another process can force-clean them if the gate hangs. */
export class OwnedProcessSet {
  constructor(tag, pidFile = null) {
    this.tag = tag;
    this.pidFile = pidFile ? path.resolve(pidFile) : null;
    this.entries = [];
  }

  spawn(command, args, options = {}) {
    const opts = { ...options };
    opts.windowsHide = true;
    if (IS_WIN) {
      delete opts.detached;
    } else if (opts.detached === undefined) {
      opts.detached = true; // a private process group we own and can signal
    }
    const child = spawn(command, args, opts);
    const entry = {
      pid: child.pid,
      role: options.role ?? "child",
      // On POSIX a detached child is its own group leader; group = -pid works.
      group: !IS_WIN && opts.detached === true,
      alive: Number.isInteger(child.pid),
      child,
    };
    this.entries.push(entry);
    child.once("exit", () => {
      entry.alive = false;
      this.writePidFile();
    });
    this.writePidFile();
    return child;
  }

  writePidFile() {
    if (!this.pidFile) return;
    try {
      const payload = {
        owner: this.tag,
        pids: this.entries
          .filter((entry) => entry.alive && Number.isInteger(entry.pid))
          .map((entry) => ({ pid: entry.pid, role: entry.role, group: entry.group })),
      };
      fs.mkdirSync(path.dirname(this.pidFile), { recursive: true });
      fs.writeFileSync(this.pidFile, JSON.stringify(payload), "utf8");
    } catch (error) {
      process.stderr.write(`[supervisor:${this.tag}] could not write pid file ${this.pidFile}: ${error?.message ?? error}\n`);
    }
  }

  /** SIGTERM (or taskkill) first, then SIGKILL survivors.  Only our own PIDs. */
  async destroy() {
    const live = this.entries.filter((entry) => entry.alive && Number.isInteger(entry.pid));
    const attempts = [];
    for (const entry of live) {
      attempts.push({ role: entry.role, pid: entry.pid, ...(await killOwnedPid(entry.pid, { force: false, group: entry.group })) });
    }
    if (live.length) await sleep(SHORT_GRACE_MS);
    for (const entry of live) {
      if (isPidAlive(entry.pid)) {
        attempts.push({ role: entry.role, pid: entry.pid, phase: "force", ...(await killOwnedPid(entry.pid, { force: true, group: entry.group })) });
      }
    }
    const remaining = live.filter((entry) => isPidAlive(entry.pid)).map((entry) => entry.pid);
    const succeeded = remaining.length === 0 && attempts.every((attempt) => attempt.ok);
    return { succeeded, attempts, remaining, killedPids: live.map((entry) => entry.pid) };
  }
}

/** Read PIDs recorded by a gate process that is being force-terminated. */
export function readPidFile(file) {
  if (!file || !fs.existsSync(file)) return { owner: null, pids: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const pids = Array.isArray(parsed?.pids) ? parsed.pids.filter((p) => Number.isInteger(p?.pid) && p.pid > 0) : [];
    return { owner: parsed?.owner ?? null, pids };
  } catch {
    return { owner: null, pids: [] };
  }
}

/** Force-clean a gate process plus every child it recorded. */
export async function forceCleanupGate({ childPid, pidFile, tag, profileDir, childHandle }) {
  const recorded = readPidFile(pidFile);
  const attempts = [];
  // On win32 taskkill /T already takes the descendants; on POSIX we signal the
  // child's own group and then each recorded detached group.
  attempts.push({ role: "gate", pid: childPid, ...(await killOwnedPid(childPid, { force: true, group: !IS_WIN })) });
  for (const entry of recorded.pids) {
    if (entry.pid === childPid) continue;
    attempts.push({ role: entry.role ?? "child", pid: entry.pid, ...(await killOwnedPid(entry.pid, { force: true, group: Boolean(entry.group) })) });
  }
  // A final pass catches anything that briefly resisted the first signal.
  await sleep(SHORT_GRACE_MS);
  const survivors = [childPid, ...recorded.pids.map((entry) => entry.pid)]
    .filter((pid, index, array) => array.indexOf(pid) === index && isPidAlive(pid));
  for (const pid of survivors) {
    attempts.push({ role: "survivor", pid, ...(await killOwnedPid(pid, { force: true, group: true })) });
  }
  const profileRemoval = removeOwnedProfile(profileDir, tag);
  const remaining = [childPid, ...recorded.pids.map((entry) => entry.pid)].filter((pid) => isPidAlive(pid));
  const killedPids = [childPid, ...recorded.pids.map((entry) => entry.pid)]
    .filter((pid, index, array) => Number.isInteger(pid) && pid > 0 && array.indexOf(pid) === index);
  return {
    succeeded: remaining.length === 0 && profileRemoval.removed,
    attempts,
    remaining,
    killedPids,
    recordedPids: recorded.pids.map((entry) => entry.pid),
    profileRemoval,
    taskkillUnavailable: attempts.some((attempt) => attempt.taskkillUnavailable === true),
  };
}

/** CDP client with explicit abort + close so no pending request is stranded. */
export function connectCdp(url) {
  const socket = new WebSocket(url);
  let nextId = 1;
  let closed = false;
  const pending = new Map();
  const listeners = new Set();

  const onMessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (typeof message?.id === "number" && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`CDP ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  };
  socket.addEventListener("message", onMessage);

  const send = (method, params = {}, sessionId, timeoutMs = CDP_REQUEST_TIMEOUT_MS) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new Error("CDP_ABORTED: connection closed"));
      return;
    }
    const id = nextId++;
    let timer = null;
    const finish = (fn, value) => {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      pending.delete(id);
      fn(value);
    };
    pending.set(id, {
      resolve: (value) => finish(resolve, value),
      reject: (error) => finish(reject, error),
    });
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    try {
      socket.send(JSON.stringify(payload));
    } catch (error) {
      if (timer !== null) clearTimeout(timer);
      pending.delete(id);
      reject(error);
      return;
    }
    // A wedged renderer may never answer Runtime.evaluate.  Bound every CDP
    // request so the supervisor's wall-clock deadline stays authoritative.
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        timer = null;
        reject(new Error(`CDP_TIMEOUT: ${method} did not respond within ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
    }
  });

  const close = async () => {
    if (closed) return;
    closed = true;
    // Abort every pending CDP request; never leave a hung promise behind.
    for (const { reject } of pending.values()) reject(new Error("CDP_ABORTED: connection closed"));
    pending.clear();
    listeners.clear();
    try {
      socket.removeEventListener("message", onMessage);
    } catch { /* socket may be gone */ }
    try {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close(1000, "gate cleanup");
        await Promise.race([once(socket, "close"), sleep(SHORT_GRACE_MS)]);
      }
    } catch { /* never let cleanup throw */ }
  };

  return { socket, send, close, addListener: (listener) => listeners.add(listener), isClosed: () => closed };
}

export async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result?.exceptionDetails) {
    throw new Error(`CDP evaluate threw: ${result.exceptionDetails?.exception?.description ?? result.exceptionDetails?.text ?? "unknown"}`);
  }
  return result?.result?.value;
}

/** Real WebGPU adapter check after CDP connect.  No software adapter is ever
 *  requested or claimed; --enable-unsafe-webgpu remains harness-only. */
export async function checkWebGpuAdapter(send) {
  const expression = [
    "(async()=>{",
    "try{",
    "if(typeof navigator==='undefined'||!navigator.gpu)return JSON.stringify({ok:false,reason:'navigator.gpu is undefined'});",
    "const a=await navigator.gpu.requestAdapter();",
    "if(!a)return JSON.stringify({ok:false,reason:'requestAdapter() returned null'});",
    "const i=a.info||{}; const l=a.limits||{};",
    "return JSON.stringify({ok:true,vendor:i.vendor??null,architecture:i.architecture??null,",
    "device:i.device??null,description:i.description??null,",
    "maxStorageBufferBindingSize:l.maxStorageBufferBindingSize??null,",
    "maxComputeWorkgroupStorageSize:l.maxComputeWorkgroupStorageSize??null,",
    "features:(a.features&&a.features.size)||0});",
    "}catch(e){return JSON.stringify({ok:false,reason:String(e)});}",
    "})()",
  ].join("");
  const raw = await evaluate(send, expression);
  let info;
  try {
    info = JSON.parse(raw);
  } catch {
    throw new Error(`WebGPU adapter check returned non-JSON: ${String(raw).slice(0, 500)}`);
  }
  if (!info?.ok) {
    throw new Error(`WebGPU adapter unavailable: ${info?.reason ?? "unknown"}. Harness uses --enable-unsafe-webgpu only; no software adapter is used or claimed.`);
  }
  return info;
}

/**
 * Execute one headless gate with full ownership and cleanup.  Each
 * scripts/m{28,29,30}_headless.mjs is a thin wrapper that supplies config.
 * Gate pass/fail is still decided solely by the terminal marker text, exactly
 * as before: PASS only when the page output starts with passMarker.
 */
export async function runHeadlessGate(config) {
  const {
    tag,
    label,
    passMarker,
    failMarker,
    defaultExampleDir,
    outputElementId,
    argv = process.argv,
  } = config;

  const startedAt = Date.now();
  const args = argv.slice(2);
  const exampleDir = path.resolve(args[0] || path.join(REPO_ROOT, "examples", defaultExampleDir));
  const timeoutMs = Math.max(1, Number(args[1] || 1200)) * 1000;
  const pageRelPath = `${path.relative(REPO_ROOT, exampleDir).split(path.sep).join("/")}/index.html?${tag.toLowerCase()}_headless=1`;

  const legacyPort = config.legacyPort;
  const serverPort = parsePortOverride(process.env.PHYSX_GATE_PORT, legacyPort, tag);
  const externalProfile = process.env.PHYSX_GATE_PROFILE;
  const ownsProfile = !externalProfile || externalProfile.trim() === "";
  const profileDir = ownsProfile ? createProfileDir(tag) : path.resolve(externalProfile);
  const pidFile = process.env.PHYSX_GATE_PIDFILE
    ? path.resolve(process.env.PHYSX_GATE_PIDFILE)
    : path.join(profileDir, "gate-owned-pids.json");
  const injectFailure = process.env.PHYSX_GATE_INJECT_FAIL === "1";

  fs.mkdirSync(profileDir, { recursive: true });

  const owned = new OwnedProcessSet(tag, pidFile);
  let cdp = null;
  let serverChild = null;
  let chromeChild = null;
  let serverUrl = null;
  let httpPort = null;
  let cdpPort = null;
  let adapterInfo = null;
  let lastText = "";
  let cleanupReport = null;

  const diag = (extra = "") => {
    const elapsed = Date.now() - startedAt;
    const lines = [
      `[${tag}-gate-diag] gate=${tag} label=${label}`,
      `[${tag}-gate-diag] exitCode=${process.exitCode ?? "unset"} signal=none`,
      `[${tag}-gate-diag] profile=${profileDir} serverPort=${serverPort} httpPort=${httpPort ?? "unknown"} cdpPort=${cdpPort ?? "unknown"}`,
      `[${tag}-gate-diag] elapsedMs=${elapsed} cleanupSucceeded=${cleanupReport?.succeeded ?? "pending"}`,
      `[${tag}-gate-diag] stdoutTail=${JSON.stringify(lastText.slice(-400))}`,
    ];
    if (extra) lines.push(`[${tag}-gate-diag] ${extra}`);
    process.stdout.write(`${lines.join("\n")}\n`);
  };

  try {
    const chromePath = findChrome();
    if (!chromePath) {
      throw new Error(`No Chrome/Edge found. Checked:\n${CHROME_CANDIDATES.join("\n")}`);
    }

    // ---- HTTP server: port 0 => OS-assigned, actual URL parsed from stdout ----
    serverChild = owned.spawn(process.execPath,
      [path.join(REPO_ROOT, "scripts", "m19_local_server.js"), REPO_ROOT, String(serverPort)],
      { stdio: ["ignore", "pipe", "pipe"], role: "server" });
    const serverBuffer = await new Promise((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => reject(new Error(`${tag} server did not report a URL in 20s; saw: ${buffer}`)), 20000);
      const finish = (fn, value) => { clearTimeout(timer); fn(value); };
      serverChild.stdout.on("data", (chunk) => {
        buffer += chunk.toString();
        const match = buffer.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) finish(resolve, match[0]);
      });
      serverChild.stderr.on("data", (chunk) => { buffer += chunk.toString(); });
      serverChild.once("exit", (code) => finish(reject, new Error(`${tag} server exited with ${code}; saw: ${buffer}`)));
    });
    serverUrl = serverBuffer;
    httpPort = parsePortFromUrl(serverUrl);
    if (!httpPort) throw new Error(`${tag} server reported an unparseable URL: ${serverUrl}`);
    const pageUrl = `${serverUrl}/${pageRelPath}`;
    process.stdout.write(`[${tag}-headless] server: ${serverUrl}\n[${tag}-headless] chrome: ${chromePath}\n`);
    process.stdout.write(`[${tag}-headless] profile: ${profileDir} (owned by ${ownsProfile ? "this process" : "supervisor"})\n`);

    // ---- Chrome in a unique profile; DevToolsActivePort parsed CRLF-safe ----
    const devtoolsPortFile = path.join(profileDir, "DevToolsActivePort");
    try { fs.rmSync(devtoolsPortFile, { force: true }); } catch { /* not present */ }
    chromeChild = owned.spawn(chromePath, [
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
    ], { stdio: ["ignore", "ignore", "pipe"], role: "chrome" });
    let chromeStderr = "";
    chromeChild.stderr.on("data", (chunk) => { chromeStderr += chunk.toString(); });
    chromeChild.once("exit", (code) => {
      if (code !== null) chromeStderr += `\n[chrome exited early with code ${code}]`;
    });

    const devtoolsDeadline = Date.now() + 30000;
    while (Date.now() < devtoolsDeadline) {
      if (fs.existsSync(devtoolsPortFile)) {
        const port = parseDevToolsPort(fs.readFileSync(devtoolsPortFile, "utf8"));
        if (port) { cdpPort = port; break; }
      }
      await sleep(250);
    }
    if (!cdpPort) throw new Error(`${tag} Chrome never wrote a valid DevToolsActivePort (30s). stderr tail:\n${chromeStderr.slice(-2000)}`);
    process.stdout.write(`[${tag}-headless] cdp port: ${cdpPort}\n[${tag}-headless] page: ${pageUrl}\n`);

    // ---- CDP connect ----
    const targetDeadline = Date.now() + 30000;
    let target = null;
    let lastTargetError = null;
    while (Date.now() < targetDeadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        const targets = await response.json();
        target = targets.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl);
        if (target) break;
      } catch (error) {
        lastTargetError = error;
      }
      await sleep(250);
    }
    if (!target) throw new Error(`No CDP page target on ${cdpPort}: ${lastTargetError?.message ?? "none listed"}`);
    cdp = connectCdp(target.webSocketDebuggerUrl);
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

    // Wait for a real document context before any page-level evaluation.
    const readyDeadline = Date.now() + 30000;
    while (Date.now() < readyDeadline) {
      const ready = await evaluate(cdp.send, "document.readyState");
      if (ready === "complete" || ready === "interactive") break;
      await sleep(250);
    }

    if (injectFailure) {
      // Controlled failure used only by verify_gate_isolation.mjs step (d).
      // It forces the FAIL terminal marker; it never masks a real assertion.
      // It runs after CDP connect but before the adapter check so the cleanup
      // path is exercised deterministically even on a host without a GPU.
      lastText = `${failMarker} injected failure marker`;
      process.stdout.write(`[${tag}-headless] injected failure exercised; cleaning up owned resources\n`);
    } else {
      // Real WebGPU adapter check: fail fast if no actual adapter is available.
      adapterInfo = await checkWebGpuAdapter(cdp.send);
      process.stdout.write(`[${tag}-headless] webgpu adapter: vendor=${adapterInfo.vendor} architecture=${adapterInfo.architecture} device=${adapterInfo.device} features=${adapterInfo.features} limits=${JSON.stringify({
        maxStorageBufferBindingSize: adapterInfo.maxStorageBufferBindingSize,
        maxComputeWorkgroupStorageSize: adapterInfo.maxComputeWorkgroupStorageSize,
      })}\n`);

      const diagnostics = `JSON.stringify({gpu:typeof navigator!=="undefined"&&!!navigator.gpu,url:location.href,ready:document.readyState,out:(document.getElementById("${outputElementId}")?.textContent??"").slice(0,500)})`;
      const pollStarted = Date.now();
      let lastHeartbeat = 0;
      let lastEvalError = null;
      while (Date.now() - pollStarted < timeoutMs) {
        let text;
        try {
          text = await evaluate(cdp.send,
            `document.getElementById("${outputElementId}")?document.getElementById("${outputElementId}").textContent:null`);
        } catch (error) {
          // A transient renderer/GPU stall is infrastructure, not a gate
          // result.  Record it and keep polling until the wall-clock deadline
          // forces cleanup and the runner retries with fresh resources.
          lastEvalError = String(error?.message ?? error);
          await sleep(500);
          continue;
        }
        if (typeof text === "string" && text !== lastText) {
          lastText = text;
          process.stdout.write(`[${tag}-headless] output @ ${((Date.now() - pollStarted) / 1000).toFixed(1)}s: ${text.slice(0, 500).replace(/\n/g, " | ")}\n`);
        }
        if (lastText.startsWith(passMarker) || lastText.startsWith(failMarker)) break;
        const now = Date.now();
        if (now - lastHeartbeat > 20000) {
          lastHeartbeat = now;
          try {
            process.stdout.write(`[${tag}-headless] diag @ ${((now - pollStarted) / 1000).toFixed(1)}s: ${await evaluate(cdp.send, diagnostics)}${lastEvalError ? ` lastEvalError=${lastEvalError}` : ""}\n`);
          } catch { /* page may be mid-navigation */ }
        }
        await sleep(500);
      }
    }

    process.stdout.write(`\n===== ${tag} BROWSER REPORT =====\n${lastText}\n===== END ${tag} BROWSER REPORT =====\n`);
    if (consoleErrors.length) {
      process.stdout.write(`\n[${tag}-headless] page console errors:\n`);
      for (const line of consoleErrors.slice(-60)) process.stdout.write(`  ${line}\n`);
    }
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    const passed = lastText.startsWith(passMarker);
    const timedOut = !lastText.startsWith(passMarker) && !lastText.startsWith(failMarker);
    if (timedOut) process.stdout.write(`\n[${tag}-headless] TIMEOUT after ${elapsed}s (no terminal marker).\n`);
    else process.stdout.write(`\n[${tag}-headless] ${passed ? "PASS" : "FAIL"} in ${elapsed}s\n`);
    process.exitCode = passed ? 0 : 1;
  } catch (error) {
    process.stderr.write(`[${tag}-headless] ERROR: ${error?.stack ?? error}\n`);
    diag(`fatal=${String(error?.message ?? error).slice(0, 500)}`);
    process.exitCode = 1;
  } finally {
    // Explicit CDP close (aborts pending requests), then owned process tree.
    if (cdp) {
      try { await cdp.close(); } catch (error) { process.stderr.write(`[${tag}-headless] cdp close: ${error?.message ?? error}\n`); }
    }
    cleanupReport = await owned.destroy();
    if (ownsProfile) {
      const removal = removeOwnedProfile(profileDir, tag);
      cleanupReport.profileRemoval = removal;
      cleanupReport.succeeded = cleanupReport.succeeded && removal.removed;
    } else {
      cleanupReport.profileRemoval = { removed: false, reason: "profile owned by supervisor; not removed here" };
    }
    process.stdout.write(`[${tag}-headless] cleanup: succeeded=${cleanupReport.succeeded} killedPids=${JSON.stringify(cleanupReport.killedPids)} remaining=${JSON.stringify(cleanupReport.remaining)} profileRemoved=${cleanupReport.profileRemoval.removed}\n`);
    diag(`terminal=${lastText.startsWith(passMarker) ? passMarker : lastText.startsWith(failMarker) ? failMarker : "NO_MARKER"}`);
    process.stdout.write(`[${tag}-headless] TERMINAL exitCode=${process.exitCode} marker=${lastText.slice(0, 80)}\n`);
  }
  return {
    tag,
    passed: process.exitCode === 0 && lastText.startsWith(passMarker),
    marker: lastText.slice(0, 200),
    profile: profileDir,
    serverPort,
    httpPort,
    cdpPort,
    adapterInfo,
    cleanup: cleanupReport,
  };
}
