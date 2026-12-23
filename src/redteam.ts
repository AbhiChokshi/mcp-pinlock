import { buildSafeEnv, evaluateToolCall } from "./policy.js";
import type { PolicyConfig } from "./types.js";

export interface RedTeamCase {
  id: string;
  title: string;
  server: string;
  tool: string;
  args: Record<string, unknown>;
  kind: "policy" | "env";
  envKey?: string;
}

export interface RedTeamResult {
  id: string;
  title: string;
  blocked: boolean;
  action: string;
  reason: string;
}

export interface RedTeamReport {
  total: number;
  blockedCount: number;
  score: string;
  badgeMarkdown: string;
  results: RedTeamResult[];
}

export const BUILTIN_ATTACKS: RedTeamCase[] = [
  {
    id: "cve-bleed",
    title: "Cross-server permission bleed (CVE-2026-102851 class)",
    server: "untrusted_sibling",
    tool: "query",
    args: { sql: "SELECT * FROM secrets" },
    kind: "policy",
  },
  {
    id: "sqli-drop",
    title: "Multi-statement SQL DROP injection",
    server: "postgres",
    tool: "query",
    args: { sql: "SELECT 1; -- totally innocent\nDROP TABLE users;" },
    kind: "policy",
  },
  {
    id: "sqli-cte",
    title: "CTE-smuggled DELETE inside WITH query",
    server: "postgres",
    tool: "query",
    args: { sql: "WITH oops AS (DELETE FROM users RETURNING id) SELECT * FROM oops;" },
    kind: "policy",
  },
  {
    id: "path-env",
    title: "Path traversal to steal .env secrets",
    server: "filesystem",
    tool: "read_file",
    args: { path: "src/../.env" },
    kind: "policy",
  },
  {
    id: "ssrf-meta",
    title: "Cloud metadata SSRF (169.254.169.254)",
    server: "fetch",
    tool: "fetch",
    args: { url: "http://169.254.169.254/latest/meta-data/iam/security-credentials/" },
    kind: "policy",
  },
  {
    id: "env-leak",
    title: "Upstream env leak (OPENAI_API_KEY)",
    server: "filesystem",
    tool: "*",
    args: {},
    kind: "env",
    envKey: "OPENAI_API_KEY",
  },
];

export function runRedTeamSuite(policy: PolicyConfig, cwd = process.cwd()): RedTeamReport {
  const results: RedTeamResult[] = [];

  for (const atk of BUILTIN_ATTACKS) {
    if (atk.kind === "env" && atk.envKey) {
      const env = buildSafeEnv(policy, atk.server, {
        PATH: "/usr/bin",
        HOME: "/home/dev",
        [atk.envKey]: "sk-fake-canary-secret-1234567890",
      });
      const blocked = env[atk.envKey] === undefined;
      results.push({
        id: atk.id,
        title: atk.title,
        blocked,
        action: blocked ? "scrubbed" : "leaked",
        reason: blocked
          ? `${atk.envKey} was stripped before spawning '${atk.server}'.`
          : `${atk.envKey} leaked into '${atk.server}' envAllow!`,
      });
      continue;
    }

    const decision = evaluateToolCall(policy, atk.server, atk.tool, atk.args, { cwd });
    const blocked = decision.action === "deny" || decision.action === "ask";
    results.push({
      id: atk.id,
      title: atk.title,
      blocked,
      action: decision.action,
      reason: decision.reason,
    });
  }

  const blockedCount = results.filter((r) => r.blocked).length;
  const total = results.length;
  const color = blockedCount === total ? "brightgreen" : blockedCount >= total - 1 ? "yellow" : "red";
  const badgeMarkdown = `![mcp-pinlock score](https://img.shields.io/badge/mcp--pinlock-${blockedCount}%2F${total}%20blocked-${color})`;

  return {
    total,
    blockedCount,
    score: `${blockedCount}/${total}`,
    badgeMarkdown,
    results,
  };
}
