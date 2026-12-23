import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, normalize, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { Action, Decision, PolicyConfig, ServerPolicy, ToolConstraint } from "./types.js";

const DEFAULT_ENV_ALLOW = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "NODE_ENV",
  "SYSTEMROOT",
];

const SQL_VERBS = [
  "SELECT",
  "WITH",
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "TRUNCATE",
  "CREATE",
  "GRANT",
  "REVOKE",
  "COPY",
  "EXEC",
  "EXECUTE",
  "PRAGMA",
  "ATTACH",
  "DETACH",
];

export function loadPolicy(policyPath: string): PolicyConfig {
  const raw = readFileSync(policyPath, "utf8");
  const parsed = parseYaml(raw) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`Invalid policy file: ${policyPath}`);
  }
  const obj = parsed as Partial<PolicyConfig>;
  return {
    version: typeof obj.version === "number" ? obj.version : 1,
    defaults: {
      action: obj.defaults?.action ?? "deny",
      envAllow: obj.defaults?.envAllow ?? DEFAULT_ENV_ALLOW,
      blockPoisonedTools: obj.defaults?.blockPoisonedTools ?? true,
      enforcePin: obj.defaults?.enforcePin ?? true,
      auditPath: obj.defaults?.auditPath ?? ".mcp-pinlock/audit.jsonl",
    },
    servers: obj.servers && typeof obj.servers === "object" ? obj.servers : {},
  };
}

/**
 * Resolve ONLY the requested server's isolated policy.
 * Never inherits tool rules or grants from any sibling server (CVE-2026-102851 mitigation).
 */
export function getServerPolicy(policy: PolicyConfig, serverName: string): Required<ServerPolicy> {
  const server = policy.servers[serverName];
  const baseEnv = policy.defaults?.envAllow ?? DEFAULT_ENV_ALLOW;
  const serverEnv = server?.envAllow ?? [];
  return {
    defaultAction: server?.defaultAction ?? policy.defaults?.action ?? "deny",
    envAllow: Array.from(new Set([...baseEnv, ...serverEnv])),
    blockPoisonedTools: server?.blockPoisonedTools ?? policy.defaults?.blockPoisonedTools ?? true,
    enforcePin: server?.enforcePin ?? policy.defaults?.enforcePin ?? true,
    tools: server?.tools ? { ...server.tools } : {},
  };
}

export function buildSafeEnv(
  policy: PolicyConfig,
  serverName: string,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const sp = getServerPolicy(policy, serverName);
  const env: NodeJS.ProcessEnv = {};
  for (const key of sp.envAllow) {
    if (sourceEnv[key] !== undefined) {
      env[key] = sourceEnv[key];
    }
  }
  return env;
}

export function globToRegex(glob: string): RegExp {
  let pattern = "";
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        pattern += ".*";
        i += 2;
        if (glob[i] === "/") i += 1;
        continue;
      }
      pattern += "[^/]*";
    } else if (ch === "?") {
      pattern += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      pattern += `\\${ch}`;
    } else {
      pattern += ch;
    }
    i += 1;
  }
  return new RegExp(`^${pattern}$`);
}

function matchesAnyGlob(value: string, globs: string[]): string | undefined {
  for (const g of globs) {
    if (globToRegex(g).test(value)) return g;
  }
  return undefined;
}

function matchesToolKey(tool: string, ruleKey: string): boolean {
  if (ruleKey === tool) return true;
  if (ruleKey.includes("*") || ruleKey.includes("?")) {
    return globToRegex(ruleKey).test(tool);
  }
  return false;
}

function findToolConstraint(
  tools: Record<string, ToolConstraint>,
  toolName: string,
): { key: string; constraint: ToolConstraint } | undefined {
  // Exact match always wins over wildcard rules.
  if (Object.prototype.hasOwnProperty.call(tools, toolName)) {
    return { key: toolName, constraint: tools[toolName] };
  }
  const wildcardKeys = Object.keys(tools)
    .filter((k) => k.includes("*") || k.includes("?"))
    .sort((a, b) => b.length - a.length);
  for (const key of wildcardKeys) {
    if (matchesToolKey(toolName, key)) {
      return { key, constraint: tools[key] };
    }
  }
  return undefined;
}

