'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const videoEngine = require('./videoEngine.cjs');

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus']);
const EXTRA_DELIVERABLE_EXTS = new Set(['.gif', '.srt', '.otio']);
const ALL_MEDIA_EXTS = new Set([...VIDEO_EXTS, ...EXTRA_DELIVERABLE_EXTS]);

const CODE_MAINTENANCE_FILE_RX =
  /\b(?:[a-z0-9_-]+\.(?:py|cjs|mjs|js|jsx|ts|tsx|css|json|md|toml|yaml|yml)|package\.json|tsconfig\.json|root\.tsx|readme\.md|agents\.md|gemini\.md|skill\.md)\b/i;

const CODE_MAINTENANCE_ACTION_RX =
  /\b(?:fix\s+(?:a\s+|the\s+)?bug|refactor|unit\s+test|regression\s+test|typecheck|tsc|git\s+(?:status|diff|commit|push|log|branch|remote)|pull\s+request|update\s+(?:the\s+)?(?:docs?|readme|skill|script|code|config)|edit\s+(?:the\s+)?(?:docs?|readme|skill|script|code|config))\b/i;

const EXPLICIT_VIDEO_INTENT_RX =
  /\b(?:create|make|generate|render|produce|animate|edit|polish|enhance|upgrade|trim|cut|split|merge|concat|reframe|resize|crop|caption|subtitle|transcribe|grade|color\s*grade|denoise|stabilize|speed\s+up|slow\s*mo|export|build|turn\s+[\s\S]{0,40}\binto\s+(?:a|an)|convert\s+[\s\S]{0,40}\binto\s+(?:a|an)|recreate)\b[\s\S]{0,80}\b(?:video|videos|clip|clips|footage|reel|reels|short|shorts|tiktok|mp4|mov|webm|gif|trailer|promo|commercial|documentary|explainer|turntable|animation|storyboard|montage|film|showcase|ad|advert|sequence|silence|dead\s*air|pause|pauses)\b|\b(?:auto[- ]?cut|remove\s+(?:dead\s*air|silence|silences|pauses)|cut\s+(?:dead\s*air|silence|silences|pauses)|blender\s+(?:render|turntable|animation|scene)|manim\s+(?:render|animation|scene|explainer)|remotion\s+(?:render|video|reel|composition)|vertical\s+reel|9:16\s+(?:video|reel|short)|now\s+render(?:\s+the\s+final)?|render\s+the\s+final)\b/i;

const EXPLICIT_VIDEO_PLAN_INTENT_RX =
  /\b(?:plan|design|direct|outline|script|draft|propose)\b[\s\S]{0,80}\b(?:video|videos|reel|reels|short|shorts|tiktok|trailer|promo|commercial|documentary|explainer|turntable|animation|storyboard|shot\s*plan|shot\s*list|montage|film|video\s+production|video\s+campaign)\b|\b(?:shot\s*plan|video\s*plan|video\s*storyboard|production\s*plan\s+for\s+(?:a|an|the|my|our)?\s*(?:video|reel|short|documentary|commercial|promo|trailer|film))\b/i;

function isSoftwareAboutVideoPrompt(prompt = '') {
  return (
    /\b(?:build|create|plan|design)\b[\s\S]{0,60}\b(?:multi[- ]?file|app|application|software|platform|ecosystem|framework|library|plugin|skill|repo|repository|studio\s+from\s+scratch|project\s+from\s+scratch)\b/i.test(prompt) &&
    !/\b(?:mp4|mov|webm|gif|render\s+(?:a|the|this)\s+video|polish\s+(?:this|the)|auto[- ]?cut|remove\s+(?:silence|dead\s*air)|trim\s+(?:this|the)|vertical\s+reel|9:16\s+(?:reel|short|video))\b/i.test(prompt)
  );
}

function hasExplicitVideoIntent(userPrompt = '') {
  const prompt = String(userPrompt || '').trim();
  if (!prompt) return false;
  if (isSoftwareAboutVideoPrompt(prompt)) return false;
  return EXPLICIT_VIDEO_INTENT_RX.test(prompt) || EXPLICIT_VIDEO_PLAN_INTENT_RX.test(prompt);
}

const VIDEO_EDIT_QUICK_RX =
  /\b(?:trim|polish|enhance|auto[- ]?cut|remove\s+(?:dead\s*air|silence|silences|pauses)|cut\s+(?:dead\s*air|silence|silences|pauses)|reframe|crop|speed\s+up|slow\s*mo|export[- ]?gif|make\s+(?:a\s+)?gif|color\s*grade|grade\s+(?:this|the)|caption|subtitle|denoise|tighten\s+(?:this|the)\s+(?:clip|video))\b/i;

const VIDEO_COMPLEX_RX =
  /\b(?:multi[- ]?scene|storyboard|full\s+(?:production|video|documentary|commercial|campaign|film)|brand\s+film|case\s+study|founder\s+story|script[- ]?to[- ]?video|combine\s+(?:blender|manim|remotion|three)|multiple\s+engines|sequence\s+of|30\s*s|45\s*s|60\s*s|\b[1-9]\d?\s*min(?:ute)?s?\b|chapter|act\s+\d)\b/i;

const STOP_SLUG_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'make', 'create',
  'generate', 'build', 'please', 'want', 'need', 'video', 'clip', 'file', 'using'
]);

function isVideoStudioWorkspace(projectDir = '') {
  if (!projectDir) return false;
  try {
    return (
      fs.existsSync(path.join(projectDir, 'scripts', 'studio_engine.py')) ||
      fs.existsSync(path.join(projectDir, 'engines', 'remotion-studio')) ||
      fs.existsSync(path.join(projectDir, 'references', 'benchmark-NNl2SzmeKpQ.md'))
    );
  } catch {
    return false;
  }
}

function detectVideoWorkflowTask({
  userPrompt = '',
  projectDir = '',
  resolvedAgent = null,
  attachedFileKinds = [],
  explicitReadOnly = false,
  hasActiveVideoProject = false
} = {}) {
  if (explicitReadOnly) return false;
  const prompt = String(userPrompt || '').trim();
  if (!prompt) return false;

  const hasVideoOrAudioAttachment =
    Array.isArray(attachedFileKinds) &&
    attachedFileKinds.some((k) => k === 'video' || k === 'audio');
  if (hasVideoOrAudioAttachment) return true;

  const mentionsExplicitVideoIntent =
    EXPLICIT_VIDEO_INTENT_RX.test(prompt) || EXPLICIT_VIDEO_PLAN_INTENT_RX.test(prompt);
  const buildsSoftwareAboutVideo = isSoftwareAboutVideoPrompt(prompt);
  if (buildsSoftwareAboutVideo) return false;
  const looksLikePureCodeMaintenance =
    CODE_MAINTENANCE_ACTION_RX.test(prompt) &&
    !mentionsExplicitVideoIntent;
  const editsCodeFileOnly =
    CODE_MAINTENANCE_FILE_RX.test(prompt) &&
    /\b(?:edit|fix|update|patch|refactor|modify|debug|read|check|review|test)\b/i.test(prompt) &&
    !mentionsExplicitVideoIntent;

  if (looksLikePureCodeMaintenance || editsCodeFileOnly) return false;

  if (mentionsExplicitVideoIntent) return true;

  // Keep active conversational video projects inside the autonomous video workflow
  if (hasActiveVideoProject) return true;

  if (resolvedAgent?.id === 'video-director') {
    if (isVideoStudioWorkspace(projectDir) && CODE_MAINTENANCE_FILE_RX.test(prompt) && !/\b(?:render|animate|mp4|reel|short|footage)\b/i.test(prompt)) {
      return false;
    }
    return true;
  }

  if (isVideoStudioWorkspace(projectDir) && /\b(?:reel|short|documentary|commercial|turntable|intro|outro|promo|teaser|explainer|product\s+spin|kinetic|film|animation|storyboard|visual\s+concept)\b/i.test(prompt) && !CODE_MAINTENANCE_FILE_RX.test(prompt)) {
    return true;
  }

  return false;
}

function classifyVideoInteractionMode({
  userPrompt = '',
  hasActiveProject = false,
  intakeResult = null
} = {}) {
  const pl = String(userPrompt || '').toLowerCase().trim();
  const explicitNoRender = /\b(?:do\s+not\s+render|don't\s+render|brainstorm\s+only|plan\s+only|just\s+discuss|without\s+rendering)\b/.test(pl);
  const explicitProduceAction = /\b(?:polish|enhance|improve|upgrade|transform|remaster|actively\s+edit|re[- ]?edit|now\s+render|render\s+(?:the\s+)?final|export\s+(?:the\s+)?final|build\s+it\s+now|(?:create|make|generate|produce|animate|edit)\s+(?:a|an|the|my|our)\s+(?:[\w:/.-]+\s+){0,6}(?:video|reel|short|film|explainer|ad|clip|footage))\b/.test(pl);
  const fromIntake = intakeResult?.interactionMode || intakeResult?.contextBundle?.interactionMode;
  if (fromIntake === 'collaborate' && explicitProduceAction && !explicitNoRender) {
    return 'produce';
  }
  if (fromIntake === 'collaborate' || fromIntake === 'revise' || fromIntake === 'produce') {
    return fromIntake;
  }
  if (/\b(?:now\s+render|render\s+(?:the\s+)?final|export\s+(?:the\s+)?final|build\s+it\s+now)\b/.test(pl)) {
    return 'produce';
  }
  if (hasActiveProject && /\b(?:too\s+slow|too\s+fast|change\s+the\s+(?:opening|intro|ending|hook|music|pacing|color|style)|revise|add\s+(?:a|an)\s+[\w\s]{0,30}(?:scene|sequence|shot|chart))\b/.test(pl)) {
    return 'revise';
  }
  if (/^\s*(?:i\s+want\s+to\s+create|i'?d\s+like\s+to\s+(?:make|create|explore)|i\s+want\s+something|let'?s\s+(?:brainstorm|plan|discuss)|help\s+me\s+(?:plan|come\s+up|brainstorm|think)|ideas?\s+for|use\s+these\s+|here\s+are\s+)/.test(pl) && !explicitProduceAction) {
    return 'collaborate';
  }
  if (explicitProduceAction || /\b(?:trim|auto[- ]?cut|reframe|turn\s+[\s\S]{0,40}\binto|convert\s+[\s\S]{0,40}\binto)\b/.test(pl)) {
    return 'produce';
  }
  return hasActiveProject ? 'collaborate' : 'produce';
}

function isQuickVideoTask({ userPrompt = '', attachedFileKinds = [], effort = 'standard' } = {}) {
  const prompt = String(userPrompt || '').trim();
  if (effort === 'deep') return false;
  if (prompt.length > 260) return false;
  if (VIDEO_COMPLEX_RX.test(prompt)) return false;

  const mSec = prompt.match(/\b(\d{1,3})\s*(?:s|sec|secs|second|seconds)\b/i);
  const dur = mSec ? Number(mSec[1]) : 0;
  if (dur > 15) return false;

  const hasVideo = Array.isArray(attachedFileKinds) && attachedFileKinds.includes('video');
  if (hasVideo && VIDEO_EDIT_QUICK_RX.test(prompt)) return true;
  if (VIDEO_EDIT_QUICK_RX.test(prompt)) return true;
  if (dur > 0 && dur <= 15 && !/\b(?:and\s+also|then\s+(?:add|render|combine)|multiple|3d\s+and\s+2d)\b/i.test(prompt)) {
    return true;
  }
  return false;
}

function collectMediaDirs(dirs = [], maxDepth = 3) {
  const out = new Set();
  const skipNames = new Set([
    'node_modules', '.git', '.gravity-runtime', 'dist', 'build', 'partial_movie_files', '__pycache__',
    'assets', 'render_tmp', 'tmp', 'temp', 'intake', 'audio', 'frames', 'blender_frames', 'scratch',
    '.intake', '.video-projects'
  ]);
  const walk = (rootDir, depth) => {
    if (!rootDir || depth > maxDepth) return;
    try {
      const abs = path.resolve(rootDir);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return;
      out.add(abs);
      if (depth >= maxDepth) return;
      for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
        if (!ent.isDirectory() || skipNames.has(ent.name)) continue;
        if (depth === 0 && !/^(examples|outputs|renders|videos|media)$/i.test(ent.name)) continue;
        walk(path.join(abs, ent.name), depth + 1);
      }
    } catch {}
  };
  for (const d of dirs) {
    walk(d, 0);
  }
  return Array.from(out);
}

