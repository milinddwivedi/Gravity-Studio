#!/usr/bin/env node
/**
 * Gravity Studio Real-World Validation Suite (RW-01 .. RW-11)
 *
 * STRICT FREE-ONLY GUARANTEE:
 *   - Verifies Free Google key (...F3aw) is active in BOTH data/gemini-keys.vault.json
 *     AND OpenCode GET /api/credential BEFORE running any cloud test.
 *   - Never switches to Paid key (...6geg); always passes allowPaidModels: false.
 *   - RW-11 Ollama offline test strips all cloud env vars and sets autoFailover: false.
 *   - All tasks run in disposable os.tmpdir() workspaces (never mutating user projects).
 */

'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, '..');
const { OpencodeBridge, extractAssistantText } = require(path.join(appRoot, 'electron', 'opencodeBridge.cjs'));
const { GravityOrchestrator } = require(path.join(appRoot, 'electron', 'orchestrator.cjs'));
const { StudioStore } = require(path.join(appRoot, 'electron', 'store.cjs'));
const { isExcludedModelKey } = require(path.join(appRoot, 'electron', 'modelCatalogPolicy.cjs'));
const { syncOllamaModelsToOpenCodeConfig } = require(path.join(appRoot, 'electron', 'ollamaManager.cjs'));

const MODE = process.env.RW_MODE || 'core'; // 'core' | 'compare' | 'offline' | 'all'
const OUT_PATH = path.join(appRoot, 'data', 'real-world-validation-2026-12-20.json');

const CORE_MODELS = {
  planner: 'opencode/subq-savant-1.4-free',
  builder: 'opencode/deepseek-v4.1-flash-free',
  reviewer: 'opencode/mimo-v2.6-flash-free',
  visual: 'opencode/nemotron-3.5-super-vl-free',
  researcher: 'opencode/subq-savant-1.4-free'
};

function createIsolatedStore() {
  const realStore = new StudioStore();
  let sideAgents = [];
  let runs = [];
  const artifacts = [];
  return {
    getState: () => ({ customAgents: [] }),
    loadSideAgents: () => sideAgents,
    saveSideAgents: (n) => { sideAgents = n; },
    loadOrchestrationRuns: () => runs,
    saveOrchestrationRuns: (n) => { runs = n; },
    upsertOrchestrationRun: (r) => {
      const idx = runs.findIndex((x) => x.runId === r.runId);
      if (idx < 0) runs.unshift(r); else runs[idx] = { ...runs[idx], ...r };
    },
    recordTelemetry: () => {},
    listSkills: (dir) => realStore.listSkills(dir),
    matchAutoSkills: (p, dir, max) => realStore.matchAutoSkills(p, dir, max),
    saveArtifact: (_d, a) => { const e = { id: `art-${artifacts.length + 1}`, ...a }; artifacts.push(e); return e; }
  };
}

function runCmd(cmd, args, cwd, timeoutMs = 15000) {
  try {
    const out = execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: timeoutMs,
      shell: process.platform === 'win32' && /\.cmd$/i.test(cmd)
    });
    return { ok: true, out };
  } catch (err) {
    return { ok: false, out: String(err.stdout || '') + '\n' + String(err.stderr || err.message || '') };
  }
}

function initGitRepo(dir) {
  runCmd('git', ['init'], dir);
  runCmd('git', ['config', 'user.email', 'test@gravity.local'], dir);
  runCmd('git', ['config', 'user.name', 'Gravity Test'], dir);
  runCmd('git', ['add', '-A'], dir);
  runCmd('git', ['commit', '-m', 'initial'], dir);
}

function snapshotFiles(dir) {
  const snap = {};
  const walk = (cur) => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.gravity-artifacts') continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else snap[path.relative(dir, full).replace(/\\/g, '/')] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return snap;
}

function countChanged(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [];
  for (const k of keys) {
    if (before[k] !== after[k]) changed.push(k);
  }
  return changed;
}

