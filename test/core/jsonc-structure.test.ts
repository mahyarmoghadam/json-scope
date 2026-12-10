import { expect, test } from "vitest";
import { applyEdit, type TextEdit } from "../../src/core/edit";
import { blankJsonc } from "../../src/core/jsonc";
import { deleteEdit, insertEdit } from "../../src/core/structure";
import type { Seg } from "../../src/core/types";

const editOf = (r: unknown): TextEdit => {
  if (!r || "refused" in (r as object)) throw new Error(`no edit: ${JSON.stringify(r)}`);
  return "edit" in (r as object) ? (r as { edit: TextEdit }).edit : (r as TextEdit);
};
const del = (t: string, path: Seg[]) => applyEdit(t, editOf(deleteEdit(t, "json", path)));
const add = (t: string, parent: Seg[], key: string | undefined, json: string) => applyEdit(t, editOf(insertEdit(t, "json", parent, key, json)));
const data = (t: string) => JSON.parse(blankJsonc(t));

const C = '{\n  // about a\n  "a": 1, // a note\n  /* about b */\n  "b": 2,\n  "c": 3 // c note\n}\n';

test("delete takes the comments the member owns, and no others", () => {
  expect(del(C, ["a"])).toBe('{\n  /* about b */\n  "b": 2,\n  "c": 3 // c note\n}\n');
  expect(del(C, ["b"])).toBe('{\n  // about a\n  "a": 1, // a note\n  "c": 3 // c note\n}\n');
  expect(del(C, ["c"])).toBe('{\n  // about a\n  "a": 1, // a note\n  /* about b */\n  "b": 2,\n}\n');
});

test("trailing commas: delete and add leave valid JSONC", () => {
  expect(del("[1, 2,]", [1])).toBe("[1,]");
  expect(del("[1,]", [0])).toBe("[]");
  expect(add("[1, 2,]", [], undefined, "3")).toBe("[1, 2, 3,]");
});

test("add after a member with a line comment puts the comma before the comment", () => {
  expect(add('{\n  "a": 1 // n\n}', [], "b", "2")).toBe('{\n  "a": 1, // n\n  "b": 2\n}');
  expect(add('{\n  "a": 1, // n\n}', [], "b", "2")).toBe('{\n  "a": 1, // n\n  "b": 2,\n}');
});

test("add to an empty container that holds a comment keeps the comment", () => {
  expect(add("{\n  // none yet\n}", [], "k", "1")).toBe('{\n  // none yet\n  "k": 1\n}');
  expect(add("{ /* none */ }", [], "k", "1")).toBe('{ /* none */ "k":1 }');
});

test("strings that look like comments are not comments; CRLF kept", () => {
  const t = '{\r\n  "glob": "src/**/*.ts", // g\r\n  "u": "http://x"\r\n}';
  expect(del(t, ["glob"])).toBe('{\r\n  "u": "http://x"\r\n}');
  expect(del(t, ["u"])).toBe('{\r\n  "glob": "src/**/*.ts", // g\r\n}');
});

test("a member sharing its line keeps the line's indent", () => {
  const t = '[\n  1, 2, // two\n  3\n]';
  expect(del(t, [0])).toBe('[\n  2, // two\n  3\n]');
  expect(del(t, [1])).toBe('[\n  1, \n  3\n]');
});

test("comments in a block comment's lines or with quotes and brackets are left whole", () => {
  const t = '{\n  /* "x": {\n     ] */\n  "a": 1,\n  "b": 2\n}';
  expect(del(t, ["a"])).toBe('{\n  "b": 2\n}');
  expect(del(t, ["b"])).toBe('{\n  /* "x": {\n     ] */\n  "a": 1\n}'); // no comment near "b": today's range
});

