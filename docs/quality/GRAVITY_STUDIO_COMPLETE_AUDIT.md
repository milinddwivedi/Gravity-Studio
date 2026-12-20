# Gravity Studio — Complete Technical, Architectural & UX Audit

**Date:** 2026-12-20  
**Workspace:** `m:\Free and more usage -AG\gravity-studio`  
**Git Branch / Base:** `master` tracking `origin/master` (`https://github.com/milinddwivedi/Gravity-Studio.git`), baseline commit `110fddb61ac571e19ebdeba7d76ab28b1d39bbcb` (`docs: add MIT LICENSE`), aligned `0/0` prior to Phase 1 + Phase 2 commit  
**Hardware / Runtime:** Windows (`win32`), Node `v24.12.0`, 16 CPUs, 32 GB RAM, Python `3.13.14` (`uv 0.13.13`), managed `.gravity-runtime/doc-venv/`

---

## 1. Executive Summary

Gravity Studio is a desktop Electron + React/Vite/TypeScript application powered by a local loopback OpenCode engine (`127.0.0.1`), Google AI Studio (Free/Paid vault), OpenCode free cloud models, local Ollama models (`qwen3-coder:30b`), a private offline OCR & Document engine (`.gravity-runtime/doc-venv/`), and **6/6 live MCP integrations** (`GitHub`, `Vercel`, `Supabase`, `Context7`, `Playwright`, `Local OCR & Document Tools`).

Phase 1 + Phase 2 audited, fixed, implemented, and live-verified the entire platform end to end — including built-in offline OCR with searchable PDF export, real managed PDF/XLSX/DOCX/ZIP/Batch tools, OpenCode v2.5.1 MCP location-boot warm-up for Playwright, truthful browser status & interactive webview controls, strict scope-control enforcement (`A3`), resilient Max Team parallel orchestration, live local `qwen3-coder:30b` inference, early-cancellation race protection, vague-prompt safety, and a full long-prompt **Apparel Production & Inventory Management** application stress test with Playwright verification, generated PDF/XLSX/PNG artifacts, and 3 iterative follow-ups.

### Key Architectural Answer: Why Child Sessions Existed vs. How Antigravity's Orchestrator Works

| Aspect | Google Antigravity (`Orchestrator (Neon)`) | Gravity Studio (Before) | Gravity Studio (After Phase 1 + Phase 2) |
|---|---|---|---|
| **Planning & Execution** | Runs in the **same single conversation** using a two-phase planner→executor hand-off | Created a separate child session for every `Chief Architect & Planner` and `Recovery Planner` turn | **In-session two-phase Planner & Recovery Planner** inside the main `sessionID` (**0 planner child sessions**) |
| **Parallel Helpers / Reviewers** | Uses isolated subagents for independent parallel work | Persistent child sessions leaked into sidebar | `ephemeral: true` auto-deleted once findings are captured; **`6/6` child sessions deleted across `D2`, `D3`, and `B2-BUILD`** |
| **Max Team Resilience** | Scales gracefully under load | Raw `Promise.all()` vulnerable to 429 spikes | `runParallelTeamHelpers()` caps concurrency (`<=2`), staggers launches (`350ms`), spreads diverse free models, degrades sequentially on 429/503, preserves partial results, and adds conflict-resolution guidance |
| **User-Spawned Side Agents** | Explicit background delegation | Kept open for follow-up | Still preserved (`ephemeral: false`) |

---

## 2. Phase 1 + Phase 2 Verification Totals

| Check | Result | Evidence |
|---|---|---|
| TypeScript + Vite production build (`npm.cmd run verify`) | **PASS** (exit `0`, ~3.3s) | `tsc --noEmit` + `vite build` |
| Regression suite (`node scripts/run_regression_suite.mjs --quick`) | **26 PASS, 0 FAIL, 2 skipped** | `T-01`–`T-28` |
| Electron visual & interactive browser E2E audit (`--audit-screenshots`) | **21 / 21 PASS, `[]` console errors** | `.audit/console.json`, `.audit/ui-e2e.json` |
| Master & Phase 2 Real-World Acceptance (`data/master-acceptance-results.json`) | **30 PASS, 0 FAIL, 0 BLOCKED** | `A1`–`H7`, `F3`, `F1-V2`, `G2`, `D3`, `B2-*` |
| Live MCP Integrations (`warmUpMcp`) | **6 / 6 configured live `connected`** | `github(47)`, `vercel(11)`, `supabase(37)`, `context7(2)`, `playwright(25)`, `gravity-tools(11)` |
| Ephemeral Child Session Cleanup | **6 created, 6 deleted (`0` leaked)** | `D2` (`1/1`), `D3` (`4/4`), `B2-BUILD` (`1/1`) |
| Billing Safety | **Zero Paid Gemini credits spent** | Active key `Gemini Free (Saved)`, `allowPaidModels: false` |

---

## 3. Security, Reliability & Scope-Control Summary

- **File IPC Boundary (P0):** `assertSafeWorkspaceFileAccess()` protects `files:read`, `files:write`, `files:read-data-url`, and all `doc:*` IPC handlers.
- **Terminal & Hooks Env Sanitization (P0/P1):** Strips AI vault keys & `OPENCODE_PASSWORD`; fixed Windows `cmd.exe /d /s /c` quoting with `windowsVerbatimArguments: true`.
- **Binary File & Zip-Slip Protection (P2):** `BINARY_FILE:` guard blocks text-editor corruption; `docWorker.py` rejects Zip-Slip traversal entries (`evilRej=1` verified).
- **Strict Request Scope Control (P1 — Phase 2):** `SAFE_EDIT_MANDATE` + `buildScopeGuardNote()` prevents targeted edits from modifying unrelated files even when pre-existing unrelated tests fail (`A3` retest: `changed: ["src/styles.css"]` only).
- **Early Cancellation Race Fix (P1 — Phase 2):** `earlyRunState` is registered in `this.activeRuns` before initial MCP context lookup (`H7`: `cancelAck=true`, `cancelled=true`).
- **Vague-Prompt Safety Guard (P2 — Phase 2):** Ultra-vague no-target prompts (`"Make it better"`) classify as read-only explanation/clarification (`H7`: `htmlUntouched=true`).
- **Paid-Key Safety Guard (P1):** Paid Google rotation and `opencode/big-pickle` strictly blocked when `allowPaidModels: false`.
- **File Safety Guard (Verified):** Catastrophic 243→3 line overwrite restored byte-for-byte (`H5`).
