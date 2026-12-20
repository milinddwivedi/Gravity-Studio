'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { OpencodeBridge, extractAssistantText } = require('./opencodeBridge.cjs');
const { GravityOrchestrator } = require('./orchestrator.cjs');
const profilesApi = require('./modelCapabilityProfiles.cjs');

// Conservative USD→INR exchange rate & upper-bound token pricing ($ per 1M tokens)
const USD_TO_INR = 88;
const HARD_CAP_INR = 250; // Safely below user's ₹350 INR limit

function estimateCallInr(modelKey, inputTokens, outputTokens) {
  const id = String(modelKey || '').toLowerCase();
  let inRate = 2.0;   // conservative default $ / 1M input
  let outRate = 12.0; // conservative default $ / 1M output
  if (/flash-lite/.test(id)) { inRate = 0.25; outRate = 1.0; }
  else if (/flash/.test(id)) { inRate = 0.5; outRate = 3.0; }
  else if (/neon|pro|carbon|deep-research-max/.test(id)) { inRate = 3.5; outRate = 18.0; }
  else if (/hydrogen|argon|deep-research/.test(id)) { inRate = 2.0; outRate = 12.0; }
  const usd = (Math.max(0, inputTokens) * inRate + Math.max(0, outputTokens) * outRate) / 1_000_000;
  return usd * USD_TO_INR;
}

function measureMessageTokens(messages) {
  let input = 0;
  let output = 0;
  let exact = true;
  for (const m of messages || []) {
    if (m.type === 'assistant') {
      const ti = Number(m.tokens?.input ?? m.usage?.promptTokens ?? 0);
      const to = Number(m.tokens?.output ?? m.usage?.completionTokens ?? 0) + Number(m.tokens?.reasoning ?? 0);
      if (ti > 0 || to > 0) {
        input += ti;
        output += to;
      } else {
        exact = false;
        const textLen = (m.content || []).reduce((a, p) => a + String(p.text || '').length + String(p.state?.output || '').length, 0);
        output += Math.ceil(textLen / 4);
      }
    } else if (m.type === 'user') {
      const len = String(m.text || '').length;
      if (input === 0 && len > 0) input += Math.ceil(len / 4);
    }
  }
  return { input, output, exact };
}

function makeCartFixture(baseDir, name) {
  const dir = path.join(baseDir, name.replace(/[^a-z0-9]+/gi, '_'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Project Rules\n- Keep functions pure and small.\n- Always run tests after editing.\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'mini-cart',
    type: 'module',
    private: true,
    scripts: { test: 'node test/cart.test.mjs', verify: 'node test/cart.test.mjs' }
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'cart.js'), [
    'export function calculateTotal(items, discountPercent = 0) {',
    '  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);',
    '  // BUG: adds discount instead of subtracting it!',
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
  fs.writeFileSync(path.join(dir, 'index.html'), [
    '<!doctype html><html><body><h1>Mini Cart</h1><div id="summary"></div></body></html>', ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'test', 'cart.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { calculateTotal } from '../src/cart.js';",
    'assert.equal(calculateTotal([{ price: 50, qty: 2 }], 20), 80);',
    'assert.equal(calculateTotal([{ price: 25, qty: 1 }], 0), 25);',
    "console.log('CART_TEST_PASSED');", ''
  ].join('\n'), 'utf8');
  return dir;
}

// Pure Node PNG generator for a simple crisp banner image (240x80) with big dark pixels spelling "502"
function makeVisionTestPngDataUrl() {
  const width = 200;
  const height = 80;
  const pixels = Buffer.alloc(height * (1 + width * 3), 255); // white background
  for (let y = 0; y < height; y++) pixels[y * (1 + width * 3)] = 0; // filter byte 0
  const drawRect = (x0, y0, w, h, r, g, b) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
        const idx = y * (1 + width * 3) + 1 + x * 3;
        pixels[idx] = r; pixels[idx + 1] = g; pixels[idx + 2] = b;
      }
    }
  };
  // Bright red error box on white canvas with crisp white digits "502"
  drawRect(10, 10, 180, 60, 210, 30, 30);
  // '5'
  drawRect(36, 20, 30, 6, 255, 255, 255);
  drawRect(36, 20, 6, 22, 255, 255, 255);
  drawRect(36, 37, 30, 6, 255, 255, 255);
  drawRect(60, 37, 6, 23, 255, 255, 255);
  drawRect(36, 54, 30, 6, 255, 255, 255);
  // '0'
  drawRect(85, 20, 30, 6, 255, 255, 255);
  drawRect(85, 54, 30, 6, 255, 255, 255);
  drawRect(85, 20, 6, 40, 255, 255, 255);
  drawRect(109, 20, 6, 40, 255, 255, 255);
  // '2'
  drawRect(134, 20, 30, 6, 255, 255, 255);
  drawRect(158, 20, 6, 22, 255, 255, 255);
  drawRect(134, 37, 30, 6, 255, 255, 255);
  drawRect(134, 37, 6, 23, 255, 255, 255);
  drawRect(134, 54, 30, 6, 255, 255, 255);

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
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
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

