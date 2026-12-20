# Gravity Studio — End-to-End Validation Report (Phase 1 + Phase 2)

**Date:** 2026-12-20  
**Validation Mode:** Real live execution via `OpencodeBridge`, `GravityOrchestrator`, `docEngine`, `Ollama`, and `Electron` (zero mocked passes counted as acceptance)  
**Billing Safety:** Verified active Gemini key is **FREE (`Gemini Free (Saved)`)** with `allowPaidModels: false` throughout.

---

## 1. Scope Control & Natural-Language Discipline (`A1`–`A5`, `C2`–`C3b`, `H7`)

- **A3 Scope Control Fixed & Verified:** Re-ran `"Change the Buy button background color in src/styles.css to #0b57d0"` on a fixture with intentional failing tests in `src/auth.js` and `src/cart.js`. Result: **`ok=true, strictOnly=true, changed=["src/styles.css"]` (`23.2s`)** — zero unrelated files touched.
- **Read-Only Discipline:** `A1`, `A2`, `A5`, and `H7` (*"Make it better"* and conflicting *"Change title... but do not edit any files"*) all stayed strictly read-only (`0` files edited).
- **Early Cancellation (`H7`):** `cancelRun()` called at `250ms` (during initial startup) now immediately cancels (`cancelAck=true`, `cancelled=true`).

## 2. Offline OCR & Managed Document Suite (`F1`, `F1-V2`, `F3`)

- **Private Managed Runtime:** `.gravity-runtime/doc-venv/` bootstrapped via `uv` in `17s` with all 8 packages (`rapidocr-onnxruntime`, `onnxruntime 1.32.0`, `pypdfium2 5.15.2`, `pypdf 7.4.2`, `reportlab 5.1.3`, `openpyxl 3.1.5`, `python-docx 1.2.0`, `Pillow 13.0.0`) — global Python untouched.
- **Local Offline OCR (`F3`, `9.8s`):** Created a 2-page rasterized-text PDF (`likelyScanned=true` before OCR). Ran local `RapidOCR`: extracted both pages at **98.5% average confidence**, emitted **6 progress events**, saved `.ocr.txt`, exported a **real searchable PDF** (`192` extractable characters verified by `pypdf`), processed a standalone PNG, raised **2 low-confidence warnings** on a deliberately blurry/low-contrast scan, and honored live cancellation (`cancel=true`).
  - *Honest note:* RapidOCR's default PP-OCRv4 model collapsed spaces on tightly kerned ALL-CAPS Arial text (`COTTONPOPLIN`).
- **Managed Documents (`F1-V2`, `4.0s`):** Verified styled PDF (`2,260B`, `259` chars), formula-bearing multi-sheet XLSX (`5,260B`, `4` formulas verified via `openpyxl`), DOCX create + edit + reopen (`36,880B`, `1` replacement + appended heading), ZIP create/extract (`3` entries) + **Zip-Slip traversal blocked (`1` rejected)**, and batch rename with intentional partial failure preserving succeeded output (`1/1`, `partial=true`).

## 3. Browser & Playwright MCP (`G1`, `G2`, Electron #22)

- **6/6 MCP Servers Live (`H6`):** After `warmUpMcp()` triggers OpenCode v2.5.1 directory boot, all configured MCP servers connect live: `github (47)`, `vercel (11)`, `supabase (37)`, `context7 (2)`, `playwright (25)`, `gravity-tools (11)`.
- **Live Playwright Agent Form Test (`G2`, `16.4s`):** Opened local sample order app, filled `#sku` (`HOODIE-XL`) and `#qty` (`25`), clicked **Submit Order**, and verified server received `POST /api/order` with `{"sku":"HOODIE-XL","qty":25}`.
- **Embedded `<webview>` E2E (Electron Audit `21/21`, `[]` console errors):** Verified real localhost navigation, fill, click, DOM update, screenshot, simulated console-error badge, `ERR_CONNECTION_REFUSED` load-error overlay, and truthful Playwright status badge.

## 4. Offline Ollama `qwen3-coder:30b` (`E5`)

- `ollamaManager.startOllamaService()` resolved `OLLAMA_MODELS=M:\OllamaModels` and started Ollama cleanly.
- Direct `qwen3-coder:30b` coding inference passed in **`23.5s`** at **`15.77 tok/s`** (`export function add(a, b) { return a + b; }`).
- Strict offline privacy (`leakedCloud=false`) verified on both missing-model and stopped-port probes. RAM cleanly released with `keep_alive: 0`.
- *Honest note:* Full OpenCode sessions with all 6 MCP servers (133 tool schemas) saturate CPU-bound 8K-context prefill (>600s) on this GTX 1650 (4 GB VRAM) PC; see `REMAINING_LIMITATIONS.md`.

## 5. Max Team Parallel Execution (`D2`, `D3`)

- **`D2` (`Plan & Build`, `76.5s`):** `plannerChildCount=0`, `awaiting_approval` fired & honored, tests passed, `1/1` ephemeral reviewer deleted.
- **`D3` (`Max Team · Deep`, `260.3s`):** Real parallel helpers ran (`team=2/2`, mode `parallel`), findings aggregated into in-session Planner, `src/pricing.js` fixed + validated, **`4/4` ephemeral child sessions deleted (`0` leaked)**.

## 6. Long-Prompt Stress Test — Apparel Production & Inventory App (`B2-*`)

- **`B2-BUILD` (`93.9s`):** One lengthy natural-language prompt produced **10 real files** (`README.md`, `data/store.json`, `lib/store.js`, `lib/validators.js`, `package.json`, `public/app.js`, `public/index.html`, `public/style.css`, `server.js`, `tests/app.test.mjs`) through `starting -> planning -> awaiting_approval -> building -> verifying -> reviewing -> done`, all 8 tests passing inside Gravity Studio's Auto-Check, `1/1` ephemeral reviewer deleted.
- **`B2-BROWSER` (`66.5s`):** Generated `ThreadFlow` app started locally (`HTTP 200`), exercised live via **Playwright MCP**, and captured a **real live Playwright PNG screenshot** (`livePlaywrightPng=true`).
- **`B2-ARTIFACTS` (`18.3s`):** Live chat invoked `gravity-tools` MCP to create an extractable styled PDF (`157` chars) and formula XLSX (`1` formula verified via `openpyxl`).
- **3 In-Session Follow-Ups (`B2-F1`–`B2-F3`):** Added `## Low-Stock Alerts FAQ` to `README.md` (`4.9s`, no JS edits), added `exportCsv.js` + passing `tests/exportCsv.test.mjs` (`12.7s`), and re-verified `cmd.exe /d /s /c npm test` (`APP_TESTS_OK`).
  - *Honest note:* During the first `B2-ARTIFACTS`–`B2-F2` attempt, OpenCode's free gateway temporarily hit `Free usage limit reached`; the verified retest ran on Free Google models (`gemini-3-flash-preview` / `gemini-3.5-flash-lite`) with `allowPaidModels: false`.
