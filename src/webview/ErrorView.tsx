import type { ExplainedError } from "../core/types";
import { toHost } from "./state";

const MB = 1024 * 1024;

export function ErrorView({ error, tooLarge, fatal }: { error?: ExplainedError; tooLarge?: number; fatal?: string }) {
  if (fatal !== undefined) {
    return (
      <section class="error-view" role="alert">
        <h2><span class="codicon codicon-error" aria-hidden="true" /> JSON Scope couldn't load this file: {fatal}</h2>
        <button type="button" onClick={() => toHost({ t: "openAsText" })}>Open as Text</button>
      </section>
    );
  }
  if (tooLarge !== undefined) {
    return (
      <section class="error-view" role="alert">
        <h2><span class="codicon codicon-warning" aria-hidden="true" /> This file is too large to view</h2>
        <p>{(tooLarge / MB).toFixed(1)} MB is above the 500 MB limit of JSON Scope.</p>
        <button type="button" onClick={() => toHost({ t: "openAsText" })}>Open as Text</button>
      </section>
    );
  }
  if (!error) return null;
  const width = String(error.context[error.context.length - 1]?.line ?? error.line).length;
  return (
    <section class="error-view" role="alert">
      <h2><span class="codicon codicon-error" aria-hidden="true" /> {error.message}</h2>
      <p>Line {error.line}, column {error.column}</p>
      <pre class="context">
        {error.context.map((c) => {
          const gutter = `${String(c.line).padStart(width)} | `;
          return c.line === error.line
            ? <span key={c.line} class="bad">{gutter}{c.text}{"\n"}{" ".repeat(gutter.length + error.column - 1)}^{"\n"}</span>
            : <span key={c.line}>{gutter}{c.text}{"\n"}</span>;
        })}
      </pre>
      <button type="button" onClick={() => toHost({ t: "openAsText", line: error.line, column: error.column })}>Go to error</button>
    </section>
  );
}
