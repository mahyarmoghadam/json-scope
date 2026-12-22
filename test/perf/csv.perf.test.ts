import { expect, test } from "vitest";
import { toCsv } from "../../src/core/csv";
import { columnsOf } from "../../src/core/table";

test("export 1,000,000 rows as CSV", () => {
  const n = 1_000_000;
  const arr = Array.from({ length: n }, (_, i) => ({ id: i, name: `User ${i}, "x"`, score: (i * 7919) % 1000, tags: ["a", i % 3] }));
  const idx = arr.map((_, i) => i);
  const t0 = performance.now();
  const bytes = toCsv(arr, columnsOf(arr), idx);
  const ms = performance.now() - t0;
  console.log(`CSV of ${n.toLocaleString("en-US")} rows: ${(bytes.length / 1e6).toFixed(0)} MB in ${ms.toFixed(0)} ms`);
  expect(bytes.length).toBeGreaterThan(40_000_000);
  expect(ms).toBeLessThan(5000); // in the worker: the view stays responsive meanwhile
});
