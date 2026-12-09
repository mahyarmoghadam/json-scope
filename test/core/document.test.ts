import { expect, test } from "vitest";
import { applyRecord, makeEdit } from "../../src/core/document";
import { applyEdit, editAt } from "../../src/core/edit";

const pretty = JSON.stringify({ a: { b: { c: [1, 2], d: "x" } }, s: "ok" }, null, 2);

test("round trip", () => {
  const r = makeEdit(pretty, "json", ["a", "b"], '{"x":1}')!;
  const after = applyRecord(pretty, r, "redo");
  expect(after).toBe(applyEdit(pretty, editAt(pretty, "json", ["a", "b"], '{"x":1}')!));
  expect(applyRecord(after, r, "undo")).toBe(pretty);
  expect(r.line).toBeUndefined();
});

test("crlf", () => {
  const crlf = pretty.replace(/\n/g, "\r\n");
  const r = makeEdit(crlf, "json", ["a", "b"], '{\n  "y": [\n    1\n  ]\n}')!;
  const after = applyRecord(crlf, r, "redo");
  expect(after).toContain('"y": [\r\n');
  expect(applyRecord(after, r, "undo")).toBe(crlf);
});

test("stacked undo", () => {
  const r1 = makeEdit(pretty, "json", ["s"], '"one"')!;
  const t1 = applyRecord(pretty, r1, "redo");
  const r2 = makeEdit(t1, "json", ["a", "b", "d"], '"longer value"')!;
  const t2 = applyRecord(t1, r2, "redo");
  expect(JSON.parse(t2)).toMatchObject({ s: "one", a: { b: { d: "longer value" } } });
  expect(applyRecord(applyRecord(t2, r2, "undo"), r1, "undo")).toBe(pretty);
});

test("jsonl line", () => {
  const text = '{"a":1}\n\nnot json\n{"b":2}\n';
  const r = makeEdit(text, "jsonl", [1], '{"fixed":true}')!;
  expect(r.line).toBe(3);
  expect(r.oldText).toBe("not json");
  const after = applyRecord(text, r, "redo");
  expect(after).toBe('{"a":1}\n\n{"fixed":true}\n{"b":2}\n');
  expect(applyRecord(after, r, "undo")).toBe(text);
  // A value inside a line is not a whole line: no line number.
  expect(makeEdit(text, "jsonl", [2, "b"], "3")!.line).toBeUndefined();
});

test("missing path", () => {
  expect(makeEdit(pretty, "json", ["nope"], "1")).toBeNull();
});
