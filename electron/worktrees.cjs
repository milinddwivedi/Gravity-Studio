const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const verifier = require('./verifier.cjs');
const { isSensitivePath } = require('./permissionPolicy.cjs');

function execGit(args, cwd) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) resolve({ ok: false, out: (stdout || stderr || err.message).trim() });
      else resolve({ ok: true, out: (stdout || '').trim() });
    });
  });
}

async function listWorktrees(projectDir) {
  if (!projectDir || !fs.existsSync(projectDir)) return [];
  const res = await execGit(['worktree', 'list', '--porcelain'], projectDir);
  if (!res.ok || !res.out) return [];

  const blocks = res.out.split(/\r?\n\r?\n/);
  const list = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split(/\r?\n/).filter(Boolean);
    const entry = { path: '', head: '', branch: 'detached', isMain: i === 0, isGravity: false };
    for (const line of lines) {
      if (line.startsWith('worktree ')) entry.path = line.slice(9).trim();
      else if (line.startsWith('HEAD ')) entry.head = line.slice(5).trim().slice(0, 8);
      else if (line.startsWith('branch ')) entry.branch = line.slice(7).replace('refs/heads/', '').trim();
    }
    if (entry.path) {
      entry.isGravity = entry.path.includes('.gravity-worktrees');
      list.push(entry);
    }
  }
  return list;
}

async function createWorktree(projectDir, label = 'agent') {
  const check = await execGit(['rev-parse', '--is-inside-work-tree'], projectDir);
  if (!check.ok || check.out !== 'true') {
    return { ok: false, error: 'Project is not a Git repository.' };
  }
  const slug = String(label || 'agent').toLowerCase().replace(/[^a-z0-9-_]+/g, '-').slice(0, 24) || 'agent';
  const baseDir = path.join(projectDir, '.gravity-worktrees');
  if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
  const dest = path.join(baseDir, `${slug}-${Date.now()}`);
  const res = await execGit(['worktree', 'add', '--detach', dest, 'HEAD'], projectDir);
  if (!res.ok) {
    return { ok: false, error: res.out || 'Failed to create git worktree' };
  }
  return { ok: true, path: dest, branch: 'detached', label: slug };
}

async function getWorktreeDiff(worktreePath) {
  if (!worktreePath || !fs.existsSync(worktreePath)) {
    return { ok: false, changedFiles: [], diff: '' };
  }
  const [st, df] = await Promise.all([
    execGit(['status', '--short'], worktreePath),
    execGit(['diff', '--no-color', 'HEAD'], worktreePath)
  ]);
  const changedFiles = st.ok && st.out ? st.out.split(/\r?\n/).filter(Boolean) : [];
  return { ok: true, changedFiles, diff: (df.out || '').slice(0, 24000) };
}

async function removeWorktree(projectDir, worktreePath) {
  const resolvedBase = path.resolve(projectDir, '.gravity-worktrees');
  const resolvedTarget = path.resolve(worktreePath || '');
  if (!resolvedTarget.toLowerCase().startsWith((resolvedBase + path.sep).toLowerCase())) {
    throw new Error('Refusing to remove a worktree outside .gravity-worktrees');
  }
  const res = await execGit(['worktree', 'remove', '--force', resolvedTarget], projectDir);
  if (!res.ok && fs.existsSync(resolvedTarget)) {
    fs.rmSync(resolvedTarget, { recursive: true, force: true });
    await execGit(['worktree', 'prune'], projectDir);
  }
  return { ok: true };
}

function unquoteGitPath(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return s;
}

async function applyWorktree(projectDir, worktreePath) {
  if (!projectDir || !fs.existsSync(projectDir)) {
    return { ok: false, appliedFiles: [], message: 'Main project directory not found.' };
  }
  const resolvedProject = path.resolve(projectDir);
  const resolvedBase = path.resolve(projectDir, '.gravity-worktrees');
  const resolvedTarget = path.resolve(worktreePath || '');
  if (!resolvedTarget.toLowerCase().startsWith((resolvedBase + path.sep).toLowerCase()) || !fs.existsSync(resolvedTarget)) {
    return { ok: false, appliedFiles: [], message: 'Isolated worktree folder not found.' };
  }

  const st = await execGit(['status', '--porcelain', '-uall'], resolvedTarget);
  if (!st.ok || !st.out) {
    return { ok: false, appliedFiles: [], message: 'No changes in this worktree to apply.' };
  }

  await verifier.createGitCheckpoint(resolvedProject, 'pre-worktree-apply').catch(() => {});

  const statusLines = st.out.split(/\r?\n/).filter(Boolean);
  const trackedLines = statusLines.filter((l) => !l.startsWith('?? '));
  const untrackedLines = statusLines.filter((l) => l.startsWith('?? '));
  const appliedFiles = [];

  if (trackedLines.length > 0) {
    const patchRes = await execGit(['diff', '--binary', '--no-color', 'HEAD'], resolvedTarget);
    if (patchRes.ok && patchRes.out) {
      const tmpPatch = path.join(os.tmpdir(), `gravity-wt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.patch`);
      try {
        fs.writeFileSync(tmpPatch, patchRes.out + '\n', 'utf8');
        let applyRes = await execGit(['apply', '--3way', '--whitespace=nowarn', tmpPatch], resolvedProject);
        if (!applyRes.ok) {
          applyRes = await execGit(['apply', '--whitespace=nowarn', tmpPatch], resolvedProject);
        }
        if (!applyRes.ok) {
          return {
            ok: false,
            appliedFiles: [],
            message: `Could not apply worktree patch cleanly: ${applyRes.out}`
          };
        }
      } finally {
        try {
          if (fs.existsSync(tmpPatch)) fs.unlinkSync(tmpPatch);
        } catch {}
      }
    }
    for (const line of trackedLines) {
      const rawPath = line.slice(3).trim();
      const clean = unquoteGitPath(rawPath.includes(' -> ') ? rawPath.split(' -> ').pop() : rawPath);
      if (clean) appliedFiles.push(clean);
    }
  }

  for (const line of untrackedLines) {
    const rel = unquoteGitPath(line.slice(3));
    if (!rel || isSensitivePath(rel)) continue;
    const src = path.resolve(resolvedTarget, rel);
    const dst = path.resolve(resolvedProject, rel);
    if (!src.toLowerCase().startsWith((resolvedTarget + path.sep).toLowerCase())) continue;
    if (!dst.toLowerCase().startsWith((resolvedProject + path.sep).toLowerCase())) continue;
    if (fs.existsSync(src) && fs.statSync(src).isFile()) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      appliedFiles.push(rel);
    }
  }

  return {
    ok: true,
    appliedFiles,
    message: `Applied ${appliedFiles.length} changed file(s) from worktree to project.`
  };
}

module.exports = {
  listWorktrees,
  createWorktree,
  getWorktreeDiff,
  removeWorktree,
  applyWorktree
};
