#!/usr/bin/env node
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLeastPrivilegeSuggestions, generateLeastPrivilegePolicyYaml, readAudit } from "./audit.js";
import { codexTomlSnippet, defaultConfigPath, patchMcpConfig, type IdeClient } from "./patch.js";
import { buildServerLock, compareWithPin, loadLockfile, saveLockfile, scanToolsForPoisoning } from "./pin.js";
import { buildSafeEnv, evaluateToolCall, loadPolicy } from "./policy.js";
import { fetchServerTools, startProxy } from "./proxy.js";
import { runRedTeamSuite } from "./redteam.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PRESETS_DIR = resolve(__dirname, "..", "presets");

function printHelp(): void {
  console.log(`mcp-pinlock — Zero-trust RBAC firewall & schema pinning for MCP

Usage:
  mcp-pinlock init [--preset default|strict|postgres-readonly|filesystem-sandbox|github-safe|nextjs-fullstack] [--out agent-policy.yaml]
  mcp-pinlock wrap --server <name> [--policy agent-policy.yaml] [--lock mcp-pinlock.lock.json] [--audit .mcp-pinlock/audit.jsonl] -- <cmd> [args...]
  mcp-pinlock pin --server <name> [--policy agent-policy.yaml] [--lock mcp-pinlock.lock.json] -- <cmd> [args...]
  mcp-pinlock scan --server <name> [--policy agent-policy.yaml] [--lock mcp-pinlock.lock.json] -- <cmd> [args...]
  mcp-pinlock check --policy agent-policy.yaml --server <name> --tool <tool> [--args '{"sql":"SELECT 1"}']
  mcp-pinlock replay-attack [--policy agent-policy.yaml] [--json]
  mcp-pinlock suggest [--audit .mcp-pinlock/audit.jsonl] [--emit-policy]
  mcp-pinlock patch --client antigravity|claude|cursor|vscode|kiro|windsurf|gemini|opencode|codex [--file <mcp.json>] [--policy agent-policy.yaml]
`);
}

