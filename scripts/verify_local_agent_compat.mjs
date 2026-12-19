import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let OpencodeBridge;
const MODEL = process.env.GRAVITY_LOCAL_TEST_MODEL || 'ollama/qwen3:8b';
const TIMEOUT_MS = Number(process.env.GRAVITY_LOCAL_TEST_TIMEOUT_MS) || 12 * 60_000;
const cloudEnvNames = [
  'GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY', 'OPENCODE_API_KEY'
];
const savedCloudEnv = new Map(cloudEnvNames.map((name) => [name, process.env[name]]));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-local-agent-proof-'));
const workspace = path.join(root, 'workspace');
const profile = path.join(root, 'profile');
fs.mkdirSync(workspace, { recursive: true });
fs.mkdirSync(profile, { recursive: true });

const fixturePath = path.join(workspace, 'greeting.js');
fs.writeFileSync(fixturePath, "export const greeting = 'Hello, world';\n", 'utf8');
fs.writeFileSync(path.join(workspace, 'verify-fixture.mjs'), [
  "import fs from 'node:fs';",
  "const source = fs.readFileSync(new URL('./greeting.js', import.meta.url), 'utf8');",
  "if (!source.includes(\"export const greeting = 'Welcome to Gravity Studio';\")) {",
  "  console.error('Expected greeting was not saved.');",
  '  process.exit(1);',
  '}',
  "console.log('LOCAL_AGENT_FIXTURE_VERIFIED');"
].join('\n'), 'utf8');

const events = [];
const activities = [];
const permissionResults = [];
let sessionID = null;
let bridge = null;
let polling = false;
let stopping = false;
const approved = new Set();
const timer = setInterval(() => { pollPermissions().catch((err) => log(`Permission check: ${err.message}`)); }, 500);

function log(message) {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
}

function permissionPatterns(permission) {
  const value = permission?.pattern;
  return (Array.isArray(value) ? value : [value]).filter((item) => item != null).map(String);
}

function isExactTestPermission(permission) {
  const patterns = permissionPatterns(permission).map((value) => value.trim());
  const descriptor = `${permission?.type || ''} ${permission?.title || ''}`.toLowerCase();
  const fixtureWrite = /edit|write|patch/.test(descriptor) && patterns.some((value) => {
    const resolved = path.resolve(workspace, value);
    return resolved === fixturePath;
  });
  const fixtureCheck = /bash|shell|command|terminal/.test(descriptor) && patterns.some((value) => {
    const normalized = value.replace(/^\s+|\s+$/g, '').replaceAll('"', '').replaceAll("'", '');
    return normalized === 'node verify-fixture.mjs' || normalized === 'node.exe verify-fixture.mjs';
  });
  return fixtureWrite || fixtureCheck;
}

async function pollPermissions() {
  if (polling || stopping || !bridge || !sessionID || !bridge.started) return;
  polling = true;
  try {
    const permissions = await bridge.getPermissions(sessionID);
    for (const permission of Array.isArray(permissions) ? permissions : []) {
      if (!permission?.id || approved.has(permission.id)) continue;
      approved.add(permission.id);
      const allow = isExactTestPermission(permission);
      const decision = allow ? 'once' : 'reject';
      permissionResults.push({ type: permission.type || '', title: permission.title || '', decision });
      log(`${allow ? 'APPROVED ONCE' : 'REJECTED'} permission type=${permission.type || 'unknown'} title=${permission.title || 'untitled'} pattern=${permissionPatterns(permission).join(', ') || '(none)'}`);
      await bridge.replyPermission(sessionID, permission.id, decision);
    }
  } finally {
    polling = false;
  }
}

