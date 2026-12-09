import { test } from "node:test";
import assert from "node:assert/strict";
import { createInstaller, oneAtATime } from "./install.js";

// A promise the test settles by hand.
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

// The shell's invoke and event listen, with each install settled by the test.
function fakeShell() {
  const calls = [];
  const listens = [];
  let emit = () => assert.fail("no listener");
  return {
    calls,
    listens,
    emit: (payload) => emit({ payload }),
    invoke: (command, args) => {
      const d = deferred();
      calls.push({ command, args, ...d });
      return d.promise;
    },
    listen: async (event, handler) => {
      listens.push(event);
      emit = handler;
      return () => {};
    },
  };
}

function setup(overrides = {}) {
  const shell = fakeShell();
  const installed = [];
  const detections = [];
  let changes = 0;
  const installer = createInstaller({
    invoke: shell.invoke,
    listen: shell.listen,
    onChange: () => changes++,
    // The detection run after an install, settled by the test.
    onInstalled: (slug) => {
      installed.push(slug);
      const d = deferred();
      detections.push(d);
      return d.promise;
    },
    ...overrides,
  });
  return { shell, installer, installed, detections, changes: () => changes };
}

test("has no install state for a product that was never installed here", () => {
  const { installer } = setup();

  assert.deepEqual(installer.states(), {});
});

test("listens for progress, then asks the shell to install the product", async () => {
  const { shell, installer } = setup();

  installer.install("novapad");
  await tick();

  assert.deepEqual(shell.listens, ["install-progress"]);
  assert.equal(shell.calls.length, 1);
  assert.equal(shell.calls[0].command, "install_product");
  assert.deepEqual(shell.calls[0].args, { productId: "novapad" });
});

test("shows an indeterminate start at once, before the shell reports progress", () => {
  const { installer, changes } = setup();

  installer.install("novapad");

  assert.deepEqual(installer.states(), { novapad: { state: "starting", percent: null } });
  assert.ok(changes() >= 1);
});

test("follows the progress events of the running install", async () => {
  const { shell, installer } = setup();
  installer.install("novapad");
  await tick();

  shell.emit({ productId: "novapad", state: "downloading", percent: 42 });
  assert.deepEqual(installer.states().novapad, { state: "downloading", percent: 42 });

  shell.emit({ productId: "novapad", state: "downloading", percent: null });
  assert.deepEqual(installer.states().novapad, { state: "downloading", percent: null });

  shell.emit({ productId: "novapad", state: "verifying" });
  assert.deepEqual(installer.states().novapad, { state: "verifying", percent: null });

  shell.emit({ productId: "novapad", state: "installing" });
  assert.deepEqual(installer.states().novapad, { state: "installing", percent: null });
});

test("treats a percent that is not a whole number from 0 to 100 as unknown", async () => {
  const { shell, installer } = setup();
  installer.install("novapad");
  await tick();

  for (const percent of [101, -1, 4.5, "50", undefined]) {
    shell.emit({ productId: "novapad", state: "downloading", percent });
    assert.equal(installer.states().novapad.percent, null, `percent ${percent}`);
  }
});

test("ignores events for a product that is not being installed, or with an unknown state", async () => {
  const { shell, installer } = setup();
  installer.install("novapad");
  await tick();

  shell.emit({ productId: "lumia", state: "downloading", percent: 10 });
  shell.emit({ productId: "novapad", state: "exploding" });
  shell.emit(null);
  shell.emit("downloading");

  assert.deepEqual(installer.states(), { novapad: { state: "starting", percent: null } });
});

test("shows success and refreshes installed-app detection once the install resolves", async () => {
  const { shell, installer, installed } = setup();
  installer.install("novapad");
  await tick();

  shell.emit({ productId: "novapad", state: "done" });
  assert.deepEqual(installed, [], "detection waits for the command to finish");
  shell.calls[0].resolve();
  await tick();

  assert.deepEqual(installer.states().novapad, { state: "done" });
  assert.deepEqual(installed, ["novapad"]);
});

test("marks every state of an update as an update, so the card can word it as one", async () => {
  const { shell, installer } = setup();
  installer.install("novapad", { update: true });
  assert.deepEqual(installer.states().novapad, { state: "starting", percent: null, update: true });
  await tick();

  shell.emit({ productId: "novapad", state: "downloading", percent: 42 });
  assert.deepEqual(installer.states().novapad, { state: "downloading", percent: 42, update: true });
  shell.calls[0].reject("download failed: HTTP 404");
  await tick();
  assert.deepEqual(installer.states().novapad, { state: "error", message: "download failed: HTTP 404", update: true });

  installer.install("novapad", { update: true });
  await tick();
  shell.calls[1].resolve();
  await tick();
  assert.deepEqual(installer.states().novapad, { state: "done", update: true });
});

