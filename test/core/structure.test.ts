import { describe, expect, test } from "vitest";
import { applyEdit, type TextEdit } from "../../src/core/edit";
import { deleteEdit, insertEdit, renameEdit, type Refusal } from "../../src/core/structure";
import type { Seg } from "../../src/core/types";

type Data = Record<string, unknown> | unknown[];
const isRefusal = (r: unknown): r is Refusal => typeof r === "object" && r !== null && "refused" in r;
const editOf = (r: unknown): TextEdit => {
  if (!r || isRefusal(r)) throw new Error(`no edit: ${JSON.stringify(r)}`);
  return "edit" in (r as object) ? (r as { edit: TextEdit }).edit : (r as TextEdit);
};
const at = (d: unknown, path: Seg[]) => path.reduce<unknown>((v, s) => (v as Record<Seg, unknown>)[s], d);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const data = { a: 1, b: [10, 20, 30], c: { x: true }, d: [7], e: {}, f: [] };
const layouts: Record<string, string> = {
  pretty: JSON.stringify(data, null, 2),
  oneLine: JSON.stringify(data),
  spaced: JSON.stringify(data).replace(/,/g, ", ").replace(/:/g, ": "),
};

/** The data with a key renamed, keeping its place. */
function renamed(o: Record<string, unknown>, from: string, to: string) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));
}

describe("every operation leaves valid JSON equal to the expected data", () => {
  for (const [name, text] of Object.entries(layouts)) {
    const check = (r: unknown, expected: unknown) => {
      const e = editOf(r), out = applyEdit(text, e);
      expect(JSON.parse(out)).toEqual(expected);
      expect(out.startsWith(text.slice(0, e.offset))).toBe(true);
      expect(out.endsWith(text.slice(e.offset + e.length))).toBe(true);
    };
    const del = (path: Seg[]) => {
      const exp = clone(data) as Data, parent = at(exp, path.slice(0, -1)) as Data, last = path[path.length - 1];
      if (Array.isArray(parent)) parent.splice(last as number, 1); else delete parent[last as string];
      check(deleteEdit(text, "json", path), exp);
    };
    test(`${name}: delete`, () => {
      for (const p of [["a"], ["c"], ["f"], ["b", 0], ["b", 1], ["b", 2], ["d", 0], ["c", "x"]] as Seg[][]) del(p);
    });
    test(`${name}: rename`, () => {
      check(renameEdit(text, "json", ["c"], "z"), renamed(data, "c", "z"));
      check(renameEdit(text, "json", ["c", "x"], "y"), { ...data, c: { y: true } });
    });
    test(`${name}: insert`, () => {
      check(insertEdit(text, "json", [], "g", "5"), { ...data, g: 5 });
      check(insertEdit(text, "json", ["b"], undefined, '{"q": 1}'), { ...data, b: [10, 20, 30, { q: 1 }] });
      check(insertEdit(text, "json", ["d"], undefined, "8"), { ...data, d: [7, 8] });
      check(insertEdit(text, "json", ["e"], "k", "null"), { ...data, e: { k: null } });
      check(insertEdit(text, "json", ["f"], undefined, '"s"'), { ...data, f: ["s"] });
      check(insertEdit(text, "json", ["c"], "y", "[1, 2]"), { ...data, c: { x: true, y: [1, 2] } });
    });
  }
});

describe("layout", () => {
  test("pretty layout", () => {
    const t = '{\n  "a": 1,\n  "b": 2\n}';
    expect(applyEdit(t, editOf(deleteEdit(t, "json", ["b"])))).toBe('{\n  "a": 1\n}');
    expect(applyEdit(t, editOf(deleteEdit(t, "json", ["a"])))).toBe('{\n  "b": 2\n}');
    expect(applyEdit(t, editOf(insertEdit(t, "json", [], "c", "3")))).toBe('{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}');
    const x = '{\n  "x": {}\n}';
    expect(applyEdit(x, editOf(insertEdit(x, "json", ["x"], "k", "1")))).toBe('{\n  "x": {\n    "k": 1\n  }\n}');
    const only = '{\n  "x": {\n    "k": 1\n  }\n}';
    expect(applyEdit(only, editOf(deleteEdit(only, "json", ["x", "k"])))).toBe('{\n  "x": {}\n}');
  });

  test("one-line stays one line", () => {
    const t = '{"a":1}';
    expect(applyEdit(t, editOf(insertEdit(t, "json", [], "b", "2")))).toBe('{"a":1,"b":2}');
    expect(applyEdit('[1, 2]', editOf(insertEdit('[1, 2]', "json", [], undefined, "3")))).toBe("[1, 2, 3]");
  });

  test("insert keeps CRLF", () => {
    const t = '{\r\n  "a": 1\r\n}\r\n', out = applyEdit(t, editOf(insertEdit(t, "json", [], "b", "2")));
    expect(out).toBe('{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n');
    const e = '{\r\n  "x": []\r\n}', outE = applyEdit(e, editOf(insertEdit(e, "json", ["x"], undefined, "1")));
    expect(outE).toBe('{\r\n  "x": [\r\n    1\r\n  ]\r\n}');
    expect(outE.replace(/\r\n/g, "")).not.toContain("\n");
  });
});

