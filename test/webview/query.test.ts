import { afterEach, expect, test, vi } from "vitest";
import type { Hit } from "../../src/core/types";
import { ariaSort, clampWidth, countText, debounce, invalidLineError, nextSort, statsText } from "../../src/webview/query";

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
