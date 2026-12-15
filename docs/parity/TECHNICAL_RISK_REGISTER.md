# Technical Risk Register

| Risk ID | Risk Description | Severity | Likelihood | Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| `R-01` | Free cloud models (`deepseek-v4.1-flash-free`, `subq-savant-1.4-free`, `mimo-v2.6-flash-free`) hit temporary rate limits or return empty output | `P1` | Medium | Sequential Auto-Failover chain ending at unlimited local Ollama (`qwen2.5-coder:3b`) + preserving user prompt/plan context across failover. |
| `R-02` | Local 4 GB GTX 1650 VRAM spills to CPU if oversized local models (>3 GB) or huge context (>8192) are loaded | `P2` | Medium | Keep `OLLAMA_CONTEXT_LENGTH=8192` and limit local models to `qwen2.5-coder:3b` (1.9 GB) & `qwen3:1.7b` (1.4 GB) on `M:\OllamaModels`. |
| `R-03` | AI claims work is "done" without running `typecheck` or `build`, leaving broken TypeScript or UI | `P0` | High | Mandatory `electron/verifier.cjs` Verification Gate + Independent Critic reading actual full `git diff` + real command exit codes + Fix → Re-Verify loop. |
| `R-04` | Embedded `<webview>` loads dangerous `file://` URLs or leaks host privileges | `P0` | Low | Strict URL sanitizer blocking `file://` and non-HTTP(S) schemes in `BrowserPanel.tsx`; `contextIsolation: true`, `nodeIntegration: false`. |
| `R-05` | `Turbo` permission mode executes destructive shell commands (`rm -rf`, `Remove-Item -Recurse`, `git push --force`) | `P0` | Low | Explicit destructive command denylist in `orchestrator.cjs` that forces user confirmation even when `Turbo` is enabled. |
| `R-06` | Electron Web Speech API (`webkitSpeechRecognition`) fails offline without Google speech backend | `P2` | Medium | Clear error recovery message in UI (`Mic` state resets cleanly) and Milestone 4 roadmap item for local offline Whisper transcription. |
| `R-07` | Concurrent side agents write to the same file simultaneously | `P1` | Medium | Side agents default to read-only research/review prompts; Git worktree isolation scheduled for Milestone 3 before enabling concurrent editing agents. |
