// Lightweight fake-gate harness for the owned-tree cleanup path.
//
// Spawns a long-lived child that itself spawns a grandchild and records both
// PIDs, plus an unrelated sentinel process that is NOT part of the owned tree.
// A bounded deadline then triggers forceCleanupGate, and the harness asserts:
//   * both owned PIDs are gone,
//   * the unrelated sentinel survives (no name-based / blanket kill),
//   * the owned temp profile directory is removed,
//   * no recorded/killed PID belongs to the sentinel.
//
// This harness does not run a real browser or WebGPU gate; it only exercises
// the process/profile ownership and cleanup logic.

import fs from "node:fs";
import { spawn } from "node:child_process";
import {
  createProfileDir,
  forceCleanupGate,
  isPidAlive,
  killOwnedPid,
  isOwnedProfile,
  sleep,
  IS_WIN,
} from "./lib_gate_supervisor.mjs";

const TAG = "selftest";
const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  process.stdout.write(`[selftest] ${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}\n`);
}

// Parent writes its own PID and its grandchild's PID to argv[1].
const CHILD_SOURCE = [
  "const {spawn}=require('node:child_process');const fs=require('node:fs');",
  "const detached=process.platform!=='win32';",
  "const g=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],",
  "{stdio:'ignore',windowsHide:true,detached});",
  "fs.writeFileSync(process.argv[1],JSON.stringify({owner:'selftest',pids:[",
  "{pid:process.pid,role:'gate',group:detached},",
  "{pid:g.pid,role:'grandchild',group:detached}]}));",
  "setInterval(()=>{},1000);",
].join("");

async function waitForPidFile(file, ms = 10000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (Array.isArray(parsed?.pids) && parsed.pids.length >= 2) return parsed;
      } catch { /* still being written */ }
    }
    await sleep(100);
  }
  return null;
}

async function main() {
  process.stdout.write("=== GATE SUPERVISOR SELFTEST (fake gate, no browser) ===\n");
  const profileDir = createProfileDir(TAG);
  const pidFile = `${profileDir}/gate-owned-pids.json`;

  check("profile is execution-owned", isOwnedProfile(profileDir, TAG), profileDir);

  const parent = spawn(process.execPath, ["-e", CHILD_SOURCE, pidFile], {
    stdio: "ignore",
    windowsHide: true,
    detached: !IS_WIN,
  });
  const sentinel = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
    stdio: "ignore",
    windowsHide: true,
    detached: !IS_WIN,
  });

  try {
    const recorded = await waitForPidFile(pidFile);
    check("child+grandchild recorded their PIDs", Boolean(recorded), pidFile);
    const ownedPids = recorded ? recorded.pids.map((p) => p.pid) : [];
    const sentinelPid = sentinel.pid;
    check("owned PIDs alive before cleanup", ownedPids.length === 2 && ownedPids.every(isPidAlive),
      JSON.stringify(ownedPids));
    check("sentinel alive before cleanup", isPidAlive(sentinelPid), `pid=${sentinelPid}`);
    check("sentinel not in owned PID set", !ownedPids.includes(sentinelPid));

    // Simulate a wall-clock deadline expiring: force-clean only the owned tree.
    await sleep(500);
    const cleanup = await forceCleanupGate({
      childPid: parent.pid,
      pidFile,
      tag: TAG,
      profileDir,
    });
    process.stdout.write(`[selftest] cleanup=${JSON.stringify(cleanup)}\n`);

    check("owned PIDs killed", ownedPids.every((pid) => !isPidAlive(pid)),
      JSON.stringify(ownedPids.map((pid) => ({ pid, alive: isPidAlive(pid) }))));
    check("owned profile removed", !fs.existsSync(profileDir), profileDir);
    check("cleanup reported success", cleanup.succeeded === true && cleanup.remaining.length === 0,
      `remaining=${JSON.stringify(cleanup.remaining)}`);
    check("sentinel untouched", isPidAlive(sentinelPid), `pid=${sentinelPid}`);
    check("sentinel not in killed/recorded PIDs",
      !cleanup.killedPids.includes(sentinelPid) && !cleanup.recordedPids.includes(sentinelPid),
      `sentinel=${sentinelPid}`);
    check("taskkill available (or not needed)", !cleanup.taskkillUnavailable);
  } finally {
    await killOwnedPid(sentinel.pid, { force: true, group: !IS_WIN });
    await killOwnedPid(parent.pid, { force: true, group: !IS_WIN });
  }

  const failed = checks.filter((c) => !c.ok);
  process.stdout.write(`\nselftest checks=${checks.length} passed=${checks.length - failed.length} failed=${failed.length}\n`);
  const pass = failed.length === 0;
  process.stdout.write(`GATE_SUPERVISOR_SELFTEST_${pass ? "PASS" : "FAIL"}\n`);
  process.exitCode = pass ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`[selftest] ERROR: ${error?.stack ?? error}\n`);
  process.stdout.write("GATE_SUPERVISOR_SELFTEST_FAIL\n");
  process.exitCode = 1;
});
