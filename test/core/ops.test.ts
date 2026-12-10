import { describe, expect, test, vi } from "vitest";
import { applyOp, opPath, shiftPath, type TreeOp } from "../../src/core/ops";

describe("shiftPath", () => {
  test("remove", () => {
    const op: TreeOp = { k: "remove", path: ["a", 1], id: 1 };
    expect(shiftPath(["a", 2, "x"], op)).toEqual(["a", 1, "x"]);
    expect(shiftPath(["a", 1, "y"], op)).toBeNull();
    expect(shiftPath(["a", 1], op)).toBeNull();
    expect(shiftPath(["a", 0], op)).toEqual(["a", 0]);
    expect(shiftPath(["a"], op)).toEqual(["a"]);
    expect(shiftPath(["b", 5], op)).toEqual(["b", 5]);
    expect(shiftPath(["k", "x"], { k: "remove", path: ["k"], id: 2 })).toBeNull();
    expect(shiftPath(["k2"], { k: "remove", path: ["k"], id: 2 })).toEqual(["k2"]); // keys do not shift
  });

  test("insert", () => {
    const op: TreeOp = { k: "insert", parent: ["a"], index: 1, json: "0" };
    expect(shiftPath(["a", 1], op)).toEqual(["a", 2]);
    expect(shiftPath(["a", 3, "q"], op)).toEqual(["a", 4, "q"]);
    expect(shiftPath(["a", 0], op)).toEqual(["a", 0]);
    expect(shiftPath(["b", 1], op)).toEqual(["b", 1]);
    expect(shiftPath(["o", "x"], { k: "insert", parent: ["o"], index: 0, key: "n", json: "0" })).toEqual(["o", "x"]);
  });

  test("rename", () => {
    const op: TreeOp = { k: "rename", parent: [], from: "a", to: "z" };
    expect(shiftPath(["a", "q"], op)).toEqual(["z", "q"]);
    expect(shiftPath(["a"], op)).toEqual(["z"]);
    expect(shiftPath(["ab"], op)).toEqual(["ab"]);
  });

  test("opPath", () => {
    expect(opPath({ k: "remove", path: ["a", 1], id: 1 })).toEqual(["a", 1]);
    expect(opPath({ k: "insert", parent: ["a"], index: 4, json: "0" })).toEqual(["a", 4]);
    expect(opPath({ k: "insert", parent: [], index: 4, key: "n", json: "0" })).toEqual(["n"]);
    expect(opPath({ k: "rename", parent: ["o"], from: "a", to: "b" })).toEqual(["o", "b"]);
  });
});

describe("applyOp", () => {
  test("remove from an array splices and keeps the value; insert with its id restores it without parsing", () => {
    const item = { deep: [1, 2] }, root = { a: [0, item, 2] }, kept = new Map<number, unknown>();
    const parse = vi.fn((j: string) => JSON.parse(j));
    expect(applyOp(root, { k: "remove", path: ["a", 1], id: 7 }, kept, parse)).toEqual({ root, value: item });
    expect(root.a).toEqual([0, 2]);
    expect(kept.get(7)).toBe(item);
    const r = applyOp(root, { k: "insert", parent: ["a"], index: 1, json: '{"deep":[1,2]}', id: 7 }, kept, parse);
    expect(r.value).toBe(item);
    expect(root.a[1]).toBe(item);
    expect(parse).not.toHaveBeenCalled();
    expect(kept.has(7)).toBe(false);
  });

  test("insert parses when nothing is kept", () => {
    const root = { a: [] as unknown[] };
    applyOp(root, { k: "insert", parent: ["a"], index: 0, json: "[1]", id: 9 }, new Map(), (j) => JSON.parse(j));
    expect(root.a).toEqual([[1]]);
  });

  test("insert into an object at a position puts the key there", () => {
    const root = { o: { x: 1, y: 2 } };
    const r = applyOp(root, { k: "insert", parent: ["o"], index: 0, key: "n", json: "0" }, new Map(), JSON.parse);
    expect(Object.keys(root.o)).toEqual(["n", "x", "y"]);
    expect(r.root).toBe(root);
    applyOp(root, { k: "insert", parent: ["o"], index: 3, key: "z", json: "3" }, new Map(), JSON.parse);
    expect(Object.keys(root.o)).toEqual(["n", "x", "y", "z"]);
  });

  test("remove from an object keeps the others' order", () => {
    const root = { a: 1, b: 2, c: 3 }, kept = new Map<number, unknown>();
    applyOp(root, { k: "remove", path: ["b"], id: 1 }, kept, JSON.parse);
    expect(Object.keys(root)).toEqual(["a", "c"]);
    expect(kept.get(1)).toBe(2);
  });

  test("rename keeps the key's position", () => {
    const root = { o: { a: 1, b: { q: 1 }, c: 3 } }, b = root.o.b;
    applyOp(root, { k: "rename", parent: ["o"], from: "b", to: "z" }, new Map(), JSON.parse);
    expect(Object.keys(root.o)).toEqual(["a", "z", "c"]);
    expect((root.o as Record<string, unknown>).z).toBe(b);
  });

  test("the root object itself can be rebuilt", () => {
    const root = { a: 1, b: 2 };
    const r = applyOp(root, { k: "rename", parent: [], from: "a", to: "x" }, new Map(), JSON.parse);
    expect(Object.keys(r.root as object)).toEqual(["x", "b"]);
  });

  test("a __proto__ key stays an own key", () => {
    const root = JSON.parse('{"a":1,"__proto__":{"p":1}}');
    const r = applyOp(root, { k: "rename", parent: [], from: "a", to: "b" }, new Map(), JSON.parse);
    expect(Object.keys(r.root as object)).toEqual(["b", "__proto__"]);
    expect(Object.getPrototypeOf(r.root)).toBe(Object.prototype);
  });

  test("the root array of JSONL accepts an invalid line through the given parse", () => {
    const root: unknown[] = [{ a: 1 }], bad = { invalid: true, raw: "oops" };
    applyOp(root, { k: "insert", parent: [], index: 1, json: "oops", line: 2 }, new Map(), (j) => { try { return JSON.parse(j); } catch { return bad; } });
    expect(root[1]).toBe(bad);
  });
});
