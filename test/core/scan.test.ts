import { describe, expect, test } from "vitest";
import { container, locate, nthLine } from "../../src/core/scan";

const val = (t: string, l: { offset: number; length: number } | null) => (l ? t.slice(l.offset, l.offset + l.length) : null);

describe("locate", () => {
  const t = '{"a": 1, "b": [10, {"c": "x"}], "d": null}';

  test("locate finds values, members and neighbours", () => {
    expect(val(t, locate(t, "json", ["b", 1, "c"]))).toBe('"x"');
    expect(val(t, locate(t, "json", ["b", 0]))).toBe("10");
    const b = locate(t, "json", ["b"])!;
    expect(val(t, b)).toBe('[10, {"c": "x"}]');
    expect(b.index).toBe(1);
    expect(t.slice(b.member.start, b.member.end)).toBe('"b": [10, {"c": "x"}]');
    expect(t.slice(b.member.keyStart, b.member.keyEnd)).toBe('"b"');
    expect(t.slice(b.prev!.keyStart, b.prev!.keyEnd)).toBe('"a"');
    expect(t.slice(b.next!.keyStart, b.next!.keyEnd)).toBe('"d"');
    expect(t[b.open]).toBe("{");
    expect(t[b.close]).toBe("}");
    expect(b.duplicate).toBe(false);
    const item = locate(t, "json", ["b", 1])!;
    expect(item.member.keyStart).toBe(-1);
    expect(t.slice(item.prev!.start, item.prev!.end)).toBe("10");
    expect(item.next).toBeNull();
  });

  test("strings with brackets and escapes are skipped", () => {
    const s = '{"s": "}]\\"[{", "t": 2}';
    expect(val(s, locate(s, "json", ["t"]))).toBe("2");
    expect(val(s, locate(s, "json", ["s"]))).toBe('"}]\\"[{"');
  });

  test("escaped keys match by value", () => {
    const s = '{"a\\"b": 1, "\\u00e9": 2}';
    expect(val(s, locate(s, "json", ['a"b']))).toBe("1");
    expect(val(s, locate(s, "json", ["é"]))).toBe("2");
  });

  test("duplicate keys: the last wins and is flagged", () => {
    const s = '{"k": 1, "x": 0, "k": 2}';
    const l = locate(s, "json", ["k"])!;
    expect(val(s, l)).toBe("2");
    expect(l.duplicate).toBe(true);
    expect(locate(s, "json", ["x"])!.duplicate).toBe(false);
  });

  test("missing path → null", () => {
    expect(locate(t, "json", ["nope"])).toBeNull();
    expect(locate(t, "json", ["b", 5])).toBeNull();
    expect(locate(t, "json", ["b", "0"])).toBeNull(); // "0" is a key, not an index
    expect(locate(t, "json", ["a", "x"])).toBeNull(); // a number has no members
  });

  test("big numbers", () => {
    const s = '{"n": 12345678901234567890}';
    expect(val(s, locate(s, "json", ["n"]))).toBe("12345678901234567890");
  });

  test("pretty layout with nested containers", () => {
    const s = '{\n  "a": {\n    "x": [1, 2]\n  },\n  "b": 3\n}\n';
    expect(val(s, locate(s, "json", ["b"]))).toBe("3");
    expect(val(s, locate(s, "json", ["a", "x", 1]))).toBe("2");
  });
});

describe("container", () => {
  test("container lists count, last member and keys", () => {
    const s = '{"a":1,"b":{"z":2}}';
    const c = container(s, "json", [])!;
    expect(c.count).toBe(2);
    expect([...c.keys!]).toEqual(["a", "b"]);
    expect(s.slice(c.last!.start, c.last!.end)).toBe('"b":{"z":2}');
    expect(s[c.open]).toBe("{");
    expect(s[c.close]).toBe("}");
    const e = '{"x": []}';
    const ec = container(e, "json", ["x"])!;
    expect(ec.count).toBe(0);
    expect(ec.last).toBeNull();
    expect(ec.keys).toBeNull();
    expect(container(e, "json", ["nope"])).toBeNull();
    expect(container('{"n": 1}', "json", ["n"])).toBeNull(); // not a container
  });
});

describe("jsonl", () => {
  const t = '{"a":1}\n\n{"a":2}\n';

  test("jsonl lines", () => {
    expect(val(t, locate(t, "jsonl", [1, "a"]))).toBe("2");
    expect(val(t, nthLine(t, 1))).toBe('{"a":2}');
    expect(nthLine(t, 2)).toBeNull();
    const line = locate(t, "jsonl", [1])!;
    expect(val(t, line)).toBe('{"a":2}');
    expect(line.index).toBe(1);
    expect(t.slice(line.member.start, line.member.end)).toBe('{"a":2}\n'); // the line with its line break
  });

  test("crlf lines", () => {
    const s = '{"a":1}\r\n{"a":2}\r\n';
    expect(val(s, nthLine(s, 1))).toBe('{"a":2}');
    expect(val(s, locate(s, "jsonl", [0, "a"]))).toBe("1");
  });
});
