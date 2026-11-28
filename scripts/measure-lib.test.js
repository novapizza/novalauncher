import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReport, summarize } from "./measure-lib.js";

test("summarises run times with nearest-rank percentiles", () => {
  const samples = [120, 100, 110, 400, 105, 101, 103, 102, 104, 106];

  assert.deepEqual(summarize(samples), { runs: 10, min: 100, p50: 104, p95: 400, max: 400 });
});

test("refuses to summarise zero runs", () => {
  assert.throws(() => summarize([]), RangeError);
});

test("reports the first run and the warm runs against the startup budget", () => {
  const report = formatReport({ first: 850.04, warm: summarize([150, 160, 230]) }, { firstMs: 1000, warmP95Ms: 200 });

  assert.match(report, /first run\s+850\.0 ms\s+budget < 1000 ms\s+PASS/);
  assert.match(report, /warm runs \(n=3\)\s+min 150\.0 · p50 160\.0 · p95 230\.0 · max 230\.0 ms\s+budget p95 < 200 ms\s+FAIL/);
});