function snapshotVideoOutputs(dirs = []) {
  const snap = new Map();
  for (const dir of collectMediaDirs(dirs)) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!ALL_MEDIA_EXTS.has(ext)) continue;
      const full = path.join(dir, ent.name);
      try {
        const st = fs.statSync(full);
        snap.set(full.toLowerCase(), { path: full, size: st.size, mtimeMs: st.mtimeMs });
      } catch {}
    }
  }
  return snap;
}

function slugifyPrompt(text = '', maxLen = 28) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/\b(\d+):(\d+)\b/g, '$1x$2')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_SLUG_WORDS.has(w));
  const raw = (words.slice(0, 4).join('-') || 'video-output').replace(/-+/g, '-');
  return raw.slice(0, maxLen).replace(/^-+|-+$/g, '') || 'video-output';
}

function reserveVideoOutputPaths({ outputRoot = '', userPrompt = '', runId = '' } = {}) {
  const root = outputRoot ? path.resolve(outputRoot) : process.cwd();
  const isStudio = isVideoStudioWorkspace(root);
  const baseOutputs = isStudio ? path.join(root, 'outputs') : root;
  const slug = slugifyPrompt(userPrompt);
  const cleanRun = String(runId || Date.now()).replace(/[^a-zA-Z0-9]/g, '');
  const suffix = (cleanRun.slice(-6) || 'run001').toLowerCase();
  const now = new Date();
  const yyyymmdd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const folderName = isStudio ? `${yyyymmdd}-${slug}-${suffix}` : `${slug}-${suffix}`;
  const runDir = isStudio ? path.join(baseOutputs, folderName) : baseOutputs;
  const intakeDir = path.join(runDir, 'intake');
  const assetsDir = path.join(runDir, 'assets');
  try {
    fs.mkdirSync(runDir, { recursive: true });
    if (isStudio) {
      fs.mkdirSync(intakeDir, { recursive: true });
      fs.mkdirSync(assetsDir, { recursive: true });
    }
  } catch {}

  const base = isStudio ? slug : `${slug}-${suffix}`;
  return {
    outputDir: runDir,
    runDir,
    intakeDir,
    assetsDir,
    baseName: base,
    videoPath: path.join(runDir, `${base}.mp4`),
    contactSheetPath: path.join(runDir, isStudio ? 'contact-sheet.jpg' : `${base}-cs.jpg`),
    qaReportPath: path.join(runDir, isStudio ? 'qa-report.json' : `${base}-qa.json`),
    specPath: path.join(runDir, isStudio ? 'spec.json' : `${base}-spec.json`),
    otioPath: path.join(runDir, isStudio ? 'timeline.otio' : `${base}.otio`)
  };
}

function killProcessTree(child) {
  if (!child) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      killer.on('error', () => {
        try { child.kill('SIGKILL'); } catch {}
        try { child.kill(); } catch {}
      });
      return;
    } catch {
      // Fallback below
    }
  }
  try { child.kill('SIGTERM'); } catch {}
  setTimeout(() => {
    try { child.kill('SIGKILL'); } catch {}
  }, 500);
}

function normalizeAdditionalWorkspacePaths(additionalWorkspaces = []) {
  if (!Array.isArray(additionalWorkspaces)) return [];
  const out = [];
  for (const w of additionalWorkspaces) {
    const p = typeof w === 'string' ? w : (w && typeof w.path === 'string' ? w.path : '');
    if (p && p.trim()) out.push(p.trim());
  }
  return out;
}

function normalizeAttachedMediaInputs({
  attachedVideoPath = '',
  attachedVideoPaths = [],
  attachedAudioPaths = [],
  attachedMediaPaths = []
} = {}) {
  const videoPaths = [];
  const audioPaths = [];
  const allMedia = [];
  const seen = new Set();

  const addEntry = (item, forcedKind = '') => {
    if (!item) return;
    const rawPath = typeof item === 'string' ? item : (item.path || item.stagedPath || '');
    const trimmed = String(rawPath || '').trim();
    if (!trimmed) return;
    let resolved = trimmed;
    try { resolved = path.resolve(trimmed); } catch {}
    const key = resolved.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const ext = path.extname(resolved).toLowerCase();
    const explicitKind = typeof item === 'object' && item.kind ? String(item.kind).toLowerCase() : '';
    const kind = forcedKind || explicitKind || (AUDIO_EXTS.has(ext) ? 'audio' : VIDEO_EXTS.has(ext) ? 'video' : 'media');
    const name = (typeof item === 'object' && item.name) ? String(item.name) : path.basename(resolved);

    allMedia.push({ path: resolved, kind, name });
    if (kind === 'audio') audioPaths.push(resolved);
    else if (kind === 'video') videoPaths.push(resolved);
    else videoPaths.push(resolved);
  };

  if (attachedVideoPath) addEntry(attachedVideoPath, 'video');
  if (Array.isArray(attachedVideoPaths)) {
    for (const vp of attachedVideoPaths) addEntry(vp, 'video');
  }
  if (Array.isArray(attachedAudioPaths)) {
    for (const ap of attachedAudioPaths) addEntry(ap, 'audio');
  }
  if (Array.isArray(attachedMediaPaths)) {
    for (const mp of attachedMediaPaths) addEntry(mp);
  }

  return {
    videoPaths,
    audioPaths,
    allMedia,
    primaryVideoPath: videoPaths[0] || '',
    primaryAudioPath: audioPaths[0] || ''
  };
}

function runJsonCli(exe, args, { cwd = '', timeoutMs = 10000, env = null } = {}) {
  if (!exe || !fs.existsSync(exe)) {
    return Promise.resolve({ ok: false, error: `Executable not found: ${exe || '(none)'}` });
  }
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(exe, args, {
      cwd: cwd || undefined,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: env || { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    });
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      killProcessTree(child);
      finish({ ok: false, timedOut: true, error: `Command timed out after ${Math.round(timeoutMs / 1000)}s.` });
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 64000) stdout = stdout.slice(-64000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 16000) stderr = stderr.slice(-16000);
    });
    child.on('error', (err) => finish({ ok: false, error: err?.message || 'Spawn error' }));
    child.on('close', (code) => {
      const trimmed = stdout.trim();
      const jsonStart = trimmed.indexOf('{');
      if (jsonStart >= 0) {
        try {
          const parsed = JSON.parse(trimmed.slice(jsonStart));
          return finish({ ...parsed, _exitCode: code });
        } catch {}
      }
      finish({ ok: code === 0, _exitCode: code, stdout: trimmed.slice(-1200), error: stderr.trim().slice(-800) || `Exit code ${code}` });
    });
  });
}

function buildFallbackBrief(userPrompt = '', attachedVideoPath = '', reserved = {}) {
  const pl = String(userPrompt || '').toLowerCase();
  const isVertical = /\b(?:reel|reels|short|shorts|tiktok|vertical|9:16|story)\b/.test(pl);
  const isSquare = /\b(?:square|1:1)\b/.test(pl);
  const isFourFive = /\b(?:4:5)\b/.test(pl);
  const mSec = pl.match(/\b(\d{1,3})\s*(?:s|sec|secs|second|seconds)\b/);
  const dur = mSec ? Math.max(2, Math.min(3600, Number(mSec[1]))) : null;
  const aspectRatio = isVertical ? '9:16' : isSquare ? '1:1' : isFourFive ? '4:5' : /\b(?:16:9|youtube|widescreen|landscape)\b/.test(pl) ? '16:9' : null;
  const qaProfile = /\b(?:silent|no\s+audio|mute|muted)\b/.test(pl) ? 'silent-plate' : aspectRatio === '9:16' ? 'social-9x16' : 'youtube-sdr';

  return {
    ok: true,
    prompt: userPrompt,
    promptCharCount: String(userPrompt || '').length,
    promptTruncated: false,
    creativeAuthority: 'ai_directed',
    templateAuthority: 'optional_building_block_only',
    mandatoryTemplate: null,
    aspectRatio,
    resolution: aspectRatio === '9:16' ? '1080x1920' : aspectRatio === '1:1' ? '1080x1080' : aspectRatio === '4:5' ? '1080x1350' : aspectRatio === '16:9' ? '1920x1080' : null,
    durationSec: dur,
    durationGuidance: dur ? 'user_specified' : 'story_driven',
    qaProfile,
    hasSourceFootage: Boolean(attachedVideoPath),
    recommendedOutput: reserved.videoPath || ''
  };
}

