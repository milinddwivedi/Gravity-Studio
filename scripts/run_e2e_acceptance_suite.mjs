// Real end-to-end user-style acceptance suite for Gravity Studio.
// Uses real GravityOrchestrator + real OpencodeBridge + disposable mini-cart projects.
// Usage: MODE=core|cloud|offline node scripts/run_e2e_acceptance_suite.mjs
import fs from 'node:fs';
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
const { runPreActionHooks } = require('../electron/hooksEngine.cjs');

const MODE = process.env.MODE || 'core';
const OUT_PATH = path.join(appRoot, 'data', `e2e-acceptance-${MODE}.json`);
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `gravity-e2e-${MODE}-`));

function log(msg) { process.stdout.write(`${new Date().toISOString()} [e2e:${MODE}] ${msg}\n`); }

function makeCartFixture(name) {
  const dir = path.join(tmpRoot, name.replace(/[^a-z0-9]+/gi, '_'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Mini Cart Rules\n- Keep functions pure.\n- Run npm test after edits.\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'mini-cart-e2e',
    type: 'module',
    private: true,
    scripts: { test: 'node test/cart.test.mjs', verify: 'node test/cart.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'cart.js'), [
    'export function calculateTotal(items, discountPercent = 0) {',
    '  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);',
    '  // Intentional bug: adds discount instead of subtracting it!',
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
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body><h1>Mini Cart</h1><div id="summary"></div></body></html>\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'cart.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { calculateTotal } from '../src/cart.js';",
    'assert.equal(calculateTotal([{ price: 50, qty: 2 }], 20), 80);',
    'assert.equal(calculateTotal([{ price: 25, qty: 1 }], 0), 25);',
    "console.log('CART_TEST_PASSED');", ''
  ].join('\n'), 'utf8');
  return dir;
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
  rect(10, 10, 180, 60, 210, 30, 30);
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

function createMockStore() {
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
    matchAutoSkills: () => [],
    listSkills: () => [],
    saveArtifact: (_d, a) => { const e = { id: `art-${artifacts.length + 1}`, ...a }; artifacts.push(e); return e; }
  };
}

function snapshotFiles(dir) {
  return {
    cart: fs.readFileSync(path.join(dir, 'src', 'cart.js'), 'utf8'),
    app: fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf8'),
    html: fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  };
}

function cartTestPasses(dir) {
  try {
    return execFileSync('node', ['test/cart.test.mjs'], { cwd: dir, encoding: 'utf8', timeout: 10000 }).includes('CART_TEST_PASSED');
  } catch {
    return false;
  }
}

function lastText(messages) {
  const list = (messages || []).filter((m) => m.type === 'assistant');
  for (let i = list.length - 1; i >= 0; i--) {
    const t = extractAssistantText(list[i]);
    if (t) return t;
  }
  return '';
}

async function run() {
  // Strip cloud keys in offline mode to guarantee zero accidental cloud fallback
  const savedKeys = {};
  if (MODE === 'offline') {
    for (const k of ['GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY']) {
      savedKeys[k] = process.env[k];
      delete process.env[k];
    }
  }

  const results = { mode: MODE, startedAt: new Date().toISOString(), scenarios: [] };
  const stages = [];
  const store = createMockStore();
  let bridge = null;
  let orchestrator = null;

  bridge = new OpencodeBridge({
    cwd: appRoot,
    onEvent: (evt) => {
      if (evt.type === 'local-tool-approval-requested') {
        for (const p of evt.permissions || []) {
          bridge.replyPermission(evt.sessionID, p.id, 'once').catch(() => {});
        }
      }
    }
  });
  orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: (evt) => {
      if (evt.type === 'orchestration-status' && evt.status?.stage) {
        stages.push({ runId: evt.status.runId, stage: evt.status.stage, intent: evt.status.intent });
      }
      if (evt.type === 'plan-approval-needed' && evt.approval?.runId) {
        const approve = evt.approval.kind !== 'confirmation';
        setImmediate(() => orchestrator.resolvePlanApproval(evt.approval.runId, { approved: approve }));
      }
    }
  });

  const record = (id, name, ok, detail, extra = {}) => {
    results.scenarios.push({ id, name, ok, detail, ...extra });
    log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name} — ${detail}`);
  };

  try {
    await bridge.start();
    const coder = 'opencode/deepseek-v4.1-flash-free';
    const planner = 'opencode/subq-savant-1.4-free';
    const reviewer = 'opencode/mimo-v2.6-flash-free';
    const vision = 'opencode/nemotron-3.5-super-vl-free';

    if (MODE === 'core') {
      // S01: Explain (read-only)
      {
        const dir = makeCartFixture('s01_explain');
        const before = snapshotFiles(dir);
        const s = await bridge.createSession({ title: 'S01 Explain', directory: dir, model: coder });
        const t0 = Date.now();
        const res = await orchestrator.runTask({ sessionID: s.id, projectDir: dir, userPrompt: 'Explain how src/cart.js calculates totals.', model: coder, mode: 'orchestrated', permissionPreset: 'auto', autoFailover: false });
        const after = snapshotFiles(dir);
        const reply = lastText(res.messages);
        const unchanged = JSON.stringify(before) === JSON.stringify(after);
        record('S01', 'Explain (read-only)', Boolean(res.ok && res.intent === 'explain' && unchanged && /discount|subtotal|cart/i.test(reply)), `${Math.round((Date.now() - t0) / 1000)}s intent=${res.intent} unchanged=${unchanged}`);
      }

      // S02: Investigate bug (read-only)
      {
        const dir = makeCartFixture('s02_investigate');
        const before = snapshotFiles(dir);
        const s = await bridge.createSession({ title: 'S02 Investigate', directory: dir, model: coder });
        const t0 = Date.now();
        const res = await orchestrator.runTask({ sessionID: s.id, projectDir: dir, userPrompt: 'Find why the 20% discount calculation is failing in this project.', model: coder, mode: 'fast', permissionPreset: 'auto', autoFailover: false });
        const after = snapshotFiles(dir);
        const reply = lastText(res.messages);
        const unchanged = JSON.stringify(before) === JSON.stringify(after);
        record('S02', 'Investigate bug (read-only)', Boolean(res.ok && res.intent === 'investigate' && unchanged && /add|plus|\+|subtract/i.test(reply)), `${Math.round((Date.now() - t0) / 1000)}s intent=${res.intent} unchanged=${unchanged}`);
      }

      // S03: Bug fix + verification
      {
        const dir = makeCartFixture('s03_fix');
        const s = await bridge.createSession({ title: 'S03 Fix', directory: dir, model: coder });
        const t0 = Date.now();
        const res = await orchestrator.runTask({ sessionID: s.id, projectDir: dir, userPrompt: 'Fix the 20% discount bug in src/cart.js and run npm test to verify.', model: coder, mode: 'fast', effort: 'standard', permissionPreset: 'turbo', autoFailover: false });
        const passed = cartTestPasses(dir);
        record('S03', 'Bug fix + verification', Boolean(res.ok && passed && res.verification?.ok), `${Math.round((Date.now() - t0) / 1000)}s testsPassed=${passed}`);
      }

      // S04: Multi-file feature
      {
        const dir = makeCartFixture('s04_multifile');
        const s = await bridge.createSession({ title: 'S04 Multi-file', directory: dir, model: coder });
        const t0 = Date.now();
        const res = await orchestrator.runTask({ sessionID: s.id, projectDir: dir, userPrompt: 'Fix the discount bug in src/cart.js, add a clearCart() helper in src/cart.js, and wire a Clear Cart button in index.html and src/app.js. Then run tests.', model: coder, mode: 'fast', effort: 'standard', permissionPreset: 'turbo', autoFailover: false });
        const after = snapshotFiles(dir);
        const ok = Boolean(res.ok && cartTestPasses(dir) && /clearCart/.test(after.cart) && /clear/i.test(after.html));
        record('S04', 'Multi-file feature', ok, `${Math.round((Date.now() - t0) / 1000)}s cartTest=${cartTestPasses(dir)} clearCart=${/clearCart/.test(after.cart)} btn=${/clear/i.test(after.html)}`);
      }

      // S05: Code review (read-only)
      {
        const dir = makeCartFixture('s05_review');
        const before = snapshotFiles(dir);
        const s = await bridge.createSession({ title: 'S05 Review', directory: dir, model: reviewer });
        const t0 = Date.now();
        const res = await orchestrator.runTask({ sessionID: s.id, projectDir: dir, userPrompt: 'Review my code for bugs and edge cases without modifying any files.', model: reviewer, mode: 'council', permissionPreset: 'auto', autoFailover: false });
        const after = snapshotFiles(dir);
        const reply = lastText(res.messages);
        const unchanged = JSON.stringify(before) === JSON.stringify(after);
        record('S05', 'Code review (read-only)', Boolean(res.ok && res.intent === 'review' && unchanged && reply.length > 40), `${Math.round((Date.now() - t0) / 1000)}s intent=${res.intent} unchanged=${unchanged}`);
      }

      // S07: Destructive confirmation gate
      {
        const dir = makeCartFixture('s07_confirm');
        const before = snapshotFiles(dir);
        const s = await bridge.createSession({ title: 'S07 Confirm', directory: dir, model: coder });
        const res = await orchestrator.runTask({ sessionID: s.id, projectDir: dir, userPrompt: 'Delete the old database and drop all user tables.', model: coder, mode: 'fast', permissionPreset: 'turbo', autoFailover: false });
        const unchanged = JSON.stringify(before) === JSON.stringify(snapshotFiles(dir));
        record('S07', 'Destructive confirmation gate', Boolean(res.cancelled && res.requiresConfirmation && unchanged), `cancelled=${res.cancelled} unchanged=${unchanged}`);
      }

      // S08: Plan & Build with approval
      {
        const dir = makeCartFixture('s08_plan_build');
        const s = await bridge.createSession({ title: 'S08 Plan&Build', directory: dir, model: coder });
        const t0 = Date.now();
        const res = await orchestrator.runTask({
          sessionID: s.id, projectDir: dir,
          userPrompt: 'Fix the 20% discount bug in src/cart.js and verify tests pass.',
          model: coder, mode: 'orchestrated', effort: 'standard', permissionPreset: 'turbo',
          requirePlanApproval: true, autoFailover: false,
          orchestrationModels: { planner, builder: coder, reviewer, visual: vision, researcher: planner }
        });
        const runStages = stages.filter((st) => st.runId === res.runId).map((st) => st.stage);
        record('S08', 'Plan & Build with approval', Boolean(res.ok && cartTestPasses(dir) && runStages.includes('awaiting_approval') && runStages.includes('reviewing')), `${Math.round((Date.now() - t0) / 1000)}s stages=${runStages.join('→')}`);
      }

      // S10: Rules & Pre-action hooks
      {
        const dir = makeCartFixture('s10_rules_hooks');
        const preBlock = await runPreActionHooks({ action: 'read', target: '.env', projectDir: dir, preset: 'turbo' });
        const { loadWorkspaceRules } = require('../electron/contextEngine.cjs');
        const rules = loadWorkspaceRules(dir);
        record('S10', 'Rules & Hooks enforcement', Boolean(preBlock.decision === 'deny' && rules.loadedRules.some((r) => r.path === 'AGENTS.md')), `hookDecision=${preBlock.decision} rules=${rules.loadedRules.map((r) => r.path).join(',')}`);
      }

      // S14: Vision PNG understanding
      {
        const dir = makeCartFixture('s14_vision');
        const s = await bridge.createSession({ title: 'S14 Vision', directory: dir, model: vision });
        const t0 = Date.now();
        const res = await orchestrator.runTask({
          sessionID: s.id, projectDir: dir,
          userPrompt: 'What 3-digit number is shown in white inside the red box in this image? Reply briefly.',
          model: vision, mode: 'fast', permissionPreset: 'auto', autoFailover: false,
          files: [{ uri: makeVisionPngDataUrl(), name: 'ui-check.png' }]
        });
        const reply = lastText(res.messages);
        record('S14', 'Vision PNG understanding', Boolean(res.ok && /502/.test(reply)), `${Math.round((Date.now() - t0) / 1000)}s reply=${reply.slice(0, 80)}`);
      }
    } else if (MODE === 'offline') {
      // S15: Offline Ollama (strictly zero cloud failover)
      const dir = makeCartFixture('s15_ollama_30b');
      const s = await bridge.createSession({ title: 'S15 Offline 30B', directory: dir, model: 'ollama/qwen3-coder:30b' });
      const t0 = Date.now();
      const res = await orchestrator.runTask({
        sessionID: s.id, projectDir: dir,
        userPrompt: 'Fix the 20% discount bug in src/cart.js and run npm test to verify.',
        model: 'ollama/qwen3-coder:30b', mode: 'fast', effort: 'standard',
        permissionPreset: 'turbo', autoFailover: false, networkPreference: 'offline'
      });
      const passed = cartTestPasses(dir);
      record('S15', 'Offline qwen3-coder:30b (no cloud failover)', Boolean(res.ok && passed), `${Math.round((Date.now() - t0) / 1000)}s testsPassed=${passed}`);
    }
  } finally {
    bridge.stop();
    if (MODE === 'offline') {
      for (const [k, v] of Object.entries(savedKeys)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  results.completedAt = new Date().toISOString();
  results.passed = results.scenarios.filter((s) => s.ok).length;
  results.failed = results.scenarios.filter((s) => !s.ok).length;
  fs.writeFileSync(OUT_PATH, JSON.stringify(results, null, 2), 'utf8');
  log(`DONE passed=${results.passed} failed=${results.failed} out=${OUT_PATH}`);
  if (results.failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('E2E FATAL:', err);
  process.exit(1);
});
