'use strict';

const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..');
const RUNTIME_DIR = path.join(APP_ROOT, '.gravity-runtime');
const VENV_DIR = path.join(RUNTIME_DIR, 'doc-venv');
const MANIM_VENV_DIR = path.join(RUNTIME_DIR, 'manim-venv');
const NODE_VIDEO_STUDIO_DIR = path.join(RUNTIME_DIR, 'node-video-studio');
const MODELS_DIR = path.join(RUNTIME_DIR, 'models');
const DEFAULT_STUDIO_DIR = 'M:\\VIDEO PRODUCTION STUDIO';
const VIDEO_WORKER_SCRIPT = path.join(__dirname, 'videoWorker.py');

let _libvmafCache = { exe: '', checked: false, value: false };
function hasFfmpegLibvmaf(ffmpegExe) {
  if (!ffmpegExe) return false;
  if (_libvmafCache.checked && _libvmafCache.exe === ffmpegExe) return _libvmafCache.value;
  let found = false;
  try {
    const out = execFileSync(ffmpegExe, ['-hide_banner', '-filters'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true
    });
    found = /\blibvmaf\b/i.test(out);
  } catch {}
  _libvmafCache = { exe: ffmpegExe, checked: true, value: found };
  return found;
}

function getSitePackagesDir() {
  return process.platform === 'win32'
    ? path.join(VENV_DIR, 'Lib', 'site-packages')
    : path.join(VENV_DIR, 'lib');
}

function hasVenvPackage(pkgName) {
  try {
    const sp = getSitePackagesDir();
    if (!fs.existsSync(sp)) return false;
    if (fs.existsSync(path.join(sp, pkgName)) || fs.existsSync(path.join(sp, `${pkgName}.py`))) return true;
    const alt = pkgName.replace(/-/g, '_');
    return fs.existsSync(path.join(sp, alt)) || fs.existsSync(path.join(sp, `${alt}.py`));
  } catch {
    return false;
  }
}

function hasDepthAnythingModel(studioDir = '') {
  try {
    const candidates = [
      path.join(MODELS_DIR, 'depth'),
      path.join(MODELS_DIR, 'depth-anything-v2'),
      MODELS_DIR,
      studioDir ? path.join(studioDir, '.gravity-runtime', 'models', 'depth') : '',
      studioDir ? path.join(studioDir, '.gravity-runtime', 'models') : ''
    ].filter(Boolean);
    for (const dir of candidates) {
      if (!fs.existsSync(dir)) continue;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.isFile() && (/depth.*anything.*\.onnx$/i.test(ent.name) || /depth_anything/i.test(ent.name) || /^model_quantized\.onnx$/i.test(ent.name))) {
          return true;
        }
        if (ent.isDirectory() && ent.name.toLowerCase() === 'onnx') {
          const subDir = path.join(dir, ent.name);
          for (const subName of fs.readdirSync(subDir)) {
            if (/depth.*anything.*\.onnx$/i.test(subName) || /depth_anything/i.test(subName) || /^model_quantized\.onnx$/i.test(subName)) {
              return true;
            }
          }
        }
      }
    }
  } catch {}
  return false;
}

function isVpsDirectory(dir) {
  if (!dir) return false;
  try {
    const abs = path.resolve(String(dir));
    return (
      fs.existsSync(path.join(abs, 'studio.manifest.json')) ||
      fs.existsSync(path.join(abs, 'scripts', 'studio_engine.py'))
    );
  } catch {
    return false;
  }
}

function getSharedPackDir() {
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'));
  return path.join(base, 'GravityPacks', 'vps');
}

function resolveStudioDir(projectDir = '', registeredProjectDirs = []) {
  const candidates = [
    process.env.VPS_ROOT,
    process.env.GRAVITY_VIDEO_STUDIO_DIR,
    projectDir,
    ...(Array.isArray(registeredProjectDirs) ? registeredProjectDirs : []),
    getSharedPackDir(),
    DEFAULT_STUDIO_DIR
  ].filter(Boolean);
  for (const dir of candidates) {
    if (isVpsDirectory(dir)) {
      return path.resolve(String(dir));
    }
  }
  return '';
}

function getVoicesRoot(studioDir = '') {
  for (const envK of ['VPS_VOICES_DIR', 'GRAVITY_VOICES_ROOT']) {
    if (process.env[envK] && String(process.env[envK]).trim()) {
      return path.resolve(String(process.env[envK]).trim());
    }
  }
  const resolvedStudio = studioDir || resolveStudioDir();
  if (resolvedStudio) return path.join(resolvedStudio, 'voices');
  return path.join(APP_ROOT, 'data', 'voices');
}

function hasPersonalVoiceModel(studioDir = '') {
  const resolvedStudio = studioDir || resolveStudioDir();
  const candidates = [
    process.env.VPS_MODELS_DIR ? path.join(process.env.VPS_MODELS_DIR, 'chatterbox-turbo-onnx') : '',
    resolvedStudio ? path.join(resolvedStudio, '.gravity-runtime', 'models', 'chatterbox-turbo-onnx') : '',
    path.join(MODELS_DIR, 'chatterbox-turbo-onnx')
  ].filter(Boolean);
  for (const mdir of candidates) {
    try {
      const tok = path.join(mdir, 'tokenizer.json');
      const onnxDir = path.join(mdir, 'onnx');
      if (!fs.existsSync(tok) || !fs.existsSync(onnxDir)) continue;
      for (const dt of ['q4', 'q4f16', 'q8', 'fp16', 'fp32']) {
        const suffix = dt === 'fp32' ? '' : dt === 'q8' ? '_quantized' : `_${dt}`;
        const needed = ['speech_encoder', 'embed_tokens', 'language_model', 'conditional_decoder'];
        const ok = needed.every((n) => {
          const gp = path.join(onnxDir, `${n}${suffix}.onnx`);
          const dp = path.join(onnxDir, `${n}${suffix}.onnx_data`);
          return fs.existsSync(gp) && fs.existsSync(dp);
        });
        if (ok) return true;
      }
    } catch {}
  }
  return false;
}