function summarizeContextBundleForPrompt(bundle) {
  if (!bundle || typeof bundle !== 'object') return '';
  const parts = [];
  const signals = Array.isArray(bundle.intentSignals) ? bundle.intentSignals : [];
  if (signals.length) parts.push(`- Intent Signals: ${signals.join(', ')}`);
  if (bundle.interactionMode) parts.push(`- Interaction Mode: \`${bundle.interactionMode}\``);
  parts.push(`- Creative Policy: AI-directed (${bundle.creativePolicy?.templateAuthority || 'optional_building_block_only'}, mandatoryTemplate=none, onScreenText=story_essential_only_zero_meta_labels, duration=${bundle.creativePolicy?.durationPolicy || 'story_driven'})`);

  const sources = Array.isArray(bundle.sources) ? bundle.sources : [];
  if (sources.length) {
    parts.push(`\n**Resolved External URLs (${sources.length}) — Acquired BEFORE Creative Planning:**`);
    for (const s of sources.slice(0, 8)) {
      parts.push(`- \`${s.url}\` -> \`${s.finalUrl || s.url}\` [${s.status}] (${s.sourceType}, publisher: ${s.publisher || s.domain || 'unknown'})`);
      if (s.title) parts.push(`  - Title: ${s.title}`);
      if (s.publishedAt || (Array.isArray(s.eventDates) && s.eventDates.length)) {
        parts.push(`  - Dates: published=\`${s.publishedAt || 'unknown'}\` | eventDates=${Array.isArray(s.eventDates) && s.eventDates.length ? s.eventDates.slice(0, 6).join(', ') : 'none detected'}`);
      }
      if (s.dateGapWarning) parts.push(`  - Date Warning: ${s.dateGapWarning}`);
      if (s.centralArgument) parts.push(`  - Central Thesis: ${String(s.centralArgument).slice(0, 320)}`);
      if (s.ogDescription) parts.push(`  - Summary: ${String(s.ogDescription).slice(0, 320)}`);
      if (s.ogImage) parts.push(`  - og:image candidate: \`${s.ogImage}\``);
      if (s.remoteThumbnailPath) parts.push(`  - Downloaded Preview Thumbnail: \`${s.remoteThumbnailPath}\``);
      if (s.accessLimitation) parts.push(`  - Access Limitation: ${s.accessLimitation}`);
      if (Array.isArray(s.headings) && s.headings.length) {
        parts.push(`  - Headings: ${s.headings.slice(0, 8).join(' | ')}`);
      }
      if (Array.isArray(s.extractedFacts) && s.extractedFacts.length) {
        parts.push(`  - Extracted Claims: ${s.extractedFacts.slice(0, 6).join(' / ')}`);
      }
      if (s.textExcerpt) {
        parts.push(`  - Excerpt: ${String(s.textExcerpt).slice(0, 1200)}`);
      }
      if (s.error) parts.push(`  - Fetch Error: ${s.error}`);
    }
  }

  const nv = bundle.newsVerification;
  if (nv && typeof nv === 'object' && nv.sourceCount > 0) {
    parts.push(`\n**News & Multi-Source Verification (${nv.sourceCount} source(s)):**`);
    if (Array.isArray(nv.corroboratedFacts) && nv.corroboratedFacts.length) {
      parts.push(`- Corroborated Claims (>=2 sources):`);
      for (const cf of nv.corroboratedFacts.slice(0, 8)) {
        parts.push(`  - [${cf.confirmedByCount}x] ${cf.fact} _(confirmed by: ${(cf.sources || []).join('; ')})_`);
      }
    }
    if (Array.isArray(nv.conflictingClaims) && nv.conflictingClaims.length) {
      parts.push(`- Conflicting Claims (VERIFY before stating on screen!):`);
      for (const cc of nv.conflictingClaims.slice(0, 6)) {
        parts.push(`  - CONFLICT: ${cc.claimA?.source}=${cc.claimA?.value} vs ${cc.claimB?.source}=${cc.claimB?.value}`);
      }
    }
    if (Array.isArray(nv.singleSourceClaims) && nv.singleSourceClaims.length) {
      parts.push(`- Single-Source Claims (${nv.singleSourceClaims.length}, treat cautiously): ${nv.singleSourceClaims.slice(0, 4).map((sc) => sc.fact).join(' / ')}`);
    }
    if (Array.isArray(nv.dateAudit?.discrepancies) && nv.dateAudit.discrepancies.length) {
      parts.push(`- Date Discrepancies: ${nv.dateAudit.discrepancies.map((d) => `${d.source}: ${d.warning}`).join(' | ')}`);
    }
    if (nv.onlineCorroboration?.status === 'ok' && Array.isArray(nv.onlineCorroboration.matches) && nv.onlineCorroboration.matches.length) {
      parts.push(`- Independent News Headlines (Google News RSS): ${nv.onlineCorroboration.matches.slice(0, 4).map((m) => `${m.title} (${m.publisher}, ${m.pubDate})`).join(' | ')}`);
    }
  }

  const assets = Array.isArray(bundle.assets) ? bundle.assets : [];
  if (assets.length) {
    parts.push(`\n**Multimodal Assets & Roles (${assets.length}) — NEVER embed \`style_reference\` as footage:**`);
    for (const a of assets.slice(0, 20)) {
      const dims = a.width && a.height ? ` ${a.width}x${a.height}` : '';
      const dur = a.durationSec ? ` ${a.durationSec}s` : '';
      const pal = Array.isArray(a.dominantPalette) && a.dominantPalette.length ? ` palette=[${a.dominantPalette.join(',')}]` : '';
      parts.push(`- \`${a.name}\` (${a.kind}${dims}${dur}) -> role=\`${a.role}\`, embedInFinalVideo=\`${Boolean(a.embedInFinalVideo)}\`${pal}`);
      if (a.deepAnalysis) {
        const da = a.deepAnalysis;
        if (da.editingStyleProfile) {
          parts.push(`  - Deep Video Style Profile: ${da.editingStyleProfile}`);
        }
        if (da.scenes?.sceneCount) {
          parts.push(`  - Shots/Rhythm: ${da.scenes.sceneCount} shot(s), avg ${da.scenes.avgShotSec}s (${da.scenes.cutCadence})`);
        }
        if (da.cameraMotion?.dominantCameraStyle) {
          parts.push(`  - Camera Motion (optical flow): dominant=\`${da.cameraMotion.dominantCameraStyle}\` ${JSON.stringify(da.cameraMotion.motionDistribution || {})}`);
        }
        if (da.audio?.audioType && da.audio.audioType !== 'silent') {
          parts.push(`  - Audio Profile: type=\`${da.audio.audioType}\`, energy=\`${da.audio.energyProfile}\`, brightness=\`${da.audio.audioBrightness || ''}\`, BPM=~${da.audio.estimatedBpm || 0}`);
        }
        if (da.speech?.transcript) {
          parts.push(`  - Speech Transcript (${da.speech.speakingWpm || 0} WPM): "${String(da.speech.transcript).slice(0, 600)}"`);
        } else if (da.speech?.status && da.speech.status !== 'ok' && da.speech.status !== 'no_audio') {
          parts.push(`  - Speech ASR Status: \`${da.speech.status}\``);
        }
        const ocrItems = da.ocr?.onScreenText;
        if (Array.isArray(ocrItems) && ocrItems.length) {
          parts.push(`  - On-Screen Text (RapidOCR): ${ocrItems.slice(0, 8).map((o) => `"${o.text}"@${o.region}`).join(', ')}`);
        }
        if (a.analysisFilmstripPath) {
          parts.push(`  - Visual Keyframe Filmstrip (attached natively for vision models): \`${a.analysisFilmstripPath}\``);
        }
      }
      if (a.textExcerpt) {
        parts.push(`  - Document Excerpt: ${String(a.textExcerpt).slice(0, 1000)}`);
      }
    }
  }

  const facts = Array.isArray(bundle.extractedFacts) ? bundle.extractedFacts : [];
  if (facts.length) {
    parts.push(`\n**Aggregated Extracted Facts (${facts.length}):**`);
    for (const f of facts.slice(0, 14)) {
      parts.push(`- ${f.fact} _(source: ${f.source})_`);
    }
  }
  return parts.join('\n');
}

