import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryRoot = mkdtempSync(join(packageRoot, ".simple-api-gate-"));
const children = [
  "verify-node-wasm.mjs",
  "verify-simple-extended.mjs",
  "verify-simple-materials-filter.mjs",
  "verify-simple-compound.mjs",
  "verify-simple-joints.mjs",
];

let failed = false;
try {
  process.env.TEMP = temporaryRoot;
  process.env.TMP = temporaryRoot;
  process.env.npm_config_cache = join(temporaryRoot, "npm-cache");
  for (const script of children) {
    console.log(`\n=== ${script} ===`);
    const result = spawnSync(process.execPath, [join(packageRoot, "scripts", script)], {
      cwd: packageRoot,
      env: process.env,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      failed = true;
      break;
    }
  }
} finally {
  const safeRoot = `${packageRoot}${process.platform === "win32" ? "\\" : "/"}`;
  if (!temporaryRoot.startsWith(safeRoot)) throw new Error("refusing to remove gate temp outside package workspace");
  rmSync(temporaryRoot, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log("\nPHYSX_SIMPLE_API_COMPLETE_PASS");
console.log("Scope: packaged scalar C1 fixtures plus auto-selected Node WASM; WebGPU/native parity is not claimed.");
