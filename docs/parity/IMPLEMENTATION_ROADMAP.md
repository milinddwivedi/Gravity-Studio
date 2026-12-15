# Gravity Studio Implementation Roadmap

## Release Severity Gates
- **P0:** Data loss, security bypass, destructive unapproved action, or app crash on launch.
- **P1:** Core workflow unusable (chat broken, composer unreadable, verification skipped, browser crashes).
- **P2:** Important UX/functional gap (missing shortcut, state lost on restart, contrast flaw).
- **P3:** Minor visual polish item.
- **Release Gate:** `0` known P0/P1 defects, `0` known P2 defects in current milestone scope, `npm run verify` & regression suite green with zero critical console errors.

---

## Milestones
- **Stage 0 (Complete):** Baseline Git checkpoint (`ded8a36`), honest Reference Catalog, Current State audit, Parity Matrix, Risk Register, `AGENTS.md`, `ag-parity-guard` skill.
- **Milestone 1 (Current — Accuracy & Engine Core):**
  - `electron/verifier.cjs`: Real Verification Gate (`typecheck`, `lint`, `test`, `build`), full `git diff`, Repo Map + `PROJECT_MEMORY.md`, safe Git checkpoints.
  - Persistent Side Agents (`data/side-agents.json`), Effort Dial (`Quick | Standard | Deep`), real Permission Presets (`Review | Auto | Turbo` with destructive guardrails), hard-gated `/grill`.
- **Milestone 2 (Current — Antigravity UX & Quality Dashboard):**
  - Dynamic Auto-Expanding Composer (`44px..220px`), `@` file mentions, Message Hover Actions (Copy/Quote/Edit/Retry), Mic Dictation + TTS, Left Drawer Pin/Rename/Confirm Delete.
  - Multi-Tab Browser (`Ctrl+T/W/Tab/L`, mounted state, console error capture, `file://` block).
  - Live in-app **Antigravity Parity Dashboard** + `scripts/run_regression_suite.mjs` + Visual Screenshot E2E audit.
- **Milestone 3 (Next):**
  - Isolated `git worktree` manager for concurrent file-editing subagents.
  - Semantic skill embeddings/classifier + skill effectiveness scoring + multi-file `SKILL.md` asset bundle execution.
  - Live dev-server auto-start → Playwright click/console check → auto-fix loop.
- **Milestone 4 (Future):**
  - Local offline Whisper (`whisper.cpp` / transformers) voice sidecar so dictation works 100% offline.
  - 20-task automated coding benchmark suite tracking pass rate over time.
