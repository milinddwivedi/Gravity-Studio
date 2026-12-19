# Local Model Connection Issues & Root Causes

Date: 2026-12-19

## Plain-English Summary

When local models felt confusing or unreliable in Gravity Studio, it was **not** because your PC couldn't run them (your PC actually has Ollama `0.40.24` working with 5 models in `M:\OllamaModels`). The issues came from six specific gaps in how Gravity Studio connected to and reported Ollama.

---

## Verified Issues & Exact Locations

| ID | Issue | Where in Code | Evidence Observed | Status / Fix |
| :--- | :--- | :--- | :--- | :--- |
| **L-01** | **Silent Cloud Fallback on Offline Model Failure** | `electron/opencodeBridge.cjs` (`sendPromptAndWait`) | Live test **`S7b`** on `71b7cd1`: requesting `ollama/nonexistent-model-xyz:1b` with `autoFailover: true` silently answered via **`google/gemini-4-hydrogen`**. | **Fixed** by Codex (`524a5e7`): `reqIsOffline` restricts failover candidates to local `ollama/*` models and skips paid cloud rotation (verified by `T-18`). |
| **L-02** | **Plan & Build Leaked Cloud Models While Offline Model Selected** | `src/App.tsx` (`effectiveOrchestrationModels`) | Selecting `ollama/*` updated `builder`, but left `planner`, `reviewer`, `visual`, `researcher` on `opencode/*` cloud defaults. | **Fixed** (this follow-up): when `selectedModelKey.startsWith('ollama/')`, all non-customized orchestration roles route to `selectedModelKey` (verified by `T-18`). |
| **L-03** | **No Automatic Startup / Recovery of Local Engine** | `electron/ollamaManager.cjs`, `electron/main.cjs`, `src/components/ModelPickerModal.tsx` | If Ollama wasn't running, pulls, status checks, and chats failed until the user launched Ollama manually. | **Fixed** across `524a5e7` + follow-up: `524a5e7` added `startOllamaService()` + **Start / reconnect** button (`ollama:start`); this follow-up auto-starts Ollama inside `pullLocalModel()`, keeps Download clickable (`Start & Download`), and guards `ollama:pull`/`ollama:delete` bridge restarts with `activeRequestCount === 0`. |
| **L-04** | **Hardcoded `http://127.0.0.1:11434` Ignores `OLLAMA_HOST`** | `electron/ollamaManager.cjs`, `electron/opencodeBridge.cjs` | Changing `OLLAMA_HOST` broke discovery/sync/health checks silently. | **Fixed** across `524a5e7` + follow-up: `524a5e7` added `getOllamaBaseUrl()` and wired `fetchOllamaTags`/`getStatus`; this follow-up also removed the remaining hardcoded URL in `pullLocalModel()` error messages and `'M:\\OllamaModels'` fallbacks. |
| **L-05** | **Context Window Mismatch (`4096`/`8192` Real vs `32768` Claimed)** | `electron/ollamaManager.cjs`, `electron/opencodeBridge.cjs`, `src/components/ModelPickerModal.tsx` | Live `ollama ps` showed `context_length: 8192` (`OLLAMA_CONTEXT_LENGTH=8192`), while UI/config hardcoded `32K`. | **Fixed** by Codex (`524a5e7`): `inspectOllamaModel()` + `parseOllamaModelCapabilities()` report live capabilities & context from `/api/show`, bounded by `OLLAMA_CONTEXT_LENGTH` (default `4096`). |
| **L-06** | **Stale `Local` Indicator & Misleading Offline Model Badges** | `src/App.tsx`, `electron/opencodeBridge.cjs` (`listModels`), `src/components/ModelPickerModal.tsx` | If Ollama closed after boot, `NavRail` kept showing green `Local` dot and `ModelPickerModal` listed cached `ollama/*` models as ready. | **Fixed** across `31eb4ca` + follow-up: `31eb4ca` added 15s + focus/visibility `getStatus()` polling and live `NavRail` health status (`T-16`); this follow-up sets `runtimeReady: false` and `Offline · Engine Stopped` badge in `listModels()`/`ModelPickerModal` when Ollama is stopped (`T-18`). |

### Additional Issues Found & Fixed in Codex's Safe Local-Tool Fallback (`524a5e7`)

| ID | Issue | Fix Applied | Verified By |
| :--- | :--- | :--- | :--- |
| **F-01** | `localToolFallback.cjs` blocked `.git`, `node_modules`, `.gravity-worktrees`, but did **not** block sensitive files (`.env`, `*.vault.json`, `*.pem`, `*.key`, `.spiral-backups`, `.gravity-artifacts`). | Added `isSensitiveSegment()` / `isSensitiveRelativePath()` blocking them from `resolveWorkspacePath`, `listFiles`, and `searchWorkspaceFiles`. | `T-17` |
| **F-02** | `edit_file` used `original.replace(args.oldText, args.newText)`, corrupting `$&`, `$1`, `$'` patterns in code edits; missing target files returned raw `ENOENT`. | Changed to `() => args.newText` and added an explicit friendly `"does not exist"` error. | `T-17` |
| **F-03** | Cancelled one-time edit approval emitted `status: 'error'` (both ternary branches returned `'error'`). | Changed to emit `status: 'cancelled'` with `userCancelled: true`. | `T-17` |
| **F-04** | User clicking **Reject** on a one-time edit approval put the local model on a 90s unhealthy cooldown and could trigger failover. | Return `{ ok: false, userRejected: true }` immediately without calling `markModelUnhealthy()`. | `T-17` |
| **F-05** | Local structured-tool loop incremented `fallbackTurns` and aborted right after executing the **8th** tool, preventing the model from writing its final answer. | Check `fallbackTurns >= 8` only when a **9th** tool call is requested, letting all 8 tools finish and produce a reply on turn 9. | `T-17` |
| **F-06** | `ollama:pull` and `ollama:delete` in `main.cjs` restarted `bridge` unconditionally, risking interruption of active chats. | Guarded both with `if (bridge.activeRequestCount === 0)` (matching `ollama:start`). | Code audit + `npm.cmd run verify` |

---

## Additional Hardware & Model Observations (Not Connection Bugs)

- **Small local model tool-JSON replies (`S9a`):** `ollama/qwen2.5-coder:3b` took 40.7s on `"What is 9 + 6?"` and printed raw JSON `{"name":"execute",...}` instead of answering directly. Follow-up improvement: strip tool-call instructions for pure math/trivia prompts on small local models (`<= 4B`).
- **Large local model speed (`S9b`/`S9c`):** `qwen3:8b` (`5.2 GB`) spills past the GTX 1650's 4 GB VRAM into 32 GB system RAM, making multi-step tool turns slow (>110s when thinking mode is active). Prefer `qwen2.5-coder:3b` for quick questions and allow longer progress windows for 8B–30B models.
- **Duplicate `/api/tags` probes:** Previously `opencodeBridge.cjs` and `ollamaManager.cjs` probed Ollama independently. Centralized onto `ollamaManager.checkOllamaHealth()`.
