# mcp-guard

**Zero-trust RBAC firewall, cryptographic schema pinning, and least-privilege recommender for Model Context Protocol (MCP) — across VS Code, Cursor, Antigravity, and Claude Code.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-green.svg)](package.json)

---

## Why mcp-guard exists

MCP standardizes *how* AI coding agents talk to tools — **not what those tools are allowed to do**.
Running `stdio` MCP servers directly gives them your user permissions, environment secrets, and unrestricted tool access. Even built-in IDE approvals have suffered cross-server permission bleed (e.g., `CVE-2026-102851`).

`mcp-guard` sits transparently between **any** MCP client and **any** upstream `stdio` server with:

- **Strict per-server isolation** — grants under `servers.postgres` never bleed into `servers.filesystem`.
- **Fine-grained RBAC constraints** — path globs (with traversal blocking), SQL verb allow/deny lists (comment/CTE/multi-statement aware), outbound domain allow/deny (SSRF protection), rate limits, and payload size caps.
- **Cryptographic schema pinning (`mcp-guard.lock.json`)** — SHA-256 hashes of every tool's `{ name, description, inputSchema }` to stop silent rug-pull mutations and `notifications/tools/list_changed` attacks.
- **Tool-poisoning scanner** — strips high-severity prompt-injection instructions, hidden `<system>` tags, secret-exfil directives, and zero-width unicode payloads during discovery.
- **Env scrubbing & redacted audit logs** — upstream servers only receive allowlisted env vars; `.mcp-guard/audit.jsonl` redacts keys/tokens automatically.
- **Least-privilege recommender (`mcp-guard suggest`)** — analyzes observed usage to propose tighter allowlists.
- **Cross-IDE companion extension (`extension/`)** — live sidebar dashboard for VS Code, Cursor, and Antigravity (Open VSX).

---

## Quickstart

```bash
# 1. Scaffold a forkable policy preset
npx @abhichokshi/mcp-guard init --preset default

# 2. Pin an upstream MCP server's clean tool schemas
npx @abhichokshi/mcp-guard pin --server postgres -- npx -y @modelcontextprotocol/server-postgres "$DATABASE_URL"

# 3. Wrap your IDE's mcp.json automatically (creates a .bak backup)
npx @abhichokshi/mcp-guard patch --client antigravity   # or: cursor | vscode | claude

# 4. Dry-run any rule in CI
npx @abhichokshi/mcp-guard check --policy agent-policy.yaml --server postgres --tool query --args '{"sql":"DROP TABLE users"}'

# 5. Tighten policies from real usage
npx @abhichokshi/mcp-guard suggest
```

---

## Built-in Forkable Presets

| Preset | Focus |
| :--- | :--- |
| `default` | Safe filesystem (blocks `.env`/`.ssh`) + read-only Postgres |
| `strict` | Deny-by-default with strict path/domain allowlists |
| `postgres-readonly` | `SELECT`/`WITH` only, blocks DDL/DML + rate limit |
| `filesystem-sandbox` | Scopes writes to `src/`, `lib/`, `test/`, `docs/` |
| `github-safe` | Allows read/branch, asks on PR/push, denies merge/delete |
| `nextjs-fullstack` | Ready-to-fork policy for Next.js + Postgres + docs fetch |

---

## Example `agent-policy.yaml`

```yaml
version: 1
defaults:
  action: deny
  blockPoisonedTools: true
  enforcePin: true

servers:
  postgres:
    defaultAction: deny
    envAllow: [DATABASE_URL]
    tools:
      query:
        action: allow
        sql:
          allow: [SELECT, WITH]
          deny: [DROP, TRUNCATE, ALTER, DELETE, UPDATE, INSERT]
        rateLimitPerMinute: 30
```

---

## IDE Companion Extension (VS Code / Cursor / Antigravity)

```bash
cd extension
npm install
npm run package   # builds mcp-guard-ide-0.1.0.vsix
```

Install the generated `.vsix` in VS Code, Cursor, or Antigravity to view live policy status, pinned servers, audit alerts, and one-click actions.

---

## Architecture

```text
[ VS Code / Cursor / Antigravity / Claude Code ]
                      │ stdio (JSON-RPC 2.0)
                      ▼
                 [ mcp-guard ]
   ├── Schema Pin Verifier (mcp-guard.lock.json)
   ├── Tool-Poisoning Scanner
   ├── Isolated Per-Server RBAC (agent-policy.yaml)
   ├── Env Scrubber + Secret-Redacting Audit Log
                      │ scrubbed env + verified calls
                      ▼
             [ Upstream MCP Server ]
```

---

## Contributing & License

Contributions (especially new stack presets in `presets/` and poisoning heuristics in `src/pin.ts`) are very welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

Licensed under [MIT](LICENSE) © 2026 [Abhi Chokshi](https://github.com/AbhiChokshi).
