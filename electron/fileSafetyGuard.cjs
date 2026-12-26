'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const CODE_EXTENSIONS = new Set([
  '.py', '.js', '.jsx', '.ts', '.tsx', '.cjs', '.mjs',
  '.go', '.rs', '.java', '.kt', '.cs', '.cpp', '.c',
  '.h', '.hpp', '.rb', '.php', '.swift', '.vue', '.svelte',
  '.css', '.scss', '.html'
]);

const IMPORT_EXTS = new Set(['.py', '.js', '.jsx', '.ts', '.tsx', '.cjs', '.mjs']);

const IGNORED_DIRS = new Set([
  'dist', 'build', 'node_modules', '.git', '.venv', 'venv',
  '__pycache__', '.pytest_cache', '.next', '.turbo', '.vercel',
  'out', 'coverage', 'target', '.gravity-worktrees', '.gravity-artifacts',
  '.spiral-backups'
]);

const MASS_DELETION_PROMPT_RX =
  /\b(?:delete|remove|strip|clear|wipe|empty|truncate|drop|trim\s+down|minify|start\s+(?:from\s+scratch|over)|(?:rewrite|replace)\s+(?:the\s+)?(?:entire|whole|full)\s+file|split\s+(?:into|out))\b/i;

const IMPORT_LINE_RX =
  /^\s*(?:import\s+|from\s+\S+\s+import\s+|const\s+.*=\s*require\(|let\s+.*=\s*require\(|var\s+.*=\s*require\(|require\(|#include\s+|using\s+)/;

const TOP_LEVEL_SYMBOL_RX =
  /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:class|def|function|interface|type|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/;

const MAX_SNAPSHOT_FILES = 40;
const MAX_SNAPSHOT_FILE_BYTES = 512 * 1024;
const MAX_SNAPSHOT_TOTAL_BYTES = 6 * 1024 * 1024;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;

function execGit(args, cwd) {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd, windowsHide: true, timeout: 15000, maxBuffer: GIT_MAX_BUFFER },
      (err, stdout, stderr) => {
        if (err) resolve({ ok: false, out: '', err: String(stderr || err.message || '').trim() });
        else resolve({ ok: true, out: String(stdout || ''), err: '' });
      }
    );
  });
}

function normalizeRelPath(projectDir, targetPath) {
  if (!projectDir || !targetPath) return null;
  try {
    const root = path.resolve(projectDir);
    const resolved = path.resolve(root, String(targetPath).trim());
    const rel = path.relative(root, resolved);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      return null;
    }
    return rel.replace(/\\/g, '/');
  } catch {
    return null;
  }
}

function isCodeFile(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').trim();
  if (!norm) return false;
  const parts = norm.split('/').filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    if (IGNORED_DIRS.has(parts[i].toLowerCase())) return false;
  }
  const ext = path.extname(parts[parts.length - 1] || '').toLowerCase();
  return CODE_EXTENSIONS.has(ext);
}

function isIntentionalMassDeletionPrompt(userPrompt) {
  return MASS_DELETION_PROMPT_RX.test(String(userPrompt || ''));
}

function analyzeSourceMetrics(text, ext = '') {
  const raw = String(text ?? '');
  if (!raw) {
    return { lines: 0, chars: 0, importCount: 0, topLevelSymbols: [] };
  }
  const splitLines = raw.split(/\r?\n/);
  let importCount = 0;
  const topLevelSymbols = [];
  const lowerExt = String(ext || '').toLowerCase();

  for (const line of splitLines) {
    if (IMPORT_LINE_RX.test(line)) importCount += 1;
    if (line.length > 0 && line[0] !== ' ' && line[0] !== '\t') {
      const m = line.match(TOP_LEVEL_SYMBOL_RX);
      if (m && m[1]) {
        // Avoid matching prose in CSS/HTML
        if (!['.css', '.scss', '.html'].includes(lowerExt)) {
          topLevelSymbols.push(m[1]);
        }
      }
    }
  }

  return {
    lines: splitLines.length,
    chars: raw.length,
    importCount,
    topLevelSymbols
  };
}

function parseStatusRelPaths(statusOutput) {
  const out = [];
  const lines = String(statusOutput || '').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    if (line.length < 4) continue;
    const code = line.slice(0, 2);
    let rawPath = line.slice(3).trim();
    if (rawPath.includes(' -> ')) rawPath = rawPath.split(' -> ').pop().trim();
    if (rawPath.startsWith('"') && rawPath.endsWith('"')) {
      rawPath = rawPath.slice(1, -1);
    }
    out.push({ code, relPath: rawPath.replace(/\\/g, '/') });
  }
  return out;
}

