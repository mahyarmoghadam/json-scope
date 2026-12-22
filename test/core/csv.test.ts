import { describe, expect, test } from "vitest";
import { csvField, toCsv } from "../../src/core/csv";
import { columnsOf, tableView } from "../../src/core/table";
import { parseText } from "../../src/core/parse";

const BOM = "﻿";
const text = (b: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
const csv = (arr: unknown[], cols = columnsOf(arr), idx = arr.map((_, i) => i)) => text(toCsv(arr, cols, idx));

describe("csvField", () => {
  test("plain values as JSON writes them; strings as they are", () => {
    expect(csvField("abc")).toBe("abc");
    expect(csvField(12.5)).toBe("12.5");
    expect(csvField(true)).toBe("true");
    expect(csvField(null)).toBe("null");
    expect(csvField(undefined)).toBe("");
    expect(csvField("")).toBe('""'); // an empty string is not a missing key
  });

  test("commas, quotes and line breaks are quoted, quotes doubled", () => {
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
    expect(csvField("a\r\nb")).toBe('"a\r\nb"');
    expect(csvField(" padded ")).toBe(" padded ");
  });

  test("objects and arrays as compact JSON, quoted when needed", () => {
    expect(csvField({ a: 1, b: [1, 2] })).toBe('"{""a"":1,""b"":[1,2]}"');
    expect(csvField([])).toBe("[]");
    expect(csvField({})).toBe("{}");
  });

  test("big numbers keep their digits, also inside objects", () => {
    const v = parseText('{"id": 12345678901234567890, "o": {"x": 98765432109876543210}}') as Record<string, unknown>;
    expect(csvField(v.id)).toBe("12345678901234567890");
    expect(csvField(v.o)).toBe('"{""x"":98765432109876543210}"');
  });

  test("a string that a spreadsheet would run as a formula starts with '", () => {
    expect(csvField("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("-x")).toBe("'-x");
    expect(csvField("@cmd")).toBe("'@cmd");
    expect(csvField("\tx")).toBe("'\tx");
    expect(csvField('=HYPERLINK("a,b")')).toBe(`"'=HYPERLINK(""a,b"")"`);
    expect(csvField(-5)).toBe("-5"); // numbers are not formulas
    expect(csvField("a=b")).toBe("a=b");
  });

  test("long values are not cut", () => {
    const long = "x".repeat(5000);
    expect(csvField(long)).toBe(long);
    expect(csvField({ s: long })).toBe(`"{""s"":""${long}""}"`);
  });
});

describe("toCsv", () => {
  test("a UTF-8 BOM, a header row in column order, CRLF line ends", () => {
    const bytes = toCsv([{ b: 1, a: 2 }], ["b", "a"], [0]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text(bytes)).toBe(`${BOM}b,a\r\n1,2\r\n`);
  });

  test("missing keys are empty, null is null, non-object elements fill the value column", () => {
    const arr = [{ a: 1 }, { b: null }, 7];
    expect(columnsOf(arr)).toEqual(["value", "a", "b"]);
    expect(csv(arr)).toBe(`${BOM}value,a,b\r\n,1,\r\n,,null\r\n7,,\r\n`);
  });

  test("Unicode survives the round trip", () => {
    const arr = [{ name: "Zoë 東京 🚀", note: "Grüße, ça va?" }];
    expect(csv(arr)).toBe(`${BOM}name,note\r\nZoë 東京 🚀,"Grüße, ça va?"\r\n`);
  });

  test("header names are escaped like cells", () => {
    expect(csv([{ "a,b": 1, 'q"': 2 }])).toBe(`${BOM}"a,b","q"""\r\n1,2\r\n`);
  });

  test("only the given rows, in the given order: the table's sort and filters", () => {
    const arr = [{ n: "A", v: 3 }, { n: "B", v: 1 }, { n: "C", v: 2 }, { n: "D", v: 10 }];
    const cols = columnsOf(arr);
    const idx = tableView(arr, cols, { col: "v", dir: -1 }, { v: "<5" });
    expect(idx).toEqual([0, 2, 1]);
    expect(csv(arr, cols, idx)).toBe(`${BOM}n,v\r\nA,3\r\nC,2\r\nB,1\r\n`);
  });

  test("one column: an empty or missing value is never a blank line (readers skip those)", () => {
    expect(csv([{ a: "x" }, { a: "" }, {}, { a: "y" }], ["a"])).toBe(`${BOM}a\r\nx\r\n""\r\n""\r\ny\r\n`);
  });

  test("a few huge cells: encoded in pieces well under the string limit", () => {
    const big = "x".repeat(3_000_000);
    const out = toCsv([{ a: big }, { a: big }, { a: big }, { a: big }], ["a"], [0, 1, 2, 3]);
    expect(out.length).toBe(3 + 3 + 4 * (3_000_000 + 2)); // BOM, "a" CRLF, then each row and its CRLF
  });

  test("no rows: the header only", () => {
    expect(csv([{ a: 1 }], ["a"], [])).toBe(`${BOM}a\r\n`);
  });

  test("many rows across encoding chunks", () => {
    const arr = Array.from({ length: 25_001 }, (_, i) => ({ i, s: `r${i}` }));
    const lines = csv(arr).split("\r\n");
    expect(lines).toHaveLength(25_003); // header + rows + the empty string after the last CRLF
    expect(lines[25_001]).toBe("25000,r25000");
  });
});
