'use strict';

/**
 * Live End-to-End Polish & Enhancement Run via Gravity Studio -> Video Production Studio (VPS).
 *
 * Runs the user's exact cinematic polish & enhancement prompt through the real
 * GravityOrchestrator + OpencodeBridge against ai-96-percent-less-energy-reel.mp4,
 * strictly enforcing allowPaidModels: false (free online + offline Ollama failover).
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
const SOURCE_VIDEO = 'M:\\VIDEO PRODUCTION STUDIO\\outputs\\20261226-ai-96-percent-less-energy-reel\\ai-96-percent-less-energy-reel.mp4';
const REPORT_PATH = path.resolve(__dirname, '..', 'docs', 'quality', 'live-polish-reel-test-results.json');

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
  if (!fs.existsSync(SOURCE_VIDEO)) {
    throw new Error(`Source video not found: ${SOURCE_VIDEO}`);
  }
  const started = Date.now();
  const realStore = new StudioStore();
  const modelsUsed = new Set();
  const bridge = new OpencodeBridge({
    onEvent: (ev) => {
      if (ev?.type === 'failover-notice') {
        console.log(`[FAILOVER] ${ev.from} -> ${ev.to} (${ev.toLabel || ''})`);
      } else if (ev?.type === 'active-model-changed' && ev.model) {
        modelsUsed.add(ev.model);
        console.log(`[MODEL] ${ev.model} (${ev.label || ''})`);
      }
    }
  });
  const events = [];

  try {
    await bridge.start();
    const s = await bridge.createSession({ title: 'Polish AI 96% Less Energy Reel (VPS)', cwd: STUDIO_DIR });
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
            focusText: ev.status.focusText,
            steps: (ev.status.steps || []).map((st) => `${st.id}:${st.status}:${st.model || ''}`).join('|')
          };
          events.push(entry);
          console.log(`[${entry.tSec}s] ${entry.stage} | ${entry.focusText || ''}`);
        } else if (ev?.type === 'failover-notice') {
          console.log(`[FAILOVER] ${ev.from} -> ${ev.to} (${ev.toLabel || ''})`);
        } else if (ev?.type === 'active-model-changed') {
          console.log(`[MODEL] ${ev.model} (${ev.label || ''})`);
        }
      }
    });

    const userPrompt = [
      'Polish and professionally enhance the entire attached 9:16 video (`ai-96-percent-less-energy-reel.mp4`) using Video Production Studio.',
      'Reuse the real presenter cuts, personal voiceover stems (`personal:milind`), music, verified photos, and Blender chip asset from the detected source run folder (do NOT re-filter the flattened MP4 and do NOT overwrite the source video).',
      'Focus on these upgrades:',
      '1. Dynamic, context-aware motivated camera movements: replace flat zooms with Depth-Anything-V2 2.5D parallax (`matte --mode parallax --size 1080x1920 --motion dolly-zoom|rack-focus|orbit|arc --dof 0.35 --inpaint fast`) where depth fits, plus smooth spatial continuity.',
      '2. Animated icons, interconnected flow diagrams & layered motion graphics: use `studio_engine.py motion-scene` with fetched Iconify SVG icons (`acquire icons`) to show the MatMul-Free -> Intel Loihi 2 -> Edge Device process flow with camera-following nodes and traveling data pulses, plus the benchmark comparison.',
      '3. Real moving footage / 3D motion: attempt `studio_engine.py acquire videos` for relevant moving B-roll (inspect `videos_preview.jpg`; reject any off-topic clip) and/or render a real multi-frame Blender 3D camera orbit via `scripts/blender_fast_utils.py`.',
      '4. Word-emphasis animated captions inside 9:16 safe zones: generate non-overlapping word-pop ASS captions via `studio_engine.py transcribe --aspect 9:16 --caption-style viral-pop` (never overlapping with explainer cards).',
      '5. Audio-visual synchronization & polish: keep the exact narrative, personal voiceover, ducked music bed, crisp SFX aligned to transitions, explicit BT.709 color tags, zero AI meta-labels ("Scene 01", "The Hook", etc.), and verify with `social-9x16` Adaptive Video QA.'
    ].join('\n');

    console.log('[RUN] Live Gravity Studio -> VPS polish run started (allowPaidModels: false, free online + offline failover)...');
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
      networkPreference: 'either',
      attachments: [
        {
          id: `att-${Date.now()}`,
          name: path.basename(SOURCE_VIDEO),
          path: SOURCE_VIDEO,
          stagedPath: SOURCE_VIDEO,
          kind: 'video',
          mime: 'video/mp4',
          size: fs.statSync(SOURCE_VIDEO).size
        }
      ],
      orchestrationModels: {
        planner: 'google/gemini-3.1-flash-lite',
        builder: 'opencode/deepseek-v4.1-flash-free',
        reviewer: 'opencode/mimo-v2.6-flash-free',
        visual: 'opencode/deepseek-v4.1-flash-free',
        researcher: 'google/gemini-3.1-flash-lite'
      }
    });

    const summary = {
      ok: Boolean(res?.ok),
      elapsedMs: Date.now() - started,
      executionPattern: res?.executionPattern || '',
      workflowKind: res?.workflowKind || '',
      modelsUsed: Array.from(modelsUsed),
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
      events: events.slice(-60)
    };

    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2), 'utf8');
    console.log('\n=== LIVE POLISH REEL RESULT ===');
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
