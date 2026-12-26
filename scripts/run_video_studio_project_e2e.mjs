'use strict';

/**
 * Live Free-API E2E Verification against M:\VIDEO PRODUCTION STUDIO:
 *   G1: Plan & Build · Standard creates a REAL 10-second cinematic testing video
 *       without collapsing to FAST or spawning Max Team helpers, routed to video-director.
 *   G2: Polishing an attached 66 MB user video (New.mp4) inside M:\VIDEO PRODUCTION STUDIO
 *       saves a 10-second polished MP4 with audio preserved and original untouched.
 *
 * Strictly enforces allowPaidModels: false!
 */

import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const { OpencodeBridge } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { StudioStore } = require('../electron/store.cjs');
const videoEngine = require('../electron/videoEngine.cjs');

const STUDIO_DIR = 'M:\\VIDEO PRODUCTION STUDIO';
const OUT_G1 = path.join(STUDIO_DIR, 'examples', 'gravity-studio-10s-test.mp4');
const OUT_G1_CS = path.join(STUDIO_DIR, 'examples', 'gravity-studio-10s-test-cs.jpg');
const OUT_G2 = path.join(STUDIO_DIR, 'examples', 'gravity-studio-polished-10s.mp4');
const OUT_G2_CS = path.join(STUDIO_DIR, 'examples', 'gravity-studio-polished-10s-cs.jpg');
const NEW_MP4 = path.resolve(__dirname, '..', 'data', 'attachments', 'composer', '1798128097565-db1d-New.mp4');
const REPORT_PATH = path.resolve(__dirname, '..', 'docs', 'quality', 'video-studio-project-e2e-results.json');

