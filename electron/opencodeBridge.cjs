const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const {
  syncOllamaModelsToOpenCodeConfig,
  getOllamaBaseUrl,
  getConfiguredContextLength,
  fetchOllamaTags,
  inspectOllamaModel,
  startOllamaService,
  checkOllamaActiveModel
} = require('./ollamaManager.cjs');
const { parseStructuredToolCall, executeWorkspaceTool } = require('./localToolFallback.cjs');
const { loadProfiles, AUTO_MODEL_KEY } = require('./modelCapabilityProfiles.cjs');
const { runPreActionHooks, runPostActionHooks } = require('./hooksEngine.cjs');
const { EXCLUDED_MODEL_KEYS, isExcludedModelKey } = require('./modelCatalogPolicy.cjs');
const fileSafetyGuard = require('./fileSafetyGuard.cjs');
const { extractErrorText, classifyProviderError } = require('./providerAdapter.cjs');
const { modelSupportsVision } = require('./attachmentProcessor.cjs');

const DEFAULT_FAILOVER_CHAIN = [
  { providerID: 'opencode', id: 'muse-ember-1.1-free', label: 'Muse Ember 1.1 Free' },
  { providerID: 'opencode', id: 'nemotron-3.5-lightning-free', label: 'Nemotron 3.5 Lightning Free' },
  { providerID: 'opencode', id: 'flint-v1.1-free', label: 'Flint 1.1 Free' },
  { providerID: 'opencode', id: 'hy4-flash-free', label: 'HY4 Flash Free' },
  { providerID: 'opencode', id: 'iceman-free', label: 'Iceman Free' },
  { providerID: 'opencode', id: 'big-pickle', label: 'Big Pickle' },
  { providerID: 'ollama', id: 'qwen3-coder:30b', label: 'Qwen 3 Coder 30B (MoE Pro)' }
];

const LOCAL_STRUCTURED_TOOL_GUIDE = [
  '[Gravity Studio local tool adapter]',
  'Native tool calling is unavailable for this local model. If you need a project action, return exactly one JSON object and nothing else using this shape:',
  '{"name":"read_file","arguments":{"path":"relative/file/path"}}',
  'Allowed names: read_file, list_files, search_files, edit_file, run_project_verification.',
  'Use relative project paths. For edit_file, provide path, oldText, and newText; Gravity Studio will require one-time user approval before changing the existing file.',
  'For verification, request {"name":"run_project_verification","arguments":{"check":"verify"}} or choose test, typecheck, or build. Gravity Studio resolves only a named check already defined in package.json and asks you to approve the exact action before running it.',
  'Never request an arbitrary shell command, network access, deletion, or a tool name outside this list. If the task cannot be completed with these tools, explain the limitation in normal text.'
].join('\n');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function resolveOpencodeCli() {
  const desktopBundled = path.join(
    process.env.LOCALAPPDATA || '',
    'Programs',
    'ai.opencode.desktop',
    'resources',
    'opencode-cli.exe'
  );
  if (fs.existsSync(desktopBundled)) return desktopBundled;

  const npmBin = path.join(
    process.env.APPDATA || '',
    'npm',
    'node_modules',
    '@opencode',
    'cli',
    'bin',
    'opencode.exe'
  );
  if (fs.existsSync(npmBin)) return npmBin;

  return 'opencode';
}

function parseModelRef(modelStr) {
  if (!modelStr) return { providerID: 'opencode', id: 'muse-ember-1.1-free' };
  if (typeof modelStr === 'object' && modelStr.providerID && modelStr.id) {
    return { providerID: modelStr.providerID, id: modelStr.id };
  }
  const idx = String(modelStr).indexOf('/');
  if (idx === -1) return { providerID: 'opencode', id: String(modelStr) };
  return {
    providerID: String(modelStr).slice(0, idx),
    id: String(modelStr).slice(idx + 1)
  };
}

function getModelWaitPolicy(modelRef, requestedTimeoutMs, opts = {}) {
  const model = parseModelRef(modelRef);
  if (Number.isFinite(Number(requestedTimeoutMs)) && Number(requestedTimeoutMs) > 0) {
    const timeoutMs = Number(requestedTimeoutMs);
    const idleWaitMs = Number(opts?.idleWaitMs) > 0 ? Number(opts.idleWaitMs) : timeoutMs;
    return { maxWaitMs: timeoutMs, idleWaitMs, label: `${Math.ceil(timeoutMs / 1000)} seconds` };
  }

  if (model.providerID !== 'ollama') {
    if (opts?.isVideoProduction) {
      return { maxWaitMs: 25 * 60_000, idleWaitMs: 3 * 60_000, label: '25 minutes' };
    }
    return { maxWaitMs: 8 * 60_000, idleWaitMs: 4 * 60_000, label: '8 minutes' };
  }

  const id = String(model.id || '').toLowerCase();
  const size = Number(id.match(/(?:^|[:\-])(\d+(?:\.\d+)?)b(?:$|[-_])/i)?.[1] || 0);
  if (size >= 24) return { maxWaitMs: 45 * 60_000, idleWaitMs: 18 * 60_000, label: '45 minutes' };
  if (size >= 14) return { maxWaitMs: 35 * 60_000, idleWaitMs: 15 * 60_000, label: '35 minutes' };
  if (size >= 7) return { maxWaitMs: 25 * 60_000, idleWaitMs: 12 * 60_000, label: '25 minutes' };
  return { maxWaitMs: 15 * 60_000, idleWaitMs: 8 * 60_000, label: '15 minutes' };
}

function fingerprintMessages(messages, existingIds) {
  return (messages || [])
    .filter((message) => !existingIds.has(message.id))
    .map((message) => {
      const parts = (message.content || []).map((part) => {
        const text = String(part.text || '');
        const reasoning = String(part.reasoning || '');
        const output = typeof part.state?.output === 'string' ? part.state.output : '';
        return [
          part.type,
          part.name,
          part.state?.status,
          text.length,
          text.slice(-48),
          reasoning.length,
          reasoning.slice(-32),
          output.length,
          part.state?.metadata?.error ? 'metaerr' : '',
          part.state?.error ? extractErrorText(part.state.error).slice(0, 48) : ''
        ].join(':');
      }).join('|');
      return `${message.id}:${message.time?.updated || ''}:${message.time?.completed || ''}:${message.retry?.attempt || 0}:${parts}`;
    })
    .join('\n');
}

function formatActiveToolProgress(part) {
  const rawName = String(part?.name || part?.tool || 'tool').trim();
  const name = rawName.toLowerCase();
  const inp = part?.state?.input && typeof part.state.input === 'object' ? part.state.input : {};
  const rawPath = String(inp.filePath || inp.path || '').trim();
  const baseName = rawPath ? path.basename(rawPath.replace(/\\/g, '/')) : '';

  if (/^(edit|write|patch|create|delete|apply_patch|multiedit)/.test(name)) {
    return {
      name: rawName,
      label: baseName ? `Editing ${baseName}...` : 'Editing file...',
      isEdit: true
    };
  }
  if (/^read/.test(name)) {
    return {
      name: rawName,
      label: baseName ? `Reading ${baseName}...` : 'Reading file...',
      isEdit: false
    };
  }
  if (/^(grep|glob|find|search|ls|list)/.test(name)) {
    return { name: rawName, label: 'Searching codebase...', isEdit: false };
  }
  if (/^(bash|shell|run|terminal)/.test(name)) {
    return { name: rawName, label: 'Running command...', isEdit: false };
  }
  if (name === 'execute') {
    return { name: rawName, label: 'Running sandbox script...', isEdit: false };
  }
  if (/^(webfetch|web_fetch)$/.test(name)) {
    return { name: rawName, label: 'Fetching web page...', isEdit: false };
  }
  if (/^(websearch|web_search)$/.test(name)) {
    return { name: rawName, label: 'Searching the web...', isEdit: false };
  }
  const mcpMatch = name.match(/^(github|vercel|supabase|context7|playwright|browser|gravity-tools)[_-](.+)$/);
  if (mcpMatch) {
    const server = mcpMatch[1];
    const action = mcpMatch[2].replace(/[_-]+/g, ' ').trim();
    const serverLabel =
      server === 'github'
        ? 'Querying GitHub MCP'
        : server === 'vercel'
          ? 'Checking Vercel MCP'
          : server === 'supabase'
            ? 'Querying Supabase MCP'
            : server === 'playwright' || server === 'browser'
              ? 'Using Browser MCP'
              : server === 'gravity-tools'
                ? 'Running Gravity tool'
                : 'Querying Context7 MCP';
    return {
      name: rawName,
      label: action ? `${serverLabel} (${action})...` : `${serverLabel}...`,
      isEdit: false
    };
  }
  return { name: rawName, label: `Running ${rawName}...`, isEdit: false };
}

function describeToolActivity(message, part, index = 0) {
  const state = part?.state || {};
  const input = state.input && typeof state.input === 'object' ? state.input : {};
  const name = String(part?.name || 'tool').toLowerCase();
  const target = String(input.filePath || input.path || input.pattern || input.url || '').trim();
  const baseName = target.split(/[\\/]/).filter(Boolean).pop() || target;
  const command = String(input.command || input.cmd || '').trim();
  const description = String(input.description || '').trim();
  const rawStatus = String(state.status || '').toLowerCase();
  const errText = extractErrorText(state.error);
  const metaErr = state.metadata?.error === true;
  const status = errText || metaErr || /error|fail/.test(rawStatus)
    ? 'error'
    : /running|streaming|pending/.test(rawStatus)
      ? 'running'
      : 'done';
  let title = description || '';
  if (!title && /^(read|list|glob|find|grep|search)/.test(name)) {
    title = /^(grep|search|find|glob)/.test(name)
      ? `Searching the project${target ? ` for ${target}` : ''}`
      : `Reading ${baseName || 'project files'}`;
  } else if (!title && /^(edit|write|patch|create|delete)/.test(name)) {
    title = `${name === 'create' || name === 'write' ? 'Creating' : name === 'delete' ? 'Removing' : 'Updating'} ${baseName || 'a project file'}`;
  } else if (!title && /^(bash|shell|run|terminal)/.test(name)) {
    title = command ? `Running a project check: ${command}` : 'Running a project command';
  } else if (!title && /browser|playwright|web/.test(name)) {
    title = target ? `Checking ${target}` : 'Checking a web page';
  } else if (!title) {
    title = `Using ${part?.name || 'a project tool'}`;
  }
  const rawOutput = typeof state.output === 'string'
    ? state.output
    : state.output
      ? JSON.stringify(state.output)
      : '';
  const result = String(errText || rawOutput || (status === 'done' ? 'Completed' : metaErr ? 'Tool reported an error.' : '')).slice(0, 1000);
  const technicalDetails = command || JSON.stringify(input, null, 2).slice(0, 1600);
  return {
    id: `${message?.id || 'assistant'}:${part?.id || index}`,
    name: String(part?.name || 'tool'),
    title: String(title).slice(0, 180),
    status,
    target: target || undefined,
    technicalDetails,
    result,
    ...(errText || metaErr ? { error: errText || 'Tool reported an error.' } : {}),
    startedAt: Number(state.time?.start || state.time?.created || Date.now()),
    updatedAt: Date.now(),
    ...(status === 'running' ? {} : { completedAt: Number(state.time?.end || Date.now()) })
  };
}

