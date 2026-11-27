// Unified gate execution supervisor for isolation verification.
//
// Unlike the old natural-exit-only runner, this supervisor:
//   * allocates a distinct OS-assigned port and a unique temp profile per gate;
//   * passes them to the headless driver via PHYSX_GATE_PORT / PHYSX_GATE_PROFILE;
//   * enforces a wall-clock deadline (timeoutSeconds + grace) with forced
//     cleanup of ONLY the owned process tree;
//   * keeps the natural-exit fast path so a gate that finishes is reaped
//     normally without force-killing anything;
//   * always emits a real terminal marker plus full failure diagnostics.
// Gate PASS is still asserted from exit code 0 + the gate's own pass marker.
// No gate assertion is ever relaxed here.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  allocatePort,
  createProfileDir,
  forceCleanupGate,
  parsePortFromUrl,
  sleep,
  DEFAULT_GRACE_MS,
  IS_WIN,
} from "./lib_gate_supervisor.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Platform-specific browser selection.  On this Windows host the recorded
// real-WebGPU passes used Chrome for M28/M30 and Edge for M29 (Chrome stalls
// after "ok 16 - Fast actor migration"; Edge loses the device with
// DXGI_ERROR_DRIVER_INTERNAL_ERROR on M30).  An explicit CHROME_PATH always
// wins; otherwise each gate gets its recorded-good browser first and falls
// back to the other candidates.  This is diagnostics-visible, never a gate
// assertion.
const ALL_BROWSERS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];
const CHROME_FIRST = ALL_BROWSERS.filter((candidate) => /chrome\.exe$/i.test(candidate));
const EDGE_FIRST = [...ALL_BROWSERS.filter((candidate) => /msedge\.exe$/i.test(candidate)), ...CHROME_FIRST];

