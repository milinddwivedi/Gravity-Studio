# Ollama Dependency Audit

Date: 2026-12-19

## Plain-English Summary

Today, **Ollama is only one way Gravity Studio runs offline AI models on your PC — it is NOT required for Gravity Studio itself to start or for cloud coding to work.**

However, because Ollama is currently the *only* local engine wired up, if Ollama isn't running in the background you lose offline model downloads and offline chat. Gravity Studio talks to Ollama indirectly through OpenCode (`opencode-cli.exe`), which acts as a middleman.

The good news: Ollama's codebase footprint is small (only 11 files touch it, mostly in `electron/ollamaManager.cjs` and `electron/opencodeBridge.cjs`), so we can first make Ollama invisible and self-managed inside Gravity Studio, and later swap or add another runtime cleanly behind one shared interface.

---

## Exact Answers to the 7 Audit Questions

1. **Why is Ollama currently required?**  
   Only for running local open-weight models (`qwen2.5-coder:3b`, `qwen3:8b`, `qwen3-coder:30b`, `devstral:24b`, `qwen3:1.7b`) without internet or API charges. Cloud models (Google Gemini, OpenCode free cloud, OpenRouter, Groq) do not use Ollama.
2. **Which parts of Gravity Studio depend on it?**  
   - **Backend (5 files):** `electron/ollamaManager.cjs` (31 refs), `electron/opencodeBridge.cjs` (36 refs), `electron/main.cjs` (10 refs), `electron/preload.cjs` (5 refs), `electron/orchestrator.cjs` (1 ref).
   - **Frontend (6 files):** `src/components/ModelPickerModal.tsx` (7 refs), `src/components/SettingsModal.tsx` (5 refs), `src/components/ChatCanvas.tsx` (5 refs), `src/components/NavRail.tsx` (4 refs), `src/components/LeftDrawer.tsx` (3 refs), `src/components/NotepadPanel.tsx` (1 ref).
3. **What exactly does it provide?**  
   - Local model registry & downloading (`POST /api/pull`, `DELETE /api/delete`, `GET /api/tags`) saving weights to `M:\OllamaModels`.
   - Running GGUF quantized models on NVIDIA GPU (`GTX 1650`, 4 GB VRAM) + CPU/RAM offload (32 GB RAM).
   - An OpenAI-compatible HTTP endpoint (`http://127.0.0.1:11434/v1`) that OpenCode calls via `@ai-sdk/openai-compatible`.
4. **Is it essential or simply one option?**  
   Simply one available runtime option. Any runtime offering an OpenAI-compatible `/v1/chat/completions` endpoint with tool-calling support (such as `llama.cpp`'s `llama-server`, `node-llama-cpp`, or `vLLM`) can fill the exact same role.
5. **Can Gravity Studio operate without it?**  
   Yes. Startup, project management, Git diffing, terminal, browser, skills, verification gate, and all cloud providers work completely without Ollama.
6. **Are there redundant integrations or unnecessary dependencies?**  
   Yes — one small duplication: `~/.config/opencode/opencode.json` holds a cached mirror of Ollama model entries written by `syncOllamaModelsToOpenCodeConfig()`, while `opencodeBridge.cjs` *also* fetches `/api/tags` separately in `listModels()`, `sendPromptAndWait()`, and `getStatus()`. Consolidating those probes through one `ollamaManager.checkOllamaHealth()` helper eliminates duplicate fetches and stale status disagreements.
7. **What causes the current Ollama connection errors?**  
   See `docs/architecture/LOCAL_MODEL_CONNECTION_ISSUES.md` for all 6 verified root causes (no automatic `ollama serve` startup, hardcoded `127.0.0.1:11434` ignoring `OLLAMA_HOST`, context mismatch `8192` vs `32768`, silent cloud substitution on offline failure, Plan & Build leaking cloud models when offline model picked, and no periodic `Local` health polling).

---

## Complete Request Trace: Model Pick → Response

1. User clicks an offline model (`ollama/qwen3:8b`) in `src/components/ModelPickerModal.tsx`.
2. `App.tsx` updates `selectedModelKey` and passes it into `window.gravityAPI.runOrchestratedTask(...)` via `electron/preload.cjs`.
3. `electron/main.cjs` routes IPC `orchestrator:run` to `GravityOrchestrator.runTask(...)` (`electron/orchestrator.cjs`).
4. `orchestrator.cjs` builds the prompt and calls `OpencodeBridge.sendPromptAndWait(...)` (`electron/opencodeBridge.cjs`).
5. `opencodeBridge.cjs` sends `POST /api/session/:id/prompt` to the local `opencode-cli.exe serve` child process.
6. `opencode-cli.exe` reads `~/.config/opencode/opencode.json`, finds `provider.ollama` (`@ai-sdk/openai-compatible`, `baseURL: http://127.0.0.1:11434/v1`), and posts the completion request to Ollama.
7. `ollama.exe` (`0.40.24`) loads the GGUF model from `M:\OllamaModels` into GTX 1650 VRAM (4 GB) and/or 32 GB system RAM and streams tokens back to `opencode-cli.exe`.
8. `opencodeBridge.cjs` polls `/api/session/:id/message` (+ SSE stream `/api/event`), emits `session-messages-updated` / `model-progress` / tool activities to `main.cjs` → `App.tsx` → `ChatCanvas.tsx`.

---

## Verified Local Environment Snapshot (2026-12-19)

- **Executable:** `C:\Users\milin\AppData\Local\Programs\Ollama\ollama.exe`
- **Version:** `0.40.24`
- **User Env:** `OLLAMA_MODELS=M:\OllamaModels`, `OLLAMA_CONTEXT_LENGTH=8192`, `OLLAMA_HOST=` (empty → default `127.0.0.1:11434`)
- **Installed Models (`5`):** `qwen3-coder:30b` (18.6 GB), `devstral:24b` (14.3 GB), `qwen3:8b` (5.2 GB), `qwen3:1.7b` (1.4 GB), `qwen2.5-coder:3b` (1.9 GB)
- **Active Loaded Model (`ollama ps`):** `qwen2.5-coder:3b` (`2.31 GB` VRAM, `context_length: 8192`, `runner: llamacpp`)
