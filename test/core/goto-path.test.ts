import { expect, test } from "vitest";
import { formatJsonPath, formatJsPath, goTo, parsePath, pathsOf, resolvePath } from "../../src/core/path";
import type { Seg } from "../../src/core/types";

test("every accepted form", () => {
  const want = ["orders", 3, "customer"];
  for (const t of ["$.orders[3].customer", "data.orders[3].customer", "orders[3].customer", "orders.3.customer", "/orders/3/customer",
    "$['orders'][3]['customer']", '$["orders"][3]["customer"]', "  $.orders[3].customer  ", "$.orders[ 3 ].customer"])
    expect(parsePath(t), t).toEqual(want.map((s) => (t.includes(".3.") || t.startsWith("/") ? String(s) : s)));
  for (const t of ["$", "data", "", "/"]) expect(parsePath(t), t).toEqual(t === "/" ? [""] : []);
});

test("JSON Pointer escapes and empty keys", () => {
  expect(parsePath("/a~1b/c~0d")).toEqual(["a/b", "c~d"]);
  expect(parsePath("/a//b")).toEqual(["a", "", "b"]);
});

test("Copy Path and Copy JS Path output parses back to the same path", () => {
  const keys: Seg[][] = [["a b", 0, "x.y"], ["it's", "back\\slash", 'q"uote'], ["", "日本", "$", "_a1"], ["[0]", "]", "'"], [0, 1, 2]];
  for (const p of keys) {
    expect(parsePath(formatJsonPath(p)), formatJsonPath(p)).toEqual(p);
    expect(parsePath(formatJsPath(p)), formatJsPath(p)).toEqual(p);
  }
});

test("errors", () => {
  const err = (t: string) => (parsePath(t) as { error: string }).error;
  expect(err("$..name")).toBe("Use JSONPath search for wildcards and filters");
  expect(err("$.orders[*]")).toBe("Use JSONPath search for wildcards and filters");
  expect(err("$.orders[?(@.id)]")).toBe("Use JSONPath search for wildcards and filters");
  expect(err("$.a[")).toMatch(/^Not a path/);
  expect(err("$['a")).toMatch(/^Not a path/);
  expect(err("$.a.")).toMatch(/^Not a path/);
  expect(err("$.a b")).toMatch(/^Not a path/);
  expect(err("$[-1]")).toMatch(/^Not a path/);
});

const D = { orders: [{ id: 1, customer: { name: "A" } }, { id: 2 }], "3": "three", n: null, big: JSON.rawJSON("123456789012345678901") };

test("resolvePath: found, with digit strings as array indexes and numbers as object keys", () => {
  expect(resolvePath(D, ["orders", "0", "customer"])).toEqual({ path: ["orders", 0, "customer"] });
  expect(resolvePath(D, [3])).toEqual({ path: ["3"] });
  expect(resolvePath(D, [])).toEqual({ path: [] });
});

test("resolvePath: the deepest part that exists, and what is missing", () => {
  expect(resolvePath(D, ["orders", 0, "customer", "email"])).toEqual({ path: ["orders", 0, "customer"], missing: 'No "email" in $.orders[0].customer' });
  expect(resolvePath(D, ["orders", 5, "id"])).toEqual({ path: ["orders"], missing: "$.orders has 2 items: no [5]" });
  expect(resolvePath(D, ["orders", "x"])).toEqual({ path: ["orders"], missing: '$.orders is an array: no "x"' });
  expect(resolvePath(D, ["orders", 1, "id", "x"])).toEqual({ path: ["orders", 1, "id"], missing: '$.orders[1].id is a number: no "x"' });
  expect(resolvePath(D, ["n", 0])).toEqual({ path: ["n"], missing: "$.n is null: no [0]" });
  expect(resolvePath(D, ["big", "rawJSON"])).toEqual({ path: ["big"], missing: '$.big is a number: no "rawJSON"' });
  expect(resolvePath(D, ["orders", "01"])).toEqual({ path: ["orders"], missing: '$.orders is an array: no "01"' });
  expect(resolvePath([1], ["toString"])).toEqual({ path: [], missing: '$ is an array: no "toString"' });
  expect(resolvePath({}, ["constructor"])).toEqual({ path: [], missing: 'No "constructor" in $' });
});

test("data.x: the root's x (Copy JS Path), else a top-level \"data\" key's x", () => {
  expect(pathsOf("data.items[0]")).toEqual([["items", 0], ["data", "items", 0]]);
  expect(pathsOf("$.items")).toEqual([["items"]]);
  expect(goTo({ data: { items: [1] } }, [["items", 0], ["data", "items", 0]])).toEqual({ path: ["data", "items", 0] });
  expect(goTo({ items: [1], data: { items: [1] } }, [["items", 0], ["data", "items", 0]])).toEqual({ path: ["items", 0] });
  // Neither found: the reading that gets further.
  expect(goTo({ data: { items: [] } }, [["items", 0], ["data", "items", 0]])).toEqual({ path: ["data", "items"], missing: "$.data.items has 0 items: no [0]" });
});

test("review: an invalid JSONL line is a value, not an object to go into", () => {
  const bad = { invalid: true, line: 2, raw: "{bad", error: "x" };
  expect(resolvePath([1, bad], [1, "raw"], (v) => v === bad)).toEqual({ path: [1], missing: '$[1] is an invalid line: no "raw"' });
  expect(goTo([1, bad], [[1, "raw"]], (v) => v === bad)).toEqual({ path: [1], missing: '$[1] is an invalid line: no "raw"' });
});

test("review: \"data\" alone is a top-level \"data\" key if there is one, else the root", () => {
  expect(pathsOf("data")).toEqual([["data"], []]);
  expect(goTo({ a: 1, data: {} }, pathsOf("data") as Seg[][])).toEqual({ path: ["data"] });
  expect(goTo({ a: 1 }, pathsOf("data") as Seg[][])).toEqual({ path: [] });
});
