const { exec, execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function killPidTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    exec(`taskkill /pid ${Number(pid)} /T /F`, { windowsHide: true }, () => {});
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
    }
  }
}

function runCommand(cmd, args, cwd, timeoutMs = 120000) {
  const started = Date.now();
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const spawnBin = isWin ? process.env.ComSpec || 'cmd.exe' : cmd;
    const spawnArgs = isWin ? ['/d', '/s', '/c', cmd, ...args] : args;
    const child = spawn(spawnBin, spawnArgs, {
      cwd,
      windowsHide: true,
      shell: false
    });
    let output = '';
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    const timer = setTimeout(() => {
      killPidTree(child.pid);
      finish({
        ok: false,
        exitCode: -1,
        durationMs: Date.now() - started,
        output: output + '\n[Timed out after ' + timeoutMs + 'ms]'
      });
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      output += d.toString('utf8');
      if (output.length > 48000) output = output.slice(-48000);
    });
    child.stderr.on('data', (d) => {
      output += d.toString('utf8');
      if (output.length > 48000) output = output.slice(-48000);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish({
        ok: code === 0,
        exitCode: code,
        durationMs: Date.now() - started,
        output: output.trim()
      });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      finish({
        ok: false,
        exitCode: -1,
        durationMs: Date.now() - started,
        output: err.message
      });
    });
  });
}

function execGit(args, cwd) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) resolve({ ok: false, out: (stdout || stderr || err.message).trim() });
      else resolve({ ok: true, out: (stdout || '').trim() });
    });
  });
}

async function isGitRepo(projectDir) {
  if (!projectDir || !fs.existsSync(projectDir)) return false;
  const res = await execGit(['rev-parse', '--is-inside-work-tree'], projectDir);
  return res.ok && res.out === 'true';
}

async function getFullGitDiff(projectDir) {
  const isGit = await isGitRepo(projectDir);
  if (!isGit) {
    return {
      isGit: false,
      statusSummary: '',
      changedFiles: [],
      fullDiff: ''
    };
  }

  const [statusRes, diffUnstaged, diffStaged] = await Promise.all([
    execGit(['status', '--short'], projectDir),
    execGit(['diff', '--no-color'], projectDir),
    execGit(['diff', '--cached', '--no-color'], projectDir)
  ]);

  const changedFiles = statusRes.ok && statusRes.out
    ? statusRes.out.split(/\r?\n/).filter(Boolean)
    : [];

  let combined = '';
  if (diffStaged.ok && diffStaged.out) {
    combined += '=== STAGED DIFF ===\n' + diffStaged.out + '\n\n';
  }
  if (diffUnstaged.ok && diffUnstaged.out) {
    combined += '=== UNSTAGED DIFF ===\n' + diffUnstaged.out;
  }
  if (combined.length > 24000) {
    combined = combined.slice(0, 24000) + '\n... [diff truncated at 24,000 chars]';
  }

  return {
    isGit: true,
    statusSummary: statusRes.out,
    changedFiles,
    fullDiff: combined.trim()
  };
}

async function createGitCheckpoint(projectDir, label = 'checkpoint') {
  const isGit = await isGitRepo(projectDir);
  if (!isGit) {
    return { ok: false, ref: null, message: 'Project folder is not a Git repository yet.' };
  }
  const status = await execGit(['status', '--short'], projectDir);
  if (status.ok && status.out) {
    const stash = await execGit(['stash', 'create', `gravity-${label}`], projectDir);
    if (stash.ok && stash.out) {
      return { ok: true, ref: stash.out, message: `Saved Git recovery snapshot ${stash.out.slice(0, 8)}` };
    }
  }
  const head = await execGit(['rev-parse', '--short', 'HEAD'], projectDir);
  return {
    ok: head.ok,
    ref: head.out || null,
    message: head.ok ? `Clean HEAD at ${head.out}` : 'Could not read HEAD'
  };
}

function getRepoMap(projectDir, maxPaths = 60) {
  if (!projectDir || !fs.existsSync(projectDir)) return { files: [], memory: '' };
  const ignore = new Set([
    'node_modules',
    '.git',
    'dist',
    'build',
    'out',
    'coverage',
    '.spiral-backups',
    '.audit',
    '.gravity-artifacts',
    '.gravity-worktrees',
    'data',
    '.venv',
    'venv',
    '__pycache__',
    '.pytest_cache',
    '.next',
    '.vercel',
    '.turbo',
    'target'
  ]);
  const files = [];
  const queue = [{ dir: projectDir, depth: 0 }];

  while (queue.length > 0 && files.length < maxPaths) {
    const { dir, depth } = queue.shift();
    if (depth > 5) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subDirs = [];
    for (const e of entries) {
      if (files.length >= maxPaths) break;
      if (ignore.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        subDirs.push({ dir: full, depth: depth + 1 });
      } else {
        files.push(path.relative(projectDir, full).replace(/\\/g, '/'));
      }
    }
    queue.push(...subDirs);
  }

  let memory = '';
  const memPath = path.join(projectDir, 'PROJECT_MEMORY.md');
  if (fs.existsSync(memPath)) {
    try {
      memory = fs.readFileSync(memPath, 'utf8').slice(0, 3500);
    } catch {}
  }
  return { files, memory };
}

