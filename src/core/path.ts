import type { Seg } from "./types";

const IDENT = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

export function formatJsonPath(path: Seg[]): string {
  return path.reduce<string>((acc, s) => {
    if (typeof s === "number") return `${acc}[${s}]`;
    if (IDENT.test(s)) return `${acc}.${s}`;
    return `${acc}['${s.replace(/[\\']/g, "\\$&")}']`;
  }, "$");
}

export function formatJsPath(path: Seg[], root = "data"): string {
  return path.reduce<string>((acc, s) => {
    if (typeof s === "number") return `${acc}[${s}]`;
    if (IDENT.test(s)) return `${acc}.${s}`;
    return `${acc}[${JSON.stringify(s)}]`;
  }, root);
}
