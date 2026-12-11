import { describe, expect, test } from "vitest";
import { invalidLines } from "../../src/core/parse";
import { TreeModel, preview, typeOf } from "../../src/core/tree";
import type { InvalidLine, Seg } from "../../src/core/types";
import { applyOp, shiftPath, type TreeOp } from "../../src/core/ops";

const bad = (line: number, raw: string): InvalidLine => { const v: InvalidLine = { invalid: true, line, raw, error: "e" }; invalidLines.add(v); return v; };
const data = { team: { users: [{ name: "Ada", role: "admin", n: 8 }, { name: "B" }] }, s: "x" };
describe("TreeModel", () => {
  test("initial: root's children expanded one level", () => {
    const t = new TreeModel(data);
    expect(t.rows(0, t.length).map(r => [r.depth, r.key, r.type, r.childCount]))
      .toEqual([[0, "team", "object", 1], [0, "s", "string", 0]]);
  });
  test("expand, collapse, pathOf", () => {
    const t = new TreeModel(data);
    t.toggle(0, true); t.toggle(1, true);
    expect(t.length).toBe(5);
    expect(t.pathOf(2)).toEqual(["team", "users", 0]);
    t.toggle(0, false); expect(t.length).toBe(2);
  });
  test("deep expand", () => { const t = new TreeModel(data); t.toggle(0, true, true); expect(t.length).toBe(9); });
  test("reveal expands ancestors", () => {
    const t = new TreeModel(data);
    const i = t.reveal(["team", "users", 1, "name"]);
    expect(t.pathOf(i)).toEqual(["team", "users", 1, "name"]);
    expect(t.reveal(["nope"])).toBe(-1);
  });
  test("preview of collapsed object shows first string values", () => {
    expect(preview({ type: "user", name: "Ada Lovelace", n: 1, role: "admin" })).toBe("user · Ada Lovelace · admin");
  });
  test("primitive and empty roots", () => {
    expect(new TreeModel(42).rows(0, 1)[0]).toMatchObject({ depth: 0, key: null, type: "number", preview: "42" });
    expect(new TreeModel({}).length).toBe(1);
  });
  test("rows past the end are clipped", () => { expect(new TreeModel(data).rows(1, 99)).toHaveLength(1); });
  test("typeOf and preview of special values", () => {
    expect(typeOf(JSON.rawJSON("123456789012345678901"))).toBe("number");
    expect(preview(JSON.rawJSON("123456789012345678901"))).toBe("123456789012345678901");
    expect(typeOf(bad(3, "{x"))).toBe("invalid");
    expect(preview(bad(3, "{x"))).toBe("{x");
    expect(preview("abcdef", 4)).toBe('"ab…');
    expect(preview(null)).toBe("null");
  });
  test("lineKeys uses InvalidLine.line or index+1", () => {
    const t = new TreeModel([{ a: 1 }, bad(7, "x")], { lineKeys: true });
    expect(t.rows(0, 2).map(r => r.key)).toEqual([1, 7]);
    expect(t.pathOf(1)).toEqual([1]);
  });
  test("200k-element array root", () => {
    const t = new TreeModel(Array.from({ length: 200000 }, (_, i) => i));
    expect(t.length).toBe(200000);
    expect(t.rows(199999, 200000)[0].key).toBe(199999);
  });
  test("expand/collapse node with 200k children", () => {
    const t = new TreeModel({ big: Array.from({ length: 200000 }, (_, i) => i) });
    t.toggle(0, true);
    expect(t.length).toBe(200001);
    expect(t.rows(200000, 200001)[0].key).toBe(199999);
    t.toggle(0, false);
    expect(t.length).toBe(1);
  });
  test("deep expand of a deeply nested value is iterative", () => {
    let v: unknown = 1;
    for (let i = 0; i < 20000; i++) v = [v];
    const t = new TreeModel({ v });
    t.toggle(0, true, true);
    expect(t.length).toBe(20001);
  });
  test("a plain object shaped like an invalid line is an object", () => {
    const t = new TreeModel({ rows: [{ invalid: true, raw: "keep me", other: { x: 1 } }] });
    t.toggle(0, true);
    expect(t.rows(1, 2)[0]).toMatchObject({ type: "object", childCount: 3 });
  });
  test("deep expand stops at 1,000,000 rows and reports it", () => {
    const t = new TreeModel({ a: Array.from({ length: 600_000 }, () => [1]) });
    expect(t.toggle(0, true, true)).toBe(true);
    expect(t.length).toBe(1_000_000);
    expect(new TreeModel(data).toggle(0, true, true)).toBe(false);
  });
  test("ancestorsOf: root-first ancestors, then the row itself", () => {
    const t = new TreeModel(data);
    t.toggle(0, true, true);
    expect(t.ancestorsOf(4).map(r => [r.index, r.key])).toEqual([[0, "team"], [1, "users"], [2, 0], [4, "role"]]);
    expect(t.ancestorsOf(0).map(r => r.index)).toEqual([0]);
    expect(t.ancestorsOf(99)).toEqual([]);
  });
  test("ancestorsOf the last item of a 200k-wide array", () => {
    const t = new TreeModel({ big: Array.from({ length: 200_000 }, (_, i) => i) });
    t.toggle(0, true);
    expect(t.ancestorsOf(200_000).map(r => [r.index, r.key])).toEqual([[0, "big"], [200_000, 199_999]]);
  });
});

