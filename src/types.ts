export type Action = "allow" | "ask" | "deny";

export interface ToolConstraint {
  action?: Action;
  paths?: {
    allow?: string[];
    deny?: string[];
  };
  sql?: {
    allow?: string[];
    deny?: string[];
  };
  domains?: {
    allow?: string[];
    deny?: string[];
  };
  rateLimitPerMinute?: number;
  maxArgBytes?: number;
}

export interface ServerPolicy {
  defaultAction?: Action;
  /** Environment variable names allowed to pass through to the upstream stdio process. */
  envAllow?: string[];
  /** Block tool descriptions that trigger poisoning/prompt-injection checks. */
  blockPoisonedTools?: boolean;
  /** Block calls when the server schema differs from mcp-pinlock.lock.json. */
  enforcePin?: boolean;
  tools?: Record<string, ToolConstraint>;
}

export interface PolicyConfig {
  version: number;
  defaults?: {
    action?: Action;
    envAllow?: string[];
    blockPoisonedTools?: boolean;
    enforcePin?: boolean;
    auditPath?: string;
  };
  servers: Record<string, ServerPolicy>;
}

export interface Decision {
  action: Action;
  server: string;
  tool: string;
  reason: string;
  matchedRule?: string;
}

export interface McpToolSchema {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface PinnedTool {
  hash: string;
  descriptionLength: number;
}

export interface ServerLock {
  pinnedAt: string;
  tools: Record<string, PinnedTool>;
}

export interface Lockfile {
  version: number;
  servers: Record<string, ServerLock>;
}

export interface PoisonFinding {
  tool: string;
  severity: "low" | "medium" | "high";
  rule: string;
  evidence: string;
}

export interface PinDrift {
  added: string[];
  removed: string[];
  modified: string[];
}

export interface AuditEntry {
  ts: string;
  server: string;
  tool: string;
  action: Action;
  reason: string;
  event: "tool_call" | "tools_list" | "list_changed" | "pin_drift" | "poison_detected";
  args?: unknown;
  findings?: PoisonFinding[];
  drift?: PinDrift;
}

export interface SuggestionItem {
  server: string;
  tool: string;
  observedCalls: number;
  deniedCalls: number;
  observedSqlVerbs: string[];
  observedPaths: string[];
  recommendation: string;
}
