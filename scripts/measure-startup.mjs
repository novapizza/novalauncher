// npm run measure [-- --runs N] [-- --exe path]
// Starts the release build with NOVALAUNCHER_MEASURE=1 and times it from spawn
// (process start) to the app's "first usable window" marker, printed once the
// catalog is painted and its controls work. The app then hides its window, as
// closing it would, and stays resident. Each further run starts the exe again
// and times until the resident window is shown and painted (a warm open).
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

const SETTLE_MS = 100; // let the window finish hiding before the next start
const env = { ...process.env, NOVALAUNCHER_MEASURE: "1" };
const startExe = (stdout) => spawn(values.exe, [], { env, stdio: ["ignore", stdout, "inherit"] });

// The resident app: its stdout carries one marker per painted (re)show.
const residentStarted = performance.now();
const resident = startExe("pipe");
let markers = 0;
let output = "";
let waiting = null; // { count, resolve, reject } until `count` markers are seen
let residentGone = null;
resident.stdout.setEncoding("utf8");
resident.stdout.on("data", (chunk) => {
  output += chunk;
  const lines = output.split("\n");
  output = lines.pop();
  markers += lines.filter((line) => line.trim() === READY_MARKER).length;
  if (waiting && markers >= waiting.count) waiting.resolve();
});
resident.on("error", (error) => {
  residentGone = error;
  waiting?.reject(error);
});
resident.on("exit", (code) => {
  residentGone ??= new Error(
    `app exited (code ${code}) before "${READY_MARKER}". Is novalauncher already running? Quit it from its tray icon first.`,
  );
  waiting?.reject(residentGone);
});

// Resolves with the time since `started` once `count` markers have been seen.
function markerCount(count, started) {
  return new Promise((resolve, reject) => {
    if (markers >= count) return resolve(performance.now() - started);
    if (residentGone) return reject(residentGone);
    const timer = setTimeout(() => reject(new Error(`no "${READY_MARKER}" within ${RUN_TIMEOUT_MS} ms`)), RUN_TIMEOUT_MS);
    waiting = {
      count,
      resolve: () => (clearTimeout(timer), (waiting = null), resolve(performance.now() - started)),
      reject: (error) => (clearTimeout(timer), (waiting = null), reject(error)),
    };
  });
}

// A second start hands over to the resident app and exits; wait for both so
// runs never overlap.
async function warmOpen() {
  const count = markers + 1;
  const started = performance.now();
  const second = startExe("ignore");
  const exited = new Promise((resolve, reject) => {
    second.on("error", reject);
    second.on("exit", resolve);
  });
  const elapsed = await markerCount(count, started);
  await exited;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  return elapsed;
}

const samples = [];
try {
  samples.push(await markerCount(1, residentStarted));
  for (let i = 1; i < runs; i++) samples.push(await warmOpen());
} catch (error) {
  console.error(`run ${samples.length + 1}: ${error.message}`);
  resident.kill();
  process.exit(1);
}
resident.kill();

const report = formatReport(
  { first: samples[0], warm: samples.length > 1 ? summarize(samples.slice(1)) : null },
  BUDGET,
);
console.log(`novalauncher startup: start -> first usable window; first run = new process, warm runs = resident window shown again (${values.exe})`);
console.log(report);
process.exit(report.includes("FAIL") ? 1 : 0);
