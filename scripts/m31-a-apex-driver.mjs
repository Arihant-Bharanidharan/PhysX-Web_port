/** M31.A OPERATION APEX — final orchestration driver.
 *
 *  Runs the mandatory gate set in dependency order, captures each gate's
 *  GENUINE process exit code plus its terminal pass line(s), writes a
 *  machine-readable result file, and emits `PHYSX_M31_A_APEX_SDK_PASS` only
 *  when every gate passes. Marker grounding is not marker execution: this
 *  driver runs the independent drivers/selftests themselves and never promotes
 *  an API status merely because a marker string exists in source.
 *
 *  Scope discipline:
 *   - build + strict tsc + inventory/package verifiers + protocol selftests;
 *   - targeted pack + clean-consumer (NO full legacy suite);
 *   - one fresh-install clean-consumer proof of the unified `PhysX` facade.
 *   - No GPU-heavy process is spawned; PHYSX_GATE_BELOW_NORMAL=1 is inherited.
 *
 *  Usage: node scripts/m31-a-apex-driver.mjs
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkgRoot = join(repoRoot, "packages", "physx-web");
const outDir = join("D:\\TEMP", "opencode", "apex");
const node = process.execPath;
const env = { ...process.env, PHYSX_GATE_BELOW_NORMAL: "1" };

/** Terminal-line signals are required IN ADDITION to a zero exit code. */
const gates = [
  {
    id: "build", name: "Build dist/ (61 export targets)", cwd: pkgRoot,
    args: ["build.mjs"], signals: [/\bemitted\s+\d+\s+export targets\b/],
  },
  {
    id: "tsc", name: "Strict TypeScript type-check (--noEmit --strict)", cwd: pkgRoot,
    args: ["node_modules/typescript/bin/tsc", "--noEmit", "--strict", "-p", "tsconfig.json"], signals: [],
  },
  {
    id: "inventory", name: "Genesis API inventory verifier", cwd: repoRoot,
    args: ["scripts/verify_genesis_api.mjs"], signals: [/\d+\/\d+ checks passed\./],
  },
  {
    id: "package", name: "Canonical package verifier", cwd: repoRoot,
    args: ["packages/physx-web/scripts/verify-package.mjs"], signals: [/\d+\/\d+ checks passed\./],
  },
  {
    id: "native", name: "Lane A — native authoring protocol selftest", cwd: pkgRoot,
    args: ["scripts/m31-a-native-api-selftest.mjs"], signals: [/PASS \(0 failure\(s\)\)/],
  },
  {
    id: "graphics", name: "Lane B — graphics/assets selftest", cwd: pkgRoot,
    args: ["scripts/m31-a-graphics-assets-selftest.mjs"],
    signals: [/ALL M31\.A GRAPHICS\/ASSETS SELFTESTS PASSED \(\d+\/\d+\)/],
  },
  {
    id: "audio-project", name: "Lane C — audio project selftest (blocker fix)", cwd: pkgRoot,
    args: ["scripts/m31-2-audio-project-selftest.mjs"], signals: [/SELFTEST PASS \(\d+ checks\)/],
  },
  {
    id: "audio-animation", name: "Lane C — audio/animation selftest", cwd: pkgRoot,
    args: ["scripts/m31-a-audio-animation-selftest.mjs"], signals: [/SELFTEST PASS \(\d+ checks\)/],
  },
  {
    id: "scene-config", name: "Declarative scene-config protocol selftest", cwd: pkgRoot,
    args: ["scripts/m31-a-scene-config-selftest.mjs"], signals: [/m31-a-scene-config-selftest: PASS/],
  },
  {
    id: "facade-aliases", name: "Unified facade / alias identity selftest", cwd: pkgRoot,
    args: ["scripts/m31-a-facade-aliases-selftest.mjs"], signals: [/m31-a-facade-aliases-selftest: PASS/],
  },
  {
    id: "targeted", name: "Targeted gates: pack + clean-consumer (legacy suite skipped)", cwd: repoRoot,
    args: ["scripts/verify_m31_targeted.mjs", "--only=pack,clean-consumer", "--force"],
    signals: [/PASS\s+pack\b/, /PASS\s+clean-consumer\b/, /legacySuiteRun"?\s*:\s*false/],
  },
  {
    id: "unified-consumer", name: "Fresh-install unified PhysX clean-consumer proof", cwd: repoRoot,
    args: ["packages/physx-web/scripts/m31-a-unified-consumer.mjs"],
    signals: [/\d+\/\d+ checks passed \(exit 0\)/],
  },
];

const results = [];
console.log("M31.A OPERATION APEX — mandatory gate set (" + gates.length + " gates)\n");

for (const gate of gates) {
  const started = Date.now();
  const run = spawnSync(node, gate.args, {
    cwd: gate.cwd,
    env,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = ((run.stdout || "") + (run.stderr || "")).trim();
  const signalOk = gate.signals.every((re) => re.test(output));
  const pass = run.status === 0 && signalOk;
  const detail = output.split("\n").filter((l) => l.trim()).slice(-2).join(" | ");
  results.push({
    id: gate.id,
    name: gate.name,
    command: [node, ...gate.args].join(" "),
    cwd: gate.cwd,
    exitCode: run.status,
    signalsOk: signalOk,
    pass,
    durationMs: Date.now() - started,
    stdoutTail: detail,
  });
  console.log(`${pass ? "PASS" : "FAIL"}  ${gate.id.padEnd(16)} ${gate.name}`);
  if (!pass) {
    console.log(`      exit=${run.status} signalsOk=${signalOk}`);
    console.log("      " + detail);
  }
}

const allPass = results.every((r) => r.pass);
const marker = allPass ? "PHYSX_M31_A_APEX_SDK_PASS" : "PHYSX_M31_A_APEX_SDK_FAIL";

mkdirSync(outDir, { recursive: true });
const payload = {
  marker,
  allPass,
  generatedAt: new Date().toISOString(),
  gates: results,
  passed: results.filter((r) => r.pass).map((r) => r.id),
  failed: results.filter((r) => !r.pass).map((r) => r.id),
};
const resultPath = join(outDir, "m31-a-apex-results.json");
writeFileSync(resultPath, JSON.stringify(payload, null, 2) + "\n");
console.log(`\nresults: ${resultPath}`);
console.log(`summary: ${results.filter((r) => r.pass).length}/${results.length} gates passed`);
console.log(`\n${marker}`);
process.exit(allPass ? 0 : 1);
