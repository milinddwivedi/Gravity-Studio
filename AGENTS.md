# Gravity Studio Engineering Rules (`AGENTS.md`)

1. **Parity Scope Gate First:** Before writing code, check `docs/parity/FEATURE_PARITY_MATRIX.md` and `data/parity-matrix.json` and state which Feature ID (`AG-*`) the work addresses. Off-scope ideas go into the Backlog/Notepad unless explicitly requested.
2. **Inspect Before Modifying:** Read existing files and verify symbols/APIs before editing. Preserve all working features.
3. **No Dead UI or Fake Activity:** Every button, toggle, preset (`Review` / `Auto` / `Turbo`), effort dial (`Quick` / `Standard` / `Deep`), and workflow command must execute real backend or state behavior.
4. **Ground-Truth Verification Gate (Definition of Done):** No change is complete until:
   - `npm run verify` (`tsc --noEmit` + `vite build`) exits `0`.
   - `node scripts/run_regression_suite.mjs` passes relevant integration and UI E2E checks.
   - Light & Dark UI screenshot audit confirms zero console errors and zero clipping/contrast regressions.
   - `docs/parity/FEATURE_PARITY_MATRIX.md` and `data/parity-matrix.json` are updated with observed evidence only.
5. **Safety & Checkpoints:** Create a Git checkpoint before major changes, never delete read-only Antigravity/plugin skills (`~/.gemini/config/`), and never bypass destructive-action confirmations.