test("a first install that follows an update is not marked as an update", async () => {
  const { shell, installer } = setup();
  installer.install("novapad", { update: true });
  await tick();
  shell.calls[0].reject("failed");
  await tick();

  installer.install("novapad");

  assert.deepEqual(installer.states().novapad, { state: "starting", percent: null });
});

test("shows the shell's error message when the install fails", async () => {
  const { shell, installer, installed } = setup();
  installer.install("novapad");
  await tick();

  shell.emit({ productId: "novapad", state: "error", message: "download failed: HTTP 404" });
  shell.calls[0].reject("download failed: HTTP 404");
  await tick();

  assert.deepEqual(installer.states().novapad, { state: "error", message: "download failed: HTTP 404" });
  assert.deepEqual(installed, []);
});

test("says the install failed when the shell gives no message", async () => {
  const { shell, installer } = setup();
  installer.install("novapad");
  await tick();

  shell.calls[0].reject("");
  await tick();

  assert.deepEqual(installer.states().novapad, { state: "error", message: "Install failed." });
});

test("shows the message of an Error the shell rejects with", async () => {
  const { shell, installer } = setup();
  installer.install("novapad");
  await tick();

  shell.calls[0].reject(new Error("install stopped unexpectedly"));
  await tick();

  assert.equal(installer.states().novapad.message, "install stopped unexpectedly");
});

// NOV-205: the engine rejects with { kind, exitCode, message } when the
// installer ended with 0xC0000005, which security software probably caused.
const BLOCKED_MESSAGE =
  "NovaPad-Setup-1.7.0.exe: the installer was stopped with exit code 0xC0000005; Windows security software (SmartScreen or Defender) probably blocked it";

test("keeps the blocked-by-security kind and exit code the shell rejects with", async () => {
  const { shell, installer, installed } = setup();
  installer.install("novapad");
  await tick();

  shell.calls[0].reject({ kind: "blocked-by-security", exitCode: "0xC0000005", message: BLOCKED_MESSAGE });
  await tick();

  assert.deepEqual(installer.states().novapad, {
    state: "error",
    message: BLOCKED_MESSAGE,
    kind: "blocked-by-security",
    exitCode: "0xC0000005",
  });
  assert.deepEqual(installed, []);
});

test("keeps only the message of a rejection with an unknown kind or a malformed exit code", async () => {
  for (const rejection of [
    { kind: "something-else", exitCode: "0xC0000005", message: "boom" },
    { kind: "blocked-by-security", exitCode: "<b>5</b>", message: "boom" },
    { kind: "blocked-by-security", message: "boom" },
  ]) {
    const { shell, installer } = setup();
    installer.install("novapad");
    await tick();

    shell.calls[0].reject(rejection);
    await tick();

    assert.deepEqual(installer.states().novapad, { state: "error", message: "boom" }, JSON.stringify(rejection));
  }
});

test("does not start a second install of a product while one runs", async () => {
  const { shell, installer } = setup();

  installer.install("novapad");
  installer.install("novapad");
  await tick();
  installer.install("novapad");
  await tick();

  assert.equal(shell.calls.length, 1);
});

test("retries after a failure, starting over from an indeterminate state", async () => {
  const { shell, installer, installed } = setup();
  installer.install("novapad");
  await tick();
  shell.calls[0].reject("download failed: timed out");
  await tick();

  installer.install("novapad");
  assert.deepEqual(installer.states().novapad, { state: "starting", percent: null });
  await tick();
  shell.emit({ productId: "novapad", state: "downloading", percent: 5 });
  assert.deepEqual(installer.states().novapad, { state: "downloading", percent: 5 });
  shell.calls[1].resolve();
  await tick();

  assert.equal(shell.calls.length, 2);
  assert.deepEqual(installer.states().novapad, { state: "done" });
  assert.deepEqual(installed, ["novapad"]);
});

test("shows success only until detection has run, then leaves the card to the detected state", async () => {
  const { shell, installer, detections, changes } = setup();
  installer.install("novapad");
  await tick();
  shell.calls[0].resolve();
  await tick();
  assert.deepEqual(installer.states().novapad, { state: "done" }, "success while detection runs");

  const before = changes();
  detections[0].resolve();
  await tick();

  assert.deepEqual(installer.states(), {});
  assert.ok(changes() > before, "redrawn without the success state");
});

test("leaves the card to the detected state even when detection after an install fails", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { shell, installer, detections } = setup();
  installer.install("novapad");
  await tick();
  shell.calls[0].resolve();
  await tick();

  detections[0].reject(new Error("registry unreadable"));
  await tick();

  assert.deepEqual(installer.states(), {});
  assert.equal(logged.mock.callCount(), 1);
});

