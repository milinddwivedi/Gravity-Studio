# Gravity Studio — Performance & Resource Report (Phase 1 + Phase 2)

**Date:** 2026-12-20  
**Hardware:** Windows (`win32`), 16 CPUs, 32 GB RAM, GTX 1650 (4 GB VRAM), Node `v24.12.0`

---

## 1. Orchestration & Build Micro-Benchmarks

| Metric | Value | Notes |
|---|---|---|
| Typecheck + Vite production build (`npm.cmd run verify`) | **3.3s** | `vite build` 1,905 modules; `dist/assets/index-*.js` ~511.8 kB (~128.2 kB gzipped) |
| Regression Suite (`T-01`–`T-28`, `--quick`) | **~43s** | 26 PASS, 0 FAIL, 2 skipped |
| OpenCode bridge boot (`bridgeBootMs`) | **506ms** | Local loopback `127.0.0.1` |
| Intent classifier (500 calls) | **12ms** | **0.024ms / call** |
| Auto Agent Router (200 calls, 14 agents) | **86ms** | **0.43ms / call** |
| `verifier.getRepoMap()` cold vs warm cache | **13ms → 1ms** | mtime-aware 6s TTL cache (**13× faster**) |
| MCP warm-up (`warmUpMcp` on 6 servers) | **~3.5s** | Connects `github`, `vercel`, `supabase`, `context7`, `playwright` (25 tools), `gravity-tools` (11 tools) |
| Local OCR/Doc venv bootstrap (`uv`) | **17s** | One-time private install inside `.gravity-runtime/doc-venv/` |

---

## 2. Live End-to-End Task Latencies (Free Models Only)

| Scenario | Duration | Notes |
|---|---|---|
| `A1` Explain project (read-only) | **9.8s** | `google/gemini-3.5-flash-lite` |
| `A2` Find login bug (read-only) | **17.8s** | Free failover chain |
| `A3` Strict CSS edit (`src/styles.css` only) | **23.2s** | `google/gemini-3.5-flash-lite` |
| `B1` Mini tip-calculator app + test | **12.3s** | `google/gemini-3-flash-preview` |
| `B2-BUILD` Full 10-file Apparel app (`Plan & Build`) | **93.9s** | Includes plan, approval, build, Auto-Check, review & cleanup |
| `B2-BROWSER` Local server + live Playwright + PNG | **66.5s** | Includes browser launch & live screenshot |
| `B2-ARTIFACTS` Live `gravity-tools` PDF + formula XLSX | **18.3s** | Via MCP tool calls + reopen validation |
| `B2-F1` / `B2-F2` Follow-up turns | **4.9s / 12.7s** | Shared session context |
| `D2` In-Session `Plan & Build` | **76.5s** | `0` planner child sessions, `1/1` reviewer cleaned |
| `D3` Live `Max Team · Deep` parallel helpers | **260.3s** | `2/2` parallel, `4/4` ephemeral sessions cleaned |
| `E3` Vision PNG (`502`) | **6.3s** | `nemotron-3.5-super-vl-free` |
| `E4` Free failover recovery | **4.2s** | Invalid model → `gemini-3-flash-preview` |
| `E5` Direct local `ollama/qwen3-coder:30b` | **23.5s** | **15.77 tok/s** (41 prompt / 15 eval tokens; ~19.6 GB RAM released after test) |
| `F3` Local offline OCR (2-page PDF + searchable PDF + PNG + blurry + cancel) | **9.8s** | CPU-bound ONNX RapidOCR, 98.5% avg confidence |
| `F1-V2` Styled PDF + formula XLSX + DOCX edit + ZIP + batch | **4.0s** | Private `.gravity-runtime/doc-venv/` |
| `G2` Live Playwright MCP form submit | **16.4s** | Real `POST /api/order` |
| `H7` Vague + conflicting + early cancel | **11.2s** | `cancelRun()` responsive at `250ms` |

---

## 3. Observed Hardware Bottleneck

- **Local 30B Ollama + 133 MCP Tool Schemas:** On 32 GB RAM + 4 GB VRAM (`GTX 1650`), direct `qwen3-coder:30b` prompts are brisk (**`15.77 tok/s`**), and lightweight prior OpenCode coding runs finished in `464.9s`. However, sending **all 6 MCP servers (133 tool schemas)** inside an 8K-context CPU-offloaded OpenCode prompt exceeds 600s of prompt prefill. Keep heavy MCP servers disabled when using offline 30B models for best responsiveness.
