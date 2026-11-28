// npm run build:macos: builds the macOS app with `npm run build` and prints
// the path of the built novalauncher binary. Exits 1 with a message when it
// runs on another OS, the build fails or no binary is found.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./build-lib.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (command, args) => spawnSync(command, args, { cwd: repoRoot, stdio: "inherit" });

try {
  const artifact = buildApp({ target: "darwin", host: process.platform, repoRoot, run, exists: existsSync });
  console.log(`Built the macOS app: ${artifact}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
