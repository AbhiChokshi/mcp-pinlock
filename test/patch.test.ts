import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { codexTomlSnippet, defaultConfigPath, patchMcpConfig } from "../src/patch.js";

describe("mcp.json patcher", () => {
  it("wraps mcpServers entries safely, creates backup, and avoids double wrapping", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-pinlock-patch-"));
    try {
      const cfg = join(dir, "mcp.json");
      writeFileSync(
        cfg,
        JSON.stringify({ mcpServers: { postgres: { command: "npx", args: ["-y", "pg-mcp"] } } }),
      );
      const first = patchMcpConfig(cfg, join(dir, "agent-policy.yaml"));
      assert.deepEqual(first.wrappedServers, ["postgres"]);
      assert.ok(existsSync(first.backupFile));

      const patched = JSON.parse(readFileSync(cfg, "utf8")) as {
        mcpServers: { postgres: { command: string; args: string[] } };
      };
      assert.equal(patched.mcpServers.postgres.command, "mcp-pinlock");
      assert.ok(patched.mcpServers.postgres.args.includes("wrap"));
      assert.ok(patched.mcpServers.postgres.args.includes("pg-mcp"));

      const second = patchMcpConfig(cfg, join(dir, "agent-policy.yaml"));
      assert.deepEqual(second.wrappedServers, []);
      assert.deepEqual(second.skippedServers, ["postgres"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("wraps VS Code 'servers' and OpenCode 'mcp.servers' array commands", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-pinlock-multi-"));
    try {
      const vsCfg = join(dir, "vscode-mcp.json");
      writeFileSync(vsCfg, JSON.stringify({ servers: { fs: { command: "npx", args: ["-y", "fs-mcp"] } } }));
      const vsRes = patchMcpConfig(vsCfg, join(dir, "agent-policy.yaml"));
      assert.deepEqual(vsRes.wrappedServers, ["fs"]);

      const ocCfg = join(dir, "opencode.json");
      writeFileSync(
        ocCfg,
        JSON.stringify({ mcp: { servers: { db: { command: ["npx", "-y", "pg-mcp"] } } } }),
      );
      const ocRes = patchMcpConfig(ocCfg, join(dir, "agent-policy.yaml"));
      assert.deepEqual(ocRes.wrappedServers, ["db"]);
      const patchedOc = JSON.parse(readFileSync(ocCfg, "utf8")) as {
        mcp: { servers: { db: { command: string[] } } };
      };
      assert.equal(patchedOc.mcp.servers.db.command[0], "mcp-pinlock");
      assert.ok(patchedOc.mcp.servers.db.command.includes("pg-mcp"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves default paths for kiro, windsurf, gemini, and formats Codex TOML", () => {
    assert.ok(defaultConfigPath("kiro", "/tmp/nonexistent").endsWith(".kiro/settings/mcp.json"));
    assert.ok(defaultConfigPath("windsurf", "/tmp/nonexistent").endsWith(".codeium/windsurf/mcp_config.json"));
    assert.ok(defaultConfigPath("gemini", "/tmp/nonexistent").endsWith(".gemini/settings.json"));
    const snippet = codexTomlSnippet("postgres", "npx", ["-y", "pg-mcp"], "/p/agent-policy.yaml");
    assert.ok(snippet.includes("[mcp_servers.postgres]"));
    assert.ok(snippet.includes('"mcp-pinlock"'));
  });
});
