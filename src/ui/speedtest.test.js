// NOV-145: the idle Bandwidth figure, from a cached Cloudflare speed test.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SPEED_TEST_CACHE_MS,
  SPEED_TEST_RETRY_MS,
  SPEED_TEST_URL,
  createSpeedTest,
  measureLineSpeed,
} from "./speedtest.js";

const MINUTE = 60_000;

// A measure stand-in: each call waits until the test settles it.
function fakeMeasure() {
  const calls = [];
  const measure = (options) =>
    new Promise((resolve, reject) => {
      calls.push({ resolve, reject, options });
      options?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  return { measure, calls };
}

function speedTest(overrides = {}) {
  let time = 1_000_000;
  const clock = { now: () => time, advance: (ms) => (time += ms) };
  const { measure, calls } = fakeMeasure();
  const changes = [];
  const tester = createSpeedTest({ measure, now: clock.now, onChange: () => changes.push(tester.state()), ...overrides });
  return { tester, clock, calls, changes };
}

test("the cache window is 10 minutes, kept as one named constant", () => {
  assert.equal(SPEED_TEST_CACHE_MS, 10 * MINUTE);
});

test("the speed test downloads from speed.cloudflare.com", () => {
  assert.match(SPEED_TEST_URL, /^https:\/\/speed\.cloudflare\.com\/__down\?bytes=\d+$/);
});

test("before the first check nothing is measured yet", () => {
  const { tester, calls } = speedTest();
  assert.deepEqual(tester.state(), { status: "pending", bytesPerSecond: null, offline: false });
  assert.equal(calls.length, 0);
});

test("a check runs one test, says testing, then keeps the measured figure", async () => {
  const { tester, calls } = speedTest();
  const done = tester.check();
  assert.equal(tester.state().status, "testing");
  assert.equal(calls.length, 1);
  calls[0].resolve(52_300_000);
  await done;
  assert.deepEqual(tester.state(), { status: "ok", bytesPerSecond: 52_300_000, offline: false });
});

test("a second check inside the cache window reuses the cached figure without a new test", async () => {
  const { tester, clock, calls } = speedTest();
  const first = tester.check();
  calls[0].resolve(52_300_000);
  await first;
  clock.advance(SPEED_TEST_CACHE_MS - 1);
  await tester.check();
  assert.equal(calls.length, 1);
  assert.equal(tester.state().bytesPerSecond, 52_300_000);
});

test("once the cache window has passed, the next check runs a new test", async () => {
  const { tester, clock, calls } = speedTest();
  const first = tester.check();
  calls[0].resolve(52_300_000);
  await first;
  clock.advance(SPEED_TEST_CACHE_MS);
  const second = tester.check();
  assert.equal(calls.length, 2);
  // While re-testing, the expired figure is still shown.
  assert.deepEqual(tester.state(), { status: "testing", bytesPerSecond: 52_300_000, offline: false });
  calls[1].resolve(8_000_000);
  await second;
  assert.deepEqual(tester.state(), { status: "ok", bytesPerSecond: 8_000_000, offline: false });
});

test("checks while a test runs share it: tests never overlap", async () => {
  const { tester, calls } = speedTest();
  const a = tester.check();
  const b = tester.check();
  assert.equal(calls.length, 1);
  calls[0].resolve(1_000_000);
  await Promise.all([a, b]);
  assert.equal(tester.state().status, "ok");
});

test("an unreachable or timed-out test fails safely: status failed, not a throw", async () => {
  const { tester, calls } = speedTest();
  const done = tester.check();
  calls[0].reject(new TypeError("Failed to fetch"));
  await assert.doesNotReject(done);
  assert.deepEqual(tester.state(), { status: "failed", bytesPerSecond: null, offline: false });
});

test("offline: no test is run and the state says offline", async () => {
  const { tester, calls } = speedTest({ isOnline: () => false });
  await tester.check();
  assert.equal(calls.length, 0);
  assert.deepEqual(tester.state(), { status: "failed", bytesPerSecond: null, offline: true });
});

test("a failed re-test keeps the last good figure, marked failed (stale)", async () => {
  const { tester, clock, calls } = speedTest();
  const first = tester.check();
  calls[0].resolve(52_300_000);
  await first;
  clock.advance(SPEED_TEST_CACHE_MS);
  const second = tester.check();
  calls[1].reject(new Error("speed test: no answer within 15s"));
  await second;
  assert.deepEqual(tester.state(), { status: "failed", bytesPerSecond: 52_300_000, offline: false });
});

test("after a failure, a new test waits for the retry interval", async () => {
  const { tester, clock, calls } = speedTest();
  const first = tester.check();
  calls[0].reject(new TypeError("Failed to fetch"));
  await first;
  clock.advance(SPEED_TEST_RETRY_MS - 1);
  await tester.check();
  assert.equal(calls.length, 1);
  clock.advance(1);
  tester.check();
  assert.equal(calls.length, 2);
});

test("no test starts while a download is active", async () => {
  const { tester, calls } = speedTest({ busy: () => true });
  await tester.check();
  assert.equal(calls.length, 0);
  assert.equal(tester.state().status, "pending");
});

test("stop() cancels a running test and keeps what was known before, without failing", async () => {
  const { tester, clock, calls } = speedTest();
  const first = tester.check();
  calls[0].resolve(52_300_000);
  await first;
  clock.advance(SPEED_TEST_CACHE_MS);
  const second = tester.check();
  tester.stop();
  await second;
  assert.equal(calls[1].options.signal.aborted, true);
  assert.deepEqual(tester.state(), { status: "ok", bytesPerSecond: 52_300_000, offline: false });
  // The figure is still expired, so the next check tests again.
  tester.check();
  assert.equal(calls.length, 3);
});

test("onChange is called when a test starts and when it ends", async () => {
  const { tester, calls, changes } = speedTest();
  const done = tester.check();
  calls[0].resolve(1_000_000);
  await done;
  assert.deepEqual(
    changes.map((s) => s.status),
    ["testing", "ok"],
  );
});

// measureLineSpeed: the download itself, with a fake fetch and clock.

function streamOf(chunks, { onCancel } = {}) {
  let i = 0;
  return {
    getReader: () => ({
      read: async () => (i < chunks.length ? { done: false, value: new Uint8Array(chunks[i++]) } : { done: true, value: undefined }),
      cancel: async () => onCancel?.(),
    }),
  };
}

function ticking(step) {
  let t = 0;
  return () => (t += step);
}

const noTimer = { setTimer: () => 0, clearTimer: () => {} };

test("measureLineSpeed: bytes read per second of reading, from the Cloudflare URL with no cache", async () => {
  let asked;
  const fetch = async (url, init) => {
    asked = { url, init };
    return { ok: true, status: 200, body: streamOf([1000, 1000, 1000]) };
  };
  // Reading starts at 100 ms; each read takes 100 ms more; the 4th read ends at 500 ms.
  const speed = await measureLineSpeed({ fetch, clock: ticking(100), ...noTimer });
  assert.equal(asked.url, SPEED_TEST_URL);
  assert.equal(asked.init.cache, "no-store");
  assert.equal(speed, 3000 / 0.4);
});

test("measureLineSpeed: stops reading after the test duration and cancels the download", async () => {
  let cancelled = false;
  const fetch = async () => ({ ok: true, status: 200, body: streamOf([500, 500, 500, 500], { onCancel: () => (cancelled = true) }) });
  const speed = await measureLineSpeed({ fetch, clock: ticking(1000), durationMs: 2000, ...noTimer });
  assert.equal(cancelled, true);
  assert.equal(speed, 1000 / 2);
});

test("measureLineSpeed: an HTTP error is a failure", async () => {
  const fetch = async () => ({ ok: false, status: 429, body: streamOf([]) });
  await assert.rejects(measureLineSpeed({ fetch, clock: ticking(1), ...noTimer }), /HTTP 429/);
});

test("measureLineSpeed: an empty answer is a failure, not a speed of 0", async () => {
  const fetch = async () => ({ ok: true, status: 200, body: streamOf([]) });
  await assert.rejects(measureLineSpeed({ fetch, clock: ticking(1), ...noTimer }), /nothing measured/);
});

test("measureLineSpeed: unreachable (fetch rejects) is a failure", async () => {
  const fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(measureLineSpeed({ fetch, clock: ticking(1), ...noTimer }), /Failed to fetch/);
});

test("measureLineSpeed: no answer within the timeout aborts the request and fails", async () => {
  let fire;
  let cleared = false;
  const setTimer = (fn, ms) => {
    assert.equal(ms, 15_000);
    fire = fn;
    return 1;
  };
  const fetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  const result = measureLineSpeed({ fetch, clock: ticking(1), setTimer, clearTimer: () => (cleared = true) });
  fire();
  await assert.rejects(result, /no answer within 15s/);
  assert.equal(cleared, true);
});

test("measureLineSpeed: an outside abort cancels the request", async () => {
  const outside = new AbortController();
  let seen;
  const fetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      seen = signal;
      signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  const result = measureLineSpeed({ fetch, clock: ticking(1), signal: outside.signal, ...noTimer });
  outside.abort();
  await assert.rejects(result, /aborted/);
  assert.equal(seen.aborted, true);
});
