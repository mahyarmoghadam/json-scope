import { expect, test } from "vitest";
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
