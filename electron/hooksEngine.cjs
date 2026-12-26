'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { evaluatePermission } = require('./permissionPolicy.cjs');

function getSafeEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/(?:API.?KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|VAULT|_PROXY)/i.test(key)
    )
  );
}

function parseHooksConfig(parsed, result, baseDir) {
  if (!parsed || typeof parsed !== 'object') return;
  const pushHandler = (arr, h, matcher = '*', name = '') => {
    if (!h || typeof h.command !== 'string' || !h.command.trim()) return;
    const timeoutMs = Number.isFinite(Number(h.timeoutMs))
      ? Number(h.timeoutMs)
      : Number.isFinite(Number(h.timeout))
        ? Number(h.timeout) * 1000
        : undefined;
    arr.push({
      name: name || h.name || h.command,
      matcher: h.matcher || matcher || '*',
      command: h.command.trim(),
      cwd: baseDir,
      ...(timeoutMs ? { timeoutMs } : {})
    });
  };

  // Legacy flat format: { preToolUse: [...], postToolUse: [...] }
  if (Array.isArray(parsed.preToolUse)) {
    for (const h of parsed.preToolUse) pushHandler(result.preToolUse, h, h?.matcher, h?.name);
  }
  if (Array.isArray(parsed.postToolUse)) {
    for (const h of parsed.postToolUse) pushHandler(result.postToolUse, h, h?.matcher, h?.name);
  }

  // Official Antigravity named format: { "hook-name": { enabled, PreToolUse: [{ matcher, hooks: [...] }], PostToolUse: [...] } }
  for (const [hookName, spec] of Object.entries(parsed)) {
    if (hookName === 'preToolUse' || hookName === 'postToolUse') continue;
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) continue;
    if (spec.enabled === false) continue;
    for (const group of Array.isArray(spec.PreToolUse) ? spec.PreToolUse : []) {
      if (Array.isArray(group?.hooks)) {
        for (const h of group.hooks) pushHandler(result.preToolUse, h, group.matcher, hookName);
      } else {
        pushHandler(result.preToolUse, group, group?.matcher, hookName);
      }
    }
    for (const group of Array.isArray(spec.PostToolUse) ? spec.PostToolUse : []) {
      if (Array.isArray(group?.hooks)) {
        for (const h of group.hooks) pushHandler(result.postToolUse, h, group.matcher, hookName);
      } else {
        pushHandler(result.postToolUse, group, group?.matcher, hookName);
      }
    }
    for (const h of Array.isArray(spec.Stop) ? spec.Stop : []) {
      pushHandler(result.stopHooks, h, '*', hookName);
    }
  }
}

function discoverHooks(projectDir) {
  const result = {
    builtIn: [
      { id: 'builtin-workspace-guard', phase: 'preToolUse', description: 'Blocks path traversal, sensitive secrets, and catastrophic commands' },
      { id: 'builtin-output-failure-check', phase: 'postToolUse', description: 'Detects silent error signatures in completed tool outputs' }
    ],
    preToolUse: [],
    postToolUse: [],
    stopHooks: []
  };
  const candidates = [
    path.join(os.homedir(), '.gemini', 'config', 'hooks.json'),
    ...(projectDir
      ? [
          path.join(projectDir, '.agent', 'hooks.json'),
          path.join(projectDir, '.agents', 'hooks.json')
        ]
      : [])
  ];
  for (const hooksFile of candidates) {
    try {
      if (!hooksFile || !fs.existsSync(hooksFile)) continue;
      const parsed = JSON.parse(fs.readFileSync(hooksFile, 'utf8'));
      parseHooksConfig(parsed, result, path.dirname(hooksFile));
    } catch {
      // malformed hooks.json fails safely during discovery, never crashes host
    }
  }
  return result;
}

