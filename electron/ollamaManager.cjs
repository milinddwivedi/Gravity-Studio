const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_OLLAMA_BASE = 'http://127.0.0.1:11434';
const OPENCODE_CONFIG_PATH = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');
const capabilityCache = new Map();

const {
  EXCLUDED_OLLAMA_TAGS,
  EXCLUDED_OLLAMA_TAG_SET,
  isExcludedOllamaTag
} = require('./modelCatalogPolicy.cjs');

const RECOMMENDED_LOCAL_MODELS = [
  {
    tag: 'qwen3-coder:30b',
    name: 'Qwen 3 Coder 30B (MoE Pro)',
    sizeLabel: '18.6 GB',
    tier: 'Verified #1 Offline · 30B MoE (3.3B active)',
    recommended: true,
    description: 'Verified local coding agent on 32 GB RAM + GTX 1650 (11.45 tok/s, passed full coding & verification).'
  }
];

const activePulls = new Map();

function getOllamaBaseUrl() {
  const configured = String(process.env.OLLAMA_HOST || '').trim();
  if (!configured) return DEFAULT_OLLAMA_BASE;
  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(configured)
    ? configured
    : `http://${configured}`;
  try {
    const url = new URL(withProtocol);
    if (!['http:', 'https:'].includes(url.protocol)) return DEFAULT_OLLAMA_BASE;
    return url.toString().replace(/\/$/, '');
  } catch {
    return DEFAULT_OLLAMA_BASE;
  }
}

function parseOllamaModelCapabilities(show, configuredContext = process.env.OLLAMA_CONTEXT_LENGTH) {
  const reported = Array.isArray(show?.capabilities) ? show.capabilities.map((item) => String(item).toLowerCase()) : [];
  const modelInfo = show?.model_info && typeof show.model_info === 'object' ? show.model_info : {};
  const contextEntry = Object.entries(modelInfo).find(([key, value]) =>
    /(?:^|\.)(?:context_length|n_ctx_train)$/i.test(key) && Number.isFinite(Number(value)) && Number(value) > 0
  );
  const modelContextLength = contextEntry ? Number(contextEntry[1]) : null;
  const configuredValue = Number(configuredContext);
  // Ollama defaults to a 4K request context unless the user has configured a larger one.
  const runtimeDefault = Number.isFinite(configuredValue) && configuredValue > 0 ? configuredValue : 4096;
  const contextLength = modelContextLength
    ? Math.min(runtimeDefault, modelContextLength)
    : runtimeDefault;
  return {
    capabilities: reported,
    nativeToolCalling: reported.includes('tools'),
    vision: reported.includes('vision'),
    thinking: reported.includes('thinking'),
    modelContextLength,
    contextLength,
    capabilitySource: 'ollama /api/show'
  };
}

