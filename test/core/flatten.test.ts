import { describe, expect, test } from "vitest";
import { toCsv } from "../../src/core/csv";
import { cellOf, colLabel, colPath, columnsOf, rowTemplate, tableView } from "../../src/core/table";

const N = "\u0000";
const label = (arr: unknown[]) => columnsOf(arr, true).map(colLabel);

describe("flattened columns", () => {
  test("nested objects become columns at every depth, where their parent was; arrays and {} stay one column", () => {
    const arr = [
      { id: 1, customer: { name: "Ann", address: { city: "Berlin", zip: "10115" } }, tags: ["a"], meta: {}, total: 2 },
      { id: 2, customer: { name: "Bo", vip: true }, total: 3 },
    ];
    expect(label(arr)).toEqual(["id", "customer.name", "customer.address.city", "customer.address.zip", "customer.vip", "tags", "meta", "total"]);
    expect(columnsOf(arr)).toEqual(["id", "customer", "tags", "meta", "total"]); // off: as before
  });

  test("top-level columns keep their ids; nested ones are NUL paths", () => {
    const cols = columnsOf([{ a: 1, b: { c: 2 } }], true);
    expect(cols).toEqual(["a", `${N}b${N}c`]);
    expect(colPath(cols[1])).toEqual(["b", "c"]);
    expect(colPath("a")).toEqual(["a"]);
    expect(colPath("x.y")).toEqual(["x.y"]); // a real key with a dot
  });

  test("a key that is an object in some rows and not in others: its own column and the nested ones", () => {
    const arr = [{ c: { n: "A" } }, { c: null }, { c: "x" }];
    const cols = columnsOf(arr, true);
    expect(cols.map(colLabel)).toEqual(["c", "c.n"]);
    expect(arr.map((el) => cols.map((c) => cellOf(el, c)))).toEqual([[{ n: "A" }, "A"], [null, undefined], ["x", undefined]]);
  });

  test("labels quote keys with a dot, empty keys and keys with quotes", () => {
    expect(label([{ m: { "a.b": 1, "": 2, 'q"': 3, plain: 4 } }])).toEqual(['m."a.b"', 'm.""', 'm."q\\""', "m.plain"]);
    expect(colLabel("a.b")).toBe("a.b"); // a top-level column: its key as it is
  });

  test("cells follow the path through objects only", () => {
    const col = `${N}a${N}b`;
    expect(cellOf({ a: { b: 5 } }, col)).toBe(5);
    expect(cellOf({ a: [{ b: 5 }] }, col)).toBeUndefined();
    expect(cellOf({ a: null }, col)).toBeUndefined();
    expect(cellOf({}, col)).toBeUndefined();
    expect(cellOf(7, col)).toBeUndefined();
  });

  test("non-object elements still fill the value column", () => {
    expect(label([{ a: { b: 1 } }, 3])).toEqual(["value", "a.b"]);
  });

  test("sort and filters work on a nested column", () => {
    const arr = [{ c: { v: 3 } }, { c: { v: 1 } }, { c: { v: 2 } }, { c: { v: 9 } }];
    const col = `${N}c${N}v`;
    expect(tableView(arr, [col], { col, dir: 1 }, { [col]: "<5" })).toEqual([1, 2, 0]);
  });

  test("CSV headers are the shown names", () => {
    const arr = [{ a: { b: 1 } }];
    expect(new TextDecoder().decode(toCsv(arr, columnsOf(arr, true), [0]))).toBe("a.b\r\n1\r\n");
  });
});

describe("rowTemplate (the Add Row prefill)", () => {
  test("top-level columns as before", () => {
    expect(rowTemplate(["id", "name"])).toBe('{"id": null, "name": null}');
  });

  test("flattened columns nest; a nested path wins over its parent's own column", () => {
    const cols = columnsOf([{ id: 1, c: { n: "A", a: { z: 1 } } }, { c: null }], true);
    expect(rowTemplate(cols)).toBe('{"id": null, "c": {"n": null, "a": {"z": null}}}');
  });
});

describe("review fixes", () => {
  test("rowTemplate keeps keys named like Object.prototype members and never writes to it", () => {
    expect(rowTemplate(["id", "constructor", "toString"])).toBe('{"id": null, "constructor": null, "toString": null}');
    const cols = columnsOf([{ id: 1, __proto__x: 0, ...JSON.parse('{"__proto__":{"pwned":1}}') }], true);
    expect(rowTemplate(cols)).toBe('{"id": null, "__proto__x": null, "__proto__": {"pwned": null}}');
    expect("pwned" in {}).toBe(false);
  });

  test("a top-level key that starts with NUL is a key, not a path", () => {
    const k = "\u0000a";
    expect(colPath(k)).toEqual([k]);
    expect(colLabel(k)).toBe(k);
    expect(cellOf({ [k]: "secret", a: "other" }, k)).toBe("secret");
  });
});
