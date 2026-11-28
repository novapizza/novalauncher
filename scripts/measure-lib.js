// Pure helpers for scripts/measure-startup.mjs.

// Printed by the app (src-tauri/src/main.rs) once the first frame with the
// catalog is painted and its controls work.
export const READY_MARKER = "novalauncher:first-usable-window";

export function summarize(samples) {
  if (samples.length === 0) throw new RangeError("no runs to summarise");
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (p) => sorted[Math.ceil((p / 100) * sorted.length) - 1];
  return { runs: sorted.length, min: sorted[0], p50: rank(50), p95: rank(95), max: sorted[sorted.length - 1] };
}

const ms = (n) => n.toFixed(1);
const verdict = (ok) => (ok ? "PASS" : "FAIL");

export function formatReport({ first, warm }, { firstMs, warmP95Ms }) {
  const lines = [`first run       ${ms(first)} ms   budget < ${firstMs} ms   ${verdict(first < firstMs)}`];
  if (warm) {
    lines.push(
      `warm runs (n=${warm.runs})   min ${ms(warm.min)} · p50 ${ms(warm.p50)} · p95 ${ms(warm.p95)} · max ${ms(warm.max)} ms   ` +
        `budget p95 < ${warmP95Ms} ms   ${verdict(warm.p95 < warmP95Ms)}`,
    );
  } else {
    lines.push("warm runs       none (use --runs 2 or more)");
  }
  return lines.join("\n");
}
