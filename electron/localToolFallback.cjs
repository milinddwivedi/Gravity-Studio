const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { isSafeCreativeEngineCommand, tokenizeCommandLine } = require('./permissionPolicy.cjs');

const TOOL_ALIASES = new Map([
  ['read', 'read_file'],
  ['read_file', 'read_file'],
  ['list', 'list_files'],
  ['ls', 'list_files'],
  ['glob', 'list_files'],
  ['list_files', 'list_files'],
  ['grep', 'search_files'],
  ['search', 'search_files'],
  ['search_files', 'search_files'],
  ['edit', 'edit_file'],
  ['write', 'write_file'],
  ['write_file', 'write_file'],
  ['create_file', 'write_file'],
  ['patch', 'edit_file'],
  ['edit_file', 'edit_file'],
  ['run_project_verification', 'run_project_verification'],
  ['run_studio_command', 'run_studio_command']
]);

const SKIP_DIRS = new Set([
  '.git',
  '.gravity-worktrees',
  '.spiral-backups',
  '.gravity-artifacts',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.vercel',
  '.turbo'
]);
const BLOCKED_DIRS = new Set([
  '.git',
  'node_modules',
  '.gravity-worktrees',
  '.spiral-backups',
  '.gravity-artifacts'
]);
const OUTER_KEYS = new Set(['name', 'tool', 'arguments', 'parameters', 'args', 'id', 'type']);

function isSensitiveSegment(name) {
  const lower = String(name || '').toLowerCase();
  if (!lower) return false;
  if (BLOCKED_DIRS.has(lower)) return true;
  if (lower === '.env' || (lower.startsWith('.env.') && lower !== '.env.example' && lower !== '.env.template')) {
    return true;
  }
  if (lower.endsWith('.vault.json') || lower === 'gemini-keys.vault.json') return true;
  if (lower === 'id_rsa' || lower === 'id_ed25519' || lower === '.npmrc' || lower === '.netrc' || lower === 'credentials.json') return true;
  if (/\.(pem|key|pfx|p12|jks)$/.test(lower)) return true;
  return false;
}

