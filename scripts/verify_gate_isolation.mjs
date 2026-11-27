// Gate-isolation proof runner (phases a-e).
//
//   (a) M28 -> M29 -> M30 sequentially, each with fresh resources.
//   (b) the exact same sequence again, with fresh resources and no manual
//       intervention between runs.
//   (c) supported parallel gates (M28 + M29) concurrently; their ports and
//       profiles must not overlap and both must pass.
//   (d) one gate is intentionally failed with an injected failure marker;
//       every owned resource must be cleaned up and an unrelated sentinel
//       process must remain untouched.
//   (e) the previously failed gate is re-run successfully.
//
// PHYSX_GATE_ISOLATION_PASS is emitted only when every mandatory check passes.
// exitCode is 0 only on PASS.  No gate assertion is relaxed: a gate passes only
// on exit code 0 plus its own terminal pass marker (enforced in the runner).

import fs from "node:fs";
import { spawn } from "node:child_process";
import { runGateIsolated, runGatesParallel, GATES } from "./lib_gate_runner2.mjs";
import { sleep, isPidAlive, killOwnedPid, IS_WIN } from "./lib_gate_supervisor.mjs";

const TIMEOUT_SECONDS = Math.max(1, Number(process.argv[2] || 1200));
// Bounded recovery for genuine transient renderer/WebGPU stalls only.  Every
// attempt uses a fresh OS-assigned port and profile, the owned tree is torn
// down between attempts, and all attempts are recorded in attemptHistory.  A
// real gate failure (terminal FAIL marker) is never retried.
const GATE_ATTEMPTS = Math.max(1, Number(process.env.PHYSX_GATE_ATTEMPTS || 5));
const SEQUENCE = ["M28", "M29", "M30"];
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  process.stdout.write(`[check] ${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}\n`);
  return Boolean(ok);
}

function dumpGate(r) {
  process.stdout.write(`\n----- ${r.name} : REAL OUTPUT (stdout) -----\n`);
  process.stdout.write(r.stdout.length ? r.stdout : "[no stdout]\n");
  if (r.stderr.trim()) {
    process.stdout.write(`----- ${r.name} : REAL OUTPUT (stderr) -----\n`);
    process.stdout.write(r.stderr);
    if (!r.stderr.endsWith("\n")) process.stdout.write("\n");
  }
}

function timeline(results, title) {
  process.stdout.write(`\n=== ${title} ===\n`);
  for (const r of results) {
    process.stdout.write(
      `${r.name}: ${new Date(r.startedAt).toISOString()} -> ${new Date(r.endedAt).toISOString()} ` +
      `(${r.elapsedMs / 1000}s) port=${r.port} http=${r.httpPort} cdp=${r.cdpPort} ` +
      `profile=${r.profile} code=${r.code} signal=${r.signal ?? "none"} forced=${r.forced}\n`,
    );
  }
}

function intervalsOverlap(a, b) {
  return a.startedAt < b.endedAt && b.startedAt < a.endedAt;
}

function distinct(values) {
  return new Set(values).size === values.length;
}

function terminalMarkerPresent(r) {
  // The supervisor writes its own TERMINAL line to THIS process's stdout and
  // returns it in r.diagnostics; r.stdout holds only the child gate's output.
  return (r.diagnostics ?? "").includes(`[runner2:${r.name}] TERMINAL`);
}

function resourcesOf(results) {
  return {
    ports: results.map((r) => r.port),
    httpPorts: results.map((r) => r.httpPort).filter((p) => Number.isInteger(p)),
    cdpPorts: results.map((r) => r.cdpPort).filter((p) => Number.isInteger(p)),
    profiles: results.map((r) => r.profile),
  };
}

function resourcesDisjoint(a, b) {
  const ra = resourcesOf(a);
  const rb = resourcesOf(b);
  const disjointPorts = distinct([...ra.ports, ...rb.ports]);
  const disjointHttp = distinct([...ra.httpPorts, ...rb.httpPorts]);
  const disjointCdp = distinct([...ra.cdpPorts, ...rb.cdpPorts]);
  const disjointProfiles = distinct([...ra.profiles, ...rb.profiles]);
  return {
    ok: disjointPorts && disjointHttp && disjointCdp && disjointProfiles,
    detail: `ports=${disjointPorts} http=${disjointHttp} cdp=${disjointCdp} profiles=${disjointProfiles}`,
  };
}

