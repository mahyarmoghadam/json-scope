import { describe, expect, test } from "vitest";
import { compareRows, viewInsert, viewRemove, viewUpdate } from "../../src/core/table";
import { cellOf, cellText, columnsOf, isTabular, parseFilter, tableView } from "../../src/core/table";

const rows = [{ name: "b", n: 10 }, { name: "a", n: 2, extra: true }, { invalid: true, line: 3, raw: "{x", error: "e" }, 7];
test("columns union + value", () => { expect(columnsOf(rows)).toEqual(["value", "name", "n", "extra", "invalid", "line", "raw", "error"]); });
test("filters", () => {
  expect(parseFilter(">5")(10)).toBe(true);  expect(parseFilter(">5")(2)).toBe(false);
  expect(parseFilter("<=2")(2)).toBe(true);  expect(parseFilter("=a")("a")).toBe(true);
  expect(parseFilter("!=a")("a")).toBe(false); expect(parseFilter("B")("abc")).toBe(true);
  expect(parseFilter(">5")("x")).toBe(false); expect(parseFilter("")(undefined)).toBe(true);
});
test("sort numeric then string, missing last", () => {
  const cols = columnsOf(rows);
  expect(tableView(rows, cols, { col: "n", dir: 1 }, {})).toEqual([1, 0, 2, 3]);
  expect(tableView(rows, cols, null, { name: "a" })).toEqual([1]);
});
test("cellText", () => { expect(cellText({ a: 1 })).toBe('{"a":1}'); expect(cellText(undefined)).toBe(""); expect(cellText("s")).toBe("s"); });

test("desc sort keeps undefined last", () => {
  expect(tableView(rows, columnsOf(rows), { col: "n", dir: -1 }, {})).toEqual([0, 1, 2, 3]);
});
test("undefined fails non-empty filter; operators trimmed", () => {
  expect(parseFilter("x")(undefined)).toBe(false);
  expect(parseFilter("  >=  5 ")(5)).toBe(true);
  expect(parseFilter("!=a")(undefined)).toBe(false);
});
test("rawJSON is a number, not an object", () => {
  const big = JSON.rawJSON("12345678901234567890");
  expect(isTabular([big])).toBe(false);
  expect(columnsOf([big])).toEqual(["value"]);
  expect(cellText(big)).toBe("12345678901234567890");
  expect(parseFilter(">5")(big)).toBe(true);
});
test("a key named value is a normal column", () => {
  const objs = [{ name: "a", value: 1 }, { name: "b", value: 2 }];
  const cols = columnsOf(objs);
  expect(cols).toEqual(["name", "value"]);
  expect(objs.map(o => cols.map(c => cellText(cellOf(o, c))))).toEqual([["a", "1"], ["b", "2"]]);
  const mixed = [{ name: "a", value: 1 }, 7];
  const mc = columnsOf(mixed);
  expect(mc).toEqual(["name", "value"]);
  expect(mixed.map(o => mc.map(c => cellText(cellOf(o, c))))).toEqual([["a", "1"], ["", "7"]]);
});
test("isTabular", () => {
  expect(isTabular([])).toBe(false); expect(isTabular([1, 2])).toBe(false);
  expect(isTabular([1, { a: 1 }])).toBe(true); expect(isTabular({ a: 1 })).toBe(false);
});
test("cellText truncates to 1000", () => {
  const t = cellText("x".repeat(1500));
  expect(t).toHaveLength(1000); expect(t.endsWith("…")).toBe(true);
});
test("200k rows", () => {
  const arr = Array.from({ length: 200_000 }, (_, i) => ({ i }));
  const cols = columnsOf(arr);
  expect(cols).toEqual(["i"]);
  expect(tableView(arr, cols, { col: "i", dir: -1 }, {})[0]).toBe(199999);
});

describe("a changed table keeps its order without sorting again", () => {
  const rows = () => [{ n: 3, s: "c" }, { n: 1, s: "a" }, { n: 2, s: "b" }, { n: 1, s: "z" }, { s: "no n" }, { n: 5, s: "e" }];
  const cols = ["n", "s"];
  const views: [{ col: string; dir: 1 | -1 } | null, Record<string, string>][] = [
    [null, {}], [{ col: "n", dir: 1 }, {}], [{ col: "n", dir: -1 }, {}], [{ col: "s", dir: 1 }, { n: ">1" }], [{ col: "n", dir: 1 }, { s: "!=b" }],
  ];

  test("viewRemove", () => {
    expect(viewRemove([4, 2, 7], 2)).toEqual([3, 6]);
    for (const [sort, filters] of views) {
      const arr = rows(), idx = tableView(arr, cols, sort, filters);
      arr.splice(2, 1);
      expect(viewRemove(idx, 2)).toEqual(tableView(arr, cols, sort, filters));
    }
  });

  test("viewInsert equals tableView recomputed", () => {
    for (const [sort, filters] of views) for (const [at, el] of [[0, { n: 1, s: "q" }], [3, { n: 9, s: "m" }], [6, { n: 0, s: "b" }], [2, { s: "x" }]] as const) {
      const arr: unknown[] = rows(), idx = tableView(arr, cols, sort, filters);
      arr.splice(at, 0, el);
      const fresh = tableView(arr, cols, sort, filters), r = viewInsert(idx, at, arr, cols, sort, filters);
      expect(r.idx).toEqual(fresh);
      expect(r.at).toBe(fresh.indexOf(at));
    }
  });

  test("viewUpdate places a changed row again", () => {
    for (const [sort, filters] of views) {
      const arr: Record<string, unknown>[] = rows(), idx = tableView(arr, cols, sort, filters);
      arr[1] = { n: 4, s: "d" };
      const fresh = tableView(arr, cols, sort, filters), r = viewUpdate(idx, 1, arr, cols, sort, filters);
      expect(r.idx).toEqual(fresh);
      expect(r.at).toBe(fresh.indexOf(1));
    }
  });

  test("compareRows gives tableView's order", () => {
    const arr = rows(), c = compareRows(arr, "n", 1);
    expect([0, 1, 2, 3, 4, 5].sort((a, b) => c(a, b) || a - b)).toEqual(tableView(arr, cols, { col: "n", dir: 1 }, {}));
  });
});