async function captureTurnBaseline(projectDir, candidateRelPaths = []) {
  const resolvedRoot = projectDir ? path.resolve(projectDir) : '';
  const files = new Map();
  if (!resolvedRoot || !fs.existsSync(resolvedRoot)) {
    return {
      projectDir: resolvedRoot,
      isGit: false,
      preHeadRef: null,
      preStashRef: null,
      files,
      createdAt: Date.now()
    };
  }

  const realOrResolved = (p) => {
    try {
      return fs.realpathSync(p).toLowerCase();
    } catch {
      return path.resolve(p).toLowerCase();
    }
  };
  const topRes = await execGit(['rev-parse', '--show-toplevel'], resolvedRoot);
  const hasOwnGitRoot =
    topRes.ok &&
    topRes.out.trim() &&
    realOrResolved(topRes.out.trim()) === realOrResolved(resolvedRoot);

  let isGit = false;
  let preHeadRef = null;
  let preStashRef = null;
  const untrackedCodePaths = [];

  if (hasOwnGitRoot) {
    const headRes = await execGit(['rev-parse', 'HEAD'], resolvedRoot);
    if (headRes.ok && headRes.out.trim()) {
      preHeadRef = headRes.out.trim();
      isGit = true;
    }

    if (isGit) {
      const statusRes = await execGit(['status', '--short'], resolvedRoot);
      if (statusRes.ok && statusRes.out.trim()) {
        // Captures exact dirty working tree (staged + unstaged) WITHOUT modifying working tree or stash list
        const stashRes = await execGit(['stash', 'create', 'gravity-pre-turn'], resolvedRoot);
        if (stashRes.ok && stashRes.out.trim()) preStashRef = stashRes.out.trim();

        for (const entry of parseStatusRelPaths(statusRes.out)) {
          if (entry.code === '??' && isCodeFile(entry.relPath)) {
            untrackedCodePaths.push(entry.relPath);
          }
        }
      }
    }
  }

  // Snapshot untracked code files (Git) OR candidate code files (non-Git or fallback)
  let totalBytes = 0;
  const snapshotOne = (rawRel) => {
    if (files.size >= MAX_SNAPSHOT_FILES || totalBytes >= MAX_SNAPSHOT_TOTAL_BYTES) return;
    const norm = normalizeRelPath(resolvedRoot, rawRel);
    if (!norm || files.has(norm) || !isCodeFile(norm)) return;
    const abs = path.resolve(resolvedRoot, norm);
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > MAX_SNAPSHOT_FILE_BYTES) return;
      if (totalBytes + stat.size > MAX_SNAPSHOT_TOTAL_BYTES) return;
      const content = fs.readFileSync(abs, 'utf8');
      if (content.includes('\u0000')) return;
      totalBytes += Buffer.byteLength(content, 'utf8');
      files.set(norm, {
        content,
        metrics: analyzeSourceMetrics(content, path.extname(norm))
      });
    } catch {}
  };

  for (const rel of untrackedCodePaths) snapshotOne(rel);
  if (!isGit) {
    for (const rel of Array.isArray(candidateRelPaths) ? candidateRelPaths : []) {
      snapshotOne(rel);
    }
    // Also discover top-level & shallow code files in non-Git workspaces so edits stay protected
    if (files.size < MAX_SNAPSHOT_FILES) {
      const queue = [{ dir: resolvedRoot, depth: 0 }];
      while (queue.length > 0 && files.size < MAX_SNAPSHOT_FILES && totalBytes < MAX_SNAPSHOT_TOTAL_BYTES) {
        const { dir, depth } = queue.shift();
        if (depth > 4) continue;
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
          if (files.size >= MAX_SNAPSHOT_FILES || totalBytes >= MAX_SNAPSHOT_TOTAL_BYTES) break;
          if (e.isDirectory()) {
            if (!IGNORED_DIRS.has(e.name.toLowerCase())) {
              queue.push({ dir: path.join(dir, e.name), depth: depth + 1 });
            }
          } else if (e.isFile()) {
            const rel = path.relative(resolvedRoot, path.join(dir, e.name)).replace(/\\/g, '/');
            if (isCodeFile(rel)) snapshotOne(rel);
          }
        }
      }
    }
  } else {
    // For Git repos, also snapshot any explicitly passed candidate files only if they aren't tracked
    for (const rel of Array.isArray(candidateRelPaths) ? candidateRelPaths : []) {
      const norm = normalizeRelPath(resolvedRoot, rel);
      if (!norm || files.has(norm) || !isCodeFile(norm)) continue;
      if (untrackedCodePaths.includes(norm)) snapshotOne(norm);
    }
  }

  return {
    projectDir: resolvedRoot,
    isGit,
    preHeadRef,
    preStashRef,
    files,
    createdAt: Date.now()
  };
}

