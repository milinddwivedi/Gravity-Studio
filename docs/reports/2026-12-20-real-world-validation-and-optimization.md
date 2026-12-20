# Gravity Studio — Real-World Validation, Optimization & Model Pruning Report

**Date:** 2026-12-20  
**Branch:** `master` (previous commit `06d19a2`)  
**Google Key Used:** **Free ONLY** (`AQ.A••••F3aw`, verified active in both `data/gemini-keys.vault.json` and OpenCode `GET /api/credential` — **₹0 Paid API credits spent**)  
**Integrations Kept:** OpenCode (`v2.5.1`, hardened to loopback `127.0.0.1`) and Ollama (`v0.40.24`, `127.0.0.1:11434`)

---

## 1. Plain-English Summary

Gravity Studio has been optimized for **accuracy, speed, single-authority orchestration, hardware-tuned model clarity, and long-running resilience** — keeping both OpenCode and Ollama intact while removing 16 non-useful models from Gravity Studio's UI and backend.

### Headline Results
- **`RW-01` – `RW-10` Real-World Scenarios:** **10 / 10 PASSED** (project investigation, multi-file feature across backend+frontend+tests, Material 3 dashboard redesign, reproducible debugging, app creation from scratch, mock HTTP API integration, `Plan & Build` approval gate, `Max Team` 5-specialist execution, read-only Git diff code review catching all 3 planted bugs, and mid-run cancel + continuation).
- **`RW-11` Free Cloud Model Comparison:** **6 / 6 PASSED** in `9.7s – 33.5s` each (both OpenCode free cloud and Google Gemini Free tier!).
- **`RW-11` Strictly Offline Local (`ollama/qwen3-coder:30b`):** Actively ran for **`19m53s`** (`ttf=159.5s`, `17` real local tool calls, zero cloud failover, confirmed active via Ollama `/api/ps` at `19.6 GB` RAM / `2.25 GB` VRAM), **did not pass the final automated assertion** on this run (recorded honestly as **FAIL**; previously passed UI edit in `465s` and native fixture in `3m58s`).
- **Quick Regression Suite (`T-01`..`T-22`):** **20 / 20 PASSED, 0 failed, 2 skipped**.
- **Electron Visual Audit (`--audit-screenshots`):** **19 / 20 PASSED · `CONSOLE_ERRORS=0`** (`modelPickerAudit=true` with `hasExcludedModels=false`, `hoverAndFriendlyError=true` with zero shift, `turnGrouping=true`). Only `agentActivityRecovery` returns `auditReady: false` without seeded CLI run IDs.

---

## 2. Security, Version & Single-Authority Orchestration Audit

| Component | Version / Binding | Finding & Fix |
| :--- | :--- | :--- |
| **OpenCode CLI** | `opencode v2.5.1` (above patched `2.2.6` RCE advisory) | Hardened `OpencodeBridge.start()` to explicitly spawn `serve --hostname 127.0.0.1 --port <port>` so OpenCode binds strictly to loopback. |
| **Ollama** | `ollama v0.40.24` (above `0.17.1` & `0.34.2` advisories), bound to `127.0.0.1:11434` | Added `checkOllamaActiveModel()` (`/api/ps`) so Gravity Studio distinguishes a **slow but actively generating** PC model from a dead/stalled request. |
| **Single-Authority Orchestration** | `electron/orchestrator.cjs` + `electron/opencodeBridge.cjs` | Propagated `networkPreference`, `allowPaidModels`, `timeoutMs`, and `onModelChange` into every child agent, zero-tool retry, and auto-fix pass. Extended fast-fail to stop competing OpenCode `503` retries after attempt `2`. |
| **Speed & Overhead Reduction** | `electron/orchestrator.cjs` + `electron/contextEngine.cjs` | Smart fast-track routes quick single-file edits (`execute_quick` without approval) straight to `single_agent` (1 call instead of 3). Zero-diff green verification turns skip redundant Independent Review. Child prompts (`Researcher`/`Planner`) use `compactContext`; `councilContext` capped at `5,000` chars and `planMarkdown` at `7,000` chars. |
| **Long-Running Local Patience** | `electron/opencodeBridge.cjs` | `fingerprintMessages()` now tracks `part.reasoning` and `retry.attempt`. Progress emits every `5s` with `activeState` (`running_tools` / `streaming` / `thinking` / `local_generating` / `retrying`) and `completedToolCount`. Failover local windows preserved at `25m`/`15m`. |
| **Progressive Agent Skills** | `electron/store.cjs` + `electron/contextEngine.cjs` + `src/components/SkillsView.tsx` | Discovers `supportingFiles` (`references/`, `scripts/`, `templates/`, `examples/`), adds scoped domain synonym matching (strict plugin thresholds -> `0` false positives), and appends a lightweight 6-item index of non-loaded skills. |