function isFile(candidate) {
  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveBrowser(name) {
  const explicit = process.env.CHROME_PATH;
  const candidates = explicit ? [explicit] : name === "M29" ? EDGE_FIRST : CHROME_FIRST;
  return candidates.find(isFile) ?? null;
}

export const GATES = Object.freeze({
  M28: Object.freeze({
    label: "M28 User-WGSL physics kernels",
    script: "scripts/m28_headless.mjs",
    passMarker: "M28_USER_WGSL_PHYSICS_PASS",
    failMarker: "M28_USER_WGSL_PHYSICS_FAIL",
    legacyPort: 8096, // kept only as a documented default; never used for allocation
  }),
  M29: Object.freeze({
    label: "M29 Streaming worlds",
    script: "scripts/m29_headless.mjs",
    passMarker: "M29_STREAMING_WORLDS_PASS",
    failMarker: "M29_STREAMING_WORLDS_FAIL",
    legacyPort: 8097,
  }),
  M30: Object.freeze({
    label: "M30 Navier-Stokes fluids",
    script: "scripts/m30_headless.mjs",
    passMarker: "M30_NAVIER_STOKES_FLUIDS_PASS",
    failMarker: "M30_NAVIER_STOKES_FLUIDS_FAIL",
    legacyPort: 8099,
  }),
});

function pickPortFromStdout(stdout, tag) {
  const serverMatch = stdout.match(new RegExp(`\\[${tag}-headless\\] server: (http://127\\.0\\.0\\.1:\\d+)`));
  const cdpMatch = stdout.match(new RegExp(`\\[${tag}-headless\\] cdp port: (\\d+)`));
  return {
    httpPort: serverMatch ? parsePortFromUrl(serverMatch[1]) : null,
    cdpPort: cdpMatch ? Number(cdpMatch[1]) : null,
  };
}

function tail(text, limit = 1200) {
  const value = String(text ?? "");
  return value.length > limit ? value.slice(-limit) : value;
}

/**
 * Run one gate with its own port, profile and owned process tree.
 *
 * @param {keyof typeof GATES} name
 * @param {{timeoutSeconds?:number, exampleDir?:string, injectFailure?:boolean,
 *          graceMs?:number}} [opts]
 */
async function runGateAttempt(name, opts = {}) {
  const gate = GATES[name];
  if (!gate) throw new Error(`unknown gate: ${name}`);
  const timeoutSeconds = Math.max(1, Number(opts.timeoutSeconds ?? 1200));
  const graceMs = Math.max(1000, Number(opts.graceMs ?? DEFAULT_GRACE_MS));
  const deadlineMs = timeoutSeconds * 1000 + graceMs;

  // Fresh, distinct resources for this single gate execution.
  const port = await allocatePort();
  const profileDir = createProfileDir(name.toLowerCase());
  const pidFile = path.join(profileDir, "gate-owned-pids.json");

  const startedAt = Date.now();
  process.stdout.write(`[runner2] ${name} launch: port ${port}, profile ${profileDir}, timeout ${timeoutSeconds}s (+${graceMs}ms grace)\n`);

  const env = { ...process.env };
  env.PHYSX_GATE_PORT = String(port);
  env.PHYSX_GATE_PROFILE = profileDir;
  env.PHYSX_GATE_PIDFILE = pidFile;
  const browser = opts.chromePath ?? resolveBrowser(name);
  if (browser) env.CHROME_PATH = browser;
  if (opts.injectFailure) env.PHYSX_GATE_INJECT_FAIL = "1";
  else delete env.PHYSX_GATE_INJECT_FAIL;

  // argv[2] = exampleDir (empty selects the gate default), argv[3] = timeout.
  const child = spawn(process.execPath, [
    path.join(repoRoot, gate.script),
    opts.exampleDir ?? "",
    String(timeoutSeconds),
  ], {
    cwd: repoRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: IS_WIN,
    detached: !IS_WIN, // own process group on POSIX; taskkill /T covers win32
  });

  let stdout = "";
  let stderr = "";
  let settled = false;
  let forced = false;
  let timedOut = false;
  let spawnError = null;
  let code = null;
  let signal = null;
  let cleanup = null;
  let resolveRun;
  const finished = new Promise((resolve) => { resolveRun = resolve; });

  const settle = () => {
    if (settled) return;
    settled = true;
    clearTimeout(deadlineTimer);
    resolveRun();
  };

  const onClose = (closeCode, closeSignal) => {
    code = closeCode;
    signal = closeSignal;
    settle();
  };
  child.once("close", onClose);
  child.once("error", (error) => {
    spawnError = error;
    stderr += `\n[runner2] spawn error: ${error?.stack ?? error}\n`;
    settle();
  });
  child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

  const deadlineTimer = setTimeout(() => {
    if (settled) return;
    timedOut = true;
    forced = true;
    process.stdout.write(`[runner2] ${name} wall-clock deadline ${deadlineMs}ms exceeded; force-cleaning owned tree\n`);
    settle();
  }, deadlineMs);
  deadlineTimer.unref?.();

  await finished;

  // Natural exit or forced: always clean up recorded children and profile.
  cleanup = await forceCleanupGate({ childPid: child.pid, pidFile, tag: name.toLowerCase(), profileDir });
  const endedAt = Date.now();
  const ports = pickPortFromStdout(stdout, name);
  const markerFound = stdout.includes(gate.passMarker);
  const failMarkerFound = stdout.includes(gate.failMarker);
  // The headless driver runs its own poll deadline whose clock starts only
  // after CDP connect + adapter setup.  On a slow/stalled renderer it can
  // therefore exit on its own at ~timeout+setup seconds -- before this
  // supervisor's wall-clock deadline -- leaving forced=false and timedOut=false
  // even though no terminal marker was produced.  Detect that explicit driver
  // signature as a transient hang so bounded recovery still engages.  A real
  // FAIL marker (or a pass marker) is a genuine gate verdict and is never
  // retried; only the no-marker TIMEOUT qualifies.
  // The supervisor prints the tag verbatim (e.g. "[M29-headless]"), so the
  // detector must be case-insensitive; otherwise the uppercase tag would slip
  // past a name.toLowerCase() pattern and transient hangs would never retry.
  const internalTimeout = !failMarkerFound && !markerFound &&
    new RegExp(`\\[${name.toLowerCase()}-headless\\] TIMEOUT after`, "i").test(stdout);
  const passed = code === 0 && markerFound && !forced && !spawnError;
  const elapsedMs = endedAt - startedAt;

  const diagnostics = [
    `[runner2:${name}] TERMINAL gate=${name} label="${gate.label}" code=${code} signal=${signal ?? "none"}`,
    `[runner2:${name}] marker=${markerFound ? gate.passMarker : failMarkerFound ? gate.failMarker : "NONE"} passed=${passed} forced=${forced} timedOut=${timedOut} internalTimeout=${internalTimeout}`,
    `[runner2:${name}] profile=${profileDir} serverPort=${port} httpPort=${ports.httpPort ?? "unknown"} cdpPort=${ports.cdpPort ?? "unknown"} browser=${browser ?? "unresolved"}`,
    `[runner2:${name}] elapsedMs=${elapsedMs} cleanupSucceeded=${cleanup.succeeded} remainingPids=${JSON.stringify(cleanup.remaining)}`,
    `[runner2:${name}] stderrTail=${JSON.stringify(tail(stderr))}`,
    `[runner2:${name}] stdoutTail=${JSON.stringify(tail(stdout))}`,
  ].join("\n");
  process.stdout.write(`${diagnostics}\n`);

  return {
    name,
    label: gate.label,
    script: gate.script,
    passMarker: gate.passMarker,
    failMarker: gate.failMarker,
    port,
    httpPort: ports.httpPort,
    cdpPort: ports.cdpPort,
    profile: profileDir,
    browser: browser ?? null,
    code,
    signal,
    stdout,
    stderr,
    passed,
    markerFound,
    failMarkerFound,
    forced,
    timedOut,
    internalTimeout,
    spawnError: spawnError ? String(spawnError) : null,
    startedAt,
    endedAt,
    elapsedMs,
    cleanup,
    diagnostics,
  };
}

/**
 * Run one gate, with an optional bounded recovery from a transient browser /
 * WebGPU hang.  A hang is detected ONLY as (a) a forced wall-clock cleanup, or
 * (b) the headless driver's own no-terminal-marker TIMEOUT signature, in both
 * cases with neither a pass nor a FAIL marker; that is an infrastructure
 * fault, not a gate result.  Each attempt gets a brand-new OS-assigned port
 * and profile and the owned tree is torn down before retrying.  A real pass
 * still requires exit code 0 plus the gate's own terminal marker, and an
 * injected failure / real FAIL marker is never retried.  Every attempt is
 * recorded in attemptHistory for the report.
 */
export async function runGateIsolated(name, opts = {}) {
  const maxAttempts = Math.max(1, Number(opts.attempts ?? 1));
  const attemptHistory = [];
  let result;
  let firstStartedAt;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    result = await runGateAttempt(name, opts);
    if (firstStartedAt === undefined) firstStartedAt = result.startedAt;
    attemptHistory.push({
      attempt,
      code: result.code,
      passed: result.passed,
      forced: result.forced,
      timedOut: result.timedOut,
      internalTimeout: result.internalTimeout,
      markerFound: result.markerFound,
      profile: result.profile,
      port: result.port,
    });
    const transientHang = result.forced || result.timedOut || result.internalTimeout;
    if (!transientHang || opts.injectFailure || attempt === maxAttempts) break;
    process.stdout.write(`[runner2] ${name} attempt ${attempt}: timeout with no terminal marker (forced=${result.forced} timedOut=${result.timedOut} internalTimeout=${result.internalTimeout}); retrying with fresh port/profile\n`);
    // Brief bounded backoff lets a transient GPU/driver stall settle before a
    // brand-new browser is launched on a brand-new port and profile.
    await sleep(Math.min(1000 * attempt, 5000));
  }
  // Report one span from the first attempt's start to the last attempt's end.
  // The per-attempt resources (port/profile/pid tree) remain in attemptHistory;
  // only the top-level timing is widened so concurrency checks see the whole
  // recovery window instead of just the final attempt.
  result.startedAt = firstStartedAt;
  result.elapsedMs = result.endedAt - firstStartedAt;
  result.attemptHistory = attemptHistory;
  if (attemptHistory.length > 1) {
    process.stdout.write(`[runner2:${name}] transient recovery :: ${JSON.stringify(attemptHistory)}\n`);
  }
  return result;
}

/** Run several gates concurrently; each call allocates its own resources. */
export function runGatesParallel(names, opts = {}) {
  return Promise.all(names.map((name) => runGateIsolated(name, opts)));
}
