import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const bridgePath = path.join(repoRoot, 'electron', 'opencodeBridge.cjs');
const bridgeSrc = fs.readFileSync(bridgePath, 'utf8');
const { OpencodeBridge } = require(bridgePath);
const { parseStructuredToolCall, executeWorkspaceTool } = require(path.join(repoRoot, 'electron', 'localToolFallback.cjs'));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`[PASS] ${name}`);
}

await test('1. opencodeBridge includes cloud first-token guard, idle drain, auto-start Ollama, and expanded cloud cap', () => {
  assert.ok(bridgeSrc.includes('waitForSessionIdle'), 'waitForSessionIdle missing');
  assert.ok(bridgeSrc.includes('firstTokenTimeoutMs'), 'firstTokenTimeoutMs missing');
  assert.ok(bridgeSrc.includes('maybeAutoStartOfflineOllama'), 'maybeAutoStartOfflineOllama missing');
  assert.ok(bridgeSrc.includes('startOllamaService'), 'startOllamaService missing');
  assert.ok(bridgeSrc.includes('cloudBackups.length < 10'), 'cloudBackups cap should be 10');
  assert.ok(bridgeSrc.includes('lastAttemptEndedIdle'), 'lastAttemptEndedIdle missing');
});

await test('2. sendPromptAndWait skips redundant interruptSession when prior attempt already ended idle', async () => {
  const bridge = new OpencodeBridge({ onEvent: () => {} });
  let interruptCalls = 0;
  let idleWaitCalls = 0;
  let sendCount = 0;

  bridge.getMessages = async () => [{ id: 'idle-1', type: 'idle' }];
  bridge.interruptSession = async () => { interruptCalls += 1; };
  bridge.waitForSessionIdle = async () => { idleWaitCalls += 1; };
  bridge.sendPrompt = async () => { sendCount += 1; };
  bridge.getBestGoogleModels = () => [];
  let attemptIdx = 0;
  bridge.waitForTurnCompletion = async () => {
    attemptIdx += 1;
    if (attemptIdx === 1) {
      return {
        ok: false,
        hasOutput: false,
        assistant: null,
        messages: [{ id: 'idle-1', type: 'idle' }],
        error: { type: 'provider.free-limit', status: 429, message: 'rate limited' }
      };
    }
    return {
      ok: true,
      hasOutput: true,
      assistant: { id: 'a2', type: 'assistant', content: [{ type: 'text', text: 'Recovered cleanly!' }] },
      messages: [{ id: 'a2', type: 'assistant', content: [{ type: 'text', text: 'Recovered cleanly!' }] }],
      error: null
    };
  };

  const res = await bridge.sendPromptAndWait({
    sessionID: 'ses_test',
    text: 'hello',
    model: 'opencode/deepseek-v4.1-flash-free',
    autoFailover: true,
    networkPreference: 'online'
  });

  assert.equal(res.ok, true, 'Expected failover recovery');
  assert.equal(sendCount, 2, 'Expected 2 attempts');
  assert.equal(interruptCalls, 0, 'Should NOT call interruptSession when prior attempt ended idle');
  assert.ok(idleWaitCalls >= 1, 'Should wait for session idle drain before retry');
});

await test('3. run_studio_command parser validates command shape and rejects bad fields', () => {
  const okParsed = parseStructuredToolCall(JSON.stringify({
    name: 'run_studio_command',
    arguments: { command: '"M:\\Free and more usage -AG\\gravity-studio\\.gravity-runtime\\doc-venv\\Scripts\\python.exe" "M:\\VIDEO PRODUCTION STUDIO\\scripts\\studio_engine.py" validate' }
  }));
  assert.equal(okParsed?.ok, true);
  assert.equal(okParsed?.tool, 'run_studio_command');

  const badField = parseStructuredToolCall(JSON.stringify({
    name: 'run_studio_command',
    arguments: { command: 'dir', extra: true }
  }));
  assert.equal(badField?.ok, false);
});

await test('4. run_studio_command enforces video-session gate and blocks chained/arbitrary shell commands', async () => {
  const vpsDir = 'M:\\VIDEO PRODUCTION STUDIO';
  const deniedOutside = await executeWorkspaceTool(
    { ok: true, tool: 'run_studio_command', arguments: { command: 'whoami' } },
    { workspaceDir: vpsDir, allowStudioCommands: false }
  );
  assert.equal(deniedOutside.ok, false);
  assert.match(deniedOutside.error, /only enabled during Video Production Studio/i);

  const deniedChain = await executeWorkspaceTool(
    { ok: true, tool: 'run_studio_command', arguments: { command: 'cmd /c echo hi && del foo' } },
    { workspaceDir: vpsDir, allowStudioCommands: true }
  );
  assert.equal(deniedChain.ok, false);
  assert.match(deniedChain.error, /Blocked command/i);

  const deniedRm = await executeWorkspaceTool(
    { ok: true, tool: 'run_studio_command', arguments: { command: 'powershell -Command "Remove-Item x"' } },
    { workspaceDir: vpsDir, allowStudioCommands: true }
  );
  assert.equal(deniedRm.ok, false);
  assert.match(deniedRm.error, /Blocked command/i);

  const pyExe = 'M:\\Free and more usage -AG\\gravity-studio\\.gravity-runtime\\doc-venv\\Scripts\\python.exe';
  const safeValidate = await executeWorkspaceTool(
    {
      ok: true,
      tool: 'run_studio_command',
      arguments: { command: `"${pyExe}" "${vpsDir}\\scripts\\studio_engine.py" --help` }
    },
    { workspaceDir: vpsDir, allowStudioCommands: true }
  );
  assert.equal(safeValidate.ok, true, `Expected safe studio_engine.py --help to run: ${safeValidate.error}`);
  assert.ok(safeValidate.output.length > 20, 'Expected help output');
});

