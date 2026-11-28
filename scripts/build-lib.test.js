import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { buildApp } from "./build-lib.js";

const repoRoot = join("repo");
const release = join(repoRoot, "src-tauri", "target", "release");

test("runs npm run build and returns the Windows exe path", () => {
  const calls = [];
  const run = (command, args) => (calls.push([command, ...args]), { status: 0 });

  const artifact = buildApp({ target: "win32", host: "win32", repoRoot, run, exists: () => true });

  assert.deepEqual(calls, [["npm", "run", "build"]]);
  assert.equal(artifact, join(release, "novalauncher.exe"));
});

test("returns the macOS binary path, which has no extension", () => {
  const artifact = buildApp({ target: "darwin", host: "darwin", repoRoot, run: () => ({ status: 0 }), exists: () => true });

  assert.equal(artifact, join(release, "novalauncher"));
});

test("refuses to build on another OS, without starting the build", () => {
  let ran = false;
  const run = () => ((ran = true), { status: 0 });

  assert.throws(
    () => buildApp({ target: "darwin", host: "win32", repoRoot, run, exists: () => true }),
    /builds the macOS app and must run on macOS \(this machine is win32\)/,
  );
  assert.equal(ran, false);
});

test("fails with the exit code when the build fails", () => {
  assert.throws(
    () => buildApp({ target: "win32", host: "win32", repoRoot, run: () => ({ status: 101 }), exists: () => true }),
    /Build failed: "npm run build" exited with code 101/,
  );
});

test("fails with the reason when the build cannot start", () => {
  const run = () => ({ status: null, error: new Error("spawn npm ENOENT") });

  assert.throws(
    () => buildApp({ target: "win32", host: "win32", repoRoot, run, exists: () => true }),
    /Build failed: could not start "npm run build": spawn npm ENOENT/,
  );
});

test("fails when the build succeeds but leaves no artifact", () => {
  const checked = [];
  const exists = (path) => (checked.push(path), false);

  assert.throws(
    () => buildApp({ target: "win32", host: "win32", repoRoot, run: () => ({ status: 0 }), exists }),
    (error) => error.message === `Build finished but no artifact was found at ${join(release, "novalauncher.exe")}.`,
  );
  assert.deepEqual(checked, [join(release, "novalauncher.exe")]);
});
