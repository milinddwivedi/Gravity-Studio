'use strict';

const fs = require('fs');
const path = require('path');
const verifier = require('./verifier.cjs');
const videoPipeline = require('./videoPipeline.cjs');
const { loadWorkspaceRules } = require('./contextEngine.cjs');
const { classifyProviderError } = require('./providerAdapter.cjs');
const { pickDefaultModelKey } = require('./modelCatalogPolicy.cjs');

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');
const SWARMS_FILE_NAME = 'swarms.json';
const MAX_PERSISTED_SWARMS = 40;
const MAX_BOARD_POSTS = 80;
const MAX_CONCURRENCY_READ_ONLY = 2;

function ensureDir(dir) {
  if (!dir) return;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function writeAtomicJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    fs.writeFileSync(filePath, payload, 'utf8');
  }
}

function sanitizeWorkerHandle(raw, fallback = 'worker') {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 24);
  if (!clean || clean === 'all' || clean === 'coordinator' || clean === 'system' || clean === 'user') {
    return fallback;
  }
  return clean;
}

function extractAssistantText(assistant) {
  if (!assistant) return '';
  if (Array.isArray(assistant.content)) {
    return assistant.content
      .filter((p) => p && p.type === 'text' && p.text)
      .map((p) => String(p.text))
      .join('\n')
      .trim();
  }
  return String(assistant.text || '').trim();
}

function isRateLimitOrTransientError(err) {
  const cat = classifyProviderError(err).category;
  if (cat === 'rate_limit' || cat === 'quota' || cat === 'timeout' || cat === 'network_disconnect') return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return /\b(?:429|503|502|504|rate[\s_-]*limit|too many requests|overloaded|temporarily unavailable|capacity|quota)\b/.test(msg);
}

function isModelEligible(modelObj, { allowPaidModels = false, networkPreference = 'either' } = {}) {
  if (!modelObj || !modelObj.key || modelObj.key === 'gravity/auto') return false;
  const key = String(modelObj.key);
  const isOffline = Boolean(modelObj.isOffline || key.startsWith('ollama/'));
  if (networkPreference === 'offline' && !isOffline) return false;
  if (networkPreference === 'online' && isOffline) return false;
  if (!allowPaidModels) {
    if (
      modelObj.accessClass === 'paid' ||
      modelObj.freeTierZeroQuota === true ||
      modelObj.capabilityTestOutcome === 'paid-only-on-free'
    ) {
      return false;
    }
  }
  return true;
}

function selectSwarmModels({
  preferredModel = null,
  availableModels = [],
  count = 3,
  allowPaidModels = false,
  networkPreference = 'either'
} = {}) {
  const list = Array.isArray(availableModels) ? availableModels : [];
  const eligible = list.filter((m) => isModelEligible(m, { allowPaidModels, networkPreference }));

  const rankFreePriority = (m) => {
    const key = String(m?.key || '');
    const isOffline = Boolean(m?.isOffline || key.startsWith('ollama/'));
    if (networkPreference === 'offline') return isOffline ? 0 : 99;
    if (!allowPaidModels) {
      if (/^opencode\/.*-free$/i.test(key)) return 0;
      if (key.startsWith('google/') && m?.capabilityTestOutcome === 'verified-coding' && !m?.freeTierZeroQuota) return 1;
      if (!isOffline && !key.startsWith('google/')) return 2;
      if (!isOffline) return 3;
      return 4;
    }
    if (!isOffline) return 0;
    return 1;
  };

  const rankedEligible = [...eligible].sort((a, b) => rankFreePriority(a) - rankFreePriority(b));
  const hasHealthyOpenCodeFree = rankedEligible.some((m) => /^opencode\/.*-free$/i.test(String(m?.key || '')));

  // Preferred model check
  let preferredObj = preferredModel && preferredModel !== 'gravity/auto'
    ? list.find((m) => m.key === preferredModel)
    : null;
  let preferredKey = null;

  if (preferredObj && isModelEligible(preferredObj, { allowPaidModels, networkPreference })) {
    const unverifiedGoogleOnFree =
      !allowPaidModels &&
      networkPreference !== 'offline' &&
      hasHealthyOpenCodeFree &&
      String(preferredObj.key).startsWith('google/') &&
      preferredObj.capabilityTestOutcome !== 'verified-coding';
    preferredKey = unverifiedGoogleOnFree ? null : preferredObj.key;
  } else if (preferredModel && preferredModel !== 'gravity/auto' && !preferredObj) {
    const looksOffline = String(preferredModel).startsWith('ollama/');
    if (networkPreference === 'offline' && !looksOffline) {
      preferredKey = null;
    } else if (networkPreference === 'online' && looksOffline) {
      preferredKey = null;
    } else if (!allowPaidModels && hasHealthyOpenCodeFree && String(preferredModel).startsWith('google/')) {
      preferredKey = null;
    } else {
      preferredKey = preferredModel;
    }
  }

  if (networkPreference === 'offline' && !preferredKey && rankedEligible.length === 0) {
    throw new Error('Offline mode is active, but no local Ollama model is ready. Start Ollama or switch network preference.');
  }

  const pool = [];
  if (preferredKey) pool.push(preferredKey);
  for (const m of rankedEligible) {
    if (m.key && !pool.includes(m.key)) pool.push(m.key);
  }

  if (pool.length === 0) {
    if (networkPreference === 'offline') {
      throw new Error('Offline mode is active, but no local Ollama model is ready.');
    }
    throw new Error('No eligible free model is available right now. Check OpenCode or Ollama status.');
  }

  const assigned = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    assigned.push(pool[i % pool.length]);
  }
  return { assigned, pool };
}

