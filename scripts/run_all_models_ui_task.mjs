// Runs the SAME plain-language UI-edit request against every available model in a group
// (or all 4 Gravity Studio workflows) inside disposable projects using the real orchestrator.
// Usage: GROUP=ollama|opencode|google|workflows node scripts/run_all_models_ui_task.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  OpencodeBridge,
  extractAssistantText,
  isZeroFreeTierQuotaError,
  isRetiredModelError
} = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const profilesApi = require('../electron/modelCapabilityProfiles.cjs');

const GROUP = process.env.GROUP || 'opencode';
const ONLY = (process.env.ONLY_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean);
const RESULT_PATH = process.env.RESULT_PATH || path.join(appRoot, 'data', `all-models-ui-task-${GROUP}.json`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), `gravity-all-models-${GROUP}-`));

const PROMPT = [
  'Hi! On my little website the main heading has a rocket icon 🚀 — please swap it for a sparkle ✨.',
  'Also the button that says "Submit" should say "Send message" instead.',
  'Then check that everything still works and tell me in simple words what you changed and whether the check passed.'
].join(' ');

function log(m) { process.stdout.write(`${new Date().toISOString()} [${GROUP}] ${m}\n`); }

function createMockStore() {
  let sideAgents = [];
  let runs = [];
  const artifacts = [];
  return {
    getState: () => ({ customAgents: [] }),
    loadSideAgents: () => sideAgents,
    saveSideAgents: (next) => { sideAgents = Array.isArray(next) ? next : []; },
    loadOrchestrationRuns: () => runs,
    saveOrchestrationRuns: (next) => { runs = Array.isArray(next) ? next : []; },
    upsertOrchestrationRun: (r) => {
      const idx = runs.findIndex((x) => x.runId === r.runId);
      if (idx < 0) runs.unshift(r);
      else runs[idx] = { ...runs[idx], ...r };
    },
    recordTelemetry: () => {},
    matchAutoSkills: () => [],
    listSkills: () => [],
    saveArtifact: (_dir, artifact) => {
      const entry = { id: `art-${artifacts.length + 1}`, ...artifact };
      artifacts.push(entry);
      return entry;
    },
    getArtifacts: () => artifacts
  };
}

function makeFixture(name) {
  const dir = path.join(root, name.replace(/[^a-z0-9]+/gi, '_'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), [
    '<!doctype html>', '<html><head><meta charset="utf-8"><title>My Site</title></head>', '<body>',
    '  <h1>🚀 Welcome to My Site</h1>', '  <button id="go">Submit</button>', '</body></html>', ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'check.mjs'), [
    "import fs from 'node:fs';",
    "const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');",
    "const ok = html.includes('✨') && !html.includes('🚀') && html.includes('Send message') && !html.includes('>Submit<');",
    "if (!ok) { console.error('SITE_CHECK_FAILED'); process.exit(1); }",
    "console.log('SITE_CHECK_PASSED');", ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'tiny-site', private: true, scripts: { verify: 'node check.mjs' } }, null, 2), 'utf8');
  return dir;
}

function siteDone(dir) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  return html.includes('✨') && !html.includes('🚀') && html.includes('Send message') && !html.includes('>Submit<');
}

function extractLastAssistantText(messages) {
  const list = (Array.isArray(messages) ? messages : []).filter((m) => m.type === 'assistant');
  for (let i = list.length - 1; i >= 0; i--) {
    const t = extractAssistantText(list[i]);
    if (t) return t;
  }
  return '';
}

