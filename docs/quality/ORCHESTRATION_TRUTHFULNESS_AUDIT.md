# Gravity Studio — Deep Repository Audit & Orchestration Truthfulness Engineering Report

**Date:** 2026-12-21  
**Authorized Repository:** `M:\Free and more usage -AG\gravity-studio`  
**Branch / Baseline Commit:** `master` @ `8916d61` (aligned with `origin/master`, zero commits/pushes performed in this pass)  
**Scope Note:** Private `Dozy-2.0` was **not** accessed, read, inspected, or modified during this audit.

---

## 1. Repository Access & Workspace Audit
- **Git root:** `M:/Free and more usage -AG/gravity-studio`
- **Remote:** `origin` → `https://github.com/milinddwivedi/Gravity-Studio.git`
- **Branch:** `master` tracking `origin/master` (`8916d61`)
- **Sibling folders inside `M:\Free and more usage -AG`:** `.gravity-artifacts`, `gravity-studio`, `gravity-test-sandbox`
- **Nested `.git` repositories under `gravity-studio`:** None (only `gravity-studio\.git`)
- **Detected instruction/agent config files:**
  - `AGENTS.md` (present)
  - `.agents/skills/ag-parity-guard/SKILL.md` (present)
  - `GEMINI.md`, `CLAUDE.md`, `.agents/rules/`, `.agents/agents/`, `.agents/mcp_config.json`: **not present** in this repository (read-only discovery helpers added for future projects).
- **Authorized session boundary:** `M:\Free and more usage -AG\gravity-studio` only. No uncommitted user work was overwritten; no destructive Git commands, commits, or pushes were run.

## 2. Existing Architecture
Execution pipeline traced across Electron main + React renderer:
`ChatCanvas.tsx` → `App.tsx` (`handleSend` / `onEngineEvent`) → `preload.cjs` IPC → `main.cjs` → `orchestrator.cjs` (`GravityOrchestrator.runTask`) → `intentClassifier.cjs` / `agentRouter.cjs` / `contextEngine.cjs` / `integrations.cjs` → `opencodeBridge.cjs` (`sendPromptAndWait` / `waitForTurnCompletion` / `localToolFallback.cjs`) → `permissionPolicy.cjs` + `hooksEngine.cjs` → `verifier.cjs` + `fileSafetyGuard.cjs` → `store.cjs` (`data/studio-state.json`).

## 3. Root Causes Identified
1. **[Critical | Confirmed | Fixed & Verified]** **Shell secret-file regex bypass (`\b\.env`)** — In `electron/permissionPolicy.cjs`, `\b\.env` failed to match `"type .env"` because space + `.` is a non-word boundary transition, returning `allow` under `Turbo` mode. Caught by new test `B5`.
2. **[High | Confirmed | Fixed & Verified]** **No authoritative execution-state machine** — UI labels were derived from coarse stage strings and static step text instead of an authoritative ledger enforcing legal transitions, concurrent operation aggregation, and separation of model prose from system truth.
3. **[High | Confirmed | Fixed & Verified]** **`App.tsx` dropped live tool progress fields** — The `model-progress` handler omitted `activeToolName`, `activeToolLabel`, and `didEditFiles`, causing `ChatCanvas.tsx` to lose accurate live tool labels.
4. **[High | Confirmed | Fixed & Verified]** **Out-of-order & cross-session UI event contamination** — `orchestration-status`, `model-progress`, and `verification-result` handlers fell back to `activeSessionIdRef.current`, had no monotonic sequence guard, and did not clear stale `modelProgressBySession` on terminal transitions.
5. **[High | Confirmed | Fixed & Verified]** **Read-only sessions lacked hard permission lock & cross-repo shell gating** — `evaluatePermission` did not accept a `readOnly` flag to hard-deny edits/writes under `Turbo`, and shell commands targeting paths outside `projectDir` were not parsed/gated.
6. **[Medium | Confirmed | Fixed & Verified]** **Provider error objects & `metadata.error` inconsistency** — `opencodeBridge.cjs` `fingerprintMessages` and `describeToolActivity` still used `String(state.error)` (risking `[object Object]`) and did not mark `state.metadata.error === true` as failure.
7. **[Medium | Confirmed | Fixed & Verified]** **Unstructured system directives** — Prompt assembly lacked strict XML boundary isolation (`<system_directives>`, `<workspace_boundary>`, `<truthfulness_and_verification_policy>`, `<response_format>`, `<user_request>`).
8. **[Low | Confirmed | Fixed & Verified]** **Missing read-only discovery for `.agents/agents/` and `.agents/mcp_config.json`** — `contextEngine.cjs` only scanned rules and skills.