function getActiveVoiceProfileSummary(studioDir = '') {
  try {
    const vroot = getVoicesRoot(studioDir);
    if (!fs.existsSync(vroot)) return null;
    let defaultId = '';
    const activePath = path.join(vroot, 'active_voice.json');
    if (fs.existsSync(activePath)) {
      try {
        const d = JSON.parse(fs.readFileSync(activePath, 'utf8'));
        defaultId = String(d?.defaultProfile || '').trim();
      } catch {}
    }
    const readProfile = (pid) => {
      if (!pid) return null;
      const pdir = path.join(vroot, pid);
      const pf = path.join(pdir, 'profile.json');
      const emb = path.join(pdir, 'speaker_profile.npz');
      if (!fs.existsSync(pf) || !fs.existsSync(emb)) return null;
      try {
        const meta = JSON.parse(fs.readFileSync(pf, 'utf8'));
        const charPath = path.join(pdir, 'character_profile.json');
        const charSheet = path.join(pdir, 'character', 'character_sheet.jpg');
        let charMeta = null;
        if (fs.existsSync(charPath)) {
          try { charMeta = JSON.parse(fs.readFileSync(charPath, 'utf8')); } catch {}
        }
        return {
          id: String(meta.id || pid),
          name: String(meta.name || pid),
          delivery: String(meta.delivery || 'cinematic-baritone'),
          dtype: String(meta.dtype || 'q4'),
          referenceDurationSec: Number(meta.referenceDurationSec || 0),
          sourceName: String(meta.sourceName || ''),
          referenceWav: fs.existsSync(path.join(pdir, 'reference.wav')) ? path.join(pdir, 'reference.wav') : '',
          embeddingReady: true,
          modelReady: hasPersonalVoiceModel(studioDir),
          characterReady: Boolean(charMeta && fs.existsSync(charSheet)),
          characterProfilePath: charMeta ? charPath : '',
          characterSheetPath: fs.existsSync(charSheet) ? charSheet : '',
          characterSummary: String(charMeta?.summary || meta.characterSummary || '')
        };
      } catch {
        return null;
      }
    };
    if (defaultId) {
      const hit = readProfile(defaultId);
      if (hit) return hit;
    }
    for (const ent of fs.readdirSync(vroot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory()) continue;
      const hit = readProfile(ent.name);
      if (hit) return hit;
    }
  } catch {}
  return null;
}

function buildVpsChildEnv(studioDir = '', extraEnv = {}) {
  const resolvedStudio = studioDir || resolveStudioDir();
  const manimBin = process.platform === 'win32' ? 'Scripts' : 'bin';
  const manimPy = path.join(MANIM_VENV_DIR, manimBin, process.platform === 'win32' ? 'python.exe' : 'python');
  const vpsLocalModels = resolvedStudio ? path.join(resolvedStudio, '.gravity-runtime', 'models') : '';
  const modelsDir =
    process.env.VPS_MODELS_DIR ||
    (vpsLocalModels && fs.existsSync(vpsLocalModels) ? vpsLocalModels : MODELS_DIR);
  const voicesDir = getVoicesRoot(resolvedStudio);
  const vpsWorker = resolvedStudio ? path.join(resolvedStudio, 'scripts', 'video_worker.py') : '';
  return {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    ...(resolvedStudio ? { VPS_ROOT: resolvedStudio } : {}),
    VPS_PYTHON: getVenvPythonPath(),
    ...(fs.existsSync(manimPy) ? { VPS_MANIM_PYTHON: manimPy } : {}),
    ...(modelsDir ? { VPS_MODELS_DIR: modelsDir } : {}),
    ...(voicesDir ? { VPS_VOICES_DIR: voicesDir } : {}),
    ...(vpsWorker && fs.existsSync(vpsWorker) ? { VPS_VIDEO_WORKER: vpsWorker } : {}),
    GRAVITY_STUDIO_ROOT: APP_ROOT,
    ...extraEnv
  };
}