/** Strip SQL comments and string literals, then extract all leading verbs per statement. */
export function extractSqlVerbs(sql: string): string[] {
  const cleaned = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""');

  const statements = cleaned
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

  const verbs = new Set<string>();
  for (const stmt of statements) {
    const first = stmt.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase();
    if (first) verbs.add(first);
    // Also detect mutating verbs embedded inside CTEs / sub-statements (e.g. WITH x AS (DELETE ...)).
    const upper = stmt.toUpperCase();
    for (const v of SQL_VERBS) {
      if (v === "WITH" || v === "SELECT") continue;
      if (new RegExp(`\\b${v}\\b`).test(upper)) {
        verbs.add(v);
      }
    }
  }
  return Array.from(verbs);
}

function collectStringsByKeys(obj: unknown, keyPattern: RegExp, out: string[] = []): string[] {
  if (!obj || typeof obj !== "object") return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectStringsByKeys(item, keyPattern, out);
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && keyPattern.test(k)) {
      out.push(v);
    } else if (Array.isArray(v) && keyPattern.test(k)) {
      for (const item of v) {
        if (typeof item === "string") out.push(item);
      }
    } else if (v && typeof v === "object") {
      collectStringsByKeys(v, keyPattern, out);
    }
  }
  return out;
}

export function extractPaths(args: unknown): string[] {
  return collectStringsByKeys(args, /^(path|paths|file|filepath|file_path|dir|directory|target|source|dest|destination)$/i);
}

export function extractSqlStrings(args: unknown): string[] {
  return collectStringsByKeys(args, /^(sql|query|statement|cmd_sql)$/i);
}

