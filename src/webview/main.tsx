import { render } from "preact";
import type { FromWebview, ToWebview } from "../shared/protocol";
import { App } from "./App";
import { isUndoRedoKey } from "./query";
import { attachWorker, fail, onHost, savePlaces, setHost } from "./state";
import "./styles.css";

declare function acquireVsCodeApi(): { postMessage(m: FromWebview): void };

const vscode = acquireVsCodeApi();
setHost((m) => vscode.postMessage(m)); // before the worker loads, so the error view's "Open as Text" works
render(<App />, document.body.appendChild(document.createElement("div")));

// Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z in a text box undo the typing only: stopped before VS Code's webview key handler
// (on window) can turn them into an undo of the document. The browser's own undo still runs (no preventDefault).
document.addEventListener("keydown", (e) => {
  if (isUndoRedoKey(e) && (e.target as Element).matches?.("input, textarea")) e.stopPropagation();
}, true);

// The webview CSP only allows blob: workers, so load the bundled worker source into a Blob.
fetch(document.body.dataset.worker!)
  .then((r) => {
    if (!r.ok) throw new Error(`worker script returned HTTP ${r.status}`);
    return r.text();
  })
  .then((src) => {
    attachWorker(new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" }))));
    savePlaces();
    window.addEventListener("message", (e: MessageEvent<ToWebview>) => onHost(e.data));
    vscode.postMessage({ t: "ready" });
  })
  .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
