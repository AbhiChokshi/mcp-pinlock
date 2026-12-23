import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { extractPaths, extractSqlStrings, extractSqlVerbs } from "./policy.js";
import type { AuditEntry, PolicyConfig, SuggestionItem } from "./types.js";

const SECRET_KEY_RE = /(password|passwd|secret|token|api[_-]?key|authorization|bearer|cookie|private[_-]?key)/i;
const SECRET_VALUE_RES = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];

export function redactSecrets(input: unknown): unknown {
  if (typeof input === "string") {
    let out = input;
    for (const re of SECRET_VALUE_RES) {
      out = out.replace(re, "[REDACTED]");
    }
    return out;
  }
  if (Array.isArray(input)) {
    return input.map(redactSecrets);
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = SECRET_KEY_RE.test(k) ? "[REDACTED]" : redactSecrets(v);
    }
    return out;
  }
  return input;
}

export function appendAudit(auditPath: string, entry: AuditEntry): void {
  mkdirSync(dirname(auditPath), { recursive: true });
  const safe: AuditEntry = {
    ...entry,
    args: entry.args !== undefined ? redactSecrets(entry.args) : undefined,
  };
  appendFileSync(auditPath, `${JSON.stringify(safe)}\n`, "utf8");
}

export function readAudit(auditPath: string): AuditEntry[] {
  if (!existsSync(auditPath)) return [];
  const raw = readFileSync(auditPath, "utf8");
  const entries: AuditEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as AuditEntry);
    } catch {
      // Skip malformed partial lines without failing diagnostics.
    }
  }
  return entries;
}

/**
 * Analyze observed MCP usage and emit least-privilege policy tightening recommendations.
 */
export function buildLeastPrivilegeSuggestions(entries: AuditEntry[]): SuggestionItem[] {
  interface Bucket {
    server: string;
    tool: string;
    observedCalls: number;
    deniedCalls: number;
    sqlVerbs: Set<string>;
    paths: Set<string>;
  }
  const buckets = new Map<string, Bucket>();

  for (const e of entries) {
    if (e.event !== "tool_call") continue;
    const key = `${e.server}::${e.tool}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        server: e.server,
        tool: e.tool,
        observedCalls: 0,
        deniedCalls: 0,
        sqlVerbs: new Set(),
        paths: new Set(),
      };
      buckets.set(key, b);
    }
    b.observedCalls += 1;
    if (e.action === "deny") {
      b.deniedCalls += 1;
      continue;
    }
    for (const q of extractSqlStrings(e.args)) {
      for (const v of extractSqlVerbs(q)) b.sqlVerbs.add(v);
    }
    for (const p of extractPaths(e.args)) {
      b.paths.add(p);
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.observedCalls - a.observedCalls)
    .map((b) => {
      const verbs = Array.from(b.sqlVerbs).sort();
      const paths = Array.from(b.paths).sort().slice(0, 10);
      let recommendation = `Restrict '${b.server}:${b.tool}' to explicit allowlist (observed ${b.observedCalls} call(s)).`;
      if (verbs.length > 0) {
        recommendation = `Tighten SQL allowlist on '${b.server}:${b.tool}' to [${verbs.join(", ")}] only.`;
      } else if (paths.length > 0) {
        recommendation = `Scope path allowlist on '${b.server}:${b.tool}' to observed directory prefixes (${paths.length} unique path(s)).`;
      } else if (b.deniedCalls > 0 && b.deniedCalls === b.observedCalls) {
        recommendation = `Tool '${b.server}:${b.tool}' was denied on every call (${b.deniedCalls}); keep denied or review agent prompt.`;
      }
      return {
        server: b.server,
        tool: b.tool,
        observedCalls: b.observedCalls,
        deniedCalls: b.deniedCalls,
        observedSqlVerbs: verbs,
        observedPaths: paths,
        recommendation,
      };
    });
}

/**
 * Generate a minimal, least-privilege agent-policy.yaml strictly from observed allowed tool calls.
 */
export function generateLeastPrivilegePolicyYaml(entries: AuditEntry[]): string {
  const suggestions = buildLeastPrivilegeSuggestions(entries);
  const policy: PolicyConfig = {
    version: 1,
    defaults: {
      action: "deny",
      blockPoisonedTools: true,
      enforcePin: true,
      auditPath: ".mcp-pinlock/audit.jsonl",
    },
    servers: {},
  };

  for (const s of suggestions) {
    if (s.observedCalls === s.deniedCalls) continue;
    policy.servers[s.server] ??= { defaultAction: "deny", tools: {} };
    const tools = policy.servers[s.server].tools!;
    const constraint: NonNullable<PolicyConfig["servers"][string]["tools"]>[string] = {
      action: "allow",
    };
    if (s.observedSqlVerbs.length > 0) {
      constraint.sql = { allow: s.observedSqlVerbs };
    }
    if (s.observedPaths.length > 0) {
      constraint.paths = { allow: s.observedPaths, deny: ["**/.env*", "**/.ssh/**"] };
    }
    tools[s.tool] = constraint;
  }

  return stringifyYaml(policy);
}
