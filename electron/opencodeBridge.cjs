const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { syncOllamaModelsToOpenCodeConfig } = require('./ollamaManager.cjs');

const DEFAULT_FAILOVER_CHAIN = [
  { providerID: 'opencode', id: 'deepseek-v4.1-flash-free', label: 'DeepSeek V4.1 Flash Free' },
  { providerID: 'opencode', id: 'subq-savant-1.4-free', label: 'SubQ Savant 1.4 Free' },
  { providerID: 'opencode', id: 'mimo-v2.6-flash-free', label: 'MiMo V2.6 Flash Free' },
  { providerID: 'opencode', id: 'nemotron-3.5-lightning-free', label: 'Nemotron 3.5 Lightning Free' },
  { providerID: 'opencode', id: 'nemotron-3.5-super-vl-free', label: 'Nemotron 3.5 Super VL Free' },
  { providerID: 'opencode', id: 'big-pickle', label: 'Big Pickle Free' },
  { providerID: 'opencode', id: 'flint-v1.1-free', label: 'Flint 1.1 Free' },
  { providerID: 'opencode', id: 'hy4-flash-free', label: 'HY4 Flash Free' },
  { providerID: 'opencode', id: 'iceman-free', label: 'Iceman Free' },
  { providerID: 'opencode', id: 'muse-ember-1.1-free', label: 'Muse Ember 1.1 Free' },
  { providerID: 'opencode', id: 'tidepool-alpha-free', label: 'Tidepool Alpha Free' },
  { providerID: 'ollama', id: 'qwen2.5-coder:3b', label: 'Offline Coding - Qwen 2.5 Coder 3B' }
];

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
  if (!modelStr) return { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' };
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

class OpencodeBridge {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd();
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : () => {};
    this.port = null;
    this.password = null;
    this.proc = null;
    this.baseUrl = null;
    this.authHeader = null;
    this.sseAbort = null;
    this.logs = [];
    this.started = false;
    this.modelCooldowns = new Map();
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
      OLLAMA_MODELS: process.env.OLLAMA_MODELS || 'M:\\OllamaModels',
      OLLAMA_CONTEXT_LENGTH: process.env.OLLAMA_CONTEXT_LENGTH || '32768'
    };

    this.proc = spawn(cliPath, ['serve', '--port', String(this.port)], {
      cwd: this.cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const recordLog = (chunk) => {
      const text = chunk.toString('utf8');
      this.logs.push(text);
      if (this.logs.length > 80) this.logs.shift();
    };
    this.proc.stdout.on('data', recordLog);
    this.proc.stderr.on('data', recordLog);
    this.proc.on('exit', (code) => {
      this.started = false;
      this.onEvent({ type: 'engine-exit', code });
    });

    // Wait up to 20s for /api/info to respond
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      try {
        const info = await this.request('GET', '/api/info');
        if (info && info.version) {
          this.started = true;
          this.startEventStream();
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
    let engine = { ok: false };
    try {
      const info = await this.request('GET', '/api/info', null, 3000);
      engine = { ok: true, version: info.version, port: this.port };
    } catch (e) {
      engine = { ok: false, error: e.message };
    }

    let ollama = { ok: false, models: [] };
    try {
      const res = await fetch('http://127.0.0.1:11434/api/tags', {
        signal: AbortSignal.timeout(2500)
      });
      if (res.ok) {
        const json = await res.json();
        ollama = {
          ok: true,
          models: (json.models || []).map((m) => m.name)
        };
      }
    } catch (e) {
      ollama = { ok: false, models: [], error: e.message };
    }

    let mcp = [];
    try {
      const m = await this.request('GET', '/api/mcp', null, 3000);
      mcp = m?.data || m || [];
    } catch {}

    return { engine, ollama, mcp };
  }

  async listModels() {
    const cliPath = resolveOpencodeCli();
    const cliArgs = this.baseUrl ? ['--server', this.baseUrl, 'models'] : ['--standalone', 'models'];
    const cliEnv = {
      ...process.env,
      ...(this.password ? { OPENCODE_PASSWORD: this.password } : {})
    };
    const cliOutput = await new Promise((resolve) => {
      execFile(cliPath, cliArgs, { windowsHide: true, timeout: 10000, env: cliEnv }, (err, stdout) => {
        if (err || !stdout) resolve('');
        else resolve(stdout);
      });
    });

    const friendlyCatalog = {
      'google/gemini-flash-latest': {
        name: 'Google Gemini Flash (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Fast, accurate coding & reliable multi-file tool execution',
        rank: 1
      },
      'google/gemini-3-flash-preview': {
        name: 'Google Gemini 3 Flash (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'High-accuracy coding, reasoning & agentic tool calling',
        rank: 2
      },
      'google/gemini-3.1-pro-preview': {
        name: 'Google Gemini 3.1 Pro (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Hardest architecture & complex multi-file debugging',
        rank: 3
      },
      'google/gemini-pro-latest': {
        name: 'Google Gemini Pro Latest (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Deep reasoning & complex coding plans',
        rank: 4
      },
      'google/gemini-2.5-flash-lite': {
        name: 'Google Gemini 2.5 Flash-Lite (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Fast everyday edits & high daily quota',
        rank: 5
      },
      'google/gemini-4-neon': {
        name: 'Google Gemini 4 Neon (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Flagship Google AI coding & agent orchestration',
        rank: 1
      },
      'google/gemini-4-hydrogen': {
        name: 'Google Gemini 4 Hydrogen (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Fast Google AI multi-step execution & tool calls',
        rank: 2
      },
      'google/gemma-4-31b-it': {
        name: 'Google Gemma 4 31B IT (AI Studio)',
        badge: 'Google AI Studio · Free Tier',
        bestFor: 'Open-weight Google model hosted on AI Studio free tier',
        rank: 8
      },
      'opencode/deepseek-v4.1-flash-free': {
        name: 'DeepSeek V4.1 Flash Free',
        badge: 'Free Cloud · Private',
        bestFor: 'Everyday coding, bug fixes, and refactoring (Default)',
        rank: 2
      },
      'opencode/subq-savant-1.4-free': {
        name: 'SubQ Savant 1.4 Free',
        badge: 'Free Cloud · Giant Memory',
        bestFor: 'Huge projects & reading many files together',
        rank: 3
      },
      'opencode/nemotron-3.5-super-vl-free': {
        name: 'Nemotron 3.5 Super VL Free',
        badge: 'Free Cloud · Sees Images',
        bestFor: 'UI design, websites, and analyzing browser screenshots',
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
        name: 'Big Pickle Free',
        badge: 'Free Cloud · Backup',
        bestFor: 'Free cloud agent backup when primary models throttle',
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
      'opencode/tidepool-alpha-free': {
        name: 'Tidepool Alpha Free',
        badge: 'Free Cloud · Backup',
        bestFor: 'Free cloud experimental backup',
        rank: 12
      },
      'ollama/qwen3-coder:30b': {
        name: 'Offline Pro Agent - Qwen 3 Coder 30B (MoE)',
        badge: 'Offline 32 GB RAM · #1 Local',
        bestFor: 'Fastest Pro 30B MoE coding agent (3.3B active) with full local tool calling',
        rank: 54
      },
      'ollama/devstral:24b': {
        name: 'Offline SWE Agent - Devstral 24B',
        badge: 'Offline 32 GB RAM · SWE',
        bestFor: 'Mistral 24B software engineering agent for multi-file tool calling',
        rank: 55
      },
      'ollama/qwen3:14b': {
        name: 'Offline Deep Reasoning - Qwen 3 14B',
        badge: 'Offline 32 GB RAM · Unlimited',
        bestFor: 'High-accuracy local 14B reasoning & planning across 32 GB RAM',
        rank: 56
      },
      'ollama/qwen2.5-coder:14b': {
        name: 'Offline Big Coder - Qwen 2.5 Coder 14B',
        badge: 'Offline 32 GB RAM · Unlimited',
        bestFor: 'Strong 14B local coder for multi-file debugging & edits',
        rank: 57
      },
      'ollama/qwen3:8b': {
        name: 'Offline Everyday Agent - Qwen 3 8B',
        badge: 'Offline 32 GB RAM · Recommended',
        bestFor: 'Balanced local tool calling + file editing at smooth speed',
        rank: 58
      },
      'ollama/qwen2.5-coder:7b': {
        name: 'Offline Fast Coder - Qwen 2.5 Coder 7B',
        badge: 'Offline GPU · Unlimited',
        bestFor: 'Fast 7B local coder for offline edits & bug fixes',
        rank: 59
      },
      'ollama/qwen2.5-coder:3b': {
        name: 'Offline Coding - Qwen 2.5 Coder 3B (Tiny)',
        badge: 'Offline GPU · Unlimited',
        bestFor: 'Tiny 3B fallback — download Qwen 3 8B / 30B in Models for strong edits',
        rank: 62
      },
      'ollama/qwen3:1.7b': {
        name: 'Offline Thinking & Tools - Qwen 3 1.7B',
        badge: 'Offline GPU · Unlimited',
        bestFor: 'Lightweight offline planning without internet',
        rank: 63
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

    const addLine = (rawLine) => {
      const key = rawLine.trim();
      if (!key || !key.includes('/')) return;
      if (seen.has(key)) return;
      seen.add(key);
      const { providerID, id } = parseModelRef(key);
      const meta = friendlyCatalog[key];
      const isOffline = providerID === 'ollama';
      const isGoogle = providerID === 'google';
      models.push({
        key,
        providerID,
        id,
        name: meta?.name || id,
        badge:
          meta?.badge ||
          (isOffline
            ? 'Offline GPU · Unlimited'
            : isGoogle
              ? 'Google AI Studio · Free Tier'
              : 'Cloud Model'),
        bestFor:
          meta?.bestFor ||
          (isOffline
            ? 'Runs locally on your computer'
            : isGoogle
              ? 'Google Gemini API model'
              : `Cloud model via ${providerID}`),
        isOffline,
        isFree:
          key.endsWith('-free') ||
          key.endsWith(':free') ||
          key.endsWith('/free') ||
          isGoogle ||
          isOffline,
        rank: meta?.rank || (isOffline ? 65 : 50)
      });
    };

    for (const line of cliOutput.split(/\r?\n/)) {
      addLine(line);
    }

    // Also include live Ollama tags so any newly pulled model appears right away
    try {
      const res = await fetch('http://127.0.0.1:11434/api/tags', {
        signal: AbortSignal.timeout(2000)
      });
      if (res.ok) {
        const json = await res.json();
        for (const m of json.models || []) {
          addLine(`ollama/${m.name}`);
        }
      }
    } catch {}

    models.sort((a, b) => (a.rank || 50) - (b.rank || 50) || a.name.localeCompare(b.name));
    return { models };
  }

  async listSessions(directory) {
    if (!this.started || !this.baseUrl) return [];
    const params = new URLSearchParams();
    params.set('limit', '50');
    params.set('order', 'desc');
    if (directory) params.set('directory', directory);
    const res = await this.request('GET', `/api/session?${params.toString()}`);
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.data)) return res.data;
    return [];
  }

  async createSession({ title, directory, model, parentID }) {
    const body = {
      title: title || 'New Coding Chat'
    };
    if (parentID) {
      body.parentID = parentID;
    } else if (directory) {
      body.location = { directory };
    }
    if (model) body.model = parseModelRef(model);
    const res = await this.request('POST', '/api/session', body);
    return res?.data || res;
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
    const res = await this.request(
      'GET',
      `/api/session/${encodeURIComponent(sessionID)}/message?limit=200&order=asc`
    );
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

  async listBuiltinSkills(directory) {
    const q = directory
      ? `?location=${encodeURIComponent(JSON.stringify({ directory }))}`
      : '';
    const res = await this.request('GET', `/api/skill${q}`).catch(() => ({ data: [] }));
    return res?.data || [];
  }

  async listMcpServers(directory) {
    const q = directory
      ? `?location=${encodeURIComponent(JSON.stringify({ directory }))}`
      : '';
    const res = await this.request('GET', `/api/mcp${q}`).catch(() => ({ data: [] }));
    return res?.data || res || [];
  }

  async connectProviderKey(integrationID, key) {
    return this.request('POST', `/api/integration/${encodeURIComponent(integrationID)}/connect/key`, {
      key
    });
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
    const start = Date.now();
    let finalCompletedAt = null;

    while (Date.now() - start < timeoutMs) {
      const [messages, permissions] = await Promise.all([
        this.getMessages(sessionID),
        this.getPermissions(sessionID).catch(() => [])
      ]);

      if (emitSessionUpdates) {
        this.onEvent({
          type: 'session-messages-updated',
          sessionID,
          messages,
          permissions
        });
      }

      const newMessages = messages.filter((m) => !existingIds.has(m.id));
      const newAssistants = newMessages.filter((m) => m.type === 'assistant');
      const latest = newAssistants[newAssistants.length - 1];
      const hasIdleAfter = newMessages.some((m) => m.type === 'idle');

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
          error: null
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
            error: 'Model ended turn without a reply'
          };
        }
        return {
          messages,
          assistant: bestAssistant,
          hasOutput: hasTextOrTool,
          error: errInfo
        };
      }

      await new Promise((r) => setTimeout(r, 700));
    }
    throw new Error('Timed out waiting for AI response');
  }

  async sendPromptAndWait({
    sessionID,
    text,
    files,
    skills,
    metadata,
    model,
    autoFailover = true,
    timeoutMs = 90000,
    isChildSession = false,
    emitSessionUpdates = !isChildSession,
    isCancelled = null
  }) {
    const currentModel = parseModelRef(model);
    const candidates = [{ ...currentModel, label: `${currentModel.providerID}/${currentModel.id}` }];

    if (autoFailover) {
      const hasGoogleKey = Boolean(
        process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY
      );
      const googleBackups = hasGoogleKey
        ? [
            { providerID: 'google', id: 'gemini-flash-latest', label: 'Google Gemini Flash (AI Studio)' },
            { providerID: 'google', id: 'gemini-3-flash-preview', label: 'Google Gemini 3 Flash (AI Studio)' }
          ]
        : [];

      // Discover any bigger local Ollama models installed (prefer 30B/14B/8B/7B over tiny 3B)
      let dynamicLocalBackups = [];
      try {
        const res = await fetch('http://127.0.0.1:11434/api/tags', {
          signal: AbortSignal.timeout(1000)
        });
        if (res.ok) {
          const json = await res.json();
          const prefOrder = [
            'qwen3-coder:30b',
            'devstral:24b',
            'qwen3:14b',
            'qwen2.5-coder:14b',
            'qwen3:8b',
            'qwen2.5-coder:7b',
            'qwen2.5-coder:3b'
          ];
          const installed = (json.models || []).map((m) => String(m.name || '').trim()).filter(Boolean);
          installed.sort((a, b) => {
            const ia = prefOrder.indexOf(a);
            const ib = prefOrder.indexOf(b);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
          });
          dynamicLocalBackups = installed.map((tag) => ({
            providerID: 'ollama',
            id: tag,
            label: `Offline PC (${tag})`
          }));
        }
      } catch {}

      const cloudChain = DEFAULT_FAILOVER_CHAIN.filter((item) => item.providerID !== 'ollama');
      const fallbackOllama = DEFAULT_FAILOVER_CHAIN.filter((item) => item.providerID === 'ollama');
      for (const item of [...googleBackups, ...cloudChain, ...dynamicLocalBackups, ...fallbackOllama]) {
        if (candidates.some((c) => c.providerID === item.providerID && c.id === item.id)) continue;
        candidates.push(item);
      }
    }

    const reqIsOffline = currentModel.providerID === 'ollama';
    const orderedCandidates = candidates
      .map((c, idx) => {
        const key = `${c.providerID}/${c.id}`;
        const isOff = c.providerID === 'ollama';
        const cooling = this.isModelCoolingDown(key);
        const bucket = !reqIsOffline && isOff ? (cooling ? 3 : 2) : cooling ? 1 : 0;
        return { c, idx, bucket };
      })
      .sort((a, b) => a.bucket - b.bucket || a.idx - b.idx)
      .map((r) => r.c);

    const turnGroupId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let lastError = null;
    for (let i = 0; i < orderedCandidates.length; i++) {
      if (typeof isCancelled === 'function' && isCancelled()) {
        return { ok: false, aborted: true, error: 'Stopped by user', messages: [] };
      }
      const candidate = orderedCandidates[i];
      const candidateKey = `${candidate.providerID}/${candidate.id}`;
      try {
        const before = await this.getMessages(sessionID);
        const existingIds = new Set(before.map((m) => m.id));
        if (i > 0) {
          await this.interruptSession(sessionID).catch(() => {});
          this.onEvent({
            type: 'failover-notice',
            sessionID,
            isChildSession: Boolean(isChildSession),
            from: `${orderedCandidates[i - 1].providerID}/${orderedCandidates[i - 1].id}`,
            to: candidateKey,
            toLabel: candidate.label
          });
        }
        const effectiveText =
          candidate.providerID === 'ollama' && String(text || '').length > 16000
            ? `${String(text).slice(0, 4500)}\n\n...[condensed for local 32K context]...\n\n${String(text).slice(-10500)}`
            : text;
        await this.sendPrompt({
          sessionID,
          text: effectiveText,
          files,
          skills,
          metadata: {
            ...(metadata || {}),
            turnGroupId,
            isFailoverRetry: i > 0,
            failoverAttempt: i
          },
          model: candidate
        });
        const result = await this.waitForTurnCompletion(sessionID, existingIds, timeoutMs, {
          emitSessionUpdates
        });
        if (isAbortedError(result.error) || (typeof isCancelled === 'function' && isCancelled())) {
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
        const brokenAgentReply =
          !hasToolParts && isBrokenAgentReplyText(extractAssistantText(result.assistant));
        if (result.error || !result.hasOutput || brokenAgentReply) {
          const errForCooldown = result.error || (brokenAgentReply ? 'broken_agent_reply' : 'empty_response');
          this.markModelUnhealthy(candidateKey, getCooldownForError(errForCooldown));
          lastError = new Error(
            brokenAgentReply
              ? 'Model returned unexecuted tool JSON or chatbot refusal without tool execution'
              : result.error
                ? JSON.stringify(result.error)
                : 'Model returned an empty response'
          );
          if (!autoFailover || i === orderedCandidates.length - 1) {
            return {
              ok: false,
              error: lastError.message,
              messages: result.messages,
              model: candidate,
              rawToolJson: brokenAgentReply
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
          failedOverFrom: i > 0 ? `${currentModel.providerID}/${currentModel.id}` : null
        };
      } catch (err) {
        if (isAbortedError(err) || (typeof isCancelled === 'function' && isCancelled())) {
          return { ok: false, aborted: true, error: 'Stopped by user', messages: [], model: candidate };
        }
        this.markModelUnhealthy(candidateKey, getCooldownForError(err));
        lastError = err;
        if (!autoFailover || i === orderedCandidates.length - 1) {
          throw err;
        }
      }
    }
    throw lastError || new Error('All models failed');
  }
}

function isAbortedError(err) {
  if (!err) return false;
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
    const hasName = typeof parsed.name === 'string' && parsed.name.trim().length > 0;
    const hasArgs =
      (parsed.arguments !== undefined && (typeof parsed.arguments === 'object' || typeof parsed.arguments === 'string')) ||
      (parsed.parameters !== undefined && (typeof parsed.parameters === 'object' || typeof parsed.parameters === 'string'));
    const allowedKeys = keys.every((k) => k === 'name' || k === 'arguments' || k === 'parameters' || k === 'id' || k === 'type');
    return hasName && hasArgs && allowedKeys;
  } catch {
    return false;
  }
}

function isBrokenAgentReplyText(text) {
  const raw = String(text || '');
  if (!raw.trim()) return false;
  if (isRawToolCallJsonText(raw)) return true;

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
        typeof parsed.name === 'string' &&
        /^(read|edit|write|bash|grep|glob|ls|list|patch|shell|run|webfetch)$/i.test(parsed.name.trim()) &&
        (parsed.arguments !== undefined || parsed.parameters !== undefined)
      ) {
        return true;
      }
    } catch {}
  }

  // False chatbot refusal claiming no codebase/file access
  if (
    /\bas an ai(?:\s+language)?\s+model\b[\s\S]{0,180}\b(?:don't|do not|cannot|can't|unable to)\s+(?:have\s+)?(?:direct\s+)?access\s+to\s+(?:your\s+)?(?:codebase|files|repository|local|filesystem|computer|project)\b/i.test(
      raw
    )
  ) {
    return true;
  }

  return false;
}

function extractAssistantText(assistantMsg) {
  if (!assistantMsg || !Array.isArray(assistantMsg.content)) return '';
  return assistantMsg.content
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => p.text)
    .join('\n\n')
    .trim();
}

module.exports = {
  OpencodeBridge,
  resolveOpencodeCli,
  parseModelRef,
  extractAssistantText,
  isRawToolCallJsonText,
  isBrokenAgentReplyText,
  isAbortedError,
  getCooldownForError,
  DEFAULT_FAILOVER_CHAIN
};
