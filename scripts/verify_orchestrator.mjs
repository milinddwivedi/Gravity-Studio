import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { OpencodeBridge } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { StudioStore, DEFAULT_AGENTS } = require('../electron/store.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

async function main() {
  console.log('1. Checking Multi-Source Skills Discovery & Auto-Matching...');
  const store = new StudioStore();
  const allSkills = store.listSkills(appRoot);
  const byScope = allSkills.reduce((acc, s) => {
    acc[s.scope] = (acc[s.scope] || 0) + 1;
    return acc;
  }, {});
  console.log('   Skills by scope:', byScope, 'Total:', allSkills.length);
  if (allSkills.length < 5) {
    throw new Error('Expected at least 5 discovered skills, got ' + allSkills.length);
  }

  const matched = store.matchAutoSkills(
    'Please audit my website experience and UI layout for accessibility and bugs',
    appRoot,
    2
  );
  console.log('   Auto-matched In-Work skills:', matched.map((m) => m.slug));
  if (matched.length === 0) {
    throw new Error('Expected at least 1 auto-matched skill');
  }

  console.log('2. Starting OpenCode v2.5.1 Bridge & GravityOrchestrator...');
  const bridge = new OpencodeBridge({ cwd: appRoot });
  const events = [];
  const orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: (evt) => events.push(evt)
  });

  const createdArtifactIds = [];
  let session = null;

  try {
    await bridge.start();
    session = await bridge.createSession({
      title: 'Orchestrator Verification',
      directory: appRoot,
      model: 'opencode/deepseek-v4.1-flash-free'
    });
    console.log('   Parent session created:', session.id);

    console.log('3. Running 2-Model Orchestrated Task (Plan -> Build -> Review)...');
    const result = await orchestrator.runTask({
      sessionID: session.id,
      projectDir: appRoot,
      userPrompt:
        'Read package.json in this project and list the 4 runtime dependencies in one short bullet list. Do not edit any files.',
      agent: DEFAULT_AGENTS[0],
      model: 'opencode/deepseek-v4.1-flash-free',
      mode: 'orchestrated',
      requirePlanApproval: false,
      autoSkills: true,
      autoFailover: true
    });

    if (result.planArtifact?.id) createdArtifactIds.push(result.planArtifact.id);
    if (result.summaryArtifact?.id) createdArtifactIds.push(result.summaryArtifact.id);

    console.log('   Orchestration OK:', result.ok, '| Verdict:', result.reviewVerdict);
    console.log(
      '   Side agents spawned:',
      orchestrator.listSideAgents(appRoot).map((s) => `${s.agentName} (${s.model}) -> ${s.status}`)
    );

    if (!result.ok) {
      throw new Error('Orchestrated run failed');
    }

    console.log('4. Testing Manual Parallel Side Agent Spawn...');
    const manualSa = await orchestrator.spawnSideAgent({
      parentSessionID: session.id,
      projectDir: appRoot,
      role: 'Codebase Researcher',
      agentName: 'Codebase Researcher',
      systemPrompt: 'Reply concisely.',
      model: 'opencode/subq-savant-1.4-free',
      prompt: 'Reply with ONLY the exact word SIDE_AGENT_OK',
      autoSkills: false
    });
    console.log('   Manual Side Agent:', manualSa.status, '| Output:', manualSa.summary);
    if (manualSa.status !== 'done' || !manualSa.fullOutput.includes('SIDE_AGENT_OK')) {
      throw new Error('Manual side agent verification failed: ' + manualSa.summary);
    }

    console.log('ALL ORCHESTRATOR CHECKS PASSED!');
  } finally {
    for (const id of createdArtifactIds) {
      store.deleteArtifact(appRoot, id);
    }
    if (session?.id) {
      await bridge.deleteSession(session.id).catch(() => {});
    }
    bridge.stop();
  }
}

main().catch((err) => {
  console.error('ORCHESTRATOR VERIFICATION FAILED:', err);
  process.exit(1);
});