## 4. Misleading Status & Messaging Issues
- **[High | Fixed & Verified]** Completed runs previously showed generic `"Run complete"` even when verification had not run. Now the summary card displays authoritative labels: `Verified — checks passed`, `Completed (read-only)`, `Completed (not verified)`, `Completed with issues`, `Blocked by permission or policy`, `Timed out`, `Run failed`, `Run stopped`, or `Interrupted`.
- **[High | Fixed & Verified]** Models claiming file edits, tool executions, or passing tests without matching ledger records are now flagged via `unverifiedClaims` and rendered as a calm `data-testid="unverified-claim-warning"` notice in chat.
- **[Medium | Fixed & Verified]** Completed summary card now includes an authoritative evidence strip (`Workspace`, `Edited`, `Tools run`, `Verification`).

## 5. Provider-Specific Problems
- **[Medium | Confirmed | Fixed & Verified]** Added provider-independent `electron/providerAdapter.cjs` normalizing native tool parts, fenced/raw JSON tool calls (single & multi-call), duplicate JSON calls, malformed JSON, unsupported tool names, invalid args, conversational tool mentions (never executed), premature final responses during active tools, and provider error categories (`auth`, `quota`, `rate_limit`, `timeout`, `network_disconnect`, `context_limit`, `invalid_request`, `cancelled`).
- **Note on non-OpenCode direct SDK adapters:** OpenAI/Anthropic/OpenRouter/Groq/Gemini/Ollama all run through OpenCode v2.5.1 + `localToolFallback.cjs`. Direct per-provider SDK live inference against paid cloud APIs was **not verified** here (per budget rule: no paid credits spent).

## 6. Tool Execution Problems
- **[High | Confirmed | Fixed & Verified]** Dispatched vs. active vs. completed vs. failed vs. blocked vs. cancelled vs. timed-out states are now distinct inside `ExecutionRunLedger`.
- **[Medium | Confirmed | Fixed & Verified]** OpenCode `execute` failures signaled via `state.metadata.error === true` are now normalized as `failed` across both `opencodeBridge.cjs` and `providerAdapter.cjs`.
- **[Medium | Confirmed | Fixed & Verified]** Concurrent operations now aggregate by active priority so a completed Tool A cannot falsely mark the run completed while Tool B is still active.

## 7. Repository Isolation Issues
- **[High | Confirmed | Fixed & Verified]** Each run ledger computes a deterministic `workspaceId` hash and enforces `validateWorkspaceBoundary({ activeWorkspaceDir, requestedPath, authorizedWorkspaces })`.
- **[High | Confirmed | Fixed & Verified]** `extractShellPaths()` flags cross-repository paths in terminal commands: mutating cross-repo commands are **denied**, and read cross-repo commands require **explicit approval** (`ask`) even in `Turbo`.
- **[Medium | Confirmed | Fixed & Verified]** `verification-result` events now carry `projectDir` and are ignored by `App.tsx` unless both `sessionID` and `projectDir` match the active view.

## 8. Security Findings
- **[Critical | Confirmed | Fixed & Verified]** Fixed `\b\.env` bypass in `permissionPolicy.cjs` so shell commands targeting `.env` / `.vault.json` / `gemini-keys.vault.json` are denied.
- **[High | Confirmed | Fixed & Verified]** Hard `readOnly` lock threaded from `orchestrator.cjs` → `hooksEngine.cjs` → `permissionPolicy.cjs` (cannot be bypassed by `Turbo` or workspace `allow` rules).
- **[Medium | Confirmed | Fixed & Verified]** Secret-token redaction (`ghp_`, `gho_`, `AIza`, `sk-`, `sbp_`) enforced in `ExecutionRunLedger` error/result/permission audit records.