---

## 3. Non-Useful Models Removed Completely From UI & Backend (`16` Total)

Centralized in [modelCatalogPolicy.cjs](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/electron/modelCatalogPolicy.cjs) and enforced across `opencodeBridge.cjs`, `ollamaManager.cjs`, `modelCapabilityProfiles.cjs`, `paidModelAudit.cjs`, `src/App.tsx`, and `~/.config/opencode/opencode.json`.

**Note:** Your downloaded Ollama weights on disk were **not** deleted. Gravity Studio simply stops showing, syncing, routing to, or failing over onto these models.

### Cloud Models Removed (`9`)
| Model Key | Reason |
| :--- | :--- |
| `google/gemini-2.5-flash-lite` | Retired by Google (*no longer available to new users*). |
| `google/deep-research-preview-04-2026` | Agent-only endpoint (HTTP `400` in chat `model` field). |
| `google/deep-research-max-preview-04-2026` | Agent-only endpoint (HTTP `400` in chat `model` field). |
| `google/gemini-robotics-er-2-preview` | Specialized robotics model (not for software coding). |
| `google/gemini-helium` | Experimental chat-only model (not verified for coding). |
| `google/gemma-4-26b-a4b-it` | Persistent HTTP `503` high-demand errors; superseded. |
| `google/gemma-4-31b-it` | Persistent high-demand errors; superseded. |
| `google/gemini-flash-latest` | Legacy rolling alias returning HTTP `503`; superseded by Gemini `3.8`/`3.6`/`3` Flash. |
| `opencode/tidepool-alpha-free` | Dead upstream endpoint (HTTP `400 Model is unavailable`). |

### Local Ollama Models Removed From Gravity Studio for This PC (`32 GB RAM + GTX 1650 4 GB VRAM`) (`7`)
| Model Key | Reason |
| :--- | :--- |
| `ollama/qwen3:1.7b` | Failed conversation, context recall, and coding checks (`2.0B`). |
| `ollama/qwen2.5-coder:3b` | No reliable native tool calling; failed coding edit check (`3.1B`). |
| `ollama/qwen3:8b` | Dense `8B` (`4.01 tok/s`), failed context recall & timed out on UI edit; superseded by `qwen3-coder:30b` MoE. |
| `ollama/devstral:24b` | Dense `24B` CPU crawl (`1.38 tok/s`), failed coding edit check. |
| `ollama/qwen3:14b` | Dense `14B` unsuited to `4 GB` VRAM CPU offload vs MoE. |
| `ollama/qwen2.5-coder:14b` | Dense `14B` unsuited to `4 GB` VRAM CPU offload vs MoE. |
| `ollama/qwen2.5-coder:7b` | Dense `7B` unverified and weaker than `qwen3-coder:30b` MoE. |

**Remaining Clean Selector Count:** `All (23)` · `Online (22)` · `Offline (1)` (`qwen3-coder:30b`) · `Free (17)` · `Paid (12)` · `Verified only (15)`.

*(Optional — only if you want to free ~22.5 GB of disk space on `M:\OllamaModels` yourself:)*
```powershell
ollama rm qwen3:1.7b; ollama rm qwen2.5-coder:3b; ollama rm qwen3:8b; ollama rm devstral:24b
```

---

## 4. Real-World Validation Results (`RW-01` – `RW-10`, Free Key Only)

