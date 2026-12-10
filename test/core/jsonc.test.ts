import { expect, test } from "vitest";
import { blankJsonc } from "../../src/core/jsonc";

test("comments and trailing commas become spaces; strings, offsets and line breaks stay", () => {
  const t = '{\r\n  // a "quote" } ]\r\n  "u": "http://x/*y*/", /* b\n c */ "a": [1, 2,],\n}';
  const b = blankJsonc(t);
  expect(b.length).toBe(t.length);
  expect(JSON.parse(b)).toEqual({ u: "http://x/*y*/", a: [1, 2] });
  expect(b.split("\n").length).toBe(t.split("\n").length);
  expect(b.includes("\r\n")).toBe(true);
});

test("nothing to blank: the same string", () => {
  const t = '{"a": "//", "b": [1, 2], "c": "a,]"}';
  expect(blankJsonc(t)).toBe(t);
});

test("escaped quotes and a trailing comma before a comment", () => {
  expect(JSON.parse(blankJsonc('["a\\"//", 1, /* x */ ]'))).toEqual(['a"//', 1]);
  expect(JSON.parse(blankJsonc('["a\\\\", 2, // x\n]'))).toEqual(["a\\", 2]);
});

test("an unterminated block comment is left in place", () => {
  expect(blankJsonc("[1] /* x")).toBe("[1] /* x");
});
