// npm run measure [-- --runs N] [-- --exe path]
// Starts the release build N times with NOVALAUNCHER_MEASURE=1 and times each
// run from spawn (process start) to the app's "first usable window" marker,
// printed once the catalog is painted and its controls work.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatReport, READY_MARKER, summarize } from "./measure-lib.js";

// Proposed targets from NOV-004 rec. 9 (not yet confirmed by a human).
const BUDGET = { firstMs: 1000, warmP95Ms: 200 };
const RUN_TIMEOUT_MS = 20_000;

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const defaultExe = join(repoRoot, "src-tauri", "target", "release", process.platform === "win32" ? "novalauncher.exe" : "novalauncher");
const { values } = parseArgs({ options: { runs: { type: "string", default: "10" }, exe: { type: "string", default: defaultExe } } });

const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
  console.error(`--runs must be a whole number from 1 to 100, got "${values.runs}"`);
  process.exit(2);
}
if (!existsSync(values.exe)) {
  console.error(`No app build at ${values.exe}. Build it first: npm run build`);
  process.exit(2);
}

function measureOnce() {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(values.exe, [], {
      env: { ...process.env, NOVALAUNCHER_MEASURE: "1" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let elapsed = null;
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`no "${READY_MARKER}" within ${RUN_TIMEOUT_MS} ms`));
    }, RUN_TIMEOUT_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (elapsed === null && output.includes(READY_MARKER)) elapsed = performance.now() - started;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    // Wait for the exit so runs never overlap.
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (elapsed === null) reject(new Error(`app exited (code ${code}) before "${READY_MARKER}"`));
      else resolve(elapsed);
    });
  });
}

const samples = [];
for (let i = 0; i < runs; i++) {
  try {
    samples.push(await measureOnce());
  } catch (error) {
    console.error(`run ${i + 1}: ${error.message}`);
    process.exit(1);
  }
}

const report = formatReport(
  { first: samples[0], warm: samples.length > 1 ? summarize(samples.slice(1)) : null },
  BUDGET,
);
console.log(`novalauncher startup: process start -> first usable window (${values.exe})`);
console.log(report);
process.exit(report.includes("FAIL") ? 1 : 0);
