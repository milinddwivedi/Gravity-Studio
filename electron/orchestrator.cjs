const path = require('path');
const { extractAssistantText } = require('./opencodeBridge.cjs');
const verifier = require('./verifier.cjs');
const integrations = require('./integrations.cjs');
const { classifyIntent, isExplicitReadOnlyPrompt: _isExplicitReadOnly } = require('./intentClassifier.cjs');
const { evaluatePermission } = require('./permissionPolicy.cjs');
const { runPreActionHooks } = require('./hooksEngine.cjs');
const {
  gatherRelevantContext,
  resolveProgressiveSkills,
  buildProgressiveSkillContext
} = require('./contextEngine.cjs');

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
  `- Be warm, supportive, transparent, and easy to understand for a non-technical creator.`,
  `- Lead with a crisp 1-2 sentence summary of the outcome or answer, then concise bullet points with exact file names in backticks.`,
  `- Clearly separate what is verified with real tool/command outputs vs. any remaining limits or next steps.`,
  `- Never fabricate command results or claim completion unless verified.`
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

function selectAutoAgent(userPrompt, customAgents = [], opts = {}) {
  const list = Array.isArray(customAgents) && customAgents.length > 0 ? customAgents : [];
  const findById = (id) => list.find((a) => a.id === id) || null;
  const text = String(userPrompt || '').toLowerCase();

  let targetId = 'everyday-coder';
  let reason = 'General coding & implementation';

  if (opts.hasScreenshot || /\b(browser|playwright|webpage|website|localhost|http:\/\/|https:\/\/|console error|click|tab)\b/i.test(text)) {
    targetId = 'browser-ui-agent';
    reason = 'Browser & visual UI task detected';
  } else if (opts.isSelfEnhance || /\b(gravity studio|enhance this app|self-enhance)\b|\/enhance\b/i.test(text)) {
    targetId = 'self-enhancer';
    reason = 'Gravity Studio self-enhancement detected';
  } else if (/\b(ui|ux|layout|curve|curved|border|font|typography|css|style|theme|material|dark mode|light mode|button|sidebar|design)\b/i.test(text)) {
    targetId = 'material3-designer';
    reason = 'UI/UX & visual design task detected';
  } else if (/\b(review|audit|diff|critic|inspect|vulnerability|security|edge case)\b/i.test(text)) {
    targetId = 'independent-critic';
    reason = 'Code review & quality audit detected';
  } else if (/\b(explain|research|how does|where is|architecture|understand|summarize|explore)\b/i.test(text)) {
    targetId = 'codebase-researcher';
    reason = 'Codebase investigation detected';
  } else if (/\b(slow|performance|optimize|memory|lag|speed|fast|bundle)\b/i.test(text)) {
    targetId = 'perf-optimizer';
    reason = 'Performance optimization detected';
  } else if (/\b(brainstorm|idea|ideas|notepad|options|suggest)\b/i.test(text)) {
    targetId = 'brainstorm-coach';
    reason = 'Brainstorming & ideation detected';
  } else if (/\b(architect|multi-file|migration|pipeline|system|database|vercel|supabase|github|integration)\b/i.test(text)) {
    targetId = 'system-architect';
    reason = 'Multi-file engineering plan detected';
  }

  const picked = findById(targetId) || findById('everyday-coder') || list[0] || {
    id: targetId,
    name: 'Everyday Coder',
    systemPrompt: 'Write clean code, verify changes, and explain clearly.'
  };
  return { agent: picked, reason };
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
    const resolvedDir =
      projectDir ||
      (this.activeRuns.size > 0
        ? Array.from(this.activeRuns.values()).find((r) => r.sessionID === sessionID || r.childSessionIDs?.has(sessionID))?.projectDir || ''
        : '');

    for (const perm of permissions) {
      try {
        const pre = await runPreActionHooks({
          action: perm?.type || 'tool',
          permission: perm,
          projectDir: resolvedDir,
          preset: effectivePreset
        });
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
    runState = null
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

    try {
      const childSession = await this.bridge.createSession({
        title: `${agentName}: ${userMsgText.slice(0, 32)}`,
        parentID: parentSessionID,
        directory: cwd || worktreePath || projectDir,
        model
      });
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
        onModelChange: (info) => {
          if (info?.model) runState?.modelsUsed?.add?.(info.model);
          if (typeof onModelChange === 'function') {
            try { onModelChange(info); } catch {}
          }
        },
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
        onModelChange: ({ model: activeModel, previousModel }) => {
          if (activeModel && runState?.modelsUsed) runState.modelsUsed.add(activeModel);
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
    }
  }

  async spawnSideAgent({
    parentSessionID,
    projectDir,
    worktreePath = null,
    role = 'Specialist',
    agentName = 'Side Agent',
    systemPrompt = '',
    model = 'opencode/subq-savant-1.4-free',
    prompt,
    autoSkills = true
  }) {
    const execDir = worktreePath || projectDir;
    const matched = autoSkills ? this.store.matchAutoSkills(prompt, execDir, 2) : [];
    const skillText = buildSkillContext(matched);
    const repoText = buildRepoContext(execDir);
    const fullPrompt = [
      `[Side Agent Role: ${agentName} (${role})]`,
      systemPrompt ? `Instructions: ${systemPrompt}` : '',
      skillText,
      repoText,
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
      model,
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

  resolveSkillsForTurn({ userPrompt, projectDir, explicitSkillSlugs = [], autoSkills = true }) {
    return resolveProgressiveSkills({
      store: this.store,
      userPrompt,
      projectDir,
      explicitSkillSlugs,
      autoSkills
    });
  }

  async runTask({
    sessionID,
    projectDir,
    userPrompt,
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
    const allAgents = this.store.getState().customAgents || [];
    const isAutoAgent = !agent || agent.id === 'auto';
    const intentInfo = classifyIntent(userPrompt, {
      grillOnly,
      hasScreenshot: Boolean(screenshotPreview || (Array.isArray(files) && files.length > 0)),
      isSelfEnhance: /^\/enhance\b/i.test(String(userPrompt || '').trim())
    });
    const autoPick = isAutoAgent
      ? selectAutoAgent(
          intentInfo.intent === 'review'
            ? `review audit ${userPrompt}`
            : intentInfo.intent === 'investigate' || intentInfo.intent === 'explain'
              ? `explain research ${userPrompt}`
              : userPrompt,
          allAgents,
          {
            hasScreenshot: Boolean(screenshotPreview || (Array.isArray(files) && files.length > 0)),
            isSelfEnhance: /^\/enhance\b/i.test(String(userPrompt || '').trim())
          }
        )
      : { agent, reason: '' };
    const resolvedAgent = autoPick.agent;
    const autoRoutedAgent = isAutoAgent
      ? { id: resolvedAgent.id, name: resolvedAgent.name, reason: autoPick.reason }
      : undefined;

    const models = {
      planner: orchestrationModels.planner || 'opencode/subq-savant-1.4-free',
      builder: orchestrationModels.builder || model || resolvedAgent?.recommendedModel || 'opencode/deepseek-v4.1-flash-free',
      reviewer: orchestrationModels.reviewer || 'opencode/mimo-v2.6-flash-free',
      visual: orchestrationModels.visual || 'opencode/nemotron-3.5-super-vl-free',
      researcher: orchestrationModels.researcher || 'opencode/subq-savant-1.4-free'
    };

    const activeSkills = this.resolveSkillsForTurn({
      userPrompt,
      projectDir,
      explicitSkillSlugs,
      autoSkills
    });
    const activeSkillChips = activeSkills.map((s) => ({
      slug: s.slug,
      name: s.name,
      autoMatched: Boolean(s.autoMatched)
    }));
    const allProjectSkills = typeof this.store.listSkills === 'function' ? this.store.listSkills(projectDir) : [];
    const skillContext = buildProgressiveSkillContext(activeSkills, allProjectSkills);
    const gathered = gatherRelevantContext({
      projectDir,
      userPrompt,
      modelKey: model || models.builder,
      files
    });
    const repoContext = gathered.contextText;
    const compactGathered = gatherRelevantContext({
      projectDir,
      userPrompt,
      modelKey: model || models.builder,
      files,
      compact: true
    });
    const compactRepoContext = compactGathered.contextText;
    const mcpContextBlock = await Promise.race([
      integrations.getPluginChatContextSummary(this.bridge, projectDir),
      new Promise((r) => setTimeout(() => r(''), 1500))
    ]).catch(() => '');

    const startedAt = Date.now();
    const modelsUsedSet = new Set();
    const agentsUsedSet = new Set();
    const hooksTriggered = [];
    const aggMetrics = {
      timeToFirstResponseMs: null,
      modelCallCount: 0,
      toolCallCount: 0,
      retryCount: 0,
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
        const readAgentName =
          intentInfo.intent === 'review'
            ? 'Independent Code Reviewer'
            : intentInfo.intent === 'plan'
              ? 'Chief Architect & Planner'
              : 'Codebase Researcher';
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
          ANTIGRAVITY_STYLE_GUIDE,
          mcpContextBlock,
          skillContext,
          repoContext,
          diffContext,
          `\nUser Question:\n${userPrompt}`
        ]
          .filter(Boolean)
          .join('\n');

        const ansRes = await this.bridge.sendPromptAndWait({
          sessionID,
          text: answerPrompt,
          files,
          model: readModel,
          workspaceDir: projectDir,
          autoFailover,
          ...bridgePolicyOpts,
          isCancelled: () => runState.cancelled,
          onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
          metadata: {
            displayPrompt: userPrompt,
            agentId: intentInfo.intent === 'review' ? 'independent-critic' : resolvedAgent?.id,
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
      const canFastTrackQuick =
        mode === 'orchestrated' &&
        intentInfo.intent === 'execute_quick' &&
        !effectiveApproval &&
        effort !== 'deep' &&
        !/\b(plan|architect|review|multi.?file)\b/i.test(userPrompt);
      const effectiveMode =
        (String(model || '').startsWith('ollama/') && mode === 'orchestrated') || canFastTrackQuick
          ? 'fast'
          : mode;
      runState.executionPattern =
        effectiveMode === 'fast'
          ? 'single_agent'
          : isDeepEffort
            ? 'max_team'
            : 'plan_and_build';

      // FAST / QUICK / STREAMLINED LOCAL SINGLE-MODEL PATH
      if (effectiveMode === 'fast') {
        const steps = [
          { id: 'exec', title: 'Editing code & running tools', status: 'in_progress', model: model || models.builder },
          { id: 'verify', title: 'Auto-Check (build & tests)', status: 'pending', model: 'verifier' }
        ];
        emitStatus('building', `Working on your request (${resolvedAgent?.name || 'Everyday Coder'})...`, steps);

        const executionDirective = explicitReadOnly
          ? `[STRICT READ-ONLY CONSTRAINT]: Inspect and read workspace files ONLY. Do NOT edit, write, save, or modify any file.`
          : AUTONOMOUS_EXECUTION_MANDATE;

        const fullText = [
          `[Active Persona: ${resolvedAgent?.name || 'Everyday Coder'}${autoPick.reason ? ` — ${autoPick.reason}` : ''}]`,
          resolvedAgent?.systemPrompt ? `Instructions: ${resolvedAgent.systemPrompt}` : '',
          `[Permission Preset: ${permissionPreset}]`,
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
          ...bridgePolicyOpts,
          isCancelled: () => runState.cancelled,
          onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
          metadata: {
            displayPrompt: userPrompt,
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

        // Zero-tool execution guard: if model handed back manual DIY instructions instead of using tools, force execution retry
        const firstText = extractAssistantText(res.assistant);
        if (
          !explicitReadOnly &&
          res.ok &&
          !runState.cancelled &&
          !hasToolParts(res.assistant) &&
          looksLikeManualDelegation(firstText)
        ) {
          emitStatus('building', 'Executing task directly with workspace tools...', steps);
          const enforceRes = await this.bridge.sendPromptAndWait({
            sessionID,
            text: `You replied with manual instructions instead of executing the task. Invoke your real workspace tools RIGHT NOW in ${projectDir} to actually perform the user's request, then summarize what you changed.\n\nOriginal request:\n${userPrompt}`,
            files,
            model: model || models.builder,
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
            activeSkills: activeSkillChips
          }
          });
          if (enforceRes.aborted || runState.cancelled) {
            steps[0].status = 'cancelled';
            emitStatus('cancelled', 'Stopped by user', steps);
            return { ok: false, cancelled: true, runId, messages: enforceRes.messages };
          }
          if (enforceRes.messages) res = enforceRes;
        }

        steps[0].status = res.ok ? 'done' : 'error';
        if (!res.ok) {
          steps[1].status = 'error';
          emitStatus('error', res.error || 'Model could not finish this step', steps);
          return { ok: false, runId, messages: res.messages, activeSkills: activeSkillChips };
        }

        steps[1].status = 'in_progress';
        emitStatus('verifying', 'Running Auto-Check (build & tests)...', steps);

        const verification = await verifier.runVerificationGate(projectDir, effort);
        runState.verificationSummary = {
          ok: Boolean(verification.ok),
          summary: String(verification.summary || ''),
          checks: (verification.checks || []).map((check) => ({
            name: String(check.name || check.command || 'Check'),
            ok: Boolean(check.ok),
            summary: check.ok ? 'Passed' : String(check.output || check.summary || 'Needs attention').slice(0, 240)
          })),
          changedFiles: verification.gitDiff?.changedFiles || [],
          timestamp: verification.timestamp || Date.now()
        };
        this.emit({ type: 'verification-result', sessionID, verification });
        steps[1].status = verification.ok ? 'done' : 'error';

        const fastSuccess = Boolean(res.ok && verification.ok);
        emitStatus(
          fastSuccess ? 'done' : 'done_with_issues',
          fastSuccess ? 'Done & checks passed' : 'Finished with build warnings',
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
          ok: res.ok,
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
      // Save a safe Git recovery point before edits if repo exists
      await verifier.createGitCheckpoint(projectDir, `pre-${runId}`).catch(() => {});

      const steps = isDeepEffort
        ? [
            { id: 'research', title: 'Investigate codebase', status: 'in_progress', model: models.researcher },
            { id: 'plan', title: 'Plan changes', status: 'pending', model: models.planner },
            { id: 'build', title: 'Edit code & run tools', status: 'pending', model: models.builder },
            { id: 'verify', title: 'Auto-Check (build & tests)', status: 'pending', model: 'verifier' },
            { id: 'review', title: 'Independent review', status: 'pending', model: models.reviewer }
          ]
        : [
            { id: 'plan', title: 'Plan changes', status: 'in_progress', model: models.planner },
            { id: 'build', title: 'Edit code & run tools', status: 'pending', model: models.builder },
            { id: 'verify', title: 'Auto-Check (build & tests)', status: 'pending', model: 'verifier' },
            { id: 'review', title: 'Independent review', status: 'pending', model: models.reviewer }
          ];

      let councilContext = '';
      if (isDeepEffort) {
        emitStatus(
          'researching',
          'Side agents investigating codebase & edge cases in parallel...',
          steps
        );

        const parallelTasks = [
          this.runChildAgent({
            parentSessionID: sessionID,
            projectDir,
            role: 'Codebase Researcher',
            agentName: 'Codebase Researcher',
            model: models.researcher,
            displayPrompt: `Research files & structure for: ${userPrompt.slice(0, 80)}`,
            prompt: `You are a read-only Codebase Researcher. Inspect the project at "${projectDir}" without editing files. Summarize exact files, patterns, and constraints relevant to:\n\n${userPrompt}${skillContext}${compactRepoContext}`,
            autoFailover,
            timeoutMs,
            networkPreference,
            allowPaidModels,
            runState
          }),
          this.runChildAgent({
            parentSessionID: sessionID,
            projectDir,
            role: 'Strategy & Risk Advisor',
            agentName: 'Strategy & Risk Advisor',
            model: models.reviewer,
            displayPrompt: `Identify edge cases & verification criteria for: ${userPrompt.slice(0, 80)}`,
            prompt: `You are a Strategy & Risk Advisor. List the top 4 edge cases, potential bugs, or UX traps to avoid when solving this request, plus concrete verification criteria:\n\n${userPrompt}`,
            autoFailover,
            timeoutMs,
            networkPreference,
            allowPaidModels,
            runState
          })
        ];

        const needsVisual =
          (Array.isArray(files) && files.length > 0) ||
          /\b(ui|layout|css|screen|browser|page|website|design|visual|button)\b/i.test(userPrompt);
        if (needsVisual) {
          parallelTasks.push(
            this.runChildAgent({
              parentSessionID: sessionID,
              projectDir,
              role: 'Visual & UI QA',
              agentName: 'Visual & UI QA',
              model: models.visual,
              displayPrompt: `Visual / UI quality guidance for: ${userPrompt.slice(0, 80)}`,
              prompt: `You are a Google Material Design 3 & Visual QA specialist. Give concise UI, layout, and accessibility guidance for:\n\n${userPrompt}`,
              autoFailover,
              timeoutMs,
              networkPreference,
              allowPaidModels,
              runState
            })
          );
        }

        const reports = await Promise.all(parallelTasks);
        if (runState.cancelled) return { ok: false, cancelled: true, runId };
        for (const r of reports) {
          if (r?.agentName) agentsUsedSet.add(r.agentName);
          if (r?.model) modelsUsedSet.add(r.model);
        }

        const goodReports = reports.filter(
          (r) => r && r.status === 'done' && !/^Error:/i.test(String(r.fullOutput || '').trim())
        );
        councilContext =
          goodReports.length > 0
            ? '\n\n[Parallel Team Findings]:\n' +
              goodReports.map((r) => `## ${r.agentName}\n${r.fullOutput}`).join('\n\n').slice(0, 5000)
            : '';

        steps[0].status = 'done';
      }

      const planIdx = isDeepEffort ? 1 : 0;
      const buildIdx = isDeepEffort ? 2 : 1;
      const verifyIdx = isDeepEffort ? 3 : 2;
      const reviewIdx = isDeepEffort ? 4 : 3;

      // STAGE 1: PLANNER
      steps[planIdx].status = 'in_progress';
      emitStatus('planning', 'Designing implementation plan...', steps);

      const plannerPrompt = [
        `You are the Lead Architect & Planner (read-only: DO NOT edit files yet).`,
        `Do NOT call the "question" tool; write any questions or output directly in Markdown text.`,
        `Analyze the request and write a concise, accurate implementation plan.`,
        `You MUST include a section starting with "CHECKLIST:" containing 3 to 5 bullet points of concrete steps, followed by "APPROACH:" (exact files/changes) and "VERIFICATION:" (how to verify).`,
        skillContext,
        compactRepoContext,
        councilContext,
        `\nProject Folder: ${projectDir}`,
        `\nUser Request:\n${userPrompt}`
      ]
        .filter(Boolean)
        .join('\n');

      const plannerResult = await this.runChildAgent({
        parentSessionID: sessionID,
        projectDir,
        role: 'Lead Planner',
        agentName: 'Chief Architect & Planner',
        model: models.planner,
        displayPrompt: `Plan: ${userPrompt.slice(0, 90)}`,
        prompt: plannerPrompt,
        autoFailover,
        timeoutMs,
        networkPreference,
        allowPaidModels,
        runState
      });
      agentsUsedSet.add('Chief Architect & Planner');
      if (plannerResult?.model) modelsUsedSet.add(plannerResult.model);
      if (runState.cancelled) return { ok: false, cancelled: true, runId };

      let planMarkdown = String(plannerResult.fullOutput || '').trim();
      const planFailed =
        plannerResult.status !== 'done' ||
        /^Error:/i.test(planMarkdown) ||
        planMarkdown.length < 20;

      let planChecklist = [];
      let planArtifact = null;

      if (planFailed) {
        planMarkdown = '';
        steps[planIdx].status = 'error';
        emitStatus('building', 'Planner timed out — continuing directly to Builder...', steps);
      } else {
        // Deep Effort Plan Critique before editing (only when we have a real plan!)
        if (isDeepEffort) {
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
            runState
          });
          if (runState.cancelled) return { ok: false, cancelled: true, runId };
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
      steps[buildIdx].status = 'in_progress';
      emitStatus('building', 'Editing code & running tools...', steps);

      const executionDirective = explicitReadOnly
        ? `[STRICT READ-ONLY CONSTRAINT]: Inspect and read workspace files ONLY. Do NOT edit, write, save, or modify any file.`
        : AUTONOMOUS_EXECUTION_MANDATE;

      const builderPrompt = [
        `[Active Persona: ${resolvedAgent?.name || 'Everyday Coder'}${autoPick.reason ? ` — ${autoPick.reason}` : ''}]`,
        resolvedAgent?.systemPrompt ? `Instructions: ${resolvedAgent.systemPrompt}` : '',
        `[Permission Preset: ${permissionPreset}]`,
        `Do NOT call the "question" tool; write any questions or output directly in Markdown text.`,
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
        ...bridgePolicyOpts,
        isCancelled: () => runState.cancelled,
        onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
        metadata: {
          displayPrompt: userPrompt,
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
        if (retryRes.messages) buildRes = retryRes;
      }

      let currentMessages = buildRes.messages;
      let builderText = extractAssistantText(buildRes.assistant);
      let failoversCount = buildRes.failedOverFrom ? 1 : 0;
      steps[buildIdx].status = buildRes.ok ? 'done' : 'error';

      if (!buildRes.ok) {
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

      // STAGE 3 & 4: AUTO-CHECK -> FULL-DIFF REVIEW -> FIX LOOP
      let verification = null;
      let reviewText = '';
      let verdict = 'PASS';
      let autoFixCount = 0;

      for (let round = 0; round <= maxRepairRounds; round++) {
        if (runState.cancelled) break;

        // Real Auto-Check Runner
        steps[verifyIdx].status = 'in_progress';
        emitStatus('verifying', 'Running Auto-Check (build & tests)...', steps);

        verification = await verifier.runVerificationGate(projectDir, effort);
        if (runState.cancelled) {
          steps[verifyIdx].status = 'cancelled';
          emitStatus('cancelled', 'Stopped by user', steps);
          return { ok: false, cancelled: true, runId, messages: currentMessages, verification };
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
        const diffSection = verification.gitDiff?.isGit
          ? `Changed Files:\n${verification.gitDiff.changedFiles.join('\n') || '(none)'}\n\nFull Git Diff:\n${cappedFullDiff || '(no uncommitted file diff)'}`
          : '(Not a Git repository)';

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
          `\n${diffSection}`,
          `\nBuilder Summary:\n${builderText.slice(0, 3000)}`
        ].join('\n');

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
          runState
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

        const fixPrompt = [
          `Verification Gate Status: ${verification.summary}`,
          failedGate ? `Failed Command Output:\n${checksSection}` : '',
          `Independent Reviewer Feedback:\n${reviewText}`,
          `\nFix every concrete error or issue above carefully. After your edits, the Verification Gate and Reviewer will run again.`
        ]
          .filter(Boolean)
          .join('\n\n');

        const fixRes = await this.bridge.sendPromptAndWait({
          sessionID,
          text: fixPrompt,
          model: models.builder,
          workspaceDir: projectDir,
          autoFailover,
          ...bridgePolicyOpts,
          onModelChange: ({ model: activeM }) => { if (activeM) modelsUsedSet.add(activeM); },
          isCancelled: () => runState.cancelled,
          metadata: {
            displayPrompt: `Auto-fix pass ${autoFixCount} from Auto-Check & Reviewer`,
            isInternalTurn: true,
            agentId: resolvedAgent?.id,
            agentName: resolvedAgent?.name
          }
        });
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
      const overallSuccess = Boolean(buildRes.ok && verification?.ok && reviewerPassed);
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
  ANTIGRAVITY_STYLE_GUIDE,
  AUTONOMOUS_EXECUTION_MANDATE
};