async function prepareVideoProductionContext({
  userPrompt = '',
  projectDir = '',
  outputRoot = '',
  runId = '',
  sessionID = '',
  attachedVideoPath = '',
  attachedVideoPaths = [],
  attachedAudioPaths = [],
  attachedMediaPaths = [],
  attachedImages = [],
  attachedDocuments = [],
  allAttachments = [],
  additionalWorkspaces = [],
  mode = 'auto',
  effort = 'standard',
  hasActiveProject = false,
  timeoutMs = 18000
} = {}) {
  const effectiveOutRoot = outputRoot || projectDir || process.cwd();
  const extraWorkspaceDirs = normalizeAdditionalWorkspacePaths(additionalWorkspaces);
  const engines = videoEngine.getInstalledCreativeEngines(projectDir || effectiveOutRoot);
  const preSnapshot = snapshotVideoOutputs([effectiveOutRoot, projectDir, ...extraWorkspaceDirs].filter(Boolean));
  const reserved = reserveVideoOutputPaths({ outputRoot: effectiveOutRoot, userPrompt, runId });

  const mediaInputs = normalizeAttachedMediaInputs({
    attachedVideoPath,
    attachedVideoPaths,
    attachedAudioPaths,
    attachedMediaPaths
  });
  const primaryVideoPath = mediaInputs.primaryVideoPath;

  const imagePaths = Array.from(new Set([
    ...(Array.isArray(attachedImages) ? attachedImages : []),
    ...(Array.isArray(allAttachments) ? allAttachments.filter((a) => a && a.kind === 'image' && a.stagedPath).map((a) => a.stagedPath) : [])
  ].filter(Boolean)));
  const docPaths = Array.from(new Set([
    ...(Array.isArray(attachedDocuments) ? attachedDocuments : []),
    ...(Array.isArray(allAttachments) ? allAttachments.filter((a) => a && ['pdf', 'docx', 'pptx', 'csv', 'text', 'code'].includes(a.kind) && a.stagedPath).map((a) => a.stagedPath) : [])
  ].filter(Boolean)));

  let intakeBundle = null;
  let projectState = null;
  let brief = null;
  let payloadTmp = '';
  let bundleOutPath = '';

  const vpsEnv = typeof videoEngine.buildVpsChildEnv === 'function'
    ? videoEngine.buildVpsChildEnv(engines.studioDir || projectDir)
    : undefined;

  if (engines.studioEngineScript && engines.videoWorkerPython) {
    try {
      const tmpDir = reserved.intakeDir || path.join(reserved.outputDir, 'intake');
      fs.mkdirSync(tmpDir, { recursive: true });
      payloadTmp = path.join(tmpDir, `${reserved.baseName}-intake-input.json`);
      bundleOutPath = path.join(tmpDir, `${reserved.baseName}-context-bundle.json`);
      fs.writeFileSync(payloadTmp, JSON.stringify({
        prompt: String(userPrompt || ''),
        images: imagePaths,
        videos: mediaInputs.videoPaths,
        audio: mediaInputs.audioPaths,
        docs: docPaths,
        sessionId: sessionID || '',
        hasActiveProject: Boolean(hasActiveProject)
      }, null, 2), 'utf8');

      const intakeArgs = [engines.studioEngineScript, 'intake', '--input-json', payloadTmp, '--output', bundleOutPath];
      if (sessionID) intakeArgs.push('--session-id', String(sessionID));
      const hasUrlsInPrompt = /https?:\/\/\S+/i.test(String(userPrompt || ''));
      const hasRichMedia = mediaInputs.videoPaths.length > 0 || mediaInputs.audioPaths.length > 0 || imagePaths.length > 0;
      if (hasRichMedia || hasUrlsInPrompt) {
        intakeArgs.push('--deep-media', '--filmstrip-dir', tmpDir);
      }
      if (hasUrlsInPrompt) {
        intakeArgs.push('--verify-news');
      }
      const effectiveIntakeTimeout = (hasRichMedia || hasUrlsInPrompt) ? Math.max(timeoutMs, 150000) : timeoutMs;
      const intakeRes = await runJsonCli(engines.videoWorkerPython, intakeArgs, {
        cwd: engines.studioDir || projectDir,
        timeoutMs: effectiveIntakeTimeout,
        env: vpsEnv
      });
      if (intakeRes?.ok) {
        intakeBundle = intakeRes;
      }

      if (intakeBundle && sessionID) {
        const isStudioRootProject = Boolean(
          projectDir &&
            (isVideoStudioWorkspace(projectDir) ||
              (engines.studioDir &&
                path.resolve(projectDir).toLowerCase().startsWith(path.resolve(engines.studioDir).toLowerCase())))
        );
        const projectArgs = isStudioRootProject
          ? [engines.studioEngineScript, 'project', 'merge-intake', '--session-id', String(sessionID), '--bundle', bundleOutPath]
          : [engines.studioEngineScript, 'project', '--projects-dir', path.join(reserved.outputDir, '.video-projects'), 'merge-intake', '--session-id', String(sessionID), '--bundle', bundleOutPath];
        const mergeRes = await runJsonCli(
          engines.videoWorkerPython,
          projectArgs,
          { cwd: engines.studioDir || projectDir, timeoutMs: 10000, env: vpsEnv }
        );
        if (mergeRes?.ok && mergeRes.project) {
          projectState = mergeRes.project;
        }
      }
    } catch {}
  }

  brief = buildFallbackBrief(userPrompt, primaryVideoPath || mediaInputs.primaryAudioPath || '', reserved);
  if (intakeBundle) {
    const policy = intakeBundle.creativePolicy || {};
    brief.interactionMode = intakeBundle.interactionMode;
    brief.intentSignals = intakeBundle.intentSignals;
    brief.aspectRatio = policy.explicitAspectRatio || projectState?.aspectRatio || null;
    brief.durationSec = policy.explicitDurationSec || null;
    brief.durationGuidance = policy.durationPolicy || 'story_driven';
    brief.qaProfile = policy.explicitAspectRatio === '9:16' ? 'social-9x16' : (projectState?.qaProfile || brief.qaProfile);
  }

  const qaProfile = String(brief.qaProfile || 'youtube-sdr');
  const interactionMode = classifyVideoInteractionMode({
    userPrompt,
    hasActiveProject: Boolean(hasActiveProject || projectState),
    intakeResult: intakeBundle
  });

  let scenes = null;
  const shouldDetectScenes =
    primaryVideoPath &&
    fs.existsSync(primaryVideoPath) &&
    engines.studioEngineScript &&
    engines.videoWorkerPython &&
    /\b(?:edit|cut|silence|dead\s*air|scene|scenes|pacing|reel|short|highlight|montage|polish)\b/i.test(userPrompt);
  if (shouldDetectScenes) {
    const scRes = await runJsonCli(
      engines.videoWorkerPython,
      [engines.studioEngineScript, 'scenes', '--input', primaryVideoPath],
      { cwd: engines.studioDir || projectDir, timeoutMs, env: vpsEnv }
    );
    if (scRes?.ok) scenes = scRes;
  }

  const attachmentLines = [];
  if (mediaInputs.videoPaths.length === 1) {
    attachmentLines.push(`- Read-only Source Video Attachment: \`${mediaInputs.videoPaths[0]}\` (NEVER overwrite or modify this file!)`);
    // Detect sibling VPS run folder artifacts so polish/enhancement upgrades real source assets instead of blindly re-filtering a flat MP4
    try {
      const srcDir = path.dirname(mediaInputs.videoPaths[0]);
      const siblingHits = [];
      for (const rel of ['assemble.py', 'spec.json', 'qa-report.json', 'assets', 'render_tmp']) {
        const cand = path.join(srcDir, rel);
        if (fs.existsSync(cand)) siblingHits.push(cand);
      }
      if (siblingHits.length > 0) {
        attachmentLines.push(`- Detected Source Run Folder Assets (READ-ONLY — copy/reuse real presenter cuts, VO stems, music, Blender scripts, & verified photos into your new run folder instead of re-filtering the flattened MP4!):`);
        siblingHits.forEach((p) => attachmentLines.push(`  - \`${p}\``));
      }
    } catch {}
  } else if (mediaInputs.videoPaths.length > 1) {
    attachmentLines.push(`- Read-only Multi-Clip Video Attachments (${mediaInputs.videoPaths.length} clips — NEVER overwrite or modify any source file!):`);
    mediaInputs.videoPaths.forEach((vp, idx) => attachmentLines.push(`  - Clip ${idx + 1}: \`${vp}\``));
  }
  if (mediaInputs.audioPaths.length === 1) {
    attachmentLines.push(`- Read-only Source Audio Attachment: \`${mediaInputs.audioPaths[0]}\` (NEVER overwrite or modify this file!)`);
  } else if (mediaInputs.audioPaths.length > 1) {
    attachmentLines.push(`- Read-only Audio Attachments (${mediaInputs.audioPaths.length} tracks — NEVER overwrite or modify any source file!):`);
    mediaInputs.audioPaths.forEach((ap, idx) => attachmentLines.push(`  - Audio ${idx + 1}: \`${ap}\``));
  }

  const projectStateBlock = projectState
    ? [
        `**Persistent Project State (\`${projectState.projectId}\`, ${Array.isArray(projectState.conversationTurns) ? projectState.conversationTurns.length : 1} turn(s)):**`,
        `- Accumulated Assets: ${Array.isArray(projectState.assets) ? projectState.assets.length : 0} | Sources: ${Array.isArray(projectState.sources) ? projectState.sources.length : 0} | Dirty Scenes: ${(projectState.dirtyScenes || []).join(', ') || 'none'}`,
        projectState.creativeDirection?.concept ? `- Active Concept: ${projectState.creativeDirection.concept}` : '',
        projectState.creativeDirection?.tone ? `- Active Tone: ${projectState.creativeDirection.tone}` : '',
        Array.isArray(projectState.sceneGraph) && projectState.sceneGraph.length
          ? `- Scene Graph: ${projectState.sceneGraph.map((s) => `${s.id}(${s.status || 'active'})`).join(', ')}`
          : ''
      ].filter(Boolean).join('\n')
    : '';

  const activeVoiceProfile = typeof videoEngine.getActiveVoiceProfileSummary === 'function'
    ? videoEngine.getActiveVoiceProfileSummary(engines.studioDir || projectDir)
    : null;
  const personalVoiceLine = activeVoiceProfile && activeVoiceProfile.modelReady
    ? `- **Active Personal Voice Profile (MANDATORY DEFAULT):** \`${activeVoiceProfile.name}\` (\`id=${activeVoiceProfile.id}\`, delivery=\`${activeVoiceProfile.delivery}\`) — **ALL** narrated videos MUST use \`studio_engine.py tts --engine auto\` (automatically selects \`personal:${activeVoiceProfile.id}\`) or \`--engine personal --voice-profile ${activeVoiceProfile.id}\`. **NEVER substitute generic Kokoro/Edge/SAPI AI voices.**`
    : activeVoiceProfile
      ? `- **Active Personal Voice Profile:** \`${activeVoiceProfile.name}\` (\`id=${activeVoiceProfile.id}\`, delivery=\`${activeVoiceProfile.delivery}\`) — NOTE: voice clone model weights not ready yet; download via \`studio_engine.py voice download-model\` before substituting any generic AI voice.`
      : `- **Personal Voice Profile:** None enrolled yet for this user. Do NOT invent a hardcoded person's voice; ask/offer enrollment in Video Studio → Personal Voice Profile when narration is needed.`;
  const personalCharacterLine = activeVoiceProfile?.characterReady
    ? `- **Active Personal Character & Visual Identity Benchmark:** Sheet=\`${activeVoiceProfile.characterSheetPath}\`, Profile=\`${activeVoiceProfile.characterProfilePath}\` — ${activeVoiceProfile.characterSummary || 'Preserve the active user facial features, expressions, mannerisms, and screen presence whenever depicting them on screen or as a character.'}`
    : '';

  const lines = [
    `<video_production_context>`,
    `**Mode:** ${mode} (effort: ${effort}) · **Interaction Mode:** \`${interactionMode}\` · **Creative Authority:** Autonomous AI-Directed (NO mandatory template, palette, LUT, music, or fixed duration).`,
    `**QA Profile Target:** \`${qaProfile}\` (profile-aware loudness & pixel format; never hardcode universal -16 LUFS).`,
    `**Safe Zones:** \`9:16\` = Top 140px / Bottom 280px / Right 110px; \`16:9\` = 10% title-safe; \`1:1\`/\`4:5\` = 10% + bottom 12%.`,
    `**PERMANENT MANDATORY PRODUCTION PRIORITIES:**`,
    `1. **Personal Voice — Mandatory:** Default narration to the active user's enrolled personal voice profile (enhanced with deep, commanding, authoritative cinematic-baritone gravitas while preserving real vocal identity, accent, and pronunciation; never imitate someone else; never substitute generic AI voices when enrolled).`,
    `2. **Unified Visual Storytelling — Mandatory:** Every video must feel like one continuous, cohesive visual story aligned to narration — never a slideshow or disconnected clip dump.`,
    `3. **Format-Aware Cinematic Visual Production:** Live-Action/Doc -> authentic moving video/B-roll/archival; 2D/3D Animation -> character design, lighting, textures, fluid motion (live-action not mandatory); Cartoon/Illustrated -> cohesive art direction & expressive fluid motion; Hybrid -> blended seamlessly.`,
    `4. **Avoid Generic Editing:** No random stock dumps, unrelated images, static slides, repetitive patterns, or abrupt transitions.`,
    personalVoiceLine,
    personalCharacterLine,
    `**Available Local Studio Toolbox (choose only what serves THIS story):**`,
    `- FFmpeg: ${engines.ffmpeg || 'UNAVAILABLE'}`,
    `- \`studio_engine.py\` (intake / project / acquire / probe / scenes / auto-cut / polish / edit / render-html / remotion --entry / blender / manim / tts / transcribe / mix-audio / matte / grade / qa): ${engines.studioEngineScript ? `AVAILABLE (\`"${engines.videoWorkerPython}" "${engines.studioEngineScript}"\`)` : 'UNAVAILABLE'}`,
    `- Remotion + \`viralMotion.tsx\` + Three.js + GSAP: ${engines.remotionDir ? `AVAILABLE (\`${engines.remotionDir}\`; supports custom \`--entry\` TSX files; pass \`--gl=angle\` for WebGL)` : 'UNAVAILABLE'}`,
    `- HyperFrames (Apache-2.0 HTML/CSS/SVG/GSAP): ${engines.studioDir && fs.existsSync(path.join(engines.studioDir, 'scripts', 'render_html_scene.mjs')) ? 'AVAILABLE' : 'UNAVAILABLE'}`,
    `- Blender 3D: ${engines.blender ? `AVAILABLE (\`"${engines.blender}"\`)` : 'UNAVAILABLE'}`,
    `- Manim + OpenTimelineIO: ${engines.manim ? `AVAILABLE (\`"${engines.manim}"\`, python: \`"${engines.manimPython}"\`)` : 'UNAVAILABLE'}`,
    `- \`asset_acquire.py\`: Dynamic SVG icons (Iconify), public images (Wikimedia/URL + \`images_preview.jpg\`), **multi-source verified real moving videos (\`studio_engine.py acquire videos --query "..." --limit 3 --out-dir ...\`, Pexels/Pixabay if keyed + Archive.org + relevance-filtered Wikimedia + FFmpeg integrity check + \`videos_preview.jpg\`!)**, 8-mood stereo music & 8-kind SFX synthesis.`,
    `- \`motion-scene\`: Declarative HyperFrames + GSAP animated flowcharts (camera-following nodes, glowing Bezier connectors & traveling data pulses), inline Iconify SVG icons, comparisons, matrix-explainers & kinetic callouts (\`studio_engine.py motion-scene --spec <scene.json> --output <out.mp4|out.webm>\`).`,
    `- \`matte --mode parallax\`: Fast Depth-Anything-V2 ONNX 2.5D camera parallax (\`--input <img> --output <mp4> --size 1080x1920 --motion dolly-in|dolly-out|pan-left|pan-right|tilt-up|tilt-down|orbit|arc|dolly-zoom|rack-focus --dof 0.35 --inpaint fast\`).`,
    `- \`blender_fast_utils.py\`: GPU-friendly Blender 5.3.x EEVEE Next AgX helpers (\`configure_fast_eevee\`, \`animate_camera_orbit\`, \`setup_three_point_lighting\`, \`encode_frames_to_mp4\`) for real multi-frame 3D orbits & dollies on 4 GB GPUs.`,
    `- \`tts / transcribe\`: Word-emphasis animated captions inside platform safe zones (\`--aspect 9:16 --caption-style viral-pop --emphasis-words "word1,word2"\`).`,
    ``,
    `**IMPORTANT:** Existing Remotion compositions (including \`VerticalReelKinetic\`), templates, and LUTs are **optional building blocks only**. NEVER auto-select \`VerticalReelKinetic\` — design a fresh, topic-matched visual concept, script, duration, and audio bed for this project.`,
    bundleOutPath && fs.existsSync(bundleOutPath) ? `- Full untruncated context bundle saved at: \`${bundleOutPath}\`` : '',
    summarizeContextBundleForPrompt(intakeBundle),
    projectStateBlock,
    scenes ? `- Source Scene Analysis (PySceneDetect): ${scenes.sceneCount} shot(s), avg ${scenes.avgShotSec}s (${scenes.pacing} pacing), duration ${scenes.durationSec}s` : '',
    ...attachmentLines,
    ``,
    `**LOCKED SINGLE-WRITER OUTPUT TARGETS (STRUCTURED RUN FOLDER):**`,
    `- Run Output Folder: \`${reserved.outputDir}\``,
    `- Assets Folder: \`${reserved.assetsDir || path.join(reserved.outputDir, 'assets')}\``,
    `- Primary Video Output: \`${reserved.videoPath}\``,
    `- Contact Sheet: \`${reserved.contactSheetPath}\``,
    `- QA Report JSON: \`${reserved.qaReportPath}\``,
    `- Spec / Props JSON (if needed): \`${reserved.specPath}\``,
    `- Execute **ONE clean command per shell call** (NO \`&&\`, \`||\`, \`;\`, or piping).`,
    `- After rendering, Gravity Studio automatically runs profile-aware **Adaptive Video QA** (technical gates + visual diversity check) on \`${reserved.videoPath}\`.`,
    `</video_production_context>`
  ].filter((l) => l !== '');

  return {
    ok: true,
    engines,
    brief,
    qaProfile,
    interactionMode,
    intakeBundle,
    contextBundlePath: bundleOutPath,
    visionAttachments: Array.isArray(intakeBundle?.visionAttachments) ? intakeBundle.visionAttachments : [],
    projectState,
    scenes,
    reserved,
    preSnapshot,
    attachedVideoPath: primaryVideoPath,
    attachedVideoPaths: mediaInputs.videoPaths,
    attachedAudioPaths: mediaInputs.audioPaths,
    attachedMediaPaths: mediaInputs.allMedia,
    activeVoiceProfile,
    contextBlock: lines.join('\n')
  };
}

