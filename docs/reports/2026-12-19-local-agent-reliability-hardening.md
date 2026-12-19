# Gravity Studio: Local Agent Reliability & Capability Hardening

Date: 2026-12-19  
Branch: `codex/local-model-capability-20261219`  
Baseline commits: `524a5e7` (Codex safe local-tool fallback), `9a28070` (offline privacy & local-tool edge-case fixes)  
Parity scope: `AG-UI-01`, `AG-CTRL-01`, `AG-ORCH-01`, `AG-ORCH-05`, `AG-QUAL-01`

## Plain-English Summary

This phase completed the reliability, transparency, Auto-selection, and Model Selector overhaul started in Codex before its credit limit ran out, and then tested **every single installed local Ollama model** (`qwen3:1.7b`, `qwen2.5-coder:3b`, `qwen3:8b`, `devstral:24b`, `qwen3-coder:30b`) with real local inference, cloud credentials removed, and zero model downloads.

### What changed for you as a user

1. **Simpler Model Selector (`Online` / `Offline` + `Free` / `Paid` / `Any Cost`):** Removed promotional labels (`"No Login Needed"`, `"100% Unlimited Offline"`) and cluttered cards. Models are grouped by real provider (`Google Gemini`, `Ollama`, etc.), with a clear **Auto** card and `Online or offline` / `Offline only` / `Online only` preference. Advanced details (license, last tested time, Ollama metadata, context tokens, provider link) live under expandable **Model details**.
2. **Honest capability & license labels:** Ollama metadata (`tools`) is no longer treated as proof a model works. Google Gemini models reflect the active key tier selected in your settings (`Free API tier selected` vs `Paid API key selected`), and `qwen2.5-coder:3b` is accurately labeled under the **Qwen Research License** rather than `"free"`.
3. **Auto uses proven tests and stays offline when asked:** `gravity/auto` (`electron/modelCapabilityProfiles.cjs`) checks real saved capability profiles in `data/local-model-capability-profiles.json`. If no installed model has passed the required check (or you select **Offline only** with no qualifying local model), Auto explains the gap honestly instead of guessing or leaking to the cloud.
4. **Durable local-tool activity history:** `electron/localActivityStore.cjs` persists local-tool actions to `data/local-tool-activities.json` per conversation, distinguishes `done`, `failed`, `rejected`, `cancelled`, and `interrupted`, restores them after reopening a chat or restarting the app, and marks unfinished `running` items as `interrupted` without auto-replaying them.
5. **Safe project verification tool (`run_project_verification`):** Fallback-only models can now request only named checks already configured in `package.json` (`verify`, `test`, `typecheck`, `build`). Gravity Studio strips secret env vars, requires one-time approval for the exact command (e.g., `npm run verify`), runs without `DEP0190` shell-arg concatenation warnings, enforces timeouts/cancellation, and cleanly kills Windows child process trees (`taskkill /t /f`) so no orphan processes hold file locks.
6. **Duplicate suppression without stale reads/checks:** Repeated identical tool calls inside one turn are suppressed with a clear reuse message. Crucially, whenever `edit_file` succeeds, Gravity increments `workspaceRevision` so a follow-up `read_file`, `search_files`, or `run_project_verification` actually sees the updated files instead of returning stale cached output.
7. **Bookkeeping reconciliation confirmed:** Commit **`524a5e7`** touched **15 files** including **`data/parity-matrix.json`** (`32 +-` lines). The 14-file screenshot omitted one file.

---

## Files Changed in This Phase

### New files
- `electron/localActivityStore.cjs` — atomic per-session persistence and startup `interrupted` recovery for local-tool activities.
- `electron/modelCapabilityProfiles.cjs` — verified capability profile storage, task classification, and strict `recommendModel()` gating.
- `scripts/run_local_model_capability_suite.mjs` — live discovery & testing across every installed Ollama model with `/api/ps` VRAM/RAM measurement and matrix generation.
- `docs/reports/2026-12-19-local-model-capability-matrix.md` — empirical per-model capability report.
- `docs/reports/2026-12-19-local-agent-reliability-hardening.md` — this report.

### Updated files
- `.gitignore` — ignores runtime `data/local-tool-activities.json` and `data/local-model-capability-profiles.json`.
- `electron/localToolFallback.cjs` — adds `run_project_verification` with strict script allowlist, secret-env stripping, Windows `cmd.exe /d /s /c` execution (zero `DEP0190` warning), `Command: ...` output prefix, timeout/cancellation, and synchronous `taskkill /pid ... /t /f` cleanup.
- `electron/opencodeBridge.cjs` — persists/emits `rejected` vs `cancelled` vs `failed` statuses, exposes `command` in tool results, adds `workspaceRevision`-aware duplicate suppression, wires honest license/access metadata, and integrates capability profiles into `listModels()`.
- `electron/store.cjs`, `electron/main.cjs`, `electron/preload.cjs` — wires `local-tool-activities`, `engine:recommend-model`, active Google key tier labeling, startup `recoverInterruptedLocalToolActivities()`, and adds `modelPickerAudit` to the Electron visual audit.
- `src/App.tsx`, `src/types.ts`, `src/components/ChatCanvas.tsx`, `src/components/ModelPickerModal.tsx` — persists selected model & local-tool activity across restarts, enforces `autoModelNetworkPreference` on new chats and Auto routing, renders plain-language activity statuses (`In progress`, `Not approved`, `Stopped`, `Interrupted when app closed`, `Failed`), and delivers the simplified `Online`/`Offline` + `Free`/`Paid`/`Any Cost` Model Selector.
- `scripts/run_regression_suite.mjs` — expands `T-17` (verification tool approval/timeout/cancel, activity persistence & recovery, post-edit `workspaceRevision` read freshness, duplicate-reuse assertion fix, Auto offline/vision gating), adds `modelPickerAudit` check to `T-06`, and adds `T-19` (Ollama recovery error handling & isolated service states).
- `scripts/verify_local_agent_compat.mjs` — supports `GRAVITY_LOCAL_FORCE_FALLBACK=1` when specifically testing fallback-only mode so native-tool models are not given contradictory instructions during standard qualification.