class OpencodeBridge {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd();
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : () => {};
    this.onGoogleQuotaExhausted =
      typeof options.onGoogleQuotaExhausted === 'function' ? options.onGoogleQuotaExhausted : null;
    this.port = null;
    this.password = null;
    this.proc = null;
    this.baseUrl = null;
    this.authHeader = null;
    this.sseAbort = null;
    this.logs = [];
    this.started = false;
    this.activeRequestCount = 0;
    this.modelCooldowns = new Map();
    this.cachedGoogleCodingModels = [];
    this.sessionDirectories = new Map();
    this.pendingLocalApprovals = new Map();
  }

  isModelCoolingDown(modelKey) {
    const exp = this.modelCooldowns.get(modelKey);
    if (!exp) return false;
    if (Date.now() >= exp) {
      this.modelCooldowns.delete(modelKey);
      return false;
    }
    return true;
  }

  markModelUnhealthy(modelKey, durationMs = 90000) {
    if (!modelKey) return;
    this.modelCooldowns.set(modelKey, Date.now() + durationMs);
  }

  clearModelCooldown(modelKey) {
    if (!modelKey) return;
    this.modelCooldowns.delete(modelKey);
  }

  clearProviderCooldowns(providerID) {
    if (!providerID) return;
    const prefix = `${providerID}/`;
    for (const key of Array.from(this.modelCooldowns.keys())) {
      if (key.startsWith(prefix)) this.modelCooldowns.delete(key);
    }
  }

  async start() {
    if (this.started && this.proc && !this.proc.killed) {
      return this.getStatus();
    }
    this.port = await findFreePort();
    this.password = crypto.randomBytes(16).toString('hex');
    this.baseUrl = `http://127.0.0.1:${this.port}`;
    this.authHeader = 'Basic ' + Buffer.from(`opencode:${this.password}`).toString('base64');

    const cliPath = resolveOpencodeCli();
    await syncOllamaModelsToOpenCodeConfig().catch(() => {});
    const env = {
      ...process.env,
      OPENCODE_PASSWORD: this.password,
      OLLAMA_MODELS: process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models'),
      OLLAMA_CONTEXT_LENGTH: process.env.OLLAMA_CONTEXT_LENGTH || String(getConfiguredContextLength())
    };

    this.proc = spawn(cliPath, ['serve', '--hostname', '127.0.0.1', '--port', String(this.port)], {
      cwd: this.cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let procExited = false;
    let exitCode = null;
    const recordLog = (chunk) => {
      const text = chunk.toString('utf8');
      this.logs.push(text);
      if (this.logs.length > 80) this.logs.shift();
    };
    this.proc.stdout.on('data', recordLog);
    this.proc.stderr.on('data', recordLog);
    this.proc.on('exit', (code) => {
      procExited = true;
      exitCode = code;
      this.started = false;
      if (this.sseAbort) {
        try {
          this.sseAbort.abort();
        } catch {}
        this.sseAbort = null;
      }
      this.onEvent({ type: 'engine-exit', code });
    });

    // Wait up to 20s for /api/info to respond (abort early if process exits)
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (procExited) {
        throw new Error(`OpenCode server exited early (code ${exitCode}). Logs: ${this.logs.join('')}`);
      }
      try {
        const info = await this.request('GET', '/api/info');
        if (info && info.version) {
          this.started = true;
          this.startEventStream();
          this.warmUpMcp(this.cwd, { waitMs: 5500 }).catch(() => {});
          return { ok: true, version: info.version, port: this.port, cliPath };
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 350));
    }

    throw new Error(`OpenCode server failed to start within 20s. Logs: ${this.logs.join('')}`);
  }

  stop() {
    if (this.sseAbort) {
      try {
        this.sseAbort.abort();
      } catch {}
      this.sseAbort = null;
    }
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill('SIGTERM');
      } catch {}
      if (process.platform === 'win32' && this.proc.pid) {
        try {
          spawn('taskkill', ['/PID', String(this.proc.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore'
          });
        } catch {}
      }
    }
    this.proc = null;
    this.started = false;
  }

  async request(method, apiPath, body = null, timeoutMs = 30000) {
    if (!this.baseUrl) throw new Error('OpenCode server not initialized');
    const url = `${this.baseUrl}${apiPath}`;
    const headers = {
      Authorization: this.authHeader,
      Accept: 'application/json'
    };
    const init = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    };
    if (body !== null && body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch(url, init);
    const raw = await res.text();
    let parsed = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = raw;
      }
    }
    if (!res.ok) {
      const detail = typeof parsed === 'object' && parsed ? JSON.stringify(parsed) : raw;
      const err = new Error(`HTTP ${res.status} on ${method} ${apiPath}: ${detail}`);
      err.status = res.status;
      throw err;
    }
    return parsed;
  }

  startEventStream() {
    if (!this.baseUrl) return;
    if (this.sseAbort) {
      try {
        this.sseAbort.abort();
      } catch {}
    }
    const controller = new AbortController();
    this.sseAbort = controller;

    (async () => {
      while (!controller.signal.aborted && this.started) {
        try {
          const res = await fetch(`${this.baseUrl}/api/event`, {
            headers: {
              Authorization: this.authHeader,
              Accept: 'text/event-stream'
            },
            signal: controller.signal
          });
          if (!res.ok || !res.body) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          while (!controller.signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split(/\r?\n\r?\n/);
            buffer = chunks.pop() || '';
            for (const chunk of chunks) {
              const dataLines = chunk
                .split(/\r?\n/)
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trim());
              if (dataLines.length === 0) continue;
              const payload = dataLines.join('\n');
              try {
                const evt = JSON.parse(payload);
                this.onEvent({ type: 'opencode-event', event: evt });
              } catch {
                // ignore keepalive comments
              }
            }
          }
        } catch (err) {
          if (controller.signal.aborted) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    })();
  }

  async getStatus() {
    const [engine, ollama, mcp] = await Promise.all([
      (async () => {
        try {
          const info = await this.request('GET', '/api/info', null, 3000);
          return { ok: true, version: info.version, port: this.port };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      })(),
      (async () => {
        const status = await fetchOllamaTags(2500);
        return {
          ok: status.running,
          models: (status.models || []).map((m) => m.name),
          baseUrl: getOllamaBaseUrl(),
          error: status.error || undefined
        };
      })(),
      (async () => {
        try {
          const m = await this.request('GET', '/api/mcp', null, 3000);
          return m?.data || m || [];
        } catch {
          return [];
        }
      })()
    ]);
    return { engine, ollama, mcp };
  }

  async listModels() {
    const cliPath = resolveOpencodeCli();
    const cliEnv = {
      ...process.env,
      ...(this.password ? { OPENCODE_PASSWORD: this.password } : {})
    };
    let cliOutput = '';
    // Tier 1: Fast HTTP /api/model when engine is already started
    if (this.started && this.baseUrl) {
      try {
        const res = await this.request('GET', '/api/model', null, 5000);
        const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        if (list.length > 0) {
          cliOutput = list
            .filter((item) => item && item.providerID && (item.id || item.modelID))
            .map((item) => `${item.providerID}/${item.id || item.modelID}`)
            .join('\n');
        }
      } catch {
        // fall through to CLI
      }
    }
    // Tier 2: CLI against running server
    if (!cliOutput.trim() && this.started && this.baseUrl) {
      cliOutput = await new Promise((resolve) => {
        execFile(cliPath, ['--server', this.baseUrl, 'models'], { windowsHide: true, timeout: 10000, env: cliEnv }, (err, stdout) => {
          if (err || !stdout) resolve('');
          else resolve(stdout);
        });
      });
    }
    // Tier 3: Standalone CLI so models always load even during the brief cold-boot window
    if (!cliOutput.trim()) {
      cliOutput = await new Promise((resolve) => {
        execFile(cliPath, ['--standalone', 'models'], { windowsHide: true, timeout: 10000, env: cliEnv }, (err, stdout) => {
          if (err || !stdout) resolve('');
          else resolve(stdout);
        });
      });
    }

    const friendlyCatalog = {
      'google/gemini-4-neon': {
        name: 'Google Gemini 4 Neon (AI Studio)',
        badge: 'Google AI Studio · Latest Flagship',
        bestFor: 'Newest flagship Google AI coding & agent orchestration',
        rank: 1
      },
      'google/gemini-4-hydrogen': {
        name: 'Google Gemini 4 Hydrogen (AI Studio)',
        badge: 'Google AI Studio · Fast Flagship',
        bestFor: 'Fast Gemini 4 multi-step execution & tool calls',
        rank: 2
      },
      'google/gemini-4-carbon': {
        name: 'Google Gemini 4 Carbon (AI Studio)',
        badge: 'Google AI Studio · Gemini 4',
        bestFor: 'Balanced Gemini 4 coding & verification',
        rank: 3
      },
      'google/gemini-4-argon': {
        name: 'Google Gemini 4 Argon (AI Studio)',
        badge: 'Google AI Studio · Gemini 4',
        bestFor: 'High-speed Gemini 4 coding & edits',
        rank: 4
      },
      'google/gemini-3.8-flash': {
        name: 'Google Gemini 3.8 Flash (AI Studio)',
        badge: 'Google AI Studio · Latest Flash',
        bestFor: 'Newest Flash tier coding & rapid edits',
        rank: 5
      },
      'google/gemini-3.6-flash': {
        name: 'Google Gemini 3.6 Flash (AI Studio)',
        badge: 'Google AI Studio · Flash',
        bestFor: 'Fast Flash coding & everyday tasks',
        rank: 6
      },
      'google/gemini-3.1-pro-preview-customtools': {
        name: 'Google Gemini 3.1 Pro Custom Tools (AI Studio)',
        badge: 'Google AI Studio · Pro Tools',
        bestFor: 'Optimized for tool-heavy agentic debugging',
        rank: 7
      },
      'google/gemini-3.1-pro-preview': {
        name: 'Google Gemini 3.1 Pro (AI Studio)',
        badge: 'Google AI Studio · Pro',
        bestFor: 'Hardest architecture & complex multi-file debugging',
        rank: 8
      },
      'google/gemini-pro-latest': {
        name: 'Google Gemini Pro Latest (AI Studio)',
        badge: 'Google AI Studio · Pro Alias',
        bestFor: 'Deep reasoning & complex coding plans',
        rank: 9
      },
      'google/gemini-3-flash-preview': {
        name: 'Google Gemini 3 Flash (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Gemini 3 Flash coding & agentic tool calling',
        rank: 10
      },
      'google/gemini-3.5-flash-lite': {
        name: 'Google Gemini 3.5 Flash-Lite',
        badge: 'Google Gemini · Fast',
        bestFor: 'Lightweight quick edits and simple questions',
        rank: 12
      },
      'google/gemini-3.1-flash-lite': {
        name: 'Google Gemini 3.1 Flash-Lite',
        badge: 'Google Gemini · Fast',
        bestFor: 'Lightweight quick edits and simple questions',
        rank: 13
      },
      'google/gemini-flash-lite-latest': {
        name: 'Google Gemini Flash-Lite Latest',
        badge: 'Google Gemini · Alias',
        bestFor: 'Rolling alias for lightweight Gemini Flash-Lite',
        rank: 14
      },
      'opencode/deepseek-v4.1-flash-free': {
        name: 'DeepSeek V4.1 Flash Free',
        badge: 'Free Cloud · Private',
        bestFor: 'Everyday coding, bug fixes, and refactoring (Default Free Cloud)',
        rank: 15
      },
      'opencode/subq-savant-1.4-free': {
        name: 'SubQ Savant 1.4 Free',
        badge: 'Free Cloud · Giant Memory',
        bestFor: 'Huge projects & reading many files together',
        rank: 3
      },
      'opencode/nemotron-3.5-super-vl-free': {
        name: 'Nemotron 3.5 Super VL Free',
        badge: 'Free Cloud · Coding',
        bestFor: 'Verified free cloud coding & UI edits',
        rank: 4
      },
      'opencode/nemotron-3.5-lightning-free': {
        name: 'Nemotron 3.5 Lightning Free',
        badge: 'Free Cloud · Ultra Fast',
        bestFor: 'Quick small edits and instant answers',
        rank: 5
      },
      'opencode/mimo-v2.6-flash-free': {
        name: 'MiMo V2.6 Flash Free',
        badge: 'Free Cloud · Creative',
        bestFor: 'Building new app ideas & great backup when busy',
        rank: 6
      },
      'opencode/big-pickle': {
        name: 'Big Pickle',
        badge: 'OpenCode · Backup',
        bestFor: 'OpenCode cloud coding backup (check provider pricing/access)',
        rank: 7
      },
      'opencode/flint-v1.1-free': {
        name: 'Flint 1.1 Free',
        badge: 'Free Cloud · Backup',
        bestFor: 'Free cloud coding & tool-calling backup',
        rank: 8
      },
      'opencode/hy4-flash-free': {
        name: 'HY4 Flash Free',
        badge: 'Free Cloud · Fast Backup',
        bestFor: 'Free cloud flash backup',
        rank: 9
      },
      'opencode/iceman-free': {
        name: 'Iceman Free',
        badge: 'Free Cloud · Backup',
        bestFor: 'Free cloud coding backup',
        rank: 10
      },
      'opencode/muse-ember-1.1-free': {
        name: 'Muse Ember 1.1 Free',
        badge: 'Free Cloud · Backup',
        bestFor: 'Free cloud coding & planning backup',
        rank: 11
      },
      'ollama/qwen3-coder:30b': {
        name: 'Qwen 3 Coder 30B (MoE)',
        badge: 'Offline · Coding #1',
        bestFor: 'Best verified local coding & planning model (30.5B MoE, 3.3B active, 11.45 tok/s)',
        rank: 54
      },
      'openrouter/openrouter/free': {
        name: 'OpenRouter Auto Free Router',
        badge: 'Extra Cloud · Auto-Switch',
        bestFor: 'Automatically picks the best working free model on OpenRouter',
        rank: 1
      }
    };

    const models = [];
    const seen = new Set();
    const profiles = loadProfiles();
    const licenseInfo = (key) => {
      const tag = key.replace(/^ollama\//, '').split(':')[0].toLowerCase();
      if (tag === 'qwen3' || tag === 'qwen3-coder' || tag === 'devstral') {
        return { accessClass: 'free', accessType: 'open-license', accessLabel: 'Free model license', license: 'Apache-2.0', accessSource: 'https://ollama.com/library/' + tag };
      }
      if (tag === 'qwen2.5-coder') {
        return { accessClass: 'unknown', accessType: 'restricted-license', accessLabel: 'License terms apply', license: 'Qwen Research License', accessSource: 'https://ollama.com/library/qwen2.5-coder' };
      }
      return null;
    };

    const addLine = (rawLine, modelCapabilities = null) => {
      const key = rawLine.trim();
      if (!key || !key.includes('/')) return;
      if (seen.has(key)) {
        const existing = models.find((item) => item.key === key);
        if (existing && modelCapabilities) Object.assign(existing, modelCapabilities);
        return;
      }
      seen.add(key);
      const { providerID, id } = parseModelRef(key);
      const meta = friendlyCatalog[key];
      const isOffline = providerID === 'ollama';
      const isGoogle = providerID === 'google';
      const profile = profiles[key];
      if (isExcludedModelKey(key) || profile?.retired) return;
      const license = isOffline ? licenseInfo(key) : null;
      const isProviderFree = providerID === 'opencode' && /(?:^|[-/:])free(?:$|[-/:])/i.test(id);
      const { category, categoryLabel } = classifyModelCategory(key, providerID, id);
      const freeTierZeroQuota = Boolean(profile?.freeTierZeroQuota);
      const paidVerifiedCoding = Boolean(
        isGoogle &&
          (profile?.paidTier?.capabilities?.projectTask?.passed ||
            profile?.paidTier?.capabilities?.uiEditTask?.passed ||
            Number(profile?.paidTier?.scores?.coding || 0) >= 100)
      );
      const paidVerifiedChat = Boolean(
        isGoogle &&
          profile?.paidTier?.status === 'tested' &&
          profile?.paidTier?.capabilities?.conversation?.passed &&
          ['specialized', 'research'].includes(category)
      );
      const capabilityTestOutcome =
        profile?.capabilities?.projectTask?.passed || profile?.capabilities?.uiEditTask?.passed || Number(profile?.scores?.coding || 0) >= 100
          ? 'verified-coding'
          : profile?.status === 'tested' && profile?.capabilities?.conversation?.passed && ['specialized', 'research'].includes(category)
            ? 'verified-chat'
            : freeTierZeroQuota
              ? 'paid-only-on-free'
              : profile?.status === 'tested'
                ? 'failed'
                : paidVerifiedCoding
                  ? 'verified-coding'
                  : paidVerifiedChat
                    ? 'verified-chat'
                    : 'untested';
      const cleanSummary = (() => {
        const raw = String(profile?.summary || '').trim();
        if (!raw) return '';
        if (/503|high demand|overloaded|service unavailable/i.test(raw)) {
          return paidVerifiedCoding
            ? 'Temporarily busy on Free tier (503). Verified on your Paid key.'
            : 'Temporarily busy on Free tier (Google 503). Try again later.';
        }
        if (/stopped making progress|timed out|timeout/i.test(raw)) {
          return paidVerifiedCoding
            ? 'Timed out on Free tier. Verified on your Paid key.'
            : 'Timed out during Free-tier test — retry or pick another model.';
        }
        if (raw.includes('{') && raw.includes('}')) {
          return 'Could not complete Free-tier test — see Model details or switch keys.';
        }
        return raw;
      })();
      models.push({
        key,
        providerID,
        id,
        name: meta?.name || id,
        category,
        categoryLabel,
        badge:
          meta?.badge ||
          (isOffline
            ? 'Offline · Local model'
            : isGoogle
              ? 'Google Gemini · Account terms apply'
              : 'Cloud Model'),
        bestFor:
          (profile?.status === 'tested' && cleanSummary) || (isOffline ? 'Not tested by Gravity Studio yet.' : meta?.bestFor) ||
          (isOffline
            ? 'Not tested by Gravity Studio yet.'
            : isGoogle
              ? 'Google Gemini API model'
              : `Cloud model via ${providerID}`),
        isOffline,
        isFree: Boolean(license?.accessClass === 'free' || isProviderFree),
        accessClass: license?.accessClass || (isProviderFree ? 'free' : 'unknown'),
        accessType: license?.accessType || (isProviderFree ? 'free-tier' : isGoogle ? 'provider-tier' : 'provider-dependent'),
        accessLabel: license?.accessLabel || (isProviderFree ? 'Free on OpenCode · access may change' : 'Access depends on provider'),
        license: license?.license || null,
        accessSource: license?.accessSource || (isProviderFree ? 'https://opencode.ai/docs/models/' : null),
        accessDetails: license?.license === 'Qwen Research License'
          ? 'This model uses Alibaba Cloud’s Qwen Research License. Review its terms before commercial use.'
          : isProviderFree
            ? 'OpenCode currently lists this as a no-input-price model. Availability may be temporary and provider account access may be required.'
            : isGoogle
              ? 'Google API billing and free-tier eligibility depend on your active account, model and current provider terms.'
              : isOffline
                ? 'Gravity Studio has not verified the license for this local model yet.'
                : 'The provider account or subscription determines the cost for this model.',
        capabilityTestStatus: profile?.status === 'tested' ? 'tested' : 'untested',
        capabilityTestOutcome,
        freeTierZeroQuota,
        testedAt: profile?.testedAt || null,
        testedCapabilities: profile?.capabilities || null,
        capabilityScore: profile?.scores || null,
        vision: Boolean(
          modelCapabilities?.vision === true ||
            isGoogle ||
            key === 'opencode/deepseek-v4.1-flash-free' ||
            key === 'opencode/mimo-v2.6-flash-free' ||
            key === 'opencode/nemotron-3.5-super-vl-free'
        ),
        rank: meta?.rank || (isOffline ? 65 : 50),
        ...(modelCapabilities || {})
      });
    };

    for (const line of cliOutput.split(/\r?\n/)) {
      addLine(line);
    }

    // Also include live Ollama tags so any newly pulled model appears right away
    const localStatus = await fetchOllamaTags(2000);
    if (localStatus.running) {
      for (const m of models) {
        if (m.isOffline) {
          m.runtimeReady = false;
          m.badge = 'Offline · Not installed';
          m.bestFor = 'This model is not currently installed in Ollama.';
        }
      }
      for (const m of localStatus.models || []) {
        if (isExcludedModelKey(`ollama/${m.name}`)) continue;
        const capability = await inspectOllamaModel(m.name);
        addLine(`ollama/${m.name}`, capability.available ? {
          runtimeReady: true,
          capabilities: capability.capabilities,
          nativeToolCalling: capability.nativeToolCalling,
          vision: capability.vision,
          thinking: capability.thinking,
          contextLength: capability.contextLength,
          capabilitySource: capability.capabilitySource
        } : { runtimeReady: true });
      }
    } else {
      for (const m of models) {
        if (m.isOffline) {
          m.runtimeReady = false;
          m.badge = 'Offline · Engine Stopped';
          m.bestFor = 'Ollama is not running yet — click Start / reconnect in Models to use it.';
        }
      }
    }

    const rankedGoogleKeys = rankGoogleCodingModels(models.map((m) => m.key));
    this.cachedGoogleCodingModels = rankedGoogleKeys;
    const googleRankIndex = new Map(rankedGoogleKeys.map((k, idx) => [k, idx + 1]));
    for (const m of models) {
      if (m.providerID === 'google') {
        const gIdx = googleRankIndex.get(m.key);
        m.rank = gIdx ? gIdx : (m.category === 'research' ? 85 : m.category === 'specialized' ? 90 : 45);
      }
    }

    models.unshift({
      key: AUTO_MODEL_KEY,
      providerID: 'gravity',
      id: 'auto',
      name: 'Auto (Verified fit)',
      badge: 'Chooses from tested models',
      bestFor: 'Gravity picks a model only when its tested capabilities fit your request.',
      isOffline: false,
      isFree: false,
      accessClass: 'unknown',
      accessType: 'automatic',
      accessLabel: 'Uses your online/offline preference',
      capabilityTestStatus: 'automatic',
      rank: 0
    });

    models.sort((a, b) => (a.rank || 50) - (b.rank || 50) || a.name.localeCompare(b.name));
    return { models };
  }

  getBestGoogleModels(limit = 5, opts = {}) {
    const { allowPaidModels = false, profiles = null } = opts || {};
    const loadedProfiles = profiles || loadProfiles();
    const verifiedFreeTail = [
      'google/gemini-3-flash-preview',
      'google/gemini-3.5-flash-lite',
      'google/gemini-3.1-flash-lite',
      'google/gemini-flash-lite-latest'
    ];
    const fallbackKeys = [
      'google/gemini-4-neon',
      'google/gemini-4-hydrogen',
      'google/gemini-4-carbon',
      'google/gemini-3.8-flash',
      'google/gemini-3.1-pro-preview',
      ...verifiedFreeTail
    ];
    const rawKeys = [
      ...(this.cachedGoogleCodingModels && this.cachedGoogleCodingModels.length > 0
        ? this.cachedGoogleCodingModels
        : fallbackKeys),
      ...verifiedFreeTail
    ];
    const seen = new Set();
    const sourceKeys = [];
    for (const k of rawKeys) {
      if (!k || seen.has(k) || isExcludedModelKey(k)) continue;
      seen.add(k);
      sourceKeys.push(k);
    }

    const rankTier = (key) => {
      const p = loadedProfiles[key];
      if (!p || p.status !== 'tested') return 1; // untested
      if (isProfileFailedForFailover(p, allowPaidModels)) return 2; // failed / zero-quota on active tier
      const convPassed = allowPaidModels
        ? Boolean(p?.paidTier?.capabilities?.conversation?.passed || p?.capabilities?.conversation?.passed)
        : Boolean(p?.capabilities?.conversation?.passed);
      return convPassed ? 0 : 1;
    };

    const indexed = sourceKeys.map((key, idx) => ({ key, idx, tier: rankTier(key) }));
    indexed.sort((a, b) => a.tier - b.tier || a.idx - b.idx);

    return indexed.slice(0, limit).map(({ key }) => {
      const ref = parseModelRef(key);
      return {
        providerID: 'google',
        id: ref.id,
        label: `Google ${ref.id} (AI Studio)`
      };
    });
  }

  async listSessions(directory, opts = {}) {
    if (!this.started || !this.baseUrl) return [];
    const params = new URLSearchParams();
    params.set('limit', '100');
    params.set('order', 'desc');
    if (directory) params.set('directory', directory);
    const res = await this.request('GET', `/api/session?${params.toString()}`);
    const list = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
    if (opts && opts.includeChildren) return list;
    return list.filter((s) => !isInternalChildSession(s));
  }

  async createSession({ title, directory, model, parentID }) {
    const body = {
      title: title || 'New Coding Chat'
    };
    if (parentID) {
      body.parentID = parentID;
    }
    if (directory) {
      body.location = { directory };
    }
    if (model) body.model = parseModelRef(model);
    const res = await this.request('POST', '/api/session', body);
    const session = res?.data || res;
    if (session?.id && directory) this.sessionDirectories.set(session.id, path.resolve(directory));
    return session;
  }

  async getSessionDirectory(sessionID) {
    const cached = this.sessionDirectories.get(sessionID);
    if (cached) return cached;
    try {
      const res = await this.request('GET', `/api/session/${encodeURIComponent(sessionID)}`);
      const session = res?.data || res;
      const directory = session?.directory || session?.location?.directory || session?.workspace?.directory;
      if (directory) {
        const resolved = path.resolve(directory);
        this.sessionDirectories.set(sessionID, resolved);
        return resolved;
      }
    } catch {}
    return null;
  }

  async deleteSession(sessionID) {
    return this.request('DELETE', `/api/session/${encodeURIComponent(sessionID)}`);
  }

  async setSessionModel(sessionID, model) {
    return this.request('POST', `/api/session/${encodeURIComponent(sessionID)}/model`, {
      model: parseModelRef(model)
    });
  }

  async getMessages(sessionID) {
    const sid = encodeURIComponent(sessionID);
    try {
      const res = await this.request('GET', `/api/session/${sid}/message?limit=1000&order=desc`);
      if (Array.isArray(res?.data)) {
        return [...res.data].reverse();
      }
    } catch {}
    try {
      const res = await this.request('GET', `/api/session/${sid}/message?limit=1000&order=asc`);
      if (Array.isArray(res?.data)) {
        return res.data;
      }
    } catch {}
    const res = await this.request('GET', `/api/session/${sid}/message?limit=200&order=asc`);
    return res?.data || [];
  }

  async getDiffs(sessionID) {
    const res = await this.request('GET', `/api/session/${encodeURIComponent(sessionID)}/diff`);
    return res?.data || [];
  }

  async getPermissions(sessionID) {
    const res = await this.request(
      'GET',
      `/api/session/${encodeURIComponent(sessionID)}/permission`
    );
    return res?.data || res || [];
  }

  async replyPermission(sessionID, requestID, decision, message = null) {
    const localRequest = this.pendingLocalApprovals.get(requestID);
    if (localRequest && localRequest.sessionID === sessionID) {
      this.pendingLocalApprovals.delete(requestID);
      localRequest.resolve(decision === 'reject' ? 'reject' : 'once');
      return { ok: true, localToolApproval: true };
    }
    const body = { decision };
    if (message) body.message = message;
    return this.request(
      'POST',
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
      body
    );
  }

  async interruptSession(sessionID) {
    return this.request('POST', `/api/session/${encodeURIComponent(sessionID)}/interrupt`, {});
  }

  emitLocalToolActivity(sessionID, id, name, status, input, output = '', error = '', model = '') {
    const activity = {
      id,
      name,
      status,
      title: `${status === 'running' ? 'Using' : status === 'failed' || status === 'error' ? 'Could not use' : status === 'rejected' ? 'Not approved' : status === 'cancelled' ? 'Stopped' : 'Used'} ${name.replace(/_/g, ' ')}`,
      input,
      output,
      error,
      ...(model ? { model } : {}),
      ...(status === 'running' ? { startedAt: Date.now() } : {}),
      updatedAt: Date.now()
    };
    this.onEvent({ type: 'local-tool-activity', sessionID, activity });
    return activity;
  }

  async requestLocalToolApproval(sessionID, request, isCancelled) {
    const requestID = `local-tool-${crypto.randomBytes(8).toString('hex')}`;
    let resolveDecision;
    const response = new Promise((resolve) => { resolveDecision = resolve; });
    this.pendingLocalApprovals.set(requestID, { sessionID, resolve: resolveDecision });
    const isVerification = request.approvalKind === 'verification';
    const permission = {
      id: requestID,
      type: isVerification ? 'bash' : 'edit',
      title: isVerification ? `Run approved project check: ${request.command}` : `Edit ${request.path} (one exact text replacement)`,
      pattern: isVerification ? request.command : request.path,
      metadata: { source: 'local-model-tool-fallback', oneTimeOnly: true, action: isVerification ? 'configured-project-verification' : 'exact-file-edit' }
    };
    this.onEvent({ type: 'local-tool-approval-requested', sessionID, permissions: [permission] });

    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      if (typeof isCancelled === 'function' && isCancelled()) {
        this.pendingLocalApprovals.delete(requestID);
        this.onEvent({ type: 'local-tool-approval-resolved', sessionID, requestID });
        return 'reject';
      }
      let timerId = null;
      const decision = await Promise.race([
        response,
        new Promise((resolve) => { timerId = setTimeout(() => resolve(null), 250); })
      ]);
      if (timerId) clearTimeout(timerId);
      if (decision) {
        this.onEvent({ type: 'local-tool-approval-resolved', sessionID, requestID });
        return decision;
      }
    }
    this.pendingLocalApprovals.delete(requestID);
    this.onEvent({ type: 'local-tool-approval-resolved', sessionID, requestID });
    return 'reject';
  }

  async waitForSessionIdle(sessionID, { timeoutMs = 4000, drainMs = 350 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const msgs = await this.getMessages(sessionID);
        if (!Array.isArray(msgs) || msgs.length === 0) break;
        const latest = msgs[msgs.length - 1];
        const latestAsst = [...msgs].reverse().find((m) => m && m.type === 'assistant');
        const isIdle = latest?.type === 'idle' || (latestAsst && typeof latestAsst.time?.completed === 'number');
        if (isIdle) break;
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (drainMs > 0) {
      await new Promise((r) => setTimeout(r, drainMs));
    }
  }

  async runLocalStructuredTool({ sessionID, text, workspaceDir, isCancelled, onActivity, isChildSession = false, model = '', allowStudioCommands = false }) {
    const parsed = parseStructuredToolCall(text);
    if (!parsed) return { handled: false };
    if (!parsed.ok) return { handled: true, ok: false, error: parsed.error };
    if (isChildSession && ['edit_file', 'run_project_verification'].includes(parsed.tool)) {
      return { handled: true, ok: false, error: 'This action needs one-time approval in the main chat. A child agent cannot approve it, so it was not run.' };
    }

    const root = workspaceDir || await this.getSessionDirectory(sessionID);
    if (!root) {
      return { handled: true, ok: false, error: 'Gravity Studio could not confirm this conversation’s project folder, so it did not run the model’s tool request.' };
    }
    const activityId = `local-tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const input = { ...parsed.arguments };
    const preHook = await runPreActionHooks({
      action: parsed.tool,
      target: parsed.arguments?.path || '',
      command: parsed.arguments?.check || '',
      projectDir: root,
      preset: 'review'
    });
    if (!preHook.ok || preHook.decision === 'deny') {
      const reason = preHook.reason || 'Blocked by Gravity Studio pre-action safety hook.';
      this.emitLocalToolActivity(sessionID, activityId, parsed.tool, 'failed', input, '', reason, model);
      return { handled: true, ok: false, status: 'failed', error: reason, tool: parsed.tool, hookLogs: preHook.hookLogs };
    }
    const startedActivity = this.emitLocalToolActivity(sessionID, activityId, parsed.tool, 'running', input, '', '', model);
    if (typeof onActivity === 'function') {
      try {
        onActivity({ id: activityId, title: startedActivity.title, name: parsed.tool, status: 'running', model, updatedAt: startedActivity.updatedAt });
      } catch {}
    }
    const publish = (status, output, error = '') => {
      const activity = this.emitLocalToolActivity(sessionID, activityId, parsed.tool, status, input, output, error, model);
      if (typeof onActivity === 'function') {
        try {
          onActivity({
            id: activityId,
            title: activity.title,
            name: parsed.tool,
            status,
            model,
            result: output,
            error,
            updatedAt: activity.updatedAt,
            technicalDetails: JSON.stringify({ tool: parsed.tool, input, output, error }, null, 2)
          });
        } catch {}
      }
    };

    let result = await executeWorkspaceTool({ ok: true, tool: parsed.tool, arguments: parsed.arguments }, { workspaceDir: root, isCancelled, allowStudioCommands });
    if (result.requiresApproval) {
      const decision = await this.requestLocalToolApproval(sessionID, result, isCancelled);
      if (decision !== 'once') {
        const cancelled = Boolean(isCancelled?.());
        const noun = result.approvalKind === 'verification' ? 'project check' : 'file edit';
        const error = cancelled ? `The ${noun} was stopped before approval.` : `The ${noun} was not approved, so it was not run.`;
        publish(cancelled ? 'cancelled' : 'rejected', '', error);
        return {
          handled: true,
          ok: false,
          userCancelled: cancelled,
          userRejected: !cancelled,
          error,
          tool: parsed.tool,
          path: result.path
        };
      }
      result = await executeWorkspaceTool({ ok: true, tool: parsed.tool, arguments: parsed.arguments }, { workspaceDir: root, approved: true, isCancelled, allowStudioCommands });
    }
    const postHook = await runPostActionHooks({
      action: parsed.tool,
      target: result.path || parsed.arguments?.path || '',
      command: result.command || '',
      ok: Boolean(result.ok),
      output: result.output || '',
      error: result.error || '',
      projectDir: root
    }).catch(() => ({ ok: true, warnings: [], hookLogs: [] }));
    if (!result.ok) {
      const status = result.status === 'cancelled' || isCancelled?.() ? 'cancelled' : 'failed';
      if (result.command) input.command = result.command;
      publish(status, result.output || '', result.error || 'The local tool could not finish.');
      return { handled: true, ok: false, status, userCancelled: status === 'cancelled', error: result.error || 'The local tool could not finish.', tool: parsed.tool, hookLogs: [...(preHook.hookLogs || []), ...(postHook.hookLogs || [])] };
    }
    if (result.command) input.command = result.command;
    const outputWithWarnings = postHook.warnings?.length
      ? `${result.output || ''}\n[Post-action check: ${postHook.warnings.join('; ')}]`.trim()
      : (result.output || `${parsed.tool.replace(/_/g, ' ')} finished for ${result.path || '.'}.`);
    publish('done', outputWithWarnings);
    return {
      handled: true,
      ok: true,
      tool: parsed.tool,
      path: result.path,
      command: result.command,
      output: outputWithWarnings,
      status: result.status || 'done',
      hookLogs: [...(preHook.hookLogs || []), ...(postHook.hookLogs || [])]
    };
  }

  async listBuiltinSkills(directory) {
    const q = directory
      ? `?location[directory]=${encodeURIComponent(directory)}`
      : '';
    const res = await this.request('GET', `/api/skill${q}`).catch(() => ({ data: [] }));
    return res?.data || [];
  }

  async listMcpServers(directory) {
    if (!this.started || !this.baseUrl) return [];
    const q = directory
      ? `?location[directory]=${encodeURIComponent(directory)}`
      : '';
    const res = await this.request('GET', `/api/mcp${q}`).catch(() => ({ data: [] }));
    return res?.data || res || [];
  }

  async warmUpMcp(directory, { waitMs = 6000, expectedServers = [] } = {}) {
    if (!this.started || !this.baseUrl) return [];
    const targetDir = directory || this.cwd;
    const q = targetDir ? `?location[directory]=${encodeURIComponent(targetDir)}` : '';
    const parseStatusMap = (items) => {
      const m = new Map();
      const list = Array.isArray(items) ? items : Array.isArray(items?.data) ? items.data : [];
      for (const it of list) {
        if (!it || !it.name) continue;
        const st = it.status && typeof it.status === 'object' ? it.status.status : it.status;
        m.set(it.name, String(st || '').toLowerCase());
      }
      return m;
    };
    const isTerminalStatus = (st) => ['connected', 'needs_auth', 'error', 'failed', 'disabled'].includes(st);

    let current = await this.listMcpServers(targetDir).catch(() => []);
    let map = parseStatusMap(current);
    const needsBoot = map.size === 0;
    const needsWait = expectedServers.length > 0 && expectedServers.some((name) => !isTerminalStatus(map.get(name)));
    if (!needsBoot && !needsWait) return current;

    // OpenCode v2.5.1 boots location services (and local/remote MCPs) lazily on first directory-scoped provider request.
    if (needsBoot) {
      await this.request('GET', `/api/provider${q}`, null, 4000).catch(() => {});
    }

    const deadline = Date.now() + Math.max(800, Number(waitMs) || 6000);
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      current = await this.listMcpServers(targetDir).catch(() => []);
      map = parseStatusMap(current);
      if (expectedServers.length > 0) {
        if (expectedServers.every((name) => isTerminalStatus(map.get(name)))) break;
      } else if (map.size > 0 && Array.from(map.values()).every(isTerminalStatus)) {
        break;
      }
    }
    return current;
  }

  async listProviderCredentials(integrationID = null) {
    const res = await this.request('GET', '/api/credential');
    const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
    if (!integrationID) return list;
    return list.filter((c) => c && c.integrationID === integrationID);
  }

  async connectProviderKey(integrationID, key, label = null) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) throw new Error('API key cannot be empty');
    try {
      const creds = await this.listProviderCredentials(integrationID);
      const existing = creds.find(
        (c) => c && c.value?.type === 'key' && String(c.value?.key || '').trim() === cleanKey
      );
      if (existing?.id) {
        if (!existing.active) {
          await this.request('POST', `/api/credential/${encodeURIComponent(existing.id)}/activate`);
        }
        return { ok: true, id: existing.id, activated: true, existing: true };
      }
      const createdRes = await this.request('POST', '/api/credential', {
        integrationID,
        label: String(label || `${integrationID} API key`).trim(),
        value: { type: 'key', key: cleanKey },
        activate: true
      });
      const created = createdRes?.data || createdRes;
      if (created?.id && created.active !== true) {
        await this.request('POST', `/api/credential/${encodeURIComponent(created.id)}/activate`);
      }
      return { ok: true, id: created?.id || null, activated: true, existing: false };
    } catch (err) {
      if (err && Number(err.status) === 404) {
        return this.request('POST', `/api/integration/${encodeURIComponent(integrationID)}/connect/key`, {
          key: cleanKey
        });
      }
      throw err;
    }
  }

  async verifyActiveProviderKey(integrationID, expectedRawKey) {
    const expected = String(expectedRawKey || '').trim();
    const creds = await this.listProviderCredentials(integrationID);
    const active = creds.find((c) => c && c.active === true) || null;
    const rawActive = String(active?.value?.key || '').trim();
    const masked =
      rawActive.length >= 10
        ? `${rawActive.slice(0, 4)}••••${rawActive.slice(-4)}`
        : rawActive
          ? '••••'
          : null;
    return {
      ok: Boolean(active && expected && rawActive === expected),
      activeId: active?.id || null,
      activeLabel: active?.label || null,
      activeMasked: masked
    };
  }

  async sendPrompt({ sessionID, text, files, skills, metadata, model }) {
    if (model) {
      await this.setSessionModel(sessionID, model);
    }
    const body = { text };
    if (Array.isArray(files) && files.length > 0) body.files = files;
    if (Array.isArray(skills) && skills.length > 0) body.skills = skills;
    if (metadata) body.metadata = metadata;
    const res = await this.request(
      'POST',
      `/api/session/${encodeURIComponent(sessionID)}/prompt`,
      body
    );
    return res?.data || res;
  }

  async waitForTurnCompletion(sessionID, existingIds, timeoutMs = 90000, opts = {}) {
    const emitSessionUpdates = opts.emitSessionUpdates !== false;
    const isCancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : null;
    const start = Date.now();
    let lastProgressAt = start;
    let lastFingerprint = '';
    let lastProgressEventAt = 0;
    let lastProgressSig = '';
    let lastOllamaPsPollAt = 0;
    let ollamaActiveModel = null;
    let finalCompletedAt = null;
    let firstResponseAt = null;
    let maxRetryAttempt = 0;
    const filesInspected = new Set();
    const filesModified = new Set();
    const completedToolIds = new Set();
    const checkedWritePartIds = new Set();
    const safetyGuard = opts.safetyGuard && opts.safetyGuard.baseline ? opts.safetyGuard : null;
    const idleWaitMs = Number(opts.idleWaitMs) > 0 ? Number(opts.idleWaitMs) : timeoutMs;
    const lastToolStates = new Map();
    const isLocalModel = String(opts.modelKey || '').startsWith('ollama/');

    const buildMetrics = () => ({
      timeToFirstResponseMs: firstResponseAt !== null ? Math.max(0, firstResponseAt - start) : null,
      elapsedMs: Date.now() - start,
      toolCallCount: completedToolIds.size || lastToolStates.size,
      retryCount: maxRetryAttempt,
      filesInspected: Array.from(filesInspected),
      filesModified: Array.from(filesModified)
    });

    while (Date.now() - start < timeoutMs) {
      if (isCancelled && isCancelled()) {
        return {
          messages: [],
          assistant: null,
          hasOutput: false,
          error: { type: 'aborted', message: 'Stopped by user' },
          metrics: buildMetrics()
        };
      }
      const [messages, permissions] = await Promise.all([
        this.getMessages(sessionID),
        this.getPermissions(sessionID).catch(() => [])
      ]);

      if (Array.isArray(permissions) && permissions.length > 0 && typeof opts.onPermissions === 'function') {
        try {
          await opts.onPermissions(sessionID, permissions);
        } catch {}
      }

      if (emitSessionUpdates) {
        this.onEvent({
          type: 'session-messages-updated',
          sessionID,
          messages,
          permissions
        });
      }

      const newMessages = messages.filter((m) => !existingIds.has(m.id));
      const fingerprint = fingerprintMessages(messages, existingIds);
      if (fingerprint !== lastFingerprint) {
        lastFingerprint = fingerprint;
        lastProgressAt = Date.now();
      }
      const newAssistants = newMessages.filter((m) => m.type === 'assistant');
      const latest = newAssistants[newAssistants.length - 1];

      // Track first response, tool files, retries & thinking state across all assistant messages
      let hasTextOutput = false;
      let hasReasoning = false;
      for (const msg of newAssistants) {
        const ra = Number(msg?.retry?.attempt || 0);
        if (ra > maxRetryAttempt) maxRetryAttempt = ra;
        for (let idx = 0; idx < (msg.content || []).length; idx++) {
          const part = msg.content[idx];
          if (part.type === 'text' && part.text && part.text.trim()) {
            hasTextOutput = true;
            if (firstResponseAt === null) firstResponseAt = Date.now();
          } else if (part.type === 'reasoning' || (typeof part.reasoning === 'string' && part.reasoning.trim())) {
            hasReasoning = true;
            if (firstResponseAt === null) firstResponseAt = Date.now();
          } else if (part.type === 'tool') {
            if (firstResponseAt === null) firstResponseAt = Date.now();
            const partId = `${msg.id || 'a'}:${part.id || idx}`;
            const rawStatus = String(part.state?.status || '').toLowerCase();
            if (!['running', 'streaming', 'pending'].includes(rawStatus)) {
              completedToolIds.add(partId);
            }
            const tName = String(part.name || '').toLowerCase();
            const tInput = part.state?.input && typeof part.state.input === 'object' ? part.state.input : {};
            const tTarget = String(tInput.filePath || tInput.path || '').trim();
            if (tTarget) {
              if (/^(edit|write|patch|create|delete)/.test(tName)) filesModified.add(tTarget);
              else if (/^(read|list|glob|find|grep|search)/.test(tName)) filesInspected.add(tTarget);
            }
            // Mid-turn Safety Guard: catch destructive full-file `write` overwrites immediately BEFORE build/packaging runs!
            if (
              safetyGuard &&
              (tName === 'write' || tName === 'write_file') &&
              tTarget &&
              !['running', 'streaming', 'pending'].includes(rawStatus) &&
              !checkedWritePartIds.has(partId)
            ) {
              checkedWritePartIds.add(partId);
              const check = await fileSafetyGuard
                .inspectFileOnDiskAgainstBaseline(
                  safetyGuard.projectDir,
                  safetyGuard.baseline,
                  tTarget,
                  { userPrompt: safetyGuard.userPrompt || '' }
                )
                .catch(() => ({ ok: true }));
              if (!check.ok) {
                await this.interruptSession(sessionID).catch(() => {});
                const restored = await fileSafetyGuard
                  .restoreFileFromBaseline(
                    safetyGuard.projectDir,
                    safetyGuard.baseline,
                    check.relPath
                  )
                  .catch(() => ({ ok: false }));
                this.onEvent({
                  type: 'safety-guard-triggered',
                  sessionID,
                  file: check.relPath,
                  reasons: check.reasons,
                  restored: Boolean(restored.ok)
                });
                return {
                  messages,
                  assistant: latest,
                  hasOutput: true,
                  truncationInterrupted: {
                    file: check.relPath,
                    reasons: check.reasons,
                    restored: Boolean(restored.ok)
                  },
                  metrics: buildMetrics()
                };
              }
            }
          }
        }
      }

      const retryErr = latest?.retry?.error;
      if (retryErr) {
        const retryWaitMs = Math.max(
          Number(retryErr.retryAfterMs || 0),
          latest.retry?.at ? Number(latest.retry.at) - Date.now() : 0
        );
        const attempt = Number(latest.retry?.attempt || 0);
        if (
          isZeroFreeTierQuotaError(retryErr) ||
          isRetiredModelError(retryErr) ||
          retryWaitMs > 25_000 ||
          (attempt >= 2 && (
            Number(retryErr.status) === 429 ||
            Number(retryErr.status) === 503 ||
            /rate-limit|free-limit|invalid-request/i.test(String(retryErr.type || '')) ||
            /high demand|overloaded|service unavailable/i.test(String(retryErr.message || ''))
          ))
        ) {
          await this.interruptSession(sessionID).catch(() => {});
          return { messages, assistant: latest, hasOutput: false, error: retryErr, metrics: buildMetrics() };
        }
      }
      const hasIdleAfter = newMessages.some((m) => m.type === 'idle');
      if (typeof opts.onActivity === 'function') {
        for (const msg of newAssistants) {
          for (let index = 0; index < (msg.content || []).length; index++) {
            const part = msg.content[index];
            if (part.type !== 'tool') continue;
            const activity = describeToolActivity(msg, part, index);
            const prior = lastToolStates.get(activity.id);
            const signature = `${activity.status}|${activity.status === 'running' ? '' : activity.result || ''}`;
            if (prior === signature) continue;
            lastToolStates.set(activity.id, signature);
            try {
              opts.onActivity(activity);
            } catch {}
          }
        }
      }
      const activeToolParts = [];
      let didEditFiles = false;
      for (const msg of newAssistants) {
        for (const part of msg.content || []) {
          if (part.type !== 'tool') continue;
          const info = formatActiveToolProgress(part);
          if (info.isEdit) didEditFiles = true;
          if (['running', 'streaming'].includes(String(part.state?.status || '').toLowerCase())) {
            activeToolParts.push(info);
          }
        }
      }
      const activeToolCount = activeToolParts.length;
      const currentActiveTool = activeToolParts[activeToolParts.length - 1] || null;
      // Keep the turn alive while a local tool (e.g. Blender, Depth parallax, FFmpeg, Whisper) is actively executing
      if (activeToolCount > 0) {
        lastProgressAt = Date.now();
      }

      // For local Ollama models, verify whether Ollama /api/ps is actively running the model
      if (isLocalModel && Date.now() - lastProgressAt >= 15_000 && Date.now() - lastOllamaPsPollAt >= 15_000) {
        lastOllamaPsPollAt = Date.now();
        try {
          const ps = await checkOllamaActiveModel(1500);
          ollamaActiveModel = ps.active ? (ps.models[0]?.name || opts.modelKey) : null;
        } catch {
          ollamaActiveModel = null;
        }
      } else if (!isLocalModel || Date.now() - lastProgressAt < 15_000) {
        ollamaActiveModel = null;
      }

      const activeState = retryErr
        ? 'retrying'
        : activeToolCount > 0
          ? 'running_tools'
          : hasTextOutput
            ? 'streaming'
            : ollamaActiveModel
              ? 'local_generating'
              : hasReasoning
                ? 'thinking'
                : 'preparing';
      const activeToolName = currentActiveTool?.name || '';
      const activeToolLabel = currentActiveTool?.label || '';
      const progressSig = `${activeState}|${activeToolName}|${activeToolCount}|${didEditFiles ? 1 : 0}`;
      if (progressSig !== lastProgressSig || Date.now() - lastProgressEventAt >= 3_000) {
        lastProgressSig = progressSig;
        lastProgressEventAt = Date.now();
        const progress = {
          type: 'model-progress',
          sessionID,
          isChildSession: Boolean(opts.isChildSession),
          model: opts.modelKey || '',
          elapsedMs: Date.now() - start,
          sinceLastProgressMs: Date.now() - lastProgressAt,
          timeToFirstTokenMs: firstResponseAt !== null ? Math.max(0, firstResponseAt - start) : null,
          hasOutput: hasTextOutput,
          activeToolCount,
          completedToolCount: completedToolIds.size,
          activeState,
          activeToolName: activeToolName || undefined,
          activeToolLabel: activeToolLabel || undefined,
          didEditFiles,
          ollamaActiveModel,
          maxWaitMs: timeoutMs,
          idleWaitMs
        };
        this.onEvent(progress);
        if (typeof opts.onProgress === 'function') {
          try {
            opts.onProgress(progress);
          } catch {}
        }
      }

      // Guard: if the model invoked OpenCode's blocking interactive "question" tool,
      // interrupt immediately and convert questions into plain Markdown chat text.
      let blockedQuestionPart = null;
      for (const msg of newAssistants) {
        for (const part of msg.content || []) {
          if (
            part.type === 'tool' &&
            part.name === 'question' &&
            (part.state?.status === 'running' || part.state?.status === 'streaming')
          ) {
            blockedQuestionPart = part;
          }
        }
      }
      if (blockedQuestionPart) {
        await this.interruptSession(sessionID).catch(() => {});
        const rawQuestions = blockedQuestionPart.state?.input?.questions;
        const formatted = Array.isArray(rawQuestions) && rawQuestions.length > 0
          ? rawQuestions
              .map((q, idx) => {
                const opts = Array.isArray(q.options)
                  ? q.options.map((o) => `  - ${o.label || o}`).join('\n')
                  : '';
                return `${idx + 1}. **${q.question || q.header || 'Clarification'}**\n${opts}`;
              })
              .join('\n\n')
          : 'Please clarify how you would like me to proceed before I make any edits.';
        const fallbackAssistant = latest
          ? {
              ...latest,
              content: [
                ...(Array.isArray(latest.content) ? latest.content : []),
                { type: 'text', text: formatted }
              ]
            }
          : { id: `q-${Date.now()}`, type: 'assistant', content: [{ type: 'text', text: formatted }] };
        return {
          messages,
          assistant: fallbackAssistant,
          hasOutput: true,
          error: null,
          metrics: buildMetrics()
        };
      }

      const isToolStep = Boolean(
        latest && (latest.finish === 'tool-calls' || latest.finish === 'tool_calls')
      );
      const isFinalAssistantDone = Boolean(
        latest && latest.time && typeof latest.time.completed === 'number' && !isToolStep
      );
      if (isFinalAssistantDone) {
        if (finalCompletedAt === null) finalCompletedAt = Date.now();
      } else {
        finalCompletedAt = null;
      }

      const hasAssistantError = Boolean(latest && (latest.error || latest.metadata?.error));
      const fallbackSettled =
        isFinalAssistantDone && finalCompletedAt !== null && Date.now() - finalCompletedAt >= 2000;

      if (hasIdleAfter || (isFinalAssistantDone && (hasAssistantError || fallbackSettled))) {
        const hasTextOrTool = newAssistants.some(
          (msg) =>
            Array.isArray(msg.content) &&
            msg.content.some(
              (part) =>
                (part.type === 'text' && part.text && part.text.trim().length > 0) ||
                part.type === 'tool'
            )
        );
        const textAssistants = newAssistants.filter(
          (msg) =>
            Array.isArray(msg.content) &&
            msg.content.some((part) => part.type === 'text' && part.text && part.text.trim().length > 0)
        );
        const bestAssistant = textAssistants[textAssistants.length - 1] || latest || null;
        const errInfo = bestAssistant?.error || bestAssistant?.metadata?.error || null;
        if (!hasTextOrTool && !errInfo && hasIdleAfter && newAssistants.length === 0) {
          return {
            messages,
            assistant: null,
            hasOutput: false,
            error: 'Model ended turn without a reply',
            metrics: buildMetrics()
          };
        }
        return {
          messages,
          assistant: bestAssistant,
          hasOutput: hasTextOrTool,
          error: errInfo,
          metrics: buildMetrics()
        };
      }

      const idleForMs = Date.now() - lastProgressAt;
      const firstTokenTimeoutMs = Number(opts.firstTokenTimeoutMs) > 0
        ? Number(opts.firstTokenTimeoutMs)
        : (!isLocalModel ? 60_000 : 0);
      if (
        !isLocalModel &&
        firstTokenTimeoutMs > 0 &&
        firstResponseAt === null &&
        activeToolCount === 0 &&
        completedToolIds.size === 0 &&
        !hasReasoning &&
        !hasTextOutput &&
        Date.now() - start >= firstTokenTimeoutMs
      ) {
        await this.interruptSession(sessionID).catch(() => {});
        await this.waitForSessionIdle(sessionID, { timeoutMs: 3000, drainMs: 350 });
        throw new Error(`Cloud model did not respond within ${Math.round(firstTokenTimeoutMs / 1000)}s — failing over to next model.`);
      }
      // Only trigger idle stall timeout if Ollama does NOT confirm an active model running in memory
      if (activeToolCount === 0 && idleForMs >= idleWaitMs && !ollamaActiveModel) {
        await this.interruptSession(sessionID).catch(() => {});
        throw new Error(`The model stopped making progress after ${Math.ceil(idleForMs / 60_000)} minutes. The request is still safe to retry.`);
      }
      await new Promise((r) => setTimeout(r, 700));
    }
    await this.interruptSession(sessionID).catch(() => {});
    throw new Error(`The model did not finish within ${opts.maxWaitLabel || Math.ceil(timeoutMs / 60_000) + ' minutes'}. The request is still safe to retry.`);
  }

  async sendPromptAndWait({
    sessionID,
    text,
    files,
    skills,
    metadata,
    model,
    workspaceDir = null,
    autoFailover = true,
    timeoutMs = null,
    forceLocalStructuredToolFallback = false,
    isChildSession = false,
    emitSessionUpdates = !isChildSession,
    isCancelled = null,
    onActivity = null,
    onProgress = null,
    onModelChange = null,
    onPermissions = null,
    networkPreference = 'either',
    allowPaidModels = false,
    paidAutoFallbackEnabled = false,
    safetyGuard = null,
    isVideoProduction = false
  }) {
    const currentModel = parseModelRef(model);
    const requestedTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : null;
    const reqIsOffline = networkPreference === 'offline' || currentModel.providerID === 'ollama';
    const candidates = reqIsOffline && currentModel.providerID !== 'ollama'
      ? []
      : [{ ...currentModel, label: `${currentModel.providerID}/${currentModel.id}` }];
    const allowLocalBackups = networkPreference !== 'online';
    if (autoFailover) {
      const loadedProfiles = loadProfiles();
      let installedLocal = [];
      if (allowLocalBackups) {
        try {
          const status = await fetchOllamaTags(1500);
          installedLocal = (status.models || []).map((m) => String(m.name || '').trim()).filter(Boolean);
        } catch {}
      }
      const prefOrder = ['qwen3:8b', 'qwen3-coder:30b', 'devstral:24b'];
      installedLocal = installedLocal.filter((tag) => !isExcludedModelKey(`ollama/${tag}`));
      installedLocal.sort((a, b) => {
        const ia = prefOrder.indexOf(a);
        const ib = prefOrder.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
      const dynamicLocalBackups = installedLocal.map((tag) => ({
        providerID: 'ollama', id: tag, label: `Offline PC (${tag})`
      }));

      // A locally selected model (or offline preference) is a strict privacy boundary:
      // prompts must never be sent to Google, OpenCode-hosted, or any cloud provider.
      const googleBackups =
        process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY
          ? this.getBestGoogleModels(6, { allowPaidModels, profiles: loadedProfiles }).filter((item) => {
              const key = `${item.providerID}/${item.id}`;
              if (isExcludedModelKey(key)) return false;
              return !isProfileFailedForFailover(loadedProfiles[key], allowPaidModels);
            })
          : [];
      const opencodeBackups = DEFAULT_FAILOVER_CHAIN.filter((item) => {
        if (item.providerID === 'ollama') return false;
        const key = `${item.providerID}/${item.id}`;
        if (isExcludedModelKey(key)) return false;
        if (!allowPaidModels && key === 'opencode/big-pickle') return false;
        return !isProfileFailedForFailover(loadedProfiles[key], allowPaidModels);
      });
      // Interleave verified Google Free + OpenCode Free backups so if one provider hits 429, failover immediately lands on a healthy model
      const cloudBackups = [];
      const maxLen = Math.max(googleBackups.length, opencodeBackups.length);
      for (let k = 0; k < maxLen && cloudBackups.length < 10; k++) {
        if (k < googleBackups.length) cloudBackups.push(googleBackups[k]);
        if (k < opencodeBackups.length && cloudBackups.length < 10) cloudBackups.push(opencodeBackups[k]);
      }
      const backups = reqIsOffline
        ? dynamicLocalBackups
        : [
            ...cloudBackups,
            ...(allowLocalBackups ? dynamicLocalBackups.slice(0, 2) : [])
          ];
      for (const item of backups) {
        if (candidates.some((c) => c.providerID === item.providerID && c.id === item.id)) continue;
        candidates.push(item);
      }
    }

    const hasVisualFiles = Array.isArray(files) && files.some((f) => typeof f?.uri === 'string' && /^data:(?:image\/|application\/pdf)/i.test(f.uri));
    const filteredCandidates = reqIsOffline
      ? candidates.filter((c) => c.providerID === 'ollama')
      : candidates;
    if (reqIsOffline && filteredCandidates.length === 0) {
      let localFallbackTag = 'qwen3-coder:30b';
      try {
        const status = await fetchOllamaTags(1500);
        const found = (status.models || [])
          .map((m) => String(m.name || '').trim())
          .filter((tag) => tag && !isExcludedModelKey(`ollama/${tag}`));
        if (found.length > 0) {
          localFallbackTag = found.includes('qwen3-coder:30b') ? 'qwen3-coder:30b' : found[0];
        } else {
          return {
            ok: false,
            error: 'Offline-only mode is enabled, but no local Ollama model is installed or reachable. Start Ollama or switch network preference.',
            messages: [],
            model: currentModel,
            attemptedModels: []
          };
        }
      } catch {
        return {
          ok: false,
          error: 'Offline-only mode is enabled, but local Ollama is not responding. Start Ollama or switch network preference.',
          messages: [],
          model: currentModel,
          attemptedModels: []
        };
      }
      filteredCandidates.push({ providerID: 'ollama', id: localFallbackTag, label: `Offline PC (${localFallbackTag})` });
    }
    const orderedCandidates = filteredCandidates
      .map((c, idx) => {
        const key = `${c.providerID}/${c.id}`;
        const isOff = c.providerID === 'ollama';
        const cooling = this.isModelCoolingDown(key);
        const bucket = !reqIsOffline && isOff ? (cooling ? 3 : 2) : cooling ? 1 : 0;
        const visionRank = hasVisualFiles && idx > 0 ? (modelSupportsVision(key) ? 0 : 1) : 0;
        return { c, idx, bucket, visionRank };
      })
      .sort((a, b) => a.bucket - b.bucket || a.visionRank - b.visionRank || a.idx - b.idx)
      .map((r) => r.c);

    const turnGroupId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const completedFallbackActions = new Map();
    const repeatedFallbackActions = new Map();
    let workspaceRevision = 0;
    let lastError = null;
    let lastAttemptedModelKey = null;
    const attemptedModels = [];
    let rotatedFreeKeys = 0;
    let triedPaidFallback = false;
    let triedAutoStartOllama = false;
    let lastAttemptEndedIdle = true;
    const maybeAutoStartOfflineOllama = async (afterIdx) => {
      if (
        triedAutoStartOllama ||
        !autoFailover ||
        !allowLocalBackups ||
        reqIsOffline ||
        orderedCandidates.some((c) => c.providerID === 'ollama')
      ) {
        return false;
      }
      if (afterIdx !== orderedCandidates.length - 1) return false;
      triedAutoStartOllama = true;
      try {
        this.onEvent({
          type: 'failover-notice',
          sessionID,
          isChildSession: Boolean(isChildSession),
          from: lastAttemptedModelKey || 'cloud',
          to: 'ollama/starting',
          toLabel: 'Starting Offline PC Ollama…'
        });
        await startOllamaService();
        await syncOllamaModelsToOpenCodeConfig().catch(() => {});
        const status = await fetchOllamaTags(5000);
        const prefOrder = ['qwen3:8b', 'qwen3-coder:30b', 'devstral:24b'];
        const tags = (status?.models || [])
          .map((m) => String(m.name || '').trim())
          .filter((tag) => tag && !isExcludedModelKey(`ollama/${tag}`));
        tags.sort((a, b) => {
          const ia = prefOrder.indexOf(a);
          const ib = prefOrder.indexOf(b);
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        const localAdds = tags.slice(0, 2).map((tag) => ({
          providerID: 'ollama',
          id: tag,
          label: `Offline PC (${tag})`
        }));
        if (localAdds.length > 0) {
          orderedCandidates.push(...localAdds);
          return true;
        }
      } catch {}
      return false;
    };
    const aggMetrics = {
      timeToFirstResponseMs: null,
      modelCallCount: 0,
      toolCallCount: 0,
      retryCount: 0,
      filesInspected: new Set(),
      filesModified: new Set()
    };
    const mergeTurnMetrics = (m) => {
      if (!m) return;
      if (aggMetrics.timeToFirstResponseMs === null && Number.isFinite(m.timeToFirstResponseMs)) {
        aggMetrics.timeToFirstResponseMs = m.timeToFirstResponseMs;
      }
      aggMetrics.toolCallCount += Number(m.toolCallCount || 0);
      aggMetrics.retryCount += Number(m.retryCount || 0);
      for (const f of m.filesInspected || []) aggMetrics.filesInspected.add(f);
      for (const f of m.filesModified || []) aggMetrics.filesModified.add(f);
    };
    const snapshotMetrics = () => ({
      timeToFirstResponseMs: aggMetrics.timeToFirstResponseMs,
      modelCallCount: aggMetrics.modelCallCount,
      toolCallCount: aggMetrics.toolCallCount,
      retryCount: aggMetrics.retryCount,
      filesInspected: Array.from(aggMetrics.filesInspected),
      filesModified: Array.from(aggMetrics.filesModified)
    });
    this.activeRequestCount += 1;
    try {
      for (let i = 0; i < orderedCandidates.length; i++) {
        if (typeof isCancelled === 'function' && isCancelled()) {
          return { ok: false, aborted: true, error: 'Stopped by user', messages: [], metrics: snapshotMetrics() };
        }
        const candidate = orderedCandidates[i];
        const candidateKey = `${candidate.providerID}/${candidate.id}`;
        const waitPolicy = getModelWaitPolicy(candidate, requestedTimeoutMs, { isVideoProduction });
        if (i > 0 && !requestedTimeoutMs) {
          const size = Number(String(candidate.id || '').match(/(?:^|[:\-])(\d+(?:\.\d+)?)b/i)?.[1] || 0);
          const fallbackMaxMs = candidate.providerID === 'ollama'
            ? (size >= 24 ? 25 * 60_000 : 15 * 60_000)
            : (isVideoProduction ? 15 * 60_000 : 6 * 60_000);
          const fallbackIdleMs = candidate.providerID === 'ollama'
            ? (size >= 24 ? 12 * 60_000 : 8 * 60_000)
            : (isVideoProduction ? 150_000 : 120_000);
          waitPolicy.maxWaitMs = Math.min(waitPolicy.maxWaitMs, fallbackMaxMs);
          waitPolicy.idleWaitMs = Math.min(waitPolicy.idleWaitMs, fallbackIdleMs);
          waitPolicy.label = `${Math.ceil(waitPolicy.maxWaitMs / 60_000)} minute fallback window`;
        }
        try {
          const before = await this.getMessages(sessionID);
          const existingIds = new Set(before.map((m) => m.id));
          const previousModelKey = lastAttemptedModelKey;
          if (i > 0 && previousModelKey && previousModelKey !== candidateKey) {
            if (!lastAttemptEndedIdle) {
              await this.interruptSession(sessionID).catch(() => {});
            }
            await this.waitForSessionIdle(sessionID, { timeoutMs: 3500, drainMs: 350 });
            this.onEvent({
              type: 'failover-notice',
              sessionID,
              isChildSession: Boolean(isChildSession),
              from: previousModelKey,
              to: candidateKey,
              toLabel: candidate.label
            });
          }
          lastAttemptedModelKey = candidateKey;
          if (!attemptedModels.includes(candidateKey)) attemptedModels.push(candidateKey);
          if (typeof onModelChange === 'function') {
            try {
              onModelChange({ model: candidateKey, label: candidate.label, previousModel: previousModelKey });
            } catch {}
          }
          const effectiveText =
            candidate.providerID === 'ollama' && String(text || '').length > 28000
              ? `${String(text).slice(0, 7500)}\n\n...[condensed to fit this local model's context]...\n\n${String(text).slice(-19500)}`
              : text;
          let candidateText = effectiveText;
          if (candidate.providerID === 'ollama') {
            const capability = await inspectOllamaModel(candidate.id);
            if (forceLocalStructuredToolFallback || !capability.available || !capability.nativeToolCalling) {
              const studioHint = isVideoProduction
                ? '\nFor Video Production Studio runs, you may also request {"name":"write_file","arguments":{"path":"outputs/<run>/assemble.py","content":"..."}} (to create scene specs/scripts inside outputs/ or projects/) and {"name":"run_studio_command","arguments":{"command":"<single allowlisted studio_engine.py, qa_inspector.py, ffmpeg, blender, or outputs/*.py command>"}} (no &&, ||, or ;).'
                : '';
              candidateText = `${LOCAL_STRUCTURED_TOOL_GUIDE}${studioHint}\n\n${effectiveText}`;
            }
          }
          this.onEvent({
            type: 'active-model-changed',
            sessionID,
            isChildSession: Boolean(isChildSession),
            model: candidateKey,
            label: candidate.label
          });
          let candidateFiles = files;
          if (hasVisualFiles && !modelSupportsVision(candidateKey)) {
            candidateFiles = (Array.isArray(files) ? files : []).filter(
              (f) => !(typeof f?.uri === 'string' && /^data:(?:image\/|application\/pdf)/i.test(f.uri))
            );
            candidateText = `[Note: Failover backup model "${candidate.label}" is text-only, so raw image/PDF binaries were withheld. Rely on the extracted text, tables, and offline OCR already provided inside <attached_files>.]\n\n${candidateText}`;
          }
          aggMetrics.modelCallCount += 1;
          await this.sendPrompt({
            sessionID,
            text: candidateText,
            files: candidateFiles,
            skills,
            metadata: {
              ...(metadata || {}),
              turnGroupId,
              isFailoverRetry: i > 0,
              failoverAttempt: i
            },
            model: candidate
          });
          const initialResult = await this.waitForTurnCompletion(sessionID, existingIds, waitPolicy.maxWaitMs, {
            emitSessionUpdates,
            isCancelled,
            idleWaitMs: waitPolicy.idleWaitMs,
            firstTokenTimeoutMs: candidate.providerID === 'ollama' ? 0 : (i === 0 ? 35_000 : 25_000),
            maxWaitLabel: waitPolicy.label,
            isChildSession,
            modelKey: candidateKey,
            onActivity,
            onProgress,
            onPermissions,
            safetyGuard
          });
          mergeTurnMetrics(initialResult.metrics);
          let turnResult = initialResult;
          if (candidate.providerID === 'ollama' && !initialResult.error && initialResult.hasOutput) {
            const MAX_FALLBACK_TOOLS = isVideoProduction ? 24 : 8;
            let fallbackTurns = 0;
            while (fallbackTurns <= MAX_FALLBACK_TOOLS) {
              const fallbackText = extractAssistantText(turnResult.assistant);
              const parsedPreview = parseStructuredToolCall(fallbackText);
              if (!parsedPreview) break;
              if (fallbackTurns >= MAX_FALLBACK_TOOLS) {
                turnResult = {
                  ...turnResult,
                  localToolFallbackError: 'The local model reached the safe-tool limit before finishing. No additional tool request was run.'
                };
                break;
              }
              const fingerprintKey = parsedPreview.tool === 'edit_file'
                ? { tool: parsedPreview.tool, arguments: parsedPreview.arguments }
                : { tool: parsedPreview.tool, arguments: parsedPreview.arguments, rev: workspaceRevision };
              const fingerprint = crypto.createHash('sha256')
                .update(JSON.stringify(fingerprintKey))
                .digest('hex');
              let fallback;
              if (completedFallbackActions.has(fingerprint)) {
                const repeated = (repeatedFallbackActions.get(fingerprint) || 0) + 1;
                repeatedFallbackActions.set(fingerprint, repeated);
                if (repeated > 1) {
                  turnResult = {
                    ...turnResult,
                    localToolFallbackError: 'The local model repeated the same project action after Gravity Studio already returned its result. No duplicate action was run.'
                  };
                  break;
                }
                const prior = completedFallbackActions.get(fingerprint);
                fallback = {
                  ...prior,
                  output: `This exact action already completed successfully earlier in this turn. Gravity Studio did not run it again. Reuse its result below.\n\n${prior.output || ''}`,
                  duplicateSuppressed: true
                };
              } else {
                fallback = await this.runLocalStructuredTool({
                  sessionID,
                  text: fallbackText,
                  workspaceDir,
                  isCancelled,
                  onActivity,
                  isChildSession,
                  model: candidateKey,
                  allowStudioCommands: Boolean(isVideoProduction)
                });
                if (fallback.ok) {
                  completedFallbackActions.set(fingerprint, fallback);
                  if (fallback.tool === 'edit_file' || fallback.tool === 'write_file') workspaceRevision += 1;
                }
              }
              if (!fallback.handled) break;
              if (fallback.userCancelled || fallback.status === 'cancelled' || isCancelled?.()) {
                return { ok: false, aborted: true, error: 'Stopped by user', messages: turnResult.messages, model: candidate };
              }
              if (fallback.userRejected) {
                return {
                  ok: false,
                  userRejected: true,
                  error: fallback.error,
                  messages: turnResult.messages,
                  model: candidate
                };
              }
              if (!fallback.ok) {
                turnResult = { ...turnResult, localToolFallbackError: fallback.error };
                break;
              }
              fallbackTurns += 1;

              const completedMessages = Array.isArray(turnResult.messages) ? turnResult.messages : [];
              const continuationIds = new Set(completedMessages.map((message) => message.id));
              const toolSummary = fallback.path
                ? `Gravity Studio completed the approved ${fallback.tool.replace(/_/g, ' ')} action for ${fallback.path}.`
                : `Gravity Studio completed the safe ${fallback.tool.replace(/_/g, ' ')} action.`;
              const toolOutput = String(fallback.output || '').slice(0, 12_000);
              await this.sendPrompt({
                sessionID,
                text: [
                  '[Gravity Studio local tool result]',
                  toolSummary,
                  toolOutput ? `Result:\n${toolOutput}` : '',
                  'Continue the original user request. Use another safe workspace tool if needed, then give a normal-language final response. Do not repeat the tool request you just completed.'
                ].filter(Boolean).join('\n\n'),
                model: candidate,
                metadata: {
                  ...(metadata || {}),
                  displayPrompt: toolSummary,
                  localToolContinuation: true,
                  isInternalTurn: true,
                  turnGroupId
                }
              });
              turnResult = await this.waitForTurnCompletion(sessionID, continuationIds, waitPolicy.maxWaitMs, {
                emitSessionUpdates,
                isCancelled,
                idleWaitMs: waitPolicy.idleWaitMs,
                maxWaitLabel: waitPolicy.label,
                isChildSession,
                modelKey: candidateKey,
                onActivity,
                onProgress,
                onPermissions,
                safetyGuard
              });
              if (isCancelled?.() || isExplicitUserCancel(turnResult.error)) {
                return { ok: false, aborted: true, error: 'Stopped by user', messages: turnResult.messages, model: candidate };
              }
              if (turnResult.error || !turnResult.hasOutput) break;
            }
          }
          const result = turnResult;
          if (result.truncationInterrupted) {
            return {
              ok: false,
              truncationInterrupted: result.truncationInterrupted,
              error: `Safety Guard stopped an accidental overwrite of ${result.truncationInterrupted.file}: ${result.truncationInterrupted.reasons.join('; ')}`,
              messages: result.messages,
              assistant: result.assistant,
              model: candidate,
              metrics: snapshotMetrics()
            };
          }
          const userCancelledNow = typeof isCancelled === 'function' && Boolean(isCancelled());
          if (userCancelledNow || isExplicitUserCancel(result.error)) {
            return {
              ok: false,
              aborted: true,
              error: 'Stopped by user',
              messages: result.messages,
              model: candidate
            };
          }
          const hasToolParts = Boolean(
            result.assistant &&
              Array.isArray(result.assistant.content) &&
              result.assistant.content.some((p) => p.type === 'tool')
          );
          const brokenReplyReason = result.localToolFallbackError
            ? 'tool_json'
            : !hasToolParts
            ? classifyBrokenAgentReplyText(extractAssistantText(result.assistant))
            : null;
          const brokenAgentReply = Boolean(brokenReplyReason);
          if (result.error || !result.hasOutput || brokenAgentReply) {
            lastAttemptEndedIdle = true;
            const errForCooldown = result.error || (brokenReplyReason === 'provider_limit_refusal'
              ? { type: 'provider.free-limit', status: 429, message: 'Provider returned a rate-limit refusal.' }
              : brokenAgentReply ? 'broken_agent_reply' : 'empty_response');
            this.markModelUnhealthy(candidateKey, getCooldownForError(errForCooldown));
            lastError = new Error(result.localToolFallbackError || (
              isZeroFreeTierQuotaError(result.error)
                ? `${candidate.label || candidateKey} has 0 free-tier quota on Google AI Studio. Switch to your Paid Google key in Models, or choose a Free model.`
                : isRetiredModelError(result.error)
                  ? `${candidate.label || candidateKey} is no longer available from Google. Choose a newer model such as Gemini 3.5 Flash-Lite.`
                  : brokenReplyReason === 'provider_limit_refusal'
                    ? 'The provider is temporarily rate-limiting requests. Choose another model or try again later.'
                    : brokenAgentReply
                      ? 'The model suggested a workspace action in text but did not execute it.'
                      : result.error
                        ? JSON.stringify(result.error)
                        : 'Model returned an empty response'
            ));
            if (
              candidate.providerID === 'google' &&
              isQuotaOrAuthError(errForCooldown) &&
              rotatedFreeKeys < 4 &&
              this.onGoogleQuotaExhausted
            ) {
              const rot = await this.onGoogleQuotaExhausted({
                error: errForCooldown,
                allowPaid: false,
                inFlightCount: this.activeRequestCount
              }).catch(() => null);
              if (rot?.switched) {
                rotatedFreeKeys += 1;
                this.clearProviderCooldowns('google');
                this.onEvent({
                  type: 'failover-notice',
                  sessionID,
                  isChildSession: Boolean(isChildSession),
                  from: candidateKey,
                  to: candidateKey,
                  toLabel: `${rot.entry?.label || rot.label || 'Gemini Free'} (${candidate.id})`
                });
                i -= 1;
                continue;
              } else if (rot?.hasPaidStandby) {
                this.onEvent({
                  type: 'gemini-free-exhausted',
                  sessionID,
                  isChildSession: Boolean(isChildSession),
                  paidKeyId: rot.paidKeyId,
                  paidLabel: rot.paidLabel || 'Gemini Paid'
                });
              }
            }
            const atCloudEnd =
              i === orderedCandidates.length - 1 ||
              orderedCandidates[i + 1]?.providerID === 'ollama';
            const canAttemptPaidFallback = Boolean(allowPaidModels || paidAutoFallbackEnabled);
            if (autoFailover && canAttemptPaidFallback && !reqIsOffline && atCloudEnd && !triedPaidFallback && this.onGoogleQuotaExhausted) {
              triedPaidFallback = true;
              const paidRot = await this.onGoogleQuotaExhausted({
                error: errForCooldown,
                allowPaid: true,
                inFlightCount: this.activeRequestCount
              }).catch(() => null);
              if (paidRot?.switched) {
                this.clearProviderCooldowns('google');
                const bestPaid = this.getBestGoogleModels(1, { allowPaidModels: true })[0] || {
                  providerID: 'google',
                  id: 'gemini-4-neon'
                };
                orderedCandidates.splice(i + 1, 0, {
                  providerID: 'google',
                  id: bestPaid.id,
                  label: `${paidRot.entry?.label || paidRot.label || 'Gemini Paid'} (Paid)`
                });
                continue;
              }
            }
            if (!autoFailover || i === orderedCandidates.length - 1) {
              const addedLocal = await maybeAutoStartOfflineOllama(i);
              if (addedLocal) continue;
              return {
                ok: false,
                error: lastError.message,
                messages: result.messages,
                model: candidate,
                attemptedModels,
                rawToolJson: brokenReplyReason === 'tool_json' || brokenReplyReason === 'embedded_tool_json',
                brokenReplyReason: brokenReplyReason || undefined
              };
            }
            continue;
          }
          this.clearModelCooldown(candidateKey);
          return {
            ok: true,
            messages: result.messages,
            assistant: result.assistant,
            model: candidate,
            attemptedModels,
            failedOverFrom: i > 0 ? `${currentModel.providerID}/${currentModel.id}` : null,
            metrics: snapshotMetrics()
          };
        } catch (err) {
          lastAttemptEndedIdle = false;
          if ((typeof isCancelled === 'function' && isCancelled()) || isExplicitUserCancel(err)) {
            return { ok: false, aborted: true, error: 'Stopped by user', messages: [], model: candidate, attemptedModels };
          }
          this.markModelUnhealthy(candidateKey, getCooldownForError(err));
          lastError = err;
          if (
            i > 0 &&
            (!autoFailover || i === orderedCandidates.length - 1) &&
            classifyProviderError(err).category === 'timeout'
          ) {
            if (autoFailover && i === orderedCandidates.length - 1) {
              const addedLocal = await maybeAutoStartOfflineOllama(i);
              if (addedLocal) continue;
            }
            return {
              ok: false,
              error: err.message || String(err),
              messages: await this.getMessages(sessionID).catch(() => []),
              model: candidate,
              attemptedModels
            };
          }
          if (
            candidate.providerID === 'google' &&
            isQuotaOrAuthError(err) &&
            rotatedFreeKeys < 4 &&
            this.onGoogleQuotaExhausted
          ) {
            const rot = await this.onGoogleQuotaExhausted({
              error: err,
              allowPaid: false,
              inFlightCount: this.activeRequestCount
            }).catch(() => null);
            if (rot?.switched) {
              rotatedFreeKeys += 1;
              this.clearProviderCooldowns('google');
              i -= 1;
              continue;
            }
          }
          const atCloudEnd =
            i === orderedCandidates.length - 1 ||
            orderedCandidates[i + 1]?.providerID === 'ollama';
          const canAttemptPaidFallbackCatch = Boolean(allowPaidModels || paidAutoFallbackEnabled);
          if (autoFailover && canAttemptPaidFallbackCatch && !reqIsOffline && atCloudEnd && !triedPaidFallback && this.onGoogleQuotaExhausted) {
            triedPaidFallback = true;
            const paidRot = await this.onGoogleQuotaExhausted({
              error: err,
              allowPaid: true,
              inFlightCount: this.activeRequestCount
            }).catch(() => null);
            if (paidRot?.switched) {
              this.clearProviderCooldowns('google');
              const bestPaid = this.getBestGoogleModels(1, { allowPaidModels: true })[0] || {
                providerID: 'google',
                id: 'gemini-4-neon'
              };
              orderedCandidates.splice(i + 1, 0, {
                providerID: 'google',
                id: bestPaid.id,
                label: `${paidRot.entry?.label || paidRot.label || 'Gemini Paid'} (Paid)`
              });
              continue;
            }
          }
          if (!autoFailover || i === orderedCandidates.length - 1) {
            const addedLocal = await maybeAutoStartOfflineOllama(i);
            if (addedLocal) continue;
            return {
              ok: false,
              error: err?.message || String(err),
              messages: await this.getMessages(sessionID).catch(() => []),
              model: candidate,
              attemptedModels
            };
          }
        }
      }
      throw lastError || new Error('All models failed');
    } finally {
      this.activeRequestCount = Math.max(0, this.activeRequestCount - 1);
    }
  }
}

