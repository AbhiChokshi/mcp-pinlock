# Contributing to mcp-pinlock

Thanks for helping make agentic coding safer!

## Local Setup

```bash
git clone https://github.com/AbhiChokshi/mcp-pinlock.git
cd mcp-pinlock
npm install
npm test
```

## Great Ways to Contribute
- **Add stack policy presets** in `presets/` (e.g., Django, FastAPI, Rails, Kubernetes, Supabase)
- **Add poisoning heuristics** in `src/pin.ts` with regression tests
- **Improve SQL / path / domain parsers** in `src/policy.ts`
- **Enhance the IDE companion** in `extension/` (VS Code, Cursor, Antigravity)
