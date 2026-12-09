import * as vscode from "vscode";
import type { JsonKind } from "../core/types";

export const kindOf = (uri: vscode.Uri): JsonKind => (/\.(jsonl|ndjson|jsonlines)$/i.test(uri.path) ? "jsonl" : "json");

const hasBom = (b: Uint8Array) => b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
const decode = (b: Uint8Array) => new TextDecoder("utf-8").decode(b); // drops a BOM

/**
 * A file open in JSON Scope. Browsing never holds its text here (the webview gets the bytes); the text is read on the
 * first edit, or comes from a hot-exit backup, and then holds the unsaved edits until the document closes.
 */
export class JsonScopeDocument implements vscode.CustomDocument {
  readonly kind: JsonKind;
  /** The custom editor this document was opened with (see JsonScopeEditorProvider.for). */
  viewType = "";
  bom = false;
  text: string | null = null;
  /** The file's mtime when `text` was read from it; 0 when `text` came from a backup (no overwrite check then). */
  mtime = 0;
  private loading: Promise<string> | null = null;

  private constructor(readonly uri: vscode.Uri) {
    this.kind = kindOf(uri);
  }

  static async create(uri: vscode.Uri, backupId?: string): Promise<JsonScopeDocument> {
    const doc = new JsonScopeDocument(uri);
    if (backupId) {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.parse(backupId));
      doc.bom = hasBom(bytes);
      doc.text = decode(bytes);
    }
    return doc;
  }

  /** The current text, read from disk the first time; concurrent callers share one read. */
  ensureText(): Promise<string> {
    if (this.text !== null) return Promise.resolve(this.text);
    this.loading ??= (async () => {
      const [{ mtime }, bytes] = await Promise.all([vscode.workspace.fs.stat(this.uri), vscode.workspace.fs.readFile(this.uri)]);
      this.bom = hasBom(bytes);
      this.text = decode(bytes);
      this.mtime = mtime;
      this.loading = null;
      return this.text;
    })();
    return this.loading;
  }

  /** What the webview loads: the unsaved text if there is any, otherwise the file. */
  async bytes(): Promise<Uint8Array> {
    if (this.text === null) return vscode.workspace.fs.readFile(this.uri);
    return new TextEncoder().encode((this.bom ? "﻿" : "") + this.text);
  }

  /** Writes the current content (BOM kept) to `target`. */
  async write(target: vscode.Uri): Promise<void> {
    await vscode.workspace.fs.writeFile(target, await this.bytes());
  }

  /** Forgets unsaved edits: the next read comes from disk. */
  forget(): void {
    this.text = null;
    this.mtime = 0;
  }

  dispose(): void {}
}