function buildSwarmPlan({ goal = '', projectDir = '', isQuickChat = false } = {}) {
  const cleanGoal = String(goal || '').trim();
  const isVideo = videoPipeline.detectVideoWorkflowTask({
    userPrompt: cleanGoal,
    projectDir: projectDir || ''
  });

  const looksReadOnlyResearch =
    isQuickChat ||
    !projectDir ||
    (!/\b(?:build|create|implement|fix|update|edit|modify|add|write|refactor|delete|remove|render|produce|generate)\b/i.test(cleanGoal) &&
      /\b(?:audit|analyze|analyse|review|research|compare|explain|summarize|summarise|plan|investigate|check|report|evaluate|strategy)\b/i.test(cleanGoal));

  if (isVideo) {
    return {
      domain: 'video',
      workers: [
        {
          name: 'director',
          role: 'Creative Director',
          phase: 1,
          canEdit: false,
          brief: `Design the creative direction, opening hook, shot pacing, typography, color mood, and anti-AI editorial craft plan for: "${cleanGoal}". Output concrete creative specs (do NOT render or edit files).`
        },
        {
          name: 'producer',
          role: 'Video Producer',
          phase: 2,
          canEdit: true,
          brief: `Produce and render the requested video deliverable for: "${cleanGoal}", following @director's creative plan. Save ONE clean output file inside the workspace without overwriting source footage.`
        },
        {
          name: 'qa-critic',
          role: 'Video QA Critic',
          phase: 3,
          canEdit: false,
          brief: `Evaluate @producer's deliverable and automated Video QA findings against creative polish, pacing, framing, and audio quality for: "${cleanGoal}". Report honest pass/warn/fix notes (read-only).`
        }
      ]
    };
  }

  if (looksReadOnlyResearch) {
    return {
      domain: 'research',
      workers: [
        {
          name: 'researcher',
          role: 'Lead Researcher',
          phase: 1,
          canEdit: false,
          brief: `Gather concrete facts, structure, and evidence for: "${cleanGoal}". Stay read-only and cite only real observed facts.`
        },
        {
          name: 'critic',
          role: 'Strategy & Risk Critic',
          phase: 1,
          canEdit: false,
          brief: `Stress-test assumptions, edge cases, risks, and missing details for: "${cleanGoal}". Stay read-only and focus on blind spots.`
        },
        {
          name: 'editor',
          role: 'Synthesis Editor',
          phase: 2,
          canEdit: false,
          brief: `Combine @researcher and @critic findings on the shared board into a clear, plain-English executive summary with recommended next steps for: "${cleanGoal}".`
        }
      ]
    };
  }

  return {
    domain: 'code',
    workers: [
      {
        name: 'architect',
        role: 'System Architect',
        phase: 1,
        canEdit: false,
        brief: `Inspect the workspace (read-only) for: "${cleanGoal}". Identify exact files to modify, key constraints, edge cases, and a safe implementation plan for @builder.`
      },
      {
        name: 'builder',
        role: 'Lead Builder',
        phase: 2,
        canEdit: true,
        brief: `Implement the requested changes cleanly for: "${cleanGoal}", following @architect's board findings. You are the single writer in this workspace — keep edits minimal, accurate, and complete.`
      },
      {
        name: 'verifier',
        role: 'Independent Verifier',
        phase: 3,
        canEdit: false,
        brief: `Independently review @builder's changes (read-only) against "${cleanGoal}". Check edge cases, error handling, and real build/test results. Report honest findings.`
      }
    ]
  };
}

class SwarmEngine {
  constructor({
    bridge,
    store = null,
    orchestrator = null,
    dataDir = DEFAULT_DATA_DIR,
    onEvent = () => {}
  } = {}) {
    this.bridge = bridge;
    this.store = store;
    this.orchestrator = orchestrator;
    this.dataDir = dataDir || DEFAULT_DATA_DIR;
    this.filePath = path.join(this.dataDir, SWARMS_FILE_NAME);
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this.activeControllers = new Map();
    this.swarms = this._loadAndRecover();
  }