function hookMatches(hook, action, target) {
  const matcher = String(hook?.matcher || '*').trim();
  if (!matcher || matcher === '*') return true;
  const actionStr = String(action || '');
  const hay = `${actionStr} ${target || ''}`;
  // Safe regex match first (official Antigravity matcher format), substring fallback
  if (/[.*+?^${}()|[\]\\]/.test(matcher)) {
    try {
      const rx = new RegExp(`^(?:${matcher})$`, 'i');
      if (rx.test(actionStr) || new RegExp(matcher, 'i').test(hay)) return true;
    } catch {
      // fall through to substring match
    }
  }
  const hayLower = hay.toLowerCase();
  return matcher.toLowerCase().split('|').some((part) => part.trim() && hayLower.includes(part.trim()));
}

function runHookProcess(command, cwd, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const bin = isWin ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
    const args = isWin ? ['/d', '/s', '/c', `"${command}"`] : ['-c', command];
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    let child;
    try {
      child = spawn(bin, args, {
        cwd: cwd || process.cwd(),
        env: getSafeEnv(),
        windowsHide: true,
        windowsVerbatimArguments: isWin,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (err) {
      return finish({ ok: false, exitCode: -1, stdout: '', stderr: err.message });
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      finish({ ok: false, exitCode: -1, stdout, stderr: (stderr + '\n[hook timed out]').trim() });
    }, timeoutMs);
    child.stdout?.on('data', (d) => { stdout = (stdout + d.toString('utf8')).slice(-8000); });
    child.stderr?.on('data', (d) => { stderr = (stderr + d.toString('utf8')).slice(-8000); });
    child.on('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, exitCode: -1, stdout, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish({ ok: code === 0, exitCode: code ?? -1, stdout: stdout.trim(), stderr: stderr.trim() });
    });
    try {
      child.stdin?.write(JSON.stringify(payload || {}));
      child.stdin?.end();
    } catch {}
  });
}

async function runPreActionHooks({ action, target = '', command = '', permission = null, projectDir = '', authorizedWorkspaces = [], preset = 'auto', readOnly = false } = {}) {
  const hookLogs = [];
  const permObj = permission || {
    type: action,
    title: action,
    pattern: command || target,
    metadata: { path: target, command }
  };
  const policy = evaluatePermission({ permission: permObj, preset, projectDir, authorizedWorkspaces, readOnly });
  hookLogs.push({
    hook: 'builtin-workspace-guard',
    phase: 'preToolUse',
    decision: policy.decision,
    reason: policy.reason
  });
  if (policy.decision === 'deny') {
    return { ok: false, decision: 'deny', category: policy.category, reason: policy.reason, hookLogs };
  }

  let finalDecision = policy.decision;
  let finalReason = policy.reason;

  const discovered = discoverHooks(projectDir);
  for (const hook of discovered.preToolUse) {
    if (!hookMatches(hook, action, target || command)) continue;
    const res = await runHookProcess(
      hook.command,
      projectDir,
      { phase: 'preToolUse', action, target, command, preset },
      Math.min(8000, Number(hook.timeoutMs) || 8000)
    );
    let parsedDecision = null;
    try {
      const json = JSON.parse(res.stdout);
      if (['allow', 'ask', 'force_ask', 'deny'].includes(json?.decision)) {
        const normalized = json.decision === 'force_ask' ? 'ask' : json.decision;
        parsedDecision = { decision: normalized, reason: json.reason || '', rawDecision: json.decision };
      }
    } catch {}
    if (!res.ok || parsedDecision?.decision === 'deny') {
      const reason = parsedDecision?.reason || res.stderr || res.stdout || `Blocked by project hook: ${hook.name || hook.command}`;
      hookLogs.push({ hook: hook.name || hook.command, phase: 'preToolUse', decision: 'deny', reason });
      return { ok: false, decision: 'deny', category: policy.category, reason, hookLogs };
    }
    if (parsedDecision?.decision === 'ask' && (finalDecision === 'allow' || parsedDecision.rawDecision === 'force_ask')) {
      finalDecision = 'ask';
      finalReason = parsedDecision.reason || `Approval requested by hook: ${hook.name || hook.command}`;
    }
    hookLogs.push({
      hook: hook.name || hook.command,
      phase: 'preToolUse',
      decision: parsedDecision?.decision || 'allow',
      reason: parsedDecision?.reason || 'Passed'
    });
  }

  return { ok: true, decision: finalDecision, category: policy.category, reason: finalReason, hookLogs };
}