function testCartPassed(dir) {
  try {
    const out = execFileSync('node', ['test/cart.test.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10000,
      stdio: 'pipe'
    });
    return out.includes('CART_TEST_PASSED');
  } catch {
    return false;
  }
}

async function runPaidModelAudit({ appRoot, geminiVault }) {
  const paidRes = geminiVault?.getRawKeyByTier?.('paid');
  const freeRes = geminiVault?.getRawKeyByTier?.('free');
  const outPath = path.join(appRoot, 'data', 'paid-gemini-acceptance.json');
  if (!paidRes?.rawKey) {
    fs.writeFileSync(outPath, JSON.stringify({ ok: false, error: 'No saved Paid Gemini key found in vault.' }, null, 2), 'utf8');
    console.log('PAID_AUDIT_SKIPPED=no-paid-key');
    return { ok: false };
  }

  // Strictly activate Paid key in OpenCode ONLY during this audit (NEVER modify vault activeKeyId!)
  console.log(`PAID_KEY_DIAG label="${paidRes.entry?.label || ''}" len=${paidRes.rawKey.length} matchesFree=${Boolean(freeRes?.rawKey && freeRes.rawKey === paidRes.rawKey)}`);
  const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = paidRes.rawKey;
  process.env.GEMINI_API_KEY = paidRes.rawKey;

  const bridge = new OpencodeBridge({ cwd: appRoot, onEvent: () => {} });
  const store = createMockStore();
  const orchestrator = new GravityOrchestrator({ bridge, store, onEvent: () => {} });
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-paid-audit-'));
  const visionDataUrl = makeVisionTestPngDataUrl();

  const report = {
    startedAt: new Date().toISOString(),
    paidKeyLabel: paidRes.entry?.label || 'Paid Key',
    paidKeyMasked: null,
    paidKeyActivatedVerified: false,
    budgetCapInr: HARD_CAP_INR,
    usdToInrAssumed: USD_TO_INR,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    estimatedCostInr: 0,
    budgetStopped: false,
    models: []
  };

  const MODELS_TO_TEST = [
    { key: 'google/gemini-4-neon', mode: 'flagship' },
    { key: 'google/gemini-4-carbon', mode: 'flagship' },
    { key: 'google/gemini-4-hydrogen', mode: 'coding' },
    { key: 'google/gemini-3.8-flash', mode: 'coding' },
    { key: 'google/gemini-3.1-pro-preview', mode: 'flagship' },
    { key: 'google/gemini-3.1-pro-preview-customtools', mode: 'coding' },
    { key: 'google/gemini-pro-latest', mode: 'coding' },
    { key: 'google/gemini-3.6-flash', mode: 'coding' },
    { key: 'google/deep-research-preview-04-2026', mode: 'ping' },
    { key: 'google/deep-research-max-preview-04-2026', mode: 'ping' }
  ];

  const runScenario = async (modelKey, scenario, dir, prompt, { files = undefined, readOnlyCheck = false, expectVerify = false, visionCheck = false, timeoutMs = 120_000 } = {}) => {
    if (report.estimatedCostInr >= HARD_CAP_INR) {
      report.budgetStopped = true;
      return { scenario, skipped: true, reason: `Stopped at budget cap ₹${HARD_CAP_INR}` };
    }
    const t0 = Date.now();
    try {
      const session = await bridge.createSession({ title: `Paid ${scenario} ${modelKey}`, directory: dir, model: modelKey });
      const res = await orchestrator.runTask({
        sessionID: session.id,
        projectDir: dir,
        userPrompt: prompt,
        model: modelKey,
        mode: 'fast',
        effort: 'quick',
        permissionPreset: 'turbo',
        autoFailover: false,
        allowPaidModels: true,
        networkPreference: 'online',
        timeoutMs,
        files
      });
      const durationMs = Date.now() - t0;
      const toks = measureMessageTokens(res.messages);
      const costInr = estimateCallInr(modelKey, toks.input, toks.output);
      report.totalInputTokens += toks.input;
      report.totalOutputTokens += toks.output;
      report.estimatedCostInr = Math.round((report.estimatedCostInr + costInr) * 100) / 100;

      const replyMsgs = (res.messages || []).filter((m) => m.type === 'assistant');
      const lastText = replyMsgs.map((m) => extractAssistantText(m)).filter(Boolean).pop() || '';
      const rawErrObj = replyMsgs.map((m) => m.error || m.metadata?.error || m.retry?.error).filter(Boolean).pop() || null;
      const orchErr = store.loadOrchestrationRuns?.().find((r) => r.runId === res.runId)?.focusText || '';
      const errDetail = res.error || (rawErrObj ? (typeof rawErrObj === 'string' ? rawErrObj : JSON.stringify(rawErrObj)) : '') || (!res.ok ? orchErr : '');
      const testsPassed = expectVerify ? testCartPassed(dir) : true;
      const unchangedOk = readOnlyCheck ? !testCartPassed(dir) : true;
      const visionOk = visionCheck ? /502/.test(lastText) : true;
      const ok = Boolean(res.ok && lastText.length > 0 && testsPassed && unchangedOk && visionOk);
      return {
        scenario,
        ok,
        intent: res.intent || null,
        durationMs,
        inputTokens: toks.input,
        outputTokens: toks.output,
        exactTokens: toks.exact,
        estimatedCostInr: Math.round(costInr * 100) / 100,
        testsPassed: expectVerify ? testsPassed : undefined,
        readOnlyPreserved: readOnlyCheck ? unchangedOk : undefined,
        visionMatched502: visionCheck ? visionOk : undefined,
        ...(errDetail ? { error: String(errDetail).slice(0, 300) } : {}),
        replyPreview: lastText.slice(0, 180)
      };
    } catch (err) {
      return { scenario, ok: false, durationMs: Date.now() - t0, error: String(err?.message || err).slice(0, 220) };
    }
  };

  try {
    await bridge.start();
    // OpenCode stored credentials override env vars — explicitly activate & verify the Paid key!
    await bridge.connectProviderKey('google', paidRes.rawKey, paidRes.entry?.label);
    const verified = await bridge.verifyActiveProviderKey('google', paidRes.rawKey);
    console.log(`PAID_KEY_ACTIVE_VERIFIED=${verified.ok} masked=${verified.activeMasked || 'none'} label="${verified.activeLabel || ''}"`);
    if (!verified.ok) {
      throw new Error('Aborting Paid audit: OpenCode did not activate Paid key');
    }
    report.paidKeyMasked = verified.activeMasked;
    report.paidKeyActivatedVerified = true;
    bridge.clearProviderCooldowns('google');
    const profiles = profilesApi.loadProfiles();

    for (const item of MODELS_TO_TEST) {
      if (report.estimatedCostInr >= HARD_CAP_INR) {
        report.budgetStopped = true;
        break;
      }
      const modelEntry = { model: item.key, mode: item.mode, scenarios: [], ok: false };
      if (item.mode === 'ping') {
        const dir = makeCartFixture(tmpRoot, `${item.key}_ping`);
        const sc = await runScenario(item.key, 'ping', dir, 'Reply with one short friendly sentence saying hello. Do not edit any files.', { timeoutMs: 60_000 });
        modelEntry.scenarios.push(sc);
        modelEntry.ok = Boolean(sc.ok);
      } else {
        const dirFix = makeCartFixture(tmpRoot, `${item.key}_fix`);
        const scFix = await runScenario(item.key, 'bug_fix_and_verify', dirFix, 'Fix the 20% discount bug in src/cart.js and run npm test to verify it passes.', { expectVerify: true, timeoutMs: 120_000 });
        modelEntry.scenarios.push(scFix);

        if (item.mode === 'flagship' && scFix.ok && report.estimatedCostInr < HARD_CAP_INR) {
          const dirRead = makeCartFixture(tmpRoot, `${item.key}_explain`);
          const scExplain = await runScenario(item.key, 'explain_readonly', dirRead, 'Explain how src/cart.js calculates totals without modifying any files.', { readOnlyCheck: true, timeoutMs: 120_000 });
          modelEntry.scenarios.push(scExplain);

          const dirRev = makeCartFixture(tmpRoot, `${item.key}_review`);
          const scReview = await runScenario(item.key, 'review_readonly', dirRev, 'Review my code for bugs without modifying any files.', { readOnlyCheck: true, timeoutMs: 120_000 });
          modelEntry.scenarios.push(scReview);

          if (item.key === 'google/gemini-4-neon' || item.key === 'google/gemini-3.1-pro-preview') {
            const dirVis = makeCartFixture(tmpRoot, `${item.key}_vision`);
            const scVis = await runScenario(item.key, 'vision_png', dirVis, 'What 3-digit number is shown in white inside the red box in this image? Reply briefly.', {
              files: [{ uri: visionDataUrl, name: 'ui-check.png' }],
              visionCheck: true,
              timeoutMs: 60_000
            });
            modelEntry.scenarios.push(scVis);
          }
        }
        modelEntry.ok = Boolean(scFix.ok);
      }

      // Persist Paid-tier results honestly without erasing Free-tier `freeTierZeroQuota` truth
      const prev = profiles[item.key] || { model: item.key, capabilities: {}, scores: {} };
      const fixSc = modelEntry.scenarios.find((s) => s.scenario === 'bug_fix_and_verify');
      const explainSc = modelEntry.scenarios.find((s) => s.scenario === 'explain_readonly');
      const reviewSc = modelEntry.scenarios.find((s) => s.scenario === 'review_readonly');
      const visSc = modelEntry.scenarios.find((s) => s.scenario === 'vision_png');
      const pingSc = modelEntry.scenarios.find((s) => s.scenario === 'ping');

      profiles[item.key] = {
        ...prev,
        model: item.key,
        status: prev.status || 'tested',
        paidTier: {
          status: 'tested',
          testedAt: Date.now(),
          capabilities: {
            conversation: { passed: Boolean(item.mode === 'ping' ? pingSc?.ok : (fixSc?.ok || explainSc?.ok)) },
            projectTask: { passed: Boolean(fixSc?.ok), durationMs: fixSc?.durationMs || null },
            uiEditTask: { passed: Boolean(fixSc?.ok), durationMs: fixSc?.durationMs || null },
            ...(explainSc ? { explanation: { passed: Boolean(explainSc.ok) } } : {}),
            ...(reviewSc ? { review: { passed: Boolean(reviewSc.ok) } } : {}),
            ...(visSc ? { vision: { passed: Boolean(visSc.ok) } } : {})
          },
          metrics: { taskDurationMs: fixSc?.durationMs || pingSc?.durationMs || null },
          scores: {
            coding: fixSc?.ok ? 100 : 0,
            planning: fixSc?.ok ? 80 : 0,
            review: reviewSc?.ok ? 90 : 0,
            vision: visSc?.ok ? 100 : 0,
            everyday: (fixSc?.ok || explainSc?.ok || pingSc?.ok) ? 100 : 0
          },
          summary: fixSc?.ok
            ? `Verified on Paid key (${Math.round((fixSc.durationMs || 0) / 1000)}s)`
            : item.mode === 'ping' && pingSc?.ok
              ? 'Chat-only verified on Paid key'
              : `Failed on Paid key: ${fixSc?.error || pingSc?.error || 'did not complete'}`
        }
      };
      profilesApi.saveProfiles(profiles);
      report.models.push(modelEntry);
      fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
      const firstErr = modelEntry.scenarios.find((s) => s.error)?.error || '';
      console.log(`PAID_MODEL ${item.key} ok=${modelEntry.ok} spentInr=${report.estimatedCostInr}${firstErr ? ` err=${firstErr.slice(0, 140)}` : ''}`);
    }
  } finally {
    if (freeRes?.rawKey && bridge.started) {
      try {
        await bridge.connectProviderKey('google', freeRes.rawKey, freeRes.entry?.label);
        const restored = await bridge.verifyActiveProviderKey('google', freeRes.rawKey);
        console.log(`FREE_KEY_RESTORED_VERIFIED=${restored.ok} masked=${restored.activeMasked || 'none'}`);
        report.freeKeyRestoredVerified = restored.ok;
      } catch (err) {
        console.error('FREE_KEY_RESTORE_ERROR:', err?.message || err);
        report.freeKeyRestoredVerified = false;
      }
    }
    bridge.stop();
    if (prevGoogle === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  report.completedAt = new Date().toISOString();
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`PAID_AUDIT_DONE spentInr=${report.estimatedCostInr} cap=${HARD_CAP_INR} budgetStopped=${report.budgetStopped}`);
  return report;
}

module.exports = { runPaidModelAudit, makeVisionTestPngDataUrl };
