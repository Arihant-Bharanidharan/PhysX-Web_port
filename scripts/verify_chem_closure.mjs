// OPERATION CHEM — closure driver.
//
// Runs already-implemented lane gates serially and verifies, for each one,
// BOTH a real process exit code of 0 AND the exact terminal marker in its
// captured output. This driver deliberately does NOT emit any of the seven
// PHYSX_* chemistry markers: those are emitted only by the lane gates after
// real solver runs. It emits only the aggregate OPERATION_CHEM_CLOSURE_*.
//
// Usage:
//   node --experimental-default-type=module scripts/verify_chem_closure.mjs <manifest.json>
//
// Manifest shape:
// {
//   "gates": [
//     { "name": "native-gpu",
//       "marker": "PHYSX_TCHEM_NATIVE_GPU_PASS",
//       "cmd": "node", "args": ["scripts/verify_...mjs"],
//       "cwd": "D:\\TEMP\\opencode\\chem-full-lane-a",
//       "log": "D:\\TEMP\\chem-closure\\native-gpu.log",
//       "timeoutSeconds": 1200 }
//   ]
// }

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const argv = process.argv.slice(2);
if (argv.length !== 1) {
  process.stderr.write("usage: verify_chem_closure.mjs <manifest.json>\n");
  process.exit(2);
}
const manifestPath = path.resolve(argv[0]);
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (!Array.isArray(manifest.gates) || manifest.gates.length === 0) {
  process.stderr.write("manifest must contain a non-empty gates array\n");
  process.exit(2);
}

const REQUIRED_MARKERS = [
  "PHYSX_CANTERA_INTEGRATION_PASS",
  "PHYSX_TCHEM_NATIVE_GPU_PASS",
  "PHYSX_WEBGPU_CHEMISTRY_PASS",
  "PHYSX_CHEMISTRY_REACTORS_PASS",
  "PHYSX_CHEMISTRY_JACOBIAN_PASS",
  "PHYSX_CHEMISTRY_SENSITIVITY_PASS",
  "PHYSX_CHEMISTRY_MULTIPHYSICS_PASS",
];

const results = [];
for (const gate of manifest.gates) {
  const logPath = path.resolve(gate.log);
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const out = fs.openSync(logPath, "w");
  const start = Date.now();
  const timeoutMs = (gate.timeoutSeconds ?? 1200) * 1000;
  process.stdout.write(`=== ${gate.name} ===\n${gate.cmd} ${(gate.args ?? []).join(" ")}\n`);
  const result = await new Promise((resolve) => {
    let child;
    try {
      child = spawn(gate.cmd, gate.args ?? [], {
        cwd: gate.cwd ? path.resolve(gate.cwd) : process.cwd(),
        env: { ...process.env },
        stdio: ["ignore", out, out],
      });
    } catch (error) {
      fs.closeSync(out);
      resolve({ exit: -1, spawnError: String(error?.stack ?? error) });
      return;
    }
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ exit: -1, spawnError: String(error) });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      fs.closeSync(out);
      resolve({ exit: code, signal, timedOut });
    });
  });
  const text = fs.readFileSync(logPath, "utf8");
  const markerFound = text.includes(gate.marker);
  const ok = result.exit === 0 && markerFound && !result.timedOut;
  const seconds = Math.round((Date.now() - start) / 1000);
  const line = `${gate.name} | marker=${gate.marker} | exit=${result.exit} | ` +
    `markerFound=${markerFound} | ${seconds}s | ${ok ? "PASS" : "FAIL"}`;
  process.stdout.write(line + "\n");
  if (result.spawnError) process.stdout.write(result.spawnError + "\n");
  if (result.timedOut) process.stdout.write(`TIMEOUT after ${gate.timeoutSeconds ?? 1200}s\n`);
  results.push({ ...gate, exit: result.exit, markerFound, ok, seconds, log: logPath });
}

process.stdout.write("\n=== OPERATION CHEM closure summary ===\n");
for (const r of results) {
  process.stdout.write(`${r.name}: ${r.ok ? "PASS" : "FAIL"} (${r.marker})\n`);
}
const emitted = new Set(results.filter((r) => r.ok).map((r) => r.marker));
for (const marker of REQUIRED_MARKERS) {
  process.stdout.write(`${marker}: ${emitted.has(marker) ? "VERIFIED" : "MISSING"}\n`);
}
const all = REQUIRED_MARKERS.every((m) => emitted.has(m)) && results.every((r) => r.ok);
process.stdout.write(all ? "OPERATION_CHEM_CLOSURE_PASS\n" : "OPERATION_CHEM_CLOSURE_PARTIAL\n");
process.exitCode = all ? 0 : 1;
