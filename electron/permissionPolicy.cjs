'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isCodeFile, inspectFileIntegrity } = require('./fileSafetyGuard.cjs');
const videoEngine = require('./videoEngine.cjs');

const APP_ROOT = path.resolve(__dirname, '..');
const DOC_VENV_PYTHON = process.platform === 'win32'
  ? path.join(APP_ROOT, '.gravity-runtime', 'doc-venv', 'Scripts', 'python.exe')
  : path.join(APP_ROOT, '.gravity-runtime', 'doc-venv', 'bin', 'python');
const DOC_WORKER_SCRIPT = path.join(APP_ROOT, 'electron', 'docWorker.py');
const VIDEO_WORKER_SCRIPT = path.join(APP_ROOT, 'electron', 'videoWorker.py');
const MANIM_VENV_DIR = path.join(APP_ROOT, '.gravity-runtime', 'manim-venv');
const NODE_VIDEO_STUDIO_DIR = path.join(APP_ROOT, '.gravity-runtime', 'node-video-studio');
const STUDIO_SCRIPTS_DIR = 'M:\\VIDEO PRODUCTION STUDIO\\scripts';
const ATTACHMENTS_DIR = path.join(APP_ROOT, 'data', 'attachments');
const QUICK_CHATS_OUTPUTS_DIR = path.join(APP_ROOT, 'data', 'quick-chats', 'outputs');

const DOC_WORKER_SAFE_SUBCOMMANDS = new Set([
  'health', 'ocr', 'pdf-extract', 'pdf-inspect', 'pdf-create',
  'xlsx-create', 'xlsx-read', 'xlsx-edit',
  'docx-create', 'docx-edit', 'docx-read',
  'pptx-read', 'zip-create', 'zip-extract', 'zip-inspect'
]);
const DOC_WORKER_RO_SUBCOMMANDS = new Set([
  'health', 'pdf-extract', 'pdf-inspect', 'xlsx-read', 'docx-read', 'pptx-read', 'zip-inspect'
]);
const VIDEO_WORKER_SAFE_SUBCOMMANDS = new Set(['health', 'probe', 'create', 'edit']);
const VIDEO_WORKER_RO_SUBCOMMANDS = new Set(['health', 'probe']);

function isPathInsideDir(parentDir, targetPath) {
  if (!parentDir || !targetPath) return false;
  try {
    const root = path.resolve(parentDir);
    const resolved = path.resolve(targetPath);
    const rel = path.relative(root, resolved);
    if (!rel) return true;
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

function tokenizeCommandLine(cmd) {
  const tokens = [];
  const s = String(cmd || '');
  let cur = '';
  let quote = '';
  let hasToken = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else {
        cur += ch;
      }
      hasToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
    } else {
      cur += ch;
      hasToken = true;
    }
  }
  if (hasToken) tokens.push(cur);
  return tokens;
}