async function getBaselineContent(baseline, relPath) {
  if (!baseline || !baseline.projectDir) return null;
  const norm = normalizeRelPath(baseline.projectDir, relPath);
  if (!norm) return null;

  if (baseline.files && baseline.files.has(norm)) {
    return baseline.files.get(norm).content;
  }

  if (baseline.isGit) {
    if (baseline.preStashRef) {
      const stashShow = await execGit(['show', `${baseline.preStashRef}:${norm}`], baseline.projectDir);
      if (stashShow.ok) return stashShow.out;
    }
    if (baseline.preHeadRef) {
      const headShow = await execGit(['show', `${baseline.preHeadRef}:${norm}`], baseline.projectDir);
      if (headShow.ok) return headShow.out;
    }
  }

  return null;
}

function inspectFileIntegrity(beforeContent, afterContent, relPath, { userPrompt = '' } = {}) {
  const norm = String(relPath || '').replace(/\\/g, '/');
  const ext = path.extname(norm).toLowerCase();
  const emptyMetrics = { lines: 0, chars: 0, importCount: 0, topLevelSymbols: [] };

  if (beforeContent == null || !isCodeFile(norm)) {
    return { ok: true, relPath: norm, before: emptyMetrics, after: emptyMetrics, reasons: [] };
  }
  if (isIntentionalMassDeletionPrompt(userPrompt)) {
    return {
      ok: true,
      relPath: norm,
      before: analyzeSourceMetrics(beforeContent, ext),
      after: analyzeSourceMetrics(afterContent, ext),
      reasons: []
    };
  }

  const before = analyzeSourceMetrics(beforeContent, ext);
  const after = analyzeSourceMetrics(afterContent, ext);
  const reasons = [];

  // 1. Catastrophic line truncation
  if (before.lines >= 80 && (before.lines - after.lines) >= 60 && (after.lines / before.lines) <= 0.55) {
    const pct = Math.round(((before.lines - after.lines) / before.lines) * 100);
    reasons.push(
      `File shrunk drastically from ${before.lines} to ${after.lines} lines (-${pct}%)`
    );
  }

  // 2. Complete import wipe
  if (IMPORT_EXTS.has(ext) && before.importCount >= 2 && after.importCount === 0 && after.lines >= 15) {
    reasons.push(
      `All ${before.importCount} import statements disappeared (0 remaining)`
    );
  }

  // 3. Massive top-level symbol loss
  if (
    before.topLevelSymbols.length >= 4 &&
    after.topLevelSymbols.length <= Math.floor(before.topLevelSymbols.length * 0.4) &&
    (before.lines - after.lines) >= 40
  ) {
    const lost = before.topLevelSymbols.filter((s) => !after.topLevelSymbols.includes(s)).slice(0, 6);
    reasons.push(
      `Top-level definitions dropped from ${before.topLevelSymbols.length} to ${after.topLevelSymbols.length}` +
      (lost.length ? ` (lost: ${lost.join(', ')})` : '')
    );
  }

  return {
    ok: reasons.length === 0,
    relPath: norm,
    before,
    after,
    reasons
  };
}

async function inspectFileOnDiskAgainstBaseline(projectDir, baseline, targetPath, { userPrompt = '' } = {}) {
  const norm = normalizeRelPath(projectDir, targetPath);
  if (!norm) return { ok: true, relPath: String(targetPath || ''), before: null, after: null, reasons: [] };
  if (!isCodeFile(norm)) return { ok: true, relPath: norm, before: null, after: null, reasons: [] };

  const beforeContent = await getBaselineContent(baseline, norm);
  if (beforeContent == null) {
    return { ok: true, relPath: norm, before: null, after: null, reasons: [] };
  }

  const abs = path.resolve(projectDir, norm);
  let afterContent = '';
  try {
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      afterContent = fs.readFileSync(abs, 'utf8');
    }
  } catch {
    return { ok: true, relPath: norm, before: null, after: null, reasons: [] };
  }

  return inspectFileIntegrity(beforeContent, afterContent, norm, { userPrompt });
}

