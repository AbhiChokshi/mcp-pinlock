---
inclusion: auto
---

When configuring or auditing MCP servers, follow `AGENTS.md`:
- Keep `agent-policy.yaml` deny-by-default and strictly isolated per server.
- Run `mcp-pinlock pin` for new MCP servers and `mcp-pinlock replay-attack` after policy edits.
- Never commit secrets inside `agent-policy.yaml`; only list env var names in `envAllow`.
