import { afterEach, expect, test, vi } from "vitest";
import type { Hit } from "../../src/core/types";
import { ariaSort, clampWidth, countText, debounce, invalidLineError, jsonTokens, matchParts, matchPattern, nextSort, panelMeta, statsText } from "../../src/webview/query";

const items = (n: number) => Array.from({ length: n }, () => ({}) as Hit);

afterEach(() => { vi.useRealTimers(); });

test("countText", () => {
  expect(countText({ items: items(1000), total: 4512, capped: true })).toBe("Showing first 1,000 of 4,512 matches");
  expect(countText({ items: items(12), total: 12, capped: false })).toBe("12 matches");
  expect(countText({ items: items(1), total: 1, capped: false })).toBe("1 match");
  expect(countText({ items: [], total: 0, capped: false })).toBe("No matches");
});

test("statsText", () => {
  expect(statsText({ bytes: 24.6 * 1024 * 1024, nodes: 412903, parseMs: 72.6 })).toBe("24.6 MB · 412,903 nodes · 73 ms");
  expect(statsText({ bytes: 300, nodes: 5, parseMs: 0.4 })).toBe("0.0 MB · 5 nodes · 0 ms");
});

test("nextSort cycles asc → desc → none, and a new column starts at asc", () => {
  const asc = nextSort(null, "n");
  expect(asc).toEqual({ col: "n", dir: 1 });
  const desc = nextSort(asc, "n");
  expect(desc).toEqual({ col: "n", dir: -1 });
  expect(nextSort(desc, "n")).toBeNull();
  expect(nextSort(desc, "name")).toEqual({ col: "name", dir: 1 });
});

test("ariaSort", () => {
  expect(ariaSort({ col: "n", dir: 1 }, "n")).toBe("ascending");
  expect(ariaSort({ col: "n", dir: -1 }, "n")).toBe("descending");
  expect(ariaSort({ col: "n", dir: 1 }, "name")).toBe("none");
  expect(ariaSort(null, "n")).toBe("none");
});

test("clampWidth keeps columns between 40 and 2000 px", () => {
  expect(clampWidth(10)).toBe(40);
  expect(clampWidth(150.6)).toBe(151);
  expect(clampWidth(5000)).toBe(2000);
});

test("debounce runs once with the last arguments, and cancel drops the pending call", () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const d = debounce(fn, 250);
  d("a"); vi.advanceTimersByTime(200); d("ab");
  vi.advanceTimersByTime(249);
  expect(fn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fn).toHaveBeenCalledExactlyOnceWith("ab");
  d("abc"); d.cancel(); vi.advanceTimersByTime(1000);
  expect(fn).toHaveBeenCalledTimes(1);
});

test("invalidLineError finds parse-failed JSONL rows by their invalid/raw/error cells", () => {
  const cols = ["id", "event", "invalid", "line", "raw", "error"];
  expect(invalidLineError(cols, ["", "", "true", "3", "{x", "Unexpected token"])).toBe("Unexpected token");
  expect(invalidLineError(cols, ["1", "start", "", "", "", ""])).toBeNull();
  expect(invalidLineError(["id", "invalid"], ["1", "true"])).toBeNull();
});

test("panelMeta", () => {
  const base = { length: null, count: null, truncated: false, embedded: false, table: null };
  expect(panelMeta({ ...base, type: "string", text: "abc", length: 2481 }, "json")).toBe("string · 2,481 chars");
  expect(panelMeta({ ...base, type: "string", text: "{}", length: 9, embedded: true }, "json")).toBe("string · JSON · 9 chars");
  expect(panelMeta({ ...base, type: "object", text: "{}", count: 1 }, "json")).toBe("object · 1 key");
  const arr = { ...base, type: "array" as const, text: "x".repeat(100_000), count: 1200, truncated: true, table: { columns: [], rows: Array(100).fill([]), types: [], total: 1200 } };
  expect(panelMeta(arr, "table")).toBe("array · 1,200 items · first 100 rows");
  expect(panelMeta(arr, "json")).toBe("array · 1,200 items · showing first 100,000 chars");
});

test("jsonTokens colours keys, strings, numbers and literals, and keeps all text", () => {
  const text = '{\n  "a:b": "x \\" 1",\n  "n": -1.5e3,\n  "t": [true, null]\n}';
  const tokens = jsonTokens(text);
  expect(tokens.map((t) => t.text).join("")).toBe(text);
  expect(tokens.filter((t) => t.cls).map((t) => [t.cls, t.text])).toEqual([
    ["key", '"a:b"'], ["t-string", '"x \\" 1"'], ["key", '"n"'], ["t-number", "-1.5e3"], ["key", '"t"'], ["t-boolean", "true"], ["t-boolean", "null"],
  ]);
  expect(jsonTokens('"cut mid str').map((t) => t.text).join("")).toBe('"cut mid str');
});

test("matchParts highlights search and regex matches", () => {
  const parts = (mode: string, q: string, s: string) => matchParts(s, matchPattern(mode, q)).map((p) => (p.hit ? `[${p.text}]` : p.text)).join("");
  expect(parts("search", "na", '"Name: Nana"')).toBe('"[Na]me: [Na][na]"');
  expect(parts("search", "a.b", "a.b axb")).toBe("[a.b] axb"); // search text is literal
  expect(parts("regex", "a.b", "a.b axb")).toBe("[a.b] [axb]");
  expect(parts("regex", "x*", "axb")).toBe("a[x]b"); // empty matches are skipped
  expect(parts("regex", "(", "a(b")).toBe("a(b"); // bad pattern: no highlight
  expect(parts("jsonpath", "$..a", "a")).toBe("a");
});
