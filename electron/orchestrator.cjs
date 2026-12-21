const fs = require('fs');
const path = require('path');
const { extractAssistantText } = require('./opencodeBridge.cjs');
const verifier = require('./verifier.cjs');
const integrations = require('./integrations.cjs');
const { classifyIntent, isExplicitReadOnlyPrompt: _isExplicitReadOnly } = require('./intentClassifier.cjs');
const { evaluatePermission, isSensitivePath } = require('./permissionPolicy.cjs');
const { runPreActionHooks, runPostActionHooks, runStopHooks } = require('./hooksEngine.cjs');
const {
  gatherRelevantContext,
  buildCompactContextFromGathered,
  resolveProgressiveSkills,
  buildProgressiveSkillContext,
  extractMentionedFiles
} = require('./contextEngine.cjs');
const { selectAutoAgent } = require('./agentRouter.cjs');
const fileSafetyGuard = require('./fileSafetyGuard.cjs');

function isValidExplicitModel(key) {
  const s = String(key || '').trim();
  return Boolean(s && s !== 'auto' && s !== 'gravity/auto');
}

function resolveRoleModel(configured, activeModel, agentModel, fallback) {
  if (isValidExplicitModel(configured)) return String(configured).trim();
  if (isValidExplicitModel(activeModel)) return String(activeModel).trim();
  if (isValidExplicitModel(agentModel)) return String(agentModel).trim();
  if (isValidExplicitModel(fallback)) return String(fallback).trim();
  return '';
}

function parseConnectedMcpsFromSummary(summaryText) {
  const m = String(summaryText || '').match(/Connected right now in chat:\s*([^\n.]+)/i);
  if (!m || !m[1]) return [];
  return m[1]
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function buildFailureSignature(verification) {
  if (!verification || verification.ok) return '';
  const failed = (verification.checks || []).filter((c) => !c.ok);
  if (failed.length === 0) return String(verification.summary || 'unknown').slice(0, 120);
  return failed
    .map((c) => `${c.name}:${String(c.output || '').split(/\r?\n/).find((l) => l.trim()) || ''}`)
    .join('|')
    .slice(0, 180);
}

function normalizeDir(p) {
  return path.resolve(String(p || '')).toLowerCase();
}

function belongsToProject(record, projectDir) {
  if (!projectDir) return true;
  if (!record || !record.projectDir) return true;
  const target = normalizeDir(projectDir);
  const recDir = normalizeDir(record.projectDir);
  if (recDir === target) return true;
  const wtPrefix = normalizeDir(path.join(projectDir, '.gravity-worktrees')) + path.sep;
  return recDir.startsWith(wtPrefix);
}

function classifyReviewResult(reviewResult, verificationPassed = true) {
  const text = String(reviewResult?.fullOutput || '').trim();
  if (!verificationPassed) return { verdict: 'NEEDS_ATTENTION', passed: false, explicitFix: false, summary: 'The verification checks still report issues.' };
  if (reviewResult?.status !== 'done' || !text || /\(No text output\)/i.test(text)) {
    return { verdict: 'NEEDS_ATTENTION', passed: false, explicitFix: false, summary: String(reviewResult?.error || text || 'The reviewer did not return a usable report.').slice(0, 1000) };
  }
  if (/VERDICT:\s*FIX_REQUIRED\b/i.test(text)) return { verdict: 'FIX_REQUIRED', passed: false, explicitFix: true, summary: 'The independent reviewer found changes that need repair.' };
  if (/VERDICT:\s*PASS\b/i.test(text)) return { verdict: 'PASS', passed: true, explicitFix: false, summary: 'The independent reviewer found no blocking issues.' };
  return { verdict: 'NEEDS_ATTENTION', passed: false, explicitFix: false, summary: 'The reviewer did not return a clear PASS or FIX_REQUIRED result.' };
}

const DESTRUCTIVE_PATTERN =
  /\b(rm\s+-rf|remove-item.*-recurse|rmdir\s+\/s|del\s+\/s|format\s+|git\s+push\s+--force|git\s+reset\s+--hard|drop\s+table|truncate\s+table)\b/i;

const ANTIGRAVITY_STYLE_GUIDE = [
  `[Antigravity Response Style — Follow Carefully]:`,
  `- Be warm, clear, transparent, and easy to understand for a non-technical creator.`,
  `- Lead with a crisp 1-2 sentence executive summary of the verified outcome or answer.`,
  `- Organize details into clean, scannable Markdown headings and concise bullet points with exact file/repo names in backticks.`,
  `- Clearly separate: (1) Verified findings backed by real tool outputs, (2) Unknowns / items not accessible, and (3) Recommended next steps.`,
  `- Never fabricate command outputs, claim code edits when no files were edited, or report checks/builds that did not actually run.`
].join('\n');

const AUTONOMOUS_EXECUTION_MANDATE = [
  `[AUTONOMOUS EXECUTION MANDATE — CRITICAL]:`,
  `- You are an autonomous execution agent inside Gravity Studio with REAL filesystem, search, terminal, and MCP tools directly attached to the workspace.`,
  `- For ANY actionable task, IMMEDIATELY execute the edits and commands yourself using your real tools.`,
  `- NEVER tell the user to run \`write\`, \`edit\`, \`patch\`, \`bash\`, or \`read\` tools manually.`,
  `- NEVER tell the user to type \`/commands\` (like /browser, /review, /plan) or run a skill manually.`,
  `- NEVER hand back a DIY action plan for the user to follow when you can do the work directly.`,
  `- Any skills listed under [Active In-Work Skills] are YOUR internal instructions to execute automatically — never ask the user to invoke them.`,
  `- When finished, report what YOU actually changed and verified in calm, plain English for a non-technical creator.`
].join('\n');

const SAFE_EDIT_MANDATE = [
  `[SAFE EDIT & INTEGRITY RULES — MANDATORY]:`,
  `- NEVER use \`write\` to overwrite an existing file larger than 80 lines after an \`edit\` fails — re-read the exact lines around your target and retry smaller targeted \`edit\` calls.`,
  `- NEVER drop unrelated imports, classes, or functions when editing one section of a multi-class or large file.`,
  `- STRICT SCOPE CONTROL: Edit ONLY the files directly required by the user's request. If running tests or checks reveals pre-existing failures in unrelated files that the user did not ask to modify, DO NOT edit those unrelated files — report them honestly in your summary instead.`,
  `- For Python projects, use the project's \`.venv\` Python if present and verify real imports/tests rather than relying on \`py_compile\` alone.`,
  `- NEVER run a build or packaging script (such as PyInstaller, \`build_vox.bat\`, or \`npm run build\`) if an edit failed or a verification check failed.`
].join('\n');

function buildScopeGuardNote(userPrompt, mentionedFiles = []) {
  const prompt = String(userPrompt || '');
  const targets = Array.from(
    new Set(
      (Array.isArray(mentionedFiles) ? mentionedFiles : [])
        .map((f) => String(f || '').trim().replace(/\\/g, '/'))
        .filter((f) => f && !f.startsWith('http') && !/^[a-z]+:\/\//i.test(f))
    )
  ).slice(0, 3);
  if (targets.length === 0 || targets.length > 2) return '';
  const asksBroadFix = /\b(fix\s+(?:all|every|the\s+tests?|failing\s+tests?|other\s+files?)|refactor|across\s+(?:the\s+)?(?:app|codebase|project|multiple\s+files)|npm\s+test\b|tests?\s+pass(?:es|ing)?\b|so\s+(?:npm\s+)?tests?\s+pass|and\s+(?:fix|update)\s+(?:tests?|everything))\b/i.test(prompt);
  if (asksBroadFix) return '';
  return [
    `[STRICT REQUEST SCOPE]:`,
    `The user asked to modify ONLY ${targets.join(', ')}.`,
    `Do NOT edit any other file, even if unrelated pre-existing tests fail; note pre-existing test failures in your reply instead.`
  ].join(' ');
}

function classifyUserIntent(userPrompt, opts = {}) {
  const res = classifyIntent(userPrompt, opts);
  return res.readOnly ? 'question' : 'task';
}

function isExplicitReadOnlyPrompt(userPrompt) {
  return _isExplicitReadOnly(userPrompt);
}

function looksLikeManualDelegation(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (
    /\buse\s+(?:the\s+)?(?:`?(?:write|edit|bash|read|patch|grep|glob)`?\s+tool|write\s+to\s+create|browser\s+visual\s+qa(?:\s+skill)?)\b/i.test(
      raw
    )
  ) {
    return true;
  }
  if (
    /\b(?:you\s+(?:can|should|need\s+to|will\s+need\s+to)\s+(?:run|use|type|invoke|execute)\s+(?:the\s+)?(?:`?\/[a-z]+`?|[\w\s-]{2,30}\s+skill|command))\b/i.test(
      raw
    )
  ) {
    return true;
  }
  if (
    /\b(?:action\s+plan\s*:[\s\S]{0,200}\b(?:use\s+write|use\s+edit|use\s+bash|run\s+\/))\b/i.test(
      raw
    )
  ) {
    return true;
  }
  return false;
}

function hasToolParts(assistantMsg) {
  return Boolean(
    assistantMsg &&
      Array.isArray(assistantMsg.content) &&
      assistantMsg.content.some((p) => p.type === 'tool')
  );
}

function isDestructivePermission(perm) {
  const hay = [
    perm?.title || '',
    perm?.type || '',
    Array.isArray(perm?.pattern) ? perm.pattern.join(' ') : perm?.pattern || '',
    JSON.stringify(perm?.metadata || {})
  ].join(' ');
  return DESTRUCTIVE_PATTERN.test(hay);
}

function isTransientTeamError(report) {
  const txt = `${report?.error || ''} ${report?.fullOutput || ''} ${report?.summary || ''}`;
  return /\b(429|503|rate.?limit|quota|resource[_\s-]?exhausted|busy|overloaded|timed?\s*out|timeout|stopped making progress)\b/i.test(txt);
}

function pickDiverseHelperModels(count, primaryModel, { allowPaidModels = false, networkPreference = 'either' } = {}) {
  if (networkPreference === 'offline' || String(primaryModel || '').startsWith('ollama/')) {
    return Array.from({ length: count }, () => primaryModel);
  }
  const freePool = [
    primaryModel,
    'google/gemini-3-flash-preview',
    'google/gemini-3.5-flash-lite',
    'opencode/subq-savant-1.4-free',
    'opencode/deepseek-v4.1-flash-free',
    'opencode/mimo-v2.6-flash-free',
    'opencode/muse-ember-1.1-free'
  ].filter((m) => m && (allowPaidModels || !/gemini-4-neon|gemini-4-carbon|big-pickle/i.test(m)));
  const unique = Array.from(new Set(freePool));
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(unique[i % unique.length]);
  }
  return out;
}

/**
 * Resilient Max Team helper runner:
 * - Caps concurrency (default 2) with launch stagger (350ms) to reduce free-tier 429 spikes.
 * - Spreads helpers across distinct healthy free models when possible.
 * - Automatically degrades to sequential mode (concurrency = 1) if any helper hits a 429/503/busy error.
 * - Retries transient failures once sequentially on a fallback model.
 * - Preserves partial results honestly and reports exact succeeded/failed counts.
 */
async function runParallelTeamHelpers(specs, {
  runOne,
  maxConcurrency = 2,
  staggerMs = 350,
  fallbackModels = [],
  allowPaidModels = false,
  networkPreference = 'either',
  isCancelled = () => false,
  onProgress = null
} = {}) {
  const results = new Array(specs.length).fill(null);
  let degradedToSequential = false;
  let nextIdx = 0;
  let activeCount = 0;
  let retriedCount = 0;

  const isHealthyFallback = (excludeModel) => {
    if (networkPreference === 'offline') return excludeModel;
    const pool = [...fallbackModels, 'google/gemini-3.5-flash-lite', 'opencode/subq-savant-1.4-free', 'opencode/deepseek-v4.1-flash-free']
      .filter((m) => m && m !== excludeModel && (allowPaidModels || !/gemini-4-neon|gemini-4-carbon|big-pickle/i.test(m)));
    return pool[0] || excludeModel;
  };

  const launchNext = async () => {
    while (nextIdx < specs.length && !isCancelled()) {
      const cap = degradedToSequential ? 1 : Math.max(1, maxConcurrency);
      if (activeCount >= cap) {
        await new Promise((r) => setTimeout(r, 80));
        continue;
      }
      const idx = nextIdx++;
      const spec = specs[idx];
      activeCount++;
      if (idx > 0 && staggerMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(staggerMs, 600)));
      }
      const taskPromise = (async () => {
        try {
          if (typeof onProgress === 'function') {
            onProgress({ phase: 'start', index: idx, total: specs.length, agentName: spec.agentName, degradedToSequential });
          }
          let rep = await runOne(spec, spec.model);
          if (rep && rep.status !== 'done' && !isCancelled() && isTransientTeamError(rep)) {
            degradedToSequential = true;
            retriedCount++;
            const retryModel = isHealthyFallback(rep.model || spec.model);
            if (typeof onProgress === 'function') {
              onProgress({ phase: 'retry_sequential', index: idx, total: specs.length, agentName: spec.agentName, model: retryModel, degradedToSequential: true });
            }
            rep = await runOne({ ...spec, isRetry: true }, retryModel);
          }
          results[idx] = rep;
          if (typeof onProgress === 'function') {
            onProgress({ phase: 'finish', index: idx, total: specs.length, agentName: spec.agentName, status: rep?.status || 'error', degradedToSequential });
          }
        } catch (err) {
          results[idx] = {
            agentName: spec.agentName,
            role: spec.role,
            model: spec.model,
            status: 'error',
            error: err?.message || String(err),
            fullOutput: `Error: ${err?.message || String(err)}`
          };
        } finally {
          activeCount--;
        }
      })();
      if (degradedToSequential) {
        await taskPromise;
      } else {
        // Track non-blocking launch
        launchPromises.push(taskPromise);
      }
    }
  };
  const launchPromises = [];
  await launchNext();
  await Promise.all(launchPromises);

  const succeeded = results.filter((r) => r && r.status === 'done' && !/^Error:/i.test(String(r.fullOutput || '').trim()));
  const failed = results.filter((r) => !r || r.status !== 'done' || /^Error:/i.test(String(r.fullOutput || '').trim()));
  return {
    reports: results.filter(Boolean),
    succeeded,
    failed,
    degradedToSequential,
    retriedCount,
    executionMode: degradedToSequential ? 'degraded-sequential' : 'parallel'
  };
}

