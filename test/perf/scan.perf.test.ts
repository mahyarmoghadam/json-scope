import { expect, test } from "vitest";
import { locate } from "../../src/core/scan";

// A pretty-printed {"users": [...]} of at least 100 MB, in the shape of an API response.
function bigFile(mb: number): { text: string; n: number } {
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
  return { text: parts.join(""), n };
}

test("locate the last item of a 100 MB file", () => {
  const { text, n } = bigFile(100);
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    const l = locate(text, "json", ["users", n - 1, "name"]);
    best = Math.min(best, performance.now() - t);
    expect(text.slice(l!.offset, l!.offset + l!.length)).toBe(`"User ${n - 1}"`);
  }
  console.log(`locate last of ${n} items: ${best.toFixed(0)} ms`);
  expect(best).toBeLessThanOrEqual(250);
}, 120_000);
