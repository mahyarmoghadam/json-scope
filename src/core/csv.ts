import { cellOf, colLabel } from "./table";

const isRaw = (v: unknown) => JSON.isRawJSON(v);
/** Text gathered before it is encoded: far below V8's string limit (~512M chars), however few rows that takes. */
const CHUNK_CHARS = 8_000_000;

/**
 * One cell as an RFC 4180 field: the full value (strings as they are, objects and arrays as compact JSON, big numbers
 * exact, null as "null", a missing key empty, an empty string ""), quoted when it holds a comma, quote or line break.
 */
export function csvField(v: unknown): string {
  if (v === "") return '""';
  let s = v === undefined ? "" : typeof v === "string" ? v : isRaw(v) ? (v as { rawJSON: string }).rawJSON : JSON.stringify(v);
  // CSV injection (OWASP): a spreadsheet would run a string starting like a formula; a leading ' shows it as text.
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A row; never an empty line, which CSV readers skip (one column with nothing in it). */
const line = (fields: string[]) => (fields.join(",") || '""') + "\r\n";

/** The header and the rows `idx` of `arr` (the table's view, in its order) as UTF-8 CSV with a BOM and CRLF line ends. */
export function toCsv(arr: unknown[], cols: string[], idx: number[]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [enc.encode("\uFEFF" + line(cols.map((c) => csvField(colLabel(c)))))];
  // Encoded a piece at a time: the rows never become one large string.
  let s = "";
  for (const i of idx) {
    s += line(cols.map((c) => csvField(cellOf(arr[i], c))));
    if (s.length > CHUNK_CHARS) { parts.push(enc.encode(s)); s = ""; }
  }
  if (s) parts.push(enc.encode(s));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
