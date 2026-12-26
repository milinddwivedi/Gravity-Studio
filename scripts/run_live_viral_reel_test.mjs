'use strict';

/**
 * Live Free-API Production Run via Gravity Studio -> Video Production Studio (VPS):
 * Sends a simple, creator-grade topic marked as a "million views reel" to the real
 * GravityOrchestrator + OpencodeBridge inside M:\VIDEO PRODUCTION STUDIO.
 *
 * Strictly enforces allowPaidModels: false!
 */

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const { OpencodeBridge } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { StudioStore } = require('../electron/store.cjs');

const STUDIO_DIR = 'M:\\VIDEO PRODUCTION STUDIO';
const REPORT_PATH = path.resolve(__dirname, '..', 'docs', 'quality', 'live-viral-reel-test-results.json');

function makeSilentStore(realStore) {
  const realState = realStore.getState();
  return {
    getState: () => ({
      ...realState,
      settings: {
        ...realState.settings,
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

async function run() {
  const started = Date.now();
  const realStore = new StudioStore();
  const bridge = new OpencodeBridge({ onEvent: () => {} });
  const events = [];

  try {
    await bridge.start();
    const s = await bridge.createSession({ title: 'Volcano Eruption Viral Reel (Hands-Off)', cwd: STUDIO_DIR });
    const orch = new GravityOrchestrator({
      bridge,
      store: makeSilentStore(realStore),
      onEvent: (ev) => {
        if (ev?.type === 'orchestration-status' && ev.status) {
          const entry = {
            tSec: Math.round((Date.now() - started) / 1000),
            stage: ev.status.stage,
            executionPattern: ev.status.executionPattern,
            autoRoutedAgent: ev.status.autoRoutedAgent?.id,
            focusText: ev.status.focusText
          };
          events.push(entry);
          console.log(`[${entry.tSec}s] ${entry.stage} | ${entry.focusText || ''}`);
        }
      }
    });

    const userPrompt =
      'Create a cinematic 9:16 viral science reel about how an erupting volcano blasts glowing lava fountains and ash plumes visible even from space. Use genuine moving video footage from studio_engine.py acquire videos (inspect videos_preview.jpg to pick only crisp volcano/lava shots and reject off-topic clips), smooth xfade transitions, Kokoro narration with strictly non-overlapping word-synced captions inside 9:16 safe zones, and tailored music + SFX. Zero static photo slideshows, zero VerticalReelKinetic, zero AI meta-labels like Scene 01 or The Hook.';

    console.log('[RUN] Live 100% hands-off Gravity Studio -> VPS viral reel test started (no hardcoded timeoutMs)...');
    const res = await orch.runTask({
      sessionID: s.id,
      projectDir: STUDIO_DIR,
      userPrompt,
      model: 'opencode/deepseek-v4.1-flash-free',
      mode: 'orchestrated',
      effort: 'standard',
      permissionPreset: 'turbo',
      requirePlanApproval: false,
      autoFailover: true,
      allowPaidModels: false,
      networkPreference: 'online',
      orchestrationModels: {
        planner: 'opencode/subq-savant-1.4-free',
        builder: 'opencode/deepseek-v4.1-flash-free',
        reviewer: 'opencode/mimo-v2.6-flash-free',
        visual: 'opencode/deepseek-v4.1-flash-free',
        researcher: 'opencode/subq-savant-1.4-free'
      }
    });

    const summary = {
      ok: Boolean(res?.ok),
      elapsedMs: Date.now() - started,
      executionPattern: res?.executionPattern || '',
      workflowKind: res?.workflowKind || '',
      error: res?.error || '',
      verification: res?.verification ? {
        ok: res.verification.ok,
        summary: res.verification.summary,
        profile: res.verification.profile,
        contactSheetPath: res.verification.contactSheetPath,
        qaReportPath: res.verification.qaReportPath,
        videos: (res.verification.videos || []).map((v) => ({
          name: v.name,
          path: v.path,
          width: v.width,
          height: v.height,
          fps: v.fps,
          durationSec: v.durationSec,
          hasAudio: v.hasAudio,
          motionDelta: v.motionDelta,
          verdict: v.verdict,
          contactSheetPath: v.contactSheetPath,
          qaReportPath: v.qaReportPath,
          gates: v.gates
        }))
      } : null,
      reviewVerdict: res?.reviewVerdict || '',
      reviewSummary: res?.reviewSummary || '',
      events: events.slice(-40)
    };

    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2), 'utf8');
    console.log('\n=== LIVE VIRAL REEL RESULT ===');
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = summary.ok ? 0 : 1;
  } finally {
    try { await bridge.stop?.(); } catch {}
  }
}

run().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
