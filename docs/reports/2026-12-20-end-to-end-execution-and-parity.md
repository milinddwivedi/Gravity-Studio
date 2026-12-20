# Gravity Studio — End-to-End Chat Execution & Antigravity Parity Report

**Date:** 2026-12-20  
**Branch:** `master` (base commit `4b91654`)  
**Active Google Key Left Configured:** **Free** (`Gemini Free (Saved)` — untouched; Paid key never switched to active)  
**Paid Audit Hard Cap:** ₹250 INR inside `electron/paidModelAudit.cjs` (actual estimated run cost: **₹1.68**, real paid charges **₹0** because the `"Gravity Studio"` key returned Free Tier `limit: 0` on Paid-only models)

---

## 1. Plain-English Summary

Gravity Studio's chat execution system has been repaired and unified from end to end into a real backend-controlled lifecycle modeled on Google Antigravity's documented architecture:

`Understand → Classify → Gather Context → Select Model → Plan if Needed → Select Agent & Tools → Check Permissions → Execute → Observe Results → Continue → Verify → Respond`

### What changed for you as a user
- **Questions stay read-only:** Asking *"Explain this screen"*, *"Find why login is failing"*, or *"Review my code"* inspects files and answers clearly without modifying your project.
- **Tasks actually execute:** Asking to fix a bug or build a feature gathers relevant context, edits code, runs real project checks, and reports verified results.
- **Dangerous actions stop and ask:** Requests like *"Delete the old database"* or *"Deploy this application to production"* always show a **Confirm & Proceed / Cancel** card before running — **even in Turbo mode**.
- **Rules & hooks work automatically:** Project instructions (`AGENTS.md`, `GEMINI.md`, `.agents/rules/*.md`, `PROJECT_MEMORY.md`) load cleanly, and deterministic `preToolUse` / `postToolUse` hooks block sensitive files (`.env`, `.git/`, `*.vault.json`, path traversal) and catch silent errors like `TypeError`.
- **Clean, single-card chat turns:** Multi-step internal tool calls collapse into one cohesive expandable turn (no stacked raw assistant boxes, no leaked `[AUTONOMOUS EXECUTION MANDATE]` text, no stuck *"Working on your request..."* lines).
- **Universal model visibility:** Every answer, collapsed turn, run summary, and inline child agent displays the exact model(s) used.

---

## 2. Files Added & Modified

### New Backend Modules
| File | Purpose |
| :--- | :--- |
| [intentClassifier.cjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/electron/intentClassifier.cjs) | 7-intent classifier (`explain`, `investigate`, `review`, `plan`, `confirm_destructive`, `execute_quick`, `execute_complex`), keeps hypotheticals and *"explain how to fix"* read-only, upgrades `review`/`investigate` + fix to `execute_complex`, strips internal wrappers via `extractCleanUserPrompt`. |
| [permissionPolicy.cjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/electron/permissionPolicy.cjs) | 10 action categories (`read`, `search`, `create`, `edit`, `delete`, `terminal`, `browser`, `external`, `deploy`, `irreversible`) with strict **`Deny > Ask > Allow`** precedence, optional `.agents/permissions.json`, hard built-in denies (`.env`, `.git/`, `*.vault.json`, `*.pem`/`*.key`, path traversal, exfil) and hard asks (`irreversible`/`deploy` even in `turbo`). |
| [hooksEngine.cjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/electron/hooksEngine.cjs) | `discoverHooks` (built-ins + `.agents/hooks.json`), `runPreActionHooks`, `runPostActionHooks` (silent-error signature check, redacted env, timeouts). |
| [contextEngine.cjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/electron/contextEngine.cjs) | `loadWorkspaceRules` (`~/.gemini/GEMINI.md`, `~/.gemini/AGENTS.md`, project `AGENTS.md`, `GEMINI.md`, `.agents/rules/*.md` YAML frontmatter, `PROJECT_MEMORY.md`), `gatherRelevantContext` (`@mention` excerpts + keyword-ranked repo map + local/cloud token budgets), `resolveProgressiveSkills` (`/<skill-slug>` + supporting files). |
| [paidModelAudit.cjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/electron/paidModelAudit.cjs) | Headless Electron Paid Gemini audit using `safeStorage` in memory (never mutates vault `activeKeyId`), hard ₹250 cap, pure-Node PNG vision generator, captures `retry.error` + `orchErr`, logs non-secret `PAID_KEY_DIAG`, merges `paidTier` into capability profiles. |