function isZeroFreeTierQuotaError(err) {
  if (!err) return false;
  const msg = typeof err === 'string' ? err : (err?.message || JSON.stringify(err || ''));
  return /(?:limit:\s*0\b[\s\S]{0,80}free[\s-]*tier|free[\s-]*tier[\s\S]{0,80}limit:\s*0\b|\b0\s+free[\s-]*tier\s+quota\b)/i.test(msg);
}

function isRetiredModelError(err) {
  if (!err) return false;
  const msg = typeof err === 'string' ? err : (err?.message || JSON.stringify(err || ''));
  return /no longer available to new users|model.*deprecated|model.*retired/i.test(msg);
}

function isQuotaOrAuthError(err) {
  if (!err) return false;
  const classified = classifyProviderError(err);
  if (classified.category === 'quota' || classified.category === 'rate_limit' || classified.category === 'auth') {
    return true;
  }
  const msg = typeof err === 'string' ? err : JSON.stringify(err);
  return /free usage limit|FreeUsageLimitError|RESOURCE_EXHAUSTED|quota|rate limit|429|401|403|API key/i.test(msg);
}

function isExplicitUserCancel(err) {
  if (!err) return false;
  const hay = typeof err === 'string' ? err : JSON.stringify(err);
  return /cancelled by user|stopped by user/i.test(hay);
}