| ID | Scenario | Workflow / Pattern | Complexity | First Resp. | Total Time | Model Calls | Tool Calls | Files Read / Mod | Retries | Result & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `RW-01` | Large Project Investigation (read-only) | `orchestrated` / `read_only` | Large | `1.4s` | `34.2s` | `1` | `19` | `15 / 0` | `0` | **PASS** — `changed=0`, cited backend/frontend/data files accurately. |
| `RW-02` | Multi-File Feature (backend + frontend + tests) | `orchestrated` / `plan_and_build` | Large | `0.7s` | `219.3s` | `5` | `45` | `16 / 4` | `0` | **PASS** — Auto-fixed once after review (`planning → building → verifying → reviewing → fixing → verifying → reviewing → done`); all tests green. |
| `RW-03` | UI/UX Dashboard Redesign | `fast` / `single_agent` | Medium | `1.4s` | `59.0s` | `1` | `10` | `5 / 3` | `0` | **PASS** — `DASHBOARD_REDESIGN_OK` (tokens, search input, empty state). |
| `RW-04` | Reproducible Debugging (2 pricing bugs) | `fast` / `single_agent` | Medium | `2.9s` | `17.7s` | `1` | `6` | `3 / 1` | `0` | **PASS** — Both discount & tax-rounding bugs fixed, tests green. |
| `RW-05` | App Creation From Scratch (Expense Tracker) | `fast` / `single_agent` | Large | `2.2s` | `140.0s` | `1` | `14` | `1 / 6` | `0` | **PASS** *(re-verified after Windows `npm.cmd` `shell:true` harness fix)* — `pkg=true`, `html=true`, `verify=true`. |
| `RW-06` | Mock HTTP API Integration + Error Handling | `fast` / `single_agent` | Medium | `1.4s` | `21.9s` | `1` | `6` | `3 / 1` | `0` | **PASS** — 200 OK, empty list, HTTP 500, and AbortController timeout all passed. |
| `RW-07` | Complex Planning (`Plan & Build` + Approval) | `orchestrated` / `plan_and_build` | Large | `2.8s` | `79.4s` | `3` | `23` | `8 / 3` | `0` | **PASS** — `awaiting_approval` observed & approved, `getTaskStats` + tests passed. |
| `RW-08` | Multi-Agent Execution (`Max Team`) | `council` / `max_team` | Large | `1.5s` | `294.3s` | `6` | `44` | `19 / 3` | `0` | **PASS** — `5` specialists (`Codebase Researcher`, `Strategy & Risk Advisor`, `Chief Architect & Planner`, `Everyday Coder`, `Independent Code Reviewer`), tests passed. |
| `RW-09` | Large Code Review (read-only Git diff) | `orchestrated` / `read_only` | Medium | `0.7s` | `126.1s` | `5` | `4` | `3 / 0` | `4` | **PASS** *(after `REVIEW_RX` fix)* — `intent=review`, `stages=starting → reviewing → done`, `changed=0`; caught ALL 3 bugs (XSS `innerHTML`, off-by-one `slice`, swallowed `catch`)! Demonstrated live failover across 5 models automatically. |
| `RW-10` | Recovery: Mid-Run Cancel + Continuation | `fast` / `single_agent` | Medium | `2.1s` | `22.6s` | `1` | `6` | `3 / 1` | `0` | **PASS** *(after cancel timer fix)* — `cancelled=true`, `contOk=true`, tests passed. |

---

## 5. Fair Free-Model Comparison (`RW-11`, Same Multi-File Coupon Bug Task)