async function restoreFileFromBaseline(projectDir, baseline, relPath) {
  const norm = normalizeRelPath(projectDir, relPath);
  if (!norm) return { ok: false, restored: false, relPath: String(relPath || ''), error: 'Path outside project directory' };

  const beforeContent = await getBaselineContent(baseline, norm);
  if (beforeContent === null) {
    return { ok: false, restored: false, relPath: norm, error: 'No baseline content found for file' };
  }

  const abs = path.resolve(projectDir, norm);
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, beforeContent, 'utf8');
    return {
      ok: true,
      restored: true,
      relPath: norm,
      restoredLines: beforeContent.split(/\r?\n/).length
    };
  } catch (err) {
    return { ok: false, restored: false, relPath: norm, error: err?.message || String(err) };
  }
}

async function auditChangedFilesAgainstBaseline(projectDir, baseline, changedRelPaths = [], { userPrompt = '', autoRestore = true } = {}) {
  const violations = [];
  const restoredFiles = [];
  if (!projectDir || !baseline) {
    return { ok: true, violations, restoredFiles, checkedCount: 0 };
  }

  const candidateSet = new Set();
  for (const raw of Array.isArray(changedRelPaths) ? changedRelPaths : []) {
    const norm = normalizeRelPath(projectDir, raw);
    if (norm && isCodeFile(norm)) candidateSet.add(norm);
  }

  if (baseline.isGit) {
    const statusRes = await execGit(['status', '--short'], projectDir);
    if (statusRes.ok && statusRes.out.trim()) {
      for (const entry of parseStatusRelPaths(statusRes.out)) {
        const norm = normalizeRelPath(projectDir, entry.relPath);
        if (norm && isCodeFile(norm)) candidateSet.add(norm);
      }
    }
  } else if (baseline.files) {
    for (const norm of baseline.files.keys()) {
      if (isCodeFile(norm)) candidateSet.add(norm);
    }
  }

  let checkedCount = 0;
  for (const norm of candidateSet) {
    const beforeContent = await getBaselineContent(baseline, norm);
    if (beforeContent == null) continue;

    const abs = path.resolve(projectDir, norm);
    let afterContent = '';
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        afterContent = fs.readFileSync(abs, 'utf8');
      } else {
        continue;
      }
    } catch {
      continue;
    }

    if (afterContent === beforeContent) continue;
    checkedCount += 1;

    const check = inspectFileIntegrity(beforeContent, afterContent, norm, { userPrompt });
    if (!check.ok) {
      let restored = false;
      if (autoRestore) {
        const r = await restoreFileFromBaseline(projectDir, baseline, norm);
        restored = Boolean(r.ok && r.restored);
        if (restored) restoredFiles.push(norm);
      }
      violations.push({
        relPath: norm,
        reasons: check.reasons,
        beforeLines: check.before.lines,
        afterLines: check.after.lines,
        restored
      });
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    restoredFiles,
    checkedCount
  };
}

async function captureMultiRootBaseline(workspaceDirs = [], relevantFilesByRoot = {}) {
  const roots = new Map();
  const unique = Array.from(new Set((Array.isArray(workspaceDirs) ? workspaceDirs : []).filter(Boolean).map((d) => path.resolve(d))));
  for (const dir of unique) {
    try {
      const b = await captureTurnBaseline(dir, relevantFilesByRoot[dir] || []);
      roots.set(dir.toLowerCase(), { root: dir, baseline: b });
    } catch {}
  }
  return { roots };
}

async function auditMultiRootAgainstBaseline(multiBaseline, opts = {}) {
  if (!multiBaseline?.roots) return { ok: true, violations: [], restoredFiles: [], checkedCount: 0 };
  const violations = [];
  const restoredFiles = [];
  let checkedCount = 0;
  for (const { root, baseline } of multiBaseline.roots.values()) {
    const res = await auditChangedFilesAgainstBaseline(root, baseline, opts.extraModifiedFiles || [], opts);
    checkedCount += res.checkedCount || 0;
    for (const v of res.violations || []) violations.push({ ...v, workspaceRoot: root });
    for (const rf of res.restoredFiles || []) restoredFiles.push(`${path.basename(root)}/${rf}`);
  }
  return {
    ok: violations.length === 0,
    violations,
    restoredFiles,
    checkedCount
  };
}

module.exports = {
  CODE_EXTENSIONS,
  isCodeFile,
  isIntentionalMassDeletionPrompt,
  analyzeSourceMetrics,
  captureMultiRootBaseline,
  auditMultiRootAgainstBaseline,
  captureTurnBaseline,
  getBaselineContent,
  inspectFileIntegrity,
  inspectFileOnDiskAgainstBaseline,
  restoreFileFromBaseline,
  auditChangedFilesAgainstBaseline
};
