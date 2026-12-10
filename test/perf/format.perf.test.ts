import { expect, test } from "vitest";
import { reformat } from "../../src/core/format";

// A pretty-printed {"users": [...]} of about 100 MB, as in scan.perf.test.ts.
function bigFile(mb: number): string {
  const parts: string[] = ['{\n  "users": ['];
  let size = 0, n = 0;
  while (size < mb * 1048576) {
    const s = (n ? "," : "") + "\n    " + JSON.stringify({
      id: n, name: "User " + n, email: "user" + n + "@example.com", active: n % 2 === 0, score: n * 1.5,
      tags: ["a", "b", "c"], address: { street: n + " Main St", city: "City " + (n % 100), zip: String(10000 + (n % 90000)) },
    });
    parts.push(s); size += s.length; n++;
  }
  parts.push("\n  ]\n}\n");
  return parts.join("");
}

test("minify, format and sort keys of a 100 MB file", () => {
  const text = bigFile(100).trim(), ms: Record<string, number> = {};
  const time = (name: string, f: () => string) => { const t = performance.now(); const out = f(); ms[name] = performance.now() - t; return out; };
  const mini = time("minify", () => reformat(text, { indent: null, eol: "\n", sort: false }));
  const pretty = time("format", () => reformat(mini, { indent: "  ", eol: "\n", sort: false }));
  time("sort", () => reformat(text, { indent: "  ", eol: "\n", sort: true }));
  expect(JSON.parse(mini)).toEqual(JSON.parse(pretty));
  console.log(`100 MB: ${Object.entries(ms).map(([k, v]) => `${k} ${v.toFixed(0)} ms`).join(", ")}`);
  // Measured about 0.7 s, 1.5 s and 2.4-4.2 s (they run in a background thread, so these guard against regressions).
  expect(ms.minify).toBeLessThanOrEqual(2000);
  expect(ms.format).toBeLessThanOrEqual(3500);
  expect(ms.sort).toBeLessThanOrEqual(8000);
}, 300_000);