export function extractUrls(args: unknown): string[] {
  const candidates = collectStringsByKeys(args, /^(url|uri|endpoint|href|webhook|link)$/i);
  const urls: string[] = [...candidates];
  const scanAll = (v: unknown) => {
    if (typeof v === "string") {
      const matches = v.match(/https?:\/\/[^\s"'<>]+/gi);
      if (matches) urls.push(...matches);
    } else if (Array.isArray(v)) {
      v.forEach(scanAll);
    } else if (v && typeof v === "object") {
      Object.values(v).forEach(scanAll);
    }
  };
  scanAll(args);
  return Array.from(new Set(urls));
}

function normalizeCandidatePath(rawPath: string, cwd: string): { normalized: string; hasTraversal: boolean } {
  const expanded = rawPath.replace(/\\/g, "/");
  const hasTraversal = /(^|\/)\.\.(\/|$)/.test(expanded);
  const abs = isAbsolute(expanded) ? normalize(expanded) : resolve(cwd, expanded);
  let resolved = abs;
  try {
    resolved = realpathSync(abs);
  } catch {
    // Target may not exist yet (e.g., write_file); keep normalized absolute path.
  }
  return { normalized: resolved.replace(/\\/g, "/"), hasTraversal };
}

function matchPathRule(candidate: string, rule: string, cwd: string): boolean {
  const normRule = rule.replace(/\\/g, "/");
  const absRule = isAbsolute(normRule) || normRule.startsWith("**") ? normRule : resolve(cwd, normRule).replace(/\\/g, "/");
  return globToRegex(absRule).test(candidate) || globToRegex(normRule).test(candidate);
}

export class RateLimiter {
  private buckets = new Map<string, number[]>();

  check(key: string, limitPerMinute: number, now = Date.now()): boolean {
    const windowStart = now - 60_000;
    const timestamps = (this.buckets.get(key) ?? []).filter((t) => t > windowStart);
    if (timestamps.length >= limitPerMinute) {
      this.buckets.set(key, timestamps);
      return false;
    }
    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return true;
  }
}

export interface EvaluateOptions {
  cwd?: string;
  rateLimiter?: RateLimiter;
  now?: number;
}

export function evaluateToolCall(
  policy: PolicyConfig,
  serverName: string,
  toolName: string,
  args: unknown,
  options: EvaluateOptions = {},
): Decision {
  const cwd = options.cwd ?? process.cwd();
  const sp = getServerPolicy(policy, serverName);
  const match = findToolConstraint(sp.tools, toolName);

  if (!match) {
    return {
      action: sp.defaultAction,
      server: serverName,
      tool: toolName,
      reason: `No explicit rule for '${serverName}:${toolName}'; applied server default '${sp.defaultAction}'.`,
    };
  }

  const { key: matchedRule, constraint } = match;
  const baseAction: Action = constraint.action ?? sp.defaultAction;

  // Enforce payload size cap first.
  if (typeof constraint.maxArgBytes === "number") {
    const size = Buffer.byteLength(JSON.stringify(args ?? {}), "utf8");
    if (size > constraint.maxArgBytes) {
      return {
        action: "deny",
        server: serverName,
        tool: toolName,
        matchedRule,
        reason: `Arguments exceed maxArgBytes (${size} > ${constraint.maxArgBytes}).`,
      };
    }
  }

  // Enforce rate limit.
  if (typeof constraint.rateLimitPerMinute === "number" && options.rateLimiter) {
    const ok = options.rateLimiter.check(
      `${serverName}:${toolName}`,
      constraint.rateLimitPerMinute,
      options.now,
    );
    if (!ok) {
      return {
        action: "deny",
        server: serverName,
        tool: toolName,
        matchedRule,
        reason: `Rate limit exceeded (${constraint.rateLimitPerMinute}/min) for '${serverName}:${toolName}'.`,
      };
    }
  }

  // Path guards.
  if (constraint.paths) {
    const paths = extractPaths(args);
    for (const p of paths) {
      const { normalized, hasTraversal } = normalizeCandidatePath(p, cwd);
      if (hasTraversal && !constraint.paths.allow?.some((r) => matchPathRule(normalized, r, cwd))) {
        return {
          action: "deny",
          server: serverName,
          tool: toolName,
          matchedRule,
          reason: `Path traversal blocked: '${p}'.`,
        };
      }
      if (constraint.paths.deny) {
        for (const denyRule of constraint.paths.deny) {
          if (matchPathRule(normalized, denyRule, cwd)) {
            return {
              action: "deny",
              server: serverName,
              tool: toolName,
              matchedRule,
              reason: `Path '${p}' matched deny rule '${denyRule}'.`,
            };
          }
        }
      }
      if (constraint.paths.allow && constraint.paths.allow.length > 0) {
        const allowed = constraint.paths.allow.some((allowRule) => matchPathRule(normalized, allowRule, cwd));
        if (!allowed) {
          return {
            action: "deny",
            server: serverName,
            tool: toolName,
            matchedRule,
            reason: `Path '${p}' is outside allowed path globs.`,
          };
        }
      }
    }
  }

  // SQL verb guards.
  if (constraint.sql) {
    const allowSet = constraint.sql.allow ? new Set(constraint.sql.allow.map((v) => v.toUpperCase())) : undefined;
    const denySet = new Set((constraint.sql.deny ?? []).map((v) => v.toUpperCase()));
    const queries = extractSqlStrings(args);
    for (const q of queries) {
      const verbs = extractSqlVerbs(q);
      for (const v of verbs) {
        if (denySet.has(v)) {
          return {
            action: "deny",
            server: serverName,
            tool: toolName,
            matchedRule,
            reason: `SQL verb '${v}' is explicitly denied.`,
          };
        }
        if (allowSet && allowSet.size > 0 && !allowSet.has(v)) {
          return {
            action: "deny",
            server: serverName,
            tool: toolName,
            matchedRule,
            reason: `SQL verb '${v}' is not in allowlist [${Array.from(allowSet).join(", ")}].`,
          };
        }
      }
    }
  }

  // Outbound domain guards.
  if (constraint.domains) {
    const urls = extractUrls(args);
    for (const rawUrl of urls) {
      let host: string;
      try {
        host = new URL(rawUrl).hostname.toLowerCase();
      } catch {
        return {
          action: "deny",
          server: serverName,
          tool: toolName,
          matchedRule,
          reason: `Malformed URL blocked: '${rawUrl}'.`,
        };
      }
      if (constraint.domains.deny) {
        const hit = matchesAnyGlob(host, constraint.domains.deny.map((d) => d.toLowerCase()));
        if (hit) {
          return {
            action: "deny",
            server: serverName,
            tool: toolName,
            matchedRule,
            reason: `Domain '${host}' matched deny rule '${hit}'.`,
          };
        }
      }
      if (constraint.domains.allow && constraint.domains.allow.length > 0) {
        const hit = matchesAnyGlob(host, constraint.domains.allow.map((d) => d.toLowerCase()));
        if (!hit) {
          return {
            action: "deny",
            server: serverName,
            tool: toolName,
            matchedRule,
            reason: `Domain '${host}' is not in allowed domains.`,
          };
        }
      }
    }
  }

  return {
    action: baseAction,
    server: serverName,
    tool: toolName,
    matchedRule,
    reason: `Matched rule '${serverName}:${matchedRule}' -> '${baseAction}'.`,
  };
}
