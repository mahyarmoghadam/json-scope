import * as vscode from "vscode";
import type { CopyTarget, OpContext, OpName, ToWebview } from "../shared/protocol";
import { pathsOf } from "../core/path";
import { asked, JsonScopeEditorProvider, MB, openAsText } from "./provider";

type CommandName = Extract<ToWebview, { t: "command" }>["name"];

/** The last path Go to Path went to, offered again (this session). */
let lastPath = "";

function activeTabUri(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? input.uri : undefined;
}

async function openWith(uri?: vscode.Uri): Promise<void> {
  const target = uri instanceof vscode.Uri ? uri : activeTabUri();
  if (target) await vscode.commands.executeCommand("vscode.openWith", target, "jsonScope.viewer");
}

async function suggestForLargeFile(tab: vscode.Tab): Promise<void> {
  if (!(tab.input instanceof vscode.TabInputText) || !/\.(json|jsonc|json5|geojson)$/i.test(tab.input.uri.path)) return;
  const { uri } = tab.input;
  const config = vscode.workspace.getConfiguration("jsonScope");
  if (asked.has(uri.toString()) || !config.get<boolean>("suggestForLargeFiles", true)) return;
  const { size } = await vscode.workspace.fs.stat(uri);
  if (size <= config.get<number>("largeFileMB", 5) * MB || asked.has(uri.toString())) return;
  asked.add(uri.toString());
  const choice = await vscode.window.showInformationMessage(
    `This JSON file is ${(size / MB).toFixed(1)} MB. Open it in JSON Scope?`,
    "Open in JSON Scope",
    "Don't ask again",
  );
  if (choice === "Open in JSON Scope") await openWith(uri);
  else if (choice === "Don't ask again") await config.update("suggestForLargeFiles", false, vscode.ConfigurationTarget.Global);
}

/** The right-clicked row's data-vscode-context (from the webview, so checked): a tree row index, or a path (+ table column). */
function copyTarget(ctx: unknown): CopyTarget | null {
  const c = (ctx ?? {}) as { index?: unknown; path?: unknown; col?: unknown };
  const isIndex = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
  if (isIndex(c.index)) return { index: c.index };
  if (!Array.isArray(c.path) || !c.path.every((s) => typeof s === "string" || isIndex(s))) return null;
  return typeof c.col === "string" ? { path: c.path, col: c.col } : { path: c.path };
}

/** Menu entries for structural edits: the webview checks the row is still current and asks the host (one at a time). */
const OP_COMMANDS: [string, OpName][] = [
  ["jsonScope.delete", "delete"], ["jsonScope.renameKey", "renameKey"], ["jsonScope.addProperty", "addProperty"],
  ["jsonScope.addItem", "addItem"], ["jsonScope.addTop", "addTop"], ["jsonScope.addLine", "addTop"],
  ["jsonScope.deleteRow", "deleteRow"], ["jsonScope.addRow", "addRow"],
];

const REFORMAT_COMMANDS = { format: "jsonScope.format", minify: "jsonScope.minify", sort: "jsonScope.sortKeys" } as const;

const COPY_COMMANDS = { path: "jsonScope.copyPath", jspath: "jsonScope.copyJsPath", key: "jsonScope.copyKey", value: "jsonScope.copyValue" } as const;

export function activate(context: vscode.ExtensionContext): JsonScopeEditorProvider {
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  const provider = new JsonScopeEditorProvider(context.extensionUri, status, context.workspaceState);
  const options = { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false };
  const toWebview = (name: CommandName) => () => provider.post({ t: "command", name });

  context.subscriptions.push(
    status,
    vscode.window.registerCustomEditorProvider("jsonScope.lines", provider.for("jsonScope.lines"), options),
    vscode.window.registerCustomEditorProvider("jsonScope.viewer", provider.for("jsonScope.viewer"), options),
    vscode.commands.registerCommand("jsonScope.openWith", openWith),
    vscode.commands.registerCommand("jsonScope.openFile", async () => {
      const [uri] = (await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { "JSON / JSONL": ["json", "jsonc", "json5", "geojson", "jsonl", "ndjson", "jsonlines"] },
      })) ?? [];
      if (uri) await openWith(uri);
    }),
    vscode.commands.registerCommand("jsonScope.openAsText", async (uri?: vscode.Uri) => {
      const target = uri instanceof vscode.Uri ? uri : provider.active && provider.panels.get(provider.active)?.uri;
      if (target) await openAsText(target);
    }),
    ...(["path", "jspath", "key", "value"] as const).map((what) =>
      vscode.commands.registerCommand(COPY_COMMANDS[what], (ctx?: unknown) => {
        const target = copyTarget(ctx);
        if (target) provider.post({ t: "copyRow", what, ...target });
      })),
    ...OP_COMMANDS.map(([command, op]) => vscode.commands.registerCommand(command, (ctx?: unknown) => {
      if (ctx && typeof ctx === "object") provider.post({ t: "opRequest", op, ctx: ctx as OpContext });
    })),
    ...(["format", "minify", "sort"] as const).map((how) =>
      vscode.commands.registerCommand(REFORMAT_COMMANDS[how], async () => {
        const doc = provider.active && provider.panels.get(provider.active);
        if (!doc) return;
        try {
          await provider.reformat(doc, how);
        } catch (err) {
          void vscode.window.showErrorMessage(`JSON Scope: ${err instanceof Error ? err.message : String(err)}`);
        }
      })),
    vscode.commands.registerCommand("jsonScope.search", toWebview("search")),
    // `text`: a path given directly (tests, a keybinding's args); otherwise an input box, starting with the last path.
    vscode.commands.registerCommand("jsonScope.goToPath", async (text?: unknown) => {
      const panel = provider.active;
      if (!panel) return void vscode.window.showInformationMessage("Open a file in JSON Scope first.");
      const typed = typeof text === "string" ? text : await vscode.window.showInputBox({
        title: "Go to Path", value: lastPath, prompt: "$.orders[3].customer, data.orders[3], orders.3.customer or /orders/3/customer",
        validateInput: (t) => { const p = pathsOf(t); return Array.isArray(p) ? null : p.error; },
      });
      if (typed === undefined) return;
      const paths = pathsOf(typed);
      if (!Array.isArray(paths)) return void vscode.window.showWarningMessage(paths.error);
      lastPath = typed.trim();
      provider.post({ t: "goTo", paths }, panel);
    }),
    vscode.commands.registerCommand("jsonScope.nextMatch", toWebview("nextMatch")),
    vscode.commands.registerCommand("jsonScope.previousMatch", toWebview("previousMatch")),
    vscode.commands.registerCommand("jsonScope.showShortcuts", toWebview("shortcuts")),
    vscode.commands.registerCommand("jsonScope.exportCsv", toWebview("exportCsv")),
    vscode.commands.registerCommand("jsonScope.jsonPath", toWebview("jsonpath")),
    vscode.commands.registerCommand("jsonScope.showTree", toWebview("tree")),
    vscode.commands.registerCommand("jsonScope.showTable", toWebview("table")),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("jsonScope.showStatusBar")) provider.updateStatus();
    }),
    vscode.window.tabGroups.onDidChangeTabs((e) => {
      for (const tab of e.opened) suggestForLargeFile(tab).catch(() => undefined); // non-file schemes cannot be stat'ed
    }),
  );
  return provider;
}

export function deactivate(): void {}