| Model | Provider | First Resp. | Total Time | Model Calls | Tool Calls | Files Read / Mod | Retries | Result | Best Recommended Role |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `google/gemini-3.5-flash-lite` | Google (Free key) | `1.4s` | **`9.7s`** | `1` | `4` | `2 / 1` | `0` | **PASS** | Fastest quick edits & everyday chat |
| `opencode/deepseek-v4.1-flash-free` | OpenCode Free | `1.4s` | **`10.0s`** | `1` | `6` | `4 / 1` | `0` | **PASS** | **Best overall default free coder** |
| `google/gemini-3-flash-preview` | Google (Free key) | `2.1s` | **`14.0s`** | `1` | `6` | `3 / 1` | `0` | **PASS** | Reliable free Google coding & tool use |
| `opencode/nemotron-3.5-lightning-free` | OpenCode Free | `0.7s` | **`14.0s`** | `1` | `6` | `3 / 1` | `0` | **PASS** | Ultra-low-latency first token (`0.7s`) |
| `opencode/subq-savant-1.4-free` | OpenCode Free | `0.7s` | **`16.5s`** | `1` | `6` | `4 / 1` | `0` | **PASS** | **Best free Planner & Researcher** |
| `opencode/mimo-v2.6-flash-free` | OpenCode Free | `2.1s` | **`33.5s`** | `1` | `5` | `3 / 1` | `0` | **PASS** | Creative coding & Reviewer backup |
| `ollama/qwen3-coder:30b` | Ollama (Strictly Offline) | `159.5s` | **`1193s` (~19m53s)** | `1` | `17` | `1 / 0` | `0` | **FAIL** *(assertion failed)* | Best offline option on 32 GB RAM (slow; reserve for offline-only privacy work) |

---

## 6. UI/UX Bugs Discovered & Fixed

1. **Raw JSON `503` Error Text & False `✓ Verified` Badge in Model Picker (caught by visually inspecting screenshots!):**
   - `Google Gemini 4 Hydrogen` and `Google Gemini 3.8 Flash` showed raw `{"type":"provider.internal"...}` JSON on the card AND displayed a green `✓ Verified` pill even on the Free tab where the Free-tier check returned `503`.
   - **Fixed** in `electron/opencodeBridge.cjs` (`cleanSummary` + honest per-tier `capabilityTestOutcome`). Re-verified visually in [25-pruned-model-picker-light.png](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/docs/reports/screenshots-2026-12-20/25-pruned-model-picker-light.png) and [26-pruned-model-picker-dark.png](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/docs/reports/screenshots-2026-12-20/26-pruned-model-picker-dark.png).
2. **`"review my uncommitted code changes"` misclassified as `investigate` (`RW-09`):**
   - Updated `REVIEW_RX` in `electron/intentClassifier.cjs` to accept modifiers (`uncommitted`, `staged`, `recent`, `current`, `latest`) so code review attaches the real Git diff and enters `reviewing` directly.
3. **Missing live state clarity during long tasks:**
   - `live-orchestration-card` now shows live state pills (`Thinking`, `Running N tools`, `Streaming`, `PC generating`, `Retrying backup`), completed tool counts, and honest PC-generating guidance from Ollama `/api/ps`.
   - `run-summary-card` expandable details now display `Pattern`, `First response`, `Model calls`, `Tool calls`, and `Retries`.
4. **Hover-reveal audit (`hoverAndFriendlyError`) now PASS:**
   - `hoverBefore=59.5`, `hoverAfter=59.5`, `opacity="1"`, `hoverNoShift=true`, `friendlyErrorCount=1`.

---

## 7. Honest Remaining Limitations

1. **Offline `qwen3-coder:30b` reliability & speed:** Even with generous `25m` patience and `/api/ps` monitoring, CPU-offloaded `30B` MoE took `19m53s` (`17` tool calls) and failed the final `COMPARE_TASK_OK` assertion on this run. Use Free Cloud (`deepseek-v4.1-flash-free`, `gemini-3-flash-preview`) for everyday demanding work, and reserve `qwen3-coder:30b` for offline-only sessions.
2. **Free-cloud Vision PNG (`S14`):** `opencode/nemotron-3.5-super-vl-free` remains unverified for raw PNG vision; Paid Tier 1 `gemini-4-neon` and `gemini-3.1-pro-preview` previously passed PNG `502` in `~6.3s`.
3. **OpenCode & Ollama stay integrated (as requested):** Future decoupling behind Gravity-native provider adapters can be done later without rewriting the chat/orchestrator UX.
4. **Offline Whisper dictation (`AG-VOICE-01`):** Out of scope per your request.
5. **Visual audit `agentActivityRecovery`:** Requires seeded `--audit-recovery-run=`/`--audit-review-run=` CLI args.