test("offers Install again after success once detection no longer finds the app", async () => {
  const { shell, installer, detections } = setup();
  installer.install("novapad");
  await tick();
  shell.calls[0].resolve();
  await tick();
  detections[0].resolve();
  await tick();

  installer.install("novapad");
  await tick();

  assert.equal(shell.calls.length, 2);
});

test("listens for progress only once across installs", async () => {
  const { shell, installer } = setup();
  installer.install("novapad");
  installer.install("lumia");
  await tick();

  assert.deepEqual(shell.listens, ["install-progress"]);
  assert.equal(shell.calls.length, 2);
});

test("still installs, without progress, when progress events cannot be listened to", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const shell = fakeShell();
  const installer = createInstaller({
    invoke: shell.invoke,
    listen: async () => {
      throw new Error("event plugin missing");
    },
    onChange: () => {},
    onInstalled: () => {},
  });

  installer.install("novapad");
  await tick();

  assert.equal(shell.calls.length, 1);
  assert.deepEqual(installer.states().novapad, { state: "starting", percent: null });
  assert.equal(logged.mock.callCount(), 1);
});

// NOV-104: bytes, speed, pause, resume and cancel (engine contract from NOV-103).

async function downloading(slug = "novapad", options) {
  const ctx = setup();
  ctx.installer.install(slug, options);
  await tick();
  return ctx;
}

test("keeps the bytes done, total and speed the engine reports while downloading", async () => {
  const { shell, installer } = await downloading();

  shell.emit({ productId: "novapad", state: "downloading", percent: 68, downloadedBytes: 14_200_000, totalBytes: 21_000_000, bytesPerSecond: 4_800_000 });

  assert.deepEqual(installer.states().novapad, {
    state: "downloading",
    percent: 68,
    downloadedBytes: 14_200_000,
    totalBytes: 21_000_000,
    bytesPerSecond: 4_800_000,
    speeds: [4_800_000],
  });
});

test("treats a total or speed the engine does not know as unknown", async () => {
  const { shell, installer } = await downloading();

  shell.emit({ productId: "novapad", state: "downloading", percent: null, downloadedBytes: 1000, totalBytes: null, bytesPerSecond: null });

  assert.deepEqual(installer.states().novapad, {
    state: "downloading",
    percent: null,
    downloadedBytes: 1000,
    totalBytes: null,
    bytesPerSecond: null,
  });
});

test("ignores byte counts and speeds that are not non-negative numbers", async () => {
  const { shell, installer } = await downloading();

  for (const bad of [-1, "5", Number.NaN, Infinity, undefined]) {
    shell.emit({ productId: "novapad", state: "downloading", percent: 1, downloadedBytes: bad, totalBytes: bad, bytesPerSecond: bad });
    assert.deepEqual(installer.states().novapad, { state: "downloading", percent: 1 }, `value ${bad}`);
  }
  shell.emit({ productId: "novapad", state: "downloading", percent: 1, downloadedBytes: 10, totalBytes: -5, bytesPerSecond: "fast" });
  assert.deepEqual(installer.states().novapad, { state: "downloading", percent: 1, downloadedBytes: 10, totalBytes: null, bytesPerSecond: null });
});

test("keeps the last twelve speeds for the speed graph, starting afresh with each install", async () => {
  const { shell, installer } = await downloading();

  for (let i = 1; i <= 14; i++) {
    shell.emit({ productId: "novapad", state: "downloading", percent: i, downloadedBytes: i, totalBytes: 100, bytesPerSecond: i * 1000 });
  }
  assert.deepEqual(installer.states().novapad.speeds, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((i) => i * 1000));

  shell.calls[0].reject("download failed");
  await tick();
  installer.install("novapad");
  await tick();
  shell.emit({ productId: "novapad", state: "downloading", percent: 1, downloadedBytes: 1, totalBytes: 100, bytesPerSecond: 500 });
  assert.deepEqual(installer.states().novapad.speeds, [500]);
});

test("an install that has ended keeps no speeds", async () => {
  const { shell, installer } = await downloading();
  shell.emit({ productId: "novapad", state: "downloading", percent: 1, downloadedBytes: 1, totalBytes: 100, bytesPerSecond: 500 });

  shell.calls[0].reject("download failed");
  await tick();

  assert.deepEqual(installer.states().novapad, { state: "error", message: "download failed" });
});

test("shows a paused install with the progress it had, and no speed", async () => {
  const { shell, installer } = await downloading("novapad", { update: true });
  shell.emit({ productId: "novapad", state: "downloading", percent: 40, downloadedBytes: 40, totalBytes: 100, bytesPerSecond: 10 });

  shell.emit({ productId: "novapad", state: "paused" });

  assert.deepEqual(installer.states().novapad, {
    state: "paused",
    percent: 40,
    downloadedBytes: 40,
    totalBytes: 100,
    bytesPerSecond: null,
    speeds: [10],
    update: true,
  });
});

