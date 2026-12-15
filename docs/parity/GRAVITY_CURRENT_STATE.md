# Gravity Studio Current State (Stage 0 Baseline — Commit `ded8a36`)

Inspected baseline files in `m:\Free and more usage -AG\gravity-studio`:
- `electron/main.cjs`, `electron/preload.cjs`, `electron/opencodeBridge.cjs`, `electron/orchestrator.cjs`, `electron/store.cjs`
- `src/App.tsx`, `src/styles/material3.css`, `src/types.ts`
- `src/components/ChatCanvas.tsx`, `BrowserPanel.tsx`, `SideAgentsPanel.tsx`, `PlanArtifactsPanel.tsx`, `SkillsView.tsx`, `AgentsView.tsx`, `FilesPanel.tsx`, `NotepadPanel.tsx`, `CustomizePanel.tsx`, `SettingsModal.tsx`, `ModelPickerModal.tsx`, `LeftDrawer.tsx`, `NavRail.tsx`, `ProjectsView.tsx`

---

## What Already Works Well (Baseline)
1. **OpenCode v2.5.1 Local Server Bridge (`opencodeBridge.cjs`)**: Spawns `opencode-cli.exe serve`, authenticates via Basic auth, streams SSE events, lists 13 free cloud + local Ollama GPU models, and implements sequential Auto-Failover.
2. **Multi-Model Orchestrator Skeleton (`orchestrator.cjs`)**: `Fast`, `Plan & Build`, and `Max Team` modes using `SubQ Savant 1.4 Free`, `DeepSeek V4.1 Flash Free`, `MiMo V2.6 Flash Free`, and `Nemotron 3.5 Super VL Free` via real child sessions (`parentID`).
3. **Skills Discovery (`store.cjs`)**: Discovers 96 skills (`5` Gravity Studio + `6` Antigravity + `85` plugins) and matches up to 2 keywords per prompt.
4. **Material Design 3 UI (`src/components/*`)**: Light/Dark modes, 4 M3 color seeds, Notepad, single-tab `<webview>` browser with `capturePage()`, Agents Studio, Skills Library, File Explorer, Spiral Loop snapshots + `npm run build` reload.

## Honest Baseline Gaps Identified (Stage 0)
1. **Accuracy & Verification Gate (`orchestrator.cjs`)**: No `typecheck`, `lint`, `test`, or `build` command is executed after building; Reviewer only sees file paths + `+/-` counts and Builder's prose rather than full `git diff`; only 1 fix pass with no post-fix re-verify; `Plan Approval` defaults to `false`.
2. **Dynamic Composer (`ChatCanvas.tsx`)**: Hardcoded `<textarea rows={2}>` does **not** expand while typing; lacks `@` file mentions, message hover actions (Copy/Quote/Edit/Retry), and Voice Mic dictation.
3. **Browser System (`BrowserPanel.tsx`)**: Only a single hardcoded `<webview>`, no multi-tab state or keyboard shortcuts (`Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`), no per-tab console error capture, no explicit `file://` URL block, and Browser Agent only sends a text prompt without passing active tab state cleanly.
4. **Agent Persistence & Controls**: Side agents live only in memory (`this.sideAgents = []` lost on restart); no Effort dial (`Quick | Standard | Deep`); no real `Request Review | Auto | Turbo` permission enforcement; `/grill` only inserts prompt text rather than gating read-only.
5. **Conversation Management (`LeftDrawer.tsx`)**: Missing Pin/Unpin, Rename, and Delete Confirmation.
6. **Git & Parity Governance**: No Git checkpointing/diff integration; no in-app live **Antigravity Parity Dashboard**.