await test('5. write_file enforces workspace safety and auto-approves outputs/ inside studio sessions', async () => {
  const vpsDir = 'M:\\VIDEO PRODUCTION STUDIO';
  const parsed = parseStructuredToolCall(JSON.stringify({
    name: 'write_file',
    arguments: { path: 'outputs/_smoke_write_test/hello.json', content: '{"ok":true}' }
  }));
  assert.equal(parsed?.ok, true);
  assert.equal(parsed?.tool, 'write_file');

  const needsApprovalSrc = await executeWorkspaceTool(
    { ok: true, tool: 'write_file', arguments: { path: 'scripts/should_not_touch.py', content: '# nope' } },
    { workspaceDir: vpsDir, allowStudioCommands: true, approved: false }
  );
  assert.equal(needsApprovalSrc.ok, false);
  assert.equal(needsApprovalSrc.requiresApproval, true);

  const blockedSecret = await executeWorkspaceTool(
    { ok: true, tool: 'write_file', arguments: { path: '.env', content: 'SECRET=1' } },
    { workspaceDir: vpsDir, allowStudioCommands: true, approved: true }
  );
  assert.equal(blockedSecret.ok, false);

  const testFile = path.join(vpsDir, 'outputs', '_smoke_write_test', 'hello.json');
  try {
    const okOut = await executeWorkspaceTool(parsed, { workspaceDir: vpsDir, allowStudioCommands: true, approved: false });
    assert.equal(okOut.ok, true, `Expected outputs/ write_file to succeed: ${okOut.error}`);
    assert.ok(fs.existsSync(testFile), 'Expected file written to disk');
  } finally {
    try { fs.rmSync(path.join(vpsDir, 'outputs', '_smoke_write_test'), { recursive: true, force: true }); } catch {}
  }
});

await test('6. isSafeCreativeEngineCommand allows safe ffmpeg/ffprobe/motion_scene_builder and blocks chaining or escapes', () => {
  const { isSafeCreativeEngineCommand } = require(path.join(repoRoot, 'electron', 'permissionPolicy.cjs'));
  const vpsDir = 'M:\\VIDEO PRODUCTION STUDIO';
  const pyExe = 'M:\\Free and more usage -AG\\gravity-studio\\.gravity-runtime\\doc-venv\\Scripts\\python.exe';

  assert.equal(
    isSafeCreativeEngineCommand(`"${pyExe}" "${vpsDir}\\scripts\\motion_scene_builder.py" --help`, vpsDir, { readOnly: false }),
    true
  );
  assert.equal(
    isSafeCreativeEngineCommand(`"M:\\Tools\\ffmpeg\\bin\\ffprobe.exe" -v error "${vpsDir}\\outputs\\test.mp4"`, vpsDir, { readOnly: true }),
    true
  );
  assert.equal(
    isSafeCreativeEngineCommand(`"M:\\Tools\\ffmpeg\\bin\\ffmpeg.exe" -y -i "${vpsDir}\\outputs\\in.mp4" -c:v libx264 "${vpsDir}\\outputs\\out.mp4"`, vpsDir, { readOnly: false }),
    true
  );
  assert.equal(
    isSafeCreativeEngineCommand(`"M:\\Tools\\ffmpeg\\bin\\ffmpeg.exe" -y -i "${vpsDir}\\outputs\\in.mp4" "C:\\Windows\\System32\\bad.mp4"`, vpsDir, { readOnly: false }),
    false
  );
  assert.equal(
    isSafeCreativeEngineCommand(`"M:\\Tools\\ffmpeg\\bin\\ffmpeg.exe" -y -i "${vpsDir}\\outputs\\in.mp4" "${vpsDir}\\outputs\\out.mp4" && dir`, vpsDir, { readOnly: false }),
    false
  );
  assert.equal(
    isSafeCreativeEngineCommand(`"M:\\Tools\\ffmpeg\\bin\\ffmpeg.exe" -y -i "${vpsDir}\\outputs\\in.mp4" "${vpsDir}\\outputs\\out.mp4"`, vpsDir, { readOnly: true }),
    false
  );
});

await test('7. classifyVideoInteractionMode treats polish/enhance/actively edit prompts as produce even if intake returned collaborate', () => {
  const { classifyVideoInteractionMode } = require(path.join(repoRoot, 'electron', 'videoPipeline.cjs'));
  const polishPrompt =
    'Polish and professionally enhance the entire attached 9:16 video. I want you to actively edit and improve the video, not simply review it or suggest changes.';
  assert.equal(
    classifyVideoInteractionMode({ userPrompt: polishPrompt, intakeResult: { interactionMode: 'collaborate' } }),
    'produce'
  );
  const brainstormPrompt = 'Let us brainstorm ideas for a tech documentary. Do not render yet.';
  assert.equal(
    classifyVideoInteractionMode({ userPrompt: brainstormPrompt, intakeResult: { interactionMode: 'collaborate' } }),
    'collaborate'
  );
});

await test('8. opencodeBridge tries auto-starting offline Ollama before returning on cloud timeout', () => {
  const timeoutIdx = bridgeSrc.indexOf("classifyProviderError(err).category === 'timeout'");
  assert.ok(timeoutIdx > 0, 'timeout catch branch missing');
  const slice = bridgeSrc.slice(timeoutIdx, timeoutIdx + 600);
  assert.ok(slice.includes('maybeAutoStartOfflineOllama'), 'Expected maybeAutoStartOfflineOllama before timeout early return');
});

console.log(`\nFAILOVER RESILIENCE VERIFICATION: ${passed}/${passed} PASS`);
