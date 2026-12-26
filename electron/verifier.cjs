const { exec, execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const fileSafetyGuard = require('./fileSafetyGuard.cjs');

const PY_AST_CHECK_SCRIPT = `
import ast, builtins, sys

BUILTIN_NAMES = set(dir(builtins)) | {
    '__name__', '__file__', '__doc__', '__package__', '__spec__',
    '__loader__', '__cached__', '__builtins__', '__annotations__',
    '__path__', '__all__', '__debug__', 'TYPE_CHECKING'
}

def collect_target_names(node, out):
    if isinstance(node, ast.Name):
        out.add(node.id)
    elif isinstance(node, (ast.Tuple, ast.List, ast.Starred)):
        elts = node.elts if hasattr(node, 'elts') else [node.value]
        for e in elts:
            collect_target_names(e, out)

def collect_arg_names(args):
    names = set()
    for a in list(args.posonlyargs) + list(args.args) + list(args.kwonlyargs):
        names.add(a.arg)
    if args.vararg:
        names.add(args.vararg.arg)
    if args.kwarg:
        names.add(args.kwarg.arg)
    return names

def collect_scope_defs(stmts):
    defs = set()
    def walk_stmt(s):
        if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            defs.add(s.name)
            return
        if isinstance(s, ast.Import):
            for alias in s.names:
                defs.add((alias.asname or alias.name.split('.')[0]))
        elif isinstance(s, ast.ImportFrom):
            for alias in s.names:
                if alias.name != '*':
                    defs.add(alias.asname or alias.name)
        elif isinstance(s, ast.Assign):
            for t in s.targets:
                collect_target_names(t, defs)
        elif isinstance(s, ast.AnnAssign):
            collect_target_names(s.target, defs)
        elif isinstance(s, ast.AugAssign):
            collect_target_names(s.target, defs)
        elif isinstance(s, (ast.For, ast.AsyncFor)):
            collect_target_names(s.target, defs)
            for b in s.body + s.orelse:
                walk_stmt(b)
        elif isinstance(s, (ast.With, ast.AsyncWith)):
            for item in s.items:
                if item.optional_vars is not None:
                    collect_target_names(item.optional_vars, defs)
            for b in s.body:
                walk_stmt(b)
        elif isinstance(s, ast.If):
            for b in s.body + s.orelse:
                walk_stmt(b)
        elif isinstance(s, ast.While):
            for b in s.body + s.orelse:
                walk_stmt(b)
        elif isinstance(s, ast.Try) or (hasattr(ast, 'TryStar') and isinstance(s, ast.TryStar)):
            for b in s.body + s.orelse + s.finalbody:
                walk_stmt(b)
            for h in s.handlers:
                if h.name:
                    defs.add(h.name)
                for b in h.body:
                    walk_stmt(b)
        elif hasattr(ast, 'Match') and isinstance(s, ast.Match):
            for c in s.cases:
                pat = c.pattern
                for sub in ast.walk(pat):
                    if isinstance(sub, (ast.MatchAs, ast.MatchStar, ast.MatchMapping)):
                        n = getattr(sub, 'name', None) or getattr(sub, 'rest', None)
                        if n:
                            defs.add(n)
                for b in c.body:
                    walk_stmt(b)
    for st in stmts:
        walk_stmt(st)
    return defs

def has_star_import_or_exec(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and any(a.name == '*' for a in node.names):
            return True
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ('exec', 'eval'):
            return True
    return False

def check_file(filepath):
    errors = []
    try:
        with open(filepath, 'r', encoding='utf-8-sig', errors='replace') as f:
            src = f.read()
        tree = ast.parse(src, filename=filepath)
    except SyntaxError as e:
        return [f"{filepath}:{e.lineno}: SyntaxError: {e.msg}"]
    except Exception as e:
        return [f"{filepath}: Failed to parse: {e}"]

    # Skip undefined-name heuristics when file uses wildcard imports or dynamic exec/eval
    if has_star_import_or_exec(tree):
        return []

    future_annotations = False
    for st in tree.body:
        if isinstance(st, ast.ImportFrom) and st.module == '__future__' and any(a.name == 'annotations' for a in st.names):
            future_annotations = True

    def check_expr(node, visible, in_annotation=False):
        if node is None:
            return
        if in_annotation and future_annotations:
            return
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
            if node.id not in visible and node.id not in BUILTIN_NAMES:
                errors.append((getattr(node, 'lineno', 1), node.id))
            return
        if isinstance(node, ast.Constant):
            return
        if isinstance(node, ast.Lambda):
            local = visible | collect_arg_names(node.args)
            for d in list(node.args.defaults) + [x for x in node.args.kw_defaults if x is not None]:
                check_expr(d, visible)
            check_expr(node.body, local)
            return
        if isinstance(node, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            comp_vis = set(visible)
            for gen in node.generators:
                check_expr(gen.iter, comp_vis)
                collect_target_names(gen.target, comp_vis)
                for ifc in gen.ifs:
                    check_expr(ifc, comp_vis)
            if isinstance(node, ast.DictComp):
                check_expr(node.key, comp_vis)
                check_expr(node.value, comp_vis)
            else:
                check_expr(node.elt, comp_vis)
            return
        if isinstance(node, ast.NamedExpr):
            check_expr(node.value, visible)
            visible.add(node.target.id)
            return
        for child in ast.iter_child_nodes(node):
            check_expr(child, visible, in_annotation=in_annotation)

    def check_stmts(stmts, outer_visible, is_module=False, is_class=False):
        local_defs = collect_scope_defs(stmts)
        # In module & class bodies, check sequential availability for class bases/decorators
        # while allowing forward references inside function bodies.
        visible = outer_visible | local_defs
        class_method_outer = outer_visible if is_class else visible

        def walk_block(block, block_vis):
            for st in block:
                if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    for dec in st.decorator_list:
                        check_expr(dec, block_vis)
                    for d in list(st.args.defaults) + [x for x in st.args.kw_defaults if x is not None]:
                        check_expr(d, block_vis)
                    if not future_annotations:
                        for a in list(st.args.posonlyargs) + list(st.args.args) + list(st.args.kwonlyargs):
                            if a.annotation:
                                check_expr(a.annotation, block_vis)
                        if st.args.vararg and st.args.vararg.annotation:
                            check_expr(st.args.vararg.annotation, block_vis)
                        if st.args.kwarg and st.args.kwarg.annotation:
                            check_expr(st.args.kwarg.annotation, block_vis)
                        if st.returns:
                            check_expr(st.returns, block_vis)
                    # Inside function body, allow enclosing module/function defs (forward refs OK)
                    fn_outer = (class_method_outer | collect_arg_names(st.args))
                    fn_defs = collect_scope_defs(st.body)
                    check_stmts(st.body, fn_outer | fn_defs, is_module=False, is_class=False)
                elif isinstance(st, ast.ClassDef):
                    for dec in st.decorator_list:
                        check_expr(dec, block_vis)
                    for base in st.bases:
                        check_expr(base, block_vis)
                    for kw in st.keywords:
                        check_expr(kw.value, block_vis)
                    check_stmts(st.body, block_vis, is_module=False, is_class=True)
                elif isinstance(st, ast.Assign):
                    check_expr(st.value, block_vis)
                    for t in st.targets:
                        if not isinstance(t, ast.Name):
                            check_expr(t, block_vis)
                elif isinstance(st, ast.AnnAssign):
                    if st.value is not None:
                        check_expr(st.value, block_vis)
                    if st.annotation is not None:
                        check_expr(st.annotation, block_vis, in_annotation=True)
                    if not isinstance(st.target, ast.Name):
                        check_expr(st.target, block_vis)
                elif isinstance(st, ast.AugAssign):
                    check_expr(st.value, block_vis)
                    if not isinstance(st.target, ast.Name):
                        check_expr(st.target, block_vis)
                elif isinstance(st, (ast.Import, ast.ImportFrom, ast.Pass, ast.Break, ast.Continue, ast.Global, ast.Nonlocal)):
                    continue
                elif isinstance(st, (ast.For, ast.AsyncFor)):
                    check_expr(st.iter, block_vis)
                    walk_block(st.body, block_vis)
                    walk_block(st.orelse, block_vis)
                elif isinstance(st, (ast.With, ast.AsyncWith)):
                    for item in st.items:
                        check_expr(item.context_expr, block_vis)
                    walk_block(st.body, block_vis)
                elif isinstance(st, (ast.If, ast.While)):
                    check_expr(st.test, block_vis)
                    walk_block(st.body, block_vis)
                    walk_block(st.orelse, block_vis)
                elif isinstance(st, ast.Try) or (hasattr(ast, 'TryStar') and isinstance(st, ast.TryStar)):
                    walk_block(st.body, block_vis)
                    for h in st.handlers:
                        if h.type is not None:
                            check_expr(h.type, block_vis)
                        walk_block(h.body, block_vis | ({h.name} if h.name else set()))
                    walk_block(st.orelse, block_vis)
                    walk_block(st.finalbody, block_vis)
                elif hasattr(ast, 'Match') and isinstance(st, ast.Match):
                    check_expr(st.subject, block_vis)
                    for c in st.cases:
                        pnames = set()
                        for sub in ast.walk(c.pattern):
                            if isinstance(sub, (ast.MatchAs, ast.MatchStar, ast.MatchMapping)):
                                n = getattr(sub, 'name', None) or getattr(sub, 'rest', None)
                                if n:
                                    pnames.add(n)
                        if c.guard is not None:
                            check_expr(c.guard, block_vis | pnames)
                        walk_block(c.body, block_vis | pnames)
                elif isinstance(st, ast.Return):
                    check_expr(st.value, block_vis)
                elif isinstance(st, ast.Raise):
                    check_expr(st.exc, block_vis)
                    check_expr(st.cause, block_vis)
                elif isinstance(st, ast.Assert):
                    check_expr(st.test, block_vis)
                    check_expr(st.msg, block_vis)
                elif isinstance(st, ast.Expr):
                    check_expr(st.value, block_vis)
                elif isinstance(st, ast.Delete):
                    for t in st.targets:
                        check_expr(t, block_vis)
                else:
                    for ch in ast.iter_child_nodes(st):
                        check_expr(ch, block_vis)

        walk_block(stmts, visible)

    check_stmts(tree.body, set(), is_module=True, is_class=False)
    seen = set()
    formatted = []
    for ln, name in errors:
        if name in seen:
            continue
        seen.add(name)
        formatted.append(f"{filepath}:{ln}: NameError: name '{name}' is not defined")
    return formatted

all_errors = []
for fp in sys.argv[1:]:
    all_errors.extend(check_file(fp))

if all_errors:
    for err in all_errors[:30]:
        print(err, file=sys.stderr)
    sys.exit(1)
sys.exit(0)
`;

function resolvePythonExecutable(projectDir) {
  if (projectDir) {
    const candidates = [
      path.join(projectDir, '.venv', 'Scripts', 'python.exe'),
      path.join(projectDir, 'venv', 'Scripts', 'python.exe'),
      path.join(projectDir, '.venv', 'bin', 'python'),
      path.join(projectDir, 'venv', 'bin', 'python')
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  return 'python';
}

function runPythonAstIntegrityCheck(pythonBin, projectDir, pyFiles) {
  if (!Array.isArray(pyFiles) || pyFiles.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    const started = Date.now();
    execFile(
      pythonBin || 'python',
      ['-c', PY_AST_CHECK_SCRIPT, ...pyFiles],
      { cwd: projectDir, windowsHide: true, timeout: 25000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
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
      }
    );
  });
}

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

const _repoMapCache = new Map();
const REPO_MAP_TTL_MS = 6000;

function invalidateRepoMapCache(projectDir) {
  if (!projectDir) {
    _repoMapCache.clear();
    return;
  }
  const prefix = path.resolve(projectDir).toLowerCase() + '|';
  for (const key of Array.from(_repoMapCache.keys())) {
    if (key.startsWith(prefix)) _repoMapCache.delete(key);
  }
}

function getRepoMapDirStamp(projectDir) {
  try {
    const rootMtime = fs.statSync(projectDir).mtimeMs;
    const rootCount = fs.readdirSync(projectDir).length;
    const srcDir = path.join(projectDir, 'src');
    let srcMtime = 0;
    let srcCount = 0;
    if (fs.existsSync(srcDir)) {
      srcMtime = fs.statSync(srcDir).mtimeMs;
      srcCount = fs.readdirSync(srcDir).length;
    }
    const memFile = path.join(projectDir, 'PROJECT_MEMORY.md');
    const memMtime = fs.existsSync(memFile) ? fs.statSync(memFile).mtimeMs : 0;
    return `${rootMtime}:${rootCount}|${srcMtime}:${srcCount}|${memMtime}`;
  } catch {
    return '';
  }
}

function getRepoMap(projectDir, maxPaths = 60) {
  if (!projectDir || !fs.existsSync(projectDir)) return { files: [], memory: '' };
  const cacheKey = `${path.resolve(projectDir).toLowerCase()}|${maxPaths}`;
  const dirStamp = getRepoMapDirStamp(projectDir);
  const cached = _repoMapCache.get(cacheKey);
  if (cached && cached.stamp === dirStamp && Date.now() - cached.at < REPO_MAP_TTL_MS) {
    return cached.value;
  }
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
  const result = { files, memory };
  _repoMapCache.set(cacheKey, { at: Date.now(), stamp: dirStamp, value: result });
  if (_repoMapCache.size > 16) {
    const oldest = _repoMapCache.keys().next().value;
    _repoMapCache.delete(oldest);
  }
  return result;
}

async function runVerificationGate(projectDir, effort = 'standard', options = {}) {
  const pkgPath = projectDir ? path.join(projectDir, 'package.json') : null;
  const checks = [];
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let hasPkg = false;
  let safetyGuard = null;

  // Step 0: Run file integrity guard FIRST so corrupted/truncated files are caught & restored before builds!
  if (options && options.baseline && projectDir && fs.existsSync(projectDir)) {
    const startedGuard = Date.now();
    safetyGuard = await fileSafetyGuard.auditChangedFilesAgainstBaseline(
      projectDir,
      options.baseline,
      options.extraModifiedFiles || [],
      {
        userPrompt: options.userPrompt || '',
        autoRestore: options.autoRestoreTruncated !== false
      }
    );
    if (!safetyGuard.ok) {
      const details = safetyGuard.violations
        .map((v) =>
          `${v.relPath}: ${v.reasons.join('; ')}${v.restored ? ' [auto-restored to pre-turn state]' : ''}`
        )
        .join('\n');
      checks.push({
        name: 'file_integrity',
        command: 'Safety Guard (pre-turn file integrity check)',
        ok: false,
        exitCode: 1,
        durationMs: Date.now() - startedGuard,
        output: details.slice(-4000)
      });
    } else if (safetyGuard.checkedCount > 0) {
      checks.push({
        name: 'file_integrity',
        command: 'Safety Guard (pre-turn file integrity check)',
        ok: true,
        exitCode: 0,
        durationMs: Date.now() - startedGuard,
        output: `Checked ${safetyGuard.checkedCount} modified source file(s) — no truncation or lost imports.`
      });
    }
  }

  // Step 0.5: Optional per-project custom verification command
  const customVerifyCmd = typeof options?.customVerifyCommand === 'string' ? options.customVerifyCommand.trim() : '';
  if (customVerifyCmd && projectDir && fs.existsSync(projectDir)) {
    const startedCustom = Date.now();
    const res = await new Promise((resolve) => {
      const child = spawn(customVerifyCmd, {
        cwd: projectDir,
        shell: true,
        windowsHide: true,
        env: { ...process.env, CI: 'true' }
      });
      let output = '';
      let settled = false;
      const done = (p) => { if (!settled) { settled = true; resolve(p); } };
      const timer = setTimeout(() => { killPidTree(child.pid); done({ ok: false, exitCode: -1, durationMs: Date.now() - startedCustom, output: output + '\n[Timed out]' }); }, 120000);
      child.stdout.on('data', (d) => { output += d.toString('utf8'); if (output.length > 48000) output = output.slice(-48000); });
      child.stderr.on('data', (d) => { output += d.toString('utf8'); if (output.length > 48000) output = output.slice(-48000); });
      child.on('close', (code) => { clearTimeout(timer); done({ ok: code === 0, exitCode: code, durationMs: Date.now() - startedCustom, output: output.trim() }); });
      child.on('error', (err) => { clearTimeout(timer); done({ ok: false, exitCode: -1, durationMs: Date.now() - startedCustom, output: err.message }); });
    });
    checks.push({
      name: 'custom_verify',
      command: customVerifyCmd,
      ok: res.ok,
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      output: res.output.slice(-4000)
    });
  }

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

  // Python syntax + scope-aware AST integrity checks (runs even in mixed JS+Python repos!)
  const pyCandidateSet = new Set();
  for (const line of gitDiff?.changedFiles || []) {
    const cleaned = String(line || '').replace(/^[ MADRCU?!]{1,2}\s+/, '').trim();
    const target = cleaned.includes(' -> ') ? cleaned.split(' -> ').pop().trim() : cleaned;
    if (target) pyCandidateSet.add(target);
  }
  for (const extra of Array.isArray(options?.extraModifiedFiles) ? options.extraModifiedFiles : []) {
    if (extra) pyCandidateSet.add(String(extra).trim());
  }
  const pyFiles = Array.from(pyCandidateSet)
    .filter((p) => p.toLowerCase().endsWith('.py'))
    .filter((p) => {
      const abs = path.resolve(projectDir, p);
      const rel = path.relative(path.resolve(projectDir), abs);
      return !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(abs);
    })
    .slice(0, 12);

  if (pyFiles.length > 0) {
    const pythonBin = resolvePythonExecutable(projectDir);
    const pyRes = await new Promise((resolve) => {
      const started = Date.now();
      execFile(pythonBin, ['-m', 'py_compile', ...pyFiles], { cwd: projectDir, windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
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
        command: `${path.basename(pythonBin)} -m py_compile ${pyFiles.join(' ')}`,
        ...pyRes
      });
    }

    const astRes = await runPythonAstIntegrityCheck(pythonBin, projectDir, pyFiles);
    if (astRes) {
      checks.push({
        name: 'python_integrity',
        command: `${path.basename(pythonBin)} AST undefined-symbol check (${pyFiles.length} file(s))`,
        ...astRes
      });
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
    ...(safetyGuard ? { safetyGuard } : {}),
    summary,
    timestamp: Date.now()
  };
}

async function getMultiWorkspaceGitDiff(workspaceDirs = []) {
  const unique = Array.from(new Set((Array.isArray(workspaceDirs) ? workspaceDirs : []).filter(Boolean).map((d) => path.resolve(d))));
  const results = [];
  for (const dir of unique) {
    const diff = await getFullGitDiff(dir);
    results.push({ workspaceRoot: dir, workspaceName: path.basename(dir), ...diff });
  }
  const changedFiles = [];
  const diffChunks = [];
  for (const r of results) {
    for (const f of r.changedFiles || []) {
      changedFiles.push(unique.length > 1 ? `[${r.workspaceName}] ${f}` : f);
    }
    if (r.fullDiff) {
      diffChunks.push(unique.length > 1 ? `=== WORKSPACE: ${r.workspaceName} (${r.workspaceRoot}) ===\n${r.fullDiff}` : r.fullDiff);
    }
  }
  return {
    isGit: results.some((r) => r.isGit),
    changedFiles,
    fullDiff: diffChunks.join('\n\n'),
    workspaces: results
  };
}

async function runMultiWorkspaceVerificationGate(workspaceDirs = [], effort = 'standard', options = {}) {
  const unique = Array.from(new Set((Array.isArray(workspaceDirs) ? workspaceDirs : []).filter(Boolean).map((d) => path.resolve(d))));
  if (unique.length === 0) return { ok: true, effort, checks: [], gitDiff: { isGit: false, changedFiles: [], fullDiff: '' }, summary: 'No workspaces to verify.', timestamp: Date.now() };
  if (unique.length === 1) return runVerificationGate(unique[0], effort, options);
  const perWorkspace = [];
  const allChecks = [];
  const allChanged = [];
  const diffParts = [];
  const allViolations = [];
  const allRestored = [];
  let totalChecked = 0;
  for (let idx = 0; idx < unique.length; idx++) {
    const dir = unique[idx];
    const wsName = path.basename(dir);
    const rootBaseline = options?.multiBaseline?.roots?.get(dir.toLowerCase())?.baseline || (idx === 0 ? options.baseline : null);
    const res = await runVerificationGate(dir, effort, {
      ...options,
      baseline: rootBaseline,
      customVerifyCommand: idx === 0 ? (options?.customVerifyCommand || '') : ''
    });
    perWorkspace.push({ workspaceRoot: dir, workspaceName: wsName, ...res });
    for (const c of res.checks || []) {
      allChecks.push({ ...c, name: `${wsName}:${c.name}` });
    }
    for (const f of res.gitDiff?.changedFiles || []) {
      allChanged.push(`[${wsName}] ${f}`);
    }
    if (res.gitDiff?.fullDiff) {
      diffParts.push(`=== WORKSPACE: ${wsName} ===\n${res.gitDiff.fullDiff}`);
    }
    if (res.safetyGuard) {
      totalChecked += Number(res.safetyGuard.checkedCount || 0);
      for (const v of res.safetyGuard.violations || []) {
        allViolations.push({ ...v, workspaceRoot: dir, relPath: `${wsName}/${v.relPath}` });
      }
      for (const rf of res.safetyGuard.restoredFiles || []) {
        allRestored.push(`${wsName}/${rf}`);
      }
    }
  }
  const combinedSafetyGuard = {
    ok: allViolations.length === 0,
    violations: allViolations,
    restoredFiles: allRestored,
    checkedCount: totalChecked
  };
  return {
    ok: perWorkspace.every((w) => w.ok),
    effort,
    checks: allChecks,
    safetyGuard: combinedSafetyGuard,
    gitDiff: {
      isGit: perWorkspace.some((w) => w.gitDiff?.isGit),
      statusSummary: perWorkspace.map((w) => `${w.workspaceName}: ${w.gitDiff?.changedFiles?.length || 0} changed`).join(' | '),
      changedFiles: allChanged,
      fullDiff: diffParts.join('\n\n')
    },
    workspaces: perWorkspace,
    summary: perWorkspace.map((w) => `${w.workspaceName}: ${w.summary}`).join(' || '),
    timestamp: Date.now()
  };
}

module.exports = {
  isGitRepo,
  getMultiWorkspaceGitDiff,
  runMultiWorkspaceVerificationGate,
  getFullGitDiff,
  createGitCheckpoint,
  getRepoMap,
  invalidateRepoMapCache,
  resolvePythonExecutable,
  runPythonAstIntegrityCheck,
  runVerificationGate
};