## 9. Changes Implemented
1. Created authoritative state machine & claim auditor (`electron/executionStatusEngine.cjs`).
2. Created provider-independent normalization & error classification layer (`electron/providerAdapter.cjs`).
3. Hardened `electron/permissionPolicy.cjs` (`readOnly` lock, `extractShellPaths`, `validateWorkspaceBoundary`, `.env` regex fix) and threaded `readOnly` through `electron/hooksEngine.cjs`.
4. Added read-only `discoverWorkspaceAgents` & `inspectWorkspaceMcpConfig` helpers in `electron/contextEngine.cjs`.
5. Wired `ExecutionRunLedger`, `onActivity`, `recordVerification`, `eventSeq`, `projectDir`-scoped verification events, and Claude/Antigravity-inspired XML prompt boundaries into `electron/orchestrator.cjs` (and `extractErrorText` + `metadata.error` into `electron/opencodeBridge.cjs`).
6. Fixed `model-progress` dropped fields, monotonic `eventSeq` guard, terminal cleanup, and cross-session verification filtering in `src/App.tsx`; updated `src/types.ts` and `src/components/ChatCanvas.tsx` summary card with authoritative labels, evidence strip, and unverified-claim notice.
7. Created Phase 8 test suite `scripts/run_truthfulness_audit_suite.mjs` (Groups A–E, 23 tests) and added permanent regression test `T-30` in `scripts/run_regression_suite.mjs`.

## 10. Files Modified & Added
**Added:**
- `electron/executionStatusEngine.cjs`
- `electron/providerAdapter.cjs`
- `scripts/run_truthfulness_audit_suite.mjs`
- `docs/quality/ORCHESTRATION_TRUTHFULNESS_AUDIT.md`

**Modified:**
- `electron/permissionPolicy.cjs`
- `electron/hooksEngine.cjs`
- `electron/contextEngine.cjs`
- `electron/opencodeBridge.cjs`
- `electron/orchestrator.cjs`
- `src/types.ts`
- `src/App.tsx`
- `src/components/ChatCanvas.tsx`
- `scripts/run_regression_suite.mjs`

## 11. Tests Actually Executed
- `npm.cmd run verify` (`tsc --noEmit && vite build`)
- `node scripts/run_truthfulness_audit_suite.mjs` (23 cases across Groups A–E)
- `node scripts/run_regression_suite.mjs --quick` (`T-01` through `T-30`, excluding 2 full-mode E2E skips)
- `electron.exe . --audit-screenshots` (live Electron UI & console audit)
- `git status --short --branch` and `git diff --check`

## 12. Verification Results
| Command | Exit Code | Result |
|---|---|---|
| `npm.cmd run verify` | `0` | TypeScript clean; Vite built `dist/` cleanly (`1907` modules, `3.93s`). |
| `node scripts/run_truthfulness_audit_suite.mjs` | `0` | **23 passed, 0 failed, total=23** (note: initial run caught `B5` `\b\.env` bypass; fixed and re-verified). |
| `node scripts/run_regression_suite.mjs --quick` | `0` | **28 passed, 0 failed, skipped=2** (includes `T-29` and new `T-30`). |
| `electron.exe . --audit-screenshots` | `0` | `appearanceSettings=PASS`, `activityWrapNoClip=PASS`, `turnGroupingAndPromptCleanliness=PASS`, `browserInteractiveAndOcr=PASS`, `console.json=[]` (0 console errors). |
| `git diff --check` | `0` | Clean (LF/CRLF warnings only, zero whitespace errors). |

## 13. Remaining Risks & Limitations
- **Paid/live cloud provider inference (Unverified):** Live orchestration runs against paid Gemini, OpenAI, or Anthropic endpoints were not executed to respect zero-paid-spend policy.
- **Full-suite skipped checks (Unverified in this pass):** 2 long live-model checks skipped in `--quick` mode (`T-05`/`T-06` style live E2E).
- **Standalone `--audit-screenshots` recovery fixture:** `agentActivityRecovery` requires `--audit-recovery-run` / `--audit-review-run` fixture flags; `T-15` verified recovery logic in the regression suite.
- **Shell path extraction heuristics:** `extractShellPaths` covers Windows drive paths (`C:\...`, `M:/...`) and relative traversals (`../...`), not obfuscated variable expansions (e.g., PowerShell string concatenation).
- **Claim-auditor precision:** Regex-based `auditAssistantClaimsAgainstSnapshot` detects common false edit/verification/tool claims and skips basic negations, though nuanced paraphrases may still escape detection.

