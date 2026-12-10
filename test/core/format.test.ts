import { describe, expect, test } from "vitest";
import { reformat, reformatLines, reformatText, styleOf } from "../../src/core/format";

const pretty = { indent: "  ", eol: "\n", sort: false };
const mini = { indent: null, eol: "\n", sort: false };

describe("reformat", () => {
  test("format and minify", () => {
    const t = '{"a":1,"b":[true,null,{"c":"x"}],"e":{},"f":[]}';
    expect(reformat(t, pretty)).toBe('{\n  "a": 1,\n  "b": [\n    true,\n    null,\n    {\n      "c": "x"\n    }\n  ],\n  "e": {},\n  "f": []\n}');
    expect(reformat(reformat(t, pretty), mini)).toBe(t);
    expect(reformat(" [ 1 , 2 ] ", mini)).toBe("[1,2]");
    expect(reformat('"s"', pretty)).toBe('"s"');
  });

  test("values are copied exactly: numbers, escapes, duplicate keys", () => {
    const t = '{"n":1.50,"big":12345678901234567890123,"e":1E+400,"s":"\\u00e9\\"\\n","s":2}';
    expect(reformat(t, mini)).toBe(t);
    expect(reformat(t, pretty)).toContain('"big": 12345678901234567890123');
    expect(reformat(t, pretty)).toContain('"s": "\\u00e9\\"\\n"');
  });

  test("indent and line ending as given", () => {
    expect(reformat("[1]", { indent: "\t", eol: "\r\n", sort: false })).toBe("[\r\n\t1\r\n]");
  });

  test("sort keys, deep, by decoded key; duplicates keep their order", () => {
    const t = '{"b":{"z":1,"y":[{"d":1,"c":2}]},"a":1,"\\u0061a":2,"b":3}';
    expect(reformat(t, { ...mini, sort: true })).toBe('{"a":1,"\\u0061a":2,"b":{"y":[{"c":2,"d":1}],"z":1},"b":3}');
  });

  test("invalid JSON is refused with its line and column", () => {
    expect(() => reformat('{\n  "a": 1,\n}', mini)).toThrow("line 3, column 1");
    expect(() => reformat("[1] x", mini)).toThrow("line 1, column 5");
    expect(() => reformat('["a"', mini)).toThrow("line 1, column 5");
    expect(() => reformat('{"a" 1}', mini)).toThrow();
    expect(() => reformat("[01]", mini)).toThrow();
    // Inside strings too (what JSON.parse refuses): raw control characters and bad escapes, keys included.
    for (const bad of ['["a\tb"]', '["a\nb"]', '["\\q"]', '["\\u12"]', '["\\u12G4"]', '["\\\\\\x"]', '{"\\q":1,"a":2}']) {
      expect(() => reformat(bad, mini), bad).toThrow("Not valid JSON at line");
      expect(() => reformat(bad, { ...mini, sort: true }), bad).toThrow("Not valid JSON at line");
    }
    const t = performance.now();
    expect(() => reformat('["' + "a".repeat(64), mini)).toThrow(); // no closing quote: refused at once, no exponential backtracking
    expect(performance.now() - t).toBeLessThan(500);
    expect(reformat('["\\\\", "\\"\\\\\\/\\b\\f\\n\\r\\t\\u00E9"]', mini)).toBe('["\\\\","\\"\\\\\\/\\b\\f\\n\\r\\t\\u00E9"]');
    expect(() => reformat("", mini)).toThrow();
  });
});

describe("reformatLines (JSONL)", () => {
  test("each line on its own; invalid and blank lines are kept as they are", () => {
    const t = '{ "b": 1, "a": 2 }\r\noops\r\n\r\n[ 1, 2 ]\r\n';
    expect(reformatLines(t, { ...mini, sort: true })).toBe('{"a":2,"b":1}\r\noops\r\n\r\n[1,2]\r\n');
    expect(reformatLines('{"a": 1}', mini)).toBe('{"a":1}');
    expect(reformatLines('{"b": "\\q"}\n{"a": 1}\n', mini)).toBe('{"b": "\\q"}\n{"a":1}\n'); // an invalid line stays as it is
  });
});

describe("styleOf", () => {
  test("the file's own layout: indent unit (or none) and line ending", () => {
    expect(styleOf('{\r\n    "a": 1\r\n}')).toEqual({ indent: "    ", eol: "\r\n" });
    expect(styleOf('{"a":1}\n')).toEqual({ indent: null, eol: "\n" });
    expect(styleOf('{\n\t"a": 1\n}')).toEqual({ indent: "\t", eol: "\n" });
  });
});

describe("reformatText", () => {
  test("JSONC (comments, trailing commas) is refused with the message", () => {
    for (const t of ['{"a": 1 // x\n}', '{"a": [1,]}'])
      expect(() => reformatText(t, "json", "minify", "  ")).toThrow("This file has comments or trailing commas, which Format, Minify and Sort Keys would remove.");
    expect(() => reformatText('{"a": 1 "b": 2}', "json", "minify", "  ")).toThrow("Not valid JSON at line 1");
  });

  test("JSON: format keeps the file's indent (one-line files get the given one), minify, sort keeps the layout; final newline kept", () => {
    const pretty4 = '{\r\n    "b": [1],\r\n    "a": 2\r\n}\r\n', flat = '{"b":[1],"a":2}';
    expect(reformatText(flat, "json", "format", "\t")).toBe('{\n\t"b": [\n\t\t1\n\t],\n\t"a": 2\n}');
    expect(reformatText('{"b": 1,\n  "a": 2}', "json", "format", "\t")).toBe('{\n  "b": 1,\n  "a": 2\n}');
    expect(reformatText(pretty4, "json", "minify", "  ")).toBe(flat + "\r\n");
    expect(reformatText(pretty4, "json", "sort", "  ")).toBe('{\r\n    "a": 2,\r\n    "b": [\r\n        1\r\n    ]\r\n}\r\n');
    expect(reformatText(flat, "json", "sort", "  ")).toBe('{"a":2,"b":[1]}');
  });

  test("JSONL: minify and sort line by line; format makes one JSON array, refused naming an invalid line", () => {
    const t = '{"b": 1, "a": 2}\n\n[ 3 ]\n';
    expect(reformatText(t, "jsonl", "sort", "  ")).toBe('{"a":2,"b":1}\n\n[3]\n');
    expect(reformatText(t, "jsonl", "format", "  ")).toBe('[\n  {\n    "b": 1,\n    "a": 2\n  },\n  [\n    3\n  ]\n]\n');
    expect(() => reformatText('{"a":1}\nnope\n', "jsonl", "format", "  ")).toThrow("Line 2 is not valid JSON");
  });
});
