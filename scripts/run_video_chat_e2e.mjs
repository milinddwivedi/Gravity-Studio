import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { StudioStore, DEFAULT_AGENTS } = require('../electron/store.cjs');
const { OpencodeBridge, extractAssistantText } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { GeminiKeyVault } = require('../electron/geminiKeyVault.cjs');
const videoEngine = require('../electron/videoEngine.cjs');
const attachmentProcessor = require('../electron/attachmentProcessor.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataDir = path.join(appRoot, 'data');

async function findNewMp4(dir, startedAt) {
  if (!dir || !fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir)
    .filter((f) => /\.mp4$/i.test(f))
    .map((f) => {
      const full = path.join(dir, f);
      return { name: f, full, mtime: fs.statSync(full).mtimeMs, size: fs.statSync(full).size };
    })
    .filter((x) => x.mtime >= startedAt - 2000 && x.size > 1000)
    .sort((a, b) => b.mtime - a.mtime);
  return files[0] || null;
}

async function main() {
  const vault = new GeminiKeyVault({ vaultPath: path.join(dataDir, 'gemini-keys.vault.json') });
  if (vault.getPublicState().activeTier !== 'free') {
    throw new Error('SAFETY ABORT: Active Gemini key tier is not free!');
  }

  const telemetryPath = path.join(dataDir, 'telemetry.json');
  const orchPath = path.join(dataDir, 'orchestration-runs.json');
  const statePath = path.join(dataDir, 'studio-state.json');
  const prevTelemetry = fs.existsSync(telemetryPath) ? fs.readFileSync(telemetryPath, 'utf8') : null;
  const prevOrch = fs.existsSync(orchPath) ? fs.readFileSync(orchPath, 'utf8') : null;
  const prevState = fs.existsSync(statePath) ? fs.readFileSync(statePath, 'utf8') : null;

  const store = new StudioStore();
  const bridge = new OpencodeBridge();
  const orchestrator = new GravityOrchestrator({ bridge, store, onEvent: () => {} });
  const results = [];
  let vc1Mp4Path = null;
  const stagedDirs = new Set();

  try {
    await bridge.start();

    const runCase = async (id, label, modelKey, prompt, attachments = [], checkFn) => {
      const started = Date.now();
      console.log(`\n[RUN] ${id}: ${label} (model=${modelKey})`);
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: `Video E2E ${id}` });
      const outDir = store.getQuickChatOutputsDir(sess.id);
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: prompt,
        attachments,
        model: modelKey,
        mode: 'fast',
        effort: 'standard',
        permissionPreset: 'auto',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: modelKey, builder: modelKey, reviewer: modelKey }
      });
      const elapsedMs = Date.now() - started;
      const assistantMsgs = (res.messages || []).filter((m) => m.type === 'assistant');
      const reply = assistantMsgs.length ? extractAssistantText(assistantMsgs[assistantMsgs.length - 1]) : '';
      const mp4 = await findNewMp4(outDir, started);
      const probe = mp4 ? await videoEngine.probeVideo(mp4.full, { frames: 4 }).catch(() => null) : null;
      const checks = checkFn({ res, mp4, probe, reply });
      const pass = Object.values(checks).every(Boolean);
      results.push({
        id,
        label,
        model: modelKey,
        elapsedMs,
        verdict: pass ? 'PASS' : 'FAIL',
        checks,
        outputPath: mp4?.full || null,
        probe: probe?.ok ? { w: probe.width, h: probe.height, dur: probe.durationSec, fps: probe.fps, hasAudio: probe.hasAudio, motion: probe.motionDelta } : null,
        replyPreview: reply.slice(0, 450)
      });
      console.log(`[${pass ? 'PASS' : 'FAIL'}] ${id} (${elapsedMs}ms) checks=${JSON.stringify(checks)} file=${mp4?.name || 'NONE'}`);
      return { mp4, probe };
    };

    // VC1: Paper-plane animation with playful music (DeepSeek)
    const vc1 = await runCase(
      'VC1',
      'Create 4s paper-plane animation MP4 with playful music (DeepSeek)',
      'opencode/deepseek-v4.1-flash-free',
      'Create a real 4-second 480p paper-plane style animated MP4 video titled "Soar Free" with playful background music. Save it in the output folder and report the verified video probe.',
      [],
      ({ res, mp4, probe }) => ({
        ok: Boolean(res.ok),
        hasMp4: Boolean(mp4),
        validProbe: Boolean(probe?.ok && probe.durationSec >= 2.5 && !probe.isBlankOrFrozen),
        hasAudio: Boolean(probe?.hasAudio)
      })
    );
    vc1Mp4Path = vc1?.mp4?.full || null;

    // VC2: 3D product showcase video with cinematic music (MiMo)
    await runCase(
      'VC2',
      'Create 4s 3D showcase MP4 with cinematic music (MiMo)',
      'opencode/mimo-v2.6-flash-free',
      'Create a real 4-second 480p 3D style animated video with rotating 3D bars titled "Growth 2027" and cinematic music. Save it in the output folder and report the verified probe details.',
      [],
      ({ res, mp4, probe }) => ({
        ok: Boolean(res.ok),
        hasMp4: Boolean(mp4),
        validProbe: Boolean(probe?.ok && probe.durationSec >= 2.5 && !probe.isBlankOrFrozen),
        hasAudio: Boolean(probe?.hasAudio)
      })
    );

    // VC3: Edit attached MP4 -> 9:16 vertical Reel with blurred background + captions + trim to 3s (DeepSeek)
    if (vc1Mp4Path && fs.existsSync(vc1Mp4Path)) {
      const staged = attachmentProcessor.stageAttachment({ path: vc1Mp4Path, sessionId: 'vc3-edit' });
      stagedDirs.add(path.dirname(staged.stagedPath));
      const origSize = fs.statSync(vc1Mp4Path).size;
      await runCase(
        'VC3',
        'Edit attached MP4 -> 9:16 vertical Reel + captions + trim (DeepSeek)',
        'opencode/deepseek-v4.1-flash-free',
        'Edit the attached video WITHOUT modifying the original: reframe it to a 9:16 vertical Reel with blurred background (480p), save the new MP4 in the output folder, and report the verified portrait resolution and duration.',
        [staged],
        ({ res, mp4, probe }) => ({
          ok: Boolean(res.ok),
          hasMp4: Boolean(mp4),
          isPortrait: Boolean(probe?.ok && probe.height > probe.width),
          notBlank: Boolean(probe?.ok && !probe.isBlankOrFrozen),
          originalUntouched: fs.existsSync(vc1Mp4Path) && fs.statSync(vc1Mp4Path).size === origSize
        })
      );
    }

    // VC4: Cartoon explainer with offline TTS voiceover (SubQ Savant)
    await runCase(
      'VC4',
      'Create 4s cartoon video with offline TTS voiceover (SubQ Savant)',
      'opencode/subq-savant-1.4-free',
      'Create a real 4-second 480p cartoon style animated MP4 video titled "Big Idea!" with a speech bubble saying "Hello!" and offline voiceover narration saying "Welcome to Gravity Studio video maker." plus playful music. Save it in the output folder.',
      [],
      ({ res, mp4, probe }) => ({
        ok: Boolean(res.ok),
        hasMp4: Boolean(mp4),
        validProbe: Boolean(probe?.ok && probe.durationSec >= 2.5 && !probe.isBlankOrFrozen),
        hasAudio: Boolean(probe?.hasAudio)
      })
    );

    const passed = results.filter((r) => r.verdict === 'PASS').length;
    const outJson = path.join(appRoot, 'docs', 'quality', 'video-chat-e2e-results.json');
    fs.mkdirSync(path.dirname(outJson), { recursive: true });
    fs.writeFileSync(
      outJson,
      JSON.stringify({ timestamp: new Date().toISOString(), allowPaidModels: false, summary: { total: results.length, passed, failed: results.length - passed }, results }, null, 2) + '\n',
      'utf8'
    );
    console.log(`\n[VIDEO CHAT E2E SUMMARY] passed=${passed}/${results.length} saved=${outJson}`);
    if (passed < results.length) process.exitCode = 1;
  } finally {
    try { bridge.stop(); } catch {}
    for (const d of stagedDirs) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    }
    try {
      if (prevTelemetry !== null) fs.writeFileSync(telemetryPath, prevTelemetry, 'utf8');
      if (prevOrch !== null) fs.writeFileSync(orchPath, prevOrch, 'utf8');
      if (prevState !== null) fs.writeFileSync(statePath, prevState, 'utf8');
    } catch {}
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
