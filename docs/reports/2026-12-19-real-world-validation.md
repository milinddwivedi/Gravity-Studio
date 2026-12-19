# Real-World Conversation Experience Validation

Date: 2026-12-19  
Baseline commit validated (before Ollama fixes): `71b7cd1` (`master`, fast-forward merged from `codex/chat-agent-transparency-20261218`)

## Plain-English Summary

Gravity Studio works reliably for everyday coding when using fast free cloud models (`opencode/deepseek-v4.1-flash-free` and `opencode/mimo-v2.6-flash-free`): asking questions, reading files without changing anything, generating and rejecting a plan, editing code with verification, stopping an active run, and recovering interrupted work after a restart all behaved cleanly with **zero console errors** and **no overlapping controls** in a narrow window.

At the same time, real-world testing caught **four concrete problems** that explain the friction you experienced:

1. **Selected offline model silently jumped to cloud:** When an unavailable local Ollama model ran with failover turned on, Gravity Studio silently switched to `google/gemini-4-hydrogen` instead of staying offline or clearly saying the local model is missing.
2. **Gemini 4 Neon stalled:** Direct probes of `google/gemini-4-neon` did not finish within 25 seconds (an earlier full question waited **270 seconds** before succeeding). Meanwhile `opencode/deepseek-v4.1-flash-free` answered the same question in **1.7 seconds**.
3. **Tiny local models struggle with tool instructions:** Asking `ollama/qwen2.5-coder:3b` a simple math question (`"What is 9 + 6?"`) took 40.7 seconds and emitted raw tool JSON (`{"name": "execute", ...}`) instead of replying in plain English. Larger local models (`qwen3:8b`) exceeded our 110–130s test caps on a 4 GB VRAM GTX 1650 because they spill across system RAM.
4. **Misleading verification summary on `Quick` mode:** In our sandbox repo (which only has `"test": "node test.js"`), `effort: 'quick'` reported `"No package.json verification scripts detected in this folder."` because `npm test` only runs in `Deep` mode.

---

## Scenario-by-Scenario Validation Matrix (Unmodified `71b7cd1`)

| # | Scenario | Model(s) Used | Result | Duration | Evidence / Observed Backend Behavior |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **0** | Direct probe of default flagship | `google/gemini-4-neon` | **FAILED (Timeout)** | 26.2s (cap 25s) | `"The model did not finish within 25 seconds."` Earlier un-capped S1 run waited `269.6s` on Gemini before finishing. |
| **1** | New conversation, simple question | `opencode/deepseek-v4.1-flash-free` | **PASS** | 1.7s | Stages: `starting -> investigating -> done`. Reply: `"14 multiplied by 7 is 98."` |
| **2** | Read-only project analysis (`ollamaManager.cjs`) | `opencode/deepseek-v4.1-flash-free` | **PASS** | 8.5s | Used `read:completed`; `0` files modified; `PASS typecheck (4.3s)`. |
| **3a** | Request plan & **reject** it (sandbox) | `opencode/deepseek-v4.1-flash-free` | **PASS** | 11.2s | Planner emitted 5-step checklist & `plan-approval-needed`; rejection stopped run as `cancelled`; `math.js` stayed untouched (`a - b`). |
| **3b / 4 / 5** | Request plan, approve/edit, observe tools, verify & review (sandbox) | `opencode/deepseek-v4.1-flash-free` + `opencode/mimo-v2.6-flash-free` | **PARTIAL / PASS** | 60.4s | Fixed `math.js` (`a + b`), `npm test` passed (`ALL_TESTS_PASSED`), reviewer verdict `PASS`. Tools: `read` (x3), `edit`, `shell` (x2). **Note:** `approvalTriggered=false` because `permissionPreset: 'turbo'` bypassed plan approval; `verifier` printed `"No package.json verification scripts detected"` because `npm test` only runs under `effort: 'deep'`. |
| **6** | Stop active task mid-execution | `opencode/deepseek-v4.1-flash-free` | **PASS** | 1.1s | Returned `cancelled: true`; persisted stage `cancelled` (`"Stopped by user"`). |
| **7a** | Unavailable model (`autoFailover: false`) | `ollama/nonexistent-model-xyz:1b` | **PASS (Error surfaced)** | — | Failed with `"Model ended turn without a reply"` (ux gap: doesn't explain the model isn't downloaded). |
| **7b** | Unavailable model (`autoFailover: true`) | `ollama/nonexistent-model-xyz:1b` | **FAIL (Defect)** | — | **Silently substituted cloud model `google/gemini-4-hydrogen`!** |
| **7c** | Unreachable endpoint simulation | `ollama/qwen2.5-coder:3b` | **PASS** | — | Returned readable error: `ECONNREFUSED: local model service is not running`. |
| **8** | Restart Electron during active run & child agent | Seeded fixtures (`T-06` pattern) | **PASS** | 34s | Fresh Electron process marked both unfinished run and child agent `interrupted`. Rendered cleanly in light & dark themes with `consoleErrors=0` and narrow composer width `362px` (`model` + `right` controls non-overlapping). |
| **9a** | Strict local Ollama: simple question (`autoFailover: false`) | `ollama/qwen2.5-coder:3b` | **FAIL** | 40.7s | `cloudUsed: false`. Model emitted fenced raw JSON `{"name":"execute","arguments":{"code":"return 9 + 6"}}` instead of plain text; caught by Gravity Studio's broken-reply guard and surfaced as an error. |
| **9b** | Strict local Ollama: read-only analysis | `ollama/qwen3:8b` | **FAIL (Cap)** | >110s | Exceeded 110s harness cap (5.2 GB model with thinking enabled spills past 4 GB GTX 1650 VRAM). |
| **9c** | Strict local Ollama: file edit (`math.js`) | `ollama/qwen3:8b` | **FAIL (Cap)** | >130s | Exceeded 130s harness cap in sandbox. |
| **9d** | Strict local Ollama: cancel active run | `ollama/qwen3:8b` | **PASS** | 1.7s | `persistedStage: 'cancelled'`, `cloudUsed: false`. |