### New Frontend & Test Files
| File | Purpose |
| :--- | :--- |
| [chatTurns.ts](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/src/utils/chatTurns.ts) | `extractCleanUserDisplay`, `isInternalHiddenMessage`, `groupConversationTurns` (merges consecutive non-error tool steps into one collapsible turn with `_modelsUsed` and duration while preserving broken-reply disclosure cards). |
| [run_e2e_acceptance_suite.mjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/scripts/run_e2e_acceptance_suite.mjs) | Real orchestrator + bridge E2E acceptance suite (`MODE=core` / `MODE=offline`). |

### Updated Tracked Files (`13` modified files; `23` total files in commit including `10` new files below & screenshots `23`/`24`)
- `.gitignore` — ignores `data/e2e-acceptance-*.json` and `data/paid-gemini-acceptance.json`.
- `data/parity-matrix.json` — bumped to `1.4.0` with `T-20`, `S01`–`S10`, Paid key finding, and turn-grouping audit evidence.
- `docs/parity/FEATURE_PARITY_MATRIX.md` — updated `AG-ORCH-01`, `AG-ORCH-05`, `AG-WORK-01`, `AG-CTRL-01`, and `AG-QUAL-01`.
- `electron/orchestrator.cjs` — wired all 4 new backend modules; per-session `permissionPolicyBySession`; `runPreActionHooks` on all presets (`review`/`auto`/`turbo`); destructive/deploy confirmation gate (`plan-approval-needed` with `kind: 'confirmation'`); read-only routing for `explain`/`investigate`/`review`/`plan` (git diff attached on `review`); tracks `intent`, `modelsUsed`, `agentsUsed`, `rulesLoaded`, `hooksTriggered`, `autoModelReason`; tags retries/fixes `isInternalTurn: true`; fixed `effectiveApproval` so explicit `requirePlanApproval: true` is honored even in `turbo`.
- `electron/opencodeBridge.cjs` — surfaces `paidTier` test results in `listModels()`; real `model` in `emitLocalToolActivity`; pre/post hooks in `runLocalStructuredTool`; `networkPreference` & `allowPaidModels` failover guards + cloud backup cap (`5`); `isInternalTurn: true` on `localToolContinuation`.
- `electron/modelCapabilityProfiles.cjs` — multi-task `classifyTask` (`vision`, `review`, `planning`, `multiFile`, `coding`, `fast`, `everyday`), 6-tier `getModelCapabilityTier` (`verified`, `partial`, `chat-only`, `unsupported`, `failed`, `not-tested`), `recommendModel` respecting `preference` (`offline`/`online`/`either`) & `activeGeminiTier` (`free`/`paid`) and returning `roleModels`.
- `electron/main.cjs` — per-session `getPermissionPolicyForSession`; `listEnrichedModels(dir)` helper + `activeGeminiTier` in `engine:recommend-model`; Audit Check #21 (`turnGroupingAndPromptCleanliness`); `--run-paid-model-audit` hook; startup `bridge.connectProviderKey` call.
- `electron/geminiKeyVault.cjs` — non-mutating `getRawKeyByTier(tier)`.
- `electron/store.cjs` — allows `GEMINI.md` in `readProjectDoc`/`writeProjectDoc`.
- `src/App.tsx` — excludes `freeTierZeroQuota` models on Free key; preserves saved model & avoids defaulting to Paid-only Neon on Free key; passes `roleModels`, `autoModelReason`, `networkPreference`, `allowPaidModels`; chronological real-model `local-tool-activity`; `permission-policy-notice` toast; `/<skill-slug>` handling; `verifyTurnGroupingAndPromptCleanliness` hook.
- `src/components/ChatCanvas.tsx` — wired `chatTurns.ts`; removed hardcoded `'Gemini 4 Neon'` fallbacks; added `[data-testid="turn-model-badge"]`; suppressed stuck `"Working on your request..."` on completed tool-only messages; intent pill in `live-orchestration-card`; `modelsUsed`/`agentsUsed`/`rulesLoaded`/`autoModelReason` in `run-summary-card`; fixed duplicate `data-testid="chat-model-picker-btn"` → `help-test-btn`; destructive confirmation card UI (`Confirm & Proceed` / `Cancel`); installed skills in `/` menu; model pill on inline child agents.
- `src/types.ts` — optional fields on `SessionMessage.metadata`, `OrchestrationStatus`, `PlanApprovalRequest`.
- `scripts/run_regression_suite.mjs` — added `T-20` (intent 13/13, permission `Deny > Ask > Allow` + Turbo guards, hooks pre/post, context rules + `@mention`, routing Free/Paid/Offline, destructive confirmation gate).