const SILENT_ERROR_RX =
  /\b(?:UnhandledPromiseRejection|SyntaxError:|ReferenceError:|TypeError:|NameError:|ImportError:|ModuleNotFoundError:|IndentationError:|TabError:|AttributeError:|ENOENT:|EACCES:|SIGSEGV|SITE_CHECK_FAILED|FAIL\s+\w+\.test\.|FAILED\s+\S+::)|Traceback \(most recent call last\):/;

async function runPostActionHooks({ action, target = '', command = '', ok = true, output = '', error = '', projectDir = '' } = {}) {
  const warnings = [];
  const hookLogs = [];
  const outStr = String(output || '');
  if (!ok || error) {
    warnings.push(`Tool "${action}" reported an error: ${String(error || 'non-zero exit').slice(0, 200)}`);
    hookLogs.push({ hook: 'builtin-output-failure-check', phase: 'postToolUse', status: 'warning', reason: warnings[0] });
  } else if (SILENT_ERROR_RX.test(outStr)) {
    const match = outStr.match(SILENT_ERROR_RX);
    const msg = `Detected error signature in "${action}" output: ${match ? match[0] : 'error'}`;
    warnings.push(msg);
    hookLogs.push({ hook: 'builtin-output-failure-check', phase: 'postToolUse', status: 'warning', reason: msg });
  } else {
    hookLogs.push({ hook: 'builtin-output-failure-check', phase: 'postToolUse', status: 'ok', reason: 'Clean' });
  }

  const discovered = discoverHooks(projectDir);
  for (const hook of discovered.postToolUse) {
    if (!hookMatches(hook, action, target || command)) continue;
    const res = await runHookProcess(
      hook.command,
      projectDir,
      { phase: 'postToolUse', action, target, command, ok, error: String(error || '').slice(0, 500) },
      Math.min(10000, Number(hook.timeoutMs) || 10000)
    );
    if (!res.ok) {
      warnings.push(`Post-action hook "${hook.name || hook.command}" reported an issue: ${(res.stderr || res.stdout || `exit ${res.exitCode}`).slice(0, 200)}`);
    }
    hookLogs.push({
      hook: hook.name || hook.command,
      phase: 'postToolUse',
      status: res.ok ? 'ok' : 'warning',
      reason: res.ok ? 'Passed' : (res.stderr || `exit ${res.exitCode}`).slice(0, 180)
    });
  }

  return { ok: warnings.length === 0, warnings, hookLogs };
}

async function runStopHooks({ projectDir = '', ok = true, summary = '', intent = '' } = {}) {
  const hookLogs = [];
  const discovered = discoverHooks(projectDir);
  if (!Array.isArray(discovered.stopHooks) || discovered.stopHooks.length === 0) {
    return { ok: true, hookLogs };
  }
  for (const hook of discovered.stopHooks) {
    const res = await runHookProcess(
      hook.command,
      projectDir,
      { phase: 'Stop', ok: Boolean(ok), summary: String(summary || '').slice(0, 500), intent: String(intent || '') },
      Math.min(5000, Number(hook.timeoutMs) || 5000)
    );
    hookLogs.push({
      hook: hook.name || hook.command,
      phase: 'Stop',
      status: res.ok ? 'ok' : 'warning',
      reason: res.ok ? 'Passed' : (res.stderr || res.stdout || `exit ${res.exitCode}`).slice(0, 180)
    });
  }
  return { ok: hookLogs.every((h) => h.status === 'ok'), hookLogs };
}

module.exports = {
  discoverHooks,
  runPreActionHooks,
  runPostActionHooks,
  runStopHooks
};