function isSensitiveRelativePath(relativePath) {
  const parts = String(relativePath || '').split(/[\\/]/).filter(Boolean);
  return parts.some((part) => isSensitiveSegment(part));
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseStructuredToolCall(text) {
  let raw = String(text || '').trim();
  const fenced = raw.match(/^```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```$/);
  if (fenced) raw = fenced[1].trim();
  if (!raw.startsWith('{')) return null;

  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    if (/"(?:name|tool)"\s*:/.test(raw)) {
      return { recognized: true, ok: false, error: 'The local model returned incomplete or invalid tool JSON. Nothing was run.' };
    }
    return null;
  }
  if (!isRecord(value) || !(typeof value.name === 'string' || typeof value.tool === 'string')) return null;

  const unknownOuter = Object.keys(value).filter((key) => !OUTER_KEYS.has(key));
  if (unknownOuter.length) {
    return { recognized: true, ok: false, error: `The tool request included unsupported fields: ${unknownOuter.join(', ')}.` };
  }
  let args = value.arguments ?? value.parameters ?? value.args;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch {
      return { recognized: true, ok: false, error: 'The tool arguments were not valid JSON. Nothing was run.' };
    }
  }
  if (!isRecord(args)) return { recognized: true, ok: false, error: 'The tool request must include an arguments object.' };

  const requestedName = String(value.name || value.tool).trim().toLowerCase();
  const tool = TOOL_ALIASES.get(requestedName);
  if (!tool) {
    return { recognized: true, ok: false, error: `The requested tool “${requestedName}” is not on Gravity Studio's safe local-tool list.` };
  }

  const allowed = {
    read_file: new Set(['path', 'filePath', 'file_path', 'offset', 'limit']),
    list_files: new Set(['path', 'directory', 'maxResults']),
    search_files: new Set(['query', 'pattern', 'path', 'directory', 'filePattern', 'maxResults']),
    edit_file: new Set(['path', 'filePath', 'file_path', 'oldText', 'old_text', 'oldString', 'old_string', 'newText', 'new_text', 'newString', 'new_string', 'replaceAll', 'replace_all']),
    write_file: new Set(['path', 'filePath', 'file_path', 'content']),
    run_project_verification: new Set(['check']),
    run_studio_command: new Set(['command'])
  }[tool];
  const unknown = Object.keys(args).filter((key) => !allowed.has(key));
  if (unknown.length) {
    return { recognized: true, ok: false, error: `The ${tool} request included unsupported fields: ${unknown.join(', ')}.` };
  }

  const normalized = { ...args };
  if (tool === 'run_project_verification') {
    normalized.check = String(args.check || '').trim().toLowerCase();
    if (!['verify', 'test', 'typecheck', 'build'].includes(normalized.check)) {
      return { recognized: true, ok: false, error: 'Choose one configured project check: verify, test, typecheck, or build.' };
    }
    return { recognized: true, ok: true, tool, arguments: normalized };
  }
  if (tool === 'run_studio_command') {
    normalized.command = String(args.command || '').trim();
    if (!normalized.command || normalized.command.length > 2000) {
      return { recognized: true, ok: false, error: 'Provide a single safe Video Production Studio command under 2,000 characters.' };
    }
    return { recognized: true, ok: true, tool, arguments: normalized };
  }
  normalized.path = String(args.path || args.filePath || args.file_path || args.directory || '.').trim();
  if (tool === 'read_file') {
    normalized.offset = boundedInteger(args.offset, 1, 1, 1_000_000);
    normalized.limit = boundedInteger(args.limit, 250, 1, 500);
  }
  if (tool === 'list_files' || tool === 'search_files') {
    normalized.maxResults = boundedInteger(args.maxResults, tool === 'list_files' ? 80 : 30, 1, tool === 'list_files' ? 100 : 50);
  }
  if (tool === 'search_files') {
    normalized.query = String(args.query || args.pattern || '').trim();
    normalized.filePattern = args.filePattern == null ? '' : String(args.filePattern).trim();
    if (!normalized.query || normalized.query.length > 200) {
      return { recognized: true, ok: false, error: 'Search needs a short, non-empty text to look for.' };
    }
    if (normalized.filePattern.length > 80 || normalized.filePattern.includes('..')) {
      return { recognized: true, ok: false, error: 'The file filter is not valid.' };
    }
  }
  if (tool === 'write_file') {
    normalized.content = typeof args.content === 'string' ? args.content : '';
    if (normalized.content.length > 100_000) {
      return { recognized: true, ok: false, error: 'write_file content must be under 100,000 characters.' };
    }
  }
  if (tool === 'edit_file') {
    normalized.oldText = String(args.oldText ?? args.old_text ?? args.oldString ?? args.old_string ?? '');
    normalized.newText = String(args.newText ?? args.new_text ?? args.newString ?? args.new_string ?? '');
    if (args.replaceAll !== undefined || args.replace_all !== undefined) {
      const flag = args.replaceAll !== undefined ? args.replaceAll : args.replace_all;
      if (typeof flag !== 'boolean') {
        return { recognized: true, ok: false, error: 'replaceAll must be true or false.' };
      }
      normalized.replaceAll = flag;
    } else {
      normalized.replaceAll = false;
    }
    if (!normalized.oldText || normalized.oldText.length > 20_000 || normalized.newText.length > 20_000) {
      return { recognized: true, ok: false, error: 'A file edit needs a short existing text to replace and a replacement under 20,000 characters.' };
    }
  }
  if (!normalized.path || normalized.path.length > 500) {
    return { recognized: true, ok: false, error: 'The tool request needs a valid project-relative file path.' };
  }
  return { recognized: true, ok: true, tool, arguments: normalized };
}

