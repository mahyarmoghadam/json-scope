import * as vscode from "vscode";
import type { JsonKind } from "../core/types";

export const kindOf = (uri: vscode.Uri): JsonKind => (/\.(jsonl|ndjson|jsonlines)$/i.test(uri.path) ? "jsonl" : "json");

const hasBom = (b: Uint8Array) => b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
const decode = (b: Uint8Array) => new TextDecoder("utf-8").decode(b); // drops a BOM

/**
 * A hot-exit backup's id: where it is, and the file's mtime when its text was read, so Save after a restart still
 * asks if the file changed while VS Code was closed.
 */
export const backupId = (file: vscode.Uri, mtime: number): string => JSON.stringify({ file: file.toString(), mtime });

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
  /** The file's mtime when `text` was read from it (kept across a hot-exit backup); 0 until then. */
  mtime = 0;
  /** The file's mtime when JSON Scope last loaded or saved it: a different one means it changed on disk. */
  diskMtime = 0;
  /** The next revert is a Reload after an outside change: keep the place instead of starting over. */
  keepPlace = false;
  /**
   * VS Code's undo position (edit/redo +1, undo -1) and where it was at the last save or revert: unsaved edits exist
   * when they differ. Known at once, unlike the tab's dirty flag, which follows a round trip to the window.
   */
  changes = 0;
  savedAt = 0;
  get dirty(): boolean { return this.changes !== this.savedAt; }
  /**
   * Bumped when the text is read again and may not be the one the undo records were made against (it had unsaved edits
   * when dropped, or the file changed since): records from an older generation are refused.
   */
  generation = 0;
  /**
   * The text last dropped without unsaved edits, by its file's mtime and its length: read back with both the same, it is
   * taken as the same text (same generation). null: none, or known to have changed.
   * shortcut: a write within the same mtime tick that keeps the length is not seen; hash the text if that shows up.
   */
  private forgotten: { mtime: number; length: number } | null = null;
  /** How often the content was sent to the webview (read by the integration tests). */
  loads = 0;
  private loading: Promise<string> | null = null;

  private constructor(readonly uri: vscode.Uri) {
    this.kind = kindOf(uri);
  }

  static async create(uri: vscode.Uri, backupId?: string): Promise<JsonScopeDocument> {
    const doc = new JsonScopeDocument(uri);
    if (backupId) {
      const { file, mtime } = JSON.parse(backupId) as { file: string; mtime: number };
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.parse(file));
      doc.bom = hasBom(bytes);
      doc.text = decode(bytes);
      doc.mtime = mtime;
      doc.savedAt = -1; // unsaved until saved or reverted, like VS Code's restored-from-backup state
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
      const f = this.forgotten;
      if (!f || f.mtime !== mtime || f.length !== this.text.length) this.generation++;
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

  /** Forgets unsaved edits: the next read comes from disk. `changed`: the file is known to have changed on disk. */
  forget(changed = false): void {
    if (changed) this.forgotten = null;
    else if (this.text !== null) this.forgotten = this.dirty ? null : { mtime: this.mtime, length: this.text.length };
    this.text = null;
    this.mtime = 0;
  }

  /** The document closed: let its text (up to hundreds of MB) be freed. */
  dispose(): void {
    this.forget();
  }
}
