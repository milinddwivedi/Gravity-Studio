# Single-Application Local Inference Architecture

Date: 2026-12-19

## Plain-English Goal

You should open **one app — Gravity Studio** — click **Models**, download or select an offline model, and chat immediately. You should never open a separate app, memorize port `11434`, or wonder whether a background service is alive.

To make sure we are never locked into Ollama forever, Gravity Studio splits "the coding studio" from "whichever local engine runs the model."

---

## Architecture Diagram

```mermaid
flowchart TD
    UI["Gravity Studio UI (ChatCanvas · ModelPickerModal · NavRail)"]
    IPC["Preload IPC Bridge (electron/preload.cjs)"]
    MAIN["Electron Main Process (electron/main.cjs)"]
    ORCH["GravityOrchestrator (electron/orchestrator.cjs)"]
    BRIDGE["OpenCodeBridge (electron/opencodeBridge.cjs)"]
    OC["OpenCode CLI Server (opencode-cli.exe)"]
    RT["LocalInferenceRuntime Contract (Provider-Independent)"]
    OLLAMA["Ollama Adapter (electron/ollamaManager.cjs) — Phase A"]
    LLAMA["Bundled llama-server Adapter (future) — Phase B"]
    CLOUD["Cloud Providers (Gemini Vault · OpenCode Free · OpenRouter · Groq)"]

    UI --> IPC --> MAIN
    MAIN --> ORCH --> BRIDGE --> OC
    MAIN --> RT
    BRIDGE --> RT
    RT --> OLLAMA
    RT -.-> LLAMA
    OC -->|"local /v1/chat/completions"| OLLAMA
    OC -.->|"local /v1/chat/completions"| LLAMA
    OC -->|"cloud APIs"| CLOUD
```

---

## Provider-Independent Runtime Contract

Any local inference adapter (Ollama today, bundled `llama-server` tomorrow) implements the exact same contract so `ChatCanvas`, `ModelPickerModal`, `NavRail`, and `GravityOrchestrator` never care which engine is underneath:

| Method | Responsibility |
| :--- | :--- |
| `getBaseUrl()` | Returns the active OpenAI-compatible HTTP endpoint (honoring env overrides, e.g., `OLLAMA_HOST`). |
| `getContextLength()` | Returns the **real** configured context length (e.g., `8192`), never a misleading hardcoded claim. |
| `checkHealth(timeoutMs)` | Actively probes the runtime and returns `{ running, version, models, baseUrl, executableFound, managedByApp, contextLength, error }`. UI only shows green when `running === true`. |
| `ensureRunning({ timeoutMs })` | Idempotently returns healthy if already up, otherwise spawns the engine invisibly (`windowsHide: true`) and polls until ready. |
| `stopManaged()` | Stops ONLY the process spawned by Gravity Studio on quit — never kills a user's external server. |
| `getCatalog()` | Merges recommended offline models with live installed state, disk location, RAM size, and runtime status. |
| `pullModel(tag, onProgress)` | Auto-starts the runtime if needed, streams progress, supports cancellation, and re-syncs OpenCode config. |
| `deleteModel(tag)` | Deletes model files and refreshes the catalog + OpenCode config cleanly. |

## Strict Offline Boundary Rules

1. When the user explicitly selects a local model (`ollama/*` or future `local/*`), **auto-failover must stay local** — it must never silently substitute Gemini or any cloud model.
2. In **Plan & Build** / **Max Team** mode, if the selected model is local, non-customized orchestration roles (`planner`, `builder`, `reviewer`, `visual`, `researcher`) also stay local.
3. Cloud and local status dots in `NavRail` poll live health periodically (every 20s while visible) and never report healthy unless verified.
4. OpenCode, the Multi-Key Gemini Vault, MCP servers, and Git worktrees remain fully preserved.
