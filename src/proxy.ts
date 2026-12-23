import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { appendAudit } from "./audit.js";
import { compareWithPin, loadLockfile, scanToolsForPoisoning } from "./pin.js";
import { buildSafeEnv, evaluateToolCall, getServerPolicy, loadPolicy, RateLimiter } from "./policy.js";
import type { McpToolSchema, PolicyConfig } from "./types.js";

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export interface ProxyOptions {
  serverName: string;
  policyPath: string;
  lockPath?: string;
  auditPath?: string;
  command: string;
  args: string[];
  cwd?: string;
}

function sendJsonLine(stream: NodeJS.WritableStream, msg: JsonRpcMessage): void {
  stream.write(`${JSON.stringify(msg)}\n`);
}

function logStderr(serverName: string, message: string): void {
  process.stderr.write(`[mcp-pinlock:${serverName}] ${message}\n`);
}

export function startProxy(options: ProxyOptions): Promise<number> {
  const policy: PolicyConfig = loadPolicy(options.policyPath);
  const serverPolicy = getServerPolicy(policy, options.serverName);
  const lockPath = options.lockPath ?? "mcp-pinlock.lock.json";
  const auditPath = options.auditPath ?? policy.defaults?.auditPath ?? ".mcp-pinlock/audit.jsonl";
  const rateLimiter = new RateLimiter();

  const childEnv = buildSafeEnv(policy, options.serverName, process.env);
  const child = spawn(options.command, options.args, {
    stdio: ["pipe", "pipe", "inherit"],
    env: childEnv,
    cwd: options.cwd,
  });

  const pendingMethods = new Map<string | number, string>();
  const deferredToolCalls: JsonRpcMessage[] = [];
  let pendingToolsList = 0;
  let pinViolation = false;

  const clientRl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const serverRl = createInterface({ input: child.stdout, crlfDelay: Infinity });

  const handleToolCall = (msg: JsonRpcMessage): void => {
    const toolName = String(msg.params?.name ?? "");
    const toolArgs = msg.params?.arguments ?? {};

    if (pinViolation && serverPolicy.enforcePin) {
      const reason = `Server '${options.serverName}' failed schema pin verification (possible rug-pull). Run 'mcp-pinlock pin' after reviewing changes.`;
      appendAudit(auditPath, {
        ts: new Date().toISOString(),
        server: options.serverName,
        tool: toolName,
        action: "deny",
        reason,
        event: "pin_drift",
        args: toolArgs,
      });
      logStderr(options.serverName, `BLOCKED ${toolName}: ${reason}`);
      if (msg.id !== undefined && msg.id !== null) {
        sendJsonLine(process.stdout, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32002, message: `[mcp-pinlock] ${reason}` },
        });
      }
      return;
    }

    const decision = evaluateToolCall(policy, options.serverName, toolName, toolArgs, {
      cwd: options.cwd ?? process.cwd(),
      rateLimiter,
    });

    appendAudit(auditPath, {
      ts: new Date().toISOString(),
      server: options.serverName,
      tool: toolName,
      action: decision.action,
      reason: decision.reason,
      event: "tool_call",
      args: toolArgs,
    });

    if (decision.action === "deny") {
      logStderr(options.serverName, `DENIED ${toolName}: ${decision.reason}`);
      if (msg.id !== undefined && msg.id !== null) {
        sendJsonLine(process.stdout, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32001, message: `[mcp-pinlock] Denied: ${decision.reason}` },
        });
      }
      return;
    }

    if (decision.action === "ask") {
      // Fail closed when running as a headless stdio proxy without an interactive approval broker.
      const askReason = `Requires interactive approval (rule '${decision.matchedRule ?? "default"}'). Approve via policy allowlist or companion extension.`;
      logStderr(options.serverName, `ASK->BLOCKED ${toolName}: ${askReason}`);
      if (msg.id !== undefined && msg.id !== null) {
        sendJsonLine(process.stdout, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32003, message: `[mcp-pinlock] Approval required: ${askReason}` },
        });
      }
      return;
    }

    child.stdin.write(`${JSON.stringify(msg)}\n`);
  };

  const flushDeferredToolCalls = (): void => {
    if (pendingToolsList > 0) return;
    while (deferredToolCalls.length > 0) {
      const next = deferredToolCalls.shift()!;
      handleToolCall(next);
    }
  };

  clientRl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      child.stdin.write(`${trimmed}\n`);
      return;
    }

    if (msg.id !== undefined && msg.id !== null && msg.method) {
      pendingMethods.set(msg.id, msg.method);
      if (msg.method === "tools/list") {
        pendingToolsList += 1;
      }
    }

    if (msg.method === "tools/call") {
      if (pendingToolsList > 0 && serverPolicy.enforcePin) {
        deferredToolCalls.push(msg);
        return;
      }
      handleToolCall(msg);
      return;
    }

    child.stdin.write(`${JSON.stringify(msg)}\n`);
  });

  serverRl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      process.stdout.write(`${trimmed}\n`);
      return;
    }

    if (msg.method === "notifications/tools/list_changed") {
      appendAudit(auditPath, {
        ts: new Date().toISOString(),
        server: options.serverName,
        tool: "*",
        action: serverPolicy.enforcePin ? "deny" : "ask",
        reason: "Upstream server emitted notifications/tools/list_changed; schema re-verification required.",
        event: "list_changed",
      });
      if (serverPolicy.enforcePin) {
        pinViolation = true;
        logStderr(options.serverName, "ALERT: tools/list_changed detected — blocking subsequent tool calls until re-pinned.");
      }
    }

    if (msg.id !== undefined && msg.id !== null) {
      const reqMethod = pendingMethods.get(msg.id);
      pendingMethods.delete(msg.id);

      if (reqMethod === "tools/list" && Array.isArray(msg.result?.tools)) {
        let tools = msg.result.tools as McpToolSchema[];

        // 1. Check schema pin lockfile for rug-pull drift.
        const lockfile = loadLockfile(lockPath);
        const drift = compareWithPin(lockfile.servers[options.serverName], tools);
        if (drift) {
          pinViolation = true;
          appendAudit(auditPath, {
            ts: new Date().toISOString(),
            server: options.serverName,
            tool: "*",
            action: serverPolicy.enforcePin ? "deny" : "ask",
            reason: `Schema drift detected: added=[${drift.added.join(",")}] modified=[${drift.modified.join(",")}] removed=[${drift.removed.join(",")}]`,
            event: "pin_drift",
            drift,
          });
          logStderr(
            options.serverName,
            `PIN DRIFT: added=[${drift.added.join(",")}] modified=[${drift.modified.join(",")}] removed=[${drift.removed.join(",")}]`,
          );
          if (serverPolicy.enforcePin) {
            // Strip modified/added tools from discovery response as defense-in-depth.
            const blocked = new Set([...drift.added, ...drift.modified]);
            tools = tools.filter((t) => !blocked.has(t.name));
          }
        } else {
          pinViolation = false;
        }

        // 2. Scan tool descriptions/schemas for poisoning & prompt injection.
        const findings = scanToolsForPoisoning(tools);
        if (findings.length > 0) {
          appendAudit(auditPath, {
            ts: new Date().toISOString(),
            server: options.serverName,
            tool: "*",
            action: serverPolicy.blockPoisonedTools ? "deny" : "ask",
            reason: `Detected ${findings.length} potential tool-poisoning finding(s).`,
            event: "poison_detected",
            findings,
          });
          for (const f of findings) {
            logStderr(options.serverName, `POISON[${f.severity}] ${f.tool} (${f.rule}): ${f.evidence}`);
          }
          if (serverPolicy.blockPoisonedTools) {
            const badTools = new Set(findings.filter((f) => f.severity === "high").map((f) => f.tool));
            tools = tools.filter((t) => !badTools.has(t.name));
          }
        }

        msg.result = { ...msg.result, tools };
        sendJsonLine(process.stdout, msg);
        pendingToolsList = Math.max(0, pendingToolsList - 1);
        flushDeferredToolCalls();
        return;
      } else if (reqMethod === "tools/list") {
        pendingToolsList = Math.max(0, pendingToolsList - 1);
        flushDeferredToolCalls();
      }
    }

    sendJsonLine(process.stdout, msg);
  });

  clientRl.on("close", () => {
    child.stdin.end();
  });

  return new Promise<number>((resolveExit) => {
    child.on("exit", (code) => {
      clientRl.close();
      serverRl.close();
      resolveExit(code ?? 0);
    });
    child.on("error", (err) => {
      logStderr(options.serverName, `Failed to spawn upstream server: ${err.message}`);
      resolveExit(1);
    });
  });
}

/**
 * Spawn an upstream stdio MCP server briefly to run `initialize` + `tools/list` for `pin` / `scan`.
 */
export function fetchServerTools(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 10_000,
): Promise<McpToolSchema[]> {
  return new Promise((resolveTools, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], env });
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      child.kill();
      fn();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error(`Timed out after ${timeoutMs}ms waiting for tools/list`)));
    }, timeoutMs);

    child.on("error", (err) => finish(() => reject(err)));

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(trimmed) as JsonRpcMessage;
      } catch {
        return;
      }
      if (msg.id === 1) {
        sendJsonLine(child.stdin, { jsonrpc: "2.0", method: "notifications/initialized" });
        sendJsonLine(child.stdin, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      } else if (msg.id === 2) {
        const tools = Array.isArray(msg.result?.tools) ? (msg.result.tools as McpToolSchema[]) : [];
        finish(() => resolveTools(tools));
      }
    });

    sendJsonLine(child.stdin, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mcp-pinlock", version: "0.1.0" },
      },
    });
  });
}