async function main() {
  const configuredHost = process.env.OLLAMA_HOST || '127.0.0.1:11434';
  const ollamaBase = /^[a-z][a-z0-9+.-]*:\/\//i.test(configuredHost) ? configuredHost : `http://${configuredHost}`;
  const tagsResponse = await fetch(`${ollamaBase.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(3000) });
  if (!tagsResponse.ok) throw new Error(`Local Ollama health check returned HTTP ${tagsResponse.status}.`);
  const tags = await tagsResponse.json();
  const wantedTag = MODEL.slice('ollama/'.length);
  if (!(tags.models || []).some((model) => model.name === wantedTag)) {
    throw new Error(`The selected local model ${wantedTag} is not installed in the running Ollama service.`);
  }

  // Isolate OpenCode profiles and remove cloud credentials during this proof run.
  process.env.USERPROFILE = profile;
  process.env.HOME = profile;
  for (const name of cloudEnvNames) delete process.env[name];
  ({ OpencodeBridge } = require('../electron/opencodeBridge.cjs'));
  log(`Starting an offline-only run with ${MODEL}; project fixture is disposable.`);
  bridge = new OpencodeBridge({
    cwd: workspace,
    onEvent: (event) => {
      events.push(event);
      if (event.type === 'local-tool-approval-requested') {
        for (const permission of event.permissions || []) {
          const allow = permission?.metadata?.source === 'local-model-tool-fallback' &&
            permission?.type === 'edit' &&
            String(permission?.pattern || '') === 'greeting.js' &&
            !permissionResults.some((item) => item.type === 'local-fallback-edit');
          permissionResults.push({ type: allow ? 'local-fallback-edit' : 'local-fallback-edit', title: permission?.title || '', decision: allow ? 'once' : 'reject' });
          log(`${allow ? 'APPROVED ONCE' : 'REJECTED'} local fallback edit ${permission?.title || ''}`);
          bridge.replyPermission(event.sessionID, permission.id, allow ? 'once' : 'reject').catch((err) => log(`Could not reply to local edit approval: ${err.message}`));
        }
      } else if (event.type === 'model-progress') {
        log(`Model still working (${Math.floor((event.elapsedMs || 0) / 1000)}s elapsed).`);
      } else if (event.type === 'local-tool-activity') {
        log(`Safe local tool ${event.activity?.status}: ${event.activity?.title || event.activity?.name || 'project activity'}`);
      } else if (event.type === 'session-messages-updated') {
        for (const permission of event.permissions || []) {
          if (!permission?.id || approved.has(permission.id)) continue;
          pollPermissions().catch((err) => log(`Permission check: ${err.message}`));
        }
      }
    }
  });

  try {
    const start = await bridge.start();
    log(`Local agent runtime started (${start.version}).`);
    const session = await bridge.createSession({ title: 'Offline local-agent proof', directory: workspace, model: MODEL });
    sessionID = session?.id;
    if (!sessionID) throw new Error('The local agent runtime did not create a conversation.');

    const result = await bridge.sendPromptAndWait({
      sessionID,
      workspaceDir: workspace,
      model: MODEL,
      autoFailover: false,
      timeoutMs: TIMEOUT_MS,
      onActivity: (activity) => {
        activities.push(activity);
        log(`${activity.status === 'running' ? 'Running' : 'Finished'} ${activity.title || activity.name || 'project tool'}`);
      },
      text: [
        'Please make one small change in this disposable project.',
        "Change greeting.js so its greeting is exactly 'Welcome to Gravity Studio'.",
        'Then run exactly this verification command from this project folder: node verify-fixture.mjs.',
        'Do not change any other file. Tell me which file changed and whether the verification passed.'
      ].join('\n')
    });

    const finalText = (result.assistant?.content || [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text || '')
      .join('\n')
      .trim();
    const finalSource = fs.readFileSync(fixturePath, 'utf8');
    if (!result.ok) throw new Error(`The local conversation did not finish successfully: ${result.error || result.localToolFallbackError || 'no final response'}`);
    if (result.model?.providerID !== 'ollama') throw new Error(`The response came from ${result.model?.providerID || 'an unknown provider'}, not Ollama.`);
    if (!finalSource.includes("export const greeting = 'Welcome to Gravity Studio';")) {
      throw new Error('The model did not make the requested fixture edit.');
    }
    if (!activities.some((activity) => /bash|shell|terminal/i.test(activity.title || activity.name || '')) &&
        !events.some((event) => event.type === 'opencode-event' && /tool|command/i.test(JSON.stringify(event.event)))) {
      throw new Error('No actual project command/tool activity was recorded for the verification step.');
    }

    const checkOutput = execFileSync(process.execPath, ['verify-fixture.mjs'], { cwd: workspace, encoding: 'utf8', timeout: 15_000 });
    if (!checkOutput.includes('LOCAL_AGENT_FIXTURE_VERIFIED')) throw new Error('The independent fixture verification did not pass.');
    if (!/passed|verified|success/i.test(finalText)) throw new Error(`The model final message did not explain verification: ${finalText || '(empty final message)'}`);

    const report = {
      ok: true,
      model: MODEL,
      provider: result.model.providerID,
      workspace: path.basename(workspace),
      changedFile: path.basename(fixturePath),
      verificationCommand: 'node verify-fixture.mjs',
      verificationOutput: checkOutput.trim(),
      activityCount: activities.length,
      activities: activities.map(({ title, name, status, result: output, error }) => ({ title, name, status, result: output, error })),
      permissions: permissionResults,
      finalResponse: finalText
    };
    fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(report, null, 2), 'utf8');
    log(`PASS: actual ${MODEL} conversation edited the isolated fixture, ran the verification command, and returned a final response.`);
    log(`Final response: ${finalText}`);
    log(`Evidence record saved at ${path.join(root, 'result.json')}`);
  } finally {
    stopping = true;
    clearInterval(timer);
    bridge?.stop();
  }
}

for (const [name] of savedCloudEnv) delete process.env[name];
main().catch((err) => {
  log(`FAIL: ${err?.stack || err}`);
  process.exitCode = 1;
}).finally(() => {
  for (const [name, value] of savedCloudEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
