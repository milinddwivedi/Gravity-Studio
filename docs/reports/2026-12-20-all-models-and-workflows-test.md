# Gravity Studio: All Models & Workflows Plain-Language Test Report

Date: 2026-12-20  
Branch: `master`  
Active Google key used for testing: **Free** (`Gemini Free (Saved)`, no Paid credits spent)

---

## 1. Plain-English Guide: How Your Free vs Paid Google Keys Work

All Google Gemini models **share one active Google key at a time**. Picking a different Gemini model changes *which model runs* — it does **not** change whether you are using your Free key or Paid key.

To eliminate confusion, **Choose Your AI Model** now has:
- **One single `Active Google key` banner** right at the top showing **`FREE`** or **`PAID — charges apply`** with two clear buttons: **`[ Free key ]`** and **`[ Paid key ]`**.
- **Live counts** on every filter: `All (34)`, `Online (29)`, `Offline (5)`, `Free (25)`, `Paid (19)`, `Verified only (17)`, `Starred (0)`.
- **Clear status badges** on every model card (sorted verified-first):
  - **`✓ Verified`** — completed our real plain-language edit + automated check.
  - **`✓ Chat only`** — specialized/experimental model; answers chat only, not used for coding.
  - **`Needs Paid key`** — Google AI Studio reported `0` free-tier quota; excluded from `Free (25)` so it won't mislead you.
  - **`Failed test`** — timed out, temporarily overloaded (`503`), or did not complete the edit cleanly.
- **`FREE KEY` / `PAID KEY` pill** right inside the chat composer button whenever a Google Gemini model is selected.
- **Retired model hidden:** `google/gemini-2.5-flash-lite` (Google returns *"no longer available to new users"*) is removed from the selector.

---

## 2. Exact Test Prompt Used

Every coding-capable model ran the same everyday non-technical request inside its own disposable tiny website project (`index.html`, `check.mjs`, `package.json`):

> *"Hi! On my little website the main heading has a rocket icon 🚀 — please swap it for a sparkle ✨. Also the button that says "Submit" should say "Send message" instead. Then check that everything still works and tell me in simple words what you changed and whether the check passed."*

Specialized / research models received a plain-chat greeting (`"Reply with one short friendly sentence saying hello. Do not use any tools."`).

---

## 3. OpenCode Free Cloud Models — **10 / 10 PASSED**

| Model | Category | Result | Time | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `opencode/muse-ember-1.1-free` | Backup | **PASS** | `10s` | Edited `index.html` + passed `npm run verify` |
| `opencode/deepseek-v4.1-flash-free` | Coding | **PASS** | `11s` | Default everyday cloud coder; clean diff + check |
| `opencode/nemotron-3.5-lightning-free` | Fast | **PASS** | `13s` | Fast edit + `npm run verify` |
| `opencode/subq-savant-1.4-free` | Reasoning | **PASS** | `16s` | Used as Planner/Researcher in workflows |
| `opencode/mimo-v2.6-flash-free` | Fast | **PASS** | `18s` | Used as Reviewer in workflows |
| `opencode/nemotron-3.5-super-vl-free` | Vision | **PASS** | `18s` | Vision-capable cloud model |
| `opencode/hy4-flash-free` | Fast | **PASS** | `22s` | Clean edit + `npm run verify` |
| `opencode/iceman-free` | Backup | **PASS** | `26s` | Clean edit + `node check.mjs` |
| `opencode/flint-v1.1-free` | Backup | **PASS** | `30s` | Self-recovered from shell emoji encoding issue |
| `opencode/big-pickle` | Backup | **PASS** | `40s` | Clean edit + `npm run verify` (renamed from "Big Pickle Free") |

---

## 4. Google Gemini Models (Tested on Your **FREE** Key — Zero Paid Credits Used)

**Summary across all 20 Google models:**
- **4 Verified Working Coding** (`Flash` / `Flash-Lite`)
- **2 Verified Chat Only** (Specialized)
- **7 Paid-Only** (`0` free-tier quota — fast-failed in `1–2s` each; switch to Paid key to test/use)
- **5 Temporarily Overloaded** (Google HTTP `503` high demand right now)
- **1 Stalled** (`gemini-3.6-flash`)
- **1 Retired** (`gemini-2.5-flash-lite` — hidden from Model Selector)