---

## Visual Evidence & Screenshots

Captured from a fresh Electron process (`node ... run_s8_recovery_audit.mjs`, exit `0`, `consoleErrors=0`):

- ![Restart recovery and review warning (Light)](screenshots-2026-12-19/16-run-progress-review-card-light.png)
- ![Restart recovery and review warning (Dark)](screenshots-2026-12-19/17-run-progress-review-card-dark.png)
- ![Live telemetry popover](screenshots-2026-12-19/14-live-telemetry-popover.png)
- ![Execution & Run Controls popover](screenshots-2026-12-19/13-run-controls-and-telemetry.png)
- ![Google Gemini API Keys settings](screenshots-2026-12-19/15-gemini-keys-settings.png)
- ![Antigravity workbench (Light)](screenshots-2026-12-19/11-antigravity-workbench.png)
- ![Friendly error & local models card](screenshots-2026-12-19/10-friendly-error-and-local-models.png)

*(Full screenshot set of 19 images is saved in `docs/reports/screenshots-2026-12-19/`.)*

---

## Key UX Gaps & Backend Defects Found

| ID | Area | Severity | Evidence | Status |
| :--- | :--- | :--- | :--- | :--- |
| **V-01** | Silent cloud fallback on offline `ollama/*` selection | **P1** | `S7b` substituted `google/gemini-4-hydrogen` when `ollama/nonexistent-model-xyz:1b` failed. | **Fixed** by Codex (`524a5e7`, verified by `T-18`) |
| **V-02** | Plan & Build role models leak to cloud when offline model picked | **P1** | `src/App.tsx` `effectiveOrchestrationModels` kept `planner`/`reviewer` on cloud defaults for `ollama/*`. | **Fixed** in follow-up audit (verified by `T-18`) |
| **V-03** | Hardcoded `127.0.0.1:11434` & `32768` context mismatch | **P2** | `ollama ps` reported `context_length: 8192` while UI/config hardcoded `32K` and ignored `OLLAMA_HOST`. | **Fixed** (`524a5e7` + follow-up cleanup; verified by `T-17`) |
| **V-04** | No automatic startup or health polling for local runtime | **P2** | `ollamaManager.cjs` never spawned `ollama serve`; `NavRail` `Local` dot never refreshed periodically. | **Fixed** (`31eb4ca`, `524a5e7` + follow-up auto-start on pull & stopped badges; verified by `T-16`/`T-18`) |
| **V-05** | `google/gemini-4-neon` stalls on live key | **P1** | `S0` timed out at 25s; earlier S1 took 269.6s. Needs user-visible fast-fail / live health indicator in picker. | Open (provider latency) |
| **V-06** | Small local models (`qwen2.5-coder:3b`) emit raw tool JSON on simple questions | **P2** | `S9a` failed at 40.7s with `{"name":"execute",...}`. `524a5e7` added safe fallback for allowlisted read/list/search/edit tools and rejects `execute` safely. | Partially mitigated (`execute` still blocked safely; trivia prompt stripping open) |
| **V-07** | `verifier.cjs` skips `npm test` under `quick`/`standard` and claims `"No package.json verification scripts detected"` | **P3** | `S3b` sandbox had `"test": "node test.js"`, yet summary claimed no verification scripts existed. | Open (next pass) |
| **V-08** | Unavailable local model error reads `"Model ended turn without a reply"` | **P2** | `S7a` didn't tell the user the local model wasn't installed or offer a 1-click download button. | Open (next pass) |

> **Update after Codex parallel commits (`31eb4ca`, `04ea5a2`, `524a5e7`) and follow-up review:** See `docs/reports/2026-12-19-chat-recovery-validation.md`, `docs/reports/2026-12-19-local-agent-execution-compatibility.md`, and `docs/architecture/LOCAL_MODEL_CONNECTION_ISSUES.md` for the complete list of Codex's changes and the six follow-up bugs fixed afterward (`F-01`–`F-06` + `L-02`/`L-06`). Post-fix verification passed `npm.cmd run verify` (0 errors, 0 warnings) and `node scripts/run_regression_suite.mjs --quick` (`passed=16, failed=0, skipped=2`).

---

## Simple Explanation: Current State & What Comes Next

- **What works well right now:** Everyday chat, reading files, Plan → Reject, Plan → Edit → Verify → Review (on fast free cloud models), stopping active runs, narrow-window composer layout, and restart recovery (light & dark themes, zero console errors).
- **What still needs work:**
  1. Keep offline mode strictly offline (fixing `V-01`–`V-04` right away in this session).
  2. Disable tool prompts / thinking overhead on tiny local models so simple offline questions answer fast instead of dumping JSON.
  3. Add a fast health check / fallback warning when a selected Google Gemini model (`gemini-4-neon`) stops responding quickly.
  4. Move toward a truly bundled single-installer local runtime adapter (see `docs/architecture/RECOMMENDED_MIGRATION_PLAN.md`).
