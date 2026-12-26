import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const chatTurnsPath = path.join(repoRoot, 'src', 'utils', 'chatTurns.ts');

const src = fs.readFileSync(chatTurnsPath, 'utf8');
const transpiled = ts.transpileModule(src, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020
  }
}).outputText;

const mod = { exports: {} };
new Function('exports', 'require', 'module', transpiled)(mod.exports, require, mod);
const { groupConversationTurns, isInternalHiddenMessage } = mod.exports;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`[PASS] ${name}`);
}

const LONG_PROMPT = 'Create a Viral Cinematic Technology News Video\n\nTopic: AI breakthrough using over 96% less energy.';

function mkUser(id, text, metadata = {}) {
  return { id, type: 'user', text, time: { created: Date.now() }, metadata: { displayPrompt: text, ...metadata } };
}
function mkAsst(id, modelId, parts = [], error = null) {
  return {
    id,
    type: 'assistant',
    model: { providerID: 'opencode', id: modelId },
    content: parts,
    ...(error ? { error } : {}),
    time: { created: Date.now(), completed: Date.now() }
  };
}
function mkCtrl(id, type) {
  return { id, type, time: { created: Date.now() } };
}

test('1. Planner + failovers + non-chat rows + Producer + failovers + unfinished retry -> 1 user bubble', () => {
  const raw = [
    mkCtrl('c1', 'model-switched'),
    mkUser('u1', LONG_PROMPT, { isInternalTurn: true, internalRole: 'planner', isFailoverRetry: false }),
    mkAsst('a1', 'gemini-3-flash-preview', [{ type: 'text', text: '# Production Plan\nDetails here' }]),
    mkCtrl('c2', 'idle'),
    mkCtrl('c3', 'model-switched'),
    mkUser('u2', LONG_PROMPT, { isFailoverRetry: false }),
    mkAsst('a2', 'deepseek-v4.1-flash-free', [], { type: 'rate_limit', message: '429' }),
    mkCtrl('c4', 'idle'),
    mkCtrl('c5', 'model-switched'),
    mkUser('u3', LONG_PROMPT, { isFailoverRetry: true }),
    mkAsst('a3', 'gemini-3.5-flash-lite', [{ type: 'tool', id: 't1', name: 'bash', state: { status: 'done' } }]),
    mkAsst('a4', 'gemini-3.5-flash-lite', [], { type: 'aborted', message: 'Step interrupted' }),
    mkCtrl('c6', 'synthetic'),
    mkCtrl('c7', 'compaction'),
    // User clicked Retry after unfinished run -> triggers planner + 3 planner failovers + producer
    mkUser('u4', LONG_PROMPT, { isInternalTurn: true, internalRole: 'planner', isFailoverRetry: false }),
    mkAsst('a5', 'gemini-3-flash-preview', [], { type: 'rate_limit', message: 'quota' }),
    mkUser('u5', LONG_PROMPT, { isInternalTurn: true, internalRole: 'planner', isFailoverRetry: true }),
    mkAsst('a6', 'gemini-3.1-flash-lite', [], { type: 'rate_limit', message: 'quota' }),
    mkUser('u6', LONG_PROMPT, { isInternalTurn: true, internalRole: 'planner', isFailoverRetry: true }),
    mkAsst('a7', 'nemotron-3.5-lightning-free', [{ type: 'text', text: '# Revised Plan' }]),
    mkCtrl('c8', 'idle'),
    mkUser('u7', LONG_PROMPT, { isFailoverRetry: false }),
    mkAsst('a8', 'nemotron-3.5-lightning-free', [{ type: 'text', text: 'Done! Rendered final video.' }])
  ];
  const grouped = groupConversationTurns(raw);
  const users = grouped.filter((m) => m.type === 'user');
  assert.equal(users.length, 1, `Expected 1 user bubble, got ${users.length}`);
  assert.ok(grouped.some((m) => m.type === 'assistant' && !m._groupedErrors), 'Assistant replies preserved');
});

test('2. Repeating the exact same prompt after a completed reply keeps 2 user bubbles', () => {
  const raw = [
    mkUser('u1', 'yes'),
    mkAsst('a1', 'gemini-3-flash-preview', [{ type: 'text', text: 'First step complete. Ready for step 2?' }]),
    mkUser('u2', 'yes'),
    mkAsst('a2', 'gemini-3-flash-preview', [{ type: 'text', text: 'Step 2 complete!' }])
  ];
  const grouped = groupConversationTurns(raw);
  const users = grouped.filter((m) => m.type === 'user');
  assert.equal(users.length, 2, `Expected 2 user bubbles, got ${users.length}`);
});

test('3. Live Stage 1 (planner in progress, no producer message yet) synthesizes 1 user bubble', () => {
  const raw = [
    mkCtrl('c1', 'model-switched'),
    mkUser('u1', 'Create a 30s explainer video', { isInternalTurn: true, internalRole: 'planner', isFailoverRetry: false }),
    mkAsst('a1', 'gemini-3-flash-preview', [{ type: 'text', text: '# Plan Draft' }])
  ];
  const grouped = groupConversationTurns(raw);
  const users = grouped.filter((m) => m.type === 'user');
  assert.equal(users.length, 1, `Expected 1 synthetic user bubble, got ${users.length}`);
  assert.equal(grouped[0].type, 'user', 'User bubble appears above planner output');
});

test('4. Explicit isUserRetry flag is treated as hidden internal message', () => {
  const msg = mkUser('u-retry', LONG_PROMPT, { isUserRetry: true });
  assert.equal(isInternalHiddenMessage(msg), true);
  const grouped = groupConversationTurns([
    mkUser('u1', LONG_PROMPT),
    mkAsst('a1', 'gemini-3-flash-preview', [], { type: 'timeout', message: 'timed out' }),
    msg,
    mkAsst('a2', 'nemotron-3.5-lightning-free', [{ type: 'text', text: 'Finished cleanly.' }])
  ]);
  assert.equal(grouped.filter((m) => m.type === 'user').length, 1);
});

const reproPath = 'C:/Users/milin/.gemini/antigravity/brain/25360768-b080-40b9-8e43-d0eb2f1ef7d5/scratch/repro_session_msgs.json';
if (fs.existsSync(reproPath)) {
  test('5. Real duplicated session (200-slice & full 224 msgs) collapses 7 -> 1 user bubble', () => {
    const msgs = JSON.parse(fs.readFileSync(reproPath, 'utf8'));
    for (const sliceLen of [200, msgs.length]) {
      const grouped = groupConversationTurns(msgs.slice(0, sliceLen));
      const users = grouped.filter((m) => m.type === 'user');
      assert.equal(users.length, 1, `Expected 1 user bubble for slice=${sliceLen}, got ${users.length}`);
      assert.ok(grouped.length > 5, `Expected assistant steps preserved for slice=${sliceLen}`);
    }
  });
} else {
  console.log('[SKIP] 5. repro_session_msgs.json not present');
}

console.log(`\nCHAT TURNS VERIFICATION: ${passed}/${passed} PASS`);