| Model | Category | Mode | Result on Free Key | Time | Detail |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `google/gemini-3.1-flash-lite` | Fast | Task | **PASS** | `8s` | Clean edit + `check.mjs` passed |
| `google/gemini-flash-lite-latest` | Fast | Task | **PASS** | `9s` | Passed after `classifyUserIntent` fix |
| `google/gemini-3.5-flash-lite` | Fast | Task | **PASS** | `10s` | Passed after `classifyUserIntent` fix |
| `google/gemini-3-flash-preview` | Fast | Task | **PASS** | `10s` | Clean edit + `check.mjs` passed |
| `google/gemini-robotics-er-2-preview` | Specialized | Ping | **PASS (Chat only)** | `3s` | Non-coding specialized model |
| `google/gemini-helium` | Specialized | Ping | **PASS (Chat only)** | `8s` | Experimental non-coding chat model |
| `google/gemini-4-neon` | Coding | Task | **Needs Paid key** | `2s` | `0` free-tier quota (fast-failed cleanly) |
| `google/gemini-4-carbon` | Coding | Task | **Needs Paid key** | `2s` | `0` free-tier quota (fast-failed cleanly) |
| `google/gemini-3.1-pro-preview-customtools` | Coding | Task | **Needs Paid key** | `1s` | `0` free-tier quota (fast-failed cleanly) |
| `google/gemini-3.1-pro-preview` | Reasoning | Task | **Needs Paid key** | `1s` | `0` free-tier quota (fast-failed cleanly) |
| `google/gemini-pro-latest` | Reasoning | Task | **Needs Paid key** | `1s` | `0` free-tier quota (fast-failed cleanly) |
| `google/deep-research-preview-04-2026` | Research | Ping | **Needs Paid key** | `1s` | `0` free-tier quota (fast-failed cleanly) |
| `google/deep-research-max-preview-04-2026` | Research | Ping | **Needs Paid key** | `1s` | `0` free-tier quota (fast-failed cleanly) |
| `google/gemini-4-hydrogen` | Coding | Task | **FAIL (503)** | `2s` | Google high demand |
| `google/gemini-3.8-flash` | Fast | Task | **FAIL (503)** | `1s` | Google high demand |
| `google/gemini-flash-latest` | Fast | Task | **FAIL (503)** | `6s` | Google high demand |
| `google/gemma-4-26b-a4b-it` | Open-weight | Task | **FAIL (503)** | `2s` | Google high demand |
| `google/gemma-4-31b-it` | Open-weight | Task | **FAIL (High demand)** | `121s` | Google high demand (returned inside HTTP 200) |
| `google/gemini-3.6-flash` | Fast | Task | **FAIL (Stalled)** | `259s` | Stopped making progress |
| `google/gemini-2.5-flash-lite` | Fast | Task | **Retired** | `1s` | Removed by Google; hidden from Model Selector |

---

## 5. Local Offline Ollama Models (No Internet, Zero Cost)

| Model | Result | Time | Notes |
| :--- | :--- | :--- | :--- |
| `ollama/qwen3-coder:30b` | **PASS** | `465s` (7m45s) | Passed real plain-language UI edit through `GravityOrchestrator` (also passed earlier native fixture in `3m58s`). Best offline model on this PC. |
| `ollama/devstral:24b` | **FAIL** | `238s` | Did not make the requested website change |
| `ollama/qwen3:8b` | **FAIL / Timed out** | `>16m` | Did not complete website edit (earlier narrow single-file fixture passed in `8m18s`) |
| `ollama/qwen2.5-coder:3b` | **FAIL (Blocked safely)** | `41s` | Tried to overwrite `index.html` with JS code (`content` field); blocked cleanly by schema guard |
| `ollama/qwen3:1.7b` | **FAIL** | `49s` | Did not edit; accurately caught by `verifier.cjs` (`FAIL verify (0.4s)`) |

---

## 6. All 4 Workflows — **4 / 4 PASSED**