function boundedInteger(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function resolveWorkspacePath(workspaceDir, requestedPath, allowMissing = false, { authorizedWorkspaces = [], isWrite = false } = {}) {
  if (!workspaceDir) throw new Error('This session has no confirmed project folder, so the local tool was blocked.');
  const rawReq = String(requestedPath || '.').trim();
  const normAuth = (Array.isArray(authorizedWorkspaces) ? authorizedWorkspaces : [])
    .map((w) => (typeof w === 'string' ? { path: w, readOnly: false } : w))
    .filter((w) => w && w.path && fs.existsSync(w.path));

  let candidateRoot = workspaceDir;
  let candidateRel = rawReq;
  let targetReadOnly = false;

  if (path.isAbsolute(rawReq)) {
    const absReq = path.resolve(rawReq);
    const primaryReal = fs.realpathSync(workspaceDir);
    if (isInside(primaryReal, absReq)) {
      candidateRoot = workspaceDir;
      candidateRel = path.relative(primaryReal, absReq) || '.';
    } else {
      const matched = normAuth.find((w) => {
        try { return isInside(fs.realpathSync(w.path), absReq); } catch { return false; }
      });
      if (matched) {
        candidateRoot = matched.path;
        candidateRel = path.relative(fs.realpathSync(matched.path), absReq) || '.';
        targetReadOnly = Boolean(matched.readOnly || matched.access === 'read-only');
      }
    }
  } else {
    const cleanSlash = rawReq.replace(/\\/g, '/');
    const firstSeg = cleanSlash.split('/')[0] || '';
    const matchedByName = firstSeg
      ? normAuth.find((w) => (w.name || path.basename(w.path)).toLowerCase() === firstSeg.toLowerCase())
      : null;
    if (matchedByName) {
      candidateRoot = matchedByName.path;
      candidateRel = cleanSlash.slice(firstSeg.length + 1) || '.';
      targetReadOnly = Boolean(matchedByName.readOnly || matchedByName.access === 'read-only');
    }
  }

  if (isWrite && targetReadOnly) {
    throw new Error(`That file is inside read-only attached workspace "${path.basename(candidateRoot)}". Edits are blocked.`);
  }

  const root = fs.realpathSync(candidateRoot);
  const resolved = path.resolve(root, candidateRel || '.');
  if (!isInside(root, resolved)) throw new Error('That path points outside the open/attached project. The local tool was blocked.');

  const relativeParts = path.relative(root, resolved).split(path.sep);
  if (relativeParts.some((part) => isSensitiveSegment(part))) {
    throw new Error('This local tool cannot access sensitive files (secrets, vaults, keys), Git internals, dependencies, or isolated worktrees.');
  }
  if (fs.existsSync(resolved)) {
    const actual = fs.realpathSync(resolved);
    if (!isInside(root, actual)) throw new Error('That file is a link outside the open/attached project. The local tool was blocked.');
    return { root, resolved: actual, relative: path.relative(root, actual), readOnly: targetReadOnly };
  }
  if (!allowMissing) throw new Error(`The project file “${path.relative(root, resolved)}” does not exist.`);
  // Walk up to the nearest existing ancestor directory so nested new paths (e.g. outputs/<run>/assemble.py) validate safely without symlink escapes
  let ancestor = path.dirname(resolved);
  while (!fs.existsSync(ancestor)) {
    const up = path.dirname(ancestor);
    if (up === ancestor) break;
    ancestor = up;
  }
  const realAncestor = fs.realpathSync(ancestor);
  if (!isInside(root, realAncestor)) throw new Error('That file location resolves outside the open/attached project. The local tool was blocked.');
  return { root, resolved, relative: path.relative(root, resolved), readOnly: targetReadOnly };
}

function listFiles(root, maxResults) {
  const found = [];
  const queue = [{ directory: root, depth: 0 }];
  while (queue.length && found.length < maxResults) {
    const current = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(current.directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name.toLowerCase()) && current.depth < 5) {
        queue.push({ directory: path.join(current.directory, entry.name), depth: current.depth + 1 });
      } else if (entry.isFile()) {
        const rel = path.relative(root, path.join(current.directory, entry.name)).replace(/\\/g, '/');
        if (isSensitiveRelativePath(rel)) continue;
        found.push(rel);
        if (found.length >= maxResults) break;
      }
    }
  }
  return found;
}

