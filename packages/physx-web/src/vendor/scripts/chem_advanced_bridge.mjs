// OPERATION CHEM Lane D — child-process bridge to the Cantera oracle.
//
// The scientific implementation lives in tools/chemistry/chem_advanced.py
// (genuine Cantera 3.2.0). This bridge speaks the module's line-oriented JSON
// protocol: one JSON request per line on stdin, one JSON response per line on
// stdout. The Python process is spawned lazily and kept alive for the lifetime
// of the bridge so reactor handles remain valid across requests.
//
// This file does NOT modify the shared contract (pxw_chemistry_contract.js /
// pxw_chemistry.h / .cpp). The new backend id 4 and verified mask 0x1fdf are
// lane-local and are *proposed* in REPORT.md for the orchestrator to adopt.
//
// Usage (one-shot selftest from a gate/script):
//   node scripts/chem_advanced_bridge.mjs selftest
//   node scripts/chem_advanced_bridge.mjs info
// Programmatic:
//   import { createChemAdvancedBridge } from "./chem_advanced_bridge.mjs";

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODULE = path.resolve(HERE, "../tools/chemistry/chem_advanced.py");
const DEFAULT_INTERPRETER = process.platform === "win32" ? "python" : "python3";

/**
 * Create a persistent bridge to the Python oracle.
 * options:
 *   interpreter : Python executable (platform default; override with options.interpreter)
 *   module      : path to chem_advanced.py
 *   mechanism   : .yaml mechanism path (sets CHEM_ADVANCED_MECH env)
 *   env         : extra environment variables
 */
export function createChemAdvancedBridge(options = {}) {
  const interpreter = options.interpreter ?? DEFAULT_INTERPRETER;
  const module = options.module ?? DEFAULT_MODULE;
  const env = { ...process.env, ...(options.env ?? {}) };
  if (options.mechanism) env.CHEM_ADVANCED_MECH = options.mechanism;

  let child = null;
  let buffer = "";
  let pending = [];
  let closed = false;
  let stderr = "";

  function ensureStarted() {
    if (child || closed) return;
    child = spawn(interpreter, ["-u", module], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 65536) stderr = stderr.slice(-65536);
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        const resolve = pending.shift();
        if (!resolve) continue;
        try {
          resolve({ json: JSON.parse(line), raw: line });
        } catch (err) {
          resolve({ json: null, raw: line, parseError: String(err) });
        }
      }
    });
    child.on("error", (err) => {
      while (pending.length) pending.shift()({ json: null, error: String(err) });
    });
    child.on("exit", (code) => {
      while (pending.length) {
        pending.shift()({
          json: null,
          error: `oracle process exited (code=${code})${stderr ? ": " + stderr.slice(-300) : ""}`,
        });
      }
      child = null;
    });
  }

  function request(req) {
    ensureStarted();
    if (!child) {
      return Promise.resolve({ json: null, error: "oracle process not running" });
    }
    return new Promise((resolve) => {
      pending.push(resolve);
      child.stdin.write(JSON.stringify(req) + "\n");
    });
  }

  function close() {
    if (closed) return;
    closed = true;
    if (child) {
      try { child.stdin.end(); } catch { /* already closed */ }
      child = null;
    }
  }

  return { request, close, get stderr() { return stderr; } };
}

/** One-shot convenience: run a single op in a fresh process and close. */
export async function runOnce(op, extra = {}, options = {}) {
  const bridge = createChemAdvancedBridge(options);
  try {
    const res = await bridge.request({ op, ...extra });
    return { ...res, stderr: bridge.stderr };
  } finally {
    bridge.close();
  }
}

// CLI entry point.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const op = process.argv[2] ?? "info";
  const extra = {};
  for (const arg of process.argv.slice(3)) {
    const eq = arg.indexOf("=");
    if (eq > 0) {
      let value = arg.slice(eq + 1);
      try { value = JSON.parse(value); } catch { /* keep string */ }
      extra[arg.slice(0, eq)] = value;
    }
  }
  const res = await runOnce(op, extra);
  if (res.error || !res.json) {
    process.stderr.write((res.error ?? res.parseError ?? "no response") + "\n");
    if (res.stderr) process.stderr.write(res.stderr + "\n");
    process.exit(1);
  }
  process.stdout.write((res.raw ?? JSON.stringify(res.json)) + "\n");
}