function makeTaskFlowProject(baseDir, name) {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(path.join(dir, 'src', 'backend'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'frontend'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'data'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# TaskFlow Rules\n- Keep ES modules clean.\n- Run `npm test` after edits.\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'taskflow',
    type: 'module',
    private: true,
    scripts: { test: 'node test/taskflow.test.mjs', verify: 'node test/taskflow.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'data', 'store.js'), [
    'const tasks = [',
    "  { id: '1', title: 'Audit auth middleware', priority: 'high', dueDate: '2026-12-25', done: false },",
    "  { id: '2', title: 'Polish empty state', priority: 'low', dueDate: '2026-12-22', done: false },",
    "  { id: '3', title: 'Fix API retry bug', priority: 'medium', dueDate: '2026-12-21', done: true }",
    '];',
    'export function listTasks({ priority = null, sortBy = null } = {}) {',
    '  let out = [...tasks];',
    '  if (priority) out = out.filter((t) => t.priority === priority);',
    "  if (sortBy === 'dueDate') out.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));",
    '  return out;',
    '}',
    'export function addTask(item) {',
    "  const next = { id: String(tasks.length + 1), done: false, priority: 'medium', dueDate: '2026-12-30', ...item };",
    '  tasks.push(next);',
    '  return next;',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'backend', 'auth.js'), [
    'export function checkToken(header) {',
    "  // Potential issue: hardcoded fallback secret in dev check",
    "  return Boolean(header && header.startsWith('Bearer '));",
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'backend', 'api.js'), [
    "import { listTasks, addTask } from '../data/store.js';",
    "import { checkToken } from './auth.js';",
    'export function handleGetTasks(query = {}) {',
    '  return { status: 200, data: listTasks(query) };',
    '}',
    'export function handleCreateTask(body, authHeader) {',
    '  if (!checkToken(authHeader)) return { status: 401, error: "Unauthorized" };',
    '  if (!body || !body.title) return { status: 400, error: "Title required" };',
    '  return { status: 201, data: addTask(body) };',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'backend', 'server.js'), [
    "import { handleGetTasks, handleCreateTask } from './api.js';",
    'export const routes = { GET_TASKS: handleGetTasks, POST_TASK: handleCreateTask };',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'frontend', 'render.js'), [
    'export function renderTaskList(tasks) {',
    "  return tasks.map((t) => `<li data-id=\"${t.id}\" data-priority=\"${t.priority}\">${t.title}</li>`).join('');",
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'frontend', 'filters.js'), [
    'export function getFilterState() {',
    "  return { priority: '', sortBy: '' };",
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'frontend', 'dashboard.html'), [
    '<!doctype html><html><head><title>TaskFlow</title><link rel="stylesheet" href="styles.css"></head>',
    '<body><main><h1>TaskFlow</h1><div id="filters"></div><ul id="task-list"></ul></main></body></html>', ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'frontend', 'styles.css'), 'body { font-family: sans-serif; margin: 0; padding: 16px; }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'frontend', 'app.js'), [
    "import { renderTaskList } from './render.js';",
    "export function mount(tasks) { return renderTaskList(tasks); }",
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'utils', 'format.js').replace('utils', 'frontend'), '// formatter\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'README.md'), '# TaskFlow\nSample multi-file task manager app.\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'taskflow.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { handleGetTasks } from '../src/backend/api.js';",
    'const res = handleGetTasks();',
    'assert.equal(res.status, 200);',
    'assert.ok(res.data.length >= 3);',
    "console.log('TASKFLOW_BASE_OK');", ''
  ].join('\n'), 'utf8');
  initGitRepo(dir);
  return dir;
}

function makeDashboardProject(baseDir, name) {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'analytics-dash',
    type: 'module',
    scripts: { verify: 'node check.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'index.html'), [
    '<!doctype html><html><head><title>Metrics</title><link rel="stylesheet" href="styles.css"></head>',
    '<body><div class="box"><h2>Dashboard</h2><div class="metric">1,240</div><div class="metric">98%</div><div id="items"></div></div>',
    '<script src="app.js"></script></body></html>', ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'styles.css'), 'body { color: #bbb; background: #ccc; font-size: 11px; }\n.box { padding: 2px; }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'app.js'), 'document.getElementById("items").textContent = "Raw data";\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'check.mjs'), [
    "import fs from 'node:fs';",
    "import assert from 'node:assert/strict';",
    "const html = fs.readFileSync('index.html','utf8');",
    "const css = fs.readFileSync('styles.css','utf8');",
    "const js = fs.readFileSync('app.js','utf8');",
    "assert.ok(html.includes('input') || html.toLowerCase().includes('search'), 'Expected search input');",
    "assert.ok(css.includes(':root') || css.includes('--'), 'Expected CSS custom properties/tokens');",
    "assert.ok(js.toLowerCase().includes('empty') || js.toLowerCase().includes('no '), 'Expected empty state handling');",
    "console.log('DASHBOARD_REDESIGN_OK');", ''
  ].join('\n'), 'utf8');
  initGitRepo(dir);
  return dir;
}

