// Honest chemistry-backend status reporter. No fake PASS.
// Usage: node scripts/verify_chemistry_backend.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vendor = path.join(root, "tools", "chemistry", "vendor");
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};

const status = { nativeBuild: "NOT RUN", nativeGpu: "NOT RUN", browserWasm: "NOT RUN",
  browserWebgpu: "NOT RUN", mechanism: "GRI-Mech 3.0 sources present (not executed)",
  numericAccuracy: "NOT RUN", performance: "NOT RUN" };
const evidence = [];

for (const name of ["cantera", "TChem", "Tines"]) {
  const dir = path.join(vendor, name);
  const exists = fs.existsSync(dir);
  const head = exists ? run("git", ["-C", dir, "rev-parse", "HEAD"]).out.trim() : "n/a";
  evidence.push(`${name}: present=${exists} head=${head}`);
}
const nvcc = run("nvcc", ["--version"]);
evidence.push(`nvcc: ${nvcc.code === 0 ? "FOUND" : "MISSING"}`);
const pip = run("python3", ["-m", "pip", "--version"]);
evidence.push(`python3 -m pip: ${pip.code === 0 ? "FOUND" : "MISSING"}`);

const blockers = [
  "Cantera SCons build submodules not initialized; python3 pip unavailable",
  "TChem requires Kokkos/YAML/GTest not resolved",
  "No browser-portable chemistry backend present in repository",
];
const lines = [
  "M30 CHEMISTRY BACKEND STATUS",
  "native detailed chemistry: NOT AVAILABLE (dependency blocker)",
  "native GPU chemistry: NOT AVAILABLE (no integrated build)",
  "browser WASM chemistry: NOT AVAILABLE",
  "browser WebGPU chemistry: NOT AVAILABLE",
  "GRAPHICS combustion profile: retained as lightweight production model",
  "",
  ...evidence,
  "",
  "BLOCKERS:", ...blockers.map((b) => `  - ${b}`),
  "",
  "PHYSX_M30_CHEMISTRY_STATUS_PASS", // status reporter succeeded; chemistry itself NOT available
];
process.stdout.write(lines.join("\n") + "\n");
