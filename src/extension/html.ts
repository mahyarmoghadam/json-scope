import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

export function getHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const dist = vscode.Uri.joinPath(extensionUri, "dist");
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(dist, name)).toString();
  const csp = webview.cspSource;
  const n = randomBytes(16).toString("base64");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${csp} data:; style-src ${csp} 'unsafe-inline'; font-src ${csp}; script-src 'nonce-${n}'; worker-src blob:; connect-src ${csp};">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset("codicon.css")}">
<link rel="stylesheet" href="${asset("webview.css")}">
<title>JSON Scope</title>
</head>
<body data-worker="${asset("worker.js")}">
<script nonce="${n}" src="${asset("webview.js")}"></script>
</body>
</html>`;
}