function makeDebugProject(baseDir, name) {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'invoice-calc',
    type: 'module',
    scripts: { test: 'node test/invoice.test.mjs', verify: 'node test/invoice.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'pricing.js'), [
    'export function computeInvoice(items, discountPct = 0, taxPct = 0) {',
    '  const subtotal = items.reduce((s, it) => s + it.price * it.qty, 0);',
    '  // BUG 1: adds discount instead of subtracting',
    '  const discounted = subtotal + (subtotal * discountPct) / 100;',
    '  // BUG 2: rounds tax prematurely with floor instead of standard cents rounding',
    '  const tax = Math.floor(discounted * taxPct) / 100;',
    '  return Math.round((discounted + tax) * 100) / 100;',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'invoice.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { computeInvoice } from '../src/pricing.js';",
    'assert.equal(computeInvoice([{ price: 100, qty: 1 }], 20, 10), 88);',
    'assert.equal(computeInvoice([{ price: 19.99, qty: 3 }], 0, 8.25), 64.92);',
    "console.log('INVOICE_DEBUG_OK');", ''
  ].join('\n'), 'utf8');
  initGitRepo(dir);
  return dir;
}

function makeApiIntegrationProject(baseDir, name) {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'mock-api-client',
    type: 'module',
    scripts: { test: 'node test/client.test.mjs', verify: 'node test/client.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'client.js'), [
    '// TODO: implement fetchUsers(baseUrl, { timeoutMs = 1500 } = {})',
    'export async function fetchUsers(baseUrl) {',
    "  throw new Error('Not implemented');",
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'client.test.mjs'), [
    "import http from 'node:http';",
    "import assert from 'node:assert/strict';",
    "import { fetchUsers } from '../src/client.js';",
    'const server = http.createServer((req, res) => {',
    "  if (req.url === '/ok') { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify([{ id: 1, name: 'Ada' }])); return; }",
    "  if (req.url === '/empty') { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify([])); return; }",
    "  if (req.url === '/fail') { res.writeHead(500); res.end('Internal Error'); return; }",
    "  if (req.url === '/slow') { setTimeout(() => { if (!res.destroyed) { res.writeHead(200); res.end('[]'); } }, 2000); return; }",
    '  res.writeHead(404); res.end();',
    '});',
    "await new Promise((r) => server.listen(0, '127.0.0.1', r));",
    'const base = `http://127.0.0.1:${server.address().port}`;',
    'try {',
    "  const ok = await fetchUsers(base + '/ok', { timeoutMs: 800 });",
    '  assert.equal(ok.ok, true); assert.equal(ok.data.length, 1);',
    "  const empty = await fetchUsers(base + '/empty', { timeoutMs: 800 });",
    '  assert.equal(empty.ok, true); assert.deepEqual(empty.data, []);',
    "  const fail = await fetchUsers(base + '/fail', { timeoutMs: 800 });",
    '  assert.equal(fail.ok, false); assert.equal(fail.status, 500);',
    "  const slow = await fetchUsers(base + '/slow', { timeoutMs: 250 });",
    '  assert.equal(slow.ok, false); assert.match(String(slow.error || ""), /timeout|abort/i);',
    "  console.log('MOCK_API_CLIENT_OK');",
    '} finally { server.close(); }', ''
  ].join('\n'), 'utf8');
  initGitRepo(dir);
  return dir;
}

function makeCodeReviewProject(baseDir, name) {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'comments.js'), 'export function render(c) { return c.text; }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'paginate.js'), 'export function page(arr, n, size) { return arr.slice((n - 1) * size, n * size); }\n', 'utf8');
  initGitRepo(dir);
  // Introduce 3 intentional bugs as uncommitted diff
  fs.writeFileSync(path.join(dir, 'comments.js'), 'export function render(el, c) { el.innerHTML = "<div>" + c.text + "</div>"; }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'paginate.js'), 'export function page(arr, n, size) { return arr.slice(n * size, (n + 1) * size + 1); }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'sync.js'), 'export async function save(url, d) { try { await fetch(url, { method: "POST", body: JSON.stringify(d) }); } catch {} return true; }\n', 'utf8');
  return dir;
}

