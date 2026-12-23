import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSafeEnv, evaluateToolCall, extractSqlVerbs, RateLimiter } from "../src/policy.js";
import type { PolicyConfig } from "../src/types.js";

const POLICY: PolicyConfig = {
  version: 1,
  defaults: { action: "deny", envAllow: ["PATH", "HOME"] },
  servers: {
    postgres: {
      defaultAction: "deny",
      envAllow: ["DATABASE_URL"],
      tools: {
        query: {
          action: "allow",
          sql: { allow: ["SELECT", "WITH"], deny: ["DROP", "DELETE", "ALTER", "TRUNCATE"] },
          rateLimitPerMinute: 2,
          maxArgBytes: 256,
        },
      },
    },
    filesystem: {
      defaultAction: "deny",
      tools: {
        read_file: {
          action: "allow",
          paths: {
            allow: ["/workspace/src/**"],
            deny: ["**/.env", "**/.env.*", "**/.ssh/**"],
          },
        },
      },
    },
    fetch: {
      defaultAction: "deny",
      tools: {
        get: {
          action: "allow",
          domains: {
            allow: ["docs.*", "api.github.com"],
            deny: ["169.254.169.254"],
          },
        },
      },
    },
  },
};

describe("policy engine", () => {
  it("isolates grants strictly per server (no cross-server bleed)", () => {
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT 1" }).action, "allow");
    assert.equal(evaluateToolCall(POLICY, "filesystem", "query", { sql: "SELECT 1" }).action, "deny");
    assert.equal(evaluateToolCall(POLICY, "unknown", "read_file", { path: "/workspace/src/a.ts" }).action, "deny");
  });

  it("extracts SQL verbs safely through comments, literals, multi-statements, and CTEs", () => {
    assert.deepEqual(extractSqlVerbs("/* ok */ SELECT 'DROP TABLE x' FROM users;"), ["SELECT"]);
    assert.ok(extractSqlVerbs("SELECT 1; -- comment\nDROP TABLE users;").includes("DROP"));
    assert.ok(extractSqlVerbs("WITH d AS (DELETE FROM users RETURNING id) SELECT * FROM d;").includes("DELETE"));
  });

  it("blocks denied SQL verbs and allows read-only SELECT", () => {
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT id FROM users" }).action, "allow");
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT 1; DROP TABLE users" }).action, "deny");
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "INSERT INTO users VALUES (1)" }).action, "deny");
  });

  it("blocks path traversal and secret files", () => {
    assert.equal(
      evaluateToolCall(POLICY, "filesystem", "read_file", { path: "/workspace/src/app.ts" }, { cwd: "/workspace" }).action,
      "allow",
    );
    assert.equal(
      evaluateToolCall(POLICY, "filesystem", "read_file", { path: "/workspace/src/../.env" }, { cwd: "/workspace" }).action,
      "deny",
    );
    assert.equal(
      evaluateToolCall(POLICY, "filesystem", "read_file", { path: "/home/user/.ssh/id_rsa" }, { cwd: "/workspace" }).action,
      "deny",
    );
  });

  it("enforces outbound domain allow/deny rules", () => {
    assert.equal(evaluateToolCall(POLICY, "fetch", "get", { url: "https://api.github.com/repos" }).action, "allow");
    assert.equal(evaluateToolCall(POLICY, "fetch", "get", { url: "http://169.254.169.254/latest/meta-data" }).action, "deny");
    assert.equal(evaluateToolCall(POLICY, "fetch", "get", { url: "https://evil.example/exfil" }).action, "deny");
  });

  it("enforces rate limits and maxArgBytes", () => {
    const limiter = new RateLimiter();
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT 1" }, { rateLimiter: limiter, now: 1000 }).action, "allow");
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT 2" }, { rateLimiter: limiter, now: 2000 }).action, "allow");
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT 3" }, { rateLimiter: limiter, now: 3000 }).action, "deny");
    assert.equal(evaluateToolCall(POLICY, "postgres", "query", { sql: "SELECT 1", pad: "a".repeat(300) }).action, "deny");
  });

  it("scrubs unapproved environment variables", () => {
    const env = buildSafeEnv(POLICY, "postgres", {
      PATH: "/bin",
      HOME: "/home/u",
      DATABASE_URL: "postgres://local",
      OPENAI_API_KEY: "sk-secret-should-not-leak",
    });
    assert.equal(env.DATABASE_URL, "postgres://local");
    assert.equal(env.OPENAI_API_KEY, undefined);
  });
});