describe("keys", () => {
  test("rename and duplicate checks use decoded keys", () => {
    const t = '{"a":1,"\\u00e9":2}';
    expect(renameEdit(t, "json", ["a"], "é")).toEqual({ refused: '"é" already exists in this object.' });
    expect(insertEdit(t, "json", [], "é", "3")).toEqual({ refused: '"é" already exists in this object.' });
    const d = '{"k":1,"k":2}';
    expect(deleteEdit(d, "json", ["k"])).toEqual({ refused: 'This object has "k" twice. Edit it as text.' });
    expect(renameEdit(d, "json", ["k"], "z")).toEqual({ refused: 'This object has "k" twice. Edit it as text.' });
  });

  test("rename escapes the new key", () => {
    const t = '{"a":1}';
    expect(applyEdit(t, editOf(renameEdit(t, "json", ["a"], 'a"b')))).toBe('{"a\\"b":1}');
  });

  test("rename to the same name changes nothing", () => {
    const t = '{"a":1}';
    expect(applyEdit(t, editOf(renameEdit(t, "json", ["a"], "a")))).toBe(t);
  });

  test("deleteEdit reports index, key and exact valueText", () => {
    const t = '{\n  "a": 1,\n  "b": {\n    "x": [1, 2]\n  }\n}';
    const r = deleteEdit(t, "json", ["b"]) as { index: number; key?: string; valueText: string };
    expect(r.index).toBe(1);
    expect(r.key).toBe("b");
    expect(r.valueText).toBe('{\n    "x": [1, 2]\n  }');
    const i = deleteEdit('[5, 6]', "json", [1]) as { index: number; key?: string; valueText: string };
    expect(i).toMatchObject({ index: 1, valueText: "6" });
    expect(i.key).toBeUndefined();
  });

  test("insertEdit reports the new node's index", () => {
    expect((insertEdit('{"a":1,"b":2}', "json", [], "c", "3") as { index: number }).index).toBe(2);
    expect((insertEdit("[]", "json", [], undefined, "3") as { index: number }).index).toBe(0);
  });

  test("nothing there, wrong kind of container, the root", () => {
    expect(deleteEdit('{"a":1}', "json", ["z"])).toBeNull();
    expect(deleteEdit('{"a":1}', "json", [])).toBeNull();
    expect(renameEdit("[1]", "json", [0], "x")).toBeNull();
    expect(insertEdit('{"a":1}', "json", [], undefined, "1")).toBeNull(); // an object needs a key
    expect(insertEdit("[1]", "json", [], "k", "1")).toBeNull(); // an array takes no key
    expect(insertEdit('{"a":1}', "json", ["a"], "k", "1")).toBeNull(); // not a container
  });
});

describe("jsonl", () => {
  const t = '{"a":1}\n{"a":2}\n{"a":3}\n';

  test("delete a line", () => {
    const r = deleteEdit(t, "jsonl", [1]) as { edit: TextEdit; index: number; valueText: string };
    expect(applyEdit(t, r.edit)).toBe('{"a":1}\n{"a":3}\n');
    expect(r).toMatchObject({ index: 1, valueText: '{"a":2}' });
    expect(applyEdit(t, editOf(deleteEdit(t, "jsonl", [2])))).toBe('{"a":1}\n{"a":2}\n');
  });

  test("add a line", () => {
    expect(applyEdit(t, editOf(insertEdit(t, "jsonl", [], undefined, '{"a": 4}')))).toBe('{"a":1}\n{"a":2}\n{"a":3}\n{"a":4}\n');
    const noEnd = '{"a":1}';
    expect(applyEdit(noEnd, editOf(insertEdit(noEnd, "jsonl", [], undefined, '{"a":4}')))).toBe('{"a":1}\n{"a":4}');
    const crlf = '{"a":1}\r\n';
    expect(applyEdit(crlf, editOf(insertEdit(crlf, "jsonl", [], undefined, "2")))).toBe('{"a":1}\r\n2\r\n');
    expect((insertEdit(t, "jsonl", [], undefined, "1") as { index: number }).index).toBe(3);
  });

  test("inside a line stays on that line", () => {
    expect(applyEdit(t, editOf(insertEdit(t, "jsonl", [1], "b", "true")))).toBe('{"a":1}\n{"a":2,"b":true}\n{"a":3}\n');
    expect(applyEdit(t, editOf(renameEdit(t, "jsonl", [0, "a"], "z")))).toBe('{"z":1}\n{"a":2}\n{"a":3}\n');
    expect(applyEdit(t, editOf(deleteEdit(t, "jsonl", [2, "a"])))).toBe('{"a":1}\n{"a":2}\n{}\n');
  });

  test("rename or insert inside an invalid line → null", () => {
    const bad = '{"a":1}\n{"a": oops\n';
    expect(renameEdit(bad, "jsonl", [1, "a"], "z")).toBeNull();
    expect(insertEdit(bad, "jsonl", [1], "k", "1")).toBeNull();
    expect(applyEdit(bad, editOf(deleteEdit(bad, "jsonl", [1])))).toBe('{"a":1}\n'); // the whole line can go
  });
});
