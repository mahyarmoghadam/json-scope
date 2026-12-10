import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import type { ExplainedError } from "./types";

const CONTEXT = 3;

function describe(text: string, e: ParseError): string {
  const at = text[e.offset];
  const prev = text.slice(0, e.offset).trimEnd().slice(-1);
  if (at === "'") return "Strings and keys need double quotes, not single quotes";
  if (at !== undefined && /[A-Za-z_$]/.test(at) && (prev === "{" || prev === ","))
    return "Keys need double quotes";
  if (prev === "," && (at === "}" || at === "]")) return `Trailing comma: remove the comma before "${at}"`;
  if (printParseErrorCode(e.error) === "CommaExpected") return "Missing comma between values";
  if (printParseErrorCode(e.error) === "UnexpectedEndOfComment") return "A comment is not closed: add */";
  if (e.offset >= text.length) return 'Unexpected end of file: a "]" or "}" is missing';
  return `Invalid JSON (${printParseErrorCode(e.error)})`;
}

/** Only call after JSON.parse has failed. Comments and trailing commas are allowed (JSONC), so they are not reported. */
export function explainError(text: string): ExplainedError {
  const errors: ParseError[] = [];
  parse(text, errors, { disallowComments: false, allowTrailingComma: true, allowEmptyContent: false });
  const e = errors[0] ?? { error: 1 as ParseError["error"], offset: text.length, length: 0 };
  const before = text.slice(0, e.offset);
  const line = before.split(/\r\n|\n|\r/).length;
  const column = e.offset - Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r"));
  const lines = text.split(/\r\n|\n|\r/);
  const context = [];
  for (let n = Math.max(1, line - CONTEXT); n <= Math.min(lines.length, line + CONTEXT); n++)
    context.push({ line: n, text: lines[n - 1] });
  return { message: describe(text, e), line, column, context };
}
