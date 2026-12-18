import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { StudioStore, DEFAULT_AGENTS } = require('../electron/store.cjs');
const {
  GravityOrchestrator,
  isDestructivePermission,
  selectAutoAgent,
  classifyUserIntent,
  looksLikeManualDelegation
} = require('../electron/orchestrator.cjs');
const {
  OpencodeBridge,
  isRawToolCallJsonText,
  isBrokenAgentReplyText,
  isAbortedError,
  getCooldownForError,
  getModelWaitPolicy,
  scoreGoogleCodingModel,
  rankGoogleCodingModels
} = require('../electron/opencodeBridge.cjs');
const ollamaManager = require('../electron/ollamaManager.cjs');
const { GeminiKeyVault, maskApiKey } = require('../electron/geminiKeyVault.cjs');
const verifier = require('../electron/verifier.cjs');
const integrations = require('../electron/integrations.cjs');
const terminal = require('../electron/terminal.cjs');
const worktrees = require('../electron/worktrees.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const isQuick = process.argv.includes('--quick');

function runElectronAudit() {
  return new Promise((resolve) => {
    const winExe = path.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
    const electronBin =
      process.platform === 'win32' && fs.existsSync(winExe)
        ? winExe
        : path.join(appRoot, 'node_modules', '.bin', 'electron');
    const child = spawn(electronBin, ['.', '--audit-screenshots'], {
      cwd: appRoot,
      shell: false
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d.toString();
    });
    child.stderr.on('data', (d) => {
      out += d.toString();
    });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      resolve({ ok: false, code: -1, output: out + '\n[Audit timed out after 90s]' });
    }, 90000);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, output: out });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: -1, output: err.message });
    });
  });
}

async function runCase(id, name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    const durationMs = Date.now() - started;
    console.log(`[PASS] ${id} ${name} (${durationMs}ms) - ${detail}`);
    return { id, name, ok: true, status: 'pass', durationMs, detail };
  } catch (err) {
    const durationMs = Date.now() - started;
    const detail = err?.message || String(err);
    console.error(`[FAIL] ${id} ${name} (${durationMs}ms) - ${detail}`);
    return { id, name, ok: false, status: 'fail', durationMs, detail };
  }
}