function formatTeamFindingsForPlanner(teamResult) {
  if (!teamResult || !Array.isArray(teamResult.reports) || teamResult.reports.length === 0) return '';
  const total = teamResult.reports.length;
  const okCount = teamResult.succeeded.length;
  const failedNames = teamResult.failed.map((r) => r?.agentName || 'Helper').filter(Boolean);
  const header = [
    `[Parallel Team Findings — ${okCount}/${total} helpers completed, mode: ${teamResult.executionMode}${teamResult.retriedCount ? `, sequential retries: ${teamResult.retriedCount}` : ''}]`,
    failedNames.length > 0 ? `Unavailable helpers (continue safely with completed findings): ${failedNames.join(', ')}.` : '',
    `Conflict Resolution Instruction: If helper reports contain conflicting recommendations, explicitly weigh both, state your chosen approach, and keep edits minimal and safe.`
  ].filter(Boolean).join('\n');
  if (okCount === 0) return '';
  const body = teamResult.succeeded
    .map((r) => `## ${r.agentName} (${r.model || 'model'})\n${String(r.fullOutput || '').trim()}`)
    .join('\n\n')
    .slice(0, 5200);
  return `\n\n${header}\n\n${body}`;
}

function parseChecklistFromPlan(planText) {
  const lines = String(planText || '').split(/\r?\n/);
  const items = [];
  let inChecklist = false;
  for (const line of lines) {
    if (/^#*\s*CHECKLIST\b/i.test(line.trim())) {
      inChecklist = true;
      continue;
    }
    if (inChecklist) {
      const m = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.+)$/);
      if (m && m[1].trim()) {
        items.push(m[1].trim().replace(/^\[[ xX]?\]\s*/, '').slice(0, 72));
      } else if (/^#+\s+/.test(line.trim()) && items.length > 0) {
        break;
      }
    }
  }
  if (items.length >= 2) return items.slice(0, 6);
  return [
    'Investigate files & plan approach',
    'Implement changes accurately',
    'Verification gate & full-diff review'
  ];
}

function buildSkillContext(skills) {
  if (!Array.isArray(skills) || skills.length === 0) return '';
  return (
    '\n\n[Active In-Work Skills — follow these instructions carefully]:\n' +
    skills
      .map((s) => `### Skill: ${s.name} (${s.slug})\n${String(s.instructions || '').slice(0, 4000)}`)
      .join('\n\n')
  );
}

function buildRepoContext(projectDir) {
  const repo = verifier.getRepoMap(projectDir, 55);
  const parts = [];
  if (repo.files.length > 0) {
    parts.push(`[Workspace Repo Map (${repo.files.length} files)]:\n${repo.files.join('\n')}`);
  }
  if (repo.memory) {
    parts.push(`[PROJECT_MEMORY.md]:\n${repo.memory}`);
  }
  return parts.length > 0 ? '\n\n' + parts.join('\n\n') : '';
}

class GravityOrchestrator {
  constructor({ bridge, store, onEvent }) {
    this.bridge = bridge;
    this.store = store;
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this.sideAgents = this.store.loadSideAgents();
    this.runHistory = typeof this.store.loadOrchestrationRuns === 'function'
      ? this.store.loadOrchestrationRuns()
      : [];
    const now = Date.now();
    let recoveredSideAgents = false;
    this.sideAgents = this.sideAgents.map((agent) => {
      if (!agent || agent.status !== 'running') return agent;
      recoveredSideAgents = true;
      return {
        ...agent,
        status: 'interrupted',
        summary: 'Gravity Studio closed before this agent finished. Review its completed activity before continuing.',
        activities: (agent.activities || []).map((activity) =>
          activity.status === 'running' ? { ...activity, status: 'interrupted', updatedAt: now, completedAt: now } : activity
        ),
        completedAt: now
      };
    });
    if (recoveredSideAgents) this.store.saveSideAgents(this.sideAgents);
    let recoveredRuns = false;
    this.runHistory = this.runHistory.map((run) => {
      if (!run || !run.runId || run.completedAt || ['done', 'done_with_issues', 'error', 'cancelled', 'interrupted'].includes(run.stage)) {
        return run;
      }
      recoveredRuns = true;
      return {
        ...run,
        stage: 'interrupted',
        focusText: 'Gravity Studio closed before this task finished. Completed changes are preserved; review them before continuing.',
        steps: (run.steps || []).map((step) =>
          step.status === 'in_progress' ? { ...step, status: 'interrupted' } : step
        ),
        completedAt: now
      };
    });
    if (recoveredRuns && typeof this.store.saveOrchestrationRuns === 'function') {
      this.store.saveOrchestrationRuns(this.runHistory);
    }
    this.activeRuns = new Map();
    this.approvalWaiters = new Map();
    this.runningSideAgents = new Map();
    this.permissionPolicyBySession = new Map();
    this.activePermissionPolicy = 'auto';
    this.lastRoutedAgentBySession = new Map();
  }

  getPermissionPolicyForSession(sessionID) {
    if (sessionID && this.permissionPolicyBySession.has(sessionID)) {
      return this.permissionPolicyBySession.get(sessionID);
    }
    return this.activePermissionPolicy || 'auto';
  }

  persistRunStatus(status) {
    if (!status?.runId) return status;
    if (typeof this.store.upsertOrchestrationRun === 'function') {
      this.store.upsertOrchestrationRun(status);
    }
    const index = this.runHistory.findIndex((run) => run.runId === status.runId);
    if (index < 0) this.runHistory.unshift(status);
    else this.runHistory[index] = { ...this.runHistory[index], ...status };
    this.runHistory = this.runHistory.slice(0, 100);
    return status;
  }

  listOrchestrationRuns(projectDir) {
    return this.runHistory.filter((run) => !projectDir || belongsToProject(run, projectDir));
  }

  emit(payload) {
    this.onEvent(payload);
  }

  listSideAgents(projectDir) {
    if (!projectDir) return this.sideAgents;
    return this.sideAgents.filter((a) => belongsToProject(a, projectDir));
  }

  clearSideAgents(projectDir) {
    if (!projectDir) {
      this.sideAgents = [];
    } else {
      this.sideAgents = this.sideAgents.filter((a) => !belongsToProject(a, projectDir));
    }
    this.store.saveSideAgents(this.sideAgents);
    return this.listSideAgents(projectDir);
  }

  stopSideAgent(sideAgentId) {
    const existing = this.sideAgents.find((a) => a.id === sideAgentId);
    const ctrl = this.runningSideAgents.get(sideAgentId);
    if (ctrl) {
      ctrl.cancelled = true;
    }
    const sid = ctrl?.sessionID || existing?.sessionID;
    if (sid) {
      this.bridge.interruptSession(sid).catch(() => {});
    }
    if (existing && existing.status === 'running') {
      const prevTurns = Array.isArray(existing.turns) ? existing.turns : [];
      const stoppedTurns =
        prevTurns.length > 0 && prevTurns[prevTurns.length - 1]?.role === 'user'
          ? [...prevTurns, { role: 'assistant', text: 'Stopped by user.', createdAt: Date.now() }]
          : prevTurns;
      this.upsertSideAgent({
        id: sideAgentId,
        status: 'cancelled',
        summary: 'Stopped by user',
        ...(stoppedTurns.length > 0 ? { turns: stoppedTurns } : {}),
        completedAt: Date.now()
      });
    }
    return { ok: true };
  }

  upsertSideAgent(record) {
    const idx = this.sideAgents.findIndex((a) => a.id === record.id);
    if (idx === -1) {
      this.sideAgents.unshift(record);
      if (this.sideAgents.length > 50) this.sideAgents.pop();
    } else {
      this.sideAgents[idx] = { ...this.sideAgents[idx], ...record };
    }
    const saved = this.sideAgents[idx === -1 ? 0 : idx];
    this.store.saveSideAgents(this.sideAgents);
    this.emit({ type: 'side-agent-updated', sideAgent: saved });
    return saved;
  }

  async enforcePermissionPreset(sessionID, permissions, preset, projectDir = '') {
    if (!Array.isArray(permissions) || permissions.length === 0) return;
    const effectivePreset = preset || this.getPermissionPolicyForSession(sessionID);
    const activeRun =
      this.activeRuns.size > 0
        ? Array.from(this.activeRuns.values()).find((r) => r.sessionID === sessionID || r.childSessionIDs?.has(sessionID))
        : null;
    const resolvedDir = projectDir || activeRun?.projectDir || '';

    for (const perm of permissions) {
      try {
        const pre = await runPreActionHooks({
          action: perm?.type || 'tool',
          permission: perm,
          projectDir: resolvedDir,
          preset: effectivePreset
        });
        if (activeRun && Array.isArray(pre.hookLogs)) {
          for (const hl of pre.hookLogs) {
            const tag = `${hl.hook}:${hl.decision}`;
            if (!activeRun.hooksTriggered.includes(tag)) {
              activeRun.hooksTriggered.push(tag);
              if (activeRun.hooksTriggered.length > 12) activeRun.hooksTriggered.shift();
            }
          }
        }
        if (pre.decision === 'deny') {
          await this.bridge.replyPermission(sessionID, perm.id, 'reject', pre.reason || 'Blocked by Gravity Studio safety policy.');
          this.emit({
            type: 'permission-policy-notice',
            sessionID,
            decision: 'deny',
            category: pre.category,
            title: perm?.title || perm?.type || 'Action',
            reason: pre.reason
          });
        } else if (pre.decision === 'allow') {
          await this.bridge.replyPermission(sessionID, perm.id, 'once');
        }
        // 'ask' leaves the permission pending for explicit user approval in chat
      } catch {
        // Fallback: preserve conservative behavior on unexpected errors
        if (effectivePreset === 'turbo' && !isDestructivePermission(perm)) {
          try { await this.bridge.replyPermission(sessionID, perm.id, 'once'); } catch {}
        }
      }
    }
  }

  resolvePlanApproval(runId, decision) {
    const waiter = this.approvalWaiters.get(runId);
    if (waiter) {
      this.approvalWaiters.delete(runId);
      waiter.resolve(decision);
      return true;
    }
    return false;
  }

  cancelRun(runId) {
    const run = this.activeRuns.get(runId);
    if (run) {
      run.cancelled = true;
      this.resolvePlanApproval(runId, { approved: false, cancelled: true });
      if (run.sessionID) {
        this.bridge.interruptSession(run.sessionID).catch(() => {});
      }
      if (run.childSessionIDs) {
        for (const childSid of run.childSessionIDs) {
          this.bridge.interruptSession(childSid).catch(() => {});
        }
      }
      if (run.sideAgentIds) {
        for (const saId of run.sideAgentIds) {
          const existing = this.sideAgents.find((a) => a.id === saId);
          if (existing && existing.status === 'running') {
            this.upsertSideAgent({
              id: saId,
              status: 'cancelled',
              summary: 'Stopped by user',
              completedAt: Date.now()
            });
          }
        }
      }
      const nextSteps = Array.isArray(run.steps)
        ? run.steps.map((s) => (s.status === 'in_progress' ? { ...s, status: 'cancelled' } : s))
        : [];
      run.steps = nextSteps;
      const status = this.persistRunStatus({
          runId,
          sessionID: run.sessionID,
          projectDir: run.projectDir,
          userPrompt: run.userPrompt,
          mode: run.mode,
          effort: run.effort,
          permissionPreset: run.permissionPreset,
          stage: 'cancelled',
          focusText: 'Stopped by user',
          steps: nextSteps,
          activeSkills: run.activeSkillChips,
          autoRoutedAgent: run.autoRoutedAgent,
          reviewVerdict: run.reviewVerdict,
          reviewSummary: run.reviewSummary,
          verificationSummary: run.verificationSummary,
          startedAt: run.startedAt,
          completedAt: Date.now()
      });
      this.emit({ type: 'orchestration-status', status });
      return true;
    }
    return false;
  }

