import * as vscode from "vscode";
import { applyEdit, editAt, jsonError } from "../core/edit";
import type { Stats } from "../core/types";
import type { FromWebview, ToWebview } from "../shared/protocol";
import { getHtml } from "./html";

export const MB = 1024 * 1024;
const TOO_LARGE = 500 * MB;

/** Files already offered for JSON Scope (or opened as text from it): not asked again this session. */
export const asked = new Set<string>();

export async function openAsText(uri: vscode.Uri, line?: number, column?: number): Promise<void> {
  asked.add(uri.toString()); // before the text tab opens, or the large-file prompt would offer JSON Scope again
  await vscode.commands.executeCommand("vscode.openWith", uri, "default");
  const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
  if (!editor || line === undefined) return;
  const pos = new vscode.Position(Math.max(0, line - 1), Math.max(0, (column ?? 1) - 1));
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
}

const kindOf = (uri: vscode.Uri) => (/\.(jsonl|ndjson|jsonlines)$/i.test(uri.path) ? "jsonl" : "json");
const isPath = (p: unknown): p is (string | number)[] =>
  Array.isArray(p) && p.every((s) => typeof s === "string" || (Number.isInteger(s) && s >= 0));

/** Writes `json` at `path` into the file as it is on disk now, changing only that value's text. */
async function writeValue(uri: vscode.Uri, path: (string | number)[], json: string): Promise<void> {
  const err = jsonError(json);
  if (err) throw new Error(`Not valid JSON: ${err}`);
  const bytes = await vscode.workspace.fs.readFile(uri);
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = new TextDecoder("utf-8").decode(bytes); // drops the BOM; put back below
  const e = editAt(text, kindOf(uri), path, json);
  if (!e) throw new Error("That value is no longer in the file. Was it changed outside JSON Scope?");
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode((bom ? "\ufeff" : "") + applyEdit(text, e)));
}

export class JsonScopeEditorProvider implements vscode.CustomReadonlyEditorProvider {
  readonly panels = new Map<vscode.WebviewPanel, vscode.Uri>();
  /** Per panel, set once its file has loaded (read by the integration tests via the activate() return value). */
  readonly stats = new Map<vscode.WebviewPanel, Stats>();
  active: vscode.WebviewPanel | undefined;

  constructor(private readonly extensionUri: vscode.Uri, private readonly status: vscode.StatusBarItem) {}

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose() {} };
  }

  resolveCustomEditor(doc: vscode.CustomDocument, panel: vscode.WebviewPanel): void {
    const { uri } = doc;
    panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")] };
    panel.webview.html = getHtml(panel.webview, this.extensionUri);
    this.panels.set(panel, uri);
    if (panel.active) this.active = panel;
    panel.onDidChangeViewState(() => {
      if (panel.active) this.active = panel;
      else if (this.active === panel) this.active = undefined;
      this.updateStatus();
    });
    panel.onDidDispose(() => {
      this.panels.delete(panel);
      this.stats.delete(panel);
      if (this.active === panel) this.active = undefined;
      this.updateStatus();
    });
    panel.webview.onDidReceiveMessage((m: FromWebview) =>
      this.onMessage(panel, uri, m).catch((err) => vscode.window.showErrorMessage(`JSON Scope: ${err instanceof Error ? err.message : String(err)}`)),
    );
  }

  post(message: ToWebview, panel = this.active): void {
    void panel?.webview.postMessage(message);
  }

  updateStatus(): void {
    const stats = this.active && this.stats.get(this.active);
    if (!stats || !vscode.workspace.getConfiguration("jsonScope").get<boolean>("showStatusBar", true)) return this.status.hide();
    this.status.text = `${stats.nodes.toLocaleString()} nodes · ${(stats.bytes / MB).toFixed(1)} MB`;
    this.status.show();
  }

  // Webview messages are untrusted: unknown `t` falls through the switch, each case checks its fields.
  private async onMessage(panel: vscode.WebviewPanel, uri: vscode.Uri, m: FromWebview): Promise<void> {
    if (typeof m !== "object" || m === null) return;
    const lineOrNone = (n: unknown) => (Number.isInteger(n) && (n as number) >= 1 ? (n as number) : undefined);
    switch (m.t) {
      case "ready": {
        let size: number, bytes: Uint8Array;
        try {
          ({ size } = await vscode.workspace.fs.stat(uri));
          if (size > TOO_LARGE) return this.post({ t: "tooLarge", bytes: size }, panel);
          bytes = await vscode.workspace.fs.readFile(uri);
        } catch (err) {
          return this.post({ t: "error", message: err instanceof Error ? err.message : String(err) }, panel);
        }
        const kind = kindOf(uri);
        const defaultView = vscode.workspace.getConfiguration("jsonScope").get<"auto" | "tree" | "table">("defaultView", "auto");
        // readFile returns a Node Buffer; postMessage would serialize it via Buffer.toJSON as a JSON array of numbers
        // (seconds per MB, and the webview gets no bytes). A plain Uint8Array view of the same memory is sent as binary.
        return this.post({ t: "file", bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), kind, defaultView }, panel);
      }
      case "copy":
        if (typeof m.text !== "string") return;
        await vscode.env.clipboard.writeText(m.text);
        vscode.window.setStatusBarMessage("Copied", 2000);
        return;
      case "openText": {
        if (typeof m.text !== "string") return;
        const doc = await vscode.workspace.openTextDocument({ content: m.text, language: m.json === true ? "json" : "plaintext" });
        await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
        return;
      }
      case "edit":
        if (!isPath(m.path) || typeof m.json !== "string") return;
        try {
          await writeValue(uri, m.path, m.json);
        } catch (err) {
          return this.post({ t: "editError", message: err instanceof Error ? err.message : String(err) }, panel);
        }
        return this.post({ t: "edited", path: m.path, json: m.json }, panel);
      case "openAsText":
        return openAsText(uri, lineOrNone(m.line), lineOrNone(m.column));
      case "stats":
        if (!Number.isFinite(m.stats?.nodes) || !Number.isFinite(m.stats?.bytes)) return;
        this.stats.set(panel, m.stats);
        return this.updateStatus();
      case "warn":
        if (typeof m.message !== "string") return;
        void vscode.window.showWarningMessage(m.message);
        return;
    }
  }
}