function isAbortedError(err) {
  if (!err) return false;
  if (classifyProviderError(err).category === 'cancelled') return true;
  if (typeof err === 'object' && err.type === 'aborted') return true;
  const hay = typeof err === 'string' ? err : JSON.stringify(err);
  return /"type"\s*:\s*"aborted"|step interrupted|aborted|cancelled by user/i.test(hay);
}

function getCooldownForError(err) {
  if (!err) return 90000;
  if (typeof err === 'object') {
    if (err.type === 'provider.free-limit' || err.status === 429) {
      const retryMs = Number(err.retryAfterMs) || 15 * 60 * 1000;
      return Math.min(Math.max(retryMs, 90000), 45 * 60 * 1000);
    }
    if (err.status === 400 || err.status === 503) {
      return 15 * 60 * 1000;
    }
  }
  const msg = typeof err === 'string' ? err : JSON.stringify(err);
  if (/free usage limit|FreeUsageLimitError|429/i.test(msg)) {
    return 20 * 60 * 1000;
  }
  if (/model is unavailable|provider\.invalid-request|400/i.test(msg)) {
    return 15 * 60 * 1000;
  }
  return 90000;
}

function isRawToolCallJsonText(text) {
  let trimmed = String(text || '').trim();
  if (!trimmed) return false;
  const fenced = trimmed.match(/^```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```$/);
  if (fenced) trimmed = fenced[1].trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const keys = Object.keys(parsed);
    const hasName = (typeof parsed.name === 'string' && parsed.name.trim().length > 0) ||
      (typeof parsed.tool === 'string' && parsed.tool.trim().length > 0);
    const hasArgs =
      (parsed.arguments !== undefined && (typeof parsed.arguments === 'object' || typeof parsed.arguments === 'string')) ||
      (parsed.parameters !== undefined && (typeof parsed.parameters === 'object' || typeof parsed.parameters === 'string')) ||
      (parsed.args !== undefined && (typeof parsed.args === 'object' || typeof parsed.args === 'string'));
    const allowedKeys = keys.every((k) => ['name', 'tool', 'arguments', 'parameters', 'args', 'id', 'type'].includes(k));
    return hasName && hasArgs && allowedKeys;
  } catch {
    return false;
  }
}

