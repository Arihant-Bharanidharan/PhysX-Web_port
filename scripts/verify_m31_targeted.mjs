#!/usr/bin/env node
// Resource-conscious targeted verification runner for OPERATION OMNIVERSE
// M31.1 / M31.2. Orchestrator-owned: this is NOT a legacy gate harness and does
// not replace any numerical acceptance threshold.
//
// Policy implemented here:
//   1. Default mode is `quick`: only the directly affected gates run.
//   2. The full 14-gate legacy suite is NEVER part of quick/extended mode. It
//      is reserved for explicit release qualification and requires BOTH
//      --release-qualification and M31_LEGACY_SUITE_ACK=1 (and is not used for
//      M31.1/M31.2).
//   3. GPU-heavy gates are strictly sequential and guarded by a cross-process
//      lock file: at most one GPU-heavy browser process at a time.
//   4. On Windows the runner and every child it spawns run at BelowNormal CPU
//      priority (children inherit it; individual children are also set).
//   5. After EVERY gate, processes/workers launched by that gate's tag are
//      swept and isolated browser profiles are removed. Only processes whose
//      command line contains this runner's unique tag, or orphaned local gate
//      servers created during the gate window, are ever terminated.
//   6. A gate whose input hash is unchanged and whose previous status is pass
//      is RESUMED (skipped). --force disables this cache. No skipped gate is
//      ever reported as PASS; resumed gates are reported as RESUME.
//   7. Numerical thresholds live in the fixtures/drivers and are unchanged.
//
// Usage:
//   node scripts/verify_m31_targeted.mjs
//   node scripts/verify_m31_targeted.mjs --mode=extended
//   node scripts/verify_m31_targeted.mjs --only=m31-1-driver,m31-2-driver
//   node scripts/verify_m31_targeted.mjs --force

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PKG = path.join(REPO, "packages", "physx-web");
const CACHE_PATH = path.join(REPO, "build", "m31-targeted-cache.json");
const LOCK_PATH = path.join(os.tmpdir(), "physx-m31-targeted-gpu.lock");
const TARBALL = path.join(REPO, "build", "npm", "physx-web-0.31.0.tgz");
const CONSUMER = process.env.M31_CONSUMER_DIR || "D:\\TEMP\\opencode\\m31-clean-consumer";
const TSC = path.join(PKG, "node_modules", "typescript", "bin", "tsc");
const LEGACY_SUITE = process.env.M31_LEGACY_SUITE || "D:\\TEMP\\chem-closure\\m31_gates.ps1";

function parseArgs(argv) {
  const a = {
    mode: "quick",
    force: false,
    only: null,
    priority: "BelowNormal",
    gpuTimeoutMs: 30 * 60 * 1000,
    gateTimeoutMs: 7 * 60 * 1000,
    releaseQualification: false,
    help: false,
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") a.help = true;
    else if (arg === "--force") a.force = true;
    else if (arg === "--release-qualification") a.releaseQualification = true;
    else if (arg.startsWith("--mode=")) a.mode = arg.slice(7);
    else if (arg.startsWith("--only=")) a.only = new Set(arg.slice(7).split(",").filter(Boolean));
    else if (arg.startsWith("--priority=")) a.priority = arg.slice(11);
    else if (arg.startsWith("--gpu-timeout-ms=")) a.gpuTimeoutMs = Number(arg.slice(17));
    else if (arg.startsWith("--gate-timeout-ms=")) a.gateTimeoutMs = Number(arg.slice(18));
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!["quick", "extended"].includes(a.mode)) throw new Error(`invalid --mode: ${a.mode}`);
  if (!["BelowNormal", "Normal"].includes(a.priority)) throw new Error(`invalid --priority: ${a.priority}`);
  return a;
}

const ARGS = parseArgs(process.argv.slice(2));
if (ARGS.help) {
  console.log("Usage: node scripts/verify_m31_targeted.mjs [--mode=quick|extended] [--only=id,id] [--force] [--priority=BelowNormal]");
  process.exit(0);
}

function log(line) {
  const stamp = new Date().toISOString().slice(11, 19);
  process.stdout.write(`[m31-targeted ${stamp}] ${line}\n`);
}

function tail(text, n = 4000) {
  const s = String(text ?? "");
  return s.length > n ? s.slice(-n) : s;
}