function findChangedVideoFiles({
  outputRoot = '',
  projectDir = '',
  additionalWorkspaces = [],
  preSnapshot = new Map(),
  reserved = null
} = {}) {
  const found = [];
  const seen = new Set();
  const INTERMEDIATE_SEGMENT_SET = new Set([
    'assets', 'render_tmp', 'tmp', 'temp', 'intake', 'audio', 'frames',
    'blender_frames', 'scratch', '.intake', '.video-projects'
  ]);
  const baseRoots = [reserved?.outputDir, outputRoot, projectDir].filter(Boolean).map((p) => {
    try { return path.resolve(p); } catch { return ''; }
  }).filter(Boolean);
  const isInsideIntermediateSubdir = (fullPath) => {
    const abs = path.resolve(fullPath);
    for (const root of baseRoots) {
      const rel = path.relative(root, abs);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        const parts = rel.split(/[\\/]+/).slice(0, -1); // directory segments only, relative to workspace/run root!
        if (parts.some((seg) => INTERMEDIATE_SEGMENT_SET.has(seg.toLowerCase()))) return true;
        return false;
      }
    }
    return false;
  };
  const checkFile = (full) => {
    const key = full.toLowerCase();
    if (seen.has(key)) return;
    if (/^tmp-|partial_movie_files/i.test(full)) return;
    if (isInsideIntermediateSubdir(full)) return;
    try {
      const st = fs.statSync(full);
      if (!st.isFile()) return;
      const prev = preSnapshot instanceof Map ? preSnapshot.get(key) : null;
      const isNewOrUpdated = !prev || st.mtimeMs > prev.mtimeMs + 10 || st.size !== prev.size;
      if (isNewOrUpdated) {
        seen.add(key);
        found.push({ path: full, name: path.basename(full), ext: path.extname(full).toLowerCase(), size: st.size, mtimeMs: st.mtimeMs });
      }
    } catch {}
  };

  if (reserved?.videoPath && fs.existsSync(reserved.videoPath)) {
    checkFile(reserved.videoPath);
  }
  const hasDedicatedRunDir = Boolean(
    reserved?.outputDir &&
    /[\\/]outputs[\\/][^\\/]+$/i.test(path.resolve(reserved.outputDir)) &&
    fs.existsSync(reserved.outputDir)
  );
  const SCRATCH_MEDIA_NAME_RX = /^(?:step\d+|trim|test|tmp|plate|part|clip|seg)[-_]/i;
  if (hasDedicatedRunDir && found.length > 0 && found[0].size > 0) {
    // Primary locked output was produced: keep ONLY primary video + .otio timeline exports (never scratch plates)
    try {
      for (const ent of fs.readdirSync(reserved.outputDir, { withFileTypes: true })) {
        if (!ent.isFile()) continue;
        const ext = path.extname(ent.name).toLowerCase();
        if (ext !== '.otio') continue;
        checkFile(path.join(reserved.outputDir, ent.name));
      }
    } catch {}
    return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  const extraDirs = normalizeAdditionalWorkspacePaths(additionalWorkspaces);
  const dirs = collectMediaDirs([reserved?.outputDir, outputRoot, projectDir, ...extraDirs].filter(Boolean));
  for (const dir of dirs) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!ALL_MEDIA_EXTS.has(ext)) continue;
      checkFile(path.join(dir, ent.name));
    }
  }
  const nonScratch = found.filter((f) => !SCRATCH_MEDIA_NAME_RX.test(f.name) || f.ext === '.otio');
  const finalList = nonScratch.length > 0 ? nonScratch : found;
  return finalList.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function normalizeQaGates(rawGates = []) {
  if (!Array.isArray(rawGates)) return [];
  return rawGates.map((g) => ({
    gate: String(g?.gate || g?.name || 'gate'),
    status: String(g?.status || (g?.ok ? 'PASS' : 'FAIL')).toUpperCase(),
    detail: String(g?.detail || g?.message || '')
  }));
}