async function inspectOllamaModel(tag, timeoutMs = 2500) {
  const cleanTag = String(tag || '').trim();
  if (!cleanTag) return { available: false, error: 'Model tag is required.' };
  const cacheKey = `${getOllamaBaseUrl()}\u0000${cleanTag}`;
  const cached = capabilityCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < 60_000) return cached.value;
  try {
    const res = await fetch(`${getOllamaBaseUrl()}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cleanTag }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      return { available: false, error: `Ollama returned HTTP ${res.status} while checking ${cleanTag}.` };
    }
    const data = await res.json();
    const value = { available: true, ...parseOllamaModelCapabilities(data) };
    capabilityCache.set(cacheKey, { checkedAt: Date.now(), value });
    return value;
  } catch (err) {
    return { available: false, error: err?.message || `Could not inspect ${cleanTag}.` };
  }
}

function resolveOllamaExecutable() {
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Ollama', 'ollama.exe')
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || 'ollama';
}

async function startOllamaService(timeoutMs = 25_000) {
  const current = await fetchOllamaTags(1200);
  if (current.running) return { ok: true, started: false, models: current.models.map((model) => model.name) };

  const baseUrl = getOllamaBaseUrl();
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return { ok: false, started: false, error: 'The Ollama address is not valid.' };
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    return { ok: false, started: false, error: `Ollama is configured at ${baseUrl}. Start that remote service and try again.` };
  }

  const executable = resolveOllamaExecutable();
  let ollamaModelsDir = process.env.OLLAMA_MODELS || '';
  if (!ollamaModelsDir && process.platform === 'win32') {
    try {
      const { execFileSync } = require('child_process');
      const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'OLLAMA_MODELS'], {
        windowsHide: true,
        timeout: 1500,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const m = String(out || '').match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/im);
      if (m && m[1]) ollamaModelsDir = m[1].trim();
    } catch {}
    if (!ollamaModelsDir && fs.existsSync('M:\\OllamaModels')) {
      ollamaModelsDir = 'M:\\OllamaModels';
    }
  }
  const childEnv = {
    ...process.env,
    ...(ollamaModelsDir ? { OLLAMA_MODELS: ollamaModelsDir } : {})
  };
  let child;
  let startError = null;
  try {
    child = spawn(executable, ['serve'], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
      env: childEnv
    });
    child.once('error', (err) => { startError = err; });
    child.unref();
  } catch (err) {
    return { ok: false, started: false, error: err?.message || 'Could not start Ollama.' };
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (startError) break;
    const status = await fetchOllamaTags(1200);
    if (status.running) return { ok: true, started: true, models: status.models.map((model) => model.name) };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return {
    ok: false,
    started: false,
    error: startError?.message || `Ollama did not answer at ${baseUrl} after starting. Another app may be using its port, or the Ollama service may still be starting.`
  };
}

async function fetchOllamaTags(timeoutMs = 2500) {
  try {
    const baseUrl = getOllamaBaseUrl();
    const res = await fetch(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return { running: false, models: [], error: `Ollama at ${baseUrl} returned HTTP ${res.status}.` };
    const json = await res.json();
    return {
      running: true,
      models: Array.isArray(json?.models) ? json.models : [],
      error: null
    };
  } catch (err) {
    return { running: false, models: [], error: err?.message || `Could not reach Ollama at ${getOllamaBaseUrl()}.` };
  }
}

async function checkOllamaActiveModel(timeoutMs = 1500) {
  try {
    const res = await fetch(`${getOllamaBaseUrl()}/api/ps`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return { active: false, models: [] };
    const json = await res.json();
    const runningModels = Array.isArray(json?.models) ? json.models : [];
    const mapped = runningModels
      .map((m) => ({
        name: String(m?.name || m?.model || '').trim(),
        sizeVram: Number(m?.size_vram || 0),
        size: Number(m?.size || 0)
      }))
      .filter((m) => m.name);
    return { active: mapped.length > 0, models: mapped };
  } catch {
    return { active: false, models: [] };
  }
}

async function syncOllamaModelsToOpenCodeConfig() {
  const { running, models } = await fetchOllamaTags(2500);
  const installedTags = models
    .map((m) => String(m.name || '').trim())
    .filter((tag) => tag && !isExcludedOllamaTag(tag));

  let cfg = {};
  try {
    if (fs.existsSync(OPENCODE_CONFIG_PATH)) {
      cfg = JSON.parse(fs.readFileSync(OPENCODE_CONFIG_PATH, 'utf8'));
    }
  } catch {
    cfg = {};
  }

  if (!cfg || typeof cfg !== 'object') cfg = {};
  if (!cfg.provider || typeof cfg.provider !== 'object') cfg.provider = {};
  const existingOllama = cfg.provider.ollama && typeof cfg.provider.ollama === 'object' ? cfg.provider.ollama : {};
  const existingModels =
    existingOllama.models && typeof existingOllama.models === 'object' ? { ...existingOllama.models } : {};

  // Preserve custom metadata only for non-excluded tags still installed when Ollama is running;
  // when Ollama is offline, keep existing non-excluded entries so offline catalog isn't wiped prematurely.
  const nextModels = {};
  if (running) {
    for (const tag of installedTags) {
      const rec = RECOMMENDED_LOCAL_MODELS.find((r) => matchesOllamaTag(tag, r.tag));
      const prev = existingModels[tag] && typeof existingModels[tag] === 'object' ? existingModels[tag] : {};
      const capability = await inspectOllamaModel(tag);
      nextModels[tag] = {
        ...prev,
        name: prev.name || rec?.name || `Offline Model - ${tag}`,
        limit: {
          ...(prev.limit || {}),
          context: capability.available ? capability.contextLength : getConfiguredContextLength(),
          output: Number(prev.limit?.output) > 0 ? prev.limit.output : 8192
        }
      };
    }
  } else {
    for (const tag of Object.keys(existingModels)) {
      if (isExcludedOllamaTag(tag)) continue;
      const entry = existingModels[tag] && typeof existingModels[tag] === 'object' ? existingModels[tag] : {};
      nextModels[tag] = {
        ...entry,
        limit: { ...(entry.limit || {}) }
      };
    }
  }

  cfg.provider.ollama = {
    npm: existingOllama.npm || '@ai-sdk/openai-compatible',
    name: existingOllama.name || 'Ollama (Local Offline - Unlimited Free)',
    options: {
      ...(existingOllama.options || {}),
      baseURL: `${getOllamaBaseUrl()}/v1`
    },
    models: nextModels
  };

  try {
    fs.mkdirSync(path.dirname(OPENCODE_CONFIG_PATH), { recursive: true });
    fs.writeFileSync(OPENCODE_CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  } catch {}

  return { ok: true, ollamaRunning: running, installedTags };
}

function matchesOllamaTag(installedTag, candidateTag) {
  const a = String(installedTag || '').trim().toLowerCase();
  const b = String(candidateTag || '').trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const norm = (t) => (t.includes(':') ? t : `${t}:latest`);
  return norm(a) === norm(b);
}

async function getLocalModelCatalog() {
  const { running, models, error } = await fetchOllamaTags(2500);
  const installedTags = models
    .map((m) => String(m.name || '').trim())
    .filter((tag) => tag && !isExcludedOllamaTag(tag));
  const totalRamGb = Math.round(os.totalmem() / 1024 ** 3);
  const modelsDir = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
  const capabilitiesByTag = {};
  if (running) {
    await Promise.all(installedTags.map(async (tag) => {
      capabilitiesByTag[tag] = await inspectOllamaModel(tag);
    }));
  }

  const catalog = RECOMMENDED_LOCAL_MODELS.map((item) => ({
    ...item,
    installed: installedTags.some((t) => matchesOllamaTag(t, item.tag)),
    pulling: activePulls.has(item.tag),
    ...(capabilitiesByTag[item.tag] || {})
  }));

  return {
    ollamaRunning: running,
    ollamaError: error ? describeOllamaConnectionError(error) : '',
    ollamaTechnicalError: error || '',
    ollamaBaseUrl: getOllamaBaseUrl(),
    totalRamGb,
    modelsDir,
    installedTags,
    capabilitiesByTag,
    catalog
  };
}

function getConfiguredContextLength() {
  const configured = Number(process.env.OLLAMA_CONTEXT_LENGTH);
  return Number.isFinite(configured) && configured > 0 ? configured : 4096;
}

function describeOllamaConnectionError(error, baseUrl = getOllamaBaseUrl()) {
  const detail = String(error || 'Connection failed');
  if (/ECONNREFUSED|connectex|connection refused/i.test(detail)) {
    return `Ollama is not answering at ${baseUrl}. Use Start / reconnect, then try the model again.`;
  }
  if (/timeout|timed out|abort/i.test(detail)) {
    return `Ollama at ${baseUrl} is taking too long to answer. It may still be loading a model; reconnect or wait and retry.`;
  }
  return `Gravity Studio could not reach Ollama at ${baseUrl}. Check that Ollama is running, then retry.`;
}

function cancelLocalModelPull(tag) {
  const cleanTag = String(tag || '').trim();
  const ctrl = activePulls.get(cleanTag);
  if (ctrl) {
    try {
      ctrl.abort();
    } catch {}
    activePulls.delete(cleanTag);
    return { ok: true, cancelled: true, tag: cleanTag };
  }
  return { ok: false, cancelled: false, tag: cleanTag };
}

async function pullLocalModel(tag, onProgress) {
  const cleanTag = String(tag || '').trim();
  if (!cleanTag) throw new Error('Model tag is required');

  // Cancel any stale pull of same tag
  if (activePulls.has(cleanTag)) {
    cancelLocalModelPull(cleanTag);
  }

  const controller = new AbortController();
  activePulls.set(cleanTag, controller);

  const emit = (payload) => {
    if (typeof onProgress === 'function') {
      onProgress({ tag: cleanTag, ...payload });
    }
  };

  emit({ status: 'Connecting to Ollama...', percent: 0, done: false });

  try {
    const status = await fetchOllamaTags(1200);
    if (!status.running) {
      emit({ status: 'Starting local Ollama engine...', percent: 0, done: false });
      const started = await startOllamaService();
      if (!started.ok) {
        const msg = started.error || describeOllamaConnectionError('ECONNREFUSED', getOllamaBaseUrl());
        emit({ status: msg, percent: 0, done: true, error: msg });
        return { ok: false, error: msg };
      }
    }
    const res = await fetch(`${getOllamaBaseUrl()}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cleanTag, stream: true }),
      signal: controller.signal
    });

    if (!res.ok || !res.body) {
      const msg = `Ollama returned HTTP ${res.status}. Make sure Ollama is running.`;
      emit({ status: msg, percent: 0, done: true, error: msg });
      return { ok: false, error: msg };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let sawSuccess = false;

    const processLine = (rawLine) => {
      const raw = String(rawLine || '').trim();
      if (!raw) return null;
      try {
        const evt = JSON.parse(raw);
        if (evt.error) {
          emit({ status: evt.error, percent: 0, done: true, error: evt.error });
          return { ok: false, error: evt.error };
        }
        if (evt.status === 'success') sawSuccess = true;
        const completed = Number(evt.completed || 0);
        const total = Number(evt.total || 0);
        const percent = total > 0 ? Math.min(99, Math.round((completed / total) * 100)) : evt.status === 'success' ? 100 : 0;
        emit({
          status: evt.status || 'Downloading...',
          completed,
          total,
          percent,
          done: evt.status === 'success'
        });
      } catch {}
      return null;
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const errRes = processLine(line);
        if (errRes) return errRes;
      }
    }
    buffer += decoder.decode();
    for (const trailing of buffer.split(/\r?\n/)) {
      const errRes = processLine(trailing);
      if (errRes) return errRes;
    }

    if (!sawSuccess) {
      const check = await fetchOllamaTags(2500);
      const installedNow = (check.models || []).some((m) => matchesOllamaTag(m.name, cleanTag));
      if (!installedNow) {
        const msg = 'Download stream ended before installation completed.';
        emit({ status: msg, percent: 0, done: true, error: msg });
        return { ok: false, error: msg };
      }
    }

    await syncOllamaModelsToOpenCodeConfig();
    emit({ status: 'Installed & ready for offline coding', percent: 100, done: true });
    return { ok: true, tag: cleanTag };
  } catch (err) {
    const msg =
      err?.name === 'AbortError'
        ? 'Download cancelled'
        : describeOllamaConnectionError(err?.message, getOllamaBaseUrl());
    emit({ status: msg, percent: 0, done: true, error: msg });
    return { ok: false, error: msg };
  } finally {
    activePulls.delete(cleanTag);
  }
}

async function deleteLocalModel(tag) {
  const cleanTag = String(tag || '').trim();
  if (!cleanTag) throw new Error('Model tag is required');
  if (activePulls.has(cleanTag)) {
    cancelLocalModelPull(cleanTag);
  }
  const res = await fetch(`${getOllamaBaseUrl()}/api/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: cleanTag })
  });
  if (!res.ok) {
    throw new Error(`Could not delete ${cleanTag} (HTTP ${res.status})`);
  }
  await syncOllamaModelsToOpenCodeConfig();
  return { ok: true, tag: cleanTag };
}

module.exports = {
  RECOMMENDED_LOCAL_MODELS,
  EXCLUDED_OLLAMA_TAGS,
  EXCLUDED_OLLAMA_TAG_SET,
  isExcludedOllamaTag,
  getOllamaBaseUrl,
  getConfiguredContextLength,
  describeOllamaConnectionError,
  parseOllamaModelCapabilities,
  inspectOllamaModel,
  fetchOllamaTags,
  checkOllamaActiveModel,
  startOllamaService,
  syncOllamaModelsToOpenCodeConfig,
  getLocalModelCatalog,
  pullLocalModel,
  cancelLocalModelPull,
  deleteLocalModel
};
