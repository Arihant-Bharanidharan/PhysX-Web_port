// Shared headless-gate infrastructure with process isolation.
// Allocates unique ports and isolated browser profiles, tracks ONLY children
// spawned by this gate, and guarantees cleanup via try/finally. Never kills
// unrelated browser processes.

import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** OPERATION RESONANCE: opt-in BelowNormal priority for GPU-heavy gates.
 *
 * Set `PHYSX_GATE_BELOW_NORMAL=1` in the environment that launches a gate
 * driver. Every child spawned through `GateSession.spawn` (the local HTTP
 * server and the headless browser, including its renderer/GPU children on
 * Windows which inherit the priority class) is then demoted so verification
 * never competes with foreground work. The default is unchanged for all
 * pre-existing gates. Failures are deliberately ignored: priority is a
 * courtesy, never a gate precondition.
 */
const BELOW_NORMAL = process.env.PHYSX_GATE_BELOW_NORMAL === "1";

function lowerPriority(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === "win32") {
    const script = "$p = Get-Process -Id " + pid +
      " -ErrorAction SilentlyContinue; if ($p) { try { $p.PriorityClass = 'BelowNormal' } catch {} }";
    const helper = spawn("powershell",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { stdio: "ignore", windowsHide: true });
    helper.on("error", () => { /* priority is best-effort */ });
  } else {
    const helper = spawn("renice", ["-n", "10", "-p", String(pid)], { stdio: "ignore" });
    helper.on("error", () => { /* priority is best-effort */ });
  }
}

export const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

/** Allocate a free TCP port by binding port 0 then releasing it. */
export function allocatePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
  });
}

/** Create an isolated temp profile directory owned by this process. */
export function makeProfileDir(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `physx-gate-${tag}-`));
  return dir;
}

/** Track spawned children and guarantee cleanup. */
export class GateSession {
  constructor(tag) {
    this.tag = tag;
    this.children = new Set();
    this.profiles = [];
    this.allocatedPorts = [];
  }
  spawn(command, args, options = {}) {
    const child = spawn(command, args, options);
    this.children.add(child);
    child.once("exit", () => this.children.delete(child));
    if (BELOW_NORMAL) {
      // The pid exists synchronously after spawn; demotion is fire-and-forget
      // so a fast-exiting helper never stalls the gate.
      setImmediate(() => { try { lowerPriority(child.pid); } catch { /* gone */ } });
    }
    return child;
  }
  async port() {
    const p = await allocatePort();
    this.allocatedPorts.push(p);
    return p;
  }
  profile() {
    const d = makeProfileDir(this.tag);
    this.profiles.push(d);
    return d;
  }
  /** Kill ONLY children this session spawned, then remove only our profiles. */
  cleanup() {
    for (const child of this.children) {
      try { if (!child.killed && child.exitCode === null) child.kill("SIGTERM"); } catch { /* gone */ }
    }
    // Give children a moment, then force-kill any remaining.
    setTimeout(() => {
      for (const child of this.children) {
        try { if (!child.killed && child.exitCode === null) child.kill("SIGKILL"); } catch { /* gone */ }
      }
    }, 1500).unref?.();
    for (const dir of this.profiles) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ }
    }
  }
}

export function findChrome() {
  return CHROME_CANDIDATES.find((c) => fs.existsSync(c)) ?? null;
}

/** Bounded wait for a terminal marker with explicit timeout diagnostics. */
export async function waitForMarker(readText, passMarker, failMarker, timeoutMs, onProgress) {
  const start = Date.now();
  let last = "";
  let lastChange = start;
  while (Date.now() - start < timeoutMs) {
    const text = await readText();
    if (typeof text === "string" && text !== last) {
      last = text;
      lastChange = Date.now();
      onProgress?.(text, (Date.now() - start) / 1000);
    }
    if (last.startsWith(passMarker) || last.startsWith(failMarker)) {
      return { text: last, passed: last.startsWith(passMarker), timedOut: false };
    }
    // Detect a silent stall: no output change for 75% of the budget.
    if (Date.now() - lastChange > Math.max(60000, timeoutMs * 0.75)) {
      return { text: last, passed: false, timedOut: true, stalled: true };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { text: last, passed: false, timedOut: true };
}