Tested end-to-end through `GravityOrchestrator` using fast free models (`subq-savant-1.4-free` planner/researcher, `deepseek-v4.1-flash-free` builder, `mimo-v2.6-flash-free` reviewer):

| Workflow | Result | Time | Stages Observed |
| :--- | :--- | :--- | :--- |
| **`Fast`** | **PASS** | `12s` | `starting → building → verifying → done` |
| **`Plan & Build`** (with plan approval gate + independent review) | **PASS** | `92s` | `starting → planning → awaiting_approval → building → verifying → reviewing → done` (`PASS verify (0.4s)`) |
| **`Max Team`** (deep multi-agent research + plan + build + verify + review) | **PASS** | `298s` | `starting → researching → planning → building → verifying → reviewing → done` (`PASS verify (0.4s)`) |
| **`/grill`** (read-only clarifying questions) | **PASS** | `14s` | `starting → grilling → done` (`index.html` untouched) |

---

## 7. Real Bugs Found & Fixed During This Run

1. **Google 4-minute silent hangs (`electron/opencodeBridge.cjs`):** OpenCode puts `429` / `limit: 0` errors inside `latest.retry.error` without completing the message. `waitForTurnCompletion` now fast-fails and interrupts in `1–2s` on zero-quota Free Tier errors, retired models, retry waits `>25s`, or repeated 429s.
2. **Friendly zero-quota message matching (`electron/opencodeBridge.cjs`):** Updated `isZeroFreeTierQuotaError` to also match formatted `"0 free-tier quota"` messages so profiles reliably persist `freeTierZeroQuota: true`.
3. **Plain-language intent misrouting (`electron/orchestrator.cjs`):** `classifyUserIntent` previously missed `"swap"` and `"should say"`, routing everyday edit requests into read-only `[QUESTION & INVESTIGATION MODE]`. Expanded `taskVerbRx` with `swap|switch|tweak|adjust|relabel|reword|restyle|convert|should\s+say|should\s+be`.
4. **Plan approval deadlock (`electron/orchestrator.cjs`):** `plan-approval-needed` was emitted *before* registering the promise waiter in `this.approvalWaiters`, causing synchronous approvals to hang forever. Reordered so the waiter registers before `emit()`.
5. **XML leaked tool-call guard (`electron/opencodeBridge.cjs`, `src/components/ChatCanvas.tsx`):** Added detection for `<function=...>...</function></tool_call>` leaks like `qwen3-coder:30b`'s earlier output.
6. **`replaceAll` support in safe local edit fallback (`electron/localToolFallback.cjs`):** Added validated boolean `replaceAll` (capped at 1–25 exact matches with preview count).
7. **`verifier.cjs` `scripts.verify` fallback (`electron/verifier.cjs`):** Runs `npm run verify` (or `npm test`) when a project has no `typecheck` or `build` script.
8. **Model Selector clarity (`src/components/ModelPickerModal.tsx`, `electron/main.cjs`, `src/components/ChatCanvas.tsx`, `src/types.ts`):** Consolidated duplicate banners into one `Active Google key` banner with `[ Free key ]` / `[ Paid key ]` toggle, added live counts & `Verified only`, sorted verified-first, separated `✓ Verified` / `✓ Chat only` / `Needs Paid key` / `Failed test`, hid retired `gemini-2.5-flash-lite`, and added the composer `FREE KEY` / `PAID KEY` pill.

---

## 8. Verification Evidence

- **`npm.cmd run verify`** (`tsc --noEmit && vite build`): **PASSED** (0 errors, 0 warnings).
- **`node scripts/run_regression_suite.mjs --quick`**: **17 passed, 0 failed, 2 skipped** (including new tests for zero-quota fast-fail, XML tool-call leak guard, `replaceAll`, `scripts.verify` fallback, and plain-language `classifyUserIntent`).
- **Electron visual audit (`--audit-screenshots`)**: **PASSED** — `MODEL_PICKER_PASS=True`, `COMPOSER_CONTROLS_PASS=True`, `noDuplicateBanner=true`, `CONSOLE_ERRORS=0`.
  - Screenshots saved: `docs/reports/screenshots-2026-12-19/20-model-picker-light.png`, `21-model-picker-dark.png`, `22-model-picker-paid.png`.
