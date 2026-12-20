# Gravity Studio — Feature Functionality Matrix (Phase 1 + Phase 2 Reconciled)

**Date:** 2026-12-20  
**Allowed Statuses:** `WORKING AND VERIFIED`, `WORKING WITH LIMITATIONS`, `PARTIALLY IMPLEMENTED`, `NOT VERIFIED`, `BROKEN`, `BLOCKED BY EXTERNAL DEPENDENCY`

| Capability | Status | Evidence |
|---|---|---|
| Natural-language intent classification + vague-prompt read-only guard | **WORKING AND VERIFIED** | `T-20`, `T-27` (14/14), `T-28` (`vagueGuard=ok`), `A1`–`A5`, `C2`, `H7` |
| Strict scope control on targeted edits | **WORKING AND VERIFIED** | `T-28` (`scopeGuard=ok`), live `A3` retest (`changed: ["src/styles.css"]` only) |
| Shared-session multi-turn context & follow-ups | **WORKING AND VERIFIED** | Live `C3a`→`C3b`, `B2-F1`–`B2-F3` |
| Auto Smart Agent Router (13 built-in + custom/plugin agents) | **WORKING AND VERIFIED** | `T-07`, `T-27`, live `A2`, `A3`, `A4`, `A5`, `G2` |
| In-Session Two-Phase `Plan & Build` | **WORKING AND VERIFIED** | `T-23`, `T-27`, live `D2` (`plannerChildCount=0`, `cleaned=1/1`), `B2-BUILD` (`cleaned=1/1`) |
| `Max Team` parallel helpers, 429 sequential degradation & conflict resolution | **WORKING AND VERIFIED** | `T-28` (`teamPeak=2`, `degradedRetry=ok`, `partial=2/3`), live `D3` (`team=2/2 parallel`, `cleaned=4/4`) |
| Ephemeral child session cleanup & sidebar filtering + bulk delete | **WORKING AND VERIFIED** | `T-26`, `T-27`, **6 created / 6 deleted** across `D2`, `D3`, `B2-BUILD` |
| Early mid-run cancellation (`cancelRun` race fix) | **WORKING AND VERIFIED** | `T-28` (`earlyCancel=ok`), live `H7` (`cancelAck=true`, `cancelled=true`) |
| Free Google AI Studio & OpenCode Cloud models + Free failover | **WORKING WITH LIMITATIONS** | `A1`–`E4`, `B2-*` pass; external free-tier gateways can temporarily rate-limit (`Free usage limit reached` observed on OpenCode during `B2`, recovered on Free Google) |
| Vision PNG understanding | **WORKING AND VERIFIED** | Live `E3` read `502` in `6.3s` |
| Multi-Key Gemini Vault (Free-first, Paid lock, reset on launch) | **WORKING AND VERIFIED** | `T-13`, `T-21`, `T-27` (`paidGate=ok`), `allowPaidModels: false` honored across all runs |
| Local Offline Ollama (`qwen3-coder:30b`) + strict offline privacy | **WORKING WITH LIMITATIONS** | Direct inference PASS (`23.5s`, `15.77 tok/s`), `leakedCloud=false`, `OLLAMA_MODELS` auto-resolved; full OpenCode session with all 6 MCPs (133 tools) exceeds 600s CPU prefill on 4 GB VRAM |
| Real GitHub MCP (47 tools) | **WORKING AND VERIFIED** | Live `H6` (`connected(47)`), `gh auth status` `@milinddwivedi` |
| Real Vercel Local REST MCP Bridge (11 tools) | **WORKING AND VERIFIED** | Live `H6` (`connected(11)`), secrets redacted |
| Real Supabase MCP (37 tools) | **WORKING AND VERIFIED** | Live `H6` (`connected(37)`) |
| Real Context7 Docs MCP (2 tools) | **WORKING AND VERIFIED** | Live `H6` (`connected(2)`) |
| Playwright Browser Agent MCP (25 tools + location warm-up) | **WORKING AND VERIFIED** | Live `H6` (`connected(25)`), `G2` (`POST /api/order`), `B2-BROWSER` (`livePlaywrightPng=true`) |
| Local OCR & Document Tools MCP (`gravity-tools`, 11 tools) | **WORKING AND VERIFIED** | Live `H6` (`connected(11)`), `B2-ARTIFACTS` (live chat PDF + formula XLSX) |
| Built-in Local Offline OCR (PDF/images, searchable PDF, low-conf warnings, cancel) | **WORKING WITH LIMITATIONS** | `F3` PASS (`98.5%` conf, searchable PDF verified, blurry warned, cancel honored); tight ALL-CAPS Arial text collapsed some spaces in PP-OCRv4 |
| Built-in Embedded Browser Panel (tabs, history, zoom, viewports, fill/click/DOM/capture, `file://` block, truthful Playwright badge) | **WORKING AND VERIFIED** | Electron E2E **`21/21 PASS`**, `[]` console errors |
| Managed Document & Artifact Suite (styled PDF, formula XLSX, DOCX create/edit/read, ZIP Zip-Slip, batch partial failure) | **WORKING AND VERIFIED** | `F1` (`17/17`) + `F1-V2` (all real library round-trips via `.gravity-runtime/doc-venv/`), `B2-ARTIFACTS` |
| Long-Prompt App Development + Follow-Ups (`Apparel Production & Inventory`) | **WORKING AND VERIFIED** | `B2-BUILD` (10 files, tests pass), `B2-BROWSER`, `B2-ARTIFACTS`, `B2-F1`–`B2-F3` |
| Windows `.exe` Packaging | **WORKING WITH LIMITATIONS** | `F2` real `.NET` `csc.exe` compile & launch (`GRAVITY_EXE_OK`); Python `PyInstaller` uses project `.venv` when present |
| Skills Discovery & Progressive Disclosure (99 skills) | **WORKING AND VERIFIED** | `T-03`, `T-10`, `T-22` |
| Workspace Rules & Lifecycle Hooks (`PreToolUse`, `PostToolUse`, `Stop`) | **WORKING AND VERIFIED** | `T-20`, `T-23`, `T-27`, `H1-H3` |
| Permission Policies (`Deny > Ask > Allow`) & File Safety Guard | **WORKING AND VERIFIED** | `T-20`, `T-24`, `H1-H3`, `H5` |
| Integrated Terminal (Windows quoting + stripped vault secrets) | **WORKING AND VERIFIED** | `T-08`, `T-27`, `H1-H3`, Electron `terminalDrawer` |
| File IPC Boundary & Binary/Image Safe Preview + OCR UI Bar | **WORKING AND VERIFIED** | `assertSafeWorkspaceFileAccess()`, `T-27`, `F1`, `OcrToolsBar.tsx` |
| Git Worktree Isolation | **WORKING AND VERIFIED** | `T-08`, `T-12` |
| Paid Google Gemini Models (`gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-pro-preview`) | **NOT VERIFIED** | Intentionally excluded to honor strict zero-Paid-credit guardrail |