function resolveSystemFfmpeg() {
  const explicit = [
    process.env.FFMPEG_BIN,
    'M:\\Tools\\ffmpeg\\bin\\ffmpeg.exe'
  ].filter(Boolean);
  for (const p of explicit) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  const pathEnv = (process.env.PATH || '').split(path.delimiter);
  const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  for (const dir of pathEnv) {
    if (!dir) continue;
    const p = path.join(dir, exeName);
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return '';
}

function findInstalledBlender() {
  const candidates = [];
  if (process.platform === 'win32') {
    const pfDirs = [
      process.env.ProgramFiles || 'C:\\Program Files',
      path.join(process.env.LOCALAPPDATA || '', 'Programs'),
      'M:\\Tools'
    ].filter(Boolean);
    for (const base of pfDirs) {
      try {
        const bf = path.join(base, 'Blender Foundation');
        if (fs.existsSync(bf)) {
          for (const d of fs.readdirSync(bf).sort().reverse()) {
            const exe = path.join(bf, d, 'blender.exe');
            if (fs.existsSync(exe)) candidates.push(exe);
          }
        }
        const direct = path.join(base, 'Blender', 'blender.exe');
        if (fs.existsSync(direct)) candidates.push(direct);
      } catch {}
    }
  }
  const pathEnv = (process.env.PATH || '').split(path.delimiter);
  for (const dir of pathEnv) {
    const exe = path.join(dir, process.platform === 'win32' ? 'blender.exe' : 'blender');
    if (dir && fs.existsSync(exe)) candidates.push(exe);
  }
  return candidates[0] || '';
}

function discoverRemotionCompositions(remotionDir) {
  if (!remotionDir) return [];
  const rootCandidates = [
    path.join(remotionDir, 'src', 'Root.tsx'),
    path.join(remotionDir, 'src', 'Root.jsx')
  ];
  for (const rc of rootCandidates) {
    try {
      if (!fs.existsSync(rc)) continue;
      const src = fs.readFileSync(rc, 'utf8');
      const ids = Array.from(src.matchAll(/<Composition[\s\S]*?id\s*=\s*["']([^"']+)["']/g)).map((m) => m[1]);
      if (ids.length > 0) return Array.from(new Set(ids));
    } catch {}
  }
  return ['BenchmarkDocumentary', 'VerticalReelKinetic', 'ThreeProductShowcase'];
}

function getInstalledCreativeEngines(projectDir = '', registeredProjectDirs = []) {
  const docPy = getVenvPythonPath();
  const manimExe = path.join(MANIM_VENV_DIR, process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'manim.exe' : 'manim');
  const manimPy = path.join(MANIM_VENV_DIR, process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
  const blenderExe = findInstalledBlender();
  const sysFfmpeg = resolveSystemFfmpeg();
  const studioDir = resolveStudioDir(projectDir, registeredProjectDirs);
  const projectRemotion = projectDir ? path.join(projectDir, 'engines', 'remotion-studio') : '';
  const studioRemotion = studioDir ? path.join(studioDir, 'engines', 'remotion-studio') : '';
  const remotionDir =
    projectRemotion && fs.existsSync(path.join(projectRemotion, 'node_modules', '.bin'))
      ? projectRemotion
      : studioRemotion && fs.existsSync(path.join(studioRemotion, 'node_modules', '.bin'))
        ? studioRemotion
        : fs.existsSync(path.join(NODE_VIDEO_STUDIO_DIR, 'node_modules', '.bin'))
          ? NODE_VIDEO_STUDIO_DIR
          : '';
  const remotionBin = remotionDir
    ? path.join(remotionDir, 'node_modules', '.bin', process.platform === 'win32' ? 'remotion.cmd' : 'remotion')
    : '';
  const skillsDir = studioDir ? path.join(studioDir, '.agents', 'skills') : '';
  let videoSkillsCount = 0;
  try {
    if (skillsDir && fs.existsSync(skillsDir)) {
      videoSkillsCount = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
    }
  } catch {}
  const agentsDir = studioDir ? path.join(studioDir, '.agents', 'agents') : '';
  let workspaceAgentsCount = 0;
  try {
    if (agentsDir && fs.existsSync(agentsDir)) {
      workspaceAgentsCount = fs.readdirSync(agentsDir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.md')).length;
    }
  } catch {}
  const hyperframesCandidates = [
    projectDir ? path.join(projectDir, 'engines', 'hyperframes-studio') : '',
    studioDir ? path.join(studioDir, 'engines', 'hyperframes-studio') : ''
  ].filter(Boolean);
  const hyperframesDir = hyperframesCandidates.find((d) => fs.existsSync(path.join(d, 'package.json')) || fs.existsSync(path.join(d, 'node_modules', 'hyperframes'))) || '';
  const brandsDir = studioDir && fs.existsSync(path.join(studioDir, 'brands')) ? path.join(studioDir, 'brands') : '';
  const qaProfilesPath = studioDir && fs.existsSync(path.join(studioDir, 'resources', 'presets', 'qa-profiles.json'))
    ? path.join(studioDir, 'resources', 'presets', 'qa-profiles.json')
    : '';
  const hasKokoro = hasVenvPackage('kokoro_onnx');
  const hasFasterWhisper = hasVenvPackage('faster_whisper');
  const hasRembg = hasVenvPackage('rembg');
  const hasDepthAnything = hasDepthAnythingModel(studioDir) || hasVenvPackage('onnxruntime');
  const hasLibvmaf = hasFfmpegLibvmaf(sysFfmpeg);
  const personalVoiceModelReady = hasPersonalVoiceModel(studioDir);
  const activeVoiceProfile = getActiveVoiceProfileSummary(studioDir);

  return {
    ffmpeg: sysFfmpeg || 'bundled-imageio-ffmpeg',
    ffmpegPath: sysFfmpeg,
    videoWorkerPython: fs.existsSync(docPy) ? docPy : '',
    videoWorkerScript: fs.existsSync(VIDEO_WORKER_SCRIPT) ? VIDEO_WORKER_SCRIPT : '',
    blender: blenderExe,
    manim: fs.existsSync(manimExe) ? manimExe : '',
    manimPython: fs.existsSync(manimPy) ? manimPy : '',
    opentimelineio: fs.existsSync(manimPy),
    remotionDir,
    remotionBin: remotionBin && fs.existsSync(remotionBin) ? remotionBin : '',
    remotionCompositions: discoverRemotionCompositions(remotionDir),
    hasSharedRemotion: fs.existsSync(path.join(NODE_VIDEO_STUDIO_DIR, 'node_modules', 'remotion')),
    hasThreeJs: Boolean(remotionDir && fs.existsSync(path.join(remotionDir, 'node_modules', 'three'))),
    hasGsap: Boolean(remotionDir && fs.existsSync(path.join(remotionDir, 'node_modules', 'gsap'))),
    hasHyperFrames: Boolean(hyperframesDir) || fs.existsSync(path.join(__dirname, 'htmlVideoRenderer.cjs')),
    hasHyperFramesStudio: Boolean(hyperframesDir),
    hyperframesDir,
    hasKokoro,
    hasFasterWhisper,
    hasPersonalVoiceModel: personalVoiceModelReady,
    activeVoiceProfile,
    hasLibvmaf,
    hasRembg,
    hasDepthAnything,
    hasDepthAnythingModel: hasDepthAnythingModel(studioDir),
    hasBrands: Boolean(brandsDir),
    brandsDir,
    hasQaProfiles: Boolean(qaProfilesPath),
    qaProfilesPath,
    videoSkillsCount,
    workspaceAgentsCount,
    studioDir,
    studioEngineScript: studioDir && fs.existsSync(path.join(studioDir, 'scripts', 'studio_engine.py'))
      ? path.join(studioDir, 'scripts', 'studio_engine.py')
      : ''
  };
}

const activeVideoJobs = new Map();

function getVenvPythonPath() {
  if (process.platform === 'win32') {
    return path.join(VENV_DIR, 'Scripts', 'python.exe');
  }
  return path.join(VENV_DIR, 'bin', 'python');
}

function killChildTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      return;
    } catch {}
  }
  try {
    child.kill('SIGTERM');
  } catch {}
}

function runVideoWorker(args, { jobId = null, onProgress = null, timeoutMs = 300000 } = {}) {
  const pythonPath = getVenvPythonPath();
  if (!fs.existsSync(pythonPath)) {
    return Promise.resolve({
      ok: false,
      runtimeMissing: true,
      error: 'Local video/document runtime is not installed inside .gravity-runtime/doc-venv.'
    });
  }
  return new Promise((resolve) => {
    const child = spawn(pythonPath, [VIDEO_WORKER_SCRIPT, ...args], {
      cwd: APP_ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    });
    const state = { child, cancelled: false };
    if (jobId) activeVideoJobs.set(jobId, state);

    let buffer = '';
    let stderr = '';
    let finalResult = null;
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (jobId) activeVideoJobs.delete(jobId);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      killChildTree(child);
      finish({ ok: false, error: `Video worker timed out after ${Math.round(timeoutMs / 1000)}s.` });
    }, timeoutMs);

    const handleLine = (line) => {
      const trimmed = String(line || '').trim();
      if (!trimmed) return;
      try {
        const evt = JSON.parse(trimmed);
        if (evt.type === 'progress' && typeof onProgress === 'function') {
          onProgress({ jobId, ...evt });
        } else if (evt.type === 'result') {
          finalResult = evt;
        }
      } catch {}
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (err) => finish({ ok: false, error: err?.message || 'Failed to launch video worker.' }));
    child.on('close', (code) => {
      if (buffer) handleLine(buffer);
      if (state.cancelled) {
        finish({ ok: false, cancelled: true, error: 'Cancelled by user.' });
        return;
      }
      if (finalResult) {
        finish(finalResult);
        return;
      }
      finish({ ok: false, error: stderr.trim() || `Video worker exited with code ${code}.` });
    });
  });
}

