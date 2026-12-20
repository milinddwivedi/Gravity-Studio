# Gravity Studio

**Free, multi-model, customizable AI Coding Studio** — Material Design 3 inspired, parity-checked against Antigravity 44.9.1.

## Quick Facts

- **Stack:** React 19, Vite 6, Electron 35, TypeScript 5.8, Material Design 3
- **License:** MIT
- **Features:** Multi-model support (OpenCode, Ollama, Google Gemini), plugin system, integrated terminal, command palette, skills discovery, git diff awareness, permission presets (Review/Auto/Turbo), parity dashboard
- **Parity Status:** 16 Working · 1 Partial · 1 Missing (Milestone 4) · 0 Broken vs Antigravity 44.9.1

## Scripts

| Script | Description |
|---|---|
| `dev` | Start Vite dev server |
| `build` | Vite production build |
| `typecheck` | `tsc --noEmit` |
| `verify` | `npm run typecheck && npm run build` |
| `test:suite` | Run regression test suite (`node scripts/run_regression_suite.mjs`) |
| `start` | Start Electron app |
| `verify:bridge` | Verify OpenCode bridge |

## Folder Map

```
src/          # React components & utilities
electron/     # Electron main process, preload, and backend scripts
scripts/      # Validation & test scripts
docs/         # Architecture, parity matrix, and reports
data/         # Runtime state and model matrices
build/        # Build icons and assets
```

## Runtime State & Keys

- Runtime state (`studio-state.json`, `side-agents.json`, `orchestration-runs.json`, `telemetry.json`) lives in `M:\Free and more usage -AG\.spiral-backups\` or is managed by the app at startup.
- API keys (Gemini vault) are stored in `data/gemini-keys.vault.json` — **this file is git-ignored** and must never be committed.
- Model capability profiles and acceptance test data are also ignored at runtime.

## Publishing

This project is published to GitHub at <https://github.com/milinddwivedi/Gravity-Studio>. The `"private": true` flag in `package.json` blocks `npm publish` only — it does not affect GitHub.
