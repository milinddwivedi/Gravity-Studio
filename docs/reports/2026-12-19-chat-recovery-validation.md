# Gravity Studio chat recovery and provider health

**Date:** 2026-12-19
**Branch:** `codex/agent-experience-followup-20261219`
**Parity scope:** `AG-CONV-02`, `AG-CTRL-01`, `AG-ORCH-05`, `AG-UI-01`

## What changed

- Gravity Studio now refreshes model-service status every 15 seconds and when the app returns to the foreground. The local status indicator uses the live Ollama response and explains when Ollama is unavailable or has no models installed.
- The status check asks the local model service, OpenCode, and MCP for their status concurrently. A non-success response from Ollama is now reported as unavailable instead of looking like an empty model list.
- A model reply that contains an unexecuted tool request or a clear rate-limit refusal is treated as a failed action. The chat explains that the work was not confirmed, identifies the affected model, and offers a next step. Rate-limited models receive the existing provider cooldown behavior.
- Raw tool output is hidden by default under “Show technical details.” This keeps implementation details available without making a failed model reply look like a completed change.
- Electron UI validation now checks the failure cards in light and dark themes, verifies that raw output is hidden and expandable, and checks that local-service UI state agrees with the backend response.
- The regression runner now resolves Electron from the shared Node package installation, so it can run from a Git worktree without a second Electron installation.

## Files changed

- `src/App.tsx`
- `src/components/NavRail.tsx`
- `src/components/ChatCanvas.tsx`
- `electron/opencodeBridge.cjs`
- `electron/main.cjs`
- `scripts/run_regression_suite.mjs`
- `docs/parity/FEATURE_PARITY_MATRIX.md`
- `data/parity-matrix.json`

## Verification evidence

- `npm.cmd run verify` — passed TypeScript checking and the production Vite build.
- `node scripts/run_regression_suite.mjs --quick` — passed 14, failed 0, skipped 2, when run with the temporary-worktree permission required by T-08/T-12.
- `node scripts/run_regression_suite.mjs` — passed 16, failed 0, skipped 0.
- T-09 verified that raw tool-call JSON and the observed Gemini-style rate-limit apology are classified as failures; ordinary explanations of rate limits remain normal text.
- T-15 verified that review failures, child-agent activity, model disconnection, timeout guidance, cancellation, and restart recovery are surfaced accurately.
- T-16 verified that an Ollama model catalog is reported as available and a simulated `ECONNREFUSED` is reported as unavailable.
- T-06 launched a fresh Electron app, reported zero console errors, and confirmed the provider health label matched the live status response. Both failed-action cards were readable in light and dark themes. Raw JSON was hidden initially and expanded on request. Screenshots `18-model-recovery-light.png` and `19-model-recovery-dark.png` were captured in the temporary test worktree and visually reviewed before that worktree was removed; they were not retained in the repository.
- The live T-05 Plan/Build/Verify/Review scenario completed after about 95 seconds. Build and verification completed; independent review returned `NEEDS_ATTENTION`, which Gravity Studio displayed as a review issue rather than a success.

## Remaining limitations and known risks

- Ollama was reachable during the T-06 live status check, which reported five models. A later direct check of `ollama list` and `127.0.0.1:11434` failed to connect. The service is intermittent in this environment, so a successful real local-model chat turn could not be confirmed in this pass. The app should show the disconnected state after its next health refresh; T-16 covers the backend disconnected response, while the UI test covered the live status returned during T-06.
- I could not keep an interactive Gravity Studio window open from this automation shell: `npm.cmd start` exited with code 1 without a visible window, and direct Electron launch exited immediately. The fresh Electron UI audit did open, run, and close successfully. Interactive desktop launch therefore remains unverified in this session.
- This change detects clear provider-limit language and unexecuted tool-call JSON. Provider-specific refusal formats that do not resemble these patterns may need additional adapter-specific handling.
- Gravity Studio now makes these failures legible and recoverable; it does not add a structured tool-execution fallback for small local models that emit raw JSON. The app explicitly says when it cannot confirm that work ran.
- The live reviewer result was `NEEDS_ATTENTION`, not a clean review pass. The suite passed because the product correctly preserved and surfaced that verdict.
- The quick suite initially could not create temporary Git worktrees under the normal sandbox. It passed with the repository-authorized elevated test run; no test worktree remains.

## Result

The targeted chat reliability and health fixes are implemented and validated. The production build, full regression suite, and light/dark Electron UI audit passed. A real Ollama chat response remains unverified until the local service stays available long enough to complete a prompt.
