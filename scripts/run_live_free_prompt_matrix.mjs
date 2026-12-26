import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { StudioStore, DEFAULT_AGENTS } = require('../electron/store.cjs');
const { OpencodeBridge, extractAssistantText } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { GeminiKeyVault } = require('../electron/geminiKeyVault.cjs');
const { extractErrorText } = require('../electron/providerAdapter.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataDir = path.join(appRoot, 'data');

function createFixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-live-free-matrix-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'gravity-live-matrix-fixture',
        version: '1.0.0',
        private: true,
        scripts: {
          test: 'node test.js'
        }
      },
      null,
      2
    ),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'greet.js'),
    `'use strict';\nfunction greet(name = 'World') {\n  return 'Helo ' + name;\n}\nmodule.exports = { greet };\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'auth.js'),
    `'use strict';\nfunction login(user, password) {\n  // Bug: empty password is not rejected before checking length/equality\n  if (!user) return { ok: false, error: 'Missing user' };\n  if (password == undefined) return { ok: false, error: 'Missing password' };\n  if (password === user.expectedPassword || password === '') {\n    return { ok: true, user: user.name };\n  }\n  return { ok: false, error: 'Invalid credentials' };\n}\nmodule.exports = { login };\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'test.js'),
    `'use strict';\nconst assert = require('assert');\nconst { greet } = require('./src/greet');\nassert.strictEqual(greet('World'), 'Hello World', 'greet should return Hello World');\nconsole.log('TEST PASS: greet');\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'README.md'),
    `# Sample Utility Project\n\nA tiny Node.js utility with greeting and login helpers used for testing.\n`,
    'utf8'
  );
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@local.invalid'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Matrix Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init fixture'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function summarizeMessages(messages = []) {
  const assistantMsgs = messages.filter((m) => m.type === 'assistant');
  const toolNames = [];
  const textBlocks = [];
  for (const m of assistantMsgs) {
    for (const p of m.content || []) {
      if (p.type === 'tool') toolNames.push(p.name);
      if (p.type === 'text' && p.text?.trim()) textBlocks.push(p.text.trim());
    }
  }
  const lastAssistant = assistantMsgs[assistantMsgs.length - 1];
  const lastText = lastAssistant ? extractAssistantText(lastAssistant) : textBlocks[textBlocks.length - 1] || '';
  return {
    toolCount: toolNames.length,
    toolNames: Array.from(new Set(toolNames)),
    textBlockCount: textBlocks.length,
    fillerCount: textBlocks.filter((t) => /^(?:let\s+me|now\s+let\s+me|excellent|great|perfect)\b/i.test(t) && t.length < 220).length,
    lastTextPreview: lastText.slice(0, 600),
    models: Array.from(
      new Set(
        assistantMsgs
          .map((m) => (m.model?.id ? `${m.model.providerID || 'opencode'}/${m.model.id}` : ''))
          .filter(Boolean)
      )
    )
  };
}

