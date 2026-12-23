import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { patchMcpConfig } from "../src/patch.js";

describe("mcp.json patcher", () => {
  it("wraps mcpServers entries safely, creates backup, and avoids double wrapping", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-guard-patch-"));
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
      assert.equal(patched.mcpServers.postgres.command, "mcp-guard");
      assert.ok(patched.mcpServers.postgres.args.includes("wrap"));
      assert.ok(patched.mcpServers.postgres.args.includes("pg-mcp"));

      const second = patchMcpConfig(cfg, join(dir, "agent-policy.yaml"));
      assert.deepEqual(second.wrappedServers, []);
      assert.deepEqual(second.skippedServers, ["postgres"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
