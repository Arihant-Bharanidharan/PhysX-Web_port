// Create the pack destination before invoking `npm pack`, which does not
// create a missing --pack-destination itself. Kept as a Node script so this
// behaves identically under cmd.exe, PowerShell, and POSIX shells.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "..");
const destination = path.resolve(packageRoot, "../../build/npm");
fs.mkdirSync(destination, { recursive: true });

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const result = spawnSync(npmCmd, ["pack", "--pack-destination", destination], {
  cwd: packageRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