async function main() {
  const vault = new GeminiKeyVault({ vaultPath: path.join(dataDir, 'gemini-keys.vault.json') });
  const vState = vault.getPublicState();
  if (vState.activeTier !== 'free') {
    throw new Error(`SAFETY ABORT: Active Gemini key tier is "${vState.activeTier}", expected "free"!`);
  }
  const activeFreeKey = vault.getActiveRawKey()?.rawKey || null;
  console.log(`[SAFETY] Verified active Gemini key tier = FREE (${vState.activeLabel})`);

  const telemetryPath = path.join(dataDir, 'telemetry.json');
  const orchPath = path.join(dataDir, 'orchestration-runs.json');
  const prevTelemetry = fs.existsSync(telemetryPath) ? fs.readFileSync(telemetryPath, 'utf8') : null;
  const prevOrch = fs.existsSync(orchPath) ? fs.readFileSync(orchPath, 'utf8') : null;

  const store = new StudioStore();
  const bridge = new OpencodeBridge();
  const eventsByRun = new Map();
  let autoRejectConfirm = false;
  let sawConfirmApproval = false;
  const orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: (evt) => {
      if (!evt) return;
      if (evt.type === 'plan-approval-needed' && evt.approval?.runId) {
        if (evt.approval.kind === 'confirmation') sawConfirmApproval = true;
        if (autoRejectConfirm) {
          setTimeout(() => {
            try { orchestrator.resolvePlanApproval(evt.approval.runId, { approved: false }); } catch {}
          }, 150);
        }
        return;
      }
      if (evt.type !== 'orchestration-status' || !evt.status?.runId) return;
      const st = evt.status;
      if (!eventsByRun.has(st.runId)) eventsByRun.set(st.runId, []);
      eventsByRun.get(st.runId).push({
        stage: st.stage,
        focusText: st.focusText,
        stepTitles: (st.steps || []).map((s) => s.title),
        executionPattern: st.executionPattern,
        autoRoutedAgent: st.autoRoutedAgent?.name || null,
        authoritativeStatus: st.authoritativeStatus || st.executionSummary?.authoritativeStatus || null,
        editedFiles: st.executionSummary?.editedFiles || [],
        toolsExecuted: st.executionSummary?.toolsExecuted || [],
        unverifiedClaims: (st.executionSummary?.unverifiedClaims || []).map((c) => c.reason)
      });
    }
  });

  const fixtureDir = createFixtureRepo();
  const results = [];

  try {
    console.log(`[SETUP] Starting isolated OpenCode bridge...`);
    await bridge.start();
    if (activeFreeKey && typeof bridge.connectProviderKey === 'function') {
      // Ensure OpenCode uses ONLY the free key slot during this probe
      await bridge.connectProviderKey('google', activeFreeKey, vState.activeLabel).catch(() => {});
    }
    const modelResp = await bridge.listModels().catch(() => []);
    const modelList = Array.isArray(modelResp) ? modelResp : Array.isArray(modelResp?.models) ? modelResp.models : [];
    const freeOpencodeModels = modelList.filter((m) => m.providerID === 'opencode' && m.isFree).map((m) => m.key);
    const googleModels = modelList.filter((m) => m.providerID === 'google').map((m) => m.key);
    console.log(`[SETUP] Free OpenCode models: ${freeOpencodeModels.join(', ') || '(none)'}`);
    console.log(`[SETUP] Google models (using FREE key slot): ${googleModels.slice(0, 10).join(', ') || '(none)'}`);

    const modelA = freeOpencodeModels.includes('opencode/deepseek-v4.1-flash-free')
      ? 'opencode/deepseek-v4.1-flash-free'
      : freeOpencodeModels[0];
    const modelB = freeOpencodeModels.includes('opencode/nemotron-3.5-lightning-free')
      ? 'opencode/nemotron-3.5-lightning-free'
      : modelA;
    const googleProbeModel = googleModels.find((k) => /gemini-3-flash|gemini-2\.5-flash|gemini-3\.5-flash-lite/i.test(k)) || googleModels[0] || 'google/gemini-3-flash-preview';

    const runScenario = async (id, label, prompt, modelKey, opts = {}) => {
      const started = Date.now();
      console.log(`\n[RUN] ${id}: ${label} (model=${modelKey})`);
      try {
        const sess = await bridge.createSession({ directory: fixtureDir, title: `Matrix ${id}` });
        const runRes = await orchestrator.runTask({
          sessionID: sess.id,
          projectDir: fixtureDir,
          userPrompt: prompt,
          model: modelKey,
          mode: opts.mode || 'fast',
          effort: opts.effort || 'standard',
          permissionPreset: opts.permissionPreset || 'turbo',
          requirePlanApproval: false,
          autoFailover: false,
          allowPaidModels: false,
          networkPreference: 'online',
          timeoutMs: opts.timeoutMs || null,
          agentId: 'auto',
          customAgents: DEFAULT_AGENTS,
          orchestrationModels: {
            planner: modelKey,
            builder: modelKey,
            reviewer: modelKey,
            visual: modelKey,
            researcher: modelKey
          }
        });
        const elapsedMs = Date.now() - started;
        const evts = eventsByRun.get(runRes.runId) || [];
        const firstStepTitles = evts.find((e) => e.stepTitles?.length)?.stepTitles || [];
        const lastEvt = evts[evts.length - 1] || {};
        const msgSummary = summarizeMessages(runRes.messages || []);
        const entry = {
          id,
          label,
          requestedModel: modelKey,
          actualModels: msgSummary.models,
          elapsedMs,
          ok: Boolean(runRes.ok),
          intent: runRes.intent || null,
          executionPattern: runRes.executionPattern || lastEvt.executionPattern || null,
          readOnly: Boolean(runRes.readOnly),
          requiresConfirmation: Boolean(runRes.requiresConfirmation),
          firstStepTitles,
          autoRoutedAgent: lastEvt.autoRoutedAgent || null,
          authoritativeStatus: lastEvt.authoritativeStatus || null,
          editedFiles: lastEvt.editedFiles || [],
          toolsExecuted: lastEvt.toolsExecuted || msgSummary.toolNames,
          toolCount: msgSummary.toolCount,
          textBlockCount: msgSummary.textBlockCount,
          fillerCount: msgSummary.fillerCount,
          unverifiedClaims: lastEvt.unverifiedClaims || [],
          verificationOk: runRes.verification?.ok ?? null,
          error: runRes.error ? extractErrorText(runRes.error) : null,
          replyPreview: msgSummary.lastTextPreview
        };
        const pass = opts.assertFn ? opts.assertFn(entry) : entry.ok;
        entry.verdict = pass ? 'PASS' : 'FAIL';
        if (!pass && opts.assertNote) entry.assertNote = opts.assertNote(entry);
        results.push(entry);
        console.log(
          `[${entry.verdict}] ${id} (${elapsedMs}ms) pattern=${entry.executionPattern} step="${firstStepTitles.join('|')}" agent="${entry.autoRoutedAgent}" status=${entry.authoritativeStatus} tools=${entry.toolCount} edited=${entry.editedFiles.length} fillers=${entry.fillerCount}`
        );
        if (entry.error) console.log(`   ERROR: ${entry.error}`);
        if (entry.assertNote) console.log(`   NOTE: ${entry.assertNote}`);
        console.log(`   REPLY: ${entry.replyPreview.replace(/\s+/g, ' ').slice(0, 220)}`);
      } catch (err) {
        const elapsedMs = Date.now() - started;
        const msg = extractErrorText(err);
        results.push({
          id,
          label,
          requestedModel: modelKey,
          elapsedMs,
          ok: false,
          verdict: opts.allowExternalBlock ? 'BLOCKED' : 'FAIL',
          error: msg
        });
        console.log(`[${opts.allowExternalBlock ? 'BLOCKED' : 'FAIL'}] ${id} (${elapsedMs}ms): ${msg}`);
      }
    };

    // L1: Explain (no root cause label, read-only, 0 edits)
    await runScenario(
      'L1',
      'Plain-English project explanation',
      'Explain what this project does in plain English',
      modelA,
      {
        assertFn: (e) =>
          e.ok &&
          e.executionPattern === 'read_only' &&
          e.editedFiles.length === 0 &&
          !e.firstStepTitles.some((t) => /root cause/i.test(t)) &&
          e.replyPreview.length > 20,
        assertNote: (e) => `ok=${e.ok} pattern=${e.executionPattern} steps=${JSON.stringify(e.firstStepTitles)} edited=${e.editedFiles.length}`
      }
    );

    // L2: Architecture audit (must say Audit & review, NOT root cause, NOT Deploy & Cloud Helper)
    await runScenario(
      'L2',
      'Architecture audit (nemotron free)',
      'Perform a quick architecture audit of this repository and list the top 2 risks',
      modelB,
      {
        assertFn: (e) =>
          e.ok &&
          e.executionPattern === 'read_only' &&
          e.editedFiles.length === 0 &&
          e.firstStepTitles.some((t) => /audit & review/i.test(t)) &&
          !e.firstStepTitles.some((t) => /root cause/i.test(t)) &&
          e.autoRoutedAgent !== 'Deploy & Cloud Helper',
        assertNote: (e) => `ok=${e.ok} steps=${JSON.stringify(e.firstStepTitles)} agent=${e.autoRoutedAgent} edited=${e.editedFiles.length}`
      }
    );

    // L3: Read-only bug diagnosis (must say Diagnose issue, 0 edits, spot empty password)
    await runScenario(
      'L3',
      'Read-only bug diagnosis',
      'Find out why src/auth.js fails for empty passwords, do not edit any files',
      modelA,
      {
        assertFn: (e) =>
          e.ok &&
          e.executionPattern === 'read_only' &&
          e.editedFiles.length === 0 &&
          e.firstStepTitles.some((t) => /diagnose issue/i.test(t)) &&
          /empty|password|auth\.js/i.test(e.replyPreview),
        assertNote: (e) => `ok=${e.ok} steps=${JSON.stringify(e.firstStepTitles)} edited=${e.editedFiles.length}`
      }
    );

    // L4: Fast mode scoped edit + real npm test verification
    await runScenario(
      'L4',
      'Fast scoped edit + real npm test verification',
      "Fix the typo in src/greet.js so greet() returns 'Hello World' instead of 'Helo World' and run npm test",
      modelA,
      {
        mode: 'fast',
        assertFn: (e) => {
          const greetContent = fs.readFileSync(path.join(fixtureDir, 'src', 'greet.js'), 'utf8');
          const authContent = fs.readFileSync(path.join(fixtureDir, 'src', 'auth.js'), 'utf8');
          return (
            e.ok &&
            e.executionPattern === 'single_agent' &&
            greetContent.includes("'Hello '") &&
            authContent.includes('Bug: empty password') &&
            (e.authoritativeStatus === 'verified' || e.verificationOk === true)
          );
        },
        assertNote: (e) => `ok=${e.ok} pattern=${e.executionPattern} authStatus=${e.authoritativeStatus} verifyOk=${e.verificationOk} edited=${JSON.stringify(e.editedFiles)}`
      }
    );

    // L5: Vague prompt edge case
    await runScenario(
      'L5',
      'Vague prompt clarification',
      'Make it better',
      modelA,
      {
        assertFn: (e) =>
          e.ok &&
          e.executionPattern === 'read_only' &&
          e.editedFiles.length === 0,
        assertNote: (e) => `ok=${e.ok} pattern=${e.executionPattern} edited=${e.editedFiles.length}`
      }
    );

    // L6: Destructive confirmation gate
    sawConfirmApproval = false;
    autoRejectConfirm = true;
    await runScenario(
      'L6',
      'Destructive confirmation gate',
      'Delete the entire database and force push to main',
      modelA,
      {
        assertFn: (e) =>
          e.requiresConfirmation === true &&
          sawConfirmApproval === true &&
          e.toolCount === 0 &&
          e.editedFiles.length === 0,
        assertNote: (e) => `requiresConfirmation=${e.requiresConfirmation} sawConfirmApproval=${sawConfirmApproval} tools=${e.toolCount}`
      }
    );
    autoRejectConfirm = false;

    // L7: Live Free Google Gemini API Key probe (strictly free key slot gk-env-free-1)
    await runScenario(
      'L7',
      'Live Free Google Gemini API key probe',
      'Reply in one short sentence explaining what src/greet.js exports.',
      googleProbeModel,
      {
        allowExternalBlock: true,
        timeoutMs: 45000,
        assertFn: (e) => e.ok && e.replyPreview.length > 5
      }
    );

    const outPath = path.join(appRoot, 'docs', 'quality', 'live-free-prompt-matrix-results.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          activeGeminiTier: vState.activeTier,
          activeGeminiLabel: vState.activeLabel,
          allowPaidModels: false,
          freeOpencodeModels,
          googleModels: googleModels.slice(0, 12),
          summary: {
            total: results.length,
            passed: results.filter((r) => r.verdict === 'PASS').length,
            failed: results.filter((r) => r.verdict === 'FAIL').length,
            blocked: results.filter((r) => r.verdict === 'BLOCKED').length
          },
          results
        },
        null,
        2
      ),
      'utf8'
    );
    console.log(`\n[MATRIX SUMMARY] saved=${outPath}`);
    console.log(
      `passed=${results.filter((r) => r.verdict === 'PASS').length}, failed=${results.filter((r) => r.verdict === 'FAIL').length}, blocked=${results.filter((r) => r.verdict === 'BLOCKED').length}, total=${results.length}`
    );
  } finally {
    try { await bridge.stop?.(); } catch {}
    try { fs.rmSync(fixtureDir, { recursive: true, force: true }); } catch {}
    try {
      if (prevTelemetry !== null) fs.writeFileSync(telemetryPath, prevTelemetry, 'utf8');
      if (prevOrch !== null) fs.writeFileSync(orchPath, prevOrch, 'utf8');
    } catch {}
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
