import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildLeastPrivilegeSuggestions, redactSecrets } from "../src/audit.js";

describe("audit redaction and least-privilege suggestions", () => {
  it("redacts sensitive keys and token patterns", () => {
    const clean = redactSecrets({
      api_key: "top-secret",
      note: "leak ghp_1234567890abcdefghijklmnop and Bearer abcdefghijklmnop",
      nested: { password: "pw", safe: "ok" },
    }) as Record<string, unknown>;
    assert.equal(clean.api_key, "[REDACTED]");
    assert.ok(String(clean.note).includes("[REDACTED]"));
    assert.equal((clean.nested as Record<string, unknown>).password, "[REDACTED]");
    assert.equal((clean.nested as Record<string, unknown>).safe, "ok");
  });

  it("recommends tighter SQL allowlists from audit history", () => {
    const suggestions = buildLeastPrivilegeSuggestions([
      { ts: "2026-12-23T00:00:00Z", server: "postgres", tool: "query", action: "allow", reason: "ok", event: "tool_call", args: { sql: "SELECT * FROM users" } },
      { ts: "2026-12-23T00:00:01Z", server: "postgres", tool: "query", action: "deny", reason: "blocked", event: "tool_call", args: { sql: "DROP TABLE users" } },
    ]);
    assert.equal(suggestions.length, 1);
    assert.deepEqual(suggestions[0].observedSqlVerbs, ["SELECT"]);
    assert.equal(suggestions[0].deniedCalls, 1);
    assert.ok(suggestions[0].recommendation.includes("[SELECT]"));
  });
});