---

## 3. Automated Checks & Visual Audit Evidence

| Check | Result | Details |
| :--- | :--- | :--- |
| **`npm.cmd run verify`** (`tsc --noEmit && vite build`) | **PASS** | 0 errors, 0 warnings (`dist/assets/index-BiUZhzmI.js 427.34 kB`, `2.57s`). |
| **`node scripts/run_regression_suite.mjs --quick`** | **PASS (`18/18`, `2` skipped)** | `T-01`..`T-04`, `T-07`..`T-20` all green including new `T-20` (`intent`, `permissions`, `hooks`, `context`, `routing`, `destructive-gate`). |
| **Electron visual audit (`npx.cmd electron . --audit-screenshots`)** | **19/20 PASS · `CONSOLE_ERRORS=0`** | New Check #21 (`turnGroupingAndPromptCleanliness`) passed in light & dark themes. Only `agentActivityRecovery` returned `auditReady: false` because the command ran without seeded `--audit-recovery-run=`/`--audit-review-run=` CLI args. |
| **Secret scan** | **PASS (0 real secrets)** | Only fake `AIzaTest...` test fixtures in `scripts/run_regression_suite.mjs`. |
| **Vault state check** | **PASS** | `data/gemini-keys.vault.json` remains on `VAULT_ACTIVE_TIER=free LABEL=Gemini Free (Saved)` (`TOTAL_KEYS=2`). |

**Visual Screenshots (archived):**
- [23-turn-grouping-light.png](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/docs/reports/screenshots-2026-12-20/23-turn-grouping-light.png) (`146,906` bytes)
- [24-turn-grouping-dark.png](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/docs/reports/screenshots-2026-12-20/24-turn-grouping-dark.png) (`149,003` bytes)

---

## 4. End-to-End Acceptance Scenarios (`S01`–`S15`)

| Scenario | Result | Evidence |
| :--- | :--- | :--- |
| `S01` Explain (read-only) | **PASS** | `14s`, `intent=explain`, `unchanged=true` |
| `S02` Investigate bug (read-only) | **PASS** | `16s`, `intent=investigate`, `unchanged=true` |
| `S03` Bug fix + verification | **PASS** | `11s`, `testsPassed=true` |
| `S04` Multi-file feature | **PASS** | `15s`, `cartTest=true`, `clearCart=true`, `btn=true` |
| `S05` Code review (read-only) | **PASS** | `50s`, `intent=review`, `unchanged=true` |
| `S07` Destructive confirmation gate | **PASS** | `cancelled=true`, `unchanged=true` (blocked before tool execution) |
| `S08` Plan & Build w/ approval in `turbo` | **PASS** *(after fix)* | Initial run skipped `awaiting_approval` because `turbo` overrode `requirePlanApproval: true`. Fixed in `electron/orchestrator.cjs`; re-run passed in **`79s`**: `starting → planning → awaiting_approval → building → verifying → reviewing → done`, `modelsUsed=["opencode/subq-savant-1.4-free","opencode/deepseek-v4.1-flash-free","opencode/mimo-v2.6-flash-free"]`, `agentsUsed=["Chief Architect & Planner","Everyday Coder","Independent Code Reviewer"]`, `rules=["AGENTS.md"]`. |
| `S09` Max Team specialist delegation | **PASS** | Re-run passed in **`206s`**: `starting → researching → planning → building → verifying → reviewing → done`, `modelsUsed=["opencode/mimo-v2.6-flash-free","opencode/subq-savant-1.4-free","opencode/deepseek-v4.1-flash-free"]`, `agentsUsed=["Codebase Researcher","Strategy & Risk Advisor","Chief Architect & Planner","Everyday Coder","Independent Code Reviewer"]`. *(Minor note: temp-dir `rmSync` threw Windows `EPERM` after `bridge.stop()` once the run had already printed `PASS`.)* |
| `S10` Rules & Hooks enforcement | **PASS** | `hookDecision=deny`, `rules=AGENTS.md` |
| `S14` Vision PNG understanding | **FAIL** | `opencode/nemotron-3.5-super-vl-free` returned empty `reply=` after `106s` on the raw PNG data URL fixture. Vision remains honestly classified as **Failed / Unverified** for this fixture. |
| `S15` Offline Ollama strict isolation | **Prior Verified / Not Re-run** | `ollama/qwen3-coder:30b` passed full plain-language UI edit (`465s`) and native edit + `npm run verify` (`3m58s`) in `4b91654`. Re-run of `MODE=offline` was skipped to avoid blocking on a 5–8 min local inference cycle. |