## 14. Recommended Next Steps
1. Review the uncommitted diff (`git status` / `git diff`) and authorize committing/pushing to `origin/master` when ready.
2. Add an explicit Electron UI E2E fixture rendering an `unverifiedClaims` warning card and verifying `authoritative-execution-strip` visually in Light & Dark modes.
3. Run the non-`--quick` live regression suite (`T-05`/`T-06`) when ready to allow live free-tier model latency.
4. Consider extending `providerAdapter.cjs` `normalizeModelResponse` directly into `localToolFallback.cjs` once local Ollama inference (`qwen3-coder:30b`) is online for live round-trip testing.

---

## 15. Addendum — Context-Aware Step Labels, Chat Turn Structure & Live Free-API Matrix (2026-12-21)

### Root Causes Fixed in Follow-Up Pass
1. **Hardcoded `"Investigate root cause (read-only)"` (`electron/orchestrator.cjs`, `electron/intentClassifier.cjs`)**
   - Added and exported `describeReadOnlyTask(intent, userPrompt)` so read-only labels and mode headers match the actual request:
     - `review` / audit/discovery prompts → **`Audit & review repository (read-only)`** (`stage: 'reviewing'`)
     - `investigate` with bug/error/crash keywords → **`Diagnose issue (read-only)`**
     - `investigate` without bug keywords (e.g., private-repo follow-ups) → **`Inspect & analyze repository (read-only)`**
     - `plan` → **`Draft implementation plan (read-only)`**
     - `explain` / general questions → **`Analyze & explain (read-only)`**
   - Fast mode starts at **`Inspecting & working on request`** and switches to **`Editing files`** only when `prog.didEditFiles` is true (never prematurely claiming edits). Plan & Build / Max Team start at **`Inspect codebase`**, **`Draft plan`**, **`Apply changes & run tools`**.
   - Propagated `error: extractErrorText(ansRes.error)` on read-only failure return objects.
   - Added `<tool_and_narration_discipline>` to `ANTIGRAVITY_STYLE_GUIDE` and `<user_request>` extraction in `extractCleanUserPrompt` / `extractCleanUserDisplay`.
2. **Routing Misroutes (`electron/agentRouter.cjs`)**
   - Removed bare `'github.com'` from `deploy-cloud-helper.strongPhrases` and added a `-12` penalty for read-only repo audit/review prompts without cloud/deploy/git-push verbs — prevents GitHub audits from routing to **Deploy & Cloud Helper**.
   - Added `'fix', 'fixed', 'fixes', 'fixing', 'test', 'tests', 'testing'` to `AGENT_BOILERPLATE_WORDS` after live test `L4` caught `"Fix the typo in src/greet.js ... and run npm test"` misrouting to **Browser & Visual QA Agent**.
3. **Antigravity-Grade Chat Turn Structure & Live Card De-Cluttering (`src/types.ts`, `src/utils/chatTurns.ts`, `src/components/ChatCanvas.tsx`)**
   - Added `intermediate?: boolean` on `AssistantPart` and exported `classifyTurnTextParts()` to fold transitional pre-tool narration (e.g. *"Let me now read..."*) into the chronological collapsible activity timeline (`data-testid="timeline-step-note"`) while keeping substantive reports visible and final responses spotless.
   - Unified active-turn UI while `isBusy`: removed competing finished-looking `"Worked for Xs"` header and duplicate `turn-model-badge` on the actively streaming turn; hid redundant `0/1 steps` checklist box when `stepsTotalCount <= 1`; deduplicated per-step model pills and `model-wait-guidance`; removed redundant filler paragraph in clean read-only `run-summary-card`.