async function verifyVideoDeliverables({
  outputRoot = '',
  projectDir = '',
  additionalWorkspaces = [],
  preSnapshot = new Map(),
  reserved = null,
  allowSilent = false,
  profile = ''
} = {}) {
  const changed = findChangedVideoFiles({ outputRoot, projectDir, additionalWorkspaces, preSnapshot, reserved });
  if (changed.length === 0) {
    const targetHint = reserved?.videoPath || outputRoot || projectDir;
    return {
      ok: false,
      missingOutput: true,
      skipped: false,
      summary: 'No rendered video file was produced in the authorized output folder.',
      profile: profile || '',
      contactSheetPath: '',
      qaReportPath: '',
      gates: [],
      checks: [
        {
          name: 'video-output-exists',
          command: 'check rendered output',
          ok: false,
          status: 'FAIL',
          exitCode: 1,
          durationMs: 0,
          output: `Expected a real video output (target: ${targetHint}), but no new or updated video file was found.`
        }
      ],
      videos: [],
      gitDiff: { isGit: false, changedFiles: [], diffStat: '0 video deliverables' },
      timestamp: Date.now()
    };
  }

  const pyExe = videoEngine.getVenvPythonPath();
  const engines = videoEngine.getInstalledCreativeEngines(projectDir || outputRoot);
  const vpsEnv = typeof videoEngine.buildVpsChildEnv === 'function'
    ? videoEngine.buildVpsChildEnv(engines.studioDir || projectDir)
    : undefined;
  const qaInspectorPath = engines.studioDir
    ? path.join(engines.studioDir, 'scripts', 'qa_inspector.py')
    : '';
  const hasQaInspector = Boolean(qaInspectorPath && fs.existsSync(qaInspectorPath) && fs.existsSync(pyExe));

  const checks = [];
  const videos = [];
  const changedFiles = [];
  let allOk = true;

  for (const item of changed.slice(0, 6)) {
    changedFiles.push(item.path);
    if (item.size <= 0) {
      allOk = false;
      checks.push({
        name: item.name,
        command: `stat ${item.name}`,
        ok: false,
        status: 'FAIL',
        exitCode: 1,
        durationMs: 0,
        output: 'Output file is empty (0 bytes).'
      });
      continue;
    }

    if (VIDEO_EXTS.has(item.ext)) {
      const isPrimary = reserved?.videoPath && path.resolve(item.path).toLowerCase() === path.resolve(reserved.videoPath).toLowerCase();
      const csPath = isPrimary
        ? reserved.contactSheetPath
        : path.join(path.dirname(item.path), `${path.parse(item.path).name}-cs.jpg`);
      const qaPath = isPrimary
        ? reserved.qaReportPath
        : path.join(path.dirname(item.path), `${path.parse(item.path).name}-qa.json`);

      let qaRes = null;
      if (hasQaInspector) {
        const qaArgs = [qaInspectorPath, '--input', item.path, '--report', qaPath, '--contact-sheet', csPath];
        if (allowSilent) qaArgs.push('--allow-silent');
        if (profile) qaArgs.push('--profile', String(profile));
        qaRes = await runJsonCli(pyExe, qaArgs, { cwd: engines.studioDir || projectDir, timeoutMs: 120000, env: vpsEnv });
        if (profile && (!qaRes || !Array.isArray(qaRes.gates)) && /unrecognized arguments.*--profile/i.test(String(qaRes?.error || ''))) {
          const retryArgs = [qaInspectorPath, '--input', item.path, '--report', qaPath, '--contact-sheet', csPath];
          if (allowSilent) retryArgs.push('--allow-silent');
          qaRes = await runJsonCli(pyExe, retryArgs, { cwd: engines.studioDir || projectDir, timeoutMs: 120000, env: vpsEnv });
        }
      } else if (typeof videoEngine.runQaInspector === 'function') {
        try {
          const helperRes = await videoEngine.runQaInspector(item.path, {
            reportPath: qaPath,
            contactSheetPath: csPath,
            allowSilent,
            ...(profile ? { profile } : {}),
            studioDir: engines.studioDir || ''
          });
          if (helperRes?.report && Array.isArray(helperRes.report.gates)) {
            qaRes = { ...helperRes.report, ok: Boolean(helperRes.report.ok) };
          } else if (helperRes && Array.isArray(helperRes.gates)) {
            qaRes = helperRes;
          }
        } catch {}
      }

      if ((!qaRes || !Array.isArray(qaRes.gates)) && fs.existsSync(qaPath)) {
        try {
          const diskReport = typeof videoEngine.readQaReport === 'function'
            ? videoEngine.readQaReport(qaPath)
            : JSON.parse(fs.readFileSync(qaPath, 'utf8'));
          const unwrapped = diskReport?.report && Array.isArray(diskReport.report.gates) ? diskReport.report : diskReport;
          if (unwrapped && Array.isArray(unwrapped.gates)) {
            qaRes = { ...unwrapped, ok: Boolean(unwrapped.ok) };
          }
        } catch {}
      }

      if (qaRes && Array.isArray(qaRes.gates)) {
        const normalizedGates = normalizeQaGates(qaRes.gates);
        const failedGates = normalizedGates.filter((g) => g.status === 'FAIL');
        const warnGates = normalizedGates.filter((g) => g.status === 'WARN');
        const passed = Boolean(qaRes.ok) && failedGates.length === 0;
        if (!passed) allOk = false;
        const gateSummary = normalizedGates.map((g) => `${g.gate}:${g.status}`).join(', ');
        checks.push({
          name: `${item.name} (7-Gate QA)`,
          command: `qa_inspector.py ${item.name}`,
          ok: passed,
          status: passed ? (warnGates.length > 0 ? 'WARN' : 'PASS') : 'FAIL',
          exitCode: passed ? 0 : 1,
          durationMs: 0,
          output: `${qaRes.width}x${qaRes.height}, ${qaRes.fps}fps, ${qaRes.durationSec}s, audio:${qaRes.hasAudio ? `${qaRes.audioCodec} ${qaRes.meanVolumeDb}dB` : 'none'}, motion:${qaRes.motionDelta} | ${gateSummary}`
        });
        for (const g of normalizedGates) {
          if (g.status === 'FAIL' || g.status === 'WARN') {
            const isFail = g.status === 'FAIL';
            checks.push({
              name: `${item.name} :: ${g.gate}`,
              command: g.gate,
              ok: !isFail,
              status: g.status,
              severity: isFail ? 'fail' : 'warn',
              exitCode: isFail ? 1 : 0,
              durationMs: 0,
              output: String(g.detail || (isFail ? 'QA gate failed' : 'QA gate warning'))
            });
          }
        }
        const resolvedCsPath = qaRes.contactSheetPath && fs.existsSync(qaRes.contactSheetPath)
          ? qaRes.contactSheetPath
          : (fs.existsSync(csPath) ? csPath : (qaRes.contactSheetPath || ''));
        const resolvedQaPath = qaRes.qaReportPath && fs.existsSync(qaRes.qaReportPath)
          ? qaRes.qaReportPath
          : (fs.existsSync(qaPath) ? qaPath : '');
        videos.push({
          name: item.name,
          path: item.path,
          width: qaRes.width || 0,
          height: qaRes.height || 0,
          fps: qaRes.fps || 0,
          durationSec: qaRes.durationSec || 0,
          videoCodec: qaRes.videoCodec || '',
          audioCodec: qaRes.audioCodec || '',
          hasAudio: Boolean(qaRes.hasAudio),
          meanVolumeDb: qaRes.meanVolumeDb ?? null,
          maxVolumeDb: qaRes.maxVolumeDb ?? null,
          motionDelta: qaRes.motionDelta ?? 0,
          verdict: qaRes.verdict || (passed ? 'PASS' : 'FAIL'),
          profile: String(qaRes.profile || profile || ''),
          contactSheetPath: resolvedCsPath,
          qaReportPath: resolvedQaPath,
          gates: normalizedGates,
          failedGates,
          warnGates
        });
      } else {
        // Fallback to built-in videoEngine probeVideo
        const probe = await videoEngine.probeVideo(item.path, { frames: 6, contactSheetPath: csPath }).catch((e) => ({ ok: false, error: e.message }));
        const decodeOk = Boolean(probe?.ok && probe.durationSec > 0);
        const motionOk = Boolean(probe?.ok && !probe.isBlankOrFrozen);
        const audioOk = Boolean(allowSilent || probe?.hasAudio);
        const passed = Boolean(decodeOk && motionOk && audioOk);
        if (!passed) allOk = false;
        const fallbackGates = [
          {
            gate: 'container_decode',
            status: decodeOk ? 'PASS' : 'FAIL',
            detail: probe?.ok ? `${probe.width}x${probe.height}, ${probe.durationSec}s, ${probe.fps}fps` : (probe?.error || 'Could not probe video')
          },
          {
            gate: 'not_blank_or_frozen',
            status: motionOk ? 'PASS' : 'FAIL',
            detail: `motionDelta=${probe?.motionDelta ?? 0}`
          },
          {
            gate: 'audio_present',
            status: audioOk ? 'PASS' : 'FAIL',
            detail: probe?.hasAudio ? `${probe.audioCodec || 'audio'}` : (allowSilent ? 'Silent allowed' : 'Missing audio stream')
          }
        ];
        const failedGates = fallbackGates.filter((g) => g.status === 'FAIL');
        const warnGates = fallbackGates.filter((g) => g.status === 'WARN');
        checks.push({
          name: `${item.name} (probe)`,
          command: `probe ${item.name}`,
          ok: passed,
          status: passed ? 'PASS' : 'FAIL',
          exitCode: passed ? 0 : 1,
          durationMs: 0,
          output: probe?.ok
            ? `${probe.width}x${probe.height}, ${probe.fps}fps, ${probe.durationSec}s, audio:${probe.hasAudio ? probe.audioCodec : 'none'}, motion:${probe.motionDelta}`
            : probe?.error || 'Could not probe video'
        });
        for (const g of failedGates) {
          checks.push({
            name: `${item.name} :: ${g.gate}`,
            command: g.gate,
            ok: false,
            status: 'FAIL',
            severity: 'fail',
            exitCode: 1,
            durationMs: 0,
            output: g.detail
          });
        }
        videos.push({
          name: item.name,
          path: item.path,
          width: probe?.width || 0,
          height: probe?.height || 0,
          fps: probe?.fps || 0,
          durationSec: probe?.durationSec || 0,
          videoCodec: probe?.videoCodec || '',
          audioCodec: probe?.audioCodec || '',
          hasAudio: Boolean(probe?.hasAudio),
          meanVolumeDb: probe?.meanVolumeDb ?? null,
          maxVolumeDb: probe?.maxVolumeDb ?? null,
          motionDelta: probe?.motionDelta ?? 0,
          verdict: passed ? 'PASS' : 'FAIL',
          profile: String(profile || ''),
          contactSheetPath: probe?.contactSheetPath || (fs.existsSync(csPath) ? csPath : ''),
          qaReportPath: fs.existsSync(qaPath) ? qaPath : '',
          gates: fallbackGates,
          failedGates,
          warnGates
        });
      }
    } else if (item.ext === '.otio') {
      try {
        const parsed = JSON.parse(fs.readFileSync(item.path, 'utf8'));
        const okJson = Boolean(parsed?.OTIO_SCHEMA);
        if (!okJson) allOk = false;
        checks.push({
          name: item.name,
          command: `validate-otio ${item.name}`,
          ok: okJson,
          status: okJson ? 'PASS' : 'FAIL',
          exitCode: okJson ? 0 : 1,
          durationMs: 0,
          output: okJson ? `Valid OTIO (${parsed.OTIO_SCHEMA}, ${item.size} bytes)` : 'Invalid OTIO schema JSON'
        });
      } catch (e) {
        allOk = false;
        checks.push({ name: item.name, command: `validate-otio ${item.name}`, ok: false, status: 'FAIL', exitCode: 1, durationMs: 0, output: e.message });
      }
    } else {
      checks.push({
        name: item.name,
        command: `verify ${item.name}`,
        ok: true,
        status: 'PASS',
        exitCode: 0,
        durationMs: 0,
        output: `Saved (${item.size} bytes)`
      });
    }
  }

  const primaryVideo = videos[0] || null;
  const allGates = videos.flatMap((v) =>
    (Array.isArray(v.gates) ? v.gates : []).map((g) => ({
      video: v.name,
      gate: g.gate,
      status: g.status,
      detail: g.detail
    }))
  );
  const warnCount = allGates.filter((g) => g.status === 'WARN').length;

  return {
    ok: allOk,
    skipped: false,
    summary: allOk
      ? warnCount > 0
        ? `Video QA passed for ${videos.length || changed.length} deliverable(s) with ${warnCount} warning(s).`
        : `Video QA passed for ${videos.length || changed.length} deliverable(s).`
      : 'One or more Video QA checks failed — repair recommended.',
    profile: String(primaryVideo?.profile || profile || ''),
    contactSheetPath: primaryVideo?.contactSheetPath || '',
    qaReportPath: primaryVideo?.qaReportPath || '',
    gates: allGates,
    checks,
    videos,
    gitDiff: { isGit: false, changedFiles, diffStat: `${changed.length} media deliverable(s)` },
    timestamp: Date.now()
  };
}

function buildVideoHelperSpecs({ userPrompt = '', videoCtx, models, skillContext = '', attachmentSnippet = '' }) {
  return [
    {
      role: 'Creative Story & Pacing Director',
      agentName: 'Creative Story & Pacing Director',
      model: models.researcher || models.planner,
      displayPrompt: `Creative story, visual identity & pacing direction for: ${userPrompt.slice(0, 80)}`,
      prompt: [
        `You are a read-only **Creative Story & Pacing Director**. Do NOT run commands, render videos, or edit files.`,
        `Ground EVERYTHING in the resolved URLs, documents, images, and project state below. Design an ORIGINAL, non-template creative direction covering:`,
        `1. **Hook (0–2.5s)** & story-driven runtime (never force 10s or 15s) with spoken-cadence script ideas`,
        `2. **Distinct visual language** (pick from Collage Zine, Viral Creator Short, Swiss Poster, Clean Studio UI, Animated Data Storytelling, 2.5D Photo Parallax, Blender 3D, Manim Diagram, Documentary Essay, Hybrid, or **Ghibli-Inspired Painterly Living Cinema** for personal life stories — NEVER default to dark-navy glass cards, static slideshows, or VerticalReelKinetic)`,
        `3. **Zero Unnecessary AI Meta-Labels:** NEVER put structural tags on frames ("Founder Story", "Scene 01", "Process 01/03", "Key Features", "Chapter 1", "The Hook", "The Setup", "The Proof", "The Takeaway", "WATCH THIS", "Check Link").`,
        `4. **Tailored audio direction** (synthesized music mood via \`studio_engine.py acquire music --mood ...\`, SFX hits, voiceover tone)`,
        videoCtx?.contextBlock || '',
        skillContext ? skillContext.slice(0, 8000) : '',
        attachmentSnippet ? attachmentSnippet.slice(0, 24000) : '',
        `\nUser Request:\n${userPrompt}`
      ].filter(Boolean).join('\n\n')
    },
    {
      role: 'Technical Engine & Audio Producer',
      agentName: 'Technical Engine & Audio Producer',
      model: models.reviewer || models.builder,
      displayPrompt: `Dynamic engine, assets & QA plan for: ${userPrompt.slice(0, 80)}`,
      prompt: [
        `You are a read-only **Technical Engine & Audio Producer**. Do NOT run commands, render videos, or edit files.`,
        `Design the cleanest dynamic execution plan for this PC (GTX 1650, NVENC with CPU fallback, Windows PowerShell 5.1):`,
        `1. Per-scene engine choice (\`render-html\` HyperFrames Apache-2.0, custom Remotion \`--entry\` with \`viralMotion.tsx\`, \`blender\`, \`manim\`, \`threejs --gl angle\`, or FFmpeg edit) — NEVER auto-select \`VerticalReelKinetic\``,
        `2. Dynamic assets to acquire/synthesize (\`acquire icons\`, \`acquire images\`, \`acquire music/sfx\`, \`tts\`, \`transcribe\`, \`mix-audio\`)`,
        `3. Top 3 failure risks to avoid + confirm single-writer output path (\`${videoCtx?.reserved?.videoPath || ''}\`) and profile-aware QA (\`${videoCtx?.qaProfile || 'youtube-sdr'}\`)`,
        videoCtx?.contextBlock || '',
        skillContext ? skillContext.slice(0, 8000) : '',
        `\nUser Request:\n${userPrompt}`
      ].filter(Boolean).join('\n\n')
    }
  ];
}