function globRegex(pattern) {
  const safe = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${safe.replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`, 'i');
}

function searchWorkspaceFiles(root, query, filePattern, maxResults) {
  const results = [];
  const files = listFiles(root, 700);
  const matcher = filePattern ? globRegex(filePattern) : null;
  const needle = query.toLowerCase();
  for (const relativePath of files) {
    if (matcher && !matcher.test(relativePath)) continue;
    const absolute = path.join(root, relativePath);
    let stat;
    try { stat = fs.statSync(absolute); } catch { continue; }
    if (!stat.isFile() || stat.size > 1_000_000) continue;
    let contents;
    try { contents = fs.readFileSync(absolute, 'utf8'); } catch { continue; }
    if (contents.includes('\u0000')) continue;
    const lines = contents.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) {
        results.push(`${relativePath}:${i + 1}: ${lines[i].trim().slice(0, 220)}`);
        if (results.length >= maxResults) return results;
      }
    }
  }
  return results;
}

async function executeWorkspaceTool(request, { workspaceDir, authorizedWorkspaces = [], approved = false, isCancelled = null, allowStudioCommands = false } = {}) {
  if (!request?.ok || !request.tool || !isRecord(request.arguments)) {
    return { ok: false, error: 'The structured tool request was not validated.' };
  }
  try {
    const args = request.arguments;
    if (request.tool === 'run_studio_command') {
      if (!allowStudioCommands) {
        return { ok: false, error: 'run_studio_command is only enabled during Video Production Studio sessions.' };
      }
      const cmdStr = String(args.command || '').trim();
      if (!isSafeCreativeEngineCommand(cmdStr, workspaceDir, { readOnly: false, authorizedWorkspaces })) {
        return {
          ok: false,
          error: 'Blocked command: only allowlisted Video Production Studio commands (studio_engine.py, qa_inspector.py, blender, manim, remotion) with no shell chaining are permitted.'
        };
      }
      const tokens = tokenizeCommandLine(cmdStr);
      if (tokens[0] === '&') tokens.shift();
      if (tokens.length < 2) {
        return { ok: false, error: 'Invalid command format.' };
      }
      return await new Promise((resolve) => {
        const exe = tokens[0];
        const cliArgs = tokens.slice(1);
        const child = spawn(exe, cliArgs, {
          cwd: workspaceDir || undefined,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
        });
        let output = '';
        let settled = false;
        const append = (chunk) => {
          output = (output + chunk.toString('utf8')).slice(-12_000);
        };
        child.stdout?.on('data', append);
        child.stderr?.on('data', append);
        const finish = (res) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearInterval(cancelPoll);
          resolve({ ...res, tool: 'run_studio_command', path: '.', command: cmdStr });
        };
        const stop = (status, error) => {
          if (process.platform === 'win32' && Number.isInteger(child.pid)) {
            try {
              require('child_process').execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
                windowsHide: true,
                stdio: 'ignore',
                timeout: 4000
              });
            } catch {}
          }
          try { child.kill(); } catch {}
          finish({ ok: false, status, output: output.trim(), error });
        };
        const timer = setTimeout(() => stop('failed', 'Studio command exceeded its 10 minute safety limit.'), 600_000);
        const cancelPoll = setInterval(() => {
          if (typeof isCancelled === 'function' && isCancelled()) stop('cancelled', 'Stopped by user.');
        }, 250);
        child.on('error', (err) => finish({ ok: false, status: 'failed', output: output.trim(), error: err?.message || String(err) }));
        child.on('close', (code) => {
          finish(
            code === 0
              ? { ok: true, status: 'done', output: output.trim() || 'Completed.' }
              : { ok: false, status: 'failed', output: output.trim(), error: `Exited with code ${code}.` }
          );
        });
      });
    }
    if (request.tool === 'run_project_verification') {
      const check = resolveVerificationCheck(workspaceDir, args.check);
      if (!check.ok) throw new Error(check.error);
      if (!approved) {
        return { ok: false, requiresApproval: true, approvalKind: 'verification', check: args.check, command: check.command };
      }
      return await runProjectVerification(check.root, check.script, check.command, { isCancelled });
    }
    const target = resolveWorkspacePath(workspaceDir, args.path, request.tool === 'edit_file' || request.tool === 'write_file', {
      authorizedWorkspaces,
      isWrite: request.tool === 'edit_file' || request.tool === 'write_file'
    });
    if (request.tool === 'write_file') {
      const relNorm = String(target.relative || '').replace(/\\/g, '/').toLowerCase();
      const absNorm = String(target.resolved || '').replace(/\\/g, '/').toLowerCase();
      const isStudioOutputWrite = Boolean(
        allowStudioCommands &&
        (/(?:^|\/)(?:outputs|projects)\//.test(relNorm) || /(?:^|\/)(?:outputs|projects)\//.test(absNorm))
      );
      if (!approved && !isStudioOutputWrite) {
        return {
          ok: false,
          requiresApproval: true,
          tool: request.tool,
          path: target.relative,
          preview: {
            before: fs.existsSync(target.resolved) ? '(existing file)' : '(new file)',
            after: args.content.slice(0, 300)
          }
        };
      }
      fs.mkdirSync(path.dirname(target.resolved), { recursive: true });
      fs.writeFileSync(target.resolved, args.content, 'utf8');
      return { ok: true, tool: request.tool, path: target.relative, output: `Wrote ${target.relative} (${args.content.length} chars).` };
    }
    if (request.tool === 'read_file') {
      const stat = fs.statSync(target.resolved);
      if (!stat.isFile() || stat.size > 250_000) throw new Error('This file is too large or is not a regular file.');
      const lines = fs.readFileSync(target.resolved, 'utf8').split(/\r?\n/);
      const start = Math.max(0, args.offset - 1);
      return { ok: true, tool: request.tool, path: target.relative, output: lines.slice(start, start + args.limit).map((line, idx) => `${start + idx + 1}: ${line}`).join('\n') };
    }
    if (request.tool === 'list_files') {
      if (!fs.statSync(target.resolved).isDirectory()) throw new Error('The selected project location is not a folder.');
      return { ok: true, tool: request.tool, path: target.relative || '.', output: listFiles(target.resolved, args.maxResults).join('\n') || 'No project files were found.' };
    }
    if (request.tool === 'search_files') {
      if (!fs.statSync(target.resolved).isDirectory()) throw new Error('The selected project location is not a folder.');
      const matches = searchWorkspaceFiles(target.resolved, args.query, args.filePattern, args.maxResults);
      return { ok: true, tool: request.tool, path: target.relative || '.', output: matches.join('\n') || 'No matching text was found.' };
    }
    if (request.tool === 'edit_file') {
      if (!fs.existsSync(target.resolved)) {
        throw new Error(`The project file “${target.relative}” does not exist. Only existing files can be edited by this safe local tool.`);
      }
      const stat = fs.statSync(target.resolved);
      if (!stat.isFile() || stat.size > 1_000_000) throw new Error('Only an existing project file under 1 MB can be changed by this fallback.');
      const original = fs.readFileSync(target.resolved, 'utf8');
      const occurrences = original.split(args.oldText).length - 1;
      if (args.replaceAll) {
        if (occurrences < 1 || occurrences > 25) {
          throw new Error(`The selected text appears ${occurrences} times. replaceAll only allows between 1 and 25 exact matches.`);
        }
      } else if (occurrences !== 1) {
        throw new Error(`The selected text appears ${occurrences} times. Gravity needs one exact match before it can safely edit this file.`);
      }
      if (!approved) {
        return {
          ok: false,
          requiresApproval: true,
          tool: request.tool,
          path: target.relative,
          preview: {
            before: args.oldText.slice(0, 300),
            after: args.newText.slice(0, 300),
            ...(args.replaceAll ? { occurrences } : {})
          }
        };
      }
      const updated = args.replaceAll
        ? original.split(args.oldText).join(args.newText)
        : original.replace(args.oldText, () => args.newText);
      fs.writeFileSync(target.resolved, updated, 'utf8');
      return { ok: true, tool: request.tool, path: target.relative, output: `Updated ${target.relative}${args.replaceAll ? ` (${occurrences} matches)` : ''} after one-time approval.` };
    }
    return { ok: false, error: 'This local tool is not supported.' };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function resolveVerificationCheck(workspaceDir, checkName) {
  try {
    if (!workspaceDir) return { ok: false, error: 'This conversation has no confirmed project folder.' };
    const root = fs.realpathSync(workspaceDir);
    let packagePath;
    try { packagePath = resolveWorkspacePath(root, 'package.json').resolved; }
    catch { return { ok: false, error: 'This project has no safe package.json, so Gravity cannot find a configured check to run.' }; }
    if (!fs.existsSync(packagePath)) return { ok: false, error: 'This project has no package.json, so Gravity cannot find a configured check to run.' };
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
    const options = {
      verify: ['verify'],
      test: ['test:suite', 'test'],
      typecheck: ['typecheck', 'check'],
      build: ['build']
    }[String(checkName || '').toLowerCase()];
    const script = options?.find((name) => typeof scripts[name] === 'string' && scripts[name].trim());
    if (!script) return { ok: false, error: `No configured ${checkName} check was found in this project's package.json.` };
    return { ok: true, root, script, command: `npm run ${script}` };
  } catch (err) {
    return { ok: false, error: `Gravity could not read this project's check settings: ${err?.message || String(err)}` };
  }
}