function sha256(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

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
  const results = [];

  try {
    await bridge.start();
    const projectSkills = realStore.listSkills(STUDIO_DIR).filter((s) => s.scope === 'project');
    console.log(`[SKILLS] Discovered ${projectSkills.length} project skill(s) in ${STUDIO_DIR}: ${projectSkills.map((s) => s.slug).join(', ')}`);

    const events = [];
    const orch = new GravityOrchestrator({
      bridge,
      store: makeSilentStore(realStore),
      onEvent: (ev) => {
        if (ev?.type === 'orchestration-status' && ev.status) {
          events.push({
            stage: ev.status.stage,
            executionPattern: ev.status.executionPattern,
            autoRoutedAgent: ev.status.autoRoutedAgent?.id,
            focusText: ev.status.focusText
          });
        }
      }
    });

    // ── G1: 10-second cinematic testing video in Plan & Build · Standard ──
    for (const f of [OUT_G1, OUT_G1_CS]) { try { fs.unlinkSync(f); } catch {} }
    const s1 = await bridge.createSession({ title: 'Studio E2E G1 10s Test', cwd: STUDIO_DIR });
    const t1 = Date.now();
    console.log('\n[RUN] G1: 10s cinematic testing video via Plan & Build · Standard...');
    const g1Prompt = [
      `Create a real 10-second cinematic testing video for this Video Production Studio project and save it to: ${OUT_G1}`,
      `Also save a 6-frame contact sheet to: ${OUT_G1_CS}`,
      `Requirements:`,
      `- 3 scenes totaling 10 seconds (3.4s + 3.4s + 3.2s), style "cinematic", resolution "720p", aspect "16:9", fade transitions`,
      `- Include kicker, title, subtitle, and animated KPI metrics on Scene 2`,
      `- Include background music ("resources/audio/music/documentary-pulse.wav" or "cinematic") and short offline TTS narration voiceover`,
      `- Use the local videoWorker.py engine directly (no shell chaining), probe the finished MP4, and report the verified specs.`
    ].join('\n');

    const r1 = await orch.runTask({
      sessionID: s1.id,
      projectDir: STUDIO_DIR,
      userPrompt: g1Prompt,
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
    const probe1 = fs.existsSync(OUT_G1) ? await videoEngine.probeVideo(OUT_G1, { contactSheetPath: OUT_G1_CS, frames: 6 }).catch(() => null) : null;
    const g1Routed = events.find((e) => e.autoRoutedAgent)?.autoRoutedAgent || '';
    const g1Checks = {
      ok: Boolean(r1?.ok),
      planAndBuildPattern: ['video_plan_and_produce', 'video_direct', 'plan_and_build'].includes(r1?.executionPattern),
      routedVideoDirector: g1Routed === 'video-director',
      skillsDiscovered: projectSkills.length >= 8,
      fileExists: fs.existsSync(OUT_G1),
      durationNear10s: Boolean(probe1?.ok && probe1.durationSec >= 9.0 && probe1.durationSec <= 11.5),
      hasAudio: Boolean(probe1?.hasAudio),
      notBlankOrFrozen: Boolean(probe1?.ok && !probe1.isBlankOrFrozen)
    };
    const g1Pass = Object.values(g1Checks).every(Boolean);
    console.log(`[${g1Pass ? 'PASS' : 'FAIL'}] G1 (${Date.now() - t1}ms)`, JSON.stringify({ g1Checks, probe1: probe1 ? { w: probe1.width, h: probe1.height, dur: probe1.durationSec, hasAudio: probe1.hasAudio, meanVol: probe1.meanVolumeDb, motion: probe1.motionDelta } : null, pattern: r1?.executionPattern, routed: g1Routed }));
    results.push({ id: 'G1', pass: g1Pass, elapsedMs: Date.now() - t1, checks: g1Checks, executionPattern: r1?.executionPattern, routedAgent: g1Routed, outputPath: OUT_G1, contactSheetPath: OUT_G1_CS, probe: probe1 });

    // ── G2: Polish attached 66 MB user video (New.mp4 -> first 10s) ──
    const srcHashBefore = fs.existsSync(NEW_MP4) ? sha256(NEW_MP4) : null;
    for (const f of [OUT_G2, OUT_G2_CS]) { try { fs.unlinkSync(f); } catch {} }
    events.length = 0;
    const s2 = await bridge.createSession({ title: 'Studio E2E G2 Polish Attached Video', cwd: STUDIO_DIR });
    const t2 = Date.now();
    console.log('\n[RUN] G2: Polish attached New.mp4 (first 10s) inside M:\\VIDEO PRODUCTION STUDIO...');
    const r2 = await orch.runTask({
      sessionID: s2.id,
      projectDir: STUDIO_DIR,
      userPrompt: `Optimize, trim to the first 10 seconds (0 to 10s), and polish this attached video with the "cinematic" preset (denoise, sharpen, normalize voice audio). Save the finished output to "${OUT_G2}" and contact sheet to "${OUT_G2_CS}". Do NOT modify the original file.`,
      attachments: [
        {
          id: 'att-new-mp4',
          name: 'New.mp4',
          kind: 'video',
          mime: 'video/mp4',
          sizeBytes: fs.statSync(NEW_MP4).size,
          stagedPath: NEW_MP4
        }
      ],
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
    const srcHashAfter = fs.existsSync(NEW_MP4) ? sha256(NEW_MP4) : null;
    const probe2 = fs.existsSync(OUT_G2) ? await videoEngine.probeVideo(OUT_G2, { contactSheetPath: OUT_G2_CS, frames: 6 }).catch(() => null) : null;
    const g2Checks = {
      ok: Boolean(r2?.ok),
      fileExists: fs.existsSync(OUT_G2),
      durationNear10s: Boolean(probe2?.ok && probe2.durationSec >= 9.0 && probe2.durationSec <= 11.2),
      hasAudio: Boolean(probe2?.hasAudio),
      notBlankOrFrozen: Boolean(probe2?.ok && !probe2.isBlankOrFrozen),
      originalUntouched: Boolean(srcHashBefore && srcHashBefore === srcHashAfter)
    };
    const g2Pass = Object.values(g2Checks).every(Boolean);
    console.log(`[${g2Pass ? 'PASS' : 'FAIL'}] G2 (${Date.now() - t2}ms)`, JSON.stringify({ g2Checks, probe2: probe2 ? { w: probe2.width, h: probe2.height, dur: probe2.durationSec, hasAudio: probe2.hasAudio, meanVol: probe2.meanVolumeDb, motion: probe2.motionDelta } : null }));
    results.push({ id: 'G2', pass: g2Pass, elapsedMs: Date.now() - t2, checks: g2Checks, executionPattern: r2?.executionPattern, outputPath: OUT_G2, contactSheetPath: OUT_G2_CS, probe: probe2 });

    const passed = results.filter((x) => x.pass).length;
    const out = {
      timestamp: new Date().toISOString(),
      allowPaidModels: false,
      totalElapsedMs: Date.now() - started,
      projectSkillsDiscovered: projectSkills.map((s) => s.slug),
      summary: { total: results.length, passed, failed: results.length - passed },
      results
    };
    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(out, null, 2), 'utf8');
    console.log(`\n[VIDEO STUDIO PROJECT E2E] passed=${passed}/${results.length} saved=${REPORT_PATH}`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    try { bridge.stop(); } catch {}
  }
}

run().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
