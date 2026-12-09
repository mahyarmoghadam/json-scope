// Usage: node scripts/gen-fixture.mjs <MB> [out]  — deterministic synthetic JSON of about <MB> megabytes.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 42;
/** Depth of each item's `nested` chain, to exercise deep trees. */
const NESTED_DEPTH = 20;
const WORDS = [
  "alpha", "bravo", "charlie", "delta", "echo", "river", "stone", "cloud", "orange", "signal",
  "harbor", "maple", "forest", "copper", "meadow", "silver", "summit", "lantern", "willow", "comet",
  "anchor", "breeze", "canyon", "ember", "falcon", "garden", "island", "jasper", "kestrel", "lagoon",
];
const CITIES = ["Springfield", "Riverton", "Lakeside", "Fairview", "Hillcrest", "Oakdale"];
const COUNTRIES = ["NZ", "CA", "IE", "AU", "NO", "PT"];
const EVENTS = ["created", "updated", "viewed", "shared", "archived"];
const UNICODE = "naïve café — 東京";
const BIG = 9007199254740993n; // 2^53 + 1: not a safe integer

export function generate(mb, out) {
  const rnd = mulberry32(SEED);
  const int = (n) => Math.floor(rnd() * n);
  const pick = (a) => a[int(a.length)];
  const date = () => new Date(Date.UTC(2020, 0, 1) + int(5 * 365 * 86400) * 1000).toISOString();
  const words = (n) => Array.from({ length: n }, () => pick(WORDS));
  const hex = (n) => Array.from({ length: n }, () => int(16).toString(16)).join("");

  const attributes = () => {
    const a = {};
    for (let k = 0; k < 20; k++) {
      const kind = k % 5;
      a[`attr_${k}`] = kind === 0 ? pick(WORDS) : kind === 1 ? int(10000) : kind === 2 ? rnd() < 0.5 : kind === 3 ? null : Math.round(rnd() * 1e4) / 100;
    }
    return a;
  };
  const nested = () => {
    let o = { level: NESTED_DEPTH, label: pick(WORDS), leaf: true };
    for (let d = NESTED_DEPTH - 1; d >= 0; d--) o = { level: d, label: pick(WORDS), child: o };
    return o;
  };
  const item = (i) => {
    const [first, last] = words(2);
    const it = {
      id: i + 1,
      uuid: [8, 4, 4, 4, 12].map(hex).join("-"),
      name: `${first[0].toUpperCase()}${first.slice(1)} ${last[0].toUpperCase()}${last.slice(1)}`,
      email: `${first}.${last}${i}@example.com`,
      createdAt: date(),
      price: Math.round(rnd() * 100000) / 100,
      active: rnd() < 0.7,
      rating: rnd() < 0.2 ? null : Math.round(rnd() * 50) / 10,
      tags: words(1 + int(5)),
      address: { street: `${1 + int(999)} ${pick(WORDS)} street`, city: pick(CITIES), country: pick(COUNTRIES), zip: String(10000 + int(90000)) },
      attributes: attributes(),
      history: Array.from({ length: 10 }, () => ({ at: date(), type: pick(EVENTS), note: `${pick(WORDS)} ${pick(WORDS)}` })),
      nested: nested(),
    };
    if (i % 50 === 0) it.description = UNICODE;
    if (i % 100 === 0) it.externalId = JSON.rawJSON(String(BIG + BigInt(i)));
    return it;
  };

  mkdirSync(dirname(out), { recursive: true });
  const chunks = [];
  let size = 0, count = 0;
  for (; size < mb * 1024 * 1024; count++) {
    const piece = (count ? ",\n" : "\n") + JSON.stringify(item(count), null, 4).replace(/^/gm, "        ");
    chunks.push(piece);
    size += piece.length;
  }
  const meta = { generator: "json-scope fixture", seed: SEED, count };
  const head = `{\n    "meta": ${JSON.stringify(meta, null, 4).replace(/\n/g, "\n    ")},\n    "items": [`;
  writeFileSync(out, head + chunks.join("") + "\n    ]\n}\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const mb = Number(process.argv[2] ?? 20);
  generate(mb, process.argv[3] ?? `test/fixtures/generated/${mb}mb.json`);
}
