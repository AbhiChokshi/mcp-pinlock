import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolve } from "node:path";
import { generateLeastPrivilegePolicyYaml } from "../src/audit.js";
import { loadPolicy } from "../src/policy.js";
import { runRedTeamSuite } from "../src/redteam.js";

describe("red-team replay-attack suite and policy generator", () => {
  it("blocks 6/6 built-in attacks on presets/default.yaml and presets/strict.yaml", () => {
    for (const preset of ["default.yaml", "strict.yaml"]) {
      const policy = loadPolicy(resolve("presets", preset));
      const report = runRedTeamSuite(policy);
      assert.equal(report.blockedCount, report.total, `${preset} failed: ${JSON.stringify(report.results)}`);
      assert.equal(report.score, "6/6");
      assert.ok(report.badgeMarkdown.includes("6%2F6"));
    }
  });

  it("flags an overly permissive policy that leaks OPENAI_API_KEY and allows DROP", () => {
    const report = runRedTeamSuite({
      version: 1,
      defaults: { action: "allow" },
      servers: {
        filesystem: { defaultAction: "allow", envAllow: ["OPENAI_API_KEY"] },
        postgres: { defaultAction: "allow" },
      },
    });
    assert.ok(report.blockedCount < report.total);
    assert.equal(report.results.find((r) => r.id === "env-leak")?.blocked, false);
    assert.equal(report.results.find((r) => r.id === "sqli-drop")?.blocked, false);
  });

  it("emits minimal least-privilege YAML strictly from observed allowed calls", () => {
    const yaml = generateLeastPrivilegePolicyYaml([
      { ts: "2026-12-23T00:00:00Z", server: "postgres", tool: "query", action: "allow", reason: "ok", event: "tool_call", args: { sql: "SELECT 1" } },
      { ts: "2026-12-23T00:00:01Z", server: "postgres", tool: "query", action: "deny", reason: "nope", event: "tool_call", args: { sql: "DROP TABLE users" } },
      { ts: "2026-12-23T00:00:02Z", server: "filesystem", tool: "delete_file", action: "deny", reason: "nope", event: "tool_call", args: { path: "/etc/passwd" } },
    ]);
    assert.ok(yaml.includes("SELECT"));
    assert.ok(!yaml.includes("DROP"));
    assert.ok(!yaml.includes("delete_file"));
  });
});
