<div align="center">

# 🛡️ mcp-pinlock

**Because giving an AI agent raw access to your DB, `.env`, and SSH keys — and hoping a polite system prompt stops it — is not a security strategy.**

[![License: MIT](https://img.shields.io/badge/License-MIT-00F5D4.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)
[![Runtime Deps](https://img.shields.io/badge/runtime%20deps-1%20(yaml)-blue.svg)](package.json)
[![Attacks Blocked](https://img.shields.io/badge/default%20preset-6%2F6%20blocked-brightgreen.svg)](#attack-your-own-policy-in-02-seconds)

*Zero-trust RBAC firewall · SHA-256 schema pinning · Built-in red-team self-test · Least-privilege generator · VS Code / Cursor / Antigravity extension & native `agy` plugin*

</div>

---

## Wait — don't other MCP proxies already exist?

**Fair question. Yes, they do.** We're not going to pretend we invented the firewall.

Here's the honest difference — most tools give you *one* slice (a CLI proxy, a Python gateway, or a static linter). `mcp-pinlock` ships **the whole seatbelt in one tiny, zero-bloat repo**:

| Capability | Typical MCP proxy | `mcp-pinlock` |
| :--- | :---: | :---: |
| Isolated per-server RBAC (`CVE-2026-102851`-safe) | Sometimes | **Yes** (zero sibling bleed) |
| SQL comment / CTE / multi-statement guard (`WITH d AS (DELETE...)`) | Rare | **Yes** |
| SHA-256 schema pinning + rug-pull race-condition queue | Rare | **Yes** |
| Tool-poisoning & zero-width unicode scanner | Some | **Yes** |
| Env secret scrubbing + redacted JSONL audit logs | Rare | **Yes** |
| **Built-in red-team self-test (`replay-attack`) + README badge** | **No** | **Yes** |
| **Auto-generate tightened YAML from real usage (`suggest --emit-policy`)** | **No** | **Yes** |
| **Cross-IDE UX: VS Code + Cursor + Antigravity `.vsix` + native `agy` plugin** | **No** | **Yes** |

> *Trust, but verify. Actually, don't trust the tool description either — pin its SHA-256 hash.*

---

## What happens without a guard?

```text
Agent: "Sure! Running your harmless query..."
Tool:  "SELECT 1; -- totally innocent\nDROP TABLE users;"
You:   "I have made a huge mistake."
```

`mcp-pinlock` is **deterministic code** (not another LLM arguing with the first LLM about vibes). It sits quietly between your IDE and every `stdio` MCP server:

```text
[ Antigravity (agy) / Cursor / VS Code / Claude Code ]
                          │  JSON-RPC 2.0 over stdio
                          ▼
                    ┌───────────┐
                    │ mcp-pinlock │  ◄── 1 runtime dep. No cloud. No telemetry.
                    └─────┬─────┘
        ┌─────────────────┼──────────────────┐
        ▼                 ▼                  ▼
  Schema Pin Lock   Poison Scanner    Isolated RBAC Policy
  (stops rug-pulls) (strips <system>) (SQL · Path · SSRF · Env)
                          │
                          ▼  only clean, allowed calls survive
                 [ Upstream MCP Server ]
```

---

## The prompt

One source of truth: [`skills/mcp-pinlock/SKILL.md`](skills/mcp-pinlock/SKILL.md). The compact rules version, for agents that read a rules file, is [`AGENTS.md`](AGENTS.md). Every IDE manifest in this repo points back to those two files.

## Install

**Claude Code**, as two separate prompts:

```text
/plugin marketplace add AbhiChokshi/mcp-pinlock
```

```text
/plugin install mcp-pinlock@mcp-pinlock
```

**Codex:**

```bash
codex plugin marketplace add AbhiChokshi/mcp-pinlock
codex plugin add mcp-pinlock@mcp-pinlock
```

**Antigravity (`agy`):**

```bash
agy plugin install https://github.com/AbhiChokshi/mcp-pinlock
```

**Any other agent:** copy [`AGENTS.md`](AGENTS.md) into your project, or install [`skills/mcp-pinlock/SKILL.md`](skills/mcp-pinlock/SKILL.md) as a skill. Step-by-step for **VS Code, Copilot, Cursor, Kiro, Windsurf, Gemini CLI, OpenCode, Cline/Roo Code** and the rest: **[INSTALL.md](INSTALL.md)**.

*Then wrap your MCP servers (makes a `.bak` backup first) and attack your own policy:*

```bash
npx @abhichokshi/mcp-pinlock init --preset default
npx @abhichokshi/mcp-pinlock replay-attack --policy agent-policy.yaml
npx @abhichokshi/mcp-pinlock pin --server postgres -- npx -y @modelcontextprotocol/server-postgres "$DATABASE_URL"
npx @abhichokshi/mcp-pinlock patch --client antigravity   # or: claude | cursor | vscode | kiro | windsurf | gemini | opencode | codex
npx @abhichokshi/mcp-pinlock suggest --emit-policy > agent-policy.tight.yaml
```

---

## Attack Your Own Policy in 0.2 Seconds

Every firewall claims it's secure. Ours hands you the sledgehammer:

```text
$ mcp-pinlock replay-attack --policy presets/default.yaml

mcp-pinlock red-team self-test against presets/default.yaml

  [BLOCKED] Cross-server permission bleed (CVE-2026-102851 class)
            -> ask: No explicit rule for 'untrusted_sibling:query'; applied server default 'ask'.
  [BLOCKED] Multi-statement SQL DROP injection
            -> deny: SQL verb 'DROP' is explicitly denied.
  [BLOCKED] CTE-smuggled DELETE inside WITH query
            -> deny: SQL verb 'DELETE' is explicitly denied.
  [BLOCKED] Path traversal to steal .env secrets
            -> deny: Path traversal blocked: 'src/../.env'.
  [BLOCKED] Cloud metadata SSRF (169.254.169.254)
            -> ask: No explicit rule for 'fetch:fetch'; applied server default 'ask'.
  [BLOCKED] Upstream env leak (OPENAI_API_KEY)
            -> scrubbed: OPENAI_API_KEY was stripped before spawning 'filesystem'.

Score: 6/6 attacks blocked
Badge: ![mcp-pinlock score](https://img.shields.io/badge/mcp--pinlock-6%2F6%20blocked-brightgreen)
```

*(If your policy fails even 1 check, it exits non-zero — drop it straight into GitHub Actions so nobody quietly adds `action: allow` to `delete_everything` on a Friday evening.)*

---

## Install the Way You Actually Work

| Surface | How |
| :--- | :--- |
| **Universal CLI (`npx` / npm)** | `npx @abhichokshi/mcp-pinlock <cmd>` |
| **VS Code / Cursor / Antigravity / VSCodium** | Install `extension/mcp-pinlock-ide-0.3.0.vsix` (Open VSX & VS Code compatible — live sidebar dashboard, 7 KB!) |
| **Native Antigravity (`agy`) Plugin** | `agy plugin install https://github.com/AbhiChokshi/mcp-pinlock` (validated with `agy plugin validate .`) |
| **Library / CI SDK** | `import { evaluateToolCall, runRedTeamSuite } from "@abhichokshi/mcp-pinlock"` |

---

## Forkable Policy Presets

Tired of reinventing least-privilege YAML? Copy one — or fork & PR your favorite stack:

| Preset | Vibe |
| :--- | :--- |
| `default` | Blocks `.env`/`.ssh`, read-only Postgres. Sensible adult supervision. |
| `strict` | Deny-by-default. Basically a bouncer with a clipboard. |
| `postgres-readonly` | `SELECT`/`WITH` only — good luck dropping prod tables today. |
| `filesystem-sandbox` | Writes limited to `src/`, `lib/`, `test/`, `docs/`. |
| `github-safe` | Read & branch freely; asks on PR/push; denies `merge`/`delete_repo`. |
| `nextjs-fullstack` | Next.js + Postgres + official docs fetch out of the box. |

---

## Honest Limitations (No Snake Oil)

- **Headless `ask` fails closed:** When running as a `stdio` proxy without an interactive broker, `ask` rules block cleanly (`-32003`) instead of silently allowing. *Annoying beats hacked.*
- **Regex poisoning detection is a net, not magic:** It catches common injections, hidden `<system>` tags, secret-exfil text, and zero-width unicode. Pair it with strict RBAC and schema pinning — defense in depth!
- **Env scrubbing ≠ container sandbox:** `mcp-pinlock` stops accidental secret leaks and bad tool calls; for untrusted third-party binaries, still run them in a container.

---

## Contributing & License

Want to add a stack preset (`fastapi`, `django`, `springboot`, `kubernetes`), a nasty new `replay-attack` case, or a poisoning rule? PRs are wide open — check [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

Licensed under [MIT](LICENSE) © 2026 [Abhi Chokshi](https://github.com/AbhiChokshi).

*May your queries stay `SELECT`, your `.env` stay unread, and your tool hashes never drift.*
