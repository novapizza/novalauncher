// Pending-update count on the taskbar (Windows) and Dock (macOS) icon (NOV-149).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBadgeSync, overlayText } from "./badge.js";

test("NOV-149: no pending update draws no taskbar badge", () => {
  assert.equal(overlayText(0), null);
});

test("NOV-149: one to nine pending updates draw that digit", () => {
  assert.deepEqual([1, 2, 5, 9].map(overlayText), ["1", "2", "5", "9"]);
});

test("NOV-149: ten or more pending updates draw 9+, as two digits do not fit 16 px", () => {
  assert.deepEqual([10, 11, 250].map(overlayText), ["9+", "9+", "9+"]);
});

function recordingBadge({ fail = false } = {}) {
  const sent = [];
  const errors = [];
  const badge = createBadgeSync({
    send: async (count) => {
      sent.push(count);
      if (fail) throw new Error("shell refused");
    },
    onError: (error) => errors.push(error.message),
  });
  return { badge, sent, errors };
}

test("NOV-149: once ready, a new pending-update count is sent to the shell, zero included", () => {
  const { badge, sent } = recordingBadge();
  badge.ready();
  badge.show(3);
  badge.show(0);
  assert.deepEqual(sent, [0, 3, 0]);
});

test("NOV-149: the same count is not sent again, so typing in search never reaches the shell", () => {
  const { badge, sent } = recordingBadge();
  badge.ready();
  badge.show(2);
  badge.show(2);
  badge.show(2);
  assert.deepEqual(sent, [0, 2]);
});

test("NOV-149: before the startup check ends nothing is sent; ready sends the count found by then", () => {
  const { badge, sent } = recordingBadge();
  badge.show(4); // cached count at first paint
  badge.show(1);
  assert.deepEqual(sent, []);
  badge.ready();
  assert.deepEqual(sent, [1]);
});

test("NOV-149: resend sends the last count again, when the window comes back", () => {
  const { badge, sent } = recordingBadge();
  badge.resend();
  assert.deepEqual(sent, [], "not before ready");
  badge.ready();
  badge.show(2);
  badge.resend();
  assert.deepEqual(sent, [0, 2, 2]);
});

test("NOV-149: a badge the shell refuses is reported, and the same count is tried again", async () => {
  const { badge, sent, errors } = recordingBadge({ fail: true });
  badge.ready();
  badge.show(3);
  await new Promise((resolve) => setImmediate(resolve));
  badge.show(3);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [0, 3, 3]);
  assert.deepEqual(errors, ["shell refused", "shell refused", "shell refused"]);
});
