import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type IdeClient = "cursor" | "vscode" | "antigravity" | "claude";

export function defaultConfigPath(client: IdeClient, cwd = process.cwd()): string {
  const home = homedir();
  switch (client) {
    case "cursor": {
      const projectPath = join(cwd, ".cursor", "mcp.json");
      return existsSync(projectPath) ? projectPath : join(home, ".cursor", "mcp.json");
    }
    case "vscode": {
      const projectPath = join(cwd, ".vscode", "mcp.json");
      return existsSync(projectPath) ? projectPath : join(home, ".config", "Code", "User", "mcp.json");
    }
    case "antigravity":
      return join(home, ".gemini", "antigravity", "mcp_config.json");
    case "claude":
      return join(cwd, ".mcp.json");
  }
}

interface RawServerEntry {
  command?: string;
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
  const rawText = readFileSync(absFile, "utf8");
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const rootKey = parsed.mcpServers ? "mcpServers" : parsed.servers ? "servers" : undefined;
  if (!rootKey) {
    throw new Error(`Unsupported MCP config format in ${absFile} (expected 'mcpServers' or 'servers').`);
  }

  const backupFile = `${absFile}.bak`;
  copyFileSync(absFile, backupFile);

  const servers = parsed[rootKey] as Record<string, RawServerEntry>;
  const wrappedServers: string[] = [];
  const skippedServers: string[] = [];
  const wrapper = options.wrapperCommand ?? "mcp-guard";
  const absPolicy = resolve(policyPath);

  for (const [name, entry] of Object.entries(servers)) {
    if (!entry || typeof entry.command !== "string") {
      skippedServers.push(name);
      continue;
    }
    // Avoid double-wrapping already-guarded entries.
    const existingArgs = Array.isArray(entry.args) ? entry.args : [];
    if (entry.command === wrapper || existingArgs.includes("mcp-guard")) {
      skippedServers.push(name);
      continue;
    }
    const newArgs = ["wrap", "--server", name, "--policy", absPolicy];
    if (options.lockPath) newArgs.push("--lock", resolve(options.lockPath));
    if (options.auditPath) newArgs.push("--audit", resolve(options.auditPath));
    newArgs.push("--", entry.command, ...existingArgs);

    servers[name] = {
      ...entry,
      command: wrapper,
      args: newArgs,
    };
    wrappedServers.push(name);
  }

  writeFileSync(absFile, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return { file: absFile, backupFile, wrappedServers, skippedServers };
}