describe("keeping expanded nodes across a reload", () => {
  const keys = (t: TreeModel) => new Set(t.expandedPaths().map((p) => JSON.stringify(p)));
  const old = () => {
    const t = new TreeModel({ a: { b: { c: 1 } }, x: [1, { y: 2 }] });
    t.reveal(["a", "b", "c"]); // expands a and a.b
    t.reveal(["x", 1, "y"]); // expands x and x[1]
    return t;
  };

  test("expandedPaths stops at its limit, keeping the first ones (parents first)", () => {
    expect(old().expandedPaths(2)).toEqual([["a"], ["a", "b"]]);
  });

  test("restoreExpanded re-expands existing paths", () => {
    expect(old().expandedPaths()).toEqual([["a"], ["a", "b"], ["x"], ["x", 1]]);
    const t = new TreeModel({ a: { b: { c: 9 } }, x: [1] });
    expect(t.restoreExpanded(keys(old()), 1e6)).toBe(false);
    expect(t.expandedPaths()).toEqual([["a"], ["a", "b"], ["x"]]); // x[1] is gone
    expect(t.length).toBe(5); // a, b, c, x, x[0]
  });

  test("restoreExpanded respects the limit", () => {
    const t = new TreeModel({ a: { b: { c: 9 } }, x: [1] });
    expect(t.restoreExpanded(keys(old()), 3)).toBe(true);
    expect(t.expandedPaths()).toEqual([["a"]]);
    expect(t.length).toBe(3);
  });
});

describe("structural changes keep the rows equal to a fresh model", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const at = (d: unknown, p: Seg[]): any => p.reduce<unknown>((v, s) => (v as Record<Seg, unknown>)[s], d);
  const set = (ps: Seg[][]) => new Set(ps.map((p) => JSON.stringify(p)));
  function check(make: () => unknown, open: Seg[][], op: TreeOp, lineKeys = false) {
    const root = make(), t = new TreeModel(root, { lineKeys });
    t.restoreExpanded(set(open), 1e6);
    const before = t.expandedPaths();
    const r = applyOp(root, op, new Map(), (j) => JSON.parse(j));
    if (op.k === "remove") t.removeNode(op.path);
    else if (op.k === "insert") t.insertNode(op.parent, op.index, at(r.root, op.parent));
    else t.renameNode(op.parent, op.from, op.to, at(r.root, op.parent));
    const fresh = new TreeModel(r.root, { lineKeys });
    fresh.restoreExpanded(set(before.map((p) => shiftPath(p, op)).filter((p): p is Seg[] => p !== null)), 1e6);
    expect(t.rows(0, t.length)).toEqual(fresh.rows(0, fresh.length));
    return t;
  }
  const make = () => ({ a: { b: [1, { c: 2 }, 3] }, d: "x", e: [{ f: 1 }, { g: 2, s: "y" }] });
  const open: Seg[][] = [["a"], ["a", "b"], ["a", "b", 1], ["e"], ["e", 1]];

  test("remove", () => {
    check(make, open, { k: "remove", path: ["a", "b", 0], id: 1 });
    check(make, open, { k: "remove", path: ["a", "b", 1], id: 1 }); // an expanded node with its rows
    check(make, open, { k: "remove", path: ["d"], id: 1 });
    check(make, open, { k: "remove", path: ["e", 0, "f"], id: 1 }); // under a collapsed parent
    check(make, open, { k: "remove", path: ["e", 1, "s"], id: 1 }); // changes the parent's preview
    check(make, [], { k: "remove", path: ["a", "b", 0], id: 1 }); // nothing shown
  });

  test("insert", () => {
    check(make, open, { k: "insert", parent: ["a", "b"], index: 1, json: '{"n":1}' });
    check(make, open, { k: "insert", parent: ["a", "b"], index: 3, json: "4" });
    check(make, open, { k: "insert", parent: [], index: 3, key: "z", json: "[1]" });
    check(make, open, { k: "insert", parent: [], index: 0, key: "first", json: "0" }); // the root rebuilt
    check(make, open, { k: "insert", parent: ["e", 1], index: 0, key: "h", json: "true" }); // a shown object rebuilt
    check(make, open, { k: "insert", parent: ["e", 0], index: 1, key: "h", json: "true" }); // collapsed
  });

  test("rename", () => {
    check(make, open, { k: "rename", parent: ["e", 1], from: "g", to: "k" });
    check(make, open, { k: "rename", parent: [], from: "a", to: "aa" }); // the root rebuilt, an expanded node renamed
    check(make, [], { k: "rename", parent: [], from: "d", to: "dd" });
  });

  test("the root emptied and filled again", () => {
    let root: unknown = { only: 1 };
    const t = new TreeModel(root);
    applyOp(root, { k: "remove", path: ["only"], id: 1 }, new Map(), JSON.parse);
    t.removeNode(["only"]);
    expect(t.rows(0, t.length)).toEqual(new TreeModel(root).rows(0, 1));
    root = applyOp(root, { k: "insert", parent: [], index: 0, key: "n", json: "2" }, new Map(), JSON.parse).root;
    t.insertNode([], 0, root);
    expect(t.rows(0, t.length)).toEqual(new TreeModel(root).rows(0, 1));
  });

  test("JSONL labels and invalid lines' line numbers follow", () => {
    const make2 = () => [{ a: 1 }, bad(2, "oops"), { a: 3 }];
    const t = check(make2, [], { k: "remove", path: [0], id: 1 }, true);
    expect(t.rows(0, 2).map((r) => r.key)).toEqual([1, 2]); // the invalid line was file line 2, now 1
    const t2 = check(make2, [], { k: "insert", parent: [], index: 0, json: '{"z":0}' }, true);
    expect(t2.rows(0, 4).map((r) => r.key)).toEqual([1, 2, 3, 4]);
  });

  test("rows carry their path", () => {
    const t = new TreeModel({ a: [5] });
    t.toggle(0, true);
    expect(t.rows(0, 2).map((r) => r.path)).toEqual([["a"], ["a", 0]]);
  });
});
