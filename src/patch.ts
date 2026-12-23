import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type IdeClient =
  | "antigravity"
  | "claude"
  | "cursor"
  | "vscode"
  | "kiro"
  | "windsurf"
  | "gemini"
  | "opencode"
  | "codex";

export const SUPPORTED_CLIENTS: IdeClient[] = [
  "antigravity",
  "claude",
  "cursor",
  "vscode",
  "kiro",
  "windsurf",
  "gemini",
  "opencode",
  "codex",
];

export function defaultConfigPath(client: IdeClient, cwd = process.cwd()): string {
  const home = homedir();
  switch (client) {
    case "antigravity":
      return join(home, ".gemini", "antigravity", "mcp_config.json");
    case "claude": {
      const projectPath = join(cwd, ".mcp.json");
      return existsSync(projectPath) ? projectPath : join(home, ".claude.json");
    }
    case "cursor": {
      const projectPath = join(cwd, ".cursor", "mcp.json");
      return existsSync(projectPath) ? projectPath : join(home, ".cursor", "mcp.json");
    }
    case "vscode": {
      const projectPath = join(cwd, ".vscode", "mcp.json");
      return existsSync(projectPath) ? projectPath : join(home, ".config", "Code", "User", "mcp.json");
    }
    case "kiro": {
      const projectPath = join(cwd, ".kiro", "settings", "mcp.json");
      return existsSync(projectPath) ? projectPath : join(home, ".kiro", "settings", "mcp.json");
    }
    case "windsurf":
      return join(home, ".codeium", "windsurf", "mcp_config.json");
    case "gemini": {
      const projectPath = join(cwd, ".gemini", "settings.json");
      return existsSync(projectPath) ? projectPath : join(home, ".gemini", "settings.json");
    }
    case "opencode": {
      const projectPath = join(cwd, "opencode.json");
      return existsSync(projectPath) ? projectPath : join(home, ".config", "opencode", "opencode.json");
    }
    case "codex":
      return join(home, ".codex", "config.toml");
  }
}

export function codexTomlSnippet(serverName: string, command: string, args: string[], policyPath = "agent-policy.yaml"): string {
  const absPolicy = resolve(policyPath);
  const fullArgs = ["wrap", "--server", serverName, "--policy", absPolicy, "--", command, ...args];
  const quoted = fullArgs.map((a) => JSON.stringify(a)).join(", ");
  return `[mcp_servers.${serverName}]\ncommand = "mcp-pinlock"\nargs = [${quoted}]\n`;
}

interface RawServerEntry {
  command?: string | string[];
  args?: string[];
  [key: string]: unknown;
}

export interface PatchResult {
  file: string;
  backupFile: string;
  wrappedServers: string[];
  skippedServers: string[];
}

export function patchMcpConfig(
  filePath: string,
  policyPath: string,
  options: { lockPath?: string; auditPath?: string; wrapperCommand?: string } = {},
): PatchResult {
  const absFile = resolve(filePath);
  if (!existsSync(absFile)) {
    throw new Error(`MCP config file not found: ${absFile}`);
  }
  if (absFile.endsWith(".toml")) {
    throw new Error(
      `TOML configs (such as Codex config.toml) are not auto-rewritten to avoid mangling comments. Run 'mcp-pinlock patch --client codex' to print a copy-paste snippet.`,
    );
  }
  const rawText = readFileSync(absFile, "utf8");
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const mcpObj = parsed.mcp && typeof parsed.mcp === "object" ? (parsed.mcp as Record<string, unknown>) : undefined;

  let servers: Record<string, RawServerEntry> | undefined;
  let openCodeMode = false;
  if (parsed.mcpServers && typeof parsed.mcpServers === "object") {
    servers = parsed.mcpServers as Record<string, RawServerEntry>;
  } else if (parsed.servers && typeof parsed.servers === "object") {
    servers = parsed.servers as Record<string, RawServerEntry>;
  } else if (mcpObj?.servers && typeof mcpObj.servers === "object") {
    servers = mcpObj.servers as Record<string, RawServerEntry>;
    openCodeMode = true;
  } else if (mcpObj) {
    servers = mcpObj as Record<string, RawServerEntry>;
    openCodeMode = true;
  }

  if (!servers) {
    throw new Error(`Unsupported MCP config format in ${absFile} (expected 'mcpServers', 'servers', or 'mcp.servers').`);
  }

  const backupFile = `${absFile}.bak`;
  copyFileSync(absFile, backupFile);

  const wrappedServers: string[] = [];
  const skippedServers: string[] = [];
  const wrapper = options.wrapperCommand ?? "mcp-pinlock";
  const absPolicy = resolve(policyPath);

  for (const [name, entry] of Object.entries(servers)) {
    if (!entry || typeof entry !== "object") {
      skippedServers.push(name);
      continue;
    }

    // OpenCode stores command as string[] (e.g. ["npx", "-y", "pg-mcp"]).
    if (Array.isArray(entry.command)) {
      if (entry.command.length === 0 || entry.command[0] === wrapper || entry.command.includes("mcp-pinlock")) {
        skippedServers.push(name);
        continue;
      }
      const newCmd = [wrapper, "wrap", "--server", name, "--policy", absPolicy];
      if (options.lockPath) newCmd.push("--lock", resolve(options.lockPath));
      if (options.auditPath) newCmd.push("--audit", resolve(options.auditPath));
      newCmd.push("--", ...entry.command);
      servers[name] = { ...entry, command: newCmd };
      wrappedServers.push(name);
      continue;
    }

    if (typeof entry.command !== "string") {
      skippedServers.push(name);
      continue;
    }
    const existingArgs = Array.isArray(entry.args) ? entry.args : [];
    if (entry.command === wrapper || existingArgs.includes("mcp-pinlock")) {
      skippedServers.push(name);
      continue;
    }
    const newArgs = ["wrap", "--server", name, "--policy", absPolicy];
    if (options.lockPath) newArgs.push("--lock", resolve(options.lockPath));
    if (options.auditPath) newArgs.push("--audit", resolve(options.auditPath));
    newArgs.push("--", entry.command, ...existingArgs);

    servers[name] = openCodeMode
      ? { ...entry, command: [wrapper, ...newArgs], args: undefined }
      : { ...entry, command: wrapper, args: newArgs };
    wrappedServers.push(name);
  }

  writeFileSync(absFile, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return { file: absFile, backupFile, wrappedServers, skippedServers };
}