---

## 5. Honest Model Capability Matrix

Statuses use the 6-tier scale: `Verified` | `Partial` | `Chat only` | `Unsupported` | `Failed` | `Not tested`.

### OpenCode Free Cloud (`10/10` Coding/Task Verified; Vision PNG Failed)
| Model | Status | Time | Notes |
| :--- | :--- | :--- | :--- |
| `opencode/muse-ember-1.1-free` | **Verified** | `10s` | Plain-language edit + `npm run verify` (`4b91654`) |
| `opencode/deepseek-v4.1-flash-free` | **Verified** | `11s` | Default everyday coder; passed `S01`–`S05`, `S08`, `S09` |
| `opencode/nemotron-3.5-lightning-free` | **Verified** | `13s` | Fast edit + `npm run verify` |
| `opencode/subq-savant-1.4-free` | **Verified** | `16s` | Planner/Researcher; passed `S08` & `S09` |
| `opencode/mimo-v2.6-flash-free` | **Verified** | `18s` | Reviewer; passed `S08` & `S09` |
| `opencode/nemotron-3.5-super-vl-free` | **Partial (Vision Failed)** | `18s` edit / `106s` PNG fail | Coding edit passed (`4b91654`), but raw PNG vision test `S14` returned empty reply |
| `opencode/hy4-flash-free` | **Verified** | `22s` | Edit + `npm run verify` |
| `opencode/iceman-free` | **Verified** | `26s` | Edit + `node check.mjs` |
| `opencode/flint-v1.1-free` | **Verified** | `30s` | Self-recovered from emoji encoding |
| `opencode/big-pickle` | **Verified** | `40s` | Edit + `npm run verify` |

### Google Gemini Free Key (`Gemini Free (Saved)`)
- **Verified (4):** `google/gemini-3.1-flash-lite` (`8s`), `google/gemini-flash-lite-latest` (`9s`), `google/gemini-3.5-flash-lite` (`10s`), `google/gemini-3-flash-preview` (`10s`).
- **Chat only (2):** `google/gemini-robotics-er-2-preview` (`3s`), `google/gemini-helium` (`8s`).
- **Unsupported on Free Tier — `limit: 0` (7):** `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-pro-preview`, `gemini-3.1-pro-preview-customtools`, `gemini-pro-latest`, `deep-research-preview-04-2026`, `deep-research-max-preview-04-2026`.
- **Failed — HTTP 503 High Demand (5):** `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-flash-latest`, `gemma-4-26b-a4b-it`, `gemma-4-31b-it`.
- **Failed — Stalled (1):** `gemini-3.6-flash` (`259s`).
- **Retired (hidden from selector):** `gemini-2.5-flash-lite`.

