import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

interface AuditEvent {
  ts: string;
  server: string;
  tool: string;
  action: "allow" | "ask" | "deny";
  reason: string;
  event: string;
}

interface LockSummary {
  server: string;
  toolCount: number;
  pinnedAt: string;
}

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function readAuditEntries(root: string): AuditEvent[] {
  const file = path.join(root, ".mcp-pinlock", "audit.jsonl");
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const items: AuditEvent[] = [];
  for (const line of lines.slice(-200)) {
    try {
      items.push(JSON.parse(line) as AuditEvent);
    } catch {
      // Skip partial/malformed lines.
    }
  }
  return items.reverse();
}

function readLockSummary(root: string): LockSummary[] {
  const file = path.join(root, "mcp-pinlock.lock.json");
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      servers?: Record<string, { pinnedAt?: string; tools?: Record<string, unknown> }>;
    };
    return Object.entries(parsed.servers ?? {}).map(([server, data]) => ({
      server,
      toolCount: Object.keys(data.tools ?? {}).length,
      pinnedAt: data.pinnedAt ?? "unknown",
    }));
  } catch {
    return [];
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

class McpPinlockViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.onDidReceiveMessage((msg: { type?: string }) => {
      if (msg.type === "init") {
        void vscode.commands.executeCommand("mcpPinlock.initPolicy");
      } else if (msg.type === "openPolicy") {
        const root = getWorkspaceRoot();
        if (root) {
          const p = path.join(root, "agent-policy.yaml");
          if (fs.existsSync(p)) {
            void vscode.window.showTextDocument(vscode.Uri.file(p));
          } else {
            void vscode.window.showWarningMessage("No agent-policy.yaml found. Click Init Policy first.");
          }
        }
      } else if (msg.type === "patch") {
        void vscode.commands.executeCommand("mcpPinlock.patchConfig");
      } else if (msg.type === "refresh") {
        this.refresh();
      }
    });
    this.refresh();
  }

  refresh(): void {
    if (!this.view) return;
    const root = getWorkspaceRoot();
    if (!root) {
      this.view.webview.html = this.wrapHtml("<p>Open a workspace folder to inspect MCP Pinlock state.</p>");
      return;
    }

    const hasPolicy = fs.existsSync(path.join(root, "agent-policy.yaml"));
    const locks = readLockSummary(root);
    const events = readAuditEntries(root);
    const allowCount = events.filter((e) => e.action === "allow").length;
    const denyCount = events.filter((e) => e.action === "deny").length;
    const askCount = events.filter((e) => e.action === "ask").length;
    const alertCount = events.filter((e) => e.event === "pin_drift" || e.event === "poison_detected" || e.event === "list_changed").length;

    const lockRows =
      locks.length === 0
        ? `<div class="muted">No servers pinned yet. Run <code>mcp-pinlock pin</code>.</div>`
        : locks
            .map(
              (l) =>
                `<div class="row"><span><strong>${escapeHtml(l.server)}</strong></span><span class="badge ok">${l.toolCount} tools pinned</span></div>`,
            )
            .join("");

    const eventRows =
      events.length === 0
        ? `<div class="muted">No audit events recorded yet.</div>`
        : events
            .slice(0, 30)
            .map((e) => {
              const cls = e.action === "allow" ? "ok" : e.action === "deny" ? "deny" : "ask";
              return `<div class="event">
                <div class="row">
                  <span><strong>${escapeHtml(e.server)}</strong>:${escapeHtml(e.tool)}</span>
                  <span class="badge ${cls}">${escapeHtml(e.action.toUpperCase())}</span>
                </div>
                <div class="muted small">${escapeHtml(e.reason)}</div>
              </div>`;
            })
            .join("");

    const body = `
      <div class="actions">
        <button onclick="send('init')">Init Policy</button>
        <button onclick="send('openPolicy')">Open YAML</button>
        <button onclick="send('patch')">Patch IDE</button>
        <button onclick="send('refresh')">Refresh</button>
      </div>
      <div class="card">
        <div class="row">
          <span>agent-policy.yaml</span>
          <span class="badge ${hasPolicy ? "ok" : "deny"}">${hasPolicy ? "ACTIVE" : "MISSING"}</span>
        </div>
      </div>
      <div class="grid">
        <div class="stat"><div class="num ok-txt">${allowCount}</div><div class="lbl">Allowed</div></div>
        <div class="stat"><div class="num deny-txt">${denyCount}</div><div class="lbl">Denied</div></div>
        <div class="stat"><div class="num ask-txt">${askCount}</div><div class="lbl">Ask</div></div>
        <div class="stat"><div class="num deny-txt">${alertCount}</div><div class="lbl">Alerts</div></div>
      </div>
      <h3>Pinned Servers</h3>
      <div class="card">${lockRows}</div>
      <h3>Recent Audit Events</h3>
      <div class="card">${eventRows}</div>
    `;
    this.view.webview.html = this.wrapHtml(body);
  }

  private wrapHtml(body: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 10px; font-size: 12px; }
  h3 { margin: 14px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.8; }
  .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 10px; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 6px 8px; border-radius: 4px; cursor: pointer; font-size: 11px; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  .card { background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 8px; }
  .stat { background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 6px 4px; text-align: center; }
  .num { font-size: 16px; font-weight: 700; }
  .lbl { font-size: 10px; opacity: 0.75; }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .event { padding: 6px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .event:last-child { border-bottom: none; }
  .badge { padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 600; }
  .ok { background: #14532d; color: #86efac; }
  .deny { background: #7f1d1d; color: #fca5a5; }
  .ask { background: #78350f; color: #fde68a; }
  .ok-txt { color: #86efac; }
  .deny-txt { color: #fca5a5; }
  .ask-txt { color: #fde68a; }
  .muted { opacity: 0.75; }
  .small { font-size: 11px; margin-top: 2px; word-break: break-word; }
</style>
</head>
<body>
  ${body}
  <script>
    const vscode = acquireVsCodeApi();
    function send(type) { vscode.postMessage({ type }); }
  </script>
</body>
</html>`;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new McpPinlockViewProvider();
  context.subscriptions.push(vscode.window.registerWebviewViewProvider("mcpPinlock.dashboard", provider));

  const watcher = vscode.workspace.createFileSystemWatcher("**/{agent-policy.yaml,mcp-pinlock.lock.json,.mcp-pinlock/audit.jsonl}");
  watcher.onDidChange(() => provider.refresh());
  watcher.onDidCreate(() => provider.refresh());
  watcher.onDidDelete(() => provider.refresh());
  context.subscriptions.push(watcher);

  context.subscriptions.push(
    vscode.commands.registerCommand("mcpPinlock.refresh", () => provider.refresh()),
    vscode.commands.registerCommand("mcpPinlock.openDashboard", () =>
      vscode.commands.executeCommand("workbench.view.extension.mcpPinlock"),
    ),
    vscode.commands.registerCommand("mcpPinlock.initPolicy", async () => {
      const preset = await vscode.window.showQuickPick(
        ["default", "strict", "postgres-readonly", "filesystem-sandbox", "github-safe", "nextjs-fullstack"],
        { placeHolder: "Choose a starter MCP Pinlock policy preset" },
      );
      if (!preset) return;
      const terminal = vscode.window.createTerminal("MCP Pinlock");
      terminal.show();
      terminal.sendText(`npx @abhichokshi/mcp-pinlock init --preset ${preset}`);
    }),
    vscode.commands.registerCommand("mcpPinlock.patchConfig", async () => {
      const client = await vscode.window.showQuickPick(["antigravity", "cursor", "vscode", "claude"], {
        placeHolder: "Select IDE client config to wrap with mcp-pinlock",
      });
      if (!client) return;
      const terminal = vscode.window.createTerminal("MCP Pinlock");
      terminal.show();
      terminal.sendText(`npx @abhichokshi/mcp-pinlock patch --client ${client}`);
    }),
  );
}

export function deactivate(): void {}