function withTempSpec(specObj, fn) {
  const specPath = path.join(os.tmpdir(), `gravity-video-spec-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
  fs.writeFileSync(specPath, JSON.stringify(specObj, null, 2), 'utf8');
  return Promise.resolve()
    .then(() => fn(specPath))
    .finally(() => {
      try { fs.unlinkSync(specPath); } catch {}
    });
}

function cancelVideoJob(jobId) {
  const id = String(jobId || '').trim();
  const entry = activeVideoJobs.get(id);
  if (!entry) return { ok: false, cancelled: false };
  entry.cancelled = true;
  killChildTree(entry.child);
  activeVideoJobs.delete(id);
  return { ok: true, cancelled: true, jobId: id };
}

function getVideoRuntimeStatus() {
  return runVideoWorker(['health'], { timeoutMs: 25000 });
}

function probeVideo(inputPath, { contactSheetPath = '', frames = 6, inlineContactSheet = false } = {}) {
  const args = ['probe', '--input', String(inputPath), '--frames', String(frames)];
  if (contactSheetPath) args.push('--contact-sheet', String(contactSheetPath));
  if (inlineContactSheet) args.push('--inline-contact-sheet');
  return runVideoWorker(args, { timeoutMs: 60000 });
}

function createVideo(outputPath, specObj, { contactSheetPath = '', exportGifPath = '', jobId = null, onProgress = null } = {}) {
  return withTempSpec(specObj, (specPath) => {
    const args = ['create', '--spec', specPath, '--output', String(outputPath)];
    if (contactSheetPath) args.push('--contact-sheet', String(contactSheetPath));
    if (exportGifPath) args.push('--export-gif', String(exportGifPath));
    return runVideoWorker(args, { jobId, onProgress, timeoutMs: 360000 });
  });
}

function editVideo(outputPath, specObj, { contactSheetPath = '', exportSrtPath = '', jobId = null, onProgress = null } = {}) {
  return withTempSpec(specObj, (specPath) => {
    const args = ['edit', '--spec', specPath, '--output', String(outputPath)];
    if (contactSheetPath) args.push('--contact-sheet', String(contactSheetPath));
    if (exportSrtPath) args.push('--export-srt', String(exportSrtPath));
    return runVideoWorker(args, { jobId, onProgress, timeoutMs: 360000 });
  });
}

async function getVideoStudioStatus(projectDir = '', registeredProjectDirs = []) {
  const engines = getInstalledCreativeEngines(projectDir, registeredProjectDirs);
  const workerHealth = await getVideoRuntimeStatus().catch((err) => ({ ok: false, error: err?.message || String(err) }));
  return {
    ok: Boolean(engines.videoWorkerPython || engines.studioEngineScript),
    engines,
    workerHealth,
    nvencAvailable: Boolean(workerHealth?.nvencAvailable || workerHealth?.nvenc || workerHealth?.encoders?.h264_nvenc)
  };
}

function listStudioAssets(projectDir = '', registeredProjectDirs = []) {
  const studioDir = resolveStudioDir(projectDir, registeredProjectDirs);
  if (!studioDir) return { ok: false, studioDir: '', assets: [], templates: [], skills: [], githubRepos: [] };
  let assets = [];
  try {
    const catalogPath = path.join(studioDir, 'resources', 'catalog.json');
    if (fs.existsSync(catalogPath)) {
      const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
      const rawAssets = Array.isArray(parsed?.assets) ? parsed.assets : Array.isArray(parsed) ? parsed : [];
      assets = rawAssets.map((a) => ({
        ...a,
        absolutePath: a.path ? path.resolve(studioDir, a.path) : a.file ? path.resolve(studioDir, a.file) : ''
      }));
    }
  } catch {}
  let templates = [];
  try {
    const tDir = path.join(studioDir, 'templates');
    if (fs.existsSync(tDir)) {
      templates = fs.readdirSync(tDir, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => ({ name: e.name, path: path.join(tDir, e.name), ext: path.extname(e.name).toLowerCase() }));
    }
  } catch {}
  let skills = [];
  try {
    const sDir = path.join(studioDir, '.agents', 'skills');
    if (fs.existsSync(sDir)) {
      skills = fs.readdirSync(sDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && fs.existsSync(path.join(sDir, e.name, 'SKILL.md')))
        .map((e) => ({ slug: e.name, path: path.join(sDir, e.name, 'SKILL.md') }));
    }
  } catch {}
  let githubRepos = [];
  try {
    const regPath = path.join(studioDir, 'integrations', 'github-integration-registry.md');
    if (fs.existsSync(regPath)) {
      const text = fs.readFileSync(regPath, 'utf8');
      const seen = new Set();
      for (const m of text.matchAll(/https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/g)) {
        const slug = m[1].replace(/[),.]+$/, '');
        if (!seen.has(slug) && githubRepos.length < 25) {
          seen.add(slug);
          githubRepos.push({ name: slug, url: `https://github.com/${slug}` });
        }
      }
    }
  } catch {}
  return { ok: true, studioDir, assets, templates, skills, githubRepos };
}

