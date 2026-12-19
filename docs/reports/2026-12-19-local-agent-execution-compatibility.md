# Gravity Studio: Local Agent Execution Compatibility

Date: 2026-12-19
Branch: `codex/local-agent-compat-20261219`
Starting commit: `04ea5a27ca8c74de694404ba7489dc0523898297` (same starting commit as `master`; no history was reset or overwritten)
Parity scope: `AG-ORCH-01`, `AG-ORCH-05`, `AG-CTRL-01`, `AG-QUAL-01`

## Result in plain language

Gravity Studio completed one real, offline coding task through the OpenCode agent bridge using the installed Ollama `qwen3:8b` model. It changed an authorized file in an isolated temporary project, ran that project's `node verify-fixture.mjs` command, read the changed file, and returned a correct final explanation. The run took about **8 minutes 18 seconds**. This proves one local model can complete the full model → tool → result → continued model work → verification → final response cycle.

The model repeated its edit and verification command once before finishing. The result was correct, but the repeat shows that an 8B local model can be slow and can do unnecessary work. The longer wait window lets it finish; it does not make a slow model faster.

## What the official benchmark documents

Google's agent documentation describes a loop: inspect project context and rules, plan a next action, call a tool, inspect the result, and either continue or summarize verified work. It recommends a single agent for focused tasks and orchestration or subagents for work that benefits from delegation; parallel work consumes more model quota. [How AI agents work](https://antigravity.google/docs/learn/how-agents-work/)

