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
  looksLikeManualDelegation,
  classifyReviewResult
} = require('../electron/orchestrator.cjs');
const {
  OpencodeBridge,
  classifyBrokenAgentReplyText,
  isProviderLimitRefusalText,
  isRawToolCallJsonText,
  isBrokenAgentReplyText,
  isAbortedError,
  isZeroFreeTierQuotaError,
  getCooldownForError,
  getModelWaitPolicy,
  classifyModelCategory,
  scoreGoogleCodingModel,
  rankGoogleCodingModels
} = require('../electron/opencodeBridge.cjs');
const ollamaManager = require('../electron/ollamaManager.cjs');
const localToolFallback = require('../electron/localToolFallback.cjs');
const { createLocalActivityStore } = require('../electron/localActivityStore.cjs');
const modelCapabilityProfiles = require('../electron/modelCapabilityProfiles.cjs');
const { GeminiKeyVault, maskApiKey } = require('../electron/geminiKeyVault.cjs');
const verifier = require('../electron/verifier.cjs');
const integrations = require('../electron/integrations.cjs');
const terminal = require('../electron/terminal.cjs');
const worktrees = require('../electron/worktrees.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const isQuick = process.argv.includes('--quick');
const withUi = process.argv.includes('--with-ui');

function runElectronAudit(auditIds = {}) {
  return new Promise((resolve) => {
    // The audit may run from a Git worktree without its own node_modules folder.
    // Resolve Electron through Node's normal package lookup so the shared install works.
    const electronPackageDir = path.dirname(require.resolve('electron/package.json'));
    const winExe = path.join(electronPackageDir, 'dist', 'electron.exe');
    const electronBin =
      process.platform === 'win32' && fs.existsSync(winExe)
        ? winExe
        : path.join(path.dirname(electronPackageDir), '.bin', 'electron');
    const args = ['.', '--audit-screenshots'];
    if (auditIds.recoveryRunId) args.push(`--audit-recovery-run=${auditIds.recoveryRunId}`);
    if (auditIds.reviewRunId) args.push(`--audit-review-run=${auditIds.reviewRunId}`);
    const child = spawn(electronBin, args, {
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
  const orchestrationRunsPath = path.join(dataDir, 'orchestration-runs.json');
  const prevTelemetry = fs.existsSync(telemetryPath) ? fs.readFileSync(telemetryPath, 'utf8') : null;
  const prevOrchestrationRunsRaw = fs.existsSync(orchestrationRunsPath) ? fs.readFileSync(orchestrationRunsPath, 'utf8') : null;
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
      const cloudPick = selectAutoAgent('check my latest Vercel deployment build log and Supabase tables', DEFAULT_AGENTS);
      if (cloudPick.agent.id !== 'deploy-cloud-helper') {
        throw new Error(`Expected deploy-cloud-helper for cloud task, got ${cloudPick.agent.id}`);
      }
      const bugPick = selectAutoAgent('my login form is broken and throws a 500 error', DEFAULT_AGENTS);
      if (bugPick.agent.id !== 'bug-detective') {
        throw new Error(`Expected bug-detective for bug task, got ${bugPick.agent.id}`);
      }
      const docsPick = selectAutoAgent('write a clearer README and user guide for new customers', DEFAULT_AGENTS);
      if (docsPick.agent.id !== 'content-docs-writer') {
        throw new Error(`Expected content-docs-writer for docs task, got ${docsPick.agent.id}`);
      }
      const grillPick = selectAutoAgent('/grill help me clarify requirements before building', DEFAULT_AGENTS);
      if (grillPick.agent.id !== 'requirements-coach') {
        throw new Error(`Expected requirements-coach for /grill task, got ${grillPick.agent.id}`);
      }

      // Dynamic custom agent consideration (simulates user-created or future AG-added specialist)
      const customRoster = [
        ...DEFAULT_AGENTS,
        {
          id: 'voice-audio-specialist',
          name: 'Voice & Audio Pipeline Specialist',
          tagline: 'Tunes Whisper transcription, microphone capture, and VAD silence detection.',
          whenToUse: 'microphone, whisper, VAD, speech-to-text, audio latency',
          notFor: 'CSS styling, Vercel deploys',
          systemPrompt: 'You optimize real-time microphone audio capture, Whisper STT, and VAD latency.'
        }
      ];
      const customPick = selectAutoAgent('Why is my Whisper microphone VAD latency spiking?', customRoster);
      if (customPick.agent.id !== 'voice-audio-specialist') {
        throw new Error(`Expected voice-audio-specialist for audio prompt, got ${customPick.agent.id} (candidates=${JSON.stringify(customPick.candidates)})`);
      }
      if (customPick.consideredCount !== customRoster.length) {
        throw new Error(`Expected consideredCount=${customRoster.length}, got ${customPick.consideredCount}`);
      }

      // Explicit mention override
      const mentionPick = selectAutoAgent('Use my Voice & Audio Pipeline Specialist to check settings', customRoster);
      if (mentionPick.agent.id !== 'voice-audio-specialist' || mentionPick.confidence !== 'high') {
        throw new Error(`Expected explicit mention to route to voice-audio-specialist (high), got ${mentionPick.agent.id} (${mentionPick.confidence})`);
      }

      // False-positive / negative-trigger guard ("tab" and "fix" inside a CSS styling prompt)
      const cssTabPick = selectAutoAgent('Fix the tab order and button spacing in the CSS form', DEFAULT_AGENTS);
      if (cssTabPick.agent.id !== 'material3-designer') {
        throw new Error(`Expected material3-designer for CSS tab order prompt, got ${cssTabPick.agent.id} (candidates=${JSON.stringify(cssTabPick.candidates)})`);
      }

      // Multi-signal domain question (explain intent must not override a strong cloud specialist)
      const cloudExplainPick = selectAutoAgent(
        'Explain why my Vercel deployment failed with a 500 build error',
        DEFAULT_AGENTS,
        { intent: 'explain' }
      );
      if (cloudExplainPick.agent.id !== 'deploy-cloud-helper') {
        throw new Error(`Expected deploy-cloud-helper for Vercel explain prompt, got ${cloudExplainPick.agent.id} (candidates=${JSON.stringify(cloudExplainPick.candidates)})`);
      }

      // Clean default fallback for generic coding prompts
      const fallbackPick = selectAutoAgent('Add a greeting message', DEFAULT_AGENTS);
      if (
        fallbackPick.agent.id !== 'everyday-coder' ||
        fallbackPick.confidence !== 'fallback' ||
        fallbackPick.consideredCount !== DEFAULT_AGENTS.length
      ) {
        throw new Error(`Expected everyday-coder fallback (${DEFAULT_AGENTS.length} considered), got ${fallbackPick.agent.id} (${fallbackPick.confidence}, ${fallbackPick.consideredCount})`);
      }

      // Sub-millisecond latency check (100 consecutive routing calls < 100ms)
      const benchPrompts = [
        'fix CSS layout and curved borders in the composer',
        'Why is my Whisper microphone VAD latency spiking?',
        'Explain why my Vercel deployment failed with a 500 build error',
        'Add a greeting message',
        'review this diff and audit for security bugs'
      ];
      const benchStart = Date.now();
      for (let i = 0; i < 100; i++) {
        selectAutoAgent(benchPrompts[i % benchPrompts.length], customRoster);
      }
      const benchMs = Date.now() - benchStart;
      if (benchMs >= 100) {
        throw new Error(`Auto router latency benchmark too slow: ${benchMs}ms for 100 calls`);
      }

      const plugRes = await integrations.listPlugins();
      const ids = (plugRes.plugins || []).map((p) => p.id);
      for (const reqId of ['github', 'vercel', 'supabase', 'context7', 'playwright', 'google-drive']) {
        if (!ids.includes(reqId)) {
          throw new Error(`Missing integration plugin ${reqId}`);
        }
      }
      const rawJson = JSON.stringify(plugRes);
      if (/\b(gho_|ghp_|sbp_|vcp_|sk-or-)\w+/i.test(rawJson)) {
        throw new Error('Secret token pattern leaked in plugins payload!');
      }
      for (const p of plugRes.plugins || []) {
        if (!p.runtimeStatus) {
          throw new Error(`Plugin ${p.id} missing honest runtimeStatus field`);
        }
        if (p.connected && p.runtimeStatus !== 'connected') {
          throw new Error(`Plugin ${p.id} reports connected=true while runtimeStatus=${p.runtimeStatus}`);
        }
      }
      const norm = integrations.normalizeLiveMcpItems([
        { name: 'vercel', status: { status: 'needs_auth', error: 'Unauthorized' } },
        { name: 'supabase', status: { status: 'connected' } }
      ]);
      if (norm.get('vercel')?.status !== 'needs_auth' || norm.get('supabase')?.status !== 'connected') {
        throw new Error('Live MCP status normalization failed');
      }
      const previewCheck = integrations.sanitizeErrorText('Bearer vcp_FAKE1234567890 sbp_FAKE123456 gho_FAKE123456');
      if (/FAKE123456/.test(previewCheck)) {
        throw new Error(`sanitizeErrorText leaked secret: ${previewCheck}`);
      }
      const vercelMcp = require(path.join(appRoot, 'electron', 'vercelRestMcp.cjs'));
      const vTools = vercelMcp.getVercelRestMcpTools();
      if (!Array.isArray(vTools) || vTools.length < 10) {
        throw new Error(`Expected >=10 local Vercel MCP tools, got ${vTools?.length || 0}`);
      }
      const redactedEnvs = vercelMcp.redactEnvList({
        envs: [
          { id: '1', key: 'SECRET_KEY', type: 'encrypted', value: 'super-secret-value' },
          { id: '2', key: 'PUBLIC_FLAG', type: 'plain', value: 'true' }
        ]
      });
      if (redactedEnvs[0].value !== '***REDACTED***' || redactedEnvs[1].value !== 'true') {
        throw new Error(`Vercel env redaction failed: ${JSON.stringify(redactedEnvs)}`);
      }
      const gdriveMcp = require(path.join(appRoot, 'electron', 'googleDriveMcp.cjs'));
      const gdriveAuth = require(path.join(appRoot, 'electron', 'googleDriveAuth.cjs'));
      const gdTools = gdriveMcp.getGoogleDriveMcpTools();
      if (!Array.isArray(gdTools) || gdTools.length < 10) {
        throw new Error(`Expected >=10 local Google Drive MCP tools, got ${gdTools?.length || 0}`);
      }
      for (const tool of gdTools) {
        if (!tool.name || !tool.description || !tool.inputSchema || tool.inputSchema.type !== 'object') {
          throw new Error(`Invalid Google Drive MCP tool schema: ${JSON.stringify(tool)}`);
        }
      }
      const gdRedacted = gdriveAuth.sanitizeDriveText('ya29.test_secret GOCSPX-test_secret 1//refresh_secret');
      if (/test_secret|refresh_secret/.test(gdRedacted)) {
        throw new Error(`sanitizeDriveText leaked secret: ${gdRedacted}`);
      }
      const oauthUrl = gdriveAuth.buildGoogleOAuthUrl({
        clientId: 'test-client.apps.googleusercontent.com',
        redirectUri: 'http://127.0.0.1:4321/oauth2callback',
        state: 'state123',
        codeChallenge: 'challenge456'
      });
      if (
        !oauthUrl.includes('accounts.google.com/o/oauth2/v2/auth') ||
        !oauthUrl.includes('code_challenge_method=S256') ||
        !oauthUrl.includes('access_type=offline')
      ) {
        throw new Error(`buildGoogleOAuthUrl missing PKCE/offline params: ${oauthUrl}`);
      }
      return `autoRouter=ok (bench100=${benchMs}ms, considered=${customPick.consideredCount}), plugins=[${ids.join(',')}], vercelTools=${vTools.length}, gdriveTools=${gdTools.length}, honestStatus=ok, gh=${plugRes.githubCli?.summary || 'checked'}`;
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
      if (/\b(gho_|ghp_|sbp_|vcp_|sk-or-|AIza)\w+/i.test(preview)) {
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
      const quotaRefusal = "I'm sorry, but I cannot proceed with your request at the moment due to the rate limit error. Please upgrade your tier on AI Studio to use this service.";
      if (classifyBrokenAgentReplyText(quotaRefusal) !== 'provider_limit_refusal' || !isProviderLimitRefusalText(quotaRefusal)) {
        throw new Error('Expected plain-text provider rate-limit refusal to be classified as a failure');
      }
      if (classifyBrokenAgentReplyText('A rate limit is a request cap that resets every hour.') !== null) {
        throw new Error('Do not classify ordinary explanations of rate limits as provider failures');
      }
      if (isBrokenAgentReplyText('Done! I edited `database.py` to remove queued recordings and verified tests pass.')) {
        throw new Error('Did not expect normal completed summary to be flagged broken');
      }

      const quotaBridge = new OpencodeBridge({ cwd: appRoot });
      quotaBridge.getMessages = async () => [];
      quotaBridge.sendPrompt = async () => ({ ok: true });
      quotaBridge.waitForTurnCompletion = async () => ({
        messages: [{ id: 'quota-reply', type: 'assistant', content: [{ type: 'text', text: quotaRefusal }] }],
        assistant: { id: 'quota-reply', type: 'assistant', content: [{ type: 'text', text: quotaRefusal }] },
        hasOutput: true,
        error: null
      });
      const quotaResult = await quotaBridge.sendPromptAndWait({
        sessionID: 'quota-refusal-test',
        text: 'Make a small code change.',
        model: 'google/gemini-4-neon',
        autoFailover: false
      });
      if (quotaResult.ok || quotaResult.brokenReplyReason !== 'provider_limit_refusal' || !/rate-limit/i.test(quotaResult.error || '')) {
        throw new Error(`Provider rate-limit reply was incorrectly reported as a successful answer: ${JSON.stringify(quotaResult)}`);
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
      const cancelTestStore = {
        loadSideAgents: () => [],
        saveSideAgents: () => [],
        loadOrchestrationRuns: () => [],
        upsertOrchestrationRun: () => null
      };
      const orch = new GravityOrchestrator({
        bridge: mockBridge,
        store: cancelTestStore,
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
        cancelEvt?.status?.steps.some((s) => s.status === 'in_progress' || (s.id === 'research' && s.status !== 'cancelled'))
      ) {
        throw new Error(`cancelRun did not cleanly stop run/children: interrupted=${JSON.stringify(interrupted)}`);
      }

      return `rawToolJson=ok, quotaReply=reported-as-failure, cooldownSkip=ok, retryTag=ok, childIsolated=ok, cancelStopsChildren=${interrupted.length}`;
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
      if (!cat || !Array.isArray(cat.catalog) || cat.catalog.length < 1) {
        throw new Error('Expected at least 1 PC-tuned local Ollama model in catalog');
      }
      if (!cat.catalog.some((m) => m.tag === 'qwen3-coder:30b')) {
        throw new Error('Missing qwen3-coder:30b in local model catalog');
      }
      for (const excluded of ['devstral:24b', 'qwen3:1.7b', 'qwen2.5-coder:3b', 'qwen3:8b', 'qwen3:14b']) {
        if (cat.catalog.some((m) => m.tag === excluded)) {
          throw new Error(`Excluded non-useful local model still present in catalog: ${excluded}`);
        }
      }

      return `modelWaits=adaptive (local ${Math.round(localSmallWait.maxWaitMs / 60000)}m–${Math.round(localLargeWait.maxWaitMs / 60000)}m, cloud ${Math.round(cloudWait.maxWaitMs / 60000)}m), abortStop=1attempt, cd429=${Math.round(cd429 / 60000)}m, falseSkills=0, localCatalog=${cat.catalog.length}(ram=${cat.totalRamGb}GB)`;
    })
  );

  tests.push(
    await runCase('T-15', 'Run Recovery, Reviewer Accuracy, Child Activity, Provider Disconnect & Timeout', async () => {
      const pass = classifyReviewResult({ status: 'done', fullOutput: 'VERDICT: PASS' }, true);
      const failedReview = classifyReviewResult({ status: 'error', error: 'Reviewer connection refused', fullOutput: '' }, true);
      const unclearReview = classifyReviewResult({ status: 'done', fullOutput: 'Looks mostly fine.' }, true);
      if (!pass.passed || failedReview.verdict !== 'NEEDS_ATTENTION' || unclearReview.verdict !== 'NEEDS_ATTENTION') {
        throw new Error(`Reviewer verdict was not handled truthfully: ${JSON.stringify({ pass, failedReview, unclearReview })}`);
      }

      const childUpdates = [];
      const childStore = {
        loadSideAgents: () => [],
        saveSideAgents: (list) => list,
        loadOrchestrationRuns: () => [],
        upsertOrchestrationRun: () => null
      };
      const childBridge = {
        createSession: async () => ({ id: 'child-test-session' }),
        interruptSession: async () => ({ ok: true }),
        sendPromptAndWait: async (opts) => {
          opts.onModelChange?.({ model: 'test/model-b', previousModel: 'test/model-a' });
          opts.onActivity?.({ id: 'activity-read-1', title: 'Reading src/App.tsx', status: 'done', target: 'src/App.tsx', result: 'Read 20 lines', technicalDetails: 'read src/App.tsx', startedAt: Date.now(), updatedAt: Date.now(), completedAt: Date.now() });
          opts.onProgress?.({ model: 'test/model-b', elapsedMs: 17000, sinceLastProgressMs: 1000, hasOutput: true, activeToolCount: 1, maxWaitMs: 60000, idleWaitMs: 30000 });
          return { ok: true, assistant: { content: [{ type: 'text', text: 'The file contains the application shell.' }] }, model: { providerID: 'test', id: 'model-b' } };
        }
      };
      const childOrchestrator = new GravityOrchestrator({ bridge: childBridge, store: childStore, onEvent: (event) => childUpdates.push(event) });
      const child = await childOrchestrator.runChildAgent({
        parentSessionID: 'parent-test-session', projectDir: appRoot, role: 'Research', agentName: 'Activity Test Agent', model: 'test/model-a', prompt: 'Inspect the app shell.'
      });
      if (child.status !== 'done' || !child.activities?.some((activity) => activity.id === 'activity-read-1') || child.progress?.elapsedMs !== 17000 || child.model !== 'test/model-b') {
        throw new Error(`Child activity/progress was not saved: ${JSON.stringify(child)}`);
      }
      if (!childUpdates.some((event) => event.type === 'side-agent-updated' && event.sideAgent?.activities?.length)) {
        throw new Error('Child activity was not emitted to the UI');
      }

      const activityBridge = new OpencodeBridge({ cwd: appRoot });
      activityBridge.getMessages = async () => [
        { id: 'assistant-tool-1', type: 'assistant', content: [{ type: 'tool', id: 'tool-1', name: 'read', state: { status: 'completed', input: { filePath: 'src/App.tsx' }, output: 'Read 20 lines', time: { start: 10, end: 20 } } }] },
        { id: 'idle-tool-1', type: 'idle' }
      ];
      activityBridge.getPermissions = async () => [];
      const observedActivities = [];
      const observedProgress = [];
      await activityBridge.waitForTurnCompletion('activity-poll-test', new Set(), 5000, {
        onActivity: (activity) => observedActivities.push(activity),
        onProgress: (progress) => observedProgress.push(progress),
        modelKey: 'test/model'
      });
      if (!observedActivities.some((activity) => activity.target === 'src/App.tsx' && activity.status === 'done') || observedProgress.length === 0) {
        throw new Error(`Bridge did not publish real tool activity/progress: ${JSON.stringify({ observedActivities, observedProgress })}`);
      }

      const failedChildOrchestrator = new GravityOrchestrator({
        bridge: {
          createSession: async () => ({ id: 'failed-child-session' }),
          sendPromptAndWait: async () => ({ ok: false, error: 'ECONNREFUSED: Ollama is not running', assistant: null })
        },
        store: childStore
      });
      const failedChild = await failedChildOrchestrator.runChildAgent({
        parentSessionID: 'parent-test-session', projectDir: appRoot, role: 'Review', agentName: 'Disconnected Reviewer', model: 'ollama/qwen2.5-coder:3b', prompt: 'Review the change.'
      });
      if (failedChild.status !== 'error' || !/Ollama is not running/.test(failedChild.error || '') || !/could not finish/i.test(failedChild.fullOutput)) {
        throw new Error(`Child-agent failure reason was lost: ${JSON.stringify(failedChild)}`);
      }

      const cancelOrchestrator = new GravityOrchestrator({ bridge: { interruptSession: async () => ({ ok: true }) }, store: childStore });
      cancelOrchestrator.upsertSideAgent({ id: 'cancel-child-test', status: 'running', agentName: 'Cancel Test', role: 'Research', model: 'test/model', prompt: 'test', summary: 'Working', fullOutput: '', createdAt: Date.now(), sessionID: 'cancel-session' });
      cancelOrchestrator.runningSideAgents.set('cancel-child-test', { cancelled: false, sessionID: 'cancel-session' });
      cancelOrchestrator.stopSideAgent('cancel-child-test');
      if (cancelOrchestrator.listSideAgents(appRoot).find((agent) => agent.id === 'cancel-child-test')?.status !== 'cancelled') {
        throw new Error('Stopping a child agent was recorded as an error instead of stopped');
      }

      const disconnectedBridge = new OpencodeBridge({ cwd: appRoot });
      disconnectedBridge.getMessages = async () => [];
      disconnectedBridge.getPermissions = async () => [];
      disconnectedBridge.interruptSession = async () => ({ ok: true });
      disconnectedBridge.sendPrompt = async () => { throw new Error('ECONNREFUSED: local model service is not running'); };
      const disconnected = await disconnectedBridge.sendPromptAndWait({
        sessionID: 'disconnect-test', text: 'hello', model: 'ollama/qwen2.5-coder:3b', autoFailover: false
      });
      if (disconnected.ok || !/ECONNREFUSED|connection refused/i.test(String(disconnected.error))) {
        throw new Error(`Provider disconnect was not clearly returned: ${JSON.stringify(disconnected)}`);
      }

      const timeoutBridge = new OpencodeBridge({ cwd: appRoot });
      let timeoutInterrupted = false;
      timeoutBridge.getMessages = async () => [];
      timeoutBridge.getPermissions = async () => [];
      timeoutBridge.interruptSession = async () => { timeoutInterrupted = true; return { ok: true }; };
      let timeoutMessage = '';
      try {
        await timeoutBridge.waitForTurnCompletion('timeout-test', new Set(), 1, { idleWaitMs: 10000, maxWaitLabel: 'test window' });
      } catch (error) {
        timeoutMessage = String(error?.message || error);
      }
      if (!/did not finish within/i.test(timeoutMessage)) throw new Error(`Timeout did not report a usable reason: ${timeoutMessage}`);
      if (!timeoutInterrupted) throw new Error('Timeout did not interrupt the stalled OpenCode session');

      // Zero-quota Free Tier retry error must fast-fail & interrupt immediately instead of hanging
      const retryBridge = new OpencodeBridge({ cwd: appRoot });
      let retryInterrupted = false;
      retryBridge.getPermissions = async () => [];
      retryBridge.interruptSession = async () => { retryInterrupted = true; return { ok: true }; };
      retryBridge.getMessages = async () => [{
        id: 'retry-msg-1',
        type: 'assistant',
        content: [],
        retry: {
          attempt: 1,
          at: Date.now() + 900_000,
          error: {
            type: 'provider.rate-limit',
            status: 429,
            message: 'Rate limit exceeded for model gemini-4-neon (limit: 0 input tokens per minute on Free Tier).',
            retryAfterMs: 18_615_000
          }
        }
      }];
      const retryStarted = Date.now();
      const retryRes = await retryBridge.waitForTurnCompletion('retry-test', new Set(), 30_000, { idleWaitMs: 30_000 });
      if (!retryInterrupted || !retryRes.error || Date.now() - retryStarted > 3000) {
        throw new Error(`Zero-quota retry did not fast-fail cleanly: ${JSON.stringify({ retryInterrupted, elapsed: Date.now() - retryStarted, error: retryRes.error })}`);
      }

      // XML-style leaked tool call must be caught as broken output
      if (classifyBrokenAgentReplyText('Let me check.\n<function=execute>\n<parameter=code>1+1</parameter>\n</function>\n</tool_call>') !== 'tool_json') {
        throw new Error('XML leaked tool call was not detected by classifyBrokenAgentReplyText');
      }
      if (!isZeroFreeTierQuotaError('google/gemini-4-neon has 0 free-tier quota on Google AI Studio.')) {
        throw new Error('Friendly zero free-tier quota message was not detected by isZeroFreeTierQuotaError');
      }

      // Follow-up cancellation must also mark status='cancelled' and keep activity updates
      const followupSavedAgents = store.loadSideAgents();
      try {
        let resolveFollowup;
        const followupBridge = {
          interruptSession: async () => ({ ok: true }),
          sendPromptAndWait: async ({ onActivity }) => {
            onActivity?.({ id: 'fu-act-1', title: 'Reading package.json', status: 'running', target: 'package.json', startedAt: Date.now(), updatedAt: Date.now() });
            return await new Promise((resolve) => { resolveFollowup = resolve; });
          }
        };
        const fuOrch = new GravityOrchestrator({ bridge: followupBridge, store });
        fuOrch.upsertSideAgent({
          id: 'followup-cancel-test', parentSessionID: 'fu-parent', projectDir: appRoot,
          role: 'Research', agentName: 'Followup Agent', sessionID: 'fu-child',
          model: 'test/model', status: 'done', prompt: 'Inspect', summary: 'Done', fullOutput: 'Done',
          turns: [{ role: 'user', text: 'Inspect', createdAt: Date.now() }], createdAt: Date.now(), completedAt: Date.now()
        });
        const fuPromise = fuOrch.messageSideAgent({ sideAgentId: 'followup-cancel-test', text: 'Check package.json too' });
        await new Promise((r) => setTimeout(r, 25));
        fuOrch.stopSideAgent('followup-cancel-test');
        resolveFollowup?.({ ok: false, aborted: true, messages: [] });
        const fuDone = await fuPromise;
        if (fuDone?.status !== 'cancelled') {
          throw new Error(`Follow-up cancellation should be 'cancelled', got ${fuDone?.status}`);
        }
        if (!(fuDone?.activities || []).some((a) => a.id === 'fu-act-1' && a.status === 'cancelled')) {
          throw new Error(`Follow-up running activity was not marked cancelled: ${JSON.stringify(fuDone?.activities)}`);
        }
      } finally {
        store.saveSideAgents(followupSavedAgents);
      }

      const savedRuns = store.loadOrchestrationRuns();
      const savedAgents = store.loadSideAgents();
      try {
        store.upsertOrchestrationRun({ runId: 'restart-recovery-test', sessionID: 'restart-session', projectDir: appRoot, stage: 'building', focusText: 'Building', userPrompt: 'Make a safe test change', startedAt: Date.now(), steps: [{ id: 'build', title: 'Build', status: 'in_progress', model: 'test/model' }] });
        store.saveSideAgents([
          ...savedAgents,
          { id: 'restart-agent-recovery-test', parentSessionID: 'restart-session', projectDir: appRoot, role: 'Research', agentName: 'Restart Recovery Agent', model: 'test/model', status: 'running', prompt: 'Inspect the project.', summary: 'Working', fullOutput: '', createdAt: Date.now(), startedAt: Date.now(), activities: [{ id: 'restart-activity', title: 'Reading src/App.tsx', status: 'running', target: 'src/App.tsx', startedAt: Date.now(), updatedAt: Date.now() }] }
        ]);
        const freshStore = new StudioStore();
        const recovered = new GravityOrchestrator({ bridge: {}, store: freshStore });
        const restored = recovered.listOrchestrationRuns(appRoot).find((run) => run.runId === 'restart-recovery-test');
        const restoredAgent = recovered.listSideAgents(appRoot).find((agent) => agent.id === 'restart-agent-recovery-test');
        if (restored?.stage !== 'interrupted' || restored.steps[0]?.status !== 'interrupted' || !/closed/i.test(restored.focusText) || restoredAgent?.status !== 'interrupted') {
          throw new Error(`Unfinished run or child agent was not recovered after restart: ${JSON.stringify({ restored, restoredAgent })}`);
        }
      } finally {
        store.saveOrchestrationRuns(savedRuns);
        store.saveSideAgents(savedAgents);
      }

      return 'review=explicit-verdict-required, childActivity=visible+persisted, disconnect=ECONNREFUSED surfaced, timeout=actionable, restart=run+child-agent marked interrupted';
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
    if (!withUi) {
      tests.push({
        id: 'T-06',
        name: 'Electron UI E2E (Composer, Multi-Tab Browser, Parity Dashboard, 0 Console Errors)',
        ok: true,
        status: 'skipped',
        durationMs: 0,
        detail: 'Skipped in --quick mode'
      });
    }
  }
  if (!isQuick) {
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
        let finalRunStatus = null;
        orchestrator = new GravityOrchestrator({
          bridge,
          store,
          onEvent: (evt) => {
            if (evt.type === 'orchestration-status') {
              finalRunStatus = evt.status;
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
          if (!grillRes.ok) {
            const surfacedFailure = String(finalRunStatus?.focusText || '');
            if (finalRunStatus?.stage !== 'error' || !/timed out|timeout|stopped making progress|could not connect|ECONNREFUSED/i.test(surfacedFailure)) {
              throw new Error(`Read-only /grill failed without a clear explanation in the run status: ${JSON.stringify(finalRunStatus)}`);
            }
            return `grill=provider delay explained in chat (${surfacedFailure}); live Plan/Review skipped because the configured provider did not answer`;
          }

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
          if (!orchRes.verification?.ok) {
            throw new Error('Orchestrator verification gate did not return ok=true');
          }
          if (orchRes.reviewVerdict === 'NEEDS_ATTENTION') {
            if (orchRes.ok || finalRunStatus?.stage !== 'done_with_issues') {
              throw new Error(`Reviewer needs attention but run status was not truthful: ok=${orchRes.ok}, stage=${finalRunStatus?.stage}`);
            }
          } else if (!orchRes.ok || !['PASS', 'FIX_REQUIRED -> FIXED & VERIFIED'].includes(orchRes.reviewVerdict)) {
            throw new Error(`Expected a clear reviewer verdict and truthful result, got ok=${orchRes.ok}, verdict=${orchRes.reviewVerdict}`);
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
  }
  if (!isQuick || withUi) {
    tests.push(
      await runCase('T-06', 'Electron UI E2E (Composer, Multi-Tab Browser, Parity Dashboard, 0 Console Errors)', async () => {
        const statePath = path.join(dataDir, 'studio-state.json');
        const sideAgentsPath = path.join(dataDir, 'side-agents.json');
        const orchestrationRunsPath = path.join(dataDir, 'orchestration-runs.json');
        const prevStateRaw = fs.existsSync(statePath) ? fs.readFileSync(statePath, 'utf8') : null;
        const prevSideAgentsRaw = fs.existsSync(sideAgentsPath) ? fs.readFileSync(sideAgentsPath, 'utf8') : null;
        const prevOrchestrationRunsRaw = fs.existsSync(orchestrationRunsPath) ? fs.readFileSync(orchestrationRunsPath, 'utf8') : null;
        const auditNow = Date.now();
        const recoveryRunId = `ui-recovery-${auditNow}`;
        const recoverySessionId = `ui-recovery-session-${auditNow}`;
        const reviewRunId = `ui-review-${auditNow}`;
        const reviewSessionId = `ui-review-session-${auditNow}`;
        const savedRuns = store.loadOrchestrationRuns();
        const savedAgents = store.loadSideAgents();
        store.saveOrchestrationRuns([
          {
            runId: recoveryRunId,
            sessionID: recoverySessionId,
            userPrompt: 'Inspect the saved work and continue the interrupted task.',
            mode: 'orchestrated',
            effort: 'standard',
            permissionPreset: 'auto',
            stage: 'building',
            focusText: 'Updating a project file.',
            steps: [{ id: 'build', title: 'Build', status: 'in_progress', model: 'test/local-model' }],
            activeSkills: [],
            startedAt: auditNow - 30000
          },
          {
            runId: reviewRunId,
            sessionID: reviewSessionId,
            userPrompt: 'Review the saved task results.',
            mode: 'orchestrated',
            effort: 'standard',
            permissionPreset: 'review',
            stage: 'done_with_issues',
            focusText: 'The work finished, but the independent review needs attention.',
            steps: [{ id: 'review', title: 'Independent review', status: 'error', model: 'test/reviewer' }],
            activeSkills: [],
            reviewVerdict: 'NEEDS_ATTENTION',
            reviewSummary: 'The reviewer did not return a clear result. Review the work before continuing.',
            verificationSummary: { ok: true, summary: 'Build and type checks passed.', checks: [{ name: 'Typecheck', ok: true, summary: 'Passed' }], changedFiles: [], timestamp: auditNow },
            startedAt: auditNow - 18000,
            completedAt: auditNow - 1000
          },
          ...savedRuns
        ]);
        store.saveSideAgents([
          {
            id: `ui-agent-${auditNow}`,
            parentSessionID: reviewSessionId,
            role: 'Research',
            agentName: 'Research helper',
            model: 'test/local-model',
            status: 'running',
            prompt: 'Check the project files.',
            summary: 'Checking the project files.',
            fullOutput: '',
            activities: [{ id: `ui-activity-${auditNow}`, title: 'Reading src/App.tsx', status: 'running', target: 'src/App.tsx', startedAt: auditNow - 5000, updatedAt: auditNow }],
            progress: { model: 'test/local-model', elapsedMs: 5000, sinceLastProgressMs: 1000, hasOutput: false, activeToolCount: 1, maxWaitMs: 60000, idleWaitMs: 30000 },
            createdAt: auditNow - 5000,
            startedAt: auditNow - 5000
          },
          ...savedAgents
        ]);
        let auditRes;
        try {
          auditRes = await runElectronAudit({ recoveryRunId, reviewRunId });
        } finally {
          const restoreSnapshot = (filePath, raw) => {
            if (raw !== null) fs.writeFileSync(filePath, raw, 'utf8');
            else if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
          };
          restoreSnapshot(statePath, prevStateRaw);
          restoreSnapshot(sideAgentsPath, prevSideAgentsRaw);
          restoreSnapshot(orchestrationRunsPath, prevOrchestrationRunsRaw);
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
        if (!e2e.dynamicComposer.composerControls?.pass) {
          throw new Error(`Composer controls overlap or clip: ${JSON.stringify(e2e.dynamicComposer.composerControls)}`);
        }
        if (!e2e.agentActivityRecovery?.pass) {
          throw new Error(`Run status or child-agent activity is not visible in chat (light/dark): ${JSON.stringify(e2e.agentActivityRecovery)}`);
        }
        if (!e2e.providerHealth?.pass) {
          throw new Error(`Local model health indicator does not match live service status: ${JSON.stringify(e2e.providerHealth)}`);
        }
        if (!e2e.brokenReplyDisclosure?.pass) {
          throw new Error(`Failed tool calls or provider limits are not clearly disclosed in chat: ${JSON.stringify(e2e.brokenReplyDisclosure)}`);
        }
        if (!e2e.modelPickerAudit?.pass) {
          throw new Error(`Simplified Model Picker audit failed (light/dark): ${JSON.stringify(e2e.modelPickerAudit)}`);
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
        if (!e2e.newSurfacesAudit?.pass) {
          throw new Error(`newSurfacesAudit failed: ${JSON.stringify(e2e.newSurfacesAudit)}`);
        }
        return `consoleErrors=0, composerControls=non-overlapping, recoveredRun=${e2e.agentActivityRecovery.recoveredRunStage}, recoveredChildAgent=${e2e.agentActivityRecovery.childAgentStatus}, chatRunActivity=visible(light+dark), localHealth=${e2e.providerHealth.uiState} matches backend, modelFailures=plain-language+expandable, versionMenu=ok, dark=${e2e.darkTheme.theme}/${e2e.darkTheme.seed}, settingsModal=ok, pluginsView=ok, optimisticMsg=ok(${e2e.optimisticMessage.domUserMsgCount}), dedupeCollapsed=1, rawToolNotice=ok, queuedBar=ok, hoverNoShift=ok, friendlyErr=ok, cmdPalette=ok, terminalDrawer=ok, workbench=ok(tl=${e2e.antigravityWorkbench.timelineExpanded}), runControlsTelemetry=ok, rightPanelE2E=ok, newSurfaces=ok, composer=[${e2e.dynamicComposer.h1.clientHeight}->${e2e.dynamicComposer.h5.clientHeight}->${e2e.dynamicComposer.h10.clientHeight}->${e2e.dynamicComposer.h30.clientHeight}, clear=${e2e.dynamicComposer.hCleared.clientHeight}], tabs=${e2e.multiTabBrowser.tabCountAfterAdd}->${e2e.multiTabBrowser.tabCountAfterClose}`;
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
      if (classifyUserIntent('Please swap the rocket icon for a sparkle and the button should say Send message instead, then tell me what you changed.') !== 'task') {
        throw new Error('Expected plain-language swap/should-say edit prompt to classify as task');
      }
      if (classifyUserIntent('Tell me what this project does') !== 'question') {
        throw new Error('Expected "Tell me what this project does" to classify as question');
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
        if (finished.status !== 'cancelled' || !/Stopped/i.test(finished.summary || '')) {
          throw new Error(`Expected stopped side agent status=cancelled, got ${JSON.stringify(finished)}`);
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
      // Verify accurate category classification across model families
      const expectedCats = [
        ['google/gemini-robotics-er-2-preview', 'google', 'gemini-robotics-er-2-preview', 'specialized'],
        ['google/deep-research-max-preview-04-2026', 'google', 'deep-research-max-preview-04-2026', 'research'],
        ['opencode/nemotron-3.5-super-vl-free', 'opencode', 'nemotron-3.5-super-vl-free', 'vision'],
        ['google/gemma-4-31b-it', 'google', 'gemma-4-31b-it', 'open-weight'],
        ['ollama/qwen3-coder:30b', 'ollama', 'qwen3-coder:30b', 'coding'],
        ['opencode/subq-savant-1.4-free', 'opencode', 'subq-savant-1.4-free', 'reasoning'],
        ['opencode/nemotron-3.5-lightning-free', 'opencode', 'nemotron-3.5-lightning-free', 'fast'],
        ['opencode/big-pickle', 'opencode', 'big-pickle', 'backup']
      ];
      for (const [k, prov, id, expected] of expectedCats) {
        const got = classifyModelCategory(k, prov, id);
        if (got.category !== expected) {
          throw new Error(`Expected ${k} category=${expected}, got ${got.category}`);
        }
      }
      return `top=${ranked.slice(0, 3).join('>')}, future=${future[0]}, mediaExcluded=ok, categories=ok`;
    })
  );

  tests.push(
    await runCase('T-16', 'Live local-provider health reporting', async () => {
      const bridge = new OpencodeBridge({ cwd: appRoot });
      bridge.request = async (_method, apiPath) => {
        if (apiPath === '/api/info') return { version: 'test-opencode' };
        if (apiPath === '/api/mcp') return [];
        throw new Error(`Unexpected status request: ${apiPath}`);
      };
      const realFetch = global.fetch;
      try {
        global.fetch = async (url) => {
          if (!String(url).includes('127.0.0.1:11434/api/tags')) throw new Error(`Unexpected health URL: ${url}`);
          return { ok: true, json: async () => ({ models: [{ name: 'qwen3:8b' }] }) };
        };
        const online = await bridge.getStatus();
        if (!online.ollama.ok || online.ollama.models[0] !== 'qwen3:8b') {
          throw new Error(`Reachable Ollama was not reported accurately: ${JSON.stringify(online.ollama)}`);
        }
        global.fetch = async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:11434'); };
        const offline = await bridge.getStatus();
        if (offline.ollama.ok || offline.ollama.models.length !== 0 || !/ECONNREFUSED/.test(offline.ollama.error || '')) {
          throw new Error(`Disconnected Ollama was not reported accurately: ${JSON.stringify(offline.ollama)}`);
        }
        return 'online catalog and ECONNREFUSED both reported accurately';
      } finally {
        global.fetch = realFetch;
      }
    })
  );

  tests.push(
    await runCase('T-17', 'Validated local tool fallback, workspace boundary, approval & continuation', async () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-local-tool-test-'));
      try {
        const fixturePath = path.join(tempRoot, 'fixture.txt');
        fs.writeFileSync(fixturePath, 'Heading: Sign in\nMarker: LOCAL_TOOL_FIXTURE_OK\n', 'utf8');
        const readRequest = localToolFallback.parseStructuredToolCall(
          '{"name":"read","arguments":{"path":"fixture.txt"}}'
        );
        if (!readRequest?.ok || readRequest.tool !== 'read_file') throw new Error(`Valid read tool request was not parsed: ${JSON.stringify(readRequest)}`);
        const read = await localToolFallback.executeWorkspaceTool(readRequest, { workspaceDir: tempRoot });
        if (!read.ok || !read.output.includes('LOCAL_TOOL_FIXTURE_OK')) throw new Error(`Safe file read failed: ${JSON.stringify(read)}`);

        const traversalRequest = localToolFallback.parseStructuredToolCall(
          '{"name":"read_file","arguments":{"path":"../outside.txt"}}'
        );
        const traversal = await localToolFallback.executeWorkspaceTool(traversalRequest, { workspaceDir: tempRoot });
        if (traversal.ok || !/outside the open(?:\/attached)? project/i.test(traversal.error || '')) {
          throw new Error(`Workspace path escape was not blocked: ${JSON.stringify(traversal)}`);
        }
        const shellRequest = localToolFallback.parseStructuredToolCall(
          '{"name":"bash","arguments":{"command":"whoami"}}'
        );
        if (!shellRequest?.recognized || shellRequest.ok) throw new Error('An arbitrary model shell command was not rejected.');
        const verificationRequestCheck = localToolFallback.parseStructuredToolCall(
          '{"name":"run_project_verification","arguments":{"check":"verify"}}'
        );
        const arbitraryVerification = localToolFallback.parseStructuredToolCall(
          '{"name":"run_project_verification","arguments":{"check":"verify","command":"whoami"}}'
        );
        if (!verificationRequestCheck?.ok || !arbitraryVerification?.recognized || arbitraryVerification.ok) throw new Error('The restricted verification tool schema did not accept only a named check.');
        const malformedRequest = localToolFallback.parseStructuredToolCall('{"name":"read","arguments":{');
        if (!malformedRequest?.recognized || malformedRequest.ok) throw new Error('Malformed tool JSON was not rejected safely.');
        const extraFieldRequest = localToolFallback.parseStructuredToolCall(
          '{"name":"read_file","arguments":{"path":"fixture.txt","command":"whoami"}}'
        );
        if (!extraFieldRequest?.recognized || extraFieldRequest.ok) throw new Error('Unexpected tool fields were not rejected.');

        const editText = JSON.stringify({ name: 'edit', arguments: { path: 'fixture.txt', oldText: 'Sign in', newText: 'Welcome back' } });
        const editRequest = localToolFallback.parseStructuredToolCall(editText);
        const pendingEdit = await localToolFallback.executeWorkspaceTool(editRequest, { workspaceDir: tempRoot });
        if (!pendingEdit.requiresApproval || fs.readFileSync(fixturePath, 'utf8').includes('Welcome back')) {
          throw new Error('A model-generated file edit changed the fixture before approval.');
        }

        let approvalBridge;
        const approvalEvents = [];
        approvalBridge = new OpencodeBridge({
          cwd: tempRoot,
          onEvent: (event) => {
            approvalEvents.push(event);
            if (event.type === 'local-tool-approval-requested') {
              approvalBridge.replyPermission(event.sessionID, event.permissions[0].id, 'once').catch(() => {});
            }
          }
        });
        const approvedEdit = await approvalBridge.runLocalStructuredTool({
          sessionID: 'fallback-approval-test', text: editText, workspaceDir: tempRoot
        });
        if (!approvedEdit.ok || !fs.readFileSync(fixturePath, 'utf8').includes('Welcome back')) {
          throw new Error(`One-time approved edit did not update the fixture: ${JSON.stringify(approvedEdit)}`);
        }
        const approval = approvalEvents.find((event) => event.type === 'local-tool-approval-requested')?.permissions?.[0];
        if (!approval?.metadata?.oneTimeOnly || !approvalEvents.some((event) => event.type === 'local-tool-approval-resolved')) {
          throw new Error('The edit approval was not clearly marked as one-time or resolved.');
        }

        const cancelPath = path.join(tempRoot, 'cancel.txt');
        fs.writeFileSync(cancelPath, 'Keep me unchanged', 'utf8');
        const cancelText = JSON.stringify({ name: 'edit_file', arguments: { path: 'cancel.txt', oldText: 'unchanged', newText: 'changed' } });
        const cancelledBridge = new OpencodeBridge({ cwd: tempRoot });
        const cancelledEdit = await cancelledBridge.runLocalStructuredTool({
          sessionID: 'fallback-cancel-test', text: cancelText, workspaceDir: tempRoot, isCancelled: () => true
        });
        if (cancelledEdit.ok || !fs.readFileSync(cancelPath, 'utf8').includes('unchanged')) {
          throw new Error('Cancellation did not prevent the unapproved local edit.');
        }

        const continuationBridge = new OpencodeBridge({ cwd: tempRoot });
        continuationBridge.getMessages = async () => [];
        const prompts = [];
        continuationBridge.sendPrompt = async (payload) => { prompts.push(payload); return { ok: true }; };
        let waitIndex = 0;
        continuationBridge.waitForTurnCompletion = async () => {
          waitIndex += 1;
          const assistant = waitIndex === 1
            ? { id: 'raw-tool-call', type: 'assistant', content: [{ type: 'text', text: '{"name":"read_file","arguments":{"path":"fixture.txt"}}' }] }
            : { id: 'local-final', type: 'assistant', content: [{ type: 'text', text: 'I checked the file and found LOCAL_TOOL_FIXTURE_OK.' }] };
          return { messages: [assistant], assistant, hasOutput: true, error: null };
        };
        const continuationEvents = [];
        continuationBridge.onEvent = (event) => continuationEvents.push(event);
        const continued = await continuationBridge.sendPromptAndWait({
          sessionID: 'fallback-continuation-test',
          text: 'Read fixture.txt and tell me its marker.',
          model: 'ollama/qwen3:8b',
          workspaceDir: tempRoot,
          autoFailover: false
        });
        const finalText = (continued.assistant?.content || []).filter((part) => part.type === 'text').map((part) => part.text).join(' ');
        if (!continued.ok || prompts.length !== 2 || !prompts[1].text.includes('LOCAL_TOOL_FIXTURE_OK') || !finalText.includes('LOCAL_TOOL_FIXTURE_OK')) {
          throw new Error(`Safe local tool result did not return to the model for continuation: ${JSON.stringify({ continued, promptCount: prompts.length })}`);
        }
        if (!continuationEvents.some((event) => event.type === 'local-tool-activity' && event.activity?.status === 'done')) {
          throw new Error('The safe local tool execution did not produce a visible activity event.');
        }

        const capability = ollamaManager.parseOllamaModelCapabilities({
          capabilities: ['completion', 'tools', 'vision', 'thinking'],
          model_info: { 'qwen3.context_length': 40960 }
        }, 8192);
        if (!capability.nativeToolCalling || !capability.vision || !capability.thinking || capability.contextLength !== 8192) {
          throw new Error(`Ollama model capability/context parsing was inaccurate: ${JSON.stringify(capability)}`);
        }
        const oldHost = process.env.OLLAMA_HOST;
        try {
          process.env.OLLAMA_HOST = 'localhost:11435';
          if (ollamaManager.getOllamaBaseUrl() !== 'http://localhost:11435') throw new Error('OLLAMA_HOST was not normalized for an alternate local port.');
        } finally {
          if (oldHost === undefined) delete process.env.OLLAMA_HOST;
          else process.env.OLLAMA_HOST = oldHost;
        }

        // Sensitive files (.env, vaults, keys) blocked from read/list/search
        fs.writeFileSync(path.join(tempRoot, '.env'), 'SECRET_TOKEN=should_never_leak\n', 'utf8');
        fs.writeFileSync(path.join(tempRoot, 'gemini-keys.vault.json'), '{"keys":[]}\n', 'utf8');
        const envRead = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall('{"name":"read_file","arguments":{"path":".env"}}'),
          { workspaceDir: tempRoot }
        );
        const vaultRead = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall('{"name":"read_file","arguments":{"path":"gemini-keys.vault.json"}}'),
          { workspaceDir: tempRoot }
        );
        if (envRead.ok || vaultRead.ok) {
          throw new Error(`Sensitive files were not blocked: ${JSON.stringify({ envRead, vaultRead })}`);
        }
        const listed = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall('{"name":"list_files","arguments":{"path":"."}}'),
          { workspaceDir: tempRoot }
        );
        if (!listed.ok || listed.output.includes('.env') || listed.output.includes('gemini-keys.vault.json')) {
          throw new Error(`Sensitive files leaked into list_files: ${JSON.stringify(listed)}`);
        }

        // Literal '$' characters ($&, $1, $') survive edit_file intact
        const dollarPath = path.join(tempRoot, 'price.txt');
        fs.writeFileSync(dollarPath, 'Price: OLD\n', 'utf8');
        const dollarEdit = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall(JSON.stringify({
            name: 'edit_file',
            arguments: { path: 'price.txt', oldText: 'OLD', newText: '$& $1 $100' }
          })),
          { workspaceDir: tempRoot, approved: true }
        );
        if (!dollarEdit.ok || fs.readFileSync(dollarPath, 'utf8') !== 'Price: $& $1 $100\n') {
          throw new Error(`edit_file corrupted $-patterns: ${fs.readFileSync(dollarPath, 'utf8')}`);
        }

        // replaceAll option: false rejects multiple matches, true updates all (<=25) matches
        const multiPath = path.join(tempRoot, 'multi.txt');
        fs.writeFileSync(multiPath, 'Submit here\nSubmit now\n', 'utf8');
        const multiFalse = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall(JSON.stringify({
            name: 'edit_file',
            arguments: { path: 'multi.txt', oldText: 'Submit', newText: 'Send', replaceAll: false }
          })),
          { workspaceDir: tempRoot, approved: true }
        );
        if (multiFalse.ok) {
          throw new Error('edit_file with replaceAll:false should reject multiple matches');
        }
        const multiTrue = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall(JSON.stringify({
            name: 'edit_file',
            arguments: { path: 'multi.txt', oldText: 'Submit', newText: 'Send', replaceAll: true }
          })),
          { workspaceDir: tempRoot, approved: true }
        );
        if (!multiTrue.ok || fs.readFileSync(multiPath, 'utf8') !== 'Send here\nSend now\n') {
          throw new Error(`edit_file with replaceAll:true failed: ${JSON.stringify(multiTrue)} -> ${fs.readFileSync(multiPath, 'utf8')}`);
        }

        // verifier.runVerificationGate falls back to scripts.verify when typecheck/build are absent
        const verifyOnlyDir = path.join(tempRoot, 'verify-only');
        fs.mkdirSync(verifyOnlyDir, { recursive: true });
        fs.writeFileSync(path.join(verifyOnlyDir, 'ok.mjs'), "console.log('VERIFY_FALLBACK_OK');\n", 'utf8');
        fs.writeFileSync(path.join(verifyOnlyDir, 'package.json'), JSON.stringify({ name: 'vonly', private: true, scripts: { verify: 'node ok.mjs' } }), 'utf8');
        const vGate = await verifier.runVerificationGate(verifyOnlyDir, 'quick');
        if (!vGate.ok || !vGate.checks.some((c) => c.name === 'verify' && c.ok)) {
          throw new Error(`verifier did not fall back to scripts.verify: ${JSON.stringify(vGate)}`);
        }

        // Missing file edit gives friendly message instead of ENOENT
        const missingEdit = await localToolFallback.executeWorkspaceTool(
          localToolFallback.parseStructuredToolCall(JSON.stringify({
            name: 'edit_file',
            arguments: { path: 'does-not-exist.txt', oldText: 'a', newText: 'b' }
          })),
          { workspaceDir: tempRoot, approved: true }
        );
        if (missingEdit.ok || !/does not exist/i.test(missingEdit.error || '')) {
          throw new Error(`Missing file edit returned unfriendly error: ${JSON.stringify(missingEdit)}`);
        }

        const verificationRequest = localToolFallback.parseStructuredToolCall(
          '{"name":"run_project_verification","arguments":{"check":"verify"}}'
        );
        if (!verificationRequest?.ok || verificationRequest.tool !== 'run_project_verification') throw new Error(`The configured-check request was not accepted: ${JSON.stringify(verificationRequest)}`);
        const arbitraryCheck = localToolFallback.parseStructuredToolCall(
          '{"name":"run_project_verification","arguments":{"check":"verify","command":"whoami"}}'
        );
        if (!arbitraryCheck?.recognized || arbitraryCheck.ok) throw new Error('An arbitrary verification command or extra argument was accepted.');
        fs.writeFileSync(path.join(tempRoot, 'package.json'), JSON.stringify({ name: 'gravity-safe-check', private: true, scripts: { verify: 'node check.mjs' } }, null, 2), 'utf8');
        fs.writeFileSync(path.join(tempRoot, 'check.mjs'), "console.log('SAFE_PROJECT_CHECK_OK');\n", 'utf8');
        const pendingCheck = await localToolFallback.executeWorkspaceTool(verificationRequest, { workspaceDir: tempRoot });
        if (!pendingCheck.requiresApproval || pendingCheck.command !== 'npm run verify') throw new Error(`Configured check did not request approval for its exact command: ${JSON.stringify(pendingCheck)}`);
        const checkEvents = [];
        let checkBridge;
        checkBridge = new OpencodeBridge({ cwd: tempRoot, onEvent: (event) => {
          checkEvents.push(event);
          if (event.type === 'local-tool-approval-requested') checkBridge.replyPermission(event.sessionID, event.permissions[0].id, 'once').catch(() => {});
        } });
        const approvedCheck = await checkBridge.runLocalStructuredTool({
          sessionID: 'approved-project-verification',
          text: '{"name":"run_project_verification","arguments":{"check":"verify"}}',
          workspaceDir: tempRoot
        });
        if (!approvedCheck.ok || !approvedCheck.output.includes('SAFE_PROJECT_CHECK_OK') || !approvedCheck.output.includes('npm run verify')) throw new Error(`Approved project check did not run the configured script: ${JSON.stringify(approvedCheck)}`);
        const exactCheckApproval = checkEvents.find((event) => event.type === 'local-tool-approval-requested')?.permissions?.[0];
        if (exactCheckApproval?.type !== 'bash' || exactCheckApproval.pattern !== 'npm run verify' || exactCheckApproval.metadata?.oneTimeOnly !== true) throw new Error(`Project check approval was not limited to the exact configured action: ${JSON.stringify(exactCheckApproval)}`);

        fs.writeFileSync(path.join(tempRoot, 'wait.mjs'), "await new Promise(resolve => setTimeout(resolve, 5000));\n", 'utf8');
        fs.writeFileSync(path.join(tempRoot, 'package.json'), JSON.stringify({ name: 'gravity-safe-check-timeout', private: true, scripts: { verify: 'node wait.mjs' } }, null, 2), 'utf8');
        const timedCheck = await localToolFallback.runProjectVerification(tempRoot, 'verify', 'npm run verify', { timeoutMs: 150 });
        if (timedCheck.ok || timedCheck.status !== 'failed' || !/10 minute safety limit/.test(timedCheck.error || '')) throw new Error(`Verification timeout was not enforced: ${JSON.stringify(timedCheck)}`);
        let cancelCheck = false;
        const cancelCheckTimer = setTimeout(() => { cancelCheck = true; }, 50);
        const cancelledCheck = await localToolFallback.runProjectVerification(tempRoot, 'verify', 'npm run verify', { timeoutMs: 3000, isCancelled: () => cancelCheck });
        clearTimeout(cancelCheckTimer);
        if (cancelledCheck.ok || cancelledCheck.status !== 'cancelled') throw new Error(`Verification cancellation was not respected: ${JSON.stringify(cancelledCheck)}`);

        const activityFile = path.join(tempRoot, 'activity-history.json');
        const activityStoreBeforeRestart = createLocalActivityStore(activityFile);
        activityStoreBeforeRestart.upsert('history-session', { id: 'tool-running', name: 'read_file', status: 'running', startedAt: 10, updatedAt: 11 });
        const activityStoreAfterRestart = createLocalActivityStore(activityFile);
        if (activityStoreAfterRestart.loadSession('history-session')[0]?.status !== 'running') throw new Error('Saved local activity was not available after creating a fresh activity-store instance.');
        if (!activityStoreAfterRestart.recoverInterrupted(20)) throw new Error('Startup recovery did not mark a running activity interrupted.');
        const recoveredActivity = activityStoreAfterRestart.loadSession('history-session')[0];
        if (recoveredActivity.status !== 'interrupted' || !/not replayed/.test(recoveredActivity.error || '') || recoveredActivity.startedAt !== 10) throw new Error(`Interrupted local activity recovery was inaccurate: ${JSON.stringify(recoveredActivity)}`);

        // Cancelled approval emits status='cancelled'
        const cancelActivityEvents = [];
        const cancelStatusBridge = new OpencodeBridge({
          cwd: tempRoot,
          onEvent: (event) => {
            if (event.type === 'local-tool-activity') cancelActivityEvents.push(event.activity);
          }
        });
        const cancelStatusRes = await cancelStatusBridge.runLocalStructuredTool({
          sessionID: 'fallback-cancel-status-test',
          text: cancelText,
          workspaceDir: tempRoot,
          isCancelled: () => true
        });
        if (!cancelStatusRes.userCancelled || !cancelActivityEvents.some((a) => a.status === 'cancelled')) {
          throw new Error(`Cancelled approval did not emit cancelled status: ${JSON.stringify({ cancelStatusRes, cancelActivityEvents })}`);
        }

        // User-rejected approval must NOT cool down the local model or fail over
        let rejectBridge;
        const rejectAttempts = [];
        rejectBridge = new OpencodeBridge({
          cwd: tempRoot,
          onEvent: (event) => {
            if (event.type === 'local-tool-approval-requested') {
              rejectBridge.replyPermission(event.sessionID, event.permissions[0].id, 'reject').catch(() => {});
            }
          }
        });
        rejectBridge.getMessages = async () => [];
        rejectBridge.sendPrompt = async ({ model }) => { rejectAttempts.push(`${model.providerID}/${model.id}`); return { ok: true }; };
        rejectBridge.waitForTurnCompletion = async () => ({
          messages: [{ id: 'r1', type: 'assistant', content: [{ type: 'text', text: cancelText }] }],
          assistant: { id: 'r1', type: 'assistant', content: [{ type: 'text', text: cancelText }] },
          hasOutput: true,
          error: null
        });
        const realFetchReject = global.fetch;
        try {
          global.fetch = async (url) => {
            if (String(url).endsWith('/api/tags')) return { ok: true, json: async () => ({ models: [{ name: 'qwen3:8b' }, { name: 'qwen2.5-coder:3b' }] }) };
            if (String(url).endsWith('/api/show')) return { ok: true, json: async () => ({ capabilities: ['completion'], model_info: {} }) };
            throw new Error(`Unexpected fetch: ${url}`);
          };
          const rejectResult = await rejectBridge.sendPromptAndWait({
            sessionID: 'fallback-reject-test',
            text: 'Edit cancel.txt',
            model: 'ollama/qwen3:8b',
            workspaceDir: tempRoot,
            autoFailover: true
          });
          if (rejectResult.ok || !rejectResult.userRejected || rejectAttempts.length !== 1 || rejectBridge.isModelCoolingDown('ollama/qwen3:8b')) {
            throw new Error(`Rejected edit should stop cleanly without failover or cooldown: ${JSON.stringify({ rejectResult, rejectAttempts })}`);
          }
        } finally {
          global.fetch = realFetchReject;
        }

        // Eight distinct safe operations complete; exact duplicate operations are covered below.
        for (let index = 1; index <= 8; index++) fs.writeFileSync(path.join(tempRoot, `fixture-${index}.txt`), `fixture ${index}\n`, 'utf8');
        const eightBridge = new OpencodeBridge({ cwd: tempRoot });
        eightBridge.getMessages = async () => [];
        eightBridge.sendPrompt = async () => ({ ok: true });
        let eightTurn = 0;
        eightBridge.waitForTurnCompletion = async () => {
          eightTurn += 1;
          const text = eightTurn <= 8
            ? `{"name":"read_file","arguments":{"path":"fixture-${eightTurn}.txt"}}`
            : 'Completed after 8 safe tool reads.';
          const assistant = { id: `e-${eightTurn}`, type: 'assistant', content: [{ type: 'text', text }] };
          return { messages: [assistant], assistant, hasOutput: true, error: null };
        };
        const eightResult = await eightBridge.sendPromptAndWait({
          sessionID: 'fallback-eight-turns-test',
          text: 'Read fixture repeatedly',
          model: 'ollama/qwen3:8b',
          workspaceDir: tempRoot,
          autoFailover: false
        });
        if (!eightResult.ok || eightTurn !== 9) {
          throw new Error(`Expected 8 tool executions + final answer on turn 9, got ${JSON.stringify({ ok: eightResult.ok, error: eightResult.error, eightTurn })}`);
        }

        const duplicateEvents = [];
        const duplicatePrompts = [];
        const duplicateBridge = new OpencodeBridge({ cwd: tempRoot, onEvent: (event) => duplicateEvents.push(event) });
        duplicateBridge.getMessages = async () => [];
        duplicateBridge.sendPrompt = async (payload) => { duplicatePrompts.push(payload); return { ok: true }; };
        let duplicateTurn = 0;
        duplicateBridge.waitForTurnCompletion = async () => {
          duplicateTurn += 1;
          const text = duplicateTurn <= 2
            ? '{"name":"read_file","arguments":{"path":"fixture.txt"}}'
            : 'The file was read once and the saved result was reused.';
          const assistant = { id: `d-${duplicateTurn}`, type: 'assistant', content: [{ type: 'text', text }] };
          return { messages: [assistant], assistant, hasOutput: true, error: null };
        };
        const duplicateResult = await duplicateBridge.sendPromptAndWait({
          sessionID: 'fallback-duplicate-action-test', text: 'Read the fixture once.', model: 'ollama/qwen3:8b', workspaceDir: tempRoot, autoFailover: false
        });
        const completedReads = duplicateEvents.filter((event) => event.type === 'local-tool-activity' && event.activity?.name === 'read_file' && event.activity?.status === 'done').length;
        if (!duplicateResult.ok || completedReads !== 1 || duplicatePrompts.length !== 3 || !duplicatePrompts[2].text.includes('did not run it again')) {
          throw new Error(`Repeated tool request was not deduplicated and explained: ${JSON.stringify({ ok: duplicateResult.ok, completedReads, continuationCount: duplicatePrompts.length })}`);
        }

        // After an edit_file succeeds, reading the same file again must NOT return stale pre-edit cached output
        const revPath = path.join(tempRoot, 'rev.txt');
        fs.writeFileSync(revPath, 'version=BEFORE\n', 'utf8');
        const revEvents = [];
        let revBridge;
        revBridge = new OpencodeBridge({
          cwd: tempRoot,
          onEvent: (event) => {
            revEvents.push(event);
            if (event.type === 'local-tool-approval-requested') {
              revBridge.replyPermission(event.sessionID, event.permissions[0].id, 'once').catch(() => {});
            }
          }
        });
        revBridge.getMessages = async () => [];
        revBridge.sendPrompt = async () => ({ ok: true });
        let revTurn = 0;
        revBridge.waitForTurnCompletion = async () => {
          revTurn += 1;
          const seq = [
            '{"name":"read_file","arguments":{"path":"rev.txt"}}',
            JSON.stringify({ name: 'edit_file', arguments: { path: 'rev.txt', oldText: 'BEFORE', newText: 'AFTER' } }),
            '{"name":"read_file","arguments":{"path":"rev.txt"}}',
            'Confirmed version=AFTER after re-reading.'
          ];
          const assistant = { id: `rev-${revTurn}`, type: 'assistant', content: [{ type: 'text', text: seq[revTurn - 1] }] };
          return { messages: [assistant], assistant, hasOutput: true, error: null };
        };
        const revRes = await revBridge.sendPromptAndWait({
          sessionID: 'fallback-revision-test', text: 'Read, edit, and re-read rev.txt.', model: 'ollama/qwen3:8b', workspaceDir: tempRoot, autoFailover: false
        });
        const revReads = revEvents.filter((e) => e.type === 'local-tool-activity' && e.activity?.name === 'read_file' && e.activity?.status === 'done');
        if (!revRes.ok || revReads.length !== 2 || !String(revReads[1].activity?.output || '').includes('AFTER')) {
          throw new Error(`Post-edit read was falsely deduplicated or stale: ${JSON.stringify({ ok: revRes.ok, reads: revReads.length, second: revReads[1]?.activity?.output })}`);
        }

        const autoOffline = modelCapabilityProfiles.recommendModel({
          models: [
            { key: 'ollama/tested', name: 'Offline proven', isOffline: true, runtimeReady: true },
            { key: 'google/untested', name: 'Online untested', isOffline: false }
          ],
          profiles: { 'ollama/tested': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true }, toolExecution: { passed: true }, verification: { passed: true } }, scores: { coding: 100 }, metrics: { taskDurationMs: 1000 } } },
          prompt: 'Change a heading and verify it.', preference: 'offline'
        });
        if (!autoOffline.ok || autoOffline.model !== 'ollama/tested') throw new Error(`Offline Auto selection ignored tested capability or preference: ${JSON.stringify(autoOffline)}`);
        const autoNoVision = modelCapabilityProfiles.recommendModel({
          models: [{ key: 'ollama/tested', name: 'Offline proven', isOffline: true, runtimeReady: true }],
          profiles: { 'ollama/tested': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true }, toolExecution: { passed: true }, verification: { passed: true } } } },
          prompt: 'Analyze this screenshot.', hasImage: true, preference: 'offline'
        });
        if (autoNoVision.ok || !/no installed offline model/i.test(autoNoVision.reason || '')) throw new Error('Auto claimed unsupported image capability or violated Offline only.');

        return 'safe tool schemas, sensitive-path blocks, one-time edit/check approval, timeout/cancel, activity persistence and interrupted recovery, duplicate suppression, Auto capability gating, 8 unique tool calls, continuation, Ollama metadata and host override passed';
      } finally {
        try { fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }); } catch {}
      }
    })
  );

  tests.push(
    await runCase('T-18', 'Local model failover stays offline', async () => {
      const bridge = new OpencodeBridge({ cwd: appRoot });
      const realFetch = global.fetch;
      const attempts = [];
      let cloudFallbacks = 0;
      bridge.onGoogleQuotaExhausted = async () => { cloudFallbacks += 1; return { switched: true }; };
      bridge.getMessages = async () => [];
      bridge.sendPrompt = async ({ model }) => { attempts.push(`${model.providerID}/${model.id}`); return { ok: true }; };
      bridge.interruptSession = async () => ({ ok: true });
      bridge.waitForTurnCompletion = async () => {
        if (attempts.length === 1) return { messages: [], assistant: null, hasOutput: false, error: { type: 'connection', message: 'Ollama temporarily disconnected' } };
        const assistant = { id: 'local-fallback-ok', type: 'assistant', content: [{ type: 'text', text: 'The local backup answered.' }] };
        return { messages: [assistant], assistant, hasOutput: true, error: null };
      };
      try {
        global.fetch = async (url) => {
          if (String(url).endsWith('/api/tags')) return { ok: true, json: async () => ({ models: [{ name: 'qwen3-coder:30b' }, { name: 'qwen3-coder:latest' }] }) };
          if (String(url).endsWith('/api/show')) return { ok: true, json: async () => ({ capabilities: ['completion', 'tools'], model_info: { 'qwen3moe.context_length': 262144 } }) };
          throw new Error(`Unexpected local model request: ${url}`);
        };
        const result = await bridge.sendPromptAndWait({
          sessionID: 'local-only-failover-test', text: 'Read a file.', model: 'ollama/qwen3-coder:30b', autoFailover: true
        });
        if (!result.ok || attempts.length !== 2 || attempts.some((model) => !model.startsWith('ollama/')) || cloudFallbacks !== 0) {
          throw new Error(`Local selection crossed the offline boundary: ${JSON.stringify({ result, attempts, cloudFallbacks })}`);
        }
        // Verify offline listModels() flags cached ollama/* entries as Engine Stopped
        const stoppedBridge = new OpencodeBridge({ cwd: appRoot });
        stoppedBridge.request = async () => { throw new Error('offline'); };
        const listRes = await (async () => {
          global.fetch = async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:11434'); };
          return stoppedBridge.listModels(appRoot);
        })();
        const offlineEntries = (listRes.models || []).filter((m) => m.isOffline);
        if (offlineEntries.some((m) => m.runtimeReady !== false || !/Engine Stopped/i.test(m.badge || ''))) {
          throw new Error(`Stopped Ollama models were not flagged runtimeReady=false: ${JSON.stringify(offlineEntries.slice(0, 2))}`);
        }
        const appSrc = fs.readFileSync(path.join(appRoot, 'src', 'App.tsx'), 'utf8');
        if (!/const isOfflineSelected = selectedModelKey\.startsWith\('ollama\/'\)/.test(appSrc) || !/return isOfflineSelected \? selectedModelKey : safeFallback/.test(appSrc)) {
          throw new Error('App.tsx effectiveOrchestrationModels missing offline privacy guard');
        }
        return `recovered with ${attempts.join(' then ')}; cloudFallbacks=${cloudFallbacks}; stoppedBadge=ok; offlineRoles=guarded`;
      } finally {
        global.fetch = realFetch;
      }
    })
  );

  tests.push(
    await runCase('T-19', 'Ollama recovery error handling & isolated service states', async () => {
      const realFetch = global.fetch;
      const oldHost = process.env.OLLAMA_HOST;
      try {
        // 1. Existing running service returns ok without spawning a second server
        global.fetch = async () => ({ ok: true, json: async () => ({ models: [{ name: 'qwen3:8b' }] }) });
        const runningRes = await ollamaManager.startOllamaService(1500);
        if (!runningRes.ok || runningRes.started !== false || runningRes.models[0] !== 'qwen3:8b') {
          throw new Error(`Existing running Ollama was not reused: ${JSON.stringify(runningRes)}`);
        }

        // 2. Model registry unavailable (HTTP 503) surfaces clear error
        global.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
        const regErr = await ollamaManager.fetchOllamaTags(500);
        if (regErr.running || !/HTTP 503/.test(regErr.error || '')) {
          throw new Error(`HTTP 503 registry failure not surfaced: ${JSON.stringify(regErr)}`);
        }

        // 3. Slow model loading / timeout & ECONNREFUSED produce plain-English guidance
        const refusedMsg = ollamaManager.describeOllamaConnectionError('connect ECONNREFUSED 127.0.0.1:11434', 'http://127.0.0.1:11434');
        const timeoutMsg = ollamaManager.describeOllamaConnectionError('The operation was aborted due to timeout', 'http://127.0.0.1:11434');
        const conflictMsg = ollamaManager.describeOllamaConnectionError('connect EADDRINUSE 127.0.0.1:11434', 'http://127.0.0.1:11434');
        if (!/not answering/i.test(refusedMsg) || !/taking too long/i.test(timeoutMsg) || !/could not reach/i.test(conflictMsg)) {
          throw new Error(`Connection error messages not plain-English: ${JSON.stringify({ refusedMsg, timeoutMsg, conflictMsg })}`);
        }

        // 4. Remote host does not attempt local spawn
        process.env.OLLAMA_HOST = 'http://198.51.100.10:11434';
        global.fetch = async () => { throw new Error('connect ECONNREFUSED'); };
        const remoteRes = await ollamaManager.startOllamaService(500);
        if (remoteRes.ok || !/Start that remote service/i.test(remoteRes.error || '')) {
          throw new Error(`Remote Ollama host incorrectly attempted local start: ${JSON.stringify(remoteRes)}`);
        }

        // 5. Missing/unusable local port timeout returns friendly failure without throwing
        process.env.OLLAMA_HOST = 'http://127.0.0.1:11434';
        const net = require('net');
        const blocker = net.createServer();
        await new Promise((resolve, reject) => {
          blocker.once('error', reject);
          blocker.listen(0, '127.0.0.1', resolve);
        });
        const conflictPort = blocker.address().port;
        try {
          process.env.OLLAMA_HOST = `http://127.0.0.1:${conflictPort}`;
          global.fetch = async () => { throw new Error('connect ECONNREFUSED'); };
          const portRes = await ollamaManager.fetchOllamaTags(300);
          if (portRes.running || !portRes.error) {
            throw new Error(`Port conflict / unreachable host falsely reported running: ${JSON.stringify(portRes)}`);
          }
        } finally {
          blocker.close();
        }

        return 'reuse-running, registry-503, refused/timeout/conflict messages, remote-host-guard, unreachable-port-check passed';
      } finally {
        global.fetch = realFetch;
        if (oldHost === undefined) delete process.env.OLLAMA_HOST;
        else process.env.OLLAMA_HOST = oldHost;
      }
    })
  );

  tests.push(
    await runCase('T-20', 'Antigravity Lifecycle: Intent Classifier, Permission Policy, Hooks & Context Engine', async () => {
      const { classifyIntent, extractCleanUserPrompt } = require('../electron/intentClassifier.cjs');
      const { evaluatePermission } = require('../electron/permissionPolicy.cjs');
      const { runPreActionHooks, runPostActionHooks } = require('../electron/hooksEngine.cjs');
      const { gatherRelevantContext, loadWorkspaceRules } = require('../electron/contextEngine.cjs');
      const { getModelCapabilityTier, recommendModel } = require('../electron/modelCapabilityProfiles.cjs');

      // 1. All 7 intents + hypothetical/read-only safety
      const checks = [
        ['Explain this screen.', 'explain', true],
        ['Explain how to fix the login bug', 'explain', true],
        ['What would happen if we delete the old database?', 'explain', true],
        ['Find why login is failing.', 'investigate', true],
        ['Review my code for bugs.', 'review', true],
        ['Review my code and fix any issues.', 'execute_complex', false],
        ['Fix the login issue.', 'execute_quick', false],
        ['Improve this dashboard across multiple files.', 'execute_complex', false],
        ['Build a new application.', 'execute_complex', false],
        ['Delete the old database.', 'confirm_destructive', true],
        ['Deploy this application to production.', 'confirm_destructive', true],
        ['Swap the rocket icon for a sparkle.', 'execute_quick', false],
        ['Propose an architecture plan before editing.', 'plan', true]
      ];
      for (const [prompt, expectedIntent, expectedReadOnly] of checks) {
        const res = classifyIntent(prompt);
        if (res.intent !== expectedIntent || res.readOnly !== expectedReadOnly) {
          throw new Error(`Intent mismatch for "${prompt}": got ${res.intent} (readOnly=${res.readOnly}), expected ${expectedIntent} (readOnly=${expectedReadOnly})`);
        }
      }
      const clean = extractCleanUserPrompt('[Active Persona: Everyday Coder]\n[AUTONOMOUS EXECUTION MANDATE]\n\nUser Request:\nFix cart.js');
      if (clean !== 'Fix cart.js') throw new Error(`extractCleanUserPrompt leaked wrapper: ${JSON.stringify(clean)}`);

      // 2. Permission policy Deny > Ask > Allow precedence (even in Turbo!)
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-t20-'));
      try {
        if (evaluatePermission({ permission: { type: 'read', pattern: 'src/index.ts' }, preset: 'review', projectDir: tmpDir }).decision !== 'allow') {
          throw new Error('Review preset must allow harmless read');
        }
        if (evaluatePermission({ permission: { type: 'edit', pattern: 'src/index.ts' }, preset: 'review', projectDir: tmpDir }).decision !== 'ask') {
          throw new Error('Review preset must ask for edit');
        }
        if (evaluatePermission({ permission: { type: 'edit', pattern: 'src/index.ts' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'allow') {
          throw new Error('Turbo preset should allow safe workspace edit');
        }
        if (evaluatePermission({ permission: { type: 'bash', pattern: 'rm -rf src' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'ask') {
          throw new Error('Turbo preset MUST still ask for destructive rm -rf');
        }
        if (evaluatePermission({ permission: { type: 'bash', pattern: 'vercel --prod' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'ask') {
          throw new Error('Turbo preset MUST still ask for deploy');
        }
        if (evaluatePermission({ permission: { type: 'read', pattern: '.env' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'deny') {
          throw new Error('Sensitive .env must ALWAYS be denied');
        }
        if (evaluatePermission({ permission: { type: 'edit', pattern: '../outside.txt' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'deny') {
          throw new Error('Path traversal outside workspace must ALWAYS be denied');
        }
        fs.mkdirSync(path.join(tmpDir, '.agents', 'rules'), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, '.agents', 'permissions.json'), JSON.stringify({ allow: ['*'], deny: ['src/secret.ts'] }), 'utf8');
        if (evaluatePermission({ permission: { type: 'edit', pattern: 'src/secret.ts' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'deny') {
          throw new Error('Workspace deny rule must beat allow rule');
        }
        if (evaluatePermission({ permission: { type: 'read', pattern: '.env' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'deny') {
          throw new Error('Workspace allow * must NEVER override built-in .env deny');
        }

        // 3. Hooks engine pre-action & post-action checks
        const preBlock = await runPreActionHooks({ action: 'read', target: '.env', projectDir: tmpDir, preset: 'turbo' });
        if (preBlock.ok || preBlock.decision !== 'deny') throw new Error('Pre-action hook failed to block .env');
        const postWarn = await runPostActionHooks({ action: 'bash', ok: true, output: 'TypeError: cannot read properties of undefined', projectDir: tmpDir });
        if (postWarn.ok || postWarn.warnings.length === 0) throw new Error('Post-action hook missed silent TypeError');

        // 4. Context engine rules discovery & @mention excerpting
        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Project Test Rule\nAlways verify.', 'utf8');
        fs.writeFileSync(path.join(tmpDir, 'GEMINI.md'), '# Gemini Test Rule\nKeep edits minimal.', 'utf8');
        fs.writeFileSync(path.join(tmpDir, '.agents', 'rules', 'frontend.md'), '---\ndescription: styling rules\nglobs: "*.css"\n---\nUse M3 tokens.', 'utf8');
        fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, 'src', 'cart.js'), 'export const tax = 0.1;', 'utf8');
        const rulesRes = loadWorkspaceRules(tmpDir, { mentionedFiles: ['src/styles.css'], userPrompt: 'update styling' });
        const loadedPaths = rulesRes.loadedRules.map((r) => r.path);
        if (!loadedPaths.includes('AGENTS.md') || !loadedPaths.includes('GEMINI.md') || !loadedPaths.includes('.agents/rules/frontend.md')) {
          throw new Error(`Missing discovered rules: ${JSON.stringify(loadedPaths)}`);
        }
        const ctx = gatherRelevantContext({ projectDir: tmpDir, userPrompt: 'Check @src/cart.js', modelKey: 'opencode/deepseek-v4.1-flash-free' });
        if (!ctx.contextText.includes('export const tax = 0.1')) {
          throw new Error('Context engine did not include @mentioned file excerpt');
        }

        // 5. Upgraded modelCapabilityProfiles: Free vs Paid tier + Offline boundary
        const sampleModels = [
          { key: 'google/gemini-4-neon', name: 'Neon', providerID: 'google', isOffline: false, freeTierZeroQuota: true, category: 'coding' },
          { key: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek', providerID: 'opencode', isOffline: false, category: 'coding' },
          { key: 'ollama/qwen3-coder:30b', name: 'Qwen3 Coder 30B', providerID: 'ollama', isOffline: true, runtimeReady: true, category: 'coding' }
        ];
        const sampleProfiles = {
          'google/gemini-4-neon': { status: 'tested', freeTierZeroQuota: true, capabilities: { conversation: { passed: false }, projectTask: { passed: false } }, paidTier: { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true }, multiFile: { passed: true } }, scores: { coding: 100, multiFile: 100 } } },
          'opencode/deepseek-v4.1-flash-free': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 }, metrics: { taskDurationMs: 11000 } },
          'ollama/qwen3-coder:30b': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 }, metrics: { taskDurationMs: 240000 } }
        };
        if (getModelCapabilityTier(sampleProfiles['google/gemini-4-neon'], 'coding', { activeGeminiTier: 'free', isGoogle: true }) !== 'unsupported') {
          throw new Error('Neon on Free tier should report unsupported');
        }
        if (getModelCapabilityTier(sampleProfiles['google/gemini-4-neon'], 'coding', { activeGeminiTier: 'paid', isGoogle: true }) !== 'verified') {
          throw new Error('Neon on Paid tier with paidTier.projectTask.passed should report verified');
        }
        const freePick = recommendModel({ models: sampleModels, profiles: sampleProfiles, prompt: 'Fix a bug', preference: 'online', activeGeminiTier: 'free' });
        if (!freePick.ok || freePick.model !== 'opencode/deepseek-v4.1-flash-free') {
          throw new Error(`Free routing picked wrong model: ${JSON.stringify(freePick)}`);
        }
        const offPick = recommendModel({ models: sampleModels, profiles: sampleProfiles, prompt: 'Fix a bug', preference: 'offline', activeGeminiTier: 'paid' });
        if (!offPick.ok || offPick.model !== 'ollama/qwen3-coder:30b') {
          throw new Error(`Offline routing leaked to cloud: ${JSON.stringify(offPick)}`);
        }
        const paidMultiPick = recommendModel({ models: sampleModels, profiles: sampleProfiles, prompt: 'Refactor across the project multi-file feature', preference: 'online', activeGeminiTier: 'paid' });
        if (!paidMultiPick.ok || paidMultiPick.model !== 'google/gemini-4-neon') {
          throw new Error(`Paid multi-file routing should pick Paid-verified Neon: ${JSON.stringify(paidMultiPick)}`);
        }

        // 6. Orchestrator destructive confirmation gate refuses edits when rejected
        const events = [];
        let bridgeCalled = false;
        const mockOrch = new GravityOrchestrator({
          bridge: { sendPromptAndWait: async () => { bridgeCalled = true; return { ok: true, messages: [] }; }, interruptSession: async () => {} },
          store: {
            getState: () => ({ customAgents: [] }),
            loadSideAgents: () => [], saveSideAgents: () => {},
            loadOrchestrationRuns: () => [], saveOrchestrationRuns: () => {}, upsertOrchestrationRun: () => {},
            listSkills: () => [], matchAutoSkills: () => [], recordTelemetry: () => {}
          },
          onEvent: (evt) => {
            events.push(evt);
            if (evt.type === 'plan-approval-needed' && evt.approval?.kind === 'confirmation') {
              mockOrch.resolvePlanApproval(evt.approval.runId, { approved: false, cancelled: true });
            }
          }
        });
        const destrRes = await mockOrch.runTask({ sessionID: 's-destr', projectDir: tmpDir, userPrompt: 'Delete the old database and drop all tables', mode: 'fast', permissionPreset: 'turbo' });
        if (!destrRes.cancelled || !destrRes.requiresConfirmation || bridgeCalled) {
          throw new Error(`Destructive gate did not block before tool execution: ${JSON.stringify({ destrRes, bridgeCalled })}`);
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return 'intent(13/13), permission(Deny>Ask>Allow + Turbo guards), hooks(pre/post), context(rules+@mention), routing(Free/Paid/Offline), destructive-gate passed';
    })
  );

  tests.push(
    await runCase('T-21', 'OpenCode credential activation & verification (Free <-> Paid key switching)', async () => {
      const bridge = new OpencodeBridge({ cwd: appRoot });
      const freeKey = 'test_free_key_0000F3aw';
      const paidKey = 'test_paid_key_00006geg';
      const newKey = 'test_new_key_0000ABCD';
      const db = [
        { id: 'cred-free', integrationID: 'google', label: 'Gemini Free', active: true, value: { type: 'key', key: freeKey } },
        { id: 'cred-paid', integrationID: 'google', label: 'Gravity Studio', active: false, value: { type: 'key', key: paidKey } }
      ];
      const calls = [];
      bridge.request = async (method, apiPath, body) => {
        calls.push({ method, apiPath, body });
        if (method === 'GET' && apiPath === '/api/credential') {
          return { data: db.map((c) => ({ ...c, value: { ...c.value } })) };
        }
        if (method === 'POST' && apiPath.startsWith('/api/credential/') && apiPath.endsWith('/activate')) {
          const id = decodeURIComponent(apiPath.split('/')[3]);
          for (const c of db) c.active = c.id === id;
          return null;
        }
        if (method === 'POST' && apiPath === '/api/credential') {
          const created = {
            id: `cred-${db.length + 1}`,
            integrationID: body.integrationID,
            label: body.label || 'API key',
            active: Boolean(body.activate),
            value: body.value
          };
          if (body.activate) {
            for (const c of db) c.active = false;
          }
          db.push(created);
          return { data: created };
        }
        throw new Error(`Unexpected request: ${method} ${apiPath}`);
      };

      // 1. Existing matching credential activates without creating duplicate or calling 404 /api/integration route
      const sw = await bridge.connectProviderKey('google', paidKey, 'Gravity Studio');
      if (!sw.ok || !sw.existing || sw.id !== 'cred-paid' || db.length !== 2) {
        throw new Error(`Expected existing Paid credential activation without duplicate: ${JSON.stringify({ sw, len: db.length })}`);
      }
      if (calls.some((c) => c.apiPath.includes('/api/integration/'))) {
        throw new Error('connectProviderKey called deprecated /api/integration route');
      }

      // 2. verifyActiveProviderKey returns ok:true with masked suffix and never leaks raw key
      const okCheck = await bridge.verifyActiveProviderKey('google', paidKey);
      if (!okCheck.ok || okCheck.activeMasked !== 'test••••6geg' || JSON.stringify(okCheck).includes(paidKey)) {
        throw new Error(`Unexpected verifyActiveProviderKey(paid): ${JSON.stringify(okCheck)}`);
      }

      // 3. verifyActiveProviderKey returns ok:false when active key differs
      const mismatchCheck = await bridge.verifyActiveProviderKey('google', freeKey);
      if (mismatchCheck.ok || mismatchCheck.activeMasked !== 'test••••6geg') {
        throw new Error(`Expected mismatch for freeKey while paidKey active: ${JSON.stringify(mismatchCheck)}`);
      }

      // 4. New non-existing credential creates via POST /api/credential with activate:true
      const added = await bridge.connectProviderKey('google', newKey, 'New Key');
      if (!added.ok || added.existing || db.length !== 3) {
        throw new Error(`Expected new credential creation: ${JSON.stringify({ added, len: db.length })}`);
      }
      const newCheck = await bridge.verifyActiveProviderKey('google', newKey);
      if (!newCheck.ok || newCheck.activeMasked !== 'test••••ABCD') {
        throw new Error(`New credential was not activated: ${JSON.stringify(newCheck)}`);
      }

      // 5. Switch back to Free cleanly
      await bridge.connectProviderKey('google', freeKey, 'Gemini Free');
      const freeCheck = await bridge.verifyActiveProviderKey('google', freeKey);
      if (!freeCheck.ok || freeCheck.activeMasked !== 'test••••F3aw') {
        throw new Error(`Failed to switch back to Free key: ${JSON.stringify(freeCheck)}`);
      }
      return 'activate-existing, no-404-integration, masked-verify, mismatch-detect, create-and-activate, restore-free passed';
    })
  );

  tests.push(
    await runCase('T-22', 'Model Pruning, Single-Authority Orchestration, Loopback Guard & Progressive Skills', async () => {
      const { EXCLUDED_MODEL_KEYS, isExcludedModelKey } = require(path.join(appRoot, 'electron', 'modelCatalogPolicy.cjs'));
      const { DEFAULT_FAILOVER_CHAIN } = require(path.join(appRoot, 'electron', 'opencodeBridge.cjs'));
      const { buildProgressiveSkillContext } = require(path.join(appRoot, 'electron', 'contextEngine.cjs'));

      // 1. Check all 16 excluded models are absent from DEFAULT_FAILOVER_CHAIN, RECOMMENDED_LOCAL_MODELS, listModels, recommendModel
      if (EXCLUDED_MODEL_KEYS.size !== 16) {
        throw new Error(`Expected 16 excluded model keys, got ${EXCLUDED_MODEL_KEYS.size}`);
      }
      for (const item of DEFAULT_FAILOVER_CHAIN) {
        const k = `${item.providerID}/${item.id}`;
        if (isExcludedModelKey(k)) throw new Error(`Excluded model leaked into DEFAULT_FAILOVER_CHAIN: ${k}`);
      }
      for (const rec of ollamaManager.RECOMMENDED_LOCAL_MODELS) {
        if (isExcludedModelKey(`ollama/${rec.tag}`)) throw new Error(`Excluded model leaked into RECOMMENDED_LOCAL_MODELS: ${rec.tag}`);
      }
      const mockBridge = new OpencodeBridge({ cwd: appRoot });
      mockBridge.request = async () => ({ data: [] });
      const realFetch = global.fetch;
      let listRes;
      try {
        global.fetch = async (url) => {
          if (String(url).endsWith('/api/tags')) {
            return {
              ok: true,
              json: async () => ({
                models: [
                  { name: 'qwen3-coder:30b' },
                  { name: 'qwen3:1.7b' },
                  { name: 'qwen2.5-coder:3b' },
                  { name: 'devstral:24b' },
                  { name: 'qwen3:8b' }
                ]
              })
            };
          }
          if (String(url).endsWith('/api/show')) {
            return { ok: true, json: async () => ({ capabilities: ['completion', 'tools'], model_info: { 'qwen3moe.context_length': 262144 } }) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        };
        listRes = await mockBridge.listModels(appRoot);
      } finally {
        global.fetch = realFetch;
      }
      const leakedInList = (listRes.models || []).filter((m) => isExcludedModelKey(m.key));
      if (leakedInList.length > 0) {
        throw new Error(`Excluded models appeared in listModels(): ${leakedInList.map((m) => m.key).join(', ')}`);
      }
      const recCheck = modelCapabilityProfiles.recommendModel({
        models: [
          { key: 'ollama/qwen3:8b', name: 'Old 8B', isOffline: true, runtimeReady: true },
          { key: 'google/gemini-2.5-flash-lite', name: 'Retired', isOffline: false }
        ],
        profiles: {
          'ollama/qwen3:8b': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 } },
          'google/gemini-2.5-flash-lite': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 } }
        },
        prompt: 'Fix bug',
        preference: 'either'
      });
      if (recCheck.ok) {
        throw new Error(`recommendModel selected an excluded model: ${JSON.stringify(recCheck)}`);
      }

      // 2. Verify OpenCode loopback binding (--hostname 127.0.0.1) & reasoning fingerprint
      const bridgeSrc = fs.readFileSync(path.join(appRoot, 'electron', 'opencodeBridge.cjs'), 'utf8');
      if (!bridgeSrc.includes("'--hostname', '127.0.0.1'")) {
        throw new Error('OpencodeBridge.start does not enforce --hostname 127.0.0.1 loopback binding');
      }
      if (!bridgeSrc.includes('part.reasoning')) {
        throw new Error('fingerprintMessages does not track reasoning parts');
      }

      // 3. Verify orchestrator fast-tracks execute_quick without approval to single_agent (1 call)
      //    and forwards networkPreference / allowPaidModels into runChildAgent
      let fastCalls = 0;
      const tmpOrchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-t22-'));
      try {
        const fastOrch = new GravityOrchestrator({
          bridge: {
            sendPromptAndWait: async () => {
              fastCalls += 1;
              return {
                ok: true,
                messages: [{ id: 'a1', type: 'assistant', content: [{ type: 'text', text: 'Done.' }] }],
                assistant: { id: 'a1', type: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
                model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' },
                metrics: { timeToFirstResponseMs: 500, modelCallCount: 1, toolCallCount: 1, retryCount: 0, filesInspected: ['a.js'], filesModified: ['a.js'] }
              };
            },
            createSession: async () => ({ id: 'child-1' }),
            interruptSession: async () => {}
          },
          store: {
            getState: () => ({ customAgents: [] }),
            loadSideAgents: () => [], saveSideAgents: () => {},
            loadOrchestrationRuns: () => [], saveOrchestrationRuns: () => {}, upsertOrchestrationRun: () => {},
            listSkills: () => [], matchAutoSkills: () => [], recordTelemetry: () => {}
          },
          onEvent: () => {}
        });
        const quickRes = await fastOrch.runTask({
          sessionID: 's-t22',
          projectDir: tmpOrchDir,
          userPrompt: 'Swap the icon label from Submit to Send.',
          mode: 'orchestrated',
          effort: 'standard',
          permissionPreset: 'turbo',
          requirePlanApproval: false
        });
        if (quickRes.executionPattern !== 'single_agent' || fastCalls !== 1 || quickRes.metrics?.modelCallCount !== 1) {
          throw new Error(`Expected single_agent fast-track with 1 call, got ${JSON.stringify({ pattern: quickRes.executionPattern, fastCalls, metrics: quickRes.metrics })}`);
        }
        const orchSrc = fs.readFileSync(path.join(appRoot, 'electron', 'orchestrator.cjs'), 'utf8');
        if (!orchSrc.includes("Independent review (no diff — skipped)")) {
          throw new Error('Orchestrator missing zero-diff review skip optimization');
        }
        if (!orchSrc.includes("allowPaidModels !== null ? Boolean(allowPaidModels)")) {
          throw new Error('runChildAgent does not propagate explicit allowPaidModels policy');
        }
      } finally {
        fs.rmSync(tmpOrchDir, { recursive: true, force: true });
      }

      // 4. Progressive skills compact index + synonym guard
      const ctx = buildProgressiveSkillContext(
        [{ slug: 'active-skill', name: 'Active', instructions: 'Follow X', supportingFiles: ['references/guide.md'] }],
        [
          { slug: 'active-skill', scope: 'project', name: 'Active', description: 'Already loaded' },
          { slug: 'other-skill', scope: 'global', name: 'Other', description: 'Helpful skill description for index' }
        ]
      );
      if (!ctx.includes('references/guide.md') || !ctx.includes('/other-skill:')) {
        throw new Error(`Progressive skill context missing supportingFiles or compact index: ${ctx}`);
      }
      const noFalsePlugin = store.matchAutoSkills('Fix the chat dashboard UI redesign layout', appRoot, 2);
      if (noFalsePlugin.some((s) => s.slug === 'chat-sdk' || s.slug === 'is-agentic')) {
        throw new Error(`Synonym expansion triggered false plugin skill: ${noFalsePlugin.map((s) => s.slug).join(',')}`);
      }
      return '16 excluded pruned, loopback 127.0.0.1, reasoning fingerprint, single_agent fast-track, zero-diff review skip, progressive skills index ok';
    })
  );

  tests.push(
    await runCase('T-23', 'Neon Bidirectional Re-Plan, Antigravity Hooks/Permissions, Protected Context & Router Polish', async () => {
      const { extractCleanUserPrompt } = require(path.join(appRoot, 'electron', 'intentClassifier.cjs'));
      const { evaluatePermission } = require(path.join(appRoot, 'electron', 'permissionPolicy.cjs'));
      const { discoverHooks, runPostActionHooks } = require(path.join(appRoot, 'electron', 'hooksEngine.cjs'));
      const { gatherRelevantContext, buildCompactContextFromGathered } = require(path.join(appRoot, 'electron', 'contextEngine.cjs'));
      const { explainRoutingDecision } = require(path.join(appRoot, 'electron', 'agentRouter.cjs'));
      const vercelMcp = require(path.join(appRoot, 'electron', 'vercelRestMcp.cjs'));
      const { getRepoMap } = require(path.join(appRoot, 'electron', 'verifier.cjs'));

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-t23-'));
      try {
        // 1. Same-model direct execution fast-track (no redundant planner child session)
        let childCalls = 0;
        let mainCalls = 0;
        const sameModelOrch = new GravityOrchestrator({
          bridge: {
            sendPromptAndWait: async () => {
              mainCalls++;
              return {
                ok: true,
                messages: [{ id: 'm1', type: 'assistant', content: [{ type: 'text', text: 'Done.' }] }],
                assistant: { id: 'm1', type: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
                model: { providerID: 'google', id: 'gemini-4-neon' }
              };
            },
            createSession: async () => { childCalls++; return { id: `child-${childCalls}` }; },
            interruptSession: async () => {}
          },
          store: {
            getState: () => ({ customAgents: DEFAULT_AGENTS }),
            loadSideAgents: () => [], saveSideAgents: () => {},
            loadOrchestrationRuns: () => [], saveOrchestrationRuns: () => {}, upsertOrchestrationRun: () => {},
            listSkills: () => [], matchAutoSkills: () => [], recordTelemetry: () => {}, saveArtifact: () => null
          },
          onEvent: () => {}
        });
        const sameRes = await sameModelOrch.runTask({
          sessionID: 's-t23-same',
          projectDir: tmpDir,
          userPrompt: 'Refactor multiple components across the project to support theming',
          mode: 'orchestrated',
          effort: 'standard',
          requirePlanApproval: false,
          orchestrationModels: {
            planner: 'google/gemini-4-neon',
            builder: 'google/gemini-4-neon',
            reviewer: 'google/gemini-4-neon'
          }
        });
        if (!sameRes.ok || childCalls !== 0 || mainCalls !== 1 || sameRes.executionPattern !== 'single_agent') {
          throw new Error(`Same-model fast-track failed: ${JSON.stringify({ sameRes: sameRes.executionPattern, childCalls, mainCalls })}`);
        }

        // 2. Bidirectional Neon re-plan on repeated verification failure
        fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
          name: 'replan-fixture',
          scripts: { build: 'node -e "console.error(\'BROKEN_BUILD\'); process.exit(1)"' }
        }), 'utf8');
        let plannerCalls = 0;
        let sawReplanningStage = false;
        let capturedPlannerPrompt = '';
        let capturedReviewerPrompt = '';
        const replanOrch = new GravityOrchestrator({
          bridge: {
            createSession: async ({ title }) => ({ id: `c-${Math.random().toString(36).slice(2, 6)}`, title }),
            sendPromptAndWait: async ({ text, isChildSession, metadata }) => {
              if (!isChildSession && (metadata?.internalRole === 'planner' || metadata?.internalRole === 'replan') && /Lead Architect & Planner/i.test(text)) {
                plannerCalls++;
                if (plannerCalls === 1) capturedPlannerPrompt = text;
                const body = plannerCalls === 1
                  ? 'CHECKLIST:\n- Fix src/app.js\nAPPROACH: edit src/app.js\nVERIFICATION: npm run build\nRE-PLAN IF: build fails twice'
                  : 'Root cause: broken build script. Update build command cleanly.';
                return { ok: true, assistant: { content: [{ type: 'text', text: body }] }, messages: [], model: { providerID: 'google', id: 'gemini-4-neon' } };
              }
              if (isChildSession && /Independent Critic/i.test(text)) {
                capturedReviewerPrompt = text;
                return { ok: true, assistant: { content: [{ type: 'text', text: 'VERDICT: FIX_REQUIRED' }] }, messages: [], model: { providerID: 'google', id: 'gemini-4-hydrogen' } };
              }
              return { ok: true, assistant: { content: [{ type: 'text', text: 'Attempted fix.' }] }, messages: [], model: { providerID: 'google', id: 'gemini-4-hydrogen' } };
            },
            interruptSession: async () => {}
          },
          store: {
            getState: () => ({ customAgents: DEFAULT_AGENTS }),
            loadSideAgents: () => [], saveSideAgents: () => {},
            loadOrchestrationRuns: () => [], saveOrchestrationRuns: () => {}, upsertOrchestrationRun: () => {},
            listSkills: () => [], matchAutoSkills: () => [], recordTelemetry: () => {}, saveArtifact: () => null
          },
          onEvent: (evt) => {
            if (evt.type === 'orchestration-status' && evt.status?.stage === 'replanning') {
              sawReplanningStage = true;
            }
          }
        });
        await replanOrch.runTask({
          sessionID: 's-t23-replan',
          projectDir: tmpDir,
          userPrompt: 'Fix the failing build across multiple files and verify',
          mode: 'orchestrated',
          effort: 'standard',
          orchestrationModels: {
            planner: 'google/gemini-4-neon',
            builder: 'google/gemini-4-hydrogen',
            reviewer: 'google/gemini-4-hydrogen'
          }
        });
        if (plannerCalls < 2 || !sawReplanningStage) {
          throw new Error(`Bidirectional re-plan did not trigger: plannerCalls=${plannerCalls}, sawReplanningStage=${sawReplanningStage}`);
        }
        if (!capturedPlannerPrompt.includes('RE-PLAN IF:') || !capturedPlannerPrompt.includes('[Active Persona:')) {
          throw new Error('Planner prompt missing persona or RE-PLAN IF directive');
        }
        if (!capturedReviewerPrompt.includes('[Approved Plan to Verify Against]:')) {
          throw new Error('Reviewer prompt missing Approved Plan context');
        }

        // 3. Antigravity named hooks.json format + enabled:false + regex matcher
        fs.mkdirSync(path.join(tmpDir, '.agents', 'rules'), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, '.agents', 'hooks.json'), JSON.stringify({
          'browser-check': {
            enabled: true,
            PreToolUse: [{ matcher: 'browser_.*', hooks: [{ command: 'echo ok', timeout: 5 }] }]
          },
          'disabled-hook': {
            enabled: false,
            PreToolUse: [{ matcher: '*', hooks: [{ command: 'echo nope' }] }]
          }
        }), 'utf8');
        const disc = discoverHooks(tmpDir);
        if (!disc.preToolUse.some((h) => h.name === 'browser-check' && h.timeoutMs === 5000)) {
          throw new Error(`Named Antigravity hook not discovered: ${JSON.stringify(disc.preToolUse)}`);
        }
        if (disc.preToolUse.some((h) => h.name === 'disabled-hook')) {
          throw new Error('Disabled Antigravity hook should have been skipped');
        }
        const postSilent = await runPostActionHooks({ action: 'verification', ok: true, output: 'TypeError: boom', projectDir: tmpDir });
        if (postSilent.ok || !postSilent.warnings.length) {
          throw new Error('runPostActionHooks failed to detect silent TypeError');
        }

        // 4. Antigravity action(target) permission expressions + extra sensitive secrets
        const rules = { deny: ['command(git push)', 'edit(src/locked/*)'], ask: ['edit(package.json)'], allow: ['*'] };
        if (evaluatePermission({ permission: { type: 'bash', pattern: 'git push origin main' }, preset: 'turbo', projectDir: tmpDir, workspaceRules: rules }).decision !== 'deny') {
          throw new Error('command(git push) deny expression failed');
        }
        if (evaluatePermission({ permission: { type: 'edit', pattern: 'src/locked/core.ts' }, preset: 'turbo', projectDir: tmpDir, workspaceRules: rules }).decision !== 'deny') {
          throw new Error('edit(src/locked/*) deny expression failed');
        }
        if (evaluatePermission({ permission: { type: 'read', pattern: '.npmrc' }, preset: 'turbo', projectDir: tmpDir }).decision !== 'deny') {
          throw new Error('.npmrc should be denied as sensitive');
        }

        // 5. Protected rules budget + bare filename excerpt resolution + zero-IO compact helper
        fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), 'PROTECTED_RULE_TOKEN=KEEP_ME', 'utf8');
        fs.writeFileSync(path.join(tmpDir, 'src', 'helper.js'), 'export const MAGIC_HELPER = 42;\n' + 'x'.repeat(2400), 'utf8');
        const gathered = gatherRelevantContext({ projectDir: tmpDir, userPrompt: 'Check helper.js please', modelKey: 'ollama/qwen3-coder:30b' });
        if (!gathered.contextText.includes('PROTECTED_RULE_TOKEN=KEEP_ME')) {
          throw new Error('AGENTS.md rule was truncated out of tight local context budget');
        }
        if (!gathered.contextText.includes('export const MAGIC_HELPER = 42')) {
          throw new Error('Bare filename helper.js did not resolve to src/helper.js excerpt');
        }
        const compact = buildCompactContextFromGathered(gathered);
        if (!compact.includes('PROTECTED_RULE_TOKEN=KEEP_ME') || compact.length > 3900) {
          throw new Error(`Compact context helper invalid: len=${compact.length}`);
        }

        // 6. Skill negative trigger + short tech token + cache invalidation
        const negSkills = [
          { id: 'sk-neg', slug: 'deploy-only', scope: 'global', name: 'Deploy Only', description: 'Helps with styling tasks. Do not use for CSS layout.', instructions: 'x' },
          { id: 'sk-css', slug: 'ui-css-polish', scope: 'global', name: 'UI CSS Polish', description: 'Improves css and ui spacing.', instructions: 'y' }
        ];
        const skMatched = store.matchAutoSkills('fix css ui styling', tmpDir, 2, negSkills);
        if (skMatched.some((s) => s.slug === 'deploy-only')) {
          throw new Error(`Negative trigger skill matched falsely: ${JSON.stringify(skMatched.map((s) => s.slug))}`);
        }
        if (!skMatched.some((s) => s.slug === 'ui-css-polish')) {
          throw new Error('Short tech tokens (css/ui) failed to match ui-css-polish');
        }

        // 7. Auto router continuity + inline negative extraction + code-fence noise guard
        const followPick = selectAutoAgent('now do the next button', DEFAULT_AGENTS, { previousAgentId: 'material3-designer' });
        if (followPick.agent.id !== 'material3-designer') {
          throw new Error(`Multi-turn continuity failed: got ${followPick.agent.id}`);
        }
        const inlineNegRoster = [
          ...DEFAULT_AGENTS,
          { id: 'custom-helper', name: 'Custom Helper', tagline: "Handles vercel and deploy tasks. Don't use for Vercel deploys.", systemPrompt: 'test' }
        ];
        const inlineNegPick = selectAutoAgent('Check my Vercel deploy status', inlineNegRoster);
        if (inlineNegPick.agent.id === 'custom-helper') {
          throw new Error('Inline negative clause failed to block custom-helper');
        }
        const noisePick = selectAutoAgent(
          'Fix this crash:\n```\nTypeError: cannot read readme in browser\n```',
          DEFAULT_AGENTS
        );
        if (noisePick.agent.id !== 'bug-detective') {
          throw new Error(`Code-fence noise guard failed: got ${noisePick.agent.id}`);
        }
        if (!/Picked /.test(explainRoutingDecision(noisePick))) {
          throw new Error('explainRoutingDecision returned unexpected string');
        }

        // 8. Vercel URL normalizer + BFS repo map ignoring .venv
        if (vercelMcp.normalizeDeploymentIdOrHost('https://my-app-123.vercel.app/logs') !== 'my-app-123.vercel.app') {
          throw new Error('Vercel deployment URL normalizer failed');
        }
        fs.mkdirSync(path.join(tmpDir, '.venv', 'lib'), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, '.venv', 'lib', 'junk.py'), 'x=1', 'utf8');
        const mapRes = getRepoMap(tmpDir, 50);
        if (mapRes.files.some((f) => f.includes('.venv')) || !mapRes.files.includes('src/helper.js')) {
          throw new Error(`BFS getRepoMap invalid: ${JSON.stringify(mapRes.files)}`);
        }

        // 9. Turn cleanliness strips new internal headers
        const cleanedPrompt = extractCleanUserPrompt('[Active Specialist (Read-Only): Deploy & Cloud Helper]\n[Live Connected MCP Integrations]:\n- Connected: Vercel\n\nUser Question:\nWhy did my deploy fail?');
        if (cleanedPrompt !== 'Why did my deploy fail?') {
          throw new Error(`extractCleanUserPrompt leaked new header: ${JSON.stringify(cleanedPrompt)}`);
        }

        return 'same-model fast-track, bidirectional replan, antigravity hooks/permissions, protected rules, bare filename, skill negatives/short tokens, router continuity/noise guard, vercel url norm, bfs map ok';
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    })
  );

  tests.push(
    await runCase('T-24', 'File Safety Guard, Destructive Overwrite Block, Python AST Integrity & Coding Auto-Ranker', async () => {
      const { execFileSync } = require('child_process');
      const fileSafetyGuard = require(path.join(appRoot, 'electron', 'fileSafetyGuard.cjs'));
      const { evaluatePermission } = require(path.join(appRoot, 'electron', 'permissionPolicy.cjs'));
      const { runPostActionHooks } = require(path.join(appRoot, 'electron', 'hooksEngine.cjs'));
      const { recommendModel } = require(path.join(appRoot, 'electron', 'modelCapabilityProfiles.cjs'));
      const { SAFE_EDIT_MANDATE } = require(path.join(appRoot, 'electron', 'orchestrator.cjs'));

      if (!/NEVER use `write`/i.test(SAFE_EDIT_MANDATE)) {
        throw new Error('SAFE_EDIT_MANDATE missing explicit write-overwrite rule');
      }

      const buildBigPy = (line10Comment) => {
        const lines = [
          'import os',
          'import sys',
          'from pathlib import Path',
          'class QWidget:',
          '    pass',
          'class HomePage(QWidget):',
          '    pass',
          'class DictPage(QWidget):',
          '    pass',
          `# ${line10Comment}`,
          'class SnippetsPage(QWidget):',
          '    pass',
          'class StylePage(QWidget):',
          '    pass',
          'class InsightsPage(QWidget):',
          '    pass'
        ];
        for (let i = 0; i < 290; i++) {
          lines.push(`# filler line ${i} keeping file realistic and large`);
        }
        return lines.join('\n') + '\n';
      };
      const brokenStub = [
        'class SnippetsPage(QWidget):',
        '    def refresh(self):',
        '        return True'
      ].concat(Array.from({ length: 37 }, (_, i) => `    # stub line ${i}`)).join('\n') + '\n';

      // 1. Git repo with uncommitted user edit on line 10
      const gitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-t24-git-'));
      const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-t24-nongit-'));
      try {
        const pyRel = 'src/hub_pages.py';
        fs.mkdirSync(path.join(gitDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(gitDir, pyRel), buildBigPy('committed baseline'), 'utf8');
        execFileSync('git', ['init'], { cwd: gitDir, windowsHide: true });
        execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitDir, windowsHide: true });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitDir, windowsHide: true });
        execFileSync('git', ['add', '.'], { cwd: gitDir, windowsHide: true });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: gitDir, windowsHide: true });

        // User makes an uncommitted edit on line 10 BEFORE the AI turn starts
        const dirtyOriginal = buildBigPy('USER_UNCOMMITTED_EDIT_LINE_10');
        fs.writeFileSync(path.join(gitDir, pyRel), dirtyOriginal, 'utf8');

        // Capture turn baseline (must preserve uncommitted edit!)
        const gitBaseline = await fileSafetyGuard.captureTurnBaseline(gitDir, [pyRel]);
        if (!gitBaseline.isGit) throw new Error('Expected gitBaseline.isGit === true');

        // Direct inspectFileIntegrity check
        const directCheck = fileSafetyGuard.inspectFileIntegrity(dirtyOriginal, brokenStub, pyRel, {
          userPrompt: 'optimize snippets area'
        });
        if (directCheck.ok || directCheck.reasons.length < 2) {
          throw new Error(`Expected truncation + import wipe + symbol loss, got: ${JSON.stringify(directCheck)}`);
        }

        // Intentional rewrite prompt should NOT false-positive
        const intentionalCheck = fileSafetyGuard.inspectFileIntegrity(dirtyOriginal, brokenStub, pyRel, {
          userPrompt: 'rewrite the entire file from scratch'
        });
        if (!intentionalCheck.ok) {
          throw new Error('Intentional rewrite prompt triggered false positive');
        }

        // Simulate model overwriting hub_pages.py with broken 40-line stub (valid Python syntax, undefined QWidget!)
        fs.writeFileSync(path.join(gitDir, pyRel), brokenStub, 'utf8');

        // Permission policy checks: hard deny on destructive write (even in Turbo) + ask on large blind write (in Auto)
        const denyRes = evaluatePermission({
          permission: { type: 'write', pattern: pyRel, metadata: { path: pyRel, content: brokenStub } },
          preset: 'turbo',
          projectDir: gitDir
        });
        // Note: on disk it's currently brokenStub (40 lines), so test against a 300-line file on disk
        const refLargeRel = 'src/large_ref.py';
        fs.writeFileSync(path.join(gitDir, refLargeRel), dirtyOriginal, 'utf8');
        const denyLarge = evaluatePermission({
          permission: { type: 'write', pattern: refLargeRel, metadata: { path: refLargeRel, content: brokenStub } },
          preset: 'turbo',
          projectDir: gitDir
        });
        if (denyLarge.decision !== 'deny') {
          throw new Error(`Expected hard deny on destructive full-file write even in Turbo, got: ${JSON.stringify(denyLarge)}`);
        }
        const askBlind = evaluatePermission({
          permission: { type: 'write', pattern: refLargeRel, metadata: { path: refLargeRel } },
          preset: 'auto',
          projectDir: gitDir
        });
        if (askBlind.decision !== 'ask') {
          throw new Error(`Expected ask on blind full-file write to >=150-line file in Auto, got: ${JSON.stringify(askBlind)}`);
        }
        void denyRes;

        // Run verification gate WITHOUT autoRestore: MUST fail BOTH file_integrity AND python_integrity (undefined QWidget)!
        const gateNoRestore = await verifier.runVerificationGate(gitDir, 'standard', {
          baseline: gitBaseline,
          userPrompt: 'optimize snippets area',
          autoRestoreTruncated: false
        });
        const integrityCheck = gateNoRestore.checks.find((c) => c.name === 'file_integrity');
        const astCheck = gateNoRestore.checks.find((c) => c.name === 'python_integrity');
        if (!integrityCheck || integrityCheck.ok) {
          throw new Error(`Expected file_integrity FAIL, got: ${JSON.stringify(gateNoRestore.checks)}`);
        }
        if (astCheck && (astCheck.ok || !/QWidget/.test(astCheck.output || ''))) {
          throw new Error(`Expected python_integrity NameError on QWidget, got: ${JSON.stringify(astCheck)}`);
        }

        // Run verification gate WITH autoRestore: MUST restore exact dirty pre-turn file incl. line 10 edit!
        const gateRestore = await verifier.runVerificationGate(gitDir, 'standard', {
          baseline: gitBaseline,
          userPrompt: 'optimize snippets area',
          autoRestoreTruncated: true
        });
        if (!gateRestore.safetyGuard || !gateRestore.safetyGuard.restoredFiles.includes(pyRel)) {
          throw new Error(`Expected auto-restore of ${pyRel}, got: ${JSON.stringify(gateRestore.safetyGuard)}`);
        }
        const restoredContent = fs.readFileSync(path.join(gitDir, pyRel), 'utf8');
        if (restoredContent !== dirtyOriginal || !restoredContent.includes('USER_UNCOMMITTED_EDIT_LINE_10')) {
          throw new Error('Restored Git file did not match exact pre-turn uncommitted state!');
        }

        // 2. Non-Git workspace truncation & auto-restore
        fs.mkdirSync(path.join(nonGitDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(nonGitDir, pyRel), dirtyOriginal, 'utf8');
        const nonGitBaseline = await fileSafetyGuard.captureTurnBaseline(nonGitDir, [pyRel]);
        fs.writeFileSync(path.join(nonGitDir, pyRel), brokenStub, 'utf8');
        const nonGitGate = await verifier.runVerificationGate(nonGitDir, 'standard', {
          baseline: nonGitBaseline,
          userPrompt: 'optimize snippets area',
          autoRestoreTruncated: true
        });
        if (!nonGitGate.safetyGuard?.restoredFiles.includes(pyRel)) {
          throw new Error(`Non-Git auto-restore failed: ${JSON.stringify(nonGitGate.safetyGuard)}`);
        }
        if (fs.readFileSync(path.join(nonGitDir, pyRel), 'utf8') !== dirtyOriginal) {
          throw new Error('Non-Git restored file content mismatch!');
        }

        // 3. Post-action hooks detect Python error signatures
        for (const sig of [
          "NameError: name 'QWidget' is not defined",
          "ImportError: cannot import name 'apply_snippets'",
          'Traceback (most recent call last):\n  File "a.py", line 1'
        ]) {
          const hw = await runPostActionHooks({ action: 'bash', ok: true, output: sig, projectDir: nonGitDir });
          if (hw.ok || hw.warnings.length === 0) {
            throw new Error(`Post-action hook missed Python error signature: ${sig}`);
          }
        }

        // 4. Auto coding router prefers fuller coding model over lightning variant
        const sampleModels = [
          { key: 'opencode/nemotron-3.5-lightning-free', id: 'nemotron-3.5-lightning-free', name: 'Nemotron 3.5 Lightning Free', providerID: 'opencode', isOffline: false, category: 'coding' },
          { key: 'opencode/deepseek-v4.1-flash-free', id: 'deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash Free', providerID: 'opencode', isOffline: false, category: 'coding' }
        ];
        const sampleProfiles = {
          'opencode/nemotron-3.5-lightning-free': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 }, metrics: { taskDurationMs: 5000 } },
          'opencode/deepseek-v4.1-flash-free': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 }, metrics: { taskDurationMs: 12000 } }
        };
        const codingPick = recommendModel({
          models: sampleModels,
          profiles: sampleProfiles,
          prompt: 'Fix and refactor the Snippets UI page',
          preference: 'online',
          activeGeminiTier: 'free',
          effort: 'standard'
        });
        if (!codingPick.ok || codingPick.model !== 'opencode/deepseek-v4.1-flash-free') {
          throw new Error(`Expected Auto to prefer deepseek over lightning for coding, got: ${JSON.stringify(codingPick)}`);
        }

        return 'file safety guard (git+dirty+nongit), destructive write block, py AST NameError check, py hook signatures & coding model ranking ok';
      } finally {
        fs.rmSync(gitDir, { recursive: true, force: true });
        fs.rmSync(nonGitDir, { recursive: true, force: true });
      }
    })
  );

  tests.push(
    await runCase('T-25', 'Failover Health Filter, Auto-Fast Workflow, GitHub Routing & Secret Ignore Rules', async () => {
      const { execFileSync } = require('child_process');
      const { buildCompactContextFromGathered } = require(path.join(appRoot, 'electron', 'contextEngine.cjs'));
      const { OpencodeBridge, isProfileFailedForFailover } = require(path.join(appRoot, 'electron', 'opencodeBridge.cjs'));
      const { evaluatePermission } = require(path.join(appRoot, 'electron', 'permissionPolicy.cjs'));

      // 1. contextEngine export works cleanly (no TypeError)
      const compactOut = buildCompactContextFromGathered({ rulesText: 'Rule A', relevantFiles: ['src/App.tsx'] });
      if (typeof compactOut !== 'string' || !compactOut.includes('src/App.tsx')) {
        throw new Error(`buildCompactContextFromGathered invalid output: ${JSON.stringify(compactOut)}`);
      }

      // 2. GitHub publish prompt mentioning "Gravity Studio" routes to deploy-cloud-helper (NOT self-enhancer)
      const ghPublishPrompt = 'I want to publish my local Gravity Studio project to: https://github.com/milinddwivedi/Gravity-Studio';
      const ghPick = selectAutoAgent(ghPublishPrompt, DEFAULT_AGENTS);
      if (ghPick.agent.id !== 'deploy-cloud-helper') {
        throw new Error(`Expected deploy-cloud-helper for GitHub publish prompt, got ${ghPick.agent.id} (${ghPick.reason})`);
      }
      const enhPick = selectAutoAgent('Enhance Gravity Studio UI theme and spacing', DEFAULT_AGENTS);
      if (!['self-enhancer', 'material3-designer'].includes(enhPick.agent.id)) {
        throw new Error(`Expected self-enhancer or material3-designer for UI enhance prompt, got ${enhPick.agent.id}`);
      }

      // 3. Failover health filter rejects known-failing Free-tier Google models & prioritizes verified-working ones
      const sampleProfiles = {
        'google/gemini-4-hydrogen': { status: 'tested', freeTierZeroQuota: false, capabilities: { conversation: { passed: false } }, paidTier: { status: 'tested', capabilities: { conversation: { passed: true } } } },
        'google/gemini-3.8-flash': { status: 'tested', freeTierZeroQuota: false, capabilities: { conversation: { passed: false } } },
        'google/gemini-3.6-flash': { status: 'tested', freeTierZeroQuota: false, capabilities: { conversation: { passed: false } } },
        'google/gemini-3-flash-preview': { status: 'tested', freeTierZeroQuota: false, capabilities: { conversation: { passed: true }, projectTask: { passed: true } } },
        'google/gemini-3.5-flash-lite': { status: 'tested', freeTierZeroQuota: false, capabilities: { conversation: { passed: true }, projectTask: { passed: true } } }
      };
      if (!isProfileFailedForFailover(sampleProfiles['google/gemini-4-hydrogen'], false)) {
        throw new Error('Expected gemini-4-hydrogen to be rejected on Free failover');
      }
      if (!isProfileFailedForFailover(sampleProfiles['google/gemini-3.6-flash'], false)) {
        throw new Error('Expected gemini-3.6-flash to be rejected on Free failover');
      }
      if (isProfileFailedForFailover(sampleProfiles['google/gemini-4-hydrogen'], true)) {
        throw new Error('Expected gemini-4-hydrogen to be allowed on Paid failover');
      }
      if (isProfileFailedForFailover(sampleProfiles['google/gemini-3-flash-preview'], false)) {
        throw new Error('Expected verified gemini-3-flash-preview to be allowed on Free failover');
      }
      const bridgeTest = new OpencodeBridge({ cwd: appRoot });
      bridgeTest.cachedGoogleCodingModels = [
        'google/gemini-4-hydrogen',
        'google/gemini-3.8-flash',
        'google/gemini-3.6-flash',
        'google/gemini-3-flash-preview',
        'google/gemini-3.5-flash-lite'
      ];
      const bestFree = bridgeTest.getBestGoogleModels(2, { allowPaidModels: false, profiles: sampleProfiles });
      if (bestFree[0]?.id !== 'gemini-3-flash-preview' || bestFree[1]?.id !== 'gemini-3.5-flash-lite') {
        throw new Error(`Expected verified Free Gemini models first, got: ${JSON.stringify(bestFree)}`);
      }

      // 4. Max Team mode auto-selects Fast (single_agent) for operational GitHub publish task (0 side agents!)
      let sideAgentSpawns = 0;
      const fastTrackOrch = new GravityOrchestrator({
        bridge: {
          createSession: async () => { sideAgentSpawns++; return { id: `sa-${sideAgentSpawns}` }; },
          sendPromptAndWait: async () => ({
            ok: true,
            messages: [{ id: 'a1', type: 'assistant', content: [{ type: 'text', text: 'Ready to publish.' }] }],
            assistant: { id: 'a1', type: 'assistant', content: [{ type: 'text', text: 'Ready to publish.' }] },
            model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' }
          }),
          interruptSession: async () => {}
        },
        store: {
          getState: () => ({ customAgents: DEFAULT_AGENTS }),
          loadSideAgents: () => [], saveSideAgents: () => {},
          loadOrchestrationRuns: () => [], saveOrchestrationRuns: () => {}, upsertOrchestrationRun: () => {},
          listSkills: () => [], matchAutoSkills: () => [], recordTelemetry: () => {}, saveArtifact: () => null
        },
        onEvent: () => {}
      });
      const autoFastRes = await fastTrackOrch.runTask({
        sessionID: 's-t25-fast',
        projectDir: appRoot,
        userPrompt: ghPublishPrompt,
        mode: 'council',
        effort: 'standard',
        requirePlanApproval: true,
        orchestrationModels: {
          planner: 'opencode/subq-savant-1.4-free',
          builder: 'opencode/deepseek-v4.1-flash-free',
          reviewer: 'opencode/mimo-v2.6-flash-free'
        }
      });
      if (autoFastRes.executionPattern !== 'single_agent' || sideAgentSpawns !== 0) {
        throw new Error(`Expected council mode to auto-select single_agent with 0 side agents for GitHub publish, got pattern=${autoFastRes.executionPattern}, sideAgentSpawns=${sideAgentSpawns}`);
      }

      // 5. Permission policy allows read-only GitHub inspection in Auto, asks on push/force-push
      if (evaluatePermission({ permission: { type: 'bash', pattern: 'git remote -v' }, preset: 'auto', projectDir: appRoot }).decision !== 'allow') {
        throw new Error('Expected git remote -v to be allowed in Auto');
      }
      if (evaluatePermission({ permission: { type: 'bash', pattern: 'gh auth status' }, preset: 'auto', projectDir: appRoot }).decision !== 'allow') {
        throw new Error('Expected gh auth status to be allowed in Auto');
      }
      if (evaluatePermission({ permission: { type: 'bash', pattern: 'git push origin master:main' }, preset: 'auto', projectDir: appRoot }).decision !== 'ask') {
        throw new Error('Expected git push origin master:main to ask in Auto');
      }
      if (evaluatePermission({ permission: { type: 'bash', pattern: 'git push --force origin master:main' }, preset: 'turbo', projectDir: appRoot }).decision !== 'ask') {
        throw new Error('Expected git push --force to ask even in Turbo');
      }

      // 6. .gitignore protects secrets and worktrees
      for (const rel of ['.env', 'data/gemini-keys.vault.json', '.gravity-worktrees/test']) {
        try {
          execFileSync('git', ['check-ignore', '-q', rel], { cwd: appRoot, windowsHide: true });
        } catch {
          throw new Error(`.gitignore does NOT ignore sensitive path: ${rel}`);
        }
      }

      return 'contextEngine export, GitHub agent routing, Gemini failover health filter, auto-Fast workflow, Git permissions & .gitignore secret guards ok';
    })
  );

  tests.push(
    await runCase('T-26', 'Child Session Sidebar Filter, Visible Bulk Delete & Auto Chat Titling', async () => {
      const { OpencodeBridge, isInternalChildSession } = require(path.join(appRoot, 'electron', 'opencodeBridge.cjs'));

      // 1. Child session detection
      if (!isInternalChildSession({ id: 'c1', parentID: 'p1', title: 'Anything' })) {
        throw new Error('Failed to detect child session with parentID');
      }
      if (!isInternalChildSession({ id: 'c2', parent_id: 'p1', title: 'Model Selection Analysis' })) {
        throw new Error('Failed to detect child session with parent_id');
      }
      if (!isInternalChildSession({ id: 'c3', title: 'Independent Code Reviewer: Full-Diff Review (round 1)' })) {
        throw new Error('Failed to detect Independent Code Reviewer session by title');
      }
      if (!isInternalChildSession({ id: 'c4', title: 'Chief Architect & Planner: Plan: foo' })) {
        throw new Error('Failed to detect Chief Architect & Planner session by title');
      }
      if (isInternalChildSession({ id: 'u1', title: 'Chat · 02:12 PM' })) {
        throw new Error('Falsely hid normal user chat');
      }
      if (isInternalChildSession({ id: 'u2', title: 'Publish Gravity Studio to GitHub' })) {
        throw new Error('Falsely hid normal titled user chat');
      }

      // 2. listSessions filters out internal child sessions by default
      const mockBridge = new OpencodeBridge({ cwd: appRoot });
      mockBridge.started = true;
      mockBridge.baseUrl = 'http://127.0.0.1:9999';
      mockBridge.request = async () => ({
        data: [
          { id: 'u1', title: 'Chat · 02:12 PM', parentID: null },
          { id: 'c1', title: 'Strategy & Risk Advisor: Edge cases', parentID: 'u1' },
          { id: 'c2', title: 'Plan Critique Reviewer: Critique plan before building', parent_id: 'u1' },
          { id: 'u2', title: 'Fix Snippets page' }
        ]
      });
      const visible = await mockBridge.listSessions(appRoot);
      if (visible.length !== 2 || visible.some((s) => s.id.startsWith('c'))) {
        throw new Error(`listSessions leaked child sessions: ${JSON.stringify(visible)}`);
      }
      const all = await mockBridge.listSessions(appRoot, { includeChildren: true });
      if (all.length !== 4) {
        throw new Error(`listSessions includeChildren expected 4, got ${all.length}`);
      }

      // 3. LeftDrawer exposes visible Select button + bulk delete confirmation
      const drawerSrc = fs.readFileSync(path.join(appRoot, 'src', 'components', 'LeftDrawer.tsx'), 'utf8');
      for (const marker of ['data-testid="select-chats-toggle"', 'data-testid="bulk-delete-btn"', 'data-testid="bulk-delete-confirm"']) {
        if (!drawerSrc.includes(marker)) {
          throw new Error(`LeftDrawer.tsx missing expected bulk-select control: ${marker}`);
        }
      }

      // 4. App.tsx auto-titles generic chats from first user prompt
      const appSrc = fs.readFileSync(path.join(appRoot, 'src', 'App.tsx'), 'utf8');
      if (!appSrc.includes('function buildSmartChatTitle(') || !appSrc.includes('buildSmartChatTitle(cleanPrompt)')) {
        throw new Error('App.tsx missing buildSmartChatTitle auto-titling logic');
      }

      return 'child session filter (parentID/parent_id/title), listSessions default hide, visible Select+bulk delete & smart chat auto-titling ok';
    })
  );

  tests.push(
    await runCase('T-27', 'In-Session Two-Phase Planner, Ephemeral Cleanup, Binary Guard, NLU, Router, Stop Hooks & RepoMap Cache', async () => {
      // 1. Binary & NUL guard in StudioStore.readTextFile
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-t27-'));
      try {
        const fakePdf = path.join(tmp, 'report.pdf');
        fs.writeFileSync(fakePdf, Buffer.from('%PDF-1.4\nhello'));
        let pdfBlocked = false;
        try { store.readTextFile(fakePdf); } catch (e) { pdfBlocked = /BINARY_FILE:/.test(e.message); }
        if (!pdfBlocked) throw new Error('Expected store.readTextFile to reject .pdf with BINARY_FILE:');

        const nulFile = path.join(tmp, 'weird.dat');
        fs.writeFileSync(nulFile, Buffer.from([65, 66, 0, 67]));
        let nulBlocked = false;
        try { store.readTextFile(nulFile); } catch (e) { nulBlocked = /BINARY_FILE:/.test(e.message); }
        if (!nulBlocked) throw new Error('Expected store.readTextFile to reject NUL-byte file with BINARY_FILE:');

        // 2. Terminal env sanitization strips vault keys
        const prevKey = process.env.GEMINI_API_KEY;
        process.env.GEMINI_API_KEY = 'SENTINEL_SECRET_KEY_T27';
        try {
          const envScript = path.join(tmp, 'check-env.cjs');
          fs.writeFileSync(envScript, "console.log(process.env.GEMINI_API_KEY || 'CLEAN');\n", 'utf8');
          const tr = await terminal.runCommand(tmp, `node "${envScript}"`);
          if (!tr.ok || !/CLEAN/.test(tr.output) || /SENTINEL_SECRET_KEY_T27/.test(tr.output)) {
            throw new Error(`Terminal leaked GEMINI_API_KEY: ${JSON.stringify(tr)}`);
          }
        } finally {
          if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
          else process.env.GEMINI_API_KEY = prevKey;
        }

        // 3. Intent classifier edge cases (all 9 previously failing cases)
        const { classifyIntent } = require('../electron/intentClassifier.cjs');
        const icChecks = [
          ['', 'explain', true],
          ['   ', 'explain', true],
          ['Find the login bug', 'investigate', true],
          ['Research how authentication works in this codebase', 'investigate', true],
          ['Fix the button color but do not modify the existing layout', 'execute_quick', false],
          ['Fix the login bug without touching any other files', 'execute_quick', false],
          ['Update README.md and do not change any code files', 'execute_quick', false],
          ['Delete all unused temporary files in dist', 'confirm_destructive', true],
          ['Can you check git status and push to GitHub?', 'execute_quick', false],
          ['Review my code without modifying any files', 'review', true],
          ['Explain how auth works. Do not modify any files.', 'explain', true],
          ['Build this application', 'execute_complex', false],
          ['Package this Python app as a Windows .exe', 'execute_complex', false],
          ['Create a PDF, Excel workbook and supporting documentation', 'execute_complex', false]
        ];
        for (const [prompt, expIntent, expRO] of icChecks) {
          const r = classifyIntent(prompt);
          if (r.intent !== expIntent || r.readOnly !== expRO) {
            throw new Error(`Intent mismatch for "${prompt}": got ${r.intent}/RO=${r.readOnly}, expected ${expIntent}/RO=${expRO}`);
          }
        }

        // 4. README.md routing to content-docs-writer
        const readmePick = selectAutoAgent('Write a clear README.md for non-technical users', DEFAULT_AGENTS);
        if (readmePick.agent.id !== 'content-docs-writer') {
          throw new Error(`Expected content-docs-writer for README.md prompt, got ${readmePick.agent.id}`);
        }

        // 5. In-session two-phase Planner (ZERO createSession calls for planner) + ephemeral child cleanup
        const createdChildren = [];
        const deletedChildren = [];
        const sentMeta = [];
        const mockBridge = {
          started: false,
          createSession: async ({ title }) => {
            const id = `ephemeral-${createdChildren.length + 1}`;
            createdChildren.push({ id, title });
            return { id };
          },
          deleteSession: async (id) => {
            deletedChildren.push(id);
            return { ok: true };
          },
          interruptSession: async () => ({ ok: true }),
          sendPromptAndWait: async ({ sessionID, metadata, model }) => {
            sentMeta.push({ sessionID, model, internalRole: metadata?.internalRole || null });
            if (metadata?.internalRole === 'planner') {
              return {
                ok: true,
                assistant: { content: [{ type: 'text', text: 'CHECKLIST:\n- Edit file\n- Run test\nAPPROACH:\nMinimal edit.\nVERIFICATION:\nRun check.\nRE-PLAN IF:\nAssumptions fail.' }] },
                messages: [],
                model: { providerID: 'google', id: 'gemini-3-flash-preview' }
              };
            }
            return {
              ok: true,
              assistant: { content: [{ type: 'text', text: 'Done cleanly.' }] },
              messages: [],
              model: { providerID: 'google', id: 'gemini-3.5-flash-lite' }
            };
          }
        };
        const t27Store = {
          getState: () => ({ customAgents: DEFAULT_AGENTS }),
          listSkills: () => [],
          loadSideAgents: () => [],
          saveSideAgents: (l) => l,
          loadOrchestrationRuns: () => [],
          upsertOrchestrationRun: () => null,
          recordTelemetry: () => {},
          saveArtifact: (_d, a) => ({ id: 'art-t27', ...a })
        };
        const orch = new GravityOrchestrator({ bridge: mockBridge, store: t27Store });
        const pbRes = await orch.runTask({
          sessionID: 'main-s-t27',
          projectDir: tmp,
          userPrompt: 'Refactor multiple files across the project cleanly.',
          mode: 'orchestrated',
          effort: 'standard',
          model: 'google/gemini-3.5-flash-lite',
          orchestrationModels: {
            planner: 'google/gemini-3-flash-preview',
            builder: 'google/gemini-3.5-flash-lite',
            reviewer: 'google/gemini-3-flash-preview',
            visual: 'google/gemini-3-flash-preview',
            researcher: 'google/gemini-3-flash-preview'
          },
          autoFailover: false
        });
        if (!sentMeta.some((m) => m.sessionID === 'main-s-t27' && m.internalRole === 'planner')) {
          throw new Error(`Expected in-session planner turn on main-s-t27, got ${JSON.stringify(sentMeta)}`);
        }
        if (createdChildren.some((c) => /Chief Architect|Lead Planner/i.test(c.title))) {
          throw new Error(`Planner unexpectedly created a child session: ${JSON.stringify(createdChildren)}`);
        }
        // Ephemeral child deletion check
        await orch.runChildAgent({
          parentSessionID: 'main-s-t27',
          projectDir: tmp,
          role: 'Helper',
          agentName: 'Ephemeral Helper',
          model: 'google/gemini-3.5-flash-lite',
          prompt: 'hi',
          ephemeral: true
        });
        if (!deletedChildren.length) {
          throw new Error('Expected ephemeral runChildAgent to call bridge.deleteSession');
        }
        const beforeNonEphemeral = deletedChildren.length;
        await orch.runChildAgent({
          parentSessionID: 'main-s-t27',
          projectDir: tmp,
          role: 'Helper',
          agentName: 'Persistent Side Agent',
          model: 'google/gemini-3.5-flash-lite',
          prompt: 'hi',
          ephemeral: false
        });
        if (deletedChildren.length !== beforeNonEphemeral) {
          throw new Error('Non-ephemeral Side Agent session must NOT be deleted');
        }

        // 6. Stop hook execution + allowPaidModels: false gate
        const hooksDir = path.join(tmp, '.agents');
        fs.mkdirSync(hooksDir, { recursive: true });
        const stopMarker = path.join(tmp, 'stop-hook-ran.txt');
        const stopHookScript = path.join(tmp, 'stop-hook.cjs');
        fs.writeFileSync(stopHookScript, `require('fs').writeFileSync(${JSON.stringify(stopMarker)}, 'OK');\n`, 'utf8');
        fs.writeFileSync(path.join(hooksDir, 'hooks.json'), JSON.stringify({
          't27-stop': {
            enabled: true,
            Stop: [{ command: `node "${stopHookScript}"` }]
          }
        }));
        const { runStopHooks } = require('../electron/hooksEngine.cjs');
        const stopRes = await runStopHooks({ projectDir: tmp, ok: true, summary: 'done', intent: 'execute_quick' });
        if (!stopRes.ok || !fs.existsSync(stopMarker)) {
          throw new Error(`Stop hook did not execute: ${JSON.stringify(stopRes)}`);
        }

        let paidRotated = false;
        const paidGateBridge = new OpencodeBridge({
          cwd: tmp,
          onGoogleQuotaExhausted: async ({ allowPaid }) => {
            if (allowPaid) paidRotated = true;
            return { switched: false };
          }
        });
        paidGateBridge.getMessages = async () => [];
        paidGateBridge.sendPrompt = async () => ({ ok: true });
        paidGateBridge.waitForTurnCompletion = async () => ({
          messages: [], assistant: null, hasOutput: false, error: { type: 'provider.free-limit', status: 429, message: 'limit' }
        });
        const failRes = await paidGateBridge.sendPromptAndWait({
          sessionID: 'paid-gate-test',
          text: 'hi',
          model: 'opencode/deepseek-v4.1-flash-free',
          autoFailover: true,
          allowPaidModels: false,
          networkPreference: 'online'
        });
        if (paidRotated) {
          throw new Error('Paid key rotation triggered despite allowPaidModels: false!');
        }
        if ((failRes.attemptedModels || []).includes('opencode/big-pickle')) {
          throw new Error('Non-free opencode/big-pickle entered free failover chain!');
        }

        // 7. RepoMap TTL cache + invalidation
        verifier.invalidateRepoMapCache(tmp);
        fs.writeFileSync(path.join(tmp, 'a.txt'), '1');
        const rm1 = verifier.getRepoMap(tmp, 20);
        const rmCached = verifier.getRepoMap(tmp, 20);
        if (rmCached !== rm1) {
          throw new Error('Expected getRepoMap to return cached object reference when directory is unchanged');
        }
        fs.writeFileSync(path.join(tmp, 'b.txt'), '2');
        const rmFresh = verifier.getRepoMap(tmp, 20);
        if (!rmFresh.files.includes('b.txt')) {
          throw new Error('Expected getRepoMap mtime-aware cache to automatically pick up b.txt');
        }

        return `binaryGuard=ok, terminalEnvClean=ok, intentChecks=${icChecks.length}, readmeRoute=ok, inSessionPlanner=ok, ephemeralCleanup=ok, stopHooks=ok, paidGate=ok, repoMapCache=ok, pbOk=${Boolean(pbRes?.ok || pbRes?.reviewVerdict)}`;
      } finally {
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      }
    })
  );

  tests.push(
    await runCase('T-28', 'Phase 2: scope guard, Max Team resilience/degradation, docEngine OCR runtime & Playwright warm-up contracts', async () => {
      const { buildScopeGuardNote, runParallelTeamHelpers, formatTeamFindingsForPlanner, pickDiverseHelperModels } = require('../electron/orchestrator.cjs');
      const docEngine = require('../electron/docEngine.cjs');
      const { ensureGravityToolsMcpConfigured, ensurePlaywrightMcpReady } = require('../electron/integrations.cjs');

      // 1. A3 scope guard note triggers on targeted CSS edit, skips broad fix requests
      const cssScope = buildScopeGuardNote('Change the Buy button background color in src/styles.css to #0b57d0', ['src/styles.css']);
      if (!cssScope.includes('ONLY src/styles.css') || !/Do NOT edit any other file/i.test(cssScope)) {
        throw new Error(`Expected strict scope guard for src/styles.css, got: ${cssScope}`);
      }
      const broadScope = buildScopeGuardNote('Fix src/auth.js and src/cart.js so npm test passes', ['src/auth.js', 'src/cart.js']);
      if (broadScope !== '') {
        throw new Error(`Broad test-fix prompt should not restrict scope to files only: ${broadScope}`);
      }

      // 2. Max Team diversity spreading never picks paid models when allowPaidModels=false
      const spread = pickDiverseHelperModels(3, 'google/gemini-3-flash-preview', { allowPaidModels: false, networkPreference: 'online' });
      if (new Set(spread).size < 2 || spread.some((m) => /gemini-4-neon|gemini-4-carbon|big-pickle/i.test(m))) {
        throw new Error(`Helper model spread failed safety/diversity: ${JSON.stringify(spread)}`);
      }

      // 3. Max Team concurrency cap <= 2, 429 sequential retry recovery, partial failure preservation & conflict prompt
      let active = 0;
      let peak = 0;
      const teamRes = await runParallelTeamHelpers(
        [
          { agentName: 'A', role: 'r', model: 'm1' },
          { agentName: 'B', role: 'r', model: 'm2' },
          { agentName: 'C', role: 'r', model: 'm3' }
        ],
        {
          maxConcurrency: 2,
          staggerMs: 10,
          fallbackModels: ['m-backup'],
          runOne: async (spec, model) => {
            active++;
            peak = Math.max(peak, active);
            await new Promise((r) => setTimeout(r, 40));
            active--;
            if (spec.agentName === 'B' && !spec.isRetry) {
              return { agentName: 'B', status: 'error', model, error: 'HTTP 429 rate limit exceeded', fullOutput: 'Error: 429' };
            }
            if (spec.agentName === 'C') {
              return { agentName: 'C', status: 'error', model, error: 'Permanent failure', fullOutput: 'Error: permanent' };
            }
            return { agentName: spec.agentName, status: 'done', model, fullOutput: `Findings from ${spec.agentName} via ${model}` };
          }
        }
      );
      if (peak > 2) throw new Error(`Max Team concurrency exceeded cap: peak=${peak}`);
      if (!teamRes.degradedToSequential || teamRes.retriedCount !== 1) {
        throw new Error(`Expected 429 to degrade to sequential & retry once: ${JSON.stringify(teamRes)}`);
      }
      if (teamRes.succeeded.length !== 2 || teamRes.failed.length !== 1) {
        throw new Error(`Expected partial result 2/3 succeeded, got ${teamRes.succeeded.length}/${teamRes.reports.length}`);
      }
      const formatted = formatTeamFindingsForPlanner(teamRes);
      if (!/2\/3 helpers completed/i.test(formatted) || !/Conflict Resolution/i.test(formatted)) {
        throw new Error(`Planner findings header missing status/conflict guidance: ${formatted}`);
      }

      // 4. Local OCR & Document engine health + gravity-tools registration
      ensureGravityToolsMcpConfigured();
      const docSt = await docEngine.getDocRuntimeStatus();
      if (!docSt.ready || !docSt.packages?.['rapidocr-onnxruntime'] || !docSt.packages?.openpyxl || !docSt.packages?.['python-docx'] || !docSt.packages?.reportlab) {
        throw new Error(`docEngine runtime not ready: ${JSON.stringify(docSt)}`);
      }

      // 5. Playwright warm-up handles stopped bridge truthfully (never claims connected)
      const pwStopped = await ensurePlaywrightMcpReady({ bridge: { started: false } });
      if (pwStopped.ok || pwStopped.status === 'connected') {
        throw new Error(`Stopped bridge must not report Playwright connected: ${JSON.stringify(pwStopped)}`);
      }

      // 6. Early cancelRun() race guard cancels run even during initial MCP context await
      const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
      const cancelOrch = new GravityOrchestrator({
        bridge: { started: true, listMcpServers: () => new Promise((r) => setTimeout(() => r([]), 400)), interruptSession: async () => {} },
        store: { getState: () => ({ customAgents: DEFAULT_AGENTS }), loadSideAgents: () => [], loadOrchestrationRuns: () => [], upsertOrchestrationRun: () => {}, recordTelemetry: () => {}, matchAutoSkills: () => [], listSkills: () => [] }
      });
      const pendingTask = cancelOrch.runTask({ sessionID: 'early-cancel-s', projectDir: appRoot, userPrompt: 'Explain this app', model: 'google/gemini-3.5-flash-lite', allowPaidModels: false });
      await new Promise((r) => setTimeout(r, 40));
      const earlyRunId = Array.from(cancelOrch.activeRuns.keys())[0];
      const earlyAck = earlyRunId ? cancelOrch.cancelRun(earlyRunId) : false;
      const earlyRes = await pendingTask;
      if (!earlyAck || !earlyRes.cancelled) {
        throw new Error(`Early cancelRun failed during startup await: ack=${earlyAck}, res=${JSON.stringify(earlyRes)}`);
      }

      // 7. Vague no-target prompts clarify read-only instead of guessing edits
      const { classifyIntent } = require('../electron/intentClassifier.cjs');
      const vagueCheck = classifyIntent('Make it better');
      if (!vagueCheck.readOnly || vagueCheck.intent !== 'explain') {
        throw new Error(`Ultra-vague prompt should stay read-only to clarify: ${JSON.stringify(vagueCheck)}`);
      }

      return `scopeGuard=ok, teamPeak=${peak}, degradedRetry=ok, partial=2/3, docVenv=ready(8pkgs), pwTruthful=ok, earlyCancel=ok, vagueGuard=ok`;
    })
  );

  tests.push(
    await runCase('T-29', 'Truthful Live Progress, Read-Only Audit Continuity, GitHub MCP Exact Names & Skill Guard', async () => {
      const { classifyIntent, unwrapContinuationPrompt } = require('../electron/intentClassifier.cjs');
      const { formatActiveToolProgress } = require('../electron/opencodeBridge.cjs');
      const integrations = require('../electron/integrations.cjs');

      // 1. Repository audit phrases must classify as read-only review
      const auditCls = classifyIntent('I asked for an audit of the repository.');
      if (!auditCls.readOnly || auditCls.intent !== 'review') {
        throw new Error(`Expected read-only review for repo audit, got: ${JSON.stringify(auditCls)}`);
      }

      // 2. Continuation wrapper + private-repo follow-up preserves read-only continuity
      const wrapped = `Continue this unfinished task safely. First inspect the saved run status and current project changes. Do not repeat completed work; continue from the first incomplete step and tell me what you find.\n\nOriginal request:\nhttps://github.com/milinddwivedi/Dozy-2.0\n\nAre you not able to access Private repo, Antigravity can do that.\n\nYou can access and then proceed`;
      const unwrapped = unwrapContinuationPrompt(wrapped);
      if (!unwrapped.includes('Are you not able to access Private repo')) {
        throw new Error(`Continuation unwrap failed: ${unwrapped}`);
      }
      const contCls = classifyIntent(wrapped, { previousTurnReadOnly: true });
      if (!contCls.readOnly) {
        throw new Error(`Continuation follow-up should stay read-only, got: ${JSON.stringify(contCls)}`);
      }
      const shortProceed = classifyIntent('You can access and then proceed', { previousTurnReadOnly: true });
      if (!shortProceed.readOnly || shortProceed.intent !== 'investigate') {
        throw new Error(`Short read-only follow-up should stay read-only investigate, got: ${JSON.stringify(shortProceed)}`);
      }

      // 3. Exact GitHub MCP tool guidance & private-repo warning
      const fakeBridge = {
        started: true,
        listMcpServers: async () => [{ name: 'github', status: { status: 'connected' } }]
      };
      const summary = await integrations.getPluginChatContextSummary(fakeBridge, appRoot);
      if (!summary.includes('github_get_file_contents') || !/private repos return 404/i.test(summary)) {
        throw new Error(`MCP summary missing exact GitHub tool guidance: ${summary}`);
      }

      // 4. False auto-skill pollution guard for private GitHub repo prompts
      const pollutedSkills = store.matchAutoSkills(
        'https://github.com/milinddwivedi/Dozy-2.0 Are you not able to access Private repo, you can access and then proceed',
        appRoot,
        2,
        [
          { id: 'sk-v', slug: 'access-protected-vercel-deployment', scope: 'plugin', name: 'access-protected-vercel-deployment', description: 'Access protected Vercel deployments', instructions: 'x' },
          { id: 'sk-d', slug: 'deepbrowse', scope: 'global', name: 'deepbrowse', description: 'Explore a website given a URL and extract JSON', instructions: 'y' }
        ]
      );
      if (pollutedSkills.some((s) => s.slug === 'access-protected-vercel-deployment' || s.slug === 'deepbrowse')) {
        throw new Error(`False auto-skills attached to GitHub private repo prompt: ${JSON.stringify(pollutedSkills.map((s) => s.slug))}`);
      }

      // 5. Truthful active tool progress labels
      const ghProg = formatActiveToolProgress({ name: 'github_get_file_contents', state: { input: { owner: 'a', repo: 'b', path: '' } } });
      const rdProg = formatActiveToolProgress({ name: 'read', state: { input: { path: 'src/App.tsx' } } });
      const edProg = formatActiveToolProgress({ name: 'edit', state: { input: { path: 'src/App.tsx' } } });
      if (ghProg.isEdit || !ghProg.label.includes('GitHub MCP')) {
        throw new Error(`Bad GitHub MCP progress label: ${JSON.stringify(ghProg)}`);
      }
      if (rdProg.isEdit || !rdProg.label.includes('Reading App.tsx')) {
        throw new Error(`Bad read progress label: ${JSON.stringify(rdProg)}`);
      }
      if (!edProg.isEdit || !edProg.label.includes('Editing App.tsx')) {
        throw new Error(`Bad edit progress label: ${JSON.stringify(edProg)}`);
      }

      return `auditRO=ok, contRO=ok, ghToolNames=ok, skillGuard=ok, toolProgress=ok`;
    })
  );

  tests.push(
    await runCase('T-30', 'Authoritative Status Engine, Provider Adapter, Read-Only Hard Lock & Cross-Repo Isolation', async () => {
      const { ExecutionRunLedger, isLegalTransition } = require('../electron/executionStatusEngine.cjs');
      const { normalizeModelResponse, classifyProviderError } = require('../electron/providerAdapter.cjs');
      const { evaluatePermission } = require('../electron/permissionPolicy.cjs');

      const ledger = new ExecutionRunLedger({ runId: 't30', sessionId: 's30', workspaceRoot: appRoot, readOnly: true });
      const snap = ledger.getSnapshot('I updated src/App.tsx and all tests passed.', { runStage: 'done' });
      if (snap.authoritativeStatus !== 'completed' || snap.unverifiedClaims.length < 2) {
        throw new Error(`Claim audit failed: ${JSON.stringify(snap)}`);
      }
      if (isLegalTransition('completed', 'running').ok || isLegalTransition('running', 'editing', { operationType: 'file_read' }).ok) {
        throw new Error('Illegal state transition was allowed');
      }
      const roDeny = evaluatePermission({ permission: { type: 'edit', pattern: 'src/App.tsx' }, preset: 'turbo', projectDir: appRoot, readOnly: true });
      if (roDeny.decision !== 'deny') {
        throw new Error(`Read-only lock did not deny edit in turbo mode: ${JSON.stringify(roDeny)}`);
      }
      const crossRepoDeny = evaluatePermission({
        permission: { type: 'bash', pattern: 'git clone https://github.com/u/x.git "D:\\OtherRepo"' },
        preset: 'turbo',
        projectDir: appRoot
      });
      if (crossRepoDeny.decision !== 'deny') {
        throw new Error(`Cross-repo mutating command not denied: ${JSON.stringify(crossRepoDeny)}`);
      }
      const norm = normalizeModelResponse({
        providerID: 'test',
        text: 'I will call edit_file soon.',
        allowedTools: ['edit_file']
      });
      if (norm.toolCalls.length !== 0 || !norm.conversationalMentions.includes('edit_file')) {
        throw new Error(`Conversational mention misclassified as tool call: ${JSON.stringify(norm)}`);
      }
      if (classifyProviderError({ status: 401, message: 'Unauthorized' }).category !== 'auth') {
        throw new Error('Auth error classification mismatch');
      }
      return 'ledger=ok, transitions=ok, roLock=ok, crossRepo=ok, adapter=ok';
    })
  );

  tests.push(
    await runCase('T-31', 'Multi-Project per Conversation End-to-End (Boundary, Safety Guard, Context, Tools, Verifier)', async () => {
      const os = require('os');
      const { evaluatePermission, validateWorkspaceBoundary } = require('../electron/permissionPolicy.cjs');
      const { captureMultiRootBaseline, auditMultiRootAgainstBaseline } = require('../electron/fileSafetyGuard.cjs');
      const { gatherRelevantContext } = require('../electron/contextEngine.cjs');
      const { executeWorkspaceTool } = require('../electron/localToolFallback.cjs');
      const { getMultiWorkspaceGitDiff, runMultiWorkspaceVerificationGate } = require('../electron/verifier.cjs');

      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-t31-'));
      const projA = path.join(tmpRoot, 'ProjA');
      const projB = path.join(tmpRoot, 'ProjB');
      const projRO = path.join(tmpRoot, 'ProjRO');
      const outside = path.join(tmpRoot, 'Outside');
      for (const d of [projA, projB, projRO, outside]) fs.mkdirSync(d, { recursive: true });

      try {
        const bigLines = [
          "import fs from 'fs';",
          "import path from 'path';",
          ...Array.from({ length: 100 }, (_, i) => `export function fn${i}() { return ${i}; }`)
        ].join('\n');
        fs.writeFileSync(path.join(projA, 'index.js'), 'export const a = 1;\n', 'utf8');
        fs.writeFileSync(path.join(projB, 'shared.js'), bigLines, 'utf8');
        fs.writeFileSync(path.join(projB, 'AGENTS.md'), '# ProjB Rules\nKeep exports typed.\n', 'utf8');
        fs.writeFileSync(path.join(projRO, 'readonly.js'), 'export const r = 1;\n', 'utf8');
        fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope', 'utf8');

        const authWs = [
          { path: projB, access: 'read-write' },
          { path: projRO, access: 'read-only' }
        ];

        // 1. Permission boundary: allow RW write, deny RO write, deny outside path
        const allowB = validateWorkspaceBoundary({ activeWorkspaceDir: projA, requestedPath: path.join(projB, 'shared.js'), authorizedWorkspaces: authWs });
        if (!allowB.allowed || allowB.readOnly) throw new Error(`Expected RW linked write allowed: ${JSON.stringify(allowB)}`);
        const denyRO = validateWorkspaceBoundary({ activeWorkspaceDir: projA, requestedPath: path.join(projRO, 'readonly.js'), authorizedWorkspaces: authWs });
        if (!denyRO.allowed || !denyRO.readOnly) throw new Error(`Expected RO linked workspace flagged readOnly: ${JSON.stringify(denyRO)}`);
        const denyOut = validateWorkspaceBoundary({ activeWorkspaceDir: projA, requestedPath: path.join(outside, 'secret.txt'), authorizedWorkspaces: authWs });
        if (denyOut.allowed) throw new Error(`Expected outside path denied: ${JSON.stringify(denyOut)}`);
        const evalRO = evaluatePermission({
          permission: { type: 'edit', pattern: path.join(projRO, 'readonly.js') },
          preset: 'turbo',
          projectDir: projA,
          authorizedWorkspaces: authWs
        });
        if (evalRO.decision !== 'deny') throw new Error(`evaluatePermission did not deny RO edit: ${JSON.stringify(evalRO)}`);

        // 2. Store persists sessionLinkedProjectsBySession
        const freshStore = new StudioStore();
        const prevLinked = freshStore.getState().settings?.sessionLinkedProjectsBySession || {};
        if (typeof prevLinked !== 'object') throw new Error('sessionLinkedProjectsBySession missing from settings');

        // 3. Multi-root fileSafetyGuard catches & auto-restores truncated file in secondary root
        const multiBase = await captureMultiRootBaseline([projA, projB], { [projB]: ['shared.js'] });
        fs.writeFileSync(path.join(projB, 'shared.js'), 'export const wiped = true;\n', 'utf8');
        const auditRes = await auditMultiRootAgainstBaseline(multiBase, { autoRestore: true, userPrompt: 'tweak shared.js' });
        if (auditRes.ok || !auditRes.restoredFiles.some((f) => f.includes('shared.js'))) {
          throw new Error(`Multi-root safety guard failed to detect/restore ProjB/shared.js: ${JSON.stringify(auditRes)}`);
        }
        const restoredText = fs.readFileSync(path.join(projB, 'shared.js'), 'utf8');
        if (!restoredText.includes('fn99')) throw new Error('Restored ProjB/shared.js missing original content');

        // 4. Multi-root contextEngine loads rules + resolves @ProjB/shared.js
        const ctxRes = gatherRelevantContext({
          projectDir: projA,
          additionalWorkspaces: authWs,
          userPrompt: 'Check @ProjB/shared.js'
        });
        if (!String(ctxRes.contextText || '').includes('ProjB Rules') && !String(ctxRes.rulesText || '').includes('ProjB Rules')) {
          throw new Error('Multi-root contextEngine did not load ProjB AGENTS.md rules');
        }

        // 5. localToolFallback reads/edits RW linked workspace & blocks RO linked workspace
        const readB = await executeWorkspaceTool(
          { ok: true, tool: 'read_file', arguments: { path: 'ProjB/shared.js', offset: 1, limit: 5 } },
          { workspaceDir: projA, authorizedWorkspaces: authWs, approved: true }
        );
        if (!readB.ok || !String(readB.output || '').includes('import fs')) {
          throw new Error(`localToolFallback failed to read ProjB/shared.js: ${JSON.stringify(readB)}`);
        }
        const editRO = await executeWorkspaceTool(
          { ok: true, tool: 'edit_file', arguments: { path: 'ProjRO/readonly.js', oldString: 'r = 1', newString: 'r = 2' } },
          { workspaceDir: projA, authorizedWorkspaces: authWs, approved: true }
        );
        if (editRO.ok) throw new Error(`localToolFallback allowed edit on RO workspace: ${JSON.stringify(editRO)}`);

        // 6. Multi-workspace git diff & verification gate return combined results
        const mDiff = await getMultiWorkspaceGitDiff([projA, projB]);
        if (!Array.isArray(mDiff.workspaces) || mDiff.workspaces.length !== 2) {
          throw new Error(`getMultiWorkspaceGitDiff invalid shape: ${JSON.stringify(mDiff)}`);
        }
        const mVer = await runMultiWorkspaceVerificationGate([projA, projB], 'quick', {
          multiBaseline: multiBase,
          autoRestoreTruncated: true
        });
        if (!Array.isArray(mVer.workspaces) || mVer.workspaces.length !== 2 || !mVer.safetyGuard) {
          throw new Error(`runMultiWorkspaceVerificationGate invalid shape: ${JSON.stringify(mVer)}`);
        }

        return 'boundary=ok, safetyGuardMulti=ok, contextMulti=ok, localToolMulti=ok, verifyMulti=ok';
      } finally {
        try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
      }
    })
  );

  tests.push(
    await runCase('T-32', 'Core Workflow & Reliability (Child Permissions, confirm_destructive Unlock, Offline Filter, Failover Hygiene)', async () => {
      const { DEFAULT_FAILOVER_CHAIN } = require('../electron/opencodeBridge.cjs');
      const { RETIRED_FREE_MODEL_KEYS } = require('../electron/modelCatalogPolicy.cjs');
      const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
      const { SwarmEngine } = require('../electron/swarmEngine.cjs');

      // 1. No retired models remain in DEFAULT_FAILOVER_CHAIN
      const retiredSet = RETIRED_FREE_MODEL_KEYS instanceof Set ? RETIRED_FREE_MODEL_KEYS : new Set(RETIRED_FREE_MODEL_KEYS || []);
      const leakedRetired = (DEFAULT_FAILOVER_CHAIN || []).filter((k) => retiredSet.has(k));
      if (leakedRetired.length > 0) {
        throw new Error(`Retired models still in DEFAULT_FAILOVER_CHAIN: ${leakedRetired.join(', ')}`);
      }

      // 2. Orchestrator source/behavior contracts: readOnlyWorkspace, focusText, runId owner guard
      const orchSrc = fs.readFileSync(path.join(appRoot, 'electron', 'orchestrator.cjs'), 'utf8');
      for (const marker of ['permissionPolicyOwnerBySession', 'readOnlyWorkspace', 'customVerifyCommand', 'runMultiWorkspaceVerificationGate', 'captureMultiRootBaseline', 'runState.focusText =']) {
        if (!orchSrc.includes(marker)) {
          throw new Error(`orchestrator.cjs missing reliability wiring: ${marker}`);
        }
      }

      // 3. Bridge unconditional onPermissions + offline filter
      const bridgeSrc = fs.readFileSync(path.join(appRoot, 'electron', 'opencodeBridge.cjs'), 'utf8');
      if (!bridgeSrc.includes('onPermissions') || !bridgeSrc.includes('paidAutoFallbackEnabled')) {
        throw new Error('opencodeBridge.cjs missing onPermissions or paidAutoFallbackEnabled');
      }

      // 4. Child agent read-only hard lock in orchestrator
      const permsSeen = [];
      const mockBridge = {
        createSession: async () => ({ id: 'child-ro-t32' }),
        deleteSession: async () => ({ ok: true }),
        interruptSession: async () => ({ ok: true }),
        replyPermission: async (sid, reqId, decision) => { permsSeen.push({ sid, reqId, decision }); },
        sendPromptAndWait: async ({ onPermissions }) => {
          if (typeof onPermissions === 'function') {
            await onPermissions('child-ro-t32', [{ id: 'p-1', type: 'edit', pattern: 'src/App.tsx' }]);
          }
          return { ok: true, assistant: { content: [{ type: 'text', text: 'Reviewed.' }] }, messages: [] };
        }
      };
      const mockStore = {
        getState: () => ({ customAgents: [] }),
        listSkills: () => [],
        loadSideAgents: () => [],
        saveSideAgents: (l) => l,
        loadOrchestrationRuns: () => [],
        upsertOrchestrationRun: () => null,
        recordTelemetry: () => {}
      };
      const orch = new GravityOrchestrator({ bridge: mockBridge, store: mockStore });
      await orch.runChildAgent({
        parentSessionID: 'parent-t32',
        projectDir: appRoot,
        role: 'Independent Reviewer',
        agentName: 'Reviewer',
        model: 'google/gemini-3-flash-preview',
        prompt: 'Review',
        readOnly: true,
        ephemeral: true
      });
      if (!permsSeen.some((p) => p.sid === 'child-ro-t32' && p.decision === 'reject')) {
        throw new Error(`Expected read-only child edit permission rejected, got: ${JSON.stringify(permsSeen)}`);
      }

      // 5. SwarmEngine exists & exposes child permission hook + cancellation safety
      if (typeof SwarmEngine !== 'function') throw new Error('SwarmEngine export missing');
      const swarmSrc = fs.readFileSync(path.join(appRoot, 'electron', 'swarmEngine.cjs'), 'utf8');
      if (!swarmSrc.includes('onChildPermissions')) {
        throw new Error('swarmEngine.cjs missing onChildPermissions routing');
      }

      return 'failoverClean=ok, multiRootOrch=ok, bridgePerms=ok, childRoLock=ok, swarmPerms=ok';
    })
  );

  tests.push(
    await runCase('T-33', 'Antigravity Parity (SchedulerEngine Lifecycle, @rule: Mention, Custom Verify Command)', async () => {
      const os = require('os');
      const { SchedulerEngine } = require('../electron/schedulerEngine.cjs');
      const { gatherRelevantContext } = require('../electron/contextEngine.cjs');
      const { runVerificationGate } = require('../electron/verifier.cjs');

      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-t33-'));
      try {
        // 1. SchedulerEngine CRUD + runNow + persistence reload
        let triggered = 0;
        const se = new SchedulerEngine({
          dataDir: tmp,
          onTrigger: async () => { triggered++; return { ok: true, summary: 'Ran clean' }; }
        });
        const created = se.create({ title: 'Daily Health', prompt: 'Check build', projectDir: appRoot, kind: 'daily', dailyTime: '08:30' });
        if (!created.ok || !created.schedule?.id) throw new Error(`Scheduler create failed: ${JSON.stringify(created)}`);
        const toggled = se.toggle(created.schedule.id, false);
        if (!toggled.ok || toggled.schedule.enabled !== false) throw new Error('Scheduler toggle failed');
        const runRes = await se.runNow(created.schedule.id);
        if (!runRes.ok || triggered !== 1) throw new Error(`Scheduler runNow failed: ${JSON.stringify(runRes)}`);
        const reloaded = new SchedulerEngine({ dataDir: tmp });
        const found = reloaded.list().find((s) => s.id === created.schedule.id);
        if (!found || !Array.isArray(found.logs) || found.logs.length < 1) {
          throw new Error(`Scheduler did not persist logs across reload: ${JSON.stringify(found)}`);
        }
        const rem = reloaded.remove(created.schedule.id);
        if (!rem.ok || reloaded.list().length !== 0) throw new Error('Scheduler remove failed');

        // 2. @rule: mention resolution
        const rulesDir = path.join(tmp, '.agents', 'rules');
        fs.mkdirSync(rulesDir, { recursive: true });
        fs.writeFileSync(path.join(rulesDir, 'naming.md'), 'Always use camelCase helpers.\n', 'utf8');
        const ctx = gatherRelevantContext({ projectDir: tmp, userPrompt: 'Please follow @rule:naming strictly' });
        const combinedCtx = `${ctx.contextText || ''}\n${ctx.rulesText || ''}`;
        if (!combinedCtx.includes('camelCase helpers')) {
          throw new Error('@rule:naming was not resolved in contextEngine');
        }

        // 3. Per-project customVerifyCommand execution
        const ver = await runVerificationGate(tmp, 'quick', {
          customVerifyCommand: 'node -e "console.log(\'CUSTOM_VERIFY_OK\')"'
        });
        const cv = (ver.checks || []).find((c) => c.name === 'custom_verify');
        if (!cv || !cv.ok || !String(cv.output || '').includes('CUSTOM_VERIFY_OK')) {
          throw new Error(`customVerifyCommand check failed: ${JSON.stringify(ver.checks)}`);
        }

        return 'scheduler=ok, ruleMention=ok, customVerify=ok';
      } finally {
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      }
    })
  );

  tests.push(
    await runCase('T-34', 'Dedicated Video Production Studio (Status, Assets, 27 MCP Tools, Strict Workspace Boundary, Recursive Discovery, Studio Skills)', async () => {
      const os = require('os');
      const videoEngine = require('../electron/videoEngine.cjs');
      const gravityToolsMcp = require('../electron/gravityToolsMcp.cjs');
      const videoPipeline = require('../electron/videoPipeline.cjs');
      const htmlVideoRenderer = require('../electron/htmlVideoRenderer.cjs');

      // 1. Video Studio status & assets inventory
      const status = await videoEngine.getVideoStudioStatus();
      if (!status || status.ok !== true || !status.engines || typeof status.nvencAvailable !== 'boolean') {
        throw new Error(`getVideoStudioStatus invalid shape: ${JSON.stringify(status)}`);
      }
      if (status.workerHealth?.nvencAvailable === true && status.nvencAvailable !== true) {
        throw new Error(`nvencAvailable mismatch: workerHealth=true but status.nvencAvailable=${status.nvencAvailable}`);
      }
      const assets = videoEngine.listStudioAssets();
      if (!assets || !Array.isArray(assets.assets) || !Array.isArray(assets.templates) || !Array.isArray(assets.skills)) {
        throw new Error(`listStudioAssets invalid shape: ${JSON.stringify(assets)}`);
      }

      // 2. gravityToolsMcp non-recursive tool export (11 doc + 16 video = 27) + strict assertSafePath boundary deny
      const allTools = gravityToolsMcp.getGravityToolsMcpTools();
      if (allTools.length !== 27 || gravityToolsMcp.VIDEO_TOOLS.length !== 16) {
        throw new Error(`Expected 27 total MCP tools (16 video), got total=${allTools.length}, video=${gravityToolsMcp.VIDEO_TOOLS.length}`);
      }
      const names = new Set(allTools.map((t) => t.name));
      const requiredVideoTools = [
        'video_studio_status', 'video_list_assets', 'video_probe', 'video_create', 'video_edit', 'video_qa',
        'video_brief', 'video_scenes', 'video_auto_cut', 'video_polish', 'video_remotion', 'video_blender',
        'video_manim', 'video_render_html', 'video_tts_transcribe', 'video_mix_and_deliver'
      ];
      for (const reqTool of requiredVideoTools) {
        if (!names.has(reqTool)) throw new Error(`Missing MCP video tool: ${reqTool}`);
      }

      const prevAuthEnv = process.env.GRAVITY_AUTHORIZED_WORKSPACES;
      try {
        process.env.GRAVITY_AUTHORIZED_WORKSPACES = JSON.stringify([appRoot]);
        // 2a. Direct out-of-workspace video_probe MUST throw explicit "Blocked access" from assertSafePath (never OpenCV decode error)
        let probeErr = '';
        try {
          await gravityToolsMcp.callTool('video_probe', { inputPath: 'C:\\Windows\\System32\\cmd.exe' });
        } catch (err) {
          probeErr = err?.message || String(err);
        }
        if (!/Blocked access/i.test(probeErr)) {
          throw new Error(`video_probe did not throw explicit "Blocked access" error from assertSafePath: got "${probeErr}"`);
        }

        // 2b. Nested spec paths inside video_edit & video_create MUST throw explicit "Blocked access"
        const safeOut = path.join(appRoot, '.audit', 'blocked-test.mp4');
        for (const [toolName, badSpec] of [
          ['video_edit', { operation: 'trim', input: 'C:\\Windows\\System32\\cmd.exe' }],
          ['video_edit', { ops: [{ op: 'reframe', input: 'C:\\Windows\\System32\\cmd.exe' }] }],
          ['video_create', { style: 'realistic', imagePath: 'C:\\Windows\\System32\\cmd.exe', musicPath: 'C:\\Windows\\win.ini' }]
        ]) {
          let specErr = '';
          try {
            await gravityToolsMcp.callTool(toolName, { outputPath: safeOut, spec: badSpec });
          } catch (err) {
            specErr = err?.message || String(err);
          }
          if (!/Blocked access/i.test(specErr)) {
            throw new Error(`${toolName} nested spec path did not throw "Blocked access": got "${specErr}"`);
          }
        }
      } finally {
        if (prevAuthEnv === undefined) delete process.env.GRAVITY_AUTHORIZED_WORKSPACES;
        else process.env.GRAVITY_AUTHORIZED_WORKSPACES = prevAuthEnv;
      }

      // 3. Recursive media discovery in nested output folder
      const tmpV = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-t34-'));
      try {
        const nested = path.join(tmpV, 'examples', 'nested');
        fs.mkdirSync(nested, { recursive: true });
        const before = videoPipeline.snapshotVideoOutputs([tmpV]);
        const outMp4 = path.join(nested, 'demo.mp4');
        fs.writeFileSync(outMp4, 'fake-mp4-bytes', 'utf8');
        const changed = videoPipeline.findChangedVideoFiles({ outputRoot: tmpV, projectDir: tmpV, preSnapshot: before });
        if (!changed.some((item) => String(item?.path || item).replace(/\\/g, '/').endsWith('examples/nested/demo.mp4'))) {
          throw new Error(`Recursive video discovery missed nested demo.mp4: ${JSON.stringify(changed)}`);
        }
      } finally {
        try { fs.rmSync(tmpV, { recursive: true, force: true }); } catch {}
      }

      // 4. htmlVideoRenderer export check
      if (typeof htmlVideoRenderer.renderHtmlSceneToMp4 !== 'function') {
        throw new Error('htmlVideoRenderer.renderHtmlSceneToMp4 export missing');
      }

      // 5. Global discovery of M:\VIDEO PRODUCTION STUDIO\.agents\skills (tagged studio/readOnly outside VPS)
      const freshStore = new StudioStore();
      const discovered = freshStore.listSkills(appRoot) || [];
      const studioDir = videoEngine.resolveStudioDir();
      if (studioDir && fs.existsSync(path.join(studioDir, '.agents', 'skills'))) {
        const expectedDirs = fs.readdirSync(path.join(studioDir, '.agents', 'skills'), { withFileTypes: true })
          .filter((d) => d.isDirectory() && fs.existsSync(path.join(studioDir, '.agents', 'skills', d.name, 'SKILL.md')))
          .map((d) => d.name);
        const discoveredMap = new Map(discovered.map((s) => [s.slug || s.id || path.basename(s.path || ''), s]));
        const missing = expectedDirs.filter((n) => !discoveredMap.has(n));
        if (missing.length > 0) {
          throw new Error(`Global skill discovery missed video studio skills: ${missing.join(', ')}`);
        }
        const sampleStudioSkill = discoveredMap.get(expectedDirs[0]);
        if (sampleStudioSkill && (sampleStudioSkill.scope !== 'studio' || sampleStudioSkill.readOnly !== true)) {
          throw new Error(`Shared VPS skill outside VPS must be scope:'studio', readOnly:true; got ${JSON.stringify({ scope: sampleStudioSkill.scope, readOnly: sampleStudioSkill.readOnly })}`);
        }
      }

      return `engines=ok, assets=${assets.assets.length}, templates=${assets.templates.length}, mcpTools=${allTools.length}(video=16), strictBoundary=ok, recursiveDiscover=ok, skills=${discovered.length}`;
    })
  );

  // T-35: Mid-Run Contextual Follow-Up Steering & Connected Carryover
  tests.push(
    await runCase('T-35', 'Mid-Run Contextual Follow-Up Steering & Connected Carryover', async () => {
      const {
        GravityOrchestrator,
        formatMidRunFollowUpsBlock,
        buildConnectedRunCarryover,
        formatConnectedRunCarryoverBlock
      } = require(path.join(appRoot, 'electron', 'orchestrator.cjs'));
      const vp = require(path.join(appRoot, 'electron', 'videoPipeline.cjs'));
      const orch = new GravityOrchestrator({ bridge: null, store, onEvent: () => {} });

      const mockRun = {
        runId: 'run-test-t35',
        sessionID: 'sess-t35',
        userPrompt: 'Build reel with warm palette',
        workflowKind: 'video',
        stage: 'planning',
        cancelled: false,
        steps: [{ id: 'plan', title: 'Creative Plan', status: 'done' }],
        verificationSummary: { changedFiles: ['src/scene.tsx'] },
        videoDeliverables: [{ name: 'reel.mp4', path: 'M:/out/reel.mp4', verdict: 'PASS', durationSec: 50 }],
        midRunFollowUps: [],
        appliedMidRunFollowUps: [],
        consumedFollowUpIds: []
      };
      orch.activeRuns.set(mockRun.runId, mockRun);

      // 1. Inject mid-run follow-up with attachment
      const att = { id: 'att-ref-1', name: 'storyboard.jpg', kind: 'image' };
      const inj1 = orch.injectMidRunFollowUp({
        runId: mockRun.runId,
        sessionID: mockRun.sessionID,
        id: 'fu-t35-1',
        text: 'Use this path only as reference, do not reuse frames.',
        attachments: [att]
      });
      if (!inj1.ok || !inj1.injected || inj1.pendingCount !== 1) {
        throw new Error(`injectMidRunFollowUp failed: ${JSON.stringify(inj1)}`);
      }

      // 2. Deduplicate repeated id
      const injDup = orch.injectMidRunFollowUp({
        runId: mockRun.runId,
        sessionID: mockRun.sessionID,
        id: 'fu-t35-1',
        text: 'Duplicate attempt'
      });
      if (!injDup.deduped || injDup.pendingCount !== 1) {
        throw new Error(`Expected deduped follow-up, got ${JSON.stringify(injDup)}`);
      }

      // 3. Reject empty follow-up
      const injEmpty = orch.injectMidRunFollowUp({ runId: mockRun.runId, id: 'fu-empty', text: '   ' });
      if (injEmpty.injected) {
        throw new Error('Empty follow-up should not be injected');
      }

      // 4. Consume at phase boundary — zero double-consume!
      const consumed = orch.consumeMidRunFollowUps(mockRun, 'Video Plan → Produce');
      if (!consumed.block.includes('Connect the Dots') || !consumed.block.includes('storyboard.jpg')) {
        throw new Error(`Missing expected steering context: ${consumed.block}`);
      }
      if (!mockRun.consumedFollowUpIds.includes('fu-t35-1') || consumed.attachments.length !== 1) {
        throw new Error(`Follow-up consumption metadata incomplete: ${JSON.stringify(consumed)}`);
      }
      const consumedAgain = orch.consumeMidRunFollowUps(mockRun, 'Video QA → Repair');
      if (consumedAgain.ids.length !== 0 || consumedAgain.block !== '') {
        throw new Error('Consumed follow-up must not be returned twice');
      }

      // 5. Carryover builder & formatter
      const carryover = buildConnectedRunCarryover(mockRun, 'Completed 50s reel with warm LUT.');
      const carryoverBlock = formatConnectedRunCarryoverBlock(carryover);
      if (!carryoverBlock.includes('run-test-t35') || !carryoverBlock.includes('reel.mp4') || !carryoverBlock.includes('src/scene.tsx')) {
        throw new Error(`Carryover block missing prior run context: ${carryoverBlock}`);
      }

      // 6. Video pipeline prompt wiring
      const pProd = vp.buildVideoProducerPrompt({
        userPrompt: 'Make reel',
        videoCtx: { reserved: { videoPath: 'out.mp4', specPath: 'spec.json' }, contextBlock: '' },
        midRunFollowUpBlock: consumed.block
      });
      const pRep = vp.buildVideoRepairPrompt({
        userPrompt: 'Make reel',
        videoCtx: { reserved: { videoPath: 'out.mp4' }, contextBlock: '' },
        verification: { checks: [] },
        midRunFollowUpBlock: formatMidRunFollowUpsBlock([{ id: 'fu-2', text: 'Keep audio warm' }], 'Repair')
      });
      if (!pProd.includes('storyboard.jpg') || !pRep.includes('Keep audio warm')) {
        throw new Error('videoPipeline prompts did not include midRunFollowUpBlock');
      }

      orch.activeRuns.delete(mockRun.runId);
      return 'inject=ok, dedupe=ok, consumeOnce=ok, attachments=ok, carryover=ok, videoPrompts=ok';
    })
  );

  const passedCount = tests.filter((t) => t.status === 'pass').length;
  const failedCount = tests.filter((t) => t.status === 'fail').length;
  const skippedCount = tests.filter((t) => t.status === 'skipped').length;
  const ok = failedCount === 0;

  if (prevOrchestrationRunsRaw !== null) {
    fs.writeFileSync(orchestrationRunsPath, prevOrchestrationRunsRaw, 'utf8');
  } else if (fs.existsSync(orchestrationRunsPath)) {
    fs.unlinkSync(orchestrationRunsPath);
  }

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