function listRecentVideoOutputs(projectDirs = [], limit = 24) {
  const results = [];
  const seen = new Set();
  const walk = (dir, depth = 0) => {
    if (!dir || depth > 3 || !fs.existsSync(dir)) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (['node_modules', '.git', '.gravity-runtime', 'dist', 'build', 'partial_movie_files'].includes(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth === 0 && !/^(examples|outputs|renders|videos|media)$/i.test(ent.name)) continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && /\.(mp4|webm|mov|gif)$/i.test(ent.name) && !/^tmp-/i.test(ent.name)) {
        const key = full.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          const st = fs.statSync(full);
          const baseNoExt = full.replace(/\.[^.]+$/, '');
          const csCandidate = [`${baseNoExt}-cs.jpg`, `${baseNoExt}-contact-sheet.jpg`, `${baseNoExt}_sheet.jpg`].find((c) => fs.existsSync(c)) || '';
          const qaCandidate = [`${baseNoExt}-qa.json`, `${baseNoExt}_qa.json`].find((c) => fs.existsSync(c)) || '';
          results.push({
            name: ent.name,
            path: full,
            dir,
            ext: path.extname(ent.name).toLowerCase(),
            sizeBytes: st.size,
            mtimeMs: st.mtimeMs,
            contactSheetPath: csCandidate,
            qaReportPath: qaCandidate
          });
        } catch {}
      }
    }
  };
  for (const d of projectDirs) walk(d, 0);
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

function runStudioEngineCli(args, { jobId = null, onProgress = null, timeoutMs = 420000, studioDir = '' } = {}) {
  const py = getVenvPythonPath();
  const resolvedStudio = studioDir || resolveStudioDir();
  const script = resolvedStudio ? path.join(resolvedStudio, 'scripts', 'studio_engine.py') : '';
  if (!fs.existsSync(py) || !script || !fs.existsSync(script)) {
    return Promise.resolve({ ok: false, error: 'studio_engine.py or doc-venv Python runtime not found.' });
  }
  return new Promise((resolve) => {
    const child = spawn(py, [script, ...args], {
      cwd: resolvedStudio,
      windowsHide: true,
      env: buildVpsChildEnv(resolvedStudio)
    });
    const state = { child, cancelled: false };
    if (jobId) activeVideoJobs.set(jobId, state);
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (jobId) activeVideoJobs.delete(jobId);
      resolve(res);
    };
    const timer = setTimeout(() => {
      killChildTree(child);
      finish({ ok: false, error: `Studio engine timed out after ${Math.round(timeoutMs / 1000)}s.` });
    }, timeoutMs);
    const forward = (chunk) => {
      const text = chunk.toString('utf8');
      if (typeof onProgress === 'function') {
        const line = text.trim().split(/\r?\n/).pop();
        if (line) onProgress({ jobId, message: line.slice(0, 180) });
      }
      return text;
    };
    child.stdout.on('data', (d) => { stdout += forward(d); if (stdout.length > 24000) stdout = stdout.slice(-24000); });
    child.stderr.on('data', (d) => { stderr += forward(d); if (stderr.length > 8000) stderr = stderr.slice(-8000); });
    child.on('error', (err) => finish({ ok: false, error: err?.message || String(err) }));
    child.on('close', (code) => {
      if (state.cancelled) return finish({ ok: false, cancelled: true, error: 'Cancelled by user.' });
      let parsed = null;
      const trimmed = stdout.trim();
      try { parsed = JSON.parse(trimmed); } catch {
        const m = trimmed.match(/\{[\s\S]*\}\s*$/);
        if (m) try { parsed = JSON.parse(m[0]); } catch {}
      }
      finish({
        ok: code === 0 && (parsed ? parsed.ok !== false : true),
        exitCode: code,
        result: parsed,
        stdout: trimmed.slice(-3000),
        stderr: stderr.trim().slice(-2000)
      });
    });
  });
}

