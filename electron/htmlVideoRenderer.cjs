'use strict';

/**
 * Optional Electron offscreen HTML5 / SVG / CSS / Canvas / WebGL frame renderer.
 * Captures deterministic frames from any local HTML scene defining:
 *   window.__setVideoTime = (tSec, frameIdx, totalFrames) => { ... }
 * and encodes them to MP4 via bundled FFmpeg inside .gravity-runtime/doc-venv.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { getVenvPythonPath } = require('./videoEngine.cjs');

async function resolveBundledFfmpeg() {
  const py = getVenvPythonPath();
  if (!fs.existsSync(py)) return '';
  return new Promise((resolve) => {
    const ch = spawn(py, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], {
      windowsHide: true
    });
    let out = '';
    ch.stdout.on('data', (d) => { out += d.toString('utf8'); });
    ch.on('close', () => resolve(out.trim()));
    ch.on('error', () => resolve(''));
  });
}

async function renderHtmlSceneToMp4({
  BrowserWindow,
  htmlPath,
  outputPath,
  width = 1280,
  height = 720,
  fps = 24,
  durationSec = 4
} = {}) {
  if (!BrowserWindow) throw new Error('Electron BrowserWindow constructor is required.');
  if (!htmlPath || !fs.existsSync(htmlPath)) throw new Error(`HTML scene not found: ${htmlPath}`);
  const ffmpeg = await resolveBundledFfmpeg();
  if (!ffmpeg) throw new Error('FFmpeg binary not found in .gravity-runtime/doc-venv.');

  const totalFrames = Math.max(2, Math.round(durationSec * fps));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-html-vid-'));
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    webPreferences: { offscreen: true, contextIsolation: true }
  });
  try {
    await win.loadFile(htmlPath);
    for (let fi = 0; fi < totalFrames; fi++) {
      const tSec = fi / fps;
      await win.webContents.executeJavaScript(
        `typeof window.__setVideoTime === 'function' ? window.__setVideoTime(${tSec}, ${fi}, ${totalFrames}) : null;`
      );
      await new Promise((r) => setTimeout(r, 12));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(tmpDir, `frame_${String(fi).padStart(5, '0')}.png`), img.toPNG());
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    await new Promise((resolve, reject) => {
      const proc = spawn(ffmpeg, [
        '-y',
        '-framerate', String(fps),
        '-i', path.join(tmpDir, 'frame_%05d.png'),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-preset', 'fast',
        '-crf', '20',
        '-movflags', '+faststart',
        outputPath
      ], { windowsHide: true });
      let err = '';
      proc.stderr.on('data', (d) => { err += d.toString('utf8'); });
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-500)))));
      proc.on('error', reject);
    });
    return { ok: true, outputPath, totalFrames, fps, width, height };
  } finally {
    try { win.destroy(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

module.exports = { renderHtmlSceneToMp4, resolveBundledFfmpeg };