  _loadAndRecover() {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const list = Array.isArray(parsed?.swarms) ? parsed.swarms : [];
      let dirty = false;
      const now = Date.now();
      for (const sw of list) {
        if (['planning', 'running', 'synthesizing'].includes(sw.status)) {
          sw.status = 'interrupted';
          sw.completedAt = sw.completedAt || now;
          sw.updatedAt = now;
          dirty = true;
        }
        if (Array.isArray(sw.workers)) {
          for (const w of sw.workers) {
            if (['queued', 'working'].includes(w.status)) {
              w.status = 'interrupted';
              w.summary = 'Interrupted when Gravity Studio closed';
              w.completedAt = w.completedAt || now;
              dirty = true;
            }
          }
        }
      }
      if (dirty) {
        writeAtomicJson(this.filePath, { version: 1, updatedAt: now, swarms: list.slice(0, MAX_PERSISTED_SWARMS) });
      }
      return list.slice(0, MAX_PERSISTED_SWARMS);
    } catch {
      return [];
    }
  }

  _persist() {
    this.swarms = this.swarms.slice(0, MAX_PERSISTED_SWARMS);
    writeAtomicJson(this.filePath, {
      version: 1,
      updatedAt: Date.now(),
      swarms: this.swarms
    });
  }

  _emitSwarm(swarm) {
    if (!swarm) return;
    swarm.updatedAt = Date.now();
    this._persist();
    try {
      this.onEvent({ type: 'swarm-updated', swarm: JSON.parse(JSON.stringify(swarm)) });
    } catch {}
  }

  _postToBoard(swarm, { author, authorRole = '', mentions = [], kind = 'update', text }) {
    const post = {
      id: `post-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      author: String(author || 'coordinator'),
      authorRole: String(authorRole || ''),
      mentions: Array.isArray(mentions) ? mentions : [],
      kind,
      text: String(text || '').trim().slice(0, 6000),
      createdAt: Date.now()
    };
    swarm.board = [...(swarm.board || []), post].slice(-MAX_BOARD_POSTS);
    return post;
  }

  _getBoardContext(swarm, maxPosts = 10) {
    const posts = (swarm.board || []).slice(-maxPosts);
    if (!posts.length) return '';
    return posts
      .map((p) => {
        const mentionStr = p.mentions?.length ? ` -> ${p.mentions.join(' ')}` : '';
        return `[${p.author}${p.authorRole ? ` · ${p.authorRole}` : ''}${mentionStr}]: ${String(p.text || '').slice(0, 1200)}`;
      })
      .join('\n\n');
  }

  async _resolveAvailableModels(projectDir) {
    try {
      if (this.bridge && typeof this.bridge.listModels === 'function') {
        const res = await this.bridge.listModels(projectDir);
        if (Array.isArray(res?.models)) return res.models;
        if (Array.isArray(res)) return res;
      }
    } catch {}
    return [];
  }

  async _runWorkerTurn(swarm, worker, promptText, opts = {}) {
    const {
      allowPaidModels = false,
      networkPreference = 'either',
      autoFailover = true,
      timeoutMs = 120000,
      fallbackPool = []
    } = opts;

    const ctrl = this.activeControllers.get(swarm.id);
    if (!ctrl) {
      const nextCtrl = { cancelled: false, workerControls: new Map() };
      this.activeControllers.set(swarm.id, nextCtrl);
    }
    const swarmCtrl = this.activeControllers.get(swarm.id);
    const wCtrl = { cancelled: false, sessionID: null };
    swarmCtrl.workerControls.set(worker.name, wCtrl);

    if (swarmCtrl.cancelled) {
      worker.status = 'cancelled';
      worker.summary = 'Stopped before starting';
      worker.completedAt = Date.now();
      this._emitSwarm(swarm);
      return worker;
    }

    worker.status = 'working';
    worker.startedAt = Date.now();
    worker.error = undefined;
    worker.summary = 'Working on assignment...';
    this._emitSwarm(swarm);

    const execDir = swarm.projectDir || swarm.outputRoot || process.cwd();
    let childId = null;

    const executeAttempt = async (modelToUse) => {
      const child = await this.bridge.createSession({
        directory: execDir,
        title: `Swarm @${worker.name}`,
        parentID: swarm.sessionID || undefined
      });
      childId = child?.id || null;
      wCtrl.sessionID = childId;

      if (swarmCtrl.cancelled || wCtrl.cancelled) {
        if (childId) await this.bridge.interruptSession?.(childId).catch(() => {});
        return { aborted: true, ok: false };
      }

      let rulesBlock = '';
      try {
        const wsRules = loadWorkspaceRules(execDir, { userPrompt: promptText, learnDataDir: this.dataDir });
        if (wsRules?.text) {
          rulesBlock = `[Workspace Rules & Learned Preferences]:\n${wsRules.text.slice(0, 2200)}`;
        }
      } catch {}

      const fullPrompt = [
        `[SWARM WORKER: @${worker.name} (${worker.role})]`,
        `[Swarm Goal]: ${swarm.goal}`,
        `[Access Mode]: ${worker.canEdit ? 'WRITER (single-writer lock in workspace)' : 'READ-ONLY (do NOT modify files)'}`,
        rulesBlock,
        `[Shared Swarm Board Context]:`,
        this._getBoardContext(swarm, 8) || '(No prior posts yet)',
        '',
        `[Your Assignment]:`,
        promptText,
        '',
        'Write a crisp, concrete, evidence-based update for the swarm board. Do NOT claim actions you did not execute.'
      ].filter(Boolean).join('\n');

      return this.bridge.sendPromptAndWait({
        sessionID: childId,
        text: fullPrompt,
        model: modelToUse,
        workspaceDir: execDir,
        autoFailover,
        timeoutMs,
        isChildSession: true,
        emitSessionUpdates: false,
        allowPaidModels: Boolean(allowPaidModels),
        networkPreference,
        isCancelled: () => Boolean(swarmCtrl.cancelled || wCtrl.cancelled),
        onPermissions: async (sid, perms) => {
          if (this.onChildPermissions) {
            await this.onChildPermissions(sid, perms, {
              projectDir: execDir,
              readOnly: !worker.canEdit,
              authorizedWorkspaces: swarm.additionalWorkspaces || []
            });
          } else {
            // Safe fallback: reject mutating permissions on read-only workers
            const { evaluatePermission } = require('./permissionPolicy.cjs');
            for (const p of perms || []) {
              const res = evaluatePermission({
                permission: p,
                preset: 'auto',
                projectDir: execDir,
                authorizedWorkspaces: swarm.additionalWorkspaces || [],
                readOnly: !worker.canEdit
              });
              if (res.decision === 'deny') {
                await this.bridge.replyPermission?.(sid, p.id, 'reject', res.reason || 'Blocked by swarm worker policy.').catch(() => {});
              } else if (res.decision === 'allow') {
                await this.bridge.replyPermission?.(sid, p.id, 'once').catch(() => {});
              }
            }
          }
        },
        onModelChange: (info) => {
          if (info?.model) {
            worker.model = info.model;
            if (!swarm.modelsUsed.includes(info.model)) swarm.modelsUsed.push(info.model);
            this._emitSwarm(swarm);
          }
        }
      });
    };

    let activeModel = worker.model;
    try {
      let res;
      try {
        res = await executeAttempt(activeModel);
      } catch (firstErr) {
        if (!swarmCtrl.cancelled && !wCtrl.cancelled && autoFailover && isRateLimitOrTransientError(firstErr)) {
          const alt = fallbackPool.find((k) => k && k !== activeModel);
          if (alt) {
            this._postToBoard(swarm, {
              author: 'coordinator',
              authorRole: 'Swarm Coordinator',
              mentions: [`@${worker.name}`],
              kind: 'system',
              text: `Temporary rate limit on ${activeModel}. Retrying @${worker.name} sequentially with ${alt}.`
            });
            activeModel = alt;
            worker.model = alt;
            if (!swarm.modelsUsed.includes(alt)) swarm.modelsUsed.push(alt);
            this._emitSwarm(swarm);
            if (childId && typeof this.bridge?.deleteSession === 'function') {
              await this.bridge.deleteSession(childId).catch(() => {});
              childId = null;
            }
            res = await executeAttempt(alt);
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }

      if (!res?.ok && !res?.aborted && !swarmCtrl.cancelled && !wCtrl.cancelled && autoFailover && isRateLimitOrTransientError(res?.error)) {
        const alt = fallbackPool.find((k) => k && k !== activeModel);
        if (alt) {
          this._postToBoard(swarm, {
            author: 'coordinator',
            authorRole: 'Swarm Coordinator',
            mentions: [`@${worker.name}`],
            kind: 'system',
            text: `Provider reported rate limit on ${activeModel}. Retrying @${worker.name} sequentially with ${alt}.`
          });
          activeModel = alt;
          worker.model = alt;
          if (!swarm.modelsUsed.includes(alt)) swarm.modelsUsed.push(alt);
          this._emitSwarm(swarm);
          if (childId && typeof this.bridge?.deleteSession === 'function') {
            await this.bridge.deleteSession(childId).catch(() => {});
            childId = null;
          }
          res = await executeAttempt(alt);
        }
      }

      if (swarmCtrl.cancelled || wCtrl.cancelled || res?.aborted) {
        worker.status = 'cancelled';
        worker.summary = 'Stopped by user';
        worker.completedAt = Date.now();
        this._postToBoard(swarm, {
          author: worker.name,
          authorRole: worker.role,
          mentions: ['@coordinator'],
          kind: 'status',
          text: 'Stopped by user.'
        });
        this._emitSwarm(swarm);
        return worker;
      }

      const usedModel = res?.model ? `${res.model.providerID}/${res.model.id}` : activeModel;
      worker.model = usedModel;
      if (usedModel && !swarm.modelsUsed.includes(usedModel)) swarm.modelsUsed.push(usedModel);

      if (res?.ok) {
        const out = extractAssistantText(res.assistant) || 'Completed with no text output.';
        worker.status = 'done';
        worker.fullOutput = out;
        worker.summary = out.replace(/\s+/g, ' ').slice(0, 180);
        worker.completedAt = Date.now();
        worker.turns = [...(worker.turns || []), { role: 'assistant', text: out, createdAt: Date.now() }].slice(-20);
        this._postToBoard(swarm, {
          author: worker.name,
          authorRole: worker.role,
          mentions: ['@coordinator'],
          kind: 'result',
          text: out
        });
      } else {
        const errMsg = String(res?.error?.message || res?.error || 'Worker did not return a usable result.');
        worker.status = 'error';
        worker.error = errMsg;
        worker.summary = errMsg.slice(0, 180);
        worker.fullOutput = errMsg;
        worker.completedAt = Date.now();
        this._postToBoard(swarm, {
          author: worker.name,
          authorRole: worker.role,
          mentions: ['@coordinator'],
          kind: 'error',
          text: `Failed: ${errMsg}`
        });
      }
    } catch (err) {
      const stopped = Boolean(swarmCtrl.cancelled || wCtrl.cancelled);
      const errMsg = stopped ? 'Stopped by user' : String(err?.message || err || 'Unknown worker error');
      worker.status = stopped ? 'cancelled' : 'error';
      worker.summary = errMsg.slice(0, 180);
      worker.fullOutput = errMsg;
      if (!stopped) worker.error = errMsg;
      worker.completedAt = Date.now();
      this._postToBoard(swarm, {
        author: worker.name,
        authorRole: worker.role,
        mentions: ['@coordinator'],
        kind: stopped ? 'status' : 'error',
        text: stopped ? 'Stopped by user.' : `Failed: ${errMsg}`
      });
    } finally {
      swarmCtrl.workerControls.delete(worker.name);
      if (childId && typeof this.bridge?.deleteSession === 'function') {
        try {
          await this.bridge.deleteSession(childId);
        } catch {}
      }
      this._emitSwarm(swarm);
    }
    return worker;
  }

  _buildSynthesis(swarm) {
    const doneCount = swarm.workers.filter((w) => w.status === 'done').length;
    const errWorkers = swarm.workers.filter((w) => w.status === 'error');
    const cancelledWorkers = swarm.workers.filter((w) => w.status === 'cancelled');

    const sections = [
      `### Swarm Summary (${doneCount}/${swarm.workers.length} workers completed)`,
      ''
    ];
    for (const w of swarm.workers) {
      const badge = w.status === 'done' ? 'Done' : w.status === 'error' ? 'Failed' : w.status === 'cancelled' ? 'Stopped' : w.status;
      sections.push(`- **@${w.name} (${w.role}) — ${badge}** (\`${w.model}\`): ${w.summary || 'No output'}`);
    }
    if (swarm.verification) {
      sections.push('');
      sections.push(`**Verification:** ${swarm.verification.ok ? 'PASSED' : 'FAILED / WARNINGS'} — ${swarm.verification.summary || ''}`);
    }
    if (errWorkers.length > 0) {
      sections.push('');
      sections.push(`**Issues to note:** ${errWorkers.map((w) => `@${w.name}: ${w.error || w.summary}`).join('; ')}`);
    } else if (cancelledWorkers.length > 0) {
      sections.push('');
      sections.push(`**Stopped workers:** ${cancelledWorkers.map((w) => `@${w.name}`).join(', ')}`);
    }
    return sections.join('\n');
  }

  async startSwarm({
    sessionID,
    projectDir = '',
    outputRoot = '',
    additionalWorkspaces = [],
    isQuickChat = false,
    goal,
    model = null,
    availableModels = null,
    allowPaidModels = false,
    networkPreference = 'either',
    autoFailover = true,
    runVerification = true,
    allowSilent = null,
    qaRepair = false,
    profile = '',
    attachedVideoPath = '',
    attachedVideoPaths = [],
    attachedAudioPaths = [],
    attachedMediaPaths = [],
    timeoutMs = 120000
  } = {}) {
    const cleanGoal = String(goal || '').trim();
    if (!cleanGoal) {
      return { ok: false, error: 'Please describe your goal after /swarm.' };
    }

    const effectiveOutputRoot = outputRoot || projectDir || '';
    const normalizedAdditionalWorkspaces = Array.isArray(additionalWorkspaces) ? additionalWorkspaces : [];
    const extraWorkspaceDirs = normalizedAdditionalWorkspaces
      .map((w) => (typeof w === 'string' ? w : (w && typeof w.path === 'string' ? w.path : '')))
      .filter(Boolean);
    const effectiveAllowSilent =
      typeof allowSilent === 'boolean'
        ? allowSilent
        : /\b(?:silent|no\s+audio|no\s+music|mute|muted|without\s+(?:audio|sound|music))\b/i.test(cleanGoal);

    const plan = buildSwarmPlan({ goal: cleanGoal, projectDir: projectDir || effectiveOutputRoot, isQuickChat });
    const modelsList = Array.isArray(availableModels)
      ? availableModels
      : await this._resolveAvailableModels(projectDir);

    let modelSelection;
    try {
      modelSelection = selectSwarmModels({
        preferredModel: model,
        availableModels: modelsList,
        count: plan.workers.length,
        allowPaidModels,
        networkPreference
      });
    } catch (err) {
      return { ok: false, error: err?.message || 'No eligible model available for swarm.' };
    }

    const now = Date.now();
    const swarmId = `swarm-${now}-${Math.random().toString(16).slice(2, 7)}`;
    let videoPrepContext = null;
    let preVideoSnapshot = null;
    if (plan.domain === 'video' && (effectiveOutputRoot || projectDir)) {
      try {
        videoPrepContext = await videoPipeline.prepareVideoProductionContext({
          userPrompt: cleanGoal,
          projectDir: isQuickChat ? '' : projectDir,
          outputRoot: effectiveOutputRoot,
          runId: swarmId,
          additionalWorkspaces: normalizedAdditionalWorkspaces,
          attachedVideoPath,
          attachedVideoPaths,
          attachedAudioPaths,
          attachedMediaPaths
        });
      } catch {}
      preVideoSnapshot =
        videoPrepContext?.preSnapshot ||
        videoPipeline.snapshotVideoOutputs([effectiveOutputRoot, projectDir, ...extraWorkspaceDirs].filter(Boolean));
    }

    const swarm = {
      id: swarmId,
      sessionID: sessionID || null,
      projectDir: projectDir || '',
      outputRoot: effectiveOutputRoot,
      additionalWorkspaces: normalizedAdditionalWorkspaces,
      isQuickChat: Boolean(isQuickChat),
      goal: cleanGoal,
      domain: plan.domain,
      status: 'running',
      workers: plan.workers.map((w, idx) => ({
        name: sanitizeWorkerHandle(w.name, `worker-${idx + 1}`),
        role: w.role,
        phase: w.phase,
        canEdit: Boolean(w.canEdit),
        brief: videoPrepContext?.contextBlock && (idx === 0 || w.canEdit)
          ? `${w.brief}\n\n${videoPrepContext.contextBlock}`
          : w.brief,
        model: modelSelection.assigned[idx],
        status: 'queued',
        summary: 'Waiting for turn...',
        fullOutput: '',
        turns: [],
        createdAt: now,
        startedAt: null,
        completedAt: null
      })),
      board: [],
      modelsUsed: Array.from(new Set(modelSelection.assigned)),
      allowPaidModels: Boolean(allowPaidModels),
      networkPreference,
      autoFailover: Boolean(autoFailover),
      verification: null,
      finalSynthesis: '',
      createdAt: now,
      updatedAt: now,
      completedAt: null
    };

    const ctrl = { cancelled: false, workerControls: new Map(), activeOps: 1 };
    this.activeControllers.set(swarmId, ctrl);
    this.swarms.unshift(swarm);

    this._postToBoard(swarm, {
      author: 'coordinator',
      authorRole: 'Swarm Coordinator',
      mentions: ['@all'],
      kind: 'brief',
      text: `Started ${plan.domain} swarm for: "${cleanGoal}" with ${swarm.workers.length} specialists (${swarm.workers.map((w) => `@${w.name}`).join(', ')}).`
    });
    for (const w of swarm.workers) {
      this._postToBoard(swarm, {
        author: 'coordinator',
        authorRole: 'Swarm Coordinator',
        mentions: [`@${w.name}`],
        kind: 'brief',
        text: `${w.role} (${w.canEdit ? 'single writer' : 'read-only'}): ${w.brief}`
      });
    }
    this._emitSwarm(swarm);

    try {
      const buildFullVideoVerification = (qa, { repairAttempted = false } = {}) => {
        const videos = Array.isArray(qa?.videos) ? qa.videos : [];
        const checks = Array.isArray(qa?.checks) ? qa.checks : [];
        const gates = Array.isArray(qa?.gates)
          ? qa.gates
          : videos.flatMap((v) =>
              (Array.isArray(v.gates) ? v.gates : []).map((g) => ({
                video: v.name,
                gate: g.gate,
                status: g.status,
                detail: g.detail
              }))
            );
        const primaryVideo = videos[0] || null;
        return {
          ok: Boolean(qa?.ok),
          missingOutput: Boolean(qa?.missingOutput),
          summary: String(
            qa?.summary ||
              (videos.length ? `${videos.length} video file(s) checked.` : 'No video file was generated or modified.')
          ),
          profile: String(qa?.profile || primaryVideo?.profile || profile || ''),
          contactSheetPath: qa?.contactSheetPath || primaryVideo?.contactSheetPath || '',
          qaReportPath: qa?.qaReportPath || primaryVideo?.qaReportPath || '',
          videos,
          checks,
          gates,
          ...(qa?.gitDiff ? { gitDiff: qa.gitDiff } : {}),
          ...(repairAttempted ? { repairAttempted: true } : {}),
          timestamp: qa?.timestamp || Date.now()
        };
      };

      const runVideoQaCheck = async ({ repairAttempted = false } = {}) => {
        const qaArgs = {
          outputRoot: effectiveOutputRoot,
          projectDir: isQuickChat ? '' : projectDir,
          additionalWorkspaces: normalizedAdditionalWorkspaces,
          preSnapshot: preVideoSnapshot,
          reserved: videoPrepContext?.reserved || null,
          allowSilent: effectiveAllowSilent,
          profile
        };
        const found = videoPipeline.findChangedVideoFiles({
          outputRoot: qaArgs.outputRoot,
          projectDir: qaArgs.projectDir,
          additionalWorkspaces: qaArgs.additionalWorkspaces,
          preSnapshot: qaArgs.preSnapshot,
          reserved: qaArgs.reserved
        });
        const qa = await videoPipeline.verifyVideoDeliverables(qaArgs);
        if (found.length === 0 && qa && !qa.missingOutput) {
          qa.missingOutput = true;
        }
        return buildFullVideoVerification(qa, { repairAttempted });
      };

      const phases = Array.from(new Set(swarm.workers.map((w) => w.phase))).sort((a, b) => a - b);
      let videoQaBeforeCriticDone = false;
      let videoQaRepairAttempted = false;
      for (let phaseIdx = 0; phaseIdx < phases.length; phaseIdx++) {
        const phase = phases[phaseIdx];
        if (ctrl.cancelled) break;
        const group = swarm.workers.filter((w) => w.phase === phase);
        const writers = group.filter((w) => w.canEdit);
        const readers = group.filter((w) => !w.canEdit);

        // Run read-only workers with bounded concurrency (max 2)
        for (let i = 0; i < readers.length; i += MAX_CONCURRENCY_READ_ONLY) {
          if (ctrl.cancelled) break;
          const batch = readers.slice(i, i + MAX_CONCURRENCY_READ_ONLY);
          await Promise.all(
            batch.map((w) =>
              this._runWorkerTurn(swarm, w, w.brief, {
                allowPaidModels,
                networkPreference,
                autoFailover,
                timeoutMs,
                fallbackPool: modelSelection.pool
              })
            )
          );
        }

        // Enforce single-writer serialization for editing workers
        for (const w of writers) {
          if (ctrl.cancelled) break;
          await this._runWorkerTurn(swarm, w, w.brief, {
            allowPaidModels,
            networkPreference,
            autoFailover,
            timeoutMs,
            fallbackPool: modelSelection.pool
          });
        }

        // Abort downstream phases if Phase 1 completely failed (prevents wasted edits/reviews)
        if (phaseIdx === 0 && !ctrl.cancelled && group.length > 0 && group.every((w) => w.status === 'error')) {
          this._postToBoard(swarm, {
            author: 'coordinator',
            authorRole: 'Swarm Coordinator',
            mentions: ['@all'],
            kind: 'error',
            text: `Phase 1 failed for all workers (${group.map((w) => `@${w.name}`).join(', ')}). Stopping downstream phases cleanly.`
          });
          break;
        }

        // For video swarms: run 7-Gate QA immediately after the producer (writer) phase so @qa-critic inspects real metrics!
        if (plan.domain === 'video' && writers.length > 0 && !ctrl.cancelled && runVerification && (effectiveOutputRoot || projectDir) && preVideoSnapshot) {
          videoQaBeforeCriticDone = true;
          try {
            swarm.verification = await runVideoQaCheck();
            this._postToBoard(swarm, {
              author: 'coordinator',
              authorRole: 'Video QA Gate',
              mentions: ['@all'],
              kind: swarm.verification.ok ? 'result' : 'error',
              text: `Video QA ${swarm.verification.ok ? 'PASSED' : 'FAILED'}: ${swarm.verification.summary}`
            });
            // Bounded 1-pass QA repair option (strictly at most one repair + re-verify, never loops)
            if (qaRepair === true && !swarm.verification.ok && !videoQaRepairAttempted && !ctrl.cancelled) {
              const producerWorker = writers[0];
              if (producerWorker) {
                videoQaRepairAttempted = true;
                const repairPrompt = videoPipeline.buildVideoRepairPrompt({
                  userPrompt: cleanGoal,
                  videoCtx: videoPrepContext,
                  verification: swarm.verification,
                  reviewText: '',
                  passNumber: 1
                });
                this._postToBoard(swarm, {
                  author: 'coordinator',
                  authorRole: 'Video QA Gate',
                  mentions: [`@${producerWorker.name}`],
                  kind: 'status',
                  text: `Video QA failed — running single bounded QA repair pass with @${producerWorker.name}.`
                });
                await this._runWorkerTurn(swarm, producerWorker, repairPrompt, {
                  allowPaidModels,
                  networkPreference,
                  autoFailover,
                  timeoutMs,
                  fallbackPool: modelSelection.pool
                });
                if (!ctrl.cancelled) {
                  swarm.verification = await runVideoQaCheck({ repairAttempted: true });
                  this._postToBoard(swarm, {
                    author: 'coordinator',
                    authorRole: 'Video QA Gate',
                    mentions: ['@all'],
                    kind: swarm.verification.ok ? 'result' : 'error',
                    text: `Video QA (post-repair) ${swarm.verification.ok ? 'PASSED' : 'FAILED'}: ${swarm.verification.summary}`
                  });
                }
              }
            }
          } catch (qaErr) {
            swarm.verification = {
              ok: false,
              summary: String(qaErr?.message || qaErr),
              profile: String(profile || ''),
              contactSheetPath: '',
              qaReportPath: '',
              videos: [],
              checks: [],
              gates: [],
              timestamp: Date.now()
            };
          }
        }
      }

      if (!ctrl.cancelled && runVerification && (effectiveOutputRoot || projectDir)) {
        const hadWriterSuccess = swarm.workers.some((w) => w.canEdit && w.status === 'done');
        if (plan.domain === 'code' && hadWriterSuccess && projectDir) {
          swarm.status = 'synthesizing';
          this._emitSwarm(swarm);
          try {
            const ver = await verifier.runVerificationGate(projectDir, 'standard');
            swarm.verification = {
              ok: Boolean(ver?.ok),
              summary: ver?.summary || (ver?.ok ? 'Verification checks passed.' : 'Verification reported issues.')
            };
            this._postToBoard(swarm, {
              author: 'coordinator',
              authorRole: 'Verification Gate',
              mentions: ['@all'],
              kind: ver?.ok ? 'result' : 'error',
              text: `Code verification ${ver?.ok ? 'PASSED' : 'FAILED'}: ${swarm.verification.summary}`
            });
          } catch (verErr) {
            swarm.verification = { ok: false, summary: String(verErr?.message || verErr) };
          }
        } else if (plan.domain === 'video' && !videoQaBeforeCriticDone && preVideoSnapshot) {
          try {
            swarm.verification = await runVideoQaCheck();
            this._postToBoard(swarm, {
              author: 'coordinator',
              authorRole: 'Video QA Gate',
              mentions: ['@all'],
              kind: swarm.verification.ok ? 'result' : 'error',
              text: `Video QA ${swarm.verification.ok ? 'PASSED' : 'FAILED'}: ${swarm.verification.summary}`
            });
            if (qaRepair === true && !swarm.verification.ok && !videoQaRepairAttempted && !ctrl.cancelled) {
              const producerWorker = swarm.workers.find((w) => w.canEdit);
              if (producerWorker) {
                videoQaRepairAttempted = true;
                const repairPrompt = videoPipeline.buildVideoRepairPrompt({
                  userPrompt: cleanGoal,
                  videoCtx: videoPrepContext,
                  verification: swarm.verification,
                  reviewText: '',
                  passNumber: 1
                });
                this._postToBoard(swarm, {
                  author: 'coordinator',
                  authorRole: 'Video QA Gate',
                  mentions: [`@${producerWorker.name}`],
                  kind: 'status',
                  text: `Video QA failed — running single bounded QA repair pass with @${producerWorker.name}.`
                });
                await this._runWorkerTurn(swarm, producerWorker, repairPrompt, {
                  allowPaidModels,
                  networkPreference,
                  autoFailover,
                  timeoutMs,
                  fallbackPool: modelSelection.pool
                });
                if (!ctrl.cancelled) {
                  swarm.verification = await runVideoQaCheck({ repairAttempted: true });
                  this._postToBoard(swarm, {
                    author: 'coordinator',
                    authorRole: 'Video QA Gate',
                    mentions: ['@all'],
                    kind: swarm.verification.ok ? 'result' : 'error',
                    text: `Video QA (post-repair) ${swarm.verification.ok ? 'PASSED' : 'FAILED'}: ${swarm.verification.summary}`
                  });
                }
              }
            }
          } catch (qaErr) {
            swarm.verification = {
              ok: false,
              summary: String(qaErr?.message || qaErr),
              profile: String(profile || ''),
              contactSheetPath: '',
              qaReportPath: '',
              videos: [],
              checks: [],
              gates: [],
              timestamp: Date.now()
            };
          }
        }
      }

      swarm.finalSynthesis = this._buildSynthesis(swarm);
      swarm.completedAt = Date.now();
      const allFailed = swarm.workers.every((w) => w.status === 'error');
      const anyErrorOrVerFail =
        swarm.workers.some((w) => w.status === 'error' || w.status === 'cancelled' || w.status === 'interrupted') ||
        (swarm.verification && swarm.verification.ok === false);

      if (ctrl.cancelled) {
        for (const w of swarm.workers) {
          if (w.status === 'queued' || w.status === 'working') {
            w.status = 'cancelled';
            w.summary = 'Stopped by user';
            w.completedAt = Date.now();
          }
        }
        swarm.status = 'cancelled';
      } else if (allFailed) {
        swarm.status = 'error';
      } else if (anyErrorOrVerFail) {
        swarm.status = 'done_with_issues';
      } else {
        swarm.status = 'done';
      }

      this._postToBoard(swarm, {
        author: 'coordinator',
        authorRole: 'Swarm Coordinator',
        mentions: ['@all'],
        kind: swarm.status === 'done' ? 'synthesis' : 'status',
        text: swarm.finalSynthesis
      });
      this._emitSwarm(swarm);
      return {
        ok: swarm.status === 'done' || swarm.status === 'done_with_issues',
        cancelled: swarm.status === 'cancelled',
        swarm: JSON.parse(JSON.stringify(swarm))
      };
    } finally {
      ctrl.activeOps = Math.max(0, (ctrl.activeOps || 1) - 1);
      if (ctrl.activeOps === 0 && this.activeControllers.get(swarmId) === ctrl) {
        this.activeControllers.delete(swarmId);
      }
    }
  }

  async messageWorker({ swarmId, target = 'all', text, timeoutMs = 120000 } = {}) {
    const swarm = this.swarms.find((s) => s.id === swarmId);
    if (!swarm) return { ok: false, error: 'Swarm not found.' };
    const cleanText = String(text || '').trim();
    if (!cleanText) return { ok: false, error: 'Please type a message for the worker.' };

    const cleanTarget = String(target || 'all').replace(/^@/, '').toLowerCase();
    const targets =
      cleanTarget === 'all'
        ? swarm.workers
        : swarm.workers.filter((w) => w.name === cleanTarget);
    if (!targets.length) {
      return { ok: false, error: `Worker @${cleanTarget} not found in this swarm.` };
    }

    this._postToBoard(swarm, {
      author: 'user',
      authorRole: 'You',
      mentions: [cleanTarget === 'all' ? '@all' : `@${cleanTarget}`],
      kind: 'user',
      text: cleanText
    });
    let ctrl = this.activeControllers.get(swarm.id);
    if (!ctrl) {
      ctrl = { cancelled: false, workerControls: new Map(), activeOps: 0 };
      this.activeControllers.set(swarm.id, ctrl);
    }
    ctrl.activeOps = (ctrl.activeOps || 0) + 1;
    ctrl.cancelled = false;
    swarm.status = 'running';
    this._emitSwarm(swarm);

    const pool = Array.from(new Set(swarm.modelsUsed || []));
    try {
      for (const w of targets) {
        if (ctrl.cancelled) break;
        w.turns = [...(w.turns || []), { role: 'user', text: cleanText, createdAt: Date.now() }].slice(-20);
        const priorContext = w.turns.slice(-6).map((t) => `${t.role === 'user' ? 'User' : `@${w.name}`}: ${String(t.text).slice(0, 600)}`).join('\n');
        await this._runWorkerTurn(
          swarm,
          w,
          `Follow-up from user:\n${cleanText}\n\nRecent conversation with you:\n${priorContext}`,
          {
            allowPaidModels: Boolean(swarm.allowPaidModels),
            networkPreference: swarm.networkPreference || 'either',
            autoFailover: swarm.autoFailover !== false,
            timeoutMs,
            fallbackPool: pool
          }
        );
      }
      swarm.finalSynthesis = this._buildSynthesis(swarm);
      swarm.status = ctrl.cancelled
        ? 'cancelled'
        : swarm.workers.some((w) => w.status === 'error')
          ? 'done_with_issues'
          : 'done';
      this._emitSwarm(swarm);
      return { ok: true, swarm: JSON.parse(JSON.stringify(swarm)) };
    } finally {
      ctrl.activeOps = Math.max(0, (ctrl.activeOps || 1) - 1);
      if (ctrl.activeOps === 0 && this.activeControllers.get(swarm.id) === ctrl) {
        this.activeControllers.delete(swarm.id);
      }
    }
  }

  async addWorker({ swarmId, name, role, brief, canEdit = false, model = null, timeoutMs = 120000 } = {}) {
    const swarm = this.swarms.find((s) => s.id === swarmId);
    if (!swarm) return { ok: false, error: 'Swarm not found.' };
    const cleanBrief = String(brief || '').trim();
    if (!cleanBrief) return { ok: false, error: 'Please describe what the new worker should do.' };

    let handle = sanitizeWorkerHandle(name || role, 'specialist');
    let suffix = 2;
    while (swarm.workers.some((w) => w.name === handle)) {
      handle = `${sanitizeWorkerHandle(name || role, 'specialist').slice(0, 20)}-${suffix++}`;
    }

    const pool = Array.from(new Set(swarm.modelsUsed || []));
    const chosenModel = model || pool[0] || pickDefaultModelKey(pool, {
      allowPaid: Boolean(swarm.allowPaidModels),
      offline: swarm.networkPreference === 'offline'
    });
    const worker = {
      name: handle,
      role: String(role || 'Specialist').trim().slice(0, 48),
      phase: Math.max(...swarm.workers.map((w) => Number(w.phase || 1)), 1) + 1,
      canEdit: Boolean(canEdit),
      brief: cleanBrief,
      model: chosenModel,
      status: 'queued',
      summary: 'Waiting for turn...',
      fullOutput: '',
      turns: [],
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null
    };
    swarm.workers.push(worker);
    if (chosenModel && !swarm.modelsUsed.includes(chosenModel)) swarm.modelsUsed.push(chosenModel);

    this._postToBoard(swarm, {
      author: 'coordinator',
      authorRole: 'Swarm Coordinator',
      mentions: [`@${worker.name}`],
      kind: 'brief',
      text: `Added @${worker.name} (${worker.role}, ${worker.canEdit ? 'writer' : 'read-only'}): ${cleanBrief}`
    });
    let ctrl = this.activeControllers.get(swarm.id);
    if (!ctrl) {
      ctrl = { cancelled: false, workerControls: new Map(), activeOps: 0 };
      this.activeControllers.set(swarm.id, ctrl);
    }
    ctrl.activeOps = (ctrl.activeOps || 0) + 1;
    swarm.status = 'running';
    this._emitSwarm(swarm);

    try {
      await this._runWorkerTurn(swarm, worker, cleanBrief, {
        allowPaidModels: Boolean(swarm.allowPaidModels),
        networkPreference: swarm.networkPreference || 'either',
        autoFailover: swarm.autoFailover !== false,
        timeoutMs,
        fallbackPool: pool
      });
      swarm.finalSynthesis = this._buildSynthesis(swarm);
      swarm.status = ctrl.cancelled
        ? 'cancelled'
        : swarm.workers.some((w) => w.status === 'error')
          ? 'done_with_issues'
          : 'done';
      this._emitSwarm(swarm);
      return { ok: true, worker, swarm: JSON.parse(JSON.stringify(swarm)) };
    } finally {
      ctrl.activeOps = Math.max(0, (ctrl.activeOps || 1) - 1);
      if (ctrl.activeOps === 0 && this.activeControllers.get(swarm.id) === ctrl) {
        this.activeControllers.delete(swarm.id);
      }
    }
  }

  async stopWorker(swarmId, workerName) {
    const swarm = this.swarms.find((s) => s.id === swarmId);
    if (!swarm) return { ok: false, error: 'Swarm not found.' };
    const clean = String(workerName || '').replace(/^@/, '').toLowerCase();
    const worker = swarm.workers.find((w) => w.name === clean);
    if (!worker) return { ok: false, error: 'Worker not found.' };

    const ctrl = this.activeControllers.get(swarmId);
    const wCtrl = ctrl?.workerControls?.get(clean);
    if (wCtrl) {
      wCtrl.cancelled = true;
      if (wCtrl.sessionID) {
        await this.bridge?.interruptSession?.(wCtrl.sessionID).catch(() => {});
      }
    }
    if (worker.status === 'queued' || worker.status === 'working') {
      worker.status = 'cancelled';
      worker.summary = 'Stopped by user';
      worker.completedAt = Date.now();
      this._postToBoard(swarm, {
        author: 'coordinator',
        authorRole: 'Swarm Coordinator',
        mentions: [`@${clean}`],
        kind: 'status',
        text: `Stopped @${clean}.`
      });
      this._emitSwarm(swarm);
    }
    return { ok: true, swarm: JSON.parse(JSON.stringify(swarm)) };
  }

  async stopSwarm(swarmId) {
    const swarm = this.swarms.find((s) => s.id === swarmId);
    if (!swarm) return { ok: false, error: 'Swarm not found.' };
    const ctrl = this.activeControllers.get(swarmId);
    if (ctrl) {
      ctrl.cancelled = true;
      for (const wCtrl of ctrl.workerControls.values()) {
        wCtrl.cancelled = true;
        if (wCtrl.sessionID) {
          await this.bridge?.interruptSession?.(wCtrl.sessionID).catch(() => {});
        }
      }
    }
    for (const w of swarm.workers) {
      if (w.status === 'queued' || w.status === 'working') {
        w.status = 'cancelled';
        w.summary = 'Stopped by user';
        w.completedAt = Date.now();
      }
    }
    swarm.status = 'cancelled';
    swarm.completedAt = Date.now();
    this._postToBoard(swarm, {
      author: 'coordinator',
      authorRole: 'Swarm Coordinator',
      mentions: ['@all'],
      kind: 'status',
      text: 'Swarm stopped by user.'
    });
    this._emitSwarm(swarm);
    return { ok: true, swarm: JSON.parse(JSON.stringify(swarm)) };
  }

  listSwarms({ projectDir = '', sessionID = '' } = {}) {
    const projNorm = projectDir ? path.resolve(projectDir).toLowerCase() : '';
    return this.swarms.filter((sw) => {
      if (sessionID && sw.sessionID === sessionID) return true;
      if (sessionID && sw.sessionID !== sessionID) return false;
      if (!projNorm) return true;
      return Boolean(sw.projectDir && path.resolve(sw.projectDir).toLowerCase() === projNorm);
    });
  }

  getSwarm(swarmId) {
    return this.swarms.find((s) => s.id === swarmId) || null;
  }

  clearSwarms(projectDir = '') {
    const projNorm = projectDir ? path.resolve(projectDir).toLowerCase() : '';
    this.swarms = this.swarms.filter((sw) => {
      if (['planning', 'running', 'synthesizing'].includes(sw.status)) return true;
      if (!projNorm) return false;
      return !(sw.projectDir && path.resolve(sw.projectDir).toLowerCase() === projNorm);
    });
    this._persist();
    return { ok: true, remaining: this.swarms.length };
  }
}

module.exports = {
  SwarmEngine,
  buildSwarmPlan,
  sanitizeWorkerHandle,
  selectSwarmModels,
  isModelEligible
};
