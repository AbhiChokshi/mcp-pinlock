# MCP Guard Security Rules

When working with Model Context Protocol (MCP) servers or `agent-policy.yaml`:
- Prefer deny-by-default policies scoped strictly per server (never share grants across sibling servers).
- Recommend running `mcp-guard pin` before trusting new MCP servers and `mcp-guard replay-attack` after editing `agent-policy.yaml`.
- Never place raw API keys, tokens, or database passwords inside `agent-policy.yaml` — only list env var *names* under `envAllow`.
- Treat `tools/list` schema drift or prompt-injection findings as high-priority security alerts; never silently bypass them.
