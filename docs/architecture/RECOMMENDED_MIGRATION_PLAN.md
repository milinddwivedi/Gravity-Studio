# Recommended Migration Plan — Single-App Offline AI

Date: 2026-12-19

## Plain-English Roadmap

We do **not** need to rip out Ollama today or make you re-download 41+ GB of models. Instead, we upgrade in two calm, safe steps:

1. **Phase A (Completed in this pass):** Keep Ollama underneath, make Gravity Studio **start and monitor it invisibly**, fix every verified connection & offline-leak bug, and ensure the UI tells the truth about whether the local engine is running.
2. **Phase B (Next milestone):** Put a thin provider-independent adapter (`electron/localRuntime.cjs`) in front of Ollama and optionally bundle a pinned `llama-server` binary inside the Windows installer so brand-new PCs work with zero extra installs.

---

## Phase A — Invisible Managed Ollama & Bug Fixes *(Now)*

- **Scope:** Zero breaking changes; keeps `M:\OllamaModels`, OpenCode, Gemini Vault, Cloud failover, and MCP servers intact.
- **Deliverables:**
  1. `electron/ollamaManager.cjs`: `getOllamaBaseUrl()`, `getEffectiveContextLength()`, `findOllamaExecutable()`, `checkOllamaHealth()`, `ensureOllamaRunning()`, `stopManagedOllama()`, auto-start on `pullLocalModel`.
  2. `electron/opencodeBridge.cjs`: strict offline failover isolation (no silent cloud substitution on `ollama/*`), truthful `runtimeReady` badges & `checkOllamaHealth()` in `getStatus()`.
  3. `electron/main.cjs` & `electron/preload.cjs`: auto-start Ollama on boot (`!isAuditMode`), stop only managed child on exit, `ollama:start` IPC (`startLocalRuntime`).
  4. `src/App.tsx` & `src/components/ModelPickerModal.tsx`: keep offline Plan & Build roles local, 20s visibility-aware health poll, real context length display, 1-click **Start Local Engine** button when down.
  5. `scripts/run_regression_suite.mjs`: new **`T-16`** verifying `OLLAMA_HOST`, `OLLAMA_CONTEXT_LENGTH`, unreachable-port truthfulness, and zero cloud fallback on offline model failure.
- **Success Gate:** `npm.cmd run verify` passes cleanly (0 errors, 0 warnings), `node scripts/run_regression_suite.mjs --quick` passes including `T-16`, and live `ollama/qwen3:8b` / `qwen2.5-coder:3b` check verifies `cloudUsed === false`.

## Phase B — Provider-Independent Adapter & Optional Bundled `llama-server` *(Next Milestone)*

1. Extract `electron/localRuntime.cjs` defining the runtime contract (`checkHealth`, `ensureRunning`, `stopManaged`, `getCatalog`, `pullModel`, `deleteModel`, `getBaseUrl`, `getContextLength`).
2. Move `ollamaManager.cjs` to `electron/runtimes/ollamaRuntime.cjs` implementing that contract.
3. Add `electron/runtimes/llamaServerRuntime.cjs` shipping a pinned Windows `llama-server` executable (CPU + CUDA variant detection) downloading direct `.gguf` weights into Gravity Studio's chosen models directory.
4. Keep **Ollama** auto-detected for existing users with `M:\OllamaModels`; default **new clean-PC users** to the bundled runtime so installation is literally **one installer**.

## Phase C — Small Local Model Reliability & Installer Polish *(Future)*

- Simplify system prompts on small (`<= 4B`) local models for pure Q&A so they answer directly instead of outputting raw tool JSON.
- Add clear `"Model not downloaded — Download now?"` prompt when a user selects an uninstalled local model.
- Package with `electron-builder` (NSIS single installer) including optional offline Whisper dictation (`AG-VOICE-01`).