async function runVerificationGate(projectDir, effort = 'standard') {
  const pkgPath = projectDir ? path.join(projectDir, 'package.json') : null;
  const checks = [];
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let hasPkg = false;

  if (pkgPath && fs.existsSync(pkgPath)) {
    hasPkg = true;
    let scripts = {};
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      scripts = pkg.scripts || {};
    } catch {}

    const plan = [];
    if (scripts.typecheck) {
      plan.push({ name: 'typecheck', command: 'npm run typecheck', args: ['run', 'typecheck'] });
    }
    if (effort === 'deep' && scripts.lint) {
      plan.push({ name: 'lint', command: 'npm run lint', args: ['run', 'lint'] });
    }
    if (
      effort === 'deep' &&
      scripts.test &&
      !/no test specified/i.test(String(scripts.test))
    ) {
      plan.push({ name: 'test', command: 'npm test', args: ['test'] });
    }
    if ((effort === 'standard' || effort === 'deep') && scripts.build) {
      plan.push({ name: 'build', command: 'npm run build', args: ['run', 'build'] });
    }
    if (plan.length === 0) {
      if (scripts.verify && String(scripts.verify).trim()) {
        plan.push({ name: 'verify', command: 'npm run verify', args: ['run', 'verify'] });
      } else if (scripts.test && !/no test specified/i.test(String(scripts.test))) {
        plan.push({ name: 'test', command: 'npm test', args: ['test'] });
      }
    }

    for (const item of plan) {
      const res = await runCommand(npmCmd, item.args, projectDir, 120000);
      checks.push({
        name: item.name,
        command: item.command,
        ok: res.ok,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        output: res.output.slice(-4000)
      });
      // Fast-fail in quick effort when typecheck fails
      if (effort === 'quick' && item.name === 'typecheck' && !res.ok) {
        break;
      }
    }
  }

  const gitDiff = await getFullGitDiff(projectDir);

  // Fallback Python syntax check for Python-only projects (no package.json)
  if (!hasPkg && gitDiff?.changedFiles?.length) {
    const pyFiles = gitDiff.changedFiles
      .map((line) => String(line || '').replace(/^[ MADRCU?!]{2}\s+/, '').trim())
      .map((p) => (p.includes(' -> ') ? p.split(' -> ').pop().trim() : p))
      .filter((p) => p.toLowerCase().endsWith('.py'))
      .filter((p) => {
        const abs = path.resolve(projectDir, p);
        const rel = path.relative(path.resolve(projectDir), abs);
        return !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(abs);
      })
      .slice(0, 10);
    if (pyFiles.length > 0) {
      const pyRes = await new Promise((resolve) => {
        const started = Date.now();
        execFile('python', ['-m', 'py_compile', ...pyFiles], { cwd: projectDir, windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
          if (err && /ENOENT/i.test(err.message)) {
            resolve(null);
            return;
          }
          resolve({
            ok: !err,
            exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
            durationMs: Date.now() - started,
            output: `${stdout || ''}\n${stderr || (err ? err.message : '')}`.trim().slice(-4000)
          });
        });
      });
      if (pyRes) {
        checks.push({
          name: 'py_compile',
          command: `python -m py_compile ${pyFiles.join(' ')}`,
          ...pyRes
        });
      }
    }
  }

  const allOk = checks.every((c) => c.ok);
  const summary =
    checks.length === 0
      ? 'No package.json or Python verification checks detected in this folder.'
      : checks
          .map((c) => `${c.ok ? 'PASS' : 'FAIL'} ${c.name} (${(c.durationMs / 1000).toFixed(1)}s)`)
          .join(' · ');

  return {
    ok: allOk,
    effort,
    checks,
    gitDiff,
    summary,
    timestamp: Date.now()
  };
}

module.exports = {
  isGitRepo,
  getFullGitDiff,
  createGitCheckpoint,
  getRepoMap,
  runVerificationGate
};