function isSafeGravityDocWorkerCommand(command, projectDir = '', { readOnly = false, authorizedWorkspaces = [] } = {}) {
  const raw = String(command || '').trim();
  if (!raw) return false;
  // Block any shell chaining, subshells, or redirection
  if (/&&|\|\||[;|`<>]|\$\(/.test(raw)) return false;

  const tokens = tokenizeCommandLine(raw);
  // Strip optional PowerShell call operator "&"
  if (tokens[0] === '&') tokens.shift();
  if (tokens.length < 3) return false;

  const normPath = (p) => path.resolve(String(p || '')).toLowerCase();
  const exe = tokens[0];
  const script = tokens[1];
  const subcmd = String(tokens[2] || '').toLowerCase();

  if (normPath(exe) !== normPath(DOC_VENV_PYTHON)) return false;
  if (normPath(script) !== normPath(DOC_WORKER_SCRIPT)) return false;
  if (!DOC_WORKER_SAFE_SUBCOMMANDS.has(subcmd)) return false;
  if (readOnly && !DOC_WORKER_RO_SUBCOMMANDS.has(subcmd)) return false;

  const normAuth = normalizeAuthorizedWorkspaces(authorizedWorkspaces);
  const writableAuthDirs = normAuth.filter((w) => !w.readOnly).map((w) => w.path);
  const allAuthDirs = normAuth.map((w) => w.path);
  const outputFlags = new Set(['--output', '--export-text', '--export-pdf']);
  const inputFlags = new Set(['--input', '--spec']);
  const allowedOutputRoots = [QUICK_CHATS_OUTPUTS_DIR, projectDir, ...writableAuthDirs].filter(Boolean);
  const allowedInputRoots = [ATTACHMENTS_DIR, QUICK_CHATS_OUTPUTS_DIR, projectDir, ...allAuthDirs, os.tmpdir()].filter(Boolean);

  for (let i = 3; i < tokens.length; i++) {
    const tok = tokens[i];
    const eqIdx = tok.indexOf('=');
    const flag = eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const hasInlineVal = eqIdx > 0;
    if (outputFlags.has(flag)) {
      const val = hasInlineVal ? tok.slice(eqIdx + 1) : tokens[++i];
      if (!val) return false;
      if (isSensitivePath(val)) return false;
      const absOut = path.resolve(projectDir || APP_ROOT, val);
      if (!allowedOutputRoots.some((r) => isPathInsideDir(r, absOut))) return false;
    } else if (inputFlags.has(flag)) {
      const val = hasInlineVal ? tok.slice(eqIdx + 1) : tokens[++i];
      if (!val) return false;
      if (isSensitivePath(val)) return false;
      const absIn = path.resolve(projectDir || APP_ROOT, val);
      if (!allowedInputRoots.some((r) => isPathInsideDir(r, absIn))) return false;
    }
  }
  return true;
}

function isSafeGravityVideoWorkerCommand(command, projectDir = '', { readOnly = false, authorizedWorkspaces = [] } = {}) {
  const raw = String(command || '').trim();
  if (!raw) return false;
  if (/&&|\|\||[;|`<>]|\$\(/.test(raw)) return false;

  const tokens = tokenizeCommandLine(raw);
  if (tokens[0] === '&') tokens.shift();
  if (tokens.length < 3) return false;

  const normPath = (p) => path.resolve(String(p || '')).toLowerCase();
  if (normPath(tokens[0]) !== normPath(DOC_VENV_PYTHON)) return false;
  if (normPath(tokens[1]) !== normPath(VIDEO_WORKER_SCRIPT)) return false;
  const subcmd = String(tokens[2] || '').toLowerCase();
  if (!VIDEO_WORKER_SAFE_SUBCOMMANDS.has(subcmd)) return false;
  if (readOnly && !VIDEO_WORKER_RO_SUBCOMMANDS.has(subcmd)) return false;

  const normAuth = normalizeAuthorizedWorkspaces(authorizedWorkspaces);
  const writableAuthDirs = normAuth.filter((w) => !w.readOnly).map((w) => w.path);
  const allAuthDirs = normAuth.map((w) => w.path);
  const outputFlags = new Set(['--output', '--contact-sheet', '--export-gif', '--export-srt']);
  const inputFlags = new Set(['--input', '--spec']);
  const allowedOutputRoots = [QUICK_CHATS_OUTPUTS_DIR, projectDir, ...writableAuthDirs].filter(Boolean);
  const allowedInputRoots = [ATTACHMENTS_DIR, QUICK_CHATS_OUTPUTS_DIR, projectDir, ...allAuthDirs, os.tmpdir()].filter(Boolean);

  for (let i = 3; i < tokens.length; i++) {
    const tok = tokens[i];
    const eqIdx = tok.indexOf('=');
    const flag = eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const hasInlineVal = eqIdx > 0;
    if (outputFlags.has(flag)) {
      const val = hasInlineVal ? tok.slice(eqIdx + 1) : tokens[++i];
      if (!val || isSensitivePath(val)) return false;
      const absOut = path.resolve(projectDir || APP_ROOT, val);
      if (!allowedOutputRoots.some((r) => isPathInsideDir(r, absOut))) return false;
    } else if (inputFlags.has(flag)) {
      const val = hasInlineVal ? tok.slice(eqIdx + 1) : tokens[++i];
      if (!val || isSensitivePath(val)) return false;
      const absIn = path.resolve(projectDir || APP_ROOT, val);
      if (!allowedInputRoots.some((r) => isPathInsideDir(r, absIn))) return false;
    }
  }
  return true;
}

function isSafeCreativeEngineCommand(command, projectDir = '', { readOnly = false, authorizedWorkspaces = [] } = {}) {
  const raw = String(command || '').trim();
  if (!raw || /&&|\|\||[;|`<>]|\$\(/.test(raw)) return false;
  const tokens = tokenizeCommandLine(raw);
  if (tokens[0] === '&') tokens.shift();
  if (tokens.length < 2) return false;
  const exeRaw = tokens[0].toLowerCase();
  const exeBase = path.basename(tokens[0]).toLowerCase();
  const norm = (p) => path.resolve(String(p || '')).toLowerCase();
  const normAuth = normalizeAuthorizedWorkspaces(authorizedWorkspaces);
  const writableAuthDirs = normAuth.filter((w) => !w.readOnly).map((w) => w.path);
  const allAuthDirs = normAuth.map((w) => w.path);
  const resolvedStudioDir = videoEngine.resolveStudioDir(projectDir, allAuthDirs) || path.dirname(STUDIO_SCRIPTS_DIR);
  const studioScriptsDir = resolvedStudioDir ? path.join(resolvedStudioDir, 'scripts') : STUDIO_SCRIPTS_DIR;
  const allowedOutRoots = [QUICK_CHATS_OUTPUTS_DIR, projectDir, resolvedStudioDir, ...writableAuthDirs].filter(Boolean);
  const allowedInRoots = [ATTACHMENTS_DIR, QUICK_CHATS_OUTPUTS_DIR, projectDir, resolvedStudioDir, ...allAuthDirs, os.tmpdir()].filter(Boolean);
  const resolveRelBase = projectDir || resolvedStudioDir || APP_ROOT;

  const checkOut = (val) => {
    if (!val || isSensitivePath(val)) return false;
    const abs = path.resolve(resolveRelBase, val);
    return allowedOutRoots.some((r) => isPathInsideDir(r, abs));
  };
  const checkIn = (val) => {
    if (!val || isSensitivePath(val)) return false;
    const abs = path.resolve(resolveRelBase, val);
    return allowedInRoots.some((r) => isPathInsideDir(r, abs));
  };
  const resolveScriptToken = (tok) => {
    if (!tok) return '';
    if (path.isAbsolute(tok)) return path.resolve(tok);
    if (projectDir) {
      const fromProj = path.resolve(projectDir, tok);
      if (fs.existsSync(fromProj)) return fromProj;
    }
    if (resolvedStudioDir) {
      const fromStudio = path.resolve(resolvedStudioDir, tok);
      if (fs.existsSync(fromStudio)) return fromStudio;
    }
    return path.resolve(projectDir || resolvedStudioDir || APP_ROOT, tok);
  };
  const parseFlagAt = (toks, idx) => {
    const tok = toks[idx] || '';
    const eqIdx = tok.indexOf('=');
    if (eqIdx > 0 && tok.startsWith('-')) {
      return { flag: tok.slice(0, eqIdx), val: tok.slice(eqIdx + 1), consumedNext: false };
    }
    return { flag: tok, val: toks[idx + 1], consumedNext: true };
  };

  // 1. M:\VIDEO PRODUCTION STUDIO\scripts\* helper scripts OR workspace-local Python render/assembly scripts
  if (norm(tokens[0]) === norm(DOC_VENV_PYTHON) && tokens[1]) {
    const scResolved = resolveScriptToken(tokens[1]);
    const scNorm = norm(scResolved);
    const vpsHelperNames = [
      'hardware_probe.py', 'qa_inspector.py', 'studio_engine.py',
      'asset_acquire.py', 'matte_and_depth.py', 'tts_align.py',
      'audio_master.py', 'color_lut.py', 'delivery_packager.py',
      'media_analyze.py', 'context_intake.py', 'project_state.py',
      'video_worker.py', 'voice_profile.py', 'motion_scene_builder.py',
      'blender_fast_utils.py'
    ];
    const allowedStudioScripts = new Set();
    for (const hName of vpsHelperNames) {
      allowedStudioScripts.add(norm(path.join(studioScriptsDir, hName)));
      allowedStudioScripts.add(norm(path.join(STUDIO_SCRIPTS_DIR, hName)));
    }
    const isWorkspaceRenderScript =
      !readOnly &&
      /\.py$/i.test(scResolved) &&
      !isSensitivePath(scResolved) &&
      [
        path.join(resolvedStudioDir, 'outputs'),
        path.join(resolvedStudioDir, 'projects'),
        projectDir ? path.join(projectDir, 'outputs') : '',
        projectDir ? path.join(projectDir, 'projects') : '',
        QUICK_CHATS_OUTPUTS_DIR
      ].filter(Boolean).some((root) => isPathInsideDir(root, scResolved));
    if (allowedStudioScripts.has(scNorm) || isWorkspaceRenderScript) {
      const sub = String(tokens[2] || '').toLowerCase();
      const writeSubs = new Set([
        'render', 'polish', 'auto-cut', 'blender', 'manim', 'remotion', 'otio-export',
        'edit', 'tts', 'transcribe', 'acquire', 'project', 'mix-audio', 'matte', 'grade',
        'color-lut', 'render-html', 'export-platform', 'deliver', 'rebuild-catalog', 'voice'
      ]);
      if (readOnly && allowedStudioScripts.has(scNorm) && writeSubs.has(sub)) return false;
      const outFlags = new Set([
        '--output', '-o', '--out-dir', '--contact-sheet', '--export-gif',
        '--report', '--blend-out', '--export-glb', '--filmstrip-out', '--filmstrip-dir'
      ]);
      const inFlags = new Set([
        '--script', '--input', '--spec', '--lut', '--props', '--music', '--vo', '--sfx',
        '--reference', '--subtitles', '--text-file', '--depth', '--model-path', '--input-json', '--bundle'
      ]);
      for (let i = 2; i < tokens.length; i++) {
        const { flag, val, consumedNext } = parseFlagAt(tokens, i);
        if (outFlags.has(flag)) {
          if (!checkOut(val)) return false;
          if (consumedNext) i++;
        } else if (inFlags.has(flag)) {
          if (!checkIn(val)) return false;
          if (consumedNext) i++;
        }
      }
      return true;
    }
    return false;
  }

  // 2. Manim inside isolated .gravity-runtime/manim-venv
  const manimExe = path.join(MANIM_VENV_DIR, process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'manim.exe' : 'manim');
  if (norm(tokens[0]) === norm(manimExe)) {
    if (readOnly) return false;
    const positional = [];
    for (let i = 1; i < tokens.length; i++) {
      const { flag, val, consumedNext } = parseFlagAt(tokens, i);
      if (['--media_dir', '-o', '--output_file'].includes(flag)) {
        if (!val || isSensitivePath(val)) return false;
        // -o / --output_file may be a filename inside --media_dir OR a path; reject any traversal/out-of-workspace path
        if (flag === '--media_dir' || path.isAbsolute(val) || /[\\/]/.test(val) || val.includes('..')) {
          if (!checkOut(val)) return false;
        }
        if (consumedNext) i++;
      } else if (!tokens[i].startsWith('-')) {
        positional.push(tokens[i]);
      }
    }
    // First positional arg for manim is the Python scene script
    if (positional[0] && /\.py$/i.test(positional[0])) {
      const pyScript = resolveScriptToken(positional[0]);
      if (!checkIn(pyScript)) return false;
    }
    return true;
  }

  // 3. Blender headless (--background --python ...)
  if (exeBase === 'blender.exe' || exeBase === 'blender') {
    if (readOnly) return false;
    if (!tokens.some((t) => t === '--background' || t === '-b')) return false;
    for (let i = 1; i < tokens.length; i++) {
      const { flag, val, consumedNext } = parseFlagAt(tokens, i);
      if (flag === '--python' || flag === '-P') {
        if (!val) return false;
        const pyAbs = resolveScriptToken(val);
        if (!checkIn(pyAbs)) return false;
        if (consumedNext) i++;
      } else if (flag === '--output' || flag === '-o' || flag === '--blend-out' || flag === '--export-glb') {
        if (!checkOut(val)) return false;
        if (consumedNext) i++;
      }
    }
    return true;
  }

  // 4. Remotion CLI inside shared runtime or project engines/remotion-studio
  if (
    exeBase === 'remotion.cmd' ||
    exeBase === 'remotion' ||
    ((exeBase === 'npx' || exeBase === 'npx.cmd') && String(tokens[1] || '').toLowerCase() === 'remotion')
  ) {
    if (readOnly) return false;
    const subIdx = exeRaw.includes('npx') ? 2 : 1;
    const sub = String(tokens[subIdx] || '').toLowerCase();
    if (!['render', 'still', 'compositions', 'browser'].includes(sub)) return false;
    if ((sub === 'render' || sub === 'still') && tokens[subIdx + 3] && !tokens[subIdx + 3].startsWith('-')) {
      if (!checkOut(tokens[subIdx + 3])) return false;
    }
    for (let i = subIdx + 1; i < tokens.length; i++) {
      const { flag, val, consumedNext } = parseFlagAt(tokens, i);
      if (flag === '--props' && val && (val.endsWith('.json') || /[\\/]/.test(val))) {
        if (!checkIn(val)) return false;
        if (consumedNext) i++;
      }
    }
    return true;
  }

  // 5. Safe FFprobe (read-only/write) & FFmpeg (write-only, all inputs checkIn, final output checkOut)
  if (exeBase === 'ffprobe.exe' || exeBase === 'ffprobe') {
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (!t || t.startsWith('-')) continue;
      if (path.isAbsolute(t) || /\.(mp4|mov|mkv|webm|avi|wav|mp3|m4a|jpg|jpeg|png|webp|ass|srt|vtt)$/i.test(t) || (/[\\/]/.test(t) && !/^\d+\/\d+$/.test(t))) {
        if (!checkIn(t)) return false;
      }
    }
    return true;
  }
  if (exeBase === 'ffmpeg.exe' || exeBase === 'ffmpeg') {
    if (readOnly) return false;
    const outArg = tokens[tokens.length - 1];
    if (!outArg || outArg.startsWith('-')) return false;
    const isNullSink = outArg === '-' || /^nul$/i.test(outArg);
    if (!isNullSink && !checkOut(outArg)) return false;
    for (let i = 1; i < tokens.length - 1; i++) {
      if (tokens[i] === '-i' && tokens[i + 1]) {
        const inp = tokens[i + 1];
        const prevFmt = (i >= 2 && tokens[i - 2] === '-f') ? String(tokens[i - 1] || '').toLowerCase() : '';
        if (prevFmt === 'lavfi' || inp === 'pipe:0') { i++; continue; }
        if (!checkIn(inp)) return false;
        i++;
      }
    }
    return true;
  }

  return false;
}

const CATASTROPHIC_COMMAND_RX =
  /\b(?:rm\s+-rf\s+(?:\/|~|[a-z]:\\|\.\.)(?=$|[\s"';|&])|format\s+[a-z]:|mkfs\b|del\s+\/s\s+\/q\s+[a-z]:\\|rmdir\s+\/s\s+\/q\s+[a-z]:\\|diskpart\b|reg\s+delete\s+hklm)/i;

const EXFIL_COMMAND_RX =
  /\b(?:curl|wget|invoke-webrequest|iwr)\b[\s\S]{0,160}(?:API[_-]?KEY|GEMINI_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY|OPENROUTER_API_KEY|GITHUB_PERSONAL_ACCESS_TOKEN|SUPABASE_ACCESS_TOKEN|VERCEL_TOKEN|vault\.json)/i;

const IRREVERSIBLE_RX =
  /\b(?:rm\s+-rf|remove-item.*-recurse|rmdir\s+\/s|del\s+\/s|git\s+push\s+(?:--force|-f\b)|git\s+reset\s+--hard|git\s+clean\s+-fd|drop\s+table|drop\s+database|truncate\s+table|delete\s+from\s+\w+\s*(?:;|$))/i;

const DEPLOY_CMD_RX =
  /\b(?:vercel\s+(?:--prod|deploy|promote)|netlify\s+deploy|wrangler\s+(?:deploy|publish)|npm\s+publish|firebase\s+deploy|supabase\s+db\s+(?:push|reset)|fly\s+deploy|kubectl\s+(?:apply|delete)|terraform\s+(?:apply|destroy))\b/i;

const SAFE_TERMINAL_RX =
  /^\s*(?:npm(?:\.cmd)?\s+(?:run\s+(?:verify|test|test:suite|typecheck|check|build|lint)|test)|node\s+-v|node\s+--version|node\s+check\.mjs|node\s+scripts\/run_regression_suite\.mjs(?:\s+--quick)?|git\s+(?:status|diff|log|branch|rev-parse)(?:\s+[^;&|`$()<>]*)?|git\s+remote(?:\s+-v)?|gh\s+auth\s+status|gh\s+repo\s+view\s+[\w./-]+(?:\s+--json\s+[\w,]+)?|tsc(?:\.cmd)?\s+--noEmit|ls|dir|pwd)\s*$/i;

function isSensitivePath(targetPath) {
  const norm = String(targetPath || '').replace(/\\/g, '/').toLowerCase();
  if (!norm) return false;
  if (/(?:^|\/)\.git(?:\/|$)/.test(norm)) return true;
  if (/(?:^|\/)\.env(?:\.(?!example$|template$)[^/]+)?$/.test(norm)) return true;
  if (/\.vault\.json$|gemini-keys\.vault\.json$/.test(norm)) return true;
  if (/(?:^|\/)(?:id_rsa|id_ed25519|\.npmrc|\.netrc|credentials\.json|service-account[^/]*\.json)$/.test(norm)) return true;
  if (/\.(?:pem|key|pfx|p12|jks)$/.test(norm)) return true;
  return false;
}

function isOutsideWorkspace(projectDir, targetPath) {
  if (!projectDir || !targetPath) return false;
  const raw = String(targetPath).trim();
  if (!raw || /^[a-z]+:\/\//i.test(raw)) return false;
  try {
    const root = path.resolve(projectDir);
    const resolved = path.resolve(root, raw);
    const rel = path.relative(root, resolved);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function extractTargetAndCommand(permission) {
  const meta = permission?.metadata && typeof permission.metadata === 'object' ? permission.metadata : {};
  const patterns = Array.isArray(permission?.pattern)
    ? permission.pattern.map(String)
    : permission?.pattern
      ? [String(permission.pattern)]
      : [];
  const command = String(meta.command || permission?.command || (String(permission?.type || '').toLowerCase() === 'bash' ? patterns.join(' ') : '')).trim();
  const target = String(meta.filePath || meta.path || patterns[0] || '').trim();
  return { target, command, patterns };
}

function classifyAction(permOrTool) {
  const type = String(permOrTool?.type || permOrTool?.name || '').toLowerCase();
  const title = String(permOrTool?.title || '').toLowerCase();
  const { command } = extractTargetAndCommand(permOrTool);
  const hay = `${type} ${title} ${command}`;

  if (IRREVERSIBLE_RX.test(hay) || CATASTROPHIC_COMMAND_RX.test(hay)) return 'irreversible';
  if (DEPLOY_CMD_RX.test(command || hay) || /\bdeploy\b/.test(type)) return 'deploy';
  if (/delete|remove|unlink|rmdir/.test(type) || /\b(?:delete|remove)\b/.test(title)) return 'delete';
  if (/read|cat|view/.test(type) || /^(?:read|read_file)$/.test(type)) return 'read';
  if (/glob|grep|search|list|find|ls/.test(type)) return 'search';
  if (/create|write/.test(type) && !/overwrite/.test(title)) return 'create';
  if (/edit|patch|update|replace/.test(type)) return 'edit';
  if (/browser|playwright|navigate|click|webview|page/.test(type)) return 'browser';
  if (/bash|shell|terminal|exec|command|run_project_verification/.test(type)) return 'terminal';
  if (/mcp|external|http|fetch|github|vercel|supabase|postgres/.test(type)) return 'external';
  return 'external';
}

function loadWorkspacePermissionRules(projectDir) {
  if (!projectDir) return null;
  const rulesPath = path.join(projectDir, '.agents', 'permissions.json');
  try {
    if (!fs.existsSync(rulesPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    return {
      deny: Array.isArray(parsed?.deny) ? parsed.deny.map(String) : [],
      ask: Array.isArray(parsed?.ask) ? parsed.ask.map(String) : [],
      allow: Array.isArray(parsed?.allow) ? parsed.allow.map(String) : []
    };
  } catch {
    return null;
  }
}

function mapExpressionAction(rawAction) {
  const a = String(rawAction || '').trim().toLowerCase();
  if (a === 'command' || a === 'bash' || a === 'shell' || a === 'exec' || a === 'run_command') return 'terminal';
  if (a === 'file' || a === 'write' || a === 'patch' || a === 'edit_file') return 'edit';
  if (a === 'view' || a === 'read_file') return 'read';
  return a;
}

function globTest(pattern, value) {
  const rx = new RegExp(
    String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'),
    'i'
  );
  return rx.test(String(value || ''));
}

function ruleMatches(pattern, category, target, command) {
  const p = String(pattern || '').trim();
  if (!p) return false;
  const pLower = p.toLowerCase();
  if (pLower === '*' || pLower === category) return true;

  // Support Antigravity action(target) syntax, e.g. "command(git push)", "edit(src/*)", "read(*.key)"
  const exprMatch = p.match(/^([a-z_]+)\((.+)\)$/i);
  if (exprMatch) {
    const mappedCat = mapExpressionAction(exprMatch[1]);
    const exprTarget = exprMatch[2].trim();
    const catOk =
      mappedCat === '*' ||
      mappedCat === category ||
      (mappedCat === 'edit' && category === 'create');
    if (!catOk) return false;
    if (exprTarget === '*') return true;
    const normTarget = String(target || '').replace(/\\/g, '/');
    const normCmd = String(command || '');
    return globTest(exprTarget, normTarget) || globTest(exprTarget, normCmd) || normTarget.toLowerCase().includes(exprTarget.toLowerCase()) || normCmd.toLowerCase().includes(exprTarget.toLowerCase());
  }

  const hay = `${category}:${target} ${command}`.toLowerCase();
  if (pLower.includes('*')) {
    return globTest(pLower, hay) || globTest(pLower, target) || globTest(pLower, command);
  }
  return hay.includes(pLower);
}

function extractShellPaths(command) {
  const cmd = String(command || '').trim();
  if (!cmd) return [];
  const found = new Set();
  // Quoted or unquoted Windows drive paths (e.g. C:\foo\bar, M:/DoZY)
  const winRx = /(?:"([A-Za-z]:[\\/][^"]+)"|'([A-Za-z]:[\\/][^']+)'|(?<=[\s=])([A-Za-z]:[\\/][^\s"'|;&<>]+))/g;
  let m;
  while ((m = winRx.exec(cmd)) !== null) {
    const p = (m[1] || m[2] || m[3] || '').trim();
    if (p) found.add(p);
  }
  // Parent traversal segments (e.g. ../other-repo or ..\secret)
  const travRx = /(?:^|[\s"'=])((?:\.\.[\\/])+[^\s"'|;&<>]*)/g;
  while ((m = travRx.exec(cmd)) !== null) {
    const p = (m[1] || '').trim();
    if (p) found.add(p);
  }
  return Array.from(found);
}

const MUTATING_SHELL_RX =
  /\b(?:rm|del|erase|rmdir|rd|move|mv|copy|cp|xcopy|robocopy|remove-item|set-content|add-content|out-file|new-item|git\s+(?:clone|checkout|reset|clean|push|commit|init)|mkdir|md|touch|sed\s+-i)\b/i;

function normalizeAuthorizedWorkspaces(authorizedWorkspaces = []) {
  if (!Array.isArray(authorizedWorkspaces)) return [];
  return authorizedWorkspaces
    .map((entry) => {
      if (!entry) return null;
      if (typeof entry === 'string') {
        const clean = entry.trim();
        return clean ? { path: clean, readOnly: false } : null;
      }
      if (typeof entry === 'object' && entry.path) {
        return {
          path: String(entry.path).trim(),
          readOnly: entry.readOnly === true || entry.access === 'read-only',
          name: entry.name ? String(entry.name) : undefined
        };
      }
      return null;
    })
    .filter(Boolean);
}

function resolveRealSafe(p) {
  const abs = path.resolve(String(p || ''));
  try {
    if (fs.existsSync(abs)) return fs.realpathSync(abs);
  } catch {}
  return abs;
}

function validateWorkspaceBoundary({ activeWorkspaceDir, requestedPath, authorizedWorkspaces = [] } = {}) {
  if (!activeWorkspaceDir) {
    return { allowed: false, reason: 'No authorized active workspace is set.' };
  }
  if (!requestedPath) {
    return { allowed: false, reason: 'No target path provided.' };
  }
  if (isSensitivePath(requestedPath)) {
    return { allowed: false, reason: `Sensitive path blocked: ${requestedPath}` };
  }
  const absCandidate = path.isAbsolute(String(requestedPath))
    ? path.resolve(String(requestedPath))
    : path.resolve(activeWorkspaceDir, String(requestedPath));
  const realCandidate = resolveRealSafe(absCandidate);
  const realActive = resolveRealSafe(activeWorkspaceDir);

  if (isPathInsideDir(realActive, realCandidate)) {
    return { allowed: true, scope: 'active', workspaceRoot: activeWorkspaceDir, readOnly: false };
  }
  const normAuth = normalizeAuthorizedWorkspaces(authorizedWorkspaces);
  for (const ws of normAuth) {
    const realRoot = resolveRealSafe(ws.path);
    if (isPathInsideDir(realRoot, realCandidate)) {
      return {
        allowed: true,
        scope: 'authorized_secondary',
        workspaceRoot: ws.path,
        readOnly: Boolean(ws.readOnly)
      };
    }
  }
  return {
    allowed: false,
    reason: `Path is outside the authorized workspace boundary: ${requestedPath}`
  };
}

function mergeWorkspacePermissionRules(projectDirs = []) {
  const merged = { allow: [], ask: [], deny: [] };
  let foundAny = false;
  for (const dir of projectDirs) {
    const r = loadWorkspacePermissionRules(dir);
    if (!r) continue;
    foundAny = true;
    merged.allow.push(...(r.allow || []));
    merged.ask.push(...(r.ask || []));
    merged.deny.push(...(r.deny || []));
  }
  return foundAny ? merged : null;
}

/**
 * Evaluates a permission request using strict Deny > Ask > Allow precedence.
 * Supports primary + authorized secondary workspaces (read-write or read-only).
 * Workspace rules can tighten permissions or allow safe non-sensitive actions,
 * but can NEVER override built-in Deny, read-only locks, or Irreversible safeguards.
 */
function evaluatePermission({
  permission,
  preset = 'auto',
  projectDir = '',
  authorizedWorkspaces = [],
  workspaceRules = undefined,
  readOnly = false
} = {}) {
  const { target, command, patterns } = extractTargetAndCommand(permission);
  const category = classifyAction(permission);
  const combinedHay = `${permission?.title || ''} ${patterns.join(' ')} ${command}`;
  const normAuth = normalizeAuthorizedWorkspaces(authorizedWorkspaces);
  const writableAuthDirs = normAuth.filter((w) => !w.readOnly).map((w) => w.path);
  const isMutatingCategory = ['create', 'edit', 'delete', 'deploy', 'irreversible'].includes(category);

  // 0. Hard Read-Only Session Enforcement (cannot be overridden by Turbo or workspace allow rules)
  if (readOnly && isMutatingCategory) {
    return {
      decision: 'deny',
      category,
      reason: `Blocked ${category} action because this turn is strictly read-only.`
    };
  }

  // 1. Hard Built-In DENY (cannot be overridden by Turbo or workspace allow rules)
  if (CATASTROPHIC_COMMAND_RX.test(command || combinedHay)) {
    return { decision: 'deny', category: 'irreversible', reason: 'Blocked catastrophic system command.' };
  }
  if (EXFIL_COMMAND_RX.test(command || combinedHay)) {
    return { decision: 'deny', category: 'external', reason: 'Blocked potential credential exfiltration command.' };
  }
  const allTargets = [target, ...patterns].filter(Boolean);
  for (const t of allTargets) {
    if (category !== 'terminal' && category !== 'browser' && isSensitivePath(t)) {
      return { decision: 'deny', category, reason: `Blocked access to sensitive path: ${t}` };
    }
    const isStagedAttachmentRead = category === 'read' && isPathInsideDir(ATTACHMENTS_DIR, path.resolve(projectDir || APP_ROOT, t));
    if (category !== 'terminal' && category !== 'browser' && category !== 'external' && !isStagedAttachmentRead) {
      const boundary = validateWorkspaceBoundary({
        activeWorkspaceDir: projectDir,
        requestedPath: t,
        authorizedWorkspaces: normAuth
      });
      if (!boundary.allowed) {
        return { decision: 'deny', category, reason: `Blocked path outside active/attached project folder: ${t}` };
      }
      if (boundary.readOnly && isMutatingCategory) {
        return {
          decision: 'deny',
          category,
          reason: `Blocked ${category} action inside read-only attached workspace: ${t}`
        };
      }
    }
  }
  const safeDocWorkerCmd = category === 'terminal' && isSafeGravityDocWorkerCommand(command, projectDir, { readOnly, authorizedWorkspaces: normAuth });
  const safeVideoWorkerCmd = category === 'terminal' && isSafeGravityVideoWorkerCommand(command, projectDir, { readOnly, authorizedWorkspaces: normAuth });
  const safeCreativeEngineCmd = category === 'terminal' && isSafeCreativeEngineCommand(command, projectDir, { readOnly, authorizedWorkspaces: normAuth });
  const safeLocalWorkerCmd = safeDocWorkerCmd || safeVideoWorkerCmd || safeCreativeEngineCmd;
  if (category === 'terminal' && command && !safeLocalWorkerCmd && /(?:docWorker|videoWorker)\.py/i.test(command)) {
    const toks = tokenizeCommandLine(command);
    const outFlags = new Set(['--output', '--export-text', '--export-pdf', '--contact-sheet', '--export-gif', '--export-srt']);
    const allowedOutRoots = [QUICK_CHATS_OUTPUTS_DIR, projectDir, ...writableAuthDirs].filter(Boolean);
    for (let i = 0; i < toks.length; i++) {
      const eq = toks[i].indexOf('=');
      const fl = eq > 0 ? toks[i].slice(0, eq) : toks[i];
      if (outFlags.has(fl)) {
        const val = eq > 0 ? toks[i].slice(eq + 1) : toks[++i];
        if (!val || !allowedOutRoots.some((r) => isPathInsideDir(resolveRealSafe(r), resolveRealSafe(path.resolve(projectDir || APP_ROOT, val))))) {
          return { decision: 'deny', category: 'terminal', reason: `Blocked local worker output outside authorized workspace folder: ${val || '(missing)'}` };
        }
      }
    }
  }
  if (
    category === 'terminal' &&
    command &&
    /(?:^|[\s"'/\\=])(?:\.vault\.json|gemini-keys\.vault\.json|\.env(?:\.(?!example\b|template\b)[^/\s"';|&]+)?)(?=$|[\s"';|&])/i.test(command)
  ) {
    return { decision: 'deny', category: 'terminal', reason: 'Blocked shell command referencing secret/vault file.' };
  }
  if (category === 'terminal' && command && projectDir && !safeLocalWorkerCmd) {
    const shellPaths = extractShellPaths(command);
    for (const sp of shellPaths) {
      if (isSensitivePath(sp)) {
        return { decision: 'deny', category: 'terminal', reason: `Blocked shell command targeting sensitive path: ${sp}` };
      }
      if (isPathInsideDir(ATTACHMENTS_DIR, path.resolve(projectDir || APP_ROOT, sp))) {
        const lowerCmd = String(command || '').toLowerCase();
        const quotedOrNorm = String(sp || '').toLowerCase();
        const mutatesAttachment =
          /\b(?:rm|del|erase|rmdir|rd|move|mv|remove-item|set-content|add-content|out-file|new-item|sed\s+-i)\b/i.test(command) ||
          new RegExp(`(?:-y\\s+|-o\\s+|--output(?:=|\\s+)|>\\s*)["']?${quotedOrNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(lowerCmd);
        if (mutatesAttachment) {
          return {
            decision: 'deny',
            category: 'terminal',
            reason: `Blocked modifying or deleting staged user attachment: ${sp}`
          };
        }
        continue;
      }
      const spBoundary = validateWorkspaceBoundary({
        activeWorkspaceDir: projectDir,
        requestedPath: sp,
        authorizedWorkspaces: normAuth
      });
      if (!spBoundary.allowed) {
        if (MUTATING_SHELL_RX.test(command)) {
          return {
            decision: 'deny',
            category: 'terminal',
            reason: `Blocked mutating command targeting path outside the active workspace: ${sp}`
          };
        }
        return {
          decision: 'ask',
          category: 'terminal',
          reason: `Command references a path outside the active workspace (${sp}) — requires explicit approval.`
        };
      }
      if (spBoundary.readOnly && MUTATING_SHELL_RX.test(command)) {
        return {
          decision: 'deny',
          category: 'terminal',
          reason: `Blocked mutating command targeting read-only attached workspace: ${sp}`
        };
      }
    }
  }

  // 1b. Hard Built-In Guard against destructive full-file `write` overwrites on existing code files
  const rawType = String(permission?.type || permission?.name || '').toLowerCase();
  const isFullFileWrite = /^write(?:_file)?$/.test(rawType) || (category === 'create' && /\bwrite\b/.test(rawType));
  const writeBoundary = isFullFileWrite && projectDir && target
    ? validateWorkspaceBoundary({ activeWorkspaceDir: projectDir, requestedPath: target, authorizedWorkspaces: normAuth })
    : null;
  if (isFullFileWrite && writeBoundary?.allowed && !writeBoundary.readOnly && isCodeFile(target)) {
    try {
      const absPath = path.resolve(writeBoundary.workspaceRoot || projectDir, target);
      if (fs.existsSync(absPath)) {
        const stat = fs.statSync(absPath);
        if (stat.isFile() && stat.size <= 2 * 1024 * 1024) {
          const existing = fs.readFileSync(absPath, 'utf8');
          const proposedContent =
            permission?.metadata && typeof permission.metadata.content === 'string'
              ? permission.metadata.content
              : permission?.input && typeof permission.input.content === 'string'
                ? permission.input.content
                : null;
          if (typeof proposedContent === 'string') {
            const check = inspectFileIntegrity(existing, proposedContent, target);
            if (!check.ok) {
              return {
                decision: 'deny',
                category: 'edit',
                reason: `Blocked destructive full-file overwrite: ${check.reasons.join('; ')}. Use targeted edit calls instead.`
              };
            }
          } else {
            const existingLines = existing.split(/\r?\n/).length;
            if (existingLines >= 150 && preset !== 'turbo') {
              return {
                decision: 'ask',
                category: 'edit',
                reason: `Full-file overwrite on large existing file (${existingLines} lines) requires explicit approval — use targeted edit instead.`
              };
            }
          }
        }
      }
    } catch {
      // Never block legitimate actions if stat/read fails unexpectedly
    }
  }

  // 2. Hard Built-In ASK for destructive / deploy / irreversible actions (even in Turbo!)
  if (category === 'irreversible' || category === 'deploy') {
    return {
      decision: 'ask',
      category,
      reason: category === 'deploy'
        ? 'Deployments and production releases always require explicit approval.'
        : 'Irreversible or destructive actions always require explicit approval.'
    };
  }

  // 3. Workspace rules (.agents/permissions.json) with strict Deny > Ask > Allow precedence across primary + linked workspaces
  const ruleDirs = [projectDir, ...normAuth.map((w) => w.path)].filter(Boolean);
  const rules = workspaceRules === undefined ? mergeWorkspacePermissionRules(ruleDirs) : workspaceRules;
  if (rules) {
    if (rules.deny.some((p) => ruleMatches(p, category, target, command))) {
      return { decision: 'deny', category, reason: 'Blocked by project .agents/permissions.json deny rule.' };
    }
    if (rules.ask.some((p) => ruleMatches(p, category, target, command))) {
      return { decision: 'ask', category, reason: 'Approval required by project .agents/permissions.json ask rule.' };
    }
    if (rules.allow.some((p) => ruleMatches(p, category, target, command))) {
      return { decision: 'allow', category, reason: 'Allowed by project .agents/permissions.json allow rule.' };
    }
  }

  // 4. Execution preset defaults
  const normalizedPreset = ['review', 'auto', 'turbo'].includes(preset) ? preset : 'auto';
  if (category === 'read' || category === 'search') {
    return { decision: 'allow', category, reason: 'Safe read-only workspace inspection.' };
  }

  if (normalizedPreset === 'review') {
    return { decision: 'ask', category, reason: 'Request Review mode asks before edits, commands, or external actions.' };
  }

  if (normalizedPreset === 'auto') {
    if (category === 'create' || category === 'edit') {
      return { decision: 'allow', category, reason: 'Auto mode allows safe edits inside the active workspace.' };
    }
    if (category === 'terminal' && safeLocalWorkerCmd) {
      return { decision: 'allow', category: 'terminal', reason: safeVideoWorkerCmd ? 'Allowed Gravity Studio local video engine within authorized output folder.' : 'Allowed Gravity Studio local document/OCR worker within authorized output folder.' };
    }
    if (category === 'terminal' && SAFE_TERMINAL_RX.test(command)) {
      return { decision: 'allow', category, reason: 'Auto mode allows safe verification and read-only commands.' };
    }
    return { decision: 'ask', category, reason: `Auto mode asks before ${category} actions.` };
  }

  // Turbo: automates safe edits, non-destructive terminal & browser inside workspace
  if (category === 'terminal' && safeLocalWorkerCmd) {
    return { decision: 'allow', category: 'terminal', reason: safeVideoWorkerCmd ? 'Allowed Gravity Studio local video engine within authorized output folder.' : 'Allowed Gravity Studio local document/OCR worker within authorized output folder.' };
  }
  if (category === 'create' || category === 'edit' || category === 'terminal' || category === 'browser') {
    return { decision: 'allow', category, reason: 'Turbo mode allows non-destructive workspace actions.' };
  }
  return { decision: 'ask', category, reason: `Turbo mode still asks before ${category} actions.` };
}

module.exports = {
  classifyAction,
  evaluatePermission,
  loadWorkspacePermissionRules,
  isSensitivePath,
  isOutsideWorkspace,
  extractShellPaths,
  validateWorkspaceBoundary,
  normalizeAuthorizedWorkspaces,
  mergeWorkspacePermissionRules,
  isSafeGravityDocWorkerCommand,
  isSafeGravityVideoWorkerCommand,
  isSafeCreativeEngineCommand,
  tokenizeCommandLine,
  DOC_VENV_PYTHON,
  DOC_WORKER_SCRIPT,
  VIDEO_WORKER_SCRIPT,
  MANIM_VENV_DIR,
  NODE_VIDEO_STUDIO_DIR,
  ATTACHMENTS_DIR,
  QUICK_CHATS_OUTPUTS_DIR
};