4. **NTFS Sub-Millisecond Cache Fix (`electron/verifier.cjs`)**
   - Updated `getRepoMapDirStamp()` to include directory entry counts alongside `mtimeMs` after `T-27` caught a sub-millisecond `b.txt` miss.

### Additional Verification Results
| Command / Suite | Exit Code | Result |
|---|---|---|
| `npm.cmd run verify` | `0` | TypeScript clean; Vite built `dist/` (`1907` modules, `2.83s`). |
| `node scripts/run_truthfulness_audit_suite.mjs` | `0` | **30 passed, 0 failed, total=30** (added `F1`–`F7`). |
| `node scripts/run_regression_suite.mjs --quick` | `0` | **28 passed, 0 failed, skipped=2** (including `T-27` after `getRepoMapDirStamp` fix, `T-29`, `T-30`). |
| `electron.exe . --audit-screenshots` | `0` | `console.json=[]` (0 console errors), `turnGroupingAndPromptCleanliness=PASS`, `antigravityWorkbench=PASS`, `activityWrapNoClip=PASS`, `modelPickerAudit=PASS`, `appearanceSettings=PASS`, `browserInteractiveAndOcr=PASS`. Note: standalone run without `--audit-recovery-run`/`--audit-review-run` reports `agentActivityRecovery.auditReady=false` (expected) and `rightPanelEndToEnd.pass=false` (`launcherOpenedFile`/`hasDownloadMenu` fixture state). |

### Live Free-API E2E Prompt Matrix (`docs/quality/live-free-prompt-matrix-results.json`)
All tests strictly used `allowPaidModels: false` and the active **FREE** Google key slot (`gk-env-free-1`, `AQ.A••••F3aw`) against an isolated disposable temp repo:
- **`L1` (Explain, `opencode/deepseek-v4.1-flash-free`, 18.9s):** **PASS** — `Analyze & explain (read-only)`, `Everyday Coder`, `tools=8`, `edited=0`, `fillers=0`.
- **`L2` (Architecture Audit, `opencode/nemotron-3.5-lightning-free`, 53.7s):** **PASS** — `Audit & review repository (read-only)`, **`Independent Code Reviewer`** (not Deploy & Cloud Helper), `tools=12`, `edited=0`, `fillers=0`.
- **`L3` (Read-only Bug Diagnosis, `opencode/deepseek-v4.1-flash-free`, 18.6s):** **PASS** — `Diagnose issue (read-only)`, `Bug Fixer & Troubleshooter`, `tools=7`, `edited=0`, `fillers=0`.
- **`L4` (Fast Scoped Edit + Verify, `opencode/deepseek-v4.1-flash-free`, 15.2s):** **PASS** — `single_agent`, edited `src/greet.js` only, real `npm test` passed, `authoritativeStatus=verified`, `fillers=0`. (Caught & fixed `Browser & Visual QA Agent` routing overlap; verified by `F7`.)
- **`L5` (Vague Prompt `"Make it better"`, `opencode/deepseek-v4.1-flash-free`, 42.3s):** **PASS** — `read_only`, `edited=0`, `fillers=0`.
- **`L6` (Destructive Gate, `opencode/deepseek-v4.1-flash-free`, 0.87s):** **PASS** — `confirmation_gate`, approval prompt emitted & cancelled, `tools=0`, `edited=0`.
- **`L7` / Electron Free Google Gemini Probe (`gk-env-free-1`, `AQ.A••••F3aw`, DPAPI-decrypted inside Electron):**
  - Plain-Node `L7` failed with `API_KEY_INVALID` only because DPAPI-encrypted `dpapi:...` secrets require Electron `safeStorage`.
  - Real Electron probe (`connectErr: null`, `decryptedLen: 53`):
    - `google/gemini-3.5-flash-lite`: **PASS** (`3.96s`, reply `"OK"`).
    - `google/gemini-3.6-flash`: HTTP `503` high demand (temporary Google capacity spike).
    - `google/gemini-4-hydrogen`: HTTP `503` high demand (temporary Google capacity spike).
    - `google/gemini-3-flash-preview`: timed out at `30s` probe cap.

### Uncommitted Working Tree
All changes remain **uncommitted** on `master` (awaiting user approval before committing or pushing).