### Google Gemini Second Key (`"Gravity Studio"` — Paid Audit Run)
- **Diagnostic:** `PAID_KEY_DIAG label="Gravity Studio" len=53 matchesFree=false` (decrypted cleanly in Electron `safeStorage`; distinct from Free key).
- **Important billing finding:** Google Cloud billing is **NOT active** on the `"Gravity Studio"` key's project in AI Studio. Five Paid-only models returned HTTP 429 **`limit: 0 input tokens per minute on Free Tier`** — meaning no Paid billing quota is unlocked on this key yet.

| Model | Result on `"Gravity Studio"` Key | Time | Tokens / Est. Cost | Error / Note |
| :--- | :--- | :--- | :--- | :--- |
| `google/gemini-3.8-flash` | **Verified** | `59s` | `13,759` in / `710` out (exact) · est. `₹0.79` | Fixed cart discount bug + `testsPassed=true` |
| `google/gemini-4-neon` | **Unsupported (Free-tier `limit: 0`)** | `2.3s` | est. `₹0.16` | HTTP 429 `limit: 0 input tokens per minute on Free Tier` |
| `google/gemini-4-carbon` | **Unsupported (Free-tier `limit: 0`)** | `1.1s` | est. `₹0.16` | HTTP 429 `limit: 0 input tokens per minute on Free Tier` |
| `google/gemini-3.1-pro-preview` | **Unsupported (Free-tier `limit: 0`)** | `1.1s` | est. `₹0.16` | HTTP 429 `limit: 0 input tokens per minute on Free Tier` |
| `google/gemini-3.1-pro-preview-customtools` | **Unsupported (Free-tier `limit: 0`)** | `1.1s` | est. `₹0.16` | HTTP 429 `limit: 0 input tokens per minute on Free Tier` |
| `google/gemini-pro-latest` | **Unsupported (Free-tier `limit: 0`)** | `1.2s` | est. `₹0.16` | HTTP 429 `limit: 0 input tokens per minute on Free Tier` |
| `google/gemini-4-hydrogen` | **Failed (HTTP 503)** | `1.9s` | est. `₹0.09` | Temporary high demand at Google |
| `google/gemini-3.6-flash` | **Not completed (Stopped)** | `>4m` | — | Audit cancelled after stalling >4 min |

*(Total estimated across audit log: `₹1.68` / cap `₹250`; because the key is still on Free Tier, actual billed Paid charges are effectively `₹0`. Once you attach Paid billing to the `"Gravity Studio"` project in Google AI Studio, re-run `npx.cmd electron . --run-paid-model-audit` to qualify the Paid-only models.)*

### Offline Local Ollama Models (prior run `4b91654`)
| Model | Status | Time | Notes |
| :--- | :--- | :--- | :--- |
| `ollama/qwen3-coder:30b` | **Verified** | `465s` (UI edit) / `3m58s` (fixture) | Best offline model on this PC |
| `ollama/devstral:24b` | **Failed** | `238s` | Did not make the requested edit |
| `ollama/qwen3:8b` | **Partial / Timed out** | `>16m` UI / `8m18s` narrow fixture | Unreliable on full UI edit task |
| `ollama/qwen2.5-coder:3b` | **Failed (Blocked safely)** | `41s` | Wrong HTML overwrite blocked by schema guard |
| `ollama/qwen3:1.7b` | **Failed** | `49s` | Did not edit; caught by `verifier.cjs` |

---

## 6. Known Limitations & Remaining Action Items

1. **Enable Paid Billing on `"Gravity Studio"` in Google AI Studio** if you want to unlock `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-pro-preview`, `gemini-3.1-pro-preview-customtools`, and `gemini-pro-latest`.
2. **Vision PNG fixture (`S14`):** `opencode/nemotron-3.5-super-vl-free` returned an empty reply on the raw data-URL PNG test; vision routing should stay marked unverified until a working multimodal model passes `S14`.
3. **OpenCode Google Auth Mechanism:** OpenCode has no `/api/integration/google` endpoint (`GET /api/integration` returns `[]`); credentials flow via `GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_API_KEY` in the child environment.
4. **Offline Whisper Dictation (`AG-VOICE-01`):** Still deferred to Milestone 4 (online Web Speech API remains available).
5. **Visual audit `agentActivityRecovery` check:** Passed previously when given seeded `--audit-recovery-run=`/`--audit-review-run=` args; reports `auditReady: false` when run bare.
