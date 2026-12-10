/**
 * JSONC: JSON with `//` and `/* *\/` comments and trailing commas (tsconfig.json, VS Code settings).
 * `text` with each comment and trailing comma replaced by spaces, line breaks kept: same length, same offsets and line
 * numbers, so JSON.parse can read it and positions still point into the file. The same string if there is nothing to
 * blank. An unterminated block comment is left as it is (the parse then fails there).
 */
export function blankJsonc(text: string): string {
  const L = text.length, ranges: number[] = []; // start, end pairs, in order
  let comma = -1; // the last comma, until a value or a closing bracket follows it
  for (let i = 0; i < L; i++) {
    const c = text.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9) continue;
    if (c === 47) { // '/'
      const n = text.charCodeAt(i + 1);
      let end = -1;
      if (n === 47) { end = text.indexOf("\n", i); if (end < 0) end = L; }
      else if (n === 42) { end = text.indexOf("*/", i + 2); if (end >= 0) end += 2; }
      if (end >= 0) { ranges.push(i, end); i = end - 1; continue; }
    }
    if ((c === 125 || c === 93) && comma >= 0) {
      // A trailing comma: before the comments that came after it.
      let at = ranges.length;
      while (at > 0 && ranges[at - 2] > comma) at -= 2;
      ranges.splice(at, 0, comma, comma + 1);
    }
    comma = c === 44 ? i : -1;
    if (c === 34) { // a string: to its closing quote (one with an even number of backslashes before it)
      for (let j = i; ;) {
        j = text.indexOf('"', j + 1);
        if (j < 0) { i = L; break; }
        let k = j - 1;
        while (text.charCodeAt(k) === 92) k--;
        if ((j - k) % 2 === 1) { i = j; break; }
      }
    }
  }
  if (!ranges.length) return text;
  const out: string[] = [];
  let from = 0;
  for (let r = 0; r < ranges.length; r += 2) {
    out.push(text.slice(from, ranges[r]), text.slice(ranges[r], ranges[r + 1]).replace(/[^\r\n]/g, " "));
    from = ranges[r + 1];
  }
  out.push(text.slice(from));
  return out.join("");
}
