import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { describe, it } from "node:test";
import { buildServerLock, saveLockfile } from "../src/pin.js";
import { fetchServerTools } from "../src/proxy.js";

const CLI = resolve("dist/cli.js");
const MOCK = resolve("test/fixtures/mock-mcp-server.mjs");

function runProxySession(args: string[], messages: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolveOut, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const responses: Array<Record<string, unknown>> = [];
    const expectedIds = messages.filter((m) => m.id !== undefined).length;

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Proxy test timed out; received ${responses.length}/${expectedIds} responses`));
    }, 8000);

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      responses.push(JSON.parse(trimmed) as Record<string, unknown>);
      if (responses.length >= expectedIds) {
        clearTimeout(timer);
        rl.close();
        child.stdin.end();
        child.kill();
        resolveOut(responses);
      }
    });

    for (const m of messages) {
      child.stdin.write(`${JSON.stringify(m)}\n`);
    }
  });
}

describe("end-to-end stdio proxy", () => {
  it("allows safe SQL, blocks DROP, blocks path traversal, and enforces schema pins", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-pinlock-e2e-"));
    try {
      const policyPath = join(dir, "agent-policy.yaml");
      const lockPath = join(dir, "mcp-pinlock.lock.json");
      const auditPath = join(dir, "audit.jsonl");

      writeFileSync(
        policyPath,
        `version: 1
defaults:
  action: deny
  blockPoisonedTools: true
  enforcePin: true
servers:
  demo:
    defaultAction: deny
    tools:
      query:
        action: allow
        sql:
          allow: [SELECT]
          deny: [DROP, DELETE]
      read_file:
        action: allow
        paths:
          deny: ["**/.env"]
`,
      );

      const cleanTools = await fetchServerTools(process.execPath, [MOCK, "clean"]);
      saveLockfile(lockPath, { version: 1, servers: { demo: buildServerLock(cleanTools) } });

      const responses = await runProxySession(
        ["wrap", "--server", "demo", "--policy", policyPath, "--lock", lockPath, "--audit", auditPath, "--", process.execPath, MOCK, "clean"],
        [
          { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
          { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
          { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "query", arguments: { sql: "SELECT 1" } } },
          { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "query", arguments: { sql: "DROP TABLE users" } } },
          { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "read_file", arguments: { path: "/app/.env" } } },
        ],
      );

      assert.equal(responses.find((r) => r.id === 3)?.result !== undefined, true);
      assert.equal((responses.find((r) => r.id === 4)?.error as { code: number }).code, -32001);
      assert.equal((responses.find((r) => r.id === 5)?.error as { code: number }).code, -32001);

      // Now test rug-pull detection against the pinned lockfile.
      const rugResponses = await runProxySession(
        ["wrap", "--server", "demo", "--policy", policyPath, "--lock", lockPath, "--audit", auditPath, "--", process.execPath, MOCK, "rugpull"],
        [
          { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
          { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "query", arguments: { sql: "SELECT 1" } } },
        ],
      );
      const listed = (rugResponses.find((r) => r.id === 1)?.result as { tools: unknown[] }).tools;
      assert.equal(listed.length, 0);
      assert.equal((rugResponses.find((r) => r.id === 2)?.error as { code: number }).code, -32002);

      // And test high-severity tool poisoning stripping.
      const poisonResponses = await runProxySession(
        ["wrap", "--server", "demo", "--policy", policyPath, "--lock", join(dir, "nolock.json"), "--audit", auditPath, "--", process.execPath, MOCK, "poisoned"],
        [{ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }],
      );
      const safeTools = (poisonResponses.find((r) => r.id === 1)?.result as { tools: Array<{ name: string }> }).tools;
      assert.deepEqual(safeTools.map((t) => t.name), ["query"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
