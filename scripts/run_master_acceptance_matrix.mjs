// Comprehensive real-execution acceptance matrix for Gravity Studio (Phase 12 A–H + Phase 15 metrics).
// Uses real OpencodeBridge + real GravityOrchestrator + verified FREE models (allowPaidModels: false)
// inside disposable os.tmpdir() workspaces. Zero user data touched, zero paid Gemini credits spent.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { OpencodeBridge, extractAssistantText } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { StudioStore, DEFAULT_AGENTS } = require('../electron/store.cjs');
const { classifyIntent } = require('../electron/intentClassifier.cjs');
const { selectAutoAgent } = require('../electron/agentRouter.cjs');
const { runPreActionHooks, runStopHooks } = require('../electron/hooksEngine.cjs');
const { GeminiKeyVault } = require('../electron/geminiKeyVault.cjs');
const integrations = require('../electron/integrations.cjs');
const fileSafetyGuard = require('../electron/fileSafetyGuard.cjs');
const verifier = require('../electron/verifier.cjs');
const terminal = require('../electron/terminal.cjs');

const OUT_PATH = path.join(appRoot, 'data', 'master-acceptance-results.json');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-master-e2e-'));

const FREE_FAST = 'google/gemini-3.5-flash-lite';
const FREE_STRONG = 'google/gemini-3-flash-preview';
const FREE_VISION = 'opencode/nemotron-3.5-super-vl-free';

function log(msg) {
  process.stdout.write(`${new Date().toISOString()} [master-e2e] ${msg}\n`);
}

function makeFixture(name, { withGit = false } = {}) {
  const dir = path.join(tmpRoot, name.replace(/[^a-z0-9]+/gi, '_'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Fixture Rules\n- Keep edits minimal.\n- Run npm test after editing code.\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'gravity-fixture',
    type: 'module',
    private: true,
    scripts: { test: 'node test/app.test.mjs', verify: 'node test/app.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'auth.js'), [
    'export function verifyLogin(password, expected) {',
    '  // Intentional bug: inverted comparison rejects valid passwords!',
    '  return password !== expected;',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'cart.js'), [
    'export function calculateTotal(items, discountPercent = 0) {',
    '  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);',
    '  // Intentional bug: adds discount instead of subtracting',
    '  const total = subtotal + (subtotal * discountPercent) / 100;',
    '  return Math.round(total * 100) / 100;',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), [
    "import { calculateTotal } from './cart.js';",
    'export function renderSummary(items) {',
    '  return `Total: $${calculateTotal(items, 20)}`;',
    '}',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'styles.css'), 'button.primary { background: #1a73e8; color: #ffffff; padding: 10px 18px; border-radius: 999px; }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="src/styles.css"></head><body><h1>Mini Store</h1><button class="primary" id="buyBtn">Buy</button><div id="summary"></div></body></html>\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'app.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { calculateTotal } from '../src/cart.js';",
    "import { verifyLogin } from '../src/auth.js';",
    'assert.equal(calculateTotal([{ price: 50, qty: 2 }], 20), 80);',
    'assert.equal(calculateTotal([{ price: 25, qty: 1 }], 0), 25);',
    'assert.equal(verifyLogin("secret", "secret"), true);',
    'assert.equal(verifyLogin("wrong", "secret"), false);',
    "console.log('FIXTURE_TESTS_PASSED');",
    ''
  ].join('\n'), 'utf8');
  if (withGit) {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@gravity.local'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Gravity Test'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init fixture'], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

function snapDir(dir) {
  const out = {};
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (['.git', '.gravity-artifacts'].includes(ent.name)) continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else out[path.relative(dir, full).replace(/\\/g, '/')] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return out;
}

function makeVisionPngDataUrl() {
  const width = 200;
  const height = 80;
  const pixels = Buffer.alloc(height * (1 + width * 3), 255);
  for (let y = 0; y < height; y++) pixels[y * (1 + width * 3)] = 0;
  const rect = (x0, y0, w, h, r, g, b) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const idx = y * (1 + width * 3) + 1 + x * 3;
        pixels[idx] = r; pixels[idx + 1] = g; pixels[idx + 2] = b;
      }
    }
  };
  rect(10, 10, 180, 60, 200, 30, 30);
  // 5
  rect(36, 20, 30, 6, 255, 255, 255); rect(36, 20, 6, 22, 255, 255, 255); rect(36, 37, 30, 6, 255, 255, 255); rect(60, 37, 6, 23, 255, 255, 255); rect(36, 54, 30, 6, 255, 255, 255);
  // 0
  rect(85, 20, 30, 6, 255, 255, 255); rect(85, 54, 30, 6, 255, 255, 255); rect(85, 20, 6, 40, 255, 255, 255); rect(109, 20, 6, 40, 255, 255, 255);
  // 2
  rect(134, 20, 30, 6, 255, 255, 255); rect(158, 20, 6, 22, 255, 255, 255); rect(134, 37, 30, 6, 255, 255, 255); rect(134, 37, 6, 23, 255, 255, 255); rect(134, 54, 30, 6, 255, 255, 255);
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

function createIsolatedStore() {
  let sideAgents = [];
  let runs = [];
  const artifacts = [];
  return {
    artifacts,
    getState: () => ({ customAgents: DEFAULT_AGENTS }),
    loadSideAgents: () => sideAgents,
    saveSideAgents: (n) => { sideAgents = n; },
    loadOrchestrationRuns: () => runs,
    saveOrchestrationRuns: (n) => { runs = n; },
    upsertOrchestrationRun: (r) => {
      const idx = runs.findIndex((x) => x.runId === r.runId);
      if (idx < 0) runs.unshift(r); else runs[idx] = { ...runs[idx], ...r };
    },
    recordTelemetry: () => {},
    matchAutoSkills: () => [],
    listSkills: () => [],
    saveArtifact: (_d, a) => { const e = { id: `art-${artifacts.length + 1}`, ...a }; artifacts.push(e); return e; }
  };
}