async function runQaInspector(inputPath, { reportPath = '', contactSheetPath = '', allowSilent = false, profile = '', referencePath = '', subtitlesPath = '', studioDir = '' } = {}) {
  const py = getVenvPythonPath();
  const resolvedStudio = studioDir || resolveStudioDir();
  const script = resolvedStudio ? path.join(resolvedStudio, 'scripts', 'qa_inspector.py') : '';
  if (!fs.existsSync(py) || !script || !fs.existsSync(script)) {
    return probeVideo(inputPath, { contactSheetPath, inlineContactSheet: !contactSheetPath });
  }
  const baseNoExt = String(inputPath).replace(/\.[^.]+$/, '');
  const finalReport = reportPath || `${baseNoExt}-qa.json`;
  const finalCs = contactSheetPath || `${baseNoExt}-cs.jpg`;
  const args = ['--input', String(inputPath), '--report', finalReport, '--contact-sheet', finalCs];
  if (allowSilent) args.push('--allow-silent');
  if (profile) args.push('--profile', String(profile));
  if (referencePath) args.push('--reference', String(referencePath));
  if (subtitlesPath) args.push('--subtitles', String(subtitlesPath));
  return new Promise((resolve) => {
    const child = spawn(py, [script, ...args], {
      cwd: resolvedStudio,
      windowsHide: true,
      env: buildVpsChildEnv(resolvedStudio)
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('close', (code) => {
      let report = null;
      try {
        if (fs.existsSync(finalReport)) report = JSON.parse(fs.readFileSync(finalReport, 'utf8'));
      } catch {}
      resolve({
        ok: code === 0 || Boolean(report),
        passed: report ? (report.passed !== undefined ? Boolean(report.passed) : report.ok !== false && code === 0) : code === 0,
        exitCode: code,
        report,
        reportPath: fs.existsSync(finalReport) ? finalReport : '',
        contactSheetPath: fs.existsSync(finalCs) ? finalCs : '',
        stdout: stdout.trim().slice(-1500),
        stderr: stderr.trim().slice(-1000)
      });
    });
    child.on('error', (err) => resolve({ ok: false, error: err?.message || String(err) }));
  });
}

function readQaReport({ reportPath = '', inputPath = '' } = {}) {
  let target = String(reportPath || '').trim();
  let csPath = '';
  if (!target && inputPath) {
    const baseNoExt = String(inputPath).replace(/\.[^.]+$/, '');
    target = [`${baseNoExt}-qa.json`, `${baseNoExt}_qa.json`].find((p) => fs.existsSync(p)) || '';
    csPath = [`${baseNoExt}-cs.jpg`, `${baseNoExt}-contact-sheet.jpg`, `${baseNoExt}_sheet.jpg`].find((p) => fs.existsSync(p)) || '';
  } else if (target) {
    const base = target.replace(/(?:-qa|_qa)\.json$/i, '');
    csPath = [`${base}-cs.jpg`, `${base}-contact-sheet.jpg`, `${base}_sheet.jpg`].find((p) => fs.existsSync(p)) || '';
  }
  if (!target || !fs.existsSync(target)) {
    return { ok: false, report: null, reportPath: '', contactSheetPath: csPath };
  }
  try {
    const report = JSON.parse(fs.readFileSync(target, 'utf8'));
    const reportCs = report?.contactSheetPath || report?.contact_sheet || csPath;
    return {
      ok: true,
      report,
      reportPath: target,
      contactSheetPath: reportCs && fs.existsSync(reportCs) ? reportCs : csPath
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), report: null, reportPath: target, contactSheetPath: csPath };
  }
}

function listBrandsAndPresets(projectDir = '', registeredProjectDirs = []) {
  const studioDir = resolveStudioDir(projectDir, registeredProjectDirs);
  const engines = getInstalledCreativeEngines(projectDir, registeredProjectDirs);
  const brands = [];
  if (studioDir) {
    const bDir = path.join(studioDir, 'brands');
    try {
      if (fs.existsSync(bDir)) {
        for (const ent of fs.readdirSync(bDir, { withFileTypes: true })) {
          if (!ent.isDirectory() || ent.name.startsWith('_')) continue;
          const bj = path.join(bDir, ent.name, 'brand.json');
          let meta = {};
          try { if (fs.existsSync(bj)) meta = JSON.parse(fs.readFileSync(bj, 'utf8')); } catch {}
          brands.push({
            slug: ent.name,
            name: meta.name || meta.displayName || ent.name,
            path: fs.existsSync(bj) ? bj : path.join(bDir, ent.name),
            lut: meta.lut || meta.color?.lut || '',
            profile: meta.defaultProfile || meta.qaProfile || ''
          });
        }
      }
    } catch {}
  }

  let qaProfiles = [];
  let defaultProfile = 'youtube-sdr';
  if (studioDir) {
    const qp = path.join(studioDir, 'resources', 'presets', 'qa-profiles.json');
    try {
      if (fs.existsSync(qp)) {
        const parsed = JSON.parse(fs.readFileSync(qp, 'utf8'));
        defaultProfile = parsed.default_profile || parsed.defaultProfile || defaultProfile;
        const profMap = parsed.profiles || parsed;
        if (profMap && typeof profMap === 'object') {
          for (const [k, v] of Object.entries(profMap)) {
            if (k === 'default_profile' || k === 'defaultProfile' || !v || typeof v !== 'object') continue;
            qaProfiles.push({
              name: k,
              description: v.description || `${v.width || ''}x${v.height || ''} ${v.lufs_target !== undefined ? `${v.lufs_target} LUFS` : ''}`.trim()
            });
          }
        }
      }
    } catch {}
  }
  if (qaProfiles.length === 0) {
    qaProfiles = [
      { name: 'youtube-sdr', description: '16:9 Rec.709, -14 LUFS' },
      { name: 'social-9x16', description: '9:16 vertical, -14 LUFS' },
      { name: 'broadcast-sdr', description: 'EBU R128, -23 LUFS' },
      { name: 'mezzanine-prores', description: 'ProRes 10-bit 4:2:2' },
      { name: 'alpha-overlay', description: 'Alpha-channel plate' },
      { name: 'hdr10-pq', description: 'BT.2020 PQ 10-bit' },
      { name: 'silent-plate', description: 'Silent 3D/motion plate' }
    ];
  }

  const luts = [];
  if (studioDir) {
    const colorDir = path.join(studioDir, 'resources', 'color');
    try {
      if (fs.existsSync(colorDir)) {
        for (const ent of fs.readdirSync(colorDir, { withFileTypes: true })) {
          if (ent.isFile() && /\.cube$/i.test(ent.name)) {
            luts.push({ name: ent.name.replace(/\.cube$/i, ''), path: path.join(colorDir, ent.name) });
          }
        }
      }
    } catch {}
  }

  return {
    ok: true,
    studioDir,
    brands,
    defaultProfile,
    qaProfiles,
    presets: ['cinematic', 'clean-editorial', 'warm', 'vivid', 'noir'],
    luts,
    remotionCompositions: engines.remotionCompositions || []
  };
}

async function exportOtio({ inputPath = '', specPath = '', outputPath = '', projectDir = '', jobId = null, onProgress = null } = {}) {
  const studioDir = resolveStudioDir(projectDir);
  const outRoot = projectDir || studioDir || path.join(APP_ROOT, 'data', 'quick-chats', 'outputs');
  const examplesDir = path.join(outRoot, 'examples');
  fs.mkdirSync(examplesDir, { recursive: true });
  const baseName = inputPath ? path.basename(inputPath, path.extname(inputPath)) : `timeline-${Date.now()}`;
  const finalOut = outputPath || path.join(examplesDir, `${baseName}.otio`);

  let tmpSpec = '';
  let resolvedSpec = specPath;
  if (!resolvedSpec && inputPath) {
    const pr = await probeVideo(inputPath, { frames: 2 }).catch(() => null);
    const dur = Number(pr?.durationSec || pr?.duration || 5.0);
    const specObj = {
      title: baseName,
      fps: Number(pr?.fps || 24),
      scenes: [{ title: baseName, clip: inputPath, input: inputPath, durationSec: dur }]
    };
    tmpSpec = path.join(os.tmpdir(), `gravity-otio-spec-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`);
    fs.writeFileSync(tmpSpec, JSON.stringify(specObj, null, 2), 'utf8');
    resolvedSpec = tmpSpec;
  }
  if (!resolvedSpec) {
    return { ok: false, error: 'Either inputPath or specPath is required for OTIO export.' };
  }
  try {
    const res = await runStudioEngineCli(['otio-export', '--spec', resolvedSpec, '--output', finalOut], { jobId, onProgress, studioDir });
    return { ...res, outputPath: fs.existsSync(finalOut) ? finalOut : finalOut };
  } finally {
    if (tmpSpec) try { fs.unlinkSync(tmpSpec); } catch {}
  }
}

async function runQuickVideoOp({ op, inputPath = '', outputPath = '', options = {}, projectDir = '', jobId = null, onProgress = null } = {}) {
  const studioDir = resolveStudioDir(projectDir);
  const outRoot = projectDir || studioDir || path.join(APP_ROOT, 'data', 'quick-chats', 'outputs');
  const examplesDir = path.join(outRoot, 'examples');
  fs.mkdirSync(examplesDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = op === 'gif' ? 'gif' : op === 'otio-export' ? 'otio' : 'mp4';
  const finalOut = outputPath || path.join(examplesDir, `${op}-${stamp}.${ext}`);
  const csOut = finalOut.replace(/\.[^.]+$/, '-cs.jpg');
  const qaProfile = options.profile || '';
  const forceCpu = Boolean(options.cpu || options.forceCpu);

  if (op === 'qa') {
    return runQaInspector(inputPath, { studioDir, profile: qaProfile, allowSilent: Boolean(options.allowSilent) });
  }
  if (op === 'probe') return probeVideo(inputPath, { contactSheetPath: csOut });
  if (op === 'otio-export') {
    return exportOtio({ inputPath, specPath: options.specPath || '', outputPath: finalOut, projectDir, jobId, onProgress });
  }
  if (op === 'auto-cut') {
    const args = ['auto-cut', '--input', inputPath, '--output', finalOut, '--polish'];
    if (options.preset) args.push('--preset', String(options.preset));
    if (options.lutPath) args.push('--lut', options.lutPath);
    const res = await runStudioEngineCli(args, { jobId, onProgress, studioDir });
    const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, profile: qaProfile, studioDir }) : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  if (op === 'polish') {
    const args = ['polish', '--input', inputPath, '--output', finalOut, '--preset', options.preset || 'cinematic'];
    if (options.lutPath) args.push('--lut', options.lutPath);
    if (options.musicPath) args.push('--music', options.musicPath);
    if (forceCpu) args.push('--encoder', 'cpu');
    const res = await runStudioEngineCli(args, { jobId, onProgress, studioDir });
    const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, profile: qaProfile, studioDir }) : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  if (op === 'reframe') {
    const spec = {
      operation: 'reframe',
      input: inputPath,
      aspect: options.aspect || '9:16',
      mode: options.mode || 'blur-bg',
      ...(forceCpu ? { cpu: true } : {})
    };
    const res = await editVideo(finalOut, spec, { jobId, onProgress });
    const qa = res.ok && fs.existsSync(finalOut)
      ? await runQaInspector(finalOut, { contactSheetPath: csOut, profile: qaProfile || (spec.aspect === '9:16' ? 'social-9x16' : ''), studioDir })
      : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  if (op === 'gif') {
    const spec = {
      operation: 'export-gif',
      input: inputPath,
      output: finalOut,
      fps: options.fps || 12,
      width: options.width || 540
    };
    return { ...(await editVideo(finalOut, spec, { jobId, onProgress })), outputPath: finalOut };
  }
  if (op === 'audio') {
    const spec = {
      operation: 'audio',
      input: inputPath,
      musicPath: options.musicPath || '',
      music: options.music || (options.musicPath ? '' : 'ambient'),
      musicVolume: options.musicVolume ?? 0.22,
      voiceoverPath: options.voiceoverPath || '',
      voiceoverText: options.voiceoverText || ''
    };
    const res = await editVideo(finalOut, spec, { jobId, onProgress });
    const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, profile: qaProfile, studioDir }) : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  if (op === 'captions') {
    const spec = {
      operation: 'captions',
      input: inputPath,
      entries: Array.isArray(options.entries) ? options.entries : [],
      style: options.style || 'subtitle'
    };
    const res = await editVideo(finalOut, spec, { exportSrtPath: options.exportSrtPath || '', jobId, onProgress });
    const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, profile: qaProfile, studioDir }) : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  if (op === 'remotion-render') {
    const comp = String(options.composition || '').trim();
    const entry = String(options.entry || '').trim();
    if (!comp) {
      return {
        ok: false,
        error: 'Missing Remotion composition id (never auto-defaulting to VerticalReelKinetic). Pass options.composition (and optional options.entry for custom TSX).'
      };
    }
    const args = ['remotion', '--composition', comp, '--output', finalOut];
    if (entry) args.push('--entry', entry);
    if (options.music || options.musicPath) args.push('--music', options.music || options.musicPath);
    if (comp === 'ThreeProductShowcase') args.push('--gl', 'angle');
    let tmpProps = '';
    if (options.propsPath) {
      args.push('--props', options.propsPath);
    } else if (options.props && typeof options.props === 'object') {
      tmpProps = path.join(os.tmpdir(), `gravity-remotion-props-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`);
      const mergedProps = { ...options.props };
      if (options.durationSec && !mergedProps.durationSec) mergedProps.durationSec = Number(options.durationSec);
      if (options.brand && !mergedProps.brand) mergedProps.brand = options.brand;
      fs.writeFileSync(tmpProps, JSON.stringify(mergedProps, null, 2), 'utf8');
      args.push('--props', tmpProps);
    }
    try {
      const res = await runStudioEngineCli(args, { jobId, onProgress, studioDir });
      const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, profile: qaProfile, studioDir }) : null;
      return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
    } finally {
      if (tmpProps) try { fs.unlinkSync(tmpProps); } catch {}
    }
  }
  if (op === 'blender-turntable') {
    const script = path.join(studioDir, 'resources', '3d', 'blender_product_turntable.py');
    const args = ['blender', '--script', script, '--hero-hex', options.heroHex || '#1257E0', '--accent-hex', options.accentHex || '#F5A623', '--output', finalOut];
    if (options.frames) args.push('--frames', String(options.frames));
    const res = await runStudioEngineCli(args, { jobId, onProgress, studioDir, timeoutMs: 600000 });
    const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, allowSilent: true, profile: qaProfile || 'silent-plate', studioDir }) : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  if (op === 'manim-scene') {
    const script = path.join(studioDir, 'templates', 'manim_motion_demo.py');
    const args = ['manim', '--script', script, '--scene', options.scene || 'BenchmarkManimScene', '--quality', options.quality || 'm', '--output', finalOut];
    const res = await runStudioEngineCli(args, { jobId, onProgress, studioDir });
    const qa = res.ok && fs.existsSync(finalOut) ? await runQaInspector(finalOut, { contactSheetPath: csOut, allowSilent: true, profile: qaProfile || 'silent-plate', studioDir }) : null;
    return { ...res, outputPath: finalOut, contactSheetPath: fs.existsSync(csOut) ? csOut : '', qa };
  }
  return { ok: false, error: `Unknown video quick op: ${op}` };
}