test("pause asks the engine to pause the product's install", async () => {
  const { shell, installer } = await downloading();

  const paused = installer.pause("novapad");
  assert.deepEqual(shell.calls[1], { ...shell.calls[1], command: "pause_install", args: { productId: "novapad" } });
  shell.calls[1].resolve();

  await paused;
});

test("pause and cancel pass on the engine's refusal, and the install carries on", async () => {
  const { shell, installer } = await downloading();
  shell.emit({ productId: "novapad", state: "installing" });

  const paused = installer.pause("novapad");
  shell.calls[1].reject("novapad is already running its installer; it can no longer be paused or cancelled");
  await assert.rejects(paused, /already running its installer/);
  const cancelled = installer.cancel("novapad");
  shell.calls[2].reject("novapad is already running its installer");
  await assert.rejects(cancelled, /already running its installer/);

  assert.deepEqual(installer.states().novapad, { state: "installing", percent: null });
});

test("resume asks the engine to carry on, and shows the download again with its progress", async () => {
  const { shell, installer } = await downloading();
  shell.emit({ productId: "novapad", state: "downloading", percent: 40, downloadedBytes: 40, totalBytes: 100, bytesPerSecond: 10 });
  shell.emit({ productId: "novapad", state: "paused" });

  const resumed = installer.resume("novapad");
  assert.equal(shell.calls[1].command, "resume_install");
  assert.deepEqual(shell.calls[1].args, { productId: "novapad" });
  assert.equal(installer.states().novapad.state, "paused", "still paused until the engine accepts");
  shell.calls[1].resolve();
  await resumed;

  assert.deepEqual(installer.states().novapad, {
    state: "downloading",
    percent: 40,
    downloadedBytes: 40,
    totalBytes: 100,
    bytesPerSecond: null,
    speeds: [10],
  });
});

test("a refused resume leaves the install paused and passes the refusal on", async () => {
  const { shell, installer } = await downloading();
  shell.emit({ productId: "novapad", state: "paused" });

  const resumed = installer.resume("novapad");
  shell.calls[1].reject("novapad is not being installed");

  await assert.rejects(resumed, /not being installed/);
  assert.equal(installer.states().novapad.state, "paused");
});

// Cancelled, not removed: auto-update starts only apps with no state, so a
// cancelled update is not started again behind the user's back.
test("cancel asks the engine to cancel, and the install ends as cancelled, not failed", async () => {
  const { shell, installer, installed } = await downloading("novapad", { update: true });

  const cancelled = installer.cancel("novapad");
  assert.equal(shell.calls[1].command, "cancel_install");
  assert.deepEqual(shell.calls[1].args, { productId: "novapad" });
  shell.calls[1].resolve();
  await cancelled;
  shell.calls[0].reject("the install was cancelled; the download was deleted");
  await tick();

  assert.deepEqual(installer.states(), { novapad: { state: "cancelled", update: true } });
  assert.deepEqual(installed, [], "nothing was installed, so detection is not asked");
});

test("an install that ends after the engine's cancelled event ends as cancelled", async () => {
  const { shell, installer } = await downloading();

  shell.emit({ productId: "novapad", state: "cancelled" });
  shell.calls[0].reject("the install was cancelled; the download was deleted");
  await tick();

  assert.deepEqual(installer.states(), { novapad: { state: "cancelled" } });
});

test("a cancel the engine accepted does not hide the failure of a later install", async () => {
  const { shell, installer } = await downloading();
  const cancelled = installer.cancel("novapad");
  shell.calls[1].resolve();
  await cancelled;
  shell.calls[0].reject("the install was cancelled; the download was deleted");
  await tick();

  installer.install("novapad");
  await tick();
  shell.calls[2].reject("download failed: HTTP 404");
  await tick();

  assert.deepEqual(installer.states().novapad, { state: "error", message: "download failed: HTTP 404" });
});

test("runs a task once more when it is asked for again while it runs", async () => {
  const runs = [];
  const run = oneAtATime(async () => {
    const d = deferred();
    runs.push(d);
    await d.promise;
  });

  const first = run();
  run();
  run();
  assert.equal(runs.length, 1, "no overlap");
  runs[0].resolve();
  await tick();
  assert.equal(runs.length, 2, "the asks made while running become one more run");
  runs[1].resolve();
  await first;
  await tick();

  assert.equal(runs.length, 2);
});

test("keeps running later asks after a failed run", async () => {
  let runs = 0;
  const run = oneAtATime(async () => {
    runs++;
    throw new Error("registry unreadable");
  });

  await assert.rejects(run(), /registry unreadable/);
  await assert.rejects(run(), /registry unreadable/);

  assert.equal(runs, 2);
});
