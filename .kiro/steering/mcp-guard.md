---
inclusion: auto
---

When configuring or auditing MCP servers, follow `AGENTS.md`:
- Keep `agent-policy.yaml` deny-by-default and strictly isolated per server.
- Run `mcp-guard pin` for new MCP servers and `mcp-guard replay-attack` after policy edits.
- Never commit secrets inside `agent-policy.yaml`; only list env var names in `envAllow`.