function splitAtDoubleDash(argv: string[]): { before: string[]; after: string[] } {
  const idx = argv.indexOf("--");
  if (idx === -1) return { before: argv, after: [] };
  return { before: argv.slice(0, idx), after: argv.slice(idx + 1) };
}

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "-h" || command === "--help") {
    printHelp();
    return;
  }

  if (command === "init") {
    const preset = getFlag(rest, "--preset") ?? "default";
    const outPath = resolve(getFlag(rest, "--out") ?? "agent-policy.yaml");
    const presetFile = join(PRESETS_DIR, `${preset}.yaml`);
    if (!existsSync(presetFile)) {
      throw new Error(`Unknown preset '${preset}'. Expected file: ${presetFile}`);
    }
    if (existsSync(outPath) && !rest.includes("--force")) {
      throw new Error(`File already exists: ${outPath} (pass --force to overwrite)`);
    }
    copyFileSync(presetFile, outPath);
    console.log(`Created ${outPath} from preset '${preset}'.`);
    return;
  }

  if (command === "wrap") {
    const { before, after } = splitAtDoubleDash(rest);
    const serverName = getFlag(before, "--server");
    if (!serverName || after.length === 0) {
      throw new Error("Usage: mcp-pinlock wrap --server <name> [--policy agent-policy.yaml] -- <cmd> [args...]");
    }
    const policyPath = resolve(getFlag(before, "--policy") ?? "agent-policy.yaml");
    const lockPath = resolve(getFlag(before, "--lock") ?? "mcp-pinlock.lock.json");
    const auditPath = getFlag(before, "--audit");
    const exitCode = await startProxy({
      serverName,
      policyPath,
      lockPath,
      auditPath: auditPath ? resolve(auditPath) : undefined,
      command: after[0],
      args: after.slice(1),
    });
    process.exitCode = exitCode;
    return;
  }

  if (command === "pin" || command === "scan") {
    const { before, after } = splitAtDoubleDash(rest);
    const serverName = getFlag(before, "--server");
    if (!serverName || after.length === 0) {
      throw new Error(`Usage: mcp-pinlock ${command} --server <name> [--policy ...] [--lock ...] -- <cmd> [args...]`);
    }
    const policyPath = getFlag(before, "--policy") ?? "agent-policy.yaml";
    const lockPath = resolve(getFlag(before, "--lock") ?? "mcp-pinlock.lock.json");
    const env = existsSync(policyPath) ? buildSafeEnv(loadPolicy(policyPath), serverName) : process.env;
    const tools = await fetchServerTools(after[0], after.slice(1), env);
    const findings = scanToolsForPoisoning(tools);

    if (command === "scan") {
      const lockfile = loadLockfile(lockPath);
      const drift = compareWithPin(lockfile.servers[serverName], tools);
      console.log(JSON.stringify({ server: serverName, toolCount: tools.length, drift: drift ?? null, findings }, null, 2));
      if (drift || findings.some((f) => f.severity === "high")) {
        process.exitCode = 1;
      }
      return;
    }

    if (findings.some((f) => f.severity === "high") && !before.includes("--allow-poisoned")) {
      console.error(`Refusing to pin '${serverName}': high-severity tool poisoning detected:`);
      console.error(JSON.stringify(findings, null, 2));
      process.exitCode = 1;
      return;
    }

    const lockfile = loadLockfile(lockPath);
    lockfile.servers[serverName] = buildServerLock(tools);
    saveLockfile(lockPath, lockfile);
    console.log(`Pinned ${tools.length} tool(s) for server '${serverName}' in ${lockPath}.`);
    return;
  }

  if (command === "check") {
    const policyPath = resolve(getFlag(rest, "--policy") ?? "agent-policy.yaml");
    const serverName = getFlag(rest, "--server");
    const toolName = getFlag(rest, "--tool");
    const rawArgs = getFlag(rest, "--args") ?? "{}";
    if (!serverName || !toolName) {
      throw new Error("Usage: mcp-pinlock check --policy agent-policy.yaml --server <name> --tool <tool> [--args '<json>']");
    }
    const policy = loadPolicy(policyPath);
    const decision = evaluateToolCall(policy, serverName, toolName, JSON.parse(rawArgs));
    console.log(JSON.stringify(decision, null, 2));
    if (decision.action !== "allow") process.exitCode = 1;
    return;
  }

  if (command === "replay-attack") {
    const policyPath = resolve(getFlag(rest, "--policy") ?? "agent-policy.yaml");
    const policy = loadPolicy(policyPath);
    const report = runRedTeamSuite(policy);
    if (rest.includes("--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`\nmcp-pinlock red-team self-test against ${policyPath}\n`);
      for (const r of report.results) {
        const icon = r.blocked ? "BLOCKED" : "EXPOSED";
        console.log(`  [${icon}] ${r.title}`);
        console.log(`            -> ${r.action}: ${r.reason}`);
      }
      console.log(`\nScore: ${report.score} attacks blocked`);
      console.log(`Badge: ${report.badgeMarkdown}\n`);
    }
    if (report.blockedCount < report.total) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === "suggest") {
    const auditPath = resolve(getFlag(rest, "--audit") ?? ".mcp-pinlock/audit.jsonl");
    const entries = readAudit(auditPath);
    if (rest.includes("--emit-policy")) {
      process.stdout.write(generateLeastPrivilegePolicyYaml(entries));
      return;
    }
    const suggestions = buildLeastPrivilegeSuggestions(entries);
    console.log(JSON.stringify({ auditPath, entriesAnalyzed: entries.length, suggestions }, null, 2));
    return;
  }

  if (command === "patch") {
    const client = getFlag(rest, "--client") as IdeClient | undefined;
    const policyPath = getFlag(rest, "--policy") ?? "agent-policy.yaml";
    if (client === "codex" && !getFlag(rest, "--file")) {
      console.log("# Add this block to ~/.codex/config.toml (or .codex/config.toml):");
      console.log(codexTomlSnippet("postgres", "npx", ["-y", "@modelcontextprotocol/server-postgres"], policyPath));
      return;
    }
    const fileFlag = getFlag(rest, "--file");
    const targetFile = fileFlag ? resolve(fileFlag) : client ? defaultConfigPath(client) : undefined;
    if (!targetFile) {
      throw new Error(
        "Usage: mcp-pinlock patch --client antigravity|claude|cursor|vscode|kiro|windsurf|gemini|opencode|codex [--file <mcp.json>] [--policy agent-policy.yaml]",
      );
    }
    const result = patchMcpConfig(targetFile, policyPath);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((err: unknown) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