function buildVideoCollaboratePrompt({
  userPrompt = '',
  videoCtx,
  workspaceBoundaryBlock = '',
  skillContext = '',
  attachmentContextBlock = ''
}) {
  return [
    `You are the **Autonomous AI Creative Director** collaborating naturally through chat.`,
    `The user is discussing, refining, or adding references for a video project — DO NOT render an MP4 yet unless they ask to render now.`,
    `Respond thoughtfully and concisely like an experienced creative production agency:`,
    `- Acknowledge and analyze ALL supplied URLs, documents, images, videos, and audio (clearly separating \`style_reference\` inspiration from assets meant to appear in the video).`,
    `- Honor the **4 Permanent Production Priorities**: (1) active user's **Personal Voice** default (never substitute generic AI voices when enrolled), (2) **Unified Visual Storytelling** (one continuous cohesive story, never a slideshow), (3) **Format-Aware Cinematic Visuals** (authentic moving footage for live-action/doc; rich lighting/character/fluid motion for 2D/3D/cartoon/illustrated; seamless hybrid), and (4) **No Generic Editing** (no random stock dumps or repetitive templates).`,
    `- Propose 2–3 distinct, wild, creator-grade creative concepts (tailored to the right visual medium: real moving video footage via \`studio_engine.py acquire videos\`, real photography, 2.5D depth parallax, Blender 3D, Manim, or living Ghibli-inspired painterly animation — NEVER static image slideshows, boilerplate checklists, \`VerticalReelKinetic\`, or AI meta-labels like "Founder Story", "Scene 01", "Process 01/03", "Key Features", "Chapter 1").`,
    `- Ask **1–3 crisp, focused creative questions** covering what's genuinely unspecified (visual/motion world, real footage vs animation, tone/energy, voiceover language). **NEVER** ask robotic technical specs (FPS, codec, resolution, LUFS, pixel format, encoder).`,
    workspaceBoundaryBlock,
    videoCtx?.contextBlock || '',
    skillContext,
    attachmentContextBlock,
    `\nUser Message:\n${userPrompt}`
  ].filter(Boolean).join('\n\n');
}

function buildVideoPlannerPrompt({
  userPrompt = '',
  videoCtx,
  councilContext = '',
  workspaceBoundaryBlock = '',
  skillContext = '',
  attachmentContextBlock = '',
  effort = 'standard'
}) {
  return [
    `You are the **AI Creative Director & Production Planner** (read-only: DO NOT render or edit files yet).`,
    `[Production Depth: ${String(effort || 'standard').toUpperCase()}]`,
    `Do NOT call the "question" tool; output clean, project-specific Markdown directly.`,
    `CRITICAL ANTI-TEMPLATE RULES:`,
    `- Ground every creative & factual decision in the resolved URLs, JSON-LD pub/event date audit, corroborated/conflicting news claims, deep video analysis (shot cadence, optical-flow camera motion, RapidOCR, Faster-Whisper transcript, BPM, attached filmstrip), attachments, and persistent project state below. NEVER hallucinate unseen frames, unverified claims, or unavailable footage.`,
    `- NEVER auto-select \`VerticalReelKinetic\`, default dark-navy/amber palettes, or boilerplate "WATCH THIS" / "Check Link" checklists.`,
    `- **ZERO UNNECESSARY AI META-LABELS:** Ban structural/workflow text overlays on video frames ("Founder Story", "Scene 01", "Process 01/03", "Key Features", "Chapter 1", "The Hook", "The Setup", "The Proof", "The Takeaway", "01 / 04"). Let narration, visuals, animation, and scene transitions carry the story.`,
    `- **PERSONAL VOICE & UNIFIED CINEMA (MANDATORY):** When an active personal voice profile is present in \`<video_production_context>\`, plan narration using \`studio_engine.py tts --engine auto\` (which selects that user's enrolled voice with deep, commanding \`cinematic-baritone\` delivery preserving their real identity — NEVER plan generic Kokoro/Edge/SAPI AI voices). Plan one continuous, cohesive visual story tailored to its format (Live-Action/Doc: authentic moving video/B-roll; 2D/3D Animation: lighting/textures/fluid motion, live-action not mandatory; Cartoon/Illustrated: expressive cohesive art direction; Hybrid: seamless blend). NEVER dump random stock footage or repetitive cuts.`,
    `- Choose a **distinct visual language** (for personal life journeys/memories, use living animated **Ghibli-inspired painterly cinema** via \`painterlyMotion.tsx\` or Canvas2D+SVG+GSAP — NOT static image slideshows!), **project-specific palette & typography**, **story-driven duration**, and **dynamic scene structure** (1.5–3s visual pattern interrupts on 9:16 Reels/Shorts; 3.5–6s on 16:9).`,
    `- **FORMAT-AWARE CONTINUOUS MOTION (NO PHOTO SLIDESHOWS):** Plan real continuous motion for every beat suited to the format — for Live-Action/Doc/Real-World stories, fetch verified moving video clips via \`studio_engine.py acquire videos\` (and inspect \`videos_preview.jpg\`) plus fast Depth-Anything-V2 2.5D parallax (\`matte --mode parallax --size 1080x1920 --motion dolly-zoom|rack-focus|orbit|arc|tilt-up --dof 0.35 --inpaint fast\`); for concepts, workflows, icons, and data, plan declarative animated flowcharts/comparisons/matrix-explainers via \`studio_engine.py motion-scene\`; for 2D/3D/Cartoon/Illustrated stories, plan real multi-frame Blender 3D camera orbits (\`blender_fast_utils.py\`), Manim, or living Canvas/SVG/GSAP motion with smooth \`xfade\` transitions. Every camera move MUST be motivated by the narration/subject — NEVER apply arbitrary zooms to static images as a substitute for footage or animation.`,
    `- Respect asset roles strictly: \`style_reference\` guides look/feel ONLY (\`embedInFinalVideo: false\`); \`visual_asset\` / \`source_footage_to_edit\` / \`narration_audio\` go into the film.`,
    `Include concise, project-specific sections covering:`,
    `- **SOURCE & CONTEXT SUMMARY:** key verified facts from URLs/docs/attachments (or note if any URL was unreachable)`,
    `- **CREATIVE DIRECTION & SCRIPT:** visual language, palette/type, original spoken-cadence script, story-driven duration & mood`,
    `- **CHECKLIST:** concrete production steps (asset acquisition, voiceover/music synthesis, custom scene coding, render, adaptive QA)`,
    `- **ENGINE & ASSETS:** exact engines (e.g., HyperFrames HTML/CSS/SVG/GSAP, custom Remotion \`--entry\` with \`viralMotion.tsx\`, Blender, Manim, FFmpeg) + icons/images/music/SFX to acquire/synthesize`,
    `- **SCENE GRAPH:** distinct visual layout per scene (never repeating identical card decks)`,
    `- **OUTPUT PATH:** \`${videoCtx?.reserved?.videoPath || ''}\``,
    `- **VERIFICATION:** profile-aware Adaptive Video QA (\`${videoCtx?.qaProfile || 'youtube-sdr'}\`) + visual diversity & contact-sheet inspection`,
    `- **RE-PLAN IF:** concrete factual, visual monotony, or technical failure signs`,
    workspaceBoundaryBlock,
    videoCtx?.contextBlock || '',
    skillContext,
    attachmentContextBlock,
    councilContext,
    `\nUser Request:\n${userPrompt}`
  ].filter(Boolean).join('\n\n');
}

