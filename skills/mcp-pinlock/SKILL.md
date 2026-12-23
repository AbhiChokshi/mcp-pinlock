---
name: mcp-pinlock
description: Configure, pin, red-team test, and tighten zero-trust RBAC policies for MCP servers using mcp-pinlock. Use when securing MCP configs, fixing tool permissions, auditing .mcp-pinlock/audit.jsonl, or checking for rug-pull/tool-poisoning risks.
---

# mcp-pinlock Workflow

1. **Initialize policy:** `npx @abhichokshi/mcp-pinlock init --preset <default|strict|postgres-readonly|filesystem-sandbox|github-safe|nextjs-fullstack>`
2. **Pin clean tool schemas:** `npx @abhichokshi/mcp-pinlock pin --server <name> -- <cmd> [args...]`
3. **Attack your own policy (6-case red-team self-test):** `npx @abhichokshi/mcp-pinlock replay-attack --policy agent-policy.yaml`
4. **Wrap IDE MCP config (with `.bak` backup):** `npx @abhichokshi/mcp-pinlock patch --client <antigravity|claude|cursor|vscode|kiro|windsurf|gemini|opencode>`
5. **Auto-tighten from real usage:** `npx @abhichokshi/mcp-pinlock suggest --emit-policy`

Rules:
- Keep permissions strictly isolated per server — never share grants across sibling servers.
- Never put raw API keys, tokens, or passwords in `agent-policy.yaml`; only allowlist env var *names* under `envAllow`.
- Treat schema drift or poisoning warnings as security alerts; never silently bypass them.
- Confirm with the user before overwriting an existing `agent-policy.yaml` or `mcp-pinlock.lock.json`.