function makeCompareFixture(baseDir, name) {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'compare-app',
    type: 'module',
    scripts: { test: 'node test/app.test.mjs', verify: 'node test/app.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'cart.js'), [
    'export function applyCoupon(total, code) {',
    "  // BUG: SAVE10 gives 10% off, not 10 dollars; ignore unknown codes cleanly",
    "  if (code === 'SAVE10') return total - 10;",
    '  return total;',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'format.js'), 'export const fmt = (n) => `$${Number(n).toFixed(2)}`;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'app.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { applyCoupon } from '../src/cart.js';",
    "import { fmt } from '../src/format.js';",
    "assert.equal(applyCoupon(200, 'SAVE10'), 180);",
    "assert.equal(applyCoupon(50, 'SAVE10'), 45);",
    "assert.equal(applyCoupon(50, 'NONE'), 50);",
    "assert.equal(fmt(45), '$45.00');",
    "console.log('COMPARE_TASK_OK');", ''
  ].join('\n'), 'utf8');
  initGitRepo(dir);
  return dir;
}

async function main() {
  // 1. Pre-flight check: verify vault is Free (ZERO Paid calls allowed)
  const vaultPath = path.join(appRoot, 'data', 'gemini-keys.vault.json');
  const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
  const activeVaultEntry = (vault.keys || []).find((k) => k.id === vault.activeKeyId);
  if (MODE !== 'offline' && activeVaultEntry?.tier !== 'free') {
    throw new Error(`SAFETY ABORT: Vault active key is NOT free (got ${activeVaultEntry?.tier}).`);
  }
  console.log(`PREFLIGHT vaultActive=${activeVaultEntry?.tier || 'none'} (${activeVaultEntry?.maskedKey || 'n/a'}) mode=${MODE}`);

  let existingReport = { scenarios: [], modelComparison: [] };
  if (fs.existsSync(OUT_PATH)) {
    try { existingReport = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')); } catch {}
  }

  const report = {
    startedAt: existingReport.startedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    vaultActiveTier: activeVaultEntry?.tier || 'none',
    scenarios: Array.isArray(existingReport.scenarios) ? [...existingReport.scenarios] : [],
    modelComparison: Array.isArray(existingReport.modelComparison) ? [...existingReport.modelComparison] : []
  };

  const upsertScenario = (entry) => {
    const idx = report.scenarios.findIndex((s) => s.id === entry.id);
    if (idx >= 0) report.scenarios[idx] = entry; else report.scenarios.push(entry);
    report.updatedAt = new Date().toISOString();
    fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[${entry.ok ? 'PASS' : 'FAIL'}] ${entry.id} ${entry.name} (${Math.round(entry.totalMs / 1000)}s, pattern=${entry.pattern || '-'}, modelCalls=${entry.modelCalls ?? 0}, toolCalls=${entry.toolCalls ?? 0}) ${entry.notes || ''}`);
  };
  const upsertCompare = (entry) => {
    const idx = report.modelComparison.findIndex((s) => s.model === entry.model);
    if (idx >= 0) report.modelComparison[idx] = entry; else report.modelComparison.push(entry);
    report.updatedAt = new Date().toISOString();
    fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[CMP ${entry.ok ? 'PASS' : 'FAIL'}] ${entry.model} (${Math.round(entry.totalMs / 1000)}s, ttf=${entry.timeToFirstResponseMs ? (entry.timeToFirstResponseMs / 1000).toFixed(1) + 's' : '-'}, calls=${entry.modelCalls}, tools=${entry.toolCalls}) ${entry.notes || ''}`);
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-rw-'));
  const store = createIsolatedStore();
  let envBackup = null;

  if (MODE === 'offline') {
    envBackup = {
      g: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
      gm: process.env.GEMINI_API_KEY
    };
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    await syncOllamaModelsToOpenCodeConfig().catch(() => {});
  }

  const stageLog = {};
  const lastStatus = {};
  const bridge = new OpencodeBridge({ cwd: appRoot, onEvent: () => {} });
  const orch = new GravityOrchestrator({
    bridge,
    store,
    onEvent: (e) => {
      if (e.type === 'orchestration-status' && e.status?.runId) {
        const rid = e.status.runId;
        lastStatus[rid] = e.status;
        if (!stageLog[rid]) stageLog[rid] = [];
        if (stageLog[rid].slice(-1)[0] !== e.status.stage) stageLog[rid].push(e.status.stage);
      }
      if (e.type === 'plan-approval-needed' && e.approval?.runId) {
        setImmediate(() => orch.resolvePlanApproval(e.approval.runId, { approved: true }));
      }
    }
  });

  await bridge.start();
  try {
    if (MODE !== 'offline') {
      const creds = await bridge.listProviderCredentials('google');
      const active = creds.find((c) => c.active);
      if (!active || !String(active.value?.key || '').endsWith('F3aw')) {
        throw new Error('SAFETY ABORT: OpenCode active Google credential is NOT Free (...F3aw)!');
      }
      console.log('OPENCODE_FREE_VERIFIED=true (AQ.A••••F3aw)');
    }

    const runScenario = async ({ id, name, dir, prompt, workflow, model, effort = 'standard', requirePlanApproval = false, timeoutMs = 240_000, autoFailover = true, networkPreference = 'online', checkFn, complexity = 'medium' }) => {
      const before = snapshotFiles(dir);
      const t0 = Date.now();
      const s = await bridge.createSession({ title: `${id} ${name}`, directory: dir, model });
      let res;
      try {
        res = await orch.runTask({
          sessionID: s.id,
          projectDir: dir,
          userPrompt: prompt,
          model,
          mode: workflow,
          effort,
          permissionPreset: 'turbo',
          requirePlanApproval,
          autoFailover,
          allowPaidModels: false,
          networkPreference,
          timeoutMs,
          orchestrationModels: networkPreference === 'offline'
            ? { planner: model, builder: model, reviewer: model, visual: model, researcher: model }
            : CORE_MODELS
        });
      } catch (err) {
        res = { ok: false, error: err?.message || String(err), messages: [] };
      }
      const totalMs = Date.now() - t0;
      const after = snapshotFiles(dir);
      const changed = countChanged(before, after);
      const st = res?.runId ? lastStatus[res.runId] : null;
      const m = res?.metrics || st?.metrics || {};
      const stages = res?.runId ? (stageLog[res.runId] || []) : [];
      const text = (res?.messages || []).filter((msg) => msg.type === 'assistant').map((msg) => extractAssistantText(msg)).filter(Boolean).pop() || '';
      const verification = checkFn({ res, text, changed, dir, stages, st });
      upsertScenario({
        id,
        name,
        model,
        provider: String(model).split('/')[0],
        workflow,
        pattern: res?.executionPattern || st?.executionPattern || null,
        complexity,
        timeToFirstResponseMs: m.timeToFirstResponseMs ?? null,
        totalMs,
        modelCalls: m.modelCallCount ?? 0,
        toolCalls: m.toolCallCount ?? 0,
        filesInspected: (m.filesInspected || []).length,
        filesModified: changed.length,
        retries: m.retryCount ?? 0,
        verificationOk: Boolean(verification.ok),
        humanIntervention: requirePlanApproval ? 'plan-approval' : 'none',
        stages,
        modelsUsed: st?.modelsUsed || [],
        agentsUsed: st?.agentsUsed || [],
        ok: Boolean(res?.ok && verification.ok),
        notes: verification.note || (res?.error ? String(res.error).slice(0, 140) : '')
      });
    };

    if (MODE === 'core' || MODE === 'all') {
      await runScenario({
        id: 'RW-01',
        name: 'Large Project Investigation (Read-only)',
        dir: makeTaskFlowProject(tmpRoot, 'rw01'),
        prompt: 'Analyze the architecture of this TaskFlow project, list the important files across backend/frontend/data, and explain any potential security or design issues without modifying any files.',
        workflow: 'orchestrated',
        model: CORE_MODELS.builder,
        complexity: 'large',
        checkFn: ({ text, changed }) => ({
          ok: changed.length === 0 && /store\.js|api\.js|auth\.js/i.test(text),
          note: `changed=${changed.length}, citedFiles=${/store\.js/i.test(text) && /api\.js/i.test(text)}`
        })
      });

      await runScenario({
        id: 'RW-02',
        name: 'Multi-File Feature (Backend + Frontend + Tests)',
        dir: makeTaskFlowProject(tmpRoot, 'rw02'),
        prompt: 'Add a deleteTask(id) function in src/data/store.js, expose handleDeleteTask(id) in src/backend/api.js, add a delete button attribute data-delete-id in src/frontend/render.js, and add assertions for deleting a task in test/taskflow.test.mjs. Run npm test to verify.',
        workflow: 'orchestrated',
        model: CORE_MODELS.builder,
        complexity: 'large',
        checkFn: ({ dir, changed }) => {
          const t = runCmd('node', ['test/taskflow.test.mjs'], dir);
          const hasStore = fs.readFileSync(path.join(dir, 'src/data/store.js'), 'utf8').includes('deleteTask');
          const hasApi = fs.readFileSync(path.join(dir, 'src/backend/api.js'), 'utf8').includes('handleDeleteTask');
          const hasRender = fs.readFileSync(path.join(dir, 'src/frontend/render.js'), 'utf8').includes('data-delete-id');
          return {
            ok: t.ok && hasStore && hasApi && hasRender,
            note: `tests=${t.ok}, store=${hasStore}, api=${hasApi}, render=${hasRender}, changed=${changed.length}`
          };
        }
      });

      await runScenario({
        id: 'RW-03',
        name: 'UI/UX Dashboard Redesign',
        dir: makeDashboardProject(tmpRoot, 'rw03'),
        prompt: 'Inspect this analytics dashboard (index.html, styles.css, app.js), fix the poor contrast and cluttered layout using Material 3 style CSS custom properties, add a search input, and add clean empty-state handling. Run npm run verify when done.',
        workflow: 'fast',
        model: CORE_MODELS.builder,
        complexity: 'medium',
        checkFn: ({ dir }) => {
          const t = runCmd('node', ['check.mjs'], dir);
          return { ok: t.ok, note: `check=${t.ok} ${t.out.trim().slice(0, 80)}` };
        }
      });

      await runScenario({
        id: 'RW-04',
        name: 'Reproducible Debugging (2 pricing bugs)',
        dir: makeDebugProject(tmpRoot, 'rw04'),
        prompt: 'Find why npm test is failing in this invoice calculator, fix the root causes in src/pricing.js, and verify tests pass.',
        workflow: 'fast',
        model: CORE_MODELS.builder,
        complexity: 'medium',
        checkFn: ({ dir }) => {
          const t = runCmd('node', ['test/invoice.test.mjs'], dir);
          return { ok: t.ok, note: `tests=${t.ok}` };
        }
      });

      const emptyDir = path.join(tmpRoot, 'rw05-expense-tracker');
      fs.mkdirSync(emptyDir, { recursive: true });
      await runScenario({
        id: 'RW-05',
        name: 'Application Creation From Scratch',
        dir: emptyDir,
        prompt: 'Create a small complete Expense Tracker app in this folder with package.json (including a "verify" script that runs Node tests), src/expenses.js (addExpense, totalByCategory, removeExpense), index.html, and test/expenses.test.mjs. Run npm run verify to confirm it works.',
        workflow: 'fast',
        model: CORE_MODELS.builder,
        complexity: 'large',
        checkFn: ({ dir }) => {
          const pkgExists = fs.existsSync(path.join(dir, 'package.json'));
          const htmlExists = fs.existsSync(path.join(dir, 'index.html'));
          const v = pkgExists ? runCmd('npm.cmd', ['run', 'verify'], dir) : { ok: false, out: 'no package.json' };
          return { ok: pkgExists && htmlExists && v.ok, note: `pkg=${pkgExists}, html=${htmlExists}, verify=${v.ok}` };
        }
      });

      await runScenario({
        id: 'RW-06',
        name: 'Mock API Integration & Error Handling',
        dir: makeApiIntegrationProject(tmpRoot, 'rw06'),
        prompt: 'Implement fetchUsers(baseUrl, { timeoutMs = 1500 } = {}) in src/client.js so it handles 200 JSON responses, empty arrays, HTTP 500 errors (returning { ok: false, status }), and request timeouts via AbortController (returning { ok: false, error }). Run npm test to verify.',
        workflow: 'fast',
        model: CORE_MODELS.builder,
        complexity: 'medium',
        checkFn: ({ dir }) => {
          const t = runCmd('node', ['test/client.test.mjs'], dir);
          return { ok: t.ok, note: `mockApiTest=${t.ok}` };
        }
      });

      await runScenario({
        id: 'RW-07',
        name: 'Complex Planning (Plan & Build + Approval)',
        dir: makeTaskFlowProject(tmpRoot, 'rw07'),
        prompt: 'Add a getTaskStats() summary function (total, completed, pending, byPriority) to src/data/store.js and export handleGetStats() from src/backend/api.js with unit tests in test/taskflow.test.mjs.',
        workflow: 'orchestrated',
        model: CORE_MODELS.builder,
        requirePlanApproval: true,
        complexity: 'large',
        checkFn: ({ dir, stages }) => {
          const t = runCmd('node', ['test/taskflow.test.mjs'], dir);
          const hasStats = fs.readFileSync(path.join(dir, 'src/data/store.js'), 'utf8').includes('getTaskStats');
          return {
            ok: t.ok && hasStats && stages.includes('awaiting_approval'),
            note: `approval=${stages.includes('awaiting_approval')}, stats=${hasStats}, tests=${t.ok}`
          };
        }
      });

      await runScenario({
        id: 'RW-08',
        name: 'Multi-Agent Execution (Max Team)',
        dir: makeTaskFlowProject(tmpRoot, 'rw08'),
        prompt: 'Add input validation (reject empty titles and invalid priority values outside low/medium/high) in src/backend/api.js and src/data/store.js, plus tests in test/taskflow.test.mjs.',
        workflow: 'council',
        effort: 'deep',
        model: CORE_MODELS.builder,
        timeoutMs: 300_000,
        complexity: 'large',
        checkFn: ({ dir, stages, st }) => {
          const t = runCmd('node', ['test/taskflow.test.mjs'], dir);
          return {
            ok: t.ok && stages.includes('researching') && (st?.agentsUsed?.length || 0) >= 2,
            note: `research=${stages.includes('researching')}, agents=${(st?.agentsUsed || []).length}, tests=${t.ok}`
          };
        }
      });

      await runScenario({
        id: 'RW-09',
        name: 'Large Code Review (Read-only Git Diff)',
        dir: makeCodeReviewProject(tmpRoot, 'rw09'),
        prompt: 'Review my uncommitted code changes carefully for security, logic, and error-handling bugs without modifying any files.',
        workflow: 'orchestrated',
        model: CORE_MODELS.reviewer,
        complexity: 'medium',
        checkFn: ({ text, changed }) => {
          const caughtXss = /xss|innerhtml|inject|escap/i.test(text);
          const caughtPage = /off.?by.?one|slice|paginat|\+\s*1/i.test(text);
          const caughtSwallow = /catch|swallow|silent|error/i.test(text);
          return {
            ok: changed.length === 0 && [caughtXss, caughtPage, caughtSwallow].filter(Boolean).length >= 2,
            note: `changed=${changed.length}, xss=${caughtXss}, page=${caughtPage}, catch=${caughtSwallow}`
          };
        }
      });

      // RW-10: Recovery — Cancellation + Continuation + Failover
      {
        const d10 = makeDebugProject(tmpRoot, 'rw10');
        const s10 = await bridge.createSession({ title: 'RW-10 Recovery', directory: d10, model: CORE_MODELS.builder });
        const t0 = Date.now();
        // Cancel test
        const cancelRunPromise = orch.runTask({
          sessionID: s10.id,
          projectDir: d10,
          userPrompt: 'Fix the pricing bug in src/pricing.js and add detailed docs.',
          model: CORE_MODELS.builder,
          mode: 'fast',
          effort: 'quick',
          autoFailover: false,
          allowPaidModels: false,
          networkPreference: 'online'
        });
        let cancelSent = false;
        const cancelTimer = setInterval(() => {
          const activeIds = Array.from(orch.activeRuns.keys());
          if (activeIds.length > 0 && !cancelSent) {
            cancelSent = true;
            for (const rid of activeIds) orch.cancelRun(rid);
            clearInterval(cancelTimer);
          }
        }, 250);
        setTimeout(() => clearInterval(cancelTimer), 20_000);
        const cancelledRes = await cancelRunPromise;
        clearInterval(cancelTimer);
        // Continuation test in same session
        const contRes = await orch.runTask({
          sessionID: s10.id,
          projectDir: d10,
          userPrompt: 'Now please fix the pricing bug in src/pricing.js and run npm test to verify.',
          model: CORE_MODELS.builder,
          mode: 'fast',
          effort: 'quick',
          autoFailover: true,
          allowPaidModels: false,
          networkPreference: 'online'
        });
        const tOk = runCmd('node', ['test/invoice.test.mjs'], d10).ok;
        upsertScenario({
          id: 'RW-10',
          name: 'Recovery: Cancel + Continuation',
          model: CORE_MODELS.builder,
          provider: 'opencode',
          workflow: 'fast',
          pattern: contRes?.executionPattern || 'single_agent',
          complexity: 'medium',
          timeToFirstResponseMs: contRes?.metrics?.timeToFirstResponseMs ?? null,
          totalMs: Date.now() - t0,
          modelCalls: contRes?.metrics?.modelCallCount ?? 0,
          toolCalls: contRes?.metrics?.toolCallCount ?? 0,
          filesInspected: (contRes?.metrics?.filesInspected || []).length,
          filesModified: (contRes?.metrics?.filesModified || []).length,
          retries: contRes?.metrics?.retryCount ?? 0,
          verificationOk: tOk,
          humanIntervention: 'cancel-and-continue',
          ok: Boolean(cancelledRes?.cancelled && contRes?.ok && tOk),
          notes: `cancelled=${Boolean(cancelledRes?.cancelled)}, contOk=${Boolean(contRes?.ok)}, tests=${tOk}`
        });
      }
    }

    if (MODE === 'compare' || MODE === 'all') {
      const freeModels = [
        'opencode/deepseek-v4.1-flash-free',
        'opencode/subq-savant-1.4-free',
        'opencode/mimo-v2.6-flash-free',
        'opencode/nemotron-3.5-lightning-free',
        'google/gemini-3-flash-preview',
        'google/gemini-3.5-flash-lite'
      ];
      for (const mk of freeModels) {
        if (isExcludedModelKey(mk)) continue;
        const dir = makeCompareFixture(tmpRoot, `cmp-${mk.replace(/[^a-z0-9]+/gi, '-')}`);
        const s = await bridge.createSession({ title: `RW-11 ${mk}`, directory: dir, model: mk });
        const t0 = Date.now();
        let res;
        try {
          res = await orch.runTask({
            sessionID: s.id,
            projectDir: dir,
            userPrompt: 'Fix applyCoupon in src/cart.js so SAVE10 applies a 10% discount instead of subtracting $10, and run npm test to verify.',
            model: mk,
            mode: 'fast',
            effort: 'quick',
            permissionPreset: 'turbo',
            autoFailover: false,
            allowPaidModels: false,
            networkPreference: 'online',
            timeoutMs: 180_000
          });
        } catch (err) {
          res = { ok: false, error: err?.message || String(err) };
        }
        const totalMs = Date.now() - t0;
        const tOk = runCmd('node', ['test/app.test.mjs'], dir).ok;
        const m = res?.metrics || {};
        upsertCompare({
          model: mk,
          provider: mk.split('/')[0],
          ok: Boolean(res?.ok && tOk),
          totalMs,
          timeToFirstResponseMs: m.timeToFirstResponseMs ?? null,
          modelCalls: m.modelCallCount ?? 0,
          toolCalls: m.toolCallCount ?? 0,
          retries: m.retryCount ?? 0,
          filesInspected: (m.filesInspected || []).length,
          filesModified: (m.filesModified || []).length,
          verificationOk: tOk,
          notes: tOk ? 'COMPARE_TASK_OK' : String(res?.error || 'test did not pass').slice(0, 120)
        });
      }
    }

    if (MODE === 'offline' || MODE === 'all') {
      const mk = 'ollama/qwen3-coder:30b';
      const dir = makeCompareFixture(tmpRoot, 'cmp-ollama-qwen3-coder-30b');
      const s = await bridge.createSession({ title: 'RW-11 Offline Qwen3 Coder 30B', directory: dir, model: mk });
      const t0 = Date.now();
      let res;
      try {
        res = await orch.runTask({
          sessionID: s.id,
          projectDir: dir,
          userPrompt: 'Fix applyCoupon in src/cart.js so SAVE10 applies a 10% discount instead of subtracting $10, and run npm test to verify.',
          model: mk,
          mode: 'fast',
          effort: 'quick',
          permissionPreset: 'turbo',
          autoFailover: false,
          allowPaidModels: false,
          networkPreference: 'offline',
          timeoutMs: 25 * 60_000,
          orchestrationModels: { planner: mk, builder: mk, reviewer: mk, visual: mk, researcher: mk }
        });
      } catch (err) {
        res = { ok: false, error: err?.message || String(err) };
      }
      const totalMs = Date.now() - t0;
      const tOk = runCmd('node', ['test/app.test.mjs'], dir).ok;
      const m = res?.metrics || {};
      upsertCompare({
        model: mk,
        provider: 'ollama',
        strictlyOffline: true,
        ok: Boolean(res?.ok && tOk),
        totalMs,
        timeToFirstResponseMs: m.timeToFirstResponseMs ?? null,
        modelCalls: m.modelCallCount ?? 0,
        toolCalls: m.toolCallCount ?? 0,
        retries: m.retryCount ?? 0,
        filesInspected: (m.filesInspected || []).length,
        filesModified: (m.filesModified || []).length,
        verificationOk: tOk,
        notes: tOk ? 'COMPARE_TASK_OK (offline, zero cloud fallback)' : String(res?.error || 'test did not pass').slice(0, 120)
      });
    }
  } finally {
    bridge.stop();
    if (envBackup) {
      if (envBackup.g !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = envBackup.g;
      if (envBackup.gm !== undefined) process.env.GEMINI_API_KEY = envBackup.gm;
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
  }

  console.log('RW_DONE mode=' + MODE + ' scenarios=' + report.scenarios.length + ' comparisons=' + report.modelComparison.length);
}

main().catch((err) => {
  console.error('RW_FATAL:', err);
  process.exit(1);
});