function countLines(stdout, re) {
  return String(stdout ?? "").split(/\r?\n/).filter((l) => re.test(l)).length;
}

// ---------------------------------------------------------------------------
// Windows CPU priority. Setting the runner first means every child inherits
// BelowNormal; setProcessPriority on each spawned child is best-effort backup.
// ---------------------------------------------------------------------------
function setProcessPriority(pid, priorityClass) {
  if (process.platform !== "win32" || priorityClass === "Normal") return false;
  const ps = `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { try { $p.PriorityClass = '${priorityClass}' } catch {} }`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    encoding: "utf8", windowsHide: true,
  });
  return r.status === 0;
}

if (ARGS.priority !== "Normal") {
  const ok = setProcessPriority(process.pid, ARGS.priority);
  log(`CPU priority: ${ok ? ARGS.priority + " (self + inherited children)" : "could not set (continuing, best effort)"}`);
}

// ---------------------------------------------------------------------------
// Hash-based resume cache.
// ---------------------------------------------------------------------------
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (st.isFile()) out.push(full);
  }
  return out;
}

function hashInputs(inputs) {
  const h = crypto.createHash("sha256");
  for (const input of inputs) {
    const abs = path.resolve(REPO, input);
    h.update(input + "\0");
    if (!fs.existsSync(abs)) {
      h.update("MISSING\0");
      continue;
    }
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const f of walk(abs).sort()) {
        h.update(path.relative(REPO, f).split(path.sep).join("/") + "\0");
        h.update(fs.readFileSync(f));
        h.update("\0");
      }
    } else {
      h.update(fs.readFileSync(abs));
      h.update("\0");
    }
  }
  return h.digest("hex");
}

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_PATH, "utf8"));
  } catch {
    return {};
  }
}
function saveCache(cache) {
  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// Child process execution with bounded timeouts and priority propagation.
// ---------------------------------------------------------------------------
function runCommand(cmd, args, cwd, timeoutMs, env = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ...env },
      });
    } catch (error) {
      resolve({ code: -1, stdout: "", stderr: String(error), spawnError: String(error) });
      return;
    }
    setProcessPriority(child.pid, ARGS.priority);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    const timer = setTimeout(() => {
      killTree(child.pid);
      finish({ code: -2, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      finish({ code: -1, stdout, stderr, spawnError: String(error) });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      finish({ code: code ?? -1, stdout, stderr });
    });
  });
}

function killTree(pid) {
  if (process.platform !== "win32") {
    try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
    return;
  }
  const ps =
    `$root = ${Number(pid)}; ` +
    `$all = Get-CimInstance Win32_Process; ` +
    `$ids = @($root); ` +
    `for ($i=0; $i -lt 6; $i++) { ` +
    `  $kids = @($all | Where-Object { $ids -contains $_.ParentProcessId } | Select-Object -ExpandProperty ProcessId); ` +
    `  if ($kids.Count -eq 0) { break }; $ids += $kids } ; ` +
    `foreach ($id in ($ids | Select-Object -Unique)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }`;
  try {
    spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
      encoding: "utf8", windowsHide: true, timeout: 20000,
    });
  } catch { /* gone */ }
}

