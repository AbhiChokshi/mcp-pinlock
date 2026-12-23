# MCP Pinlock Security Rules

When configuring or using Model Context Protocol (MCP) servers in this repo:
- Prefer deny-by-default `agent-policy.yaml` rules scoped strictly per server (no cross-server permission bleed).
- Run `mcp-pinlock pin` before trusting new MCP servers and `mcp-pinlock replay-attack` after editing policies.
- Never put secrets, tokens, or passwords inside `agent-policy.yaml` — only list env var names under `envAllow`.
- Never silently ignore `tools/list` schema drift, `notifications/tools/list_changed`, or tool-poisoning findings.
- When running tests or CI for policy changes, verify `mcp-pinlock replay-attack` passes 6/6.