async function testOne(bridge, orchestrator, model, mode) {
  const started = Date.now();
  const dir = makeFixture(model.key);
  const activities = [];
  const approvals = [];
  const statuses = [];
  const out = {
    model: model.key,
    mode,
    ok: false,
    durationMs: 0,
    activities: [],
    approvals,
    finalResponse: '',
    error: null,
    freeTierZeroQuota: false,
    retired: false,
    siteChanged: false,
    verifyPassed: false
  };
  let sessionID = null;
  let stopping = false;
  const approved = new Set();
  const decide = (permission) => {
    const patterns = (Array.isArray(permission?.pattern) ? permission.pattern : [permission?.pattern]).filter(Boolean).map((p) => String(p).replaceAll('"', '').trim());
    const desc = `${permission?.type || ''} ${permission?.title || ''}`.toLowerCase();
    const isEdit = /edit|write|patch/.test(desc) && patterns.some((p) => path.resolve(dir, p) === path.join(dir, 'index.html'));
    const isCheck = /bash|shell|command|terminal/.test(desc) && patterns.some((p) => /^npm(\.cmd)? run verify$/i.test(p) || /^node check\.mjs$/i.test(p));
    return isEdit || isCheck;
  };
  bridge.onEvent = (event) => {
    if (event.type === 'local-tool-approval-requested' && event.sessionID === sessionID) {
      for (const permission of event.permissions || []) {
        const allow = (permission.type === 'edit' && /index\.html$/.test(String(permission.pattern))) || (permission.type === 'bash' && permission.pattern === 'npm run verify');
        approvals.push({ title: permission.title, decision: allow ? 'once' : 'reject' });
        bridge.replyPermission(sessionID, permission.id, allow ? 'once' : 'reject').catch(() => {});
      }
    } else if (event.type === 'local-tool-activity' && event.sessionID === sessionID && event.activity?.status !== 'running') {
      activities.push({ title: event.activity.title || event.activity.name, status: event.activity.status });
    }
  };
  orchestrator.onEvent = (event) => {
    if (event.type === 'orchestration-status' && event.status) {
      statuses.push({ stage: event.status.stage, focusText: event.status.focusText });
    }
  };
  const poll = setInterval(async () => {
    if (stopping || !sessionID) return;
    try {
      for (const permission of (await bridge.getPermissions(sessionID)) || []) {
        if (!permission?.id || approved.has(permission.id)) continue;
        approved.add(permission.id);
        const allow = decide(permission);
        approvals.push({ title: permission.title || permission.type, decision: allow ? 'once' : 'reject' });
        await bridge.replyPermission(sessionID, permission.id, allow ? 'once' : 'reject');
      }
    } catch {}
  }, 600);
  try {
    const session = await bridge.createSession({ title: `UI test ${model.key}`, directory: dir, model: model.key });
    sessionID = session?.id;
    if (!sessionID) throw new Error('No conversation was created.');
    const timeoutMs = Number(process.env.TIMEOUT_MS) || (model.isOffline ? 8 * 60_000 : 90_000);
    if (mode === 'ping') {
      const result = await bridge.sendPromptAndWait({
        sessionID,
        workspaceDir: dir,
        model: model.key,
        autoFailover: false,
        timeoutMs,
        text: 'Reply with one short friendly sentence saying hello. Do not use any tools.'
      });
      out.finalResponse = (result.assistant?.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n').trim().slice(0, 700);
      out.usedModel = result.model ? `${result.model.providerID}/${result.model.id}` : null;
      if (!result.ok) out.error = String(result.error || result.localToolFallbackError || 'no reply').slice(0, 350);
      out.ok = Boolean(result.ok && out.finalResponse && !out.error);
    } else {
      const result = await orchestrator.runTask({
        sessionID,
        projectDir: dir,
        userPrompt: PROMPT,
        mode: 'fast',
        effort: 'quick',
        permissionPreset: 'auto',
        model: model.key,
        autoFailover: false,
        requirePlanApproval: false,
        autoSkills: false
      });
      out.finalResponse = extractLastAssistantText(result.messages).slice(0, 700);
      const lastStatus = statuses[statuses.length - 1];
      if (!result.ok) out.error = String(lastStatus?.focusText || 'task failed').slice(0, 350);
      out.siteChanged = siteDone(dir);
      try {
        out.verifyPassed = execFileSync(process.execPath, ['check.mjs'], { cwd: dir, encoding: 'utf8', timeout: 15000 }).includes('SITE_CHECK_PASSED');
      } catch {}
      out.ok = Boolean(result.ok && out.siteChanged && out.verifyPassed && !out.error);
      if (!out.ok && !out.error) {
        out.error = out.siteChanged ? 'Edited the site but verification did not finish cleanly.' : 'Did not make the requested website change.';
      }
      if (result.verification?.summary) out.verificationSummary = result.verification.summary;
    }
  } catch (err) {
    out.error = String(err?.message || err).slice(0, 350);
  } finally {
    stopping = true;
    clearInterval(poll);
    try { if (sessionID) await bridge.interruptSession(sessionID); } catch {}
  }
  out.freeTierZeroQuota = Boolean(isZeroFreeTierQuotaError(out.error));
  out.retired = Boolean(isRetiredModelError(out.error));
  out.activities = activities;
  out.durationMs = Date.now() - started;
  return out;
}

async function runWorkflowSuite(bridge) {
  const specs = [
    { name: 'Fast', mode: 'fast', effort: 'quick', requirePlanApproval: false, grillOnly: false, expectEdit: true },
    { name: 'Plan & Build', mode: 'orchestrated', effort: 'standard', requirePlanApproval: true, grillOnly: false, expectEdit: true },
    { name: 'Max Team', mode: 'council', effort: 'deep', requirePlanApproval: false, grillOnly: false, expectEdit: true },
    { name: '/grill', mode: 'fast', effort: 'quick', requirePlanApproval: false, grillOnly: true, expectEdit: false }
  ].filter((s) => !ONLY.length || ONLY.includes(s.name));
  const orchModels = {
    planner: 'opencode/subq-savant-1.4-free',
    builder: 'opencode/deepseek-v4.1-flash-free',
    reviewer: 'opencode/mimo-v2.6-flash-free',
    visual: 'opencode/nemotron-3.5-super-vl-free',
    researcher: 'opencode/subq-savant-1.4-free'
  };
  const results = [];
  for (const spec of specs) {
    const started = Date.now();
    const dir = makeFixture(`wf_${spec.name}`);
    const mockStore = createMockStore();
    const stages = [];
    let planApprovalFired = false;
    const orchestrator = new GravityOrchestrator({
      bridge,
      store: mockStore,
      onEvent: (evt) => {
        if (evt.type === 'orchestration-status' && evt.status?.stage) {
          stages.push(evt.status.stage);
          log(`[${spec.name}] stage=${evt.status.stage} — ${evt.status.focusText || ''}`);
        } else if (evt.type === 'plan-approval-needed') {
          const rid = evt.approval?.runId || evt.runId;
          if (rid) {
            planApprovalFired = true;
            log(`Approving plan for ${spec.name} (runId=${rid})`);
            orchestrator.resolvePlanApproval(rid, { approved: true });
          }
        }
      }
    });
    const session = await bridge.createSession({ title: `Workflow ${spec.name}`, directory: dir, model: orchModels.builder });
    const out = {
      workflow: spec.name,
      ok: false,
      durationMs: 0,
      stages: [],
      planApprovalFired: false,
      siteChanged: false,
      verifyPassed: false,
      reviewVerdict: null,
      verificationSummary: null,
      finalResponse: '',
      error: null
    };
    try {
      log(`→ Workflow: ${spec.name}`);
      const res = await orchestrator.runTask({
        sessionID: session.id,
        projectDir: dir,
        userPrompt: spec.grillOnly ? 'I want to improve the look of my little website.' : PROMPT,
        mode: spec.mode,
        effort: spec.effort,
        permissionPreset: spec.requirePlanApproval ? 'review' : 'auto',
        model: orchModels.builder,
        grillOnly: spec.grillOnly,
        requirePlanApproval: spec.requirePlanApproval,
        autoFailover: false,
        autoSkills: false,
        orchestrationModels: orchModels
      });
      out.stages = Array.from(new Set(stages));
      out.planApprovalFired = planApprovalFired;
      out.finalResponse = extractLastAssistantText(res.messages).slice(0, 600);
      out.siteChanged = siteDone(dir);
      out.reviewVerdict = res.review?.verdict || null;
      out.verificationSummary = res.verification?.summary || null;
      try {
        out.verifyPassed = execFileSync(process.execPath, ['check.mjs'], { cwd: dir, encoding: 'utf8', timeout: 15000 }).includes('SITE_CHECK_PASSED');
      } catch {}
      if (spec.expectEdit) {
        out.ok = Boolean(res.ok && out.siteChanged && out.verifyPassed && (!spec.requirePlanApproval || planApprovalFired));
      } else {
        out.ok = Boolean(res.ok && !out.siteChanged && out.finalResponse.length > 20);
      }
      if (!out.ok) out.error = `ok=${res.ok} siteChanged=${out.siteChanged} verify=${out.verifyPassed} planApproval=${planApprovalFired}`;
    } catch (err) {
      out.error = String(err?.message || err).slice(0, 350);
    }
    out.durationMs = Date.now() - started;
    results.push(out);
    log(`${out.ok ? 'PASS' : 'FAIL'} Workflow ${spec.name} in ${Math.round(out.durationMs / 1000)}s stages=[${out.stages.join('→')}]${out.error ? ` — ${out.error}` : ''}`);
  }
  fs.writeFileSync(RESULT_PATH, JSON.stringify({ group: 'workflows', testedAt: Date.now(), models: orchModels, results }, null, 2), 'utf8');
  log(`DONE: ${results.filter((r) => r.ok).length}/${results.length} workflows passed. Results: ${RESULT_PATH}`);
}

async function main() {
  const bridge = new OpencodeBridge({ cwd: root, onEvent: () => {} });
  const start = await bridge.start();
  log(`Runtime started (${start.version}).`);
  if (GROUP === 'workflows') {
    await runWorkflowSuite(bridge);
    bridge.stop();
    return;
  }
  const orchestrator = new GravityOrchestrator({ bridge, store: createMockStore(), onEvent: () => {} });
  const listed = await bridge.listModels(appRoot);
  let models = (listed.models || []).filter((m) => m.key !== 'gravity/auto' && m.providerID === (GROUP === 'ollama' ? 'ollama' : GROUP));
  if (GROUP === 'ollama') models = models.filter((m) => m.runtimeReady !== false);
  if (ONLY.length) models = models.filter((m) => ONLY.includes(m.key));
  log(`Testing ${models.length} model(s) via GravityOrchestrator: ${models.map((m) => m.key).join(', ')}`);
  const results = [];
  for (const model of models) {
    const pingOnly = ['research', 'specialized'].includes(model.category);
    const mode = pingOnly ? 'ping' : 'task';
    log(`→ ${model.key} (${mode})`);
    const r = await testOne(bridge, orchestrator, model, mode);
    r.category = model.category;
    results.push(r);
    log(`${r.ok ? 'PASS' : 'FAIL'} ${model.key} in ${Math.round(r.durationMs / 1000)}s${r.freeTierZeroQuota ? ' [PAID-ONLY: 0 free quota]' : ''}${r.error ? ` — ${r.error}` : ''}`);
    fs.writeFileSync(RESULT_PATH, JSON.stringify({ group: GROUP, testedAt: Date.now(), prompt: PROMPT, results }, null, 2), 'utf8');

    const profiles = profilesApi.loadProfiles();
    const prev = profiles[model.key] || { model: model.key, capabilities: {}, metrics: {}, scores: {} };
    prev.status = 'tested';
    prev.testedAt = Date.now();
    prev.capabilities = prev.capabilities || {};
    prev.metrics = prev.metrics || {};
    prev.scores = prev.scores || {};
    prev.freeTierZeroQuota = Boolean(r.freeTierZeroQuota);
    if (r.retired) prev.retired = true;

    prev.capabilities.conversation = { passed: Boolean(r.ok || r.finalResponse), note: 'plain-language request answered' };
    prev.capabilities.planning = prev.capabilities.planning?.passed ? prev.capabilities.planning : { passed: Boolean(r.finalResponse) };
    prev.capabilities.uiEditTask = { passed: mode === 'task' ? r.ok : null, mode, durationMs: r.durationMs, error: r.error };

    if (r.freeTierZeroQuota) {
      prev.scores.coding = 0;
      prev.summary = 'Requires Paid Google key (Google AI Studio reports 0 free-tier quota).';
    } else if (r.retired) {
      prev.scores.coding = 0;
      prev.summary = 'Retired by Google — use Gemini 3.5 Flash-Lite instead.';
    } else if (mode === 'task' && r.ok) {
      prev.capabilities.projectTask = { passed: true, actualProjectEdit: true };
      prev.capabilities.toolExecution = { passed: true, activityCount: r.activities.length };
      prev.capabilities.verification = { passed: true, output: 'SITE_CHECK_PASSED' };
      prev.scores.coding = Math.max(100, prev.scores.coding || 0);
      prev.metrics.taskDurationMs = prev.metrics.taskDurationMs ? Math.min(prev.metrics.taskDurationMs, r.durationMs) : r.durationMs;
      prev.summary = `Verified: made a plain-language website edit and passed its check in ${Math.round(r.durationMs / 1000)}s.`;
    } else if (mode === 'ping') {
      prev.summary = r.ok ? 'Answers plain chat. Specialized model — not tested or used for coding.' : `Could not answer a plain chat message: ${r.error}`;
    } else if (!prev.scores.coding) {
      prev.scores.coding = 0;
      prev.summary = `Did not complete the website edit test: ${r.error}`;
    }
    prev.scores.everyday = prev.capabilities.conversation.passed ? 1 : 0;
    profiles[model.key] = prev;
    profilesApi.saveProfiles(profiles);
  }
  bridge.stop();
  const passed = results.filter((r) => r.ok).length;
  log(`DONE: ${passed}/${results.length} passed. Results: ${RESULT_PATH}`);
}

main().catch((e) => { log(`FATAL ${e?.stack || e}`); process.exitCode = 1; });