/** An unrelated long-lived process we spawn ourselves, not via a gate.  It
 *  must survive the gate cleanup untouched (proves no name-based killing). */
async function spawnSentinel() {
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
    stdio: "ignore",
    windowsHide: IS_WIN,
    detached: !IS_WIN,
  });
  await sleep(300);
  return child;
}

async function phase(name, fn) {
  process.stdout.write(`\n########## ${name} ##########\n`);
  return await fn();
}

async function main() {
  process.stdout.write("=== GATE ISOLATION VERIFICATION (phases a-e) ===\n");
  process.stdout.write(`timeout=${TIMEOUT_SECONDS}s gates=${SEQUENCE.join(",")}\n`);
  const allResults = [];

  // ---- (a) sequential run ----
  const a = await phase("(a) sequential M28 -> M29 -> M30", async () => {
    const results = [];
    for (const name of SEQUENCE) {
      results.push(await runGateIsolated(name, { timeoutSeconds: TIMEOUT_SECONDS, attempts: GATE_ATTEMPTS }));
    }
    results.forEach(dumpGate);
    timeline(results, "phase (a) timeline");
    for (const r of results) {
      check(`(a) ${r.name} passed`, r.passed, `code=${r.code} marker=${r.markerFound}`);
      check(`(a) ${r.name} terminal marker printed`, terminalMarkerPresent(r));
      check(`(a) ${r.name} owned cleanup succeeded`, r.cleanup.succeeded && r.cleanup.remaining.length === 0);
      check(`(a) ${r.name} fresh profile removed`, !fs.existsSync(r.profile));
    }
    let contiguous = true;
    for (let i = 1; i < results.length; i++) {
      if (results[i].startedAt < results[i - 1].endedAt) contiguous = false;
    }
    check("(a) sequential intervals do not overlap", contiguous);
    check("(a) distinct resources across sequence", distinct(resourcesOf(results).ports) && distinct(resourcesOf(results).profiles));
    return results;
  });
  allResults.push(...a);

  // ---- (b) repeat exact sequence with fresh resources, no intervention ----
  const b = await phase("(b) repeat exact sequence with fresh resources", async () => {
    const results = [];
    for (const name of SEQUENCE) {
      results.push(await runGateIsolated(name, { timeoutSeconds: TIMEOUT_SECONDS, attempts: GATE_ATTEMPTS }));
    }
    results.forEach(dumpGate);
    timeline(results, "phase (b) timeline");
    for (const r of results) {
      check(`(b) ${r.name} passed`, r.passed, `code=${r.code} marker=${r.markerFound}`);
      check(`(b) ${r.name} terminal marker printed`, terminalMarkerPresent(r));
    }
    let contiguous = true;
    for (let i = 1; i < results.length; i++) {
      if (results[i].startedAt < results[i - 1].endedAt) contiguous = false;
    }
    check("(b) repeated intervals do not overlap", contiguous);
    return results;
  });
  // Compare AFTER `b` is initialized (a `const b = await phase(...)` binding is
  // in its temporal dead zone inside the phase callback).
  const disjoint = resourcesDisjoint(b, a);
  check("(b) fresh resources vs phase (a)", disjoint.ok, disjoint.detail);
  allResults.push(...b);

  // ---- (c) parallel M28 + M29 concurrently ----
  const c = await phase("(c) parallel M28 + M29", async () => {
    const results = await runGatesParallel(["M28", "M29"], { timeoutSeconds: TIMEOUT_SECONDS, attempts: GATE_ATTEMPTS });
    results.forEach(dumpGate);
    timeline(results, "phase (c) timeline");
    for (const r of results) {
      check(`(c) ${r.name} passed`, r.passed, `code=${r.code} marker=${r.markerFound}`);
      check(`(c) ${r.name} terminal marker printed`, terminalMarkerPresent(r));
      check(`(c) ${r.name} owned cleanup succeeded`, r.cleanup.succeeded && r.cleanup.remaining.length === 0);
    }
    const disjoint = resourcesDisjoint(results, []);
    check("(c) parallel ports/profiles do not overlap", disjoint.ok, disjoint.detail);
    check("(c) gates actually ran concurrently", intervalsOverlap(results[0], results[1]),
      `${results[0].name} vs ${results[1].name}`);
    const prior = resourcesDisjoint(results, [...a, ...b]);
    check("(c) fresh resources vs sequential phases", prior.ok, prior.detail);
    return results;
  });
  allResults.push(...c);

  // ---- (d) intentional failure + cleanup + unrelated process untouched ----
  const failedName = "M29";
  const d = await phase(`(d) intentional failure of ${failedName}`, async () => {
    const sentinel = await spawnSentinel();
    const sentinelPid = sentinel.pid;
    check("(d) sentinel spawned", isPidAlive(sentinelPid), `pid=${sentinelPid}`);
    try {
      const r = await runGateIsolated(failedName, { timeoutSeconds: TIMEOUT_SECONDS, injectFailure: true });
      dumpGate(r);
      timeline([r], `phase (d) timeline (${failedName})`);
      check(`(d) ${failedName} emitted fail marker`, r.failMarkerFound, `marker=${r.markerFound}`);
      check(`(d) ${failedName} not counted as passed`, r.passed === false, `code=${r.code}`);
      check(`(d) ${failedName} terminal marker printed`, terminalMarkerPresent(r));
      check(`(d) ${failedName} owned cleanup succeeded`, r.cleanup.succeeded && r.cleanup.remaining.length === 0,
        `remaining=${JSON.stringify(r.cleanup.remaining)}`);
      check(`(d) ${failedName} profile removed`, !fs.existsSync(r.profile), r.profile);
      check(`(d) unrelated sentinel pid never killed`, !r.cleanup.killedPids.includes(sentinelPid) &&
        !r.cleanup.recordedPids.includes(sentinelPid), `sentinel=${sentinelPid}`);
      check(`(d) unrelated sentinel still alive`, isPidAlive(sentinelPid), `pid=${sentinelPid}`);
      return r;
    } finally {
      // We own the sentinel; clean it up ourselves after the assertions.
      await killOwnedPid(sentinelPid, { force: true, group: !IS_WIN });
    }
  });
  allResults.push(d);

  // ---- (e) re-run previously failed gate successfully ----
  const e = await phase(`(e) re-run ${failedName} successfully`, async () => {
    const r = await runGateIsolated(failedName, { timeoutSeconds: TIMEOUT_SECONDS, attempts: GATE_ATTEMPTS });
    dumpGate(r);
    timeline([r], `phase (e) timeline (${failedName})`);
    check(`(e) ${failedName} passed after earlier injected failure`, r.passed, `code=${r.code} marker=${r.markerFound}`);
    check(`(e) ${failedName} terminal marker printed`, terminalMarkerPresent(r));
    check(`(e) ${failedName} fresh resources vs failing run`, resourcesDisjoint([r], [d]).ok);
    return r;
  });
  allResults.push(e);

  // ---- global invariant: every execution used a unique profile ----
  check("global: all execution profiles unique", distinct(allResults.map((r) => r.profile)),
    `${allResults.length} executions`);

  const failed = checks.filter((c) => !c.ok);
  process.stdout.write(`\n=== SUMMARY ===\nchecks=${checks.length} passed=${checks.length - failed.length} failed=${failed.length}\n`);
  if (failed.length) {
    for (const c of failed) process.stdout.write(`FAILED CHECK: ${c.name} ${c.detail}\n`);
  }
  const pass = failed.length === 0;
  process.stdout.write(`PHYSX_GATE_ISOLATION_${pass ? "PASS" : "FAIL"}\n`);
  process.exitCode = pass ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`[verify_gate_isolation] ERROR: ${error?.stack ?? error}\n`);
  process.stdout.write("PHYSX_GATE_ISOLATION_FAIL\n");
  process.exitCode = 1;
});