  async runChildAgent({
    parentSessionID,
    projectDir,
    worktreePath = null,
    cwd = null,
    role,
    agentName,
    model,
    prompt,
    displayPrompt,
    autoFailover = true,
    timeoutMs = null,
    networkPreference = null,
    allowPaidModels = null,
    onModelChange = null,
    runState = null,
    ephemeral = false
  }) {
    if (runState?.cancelled) {
      return {
        id: `sa-cancelled-${Date.now()}`,
        parentSessionID,
        projectDir,
        worktreePath: worktreePath || null,
        role,
        agentName,
        model,
        status: 'cancelled',
        prompt: displayPrompt || prompt,
        summary: 'Stopped by user',
        fullOutput: '',
        createdAt: Date.now(),
        startedAt: Date.now(),
        completedAt: Date.now()
      };
    }

    const id = `sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const userMsgText = displayPrompt || prompt;
    const initialTurns = [{ role: 'user', text: userMsgText, createdAt: Date.now() }];
    const saCtrl = { cancelled: false, sessionID: null };
    this.runningSideAgents.set(id, saCtrl);
    runState?.sideAgentIds?.add(id);
    this.upsertSideAgent({
      id,
      parentSessionID,
      projectDir,
      worktreePath: worktreePath || null,
      sessionID: null,
      role,
      agentName,
      model,
      status: 'running',
      prompt: userMsgText,
      summary: 'Working...',
      fullOutput: '',
      turns: initialTurns,
      createdAt: Date.now(),
      startedAt: Date.now(),
      activities: [],
      lastActivityAt: Date.now(),
      completedAt: null
    });

    let createdChildSessionId = null;
    try {
      const childSession = await this.bridge.createSession({
        title: `${agentName}: ${userMsgText.slice(0, 32)}`,
        parentID: parentSessionID,
        directory: cwd || worktreePath || projectDir,
        model
      });
      createdChildSessionId = childSession.id;
      saCtrl.sessionID = childSession.id;
      runState?.childSessionIDs?.add(childSession.id);
      this.upsertSideAgent({ id, sessionID: childSession.id });

      if (runState?.cancelled || saCtrl.cancelled) {
        this.bridge.interruptSession(childSession.id).catch(() => {});
        return this.upsertSideAgent({
          id,
          sessionID: childSession.id,
          status: 'cancelled',
          summary: 'Stopped by user',
          turns: [...initialTurns, { role: 'assistant', text: 'Stopped by user.', createdAt: Date.now() }],
          completedAt: Date.now()
        });
      }

      const res = await this.bridge.sendPromptAndWait({
        sessionID: childSession.id,
        text: prompt,
        model,
        workspaceDir: cwd || worktreePath || projectDir,
        autoFailover,
        timeoutMs,
        isChildSession: true,
        emitSessionUpdates: false,
        isCancelled: () => Boolean(runState?.cancelled || saCtrl.cancelled),
        networkPreference: networkPreference || runState?.networkPreference || 'either',
        allowPaidModels: allowPaidModels !== null ? Boolean(allowPaidModels) : Boolean(runState?.allowPaidModels),
        onActivity: (activity) => {
          const current = this.sideAgents.find((item) => item.id === id);
          const previous = Array.isArray(current?.activities) ? current.activities : [];
          const existingIndex = previous.findIndex((item) => item.id === activity.id);
          const activities = [...previous];
          if (existingIndex < 0) activities.push(activity);
          else activities[existingIndex] = { ...activities[existingIndex], ...activity };
          this.upsertSideAgent({
            id,
            activities: activities.slice(-40),
            lastActivityAt: activity.updatedAt || Date.now()
          });
        },
        onProgress: (progress) => {
          this.upsertSideAgent({
            id,
            progress: {
              model: String(progress.model || model),
              elapsedMs: Number(progress.elapsedMs || 0),
              sinceLastProgressMs: Number(progress.sinceLastProgressMs || 0),
              hasOutput: Boolean(progress.hasOutput),
              activeToolCount: Number(progress.activeToolCount || 0),
              maxWaitMs: Number(progress.maxWaitMs || 0),
              idleWaitMs: Number(progress.idleWaitMs || 0)
            },
            lastActivityAt: Date.now()
          });
        },
        onModelChange: (info) => {
          const activeModel = info?.model;
          const previousModel = info?.previousModel;
          if (activeModel && runState?.modelsUsed) runState.modelsUsed.add(activeModel);
          if (activeModel) {
            const updates = { id, model: activeModel, lastActivityAt: Date.now() };
            if (previousModel && previousModel !== activeModel) {
              const current = this.sideAgents.find((item) => item.id === id);
              const activities = Array.isArray(current?.activities) ? current.activities : [];
              const switchActivity = {
                id: `model-switch-${Date.now()}`,
                title: `Switched to ${activeModel.split('/').pop()} after the previous model could not finish`,
                status: 'done',
                technicalDetails: `${previousModel} -> ${activeModel}`,
                startedAt: Date.now(),
                updatedAt: Date.now(),
                completedAt: Date.now()
              };
              updates.activities = [...activities, switchActivity].slice(-40);
            }
            this.upsertSideAgent(updates);
          }
          if (typeof onModelChange === 'function') {
            try { onModelChange(info); } catch {}
          }
        }
      });

      if (runState?.cancelled || saCtrl.cancelled || res.aborted) {
        return this.upsertSideAgent({
          id,
          sessionID: childSession.id,
          status: 'cancelled',
          summary: 'Stopped by user',
          turns: [...initialTurns, { role: 'assistant', text: 'Stopped by user.', createdAt: Date.now() }],
          completedAt: Date.now()
        });
      }

      const responseText = extractAssistantText(res.assistant).trim();
      const failureReason = !res.ok
        ? String(res.error?.message || res.error || 'The agent did not return a usable result.')
        : '';
      const fullOutput = responseText || (failureReason ? `I could not finish this agent task. ${failureReason}` : '(No text output)');
      const summary = fullOutput.replace(/\s+/g, ' ').slice(0, 220);
      const usedModel = res.model ? `${res.model.providerID}/${res.model.id}` : model;

      if (res.metrics && runState?.recordMetrics) runState.recordMetrics(res.metrics);
      return this.upsertSideAgent({
        id,
        sessionID: childSession.id,
        model: usedModel,
        status: res.ok ? 'done' : 'error',
        summary,
        ...(failureReason ? { error: failureReason } : { error: undefined }),
        fullOutput,
        turns: [...initialTurns, { role: 'assistant', text: fullOutput, createdAt: Date.now() }],
        completedAt: Date.now()
      });
    } catch (err) {
      const stopped = Boolean(runState?.cancelled || saCtrl.cancelled);
      const errText = stopped ? 'Stopped by user' : `Error: ${err.message}`;
      return this.upsertSideAgent({
        id,
        status: stopped ? 'cancelled' : 'error',
        summary: stopped ? 'Stopped by user' : err.message,
        ...(!stopped ? { error: err.message } : { error: undefined }),
        fullOutput: errText,
        turns: [...initialTurns, { role: 'assistant', text: errText, createdAt: Date.now() }],
        completedAt: Date.now()
      });
    } finally {
      this.runningSideAgents.delete(id);
      if (ephemeral && createdChildSessionId && typeof this.bridge?.deleteSession === 'function') {
        try {
          await this.bridge.deleteSession(createdChildSessionId);
        } catch {}
      }
    }
  }

  async spawnSideAgent({
    parentSessionID,
    projectDir,
    worktreePath = null,
    role = 'Specialist',
    agentName = 'Side Agent',
    systemPrompt = '',
    model = null,
    prompt,
    autoSkills = true
  }) {
    const execDir = worktreePath || projectDir;
    const state = typeof this.store.getState === 'function' ? this.store.getState() : {};
    const effectiveModel = resolveRoleModel(
      model,
      state?.settings?.orchestrationModels?.planner,
      null,
      'opencode/subq-savant-1.4-free'
    );
    const allProjectSkills = typeof this.store.listSkills === 'function' ? this.store.listSkills(execDir) : [];
    const matched = resolveProgressiveSkills({
      store: this.store,
      userPrompt: prompt,
      projectDir: execDir,
      autoSkills,
      allSkills: allProjectSkills
    });
    const skillText = buildProgressiveSkillContext(matched, allProjectSkills, prompt);
    const gathered = gatherRelevantContext({
      projectDir: execDir,
      userPrompt: prompt,
      modelKey: effectiveModel,
      compact: true
    });
    const mcpContextBlock =
      this.bridge && this.bridge.started
        ? await Promise.race([
            integrations.getPluginChatContextSummary(this.bridge, execDir),
            new Promise((r) => setTimeout(() => r(''), 1000))
          ]).catch(() => '')
        : '';
    const fullPrompt = [
      `[Side Agent Role: ${agentName} (${role})]`,
      systemPrompt ? `Instructions: ${systemPrompt}` : '',
      AUTONOMOUS_EXECUTION_MANDATE,
      ANTIGRAVITY_STYLE_GUIDE,
      mcpContextBlock,
      skillText,
      gathered.contextText,
      `\nTask:\n${prompt}`
    ]
      .filter(Boolean)
      .join('\n');

    return this.runChildAgent({
      parentSessionID,
      projectDir,
      worktreePath,
      cwd: execDir,
      role,
      agentName,
      model: effectiveModel,
      prompt: fullPrompt,
      displayPrompt: prompt,
      autoFailover: true
    });
  }

  async messageSideAgent({ sideAgentId, text }) {
    const existing = this.sideAgents.find((a) => a.id === sideAgentId);
    if (!existing || !existing.sessionID) {
      throw new Error('Side agent session not found');
    }
    const prevTurns =
      Array.isArray(existing.turns) && existing.turns.length > 0
        ? existing.turns
        : [
            { role: 'user', text: existing.prompt, createdAt: existing.createdAt || Date.now() },
            ...(existing.fullOutput
              ? [{ role: 'assistant', text: existing.fullOutput, createdAt: existing.completedAt || Date.now() }]
              : [])
          ];
    const nextTurns = [...prevTurns, { role: 'user', text, createdAt: Date.now() }];
    const saCtrl = { cancelled: false, sessionID: existing.sessionID };
    this.runningSideAgents.set(sideAgentId, saCtrl);

    this.upsertSideAgent({
      id: sideAgentId,
      status: 'running',
      summary: 'Replying to follow-up...',
      turns: nextTurns
    });
    try {
      const res = await this.bridge.sendPromptAndWait({
        sessionID: existing.sessionID,
        text,
        model: existing.model,
        workspaceDir: existing.worktreePath || existing.projectDir || null,
        autoFailover: true,
        isChildSession: true,
        emitSessionUpdates: false,
        isCancelled: () => saCtrl.cancelled,
        onActivity: (activity) => {
          if (saCtrl.cancelled) return;
          const prev = this.sideAgents.find((a) => a.id === sideAgentId) || existing;
          const nextActivities = [...(prev.activities || []).filter((a) => a.id !== activity.id), activity].slice(-40);
          this.upsertSideAgent({
            id: sideAgentId,
            activities: nextActivities,
            currentActivity: activity.title,
            lastActivityAt: Date.now()
          });
        },
        onModelChange: ({ model: activeModel, label }) => {
          this.upsertSideAgent({
            id: sideAgentId,
            model: activeModel,
            currentActivity: `Using ${label || activeModel}`,
            lastActivityAt: Date.now()
          });
        },
        onProgress: (progress) => {
          if (saCtrl.cancelled) return;
          const secs = Math.max(1, Math.round((progress.elapsedMs || 0) / 1000));
          this.upsertSideAgent({
            id: sideAgentId,
            currentActivity: progress.activeToolCount > 0
              ? `Working with ${progress.activeToolCount} active tool${progress.activeToolCount === 1 ? '' : 's'} (${secs}s)`
              : `Waiting for reply (${secs}s)`,
            lastActivityAt: Date.now()
          });
        }
      });
      if (saCtrl.cancelled || res.aborted) {
        const cur = this.sideAgents.find((a) => a.id === sideAgentId) || existing;
        const activities = (cur.activities || []).map((a) =>
          a.status === 'running' ? { ...a, status: 'cancelled', result: 'Stopped by user', completedAt: Date.now() } : a
        );
        return this.upsertSideAgent({
          id: sideAgentId,
          status: 'cancelled',
          summary: 'Stopped by user',
          currentActivity: 'Stopped by user',
          activities,
          turns: [...nextTurns, { role: 'assistant', text: 'Stopped by user.', createdAt: Date.now() }],
          completedAt: Date.now()
        });
      }
      const reply = extractAssistantText(res.assistant) || '(No text output)';
      const combined = existing.fullOutput
        ? `${existing.fullOutput}\n\n---\n**Follow-up:** ${text}\n\n${reply}`
        : reply;
      return this.upsertSideAgent({
        id: sideAgentId,
        status: res.ok ? 'done' : 'error',
        summary: reply.replace(/\s+/g, ' ').slice(0, 180),
        fullOutput: combined,
        currentActivity: res.ok ? 'Completed' : (res.error || 'Failed'),
        error: res.ok ? undefined : (res.error || 'Side agent request failed'),
        turns: [...nextTurns, { role: 'assistant', text: reply, createdAt: Date.now() }],
        completedAt: Date.now()
      });
    } catch (err) {
      const stopped = saCtrl.cancelled;
      const cur = this.sideAgents.find((a) => a.id === sideAgentId) || existing;
      const activities = stopped
        ? (cur.activities || []).map((a) =>
            a.status === 'running' ? { ...a, status: 'cancelled', result: 'Stopped by user', completedAt: Date.now() } : a
          )
        : cur.activities;
      return this.upsertSideAgent({
        id: sideAgentId,
        status: stopped ? 'cancelled' : 'error',
        summary: stopped ? 'Stopped by user' : err.message,
        currentActivity: stopped ? 'Stopped by user' : (err.message || 'Failed'),
        error: stopped ? undefined : (err.message || 'Side agent request failed'),
        activities,
        turns: [
          ...nextTurns,
          { role: 'assistant', text: stopped ? 'Stopped by user.' : `Error: ${err.message}`, createdAt: Date.now() }
        ],
        completedAt: Date.now()
      });
    } finally {
      this.runningSideAgents.delete(sideAgentId);
    }
  }

  resolveSkillsForTurn({ userPrompt, projectDir, explicitSkillSlugs = [], autoSkills = true, allSkills = undefined }) {
    return resolveProgressiveSkills({
      store: this.store,
      userPrompt,
      projectDir,
      explicitSkillSlugs,
      autoSkills,
      allSkills
    });
  }

  async runTask({
    sessionID,
    projectDir,
    userPrompt,
    displayPrompt = null,
    agent,
    model,
    mode = 'orchestrated',
    effort = 'standard',
    permissionPreset = 'auto',
    requirePlanApproval = false,
    grillOnly = false,
    autoSkills = true,
    autoFailover = true,
    explicitSkillSlugs = [],
    files = [],
    screenshotPreview = null,
    orchestrationModels = {},
    autoModelReason = '',
    networkPreference = 'either',
    allowPaidModels = false,
    timeoutMs = null
  }) {
    const runId = `run-${Date.now()}`;
    const earlyRunState = {
      runId,
      sessionID,
      projectDir,
      userPrompt,
      startedAt: Date.now(),
      cancelled: false,
      childSessionIDs: new Set(),
      sideAgentIds: new Set(),
      steps: [],
      mode,
      effort,
      permissionPreset
    };
    this.activeRuns.set(runId, earlyRunState);
    const allAgents = this.store.getState().customAgents || [];
    const isAutoAgent = !agent || agent.id === 'auto';
    const visibleUserPrompt =
      typeof displayPrompt === 'string' && displayPrompt.trim() ? displayPrompt.trim() : userPrompt;
    const prevRunForSession = (this.runHistory || []).find(
      (r) => r && r.sessionID === sessionID && r.runId !== runId && r.stage !== 'running'
    );
    const previousTurnReadOnly = Boolean(
      prevRunForSession &&
        (prevRunForSession.executionPattern === 'read_only' ||
          ['review', 'investigate', 'explain', 'plan'].includes(prevRunForSession.intent))
    );
    const intentInfo = classifyIntent(userPrompt, {
      grillOnly,
      hasScreenshot: Boolean(screenshotPreview || (Array.isArray(files) && files.length > 0)),
      isSelfEnhance: /^\/enhance\b/i.test(String(userPrompt || '').trim()),
      previousTurnReadOnly
    });
    const mcpContextBlock = await Promise.race([
      integrations.getPluginChatContextSummary(this.bridge, projectDir),
      new Promise((r) => setTimeout(() => r(''), 3500))
    ]).catch(() => '');
    if (earlyRunState.cancelled) {
      this.activeRuns.delete(runId);
      return { ok: false, cancelled: true, runId, intent: intentInfo.intent };
    }
    const connectedMcps = parseConnectedMcpsFromSummary(mcpContextBlock);

    const autoPick = isAutoAgent
      ? selectAutoAgent(userPrompt, allAgents, {
          intent: intentInfo.intent,
          confirmationKind: intentInfo.confirmationKind,
          grillOnly,
          hasScreenshot: Boolean(screenshotPreview || (Array.isArray(files) && files.length > 0)),
          isSelfEnhance: /^\/enhance\b/i.test(String(userPrompt || '').trim()),
          mentionedFiles: extractMentionedFiles(userPrompt),
          previousAgentId: sessionID ? this.lastRoutedAgentBySession.get(sessionID) : '',
          connectedMcps
        })
      : { agent, reason: '', confidence: 'high', consideredCount: allAgents.length };
    const resolvedAgent = autoPick.agent;
    if (sessionID && resolvedAgent?.id) {
      this.lastRoutedAgentBySession.set(sessionID, resolvedAgent.id);
      if (this.lastRoutedAgentBySession.size > 50) {
        const oldestKey = this.lastRoutedAgentBySession.keys().next().value;
        this.lastRoutedAgentBySession.delete(oldestKey);
      }
    }
    const autoRoutedAgent = isAutoAgent
      ? {
          id: resolvedAgent.id,
          name: resolvedAgent.name,
          reason: autoPick.reason,
          confidence: autoPick.confidence,
          consideredCount: autoPick.consideredCount
        }
      : undefined;

    const builderModel = resolveRoleModel(orchestrationModels.builder, model, resolvedAgent?.recommendedModel, '');
    const fallbackModel = isValidExplicitModel(model) ? model : builderModel;
    const models = {
      planner: resolveRoleModel(orchestrationModels.planner, fallbackModel, null, ''),
      builder: builderModel || fallbackModel,
      reviewer: resolveRoleModel(orchestrationModels.reviewer, fallbackModel, null, ''),
      visual: resolveRoleModel(orchestrationModels.visual, fallbackModel, null, ''),
      researcher: resolveRoleModel(orchestrationModels.researcher, orchestrationModels.planner, null, fallbackModel)
    };

    const allProjectSkills = typeof this.store.listSkills === 'function' ? this.store.listSkills(projectDir) : [];
    const activeSkills = this.resolveSkillsForTurn({
      userPrompt,
      projectDir,
      explicitSkillSlugs,
      autoSkills,
      allSkills: allProjectSkills
    });
    const activeSkillChips = activeSkills.map((s) => ({
      slug: s.slug,
      name: s.name,
      autoMatched: Boolean(s.autoMatched)
    }));
    const skillContext = buildProgressiveSkillContext(activeSkills, allProjectSkills, userPrompt);
    const gathered = gatherRelevantContext({
      projectDir,
      userPrompt,
      modelKey: model || models.builder,
      files,
      effort
    });
    const repoContext = gathered.contextText;
    const compactRepoContext =
      typeof buildCompactContextFromGathered === 'function'
        ? buildCompactContextFromGathered(gathered)
        : (gathered?.contextText || '').slice(0, 3800);

    const startedAt = Date.now();
    const modelsUsedSet = new Set();
    const agentsUsedSet = new Set();
    const hooksTriggered = [];
    const aggMetrics = {
      timeToFirstResponseMs: null,
      modelCallCount: 0,
      toolCallCount: 0,
      retryCount: 0,
      replanCount: 0,
      filesInspected: new Set(),
      filesModified: new Set()
    };
    const recordMetrics = (m) => {
      if (!m) return;
      if (aggMetrics.timeToFirstResponseMs === null && Number.isFinite(m.timeToFirstResponseMs)) {
        aggMetrics.timeToFirstResponseMs = m.timeToFirstResponseMs;
      }
      aggMetrics.modelCallCount += Number(m.modelCallCount || 0);
      aggMetrics.toolCallCount += Number(m.toolCallCount || 0);
      aggMetrics.retryCount += Number(m.retryCount || 0);
      for (const f of m.filesInspected || []) aggMetrics.filesInspected.add(f);
      for (const f of m.filesModified || []) aggMetrics.filesModified.add(f);
    };
    const getMetricsSnapshot = () => ({
      timeToFirstResponseMs: aggMetrics.timeToFirstResponseMs,
      modelCallCount: aggMetrics.modelCallCount,
      toolCallCount: aggMetrics.toolCallCount,
      retryCount: aggMetrics.retryCount,
      replanCount: aggMetrics.replanCount,
      filesInspected: Array.from(aggMetrics.filesInspected),
      filesModified: Array.from(aggMetrics.filesModified)
    });
    const runState = {
      runId,
      sessionID,
      projectDir,
      userPrompt,
      startedAt,
      cancelled: false,
      childSessionIDs: new Set(),
      sideAgentIds: new Set(),
      steps: [],
      mode,
      effort,
      permissionPreset,
      intent: intentInfo.intent,
      executionPattern: 'single_agent',
      activeSkillChips,
      autoRoutedAgent,
      autoModelReason: autoModelReason || '',
      networkPreference,
      allowPaidModels,
      rulesLoaded: gathered.rulesLoaded || [],
      modelsUsed: modelsUsedSet,
      agentsUsed: agentsUsedSet,
      hooksTriggered,
      recordMetrics,
      reviewVerdict: null,
      reviewSummary: '',
      verificationSummary: null
    };
    this.activeRuns.set(runId, runState);
    this.permissionPolicyBySession.set(sessionID, permissionPreset);
    this.activePermissionPolicy = permissionPreset;

    const emitStatus = (stage, focusText, steps) => {
      runState.steps = Array.isArray(steps) ? steps : [];
      const isTerminal = ['done', 'done_with_issues', 'error', 'cancelled', 'interrupted'].includes(stage);
      const status = this.persistRunStatus({
          runId,
          sessionID,
          projectDir,
          userPrompt,
          mode,
          effort,
          permissionPreset,
          intent: intentInfo.intent,
          executionPattern: runState.executionPattern,
          stage,
          focusText,
          steps: runState.steps,
          activeSkills: activeSkillChips,
          autoRoutedAgent,
          autoModelReason: runState.autoModelReason || undefined,
          modelsUsed: Array.from(modelsUsedSet),
          agentsUsed: Array.from(agentsUsedSet),
          teamSummary: runState.teamSummary || undefined,
          rulesLoaded: runState.rulesLoaded.map((r) => r.path),
          hooksTriggered: hooksTriggered.slice(-12),
          metrics: getMetricsSnapshot(),
          reviewVerdict: runState.reviewVerdict,
          reviewSummary: runState.reviewSummary,
          verificationSummary: runState.verificationSummary,
          startedAt,
          ...(isTerminal ? { completedAt: Date.now() } : {})
      });
      this.emit({ type: 'orchestration-status', status });
    };

    const explicitReadOnly = isExplicitReadOnlyPrompt(userPrompt);
    const bridgePolicyOpts = { networkPreference, allowPaidModels, ...(timeoutMs ? { timeoutMs } : {}) };

    emitStatus('starting', `Understanding request (${intentInfo.intent.replace('_', ' ')})...`, []);

    try {
      // DESTRUCTIVE / DEPLOY CONFIRMATION GATE: Stop BEFORE any edits or tool calls!
      if (intentInfo.requiresConfirmation && !grillOnly) {
        runState.executionPattern = 'confirmation_gate';
        const confirmSteps = [
          { id: 'confirm', title: 'Confirm high-impact action', status: 'in_progress', model: 'policy' }
        ];
        const confirmMarkdown = [
          `### ${intentInfo.confirmationKind === 'deploy' ? 'Deployment Confirmation' : 'Destructive Action Confirmation'}`,
          '',
          intentInfo.confirmationSummary,
          '',
          `**Request:** ${userPrompt}`,
          '',
          'No files, databases, or deployments have been modified yet.'
        ].join('\n');
        const approvalPromise = new Promise((resolve) => {
          this.approvalWaiters.set(runId, { resolve });
        });
        emitStatus('awaiting_approval', 'Waiting for your confirmation before proceeding...', confirmSteps);
        this.emit({
          type: 'plan-approval-needed',
          approval: {
            runId,
            sessionID,
            kind: 'confirmation',
            title: intentInfo.confirmationKind === 'deploy'
              ? 'Confirm Deployment Before Proceeding'
              : 'Confirm Destructive Action Before Proceeding',
            planMarkdown: confirmMarkdown,
            checklist: [intentInfo.confirmationSummary]
          }
        });
        const decision = await approvalPromise;
        if (!decision?.approved || runState.cancelled) {
          confirmSteps[0].status = 'cancelled';
          emitStatus('cancelled', 'Cancelled before making any changes', confirmSteps);
          return { ok: false, cancelled: true, requiresConfirmation: true, runId, intent: intentInfo.intent };
        }
        confirmSteps[0].status = 'done';
      }

      // HARD-GATED /grill MODE: Strictly read-only alignment questions, no edits!
      if (grillOnly) {
        runState.executionPattern = 'grill';
        const steps = [
          { id: 'grill', title: 'Interview & clarify requirements', status: 'in_progress', model: models.planner }
        ];
        agentsUsedSet.add('Requirements Coach (/grill)');
        emitStatus('grilling', 'Asking clarifying questions before any code edits...', steps);

        const grillPrompt = [
          `[STRICT READ-ONLY /GRILL INTERVIEW MODE]`,
          `DO NOT modify any files, DO NOT create files, and DO NOT run build/edit commands yet.`,
          `Write all questions directly as numbered Markdown text in your chat reply. DO NOT call the "question" tool or any interactive prompt tool.`,
          `Instead, ask the user 3 to 5 clear, non-technical multiple-choice questions (with a recommended default for each) to clarify exactly what they want before building.`,
          ANTIGRAVITY_STYLE_GUIDE,
          mcpContextBlock,
          skillContext,
          repoContext,
          `\nUser Request:\n${userPrompt}`
        ].join('\n');

        const res = await this.bridge.sendPromptAndWait({
          sessionID,
          text: grillPrompt,
          files,
          model: models.planner,
          workspaceDir: projectDir,
          autoFailover,
          ...bridgePolicyOpts,
          isCancelled: () => runState.cancelled,
          onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
          metadata: {
            displayPrompt: userPrompt,
            agentId: 'requirements-coach',
            agentName: 'Requirements Coach (/grill)',
            screenshotPreview,
            activeSkills: activeSkillChips
          }
        });
        if (res.model) modelsUsedSet.add(`${res.model.providerID}/${res.model.id}`);
        recordMetrics(res.metrics);
        if (res.aborted || runState.cancelled) {
          steps[0].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: res.messages, intent: intentInfo.intent };
        }
        steps[0].status = res.ok ? 'done' : 'error';
        emitStatus(res.ok ? 'done' : 'error', res.ok ? 'Waiting for your answers before coding' : (res.error || 'The model could not complete the interview'), steps);
        this.store.recordTelemetry({
          totalRuns: 1,
          successfulRuns: res.ok ? 1 : 0,
          failedRuns: res.ok ? 0 : 1,
          failovers: res.failedOverFrom ? 1 : 0
        });
        return { ok: res.ok, runId, messages: res.messages, activeSkills: activeSkillChips, intent: intentInfo.intent };
      }

      // READ-ONLY ROUTE (explain / investigate / review / read-only plan):
      // Never sends simple questions or read-only reviews through unnecessary builder/verifier pipelines!
      if (
        !grillOnly &&
        !intentInfo.requiresConfirmation &&
        (intentInfo.intent === 'explain' ||
          intentInfo.intent === 'investigate' ||
          intentInfo.intent === 'review' ||
          (intentInfo.intent === 'plan' && !/\/grill/i.test(userPrompt)))
      ) {
        runState.executionPattern = 'read_only';
        const readModel = model || (intentInfo.intent === 'review' ? models.reviewer : models.planner);
        const stepTitle =
          intentInfo.intent === 'review'
            ? 'Inspect & review code (read-only)'
            : intentInfo.intent === 'investigate'
              ? 'Investigate root cause (read-only)'
              : intentInfo.intent === 'plan'
                ? 'Draft implementation plan (read-only)'
                : 'Investigate & explain (read-only)';
        const hasSpecificAgent = Boolean(
          resolvedAgent &&
            resolvedAgent.id &&
            resolvedAgent.id !== 'everyday-coder' &&
            autoPick.confidence !== 'fallback'
        );
        const readAgentName = hasSpecificAgent
          ? resolvedAgent.name
          : intentInfo.intent === 'review'
            ? 'Code & Safety Reviewer'
            : intentInfo.intent === 'plan'
              ? 'Feature Planner & Architect'
              : 'Project Guide & Researcher';
        const readAgentId = hasSpecificAgent
          ? resolvedAgent.id
          : intentInfo.intent === 'review'
            ? 'independent-critic'
            : intentInfo.intent === 'plan'
              ? 'system-architect'
              : 'codebase-researcher';
        const specialistGuide =
          hasSpecificAgent && resolvedAgent.systemPrompt
            ? `[Active Specialist (Read-Only): ${readAgentName}]\n${resolvedAgent.systemPrompt}`
            : '';
        agentsUsedSet.add(readAgentName);
        const steps = [{ id: 'answer', title: stepTitle, status: 'in_progress', model: readModel }];
        emitStatus(
          intentInfo.intent === 'review' ? 'reviewing' : 'investigating',
          `${stepTitle}...`,
          steps
        );

        let diffContext = '';
        if (intentInfo.intent === 'review' && projectDir) {
          const gd = await verifier.getFullGitDiff(projectDir).catch(() => null);
          if (gd?.isGit && (gd.changedFiles?.length || gd.fullDiff)) {
            diffContext = `\n\n[Current Git Diff (${gd.changedFiles.length} changed files)]:\n${String(gd.fullDiff || '').slice(0, 8000)}`;
          }
        }

        const modeHeader =
          intentInfo.intent === 'review'
            ? `[Code Review Mode — READ-ONLY]: Review the project and any Git diff carefully for bugs, edge cases, security risks, and clarity. Do NOT modify any files.`
            : intentInfo.intent === 'investigate'
              ? `[QUESTION & INVESTIGATION MODE]: Trace and find the root cause using read-only tools (read, grep, glob, list). Do NOT edit, write, or modify any workspace files.`
              : intentInfo.intent === 'plan'
                ? `[STRICT READ-ONLY PLANNING MODE]: Draft a concrete, step-by-step plan in Markdown with exact file names and verification steps. Do NOT edit or write any files yet.`
                : `[QUESTION & INVESTIGATION MODE]: The user is asking for an explanation — DO NOT edit, write, or modify workspace files. Use read-only tools if needed to verify exact files and facts before answering.`;

        const answerPrompt = [
          modeHeader,
          specialistGuide,
          ANTIGRAVITY_STYLE_GUIDE,
          mcpContextBlock,
          skillContext,
          repoContext,
          diffContext,
          `\nUser Question:\n${userPrompt}`
        ]
          .filter(Boolean)
          .join('\n');

        const syncStepModel = (stepObj, stageName, focusMsg, activeM, allSteps) => {
          if (!activeM) return;
          modelsUsedSet.add(activeM);
          if (stepObj && stepObj.model !== activeM) {
            stepObj.model = activeM;
            emitStatus(stageName, focusMsg, allSteps);
          }
        };
        const ansRes = await this.bridge.sendPromptAndWait({
          sessionID,
          text: answerPrompt,
          files,
          model: readModel,
          workspaceDir: projectDir,
          autoFailover,
          ...bridgePolicyOpts,
          isCancelled: () => runState.cancelled,
          onProgress: (prog) => {
            if (!prog || runState.cancelled) return;
            const liveLabel =
              prog.activeState === 'running_tools' && prog.activeToolLabel
                ? prog.activeToolLabel
                : prog.activeState === 'streaming'
                  ? 'Writing response...'
                  : prog.activeState === 'thinking'
                    ? 'Reasoning through findings...'
                    : prog.activeState === 'retrying'
                      ? 'Provider busy — retrying or switching backup...'
                      : '';
            if (liveLabel && liveLabel !== runState.focusText) {
              emitStatus(intentInfo.intent === 'review' ? 'reviewing' : 'investigating', liveLabel, steps);
            }
          },
          onModelChange: ({ model: activeM }) =>
            syncStepModel(
              steps[0],
              intentInfo.intent === 'review' ? 'reviewing' : 'investigating',
              `${stepTitle}...`,
              activeM,
              steps
            ),
          metadata: {
            displayPrompt: visibleUserPrompt,
            agentId: readAgentId,
            agentName: readAgentName,
            autoRoutedReason: autoPick.reason || intentInfo.reason,
            screenshotPreview,
            activeSkills: activeSkillChips
          }
        });
        if (ansRes.model) modelsUsedSet.add(`${ansRes.model.providerID}/${ansRes.model.id}`);
        recordMetrics(ansRes.metrics);

        if (ansRes.aborted || runState.cancelled) {
          steps[0].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: ansRes.messages, intent: intentInfo.intent };
        }

        steps[0].status = ansRes.ok ? 'done' : 'error';
        emitStatus(
          ansRes.ok ? 'done' : 'error',
          ansRes.ok
            ? intentInfo.intent === 'review'
              ? 'Code review complete (no files changed)'
              : intentInfo.intent === 'investigate'
                ? 'Investigation complete (no files changed)'
                : intentInfo.intent === 'plan'
                  ? 'Plan ready (no files changed)'
                  : 'Answered question'
            : ansRes.error || 'Could not complete read-only request',
          steps
        );
        this.store.recordTelemetry({
          totalRuns: 1,
          successfulRuns: ansRes.ok ? 1 : 0,
          failedRuns: ansRes.ok ? 0 : 1,
          failovers: ansRes.failedOverFrom ? 1 : 0
        });
        return {
          ok: ansRes.ok,
          runId,
          intent: intentInfo.intent,
          executionPattern: runState.executionPattern,
          metrics: getMetricsSnapshot(),
          readOnly: true,
          messages: ansRes.messages,
          activeSkills: activeSkillChips
        };
      }

      // Effective approval & effort behavior
      const effectiveApproval =
        permissionPreset === 'review' ? true : Boolean(requirePlanApproval);

      const isQuickEffort = effort === 'quick' || mode === 'fast';
      const isDeepEffort = effort === 'deep' || mode === 'council';
      const maxRepairRounds = isQuickEffort ? 0 : isDeepEffort ? 3 : 2;
      const explicitlyRequestsHeavyFlow =
        effort === 'deep' ||
        /\b(plan|architect|architecture|review|audit|multi.?file|refactor|redesign|council|deep\s+research)\b/i.test(userPrompt);
      const isOperationalQuickTask =
        intentInfo.intent === 'execute_quick' &&
        !explicitlyRequestsHeavyFlow &&
        (mode === 'orchestrated' || mode === 'council') &&
        permissionPreset !== 'review';
      const canFastTrackQuick =
        isOperationalQuickTask &&
        (!effectiveApproval ||
          resolvedAgent?.id === 'deploy-cloud-helper' ||
          /\b(?:github\.com|git\s+(?:push|status|commit|remote)|publish\s+(?:my|this|the|local)?\s*.*github)\b/i.test(userPrompt));
      const canFastTrackSameModel =
        mode === 'orchestrated' &&
        !effectiveApproval &&
        !isDeepEffort &&
        intentInfo.intent !== 'plan' &&
        Boolean(models.planner && models.builder && models.planner === models.builder);
      const autoSelectedFast = (mode === 'orchestrated' || mode === 'council') && (canFastTrackQuick || canFastTrackSameModel);
      const effectiveMode =
        (String(model || '').startsWith('ollama/') && mode === 'orchestrated') ||
        canFastTrackQuick ||
        canFastTrackSameModel
          ? 'fast'
          : mode;
      runState.executionPattern =
        effectiveMode === 'fast'
          ? 'single_agent'
          : isDeepEffort
            ? 'max_team'
            : 'plan_and_build';

      // FAST / QUICK / SAME-MODEL DIRECT EXECUTION PATH
      if (effectiveMode === 'fast') {
        const steps = [
          { id: 'exec', title: 'Working on your request', status: 'in_progress', model: model || models.builder }
        ];
        let didEditInTurn = false;
        const fastFocus = autoSelectedFast
          ? `Fast mode (auto-selected) — working with ${resolvedAgent?.name || 'Everyday Coder'}...`
          : `Working on your request (${resolvedAgent?.name || 'Everyday Coder'})...`;
        emitStatus('working', fastFocus, steps);

        let turnBaseline = null;
        if (!explicitReadOnly && projectDir) {
          turnBaseline = await fileSafetyGuard.captureTurnBaseline(projectDir, gathered?.relevantFiles || []).catch(() => null);
          await verifier.createGitCheckpoint(projectDir, `pre-${runId}`).catch(() => {});
        }
        const safetyGuardOpt = turnBaseline ? { projectDir, baseline: turnBaseline, userPrompt } : null;

        const executionDirective = explicitReadOnly
          ? `[STRICT READ-ONLY CONSTRAINT]: Inspect and read workspace files ONLY. Do NOT edit, write, save, or modify any file.`
          : `${AUTONOMOUS_EXECUTION_MANDATE}\n\n${SAFE_EDIT_MANDATE}`;
        const inlinePlanNote = canFastTrackSameModel && !explicitReadOnly
          ? `[Direct Execution Optimization]: Before editing, briefly confirm the target files and plan, then apply minimal verified edits.`
          : '';

        const scopeGuardNote = !explicitReadOnly
          ? buildScopeGuardNote(userPrompt, extractMentionedFiles(userPrompt))
          : '';

        const fullText = [
          `[Active Persona: ${resolvedAgent?.name || 'Everyday Coder'}${autoPick.reason ? ` — ${autoPick.reason}` : ''}]`,
          resolvedAgent?.systemPrompt ? `Instructions: ${resolvedAgent.systemPrompt}` : '',
          `[Permission Preset: ${permissionPreset}]`,
          inlinePlanNote,
          scopeGuardNote,
          executionDirective,
          ANTIGRAVITY_STYLE_GUIDE,
          mcpContextBlock,
          skillContext,
          repoContext,
          `\nUser Request:\n${userPrompt}`
        ]
          .filter(Boolean)
          .join('\n');

        let res = await this.bridge.sendPromptAndWait({
          sessionID,
          text: fullText,
          files,
          model: model || models.builder,
          workspaceDir: projectDir,
          autoFailover,
          safetyGuard: safetyGuardOpt,
          ...bridgePolicyOpts,
          isCancelled: () => runState.cancelled,
          onProgress: (prog) => {
            if (!prog || runState.cancelled) return;
            if (prog.didEditFiles && !didEditInTurn) {
              didEditInTurn = true;
              steps[0].title = 'Editing code & running tools';
            }
            const stageNow = didEditInTurn ? 'building' : 'working';
            const liveLabel =
              prog.activeState === 'running_tools' && prog.activeToolLabel
                ? prog.activeToolLabel
                : prog.activeState === 'streaming'
                  ? 'Writing response...'
                  : prog.activeState === 'thinking'
                    ? 'Reasoning through the task...'
                    : prog.activeState === 'retrying'
                      ? 'Provider busy — retrying or switching backup...'
                      : fastFocus;
            if (liveLabel !== runState.focusText || (prog.didEditFiles && runState.stage !== 'building')) {
              emitStatus(stageNow, liveLabel, steps);
            }
          },
          onModelChange: ({ model: activeM }) => {
            if (!activeM) return;
            modelsUsedSet.add(activeM);
            if (steps[0].model !== activeM) {
              steps[0].model = activeM;
              emitStatus(didEditInTurn ? 'building' : 'working', runState.focusText || fastFocus, steps);
            }
          },
          metadata: {
            displayPrompt: visibleUserPrompt,
            agentId: resolvedAgent?.id,
            agentName: resolvedAgent?.name,
            autoRoutedReason: autoPick.reason || undefined,
            screenshotPreview,
            activeSkills: activeSkillChips
          }
        });
        if (res.model) modelsUsedSet.add(`${res.model.providerID}/${res.model.id}`);
        recordMetrics(res.metrics);
        if (resolvedAgent?.name) agentsUsedSet.add(resolvedAgent.name);

        if (res.aborted || runState.cancelled) {
          steps[0].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: res.messages };
        }

        const restoredSet = new Set();
        if (res.truncationInterrupted?.restored && res.truncationInterrupted.file) {
          restoredSet.add(res.truncationInterrupted.file);
        }

        // Zero-tool execution guard: if model handed back manual DIY instructions instead of using tools, force execution retry
        const firstText = extractAssistantText(res.assistant);
        if (
          !explicitReadOnly &&
          res.ok &&
          !runState.cancelled &&
          !hasToolParts(res.assistant) &&
          looksLikeManualDelegation(firstText)
        ) {
          emitStatus('working', 'Executing task directly with workspace tools...', steps);
          const enforceRes = await this.bridge.sendPromptAndWait({
            sessionID,
            text: `You replied with manual instructions instead of executing the task. Invoke your real workspace tools RIGHT NOW in ${projectDir} to actually perform the user's request, then summarize what you changed.\n\n${SAFE_EDIT_MANDATE}\n\nOriginal request:\n${userPrompt}`,
            files,
            model: model || models.builder,
            workspaceDir: projectDir,
            autoFailover,
            safetyGuard: safetyGuardOpt,
            ...bridgePolicyOpts,
            onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
            isCancelled: () => runState.cancelled,
          metadata: {
            isFailoverRetry: true,
            isInternalTurn: true,
            displayPrompt: visibleUserPrompt,
            agentId: resolvedAgent?.id,
            agentName: resolvedAgent?.name,
            screenshotPreview,
            activeSkills: activeSkillChips
          }
          });
          if (enforceRes.aborted || runState.cancelled) {
            steps[0].status = 'cancelled';
            emitStatus('cancelled', 'Stopped by user', steps);
            return { ok: false, cancelled: true, runId, messages: enforceRes.messages };
          }
          if (enforceRes.model) modelsUsedSet.add(`${enforceRes.model.providerID}/${enforceRes.model.id}`);
          if (enforceRes.metrics) recordMetrics(enforceRes.metrics);
          if (enforceRes.truncationInterrupted?.restored && enforceRes.truncationInterrupted.file) {
            restoredSet.add(enforceRes.truncationInterrupted.file);
          }
          if (enforceRes.messages) res = enforceRes;
        }

        if (!res.ok && !res.truncationInterrupted) {
          steps[0].status = 'error';
          emitStatus('error', res.error || 'Model could not finish this step', steps);
          return { ok: false, runId, messages: res.messages, activeSkills: activeSkillChips };
        }

        const didEditWorkspace = Boolean(
          didEditInTurn ||
            aggMetrics.filesModified.size > 0 ||
            res.truncationInterrupted
        );

        if (!didEditWorkspace) {
          steps[0].status = 'done';
          const skippedVerification = {
            ok: true,
            skipped: true,
            summary: 'No local files modified — build check not required.',
            checks: [],
            gitDiff: { isGit: false, changedFiles: [], diffStat: '' },
            timestamp: Date.now()
          };
          runState.verificationSummary = {
            ok: true,
            summary: skippedVerification.summary,
            checks: [],
            changedFiles: [],
            timestamp: skippedVerification.timestamp
          };
          emitStatus('done', 'Completed (no local files modified)', steps);
          this.store.recordTelemetry({
            totalRuns: 1,
            successfulRuns: res.ok ? 1 : 0,
            failedRuns: res.ok ? 0 : 1,
            failovers: res.failedOverFrom ? 1 : 0
          });
          return {
            ok: Boolean(res.ok),
            runId,
            intent: intentInfo.intent,
            executionPattern: runState.executionPattern,
            metrics: getMetricsSnapshot(),
            messages: res.messages,
            activeSkills: activeSkillChips,
            verification: skippedVerification
          };
        }

        steps[0].title = 'Editing code & running tools';
        steps[0].status = res.truncationInterrupted ? 'error' : 'done';
        steps.push({ id: 'verify', title: 'Verifying changes (build & tests)', status: 'in_progress', model: 'verifier' });
        emitStatus('verifying', 'Verifying changes (build & tests)...', steps);

        let verification = await verifier.runVerificationGate(projectDir, effort, {
          baseline: turnBaseline,
          userPrompt,
          extraModifiedFiles: Array.from(aggMetrics.filesModified),
          autoRestoreTruncated: true
        });
        for (const rf of verification.safetyGuard?.restoredFiles || []) restoredSet.add(rf);

        // 1-shot safe recovery if mid-turn or post-turn Safety Guard caught an accidental overwrite
        let safetyRecoveryTried = false;
        if (
          !runState.cancelled &&
          !explicitReadOnly &&
          !safetyRecoveryTried &&
          (res.truncationInterrupted || verification.safetyGuard?.ok === false)
        ) {
          safetyRecoveryTried = true;
          const badFiles = Array.from(restoredSet);
          const badDesc = res.truncationInterrupted
            ? `${res.truncationInterrupted.file} (${res.truncationInterrupted.reasons.join('; ')})`
            : (verification.safetyGuard?.violations || []).map((v) => `${v.relPath} (${v.reasons.join('; ')})`).join(', ');
          emitStatus('fixing', 'Safety Guard restored truncated file — retrying safely with targeted edits...', steps);
          const recoverRes = await this.bridge.sendPromptAndWait({
            sessionID,
            text: [
              `[SAFETY GUARD INTERVENTION]: Your previous \`write\` call accidentally truncated or wiped imports from: ${badDesc}.`,
              `Gravity Studio automatically restored ${badFiles.length ? badFiles.join(', ') : 'the affected file(s)'} back to their exact pre-turn content.`,
              `Do NOT use \`write\` on existing files. Re-read the exact lines you need and apply minimal targeted \`edit\` calls ONLY.`,
              `\n${SAFE_EDIT_MANDATE}`,
              `\nOriginal Request:\n${userPrompt}`
            ].join('\n'),
            model: model || models.builder,
            workspaceDir: projectDir,
            autoFailover,
            safetyGuard: safetyGuardOpt,
            ...bridgePolicyOpts,
            onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
            isCancelled: () => runState.cancelled,
            metadata: {
              displayPrompt: 'Safety Guard safe-edit retry',
              isInternalTurn: true,
              agentId: resolvedAgent?.id,
              agentName: resolvedAgent?.name
            }
          });
          if (recoverRes.aborted || runState.cancelled) {
            steps[1].status = 'cancelled';
            emitStatus('cancelled', 'Stopped by user', steps);
            return { ok: false, cancelled: true, runId, messages: recoverRes.messages };
          }
          if (recoverRes.model) modelsUsedSet.add(`${recoverRes.model.providerID}/${recoverRes.model.id}`);
          if (recoverRes.metrics) recordMetrics(recoverRes.metrics);
          if (recoverRes.truncationInterrupted?.restored && recoverRes.truncationInterrupted.file) {
            restoredSet.add(recoverRes.truncationInterrupted.file);
          }
          if (recoverRes.messages) res = recoverRes;
          verification = await verifier.runVerificationGate(projectDir, effort, {
            baseline: turnBaseline,
            userPrompt,
            extraModifiedFiles: Array.from(aggMetrics.filesModified),
            autoRestoreTruncated: true
          });
          for (const rf of verification.safetyGuard?.restoredFiles || []) restoredSet.add(rf);
          if (recoverRes.truncationInterrupted) {
            verification.ok = false;
          }
        }

        const allRestoredFiles = Array.from(restoredSet);
        const fastCheckOut = (verification.checks || []).map((c) => `${c.name}: ${c.output || ''}`).join('\n');
        const fastPostHook = await runPostActionHooks({
          action: 'verification',
          ok: verification.ok,
          output: fastCheckOut,
          error: verification.ok ? '' : verification.summary,
          projectDir
        }).catch(() => ({ ok: true, warnings: [], hookLogs: [] }));
        for (const hl of fastPostHook.hookLogs || []) {
          const tag = `${hl.hook}:${hl.status}`;
          if (!hooksTriggered.includes(tag)) {
            hooksTriggered.push(tag);
            if (hooksTriggered.length > 12) hooksTriggered.shift();
          }
        }
        runState.verificationSummary = {
          ok: Boolean(verification.ok),
          summary: String(verification.summary || ''),
          checks: (verification.checks || []).map((check) => ({
            name: String(check.name || check.command || 'Check'),
            ok: Boolean(check.ok),
            summary: check.ok ? 'Passed' : String(check.output || check.summary || 'Needs attention').slice(0, 240)
          })),
          changedFiles: verification.gitDiff?.changedFiles || [],
          ...(fastPostHook.warnings?.length ? { hookWarnings: fastPostHook.warnings } : {}),
          ...(allRestoredFiles.length > 0 ? { safetyGuardTriggered: true, restoredFiles: allRestoredFiles } : {}),
          timestamp: verification.timestamp || Date.now()
        };
        this.emit({ type: 'verification-result', sessionID, verification });
        steps[0].status = res.ok && !res.truncationInterrupted ? 'done' : 'error';
        steps[1].status = verification.ok ? 'done' : 'error';

        const guardBlockedFinal = Boolean(res.truncationInterrupted || verification.safetyGuard?.ok === false);
        const fastSuccess = Boolean(res.ok && verification.ok && !guardBlockedFinal);
        emitStatus(
          fastSuccess ? 'done' : 'done_with_issues',
          guardBlockedFinal
            ? 'Safety Guard restored accidentally truncated file(s) — please review before building'
            : fastSuccess
              ? 'Done & checks passed'
              : 'Finished with build warnings',
          steps
        );
        this.store.recordTelemetry({
          totalRuns: 1,
          successfulRuns: fastSuccess ? 1 : 0,
          failedRuns: fastSuccess ? 0 : 1,
          verificationPasses: verification.ok ? 1 : 0,
          verificationFailures: verification.ok ? 0 : 1,
          failovers: res.failedOverFrom ? 1 : 0
        });
        return {
          ok: fastSuccess,
          runId,
          intent: intentInfo.intent,
          executionPattern: runState.executionPattern,
          metrics: getMetricsSnapshot(),
          messages: res.messages,
          activeSkills: activeSkillChips,
          verification
        };
      }

      // MULTI-MODEL ORCHESTRATED / MAX TEAM PATH
      // Save a safe Git recovery point + pre-turn file safety baseline before edits
      const turnBaseline = !explicitReadOnly && projectDir
        ? await fileSafetyGuard.captureTurnBaseline(projectDir, gathered?.relevantFiles || []).catch(() => null)
        : null;
      const safetyGuardOpt = turnBaseline ? { projectDir, baseline: turnBaseline, userPrompt } : null;
      const restoredFilesSet = new Set();
      await verifier.createGitCheckpoint(projectDir, `pre-${runId}`).catch(() => {});

      const steps = isDeepEffort
        ? [
            { id: 'research', title: 'Investigate codebase', status: 'in_progress', model: models.researcher },
            { id: 'plan', title: 'Plan changes', status: 'pending', model: models.planner },
            { id: 'build', title: 'Implement changes & run tools', status: 'pending', model: models.builder },
            { id: 'verify', title: 'Auto-Check (build & tests)', status: 'pending', model: 'verifier' },
            { id: 'review', title: 'Independent review', status: 'pending', model: models.reviewer }
          ]
        : [
            { id: 'plan', title: 'Plan changes', status: 'in_progress', model: models.planner },
            { id: 'build', title: 'Implement changes & run tools', status: 'pending', model: models.builder },
            { id: 'verify', title: 'Auto-Check (build & tests)', status: 'pending', model: 'verifier' },
            { id: 'review', title: 'Independent review', status: 'pending', model: models.reviewer }
          ];

      let councilContext = '';
      if (isDeepEffort) {
        const helperSpecs = [
          {
            role: 'Codebase Researcher',
            agentName: 'Codebase Researcher',
            model: models.researcher,
            displayPrompt: `Research files & structure for: ${userPrompt.slice(0, 80)}`,
            prompt: `You are a read-only Codebase Researcher. Inspect the project at "${projectDir}" without editing files. Summarize exact files, patterns, and constraints relevant to:\n\n${userPrompt}${skillContext}${compactRepoContext}`
          },
          {
            role: 'Strategy & Risk Advisor',
            agentName: 'Strategy & Risk Advisor',
            model: models.reviewer,
            displayPrompt: `Identify edge cases & verification criteria for: ${userPrompt.slice(0, 80)}`,
            prompt: `You are a Strategy & Risk Advisor. List the top 4 edge cases, potential bugs, or UX traps to avoid when solving this request, plus concrete verification criteria:\n\n${userPrompt}${skillContext}${compactRepoContext}`
          }
        ];

        const needsVisual =
          (Array.isArray(files) && files.length > 0) ||
          /\b(ui|layout|css|screen|browser|page|website|design|visual|button)\b/i.test(userPrompt);
        if (needsVisual) {
          helperSpecs.push({
            role: 'Visual & UI QA',
            agentName: 'Visual & UI QA',
            model: models.visual,
            displayPrompt: `Visual / UI quality guidance for: ${userPrompt.slice(0, 80)}`,
            prompt: `You are a Google Material Design 3 & Visual QA specialist. Give concise UI, layout, and accessibility guidance for:\n\n${userPrompt}${skillContext}${compactRepoContext}`
          });
        }

        // Spread helpers across diverse healthy free models so simultaneous calls avoid the same rate-limit bucket
        const diverseModels = pickDiverseHelperModels(helperSpecs.length, models.researcher, { allowPaidModels, networkPreference });
        helperSpecs.forEach((spec, idx) => {
          const uniqueBefore = new Set(helperSpecs.slice(0, idx).map((s) => s.model));
          if (uniqueBefore.has(spec.model)) {
            const alt = diverseModels.find((m) => !uniqueBefore.has(m));
            if (alt) spec.model = alt;
          }
        });

        emitStatus(
          'researching',
          `Running ${helperSpecs.length} helper agents (up to 2 in parallel, sequential fallback on rate limit)...`,
          steps
        );

        const teamResult = await runParallelTeamHelpers(helperSpecs, {
          maxConcurrency: 2,
          staggerMs: 350,
          fallbackModels: [models.planner, models.builder, models.reviewer],
          allowPaidModels,
          networkPreference,
          isCancelled: () => runState.cancelled,
          onProgress: (prog) => {
            if (prog.phase === 'retry_sequential') {
              emitStatus(
                'researching',
                `Rate limit detected — retrying ${prog.agentName} sequentially on backup model...`,
                steps
              );
            }
          },
          runOne: (spec, assignedModel) =>
            this.runChildAgent({
              parentSessionID: sessionID,
              projectDir,
              role: spec.role,
              agentName: spec.agentName,
              model: assignedModel,
              displayPrompt: spec.displayPrompt,
              prompt: spec.prompt,
              autoFailover,
              timeoutMs,
              networkPreference,
              allowPaidModels,
              runState,
              ephemeral: true
            })
        });
        if (runState.cancelled) return { ok: false, cancelled: true, runId };
        for (const r of teamResult.reports) {
          if (r?.agentName) agentsUsedSet.add(r.agentName);
          if (r?.model) modelsUsedSet.add(r.model);
        }
        runState.teamSummary = {
          total: teamResult.reports.length,
          succeeded: teamResult.succeeded.length,
          failed: teamResult.failed.length,
          failedAgents: teamResult.failed.map((r) => r?.agentName).filter(Boolean),
          executionMode: teamResult.executionMode,
          retriedCount: teamResult.retriedCount
        };
        councilContext = formatTeamFindingsForPlanner(teamResult);
        steps[0].status = teamResult.succeeded.length > 0 ? 'done' : 'error';
        if (teamResult.failed.length > 0) {
          emitStatus(
            'researching',
            `${teamResult.succeeded.length}/${teamResult.reports.length} helpers completed (${teamResult.executionMode}); continuing with available findings...`,
            steps
          );
        }
      }

      const planIdx = isDeepEffort ? 1 : 0;
      const buildIdx = isDeepEffort ? 2 : 1;
      const verifyIdx = isDeepEffort ? 3 : 2;
      const reviewIdx = isDeepEffort ? 4 : 3;

      // STAGE 1: IN-SESSION TWO-PHASE PLANNER (Antigravity Orchestrator pattern)
      // Runs directly in the main sessionID so the Planner inherits full conversation history
      // without creating an extra child session. OpenCode switches models cleanly per turn.
      steps[planIdx].status = 'in_progress';
      emitStatus('planning', 'Designing implementation plan...', steps);

      const plannerEffortNote = isDeepEffort
        ? `[Planning Depth: DEEP] Map every affected file, edge case, and dependency thoroughly.`
        : isQuickEffort
          ? `[Planning Depth: QUICK] Keep the plan concise and targeted to the smallest safe edit.`
          : `[Planning Depth: STANDARD] Produce a clear, modular plan with minimal safe changes.`;
      const plannerPrompt = [
        `You are the Lead Architect & Planner (read-only: DO NOT edit files yet).`,
        `[Active Persona: ${resolvedAgent?.name || 'Everyday Coder'}${autoPick.reason ? ` — ${autoPick.reason}` : ''}]`,
        resolvedAgent?.systemPrompt ? `Specialist Focus: ${resolvedAgent.systemPrompt}` : '',
        plannerEffortNote,
        `Do NOT call the "question" tool; write any questions or output directly in Markdown text.`,
        `Analyze the request and write a concise, accurate implementation plan.`,
        `You MUST include a section starting with "CHECKLIST:" containing 3 to 5 bullet points of concrete steps, followed by "APPROACH:" (exact files/changes), "VERIFICATION:" (how to verify), and "RE-PLAN IF:" (1-2 concrete signs that execution hit a wrong assumption and should hand back to the Planner).`,
        mcpContextBlock,
        skillContext,
        compactRepoContext,
        councilContext,
        `\nProject Folder: ${projectDir}`,
        `\nUser Request:\n${userPrompt}`
      ]
        .filter(Boolean)
        .join('\n');

      const plannerRes = await this.bridge.sendPromptAndWait({
        sessionID,
        text: plannerPrompt,
        model: models.planner,
        workspaceDir: projectDir,
        autoFailover,
        ...bridgePolicyOpts,
        isCancelled: () => runState.cancelled,
        onModelChange: ({ model: activeM }) => {
          if (!activeM) return;
          modelsUsedSet.add(activeM);
          if (steps[planIdx] && steps[planIdx].model !== activeM) {
            steps[planIdx].model = activeM;
            emitStatus('planning', 'Designing implementation plan...', steps);
          }
        },
        metadata: {
          isInternalTurn: true,
          internalRole: 'planner',
          displayPrompt: userPrompt,
          agentId: resolvedAgent?.id,
          agentName: 'Chief Architect & Planner',
          autoRoutedReason: autoPick.reason || undefined,
          activeSkills: activeSkillChips
        }
      });
      agentsUsedSet.add('Chief Architect & Planner');
      if (plannerRes?.model) {
        const usedPlannerKey = typeof plannerRes.model === 'string'
          ? plannerRes.model
          : `${plannerRes.model.providerID}/${plannerRes.model.id}`;
        modelsUsedSet.add(usedPlannerKey);
      }
      recordMetrics(plannerRes?.metrics);
      if (runState.cancelled || plannerRes?.aborted) {
        steps[planIdx].status = 'cancelled';
        emitStatus('cancelled', 'Stopped by user', steps);
        return { ok: false, cancelled: true, runId, messages: plannerRes?.messages };
      }

      let planMarkdown = extractAssistantText(plannerRes?.assistant).trim();
      const planFailed =
        !plannerRes?.ok ||
        /^Error:/i.test(planMarkdown) ||
        planMarkdown.length < 20;

      let planChecklist = [];
      let planArtifact = null;

      if (planFailed) {
        planMarkdown = '';
        steps[planIdx].status = 'error';
        emitStatus('building', 'Planner could not finish — continuing directly to Builder...', steps);
      } else {
        // Extra Plan Critique Reviewer runs ONLY when effort === 'deep'
        // (keeps Max Team · Standard noticeably faster than Max Team · Deep).
        if (effort === 'deep') {
          const critique = await this.runChildAgent({
            parentSessionID: sessionID,
            projectDir,
            role: 'Plan Critic',
            agentName: 'Plan Critique Reviewer',
            model: models.reviewer,
            displayPrompt: `Critique plan before building`,
            prompt: `Review this plan critically for missing edge cases, wrong assumptions, or unsafe edits. Reply concisely with any missing steps or confirm the plan is solid:\n\n${planMarkdown}`,
            autoFailover,
            timeoutMs,
            networkPreference,
            allowPaidModels,
            runState,
            ephemeral: true
          });
          if (runState.cancelled) return { ok: false, cancelled: true, runId };
          agentsUsedSet.add('Plan Critique Reviewer');
          if (critique?.model) modelsUsedSet.add(critique.model);
          if (critique?.status === 'done' && critique?.fullOutput && !/^Error:/i.test(critique.fullOutput.trim())) {
            planMarkdown += `\n\n## Plan Critique Notes\n${critique.fullOutput}`;
          }
        }

        planChecklist = parseChecklistFromPlan(planMarkdown);
        planArtifact = this.store.saveArtifact(projectDir, {
          title: `Plan - ${userPrompt.slice(0, 42)}`,
          kind: 'plan',
          content: planMarkdown
        });
        if (planArtifact) {
          this.emit({ type: 'artifact-created', projectDir, artifact: planArtifact });
        }

        steps[planIdx].status = 'done';
      }

      // Plan Approval Gate (only when a valid plan exists)
      let extraFeedback = '';
      if (effectiveApproval && !planFailed) {
        const approvalPromise = new Promise((resolve) => {
          this.approvalWaiters.set(runId, { resolve });
        });
        emitStatus('awaiting_approval', 'Waiting for your plan approval...', steps);
        this.emit({
          type: 'plan-approval-needed',
          approval: {
            runId,
            sessionID,
            title: `Approve Plan (${planChecklist.length} steps)`,
            planMarkdown,
            checklist: planChecklist,
            artifact: planArtifact
          }
        });

        const decision = await approvalPromise;

        if (!decision?.approved || runState.cancelled) {
          emitStatus('cancelled', 'Plan cancelled before editing', steps);
          return { ok: false, cancelled: true, runId };
        }
        if (decision.feedback) {
          extraFeedback = `\nUser Plan Feedback:\n${decision.feedback}`;
        }
      }

      // STAGE 2: BUILDER
      let buildDidEdit = false;
      steps[buildIdx].status = 'in_progress';
      emitStatus('working', 'Working on your request...', steps);

      const executionDirective = explicitReadOnly
        ? `[STRICT READ-ONLY CONSTRAINT]: Inspect and read workspace files ONLY. Do NOT edit, write, save, or modify any file.`
        : `${AUTONOMOUS_EXECUTION_MANDATE}\n\n${SAFE_EDIT_MANDATE}`;

      const scopeGuardNote = !explicitReadOnly
        ? buildScopeGuardNote(userPrompt, extractMentionedFiles(userPrompt))
        : '';

      const builderPrompt = [
        `[Active Persona: ${resolvedAgent?.name || 'Everyday Coder'}${autoPick.reason ? ` — ${autoPick.reason}` : ''}]`,
        resolvedAgent?.systemPrompt ? `Instructions: ${resolvedAgent.systemPrompt}` : '',
        `[Permission Preset: ${permissionPreset}]`,
        `Do NOT call the "question" tool; write any questions or output directly in Markdown text.`,
        scopeGuardNote,
        executionDirective,
        ANTIGRAVITY_STYLE_GUIDE,
        mcpContextBlock,
        skillContext,
        repoContext,
        planMarkdown ? `\n[Approved Plan to Execute]:\n${planMarkdown.slice(0, 7000)}` : councilContext,
        extraFeedback,
        `\nUser Request:\n${userPrompt}`,
        `\nExecute carefully. Do not fabricate command results — our Auto-Check runner will verify checks right after you finish.`
      ]
        .filter(Boolean)
        .join('\n');

      let buildRes = await this.bridge.sendPromptAndWait({
        sessionID,
        text: builderPrompt,
        files,
        model: models.builder,
        workspaceDir: projectDir,
        autoFailover,
        safetyGuard: safetyGuardOpt,
        ...bridgePolicyOpts,
        isCancelled: () => runState.cancelled,
        onProgress: (prog) => {
          if (!prog || runState.cancelled) return;
          if (prog.didEditFiles && !buildDidEdit) {
            buildDidEdit = true;
            if (steps[buildIdx]) steps[buildIdx].title = 'Editing code & running tools';
          }
          const liveLabel =
            prog.activeState === 'running_tools' && prog.activeToolLabel
              ? prog.activeToolLabel
              : prog.activeState === 'streaming'
                ? 'Writing response...'
                : prog.activeState === 'thinking'
                  ? 'Reasoning through the task...'
                  : 'Working on your request...';
          if (liveLabel !== runState.focusText) {
            emitStatus(buildDidEdit ? 'building' : 'working', liveLabel, steps);
          }
        },
        onModelChange: ({ model: activeM }) => {
          if (!activeM) return;
          modelsUsedSet.add(activeM);
          if (steps[buildIdx] && steps[buildIdx].model !== activeM) {
            steps[buildIdx].model = activeM;
            emitStatus(buildDidEdit ? 'building' : 'working', runState.focusText || 'Working on your request...', steps);
          }
        },
        metadata: {
          displayPrompt: visibleUserPrompt,
          agentId: resolvedAgent?.id,
          agentName: resolvedAgent?.name,
          autoRoutedReason: autoPick.reason || undefined,
          screenshotPreview,
          activeSkills: activeSkillChips,
          planArtifactId: planArtifact?.id
        }
      });
      if (buildRes.model) modelsUsedSet.add(`${buildRes.model.providerID}/${buildRes.model.id}`);
      recordMetrics(buildRes.metrics);
      if (resolvedAgent?.name) agentsUsedSet.add(resolvedAgent.name);
      if (buildRes.truncationInterrupted?.restored && buildRes.truncationInterrupted.file) {
        restoredFilesSet.add(buildRes.truncationInterrupted.file);
      }

      if (buildRes.aborted || runState.cancelled) {
        steps[buildIdx].status = 'cancelled';
        emitStatus('cancelled', 'Stopped by user', steps);
        return { ok: false, cancelled: true, runId, messages: buildRes.messages };
      }

      // Zero-tool execution guard for orchestrated/council builder stage
      const initialBuilderText = extractAssistantText(buildRes.assistant);
      if (
        !explicitReadOnly &&
        buildRes.ok &&
        !runState.cancelled &&
        !hasToolParts(buildRes.assistant) &&
        looksLikeManualDelegation(initialBuilderText)
      ) {
        emitStatus('building', 'Enforcing direct workspace tool execution...', steps);
        const retryRes = await this.bridge.sendPromptAndWait({
          sessionID,
          text: `You replied with manual instructions instead of executing the task. Invoke your real workspace tools RIGHT NOW in ${projectDir} to actually perform the user's request, then summarize what you changed.\n\nOriginal request:\n${userPrompt}`,
          files,
          model: models.builder,
          workspaceDir: projectDir,
          autoFailover,
          ...bridgePolicyOpts,
          onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
          isCancelled: () => runState.cancelled,
          metadata: {
            isFailoverRetry: true,
            isInternalTurn: true,
            displayPrompt: userPrompt,
            agentId: resolvedAgent?.id,
            agentName: resolvedAgent?.name,
            screenshotPreview,
            activeSkills: activeSkillChips,
            planArtifactId: planArtifact?.id
          }
        });
        if (retryRes.aborted || runState.cancelled) {
          steps[buildIdx].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: retryRes.messages };
        }
        if (retryRes.model) modelsUsedSet.add(`${retryRes.model.providerID}/${retryRes.model.id}`);
        if (retryRes.metrics) recordMetrics(retryRes.metrics);
        if (retryRes.messages) buildRes = retryRes;
      }

      let currentMessages = buildRes.messages;
      let builderText = extractAssistantText(buildRes.assistant);
      let lastTruncationNotice = buildRes.truncationInterrupted || null;
      let failoversCount = buildRes.failedOverFrom ? 1 : 0;
      steps[buildIdx].status = buildRes.ok && !lastTruncationNotice ? 'done' : 'error';

      if (!buildRes.ok && !lastTruncationNotice) {
        steps[verifyIdx].status = 'error';
        steps[reviewIdx].status = 'error';
        emitStatus('error', buildRes.error || 'Could not complete step with available models', steps);
        return {
          ok: false,
          runId,
          messages: currentMessages,
          activeSkills: activeSkillChips,
          planArtifact
        };
      }

      // STAGE 3 & 4: AUTO-CHECK -> FULL-DIFF REVIEW -> BIDIRECTIONAL RE-PLAN / FIX LOOP
      let verification = null;
      let reviewText = '';
      let verdict = 'PASS';
      let autoFixCount = 0;
      let replanCount = 0;
      let lastFailureSignature = '';

      for (let round = 0; round <= maxRepairRounds; round++) {
        if (runState.cancelled) break;

        // Real Auto-Check Runner
        steps[verifyIdx].status = 'in_progress';
        emitStatus('verifying', 'Running Auto-Check (build & tests)...', steps);

        verification = await verifier.runVerificationGate(projectDir, effort, {
          baseline: turnBaseline,
          userPrompt,
          extraModifiedFiles: Array.from(aggMetrics.filesModified),
          autoRestoreTruncated: true
        });
        for (const rf of verification.safetyGuard?.restoredFiles || []) restoredFilesSet.add(rf);
        if (runState.cancelled) {
          steps[verifyIdx].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: currentMessages, verification };
        }
        const checkOutCombined = (verification.checks || []).map((c) => `${c.name}: ${c.output || ''}`).join('\n');
        const postHookRes = await runPostActionHooks({
          action: 'verification',
          ok: verification.ok,
          output: checkOutCombined,
          error: verification.ok ? '' : verification.summary,
          projectDir
        }).catch(() => ({ ok: true, warnings: [], hookLogs: [] }));
        for (const hl of postHookRes.hookLogs || []) {
          const tag = `${hl.hook}:${hl.status}`;
          if (!hooksTriggered.includes(tag)) {
            hooksTriggered.push(tag);
            if (hooksTriggered.length > 12) hooksTriggered.shift();
          }
        }
        const restoredListNow = Array.from(restoredFilesSet);
        runState.verificationSummary = {
          ok: Boolean(verification.ok),
          summary: String(verification.summary || ''),
          checks: (verification.checks || []).map((check) => ({
            name: String(check.name || check.command || 'Check'),
            ok: Boolean(check.ok),
            summary: check.ok ? 'Passed' : String(check.output || check.summary || 'Needs attention').slice(0, 240)
          })),
          changedFiles: verification.gitDiff?.changedFiles || [],
          ...(postHookRes.warnings?.length ? { hookWarnings: postHookRes.warnings } : {}),
          ...(restoredListNow.length > 0 ? { safetyGuardTriggered: true, restoredFiles: restoredListNow } : {}),
          timestamp: verification.timestamp || Date.now()
        };
        this.emit({ type: 'verification-result', sessionID, verification });
        steps[verifyIdx].status = verification.ok ? 'done' : 'error';

        // Skip redundant Independent Review on zero-diff green verification turns
        if (verification.ok && verification.gitDiff?.isGit && verification.gitDiff.changedFiles.length === 0) {
          steps[reviewIdx].status = 'done';
          steps[reviewIdx].title = 'Independent review (no diff — skipped)';
          verdict = 'PASS';
          runState.reviewVerdict = verdict;
          runState.reviewSummary = 'No workspace files were modified and checks passed.';
          break;
        }

        // Full-Diff Independent Review
        steps[reviewIdx].status = 'in_progress';
        emitStatus('reviewing', 'Reviewing all changes & build checks...', steps);

        const rawFullDiff = String(verification.gitDiff?.fullDiff || '');
        const cappedFullDiff =
          rawFullDiff.length > 10000
            ? rawFullDiff.slice(0, 10000) + '\n... [diff truncated at 10,000 chars for reviewer budget]'
            : rawFullDiff;
        let diffSection = '(Not a Git repository)';
        if (verification.gitDiff?.isGit) {
          diffSection = `Changed Files:\n${verification.gitDiff.changedFiles.join('\n') || '(none)'}\n\nFull Git Diff:\n${cappedFullDiff || '(no uncommitted file diff)'}`;
        } else if (projectDir && aggMetrics.filesModified.size > 0) {
          const excerpts = [];
          let used = 0;
          for (const rawFile of Array.from(aggMetrics.filesModified).slice(0, 6)) {
            if (used >= 8000) break;
            if (isSensitivePath(rawFile)) continue;
            const resolved = path.resolve(projectDir, rawFile);
            const rel = path.relative(path.resolve(projectDir), resolved);
            if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
            try {
              if (!fs.existsSync(resolved)) continue;
              const stat = fs.statSync(resolved);
              if (!stat.isFile() || stat.size > 256 * 1024) continue;
              const cap = Math.min(2000, 8000 - used);
              const content = fs.readFileSync(resolved, 'utf8').slice(0, cap);
              excerpts.push(`--- ${rel.replace(/\\/g, '/')} ---\n${content}`);
              used += content.length;
            } catch {}
          }
          if (excerpts.length > 0) {
            diffSection = `(Non-Git workspace — modified file excerpts):\n${excerpts.join('\n\n')}`;
          }
        }

        const checksSection =
          verification.checks.length > 0
            ? verification.checks
                .map(
                  (c) =>
                    `- ${c.command}: ${c.ok ? 'PASS' : 'FAIL'} (exit ${c.exitCode}, ${(c.durationMs / 1000).toFixed(1)}s)\n${c.ok ? '' : c.output}`
                )
                .join('\n')
            : '(No package.json build/test scripts in this workspace)';

        const reviewerPrompt = [
          `You are an Independent Critic & Verification Reviewer (read-only: DO NOT edit files).`,
          `Do NOT call the "question" tool; write any questions or output directly in Markdown text.`,
          `Inspect the ACTUAL Verification Gate command outputs AND the ACTUAL Git Diff below — do NOT trust prose claims alone.`,
          `If any verification command failed OR the diff has bugs/omissions, end with "VERDICT: FIX_REQUIRED" and list exact concrete fixes.`,
          `Otherwise, end with "VERDICT: PASS".`,
          `\nUser Request:\n${userPrompt}`,
          `\nReal Verification Gate Results (${verification.ok ? 'GREEN' : 'FAILED'}):\n${checksSection}`,
          planMarkdown ? `\n[Approved Plan to Verify Against]:\n${planMarkdown.slice(0, 2200)}` : '',
          `\n${diffSection}`,
          `\nBuilder Summary:\n${builderText.slice(0, 3000)}`
        ].filter(Boolean).join('\n');

        const reviewResult = await this.runChildAgent({
          parentSessionID: sessionID,
          projectDir,
          role: 'Independent Reviewer',
          agentName: 'Independent Code Reviewer',
          model: models.reviewer,
          displayPrompt: `Full-Diff Review (round ${round + 1})`,
          prompt: reviewerPrompt,
          autoFailover,
          timeoutMs,
          networkPreference,
          allowPaidModels,
          runState,
          ephemeral: true
        });
        agentsUsedSet.add('Independent Code Reviewer');
        if (reviewResult?.model) modelsUsedSet.add(reviewResult.model);
        if (runState.cancelled || reviewResult?.status === 'cancelled') {
          steps[reviewIdx].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: currentMessages, verification };
        }

        reviewText = reviewResult.fullOutput || '';
        const failedGate = !verification.ok;
        const reviewAssessment = classifyReviewResult(reviewResult, verification.ok);
        const explicitFix = reviewAssessment.explicitFix;
        const explicitPass = reviewAssessment.verdict === 'PASS';
        const reviewerFailed = reviewAssessment.verdict === 'NEEDS_ATTENTION';
        steps[reviewIdx].status = !failedGate && explicitPass ? 'done' : 'error';

        if (!failedGate && explicitPass) {
          verdict = autoFixCount > 0 ? 'FIX_REQUIRED -> FIXED & VERIFIED' : 'PASS';
          runState.reviewVerdict = verdict;
          runState.reviewSummary = reviewAssessment.summary;
          break;
        }

        if (!failedGate && (reviewerFailed || (!explicitFix && !explicitPass))) {
          verdict = 'NEEDS_ATTENTION';
          runState.reviewVerdict = verdict;
          runState.reviewSummary = reviewAssessment.summary;
          break;
        }

        if (round === maxRepairRounds) {
          verdict = 'NEEDS_ATTENTION';
          runState.reviewVerdict = verdict;
          runState.reviewSummary = reviewAssessment.summary || 'The reviewer or verification gate still needs attention.';
          break;
        }

        // Antigravity Neon-style Bidirectional Friction Hand-Back:
        // If verification fails again (or repeats the same failure signature), hand back
        // to the Planner once to inspect the real errors + diff and emit a Revised Recovery Plan.
        const currentFailureSig = buildFailureSignature(verification);
        const repeatedFailure = Boolean(currentFailureSig && currentFailureSig === lastFailureSignature);
        if (failedGate) lastFailureSignature = currentFailureSig;
        const shouldReplan =
          failedGate &&
          replanCount < 1 &&
          (round >= 1 || repeatedFailure) &&
          (models.planner !== models.builder || isDeepEffort);

        if (shouldReplan) {
          replanCount++;
          aggMetrics.replanCount = replanCount;
          const replanStep = {
            id: `replan-${round + 1}`,
            title: 'Re-plan after check failure',
            status: 'in_progress',
            model: models.planner
          };
          steps.push(replanStep);
          emitStatus('replanning', 'Planner inspecting failed checks and revising the plan...', steps);
          const replanRes = await this.bridge.sendPromptAndWait({
            sessionID,
            text: [
              `You are the Lead Architect & Planner (read-only: DO NOT edit files).`,
              `The Executor hit verification failures. Inspect the previous plan, failed check outputs, and current diff, then write a concise **Revised Recovery Plan** with the root cause and exact steps to fix it.`,
              planMarkdown ? `\n[Previous Plan]:\n${planMarkdown.slice(0, 3000)}` : '',
              `\n[Failed Checks]:\n${checksSection.slice(0, 3000)}`,
              `\n[Current Diff]:\n${cappedFullDiff.slice(0, 4000)}`,
              `\nUser Request:\n${userPrompt}`
            ].filter(Boolean).join('\n'),
            model: models.planner,
            workspaceDir: projectDir,
            autoFailover,
            ...bridgePolicyOpts,
            isCancelled: () => runState.cancelled,
            onModelChange: ({ model: activeM }) => {
              if (!activeM) return;
              modelsUsedSet.add(activeM);
              if (replanStep.model !== activeM) {
                replanStep.model = activeM;
                emitStatus('replanning', 'Planner inspecting failed checks and revising the plan...', steps);
              }
            },
            metadata: {
              isInternalTurn: true,
              internalRole: 'replan',
              displayPrompt: `Revise plan after failed checks (round ${round + 1})`,
              agentId: resolvedAgent?.id,
              agentName: 'Chief Architect & Planner'
            }
          });
          agentsUsedSet.add('Chief Architect & Planner');
          if (replanRes?.model) {
            const usedReplanKey = typeof replanRes.model === 'string'
              ? replanRes.model
              : `${replanRes.model.providerID}/${replanRes.model.id}`;
            modelsUsedSet.add(usedReplanKey);
          }
          recordMetrics(replanRes?.metrics);
          if (runState.cancelled || replanRes?.aborted) {
            replanStep.status = 'cancelled';
            emitStatus('cancelled', 'Stopped by user', steps);
            return { ok: false, cancelled: true, runId, messages: replanRes?.messages || currentMessages, verification };
          }
          const revisedText = extractAssistantText(replanRes?.assistant).trim();
          if (replanRes?.ok && revisedText.length >= 20 && !/^Error:/i.test(revisedText)) {
            planMarkdown = `${planMarkdown ? planMarkdown + '\n\n' : ''}## Revised Recovery Plan\n${revisedText}`;
            replanStep.status = 'done';
          } else {
            replanStep.status = 'error';
          }
        }

        // Repair Pass
        autoFixCount++;
        const fixStep = {
          id: `fix-${round + 1}`,
          title: `Fix & re-verify (pass ${autoFixCount})`,
          status: 'in_progress',
          model: models.builder
        };
        steps.push(fixStep);
        emitStatus('fixing', `Applying fix pass ${autoFixCount} from real errors & review...`, steps);

        const revisedPlanMatch = planMarkdown.match(/## Revised Recovery Plan[\s\S]*$/);
        const truncationNoticeBlock = lastTruncationNotice
          ? `[SAFETY GUARD INTERVENTION]: A previous \`write\` call accidentally truncated or wiped imports from \`${lastTruncationNotice.file}\` (${lastTruncationNotice.reasons.join('; ')}). Gravity Studio restored it to the exact pre-turn content. Do NOT use \`write\` on existing files — re-read exact lines and use minimal targeted \`edit\` calls ONLY.`
          : '';
        const fixPrompt = [
          truncationNoticeBlock,
          scopeGuardNote,
          `Verification Gate Status: ${verification.summary}`,
          failedGate ? `Failed Command Output:\n${checksSection}` : '',
          revisedPlanMatch ? `[Planner Revised Recovery Plan]:\n${revisedPlanMatch[0].slice(0, 3500)}` : '',
          `Independent Reviewer Feedback:\n${reviewText}`,
          SAFE_EDIT_MANDATE,
          `\nFix every concrete error or issue above carefully WITHOUT widening edits to unrelated files for pre-existing unrelated test failures. After your edits, the Verification Gate and Reviewer will run again.`
        ]
          .filter(Boolean)
          .join('\n\n');

        const fixRes = await this.bridge.sendPromptAndWait({
          sessionID,
          text: fixPrompt,
          model: models.builder,
          workspaceDir: projectDir,
          autoFailover,
          safetyGuard: safetyGuardOpt,
          ...bridgePolicyOpts,
          onModelChange: ({ model: activeM }) => {
            if (!activeM) return;
            modelsUsedSet.add(activeM);
            if (fixStep.model !== activeM) {
              fixStep.model = activeM;
              emitStatus('fixing', `Applying fix pass ${autoFixCount} from real errors & review...`, steps);
            }
          },
          isCancelled: () => runState.cancelled,
          metadata: {
            displayPrompt: `Auto-fix pass ${autoFixCount} from Auto-Check & Reviewer`,
            isInternalTurn: true,
            agentId: resolvedAgent?.id,
            agentName: resolvedAgent?.name
          }
        });
        lastTruncationNotice = fixRes?.truncationInterrupted || null;
        if (lastTruncationNotice?.restored && lastTruncationNotice.file) {
          restoredFilesSet.add(lastTruncationNotice.file);
        }
        if (fixRes?.aborted || runState.cancelled) {
          fixStep.status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: fixRes?.messages || currentMessages };
        }
        if (fixRes?.messages) currentMessages = fixRes.messages;
        if (fixRes?.metrics) recordMetrics(fixRes.metrics);
        if (fixRes?.failedOverFrom) failoversCount++;
        builderText = extractAssistantText(fixRes?.assistant) || builderText;
        fixStep.status = fixRes?.ok ? 'done' : 'error';
      }

      const summaryArtifact = this.store.saveArtifact(projectDir, {
        title: `Verification - ${userPrompt.slice(0, 38)}`,
        kind: 'review',
        content: [
          `## Request\n${userPrompt}`,
          `## Verification Gate\n${verification?.summary || 'N/A'}`,
          `## Reviewer Verdict (${verdict})\n${reviewText}`
        ].join('\n\n')
      });
      if (summaryArtifact) {
        this.emit({ type: 'artifact-created', projectDir, artifact: summaryArtifact });
      }

      const reviewerPassed = verdict === 'PASS' || verdict === 'FIX_REQUIRED -> FIXED & VERIFIED';
      const overallSuccess = Boolean((buildRes.ok || autoFixCount > 0) && !lastTruncationNotice && verification?.ok && reviewerPassed);
      this.store.recordTelemetry({
        totalRuns: 1,
        successfulRuns: overallSuccess ? 1 : 0,
        failedRuns: overallSuccess ? 0 : 1,
        verificationPasses: verification?.ok ? 1 : 0,
        verificationFailures: verification && !verification.ok ? 1 : 0,
        autoFixRecoveries: autoFixCount > 0 && overallSuccess ? 1 : 0,
        failovers: failoversCount
      });

      emitStatus(
        overallSuccess ? 'done' : 'done_with_issues',
        overallSuccess
          ? `Verified & complete (${verdict})`
          : verdict === 'NEEDS_ATTENTION'
            ? `Finished, but the independent review needs attention (${verdict})`
            : 'Finished with remaining verification issues',
        steps
      );

      return {
        ok: overallSuccess,
        runId,
        messages: currentMessages,
        activeSkills: activeSkillChips,
        planArtifact,
        summaryArtifact,
        verification,
        reviewVerdict: verdict
      };
    } catch (err) {
      if (!runState.cancelled) {
        const failedSteps = Array.isArray(runState.steps)
          ? runState.steps.map((s) => (s.status === 'in_progress' ? { ...s, status: 'error' } : s))
          : [];
        emitStatus('error', err?.message || 'Task failed', failedSteps);
      }
      throw err;
    } finally {
      if (projectDir && !runState.cancelled) {
        try {
          const stopOk = runState.reviewVerdict !== 'NEEDS_ATTENTION' && runState.verificationSummary?.ok !== false;
          void runStopHooks({
            projectDir,
            ok: stopOk,
            summary: runState.reviewSummary || runState.verificationSummary?.summary || '',
            intent: intentInfo.intent
          }).catch(() => {});
        } catch {}
      }
      this.activeRuns.delete(runId);
      this.approvalWaiters.delete(runId);
      this.permissionPolicyBySession.delete(sessionID);
      this.activePermissionPolicy = this.permissionPolicyBySession.size > 0
        ? Array.from(this.permissionPolicyBySession.values()).pop()
        : 'auto';
    }
  }
}

module.exports = {
  GravityOrchestrator,
  parseChecklistFromPlan,
  isDestructivePermission,
  selectAutoAgent,
  classifyUserIntent,
  classifyIntent,
  looksLikeManualDelegation,
  classifyReviewResult,
  buildScopeGuardNote,
  runParallelTeamHelpers,
  formatTeamFindingsForPlanner,
  pickDiverseHelperModels,
  ANTIGRAVITY_STYLE_GUIDE,
  AUTONOMOUS_EXECUTION_MANDATE,
  SAFE_EDIT_MANDATE
};
