import { expect, test } from "vitest";
import { parseDocument } from "../../src/core/parse";
import { prettyCapped, shownValue } from "../../src/core/value";

const doc = { a: [1, "two", null, true, [], {}], b: { "c d": { e: [{ f: -1.5 }] } }, g: "" };

test("prettyCapped matches JSON.stringify(v, null, 2) when uncapped", () => {
  expect(prettyCapped(doc, Infinity)).toEqual([JSON.stringify(doc, null, 2), false]);
  for (const v of [1, "s", null, [], {}]) expect(prettyCapped(v, Infinity)[0]).toBe(JSON.stringify(v, null, 2));
  // Big integers stay exact (parsed as raw JSON).
  const r = parseDocument(new TextEncoder().encode('{"id":123456789012345678901}'), "json");
  expect(r.ok && prettyCapped(r.root, Infinity)[0]).toBe('{\n  "id": 123456789012345678901\n}');
});

test("prettyCapped stops near max on a huge value", () => {
  const big = Array.from({ length: 100_000 }, (_, i) => ({ i }));
  const [text, truncated] = prettyCapped(big, 1000);
  expect(truncated).toBe(true);
  expect(text).toBe(JSON.stringify(big, null, 2).slice(0, 1000));
});

test("shownValue", () => {
  expect(shownValue("line1\nline2", 100)).toEqual({ type: "string", text: "line1\nline2", length: 11, count: null, truncated: false, embedded: false, table: null });
  expect(shownValue("x".repeat(50), 10)).toMatchObject({ text: "x".repeat(10), length: 50, truncated: true });
  expect(shownValue(' {"a":[1]}', 100)).toMatchObject({ type: "string", text: '{\n  "a": [\n    1\n  ]\n}', length: 10, embedded: true, table: null });
  expect(shownValue("{not json", 100)).toMatchObject({ text: "{not json", embedded: false });
  expect(shownValue("[1", 100).embedded).toBe(false);
  expect(shownValue({ a: 1, b: 2 }, 100)).toMatchObject({ type: "object", text: '{\n  "a": 1,\n  "b": 2\n}', length: null, count: 2, table: null });
  expect(shownValue(42, 100)).toMatchObject({ type: "number", text: "42", length: null, count: null, table: null });
});

test("shownValue gives arrays a table of their first rows", () => {
  expect(shownValue([{ a: 1, b: "x" }, { a: 2, c: { d: 1 } }, 5], 1000).table).toEqual({
    columns: ["value", "a", "b", "c"], rows: [["", "1", "x", ""], ["", "2", "", '{"d":1}'], ["5", "", "", ""]], total: 3,
    types: [["", "number", "string", ""], ["", "number", "", "object"], ["number", "", "", ""]],
  });
  expect(shownValue(["p", "q"], 1000)).toMatchObject({ count: 2, table: { columns: ["value"], rows: [["p"], ["q"]], total: 2 } });
  const big = shownValue(Array.from({ length: 5000 }, (_, i) => ({ i })), 1000).table!;
  expect([big.rows.length, big.total]).toEqual([100, 5000]);
  expect(shownValue([], 1000).table).toEqual({ columns: [], rows: [], types: [], total: 0 });
});
