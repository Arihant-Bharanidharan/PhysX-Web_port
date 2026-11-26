// Standalone gate-isolation proof.
// Runs M28, M29 and M30 one at a time from freshly-cleaned Chrome profiles.
// Each gate is started only after the previous one has exited naturally, so
// their execution intervals cannot overlap (no cross-gate contention).
// Real per-gate output is printed verbatim; PASS is asserted from the terminal
// marker plus a zero exit code only.

import { runGateIsolated, GATES } from "./lib_gate_runner2.mjs";

const TIMEOUT_SECONDS = Math.max(1, Number(process.argv[2] || 1200));
const order = ["M28", "M29", "M30"];

async function main() {
  process.stdout.write("=== GATE ISOLATION VERIFICATION ===\n");
  process.stdout.write(`timeout=${TIMEOUT_SECONDS}s order=${order.join(" -> ")} mode=sequential-clean-profile\n`);
  const results = [];
  for (const name of order) {
    process.stdout.write(`\n----- ${name} (${GATES[name].label}) : PREPARE -----\n`);
    const r = await runGateIsolated(name, { timeoutSeconds: TIMEOUT_SECONDS });
    process.stdout.write(`\n----- ${name} : REAL OUTPUT (stdout) -----\n`);
    process.stdout.write(r.stdout.length ? r.stdout : "[no stdout]\n");
    if (r.stderr.trim()) {
      process.stdout.write(`----- ${name} : REAL OUTPUT (stderr) -----\n`);
      process.stdout.write(r.stderr);
      if (!r.stderr.endsWith("\n")) process.stdout.write("\n");
    }
    results.push(r);
  }

  process.stdout.write("\n=== ISOLATION TIMELINE (non-overlap proof) ===\n");
  let contiguous = true;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const start = new Date(r.startedAt).toISOString();
    const end = new Date(r.endedAt).toISOString();
    process.stdout.write(`${r.name}: ${start} -> ${end} (${(r.elapsedMs / 1000).toFixed(1)}s) profile=${r.profile} code=${r.code}\n`);
    if (i > 0 && r.startedAt < results[i - 1].endedAt) contiguous = false;
  }
  const noOverlap = contiguous;
  process.stdout.write(`non-overlapping intervals: ${noOverlap ? "YES" : "NO"}\n`);
  process.stdout.write("each gate used a freshly removed profile: " +
    results.every((r) => r.profileWasClean) + "\n");

  process.stdout.write("\n=== ISOLATION RESULT TABLE ===\n");
  process.stdout.write("gate | natural exit | marker | profile clean | verdict\n");
  let passedCount = 0;
  for (const r of results) {
    const verdict = r.passed ? "PASS" : "FAIL";
    if (r.passed) passedCount++;
    process.stdout.write(`${r.name} | code=${r.code} sig=${r.signal ?? "none"} | ${r.markerFound} | ${r.profileWasClean} | ${verdict}\n`);
  }
  const allPass = passedCount === results.length && noOverlap;
  process.stdout.write(`\nSUMMARY: ${passedCount}/${results.length} gates standalone PASS; no cross-gate contention=${noOverlap}\n`);
  process.stdout.write(`ISOLATION_MARKER: ${allPass ? "GATE_ISOLATION_PASS" : "GATE_ISOLATION_FAIL"}\n`);
  process.exitCode = allPass ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`[verify_gate_isolation] ERROR: ${error?.stack ?? error}\n`);
  process.exit(1);
});
