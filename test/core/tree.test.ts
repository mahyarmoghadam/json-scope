import { describe, expect, test } from "vitest";
import { invalidLines } from "../../src/core/parse";
import { TreeModel, preview, typeOf } from "../../src/core/tree";
import type { InvalidLine } from "../../src/core/types";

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
