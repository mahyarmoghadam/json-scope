import { expect, test } from "vitest";
import { applyEdit, editAt, jsonError, minifyJson } from "../../src/core/edit";
import type { JsonKind, Seg } from "../../src/core/types";

const put = (text: string, path: Seg[], json: string, kind: JsonKind = "json") => {
  const e = editAt(text, kind, path, json);
  return e && applyEdit(text, e);
};

const pretty = JSON.stringify({ a: { b: [1, { c: "x" }], d: true }, e: null }, null, 2);

test("replaces one value in a pretty file and leaves the rest alone", () => {
  expect(put(pretty, ["a", "b", 1, "c"], '"new"')).toBe(pretty.replace('"x"', '"new"'));
  expect(put(pretty, ["e"], "123456789012345678901")).toBe(pretty.replace('"e": null', '"e": 123456789012345678901'));
  // A multi-line value keeps its indentation.
  expect(put(pretty, ["a", "b"], '[\n  7,\n  8\n]')).toBe(pretty.replace(/\[\n {6}1,\n {6}\{\n {8}"c": "x"\n {6}\}\n {4}\]/, "[\n      7,\n      8\n    ]"));
  expect(JSON.parse(put(pretty, ["a"], '{\n  "z": 1\n}')!)).toEqual({ a: { z: 1 }, e: null });
  expect(put(pretty, [], "1")).toBe("1");
});

test("a minified file stays minified; CRLF files keep CRLF", () => {
  expect(put('{"a":{"b":1},"c":[1,2]}', ["a"], '{\n  "b": 2\n}')).toBe('{"a":{"b":2},"c":[1,2]}');
  expect(put('{"a":{"b":1},"c":[1,2]}', ["c", 1], "3")).toBe('{"a":{"b":1},"c":[1,3]}');
  const crlf = '{\r\n  "a": {\r\n    "b": 1\r\n  }\r\n}';
  expect(put(crlf, ["a"], '{\n  "b": 2\n}')).toBe('{\r\n  "a": {\r\n    "b": 2\r\n  }\r\n}');
});

test("keys that look alike, strings that look like JSON, and duplicate keys", () => {
  const text = '{"a.b":1,"s":"{\\"a\\":1}","a":{"b":2},"d":1,"d":2}';
  expect(put(text, ["a.b"], "9")).toBe(text.replace('"a.b":1', '"a.b":9'));
  expect(put(text, ["a", "b"], "9")).toBe(text.replace('"b":2', '"b":9'));
  expect(put(text, ["s"], '"t"')).toBe(text.replace('"{\\"a\\":1}"', '"t"'));
  expect(put(text, ["d"], "3")).toBe(text.replace('"d":2', '"d":3')); // JSON.parse shows the last duplicate
});

test("nothing at the path gives null", () => {
  expect(editAt(pretty, "json", ["nope"], "1")).toBeNull();
  expect(editAt(pretty, "json", ["a", "b", 5], "1")).toBeNull();
  expect(editAt(pretty, "json", ["a", "b", "0"], "1")).toBeNull(); // "0" is a key, not an index
});

test("JSONL: rows count non-blank lines; a whole line (even an invalid one) is replaced, on one line", () => {
  const text = '{"a":1}\n\n{oops\r\n{"a":{"b":3}}\n';
  expect(put(text, [1], '{\n  "fixed": true\n}', "jsonl")).toBe('{"a":1}\n\n{"fixed":true}\r\n{"a":{"b":3}}\n');
  expect(put(text, [2, "a", "b"], "4", "jsonl")).toBe('{"a":1}\n\n{oops\r\n{"a":{"b":4}}\n');
  expect(put(text, [2, "a"], '{ "c": [1, 2] }', "jsonl")).toBe('{"a":1}\n\n{oops\r\n{"a":{"c":[1,2]}}\n');
  expect(editAt(text, "jsonl", [3], "1")).toBeNull();
});

test("jsonError and minifyJson", () => {
  expect(jsonError('{"a": [1, 2]}')).toBeNull();
  expect(jsonError("123456789012345678901")).toBeNull();
  expect(jsonError("{a: 1}")).toMatch(/JSON/);
  expect(jsonError("")).not.toBeNull();
  expect(minifyJson('{\n  "a b": "x  \\"y\\"  z",\n  "c": [1, 2]\n}')).toBe('{"a b":"x  \\"y\\"  z","c":[1,2]}');
});
