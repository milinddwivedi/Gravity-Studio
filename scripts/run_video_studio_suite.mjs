import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const videoEngine = require('../electron/videoEngine.cjs');
const attachmentProcessor = require('../electron/attachmentProcessor.cjs');
const pp = require('../electron/permissionPolicy.cjs');
const { selectAutoAgent } = require('../electron/agentRouter.cjs');
const { classifyIntent } = require('../electron/intentClassifier.cjs');
const { DEFAULT_AGENTS } = require('../electron/store.cjs');
const contextEngine = require('../electron/contextEngine.cjs');
const gravityToolsMcp = require('../electron/gravityToolsMcp.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const outDir = path.join(appRoot, '.audit', 'video-suite');

function makeSampleAssets(dir) {
  const photoPath = path.join(dir, 'sample-photo.png');
  const logoPath = path.join(dir, 'watermark-logo.png');
  execFileSync(videoEngine.getVenvPythonPath(), ['-c', `
from PIL import Image, ImageDraw, ImageFont
try:
    f = ImageFont.truetype("arialbd.ttf", 48)
except Exception:
    f = ImageFont.load_default()
# Crisp sample landscape "studio product" photo
im = Image.new("RGB", (1280, 720), (24, 38, 64))
d = ImageDraw.Draw(im)
for y in range(720):
    t = y / 719.0
    d.line([(0, y), (1280, y)], fill=(int(24 + 140 * t), int(38 + 80 * t), int(64 + 60 * (1 - t))))
d.ellipse([820, 90, 1140, 410], fill=(255, 200, 120))
d.polygon([(0, 560), (320, 390), (680, 510), (1020, 360), (1280, 470), (1280, 720), (0, 720)], fill=(20, 28, 44))
d.text((80, 120), "STUDIO HORIZON", fill=(255, 255, 255), font=f)
im.save(r"${photoPath.replace(/\\/g, '\\\\')}")

# Transparent watermark logo
wm = Image.new("RGBA", (220, 64), (0, 0, 0, 0))
wd = ImageDraw.Draw(wm)
wd.rounded_rectangle([2, 2, 218, 62], radius=14, fill=(11, 87, 208, 220), outline=(255, 255, 255, 230), width=3)
try:
    fw = ImageFont.truetype("arialbd.ttf", 24)
except Exception:
    fw = ImageFont.load_default()
wd.text((24, 18), "GRAVITY", fill=(255, 255, 255, 255), font=fw)
wm.save(r"${logoPath.replace(/\\/g, '\\\\')}")
`]);
  return { photoPath, logoPath };
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-vid-suite-'));
  const results = [];

  const run = async (id, label, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      const ms = Date.now() - t0;
      results.push({ id, label, status: 'PASS', ms, detail });
      console.log(`[PASS] ${id}: ${label} (${ms}ms) ${JSON.stringify(detail)}`);
    } catch (err) {
      const ms = Date.now() - t0;
      results.push({ id, label, status: 'FAIL', ms, error: err?.message || String(err) });
      console.log(`[FAIL] ${id}: ${label} (${ms}ms) -> ${err?.message || err}`);
    }
  };

  try {
    const { photoPath, logoPath } = makeSampleAssets(tmpDir);

    // Health check
    await run('V0', 'videoWorker health & bundled FFmpeg encoders', async () => {
      const h = await videoEngine.getVideoRuntimeStatus();
      assert.strictEqual(h.ok, true, `Health failed: ${h.error}`);
      assert.strictEqual(h.encoders.libx264, true);
      assert.strictEqual(h.encoders.aac, true);
      assert.strictEqual(h.filters.xfade, true);
      return { ffmpeg: path.basename(h.ffmpeg), offlineTts: h.offlineTtsAvailable, edgeTts: h.packages.edge_tts };
    });

    const v1Out = path.join(outDir, 'v1-realistic.mp4');
    await run('V1', 'Realistic cinematic (Ken Burns + golden-hour + music + offline TTS)', async () => {
      const res = await videoEngine.createVideo(
        v1Out,
        {
          style: 'realistic',
          resolution: '480p',
          fps: 20,
          durationSec: 3.0,
          title: 'Horizon Launch Film',
          subtitle: 'Cinematic Ken Burns + Offline Narration',
          imagePath: photoPath,
          grade: 'golden-hour',
          music: 'cinematic',
          voiceoverText: 'Welcome to Gravity Studio cinematic video creation.',
          ttsEngine: 'offline'
        },
        { contactSheetPath: path.join(outDir, 'cs-v1-realistic.jpg') }
      );
      assert.strictEqual(res.ok, true, res.error || 'V1 failed');
      assert.strictEqual(res.probe.isBlankOrFrozen, false, 'Video must not be blank or frozen');
      assert.strictEqual(res.probe.hasAudio, true, 'Must include mixed audio stream');
      assert.ok(res.probe.motionDelta > 0.3, `Expected visible motion, got ${res.probe.motionDelta}`);
      return { w: res.probe.width, h: res.probe.height, dur: res.probe.durationSec, audio: res.probe.audioCodec, vo: res.voiceoverAdded, motion: res.probe.motionDelta };
    });

    const v2Out = path.join(outDir, 'v2-cartoon.mp4');
    await run('V2', 'Cartoon cel-shaded (bouncing hero + blinking eyes + speech + playful music)', async () => {
      const res = await videoEngine.createVideo(
        v2Out,
        {
          style: 'cartoon',
          resolution: '480p',
          fps: 20,
          durationSec: 3.0,
          title: 'Hello Cartoon!',
          subtitle: 'Cel-Shaded Animation',
          speech: 'Let us fly!',
          accentColor: '#ff6d3f',
          music: 'playful'
        },
        { contactSheetPath: path.join(outDir, 'cs-v2-cartoon.jpg') }
      );
      assert.strictEqual(res.ok, true, res.error || 'V2 failed');
      assert.strictEqual(res.probe.isBlankOrFrozen, false);
      assert.strictEqual(res.probe.hasAudio, true);
      return { w: res.probe.width, h: res.probe.height, dur: res.probe.durationSec, motion: res.probe.motionDelta };
    });

    const v3Out = path.join(outDir, 'v3-paper-plane.mp4');
    await run('V3', 'Paper-plane origami craft (textured layers + Bezier flight + trail)', async () => {
      const res = await videoEngine.createVideo(
        v3Out,
        {
          style: 'paper-plane',
          resolution: '480p',
          fps: 20,
          durationSec: 3.0,
          title: 'Origami Flight',
          subtitle: 'Layered Cut-Paper Stop-Motion',
          accentColor: '#d9483b',
          music: 'ambient'
        },
        { contactSheetPath: path.join(outDir, 'cs-v3-paper-plane.jpg') }
      );
      assert.strictEqual(res.ok, true, res.error || 'V3 failed');
      assert.strictEqual(res.probe.isBlankOrFrozen, false);
      assert.strictEqual(res.probe.hasAudio, true);
      return { w: res.probe.width, h: res.probe.height, dur: res.probe.durationSec, motion: res.probe.motionDelta };
    });

    const v4Out = path.join(outDir, 'v4-3d.mp4');
    await run('V4', 'Lit 3D perspective renderer (rotating 3D bars + floor shadow + cinematic)', async () => {
      const res = await videoEngine.createVideo(
        v4Out,
        {
          style: '3d',
          shape: '3d-bars',
          resolution: '480p',
          fps: 20,
          durationSec: 3.0,
          title: 'Q4 Growth 3D',
          subtitle: 'Perspective-Lit Polygon Engine',
          accentColor: '#3b82f6',
          music: 'cinematic'
        },
        { contactSheetPath: path.join(outDir, 'cs-v4-3d.jpg') }
      );
      assert.strictEqual(res.ok, true, res.error || 'V4 failed');
      assert.strictEqual(res.probe.isBlankOrFrozen, false);
      assert.strictEqual(res.probe.hasAudio, true);
      return { w: res.probe.width, h: res.probe.height, dur: res.probe.durationSec, motion: res.probe.motionDelta };
    });

    const v5Out = path.join(outDir, 'v5-2d.mp4');
    await run('V5', '2D motion graphics (screenshot demo + cursor click ripple + upbeat)', async () => {
      const res = await videoEngine.createVideo(
        v5Out,
        {
          style: '2d',
          resolution: '480p',
          fps: 20,
          durationSec: 3.0,
          title: 'Product Walkthrough',
          subtitle: 'Animated Cursor + Ripple Highlight',
          imagePath: photoPath,
          accentColor: '#1a73e8',
          music: 'upbeat'
        },
        { contactSheetPath: path.join(outDir, 'cs-v5-2d.jpg') }
      );
      assert.strictEqual(res.ok, true, res.error || 'V5 failed');
      assert.strictEqual(res.probe.isBlankOrFrozen, false);
      assert.strictEqual(res.probe.hasAudio, true);
      return { w: res.probe.width, h: res.probe.height, dur: res.probe.durationSec, motion: res.probe.motionDelta };
    });

    // V6: Full Nonlinear Edit Battery (incl. mismatched silent 9:16 + audio 16:9 concat, captions with Windows spaces, speed, overlay, grade, GIF)
    await run('V6', 'Nonlinear edit battery (trim, mismatched concat xfade, reframe 9:16 blur-bg, speed 2.5x/0.4x, overlay, noir, captions+SRT, GIF)', async () => {
      // Create a silent 9:16 clip to prove concat handles mismatched resolution + missing audio
      const silentVert = path.join(tmpDir, 'silent-vert.mp4');
      const svRes = await videoEngine.createVideo(silentVert, {
        style: '3d',
        shape: 'octahedron',
        aspect: '9:16',
        resolution: '480p',
        fps: 15,
        durationSec: 1.6,
        title: 'Vertical Silent'
      });
      assert.strictEqual(svRes.ok, true);

      const trimOut = path.join(outDir, 'v6-trimmed.mp4');
      const trimR = await videoEngine.editVideo(trimOut, { operation: 'trim', input: v1Out, startSec: 0.5, endSec: 2.0 });
      assert.strictEqual(trimR.ok, true, trimR.error);
      assert.ok(trimR.probe.durationSec >= 1.2 && trimR.probe.durationSec <= 1.9);

      const concatOut = path.join(outDir, 'v6-concat.mp4');
      const conR = await videoEngine.editVideo(concatOut, {
        operation: 'concat',
        inputs: [trimOut, silentVert],
        transition: 'wipeleft',
        transitionDuration: 0.35,
        resolution: '480p',
        fps: 20
      });
      assert.strictEqual(conR.ok, true, conR.error);
      assert.strictEqual(conR.probe.hasAudio, true, 'Concat must preserve/pad audio cleanly');

      const reframeOut = path.join(outDir, 'v6-reel-9x16.mp4');
      const refR = await videoEngine.editVideo(
        reframeOut,
        { operation: 'reframe', input: v3Out, aspect: '9:16', mode: 'blur-bg', resolution: '480p' },
        { contactSheetPath: path.join(outDir, 'cs-v6-reel-9x16.jpg') }
      );
      assert.strictEqual(refR.ok, true, refR.error);
      assert.ok(refR.probe.height > refR.probe.width, 'Reframed 9:16 reel must be portrait');

      const spdFast = path.join(outDir, 'v6-speed-fast.mp4');
      const spf = await videoEngine.editVideo(spdFast, { operation: 'speed', input: v2Out, factor: 2.5 });
      assert.strictEqual(spf.ok, true, spf.error);
      assert.ok(spf.probe.durationSec < 1.8);

      const spdSlow = path.join(outDir, 'v6-speed-slow.mp4');
      const sps = await videoEngine.editVideo(spdSlow, { operation: 'speed', input: trimOut, factor: 0.4 });
      assert.strictEqual(sps.ok, true, sps.error);
      assert.ok(sps.probe.durationSec > 2.8);

      const ovOut = path.join(outDir, 'v6-overlay-noir.mp4');
      const ovR = await videoEngine.editVideo(ovOut, { operation: 'overlay', input: v4Out, imagePath: logoPath, position: 'bottom-right', scaleWidth: 140, opacity: 0.85 });
      assert.strictEqual(ovR.ok, true, ovR.error);
      const grOut = path.join(outDir, 'v6-noir.mp4');
      const grR = await videoEngine.editVideo(grOut, { operation: 'grade', input: ovOut, preset: 'noir' });
      assert.strictEqual(grR.ok, true, grR.error);

      const spaceDir = path.join(outDir, 'dir with spaces');
      fs.mkdirSync(spaceDir, { recursive: true });
      const capOut = path.join(spaceDir, 'captioned video.mp4');
      const srtOut = path.join(spaceDir, 'subtitles.srt');
      const capR = await videoEngine.editVideo(
        capOut,
        {
          operation: 'captions',
          input: v3Out,
          style: 'subtitle',
          entries: [
            { start: 0.0, end: 1.5, text: 'Paper plane soaring high!' },
            { start: 1.5, end: 3.0, text: 'Created locally in Gravity Studio.' }
          ]
        },
        { exportSrtPath: srtOut }
      );
      assert.strictEqual(capR.ok, true, capR.error);
      assert.ok(fs.existsSync(srtOut) && fs.readFileSync(srtOut, 'utf8').includes('Paper plane soaring high!'));

      const gifOut = path.join(outDir, 'v6-preview.gif');
      const gifR = await videoEngine.editVideo(gifOut, { operation: 'export-gif', input: v3Out, width: 320, fps: 10 });
      assert.strictEqual(gifR.ok, true, gifR.error);
      assert.ok(fs.statSync(gifOut).size > 5000);

      return {
        trimDur: trimR.probe.durationSec,
        concatDur: conR.probe.durationSec,
        reelDims: `${refR.probe.width}x${refR.probe.height}`,
        fastDur: spf.probe.durationSec,
        slowDur: sps.probe.durationSec,
        srtBytes: fs.statSync(srtOut).size,
        gifBytes: fs.statSync(gifOut).size
      };
    });

    // V7: Video attachment probing for vision vs text-only models
    await run('V7', 'attachmentProcessor probes video & adapts contact-sheet for vision vs text-only models', async () => {
      const staged = attachmentProcessor.stageAttachment({ path: v3Out, sessionId: 'test-v7' });
      try {
        const vis = await attachmentProcessor.prepareAttachmentsForTurn([staged], {
          modelKey: 'opencode/deepseek-v4.1-flash-free',
          userPrompt: 'Describe this video',
          sessionId: 'test-v7'
        });
        assert.strictEqual(vis.nativeFiles.length, 1, 'Vision model must receive JPEG contact sheet');
        assert.ok(vis.nativeFiles[0].uri.startsWith('data:image/jpeg;base64,'));
        assert.ok(vis.contextBlock.includes('VIDEO'));

        const txtOnly = await attachmentProcessor.prepareAttachmentsForTurn([staged], {
          modelKey: 'opencode/nemotron-3.5-lightning-free',
          userPrompt: 'Describe this video',
          sessionId: 'test-v7'
        });
        assert.strictEqual(txtOnly.nativeFiles.length, 0, 'Text-only model must NOT receive raw image/video binary');
        assert.ok(txtOnly.contextBlock.includes('Video metadata:'));
        return { visAttached: vis.nativeFiles.length, textOnlyRawBlocked: txtOnly.nativeFiles.length === 0 };
      } finally {
        try { fs.rmSync(path.dirname(staged.stagedPath), { recursive: true, force: true }); } catch {}
      }
    });

    // V8: Edge cases, security & routing
    await run('V8', 'Edge cases (missing/corrupt/bad trim), videoWorker permissions & video-director routing', async () => {
      const missing = await videoEngine.probeVideo(path.join(tmpDir, 'nope.mp4'));
      assert.strictEqual(missing.ok, false);

      const badFile = path.join(tmpDir, 'corrupt.mp4');
      fs.writeFileSync(badFile, 'not a real video');
      const corrupt = await videoEngine.probeVideo(badFile);
      assert.strictEqual(corrupt.ok, false);

      const badTrim = await videoEngine.editVideo(path.join(tmpDir, 'bad-trim.mp4'), { operation: 'trim', input: v1Out, startSec: 2.5, endSec: 1.0 });
      assert.strictEqual(badTrim.ok, false);

      const py = pp.DOC_VENV_PYTHON;
      const vw = pp.VIDEO_WORKER_SCRIPT;
      const safeOut = path.join(pp.QUICK_CHATS_OUTPUTS_DIR, 'ses-v8', 'vid.mp4');
      const safeSpec = path.join(os.tmpdir(), 'v.json');
      const safeCmd = `"${py}" "${vw}" create --spec "${safeSpec}" --output "${safeOut}"`;
      assert.strictEqual(pp.isSafeGravityVideoWorkerCommand(safeCmd, pp.QUICK_CHATS_OUTPUTS_DIR), true);
      assert.strictEqual(pp.isSafeGravityVideoWorkerCommand(safeCmd, pp.QUICK_CHATS_OUTPUTS_DIR, { readOnly: true }), false);
      assert.strictEqual(
        pp.evaluatePermission({ permission: { type: 'bash', metadata: { command: `"${py}" "${vw}" create --spec "${safeSpec}" --output "M:\\Downloads\\evil.mp4"` } }, preset: 'turbo', projectDir: pp.QUICK_CHATS_OUTPUTS_DIR }).decision,
        'deny'
      );

      const pickCreate = selectAutoAgent('Create a 30-second paper plane animation video with playful music', DEFAULT_AGENTS, { conversationKind: 'quick' });
      assert.strictEqual(pickCreate.agent.id, 'video-director', `Expected video-director, got ${pickCreate.agent.id}`);

      const pickEdit = selectAutoAgent('Trim this video to 3 seconds and reframe to 9:16 vertical reel with subtitles', DEFAULT_AGENTS, { attachedFileKinds: ['video'], conversationKind: 'quick' });
      assert.strictEqual(pickEdit.agent.id, 'video-director');

      const intentVid = classifyIntent('Create a 5 second cartoon video about teamwork');
      assert.strictEqual(intentVid.readOnly, false);

      return { edgeErrors: 'clean', security: 'denied-outside', routing: 'video-director' };
    });

    // V9: Cinematic documentary style + one-pass polish edit with NVENC/CPU & loudness metrics
    await run('V9', 'Cinematic documentary style + one-pass polish edit with loudness metrics', async () => {
      const outCin = path.join(outDir, 'v9-cinematic.mp4');
      const csCin = path.join(outDir, 'cs-v9-cinematic.jpg');
      const rCin = await videoEngine.createVideo(
        outCin,
        {
          style: 'cinematic',
          resolution: '480p',
          aspect: '16:9',
          fps: 20,
          transition: 'fade',
          music: 'cinematic',
          scenes: [
            { kicker: 'Act 1', title: 'Hook Frame', subtitle: 'High-retention editorial opening', durationSec: 2.0 },
            { kicker: 'Act 2', title: 'Real Metrics', subtitle: 'Animated KPI proof', durationSec: 2.0, metrics: [{ label: 'Skills', value: 8 }, { label: 'Assets', value: 24 }] }
          ]
        },
        { contactSheetPath: csCin }
      );
      assert.strictEqual(rCin.ok, true, rCin.error);
      assert.ok(rCin.probe?.hasAudio && !rCin.probe?.isBlankOrFrozen, `Cinematic probe bad: ${JSON.stringify(rCin.probe)}`);

      const outPol = path.join(outDir, 'v9-polished.mp4');
      const csPol = path.join(outDir, 'cs-v9-polished.jpg');
      const rPol = await videoEngine.editVideo(
        outPol,
        {
          operation: 'polish',
          input: outCin,
          startSec: 0,
          endSec: 2.5,
          preset: 'cinematic',
          denoise: true,
          sharpen: true,
          normalizeAudio: true,
          title: 'Polished Output',
          encoder: 'auto'
        },
        { contactSheetPath: csPol }
      );
      assert.strictEqual(rPol.ok, true, rPol.error);
      assert.ok(rPol.probe?.hasAudio && !rPol.probe?.isBlankOrFrozen, `Polish probe bad: ${JSON.stringify(rPol.probe)}`);
      assert.ok(rPol.probe.durationSec >= 2.0 && rPol.probe.durationSec <= 3.1, `Unexpected polish dur: ${rPol.probe.durationSec}`);
      return { cinDur: rCin.probe.durationSec, polDur: rPol.probe.durationSec, meanVolDb: rPol.probe.meanVolumeDb, motion: rPol.probe.motionDelta };
    });

    // V10: Negative permissionPolicy checks (relative tokens[1], --flag=value, out-of-workspace scripts/Blender/Manim)
    await run('V10', 'Negative & positive permissionPolicy checks (relative studio_engine.py, --flag=value, out-of-workspace reject)', async () => {
      const py = pp.DOC_VENV_PYTHON;
      const studioDir = videoEngine.resolveStudioDir();
      assert.ok(studioDir, 'Studio dir must resolve');
      const allowedOut = path.join(studioDir, 'examples', 'safe-out.mp4');
      const allowedScript = path.join(studioDir, 'resources', '3d', 'blender_product_turntable.py');
      const evilScript = 'C:\\Windows\\Temp\\evil.py';
      const evilOut = 'C:\\Windows\\Temp\\evil.mp4';

      // Relative tokens[1] resolved against studioDir / projectDir (NOT Electron CWD)
      const relValid = `"${py}" scripts/studio_engine.py polish --input="${v1Out}" --output="${allowedOut}"`;
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(relValid, studioDir, { authorizedWorkspaces: [outDir, studioDir] }),
        true,
        'Relative scripts/studio_engine.py with --flag=value inside workspace should be allowed'
      );

      // Out-of-workspace --output= with inline '=' MUST be rejected
      const badInlineOut = `"${py}" scripts/studio_engine.py polish --input="${v1Out}" --output="${evilOut}"`;
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(badInlineOut, studioDir, { authorizedWorkspaces: [outDir, studioDir] }),
        false,
        'Inline --output= outside workspace MUST be rejected'
      );

      // Out-of-workspace --script= MUST be rejected
      const badScript = `"${py}" scripts/studio_engine.py blender --script="${evilScript}" --output="${allowedOut}"`;
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(badScript, studioDir, { authorizedWorkspaces: [studioDir] }),
        false,
        'Out-of-workspace --script MUST be rejected'
      );

      // Arbitrary out-of-workspace python script as tokens[1] MUST be rejected
      const roguePy = `"${py}" "${evilScript}" --output "${allowedOut}"`;
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(roguePy, studioDir, { authorizedWorkspaces: [studioDir] }),
        false,
        'Arbitrary out-of-workspace python script MUST be rejected'
      );

      // Blender headless --python out-of-workspace MUST be rejected, in-workspace allowed
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(`blender.exe --background --python "${evilScript}" -o "${allowedOut}"`, studioDir, { authorizedWorkspaces: [studioDir] }),
        false,
        'Blender --python outside workspace MUST be rejected'
      );
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(`blender.exe --background --python="${allowedScript}" -o="${allowedOut}"`, studioDir, { authorizedWorkspaces: [studioDir] }),
        true,
        'Blender --python= and -o= inside studioDir should be allowed'
      );

      // Manim -o / --output_file outside workspace MUST be rejected
      const manimExe = path.join(videoEngine.MANIM_VENV_DIR, 'Scripts', 'manim.exe');
      assert.strictEqual(
        pp.isSafeCreativeEngineCommand(`"${manimExe}" "${evilScript}" Scene -o "${evilOut}"`, studioDir, { authorizedWorkspaces: [studioDir] }),
        false,
        'Manim out-of-workspace script/-o MUST be rejected'
      );

      return { relativeScript: 'ok', inlineFlagRejected: 'ok', blenderRejected: 'ok', manimRejected: 'ok' };
    });

    // V11: runQuickVideoOp reframe + export-gif + ops[] chaining in videoWorker.py
    await run('V11', 'runQuickVideoOp reframe & export-gif + ops[] pipeline in videoWorker.py', async () => {
      const refOut = path.join(outDir, 'v11-quick-reframe.mp4');
      const refRes = await videoEngine.runQuickVideoOp({
        op: 'reframe',
        inputPath: v1Out,
        outputPath: refOut,
        options: { aspect: '9:16', mode: 'blur-bg' },
        projectDir: outDir
      });
      assert.strictEqual(refRes.ok, true, `Quick reframe failed: ${refRes.error || JSON.stringify(refRes)}`);
      assert.ok(fs.existsSync(refOut), 'Quick reframe output missing');
      assert.ok(refRes.probe?.height > refRes.probe?.width, 'Quick reframe must be 9:16 portrait');

      const gifOut = path.join(outDir, 'v11-quick.gif');
      const gifRes = await videoEngine.runQuickVideoOp({
        op: 'gif',
        inputPath: v1Out,
        outputPath: gifOut,
        options: { fps: 10, width: 320 },
        projectDir: outDir
      });
      assert.strictEqual(gifRes.ok, true, `Quick gif failed: ${gifRes.error || JSON.stringify(gifRes)}`);
      assert.ok(fs.existsSync(gifOut) && fs.statSync(gifOut).size > 2000, 'Quick gif output invalid');

      // Also verify videoWorker.py ops[] array chaining directly
      const chainOut = path.join(outDir, 'v11-ops-chain.mp4');
      const chainRes = await videoEngine.editVideo(chainOut, {
        ops: [
          { op: 'trim', input: v1Out, startSec: 0.2, endSec: 1.8 },
          { op: 'reframe', aspect: '9:16', mode: 'crop' }
        ]
      });
      assert.strictEqual(chainRes.ok, true, `ops[] chain failed: ${chainRes.error || JSON.stringify(chainRes)}`);
      assert.ok(chainRes.probe?.height > chainRes.probe?.width, 'ops[] chain output must be portrait');

      return { quickReframe: `${refRes.probe.width}x${refRes.probe.height}`, gifBytes: fs.statSync(gifOut).size, opsChain: chainRes.operations };
    });

    // V12: Profile-aware QA, brands/presets helper, MCP 27 tools, workspace agent discovery & Revise Plan loop check
    await run('V12', 'Profile-aware QA, listBrandsAndPresets, discoverWorkspaceAgents(11 VPS agents), MCP 27 tools & Revise Plan loop', async () => {
      const qaRes = await videoEngine.runQaInspector(v1Out, { profile: 'youtube-sdr' });
      assert.strictEqual(qaRes.ok, true, `runQaInspector failed: ${qaRes.error || qaRes.stderr}`);
      assert.ok(qaRes.report && Array.isArray(qaRes.report.gates), 'QA report must contain gates[] array');
      assert.ok(qaRes.reportPath && fs.existsSync(qaRes.reportPath), 'QA reportPath must exist');
      const readBack = videoEngine.readQaReport({ inputPath: v1Out });
      assert.strictEqual(readBack.ok, true, 'readQaReport must reload sibling report');

      const presets = videoEngine.listBrandsAndPresets();
      assert.strictEqual(presets.ok, true);
      assert.ok(Array.isArray(presets.qaProfiles) && presets.qaProfiles.length >= 7, `Expected >=7 QA profiles, got ${presets.qaProfiles?.length}`);

      // Verify MCP tool count = 27 (11 doc + 16 video)
      assert.strictEqual(gravityToolsMcp.getGravityToolsMcpTools().length, 27);

      // Verify discoverWorkspaceAgents() dynamically loads VPS agents + video-director fallback
      const studioDir = videoEngine.resolveStudioDir();
      const wsAgents = contextEngine.discoverWorkspaceAgents(studioDir, { includeStudioAgents: true });
      assert.ok(Array.isArray(wsAgents) && wsAgents.length >= 1, 'discoverWorkspaceAgents must return agents');
      const agentsDir = path.join(studioDir, '.agents', 'agents');
      if (fs.existsSync(agentsDir)) {
        const mdCount = fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md')).length;
        assert.ok(wsAgents.length >= mdCount, `Expected >=${mdCount} workspace agents from VPS, got ${wsAgents.length}`);
      }
      assert.ok(wsAgents.some((a) => a.id === 'video-director' || a.id === 'creative-director'), 'Must include director agent');

      // Verify Video Plan Revise loop handles decision.action === 'revise' cleanly (not cancelling)
      const orchSrc = fs.readFileSync(path.join(appRoot, 'electron', 'orchestrator.cjs'), 'utf8');
      assert.ok(orchSrc.includes("decision?.action === 'revise'"), 'orchestrator must explicitly handle decision?.action === revise');
      assert.ok(orchSrc.includes('Revising video plan from your feedback'), 'orchestrator must re-run planner with user feedback');

      return {
        qaGates: qaRes.report.gates.length,
        qaProfiles: presets.qaProfiles.length,
        brands: presets.brands.length,
        workspaceAgents: wsAgents.length,
        mcpTools: 27,
        reviseLoop: 'verified'
      };
    });

    const passed = results.filter((r) => r.status === 'PASS').length;
    const outJson = path.join(appRoot, 'docs', 'quality', 'video-studio-suite-results.json');
    fs.mkdirSync(path.dirname(outJson), { recursive: true });
    fs.writeFileSync(outJson, JSON.stringify({ timestamp: new Date().toISOString(), summary: { total: results.length, passed, failed: results.length - passed }, results }, null, 2) + '\n', 'utf8');
    console.log(`\nVIDEO STUDIO SUITE: passed=${passed}/${results.length} saved=${outJson}`);
    if (passed < results.length) process.exitCode = 1;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