function isProviderLimitRefusalText(text) {
  const raw = String(text || '').trim();
  const apologetic = /^(?:i'm sorry|sorry|unfortunately)\b/i.test(raw);
  const refusal = /\b(?:cannot|can't|unable to|couldn't)\b/i.test(raw);
  const limit = /\b(?:rate limit|quota|resource[_\s-]?exhausted|too many requests|429)\b/i.test(raw);
  const upgradeOrWait = /\b(?:please upgrade|upgrade your (?:tier|plan)|try again later|wait for (?:the )?(?:limit|quota))\b/i.test(raw);
  return limit && ((apologetic && refusal) || upgradeOrWait);
}

function classifyBrokenAgentReplyText(text) {
  const raw = String(text || '');
  if (!raw.trim()) return null;
  if (isRawToolCallJsonText(raw)) return 'tool_json';
  if (/<(?:function=[\w.-]+|tool_call)\b[\s\S]*?<\/(?:function|tool_call)>/i.test(raw)) return 'tool_json';

  // Embedded JSON tool-call block inside markdown prose
  const codeBlockRe = /```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```/g;
  let match;
  while ((match = codeBlockRe.exec(raw)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (typeof parsed.name === 'string' || typeof parsed.tool === 'string') &&
        /^(read|read_file|edit|edit_file|write|grep|search|search_files|glob|ls|list|list_files|patch|bash|shell|run|webfetch)$/i.test(String(parsed.name || parsed.tool).trim()) &&
        (parsed.arguments !== undefined || parsed.parameters !== undefined || parsed.args !== undefined)
      ) {
        return 'embedded_tool_json';
      }
    } catch {}
  }

  // False chatbot refusal claiming no codebase/file access
  if (
    /\bas an ai(?:\s+language)?\s+model\b[\s\S]{0,180}\b(?:don't|do not|cannot|can't|unable to)\s+(?:have\s+)?(?:direct\s+)?access\s+to\s+(?:your\s+)?(?:codebase|files|repository|local|filesystem|computer|project)\b/i.test(
      raw
    )
  ) {
    return 'false_refusal';
  }

  if (isProviderLimitRefusalText(raw)) return 'provider_limit_refusal';
  return null;
}

