import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLauncherUpdate, createLauncherUpdates, launcherUpdateNotice } from "./selfupdate.js";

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

// ---- NOV-162: the UI's view of the self-update state ----

// A fake shell: answers each command from `answers` (a value or a function),
// records the calls, and lets a test send launcher-update events.
function fakeShell(answers = {}) {
  const calls = [];
  const listeners = {};
  return {
    calls,
    invoke: async (command, args) => {
      calls.push(command);
      const answer = answers[command];
      return typeof answer === "function" ? answer(args) : answer;
    },
    listen: async (event, handler) => {
      listeners[event] = handler;
      return () => delete listeners[event];
    },
    emit: (event, payload) => listeners[event]?.({ event, payload }),
    listening: (event) => Boolean(listeners[event]),
  };
}

const idle = { state: "idle", currentVersion: "0.1.0" };
const available = { state: "available", currentVersion: "0.1.0", version: "0.2.0", notes: "Faster start" };

test("NOV-162: start listens for launcher-update, reads the state, then checks", async () => {
  const shell = fakeShell({ launcher_update_state: idle, check_launcher_update: idle });
  const updates = createLauncherUpdates({ ...shell, log: () => assert.fail("nothing to log"), onChange: () => {} });

  assert.equal(updates.state(), null, "nothing is known before start");
  await updates.start();

  assert.ok(shell.listening("launcher-update"));
  assert.deepEqual(shell.calls, ["launcher_update_state", "check_launcher_update"]);
  assert.deepEqual(updates.state(), idle);
});

test("NOV-162: each launcher-update event becomes the state and redraws", async () => {
  const shell = fakeShell({ launcher_update_state: idle, check_launcher_update: idle });
  let changes = 0;
  const updates = createLauncherUpdates({ ...shell, log: () => {}, onChange: () => changes++ });
  await updates.start();
  changes = 0;

  shell.emit("launcher-update", available);
  assert.deepEqual(updates.state(), available);
  shell.emit("launcher-update", { state: "downloading", currentVersion: "0.1.0", version: "0.2.0", percent: 42 });
  assert.equal(updates.state().percent, 42);
  assert.equal(changes, 2);
});

test("NOV-162: a malformed or unknown event is ignored", async () => {
  const shell = fakeShell({ launcher_update_state: available, check_launcher_update: available });
  let changes = 0;
  const updates = createLauncherUpdates({ ...shell, log: () => {}, onChange: () => changes++ });
  await updates.start();
  changes = 0;

  for (const payload of [null, "ready", {}, { state: 3 }, { state: "exploded" }]) shell.emit("launcher-update", payload);

  assert.deepEqual(updates.state(), available);
  assert.equal(changes, 0);
});

test("NOV-162: while listening, the state comes from events, not from the check's answer", async () => {
  // Events and command answers travel apart; the events are the ordered ones.
  // The check's answer (an older "checking") arrives after the newer event.
  const shell = fakeShell({ launcher_update_state: idle, check_launcher_update: { state: "checking", currentVersion: "0.1.0" } });
  const updates = createLauncherUpdates({ ...shell, log: () => {}, onChange: () => {} });
  await updates.start();

  shell.emit("launcher-update", available);
  await updates.check();

  assert.deepEqual(updates.state(), available);
});

test("NOV-162: the Check for updates action asks the shell to check again", async () => {
  const shell = fakeShell({ launcher_update_state: idle, check_launcher_update: idle });
  const updates = createLauncherUpdates({ ...shell, log: () => {}, onChange: () => {} });
  await updates.start();
  shell.calls.length = 0;

  await updates.check();

  assert.deepEqual(shell.calls, ["check_launcher_update"]);
});

test("NOV-162: when events cannot be listened to, it is logged and the check's answer is the state", async () => {
  const logged = [];
  const shell = fakeShell({ launcher_update_state: idle, check_launcher_update: available });
  shell.listen = async () => {
    throw new Error("no event permission");
  };
  const updates = createLauncherUpdates({ ...shell, log: (...args) => logged.push(args), onChange: () => {} });

  await updates.start();

  assert.match(String(logged[0]?.[0]), /could not listen for launcher updates/);
  assert.deepEqual(updates.state(), available);
});

test("NOV-162: a failed read of the state is logged and the check still runs", async () => {
  const logged = [];
  const shell = fakeShell({
    launcher_update_state: () => {
      throw new Error("the shell went away");
    },
    check_launcher_update: idle,
  });
  const updates = createLauncherUpdates({ ...shell, log: (...args) => logged.push(args), onChange: () => {} });

  await updates.start();

  assert.match(String(logged[0]?.[0]), /could not read the launcher update state/);
  assert.deepEqual(shell.calls, ["launcher_update_state", "check_launcher_update"]);
});

test("NOV-162: Install update downloads and Restart to update installs, through the shell", async () => {
  const shell = fakeShell({ launcher_update_state: idle, check_launcher_update: idle });
  const updates = createLauncherUpdates({ ...shell, log: () => {}, onChange: () => {} });

  await updates.download();
  await updates.install();

  assert.deepEqual(shell.calls, ["download_launcher_update", "install_launcher_update"]);
});

test("NOV-162: a refused download or install rejects with the shell's message, for the caller to show", async () => {
  const refuse = (message) => () => Promise.reject(message);
  const shell = fakeShell({
    download_launcher_update: refuse("No launcher update to install. Check for updates first."),
    install_launcher_update: refuse("A Nova app is installing. Install the launcher update once it has finished."),
  });
  const updates = createLauncherUpdates({ ...shell, log: () => {}, onChange: () => {} });

  await assert.rejects(updates.download(), (error) => /Check for updates first/.test(String(error)));
  await assert.rejects(updates.install(), (error) => /A Nova app is installing/.test(String(error)));
});

test("NOV-162: the top bar notice words each state that needs the user", () => {
  const at = (extra) => ({ currentVersion: "0.1.0", version: "0.2.0", ...extra });
  assert.equal(launcherUpdateNotice(at({ state: "available", notes: null })), "Update available v0.2.0");
  assert.equal(launcherUpdateNotice(at({ state: "downloading", percent: 42 })), "Downloading update 42%");
  assert.equal(launcherUpdateNotice(at({ state: "downloading", percent: null })), "Downloading update…");
  assert.equal(launcherUpdateNotice(at({ state: "ready" })), "Restart to update");
  assert.equal(launcherUpdateNotice(at({ state: "installing" })), "Installing update…");
});

test("NOV-162: no top bar notice when nothing waits on the user, errors included", () => {
  assert.equal(launcherUpdateNotice(null), null);
  for (const state of ["unconfigured", "idle", "checking", "upToDate", "error"]) {
    assert.equal(launcherUpdateNotice({ state, currentVersion: "0.1.0", message: "offline" }), null, state);
  }
});