function buildVideoProducerPrompt({
  userPrompt = '',
  videoCtx,
  planMarkdown = '',
  extraFeedback = '',
  midRunFollowUpBlock = '',
  workspaceBoundaryBlock = '',
  skillContext = '',
  attachmentContextBlock = '',
  permissionPreset = 'auto',
  styleGuide = ''
}) {
  return [
    `You are the **Autonomous Video Producer & Motion Engineer** executing a REAL, bespoke local video production.`,
    `[Permission Preset: ${permissionPreset}]`,
    `MANDATORY EXECUTION RULES:`,
    `1. ACTUALLY produce/render the real video file to **EXACTLY** \`${videoCtx?.reserved?.videoPath || ''}\` using your terminal tool. Never reply with DIY instructions.`,
    `2. Execute **ONE clean command per shell call** (NO \`&&\`, \`||\`, \`;\`, or piping).`,
    `3. **Build project-specific visuals — NEVER auto-select \`VerticalReelKinetic\`!** Prefer bespoke HyperFrames HTML/CSS/SVG/Canvas2D/GSAP scenes (\`studio_engine.py render-html\`), custom Remotion compositions (\`studio_engine.py remotion --entry src/projects/<slug>/index.ts\` using \`src/lib/viralMotion.tsx\` or \`src/lib/painterlyMotion.tsx\` living animation primitives), Blender 3D, Manim diagrams, or real FFmpeg footage edits tailored to the story.`,
    `4. **ZERO UNNECESSARY AI META-LABELS:** Never render "Founder Story", "Scene 01", "Process 01/03", "Key Features", "Chapter 1", "The Hook", "The Setup", "The Proof", "The Takeaway", "Editorial Data Brief", "WATCH THIS", "Check Link", or "01 / 04" on video frames. Automated RapidOCR \`ai_meta_label_hygiene\` QA checks every frame.`,
    `5. **PERSONAL VOICE — MANDATORY DEFAULT:** When an active personal voice profile is shown in \`<video_production_context>\`, synthesize ALL narration using \`studio_engine.py tts --mode speak --engine auto\` (automatically uses \`personal:<id>\` with commanding, authoritative \`cinematic-baritone\` gravitas preserving the user's real vocal identity, accent, and pronunciation). Write natural, expressive spoken-cadence scripts with purposeful pauses and emphasis. **NEVER substitute generic Kokoro/Edge/SAPI AI voices when a personal voice profile is enrolled.**`,
    `6. **UNIFIED FORMAT-AWARE CINEMATIC VISUALS (NO SLIDESHOWS OR GENERIC EDITING):** Every scene must feel like one continuous cohesive visual story matching the narration, with **visually motivated camera moves** (dolly, tilt, orbit, arc, dolly-zoom, rack-focus — NEVER arbitrary zooms on flat stills!). If the source video came from an earlier VPS run folder listed under \`Detected Source Run Folder Assets\`, reuse/upgrade its real presenter cuts, VO stems, music, scripts, and assets directly inside your new run folder. For Live-Action/Doc, fetch real verified moving clips via \`studio_engine.py acquire videos --query "<subject>" --limit 3 --out-dir "${videoCtx?.reserved?.assetsDir || ''}\\videos"\` (inspect \`videos_preview.jpg\` to reject off-topic footage!) and use fast Depth-Anything-V2 2.5D parallax (\`studio_engine.py matte --mode parallax --size 1080x1920 --motion dolly-zoom|rack-focus|orbit|arc --dof 0.35 --inpaint fast\`) for hero stills. For processes, architecture, flowcharts, and animated SVG icons, build camera-following motion plates via \`studio_engine.py motion-scene --spec <scene.json> --output <out.mp4>\` (fetching Iconify SVGs via \`acquire icons\`!). For 3D scenes, use \`scripts/blender_fast_utils.py\` (\`configure_fast_eevee\`, \`animate_camera_orbit\`) so real multi-frame orbits render quickly on GTX 1650. Join scenes with smooth \`xfade\`/match cuts — never dump random stock footage or static slides.`,
    `   - **Caption & Color Hygiene:** Prefer word-emphasis animated captions synced to Whisper timestamps inside \`9:16\` safe zones (\`studio_engine.py transcribe --aspect 9:16 --caption-style viral-pop --emphasis-words "..."\`, strictly non-overlapping \`end <= next_start - 0.02s\`, Top 140px / Bottom 280px / Right 110px) and tag SDR BT.709 color explicitly (\`-color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709\`). Save all intermediate downloaded clips & temp renders under \`assets/\` or \`render_tmp/\` inside the Run Output Folder.`,
    `   - **Execution Discipline (Finish The Render):** Fetch **1–2** focused \`acquire videos\` batches (when live-action/doc fits), inspect \`videos_preview.jpg\` **once**, synthesize **1** narration + caption pass in the active personal voice (using the exact \`videoWorkerPython\` path from above — NEVER bare \`python\`), reuse newly generated \`motion-scene\` \`.mp4\`, \`matte --mode parallax\` \`.mp4\`, and \`transcribe --caption-style viral-pop\` \`.ass\` files directly (do NOT hand-format ASS timestamps!), verify any copied legacy \`.mp4\` plate decodes cleanly before including it, then **immediately** write and run a self-contained \`assemble.py\` inside the Run Output Folder to produce the actual final \`.mp4\` at \`${videoCtx?.reserved?.videoPath || ''}\`. Never stop after asset prep — deliver the finished encoded MP4 before summarizing.`,
    `7. **NEVER overwrite or modify** any original source clip, voice recording, or user attachment. NEVER embed \`style_reference\` assets as video footage.`,
    `8. Honor corroborated facts and exact published-vs-event dates from \`context_bundle.json\`. Do not fabricate numbers or claims.`,
    `9. Report only real verified output details (voice engine used, resolution, duration, FPS, audio, visual craft score, meta-label hygiene, file path).`,
    styleGuide,
    workspaceBoundaryBlock,
    videoCtx?.contextBlock || '',
    planMarkdown ? `[Creative & Production Plan]:\n${planMarkdown}` : '',
    extraFeedback ? `[User Approval / Revision Notes]:\n${extraFeedback}` : '',
    midRunFollowUpBlock,
    skillContext,
    attachmentContextBlock,
    `\n<user_request>\n${userPrompt}\n</user_request>`
  ].filter(Boolean).join('\n\n');
}

function buildVideoReviewerPrompt({
  userPrompt = '',
  videoCtx,
  verification,
  planMarkdown = '',
  builderText = '',
  midRunFollowUpBlock = '',
  contactSheetAttached = false
}) {
  const checksTxt = (verification?.checks || [])
    .map((c) => `- ${c.name}: ${c.status || (c.ok ? 'PASS' : 'FAIL')}\n  ${c.output || ''}`)
    .join('\n');
  const videoTxt = (verification?.videos || [])
    .map(
      (v) =>
        `- \`${v.path}\` | ${v.width}x${v.height} @ ${v.fps}fps | ${v.durationSec}s | video:${v.videoCodec} | audio:${v.hasAudio ? `${v.audioCodec} (mean ${v.meanVolumeDb} dB, peak ${v.maxVolumeDb} dB)` : 'NONE'} | motion:${v.motionDelta} | verdict:${v.verdict}${v.profile ? ` | profile:${v.profile}` : ''}`
    )
    .join('\n');
  const gatesTxt = (verification?.gates || [])
    .map((g) => `- [${g.status}] ${g.video ? `${g.video} :: ` : ''}${g.gate}: ${g.detail || ''}`)
    .join('\n');
  return [
    `You are an **Independent Video Quality Reviewer** (read-only: DO NOT render or edit files).`,
    `Do NOT call the "question" tool. Inspect the **real Adaptive Video QA output**${contactSheetAttached ? ' and the **attached contact-sheet image frames**' : ''} below.`,
    contactSheetAttached
      ? `Visual Contact Sheet Inspection: Carefully inspect every frame for: (a) black/blank frames, (b) **static photo slideshows** masquerading as video, (c) **overlapping or clipped captions** and safe-zone violations (Top 140px / Bottom 280px / Right 110px on 9:16), (d) **unintended stock labels, lab scale bars, watermarks, or off-topic clips**, (e) **3D render artifacts** (black rings, blown-out clipping), (f) monotonous repeated card layouts, and (g) genuine creative craft.`
      : '',
    `Check: (1) output file exists and matches the brief, (2) resolution/duration/FPS match target profile, (3) motionDelta > 0.25 and zero unintended black frames, (4) audio present & healthy (unless silent requested), (5) **Personal Voice enforcement**${videoCtx?.activeVoiceProfile?.modelReady ? ` — ACTIVE personal voice profile \`${videoCtx.activeVoiceProfile.name}\` (\`${videoCtx.activeVoiceProfile.id}\`) MUST have been used; **FLAG \`VERDICT: FIX_REQUIRED\` if the Producer substituted a generic Kokoro/Edge/SAPI AI voice instead of \`personal:${videoCtx.activeVoiceProfile.id}\`!**` : ' — verify narration matches user request (never silently claim generic TTS is a personal voice clone)'}, (6) **unified visual storytelling, motivated cinematography & anti-slideshow gate** (inspect \`visual_variety\` gate AND \`motionRichness\` / \`slideshowRisk\`: **FLAG \`VERDICT: FIX_REQUIRED\` if \`slideshowRisk=True\` or the video looks like static images with basic zooms when real footage, 2.5D parallax, animated flowcharts, SVG icons, or 3D camera choreography were requested**), (7) **AI meta-label hygiene** (check \`ai_meta_label_hygiene\` gate — reject "Founder Story", "Scene 01", "Process 01/03", "Key Features", "Chapter 1", "The Hook", "The Takeaway", "WATCH THIS", etc.), (8) factual & date accuracy against supplied URLs/docs.`,
    `If ANY gate failed, meta-labels appeared, visuals are monotonous/generic, or the deliverable misses the brief, end with \`VERDICT: FIX_REQUIRED\` and list exact scene-level creative + technical fixes.`,
    `Otherwise, end with \`VERDICT: PASS\`.`,
    midRunFollowUpBlock,
    `\nUser Request:\n${userPrompt}`,
    planMarkdown ? `\n[Creative Direction & Plan]:\n${planMarkdown.slice(0, 6000)}` : '',
    `\nReal Adaptive Video QA Results (${verification?.ok ? 'GREEN' : 'FAILED'}):\n${checksTxt || '(none)'}`,
    gatesTxt ? `\nAll QA Gates (PASS/WARN/FAIL):\n${gatesTxt}` : '',
    videoTxt ? `\nVerified Video Files:\n${videoTxt}` : '',
    `\nProducer Summary:\n${String(builderText || '').slice(0, 5000)}`
  ].filter(Boolean).join('\n');
}

function buildVideoRepairPrompt({ userPrompt = '', videoCtx, verification, reviewText = '', midRunFollowUpBlock = '', passNumber = 1 }) {
  const failing = (verification?.checks || [])
    .filter((c) => !c.ok || c.status === 'WARN')
    .map((c) => `- [${c.status || 'FAIL'}] ${c.name}: ${c.output || 'FAILED'}`)
    .join('\n');
  return [
    `[VIDEO QA REPAIR PASS #${passNumber}]`,
    `Your previous render needs targeted improvement based on Adaptive Video QA. Fix the exact issue(s) below and re-render to \`${videoCtx?.reserved?.videoPath || ''}\`.`,
    `Common fixes: generic AI voice substituted when personal voice enrolled -> re-synthesize narration with \`studio_engine.py tts --mode speak --engine personal\` (or \`--engine auto\`) using the active enrolled voice profile and remix audio; meta-labels detected -> remove "Founder Story"/"Scene 01"/"Process 01/03"/"Key Features"/"Chapter 1"/"The Hook"/"The Takeaway" overlays immediately; overlapping captions -> clamp every cue \`end <= next_start - 0.02s\` and shrink/wrap within safe zones; static slideshow/low motion -> replace stills with format-appropriate continuous motion (real \`acquire videos\` footage for live-action/doc, \`matte --mode parallax\`, Blender 3D, Manim, or animated plates with \`xfade\` transitions); untagged color -> pass \`-color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709\`; missing audio -> synthesize tailored music via \`studio_engine.py acquire music\` and mix; monotonous layout -> diversify scene composition, backdrop contrast, charts, or living animation primitives; blank WebGL -> pass \`--gl angle\`; black start/end frames -> set \`fadeInSec: 0, fadeOutSec: 0\`; NVENC error -> retry with CPU encoding.`,
    midRunFollowUpBlock,
    failing ? `\nFailing / Warning QA Checks:\n${failing}` : '',
    reviewText ? `\nIndependent Video Reviewer Notes:\n${reviewText.slice(0, 3500)}` : '',
    videoCtx?.contextBlock || '',
    `\nOriginal User Request:\n${userPrompt}`
  ].filter(Boolean).join('\n\n');
}

module.exports = {
  isVideoStudioWorkspace,
  hasExplicitVideoIntent,
  detectVideoWorkflowTask,
  classifyVideoInteractionMode,
  isQuickVideoTask,
  snapshotVideoOutputs,
  reserveVideoOutputPaths,
  prepareVideoProductionContext,
  findChangedVideoFiles,
  verifyVideoDeliverables,
  buildVideoHelperSpecs,
  buildVideoCollaboratePrompt,
  buildVideoPlannerPrompt,
  buildVideoProducerPrompt,
  buildVideoReviewerPrompt,
  buildVideoRepairPrompt
};