function isBrokenAgentReplyText(text) {
  return Boolean(classifyBrokenAgentReplyText(text));
}

function extractAssistantText(assistantMsg) {
  if (!assistantMsg || !Array.isArray(assistantMsg.content)) return '';
  return assistantMsg.content
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => p.text)
    .join('\n\n')
    .trim();
}

function classifyModelCategory(key, providerID, id) {
  const lower = String(id || key || '').toLowerCase();
  if (/robotics|tts|image|imagen|veo|lyria|transcribe|audio|embedding|live/.test(lower)) {
    return { category: 'specialized', categoryLabel: 'Specialized (Non-coding)' };
  }
  if (/deep-research/.test(lower)) {
    return { category: 'research', categoryLabel: 'Research' };
  }
  if (/(?:^|[-/:])vl(?:$|[-/:])|vision/.test(lower)) {
    return { category: 'vision', categoryLabel: 'Vision' };
  }
  if (/gemma-/.test(lower)) {
    return { category: 'open-weight', categoryLabel: 'Open-weight' };
  }
  if (/qwen3-coder|devstral|deepseek|coder|customtools|gemini-4-neon|gemini-4-hydrogen|gemini-4-carbon/.test(lower)) {
    return { category: 'coding', categoryLabel: 'Coding' };
  }
  if (/subq-savant|gemini-3\.1-pro|gemini-pro-latest|qwen3:14b/.test(lower)) {
    return { category: 'reasoning', categoryLabel: 'Reasoning' };
  }
  if (/flash-lite|lightning|flash|qwen3:1\.7b|qwen2\.5-coder:3b|hy4-flash/.test(lower)) {
    return { category: 'fast', categoryLabel: 'Fast' };
  }
  if (/qwen3:8b/.test(lower)) {
    return { category: 'coding', categoryLabel: 'Coding' };
  }
  if (providerID === 'opencode' && /(flint|iceman|muse-ember|big-pickle|tidepool)/.test(lower)) {
    return { category: 'backup', categoryLabel: 'General / Backup' };
  }
  if (providerID === 'google' && /helium/.test(lower)) {
    return { category: 'specialized', categoryLabel: 'Experimental' };
  }
  return { category: 'coding', categoryLabel: 'Coding' };
}

