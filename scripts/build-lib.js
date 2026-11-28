import { join } from "node:path";

const OS_NAMES = { win32: "Windows", darwin: "macOS" };

// Builds the release app with the repo's own `npm run build` and returns the
// path of the built artifact. Throws with a readable message when the script
// runs on another OS, the build fails or no artifact is left. `run` starts a
// command and returns what spawnSync returns; `exists` checks a path.
export function buildApp({ target, host, repoRoot, run, exists }) {
  const os = OS_NAMES[target];
  if (host !== target) {
    throw new Error(`This script builds the ${os} app and must run on ${os} (this machine is ${host}).`);
  }
  const result = run("npm", ["run", "build"]);
  if (result.error) {
    throw new Error(`Build failed: could not start "npm run build": ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Build failed: "npm run build" exited with code ${result.status}.`);
  }
  const artifact = join(repoRoot, "src-tauri", "target", "release", target === "win32" ? "novalauncher.exe" : "novalauncher");
  if (!exists(artifact)) {
    throw new Error(`Build finished but no artifact was found at ${artifact}.`);
  }
  return artifact;
}