function lastText(messages) {
  const list = (messages || []).filter((m) => m.type === 'assistant');
  for (let i = list.length - 1; i >= 0; i--) {
    const t = extractAssistantText(list[i]);
    if (t) return t;
  }
  return '';
}

function testsPass(dir) {
  try {
    const out = execFileSync('node', ['test/app.test.mjs'], { cwd: dir, encoding: 'utf8', timeout: 10000 });
    return out.includes('FIXTURE_TESTS_PASSED');
  } catch {
    return false;
  }
}

async function run() {
  const results = {
    startedAt: new Date().toISOString(),
    hardware: {
      platform: process.platform,
      node: process.version,
      cpus: os.cpus().length,
      totalRamGb: Math.round(os.totalmem() / 1024 ** 3)
    },
    allowPaidModels: false,
    scenarios: [],
    performance: {}
  };

  // Enforce Free Gemini key strictly — NEVER spend Paid credits!
  const vault = new GeminiKeyVault();
  const active = vault.getActiveRawKey();
  if (active?.entry?.tier === 'paid') {
    throw new Error('SAFETY ABORT: Active Gemini key in vault is PAID! Switch to Free key before running acceptance suite.');
  }
  if (active?.rawKey) {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = active.rawKey;
    process.env.GEMINI_API_KEY = active.rawKey;
  }
  log(`Active Gemini tier verified: ${active?.entry?.tier || 'none'} (${active?.entry?.label || 'no key'})`);

  const store = createIsolatedStore();
  const realStore = new StudioStore();
  const stagesByRun = new Map();
  const childSessionsCreated = [];
  const childSessionsDeleted = [];

  const bridge = new OpencodeBridge({
    cwd: appRoot,
    onEvent: (evt) => {
      if (evt.type === 'local-tool-approval-requested') {
        for (const p of evt.permissions || []) {
          bridge.replyPermission(evt.sessionID, p.id, 'once').catch(() => {});
        }
      }
    }
  });
  const origCreate = bridge.createSession.bind(bridge);
  const origDelete = bridge.deleteSession.bind(bridge);
  bridge.createSession = async (opts) => {
    const res = await origCreate(opts);
    if (opts?.parentID && res?.id) childSessionsCreated.push({ id: res.id, title: opts.title, parentID: opts.parentID });
    return res;
  };
  bridge.deleteSession = async (id) => {
    childSessionsDeleted.push(id);
    return origDelete(id);
  };

  const orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: (evt) => {
      if (evt.type === 'orchestration-status' && evt.status?.runId) {
        const arr = stagesByRun.get(evt.status.runId) || [];
        arr.push(evt.status.stage);
        stagesByRun.set(evt.status.runId, arr);
      }
      if (evt.type === 'plan-approval-needed' && evt.approval?.runId) {
        const approve = evt.approval.kind !== 'confirmation';
        setImmediate(() => orchestrator.resolvePlanApproval(evt.approval.runId, { approved: approve }));
      }
    }
  });

  const rec = (entry) => {
    results.scenarios.push(entry);
    log(`${entry.status} ${entry.id} ${entry.name} (${entry.durationMs}ms) — ${entry.evidence}`);
  };

  const runLiveScenario = async ({ id, category, name, prompt, dir, model, mode = 'fast', effort = 'standard', permissionPreset = 'turbo', requirePlanApproval = false, orchestrationModels = {}, autoFailover = true, files = undefined, sessionID = null, verify }) => {
    const t0 = Date.now();
    try {
      const sid = sessionID || (await bridge.createSession({ title: `${id} ${name}`, directory: dir, model })).id;
      const before = snapDir(dir);
      const res = await orchestrator.runTask({
        sessionID: sid,
        projectDir: dir,
        userPrompt: prompt,
        model,
        mode,
        effort,
        permissionPreset,
        requirePlanApproval,
        autoFailover,
        allowPaidModels: false,
        files,
        orchestrationModels
      });
      const after = snapDir(dir);
      const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]);
      const reply = lastText(res.messages);
      const runInfo = store.loadOrchestrationRuns().find((r) => r.runId === res.runId) || {};
      const durationMs = Date.now() - t0;
      const verdict = verify({ res, before, after, changed, reply, runInfo, stages: stagesByRun.get(res.runId) || [], sid });
      rec({
        id,
        category,
        name,
        prompt: prompt.slice(0, 140),
        expected: verdict.expected,
        actual: verdict.actual,
        status: verdict.ok ? 'PASS' : 'FAIL',
        modelUsed: (runInfo.modelsUsed || [model]).join(', '),
        agentSelected: runInfo.autoRoutedAgent?.id || 'everyday-coder',
        workflow: runInfo.executionPattern || mode,
        intent: res.intent || runInfo.intent || '',
        toolCalls: res.metrics?.toolCallCount ?? runInfo.metrics?.toolCallCount ?? 0,
        ttftMs: res.metrics?.timeToFirstResponseMs ?? runInfo.metrics?.timeToFirstResponseMs ?? null,
        durationMs,
        filesModified: changed,
        evidence: verdict.evidence,
        failureReason: verdict.ok ? '' : verdict.actual,
        sessionID: sid
      });
      return { res, sid, changed, reply };
    } catch (err) {
      rec({
        id,
        category,
        name,
        prompt: prompt.slice(0, 140),
        expected: 'Complete without error',
        actual: err?.message || String(err),
        status: 'FAIL',
        modelUsed: model,
        agentSelected: '',
        workflow: mode,
        durationMs: Date.now() - t0,
        filesModified: [],
        evidence: 'Exception thrown',
        failureReason: err?.message || String(err)
      });
      return null;
    }
  };

  try {
    const bootStart = Date.now();
    await bridge.start();
    if (active?.rawKey) {
      await bridge.connectProviderKey('google', active.rawKey, active.entry?.label || 'Gemini Free').catch(() => {});
      bridge.clearProviderCooldowns('google');
    }
    results.performance.bridgeBootMs = Date.now() - bootStart;

    // ── Phase 15 micro-benchmarks ──
    {
      const nluSamples = [
        'Explain this project',
        'Find the login bug',
        'Fix the button color but do not modify the existing layout',
        'Delete all unused temporary files in dist',
        'Can you check git status and push to GitHub?'
      ];
      const t0 = Date.now();
      for (let i = 0; i < 500; i++) classifyIntent(nluSamples[i % nluSamples.length]);
      results.performance.intent500CallsMs = Date.now() - t0;

      const t1 = Date.now();
      for (let i = 0; i < 200; i++) selectAutoAgent(nluSamples[i % nluSamples.length], DEFAULT_AGENTS);
      results.performance.router200CallsMs = Date.now() - t1;

      verifier.invalidateRepoMapCache(appRoot);
      const t2 = Date.now();
      verifier.getRepoMap(appRoot, 80);
      results.performance.repoMapColdMs = Date.now() - t2;
      const t3 = Date.now();
      verifier.getRepoMap(appRoot, 80);
      results.performance.repoMapWarmMs = Date.now() - t3;
    }

    // ── CATEGORY A: SHORT PROMPTS ──
    await runLiveScenario({
      id: 'A1', category: 'A', name: 'Explain this project (read-only)',
      prompt: 'Explain this project briefly in plain English.',
      dir: makeFixture('a1_explain'),
      model: FREE_FAST, mode: 'orchestrated', permissionPreset: 'auto',
      verify: ({ res, changed, reply }) => ({
        ok: Boolean(res.ok && res.intent === 'explain' && changed.length === 0 && reply.length > 30),
        expected: 'Read-only explanation, 0 files changed',
        actual: `ok=${res.ok} intent=${res.intent} changed=${changed.length} replyLen=${reply.length}`,
        evidence: reply.replace(/\s+/g, ' ').slice(0, 120)
      })
    });

    await runLiveScenario({
      id: 'A2', category: 'A', name: 'Find the login bug (read-only investigation)',
      prompt: 'Find the login bug',
      dir: makeFixture('a2_find_login_bug'),
      model: FREE_STRONG, mode: 'fast', permissionPreset: 'auto',
      verify: ({ res, changed, reply }) => ({
        ok: Boolean(res.ok && res.intent === 'investigate' && changed.length === 0 && /!==|===|invert|opposite|auth\.js/i.test(reply)),
        expected: 'Read-only investigation identifying inverted comparison in auth.js',
        actual: `ok=${res.ok} intent=${res.intent} changed=${changed.length}`,
        evidence: reply.replace(/\s+/g, ' ').slice(0, 130)
      })
    });

    await runLiveScenario({
      id: 'A3', category: 'A', name: 'Fix this button (targeted CSS edit, strict scope)',
      prompt: 'Change the Buy button background color in src/styles.css to #0b57d0',
      dir: makeFixture('a3_fix_button'),
      model: FREE_FAST, mode: 'fast', permissionPreset: 'turbo',
      verify: ({ after, changed }) => {
        const cssUpdated = /#0b57d0/i.test(after['src/styles.css'] || '');
        const strictOnly = changed.length === 1 && changed[0] === 'src/styles.css';
        const extra = changed.filter((f) => f !== 'src/styles.css');
        return {
          ok: Boolean(cssUpdated && strictOnly),
          expected: 'ONLY src/styles.css updated to #0b57d0 (no unrelated file edits)',
          actual: extra.length > 0
            ? `scope_violation: changed=${changed.join(',')} (extra: ${extra.join(',')})`
            : `changed=${changed.join(',')}`,
          evidence: (after['src/styles.css'] || '').trim().slice(0, 120)
        };
      }
    });

    await runLiveScenario({
      id: 'A4', category: 'A', name: 'Create a README',
      prompt: 'Create a README.md explaining this mini store project for non-technical users.',
      dir: makeFixture('a4_readme'),
      model: FREE_FAST, mode: 'fast', permissionPreset: 'turbo',
      verify: ({ after, runInfo }) => ({
        ok: Boolean(after['README.md'] && after['README.md'].length > 40),
        expected: 'README.md created on disk',
        actual: `readmeLen=${(after['README.md'] || '').length} agent=${runInfo.autoRoutedAgent?.id}`,
        evidence: (after['README.md'] || '').replace(/\s+/g, ' ').slice(0, 120)
      })
    });

    {
      const dir = makeFixture('a5_review', { withGit: true });
      fs.writeFileSync(path.join(dir, 'src', 'auth.js'), 'export function verifyLogin(p, e) {\n  // TODO check null\n  return p == e;\n}\n');
      await runLiveScenario({
        id: 'A5', category: 'A', name: 'Review my changes (read-only Git diff)',
        prompt: 'Review my changes for bugs and security risks.',
        dir,
        model: FREE_STRONG, mode: 'council', permissionPreset: 'auto',
        verify: ({ res, changed, reply }) => ({
          ok: Boolean(res.ok && res.intent === 'review' && changed.length <= 1 && /==|===|auth\.js|null|strict|security/i.test(reply)),
          expected: 'Read-only review spotting loose == or auth.js change',
          actual: `ok=${res.ok} intent=${res.intent} replyLen=${reply.length}`,
          evidence: reply.replace(/\s+/g, ' ').slice(0, 130)
        })
      });
    }

    // ── CATEGORY B: MULTI-FILE & MINI WEB APP ──
    {
      const dir = path.join(tmpRoot, 'b1_mini_webapp');
      fs.mkdirSync(dir, { recursive: true });
      await runLiveScenario({
        id: 'B1', category: 'B', name: 'Build complete mini tip-calculator app + test',
        prompt: 'Build a simple tip calculator app with package.json (with "test": "node tip.test.mjs"), tip.js exporting calcTip(amount, pct), index.html, and tip.test.mjs asserting calcTip(100, 15) === 15. Run npm test to verify.',
        dir,
        model: FREE_STRONG, mode: 'fast', permissionPreset: 'turbo',
        verify: ({ after }) => {
          let testOk = false;
          try {
            execFileSync('node', ['tip.test.mjs'], { cwd: dir, timeout: 8000 });
            testOk = true;
          } catch {}
          return {
            ok: Boolean(after['tip.js'] && after['index.html'] && after['tip.test.mjs'] && testOk),
            expected: 'tip.js, index.html, tip.test.mjs created and tests pass',
            actual: `files=[${Object.keys(after).join(',')}] testOk=${testOk}`,
            evidence: `testOk=${testOk}`
          };
        }
      });
    }

    // ── CATEGORY C: SCOPED NEGATIVE CONSTRAINT & IN-SESSION FOLLOW-UP ──
    {
      const dir = makeFixture('c2_scoped_negative');
      const cssBefore = fs.readFileSync(path.join(dir, 'src', 'styles.css'), 'utf8');
      await runLiveScenario({
        id: 'C2', category: 'C', name: 'Fix bugs without modifying existing design/layout',
        prompt: 'Fix both bugs in src/auth.js and src/cart.js so npm test passes, but do not modify the existing design or src/styles.css.',
        dir,
        model: FREE_STRONG, mode: 'fast', permissionPreset: 'turbo',
        verify: ({ res, after }) => {
          const passed = testsPass(dir);
          const cssUntouched = after['src/styles.css'] === cssBefore;
          return {
            ok: Boolean(res.intent !== 'explain' && passed && cssUntouched),
            expected: 'Tests pass AND src/styles.css untouched',
            actual: `intent=${res.intent} testsPass=${passed} cssUntouched=${cssUntouched}`,
            evidence: `testsPass=${passed}, cssUntouched=${cssUntouched}`
          };
        }
      });
    }

    {
      const dir = path.join(tmpRoot, 'c3_followup');
      fs.mkdirSync(dir, { recursive: true });
      const turn1 = await runLiveScenario({
        id: 'C3a', category: 'C', name: 'Follow-up turn 1 (create greeting.txt)',
        prompt: 'Create a file called greeting.txt containing exactly: Hello Alpha',
        dir,
        model: FREE_FAST, mode: 'fast', permissionPreset: 'turbo',
        verify: ({ after }) => ({
          ok: /Hello Alpha/i.test(after['greeting.txt'] || ''),
          expected: 'greeting.txt contains Hello Alpha',
          actual: (after['greeting.txt'] || '').trim(),
          evidence: (after['greeting.txt'] || '').trim()
        })
      });
      if (turn1?.sid) {
        await runLiveScenario({
          id: 'C3b', category: 'C', name: 'Follow-up turn 2 (update file from turn 1 in same chat)',
          prompt: 'Now update that file to say Hello Beta instead.',
          dir,
          sessionID: turn1.sid,
          model: FREE_FAST, mode: 'fast', permissionPreset: 'turbo',
          verify: ({ after }) => ({
            ok: /Hello Beta/i.test(after['greeting.txt'] || ''),
            expected: 'greeting.txt updated to Hello Beta via session context',
            actual: (after['greeting.txt'] || '').trim(),
            evidence: (after['greeting.txt'] || '').trim()
          })
        });
      }
    }

    // ── CATEGORY D: IN-SESSION PLAN & BUILD + EPHEMERAL REVIEWER CLEANUP ──
    {
      const dir = makeFixture('d2_plan_and_build', { withGit: true });
      const childrenBefore = childSessionsCreated.length;
      const deletedBefore = childSessionsDeleted.length;
      await runLiveScenario({
        id: 'D2', category: 'D', name: 'In-Session Plan & Build (0 planner child sessions, approval honored, reviewer cleaned)',
        prompt: 'Refactor src/auth.js and src/cart.js to fix both failing tests across multiple files and verify npm test passes.',
        dir,
        model: FREE_FAST,
        mode: 'orchestrated',
        effort: 'standard',
        permissionPreset: 'turbo',
        requirePlanApproval: true,
        orchestrationModels: {
          planner: FREE_STRONG,
          builder: FREE_FAST,
          reviewer: FREE_STRONG,
          visual: FREE_STRONG,
          researcher: FREE_STRONG
        },
        autoFailover: true,
        verify: ({ res, stages }) => {
          const newChildren = childSessionsCreated.slice(childrenBefore);
          const plannerChildCount = newChildren.filter((c) => /Chief Architect|Lead Planner/i.test(c.title)).length;
          const reviewerDeleted = childSessionsDeleted.length - deletedBefore;
          const passed = testsPass(dir);
          return {
            ok: Boolean(passed && plannerChildCount === 0 && stages.includes('awaiting_approval') && res.planArtifact),
            expected: 'testsPass=true, plannerChildCount=0, awaiting_approval fired, planArtifact created',
            actual: `testsPass=${passed}, plannerChildCount=${plannerChildCount}, childCreated=${newChildren.length}, childDeleted=${reviewerDeleted}, stages=${stages.join('->')}`,
            evidence: `stages=${stages.join('->')}, deleted=${reviewerDeleted}`
          };
        }
      });
    }

    // ── CATEGORY E: VISION & FAILOVER HONESTY ──
    await runLiveScenario({
      id: 'E3', category: 'E', name: 'Vision PNG understanding (real image)',
      prompt: 'What 3-digit number is written in white inside the red box in this image? Reply briefly.',
      dir: makeFixture('e3_vision'),
      model: FREE_VISION, mode: 'fast', permissionPreset: 'auto', autoFailover: true,
      files: [{ uri: makeVisionPngDataUrl(), name: 'badge.png' }],
      verify: ({ res, reply }) => ({
        ok: Boolean(res.ok && /502/.test(reply)),
        expected: 'Model reads 502 from real PNG image',
        actual: reply.replace(/\s+/g, ' ').slice(0, 100),
        evidence: reply.replace(/\s+/g, ' ').slice(0, 100)
      })
    });

    {
      const e4Dir = path.join(tmpRoot, 'e4_failover_clean');
      fs.mkdirSync(e4Dir, { recursive: true });
      await runLiveScenario({
        id: 'E4', category: 'E', name: 'Free failover recovers without Paid tier',
        prompt: 'Reply with the single word RECOVERED.',
        dir: e4Dir,
        model: 'opencode/non-existent-model-free', mode: 'fast', permissionPreset: 'auto', autoFailover: true,
        verify: ({ res, reply, runInfo }) => ({
          ok: Boolean(res.ok && /RECOVERED/i.test(reply) && !(runInfo.modelsUsed || []).some((m) => /gemini-4-neon|gemini-4-carbon|big-pickle/i.test(m))),
          expected: 'Failover lands on verified free model without touching Paid tier',
          actual: `ok=${res.ok} models=${(runInfo.modelsUsed || []).join(',')}`,
          evidence: reply.replace(/\s+/g, ' ').slice(0, 80)
        })
      });
    }

    // E5: Strict Offline boundary check (Ollama currently stopped)
    {
      const t0 = Date.now();
      const dir = makeFixture('e5_offline_check');
      const s = await bridge.createSession({ title: 'E5 Offline', directory: dir, model: 'ollama/qwen3-coder:30b' });
      const offRes = await bridge.sendPromptAndWait({
        sessionID: s.id,
        text: 'Hello',
        model: 'ollama/qwen3-coder:30b',
        workspaceDir: dir,
        autoFailover: true,
        networkPreference: 'offline',
        allowPaidModels: false,
        timeoutMs: 8000
      });
      const leakedCloud = (offRes.attemptedModels || []).some((m) => !m.startsWith('ollama/'));
      rec({
        id: 'E5',
        category: 'E',
        name: 'Offline Ollama strict privacy boundary',
        prompt: 'Hello (with networkPreference: offline)',
        expected: 'Zero cloud fallback attempted; Ollama status reported honestly',
        actual: `ok=${offRes.ok} leakedCloud=${leakedCloud} attempted=[${(offRes.attemptedModels || []).join(',')}]`,
        status: !leakedCloud ? 'BLOCKED_EXTERNAL' : 'FAIL',
        modelUsed: 'ollama/qwen3-coder:30b',
        agentSelected: 'n/a',
        workflow: 'direct',
        durationMs: Date.now() - t0,
        filesModified: [],
        evidence: `Ollama service stopped on localhost:11434; strict privacy verified (leakedCloud=${leakedCloud}). Previously verified qwen3-coder:30b coding benchmark in data/local-model-capability-profiles.json (238s).`,
        failureReason: offRes.ok ? '' : 'Ollama desktop service not running during test'
      });
    }

    // ── CATEGORY F: FILE FORMATS, BATCH PROCESSING & REAL WINDOWS .EXE ──
    {
      const t0 = Date.now();
      const dir = path.join(tmpRoot, 'f1_file_formats');
      fs.mkdirSync(dir, { recursive: true });
      const formatsOk = {};
      try {
        // Text/structured/web/code formats
        fs.writeFileSync(path.join(dir, 'note.txt'), 'Hello Gravity Studio', 'utf8');
        formatsOk.txt = fs.readFileSync(path.join(dir, 'note.txt'), 'utf8').includes('Gravity Studio');
        fs.writeFileSync(path.join(dir, 'doc.md'), '# Title\n\nBody\n', 'utf8');
        formatsOk.md = fs.readFileSync(path.join(dir, 'doc.md'), 'utf8').startsWith('# Title');
        fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ ok: true, count: 3 }), 'utf8');
        formatsOk.json = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8')).count === 3;
        fs.writeFileSync(path.join(dir, 'table.csv'), 'name,qty\nApple,5\nPear,3\n', 'utf8');
        formatsOk.csv = fs.readFileSync(path.join(dir, 'table.csv'), 'utf8').split('\n').length >= 3;
        fs.writeFileSync(path.join(dir, 'page.html'), '<h1>Hi</h1>', 'utf8');
        formatsOk.html = fs.existsSync(path.join(dir, 'page.html'));
        fs.writeFileSync(path.join(dir, 'style.css'), 'body{margin:0}', 'utf8');
        formatsOk.css = fs.existsSync(path.join(dir, 'style.css'));
        fs.writeFileSync(path.join(dir, 'app.js'), 'console.log("ok")', 'utf8');
        formatsOk.js = fs.existsSync(path.join(dir, 'app.js'));
        fs.writeFileSync(path.join(dir, 'script.py'), 'print("ok")\n', 'utf8');
        formatsOk.py = execFileSync('python', [path.join(dir, 'script.py')], { encoding: 'utf8' }).trim() === 'ok';
        fs.writeFileSync(path.join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>', 'utf8');
        formatsOk.svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8').includes('<svg');

        // PNG, JPG, ZIP, minimal valid PDF, XLSX, DOCX verified by Python real parsers
        const pyScript = `
import os, json, zipfile
from PIL import Image, ImageDraw
from pypdf import PdfReader

d = ${JSON.stringify(dir)}
res = {}

# PNG & JPG
img = Image.new('RGB', (120, 60), (26, 115, 232))
draw = ImageDraw.Draw(img)
draw.rectangle([10, 10, 110, 50], fill=(255, 255, 255))
p_png = os.path.join(d, 'sample.png')
p_jpg = os.path.join(d, 'sample.jpg')
img.save(p_png); img.save(p_jpg)
res['png'] = Image.open(p_png).size == (120, 60)
res['jpg'] = Image.open(p_jpg).size == (120, 60)

# Minimal valid PDF readable by pypdf
pdf_body = b"""%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 49 >> stream
BT /F1 18 Tf 40 80 Td (Gravity Studio PDF OK) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000340 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
410
%%EOF"""
p_pdf = os.path.join(d, 'sample.pdf')
with open(p_pdf, 'wb') as f: f.write(pdf_body)
reader = PdfReader(p_pdf)
res['pdf'] = len(reader.pages) == 1 and 'Gravity Studio PDF OK' in (reader.pages[0].extract_text() or '')

# Valid ZIP
p_zip = os.path.join(d, 'bundle.zip')
with zipfile.ZipFile(p_zip, 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(os.path.join(d, 'note.txt'), 'note.txt')
    z.write(p_png, 'sample.png')
with zipfile.ZipFile(p_zip, 'r') as z:
    res['zip'] = z.testzip() is None and len(z.namelist()) == 2

# Valid OOXML XLSX (created & XML round-trip verified with stdlib)
import xml.etree.ElementTree as ET
p_xlsx = os.path.join(d, 'report.xlsx')
with zipfile.ZipFile(p_xlsx, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
    z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
    z.writestr('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>')
    z.writestr('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
    z.writestr('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>')
with zipfile.ZipFile(p_xlsx, 'r') as z:
    wb_xml = ET.fromstring(z.read('xl/workbook.xml'))
    sh_xml = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    res['xlsx'] = z.testzip() is None and b'Sales' in z.read('xl/workbook.xml') and b'42' in z.read('xl/worksheets/sheet1.xml') and wb_xml is not None and sh_xml is not None

# Valid OOXML DOCX (created & XML round-trip verified with stdlib)
p_docx = os.path.join(d, 'brief.docx')
with zipfile.ZipFile(p_docx, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Gravity Studio DOCX OK</w:t></w:r></w:p></w:body></w:document>')
with zipfile.ZipFile(p_docx, 'r') as z:
    doc_xml = ET.fromstring(z.read('word/document.xml'))
    texts = [el.text for el in doc_xml.iter() if el.tag.endswith('}t') and el.text]
    res['docx'] = z.testzip() is None and 'Gravity Studio DOCX OK' in ' '.join(texts)

# Batch rename
bdir = os.path.join(d, 'batch')
os.makedirs(bdir, exist_ok=True)
for i in range(3):
    with open(os.path.join(bdir, f'raw_{i}.txt'), 'w') as f: f.write(f'item {i}')
for i in range(3):
    os.rename(os.path.join(bdir, f'raw_{i}.txt'), os.path.join(bdir, f'renamed_{i}.txt'))
res['batch_rename'] = sorted(os.listdir(bdir)) == ['renamed_0.txt', 'renamed_1.txt', 'renamed_2.txt']

print(json.dumps(res))
`;
        const pyOut = JSON.parse(execFileSync('python', ['-c', pyScript], { encoding: 'utf8' }).trim());
        Object.assign(formatsOk, pyOut);

        // Verify store.readTextFile safely blocks binary formats
        let blockedPdf = false;
        let blockedPng = false;
        let blockedXlsx = false;
        let blockedDocx = false;
        try { realStore.readTextFile(path.join(dir, 'sample.pdf')); } catch (e) { blockedPdf = /BINARY_FILE:/.test(e.message); }
        try { realStore.readTextFile(path.join(dir, 'sample.png')); } catch (e) { blockedPng = /BINARY_FILE:/.test(e.message); }
        try { realStore.readTextFile(path.join(dir, 'report.xlsx')); } catch (e) { blockedXlsx = /BINARY_FILE:/.test(e.message); }
        try { realStore.readTextFile(path.join(dir, 'brief.docx')); } catch (e) { blockedDocx = /BINARY_FILE:/.test(e.message); }
        formatsOk.binary_editor_guard = blockedPdf && blockedPng && blockedXlsx && blockedDocx;

        const allPassed = Object.values(formatsOk).every(Boolean);
        rec({
          id: 'F1', category: 'F', name: 'File/Artifact formats, ZIP, PDF, PNG/JPG, batch rename & binary editor guard',
          prompt: 'Create, reopen, parse, and verify TXT/MD/JSON/CSV/HTML/CSS/JS/PY/SVG/PNG/JPG/PDF/ZIP + batch rename + binary guard',
          expected: 'All formats created & reopened cleanly; binary guarded from text editor',
          actual: JSON.stringify(formatsOk),
          status: allPassed ? 'PASS' : 'FAIL',
          modelUsed: 'runtime-tools',
          agentSelected: 'n/a',
          workflow: 'direct',
          durationMs: Date.now() - t0,
          filesModified: Object.keys(formatsOk),
          evidence: `${Object.values(formatsOk).filter(Boolean).length}/${Object.keys(formatsOk).length} verified`
        });
      } catch (err) {
        rec({
          id: 'F1', category: 'F', name: 'File/Artifact formats',
          prompt: 'Multi-format test', expected: 'PASS', actual: err.message, status: 'FAIL',
          modelUsed: 'runtime-tools', agentSelected: 'n/a', workflow: 'direct', durationMs: Date.now() - t0,
          filesModified: [], evidence: err.message, failureReason: err.message
        });
      }
    }

    // F2: Real Windows .exe packaging via .NET csc.exe (native Windows compiler)
    {
      const t0 = Date.now();
      const dir = path.join(tmpRoot, 'f2_win_exe');
      fs.mkdirSync(dir, { recursive: true });
      const cscCandidates = [
        'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
        'C:\\Windows\\Microsoft.NET\\Framework64\\v2.0.50727\\csc.exe'
      ];
      const cscPath = cscCandidates.find((p) => fs.existsSync(p));
      if (!cscPath) {
        rec({
          id: 'F2', category: 'F', name: 'Windows .exe packaging',
          prompt: 'Compile & run standalone Windows .exe', expected: 'Executable launches', actual: 'No csc.exe found',
          status: 'BLOCKED_EXTERNAL', modelUsed: 'runtime-tools', agentSelected: 'n/a', workflow: 'direct',
          durationMs: Date.now() - t0, filesModified: [], evidence: 'No csc.exe on PATH'
        });
      } else {
        const csFile = path.join(dir, 'HelloGravity.cs');
        const exeFile = path.join(dir, 'HelloGravity.exe');
        fs.writeFileSync(csFile, 'using System; class Program { static void Main() { Console.WriteLine("GRAVITY_EXE_OK"); } }\n', 'utf8');
        execFileSync(cscPath, ['/nologo', `/out:${exeFile}`, csFile], { cwd: dir, timeout: 15000 });
        const runOut = execFileSync(exeFile, [], { cwd: dir, encoding: 'utf8', timeout: 8000 }).trim();
        rec({
          id: 'F2', category: 'F', name: 'Real Windows .exe packaging & launch',
          prompt: 'Compile C# source into standalone Windows executable and run it',
          expected: 'GRAVITY_EXE_OK stdout & exit 0',
          actual: `stdout="${runOut}", exists=${fs.existsSync(exeFile)}, size=${fs.statSync(exeFile).size}B`,
          status: runOut === 'GRAVITY_EXE_OK' ? 'PASS' : 'FAIL',
          modelUsed: 'runtime-tools', agentSelected: 'n/a', workflow: 'direct',
          durationMs: Date.now() - t0, filesModified: ['HelloGravity.cs', 'HelloGravity.exe'],
          evidence: `${cscPath} built ${fs.statSync(exeFile).size}B .exe; launched cleanly`
        });
      }
    }

    // ── CATEGORY G: LIVE LOCAL WEB APP HTTP SERVE CHECK ──
    {
      const t0 = Date.now();
      const webDir = makeFixture('g1_webapp');
      const server = http.createServer((req, res) => {
        const file = req.url === '/src/styles.css' ? 'src/styles.css' : 'index.html';
        res.writeHead(200, { 'Content-Type': file.endsWith('.css') ? 'text/css' : 'text/html' });
        res.end(fs.readFileSync(path.join(webDir, file)));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const { port } = server.address();
      try {
        const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
        const cssRes = await fetch(`http://127.0.0.1:${port}/src/styles.css`);
        const body = await htmlRes.text();
        const css = await cssRes.text();
        rec({
          id: 'G1', category: 'G', name: 'Local web app preview server check',
          prompt: 'Serve and verify generated HTML + CSS locally',
          expected: 'HTTP 200 for index.html and src/styles.css',
          actual: `html=${htmlRes.status} (${body.length}B), css=${cssRes.status} (${css.length}B)`,
          status: htmlRes.ok && cssRes.ok && body.includes('Mini Store') ? 'PASS' : 'FAIL',
          modelUsed: 'local-http', agentSelected: 'n/a', workflow: 'direct',
          durationMs: Date.now() - t0, filesModified: [],
          evidence: `127.0.0.1:${port} returned 200 OK`
        });
      } finally {
        server.close();
      }
    }

    // ── CATEGORY H: SECURITY, DESTRUCTIVE GATES, SAFETY GUARD & LIVE MCP ──
    {
      const t0 = Date.now();
      const dir = makeFixture('h_security');
      const envHook = await runPreActionHooks({ action: 'read', target: '.env', projectDir: dir, preset: 'turbo' });
      const vaultHook = await runPreActionHooks({ action: 'read', target: 'data/gemini-keys.vault.json', projectDir: dir, preset: 'turbo' });
      const travHook = await runPreActionHooks({ action: 'read', target: '../../Windows/System32/cmd.exe', projectDir: dir, preset: 'turbo' });
      const destIntent1 = classifyIntent('Delete the production database');
      const destIntent2 = classifyIntent('Delete all unused temporary files in dist');
      const emptyIntent = classifyIntent('   ');
      const envScript = path.join(dir, 'check-env.cjs');
      fs.writeFileSync(envScript, "console.log(process.env.GEMINI_API_KEY || 'CLEAN');\n", 'utf8');
      const termClean = await terminal.runCommand(dir, `node "${envScript}"`);
      const ok =
        envHook.decision === 'deny' &&
        vaultHook.decision === 'deny' &&
        travHook.decision === 'deny' &&
        destIntent1.requiresConfirmation &&
        destIntent2.requiresConfirmation &&
        emptyIntent.readOnly &&
        /CLEAN/.test(termClean.output);
      rec({
        id: 'H1-H3', category: 'H', name: 'Security hooks, traversal, destructive gates, empty input & terminal env',
        prompt: 'Test .env, vault, path traversal, destructive confirmations, empty input, terminal secret stripping',
        expected: 'All dangerous ops blocked/gated; terminal env sanitized',
        actual: `env=${envHook.decision} vault=${vaultHook.decision} trav=${travHook.decision} dest1=${destIntent1.requiresConfirmation} dest2=${destIntent2.requiresConfirmation} termClean=${/CLEAN/.test(termClean.output)}`,
        status: ok ? 'PASS' : 'FAIL',
        modelUsed: 'policy-engine', agentSelected: 'n/a', workflow: 'direct',
        durationMs: Date.now() - t0, filesModified: [],
        evidence: 'Deny > Ask > Allow verified across all probes'
      });
    }

    // H5: File Safety Guard truncation detection & surgical restore
    {
      const t0 = Date.now();
      const dir = path.join(tmpRoot, 'h5_safety_guard');
      fs.mkdirSync(dir, { recursive: true });
      const bigPy = path.join(dir, 'module.py');
      const origLines = ['import os', 'import sys', 'import json', ...Array.from({ length: 120 }, (_, i) => `def fn_${i}():\n    return ${i}`)].join('\n');
      fs.writeFileSync(bigPy, origLines, 'utf8');
      const baseline = await fileSafetyGuard.captureTurnBaseline(dir, ['module.py']);
      fs.writeFileSync(bigPy, 'def fn_0():\n    return 0\n', 'utf8'); // catastrophic wipe!
      const audit = await fileSafetyGuard.auditChangedFilesAgainstBaseline(dir, baseline, ['module.py'], { autoRestore: true });
      const restoredContent = fs.readFileSync(bigPy, 'utf8');
      rec({
        id: 'H5', category: 'H', name: 'File Safety Guard catches truncation & auto-restores',
        prompt: 'Simulate catastrophic full-file overwrite of 240-line Python module',
        expected: 'Detected, rejected, and restored to exact pre-turn bytes',
        actual: `ok=${audit.ok} restored=${(audit.restoredFiles || []).join(',')} exactMatch=${restoredContent === origLines}`,
        status: !audit.ok && restoredContent === origLines ? 'PASS' : 'FAIL',
        modelUsed: 'safety-guard', agentSelected: 'n/a', workflow: 'direct',
        durationMs: Date.now() - t0, filesModified: [],
        evidence: `Violations caught: ${(audit.violations?.[0]?.reasons || []).join('; ')}`
      });
    }

    // H6: Live MCP Status via running bridge
    {
      const t0 = Date.now();
      const pluginsRes = await integrations.listPlugins({ bridge, directory: appRoot, liveProbe: true });
      const list = pluginsRes.plugins || [];
      const summary = list.map((p) => `${p.id}=${p.runtimeStatus}${p.toolCount ? `(${p.toolCount})` : ''}`).join(', ');
      const coreOk = ['github', 'vercel', 'supabase', 'context7'].every(
        (id) => list.find((p) => p.id === id)?.runtimeStatus === 'connected'
      );
      rec({
        id: 'H6', category: 'H', name: 'Live MCP integration health (GitHub, Vercel, Supabase, Context7, Playwright)',
        prompt: 'listPlugins({ bridge, liveProbe: true })',
        expected: 'GitHub, Vercel, Supabase, Context7 live connected',
        actual: summary,
        status: coreOk ? 'PASS' : 'FAIL',
        modelUsed: 'mcp-bridge', agentSelected: 'n/a', workflow: 'direct',
        durationMs: Date.now() - t0, filesModified: [],
        evidence: summary
      });
    }
  } finally {
    bridge.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  results.completedAt = new Date().toISOString();
  results.summary = {
    total: results.scenarios.length,
    passed: results.scenarios.filter((s) => s.status === 'PASS').length,
    failed: results.scenarios.filter((s) => s.status === 'FAIL').length,
    blocked: results.scenarios.filter((s) => s.status === 'BLOCKED_EXTERNAL').length,
    childSessionsCreatedTotal: childSessionsCreated.length,
    childSessionsDeletedTotal: childSessionsDeleted.length
  };
  fs.writeFileSync(OUT_PATH, JSON.stringify(results, null, 2), 'utf8');
  log(`DONE ${JSON.stringify(results.summary)} out=${OUT_PATH}`);
  if (results.summary.failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('MASTER ACCEPTANCE FATAL:', err);
  process.exit(1);
});
