# Antigravity Reference Catalog

**Installed Reference Version:** `44.9.1` (observed in `C:\Users\milin\AppData\Local\Programs\Antigravity\version`)
**Supporting Surface:** Antigravity IDE (`1.107.0` observed via `antigravity-ide.cmd --version`)
**Rule:** Only document capabilities directly observed in Antigravity docs/skills or installed surface behavior. Anything not directly inspected in the proprietary binary is marked `Unverified`.

---

## 1. Conversation & Composer System
- **Dynamic Auto-Expanding Composer:** Grows smoothly as lines are added, caps at a max height with internal scrolling, shrinks back when text is cleared, supports `Enter` to send and `Shift+Enter` for newline.
- **Mentions & Attachments:** `@` mentions for files, folders, symbols, conversations, rules, and MCP tools; image/screenshot attachments.
- **Slash Commands:** `/` workflow palette (`/plan`, `/grill-me`, `/teamwork`, etc.).
- **Speech Input:** Built-in live voice dictation into the composer.
- **Message Actions:** Copy, quote selected text, edit/retry, stop generation, collapsible reasoning/thought blocks, tool activity badges.
- **Conversation Management:** Create, search, rename, pin/unpin, archive, fork, revert conversation history without breaking workspace files, persist across restarts.
- **Exact Proprietary Animation Curve / Timing:** `Unverified` (proprietary Electron/IDE internals).

## 2. Agent Management & Orchestration
- **Multi-Agent Architecture:** Coordinator + specialized subagents (Researcher, Planner, Builder, Reviewer, Browser Agent) with independent child conversations and parallel execution.
- **Live Progress:** `update_focus` live status strip + `update_steps` step-by-step checklist (`pending`, `in_progress`, `done`, `failed`).
- **Workspace Isolation:** Branched/shared isolated workspaces (`git worktree` / clone) for concurrent editing subagents.
- **Persistence:** Subagents and conversation transcripts survive restarts and can be messaged directly.

## 3. Workspace & Artifacts
- **Side Panels & Resizable Split:** Left navigation + drawer, central conversation canvas, resizable right auxiliary pane (`Artifacts`, `Files Changed`, `Subagents`, `Background Tasks`, `Terminal`).
- **Living Artifacts:** Plans, task checklists, and walkthroughs saved as structured Markdown artifacts.
- **File & Diff Inspection:** File explorer, inline code editor, and real diff summaries.

## 4. Browser Intelligence
- **Integrated Multi-Tab Browser:** Dedicated browser pane with tabs, address bar, navigation, screenshots, DOM/accessibility inspection, click/type/scroll, and console/network error capture.
- **Security Controls:** Domain/origin allowlists, safe URL policies (blocking `file://` navigation).

## 5. Development Workflows & Verification
- **Plan-First Workflow:** Plan mode → critique/approval gate → execute → verify against real command output (`typecheck`, `build`, `tests`) rather than AI self-report.
- **Skills, Rules & Workflows:** Hierarchical `SKILL.md` (with supporting scripts/assets/references), `AGENTS.md` / `GEMINI.md` rules, progressive disclosure.
- **Git & Checkpoints:** Git status/diff awareness and safe recovery checkpoints.

## 6. Controls, Permissions & Settings
- **Execution & Permission Presets:** `Request Review`, `Auto`, and `Turbo` policies with explicit safeguards against destructive commands, configurable globally and per-project.
- **MCP & Plugins:** Global and plugin MCP servers (`Context7`, `Playwright`, `Supabase`, etc.) with live connection status.