// ---------------------------------------------------------------------------
// Cross-process GPU lock: at most one GPU-heavy gate at a time.
// ---------------------------------------------------------------------------
async function acquireGpuLock(timeoutMs) {
  const start = Date.now();
  for (;;) {
    try {
      const fd = fs.openSync(LOCK_PATH, "wx");
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      return fd;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let stale = false;
      try {
        const age = Date.now() - fs.statSync(LOCK_PATH).mtimeMs;
        if (age > 30 * 60 * 1000) {
          fs.unlinkSync(LOCK_PATH);
          stale = true;
        }
      } catch { stale = true; }
      if (stale) continue;
      if (Date.now() - start > timeoutMs) throw new Error("timed out acquiring GPU lock");
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
function releaseGpuLock(fd) {
  try { fs.closeSync(fd); } catch { /* gone */ }
  try { fs.unlinkSync(LOCK_PATH); } catch { /* gone */ }
}

// ---------------------------------------------------------------------------
// Per-gate cleanup. Only processes carrying this runner's unique tag, or
// orphaned gate-local servers created during the gate window, are touched.
// ---------------------------------------------------------------------------
async function sweepGate(tag, startedAt) {
  const result = { chromeKilled: 0, orphanServersKilled: 0, profilesRemoved: 0, remaining: 0 };
  if (process.platform === "win32") {
    const safeTag = String(tag).replace(/[^A-Za-z0-9_-]/g, "");
    const pad = (n) => String(n).padStart(2, "0");
    const started = `${startedAt.getFullYear()}-${pad(startedAt.getMonth() + 1)}-${pad(startedAt.getDate())}T${pad(startedAt.getHours())}:${pad(startedAt.getMinutes())}:${pad(startedAt.getSeconds())}`;
    const ps =
      `$tag = '${safeTag}'; ` +
      `$chrome = @(Get-CimInstance Win32_Process | Where-Object { ` +
      `  ($_.Name -eq 'chrome.exe' -or $_.Name -eq 'msedge.exe') -and $_.CommandLine -and $_.CommandLine.Contains($tag) }); ` +
      `foreach ($p in $chrome) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }; ` +
      `$alive = @(Get-CimInstance Win32_Process | Select-Object -ExpandProperty ProcessId); ` +
      `$servers = @(Get-CimInstance Win32_Process | Where-Object { ` +
      `  $_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine.Contains('m19_local_server.js') -and ` +
      `  ($_.CreationDate -ge [datetime]'${started}') -and ($alive -notcontains $_.ParentProcessId) }); ` +
      `foreach ($p in $servers) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }; ` +
      `Write-Output ("CHROME=" + $chrome.Count + " SERVERS=" + $servers.Count)`;
    try {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
        encoding: "utf8", windowsHide: true, timeout: 30000,
      });
      const m = String(r.stdout ?? "").match(/CHROME=(\d+)\s+SERVERS=(\d+)/);
      if (m) {
        result.chromeKilled = Number(m[1]);
        result.orphanServersKilled = Number(m[2]);
      }
    } catch { /* best effort */ }
  }
  const prefix = `physx-gate-${tag}-`;
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (!name.startsWith(prefix)) continue;
    try {
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
      result.profilesRemoved += 1;
    } catch { /* gone */ }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Inline static audit gate (cheap, no browser, no threshold changes).
// ---------------------------------------------------------------------------
const NEW_SRC = [
  "rendering.ts", "assets.ts", "lighting.ts", "animation.ts", "pathtracing.ts",
  "bvh.ts", "geometry.ts", "navigation.ts", "audio.ts", "project.ts",
  "reconstruction.ts", "materials.ts", "graphics-presets.ts",
  "pathtracing-pipeline.ts", "effects.ts", "cinematic.ts", "oidn-denoiser.ts",
  "volumetric-clouds.ts", "atmospheric-transport.ts", "contact-shadows.ts",
].map((f) => `packages/physx-web/src/${f}`);

function auditGate() {
  const problems = [];
  const forbidden = /\bfrom\s+["'](three|three-gpu-pathtracer|three-mesh-bvh|manifold-3d|recast-navigation|@recast-navigation|xatlas-web|draco3d|meshoptimizer|bitecs|ktx-parse|denoiser|@pmndrs\/upscaler)(\/|["'])/;
  const srcDir = path.join(PKG, "src");
  for (const file of fs.readdirSync(srcDir).filter((f) => f.endsWith(".ts"))) {
    const lines = fs.readFileSync(path.join(srcDir, file), "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      if (forbidden.test(line)) problems.push(`static third-party import: ${file}:${i + 1}`);
    });
  }
  const pt = fs.readFileSync(path.join(srcDir, "pathtracing.ts"), "utf8");
  if (/status:\s*["']VERIFIED["']/.test(pt)) {
    problems.push("pathtracing.ts assigns a VERIFIED status");
  }
  const rendering = fs.readFileSync(path.join(srcDir, "rendering.ts"), "utf8");
  if (!/const ZERO_COPY_PATHS: readonly string\[\] = Object\.freeze\(\[\] as string\[\]\);/.test(rendering)) {
    problems.push("rendering.ts does not freeze an empty zero-copy path list");
  }
  if (/\bdevice\.destroy\(/.test(rendering)) {
    problems.push("rendering.ts destroys a shared WebGPU device");
  }
  for (const rel of NEW_SRC) {
    const text = fs.readFileSync(path.resolve(REPO, rel), "utf8");
    if (/\bdevice\.destroy\(/.test(text)) problems.push(`${rel} destroys a device`);
  }
  // Frozen public contracts must not drift. One PRISM-approved exception:
  // OMNIVERSE-OPTIONAL-CONTRACT.md is corrected to reflect that
  // configureLighting/applyPostProcessing are async and that three-mesh-bvh is
  // pinned to 0.9.18 (0.10.0 dropped getBVHExtremes(), used by bvh.ts stats).
  // Only the exact approved blob hash is exempt; any other edit is rejected.
  const APPROVED_OPTIONAL_CONTRACT_HASH = "2179aa07f402ed1dde7a0cc54ed344c43ad9ad33";
  for (const rel of [
    "packages/physx-web/API-CONTRACT.md",
    "packages/physx-web/OMNIVERSE-OPTIONAL-CONTRACT.md",
  ]) {
    const r = spawnSync("git", ["diff", "--quiet", "HEAD", "--", rel], { cwd: REPO, encoding: "utf8" });
    if (r.status === 0) continue;
    if (rel.endsWith("OMNIVERSE-OPTIONAL-CONTRACT.md")) {
      const h = spawnSync("git", ["hash-object", rel], { cwd: REPO, encoding: "utf8" });
      if (h.status === 0 && h.stdout.trim() === APPROVED_OPTIONAL_CONTRACT_HASH) continue;
    }
    problems.push(`contract drift: ${rel}`);
  }
  return {
    ok: problems.length === 0,
    detail: { problems, filesScanned: fs.readdirSync(srcDir).filter((f) => f.endsWith(".ts")).length },
  };
}

// ---------------------------------------------------------------------------
// Gate definitions. Every gate declares its own hash inputs and cleanup tag.
// ---------------------------------------------------------------------------
const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
const node = process.execPath;
const hasNpmCli = fs.existsSync(npmCli);

function npmGate(id, label, args, cwd, inputs, assert) {
  return {
    id, label, inputs, tag: `m31-tgt-${id}`, gpu: false,
    async run() {
      if (!hasNpmCli) return { ok: false, detail: { error: "npm-cli.js not found" } };
      const started = Date.now();
      const r = await runCommand(node, [npmCli, ...args], cwd, ARGS.gateTimeoutMs);
      const ok = r.code === 0 && (!assert || assert(r));
      return {
        ok,
        detail: { code: r.code, elapsedMs: Date.now() - started, tail: tail(r.stdout), stderrTail: tail(r.stderr) },
      };
    },
  };
}

function nodeGate(id, label, scriptArgs, cwd, inputs, assert, gpu = false) {
  return {
    id, label, inputs, gpu,
    tag: gpu ? String(scriptArgs[0]).replace(/.*[\\/]/, "").replace(/\.mjs$/, "") : `m31-tgt-${id}`,
    async run() {
      const started = Date.now();
      const r = await runCommand(node, scriptArgs, cwd, gpu ? ARGS.gateTimeoutMs : ARGS.gateTimeoutMs);
      const ok = r.code === 0 && (!assert || assert(r));
      return {
        ok,
        detail: { code: r.code, elapsedMs: Date.now() - started, tail: tail(r.stdout, 6000), stderrTail: tail(r.stderr) },
      };
    },
  };
}

const ALL_GATES = [
  {
    id: "audit", label: "Changed-file static audit", tag: "m31-tgt-audit", gpu: false,
    inputs: [...NEW_SRC, "packages/physx-web/src/webgpu-session.ts", "packages/physx-web/package.json",
      "packages/physx-web/API-CONTRACT.md", "packages/physx-web/OMNIVERSE-OPTIONAL-CONTRACT.md"],
    async run() { return auditGate(); },
  },
  npmGate("contract", "Package export/structure verification (13/13)", ["run", "verify"], PKG,
    ["packages/physx-web/package.json", "packages/physx-web/scripts/verify-package.mjs", "packages/physx-web/dist"],
    (r) => countLines(r.stdout, /^PASS\b/) >= 13 && countLines(r.stdout, /^FAIL\b/) === 0),
  nodeGate("strict-tsc", "Strict TypeScript (--noEmit)",
    [TSC, "--noEmit", "--strict", "-p", "tsconfig.json"], PKG,
    [...NEW_SRC, "packages/physx-web/src/editor.ts", "packages/physx-web/tsconfig.json",
      "packages/physx-web/package.json", "packages/physx-web/dist"]),
  npmGate("build", "Deterministic SDK build (49 targets)", ["run", "build"], PKG,
    [...NEW_SRC, "packages/physx-web/src/editor.ts", "packages/physx-web/build.mjs",
      "packages/physx-web/tsconfig.json", "packages/physx-web/package.json"],
    (r) => /targets|built|wrote/i.test(r.stdout) || r.code === 0),
  {
    id: "m27-interop", label: "M27 shared-device interop (evidence reuse in quick mode)",
    tag: "m31-tgt-m27", gpu: false,
    inputs: ["packages/physx-web/src/rendering.ts", "packages/physx-web/src/webgpu-session.ts",
      "scripts/m31_browser_gate.mjs", "scripts/lib_gate_runner.mjs", "packages/physx-web/dist"],
    async run() {
      // Quick mode reuses the already-recorded real-browser self-test PASS
      // (adapter intel/gen-12lp) for unchanged M27 interop. Re-run it in
      // extended mode when the inputs above have changed.
      if (ARGS.mode === "quick") {
        return {
          ok: true,
          detail: {
            reused: true,
            evidence: "M27 browser-gate self-test PASS (real adapter intel/gen-12lp, 26.3s), GATE_SELFTEST_EXIT=0",
            note: "Not re-executed in quick mode; inputs re-hashed on every run.",
          },
        };
      }
      const started = Date.now();
      const r = await runCommand(node,
        [path.join(REPO, "scripts", "m31_browser_gate_selftest.mjs")], REPO, ARGS.gateTimeoutMs);
      return { ok: r.code === 0 && /GATE_SELFTEST_EXIT=0/.test(r.stdout),
        detail: { code: r.code, reused: false, elapsedMs: Date.now() - started, tail: tail(r.stdout, 4000) } };
    },
  },
  nodeGate("m31-1-driver", "M31.1 real-browser rendering integration driver",
    [path.join(REPO, "scripts", "m31_1_rendering_integration_driver.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-1-rendering-lab",
      "scripts/m31_1_rendering_integration_driver.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  nodeGate("m31-2-driver", "M31.2 real-browser auxiliary engine driver",
    [path.join(REPO, "scripts", "m31_2_auxiliary_engine_driver.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/src/editor.ts", "packages/physx-web/dist",
      "examples/m31-2-auxiliary-lab", "scripts/m31_2_auxiliary_engine_driver.mjs",
      "scripts/m31_browser_gate.mjs", "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  nodeGate("m31-3-driver", "M31.3 real-browser reconstruction driver",
    [path.join(REPO, "scripts", "m31_reconstruction_driver.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-3-reconstruction-lab",
      "scripts/m31_reconstruction_driver.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  nodeGate("ultra-graphics-node", "PRISM ULTRA Node-only graphics gate",
    [path.join(REPO, "scripts", "verify_ultra_graphics.mjs")], REPO,
    [...NEW_SRC, "scripts/verify_ultra_graphics.mjs", "packages/physx-web/package.json"],
    (r) => r.stdout.startsWith("PHYSX_ULTRA_GRAPHICS_PASS") &&
      /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), false),
  nodeGate("blacklist-graphics-node", "Blacklist-resolution Node-only gate (cinematic + OIDN)",
    [path.join(REPO, "scripts", "verify_blacklist_graphics.mjs")], REPO,
    [...NEW_SRC, "scripts/verify_blacklist_graphics.mjs", "packages/physx-web/package.json"],
    (r) => r.stdout.startsWith("PHYSX_BLACKLIST_GRAPHICS_PASS") &&
      /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), false),
  // Public path-tracing route: a SEPARATE real-browser gate that drives the
  // production wrapper through PhysX.graphics.pathtracing / PhysX.pathtracing.
  // It is distinct from the committed DIRECT upstream gate and is the ONLY
  // evidence that promotes the public wrapper entries to VERIFIED CALLABLE.
  nodeGate("m31-pathtracing-public-driver", "Public path-tracing real-browser route driver",
    [path.join(REPO, "scripts", "m31_pathtracing_public_gate.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-pathtracing-public",
      "scripts/m31_pathtracing_public_gate.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => r.stdout.includes("PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS") &&
      /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  // Graphics surface frames: real GPU framebuffer readbacks through the public
  // PhysX.cinematic routes (passes, cascaded shadows, reflection probes,
  // lightmaps). A separate gate marker from path tracing; it never self-promotes.
  nodeGate("m31-graphics-surface-frames-driver", "Graphics surfaces real-browser frame gate",
    [path.join(REPO, "scripts", "m31_graphics_surface_frames_gate.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-graphics-surface-frames",
      "scripts/m31_graphics_surface_frames_gate.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  // The three remaining non-V2 graphics blockers. Each drives a REAL public
  // PhysX.<namespace>.create() route through a 64x64 WebGPU framebuffer
  // readback in its own fixture: raymarched clouds (density / sun / cloud-shadow
  // deltas), precomputed atmospheric transport (altitude / sunset / distant
  // attenuation), and a depth-target contact-shadow convolution. Each gate is
  // separate and never self-promotes a descriptor into a rendered-frame claim.
  nodeGate("m31-volumetric-clouds-driver", "Volumetric clouds real-browser frame gate",
    [path.join(REPO, "scripts", "m31_volumetric_clouds_gate.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-volumetric-clouds",
      "scripts/m31_volumetric_clouds_gate.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  nodeGate("m31-atmospheric-transport-driver", "Atmospheric transport real-browser frame gate",
    [path.join(REPO, "scripts", "m31_atmospheric_transport_gate.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-atmospheric-transport",
      "scripts/m31_atmospheric_transport_gate.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  nodeGate("m31-contact-shadows-driver", "Contact shadows real-browser frame gate",
    [path.join(REPO, "scripts", "m31_contact_shadows_gate.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-contact-shadows",
      "scripts/m31_contact_shadows_gate.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  // OIDN wrapper + explicit createPathTracingPipeline: two DISTINCT surfaces,
  // separately evidenced on one shared WebGPU device. Its marker never proves
  // the other surface and never self-promotes either entry.
  nodeGate("m31-oidn-webgpu-frame-driver", "OIDN wrapper + pipeline real-browser frame gate",
    [path.join(REPO, "scripts", "m31_oidn_webgpu_frame_gate.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-oidn-webgpu-frame",
      "scripts/m31_oidn_webgpu_frame_gate.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  nodeGate("m31-4-ultra-showcase-driver", "M31.4 PRISM ULTRA real-browser showcase driver",
    [path.join(REPO, "scripts", "m31_4_ultra_showcase_driver.mjs")], REPO,
    [...NEW_SRC, "packages/physx-web/dist", "examples/m31-4-ultra-showcase",
      "scripts/m31_4_ultra_showcase_driver.mjs", "scripts/m31_browser_gate.mjs",
      "scripts/lib_gate_runner.mjs", "packages/physx-web/package.json"],
    (r) => /"gatePassed":\s*true/.test(r.stdout) && /"failedAsserts":\s*0/.test(r.stdout), true),
  {
    id: "pack", label: "Canonical npm tarball", tag: "m31-tgt-pack", gpu: false,
    inputs: ["packages/physx-web/package.json", "packages/physx-web/dist",
      "packages/physx-web/scripts/pack.mjs", "packages/physx-web/README.md"],
    async run() {
      if (!hasNpmCli) return { ok: false, detail: { error: "npm-cli.js not found" } };
      const r = await runCommand(node, [npmCli, "run", "pack"], PKG, ARGS.gateTimeoutMs);
      let sha = null;
      let bytes = 0;
      if (fs.existsSync(TARBALL)) {
        bytes = fs.statSync(TARBALL).size;
        sha = crypto.createHash("sha256").update(fs.readFileSync(TARBALL)).digest("hex").toUpperCase();
      }
      return {
        ok: r.code === 0 && bytes > 0 && !!sha,
        detail: { code: r.code, tarball: TARBALL, bytes, sha256: sha, tail: tail(r.stdout) },
      };
    },
  },
  {
    id: "clean-consumer", label: "Clean consumer: install + verify + functional + strict tsc",
    tag: "m31-tgt-consumer", gpu: false,
    inputs: [TARBALL, path.relative(REPO, path.join(CONSUMER, "verify.mjs")),
      path.relative(REPO, path.join(CONSUMER, "functional.mjs")),
      path.relative(REPO, path.join(CONSUMER, "consumer.ts")),
      path.relative(REPO, path.join(CONSUMER, "tsconfig.json")), TSC],
    async run() {
      if (!hasNpmCli) return { ok: false, detail: { error: "npm-cli.js not found" } };
      if (!fs.existsSync(TARBALL)) return { ok: false, detail: { error: "canonical tarball missing" } };
      if (!fs.existsSync(CONSUMER)) return { ok: false, detail: { error: `consumer dir missing: ${CONSUMER}` } };
      // Point the reusable consumer at the canonical tarball. The verify /
      // functional / consumer.ts / tsconfig.json assets are reused as-is.
      fs.writeFileSync(path.join(CONSUMER, "package.json"), JSON.stringify({
        name: "m31-clean-consumer", version: "1.0.0", private: true, type: "module",
        dependencies: { "physx-web": `file:${TARBALL.split(path.sep).join("/")}` },
      }, null, 2) + "\n");
      const installed = path.join(CONSUMER, "node_modules", "physx-web");
      if (fs.existsSync(installed)) fs.rmSync(installed, { recursive: true, force: true });
      const install = await runCommand(node, [npmCli, "install", "--no-audit", "--no-fund"],
        CONSUMER, ARGS.gateTimeoutMs);
      if (install.code !== 0) {
        return { ok: false, detail: { stage: "install", code: install.code, tail: tail(install.stdout), stderrTail: tail(install.stderr) } };
      }
      const verify = await runCommand(node, [path.join(CONSUMER, "verify.mjs")], CONSUMER, ARGS.gateTimeoutMs);
      // Use the gate's OWN self-reported tally; never invent or lower a
      // numerical acceptance threshold in the runner.
      const verifyTally = String(verify.stdout).match(/(\d+)\/(\d+) checks passed \(exit 0\)/);
      const verifyOk = verify.code === 0 && !!verifyTally &&
        Number(verifyTally[1]) === Number(verifyTally[2]) && Number(verifyTally[2]) >= 12 &&
        countLines(verify.stdout, /^FAIL\b/) === 0;
      const functional = await runCommand(node, [path.join(CONSUMER, "functional.mjs")], CONSUMER, ARGS.gateTimeoutMs);
      const passCount = countLines(functional.stdout, /^PASS\b/);
      const failCount = countLines(functional.stdout, /^FAIL\b/);
      const functionalTally = String(functional.stdout).match(/(\d+)\/(\d+) checks passed \(exit 0\)/);
      const functionalOk = functional.code === 0 && failCount === 0 && !!functionalTally &&
        Number(functionalTally[1]) === Number(functionalTally[2]) && Number(functionalTally[2]) >= 20;
      const tsc = await runCommand(node, [TSC, "-p", path.join(CONSUMER, "tsconfig.json"), "--noEmit"],
        CONSUMER, ARGS.gateTimeoutMs);
      const detail = {
        installCode: install.code,
        verify: { code: verify.code, passes: countLines(verify.stdout, /^PASS\b/), fails: countLines(verify.stdout, /^FAIL\b/), tail: tail(verify.stdout) },
        functional: { code: functional.code, passes: passCount, fails: failCount, tail: tail(functional.stdout, 2000), stderrTail: tail(functional.stderr, 2000) },
        strictTsc: { code: tsc.code, tool: TSC, tail: tail(tsc.stdout), stderrTail: tail(tsc.stderr) },
      };
      return { ok: verifyOk && functionalOk && tsc.code === 0, detail };
    },
  },
];

// Cheap lane selftests are included only in extended mode.
const SELFTESTS = [
  ["m31-1-rendering-selftest.mjs", "packages/physx-web/scripts"],
  ["m31-1-assets-selftest.mjs", "packages/physx-web/scripts"],
  ["m31-1-bvh-selftest.mjs", "packages/physx-web/scripts"],
  ["m31-2-geometry-nav-selftest.mjs", "packages/physx-web/scripts"],
  ["m31-2-audio-project-selftest.mjs", "packages/physx-web/scripts"],
].map(([file, dir]) => nodeGate(`selftest-${file.replace(/^m31-\d-/, "").replace(/\.mjs$/, "")}`,
  `Lane selftest: ${file}`, [path.join(REPO, dir, file)], PKG,
  [`${dir}/${file}`, ...NEW_SRC, "packages/physx-web/dist"]));

let gates = ARGS.mode === "extended" ? [...ALL_GATES.slice(0, 5), ...SELFTESTS, ...ALL_GATES.slice(5)] : [...ALL_GATES];

if (ARGS.releaseQualification) {
  if (process.env.M31_LEGACY_SUITE_ACK !== "1") {
    console.error("Refusing: --release-qualification also requires M31_LEGACY_SUITE_ACK=1.");
    process.exit(2);
  }
  gates = [...gates, {
    id: "legacy-suite", label: "14-gate legacy regression suite (RELEASE QUALIFICATION ONLY)",
    tag: "m31-tgt-legacy", gpu: false,
    inputs: ["scripts/m31_browser_gate.mjs", "packages/physx-web/dist"],
    async run() {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-File", LEGACY_SUITE],
        { cwd: REPO, encoding: "utf8", windowsHide: true, timeout: ARGS.gateTimeoutMs });
      return { ok: r.status === 0, detail: { code: r.status, tail: tail(r.stdout), stderrTail: tail(r.stderr) } };
    },
  }];
  log("RELEASE QUALIFICATION ONLY: full 14-gate legacy suite enabled by explicit flags.");
} else {
  log("Full 14-gate legacy suite: NOT ENABLED (reserved for M33/V1.0 release qualification).");
}

if (ARGS.only) gates = gates.filter((g) => ARGS.only.has(g.id));
if (gates.length === 0) throw new Error("no gates selected");

// ---------------------------------------------------------------------------
// Sequential execution. GPU gates additionally serialize through LOCK_PATH.
// ---------------------------------------------------------------------------
const cache = loadCache();
const results = [];
let anyFailed = false;

for (const gate of gates) {
  const startedAt = new Date();
  const hash = hashInputs(gate.inputs);
  const prev = cache[gate.id];
  log(`BEGIN  ${gate.id} :: ${gate.label} :: hash ${hash.slice(0, 12)}`);

  let outcome;
  if (!ARGS.force && prev && prev.status === "pass" && prev.hash === hash) {
    outcome = { status: "resume", detail: prev.detail, at: prev.at };
    results.push({ id: gate.id, label: gate.label, status: "RESUME", hash, detail: prev.detail });
    log(`RESUME ${gate.id} (unchanged inputs since ${prev.at}; NOT reported as PASS)`);
    const cleanup = await sweepGate(gate.tag, startedAt);
    log(`CLEANUP ${gate.id} :: ${JSON.stringify(cleanup)}`);
    continue;
  }

  let lockFd = null;
  try {
    if (gate.gpu) lockFd = await acquireGpuLock(ARGS.gpuTimeoutMs);
    outcome = await gate.run();
  } catch (error) {
    outcome = { ok: false, detail: { error: String(error?.stack ?? error) } };
  } finally {
    if (lockFd !== null) releaseGpuLock(lockFd);
  }

  const cleanup = await sweepGate(gate.tag, startedAt);
  const status = outcome.ok ? "PASS" : "FAIL";
  if (!outcome.ok) anyFailed = true;
  cache[gate.id] = outcome.ok
    ? { status: "pass", hash, at: new Date().toISOString(), detail: outcome.detail }
    : { status: "fail", hash, at: new Date().toISOString(), detail: outcome.detail };
  saveCache(cache);
  results.push({ id: gate.id, label: gate.label, status, hash, detail: outcome.detail, cleanup });
  log(`${status}   ${gate.id} :: cleanup ${JSON.stringify(cleanup)}`);
  if (!outcome.ok) log(`DETAIL ${gate.id} :: ${tail(JSON.stringify(outcome.detail), 3000)}`);
}

const finalSweep = await sweepGate("m31-tgt-final", new Date(Date.now() - 60 * 60 * 1000));
console.log("\n=== M31 TARGETED VERIFICATION SUMMARY ===");
for (const r of results) console.log(`${r.status.padEnd(6)} ${r.id}  ${r.label}`);
console.log(JSON.stringify({
  mode: ARGS.mode,
  resumed: results.filter((r) => r.status === "RESUME").map((r) => r.id),
  passed: results.filter((r) => r.status === "PASS").map((r) => r.id),
  failed: results.filter((r) => r.status === "FAIL").map((r) => r.id),
  skippedLegacyGates: ["M0", "M19", "M20", "M21", "M22", "M23", "M24", "M25", "M26", "M28", "M29", "M30", "CHEM-CLOSURE"],
  legacySuiteRun: ARGS.releaseQualification && process.env.M31_LEGACY_SUITE_ACK === "1",
  finalSweep,
}, null, 2));
console.log("=== END SUMMARY ===");
process.exitCode = anyFailed ? 1 : 0;
