import { expect, test } from "vitest";
import { invalidLines, parseDocument } from "../../src/core/parse";

const enc = (s: string) => new TextEncoder().encode(s);
test("parses json and counts nodes", () => {
  const r = parseDocument(enc('{"a":[1,2,{"b":null}]}'), "json");
  expect(r.ok && r.root).toEqual({ a: [1, 2, { b: null }] });
  expect(r.stats.nodes).toBe(6); expect(r.stats.bytes).toBe(22);
});
test("strips UTF-8 BOM", () => {
  expect(parseDocument(enc("\uFEFF[1]"), "json")).toMatchObject({ ok: true, root: [1] });
});
test("empty and whitespace-only file", () => {
  for (const s of ["", "  \n\t"]) {
    const r = parseDocument(enc(s), "json");
    expect(r.ok).toBe(false); expect(!r.ok && r.error.message).toBe("The file is empty");
  }
});
test("primitive and empty roots", () => {
  expect(parseDocument(enc("42"), "json")).toMatchObject({ ok: true, root: 42 });
  expect(parseDocument(enc("{}"), "json")).toMatchObject({ ok: true, root: {} });
});
test("keeps unsafe integers exact", () => {
  const r = parseDocument(enc('{"id":12345678901234567890,"n":1.5}'), "json");
  expect(JSON.stringify(r.ok && r.root)).toBe('{"id":12345678901234567890,"n":1.5}');
});
test("invalid json returns explained error", () => {
  const r = parseDocument(enc('{"a":1 "b":2}'), "json");
  expect(r.ok).toBe(false); expect(!r.ok && r.error.line).toBe(1);
});
test("jsonl with CRLF, blank lines and trailing newline", () => {
  const r = parseDocument(enc('{"a":1}\r\n\r\n{bad}\r\n{"a":2}\r\n'), "jsonl");
  expect(r.ok).toBe(true);
  const root = (r as any).root as unknown[];
  expect(root).toHaveLength(3);
  expect(root[1]).toMatchObject({ invalid: true, line: 3, raw: "{bad}" });
  expect(invalidLines.has(root[1] as object)).toBe(true);
  expect(invalidLines.has(root[0] as object)).toBe(false);
  expect(r.stats).toMatchObject({ lines: 3, invalidLines: 1 });
});
test("large valid array is not reported as a syntax error", () => {
  const r = parseDocument(enc("[" + "0,".repeat(199999) + "0]"), "json");
  expect(r.ok).toBe(true);
  expect(r.stats.nodes).toBe(200001);
});

test("JSONC parses; big integers keep their digits; a real error is found past a comment", () => {
  const ok = parseDocument(enc('{\n  // c\n  "n": 12345678901234567890,\n}'), "json");
  expect(ok.ok && JSON.stringify(ok.root)).toBe('{"n":12345678901234567890}');
  const bad = parseDocument(enc('{\n  /* c */ "a": 1\n  "b": 2\n}'), "json");
  expect(!bad.ok && [bad.error.message, bad.error.line]).toEqual(["Missing comma between values", 3]);
  const lines = parseDocument(enc('{"a": 1} // done\n'), "jsonl");
  expect(lines.ok && invalidLines.has((lines.root as object[])[0])).toBe(true); // JSONL: no leniency
});