async function main() {
  const store = new StudioStore();
  const dataDir = path.join(appRoot, 'data');
  const telemetryPath = path.join(dataDir, 'telemetry.json');
  const prevTelemetry = fs.existsSync(telemetryPath) ? fs.readFileSync(telemetryPath, 'utf8') : null;
  const prevSideAgents = store.loadSideAgents();

  const tests = [];

  tests.push(
    await runCase('T-01', 'Git Repo, Diff & Repo Map Ground Truth', async () => {
      const isGit = await verifier.isGitRepo(appRoot);
      if (!isGit) throw new Error('Expected Gravity Studio to be a Git repository');
      const diff = await verifier.getFullGitDiff(appRoot);
      const repo = verifier.getRepoMap(appRoot, 80);
      if (!Array.isArray(repo.files) || repo.files.length < 10) {
        throw new Error(`Expected >= 10 mapped files, got ${repo.files?.length}`);
      }
      return `isGit=${isGit}, mappedFiles=${repo.files.length}, changedFiles=${diff.changedFiles?.length || 0}`;
    })
  );

  tests.push(
    await runCase('T-02', 'Real Verification Gate (Typecheck + Build)', async () => {
      const res = await verifier.runVerificationGate(appRoot, 'standard');
      if (!res.ok) {
        const failed = res.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.output.slice(0, 120)}`);
        throw new Error(failed.join(' | ') || 'Verification gate failed');
      }
      if (!Array.isArray(res.checks) || res.checks.length < 2) {
        throw new Error(`Expected >= 2 checks, got ${res.checks?.length}`);
      }
      return `${res.checks.map((c) => `${c.name}(${c.durationMs}ms)`).join(', ')}`;
    })
  );

  tests.push(
    await runCase('T-03', 'Multi-Source Skills Discovery & Matching', async () => {
      const all = store.listSkills(appRoot);
      const hasGuard = all.some((s) => s.slug === 'ag-parity-guard');
      if (!hasGuard) throw new Error('Missing project skill ag-parity-guard');
      const scopes = new Set(all.map((s) => s.scope));
      const matched = store.matchAutoSkills('audit website experience UI and responsiveness', appRoot, 3);
      if (!matched.some((m) => m.slug === 'website-experience-audit')) {
        throw new Error('Expected website-experience-audit to match UI audit prompt');
      }
      return `skills=${all.length}, scopes=[${[...scopes].join(',')}], matched=[${matched.map((m) => m.slug).join(',')}]`;
    })
  );

  tests.push(
    await runCase('T-04', 'Persistent Side Agents Round-Trip', async () => {
      const testId = `sa-regression-${Date.now()}`;
      try {
        const nextList = [
          ...prevSideAgents,
          {
            id: testId,
            agentName: 'Regression Test Agent',
            role: 'Tester',
            model: 'opencode/deepseek-v4.1-flash-free',
            status: 'done',
            summary: 'Persistence verification entry',
            fullOutput: 'Persistence check OK',
            projectDir: appRoot,
            createdAt: Date.now(),
            completedAt: Date.now()
          }
        ];
        store.saveSideAgents(nextList);
        const freshStore = new StudioStore();
        const reloaded = freshStore.loadSideAgents();
        if (!reloaded.some((a) => a.id === testId)) {
          throw new Error('Fresh StudioStore failed to reload persisted side agent');
        }
        return `persisted and reloaded ${testId} cleanly`;
      } finally {
        store.saveSideAgents(prevSideAgents);
      }
    })
  );

  tests.push(
    await runCase('T-07', 'Auto Agent Router & Plugins/Integrations Discovery', async () => {
      const uiPick = selectAutoAgent('fix CSS layout and curved borders in the composer', DEFAULT_AGENTS);
      if (uiPick.agent.id !== 'material3-designer') {
        throw new Error(`Expected material3-designer for UI task, got ${uiPick.agent.id}`);
      }
      const webPick = selectAutoAgent('open localhost in browser and check console errors', DEFAULT_AGENTS);
      if (webPick.agent.id !== 'browser-ui-agent') {
        throw new Error(`Expected browser-ui-agent for browser task, got ${webPick.agent.id}`);
      }
      const revPick = selectAutoAgent('review this diff and audit for security bugs', DEFAULT_AGENTS);
      if (revPick.agent.id !== 'independent-critic') {
        throw new Error(`Expected independent-critic for review task, got ${revPick.agent.id}`);
      }

      const plugRes = await integrations.listPlugins();
      const ids = (plugRes.plugins || []).map((p) => p.id);
      for (const reqId of ['github', 'vercel', 'supabase', 'context7', 'playwright']) {
        if (!ids.includes(reqId)) {
          throw new Error(`Missing integration plugin ${reqId}`);
        }
      }
      const rawJson = JSON.stringify(plugRes);
      if (/\b(gho_|ghp_|sbp_|sk-or-)\w+/i.test(rawJson)) {
        throw new Error('Secret token pattern leaked in plugins payload!');
      }
      return `autoRouter=ok, plugins=[${ids.join(',')}], gh=${plugRes.githubCli?.summary || 'checked'}`;
    })
  );

  tests.push(
    await runCase('T-08', 'Terminal Runner, Git Worktree Isolation & Redacted Config Security', async () => {
      const termRes = await terminal.runCommand(appRoot, 'node -v');
      if (!termRes.ok || !/^v\d+/i.test((termRes.output || '').trim())) {
        throw new Error(`Terminal runCommand('node -v') failed: ${JSON.stringify(termRes)}`);
      }

      const preview = integrations.getRedactedConfigPreview();
      if (typeof preview !== 'string' || !preview.trim().startsWith('{')) {
        throw new Error(`Redacted config preview failed to return JSON string: ${typeof preview}`);
      }
      if (/\b(gho_|ghp_|sbp_|sk-or-|AIza)\w+/i.test(preview)) {
        throw new Error('Secret token leaked in redacted config preview!');
      }

      const wtBase = path.join(appRoot, '.gravity-worktrees');
      const createdWt = await worktrees.createWorktree(appRoot, 't08-test');
      if (!createdWt.ok || !createdWt.path || !fs.existsSync(createdWt.path)) {
        throw new Error(`Worktree creation failed: ${JSON.stringify(createdWt)}`);
      }
      try {
        const list = await worktrees.listWorktrees(appRoot);
        if (!list.some((w) => path.resolve(w.path) === path.resolve(createdWt.path))) {
          throw new Error('Created worktree not found in listWorktrees');
        }
        return `terminal=${termRes.output.trim()}, worktree=created+listed+cleaned, redactedConfig=safe`;
      } finally {
        await worktrees.removeWorktree(appRoot, createdWt.path).catch(() => {});
        try {
          if (fs.existsSync(wtBase) && fs.readdirSync(wtBase).length === 0) {
            fs.rmdirSync(wtBase);
          }
        } catch {}
      }
    })
  );

  tests.push(
    await runCase('T-09', 'Chat Reliability, Failover Deduplication, Cooldown & Cancel Guards', async () => {
      if (!isRawToolCallJsonText('{"name": "read", "arguments": {"path": "src/voxlocal/storage/database.py"}}')) {
        throw new Error('Expected raw tool JSON to be detected');
      }
      if (!isRawToolCallJsonText('```json\n{"name": "grep", "parameters": {"q": "foo"}}\n```')) {
        throw new Error('Expected fenced raw tool JSON to be detected');
      }
      if (isRawToolCallJsonText('Sure, I updated `database.py` cleanly.')) {
        throw new Error('Did not expect normal prose to match raw tool JSON');
      }
      if (
        !isBrokenAgentReplyText(
          '3. Review the plan file:\n\n```json\n{"name": "read", "arguments": {"path": "D:/Milind/plan.md"}}\n```\n\nLet me know!'
        )
      ) {
        throw new Error('Expected embedded JSON tool-call block in prose to be detected');
      }
      if (
        !isBrokenAgentReplyText(
          "I'm sorry, but as an AI language model, I don't have direct access to your codebase or files."
        )
      ) {
        throw new Error('Expected false chatbot refusal to be detected');
      }
      if (isBrokenAgentReplyText('Done! I edited `database.py` to remove queued recordings and verified tests pass.')) {
        throw new Error('Did not expect normal completed summary to be flagged broken');
      }

      const events = [];
      const b = new OpencodeBridge({ cwd: appRoot, onEvent: (e) => events.push(e) });
      const sentAttempts = [];
      let waitPollCalls = 0;

      b.getMessages = async () => [];
      b.getPermissions = async () => [];
      b.interruptSession = async () => ({ ok: true });
      b.sendPrompt = async ({ model, metadata }) => {
        sentAttempts.push({ model: `${model.providerID}/${model.id}`, metadata });
        return { ok: true };
      };
      b.waitForTurnCompletion = async (sid, existingIds, timeoutMs, opts = {}) => {
        waitPollCalls++;
        if (opts.emitSessionUpdates !== false) {
          events.push({ type: 'session-messages-updated', sessionID: sid, messages: [] });
        }
        const cur = sentAttempts[sentAttempts.length - 1];
        if (cur.model === 'opencode/deepseek-v4.1-flash-free') {
          return {
            messages: [],
            assistant: {
              id: 'a-raw',
              type: 'assistant',
              content: [{ type: 'text', text: '{"name": "read", "arguments": {"path": "x.py"}}' }]
            },
            hasOutput: true,
            error: null
          };
        }
        return {
          messages: [],
          assistant: { id: 'a-ok', type: 'assistant', content: [{ type: 'text', text: 'Done cleanly.' }] },
          hasOutput: true,
          error: null
        };
      };

      const res1 = await b.sendPromptAndWait({
        sessionID: 's-parent',
        text: 'hello',
        model: 'opencode/deepseek-v4.1-flash-free',
        autoFailover: true
      });
      if (!res1.ok || res1.failedOverFrom !== 'opencode/deepseek-v4.1-flash-free') {
        throw new Error(`Expected failover from deepseek on raw tool JSON, got ${JSON.stringify(res1)}`);
      }
      if (sentAttempts[0].metadata.isFailoverRetry !== false || sentAttempts[1].metadata.isFailoverRetry !== true) {
        throw new Error('Failover retry metadata tagging incorrect');
      }
      if (!b.isModelCoolingDown('opencode/deepseek-v4.1-flash-free')) {
        throw new Error('Failed model should be placed on cooldown');
      }

      // Second child turn must skip cooling-down model AND suppress session-messages-updated
      const updatesBeforeChild = events.filter((e) => e.type === 'session-messages-updated').length;
      sentAttempts.length = 0;
      const res2 = await b.sendPromptAndWait({
        sessionID: 's-child',
        text: 'research',
        model: 'opencode/deepseek-v4.1-flash-free',
        autoFailover: true,
        isChildSession: true
      });
      const updatesAfterChild = events.filter((e) => e.type === 'session-messages-updated').length;
      if (!res2.ok || sentAttempts.length !== 1 || sentAttempts[0].model === 'opencode/deepseek-v4.1-flash-free') {
        throw new Error(`Expected cooldown skip on turn 2, attempts=${JSON.stringify(sentAttempts)}`);
      }
      if (updatesAfterChild !== updatesBeforeChild) {
        throw new Error('Child session should not emit parent session-messages-updated events');
      }

      // Orchestrator cancelRun must interrupt main + child sessions and clear in_progress steps
      const interrupted = [];
      const mockBridge = {
        interruptSession: async (sid) => {
          interrupted.push(sid);
        }
      };
      const orchEvents = [];
      const orch = new GravityOrchestrator({
        bridge: mockBridge,
        store,
        onEvent: (e) => orchEvents.push(e)
      });
      orch.activeRuns.set('run-cancel-test', {
        runId: 'run-cancel-test',
        sessionID: 'parent-sid',
        cancelled: false,
        childSessionIDs: new Set(['child-sid-1', 'child-sid-2']),
        sideAgentIds: new Set(),
        steps: [
          { id: 'research', title: 'Research', status: 'in_progress', model: 'm1' },
          { id: 'build', title: 'Build', status: 'pending', model: 'm2' }
        ],
        mode: 'council',
        effort: 'deep',
        permissionPreset: 'turbo',
        activeSkillChips: []
      });
      const cancelled = orch.cancelRun('run-cancel-test');
      const cancelEvt = orchEvents.find((e) => e.type === 'orchestration-status');
      if (
        !cancelled ||
        !interrupted.includes('parent-sid') ||
        !interrupted.includes('child-sid-1') ||
        !interrupted.includes('child-sid-2') ||
        cancelEvt?.status?.stage !== 'cancelled' ||
        cancelEvt?.status?.steps.some((s) => s.status === 'in_progress')
      ) {
        throw new Error(`cancelRun did not cleanly stop run/children: interrupted=${JSON.stringify(interrupted)}`);
      }

      return `rawToolJson=ok, cooldownSkip=ok, retryTag=ok, childIsolated=ok, cancelStopsChildren=${interrupted.length}`;
    })
  );

  tests.push(
    await runCase('T-10', 'Abort Stop Guard, 429 Cooldown, Smart Auto-Skills & Local Model Catalog', async () => {
      const localSmallWait = getModelWaitPolicy('ollama/qwen2.5-coder:3b');
      const localLargeWait = getModelWaitPolicy('ollama/qwen3-coder:30b');
      const cloudWait = getModelWaitPolicy('google/gemini-2.5-flash');
      const explicitWait = getModelWaitPolicy('ollama/qwen2.5-coder:3b', 5000);
      if (localSmallWait.maxWaitMs <= 90000 || localLargeWait.maxWaitMs < 45 * 60_000) {
        throw new Error(`Expected longer model-aware local waits, got ${JSON.stringify({ localSmallWait, localLargeWait })}`);
      }
      if (cloudWait.maxWaitMs !== 8 * 60_000 || explicitWait.maxWaitMs !== 5000) {
        throw new Error(`Unexpected cloud or explicit wait policy: ${JSON.stringify({ cloudWait, explicitWait })}`);
      }
      if (!isAbortedError({ type: 'aborted', message: 'Step interrupted' })) {
        throw new Error('Expected aborted error object to match isAbortedError');
      }
      if (isAbortedError({ type: 'other', message: 'Network timeout' })) {
        throw new Error('Did not expect non-abort error to match isAbortedError');
      }

      const cd429 = getCooldownForError({ type: 'provider.free-limit', status: 429, retryAfterMs: 3600000 });
      if (cd429 < 900000) {
        throw new Error(`Expected >= 15m cooldown for 429 limit, got ${cd429}`);
      }

      // Abort must stop immediately without cascading to model #2 or marking unhealthy
      const abortBridge = new OpencodeBridge({ cwd: appRoot });
      let sendCount = 0;
      abortBridge.getMessages = async () => [];
      abortBridge.getPermissions = async () => [];
      abortBridge.interruptSession = async () => ({ ok: true });
      abortBridge.sendPrompt = async () => {
        sendCount++;
        return { ok: true };
      };
      abortBridge.waitForTurnCompletion = async () => ({
        messages: [],
        assistant: null,
        hasOutput: false,
        error: { type: 'aborted', message: 'Step interrupted' }
      });

      const abortRes = await abortBridge.sendPromptAndWait({
        sessionID: 's-abort',
        text: 'test',
        model: 'opencode/deepseek-v4.1-flash-free',
        autoFailover: true
      });
      if (!abortRes.aborted || sendCount !== 1 || abortBridge.isModelCoolingDown('opencode/deepseek-v4.1-flash-free')) {
        throw new Error(`Abort guard failed: sendCount=${sendCount}, aborted=${abortRes.aborted}`);
      }

      // Generic UI/chat prompt must NOT false-trigger external plugin skills like chat-sdk or is-agentic
      const falseMatches = store.matchAutoSkills(
        'Fix the chat area button and agent error messages and update design style',
        appRoot,
        2
      );
      if (falseMatches.some((s) => s.slug === 'chat-sdk' || s.slug === 'is-agentic')) {
        throw new Error(`False auto-skills attached: ${falseMatches.map((s) => s.slug).join(',')}`);
      }

      const cat = await ollamaManager.getLocalModelCatalog();
      if (!cat || !Array.isArray(cat.catalog) || cat.catalog.length < 5) {
        throw new Error('Expected 5 recommended local Ollama models in catalog');
      }
      if (!cat.catalog.some((m) => m.tag === 'qwen3:8b') || !cat.catalog.some((m) => m.tag === 'qwen3-coder:30b')) {
        throw new Error('Missing qwen3:8b or qwen3-coder:30b in local model catalog');
      }

      return `modelWaits=adaptive (local ${Math.round(localSmallWait.maxWaitMs / 60000)}m–${Math.round(localLargeWait.maxWaitMs / 60000)}m, cloud ${Math.round(cloudWait.maxWaitMs / 60000)}m), abortStop=1attempt, cd429=${Math.round(cd429 / 60000)}m, falseSkills=0, localCatalog=${cat.catalog.length}(ram=${cat.totalRamGb}GB)`;
    })
  );

  if (isQuick) {
    tests.push({
      id: 'T-05',
      name: 'Orchestrator Safety, /grill Gate & Live Plan->Verify->Review',
      ok: true,
      status: 'skipped',
      durationMs: 0,
      detail: 'Skipped in --quick mode'
    });
    tests.push({
      id: 'T-06',
      name: 'Electron UI E2E (Composer, Multi-Tab Browser, Parity Dashboard, 0 Console Errors)',
      ok: true,
      status: 'skipped',
      durationMs: 0,
      detail: 'Skipped in --quick mode'
    });
  } else {
    tests.push(
      await runCase('T-05', 'Orchestrator Safety, /grill Gate & Live Plan->Verify->Review', async () => {
        if (!isDestructivePermission({ title: 'Run shell command', pattern: 'rm -rf /', metadata: { command: 'rm -rf /' } })) {
          throw new Error('Expected rm -rf / to be flagged destructive');
        }
        if (isDestructivePermission({ title: 'Run shell command', pattern: 'ls -la', metadata: { command: 'ls -la' } })) {
          throw new Error('Did not expect ls -la to be flagged destructive');
        }

        let orchestrator = null;
        const bridge = new OpencodeBridge({
          cwd: appRoot,
          onEvent: (evt) => {
            if (evt.type === 'failover-notice') {
              console.log(`   [T-05 failover] ${evt.from} -> ${evt.to}`);
            }
            if (
              evt.type === 'session-messages-updated' &&
              orchestrator &&
              Array.isArray(evt.permissions) &&
              evt.permissions.length > 0
            ) {
              console.log('   [T-05 perm] auto-handling permission count:', evt.permissions.length);
              orchestrator
                .enforcePermissionPreset(evt.sessionID, evt.permissions, 'turbo')
                .catch(() => {});
            }
          }
        });
        orchestrator = new GravityOrchestrator({
          bridge,
          store,
          onEvent: (evt) => {
            if (evt.type === 'orchestration-status') {
              console.log(`   [T-05 stage] ${evt.status.stage}: ${evt.status.focusText}`);
            }
          }
        });
        let session = null;
        const createdArtifacts = [];

        try {
          console.log('   [T-05] Starting OpenCodeBridge...');
          await bridge.start();
          session = await bridge.createSession({
            title: 'Parity Regression Suite T-05',
            directory: appRoot,
            model: 'opencode/deepseek-v4.1-flash-free'
          });
          console.log('   [T-05] Testing /grill hard gate...');
          const grillRes = await orchestrator.runTask({
            sessionID: session.id,
            projectDir: appRoot,
            userPrompt: 'I want to improve the app sidebar slightly.',
            agent: DEFAULT_AGENTS[0],
            model: 'opencode/deepseek-v4.1-flash-free',
            mode: 'fast',
            grillOnly: true,
            autoSkills: false,
            autoFailover: true,
            orchestrationModels: {
              planner: 'opencode/deepseek-v4.1-flash-free'
            }
          });
          if (!grillRes.ok) throw new Error('Read-only /grill turn failed');

          console.log('   [T-05] Testing orchestrated Plan -> Verify -> Full-Diff Review...');
          const diffBefore = await verifier.getFullGitDiff(appRoot);
          const orchRes = await orchestrator.runTask({
            sessionID: session.id,
            projectDir: appRoot,
            userPrompt:
              'Read package.json in this project and summarize its verification script in 2 short bullet points. Do NOT modify or write any files.',
            agent: DEFAULT_AGENTS[0],
            model: 'opencode/deepseek-v4.1-flash-free',
            mode: 'orchestrated',
            effort: 'quick',
            permissionPreset: 'auto',
            requirePlanApproval: false,
            autoSkills: false,
            autoFailover: true,
            orchestrationModels: {
              planner: 'opencode/deepseek-v4.1-flash-free',
              builder: 'opencode/deepseek-v4.1-flash-free',
              reviewer: 'opencode/deepseek-v4.1-flash-free'
            }
          });
          if (orchRes.planArtifact?.id) createdArtifacts.push(orchRes.planArtifact.id);
          if (orchRes.summaryArtifact?.id) createdArtifacts.push(orchRes.summaryArtifact.id);

          const diffAfter = await verifier.getFullGitDiff(appRoot);
          if (!orchRes.ok) throw new Error('Orchestrated T-05 run failed');
          if (!orchRes.verification?.ok) {
            throw new Error('Orchestrator verification gate did not return ok=true');
          }
          if (diffBefore.changedFiles.length !== diffAfter.changedFiles.length) {
            throw new Error('Read-only prompt modified workspace files unexpectedly');
          }

          return `grill=ok, orchestrated=ok, verificationGate=ok, reviewVerdict=${orchRes.reviewVerdict || 'n/a'}`;
        } finally {
          for (const id of createdArtifacts) {
            store.deleteArtifact(appRoot, id);
          }
          if (session?.id) {
            await bridge.deleteSession(session.id).catch(() => {});
          }
          bridge.stop();
          store.saveSideAgents(prevSideAgents);
          if (prevTelemetry !== null) {
            fs.writeFileSync(telemetryPath, prevTelemetry, 'utf8');
          } else if (fs.existsSync(telemetryPath)) {
            fs.unlinkSync(telemetryPath);
          }
        }
      })
    );

    tests.push(
      await runCase('T-06', 'Electron UI E2E (Composer, Multi-Tab Browser, Parity Dashboard, 0 Console Errors)', async () => {
        const statePath = path.join(dataDir, 'studio-state.json');
        const prevStateRaw = fs.existsSync(statePath) ? fs.readFileSync(statePath, 'utf8') : null;
        let auditRes;
        try {
          auditRes = await runElectronAudit();
        } finally {
          if (prevStateRaw !== null) {
            fs.writeFileSync(statePath, prevStateRaw, 'utf8');
          }
        }
        if (!auditRes.ok) {
          throw new Error(`Electron audit exited with ${auditRes.code}: ${auditRes.output.slice(-300)}`);
        }
        const auditDir = path.join(appRoot, '.audit');
        const consolePath = path.join(auditDir, 'console.json');
        const e2ePath = path.join(auditDir, 'ui-e2e.json');
        if (!fs.existsSync(consolePath) || !fs.existsSync(e2ePath)) {
          throw new Error('Missing .audit/console.json or .audit/ui-e2e.json');
        }
        const consoleErrors = JSON.parse(fs.readFileSync(consolePath, 'utf8'));
        const e2e = JSON.parse(fs.readFileSync(e2ePath, 'utf8'));

        if (Array.isArray(consoleErrors) && consoleErrors.length > 0) {
          throw new Error(`Console errors detected: ${JSON.stringify(consoleErrors)}`);
        }
        if (!e2e.dynamicComposer?.pass) {
          throw new Error(`dynamicComposer failed: ${JSON.stringify(e2e.dynamicComposer)}`);
        }
        if (!e2e.multiTabBrowser?.pass) {
          throw new Error(`multiTabBrowser failed: ${JSON.stringify(e2e.multiTabBrowser)}`);
        }
        if (!e2e.versionPopover?.pass) {
          throw new Error(`versionPopover failed: ${JSON.stringify(e2e.versionPopover)}`);
        }
        if (!e2e.darkTheme?.pass) {
          throw new Error(`darkTheme failed: ${JSON.stringify(e2e.darkTheme)}`);
        }
        if (!e2e.parityDashboard?.pass) {
          throw new Error(`parityDashboard failed: ${JSON.stringify(e2e.parityDashboard)}`);
        }
        if (!e2e.projectSettings?.pass) {
          throw new Error(`projectSettings failed: ${JSON.stringify(e2e.projectSettings)}`);
        }
        if (!e2e.pluginsView?.pass) {
          throw new Error(`pluginsView failed: ${JSON.stringify(e2e.pluginsView)}`);
        }
        if (!e2e.optimisticMessage?.pass) {
          throw new Error(`optimisticMessage failed: ${JSON.stringify(e2e.optimisticMessage)}`);
        }
        if (!e2e.commandPalette?.pass) {
          throw new Error(`commandPalette failed: ${JSON.stringify(e2e.commandPalette)}`);
        }
        if (!e2e.terminalDrawer?.pass) {
          throw new Error(`terminalDrawer failed: ${JSON.stringify(e2e.terminalDrawer)}`);
        }
        if (!e2e.dedupeAndQueue?.pass) {
          throw new Error(`dedupeAndQueue failed: ${JSON.stringify(e2e.dedupeAndQueue)}`);
        }
        if (!e2e.hoverAndFriendlyError?.pass) {
          throw new Error(`hoverAndFriendlyError failed: ${JSON.stringify(e2e.hoverAndFriendlyError)}`);
        }
        if (!e2e.antigravityWorkbench?.pass) {
          throw new Error(`antigravityWorkbench failed: ${JSON.stringify(e2e.antigravityWorkbench)}`);
        }
        if (!e2e.runControlsAndTelemetry?.pass) {
          throw new Error(`runControlsAndTelemetry failed: ${JSON.stringify(e2e.runControlsAndTelemetry)}`);
        }
        if (!e2e.rightPanelEndToEnd?.pass) {
          throw new Error(`rightPanelEndToEnd failed: ${JSON.stringify(e2e.rightPanelEndToEnd)}`);
        }
        return `consoleErrors=0, versionMenu=ok, dark=${e2e.darkTheme.theme}/${e2e.darkTheme.seed}, settingsModal=ok, pluginsView=ok, optimisticMsg=ok(${e2e.optimisticMessage.domUserMsgCount}), dedupeCollapsed=1, rawToolNotice=ok, queuedBar=ok, hoverNoShift=ok, friendlyErr=ok, cmdPalette=ok, terminalDrawer=ok, workbench=ok(tl=${e2e.antigravityWorkbench.timelineExpanded}), runControlsTelemetry=ok, rightPanelE2E=ok, composer=[${e2e.dynamicComposer.h1.clientHeight}->${e2e.dynamicComposer.h5.clientHeight}->${e2e.dynamicComposer.h10.clientHeight}->${e2e.dynamicComposer.h30.clientHeight}, clear=${e2e.dynamicComposer.hCleared.clientHeight}], tabs=${e2e.multiTabBrowser.tabCountAfterAdd}->${e2e.multiTabBrowser.tabCountAfterClose}`;
      })
    );
  }

  tests.push(
    await runCase('T-11', 'Antigravity Intent Router, Execution Mandate & Interconnected Workbench', async () => {
      if (classifyUserIntent('What is the verification gate?') !== 'question') {
        throw new Error('Expected verification gate question to classify as question');
      }
      if (classifyUserIntent('Explain how opencodeBridge works in this project') !== 'question') {
        throw new Error('Expected explain prompt to classify as question');
      }
      if (classifyUserIntent('Fix the chat layout and add a Review button') !== 'task') {
        throw new Error('Expected fix/add prompt to classify as task');
      }
      if (classifyUserIntent('Run Browser Visual QA and fix CSS borders') !== 'task') {
        throw new Error('Expected build/fix prompt to classify as task');
      }

      if (!looksLikeManualDelegation('Action plan:\n1. Use the `write` tool to create src/foo.ts')) {
        throw new Error('Expected manual write-tool instruction to be detected');
      }
      if (!looksLikeManualDelegation('Use Browser Visual QA skill to debug UI layout issues.')) {
        throw new Error('Expected manual skill delegation to be detected');
      }
      if (!looksLikeManualDelegation('You should run `/browser` command to open the page.')) {
        throw new Error('Expected manual slash command delegation to be detected');
      }
      if (looksLikeManualDelegation('I updated `src/components/ChatCanvas.tsx` and verified `npm run verify` exited 0.')) {
        throw new Error('Did not expect normal execution summary to match manual delegation');
      }

      let wbDetail = 'quick-mode';
      if (!isQuick) {
        const e2ePath = path.join(appRoot, '.audit', 'ui-e2e.json');
        const e2e = JSON.parse(fs.readFileSync(e2ePath, 'utf8'));
        if (!e2e.antigravityWorkbench?.pass) {
          throw new Error(`Expected antigravityWorkbench E2E pass, got ${JSON.stringify(e2e.antigravityWorkbench)}`);
        }
        wbDetail = `file+review+launcher+sideQ=ok(tl=${e2e.antigravityWorkbench.timelineExpanded})`;
      }

      return `intentRouter=ok, manualDelegationGuard=ok, workbenchE2E=${wbDetail}`;
    })
  );

  tests.push(
    await runCase('T-12', 'Right Panel End-to-End (Worktree Apply, Side-Agent Stop/Ownership, Deep File Index & UI Audit)', async () => {
      // 1. Deep workspace file index finds nested files
      const deepIndex = store.listAllWorkspaceFiles(appRoot, 400);
      if (!deepIndex.includes('src/components/RightWorkbenchPanel.tsx')) {
        throw new Error('Expected listAllWorkspaceFiles to include src/components/RightWorkbenchPanel.tsx');
      }

      // 2. Side Agent with isolated worktree keeps main projectDir & supports stopSideAgent
      const saInterrupted = [];
      let resolveTurn = null;
      const mockSaBridge = {
        createSession: async ({ directory }) => ({ id: `child-wt-${Date.now()}`, directory }),
        interruptSession: async (sid) => { saInterrupted.push(sid); return { ok: true }; },
        sendPromptAndWait: async () => new Promise((res) => { resolveTurn = res; })
      };
      const orch = new GravityOrchestrator({ bridge: mockSaBridge, store });
      let spawnedPromise;
      try {
        spawnedPromise = orch.spawnSideAgent({
          parentSessionID: 'parent-t12',
          projectDir: appRoot,
          worktreePath: path.join(appRoot, '.gravity-worktrees', 'dummy-wt'),
          role: 'Researcher',
          agentName: 'Worktree Agent',
          prompt: 'Check right panel ownership',
          autoSkills: false
        });
        await new Promise((r) => setTimeout(r, 40));
        const listed = orch.listSideAgents(appRoot);
        const runningEntry = listed.find((a) => a.parentSessionID === 'parent-t12');
        if (!runningEntry || runningEntry.status !== 'running' || !runningEntry.worktreePath) {
          throw new Error(`Worktree side agent missing or not linked to appRoot: ${JSON.stringify(runningEntry)}`);
        }
        orch.stopSideAgent(runningEntry.id);
        if (resolveTurn) resolveTurn({ ok: false, aborted: true, messages: [] });
        const finished = await spawnedPromise;
        if (finished.status !== 'error' || !/Stopped/i.test(finished.summary || '')) {
          throw new Error(`Expected stopped side agent status=error, got ${JSON.stringify(finished)}`);
        }
        if (saInterrupted.length === 0) {
          throw new Error('Expected stopSideAgent to interrupt child session');
        }
      } finally {
        store.saveSideAgents(prevSideAgents);
      }

      // 3. Real Git worktree applyWorktree applies untracked file back to main project safely
      const wtBase = path.join(appRoot, '.gravity-worktrees');
      const wt = await worktrees.createWorktree(appRoot, 't12-apply');
      if (!wt.ok || !wt.path) {
        throw new Error(`createWorktree failed: ${JSON.stringify(wt)}`);
      }
      const probeRel = `.t12-apply-probe-${Date.now()}.tmp`;
      const probeWtFile = path.join(wt.path, probeRel);
      const probeMainFile = path.join(appRoot, probeRel);
      try {
        fs.writeFileSync(probeWtFile, 'worktree-apply-verified\n', 'utf8');
        const applyRes = await worktrees.applyWorktree(appRoot, wt.path);
        if (!applyRes.ok || !fs.existsSync(probeMainFile)) {
          throw new Error(`applyWorktree failed: ${JSON.stringify(applyRes)}`);
        }
        const readBack = fs.readFileSync(probeMainFile, 'utf8');
        if (!readBack.includes('worktree-apply-verified')) {
          throw new Error('Applied file content mismatch');
        }
      } finally {
        try {
          if (fs.existsSync(probeMainFile)) fs.unlinkSync(probeMainFile);
        } catch {}
        await worktrees.removeWorktree(appRoot, wt.path).catch(() => {});
        try {
          if (fs.existsSync(wtBase) && fs.readdirSync(wtBase).length === 0) {
            fs.rmdirSync(wtBase);
          }
        } catch {}
      }

      // 4. Verify live Electron E2E rightPanelEndToEnd results in full mode
      let liveDetail = 'quick-mode';
      if (!isQuick) {
        const e2ePath = path.join(appRoot, '.audit', 'ui-e2e.json');
        const e2e = JSON.parse(fs.readFileSync(e2ePath, 'utf8'));
        if (!e2e.rightPanelEndToEnd?.pass) {
          throw new Error(`rightPanelEndToEnd failed: ${JSON.stringify(e2e.rightPanelEndToEnd)}`);
        }
        liveDetail = 'terminal+launcher+inlineTree+download+notepadFilter+browserShortcuts=ok';
      }

      return `deepIndex=${deepIndex.length}, worktreeSideAgent+stop=ok, worktreeApply=ok, liveUI=${liveDetail}`;
    })
  );

  tests.push(
    await runCase('T-13', 'Multi-Key Gemini Vault (Free-First Ordering, Paid Lock, Masking & Launch Reset)', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-vault-t13-'));
      const vaultFile = path.join(tmpDir, 'gemini-vault.json');
      try {
        const vault = new GeminiKeyVault({ vaultPath: vaultFile });

        // 1. Env bootstrap imports as free key
        const boot1 = vault.bootstrapFromEnv({
          GOOGLE_GENERATIVE_AI_API_KEY: 'AIzaTestFreeEnvKey111111111111'
        });
        if (!boot1.activeEntry || boot1.activeEntry.tier !== 'free') {
          throw new Error('Expected env bootstrap key to be active with tier=free');
        }

        // 2. Adding a Paid key keeps Free active (no surprise billing)
        const addPaid = vault.addKey({
          key: 'AIzaTestPaidKey9999999999999',
          label: 'Gemini Paid',
          tier: 'paid',
          activateNow: false
        });
        if (addPaid.activated || vault.getPublicState().activeTier !== 'free') {
          throw new Error('Adding Paid key must NOT auto-switch away from Free');
        }

        // 3. Adding a second Free key sorts all Free keys ahead of Paid
        const addFree2 = vault.addKey({
          key: 'AIzaTestFreeKey2222222222222',
          label: 'Gemini Free #2',
          tier: 'free',
          activateNow: false
        });
        const pub = vault.getPublicState();
        if (pub.keys.length !== 3 || pub.keys[0].tier !== 'free' || pub.keys[1].tier !== 'free' || pub.keys[2].tier !== 'paid') {
          throw new Error(`Expected Free-first ordering, got tiers=${pub.keys.map((k) => k.tier).join(',')}`);
        }

        // 4. Public state strictly masks raw keys
        const serialized = JSON.stringify(pub);
        if (
          serialized.includes('111111111111') ||
          serialized.includes('222222222222') ||
          serialized.includes('999999999999') ||
          maskApiKey('AIzaTestPaidKey9999999999999') !== 'AIza••••9999'
        ) {
          throw new Error('Raw key leaked or maskApiKey mismatch in public vault state');
        }

        // 5. Rotating on Free #1 quota picks Free #2 first
        vault.markKeyQuotaExhausted(boot1.activeEntry.id, 600000, '429 free limit');
        const rotFree = vault.pickNextAvailableKey({ allowPaid: false, excludeKeyId: boot1.activeEntry.id });
        if (!rotFree.switched || rotFree.entry?.id !== addFree2.entry.id || rotFree.tier !== 'free') {
          throw new Error(`Expected rotation to Free #2, got ${JSON.stringify(rotFree)}`);
        }

        // 6. All Free exhausted with paidAutoFallback=false stays locked off Paid & advertises Paid standby
        vault.markKeyQuotaExhausted(addFree2.entry.id, 600000, '429 free limit');
        const rotLocked = vault.pickNextAvailableKey({ allowPaid: true, excludeKeyId: addFree2.entry.id });
        if (rotLocked.switched || !rotLocked.hasPaidStandby || rotLocked.paidKeyId !== addPaid.entry.id) {
          throw new Error(`Paid key should stay locked when paidAutoFallback=false: ${JSON.stringify(rotLocked)}`);
        }

        // 7. When paidAutoFallback=true is explicitly enabled, last-resort picks Paid
        vault.updatePolicy({ paidAutoFallback: true });
        const rotPaidLastResort = vault.pickNextAvailableKey({ allowPaid: true, excludeKeyId: addFree2.entry.id });
        if (!rotPaidLastResort.switched || rotPaidLastResort.entry?.id !== addPaid.entry.id || rotPaidLastResort.tier !== 'paid') {
          throw new Error(`Expected last-resort Paid switch when policy enabled: ${JSON.stringify(rotPaidLastResort)}`);
        }

        // 8. Manual activation enables Paid immediately, and launch with alwaysResetToFreeOnLaunch=true resets to Free
        vault.setActiveKey(addPaid.entry.id);
        if (vault.getPublicState().activeTier !== 'paid') {
          throw new Error('Expected manual setActiveKey to activate Paid key');
        }
        const relaunched = new GeminiKeyVault({ vaultPath: vaultFile });
        const boot2 = relaunched.bootstrapFromEnv({});
        if (boot2.activeEntry?.tier !== 'free') {
          throw new Error(`Expected relaunch to reset to Free key, got ${boot2.activeEntry?.tier}`);
        }

        return 'keys=3(free,free,paid), masked=ok, freeRotate=ok, paidLocked=ok, lastResortOptIn=ok, launchReset=ok';
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
      }
    })
  );

  tests.push(
    await runCase('T-14', 'Dynamic Latest Gemini Auto-Ranker (Gemini 4 Neon first, future-proof, media excluded)', async () => {
      const real = [
        'google/gemini-flash-latest', 'google/gemini-2.5-flash-lite', 'google/gemini-3.8-flash',
        'google/gemini-4-carbon', 'google/gemini-4-hydrogen', 'google/gemini-4-neon',
        'google/gemini-3.1-pro-preview', 'google/gemini-pro-latest', 'google/gemini-3.8-flash-tts',
        'google/gemini-3.1-flash-image', 'google/gemini-robotics-er-2-preview',
        'google/deep-research-max-preview-04-2026', 'google/lyria-4'
      ];
      const ranked = rankGoogleCodingModels(real);
      if (ranked[0] !== 'google/gemini-4-neon' || ranked[1] !== 'google/gemini-4-hydrogen' || ranked[2] !== 'google/gemini-4-carbon') {
        throw new Error(`Expected neon,hydrogen,carbon first, got ${ranked.slice(0, 4).join(',')}`);
      }
      if (ranked.indexOf('google/gemini-flash-latest') < 4) throw new Error('Legacy flash alias ranked too high');
      const future = rankGoogleCodingModels([...real, 'google/gemini-5-neon', 'google/gemini-4.5-pro']);
      if (future[0] !== 'google/gemini-5-neon') throw new Error(`Future model not promoted: ${future[0]}`);
      for (const bad of ['google/gemini-3.8-flash-tts', 'google/gemini-3.1-flash-image', 'google/gemini-robotics-er-2-preview', 'google/deep-research-max-preview-04-2026', 'google/lyria-4']) {
        if (scoreGoogleCodingModel(bad) >= 0 || ranked.includes(bad)) throw new Error(`Non-coding model not excluded: ${bad}`);
      }
      return `top=${ranked.slice(0, 3).join('>')}, future=${future[0]}, mediaExcluded=ok`;
    })
  );

  const passedCount = tests.filter((t) => t.status === 'pass').length;
  const failedCount = tests.filter((t) => t.status === 'fail').length;
  const skippedCount = tests.filter((t) => t.status === 'skipped').length;
  const ok = failedCount === 0;

  store.saveTestResults({
    runAt: Date.now(),
    mode: isQuick ? 'quick' : 'full',
    ok,
    passed: passedCount,
    failed: failedCount,
    skipped: skippedCount,
    tests
  });

  console.log(`\nSUMMARY: passed=${passedCount}, failed=${failedCount}, skipped=${skippedCount}`);
  if (!ok) process.exit(1);
}

main().catch((err) => {
  console.error('REGRESSION SUITE FATAL:', err);
  process.exit(1);
});
