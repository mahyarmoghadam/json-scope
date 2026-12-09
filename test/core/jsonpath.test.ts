import { expect, test } from "vitest";
import { runJsonPath } from "../../src/core/jsonpath";

const d = { a: { Name: "Harbor", list: [{ Name: "Maple" }, { x: "harbor 2025" }] }, b: 5 };
test("jsonpath recursive + filter", () => {
  expect(runJsonPath(d, "$..Name").items.map(h => h.snippet)).toEqual(['"Harbor"', '"Maple"']);
  expect(runJsonPath(d, "$.a.list[?(@.Name == 'Maple')]").items[0].path).toEqual(["a", "list", 0]);
});
test("big ints are leaves: no rawJSON child", () => {
  const r = runJsonPath({ id: JSON.rawJSON("12345678901234567890") }, "$..*");
  expect(r.items.map(h => h.pathText)).toEqual(["$.id"]);
  expect(r.total).toBe(1);
});
test("jsonpath does not execute arbitrary JS", () => {
  let hits = -1;
  try { hits = runJsonPath(d, "$[?(globalThis.__pwned = 1)]").total; } catch { hits = 0; }
  expect(hits).toBe(0);
  expect((globalThis as any).__pwned).toBeUndefined();
});
test("bad expression throws readable error", () => {
  expect(() => runJsonPath(d, "$[?(")).toThrow(/Invalid JSONPath/);
});
test("cap keeps total", () => {
  const r = runJsonPath(Array.from({ length: 1500 }, () => 1), "$[*]");
  expect(r.items).toHaveLength(1000); expect(r.total).toBe(1500); expect(r.capped).toBe(true);
});
test("exact paths for awkward keys", () => {
  const r = runJsonPath({ "a.b": { "it's": 1 }, "x/y": { "t~": [7] } }, "$..*");
  const h = r.items.find(i => i.pathText === "$['a.b']['it\\'s']");
  expect(h?.path).toEqual(["a.b", "it's"]);
  expect(r.items.some(i => JSON.stringify(i.path) === JSON.stringify(["x/y", "t~", 0]))).toBe(true);
});
test("falsy roots give empty results", () => {
  const e = { items: [], total: 0, capped: false };
  expect(runJsonPath(0, "$.a")).toEqual(e);
  expect(runJsonPath(null, "$..x")).toEqual(e);
});
test("keys the library treats specially keep exact paths", () => {
  const r = runJsonPath({ "~": 1, "^": 2, "@x()": 3 }, "$..*");
  expect(r.items.map(h => h.path)).toEqual([["~"], ["^"], ["@x()"]]);
  expect(runJsonPath({ "~": { k: 1 } }, "$..k").items[0].path).toEqual(["~", "k"]);
  expect(runJsonPath({ a: 1 }, "$").items[0].path).toEqual([]);
});
test("malformed expression throws even for falsy root", () => {
  expect(() => runJsonPath(null, "$[?(")).toThrow(/Invalid JSONPath/);
});
