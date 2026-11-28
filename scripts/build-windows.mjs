// npm run build:windows: builds the Windows app with `npm run build` and prints
// the path of the built novalauncher.exe. Exits 1 with a message when it runs
// on another OS, the build fails or no exe is found.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./build-lib.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
// npm is npm.cmd on Windows, which only starts through a shell. The command is fixed text.
const run = (command, args) => spawnSync([command, ...args].join(" "), { cwd: repoRoot, stdio: "inherit", shell: true });

try {
  const artifact = buildApp({ target: "win32", host: process.platform, repoRoot, run, exists: existsSync });
  console.log(`Built the Windows app: ${artifact}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