function scoreGoogleCodingModel(modelIdOrKey) {
  const raw = String(modelIdOrKey || '').trim().toLowerCase();
  if (!raw) return -1;
  if (raw.includes('/') && !raw.startsWith('google/')) return -1;
  const id = raw.startsWith('google/') ? raw.slice(7) : raw;
  if (!id) return -1;

  if (
    /\b(tts|image|imagen|veo|lyria|transcribe|audio|live|robotics|deep-research|embedding|nano-banana|computer-use|omni)\b/i.test(
      id
    )
  ) {
    return -1;
  }

  let base = -1;
  const geminiVer = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
  if (geminiVer) {
    const major = parseInt(geminiVer[1], 10);
    const minor = geminiVer[2] ? parseInt(geminiVer[2], 10) : 0;
    base = major * 1000 + minor * 100;
  } else if (/^gemini-pro-latest$/.test(id)) {
    base = 3050;
  } else if (/^gemini-flash-latest$/.test(id)) {
    base = 2900;
  } else if (/^gemini-flash-lite-latest$/.test(id)) {
    base = 2600;
  } else if (/^antigravity-preview/.test(id)) {
    base = id.includes('latest') ? 3970 : 3950;
  } else {
    const gemmaVer = id.match(/^gemma-(\d+)/);
    if (gemmaVer) {
      const paramMatch = id.match(/-(\d+)b\b/);
      const params = paramMatch ? parseInt(paramMatch[1], 10) : 0;
      base = 1500 + parseInt(gemmaVer[1], 10) * 100 + Math.min(90, params);
    }
  }

  if (base < 0) return -1;

  let bonus = 0;
  if (/\b(neon|ultra)\b/.test(id)) bonus += 50;
  else if (/\bcustomtools\b/.test(id)) bonus += 42;
  else if (/\bpro\b/.test(id)) bonus += 40;
  else if (/\bhydrogen\b/.test(id)) bonus += 35;
  else if (/\bcarbon\b/.test(id)) bonus += 28;
  else if (/\bargon\b/.test(id)) bonus += 24;
  else if (/\bflash-lite\b|\blite\b/.test(id)) bonus += 10;
  else if (/\bflash\b/.test(id)) bonus += 20;

  if (/\bpreview\b/.test(id)) bonus -= 2;
  return base + bonus;
}

