// The idle Bandwidth figure on Downloads & Updates (NOV-145): a download test
// against Cloudflare's speed test server, run from the webview after first
// paint and cached. While a download runs, the install engine's own speed is
// shown instead (NOV-108/NOV-133), and no test is started.
//
// Only the download endpoint is called; no results are sent back to
// Cloudflare (the @cloudflare/speedtest library would post them to __results
// by default, see NOV-105). The CSP already allows https: in connect-src, and
// a webview fetch needs no Tauri permission or HTTP plugin scope.

// How long a measured figure is used before the next check tests again: 10
// minutes. A line's speed seldom changes faster than that, and each test
// downloads up to SPEED_TEST_BYTES, so a longer window keeps the traffic (to
// the user and to Cloudflare, whose terms set no rate) low.
export const SPEED_TEST_CACHE_MS = 10 * 60 * 1000;
// After a failed test (offline, unreachable, timed out) the next check may
// test again after this, so a connection that comes back is noticed soon.
export const SPEED_TEST_RETRY_MS = 60 * 1000;
// The whole test gives up after this.
export const SPEED_TEST_TIMEOUT_MS = 15_000;
// Reading stops after this, even when the download is not over.
export const SPEED_TEST_DURATION_MS = 5_000;
const SPEED_TEST_BYTES = 25_000_000;
export const SPEED_TEST_URL = `https://speed.cloudflare.com/__down?bytes=${SPEED_TEST_BYTES}`;

// Downloads from the speed test server and resolves with the bytes per second
// read, from the response's arrival until the download ends or durationMs has
// passed. Rejects on an HTTP error, an empty answer, no answer within
// timeoutMs, or an abort of `signal`.
export async function measureLineSpeed({
  fetch,
  clock = () => performance.now(),
  signal,
  timeoutMs = SPEED_TEST_TIMEOUT_MS,
  durationMs = SPEED_TEST_DURATION_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort);
  let timedOut = false;
  const timer = setTimer(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(SPEED_TEST_URL, { cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error(`speed test: HTTP ${response.status}`);
    const reader = response.body.getReader();
    const start = clock();
    let bytes = 0;
    let elapsed = 0;
    for (;;) {
      const { done, value } = await reader.read();
      elapsed = clock() - start;
      if (done) break;
      bytes += value.byteLength;
      if (elapsed >= durationMs) {
        await reader.cancel();
        break;
      }
    }
    if (!(bytes > 0 && elapsed > 0)) throw new Error("speed test: nothing measured");
    return (bytes * 1000) / elapsed;
  } catch (error) {
    if (timedOut) throw new Error(`speed test: no answer within ${timeoutMs / 1000}s`);
    throw error;
  } finally {
    clearTimer(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// The cached speed test. state() is what the Bandwidth badge shows:
//   status: "pending" (not tested yet), "testing", "ok" or "failed";
//   bytesPerSecond: the last good figure, kept while re-testing and after a
//     failed re-test (then stale), or null;
//   offline: the last test failed because the system says it is offline.
// check() tests when nothing is cached, the cached figure is older than
// cacheMs, or the last failure is older than retryMs; never while a test runs
// (it shares that test) or while busy() (a download is active). It never
// rejects. stop() cancels a running test and keeps the state from before it.
export function createSpeedTest({
  measure,
  now = Date.now,
  isOnline = () => true,
  busy = () => false,
  onChange = () => {},
  cacheMs = SPEED_TEST_CACHE_MS,
  retryMs = SPEED_TEST_RETRY_MS,
  log = console,
}) {
  let state = { status: "pending", bytesPerSecond: null, offline: false };
  let testedAt = null;
  let running = null;
  let controller = null;

  const set = (next) => {
    state = next;
    onChange();
  };
  const fresh = () => {
    if (testedAt === null) return false;
    return now() - testedAt < (state.status === "ok" ? cacheMs : retryMs);
  };

  function check() {
    if (running) return running;
    if (busy() || fresh()) return Promise.resolve();
    const before = state;
    if (!isOnline()) {
      testedAt = now();
      set({ status: "failed", bytesPerSecond: before.bytesPerSecond, offline: true });
      return Promise.resolve();
    }
    controller = new AbortController();
    const { signal } = controller;
    set({ ...before, status: "testing", offline: false });
    running = (async () => {
      try {
        const bytesPerSecond = await measure({ signal });
        testedAt = now();
        set({ status: "ok", bytesPerSecond, offline: false });
      } catch (error) {
        if (signal.aborted) return set(before);
        log.warn("novalauncher: speed test failed", error);
        testedAt = now();
        set({ status: "failed", bytesPerSecond: before.bytesPerSecond, offline: !isOnline() });
      } finally {
        running = null;
        controller = null;
      }
    })();
    return running;
  }

  return {
    state: () => state,
    check,
    stop: () => controller?.abort(),
  };
}