---

## Key Finding from Live 5-Model Testing

While testing all 5 installed models (`docs/reports/2026-12-19-local-model-capability-matrix.md`), we discovered **two critical real-world facts**:

1. **Ollama metadata `tools` flag ≠ working tool calls:** `qwen2.5-coder:3b` advertises `tools` in `/api/show`, yet failed the direct native tool-call probe. It triggered Gravity's safe JSON fallback (`list_files` succeeded!), then emitted incomplete JSON which Gravity safely blocked without executing anything.
2. **Contradictory fallback prompt hurts native-tool models:** Passing `forceLocalStructuredToolFallback: true` to models that already support native OpenCode tools (`qwen3:8b`, `devstral:24b`, `qwen3-coder:30b`) tells them *"Native tool calling is unavailable"* while OpenCode simultaneously exposes native tools. That caused `qwen3-coder:30b` to edit and re-read `greeting.js` cleanly in ~2m08s and then stall on native `execute`, and caused `qwen3:8b` / `devstral:24b` to return empty replies. Normal Gravity Studio runtime already avoids injecting `LOCAL_STRUCTURED_TOOL_GUIDE` whenever Ollama reports native tool calling.

3. **Verified offline winner (`ollama/qwen3-coder:30b`):** Re-running `qwen3-coder:30b` with its real native tools (no contradictory fallback prompt, cloud credentials stripped, zero failover) **PASSED in 3 minutes 58 seconds (238,456 ms)** with **zero duplicate actions** — searched project files, read `notes.md`, searched `LOCAL_PROJECT_MARKER_42`, read `greeting.js`/`package.json`/`verify-fixture.mjs`, edited `greeting.js`, ran `npm run verify` (`LOCAL_AGENT_FIXTURE_VERIFIED`), and wrote a clear summary. Its profile is saved in `data/local-model-capability-profiles.json`, and `recommendModel()` verified:
   - Offline coding → **`ollama/qwen3-coder:30b`**
   - Offline planning → **`ollama/qwen3-coder:30b`**
   - Offline vision → **honest refusal** (`"No installed offline model has passed Gravity Studio's image understanding capability check yet."`)

---

## Verification Evidence

| Check | Result |
| :--- | :--- |
| `node --check` on all edited `.cjs`/`.mjs` files | Passed (0 syntax errors). |
| `npm.cmd run verify` (`tsc --noEmit && vite build`) | Passed (0 errors, 0 warnings). |
| `node scripts/run_regression_suite.mjs --quick` | **17 passed, 0 failed, 2 skipped** (`T-01`..`T-04`, `T-07`..`T-19`). Zero `DEP0190` warnings, zero Windows `EPERM` cleanup locks. |
| `T-19` Ollama recovery matrix | Passed: reuse-running, registry HTTP 503, plain-English refused/timeout/conflict errors, remote-host spawn guard, unreachable port check (no user process terminated). |
| Electron light/dark visual audit (`--audit-screenshots`) | **PASSED**: **0 console errors**, `modelPickerAudit=True`, `providerHealth=True`, `brokenReplyDisclosure=True`; screenshots `20-model-picker-light.png` and `21-model-picker-dark.png` reviewed in light & dark themes (zero overflow, zero legacy promo text, clean hierarchy). |
| Real 5-model Ollama capability suite | Completed all 5 installed models (`qwen3:1.7b`, `qwen2.5-coder:3b`, `qwen3:8b`, `devstral:24b`, `qwen3-coder:30b`) with live `/api/ps` memory measurement and cloud credentials removed. |

---

## Remaining Limitations

- **Vision (`AG-ORCH-05`):** None of the 5 installed Ollama models advertise or have passed an image understanding test; Auto refuses to route vision requests offline until a verified vision model exists.
- **Multi-file & long-context stress:** The disposable fixture checks one-file inspection/edit/verify and a short marker recall; multi-file refactoring and large-context stress tests remain unverified.
- **Live forced process kill:** Recovery tests simulate unavailable services, HTTP 503, timeouts, remote-host refusal, and port conflict without terminating the user's running Ollama process.
- **OpenCode / Google pricing:** Free/paid labels on online models depend on provider account terms and active key settings (`Free` vs `Paid` in Gravity's vault) and may change over time.
- **Offline Whisper voice (`AG-VOICE-01`):** Still deferred per roadmap.
