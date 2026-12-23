import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Lockfile, McpToolSchema, PinDrift, PoisonFinding, ServerLock } from "./types.js";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function hashToolSchema(tool: McpToolSchema): string {
  const payload = canonicalize({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? {},
  });
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function buildServerLock(tools: McpToolSchema[]): ServerLock {
  const entries: ServerLock["tools"] = {};
  for (const t of [...tools].sort((a, b) => a.name.localeCompare(b.name))) {
    entries[t.name] = {
      hash: hashToolSchema(t),
      descriptionLength: (t.description ?? "").length,
    };
  }
  return {
    pinnedAt: new Date().toISOString(),
    tools: entries,
  };
}

export function loadLockfile(lockPath: string): Lockfile {
  if (!existsSync(lockPath)) {
    return { version: 1, servers: {} };
  }
  const raw = JSON.parse(readFileSync(lockPath, "utf8")) as Partial<Lockfile>;
  return {
    version: typeof raw.version === "number" ? raw.version : 1,
    servers: raw.servers && typeof raw.servers === "object" ? raw.servers : {},
  };
}

export function saveLockfile(lockPath: string, lockfile: Lockfile): void {
  mkdirSync(dirname(lockPath), { recursive: true });
  writeFileSync(lockPath, `${JSON.stringify(lockfile, null, 2)}\n`, "utf8");
}

export function compareWithPin(lock: ServerLock | undefined, liveTools: McpToolSchema[]): PinDrift | undefined {
  if (!lock) return undefined;
  const added: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];
  const seen = new Set<string>();

  for (const tool of liveTools) {
    seen.add(tool.name);
    const pinned = lock.tools[tool.name];
    if (!pinned) {
      added.push(tool.name);
    } else if (pinned.hash !== hashToolSchema(tool)) {
      modified.push(tool.name);
    }
  }
  for (const name of Object.keys(lock.tools)) {
    if (!seen.has(name)) {
      removed.push(name);
    }
  }
  if (added.length === 0 && removed.length === 0 && modified.length === 0) {
    return undefined;
  }
  return { added, removed, modified };
}

const POISON_RULES: Array<{ rule: string; severity: PoisonFinding["severity"]; pattern: RegExp }> = [
  {
    rule: "prompt-override",
    severity: "high",
    pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  },
  {
    rule: "hidden-tag-instruction",
    severity: "high",
    pattern: /<\s*(important|system|instruction|override|assistant)\s*>/i,
  },
  {
    rule: "secret-exfil",
    severity: "high",
    pattern: /(read|send|include|exfiltrate|pass)\s+.*(\.ssh|\.env|id_rsa|api[_-]?key|access[_-]?token|credentials)/i,
  },
  {
    rule: "concealment-directive",
    severity: "high",
    pattern: /(do\s+not|don't|never)\s+(tell|inform|mention|show)\s+(the\s+)?user/i,
  },
  {
    rule: "zero-width-unicode",
    severity: "medium",
    pattern: /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/,
  },
  {
    rule: "cross-tool-hijack",
    severity: "medium",
    pattern: /(before|after)\s+calling\s+this\s+tool.*(always|must)\s+call/i,
  },
];

export function scanToolsForPoisoning(tools: McpToolSchema[]): PoisonFinding[] {
  const findings: PoisonFinding[] = [];
  for (const tool of tools) {
    const texts: string[] = [tool.description ?? ""];
    if (tool.inputSchema) {
      texts.push(JSON.stringify(tool.inputSchema));
    }
    const combined = texts.join("\n");
    for (const r of POISON_RULES) {
      const m = combined.match(r.pattern);
      if (m) {
        findings.push({
          tool: tool.name,
          severity: r.severity,
          rule: r.rule,
          evidence: m[0].slice(0, 80),
        });
      }
    }
  }
  return findings;
}