test("review: plain JSON with // or /* in a string deletes as before", () => {
  expect(del('{"a": 1, "url": "http://x"}', ["url"])).toBe('{"a": 1}');
  expect(del('["a", "src/**/*.ts"]', [1])).toBe('["a"]');
  expect(del('{"a":1,"repo":{"url":"https://x/y"}}', ["repo"])).toBe('{"a":1}');
  expect(applyEdit('{"a":1,"u":"http://x"}', editOf(deleteEdit('{"a":1,"u":"http://x"}', "jsonl", [0, "u"])))).toBe('{"a":1}');
});

test("review: a comment between a value and its comma", () => {
  expect(del('{\n  "a": 1 /* px */,\n  "b": 2\n}', ["a"])).toBe('{\n  "b": 2\n}');
  expect(del("[1 /*c*/, 2]", [0])).toBe("[2]");
  expect(add('{\n  "a": 1 /* px */,\n}', [], "b", "2")).toBe('{\n  "a": 1 /* px */,\n  "b": 2,\n}');
});

test("review: add never lands inside a // comment", () => {
  expect(add('[\n  "plain",\n  /* x */ null, // note\n]', [], undefined, "3")).toBe('[\n  "plain",\n  /* x */ null, // note\n  3,\n]');
  expect(add('{"a": 1 // c\n}', [], "b", "2")).toBe('{"a": 1, // c\n"b": 2\n}');
});

test("review: a comma on the line after a // comment goes with the member", () => {
  expect(del('[\n  "x" // c0\n, // c1\n  2\n]', [0])).toBe("[\n // c1\n  2\n]");
  expect(del("[/*a*/ 1 // x\n, 2]", [0])).toBe("[/*a*/ \n 2]");
  expect(del('{\n  "a": 1,\n  "c": 2 // c\n, /* t */\n}', ["c"])).toBe('{\n  "a": 1,\n /* t */\n}');
});

test("review: CRLF stays CRLF", () => {
  expect(add('{\r\n  "a": 1, // note\r\n  "b": 2 // last\r\n}', [], "c", "3")).toBe('{\r\n  "a": 1, // note\r\n  "b": 2, // last\r\n  "c": 3\r\n}');
  expect(add("{\r\n  // none yet\r\n}", [], "k", "1")).toBe('{\r\n  // none yet\r\n  "k": 1\r\n}');
  expect(del("[\r\n  /*x*/ 1, // one\r\n  2\r\n]", [0])).toBe("[\r\n  /*x*/ \r\n  2\r\n]");
});

test("review: add does not copy comments between the last key and its value", () => {
  expect(add('{"a" /*x*/ : /*y*/ 1}', [], "b", "2")).toBe('{"a" /*x*/ : /*y*/ 1,"b": 2}');
  expect(add('{\n  "a": // why\n    1\n}', [], "b", "2")).toBe('{\n  "a": // why\n    1,\n  "b": 2\n}');
});

test("review: on a shared line, a comment before the next member stays with it", () => {
  expect(del("[1, /* second */ 2]", [0])).toBe("[/* second */ 2]");
  expect(del('{"a": 1, /* about b */ "b": 2}', ["a"])).toBe('{/* about b */ "b": 2}');
});

test("every delete in a JSONC text gives valid JSONC with the member gone", () => {
  const J = '{\n  // "x": {\n  "a": /* } */ 1, // ]\n  "b": [1, /* , */ 2,],\n  "c": "//", /* "d": 0 */\n  "e": {"f": 1,}, // e\n}';
  const d = data(J);
  for (const path of [["a"], ["b"], ["b", 0], ["b", 1], ["c"], ["e"], ["e", "f"]] as Seg[][]) {
    const want = structuredClone(d), parent = path.slice(0, -1).reduce<any>((v, s) => v[s], want), last = path[path.length - 1];
    if (Array.isArray(parent)) parent.splice(last as number, 1); else delete parent[last];
    expect(data(del(J, path)), JSON.stringify(path)).toEqual(want);
  }
  for (const t of [C, J]) for (const k of Object.keys(data(t))) expect(data(add(t, [], "new", "[1]")).new, k).toEqual([1]);
});
