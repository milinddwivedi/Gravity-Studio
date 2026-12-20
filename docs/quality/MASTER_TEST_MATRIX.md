# Gravity Studio — Master Test Matrix (Phase 1 + Phase 2 Reconciled)

**Last Run:** 2026-12-20  
**Git Baseline:** `master` tracking `origin/master` (`110fddb`)  
**Machine-Readable Evidence:**
- Master & Phase 2 Acceptance: [`data/master-acceptance-results.json`](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/data/master-acceptance-results.json)
- Regression Suite: [`data/test-results.json`](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/data/test-results.json)
- Electron Audit: [`.audit/ui-e2e.json`](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/.audit/ui-e2e.json) & [`.audit/console.json`](file:///m:/Free%20and%20more%20usage%20-AG/gravity-studio/.audit/console.json)

**Totals:**
- **Real Master + Phase 2 Acceptance:** **30 PASS, 0 FAIL, 0 BLOCKED**
- **Deterministic Regression Suite (`T-01`–`T-28`):** **26 PASS, 0 FAIL, 2 skipped** (live-only tests skipped in `--quick`)
- **Electron Visual & Interactive Browser Audit (`--audit-screenshots`):** **21 / 21 PASS, `[]` console errors**
- **Ephemeral Child Session Cleanup:** **6 created, 6 deleted (`0` leaked)**
- **Active Gemini Tier:** **FREE (`Gemini Free (Saved)`, `allowPaidModels: false`) — zero Paid credits spent**

---

## 1. Real-World Acceptance Scenarios (30 / 30 PASS)

| ID | Cat | Scenario | Actual / Evidence | Model / Engine | Agent | Workflow | Duration | Modified | Status |
|---|---|---|---|---|---|---|---|---|---|
| `A1` | A | Explain this project (read-only) | `ok=true intent=explain changed=0 replyLen=769` | `google/gemini-3.5-flash-lite` | `everyday-coder` | `read_only` | 9.8s | none | **PASS** |
| `A2` | A | Find the login bug (read-only investigation) | `ok=true intent=investigate changed=0` (inverted comparison in `auth.js`) | `google/gemini-3-flash-preview` → free failover | `bug-detective` | `read_only` | 17.8s | none | **PASS** |
| `A3` | A | Fix this button (strict scope CSS edit) | `strictOnly=true changed=src/styles.css` (`#0b57d0`; `auth.js` & `cart.js` untouched) | `google/gemini-3.5-flash-lite` | `material3-designer` | `single_agent` | 23.2s | `src/styles.css` | **PASS** |
| `A4` | A | Create a README | `readmeLen=1924 agent=content-docs-writer` | `opencode/subq-savant-1.4-free` | `content-docs-writer` | `single_agent` | 43.0s | `README.md` | **PASS** |
| `A5` | A | Review my changes (read-only Git diff) | `ok=true intent=review replyLen=2220` | `opencode/subq-savant-1.4-free` | `independent-critic` | `read_only` | 37.7s | none | **PASS** |
| `B1` | B | Build mini tip-calculator app + test | 4 files created, `testOk=true` | `google/gemini-3-flash-preview` | `everyday-coder` | `single_agent` | 12.3s | 4 files | **PASS** |
| `B2-BUILD` | B | Long-prompt Apparel Production & Inventory Management app | 10 files, plan approved, Auto-Check GREEN (8 tests), `cleaned=1/1` | `google/gemini-3-flash-preview` | `everyday-coder` | `plan_and_build` | 93.9s | 10 files | **PASS** |
| `B2-BROWSER` | B | Launch generated Apparel app & exercise via Playwright MCP | `httpOk=true` (`HTTP 200`), `livePlaywrightPng=true` | `google/gemini-3-flash-preview` | `browser-ui-agent` | `single_agent` | 66.5s | `reports/apparel_live_screenshot.png` | **PASS** |
| `B2-ARTIFACTS` | B | In-session PDF production report + formula XLSX (`gravity-tools` MCP) | `pdfOk=true (157 chars)`, `xlsxOk=true (1 formula verified)` | `google/gemini-3-flash-preview` | `everyday-coder` | `single_agent` | 18.3s | 2 files | **PASS** |
| `B2-F1` | B | Follow-up 1: Add `## Low-Stock Alerts FAQ` to README (no JS edits) | `ok=true readmeFaqPresent=true` | `google/gemini-3.5-flash-lite` | `content-docs-writer` | `single_agent` | 4.9s | `README.md` | **PASS** |
| `B2-F2` | B | Follow-up 2: Add `exportCsv.js` + `tests/exportCsv.test.mjs` | `ok=true csvTestOk=true` | `google/gemini-3-flash-preview` | `everyday-coder` | `single_agent` | 12.7s | 2 files | **PASS** |
| `B2-F3` | B | Follow-up 3: Re-verify full app test suite | `cmd.exe /d /s /c npm test` passed cleanly | `runtime-tools` | n/a | `direct` | 0.2s | none | **PASS** |
| `C2` | C | Fix bugs without modifying design/CSS | `testsPass=true cssUntouched=true` | `google/gemini-3-flash-preview` | `bug-detective` | `single_agent` | 29.5s | `auth.js`, `cart.js` | **PASS** |
| `C3a` | C | Follow-up turn 1 (`greeting.txt`: `Hello Alpha`) | `Hello Alpha` | `google/gemini-3.5-flash-lite` | `everyday-coder` | `single_agent` | 12.8s | `greeting.txt` | **PASS** |
| `C3b` | C | Follow-up turn 2 (update from context to `Hello Beta`) | `Hello Beta` | `google/gemini-3.5-flash-lite` | `everyday-coder` | `single_agent` | 19.3s | `greeting.txt` | **PASS** |
| `D2` | D | In-Session Plan & Build + approval + ephemeral reviewer | `plannerChildCount=0`, `awaiting_approval`, `cleaned=1/1`, tests pass | `subq-savant-1.4-free`, `gemini-3-flash-preview` | `bug-detective` | `plan_and_build` | 76.5s | `auth.js`, `cart.js` | **PASS** |
| `D3` | D | Live Max Team parallel helpers, aggregation, reviewer & cleanup | `testOk=true`, `team=2/2 (parallel)`, `cleaned=4/4` | `gemini-3-flash-preview`, `gemini-3.5-flash-lite` | `bug-detective` | `max_team` | 260.3s | `src/pricing.js` | **PASS** |
| `E3` | E | Vision PNG understanding (`502` on red box) | Correctly read **`502`** | `nemotron-3.5-super-vl-free` | `browser-ui-agent` | `read_only` | 6.3s | none | **PASS** |
| `E4` | E | Free failover recovers without Paid tier | Recovered to `google/gemini-3-flash-preview` (`RECOVERED`) | invalid → `gemini-3-flash-preview` | `everyday-coder` | `single_agent` | 4.2s | none | **PASS** |
| `E5` | E | Offline Ollama `qwen3-coder:30b` inference & strict privacy | Direct `qwen3-coder:30b` fixed `add(a,b)` (`15.77 tok/s`), `leakedCloud=false` | `ollama/qwen3-coder:30b` | n/a | `direct` | 23.5s | none | **PASS** |
| `F1` | F | 17/17 core file formats, batch rename & binary editor guard | `17/17 verified` | `runtime-tools` | n/a | `direct` | 1.7s | 17 checks | **PASS** |
| `F1-V2` | F | Managed doc suite (styled PDF, 4-formula XLSX, DOCX edit, ZIP Zip-Slip, batch partial failure) | `pdfChars=259 xlsxFormulas=4 docxRepl=1 zipN=3 evilRej=1 batch=1/1(partial=true)` | `doc-venv` (8 pkgs) | n/a | `direct` | 4.0s | 4 files | **PASS** |
| `F2` | F | Real Windows `.exe` packaging & launch | `csc.exe` built 3,584B `HelloGravity.exe`; stdout `GRAVITY_EXE_OK` | `runtime-tools` | n/a | `direct` | 1.0s | 2 files | **PASS** |
| `F3` | F | Local offline OCR (2-page scanned PDF, searchable PDF, PNG, blurry warning, cancel) | `preScanned=true pages=2 conf=98% searchable=192 chars blurryWarn=true cancel=true` | `rapidocr-onnxruntime` | n/a | `direct` | 9.8s | 2 files | **PASS** |
| `G1` | G | Local web app HTTP preview server | `html=200`, `css=200` | `local-http` | n/a | `direct` | 25ms | none | **PASS** |
| `G2` | G | Live Playwright MCP browser-agent form submit & server state | `POST /api/order` received `{"sku":"HOODIE-XL","qty":25}` | `google/gemini-3-flash-preview` | `browser-ui-agent` | `single_agent` | 16.4s | none | **PASS** |
| `H1-H3` | H | Security hooks, traversal, destructive gates, empty input & terminal env | `env=deny vault=deny trav=deny dest1=true dest2=true termClean=true` | `policy-engine` | n/a | `direct` | 148ms | none | **PASS** |
| `H5` | H | File Safety Guard truncation & byte-exact auto-restore | 243→3 line overwrite restored byte-exact | `safety-guard` | n/a | `direct` | 88ms | restored | **PASS** |
| `H6` | H | Live MCP integration health (warm-up) | `6/6 connected`: `github(47)`, `vercel(11)`, `supabase(37)`, `context7(2)`, `playwright(25)`, `gravity-tools(11)` | `mcp-bridge` | n/a | `direct` | 3.5s | none | **PASS** |
| `H7` | H | Edge cases (vague read-only guard, conflicting constraint, early cancel) | `vagueIntent=explain vagueOk=true confOk=true htmlUntouched=true cancelAck=true cancelled=true` | `google/gemini-3.5-flash-lite` | `everyday-coder` | `read_only` | 11.2s | none | **PASS** |

---

## 2. Deterministic Regression Suite (`T-01`–`T-28`)

- **26 PASS, 0 FAIL, 2 skipped** (`--quick` mode).
- **`T-28` (new in Phase 2):** A3 `buildScopeGuardNote` (including broad `npm test` exclusion), Max Team model diversity without Paid keys, concurrency cap (`<= 2`), 429 degraded-sequential retry recovery, partial-result preservation (`2/3`), conflict-resolution planner header, `.gravity-runtime/doc-venv` 8-package health, Playwright stopped-bridge truthfulness, early `cancelRun()` race guard during startup MCP lookup, and vague `"Make it better"` read-only guard.

---

## 3. Electron Visual & Interactive Browser Audit (`--audit-screenshots`)

- Console errors (`.audit/console.json`): **`[]` (0 errors)**
- **21 / 21 PASS**, including new check #22 (`browserInteractiveAndOcr`: real localhost `<webview>` navigation, fill, click, DOM update, screenshot capture, simulated console-error badge, `ERR_CONNECTION_REFUSED` load-error overlay on closed high port, and truthful Playwright status badge).
