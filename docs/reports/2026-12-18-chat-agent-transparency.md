# Chat and Agent Transparency Improvements

Date: 2026-12-18

## Scope

Implemented the observed P0–P2 chat and workflow gaps for `AG-CONV-02`, `AG-ORCH-01`, `AG-ORCH-02`, `AG-ORCH-05`, `AG-CTRL-01`, and `AG-UI-01`.

## What changed

- Run and verification state is saved in `data/orchestration-runs.json` (last 100 runs). A fresh Gravity Studio process marks unfinished runs and running side agents as interrupted. The chat explains that earlier work is preserved and offers a safe continuation prompt.
- Stopped runs and child agents now use a distinct `cancelled` state. Errors remain errors. In-progress steps and tool activities become `interrupted` after restart.
- Reviewer success now requires an explicit `VERDICT: PASS`. Reviewer errors, empty output, or unclear verdicts become `NEEDS_ATTENTION`; the run ends as `done_with_issues` instead of appearing successful. Verification summaries and reviewer explanations are retained for the chat.
- Child-agent tool activity, progress, and model switches are stored and sent to the UI. The chat shows each agent’s current or last activity, result, error, and expandable technical detail. The Agents panel labels finished, stopped, failed, and interrupted agents separately.
- Plan approval remains in the chat rather than switching the right panel away.
- Provider disconnections are returned as readable failures instead of escaping as unhandled request exceptions.
- The composer model button now shrinks to fit when the chat column is narrow; the model name truncates rather than overlapping permission, microphone, and send controls.

## Files changed

- `.gitignore`
- `electron/main.cjs`, `electron/opencodeBridge.cjs`, `electron/orchestrator.cjs`, `electron/preload.cjs`, `electron/store.cjs`
- `src/App.tsx`, `src/types.ts`, `src/components/ChatCanvas.tsx`, `src/components/SideAgentsPanel.tsx`
- `scripts/run_regression_suite.mjs`
- `data/parity-matrix.json`, `docs/parity/FEATURE_PARITY_MATRIX.md`
- `docs/reports/2026-12-18-chat-agent-transparency.md`

## Verification evidence

- `npm.cmd run verify`: passed TypeScript checks and the Vite production build. Vite reports the existing main JavaScript bundle is above its 500 kB advisory threshold.
- `node scripts/run_regression_suite.mjs --quick`: passed 13, failed 0, skipped 2.
- Final `node scripts/run_regression_suite.mjs`: passed 15, failed 0, skipped 0.
- `T-09` / `T-12`: run and child cancellation are recorded as stopped, not failed.
- `T-15`: explicit reviewer verdict handling; child activity and progress events; surfaced `ECONNREFUSED`; timeout explanation; fresh store/orchestrator recovery of unfinished run and child agent.
- `T-06`: a fresh Electron process loaded saved unfinished run and child-agent fixtures and recovered both as `interrupted`. The chat rendered the reviewer warning and the child’s last file activity in both light and dark themes. Composer control bounds did not overlap; Electron audit recorded `consoleErrors=0`.
- A live Plan → Build → Verify → Review run completed in an earlier full run: verification passed, reviewer returned `NEEDS_ATTENTION`, and the run correctly ended as `done_with_issues`. In the final full run, Gemini fallback stopped making progress during `/grill` after three minutes; Gravity Studio showed the timeout and the integration check passed the error-reporting behavior. That final run skipped the subsequent live Plan/Review steps.

## Remaining limitations and risks

- Ollama was not available at its local endpoint during the forensic audit, so a successful live Ollama chat was not verified. Provider-disconnect handling was tested with a deterministic `ECONNREFUSED` simulation. The live full-workflow run used the configured OpenCode/Gemini fallback.
- Some reviewers may not follow the requested verdict format. They will be shown as needing attention until a clear PASS or repair verdict is returned; this favors truthful status over a false success.
- Tool-level activity depends on OpenCode returning structured tool parts. If a provider exposes no tool events, Gravity Studio can show general waiting/progress status but cannot name the hidden action.
- Restart recovery was tested by launching a fresh Electron process with persisted in-progress records. It does not automatically resume interrupted work; the user can review the saved changes and choose “Continue from saved work.”
- The full regression suite exercises real providers, so its live-model section can take several minutes or reach the configured no-progress timeout when the provider is slow or unavailable.

## Follow-up Fixes & Live Ollama Verification (2026-12-19)

- **Side-agent follow-up cancellation & activity (`electron/orchestrator.cjs`):** `messageSideAgent` now wires `onActivity`, `onModelChange`, and `onProgress` callbacks and records stopped follow-ups and running activities as `cancelled` (not `error`).
- **Mid-verification / mid-review cancellation & persona preservation (`electron/orchestrator.cjs`):** Added `runState.cancelled` checks immediately after `verifier.runVerificationGate(...)` and after the reviewer `runChildAgent(...)` call so stopping during verification or review exits cleanly as `cancelled` without overwriting state or launching repair passes. Repair-pass metadata now uses `resolvedAgent` so auto-routed persona metadata is preserved.
- **Timeout/stall session cleanup (`electron/opencodeBridge.cjs`):** `waitForTurnCompletion` now calls `interruptSession(sessionID)` before throwing stall/timeout errors, preventing dangling turns inside OpenCode.
- **Registry stderr cleanup (`electron/integrations.cjs`):** `readWindowsUserEnv` now silences `reg query` stderr (`stdio: ['ignore', 'pipe', 'ignore']`), eliminating missing-key error output during `T-07`.
- **Vite vendor chunk splitting (`vite.config.ts`):** Added `manualChunks` (`vendor-react`, `vendor-markdown`, `vendor-icons`). Main bundle dropped from `837.41 kB` to `399.86 kB` (`dist/assets/index-Ig1x1wRZ.js`), clearing the 500 kB advisory warning.
- **Extended regression coverage (`scripts/run_regression_suite.mjs`):** `T-15` now also asserts `interruptSession` is invoked on timeout and that cancelling a `messageSideAgent` follow-up marks both the agent and running activity as `cancelled`.
- **Verification results:**
  - `npm.cmd run verify`: passed with zero TypeScript errors and zero Vite warnings (`index-Ig1x1wRZ.js 399.86 kB`, `vendor-react 223.23 kB`, `vendor-markdown 167.96 kB`, `vendor-icons 43.95 kB`).
  - `node scripts/run_regression_suite.mjs --quick`: `passed=13, failed=0, skipped=2` (with zero `reg query` stderr errors).
  - Live local Ollama smoke test (`ollama/qwen2.5-coder:3b` via `OpencodeBridge`): `ok: true`, returned `"OLLAMA_LIVE_OK"` in `39.8s`.
  - Direct Electron UI E2E audit (`--audit-screenshots`) on the vendor-split build: `consoleErrors=0`, `dynamicComposer` (including narrow `composerControls` bounds), `hoverAndFriendlyError`, `runControlsAndTelemetry`, and `rightPanelEndToEnd` all passed (`agentActivityRecovery` requires `T-06`'s seeded fixture file and is not run by raw `--audit-screenshots`).