function rankGoogleCodingModels(keysOrModels) {
  const seen = new Set();
  const scored = [];
  for (const item of keysOrModels || []) {
    const key = typeof item === 'string' ? item : item?.key;
    if (!key || seen.has(key) || !key.startsWith('google/')) continue;
    seen.add(key);
    const score = scoreGoogleCodingModel(key);
    if (score >= 0) scored.push({ key, score });
  }
  scored.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  return scored.map((s) => s.key);
}

const INTERNAL_CHILD_TITLE_RX =
  /^(?:Independent Code Reviewer|Plan Critique Reviewer|Chief Architect & Planner|Strategy & Risk Advisor|Codebase Researcher|Visual & UI QA|Recovery Planner|Lead Planner|Lead Architect)\s*:/i;

function isInternalChildSession(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.parentID || session.parentId || session.parent_id) return true;
  const title = String(session.title || '').trim();
  if (INTERNAL_CHILD_TITLE_RX.test(title)) return true;
  return false;
}

function isProfileFailedForFailover(profile, allowPaidModels = false) {
  if (!profile || profile.status !== 'tested') return false;
  if (profile.retired) return true;
  if (allowPaidModels && profile.paidTier?.status === 'tested') {
    return Boolean(
      profile.paidTier.capabilities?.conversation?.passed === false &&
      !profile.paidTier.capabilities?.projectTask?.passed
    );
  }
  return Boolean(
    profile.freeTierZeroQuota ||
    (profile.capabilities?.conversation?.passed === false &&
      !profile.capabilities?.projectTask?.passed &&
      !profile.capabilities?.uiEditTask?.passed)
  );
}

module.exports = {
  OpencodeBridge,
  resolveOpencodeCli,
  parseModelRef,
  extractAssistantText,
  classifyBrokenAgentReplyText,
  isProviderLimitRefusalText,
  isRawToolCallJsonText,
  isBrokenAgentReplyText,
  isAbortedError,
  isQuotaOrAuthError,
  isZeroFreeTierQuotaError,
  isRetiredModelError,
  isProfileFailedForFailover,
  isInternalChildSession,
  formatActiveToolProgress,
  getCooldownForError,
  getModelWaitPolicy,
  classifyModelCategory,
  scoreGoogleCodingModel,
  rankGoogleCodingModels,
  EXCLUDED_MODEL_KEYS,
  isExcludedModelKey,
  DEFAULT_FAILOVER_CHAIN
};