The official docs also describe distinct customization types: rules (`AGENTS.md`, `GEMINI.md`, and modular rules), skills (`SKILL.md`, discovered by descriptions and loaded progressively), custom agents, plugins, hooks, and MCP servers. These are different mechanisms, not interchangeable prompt text. [Customization discovery](https://antigravity.google/docs/customization-discovery/), [Agent skills](https://antigravity.google/docs/skills/), [Rules](https://antigravity.google/docs/rules/)

The permission documentation defines action-level access with `Deny` taking precedence over `Ask`, then `Allow`, and describes Request Review, Auto, and Turbo as permission/execution choices. Verification documentation recommends layered checks (type checks, unit tests, live UI checks, and independent review) and deterministic safeguards for commands and sensitive files. [Permissions](https://antigravity.google/docs/permissions/), [Verification and guardrails](https://antigravity.google/docs/learn/verification-and-guardrails/)

Hooks are deterministic lifecycle programs around model/tool actions; MCP is a common discovery/execution layer for external tools. Google documents project/global configuration and tool schemas, and shows that safety checks belong in deterministic permission/hook logic instead of model instructions alone. [Hooks](https://antigravity.google/docs/hooks/), [MCP](https://antigravity.google/docs/mcp/)

## Capability comparison and remaining gaps

| Capability | Officially documented benchmark | Gravity Studio evidence in this audit | Status / remaining work |
|---|---|---|---|
| Agent execution loop | Inspect → plan → tool → observe → iterate → verify → summarize | Actual `qwen3:8b` task edited `greeting.js`, ran the verification command, read the result, and summarized it | **Verified for one local model.** It repeated an edit/check once and took about 8m18s. |
| Orchestration patterns | Single agent for focused work; orchestrators/subagents/swarm for scoped complex work | Two live T-05 Plan → Build → Verify → Review runs completed; the final run's reviewer returned PASS, while an earlier run's NEEDS_ATTENTION remained visible. Child-agent progress/recovery passed T-15; T-17 proved tool-result continuation. | **Partial overall.** The local fixture proof used one agent. It does not prove every planner/reviewer/parallel-agent combination works with every local model. |
| Native and fallback tools | Built-in tools plus MCP; tool calls return observations to the agent | Direct Ollama Qwen3 8B native `tool_calls` response was observed earlier; the real bridge run executed local file and terminal tools. T-17 tested safe raw-JSON fallback and a continuation turn. | **Verified for Qwen3 8B and fallback logic.** The real bridge run used native OpenCode tools. The raw-JSON fallback was tested with controlled fixtures, not induced from a model response. |
| Local-model capabilities | Ollama `/api/show` reports model capabilities; `/api/chat` accepts tools and streaming | Five installed tags were discovered. Their metadata reports `tools`; only `qwen3:8b` received a real end-to-end task test here. | **Partial.** Do not infer real tool behavior of the other four models from metadata alone. |
| Rules and skills | Workspace/personal rules and progressively loaded reusable skills | Existing T-03 found 99 skills across project/global/Antigravity/plugin scopes; workspace `AGENTS.md` rules are already used | **Implemented in existing app; not expanded here.** Full Antigravity rule-precedence parity was not re-audited. |
| Agents and specialists | Isolated delegated agents, scoped tools, results returned to the primary agent | Persistent child agents and visible progress/recovery are exercised in T-04, T-06 and T-15 | **Partial.** A shared-board swarm, dynamic workflow engine, and independent local-model reviewer are not established by these tests. |
| MCP and integrations | Discover schemas, connect local STDIO/remote HTTP servers, execute through permission controls | Existing integration discovery and plugin UI passed T-07/T-08; this local fallback does not call MCP tools | **Existing integrations verified; local fallback is workspace-only.** |
| Hooks | Deterministic pre/post tool and session lifecycle checks | No general `PreToolUse`/`PostToolUse` hook registry was found during the scoped code search | **Missing as a general feature.** Verification and safety are currently implemented in specific backend workflows. |
| Permissions | Action/target rules, approval gates, least privilege, denial precedence | T-17 rejected shell/arbitrary tools, rejected malformed/extra fields, blocked workspace traversal, required a one-time edit approval, and proved cancellation leaves the file unchanged | **Verified for the local JSON fallback.** It allows only list/read/search/exact edit; arbitrary shell, file creation and MCP are excluded. |
| Context and recovery | Relevant files, bounded context, task checkpoints, session recovery | `/api/show` metadata is used for context bounds; Ollama context defaults to 4K unless configured; T-15 covers timeout, disconnect, restart state and child recovery | **Partial.** Synthetic fallback activity is in-memory and not restored after app restart. |
| Planning, artifacts, verification | Reviewable plans/diffs, test output, screenshots and evidence-based final status | T-05, T-06, T-15, `npm run verify`, and the isolated local verification command passed; reviewer attention remains an attention-needed result | **Verified for these flows.** The disposable proof is not a production build/test run performed by the model. |
| Chat and transparency | Live progress, tool cards, approvals, errors, final results in simple and technical views | T-06 screenshot audit passed light/dark with zero console errors; fallback tools emit activity cards; model progress is surfaced | **Partial.** Fallback tool activity currently persists only in renderer memory. |
| Application launch | Real app interaction and visual inspection | Full Electron UI E2E launched a fresh app and passed; normal `npm start` was also launched and remained active during this check | **Launch verified.** This session's desktop-automation helper was unavailable, so the UI screenshot evidence is from the automated Electron audit, not a manual click-through. |

## Ollama and model findings

- Ollama was installed and the running local API exposed five model tags: `qwen3-coder:30b`, `devstral:24b`, `qwen3:8b`, `qwen3:1.7b`, and `qwen2.5-coder:3b`.
- `/api/show` reported the `tools` capability for the installed models. A direct `qwen3:8b` API request also returned a real native tool-call object. Only that model completed the full bridge task in this report.
- The real proof used `ollama/qwen3:8b`, disabled automatic failover, removed cloud-provider keys from the test process, and used a temporary workspace/profile. It changed one file and ran one project verification script. No cloud model was used.
- The bridge's existing startup sync refreshed the installed OpenCode user config at `%USERPROFILE%\.config\opencode\opencode.json` with the five discovered Ollama models. A metadata-only check found no provider API keys in that file. The repeatable proof script now imports the bridge after setting its temporary profile so future runs keep that registry sync isolated.
- The completed run returned `LOCAL_AGENT_FIXTURE_VERIFIED`; Gravity independently reread the file and the harness reran the fixture verification after the chat returned.
- This model generated at roughly 3.7–3.9 tokens/second in the observed run. The first reply and tool cycle were noticeably slower than the direct API call because the bridge supplies tools and conversation context. The longer Ollama timeout policy prevents a fast timeout from being mistaken for a failed task, but user-facing wait messaging should keep stating elapsed time and current activity.
- Prior Ollama logs included HTTP 499/client-closed messages during model loading. In this run, Ollama logs showed `/api/tags` returning HTTP 200 while generation was active, and the agent completed; no service crash was demonstrated. An unprivileged diagnostic probe timed out during inference, so it is not treated as proof that Ollama stopped. Service startup/recovery is implemented in the model picker, but this run did not force-stop the already running Ollama service to test the cold-start button.
- Some models may return tool-call-shaped JSON as normal text. Gravity now accepts only a strict schema and safe workspace-tool allowlist. Malformed JSON, arbitrary commands, extra arguments, path traversal, and unapproved edits are not executed. Tool results are sent back to the local model for continuation. The safe fallback itself cannot run shell commands; a model that lacks native terminal tools can read/search/edit (with approval) but cannot run arbitrary project tests through that fallback.

## Changes made

- Added live Ollama host normalization, `/api/show` capability inspection/caching, context-limit reporting, friendlier connection errors, and a Start/Reconnect path for a local Ollama service.
- Kept a selected Ollama conversation offline during automatic failover: recovery candidates are installed Ollama models only; no Google/OpenCode cloud candidate receives that request.
- Added a provider-independent local structured-tool fallback with strict schemas, a workspace boundary, blocked sensitive/internal folders, safe read/list/search actions, exact one-match edits, and one-time approval.
- Returned safe tool results to the selected local model so it can continue the request, with cancellation and an eight-action fallback ceiling.
- Passed the confirmed workspace path through orchestrated and child-session calls; rendered fallback activity and one-time approvals in the existing chat.
- Added `scripts/verify_local_agent_compat.mjs` for a repeatable real-model proof using a disposable workspace and no cloud credentials.

Files changed:

- `electron/localToolFallback.cjs`
- `electron/ollamaManager.cjs`
- `electron/opencodeBridge.cjs`
- `electron/orchestrator.cjs`
- `electron/main.cjs`
- `electron/preload.cjs`
- `src/App.tsx`
- `src/components/ChatCanvas.tsx`
- `src/components/ModelPickerModal.tsx`
- `src/types.ts`
- `scripts/run_regression_suite.mjs`
- `scripts/verify_local_agent_compat.mjs`
- `docs/parity/FEATURE_PARITY_MATRIX.md`
- `data/parity-matrix.json`
- this report

## Verification evidence

| Check | Result |
|---|---|
| `npm.cmd run verify` | Passed: `tsc --noEmit` and Vite production build, exit 0. |
| `node scripts/run_regression_suite.mjs` | Passed: 18 passed, 0 failed, 0 skipped. Includes T-17 schema/allowlist/boundary/approval/cancel/continuation checks and T-18 offline-only failover. |
| T-05 live Plan/Build/Verify/Review | Final run passed with reviewer PASS in 100 seconds; an earlier live run returned NEEDS_ATTENTION and was accurately shown as needing attention. |
| T-15 recovery/reviewer/disconnect/timeout tests | Passed: timeout guidance, provider disconnect, review failure state, child progress and restart interruption. These are integration/regression simulations, not a forced live Ollama outage. |
| T-06 Electron visual audit | Passed: light/dark UI; `console.json` was empty; composer fit at 362px; local provider health, model error details, activities and right-panel checks passed. Screenshots `.audit/18-model-recovery-light.png` and `.audit/19-model-recovery-dark.png` were inspected. |
| Actual local model task | Passed: `qwen3:8b`, 9 activity entries, edit + command + read-back + final answer; 8m18s; no cloud failover. Saved evidence: `%TEMP%\gravity-local-agent-proof-oV7Bik\result.json`. |
| Normal app start | `npm.cmd start` launched and the process remained active during the check. The test suite also launched a fresh Electron instance for T-06. |
| Git checkpoint/state | Created checkpoint branch `codex/checkpoint-local-agent-compat-20261219` and work branch `codex/local-agent-compat-20261219`. Both start at existing commit `04ea5a2`; `master` was not reset or rewritten. |

## Remaining limitations and risks

1. Only `qwen3:8b` completed a real model-driven task. The other four installed models need separate real tool-use runs before their execution quality can be claimed.
2. The real local task took about eight minutes and repeated work once. Smaller local models can be slow or inefficient even when the transport remains healthy.
3. The raw JSON fallback was exercised using deterministic regression fixtures, not a real model that emitted raw JSON. It supports only workspace list/read/search and exact edit; the model cannot use this path to run arbitrary commands or MCP tools.
4. Cancellation, timeout, provider disconnect, review failure, failover, and restart recovery passed regression coverage, but a live Ollama process was not intentionally killed during the successful model run.
5. The new one-time fallback activity is visible in chat but is held in renderer memory; it is not yet persisted across a full app restart.
6. The local Ollama start/reconnect button was not cold-started during this run because the service was already available. Port-conflict and cold-start cases remain to be tested on this machine.
7. General Antigravity-style hooks and a shared-board swarm/dynamic-workflow system were not implemented as part of this compatibility stage.

## Recommended next work

1. Run separate short real tasks against `qwen3:1.7b` and `qwen2.5-coder:3b` to determine which require the JSON fallback; record latency and exact tool activity.
2. Persist local fallback activity with the conversation so closing/restarting the app does not erase the explanation of what was done.
3. Add a narrow, permission-checked project verification tool for fallback-only models instead of allowing model-generated shell commands.
4. Add a non-destructive cold-start/port-conflict test for the Ollama Start/Reconnect path.
5. Consider a generic deterministic hook layer only after this local tool loop is stable; keep permission decisions in the backend.
