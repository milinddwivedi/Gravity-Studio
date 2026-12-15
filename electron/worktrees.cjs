const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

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
    execGit(['diff', '--no-color'], worktreePath)
  ]);
  const changedFiles = st.ok && st.out ? st.out.split(/\r?\n/).filter(Boolean) : [];
  return { ok: true, changedFiles, diff: (df.out || '').slice(0, 24000) };
}

async function removeWorktree(projectDir, worktreePath) {
  const resolvedBase = path.resolve(projectDir, '.gravity-worktrees');
  const resolvedTarget = path.resolve(worktreePath || '');
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Refusing to remove a worktree outside .gravity-worktrees');
  }
  const res = await execGit(['worktree', 'remove', '--force', resolvedTarget], projectDir);
  if (!res.ok && fs.existsSync(resolvedTarget)) {
    fs.rmSync(resolvedTarget, { recursive: true, force: true });
    await execGit(['worktree', 'prune'], projectDir);
  }
  return { ok: true };
}

module.exports = {
  listWorktrees,
  createWorktree,
  getWorktreeDiff,
  removeWorktree
};
