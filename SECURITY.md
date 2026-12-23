# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/AbhiChokshi/mcp-pinlock/security/advisories/new).

Include:
- Affected version (`mcp-pinlock` CLI or IDE extension)
- Minimal reproduction policy + JSON-RPC payload
- Impact summary

## Design Guarantees
- **Server isolation:** Rules under `servers.<name>` never bleed into sibling servers.
- **Fail closed:** Headless `ask` rules and pin violations block tool execution.
- **Secret scrubbing:** Audit logs redact common secret keys and token patterns before hitting disk; upstream processes receive only allowlisted env vars.
