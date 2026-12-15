const { extractAssistantText } = require('./opencodeBridge.cjs');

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
    'Independent review & verification'
  ];
}

function buildSkillContext(skills) {
  if (!Array.isArray(skills) || skills.length === 0) return '';
  return (
    '\n\n[Active In-Work Skills — follow these instructions carefully]:\n' +
    skills
      .map((s) => `### Skill: ${s.name} (${s.slug})\n${String(s.instructions || '').slice(0, 3500)}`)
      .join('\n\n')
  );
}

class GravityOrchestrator {
  constructor({ bridge, store, onEvent }) {
    this.bridge = bridge;
    this.store = store;
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this.sideAgents = [];
    this.activeRuns = new Map();
    this.approvalWaiters = new Map();
  }

  emit(payload) {
    this.onEvent(payload);
  }

  listSideAgents(projectDir) {
    if (!projectDir) return this.sideAgents;
    return this.sideAgents.filter((a) => !a.projectDir || a.projectDir === projectDir);
  }

  upsertSideAgent(record) {
    const idx = this.sideAgents.findIndex((a) => a.id === record.id);
    if (idx === -1) {
      this.sideAgents.unshift(record);
      if (this.sideAgents.length > 40) this.sideAgents.pop();
    } else {
      this.sideAgents[idx] = { ...this.sideAgents[idx], ...record };
    }
    this.emit({ type: 'side-agent-updated', sideAgent: this.sideAgents[idx === -1 ? 0 : idx] });
    return this.sideAgents[idx === -1 ? 0 : idx];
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
      return true;
    }
    return false;
  }

  async runChildAgent({
    parentSessionID,
    projectDir,
    role,
    agentName,
    model,
    prompt,
    displayPrompt,
    autoFailover = true
  }) {
    const id = `sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const record = this.upsertSideAgent({
      id,
      parentSessionID,
      projectDir,
      sessionID: null,
      role,
      agentName,
      model,
      status: 'running',
      prompt: displayPrompt || prompt,
      summary: 'Working...',
      fullOutput: '',
      createdAt: Date.now(),
      completedAt: null
    });

    try {
      const childSession = await this.bridge.createSession({
        title: `${agentName}: ${(displayPrompt || prompt).slice(0, 32)}`,
        parentID: parentSessionID,
        directory: projectDir,
        model
      });
      this.upsertSideAgent({ id, sessionID: childSession.id });

      const res = await this.bridge.sendPromptAndWait({
        sessionID: childSession.id,
        text: prompt,
        model,
        autoFailover,
        timeoutMs: 180000
      });

      const fullOutput = extractAssistantText(res.assistant) || '(No text output)';
      const summary = fullOutput.replace(/\s+/g, ' ').slice(0, 180);
      const usedModel = res.model ? `${res.model.providerID}/${res.model.id}` : model;

      return this.upsertSideAgent({
        id,
        sessionID: childSession.id,
        model: usedModel,
        status: res.ok ? 'done' : 'error',
        summary,
        fullOutput,
        completedAt: Date.now()
      });
    } catch (err) {
      return this.upsertSideAgent({
        id,
        status: 'error',
        summary: err.message,
        fullOutput: `Error: ${err.message}`,
        completedAt: Date.now()
      });
    }
  }

  async spawnSideAgent({
    parentSessionID,
    projectDir,
    role = 'Specialist',
    agentName = 'Side Agent',
    systemPrompt = '',
    model = 'opencode/subq-savant-1.4-free',
    prompt,
    autoSkills = true
  }) {
    const matched = autoSkills ? this.store.matchAutoSkills(prompt, projectDir, 2) : [];
    const skillText = buildSkillContext(matched);
    const fullPrompt = [
      `[Side Agent Role: ${agentName} (${role})]`,
      systemPrompt ? `Instructions: ${systemPrompt}` : '',
      skillText,
      `\nTask:\n${prompt}`
    ]
      .filter(Boolean)
      .join('\n');

    return this.runChildAgent({
      parentSessionID,
      projectDir,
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
    this.upsertSideAgent({
      id: sideAgentId,
      status: 'running',
      summary: 'Replying to follow-up...'
    });
    try {
      const res = await this.bridge.sendPromptAndWait({
        sessionID: existing.sessionID,
        text,
        model: existing.model,
        autoFailover: true
      });
      const reply = extractAssistantText(res.assistant) || '(No text output)';
      const combined = `${existing.fullOutput}\n\n---\n**Follow-up:** ${text}\n\n${reply}`;
      return this.upsertSideAgent({
        id: sideAgentId,
        status: res.ok ? 'done' : 'error',
        summary: reply.replace(/\s+/g, ' ').slice(0, 180),
        fullOutput: combined,
        completedAt: Date.now()
      });
    } catch (err) {
      return this.upsertSideAgent({
        id: sideAgentId,
        status: 'error',
        summary: err.message,
        completedAt: Date.now()
      });
    }
  }

  resolveSkillsForTurn({ userPrompt, projectDir, explicitSkillSlugs = [], autoSkills = true }) {
    const allSkills = this.store.listSkills(projectDir);
    const bySlug = new Map(allSkills.map((s) => [s.slug, s]));
    const selected = [];
    const seen = new Set();

    for (const slug of explicitSkillSlugs) {
      const sk = bySlug.get(slug);
      if (sk && !seen.has(sk.slug)) {
        seen.add(sk.slug);
        selected.push({ ...sk, instructions: String(sk.instructions || '').slice(0, 3500), autoMatched: false });
      }
    }

    if (autoSkills) {
      const matched = this.store.matchAutoSkills(userPrompt, projectDir, 2);
      for (const sk of matched) {
        if (!seen.has(sk.slug)) {
          seen.add(sk.slug);
          selected.push({ ...sk, autoMatched: true });
        }
      }
    }
    return selected;
  }

  async runTask({
    sessionID,
    projectDir,
    userPrompt,
    agent,
    model,
    mode = 'orchestrated',
    requirePlanApproval = false,
    autoSkills = true,
    autoFailover = true,
    explicitSkillSlugs = [],
    files = [],
    screenshotPreview = null,
    orchestrationModels = {}
  }) {
    const runId = `run-${Date.now()}`;
    const runState = { runId, sessionID, cancelled: false };
    this.activeRuns.set(runId, runState);

    const models = {
      planner: orchestrationModels.planner || 'opencode/subq-savant-1.4-free',
      builder: orchestrationModels.builder || model || 'opencode/deepseek-v4.1-flash-free',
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
    const skillContext = buildSkillContext(activeSkills);

    const emitStatus = (stage, focusText, steps) => {
      this.emit({
        type: 'orchestration-status',
        status: {
          runId,
          sessionID,
          mode,
          stage,
          focusText,
          steps,
          activeSkills: activeSkillChips
        }
      });
    };

    try {
      // MODE 1: FAST (Single Model + In-Work Skills + Auto-Failover)
      if (mode === 'fast') {
        const steps = [{ id: 'exec', title: 'Generate solution', status: 'in_progress', model: model || models.builder }];
        emitStatus('building', `Running ${agent?.name || 'Everyday Coder'}...`, steps);

        const fullText = [
          `[Active Persona: ${agent?.name || 'Everyday Coder'}]`,
          agent?.systemPrompt ? `Instructions: ${agent.systemPrompt}` : '',
          skillContext,
          `\nUser Request:\n${userPrompt}`
        ]
          .filter(Boolean)
          .join('\n');

        const res = await this.bridge.sendPromptAndWait({
          sessionID,
          text: fullText,
          files,
          model: model || models.builder,
          autoFailover,
          metadata: {
            displayPrompt: userPrompt,
            agentId: agent?.id,
            agentName: agent?.name,
            screenshotPreview,
            activeSkills: activeSkillChips
          }
        });

        steps[0].status = res.ok ? 'done' : 'error';
        emitStatus('done', 'Completed', steps);
        return { ok: res.ok, runId, messages: res.messages, activeSkills: activeSkillChips };
      }

      // MODE 2 & 3: ORCHESTRATED (2-Model Plan -> Build -> Review) or COUNCIL (Max Accuracy Team)
      const isCouncil = mode === 'council';
      const steps = isCouncil
        ? [
            { id: 'research', title: 'Parallel team research', status: 'in_progress', model: models.researcher },
            { id: 'plan', title: 'Architect implementation plan', status: 'pending', model: models.planner },
            { id: 'build', title: 'Build & execute solution', status: 'pending', model: models.builder },
            { id: 'review', title: 'Independent accuracy review', status: 'pending', model: models.reviewer }
          ]
        : [
            { id: 'plan', title: 'Analyze & design plan', status: 'in_progress', model: models.planner },
            { id: 'build', title: 'Build & execute solution', status: 'pending', model: models.builder },
            { id: 'review', title: 'Independent accuracy review', status: 'pending', model: models.reviewer }
          ];

      let councilContext = '';
      if (isCouncil) {
        emitStatus(
          'researching',
          'Side agents investigating codebase & risks in parallel...',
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
            prompt: `You are a read-only Codebase Researcher. Inspect the project at "${projectDir}" without editing files. Summarize the exact files, existing patterns, and constraints relevant to this request:\n\n${userPrompt}${skillContext}`,
            autoFailover
          }),
          this.runChildAgent({
            parentSessionID: sessionID,
            projectDir,
            role: 'Strategy & Risk Advisor',
            agentName: 'Strategy & Risk Advisor',
            model: models.reviewer,
            displayPrompt: `Identify edge cases & UX risks for: ${userPrompt.slice(0, 80)}`,
            prompt: `You are a Strategy & Risk Advisor. List the top 4 edge cases, potential bugs, or UX traps to avoid when solving this request, and propose concrete verification criteria:\n\n${userPrompt}`,
            autoFailover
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
              autoFailover
            })
          );
        }

        const reports = await Promise.all(parallelTasks);
        if (runState.cancelled) return { ok: false, cancelled: true, runId };

        councilContext =
          '\n\n[Parallel Team Findings]:\n' +
          reports.map((r) => `## ${r.agentName}\n${r.fullOutput}`).join('\n\n');

        steps[0].status = 'done';
        steps[1].status = 'in_progress';
      }

      // STAGE 1: PLANNER (SubQ Savant 1.4 Free)
      const planIdx = isCouncil ? 1 : 0;
      const buildIdx = isCouncil ? 2 : 1;
      const reviewIdx = isCouncil ? 3 : 2;

      emitStatus(
        'planning',
        `Planning with ${models.planner.split('/').pop()}...`,
        steps
      );

      const plannerPrompt = [
        `You are the Lead Architect & Planner (read-only: DO NOT edit files yet).`,
        `Analyze the request and write a concise, accurate implementation plan.`,
        `You MUST include a section starting with "CHECKLIST:" containing 3 to 5 bullet points of concrete steps, followed by "APPROACH:" (files/logic) and "VERIFICATION:" (how to verify correctness).`,
        skillContext,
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
        autoFailover
      });

      if (runState.cancelled) return { ok: false, cancelled: true, runId };

      const planMarkdown = plannerResult.fullOutput || '';
      const planChecklist = parseChecklistFromPlan(planMarkdown);
      const planArtifact = this.store.saveArtifact(projectDir, {
        title: `Plan - ${userPrompt.slice(0, 42)}`,
        kind: 'plan',
        content: planMarkdown
      });
      if (planArtifact) {
        this.emit({ type: 'artifact-created', projectDir, artifact: planArtifact });
      }

      // Replace generic plan steps or attach sub-summary
      steps[planIdx].status = 'done';

      // Optional Plan Approval Gate
      let extraFeedback = '';
      if (requirePlanApproval) {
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

        const decision = await new Promise((resolve) => {
          this.approvalWaiters.set(runId, { resolve });
        });

        if (!decision?.approved || runState.cancelled) {
          emitStatus('cancelled', 'Plan cancelled before editing', steps);
          return { ok: false, cancelled: true, runId };
        }
        if (decision.feedback) {
          extraFeedback = `\nUser Plan Feedback:\n${decision.feedback}`;
        }
      }

      // STAGE 2: BUILDER (DeepSeek V4.1 Flash Free)
      steps[buildIdx].status = 'in_progress';
      emitStatus(
        'building',
        `Building with ${models.builder.split('/').pop()}...`,
        steps
      );

      const builderPrompt = [
        `[Active Persona: ${agent?.name || 'Everyday Coder'}]`,
        agent?.systemPrompt ? `Instructions: ${agent.systemPrompt}` : '',
        skillContext,
        `\n[Approved Plan to Execute]:\n${planMarkdown}`,
        extraFeedback,
        `\nUser Request:\n${userPrompt}`,
        `\nExecute carefully, verify any code edits, and explain the final result clearly in plain English.`
      ]
        .filter(Boolean)
        .join('\n');

      const buildRes = await this.bridge.sendPromptAndWait({
        sessionID,
        text: builderPrompt,
        files,
        model: models.builder,
        autoFailover,
        metadata: {
          displayPrompt: userPrompt,
          agentId: agent?.id,
          agentName: agent?.name,
          screenshotPreview,
          activeSkills: activeSkillChips,
          planArtifactId: planArtifact?.id
        }
      });

      if (runState.cancelled) return { ok: false, cancelled: true, runId, messages: buildRes.messages };

      const builderText = extractAssistantText(buildRes.assistant);
      steps[buildIdx].status = buildRes.ok ? 'done' : 'error';

      // STAGE 3: INDEPENDENT REVIEWER (MiMo V2.6 Flash Free)
      steps[reviewIdx].status = 'in_progress';
      emitStatus(
        'reviewing',
        `Independent review with ${models.reviewer.split('/').pop()}...`,
        steps
      );

      let diffsSummary = '';
      try {
        const diffs = await this.bridge.getDiffs(sessionID);
        if (Array.isArray(diffs) && diffs.length > 0) {
          diffsSummary =
            `\nModified Files (${diffs.length}):\n` +
            diffs.map((d) => `- ${d.file || d.path} (+${d.additions || 0}/-${d.deletions || 0})`).join('\n');
        }
      } catch {}

      const reviewerPrompt = [
        `You are an Independent Critic & Accuracy Verifier (read-only: DO NOT edit files).`,
        `Check whether the Builder's work accurately and completely satisfied the user's request and the plan.`,
        `Be strict about bugs, missing edge cases, wrong assumptions, or unverified claims.`,
        `End your response with an explicit final line: either "VERDICT: PASS" or "VERDICT: FIX_REQUIRED" followed by bullet points of exact fixes needed.`,
        `\nUser Request:\n${userPrompt}`,
        `\nPlan Summary:\n${planMarkdown.slice(0, 2500)}`,
        diffsSummary,
        `\nBuilder Output:\n${builderText.slice(0, 4000)}`
      ]
        .filter(Boolean)
        .join('\n');

      const reviewResult = await this.runChildAgent({
        parentSessionID: sessionID,
        projectDir,
        role: 'Independent Reviewer',
        agentName: 'Independent Code Reviewer',
        model: models.reviewer,
        displayPrompt: `Review: ${userPrompt.slice(0, 85)}`,
        prompt: reviewerPrompt,
        autoFailover
      });

      if (runState.cancelled) return { ok: false, cancelled: true, runId, messages: buildRes.messages };

      const reviewText = reviewResult.fullOutput || '';
      const needsFix = /VERDICT:\s*FIX_REQUIRED/i.test(reviewText);
      steps[reviewIdx].status = 'done';

      let finalMessages = buildRes.messages;

      // Auto-Repair Pass (max 1)
      if (needsFix) {
        const fixStep = {
          id: 'fix',
          title: 'Apply reviewer fixes & re-verify',
          status: 'in_progress',
          model: models.builder
        };
        steps.push(fixStep);
        emitStatus('fixing', 'Applying reviewer fixes automatically...', steps);

        const fixPrompt = [
          `The Independent Reviewer found issues that must be fixed:`,
          reviewText,
          `\nPlease fix every issue listed above, re-verify, and provide the updated final summary.`
        ].join('\n\n');

        const fixRes = await this.bridge.sendPromptAndWait({
          sessionID,
          text: fixPrompt,
          model: models.builder,
          autoFailover,
          metadata: {
            displayPrompt: 'Auto-fix based on Independent Reviewer feedback',
            agentId: agent?.id,
            agentName: agent?.name
          }
        });
        if (fixRes?.messages) finalMessages = fixRes.messages;
        fixStep.status = fixRes?.ok ? 'done' : 'error';
      }

      const summaryArtifact = this.store.saveArtifact(projectDir, {
        title: `Verification - ${userPrompt.slice(0, 38)}`,
        kind: 'review',
        content: `## Request\n${userPrompt}\n\n## Reviewer Verdict\n${reviewText}`
      });
      if (summaryArtifact) {
        this.emit({ type: 'artifact-created', projectDir, artifact: summaryArtifact });
      }

      emitStatus('done', needsFix ? 'Completed with review fixes applied' : 'Verified & complete', steps);

      return {
        ok: true,
        runId,
        messages: finalMessages,
        activeSkills: activeSkillChips,
        planArtifact,
        summaryArtifact,
        reviewVerdict: needsFix ? 'FIX_REQUIRED -> FIXED' : 'PASS'
      };
    } finally {
      this.activeRuns.delete(runId);
      this.approvalWaiters.delete(runId);
    }
  }
}

module.exports = {
  GravityOrchestrator,
  parseChecklistFromPlan
};