async function runVoiceProfileCli(args, { studioDir = '', jobId = null, onProgress = null, timeoutMs = 420000 } = {}) {
  const py = getVenvPythonPath();
  const resolvedStudio = studioDir || resolveStudioDir();
  const script = resolvedStudio ? path.join(resolvedStudio, 'scripts', 'voice_profile.py') : '';
  if (!fs.existsSync(py) || !script || !fs.existsSync(script)) {
    return { ok: false, error: 'voice_profile.py or doc-venv Python runtime not found.' };
  }
  return new Promise((resolve) => {
    const child = spawn(py, [script, ...args], {
      cwd: resolvedStudio,
      windowsHide: true,
      env: buildVpsChildEnv(resolvedStudio)
    });
    const state = { child, cancelled: false };
    if (jobId) activeVideoJobs.set(jobId, state);
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (jobId) activeVideoJobs.delete(jobId);
      resolve(res);
    };
    const timer = setTimeout(() => {
      killChildTree(child);
      finish({ ok: false, error: `Voice profile command timed out after ${Math.round(timeoutMs / 1000)}s.` });
    }, timeoutMs);
    const forward = (chunk) => {
      const text = chunk.toString('utf8');
      if (typeof onProgress === 'function') {
        const line = text.trim().split(/\r?\n/).pop();
        if (line) onProgress({ jobId, message: line.slice(0, 180) });
      }
      return text;
    };
    child.stdout.on('data', (d) => { stdout += forward(d); if (stdout.length > 24000) stdout = stdout.slice(-24000); });
    child.stderr.on('data', (d) => { stderr += forward(d); if (stderr.length > 8000) stderr = stderr.slice(-8000); });
    child.on('error', (err) => finish({ ok: false, error: err?.message || String(err) }));
    child.on('close', (code) => {
      if (state.cancelled) return finish({ ok: false, cancelled: true, error: 'Cancelled by user.' });
      let parsed = null;
      const trimmed = stdout.trim();
      try { parsed = JSON.parse(trimmed); } catch {
        const m = trimmed.match(/\{[\s\S]*\}\s*$/);
        if (m) try { parsed = JSON.parse(m[0]); } catch {}
      }
      if (parsed && typeof parsed === 'object') {
        return finish({ ...parsed, ok: code === 0 && parsed.ok !== false, exitCode: code });
      }
      finish({
        ok: code === 0,
        exitCode: code,
        stdout: trimmed.slice(-2000),
        error: stderr.trim().slice(-1000) || `Voice profile CLI exited with code ${code}.`
      });
    });
  });
}

