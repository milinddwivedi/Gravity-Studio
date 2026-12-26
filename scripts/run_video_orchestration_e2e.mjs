import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { OpencodeBridge } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { StudioStore } = require('../electron/store.cjs');

const PROJECT_DIR = 'M:\\VIDEO PRODUCTION STUDIO';
const OUT_REPORT = path.resolve('docs/quality/video-orchestration-e2e-results.json');

function makeSilentStore(realStore) {
  const realState = realStore.getState();
  return {
    getState: () => ({
      ...realState,
      settings: {
        ...realState.settings,
        intelligenceMode: 'auto',
        effortLevel: 'standard',
        autoFailover: true,
        requirePlanApproval: false,
        permissionPreset: 'turbo'
      }
    }),
    getQuickChatsDir: () => realStore.getQuickChatsDir(),
    getQuickChatOutputsDir: (sid) => realStore.getQuickChatOutputsDir(sid),
    getSessionAttachments: () => [],
    saveSessionAttachments: () => {},
    loadSideAgents: () => [],
    saveSideAgents: () => {},
    loadOrchestrationRuns: () => [],
    saveOrchestrationRuns: () => {},
    upsertOrchestrationRun: () => {},
    listSkills: (dir) => realStore.listSkills(dir),
    matchAutoSkills: (...args) => realStore.matchAutoSkills(...args),
    recordTelemetry: () => {},
    saveArtifact: () => null
  };
}

async function main() {
  const realStore = new StudioStore();
  const bridge = new OpencodeBridge({ onEvent: () => {} });
  const events = [];
  let summary = null;

  try {
    await bridge.start();
    const orch = new GravityOrchestrator({
      bridge,
      store: makeSilentStore(realStore),
      onEvent: (ev) => {
        if (ev?.type === 'orchestration-status' && ev.status) {
          events.push({
            stage: ev.status.stage,
            workflowKind: ev.status.workflowKind,
            executionPattern: ev.status.executionPattern,
            focusText: ev.status.focusText,
            modelsUsed: ev.status.modelsUsed,
            agentsUsed: ev.status.agentsUsed
          });
          console.log(`[${ev.status.executionPattern || ev.status.stage}] ${ev.status.stage}: ${ev.status.focusText}`);
        }
      }
    });

    const session = await bridge.createSession({ title: 'Auto Video Pipeline Live E2E', directory: PROJECT_DIR });
    const t0 = Date.now();
    const prompt = 'Create a 5s vertical 9:16 promo reel about Gravity Studio using Remotion VerticalReelKinetic with documentary-pulse music bed.';

    const res = await orch.runTask({
      sessionID: session.id,
      projectDir: PROJECT_DIR,
      userPrompt: prompt,
      agent: null,
      model: 'opencode/deepseek-v4.1-flash-free',
      mode: 'auto',
      effort: 'standard',
      permissionPreset: 'turbo',
      requirePlanApproval: false,
      autoFailover: true,
      allowPaidModels: false,
      networkPreference: 'online',
      orchestrationModels: {
        planner: 'opencode/deepseek-v4.1-flash-free',
        builder: 'opencode/deepseek-v4.1-flash-free',
        reviewer: 'opencode/mimo-v2.6-flash-free',
        visual: 'opencode/nemotron-3.5-super-vl-free',
        researcher: 'opencode/mimo-v2.6-flash-free'
      }
    });

    const elapsedSec = Number(((Date.now() - t0) / 1000).toFixed(1));
    summary = {
      ok: Boolean(res?.ok),
      elapsedSec,
      workflowKind: res?.workflowKind,
      executionPattern: res?.executionPattern,
      reviewVerdict: res?.reviewVerdict,
      verificationOk: Boolean(res?.verification?.ok),
      verificationSummary: res?.verification?.summary,
      videoDeliverables: res?.videoDeliverables || [],
      lastEvents: events.slice(-10)
    };
    fs.mkdirSync(path.dirname(OUT_REPORT), { recursive: true });
    fs.writeFileSync(OUT_REPORT, JSON.stringify(summary, null, 2), 'utf8');
    console.log('LIVE_VIDEO_ORCHESTRATION_E2E:', JSON.stringify(summary, null, 2));
  } finally {
    try { await bridge.stop?.(); } catch {}
  }

  if (!summary?.ok) process.exit(1);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
