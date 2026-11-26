// Shared clean-profile gate runner for isolation verification.
// Launches each headless gate in its own freshly-cleaned Chrome profile,
// waits for NATURAL exit (never force-kills Chrome), and returns a complete
// record of stdout/stderr, timing, and terminal-marker status.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const GATES = Object.freeze({
  M28: Object.freeze({
    label: "M28 User-WGSL physics kernels",
    script: "scripts/m28_headless.mjs",
    profile: "build/m28-chrome-profile",
    passMarker: "M28_USER_WGSL_PHYSICS_PASS",
    port: 8096,
  }),
  M29: Object.freeze({
    label: "M29 Streaming worlds",
    script: "scripts/m29_headless.mjs",
    profile: "build/m29-chrome-profile",
    passMarker: "M29_STREAMING_WORLDS_PASS",
    port: 8097,
  }),
  M30: Object.freeze({
    label: "M30 Navier-Stokes fluids",
    script: "scripts/m30_headless.mjs",
    profile: "build/m30-chrome-profile",
    passMarker: "M30_NAVIER_STOKES_FLUIDS_PASS",
    port: 8099,
  }),
});

/**
 * Run one gate from a clean profile and wait for its natural exit.
 * No SIGKILL / taskkill of any process is performed here: the headless driver
 * owns and reaps its own server + Chrome children, and we only await `close`.
 *
 * @param {keyof typeof GATES} name
 * @param {{ timeoutSeconds?: number }} [opts]
 * @returns {Promise<{name:string,label:string,profile:string,port:number,
 *   code:number|null,signal:string|null,stdout:string,stderr:string,
 *   passed:boolean,markerFound:boolean,startedAt:number,endedAt:number,
 *   elapsedMs:number,profileWasClean:boolean}>}
 */
export async function runGateIsolated(name, opts = {}) {
  const gate = GATES[name];
  if (!gate) throw new Error(`unknown gate: ${name}`);
  const timeoutSeconds = Math.max(1, Number(opts.timeoutSeconds ?? 1200));
  const profileDir = path.join(repoRoot, gate.profile);

  // Clean profile: remove the fixed profile dir so the gate cannot inherit
  // cached WebGPU state, service workers, or a stale DevToolsActivePort.
  let profileWasClean = true;
  try {
    if (fs.existsSync(profileDir)) {
      fs.rmSync(profileDir, { recursive: true, force: true });
      profileWasClean = true;
    }
  } catch (error) {
    profileWasClean = false;
    process.stderr.write(`[runner2] WARNING: could not clean profile ${profileDir}: ${error.message}\n`);
  }
  fs.mkdirSync(path.dirname(profileDir), { recursive: true });

  const startedAt = Date.now();
  process.stdout.write(`[runner2] ${name} launch: clean profile ${gate.profile} (removed=${profileWasClean}), port ${gate.port}, timeout ${timeoutSeconds}s\n`);

  const result = await new Promise((resolve, reject) => {
    // Headless gates read argv[2] as exampleDir and argv[3] as timeoutSeconds.
    // An empty argv[2] selects each gate's default example directory; passing
    // the timeout in argv[2] would resolve a non-existent page and hang.
    const child = spawn(process.execPath, [path.join(repoRoot, gate.script), "", String(timeoutSeconds)], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c.toString(); });
    child.stderr.on("data", (c) => { stderr += c.toString(); });
    child.once("error", reject);
    // Await natural exit ONLY. No force-kill timer, no process-group kill.
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });

  const endedAt = Date.now();
  const markerFound = result.stdout.includes(gate.passMarker);
  const passed = result.code === 0 && markerFound;
  process.stdout.write(`[runner2] ${name} exited naturally: code=${result.code} signal=${result.signal ?? "none"} marker=${markerFound} elapsed=${((endedAt - startedAt) / 1000).toFixed(1)}s\n`);
  return {
    name,
    label: gate.label,
    profile: gate.profile,
    port: gate.port,
    code: result.code,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    passed,
    markerFound,
    startedAt,
    endedAt,
    elapsedMs: endedAt - startedAt,
    profileWasClean,
  };
}
