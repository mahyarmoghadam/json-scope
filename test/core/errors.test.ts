import { describe, expect, it } from "vitest";
import { explainError } from "../../src/core/errors";

const cases: [string, string, number, number][] = [
  ["{'a': 1}", "Strings and keys need double quotes, not single quotes", 1, 2],
  ["{a: 1}", "Keys need double quotes", 1, 2],
  ['{"a": 1 "b": 2}', "Missing comma between values", 1, 9],
  ['{"a": 1} /* x', "A comment is not closed: add */", 1, 10],
  ['{"a": 1, /* c */ "b" 2}', "Invalid JSON (ColonExpected)", 1, 22],
  ['{"a": [1, 2', 'Unexpected end of file: a "]" or "}" is missing', 1, 12],
];

describe("explainError", () => {
  it.each(cases)("%j", (text, message, line, column) => {
    const e = explainError(text);
    expect([e.message, e.line, e.column]).toEqual([message, line, column]);
  });

  it("returns up to 3 context lines either side with real line numbers", () => {
    const text = ["{", '"a":1,', '"b":2,', '"c":3,', '"d":4,', '"e":5,', '"f":6,', '"g":7,', "}"].join("\n");
    const e = explainError(text);
    expect(e.line).toBe(9);
    expect(e.context.map((c) => c.line)).toEqual([6, 7, 8, 9]);
    expect(e.context[3].text).toBe("}");
  });

  it("handles CRLF without counting \r in column", () => {
    const e = explainError('{\r\n  "a": 1\r\n  "b": 2\r\n}');
    expect([e.line, e.column]).toEqual([3, 3]);
    expect(e.context[2].text).toBe('  "b": 2');
  });
});
