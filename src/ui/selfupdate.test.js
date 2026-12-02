import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLauncherUpdate } from "./selfupdate.js";

test("asks the shell to check for a launcher update and resolves with its state", async () => {
  const calls = [];
  const state = { state: "available", currentVersion: "0.1.0", version: "0.2.0", notes: "Faster start" };
  const invoke = async (command, args) => (calls.push([command, args]), state);

  assert.deepEqual(await checkLauncherUpdate({ invoke, log: () => assert.fail("nothing to log") }), state);
  assert.deepEqual(calls, [["check_launcher_update", undefined]]);
});

test("a failed check is logged and resolves to null, never rejects", async () => {
  const logged = [];
  const invoke = async () => {
    throw new Error("the shell went away");
  };

  assert.equal(await checkLauncherUpdate({ invoke, log: (...args) => logged.push(args) }), null);
  assert.equal(logged.length, 1);
  assert.match(String(logged[0][0]), /launcher update check failed/);
});

test("a shell that throws at once is handled the same", async () => {
  const invoke = () => {
    throw new Error("no IPC");
  };

  assert.equal(await checkLauncherUpdate({ invoke, log: () => {} }), null);
});

test("outside the shell (no state returned) resolves to null", async () => {
  assert.equal(await checkLauncherUpdate({ invoke: async () => undefined, log: () => {} }), null);
});