function listVoiceProfiles(studioDir = '') {
  return runVoiceProfileCli(['list'], { studioDir, timeoutMs: 25000 });
}

function downloadVoiceCloneModel({ dtype = 'q4', studioDir = '', jobId = null, onProgress = null } = {}) {
  return runVoiceProfileCli(['download-model', '--dtype', String(dtype || 'q4')], {
    studioDir,
    jobId,
    onProgress,
    timeoutMs: 900000
  });
}

function enrollVoiceProfile({
  name,
  inputPath,
  id = '',
  start = null,
  duration = 13.5,
  delivery = 'cinematic-baritone',
  setDefault = true,
  studioDir = '',
  jobId = null,
  onProgress = null
} = {}) {
  const args = ['enroll', '--name', String(name || '').trim(), '--input', String(inputPath || '').trim()];
  if (id) args.push('--id', String(id).trim());
  if (start !== null && start !== undefined && Number.isFinite(Number(start))) {
    args.push('--start', String(Number(start)));
  }
  if (duration !== null && duration !== undefined && Number.isFinite(Number(duration))) {
    args.push('--duration', String(Number(duration)));
  }
  if (delivery) args.push('--delivery', String(delivery).trim());
  if (setDefault !== false) args.push('--set-default');
  if (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(inputPath || ''))) {
    args.push('--extract-character');
  }
  return runVoiceProfileCli(args, { studioDir, jobId, onProgress, timeoutMs: 300000 });
}

function setDefaultVoiceProfile(id, { studioDir = '' } = {}) {
  return runVoiceProfileCli(['set-default', '--id', String(id || '').trim()], { studioDir, timeoutMs: 25000 });
}

function deleteVoiceProfile(id, { studioDir = '' } = {}) {
  return runVoiceProfileCli(['delete', '--id', String(id || '').trim()], { studioDir, timeoutMs: 25000 });
}

function previewVoiceProfile({
  id = '',
  text = 'Every great idea begins in silence. When vision meets relentless execution, ordinary moments become unforgettable.',
  delivery = '',
  studioDir = '',
  jobId = null,
  onProgress = null
} = {}) {
  const resolvedStudio = studioDir || resolveStudioDir();
  const vroot = getVoicesRoot(resolvedStudio);
  const safeId = String(id || '').trim() || getActiveVoiceProfileSummary(resolvedStudio)?.id || 'default';
  const outDir = path.join(vroot, safeId, 'previews');
  try { fs.mkdirSync(outDir, { recursive: true }); } catch {}
  const outPath = path.join(outDir, `preview-${Date.now()}.wav`);
  const args = ['speak', '--text', String(text || '').trim(), '--output', outPath];
  if (id) args.push('--profile', String(id).trim());
  if (delivery) args.push('--delivery', String(delivery).trim());
  return runVoiceProfileCli(args, { studioDir: resolvedStudio, jobId, onProgress, timeoutMs: 420000 }).then((res) => ({
    ...res,
    outputPath: res?.output || (fs.existsSync(outPath) ? outPath : outPath)
  }));
}

module.exports = {
  VIDEO_WORKER_SCRIPT,
  MANIM_VENV_DIR,
  NODE_VIDEO_STUDIO_DIR,
  isVpsDirectory,
  getSharedPackDir,
  getVoicesRoot,
  hasPersonalVoiceModel,
  getActiveVoiceProfileSummary,
  buildVpsChildEnv,
  resolveStudioDir,
  resolveSystemFfmpeg,
  getVenvPythonPath,
  getVideoRuntimeStatus,
  getVideoStudioStatus,
  getInstalledCreativeEngines,
  listStudioAssets,
  listRecentVideoOutputs,
  runStudioEngineCli,
  listVoiceProfiles,
  downloadVoiceCloneModel,
  enrollVoiceProfile,
  setDefaultVoiceProfile,
  deleteVoiceProfile,
  previewVoiceProfile,
  runQaInspector,
  readQaReport,
  listBrandsAndPresets,
  exportOtio,
  runQuickVideoOp,
  probeVideo,
  createVideo,
  editVideo,
  cancelVideoJob
};