function runProjectVerification(root, script, command, { timeoutMs = 10 * 60_000, isCancelled = null } = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let output = '';
    let settled = false;
    const safeEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/(?:API.?KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|VAULT|_PROXY|NPM_CONFIG_(?:USERCONFIG|GLOBALCONFIG|.*AUTH))/i.test(key)
    ));
    const allowedScripts = new Set(['verify', 'test:suite', 'test', 'typecheck', 'check', 'build']);
    if (!allowedScripts.has(script)) {
      return resolve({ ok: false, status: 'failed', tool: 'run_project_verification', path: '.', command, durationMs: 0, output: '', error: `Blocked disallowed script name: ${script}` });
    }
    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/s', '/c', `npm.cmd run ${script}`], { cwd: root, windowsHide: true, env: safeEnvironment })
      : spawn('npm', ['run', script], { cwd: root, windowsHide: true, env: safeEnvironment });
    const append = (chunk) => { output = (output + chunk.toString()).slice(-24_000); };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearInterval(cancelPoll);
      const body = output.trim() || (result.ok ? 'The configured project check completed without printed output.' : '');
      resolve({
        ...result,
        tool: 'run_project_verification',
        path: '.',
        command,
        durationMs: Date.now() - startedAt,
        output: command ? `Command: ${command}\n${body}` : body
      });
    };
    const stop = (status, message) => {
      if (process.platform === 'win32' && Number.isInteger(child.pid)) {
        try {
          require('child_process').execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
            windowsHide: true,
            stdio: 'ignore',
            timeout: 4000
          });
        } catch {}
      }
      try { child.kill(); } catch {}
      finish({ ok: false, status, error: message });
    };
    const timeout = setTimeout(() => stop('failed', 'The approved project check exceeded its 10 minute safety limit.'), timeoutMs);
    const cancelPoll = setInterval(() => {
      if (typeof isCancelled === 'function' && isCancelled()) stop('cancelled', 'The project check was stopped by the user.');
    }, 200);
    child.on('error', (err) => finish({ ok: false, status: 'failed', error: `Could not start the configured project check: ${err.message}` }));
    child.on('close', (code) => {
      if (settled) return;
      finish(code === 0
        ? { ok: true, status: 'done' }
        : { ok: false, status: 'failed', error: `The configured project check exited with code ${code}.` });
    });
  });
}

module.exports = { parseStructuredToolCall, executeWorkspaceTool, resolveWorkspacePath, resolveVerificationCheck, runProjectVerification };
