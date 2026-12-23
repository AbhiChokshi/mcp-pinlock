# Install `mcp-guard` — Every IDE & CLI

`mcp-guard` has two layers:
1. **The firewall CLI & proxy** (`mcp-guard`) — blocks bad SQL/paths/SSRF, pins tool schemas, scrubs env secrets, and runs `replay-attack`.
2. **Agent instructions & plugins** — [`skills/mcp-guard/SKILL.md`](skills/mcp-guard/SKILL.md) and compact [`AGENTS.md`](AGENTS.md) so your AI coding assistant knows how to configure, pin, and audit policies automatically.

Pick your tool below. *(Until published to npm, run `npm link` inside a clone or replace `npx @abhichokshi/mcp-guard` with `node /path/to/mcp-guard/dist/cli.js`.)*

---

## Support Matrix

| Tool / IDE | Plugin / Rule Format | MCP Config Path | `mcp-guard patch --client` |
| :--- | :--- | :--- | :---: |
| **Claude Code** | `.claude-plugin/` marketplace | `.mcp.json` / `~/.claude.json` | `claude` |
| **OpenAI Codex** | `.codex-plugin/plugin.json` | `~/.codex/config.toml` | `codex` *(prints TOML)* |
| **Google Antigravity (`agy`)** | `plugin.json` + `skills/` + `rules/` | `~/.gemini/antigravity/mcp_config.json` | `antigravity` |
| **Gemini CLI** | `gemini-extension.json` | `.gemini/settings.json` / `~/.gemini/settings.json` | `gemini` |
| **Cursor** | `.cursor/rules/mcp-guard.mdc` | `.cursor/mcp.json` / `~/.cursor/mcp.json` | `cursor` |
| **VS Code / Copilot** | `.github/copilot-instructions.md` + `.vsix` | `.vscode/mcp.json` / User `mcp.json` | `vscode` |
| **Kiro (IDE & CLI)** | `.kiro/steering/mcp-guard.md` | `.kiro/settings/mcp.json` / `~/.kiro/settings/mcp.json` | `kiro` |
| **Windsurf** | `.windsurfrules` | `~/.codeium/windsurf/mcp_config.json` | `windsurf` |
| **OpenCode** | `opencode.json` + `AGENTS.md` | `opencode.json` / `~/.config/opencode/opencode.json` | `opencode` |
| **Cline / Roo Code** | `.clinerules/mcp-guard.md` | IDE MCP settings | `--file <path>` |

---

## Claude Code

As two separate prompts inside Claude Code:

```text
/plugin marketplace add AbhiChokshi/mcp-guard
```

```text
/plugin install mcp-guard@mcp-guard
```

Wrap your MCP servers:

```bash
npx @abhichokshi/mcp-guard init --preset default
npx @abhichokshi/mcp-guard patch --client claude
```

---

## OpenAI Codex

```bash
codex plugin marketplace add AbhiChokshi/mcp-guard
codex plugin add mcp-guard@mcp-guard
```

Codex uses TOML rather than JSON, so print a ready-to-paste snippet (we never mangle TOML comments automatically):

```bash
npx @abhichokshi/mcp-guard patch --client codex
```

---

## Google Antigravity (`agy` CLI & Desktop App)

```bash
# Validate locally from a clone
agy plugin validate .

# Install the plugin (global)
agy plugin install /path/to/mcp-guard
# Or once pushed to GitHub:
# agy plugin install https://github.com/AbhiChokshi/mcp-guard
```

Wrap Antigravity's MCP config (creates `.bak` first):

```bash
npx @abhichokshi/mcp-guard patch --client antigravity
```

Install the sidebar dashboard extension via **Extensions → `...` → Install from VSIX…** using `extension/mcp-guard-ide-0.3.0.vsix`.

---

## Gemini CLI

Install the extension (uses `gemini-extension.json` + `AGENTS.md`):

```bash
gemini extensions install https://github.com/AbhiChokshi/mcp-guard
```

Wrap your MCP servers:

```bash
npx @abhichokshi/mcp-guard patch --client gemini
```

---

## Cursor

1. Copy `.cursor/rules/mcp-guard.mdc` into your project's `.cursor/rules/` folder.
2. Wrap your MCP config:
   ```bash
   npx @abhichokshi/mcp-guard init --preset default
   npx @abhichokshi/mcp-guard patch --client cursor
   ```
3. Optional: install `extension/mcp-guard-ide-0.3.0.vsix` via **Extensions → `...` → Install from VSIX…** (Open VSX compatible) for the live sidebar dashboard.

---

## VS Code / GitHub Copilot

1. Copy `.github/copilot-instructions.md` into your project's `.github/` folder.
2. Wrap your MCP config:
   ```bash
   npx @abhichokshi/mcp-guard init --preset default
   npx @abhichokshi/mcp-guard patch --client vscode
   ```
3. Install the sidebar dashboard:
   ```bash
   code --install-extension extension/mcp-guard-ide-0.3.0.vsix
   ```

---

## Kiro (IDE & CLI)

1. Copy `.kiro/steering/mcp-guard.md` into your project's `.kiro/steering/` folder.
2. Wrap your MCP config (`.kiro/settings/mcp.json` or `~/.kiro/settings/mcp.json`):
   ```bash
   npx @abhichokshi/mcp-guard init --preset default
   npx @abhichokshi/mcp-guard patch --client kiro
   ```

---

## Windsurf

1. Copy `.windsurfrules` into your project root.
2. Wrap your MCP config (`~/.codeium/windsurf/mcp_config.json`):
   ```bash
   npx @abhichokshi/mcp-guard patch --client windsurf
   ```

---

## OpenCode

1. OpenCode automatically reads `AGENTS.md` in your repo root.
2. Wrap your MCP config (`opencode.json` or `~/.config/opencode/opencode.json` — handles OpenCode's `mcp.servers` array command format):
   ```bash
   npx @abhichokshi/mcp-guard patch --client opencode
   ```

---

## Cline / Roo Code

1. Copy `.clinerules/mcp-guard.md` into your project's `.clinerules/` folder.
2. Patch your MCP JSON file directly:
   ```bash
   npx @abhichokshi/mcp-guard patch --file /path/to/your/mcp_settings.json
   ```

---

## Universal Skills (`npx skills`) & Any Other Agent

```bash
# For agents that support the open Agent Skills CLI:
npx skills add AbhiChokshi/mcp-guard
```

Or simply copy [`AGENTS.md`](AGENTS.md) into your project root, or ask your agent to install [`skills/mcp-guard/SKILL.md`](skills/mcp-guard/SKILL.md) as a skill.

---

## Verify Your Setup (Any IDE)

```bash
# 1. Run the 6-attack self-test
npx @abhichokshi/mcp-guard replay-attack --policy agent-policy.yaml

# 2. Pin clean tool schemas
npx @abhichokshi/mcp-guard pin --server <name> -- <cmd> [args...]

# 3. Tighten policies later from real usage
npx @abhichokshi/mcp-guard suggest --emit-policy > agent-policy.tight.yaml
```

---

## Local Development (Before Publishing to npm)

If you cloned this repo directly:

```bash
git clone https://github.com/AbhiChokshi/mcp-guard.git
cd mcp-guard
npm install
npm test
npm link          # makes `mcp-guard` available globally on your machine
```

Then build the `.vsix` extension anytime:

```bash
cd extension
npm install
npm run package   # outputs extension/mcp-guard-ide-0.3.0.vsix
```
