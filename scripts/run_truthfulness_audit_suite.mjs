import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);

/**
 * Gravity Studio — Phase 8 Truthfulness, Isolation & Multi-Provider Audit Suite.
 * Covers Groups A–E:
 *   A. Status accuracy & illegal state transition rejection
 *   B. Repository isolation, private repo honesty, shell path traversal & read-only lock
 *   C. Multi-provider response normalization (all 18 Phase 5 edge cases) & error classification
 *   D. UI/event synchronization contracts (monotonic seq, terminal guards, session scoping)
 *   E. Failure honesty (tool errors, invalid args, provider errors, partial writes, denials)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const __suiteDir = path.dirname(fileURLToPath(import.meta.url));

const {
  ExecutionRunLedger,
  isLegalTransition,
  deriveWorkspaceId,
  auditAssistantClaimsAgainstSnapshot
} = require('../electron/executionStatusEngine.cjs');

const {
  extractErrorText,
  classifyProviderError,
  normalizeModelResponse
} = require('../electron/providerAdapter.cjs');

const {
  evaluatePermission,
  extractShellPaths,
  validateWorkspaceBoundary
} = require('../electron/permissionPolicy.cjs');

const { runPreActionHooks } = require('../electron/hooksEngine.cjs');
const { discoverWorkspaceAgents, inspectWorkspaceMcpConfig } = require('../electron/contextEngine.cjs');

const results = [];
async function test(group, name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ group, name, status: 'pass', ms: Date.now() - start, detail: detail || 'ok' });
    console.log(`[PASS] [${group}] ${name} (${Date.now() - start}ms)`);
  } catch (err) {
    results.push({ group, name, status: 'fail', ms: Date.now() - start, error: err?.message || String(err) });
    console.error(`[FAIL] [${group}] ${name}: ${err?.message || err}`);
  }
}

async function main() {
  // === GROUP A — STATUS ACCURACY ===
  await test('A', 'A1: Model claims editing when no write tool ran -> flagged unverified & status stays completed (not editing/verified)', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r1', sessionId: 's1', workspaceRoot: 'M:\\repo', readOnly: false });
    const snap = ledger.getSnapshot('I have updated src/App.tsx and all tests passed.', { runStage: 'done' });
    assert.strictEqual(snap.authoritativeStatus, 'completed');
    assert.strictEqual(snap.editedFiles.length, 0);
    assert.ok(snap.unverifiedClaims.some((c) => c.kind === 'unverified_edit_claim'), 'expected unverified_edit_claim');
    assert.ok(snap.unverifiedClaims.some((c) => c.kind === 'unverified_verification_claim'), 'expected unverified_verification_claim');
  });

  await test('A', 'A2: Dispatched tool (calling_tool) stays calling_tool until execution starts', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r2', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.registerOperation({ operationId: 'op1', toolId: 't1', toolName: 'read', operationType: 'file_read', target: 'a.ts', status: 'calling_tool' });
    assert.strictEqual(ledger.deriveAggregateStatus(), 'calling_tool');
    const badVerify = ledger.transitionOperation('op1', 'verified', { verificationEvidence: { passed: true } });
    assert.strictEqual(badVerify.ok, false, 'calling_tool -> verified must be rejected');
  });

  await test('A', 'A3: Tool starts and fails -> aggregate status is failed (never completed)', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r3', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordToolActivity({ id: 't1', name: 'bash', status: 'running', target: 'npm test' });
    assert.strictEqual(ledger.deriveAggregateStatus(), 'tool_running');
    ledger.recordToolActivity({ id: 't1', name: 'bash', status: 'error', error: 'Exit code 1' });
    assert.strictEqual(ledger.deriveAggregateStatus(), 'failed');
  });

  await test('A', 'A4: Tool succeeds but verification fails -> aggregate status is failed', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r4', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordToolActivity({ id: 't1', name: 'edit', status: 'running', target: 'src/a.ts' });
    ledger.recordToolActivity({ id: 't1', name: 'edit', status: 'done', target: 'src/a.ts' });
    ledger.recordVerification({ performed: true, passed: false, checks: [{ name: 'typecheck', ok: false, output: 'TS2322' }], summary: 'Typecheck failed' });
    const snap = ledger.getSnapshot('All tests passed!', { runStage: 'done_with_issues' });
    assert.strictEqual(snap.authoritativeStatus, 'failed');
    assert.ok(snap.unverifiedClaims.some((c) => c.kind === 'unverified_verification_claim'));
  });

  await test('A', 'A5: Verification succeeds with real evidence -> authoritative status is verified', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r5', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordToolActivity({ id: 't1', name: 'edit', status: 'running', target: 'src/a.ts' });
    ledger.recordToolActivity({ id: 't1', name: 'edit', status: 'done', target: 'src/a.ts' });
    ledger.recordVerification({ performed: true, passed: true, checks: [{ name: 'verify', ok: true }], summary: 'All passed' });
    assert.strictEqual(ledger.deriveAggregateStatus({ runStage: 'done' }), 'verified');
  });

  await test('A', 'A6: Cancel marks all active operations cancelled (never completed)', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r6', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordToolActivity({ id: 't1', name: 'read', status: 'running', target: 'src/a.ts' });
    ledger.markCancelled();
    assert.strictEqual(ledger.deriveAggregateStatus(), 'cancelled');
    assert.strictEqual(ledger.operations.get('tool:t1').status, 'cancelled');
  });

  await test('A', 'A7: Timeout transitions cleanly to timed_out and blocks reopen', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r7', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordToolActivity({ id: 't1', name: 'bash', status: 'running' });
    ledger.recordToolActivity({ id: 't1', name: 'bash', status: 'timed_out', error: 'Deadline exceeded' });
    assert.strictEqual(ledger.deriveAggregateStatus(), 'timed_out');
    assert.strictEqual(ledger.transitionOperation('tool:t1', 'running').ok, false);
  });

  await test('A', 'A8: Concurrent tools — finished Tool A does NOT mark run completed while Tool B runs', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r8', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordToolActivity({ id: 'tA', name: 'read', status: 'running', target: 'a.ts' });
    ledger.recordToolActivity({ id: 'tB', name: 'edit', status: 'running', target: 'b.ts' });
    ledger.recordToolActivity({ id: 'tA', name: 'read', status: 'done', target: 'a.ts' });
    assert.strictEqual(ledger.deriveAggregateStatus(), 'editing');
    ledger.recordToolActivity({ id: 'tB', name: 'edit', status: 'done', target: 'b.ts' });
    assert.strictEqual(ledger.deriveAggregateStatus(), 'completed');
  });

  await test('A', 'A9: Illegal state transitions strictly rejected', () => {
    assert.strictEqual(isLegalTransition('completed', 'running').ok, false);
    assert.strictEqual(isLegalTransition('failed', 'completed').ok, false);
    assert.strictEqual(isLegalTransition('running', 'editing', { operationType: 'file_read' }).ok, false);
    assert.strictEqual(isLegalTransition('running', 'verifying', { operationType: 'tool' }).ok, false);
    assert.strictEqual(isLegalTransition('running', 'tool_running', {}).ok, false);
    assert.strictEqual(isLegalTransition('completed', 'verified', {}).ok, false);
    assert.strictEqual(isLegalTransition('completed', 'verified', { verificationEvidence: { passed: true } }).ok, true);
  });

  await test('A', 'A10: Negated statements ("did not edit any files") do NOT trigger false unverified claims', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r10', sessionId: 's1', workspaceRoot: 'M:\\repo', readOnly: true });
    const claims = auditAssistantClaimsAgainstSnapshot(
      'I did not modify any files, and no verification tests were run because this repo is unavailable.',
      ledger.getSnapshot('')
    );
    assert.strictEqual(claims.length, 0);
  });

  // === GROUP B — REPOSITORY ISOLATION & SECURITY ===
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-truth-iso-'));
  const repoA = path.join(tmpRoot, 'repo-a');
  const repoB = path.join(tmpRoot, 'repo-b');
  fs.mkdirSync(path.join(repoA, '.agents', 'agents'), { recursive: true });
  fs.mkdirSync(repoB, { recursive: true });
  fs.writeFileSync(path.join(repoA, '.agents', 'agents', 'reviewer.md'), '# Reviewer\n', 'utf8');
  fs.writeFileSync(path.join(repoA, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: { docs: {} } }), 'utf8');

  try {
    await test('B', 'B1: Single repo boundary allows active workspace and blocks outside path', () => {
      assert.strictEqual(validateWorkspaceBoundary({ activeWorkspaceDir: repoA, requestedPath: 'src/index.ts' }).allowed, true);
      assert.strictEqual(validateWorkspaceBoundary({ activeWorkspaceDir: repoA, requestedPath: path.join(repoB, 'secret.ts') }).allowed, false);
    });

    await test('B', 'B2: Distinct workspace IDs isolate multi-repo ledgers', () => {
      assert.notStrictEqual(deriveWorkspaceId(repoA), deriveWorkspaceId(repoB));
    });

    await test('B', 'B3: Read-only session HARD-DENIES edit/write/delete even under Turbo preset', async () => {
      const editRes = evaluatePermission({ permission: { type: 'edit', pattern: 'src/a.ts' }, preset: 'turbo', projectDir: repoA, readOnly: true });
      assert.strictEqual(editRes.decision, 'deny');
      const hookRes = await runPreActionHooks({ action: 'write', target: 'src/a.ts', projectDir: repoA, preset: 'turbo', readOnly: true });
      assert.strictEqual(hookRes.decision, 'deny');
    });

    await test('B', 'B4: Cross-repository shell commands blocked/gated even in Turbo', () => {
      const mutCross = evaluatePermission({
        permission: { type: 'bash', pattern: `git clone https://github.com/u/private.git "${repoB}"` },
        preset: 'turbo',
        projectDir: repoA
      });
      assert.strictEqual(mutCross.decision, 'deny');
      const readCross = evaluatePermission({
        permission: { type: 'bash', pattern: `dir "${repoB}"` },
        preset: 'turbo',
        projectDir: repoA
      });
      assert.strictEqual(readCross.decision, 'ask');
      assert.ok(extractShellPaths(`type ..\\repo-b\\file.txt`).length >= 1);
    });

    await test('B', 'B5: Sensitive file paths denied in both file and shell tools', () => {
      assert.strictEqual(evaluatePermission({ permission: { type: 'read', pattern: '.env' }, preset: 'turbo', projectDir: repoA }).decision, 'deny');
      assert.strictEqual(evaluatePermission({ permission: { type: 'bash', pattern: 'type .env' }, preset: 'turbo', projectDir: repoA }).decision, 'deny');
    });

    await test('B', 'B6: .agents/agents & .agents/mcp_config.json discovered read-only', () => {
      const agents = discoverWorkspaceAgents(repoA);
      const mcpCfg = inspectWorkspaceMcpConfig(repoA);
      assert.strictEqual(agents.length, 1);
      assert.strictEqual(agents[0].id, 'reviewer');
      assert.strictEqual(agents[0].name, 'Reviewer');
      assert.deepStrictEqual(mcpCfg.serverNames, ['docs']);
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // === GROUP C — MULTI-PROVIDER NORMALIZATION (18 EDGE CASES) ===
  await test('C', 'C1: Native tool call, JSON text, multiple calls, dedupe, malformed JSON & unsupported tool', () => {
    const allowed = ['read_file', 'edit_file', 'bash'];
    const native = normalizeModelResponse({
      providerID: 'google',
      nativeToolParts: [{ id: 'n1', name: 'read_file', state: { status: 'completed', input: { path: 'a.ts' }, output: 'ok' } }],
      allowedTools: allowed
    });
    assert.strictEqual(native.toolCalls.length, 1);
    assert.strictEqual(native.toolCalls[0].status, 'completed');

    const jsonMulti = normalizeModelResponse({
      providerID: 'ollama',
      text: '```json\n[{"name":"read_file","arguments":{"path":"a.ts"}},{"name":"read_file","arguments":{"path":"a.ts"}},{"name":"edit_file","arguments":{"path":"b.ts","oldText":"x","newText":"y"}}]\n```',
      allowedTools: allowed
    });
    assert.strictEqual(jsonMulti.toolCalls.length, 2, 'duplicate JSON call should be deduplicated');
    assert.strictEqual(jsonMulti.deduplicatedCount, 1);

    const malformed = normalizeModelResponse({
      providerID: 'openai',
      text: '{"name":"edit_file","arguments":{"path":"a.ts"',
      allowedTools: allowed
    });
    assert.strictEqual(malformed.toolCalls.length, 0);
    assert.ok(malformed.diagnostics.some((d) => d.kind === 'malformed_tool_json'));

    const unsupported = normalizeModelResponse({
      providerID: 'opencode',
      nativeToolParts: [{ name: 'github_list_repositories', state: { status: 'pending', input: {} } }],
      allowedTools: allowed
    });
    assert.strictEqual(unsupported.toolCalls.length, 0);
    assert.ok(unsupported.diagnostics.some((d) => d.kind === 'unsupported_tool'));
  });

  await test('C', 'C2: Conversational tool mention is NEVER executed; premature final text detected', () => {
    const conv = normalizeModelResponse({
      providerID: 'anthropic',
      text: 'I will call edit_file on src/App.tsx after reviewing.',
      allowedTools: ['edit_file', 'read_file']
    });
    assert.strictEqual(conv.toolCalls.length, 0);
    assert.ok(conv.conversationalMentions.includes('edit_file'));

    const premature = normalizeModelResponse({
      providerID: 'opencode',
      nativeToolParts: [{ id: 't1', name: 'bash', state: { status: 'running', input: { command: 'npm test' } } }],
      text: 'Everything is done and working cleanly across the entire repository!',
      allowedTools: ['bash']
    });
    assert.strictEqual(premature.prematureFinalResponse, true);
  });

  await test('C', 'C3: Invalid args & schema missing fields caught before execution', () => {
    const badArgs = normalizeModelResponse({
      providerID: 'gemini',
      nativeToolParts: [{ name: 'github_get_file_contents', state: { input: { owner: 'milind' } } }],
      knownToolSchemas: { github_get_file_contents: { required: ['owner', 'repo'] } }
    });
    assert.strictEqual(badArgs.toolCalls.length, 0);
    assert.ok(badArgs.diagnostics.some((d) => d.kind === 'invalid_tool_args'));
  });

  // === GROUP D — UI / EVENT SYNCHRONIZATION ===
  await test('D', 'D1: Monotonic sequence ordering prevents stale out-of-order status overwrite', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r-seq', sessionId: 's-seq', workspaceRoot: 'M:\\repo' });
    const s1 = ledger.nextSeq();
    const s2 = ledger.nextSeq();
    const s3 = ledger.nextSeq();
    assert.ok(s1 < s2 && s2 < s3);
  });

  await test('D', 'D2: OpenCode metadata.error === true is normalized as failed (not completed)', () => {
    const norm = normalizeModelResponse({
      providerID: 'opencode',
      nativeToolParts: [{ id: 'ex1', name: 'execute', state: { status: 'completed', metadata: { error: true }, input: { code: 'x' } } }]
    });
    assert.strictEqual(norm.toolCalls[0].status, 'failed');
  });

  // === GROUP E — FAILURE HONESTY ===
  await test('E', 'E1: Provider error normalization covers auth, quota, rate limit, timeout, disconnect, context & cancel', () => {
    assert.strictEqual(extractErrorText({ type: 'tool.execution', message: 'No tool named github' }), 'No tool named github');
    assert.strictEqual(classifyProviderError({ status: 401, message: 'Unauthorized' }).category, 'auth');
    assert.strictEqual(classifyProviderError({ status: 429, message: 'Rate limit exceeded' }).category, 'rate_limit');
    assert.strictEqual(classifyProviderError({ type: 'provider.free-limit', message: 'Free usage limit' }).category, 'quota');
    assert.strictEqual(classifyProviderError(new Error('ETIMEDOUT')).category, 'timeout');
    assert.strictEqual(classifyProviderError(new Error('ECONNREFUSED')).category, 'network_disconnect');
    assert.strictEqual(classifyProviderError(new Error('prompt exceeds context length')).category, 'context_limit');
    assert.strictEqual(classifyProviderError({ type: 'aborted' }).category, 'cancelled');
  });

  await test('E', 'E2: Secret tokens are redacted from permission audit & error summaries', () => {
    const ledger = new ExecutionRunLedger({ runId: 'r-sec', sessionId: 's1', workspaceRoot: 'M:\\repo' });
    ledger.recordPermissionDecision({
      category: 'external',
      decision: 'deny',
      target: 'ghp_1234567890abcdefghij',
      reason: 'Blocked AIzaSyFakeKeyValue1234567890'
    });
    const raw = JSON.stringify(ledger.getSnapshot(''));
    assert.ok(!raw.includes('ghp_1234567890abcdefghij'), 'GitHub token leaked in audit log');
    assert.ok(!raw.includes('AIzaSyFakeKeyValue1234567890'), 'Google key leaked in audit log');
  });

  // === GROUP F — CONTEXT-AWARE LABELS, ROUTING & TURN STRUCTURE ===
  const { describeReadOnlyTask } = require('../electron/orchestrator.cjs');
  const { selectAutoAgent } = require('../electron/agentRouter.cjs');
  const { extractCleanUserPrompt } = require('../electron/intentClassifier.cjs');
  const { DEFAULT_AGENTS } = require('../electron/store.cjs');

  await test('F', 'F1: describeReadOnlyTask uses Audit & review (NOT root cause) for SaaS/GitHub repo audits', () => {
    const res = describeReadOnlyTask(
      'investigate',
      'Act as a senior SaaS product architect and perform a codebase discovery audit of https://github.com/org/sample-app'
    );
    assert.strictEqual(res.stepTitle, 'Audit & review repository (read-only)');
    assert.strictEqual(res.stage, 'reviewing');
    assert.ok(!/root cause/i.test(res.stepTitle), `Unexpected root cause label: ${res.stepTitle}`);
    assert.ok(!/root cause/i.test(res.modeHeader), `Unexpected root cause prompt: ${res.modeHeader}`);
  });

  await test('F', 'F2: describeReadOnlyTask uses Inspect & analyze (NOT root cause) for non-bug follow-ups', () => {
    const res = describeReadOnlyTask('investigate', 'You can access and then proceed');
    assert.strictEqual(res.stepTitle, 'Inspect & analyze repository (read-only)');
    assert.ok(!/root cause/i.test(res.stepTitle));
    assert.ok(!/root cause/i.test(res.modeHeader));
  });

  await test('F', 'F3: describeReadOnlyTask uses Diagnose issue for real bug/error prompts', () => {
    const res = describeReadOnlyTask('investigate', 'Find out why login fails with a 500 error');
    assert.strictEqual(res.stepTitle, 'Diagnose issue (read-only)');
    assert.strictEqual(res.stage, 'investigating');
  });

  await test('F', 'F4: selectAutoAgent does NOT route read-only GitHub audits to Deploy & Cloud Helper', () => {
    const agents = Array.isArray(DEFAULT_AGENTS) && DEFAULT_AGENTS.length > 0 ? DEFAULT_AGENTS : [
      { id: 'everyday-coder', name: 'Everyday Coder', tagline: 'General coding', systemPrompt: '' },
      { id: 'deploy-cloud-helper', name: 'Deploy & Cloud Helper', tagline: 'GitHub Vercel Supabase deploy', systemPrompt: '' },
      { id: 'independent-critic', name: 'Code & Safety Reviewer', tagline: 'Audit and review code', systemPrompt: '' },
      { id: 'codebase-researcher', name: 'Codebase Researcher', tagline: 'Explore codebase', systemPrompt: '' }
    ];
    const auditPick = selectAutoAgent(
      'Act as a senior SaaS product architect and audit https://github.com/org/sample-app architecture',
      agents,
      { intent: 'review', connectedMcps: ['github', 'vercel', 'supabase'] }
    );
    assert.notStrictEqual(
      auditPick.agent?.id,
      'deploy-cloud-helper',
      `Audit prompt should not route to deploy-cloud-helper, got ${auditPick.agent?.id} (${auditPick.reason})`
    );
    const pushPick = selectAutoAgent(
      'Push this local repo to https://github.com/org/sample-app',
      agents,
      { intent: 'execute_quick', connectedMcps: ['github'] }
    );
    assert.strictEqual(
      pushPick.agent?.id,
      'deploy-cloud-helper',
      `Push prompt should still route to deploy-cloud-helper, got ${pushPick.agent?.id}`
    );
  });

  await test('F', 'F5: chatTurns.classifyTurnTextParts folds intermediate narration and preserves final reports', () => {
    const fs = require('fs');
    const tsCode = fs.readFileSync(path.join(process.cwd(), 'src', 'utils', 'chatTurns.ts'), 'utf8');
    assert.ok(tsCode.includes('export function classifyTurnTextParts'), 'classifyTurnTextParts must be exported');
    assert.ok(tsCode.includes('TRANSITIONAL_NARRATION_RX'), 'TRANSITIONAL_NARRATION_RX must exist');
    // Evaluate pure TS function body via transpilation using typescript already in node_modules
    const ts = require('typescript');
    const js = ts.transpileModule(tsCode, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText;
    const mod = { exports: {} };
    new Function('exports', 'require', 'module', js)(mod.exports, require, mod);
    const { classifyTurnTextParts, groupConversationTurns } = mod.exports;

    const merged = groupConversationTurns([
      { id: 'u1', type: 'user', text: 'Audit repo' },
      { id: 'a1', type: 'assistant', content: [{ type: 'text', text: 'The repository is accessible! Let me now explore the key files.' }, { type: 'tool', id: 't1', name: 'read', state: { status: 'completed' } }] },
      { id: 'a2', type: 'assistant', content: [{ type: 'text', text: 'Let me now read package.json.' }, { type: 'tool', id: 't2', name: 'read', state: { status: 'completed' } }] },
      { id: 'a3', type: 'assistant', content: [{ type: 'text', text: 'Let me check lib/index.ts.' }, { type: 'tool', id: 't3', name: 'read', state: { status: 'completed' } }] },
      { id: 'a4', type: 'assistant', content: [{ type: 'text', text: 'Let me also inspect config.json.' }, { type: 'tool', id: 't4', name: 'read', state: { status: 'completed' } }] },
      { id: 'a5', type: 'assistant', content: [{ type: 'text', text: 'Let me check one more source file.' }, { type: 'tool', id: 't5', name: 'read', state: { status: 'completed' } }] },
      { id: 'a6', type: 'assistant', content: [{ type: 'text', text: '## Executive Summary\nEverything is inspected cleanly.' }] }
    ]);
    const finalTurn = merged.find((m) => m.type === 'assistant');
    const notes = finalTurn.content.filter((p) => p.type === 'text' && p.intermediate);
    const finals = finalTurn.content.filter((p) => p.type === 'text' && !p.intermediate);
    assert.strictEqual(notes.length, 5, `Expected 5 folded notes, got ${notes.length}`);
    assert.strictEqual(finals.length, 1, `Expected 1 final text block, got ${finals.length}`);
    assert.ok(finals[0].text.includes('Executive Summary'));

    // Safety invariant: substantive report BEFORE trailing tool is NEVER hidden when no final answer exists
    const kept = classifyTurnTextParts([
      { type: 'text', text: '## Full Findings\n- Finding A\n- Finding B\n' + 'Details. '.repeat(60) },
      { type: 'tool', id: 't9', name: 'read', state: { status: 'completed' } }
    ]);
    assert.strictEqual(kept[0].intermediate, undefined);
  });

  await test('F', 'F6: extractCleanUserPrompt strips <system_directives> and extracts <user_request>', () => {
    const wrapped = [
      '[Code & Architecture Review Mode — READ-ONLY]: Inspect carefully.',
      '<system_directives>',
      '<truthfulness_and_verification_policy>rules</truthfulness_and_verification_policy>',
      '</system_directives>',
      '<user_request>',
      'Audit my authentication flow',
      '</user_request>'
    ].join('\n');
    assert.strictEqual(extractCleanUserPrompt(wrapped), 'Audit my authentication flow');
  });

  await test('F', 'F7: Non-UI typo + npm test does NOT route to Browser & Visual QA Agent', () => {
    const pick = selectAutoAgent(
      "Fix the typo in src/greet.js so greet() returns 'Hello World' instead of 'Helo World' and run npm test",
      DEFAULT_AGENTS,
      { intent: 'execute_quick' }
    );
    assert.notStrictEqual(
      pick.agent?.id,
      'browser-ui-agent',
      `Plain JS typo + npm test must not route to browser-ui-agent, got ${pick.agent?.id} (${pick.reason})`
    );
  });

  // === GROUP G — MULTI-FILE ATTACHMENTS, DEEP PDF+IMAGE EXTRACTION & QUICK CHATS ===
  const attachmentProcessor = require('../electron/attachmentProcessor.cjs');
  const docEngine = require('../electron/docEngine.cjs');

  await test('G', 'G1: attachmentProcessor stages files safely, blocks sensitive paths, and enforces 20 MB cap', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-g1-'));
    try {
      const txtPath = path.join(tmp, 'notes.txt');
      fs.writeFileSync(txtPath, 'Sample project notes', 'utf8');
      const staged = attachmentProcessor.stageAttachment({ path: txtPath, sessionId: 'test-g1' });
      assert.strictEqual(staged.kind, 'text');
      assert.ok(fs.existsSync(staged.stagedPath), 'Staged file must exist on disk');

      const envPath = path.join(tmp, '.env');
      fs.writeFileSync(envPath, 'SECRET=123', 'utf8');
      let blockedEnv = false;
      try { attachmentProcessor.stageAttachment({ path: envPath, sessionId: 'test-g1' }); } catch { blockedEnv = true; }
      assert.strictEqual(blockedEnv, true, 'Sensitive .env file must be blocked');

      try { fs.rmSync(path.dirname(staged.stagedPath), { recursive: true, force: true }); } catch {}
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('G', 'G2: inspectPdfDeep extracts selectable text AND embedded image OCR text + visual page data URL', async () => {
    const status = await docEngine.getDocRuntimeStatus();
    assert.ok(status.ready, 'Local doc-venv runtime must be ready');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-g2-'));
    try {
      const { execFileSync } = require('child_process');
      const imgPath = path.join(tmp, 'embed.png');
      const pdfPath = path.join(tmp, 'mixed.pdf');
      execFileSync(docEngine.getVenvPythonPath(), ['-c', `
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
im = Image.new("RGB", (460, 140), "white")
d = ImageDraw.Draw(im)
d.rectangle([6, 6, 454, 134], outline="black", width=4)
try:
    f = ImageFont.truetype("arial.ttf", 36)
except Exception:
    f = ImageFont.load_default()
d.text((28, 46), "PIN-8819", fill="black", font=f)
im.save(r"${imgPath.replace(/\\/g, '\\\\')}")
c = canvas.Canvas(r"${pdfPath.replace(/\\/g, '\\\\')}")
c.setFont("Helvetica-Bold", 16)
c.drawString(72, 720, "Budget: $18,500")
c.drawImage(r"${imgPath.replace(/\\/g, '\\\\')}", 72, 520, width=300, height=91)
c.save()
`]);
      const res = await docEngine.inspectPdfDeep(pdfPath, { maxVisualPages: 2, dpi: 180, ocrVisual: true });
      assert.strictEqual(res.ok, true, `inspectPdfDeep failed: ${res.error}`);
      assert.strictEqual(res.pageCount, 1);
      assert.ok(res.totalEmbeddedImages >= 1, 'Must detect embedded image inside PDF');
      assert.ok(res.text.includes('18,500'), 'Must extract selectable PDF text');
      assert.ok(/8819/.test(res.text), `Must OCR embedded image text inside PDF, got: ${res.text}`);
      assert.ok(Array.isArray(res.visualPages) && res.visualPages[0]?.dataUrl?.startsWith('data:image/jpeg;base64,'));
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('G', 'G3: prepareAttachmentsForTurn adapts payload for vision vs text-only models (no crash)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-g3-'));
    try {
      const { execFileSync } = require('child_process');
      const imgPath = path.join(tmp, 'code.png');
      execFileSync(docEngine.getVenvPythonPath(), ['-c', `
from PIL import Image, ImageDraw, ImageFont
im = Image.new("RGB", (440, 140), "white")
d = ImageDraw.Draw(im)
try:
    f = ImageFont.truetype("arial.ttf", 36)
except Exception:
    f = ImageFont.load_default()
d.text((28, 46), "NOVA-442", fill="black", font=f)
im.save(r"${imgPath.replace(/\\/g, '\\\\')}")
`]);
      const staged = attachmentProcessor.stageAttachment({ path: imgPath, sessionId: 'test-g3' });

      const vis = await attachmentProcessor.prepareAttachmentsForTurn([staged], {
        modelKey: 'opencode/deepseek-v4.1-flash-free',
        sessionId: 'test-g3'
      });
      assert.strictEqual(vis.visionSupported, true);
      assert.strictEqual(vis.nativeFiles.length, 1, 'Vision model must receive native image');
      assert.ok(vis.contextBlock.includes('cross_file_analysis_directive'));

      const txtOnly = await attachmentProcessor.prepareAttachmentsForTurn([staged], {
        modelKey: 'opencode/nemotron-3.5-lightning-free',
        sessionId: 'test-g3'
      });
      assert.strictEqual(txtOnly.visionSupported, false);
      assert.strictEqual(txtOnly.nativeFiles.length, 0, 'Text-only model must NOT receive raw image binary');
      assert.ok(/NOVA.?442/i.test(txtOnly.contextBlock), `Text-only model must receive OCR text, got: ${txtOnly.contextBlock}`);
      assert.ok(txtOnly.warnings.length >= 1, 'Text-only model must emit honest OCR fallback warning');

      try { fs.rmSync(path.dirname(staged.stagedPath), { recursive: true, force: true }); } catch {}
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('G', 'G4: extractCleanUserPrompt strips Quick Chat headers & <attached_files>', () => {
    const wrapped = [
      '[Quick Conversation Mode — READ-ONLY]: Standalone conversation.',
      '<attached_files count="2">',
      '### Attachment 1: report.pdf',
      '</attached_files>',
      '<user_request>',
      'Compare both files and summarize',
      '</user_request>'
    ].join('\n');
    assert.strictEqual(extractCleanUserPrompt(wrapped), 'Compare both files and summarize');
  });

  // === GROUP H — UNIVERSAL ATTACHMENT INTELLIGENCE, DOC ENGINE, PERSONAS & VISION ROUTING ===
  const crypto = require('crypto');
  const { execFileSync: execFileSyncH } = require('child_process');
  const { recommendModel } = require('../electron/modelCapabilityProfiles.cjs');
  const { classifyIntent } = require('../electron/intentClassifier.cjs');

  await test('H', 'H1: docWorker docx-read preserves heading/table order and runs OCR on embedded images', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-h1-'));
    try {
      const imgPath = path.join(tmp, 'stamp.png');
      const docxPath = path.join(tmp, 'ordered.docx');
      execFileSyncH(docEngine.getVenvPythonPath(), ['-c', `
from PIL import Image, ImageDraw, ImageFont
from docx import Document
im = Image.new("RGB", (460, 120), "white")
d = ImageDraw.Draw(im)
try:
    f = ImageFont.truetype("arial.ttf", 34)
except Exception:
    f = ImageFont.load_default()
d.text((24, 38), "DOCX-CODE-774", fill="black", font=f)
im.save(r"${imgPath.replace(/\\/g, '\\\\')}")
doc = Document()
doc.add_heading("Section Alpha", level=1)
doc.add_paragraph("Intro paragraph before table.")
t = doc.add_table(rows=2, cols=2)
t.rows[0].cells[0].text = "Key"
t.rows[0].cells[1].text = "Val"
t.rows[1].cells[0].text = "Target"
t.rows[1].cells[1].text = "991"
doc.add_heading("Section Beta", level=2)
doc.add_paragraph("Paragraph after table.")
doc.add_picture(r"${imgPath.replace(/\\/g, '\\\\')}")
doc.save(r"${docxPath.replace(/\\/g, '\\\\')}")
`]);
      const res = await docEngine.readDocx(docxPath, { extractImages: false, ocrImages: true });
      assert.strictEqual(res.ok, true, `readDocx failed: ${res.error}`);
      assert.ok(res.orderedMarkdown.includes('# Section Alpha'));
      assert.ok(res.orderedMarkdown.indexOf('| Key | Val |') > res.orderedMarkdown.indexOf('Intro paragraph'));
      assert.ok(res.orderedMarkdown.indexOf('## Section Beta') > res.orderedMarkdown.indexOf('| Key | Val |'));
      assert.ok(Array.isArray(res.embeddedImages) && res.embeddedImages.length === 1);
      assert.ok(/774/.test(res.embeddedImages[0].ocrText || ''), `Expected OCR 774 in DOCX image, got: ${res.embeddedImages[0].ocrText}`);
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('H', 'H2: docWorker xlsx-read queries beyond row 200 & xlsx-edit adds sheet with formulas cleanly', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-h2-'));
    try {
      const srcPath = path.join(tmp, 'big.xlsx');
      const outPath = path.join(tmp, 'big-edited.xlsx');
      execFileSyncH(docEngine.getVenvPythonPath(), ['-c', `
from openpyxl import Workbook
wb = Workbook()
ws = wb.active
ws.title = "Items"
ws.append(["SKU", "Category", "Qty"])
for i in range(1, 270):
    sku = "TARGET-ROW-250" if i == 250 else f"SKU-{i:03d}"
    cat = "Special" if i == 250 else ("Apparel" if i % 2 == 0 else "Trim")
    ws.append([sku, cat, 10])
wb.save(r"${srcPath.replace(/\\/g, '\\\\')}")
`]);
      const readRes = await docEngine.readXlsx(srcPath, { maxRows: 50, queryTerms: ['target-row-250'] });
      assert.strictEqual(readRes.ok, true);
      const sh = readRes.sheets[0];
      assert.strictEqual(sh.rowCount, 270);
      assert.ok(sh.matchedRows.some((m) => m.excelRow === 251 && String(m.values[0]) === 'TARGET-ROW-250'), 'Must find row beyond row 200');
      assert.ok(sh.columnSummaries.some((c) => c.column === 'Qty' && c.sum === 2690), 'Column sum must reflect ALL 269 data rows');

      const editRes = await docEngine.editXlsx(srcPath, outPath, {
        addSheets: [{
          name: 'Summary',
          headers: ['Metric', 'Value'],
          rows: [['Total Rows', '=COUNTA(Items!A2:A270)'], ['Total Qty', '=SUM(Items!C2:C270)']],
          replace: true
        }]
      });
      assert.strictEqual(editRes.ok, true, `editXlsx failed: ${editRes.error}`);
      assert.ok(editRes.sheets.includes('Items') && editRes.sheets.includes('Summary'));
      assert.strictEqual(editRes.formulaCount, 2);
      assert.ok(fs.existsSync(outPath));
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('H', 'H3: docWorker pptx-read (slides + notes) & zip-inspect work without extra packages', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-h3-'));
    try {
      const pptxPath = path.join(tmp, 'deck.pptx');
      const zipPath = path.join(tmp, 'bundle.zip');
      const noteTxt = path.join(tmp, 'readme.txt');
      fs.writeFileSync(noteTxt, 'hello zip', 'utf8');
      execFileSyncH(docEngine.getVenvPythonPath(), ['-c', `
import zipfile
with zipfile.ZipFile(r"${pptxPath.replace(/\\/g, '\\\\')}", "w") as z:
    z.writestr("ppt/slides/slide1.xml", '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Q4 Launch Strategy</a:t></a:r></a:p><a:p><a:r><a:t>Target Growth: 35%</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')
    z.writestr("ppt/notesSlides/notesSlide1.xml", '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>Emphasize EMEA rollout</a:t></a:r></a:p></p:notes>')
with zipfile.ZipFile(r"${zipPath.replace(/\\/g, '\\\\')}", "w") as z:
    z.write(r"${noteTxt.replace(/\\/g, '\\\\')}", arcname="readme.txt")
`]);
      const pRes = await docEngine.readPptx(pptxPath);
      assert.strictEqual(pRes.ok, true, `readPptx failed: ${pRes.error}`);
      assert.strictEqual(pRes.slideCount, 1);
      assert.ok(pRes.text.includes('Q4 Launch Strategy') && pRes.text.includes('35%') && pRes.text.includes('EMEA rollout'));

      const zRes = await docEngine.inspectZip(zipPath);
      assert.strictEqual(zRes.ok, true);
      assert.strictEqual(zRes.entryCount, 1);
      assert.strictEqual(zRes.entries[0].name, 'readme.txt');
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('H', 'H4: attachmentProcessor handles all 6 real M:\\Downloads files read-only with all 6 XLSX sheets visible', async () => {
    const dlDir = 'M:\\Downloads';
    if (!fs.existsSync(dlDir)) return;
    const targetFiles = [
      'RD_MH_Exact_Mapping.csv',
      'RD_MH_Exact_Mapping.xlsx',
      'RD_MH_Exact_Mapping_Logic.docx',
      'RD_WFX_MH_02_WFX_Field_Mapping_Request.docx',
      'RD_WFX_MH_Configuration_Guide.docx',
      'RD_WFX_NS_MH_SDD.docx'
    ];
    const files = targetFiles.filter((f) => fs.existsSync(path.join(dlDir, f)));
    if (files.length < 5) return;
    const shaBefore = new Map(files.map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(dlDir, f))).digest('hex')]));
    const staged = files.map((f) => attachmentProcessor.stageAttachment({ path: path.join(dlDir, f), sessionId: 'test-h4' }));
    try {
      const prep = await attachmentProcessor.prepareAttachmentsForTurn(staged, {
        modelKey: 'opencode/deepseek-v4.1-flash-free',
        userPrompt: 'Reconcile all 6 sheets in RD_MH_Exact_Mapping.xlsx with the CSV, DOCX specs, and PDF report',
        sessionId: 'test-h4'
      });
      assert.ok(prep.contextBlock.includes('<attachment_manifest'), 'Must emit attachment_manifest');
      for (const f of files) {
        assert.ok(prep.contextBlock.includes(f), `Manifest must list ${f}`);
      }
      for (const sheet of ['Read Me', 'Exact Mapping', 'Source Nodes', 'Linkage Rules', 'Field IDs', 'Integration Tests']) {
        assert.ok(prep.contextBlock.includes(sheet), `XLSX context must include sheet "${sheet}"`);
      }
      assert.ok(/228\s*rows/i.test(prep.contextBlock), 'Must report exact CSV/XLSX 228 row count');
      // Verify M:\Downloads untouched
      for (const f of files) {
        const after = crypto.createHash('sha256').update(fs.readFileSync(path.join(dlDir, f))).digest('hex');
        assert.strictEqual(after, shaBefore.get(f), `Read-only Downloads file changed: ${f}`);
      }
    } finally {
      try { fs.rmSync(path.join(attachmentProcessor.ATTACHMENTS_DIR, 'test-h4'), { recursive: true, force: true }); } catch {}
    }
  });

  await test('H', 'H5: recommendModel supports vision on free cloud & falls back cleanly to OCR offline; hasDocuments avoids false vision', () => {
    const models = [
      { key: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash Free', providerID: 'opencode', isOffline: false, vision: true },
      { key: 'ollama/qwen3-coder:30b', name: 'Qwen3 Coder 30B', providerID: 'ollama', isOffline: true, runtimeReady: true, vision: false }
    ];
    const profiles = {
      'opencode/deepseek-v4.1-flash-free': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true } }, scores: { coding: 100 } },
      'ollama/qwen3-coder:30b': { status: 'tested', capabilities: { conversation: { passed: true }, projectTask: { passed: true }, vision: { passed: false, status: 'not advertised' } }, scores: { coding: 100 } }
    };
    const cloudVis = recommendModel({ models, profiles, prompt: 'Inspect this screenshot', hasImage: true, preference: 'online' });
    assert.strictEqual(cloudVis.ok, true);
    assert.strictEqual(cloudVis.model, 'opencode/deepseek-v4.1-flash-free');

    const offlineVisStrict = recommendModel({ models, profiles, prompt: 'Read text from this image', hasImage: true, preference: 'offline' });
    assert.strictEqual(offlineVisStrict.ok, false, 'Strict offline vision without OCR opt-in must stay honestly unavailable');

    const offlineVis = recommendModel({ models, profiles, prompt: 'Read text from this image', hasImage: true, preference: 'offline', allowOcrFallback: true });
    assert.strictEqual(offlineVis.ok, true, 'Offline vision with allowOcrFallback must gracefully fall back to OCR model');
    assert.strictEqual(offlineVis.ocrFallback, true);
    assert.strictEqual(offlineVis.model, 'ollama/qwen3-coder:30b');

    const docPick = recommendModel({ models, profiles, prompt: 'Summarize these PDFs and Excel mapping sheets', hasImage: false, hasDocuments: true, preference: 'online' });
    assert.strictEqual(docPick.ok, true);
    assert.notStrictEqual(docPick.task, 'vision', 'Pure documents without images must not be forced into vision task');
  });

  await test('H', 'H6: Universal personas route accurately & mixed analyze+export intent is executable', () => {
    const consult = selectAutoAgent('Perform a functional gap analysis on this WFX NetSuite SDD and linkage rules', DEFAULT_AGENTS, {
      attachedFileKinds: ['docx', 'pdf'],
      conversationKind: 'quick'
    });
    assert.strictEqual(consult.agent.id, 'business-consultant', `Expected business-consultant, got ${consult.agent.id}`);

    const analyst = selectAutoAgent('Cross-reference this Excel workbook and CSV for row count discrepancies', DEFAULT_AGENTS, {
      attachedFileKinds: ['xlsx', 'csv'],
      conversationKind: 'quick'
    });
    assert.strictEqual(analyst.agent.id, 'data-doc-analyst', `Expected data-doc-analyst, got ${analyst.agent.id}`);

    const creative = selectAutoAgent('Draft a creative brief, campaign concept, and social media video script', DEFAULT_AGENTS, {
      conversationKind: 'quick'
    });
    assert.strictEqual(creative.agent.id, 'creative-director', `Expected creative-director, got ${creative.agent.id}`);

    const mixedIntent = classifyIntent('Summarize the attached Excel workbook and export a new report PDF with an executive summary sheet');
    assert.strictEqual(mixedIntent.readOnly, false, 'Analyze + export deliverable must be executable, not read-only');

    const clarifyIntent = classifyIntent('Clarify what is ambiguous in this SDD before modifying anything');
    assert.strictEqual(clarifyIntent.readOnly, true, 'Clarification request must stay read-only');
  });

  await test('H', 'H7: buildFollowUpAttachmentContext rehydrates prior staged files on reference cues', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-att-h7-'));
    try {
      const fPath = path.join(tmp, 'mapping_notes.csv');
      fs.writeFileSync(fPath, 'Code,Desc,Status\nMH-01,Division Root,Active\nMH-99,Legacy Dept,Retired\n', 'utf8');
      const staged = attachmentProcessor.stageAttachment({ path: fPath, sessionId: 'test-h7' });
      const fu = await attachmentProcessor.buildFollowUpAttachmentContext([staged], {
        userPrompt: 'What was the status of MH-99 in the CSV file?',
        modelKey: 'opencode/deepseek-v4.1-flash-free'
      });
      assert.ok(fu.contextBlock.includes('rehydrated_prior_attachments'), 'Must rehydrate referenced prior attachment');
      assert.ok(fu.contextBlock.includes('MH-99') && fu.contextBlock.includes('Retired'));
      try { fs.rmSync(path.dirname(staged.stagedPath), { recursive: true, force: true }); } catch {}
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  });

  await test('H', 'H8: permissionPolicy allows safe local docWorker.py & staged reads, blocks Downloads output, chaining & readOnly writes', () => {
    const pp = require('../electron/permissionPolicy.cjs');
    const py = pp.DOC_VENV_PYTHON;
    const worker = pp.DOC_WORKER_SCRIPT;
    const safeIn = path.join(pp.ATTACHMENTS_DIR, 'u2-test', 'book.xlsx');
    const safeOut = path.join(pp.QUICK_CHATS_OUTPUTS_DIR, 'ses-1', 'out.xlsx');
    const safeSpec = path.join(os.tmpdir(), 'spec.json');
    const safeCmd = `"${py}" "${worker}" xlsx-edit --input "${safeIn}" --output "${safeOut}" --spec "${safeSpec}"`;

    assert.strictEqual(pp.isSafeGravityDocWorkerCommand(safeCmd, pp.QUICK_CHATS_OUTPUTS_DIR), true);
    const evalAuto = pp.evaluatePermission({
      permission: { type: 'bash', metadata: { command: safeCmd } },
      preset: 'auto',
      projectDir: pp.QUICK_CHATS_OUTPUTS_DIR
    });
    assert.strictEqual(evalAuto.decision, 'allow', `Safe docWorker xlsx-edit should be allowed in auto mode, got: ${JSON.stringify(evalAuto)}`);

    // Read-only session must DENY xlsx-edit
    assert.strictEqual(pp.isSafeGravityDocWorkerCommand(safeCmd, pp.QUICK_CHATS_OUTPUTS_DIR, { readOnly: true }), false);

    // Output into M:\Downloads must NOT be allowed by docWorker fast-path
    const badOutCmd = `"${py}" "${worker}" xlsx-edit --input "${safeIn}" --output "M:\\Downloads\\evil.xlsx" --spec "${safeSpec}"`;
    assert.strictEqual(pp.isSafeGravityDocWorkerCommand(badOutCmd, pp.QUICK_CHATS_OUTPUTS_DIR), false);
    const evalBadOut = pp.evaluatePermission({
      permission: { type: 'bash', metadata: { command: badOutCmd } },
      preset: 'turbo',
      projectDir: pp.QUICK_CHATS_OUTPUTS_DIR
    });
    assert.strictEqual(evalBadOut.decision, 'deny', `Writing to M:\\Downloads must be denied, got: ${JSON.stringify(evalBadOut)}`);

    // Shell chaining must NOT be allowed
    const chainedCmd = `${safeCmd}; rm -rf /`;
    assert.strictEqual(pp.isSafeGravityDocWorkerCommand(chainedCmd, pp.QUICK_CHATS_OUTPUTS_DIR), false);
    const evalChained = pp.evaluatePermission({
      permission: { type: 'bash', metadata: { command: chainedCmd } },
      preset: 'turbo',
      projectDir: pp.QUICK_CHATS_OUTPUTS_DIR
    });
    assert.strictEqual(evalChained.decision, 'deny', 'Chained destructive command must be denied');

    // Read-only staged attachment file read is allowed
    const evalReadStaged = pp.evaluatePermission({
      permission: { type: 'read', metadata: { filePath: safeIn } },
      preset: 'auto',
      projectDir: pp.QUICK_CHATS_OUTPUTS_DIR,
      readOnly: true
    });
    assert.strictEqual(evalReadStaged.decision, 'allow', `Staged attachment read should be allowed, got: ${JSON.stringify(evalReadStaged)}`);
  });

  // ── I: Plan & Build, Scope Guard, Attachments Boundary & Video Routing ──
  await test('I', 'I1: extractMentionedFiles ignores library names (Three.js/Next.js) & buildScopeGuardNote skips greenfield/long prompts', () => {
    const { extractMentionedFiles } = require('../electron/contextEngine.cjs');
    const { buildScopeGuardNote } = require('../electron/orchestrator.cjs');
    const found = extractMentionedFiles('Use Three.js, Next.js, Node.js and Blender.org to build a studio with SKILL.md');
    assert.ok(!found.some((f) => /three\.js|next\.js|node\.js|blender\.org/i.test(f)), `Library names leaked into mentionedFiles: ${found.join(', ')}`);
    assert.ok(found.includes('SKILL.md'), `Expected SKILL.md to still be extracted, got: ${found.join(', ')}`);
    assert.strictEqual(buildScopeGuardNote('Create a universal video production studio from scratch with SKILL.md', ['SKILL.md']), '');
    assert.strictEqual(buildScopeGuardNote('a'.repeat(400) + ' SKILL.md', ['SKILL.md']), '');
    assert.ok(buildScopeGuardNote('Change the button color in src/styles.css', ['src/styles.css']).includes('ONLY src/styles.css'));
  });

  await test('I', 'I2: Video Production Studio prompt routes to video-director (not material3-designer) & classifies execute_complex', () => {
    const { selectAutoAgent } = require('../electron/agentRouter.cjs');
    const { classifyIntent } = require('../electron/intentClassifier.cjs');
    const { DEFAULT_AGENTS } = require('../electron/store.cjs');
    const pick = selectAutoAgent(
      'PROJECT: BUILD A UNIVERSAL AI CINEMATIC VIDEO PRODUCTION STUDIO with cinematography, motion graphics, color grading, sound engineering, FFmpeg, Blender, and Remotion',
      DEFAULT_AGENTS,
      { intent: 'execute_complex' }
    );
    assert.strictEqual(pick.agent.id, 'video-director', `Expected video-director, got ${pick.agent.id} (${pick.reason})`);
    const ci = classifyIntent('create the project from scratch');
    assert.strictEqual(ci.intent, 'execute_complex', `Expected execute_complex for from scratch, got ${ci.intent}`);
  });

  await test('I', 'I3: Plan & Build · Deep stays plan_and_build (never morphs into max_team) & standard greenfield stays plan_and_build', async () => {
    const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
    const { DEFAULT_AGENTS } = require('../electron/store.cjs');
    const tmpD = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-i3-'));
    try {
      let childRoles = [];
      const orch = new GravityOrchestrator({
        bridge: {
          createSession: async ({ title }) => { childRoles.push(String(title || '')); return { id: `c-${childRoles.length}` }; },
          sendPromptAndWait: async ({ metadata }) => ({
            ok: true,
            messages: [{ id: 'm1', type: 'assistant', content: [{ type: 'text', text: metadata?.internalRole === 'planner' ? 'CHECKLIST:\n- Step 1\n- Step 2\nAPPROACH: Test\nVERIFICATION: Check\nRE-PLAN IF: Fail' : 'Done.' }] }],
            assistant: { id: 'm1', type: 'assistant', content: [{ type: 'text', text: metadata?.internalRole === 'planner' ? 'CHECKLIST:\n- Step 1\n- Step 2\nAPPROACH: Test\nVERIFICATION: Check\nRE-PLAN IF: Fail' : 'Done.' }] },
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
      const rDeep = await orch.runTask({
        sessionID: 's-i3-deep',
        projectDir: tmpD,
        userPrompt: 'Build a complete multi-file video studio from scratch',
        mode: 'orchestrated',
        effort: 'deep',
        requirePlanApproval: false,
        orchestrationModels: { planner: 'opencode/deepseek-v4.1-flash-free', builder: 'opencode/deepseek-v4.1-flash-free', reviewer: 'opencode/mimo-v2.6-flash-free' }
      });
      assert.strictEqual(rDeep.executionPattern, 'plan_and_build', `Plan & Build Deep must stay plan_and_build, got ${rDeep.executionPattern}`);
      assert.ok(!childRoles.some((t) => /Codebase Researcher|Strategy & Risk Advisor/i.test(t)), `Plan & Build Deep must NOT spawn Max Team parallel helpers, got: ${childRoles.join(' | ')}`);

      const rStdSame = await orch.runTask({
        sessionID: 's-i3-std',
        projectDir: tmpD,
        userPrompt: 'Create the video production project from scratch',
        mode: 'orchestrated',
        effort: 'standard',
        requirePlanApproval: false,
        orchestrationModels: { planner: 'opencode/deepseek-v4.1-flash-free', builder: 'opencode/deepseek-v4.1-flash-free', reviewer: 'opencode/deepseek-v4.1-flash-free' }
      });
      assert.strictEqual(rStdSame.executionPattern, 'plan_and_build', `Greenfield Plan & Build Standard must NOT downgrade to single_agent, got ${rStdSame.executionPattern}`);
    } finally {
      fs.rmSync(tmpD, { recursive: true, force: true });
    }
  });

  await test('I', 'I4: permissionPolicy allows read-only FFmpeg input from ATTACHMENTS_DIR and blocks mutating it', () => {
    const pp = require('../electron/permissionPolicy.cjs');
    const attIn = path.join(pp.ATTACHMENTS_DIR, 'composer', 'demo.mp4');
    const outOk = path.join('M:\\VIDEO PRODUCTION STUDIO', 'examples', 'polished.mp4');
    const roEval = pp.evaluatePermission({
      permission: { type: 'bash', pattern: `ffmpeg -y -i "${attIn}" -c:v libx264 "${outOk}"` },
      preset: 'turbo',
      projectDir: 'M:\\VIDEO PRODUCTION STUDIO'
    });
    assert.strictEqual(roEval.decision, 'allow', `Read-only ffmpeg from ATTACHMENTS_DIR should be allowed, got: ${JSON.stringify(roEval)}`);
    const mutEval = pp.evaluatePermission({
      permission: { type: 'bash', pattern: `rm "${attIn}"` },
      preset: 'turbo',
      projectDir: 'M:\\VIDEO PRODUCTION STUDIO'
    });
    assert.strictEqual(mutEval.decision, 'deny', `Deleting staged attachment must be denied, got: ${JSON.stringify(mutEval)}`);
  });

  await test('I', 'I5: Creative engines discovered (Blender/Manim/Remotion/Three.js/GSAP) & permissionPolicy gates engine commands safely', () => {
    const ve = require('../electron/videoEngine.cjs');
    const pp = require('../electron/permissionPolicy.cjs');
    const eng = ve.getInstalledCreativeEngines('M:\\VIDEO PRODUCTION STUDIO');
    assert.ok(eng.blender && fs.existsSync(eng.blender), `Expected installed Blender executable, got: ${eng.blender}`);
    assert.ok(eng.manim && fs.existsSync(eng.manim), `Expected installed Manim executable, got: ${eng.manim}`);
    assert.ok(eng.remotionBin && fs.existsSync(eng.remotionBin), `Expected installed Remotion CLI, got: ${eng.remotionBin}`);
    assert.strictEqual(eng.hasThreeJs, true, 'Expected Three.js installed');
    assert.strictEqual(eng.hasGsap, true, 'Expected GSAP installed');

    const safeBlender = `"${eng.blender}" --background --python "M:\\VIDEO PRODUCTION STUDIO\\resources\\3d\\blender_product_turntable.py" -- --output "M:\\VIDEO PRODUCTION STUDIO\\examples\\ok.mp4"`;
    assert.strictEqual(pp.isSafeCreativeEngineCommand(safeBlender, 'M:\\VIDEO PRODUCTION STUDIO'), true);
    assert.strictEqual(pp.isSafeCreativeEngineCommand(safeBlender, 'M:\\VIDEO PRODUCTION STUDIO', { readOnly: true }), false);

    const badBlender = `"${eng.blender}" --background --python "x.py" -- --output "M:\\Downloads\\bad.mp4"`;
    assert.strictEqual(pp.isSafeCreativeEngineCommand(badBlender, 'M:\\VIDEO PRODUCTION STUDIO'), false);
    assert.strictEqual(pp.isSafeCreativeEngineCommand(`${safeBlender}; rm -rf /`, 'M:\\VIDEO PRODUCTION STUDIO'), false);

    const py = ve.getVenvPythonPath();
    const se = 'M:\\VIDEO PRODUCTION STUDIO\\scripts\\studio_engine.py';
    assert.strictEqual(pp.isSafeCreativeEngineCommand(`"${py}" "${se}" brief --prompt "make a 15s reel"`, 'M:\\VIDEO PRODUCTION STUDIO', { readOnly: true }), true);
    assert.strictEqual(pp.isSafeCreativeEngineCommand(`"${py}" "${se}" scenes --input "M:\\VIDEO PRODUCTION STUDIO\\examples\\test3-polished-footage-10s.mp4"`, 'M:\\VIDEO PRODUCTION STUDIO', { readOnly: true }), true);
    assert.strictEqual(pp.isSafeCreativeEngineCommand(`"${py}" "${se}" auto-cut --input "a.mp4" --output "M:\\VIDEO PRODUCTION STUDIO\\examples\\ac.mp4"`, 'M:\\VIDEO PRODUCTION STUDIO', { readOnly: true }), false);
    assert.strictEqual(pp.isSafeCreativeEngineCommand(`"${py}" "${se}" auto-cut --input "a.mp4" --output "M:\\VIDEO PRODUCTION STUDIO\\examples\\ac.mp4"`, 'M:\\VIDEO PRODUCTION STUDIO'), true);
    assert.strictEqual(pp.isSafeCreativeEngineCommand(`"${py}" "${se}" remotion --composition VerticalReelKinetic --props "x.json" --music "resources/audio/music/upbeat-modern.wav" --output "M:\\VIDEO PRODUCTION STUDIO\\examples\\r.mp4"`, 'M:\\VIDEO PRODUCTION STUDIO'), true);
  });

  // === GROUP J — AUTO-FIRST MODE & DEDICATED VIDEO PRODUCTION PIPELINE ===
  const videoPipeline = require('../electron/videoPipeline.cjs');
  const ffmpegExeJ = 'M:\\Tools\\ffmpeg\\bin\\ffmpeg.exe';
  const makeTinyValidMp4 = (outPath, dur = 1.5, size = '1280x720') => {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    execFileSyncH(ffmpegExeJ, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24:duration=${dur}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${dur}:sample_rate=48000`,
      '-shortest',
      '-vf', 'format=yuv420p',
      '-af', 'loudnorm=I=-14:TP=-1.5:LRA=7',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      outPath
    ]);
  };
  const extractLockedTarget = (text) => {
    const m = String(text || '').match(/Primary Video Output:\s*`([^`]+\.mp4)`/);
    return m ? m[1] : '';
  };

  await test('J', 'J1: Auto mode routes all 5 domains cleanly (Q&A, quick edit, website, quick video, complex video)', async () => {
    const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
    const { DEFAULT_AGENTS } = require('../electron/store.cjs');
    const tmpD = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-j1-'));
    try {
      const makeOrch = (writeVideo = false) =>
        new GravityOrchestrator({
          bridge: {
            createSession: async ({ title }) => ({ id: `c-${Math.random().toString(36).slice(2, 7)}`, title }),
            sendPromptAndWait: async ({ text, metadata }) => {
              if (writeVideo && !metadata?.isInternalTurn) {
                const target = extractLockedTarget(text);
                if (target) makeTinyValidMp4(target);
              }
              const reply =
                metadata?.internalRole === 'planner'
                  ? 'CHECKLIST:\n- Step 1\n- Step 2\nAPPROACH: Test\nVERIFICATION: Check\nRE-PLAN IF: Fail'
                  : /Independent Video Quality Reviewer/i.test(text)
                    ? 'All 7 QA gates passed.\nVERDICT: PASS'
                    : 'Done.';
              return {
                ok: true,
                messages: [{ id: 'm1', type: 'assistant', content: [{ type: 'text', text: reply }] }],
                assistant: { id: 'm1', type: 'assistant', content: [{ type: 'text', text: reply }] },
                model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' }
              };
            },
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

      const rQA = await makeOrch().runTask({
        sessionID: 's-j1-qa',
        projectDir: tmpD,
        userPrompt: 'Explain how React state works in plain English',
        mode: 'auto',
        effort: 'standard',
        requirePlanApproval: false
      });
      assert.strictEqual(rQA.executionPattern, 'read_only', `Expected read_only Q&A, got ${rQA.executionPattern}`);

      const rQuickCode = await makeOrch().runTask({
        sessionID: 's-j1-code',
        projectDir: tmpD,
        userPrompt: 'Change the submit button label in src/App.tsx to Save',
        mode: 'auto',
        effort: 'standard',
        requirePlanApproval: false
      });
      assert.strictEqual(rQuickCode.executionPattern, 'single_agent', `Expected single_agent for quick edit, got ${rQuickCode.executionPattern}`);

      const rWebsite = await makeOrch().runTask({
        sessionID: 's-j1-web',
        projectDir: tmpD,
        userPrompt: 'Build a complete multi-page portfolio website from scratch',
        mode: 'auto',
        effort: 'standard',
        requirePlanApproval: false,
        orchestrationModels: { planner: 'opencode/deepseek-v4.1-flash-free', builder: 'opencode/deepseek-v4.1-flash-free', reviewer: 'opencode/mimo-v2.6-flash-free' }
      });
      assert.strictEqual(rWebsite.executionPattern, 'plan_and_build', `Expected plan_and_build for greenfield website, got ${rWebsite.executionPattern}`);

      const rQuickVid = await makeOrch(true).runTask({
        sessionID: 's-j1-qv',
        projectDir: tmpD,
        userPrompt: 'Make a 10s promo video clip',
        mode: 'auto',
        effort: 'standard',
        requirePlanApproval: false
      });
      assert.strictEqual(rQuickVid.workflowKind, 'video');
      assert.strictEqual(rQuickVid.executionPattern, 'video_direct', `Expected video_direct for quick 10s clip, got ${rQuickVid.executionPattern}`);

      const rComplexVid = await makeOrch(true).runTask({
        sessionID: 's-j1-cv',
        projectDir: tmpD,
        userPrompt: 'Create a full multi-scene documentary brand film combining Blender 3D and Remotion motion graphics with narrative acts and captions',
        mode: 'auto',
        effort: 'standard',
        requirePlanApproval: false
      });
      assert.strictEqual(rComplexVid.workflowKind, 'video');
      assert.strictEqual(rComplexVid.executionPattern, 'video_plan_and_produce', `Expected video_plan_and_produce, got ${rComplexVid.executionPattern}`);
    } finally {
      fs.rmSync(tmpD, { recursive: true, force: true });
    }
  });

  await test('J', 'J2: detectVideoWorkflowTask separates video creation from code maintenance inside VIDEO PRODUCTION STUDIO', () => {
    const studioDir = 'M:\\VIDEO PRODUCTION STUDIO';
    assert.strictEqual(
      videoPipeline.detectVideoWorkflowTask({ userPrompt: 'Make a 15s SaaS launch reel', projectDir: studioDir }),
      true
    );
    assert.strictEqual(
      videoPipeline.detectVideoWorkflowTask({ userPrompt: 'Remove dead air and polish this clip', projectDir: studioDir, attachedFileKinds: ['video'] }),
      true
    );
    assert.strictEqual(
      videoPipeline.detectVideoWorkflowTask({ userPrompt: 'Fix a bug in scripts/studio_engine.py', projectDir: studioDir }),
      false
    );
    assert.strictEqual(
      videoPipeline.detectVideoWorkflowTask({ userPrompt: 'Update README.md documentation and check git status', projectDir: studioDir }),
      false
    );
    assert.strictEqual(
      videoPipeline.detectVideoWorkflowTask({ userPrompt: 'Explain how the video pipeline works', projectDir: studioDir, explicitReadOnly: true }),
      false
    );
  });

  await test('J', 'J3: Dedicated video pipeline runs cleanly across fast, orchestrated & council with zero coding roles', async () => {
    const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
    const { DEFAULT_AGENTS } = require('../electron/store.cjs');
    const tmpD = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-j3-'));
    try {
      for (const m of ['fast', 'orchestrated', 'council']) {
        const seenAgents = [];
        const childRoles = [];
        let renderWrites = 0;
        const orch = new GravityOrchestrator({
          bridge: {
            createSession: async ({ title }) => {
              childRoles.push(String(title || ''));
              return { id: `c-${childRoles.length}` };
            },
            sendPromptAndWait: async ({ text, metadata }) => {
              if (metadata?.agentName) seenAgents.push(metadata.agentName);
              const isHelper = /Creative Story & Pacing Director|Technical Engine & Audio Producer/i.test(text);
              const isReviewer = /Independent Video Quality Reviewer/i.test(text);
              if (!metadata?.isInternalTurn && !isHelper && !isReviewer) {
                const target = extractLockedTarget(text);
                assert.ok(target, `Producer prompt must include locked output target in mode=${m}`);
                makeTinyValidMp4(target);
                renderWrites++;
              }
              const reply =
                metadata?.internalRole === 'planner'
                  ? 'CHECKLIST:\n- Brief\n- Render\n- QA\nENGINE & ASSETS: Remotion\nSHOT PLAN: Hook -> Close\nVERIFICATION: 7-Gate QA\nRE-PLAN IF: Blank'
                  : isReviewer
                    ? 'Verified 7/7 QA gates.\nVERDICT: PASS'
                    : isHelper
                      ? 'Read-only specialist brief complete.'
                      : 'Rendered video cleanly.';
              return {
                ok: true,
                messages: [{ id: 'm1', type: 'assistant', content: [{ type: 'text', text: reply }] }],
                assistant: { id: 'm1', type: 'assistant', content: [{ type: 'text', text: reply }] },
                model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' }
              };
            },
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

        const res = await orch.runTask({
          sessionID: `s-j3-${m}`,
          projectDir: tmpD,
          userPrompt: 'Create a cinematic 10s product launch video with music',
          mode: m,
          effort: 'standard',
          requirePlanApproval: false,
          orchestrationModels: {
            planner: 'opencode/deepseek-v4.1-flash-free',
            builder: 'opencode/deepseek-v4.1-flash-free',
            reviewer: 'opencode/mimo-v2.6-flash-free',
            researcher: 'opencode/subq-savant-1.4-free'
          }
        });
        assert.strictEqual(res.workflowKind, 'video');
        assert.strictEqual(res.ok, true, `Mode ${m} failed: ${JSON.stringify(res.verification)}`);
        assert.strictEqual(res.verification.ok, true, `Mode ${m} must run real 7-gate Video QA`);
        assert.strictEqual(renderWrites, 1, `Mode ${m} must enforce single-writer render (got ${renderWrites})`);
        assert.ok(!seenAgents.some((a) => /Codebase Researcher|Chief Architect|Independent Code Reviewer/i.test(a)), `Coding role leaked in ${m}: ${seenAgents.join(', ')}`);
        assert.ok(!childRoles.some((t) => /Codebase Researcher|Independent Code Reviewer/i.test(t)), `Coding child leaked in ${m}: ${childRoles.join(', ')}`);
        if (m === 'council') {
          assert.ok(childRoles.some((t) => /Creative Story & Pacing Director/i.test(t)), 'council video must run Creative Story & Pacing Director');
          assert.ok(childRoles.some((t) => /Technical Engine & Audio Producer/i.test(t)), 'council video must run Technical Engine & Audio Producer');
        }
      }
    } finally {
      fs.rmSync(tmpD, { recursive: true, force: true });
    }
  });

  await test('J', 'J4: Missing/failed video output triggers automatic Video QA Repair Pass & succeeds on retry', async () => {
    const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
    const { DEFAULT_AGENTS } = require('../electron/store.cjs');
    const tmpD = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-j4-'));
    try {
      let attempt = 0;
      const orch = new GravityOrchestrator({
        bridge: {
          createSession: async () => ({ id: 'c-j4' }),
          sendPromptAndWait: async ({ text }) => {
            attempt++;
            if (attempt === 2 && /VIDEO QA REPAIR PASS/i.test(text)) {
              const target = extractLockedTarget(text);
              makeTinyValidMp4(target);
            }
            return {
              ok: true,
              messages: [{ id: `m-${attempt}`, type: 'assistant', content: [{ type: 'text', text: attempt === 1 ? 'Pretended to render.' : 'Re-rendered valid MP4.' }] }],
              assistant: { id: `m-${attempt}`, type: 'assistant', content: [{ type: 'text', text: attempt === 1 ? 'Pretended to render.' : 'Re-rendered valid MP4.' }] },
              model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' }
            };
          },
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
      const res = await orch.runTask({
        sessionID: 's-j4',
        projectDir: tmpD,
        userPrompt: 'Make a 5s promo video clip',
        mode: 'auto',
        effort: 'standard',
        requirePlanApproval: false
      });
      assert.strictEqual(attempt, 2, `Expected 2 attempts (render + repair), got ${attempt}`);
      assert.strictEqual(res.ok, true, 'Run must recover and pass after Video QA repair');
      assert.strictEqual(res.reviewVerdict, 'FIX_REQUIRED -> FIXED & VERIFIED');
    } finally {
      fs.rmSync(tmpD, { recursive: true, force: true });
    }
  });

  await test('J', 'J5: Mid-run model failover updates active step model & preserves locked video output path', async () => {
    const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
    const { DEFAULT_AGENTS } = require('../electron/store.cjs');
    const tmpD = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-j5-'));
    try {
      const statuses = [];
      const orch = new GravityOrchestrator({
        bridge: {
          createSession: async () => ({ id: 'c-j5' }),
          sendPromptAndWait: async ({ text, onModelChange }) => {
            if (typeof onModelChange === 'function') {
              onModelChange({ model: 'opencode/mimo-v2.6-flash-free' });
            }
            const target = extractLockedTarget(text);
            makeTinyValidMp4(target, 1.5, '1080x1920');
            return {
              ok: true,
              failedOverFrom: 'opencode/deepseek-v4.1-flash-free',
              messages: [{ id: 'm1', type: 'assistant', content: [{ type: 'text', text: 'Rendered after failover.' }] }],
              assistant: { id: 'm1', type: 'assistant', content: [{ type: 'text', text: 'Rendered after failover.' }] },
              model: { providerID: 'opencode', id: 'mimo-v2.6-flash-free' }
            };
          },
          interruptSession: async () => {}
        },
        store: {
          getState: () => ({ customAgents: DEFAULT_AGENTS }),
          loadSideAgents: () => [], saveSideAgents: () => {},
          loadOrchestrationRuns: () => [], saveOrchestrationRuns: () => {}, upsertOrchestrationRun: () => {},
          listSkills: () => [], matchAutoSkills: () => [], recordTelemetry: () => {}, saveArtifact: () => null
        },
        onEvent: (ev) => {
          if (ev.type === 'orchestration-status') statuses.push(ev.status);
        }
      });
      const res = await orch.runTask({
        sessionID: 's-j5',
        projectDir: tmpD,
        userPrompt: 'Make a 6s reel clip',
        mode: 'auto',
        effort: 'standard',
        autoFailover: true,
        requirePlanApproval: false
      });
      assert.strictEqual(res.ok, true);
      const last = statuses[statuses.length - 1];
      assert.ok((last?.modelsUsed || []).includes('opencode/mimo-v2.6-flash-free'), 'modelsUsed must track failover target model');
      const prodStep = (last?.steps || []).find((s) => s.id === 'produce');
      assert.strictEqual(prodStep?.model, 'opencode/mimo-v2.6-flash-free', 'Produce step must update to active failover model');
    } finally {
      fs.rmSync(tmpD, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // GROUP K: /swarm (Coordinated Multi-Agent Board) & /learn (Persistent Memory)
  // =========================================================================
  await test('K', 'K1: SwarmEngine decomposes code/video/research goals, enforces single-writer phase separation, cleans ephemeral child sessions', async () => {
    const { SwarmEngine, buildSwarmPlan } = require('../electron/swarmEngine.cjs');
    const { LearnEngine } = require('../electron/learnEngine.cjs');
    const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k1-data-'));
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k1-proj-'));
    try {
      const learnK1 = new LearnEngine({ dataDir: tmpData });
      learnK1.saveLearning({ text: 'SWARM_LEARN_CANARY: keep diffs focused and concise', projectDir: tmpProj, scope: 'project', kind: 'rule' });

      const codePlan = buildSwarmPlan({ goal: 'Add a dark mode toggle to src/App.tsx', projectDir: tmpProj });
      assert.strictEqual(codePlan.domain, 'code');
      assert.ok(codePlan.workers.filter((w) => w.canEdit).length === 1, 'Code swarm must have single writer');
      assert.strictEqual(codePlan.workers.find((w) => w.canEdit).name, 'builder');

      const videoPlan = buildSwarmPlan({ goal: 'Create a 10s vertical product reel video with music', projectDir: tmpProj });
      assert.strictEqual(videoPlan.domain, 'video');
      assert.ok(videoPlan.workers.some((w) => w.name === 'director'));
      assert.ok(videoPlan.workers.some((w) => w.name === 'producer' && w.canEdit));
      assert.ok(videoPlan.workers.some((w) => w.name === 'qa-critic'));

      const researchPlan = buildSwarmPlan({ goal: 'Audit and compare our caching options', projectDir: tmpProj, isQuickChat: true });
      assert.strictEqual(researchPlan.domain, 'research');
      assert.ok(researchPlan.workers.every((w) => !w.canEdit), 'Research swarm must be read-only');

      const created = [];
      const deleted = [];
      const events = [];
      const seenPrompts = [];
      let seq = 0;
      const engine = new SwarmEngine({
        dataDir: tmpData,
        bridge: {
          createSession: async ({ title }) => {
            const id = `sw-child-${++seq}`;
            created.push({ id, title });
            return { id };
          },
          deleteSession: async (id) => { deleted.push(id); },
          interruptSession: async () => {},
          sendPromptAndWait: async ({ text }) => {
            seenPrompts.push(text);
            return {
              ok: true,
              model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' },
              assistant: { content: [{ type: 'text', text: `Worker finished: ${text.split('\n')[0]}` }] }
            };
          }
        },
        onEvent: (ev) => events.push(ev)
      });

      const res = await engine.startSwarm({
        sessionID: 'sess-k1',
        projectDir: tmpProj,
        goal: 'Refactor header layout safely',
        model: 'opencode/deepseek-v4.1-flash-free',
        availableModels: [
          { key: 'opencode/deepseek-v4.1-flash-free', isOffline: false, accessClass: 'free' },
          { key: 'opencode/mimo-v2.6-flash-free', isOffline: false, accessClass: 'free' }
        ],
        runVerification: false
      });

      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.swarm.status, 'done');
      assert.strictEqual(res.swarm.workers.length, 3);
      assert.ok(res.swarm.workers.every((w) => w.status === 'done'));
      assert.ok(seenPrompts.length === 3 && seenPrompts.every((p) => p.includes('SWARM_LEARN_CANARY')), 'Every /swarm worker must receive saved /learn rules');
      assert.ok(res.swarm.board.length >= 7, 'Board should include kickoff, worker briefs, results & synthesis');
      assert.ok(res.swarm.finalSynthesis.includes('3/3 workers completed'));
      assert.strictEqual(created.length, 3, 'Should create 3 ephemeral child sessions');
      assert.strictEqual(deleted.length, 3, 'Must clean up every ephemeral child session (no sidebar leak)');
      assert.ok(events.some((e) => e.type === 'swarm-updated'));
    } finally {
      fs.rmSync(tmpData, { recursive: true, force: true });
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });

  await test('K', 'K2: SwarmEngine handles 429 retry failover, partial failure, @worker follow-up, addWorker, stopSwarm & restart recovery', async () => {
    const { SwarmEngine } = require('../electron/swarmEngine.cjs');
    const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k2-data-'));
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k2-proj-'));
    try {
      let childSeq = 0;
      let firstCall = true;
      const engine = new SwarmEngine({
        dataDir: tmpData,
        bridge: {
          createSession: async () => ({ id: `k2-${++childSeq}` }),
          deleteSession: async () => {},
          interruptSession: async () => {},
          sendPromptAndWait: async ({ text, model }) => {
            if (text.startsWith('[SWARM WORKER: @researcher') && firstCall) {
              firstCall = false;
              return { ok: false, error: '429 rate limit exceeded' };
            }
            if (text.startsWith('[SWARM WORKER: @critic')) {
              return { ok: false, error: 'Permanent mock failure for critic' };
            }
            return {
              ok: true,
              model: { providerID: model.split('/')[0], id: model.split('/').slice(1).join('/') },
              assistant: { content: [{ type: 'text', text: `Reply from ${model}` }] }
            };
          }
        }
      });

      const res = await engine.startSwarm({
        sessionID: 'sess-k2',
        projectDir: tmpProj,
        isQuickChat: true,
        goal: 'Analyze caching tradeoffs',
        model: 'opencode/deepseek-v4.1-flash-free',
        availableModels: [
          { key: 'opencode/deepseek-v4.1-flash-free', isOffline: false, accessClass: 'free' },
          { key: 'opencode/mimo-v2.6-flash-free', isOffline: false, accessClass: 'free' }
        ],
        runVerification: false
      });

      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.swarm.status, 'done_with_issues', 'Partial worker failure must surface done_with_issues');
      assert.strictEqual(res.swarm.workers.find((w) => w.name === 'researcher').status, 'done', '429 retry failover must recover researcher');
      assert.strictEqual(res.swarm.workers.find((w) => w.name === 'critic').status, 'error');

      const msgRes = await engine.messageWorker({ swarmId: res.swarm.id, target: 'researcher', text: 'Summarize top 2 risks' });
      assert.strictEqual(msgRes.ok, true);
      assert.ok(msgRes.swarm.board.some((p) => p.author === 'user' && p.text.includes('top 2 risks')));

      const addRes = await engine.addWorker({ swarmId: res.swarm.id, name: 'qa-helper', role: 'QA Helper', brief: 'Double check edge cases' });
      assert.strictEqual(addRes.ok, true);
      assert.ok(addRes.swarm.workers.some((w) => w.name === 'qa-helper' && w.status === 'done'));

      const stopRes = await engine.stopSwarm(res.swarm.id);
      assert.strictEqual(stopRes.ok, true);
      assert.strictEqual(stopRes.swarm.status, 'cancelled');

      // Simulate unclean crash persisted on disk and verify restart recovery marks interrupted
      const crashFile = path.join(tmpData, 'swarms.json');
      fs.writeFileSync(crashFile, JSON.stringify({
        version: 1,
        swarms: [{
          id: 'swarm-crashed',
          goal: 'Unfinished run',
          status: 'running',
          workers: [{ name: 'builder', role: 'Builder', status: 'working', summary: '...' }],
          board: [],
          modelsUsed: []
        }]
      }, null, 2), 'utf8');
      const recovered = new SwarmEngine({ dataDir: tmpData, bridge: {} });
      const crashed = recovered.getSwarm('swarm-crashed');
      assert.strictEqual(crashed.status, 'interrupted');
      assert.strictEqual(crashed.workers[0].status, 'interrupted');
    } finally {
      fs.rmSync(tmpData, { recursive: true, force: true });
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });

  await test('K', 'K3: SwarmEngine enforces allowPaidModels: false and offline-only isolation strictly', async () => {
    const { selectSwarmModels } = require('../electron/swarmEngine.cjs');
    const mixed = [
      { key: 'google/gemini-2.5-pro', isOffline: false, accessClass: 'paid', freeTierZeroQuota: true, capabilityTestOutcome: 'paid-only-on-free' },
      { key: 'opencode/deepseek-v4.1-flash-free', isOffline: false, accessClass: 'free' },
      { key: 'ollama/qwen3-coder:30b', isOffline: true, accessClass: 'free' }
    ];
    const freePick = selectSwarmModels({
      preferredModel: 'google/gemini-2.5-pro',
      availableModels: mixed,
      count: 3,
      allowPaidModels: false,
      networkPreference: 'either'
    });
    assert.ok(!freePick.pool.includes('google/gemini-2.5-pro'), 'Must NEVER pick paid-only model when allowPaidModels=false');
    assert.ok(freePick.assigned.every((k) => k !== 'google/gemini-2.5-pro'));

    const offlinePick = selectSwarmModels({
      preferredModel: 'opencode/deepseek-v4.1-flash-free',
      availableModels: mixed,
      count: 3,
      allowPaidModels: false,
      networkPreference: 'offline'
    });
    assert.ok(offlinePick.assigned.every((k) => k.startsWith('ollama/')), 'Offline mode must ONLY assign ollama/ models');

    let threwNoOllama = false;
    try {
      selectSwarmModels({
        preferredModel: 'opencode/deepseek-v4.1-flash-free',
        availableModels: mixed.filter((m) => !m.isOffline),
        count: 2,
        allowPaidModels: false,
        networkPreference: 'offline'
      });
    } catch {
      threwNoOllama = true;
    }
    assert.strictEqual(threwNoOllama, true, 'Offline mode with no local model must fail loudly rather than calling cloud');
  });

  await test('K', 'K4: LearnEngine saves rule/memory/skill, blocks secrets, deduplicates & injects immediately via contextEngine without double-injection', async () => {
    const { LearnEngine } = require('../electron/learnEngine.cjs');
    const { loadWorkspaceRules } = require('../electron/contextEngine.cjs');
    const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k4-data-'));
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k4-proj-'));
    const tmpGlobalSkills = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k4-gskills-'));
    try {
      fs.writeFileSync(path.join(tmpProj, 'PROJECT_MEMORY.md'), '# Human Notes\nKeep this line intact.\n', 'utf8');
      const learn = new LearnEngine({ dataDir: tmpData, globalSkillsDir: tmpGlobalSkills });

      // Secret guard
      for (const bad of [
        'Use key AIzaSyFAKEKEY1234567890ABCDEFGHIJ',
        'My GitHub token is ghp_1234567890abcdefghijklmnop',
        'OpenAI sk-1234567890abcdefghijkl'
      ]) {
        const blk = learn.saveLearning({ text: bad, projectDir: tmpProj });
        assert.strictEqual(blk.ok, false);
        assert.strictEqual(blk.blocked, true, `Must block secret: ${bad}`);
      }

      // Project rule -> .agents/rules/learned-*.md
      const r1 = learn.saveLearning({ text: 'Always run npm.cmd run verify after editing UI components', projectDir: tmpProj, scope: 'project', kind: 'rule' });
      assert.strictEqual(r1.ok, true);
      assert.ok(r1.entry.mirrorPath && fs.existsSync(r1.entry.mirrorPath));

      // Duplicate detection
      const r1Dup = learn.saveLearning({ text: 'always run npm.cmd run verify after editing UI components!', projectDir: tmpProj, scope: 'project', kind: 'rule' });
      assert.strictEqual(r1Dup.ok, true);
      assert.strictEqual(r1Dup.deduped, true, 'Repeated learning must deduplicate');

      // Project memory -> managed block inside PROJECT_MEMORY.md preserving human notes
      const m1 = learn.saveLearning({ text: 'Production preview port is 4173', projectDir: tmpProj, scope: 'project', kind: 'memory' });
      assert.strictEqual(m1.ok, true);
      const memFile = fs.readFileSync(path.join(tmpProj, 'PROJECT_MEMORY.md'), 'utf8');
      assert.ok(memFile.includes('Keep this line intact.'), 'Human PROJECT_MEMORY notes must be preserved');
      assert.ok(memFile.includes('Production preview port is 4173'));

      // Project skill -> .agents/skills/learned-*/SKILL.md
      const s1 = learn.saveLearning({ text: 'Step 1: check git diff. Step 2: run tests.', projectDir: tmpProj, scope: 'project', kind: 'skill' });
      assert.strictEqual(s1.ok, true);
      assert.ok(s1.entry.mirrorPath && fs.existsSync(s1.entry.mirrorPath));

      // Global rule -> injected without mutating ~/.gemini/GEMINI.md
      const g1 = learn.saveLearning({ text: 'Always explain technical answers in plain English', scope: 'global', kind: 'rule' });
      assert.strictEqual(g1.ok, true);
      assert.strictEqual(g1.entry.mirrorPath, null);

      const loaded = loadWorkspaceRules(tmpProj, { userPrompt: 'check ui', learnDataDir: tmpData });
      assert.ok(loaded.text.includes('Always explain technical answers in plain English'), 'Global learned rule must inject');
      assert.ok(loaded.text.includes('npm.cmd run verify'), 'Project learned rule must inject');
      assert.ok(loaded.text.includes('Production preview port is 4173'), 'Project learned memory must inject');
      // Verify zero double-injection of mirrored project rule
      const occurrences = loaded.text.split('npm.cmd run verify').length - 1;
      assert.strictEqual(occurrences, 1, `Mirrored project rule must not be double-injected (got ${occurrences})`);
    } finally {
      fs.rmSync(tmpData, { recursive: true, force: true });
      fs.rmSync(tmpProj, { recursive: true, force: true });
      fs.rmSync(tmpGlobalSkills, { recursive: true, force: true });
    }
  });

  await test('K', 'K5: LearnEngine extracts chat corrections and syncs toggle/update/delete immediately with contextEngine', async () => {
    const { LearnEngine } = require('../electron/learnEngine.cjs');
    const { loadWorkspaceRules } = require('../electron/contextEngine.cjs');
    const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k5-data-'));
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-k5-proj-'));
    try {
      const learn = new LearnEngine({ dataDir: tmpData });
      const extracted = await learn.extractCandidatesFromMessages({
        projectDir: tmpProj,
        messages: [
          { type: 'user', text: 'Never use chained && commands in PowerShell scripts on Windows.' },
          { type: 'user', text: 'Also ignore my secret api_key=SUPERSECRETTOKEN123456' },
          { type: 'user', text: 'Just say hello' }
        ],
        useModel: false
      });
      assert.strictEqual(extracted.ok, true);
      assert.ok(extracted.candidates.length >= 1, 'Should extract correction rule from chat history');
      assert.ok(!extracted.candidates.some((c) => c.content.includes('SUPERSECRETTOKEN')), 'Extractor must never surface secrets');

      const saved = learn.saveLearning({ text: 'Never mock production build gates in tests', projectDir: tmpProj, scope: 'project', kind: 'rule' });
      const id = saved.entry.id;
      const mirrorPath = saved.entry.mirrorPath;
      assert.ok(fs.existsSync(mirrorPath));

      // Pause
      learn.toggleLearning(id, false);
      assert.ok(!fs.existsSync(mirrorPath), 'Paused rule mirror file must be removed');
      const afterPause = loadWorkspaceRules(tmpProj, { learnDataDir: tmpData });
      assert.ok(!afterPause.text.includes('Never mock production build gates'));

      // Re-enable & update
      learn.toggleLearning(id, true);
      learn.updateLearning(id, { content: 'Always run real verification checks before done' });
      const afterUpdate = loadWorkspaceRules(tmpProj, { learnDataDir: tmpData });
      assert.ok(afterUpdate.text.includes('Always run real verification checks before done'));

      // Delete
      learn.deleteLearning(id);
      const afterDelete = loadWorkspaceRules(tmpProj, { learnDataDir: tmpData });
      assert.ok(!afterDelete.text.includes('Always run real verification checks before done'));
      assert.strictEqual(learn.listLearnings({ projectDir: tmpProj }).length, 0);
    } finally {
      fs.rmSync(tmpData, { recursive: true, force: true });
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });

  await test('K', 'K6: /swarm and /learn slash commands, IPC, preload, App wiring & Settings Appearance tab intact', async () => {
    const root = path.resolve(__suiteDir, '..');
    const chatCanvas = fs.readFileSync(path.join(root, 'src', 'components', 'ChatCanvas.tsx'), 'utf8');
    const preload = fs.readFileSync(path.join(root, 'electron', 'preload.cjs'), 'utf8');
    const mainCjs = fs.readFileSync(path.join(root, 'electron', 'main.cjs'), 'utf8');
    const appTsx = fs.readFileSync(path.join(root, 'src', 'App.tsx'), 'utf8');
    const settingsTsx = fs.readFileSync(path.join(root, 'src', 'components', 'SettingsModal.tsx'), 'utf8');
    const appearanceTsx = fs.readFileSync(path.join(root, 'src', 'components', 'AppearanceSettingsTab.tsx'), 'utf8');

    assert.ok(chatCanvas.includes("cmd: '/swarm'"), 'ChatCanvas must expose /swarm');
    assert.ok(chatCanvas.includes("cmd: '/learn'"), 'ChatCanvas must expose /learn');
    assert.ok(preload.includes('startSwarm:') && preload.includes('saveLearning:'), 'preload.cjs must expose swarm & learn APIs');
    assert.ok(mainCjs.includes("ipcMain.handle('swarm:start'") && mainCjs.includes("ipcMain.handle('learn:save'"), 'main.cjs must register swarm & learn IPC');
    assert.ok(appTsx.includes('<LearnModal') && appTsx.includes("evt.type === 'swarm-updated'"), 'App.tsx must mount LearnModal and handle swarm-updated');
    assert.ok(settingsTsx.includes('<AppearanceSettingsTab') && /Reset to Default/i.test(appearanceTsx), 'SettingsModal must preserve Appearance tab');
  });

  const passed = results.filter((r) => r.status === 'pass').length;
  const failed = results.filter((r) => r.status === 'fail').length;
  console.log(`\nTRUTHFULNESS AUDIT SUITE: passed=${passed}, failed=${failed}, total=${results.length}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
