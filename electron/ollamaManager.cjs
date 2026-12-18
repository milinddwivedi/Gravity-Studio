const fs = require('fs');
const os = require('os');
const path = require('path');

const OLLAMA_BASE = 'http://127.0.0.1:11434';
const OPENCODE_CONFIG_PATH = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');

const RECOMMENDED_LOCAL_MODELS = [
  {
    tag: 'qwen3:8b',
    name: 'Qwen 3 8B (Everyday Agent)',
    sizeLabel: '5.2 GB',
    tier: 'Best All-Rounder · 8B',
    recommended: true,
    description: 'Native tool calling + file editing at smooth speed on 32 GB RAM + GTX 1650.'
  },
  {
    tag: 'qwen2.5-coder:7b',
    name: 'Qwen 2.5 Coder 7B',
    sizeLabel: '4.7 GB',
    tier: 'Fast Coder · 7B',
    recommended: false,
    description: 'Dedicated 7B coding model for fast offline edits, tests, and bug fixes.'
  },
  {
    tag: 'qwen3:14b',
    name: 'Qwen 3 14B (Deep Thinking)',
    sizeLabel: '9.3 GB',
    tier: 'High Accuracy · 14B',
    recommended: false,
    description: 'Higher reasoning and planning accuracy across 32 GB RAM (slower, smarter).'
  },
  {
    tag: 'qwen2.5-coder:14b',
    name: 'Qwen 2.5 Coder 14B',
    sizeLabel: '9.0 GB',
    tier: 'Big Coder · 14B',
    recommended: false,
    description: 'High-accuracy 14B coding specialist for multi-file debugging and refactors.'
  },
  {
    tag: 'qwen3-coder:30b',
    name: 'Qwen 3 Coder 30B (MoE Pro)',
    sizeLabel: '18.6 GB',
    tier: 'Pro Agent · 30B MoE (#1 Pick)',
    recommended: false,
    description: 'Fastest high-IQ local coding agent: 30B knowledge with only 3.3B active per token — ideal for 32 GB RAM + GTX 1650.'
  },
  {
    tag: 'devstral:24b',
    name: 'Devstral 24B (SWE Coding Agent)',
    sizeLabel: '14.3 GB',
    tier: 'SWE-Agent · 24B',
    recommended: false,
    description: 'Mistral dedicated 24B software engineering agent built for multi-file tool calling across 32 GB RAM.'
  }
];

const activePulls = new Map();

async function fetchOllamaTags(timeoutMs = 2500) {
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return { running: false, models: [] };
    const json = await res.json();
    return {
      running: true,
      models: Array.isArray(json?.models) ? json.models : []
    };
  } catch {
    return { running: false, models: [] };
  }
}

async function syncOllamaModelsToOpenCodeConfig() {
  const { running, models } = await fetchOllamaTags(2500);
  const installedTags = models.map((m) => String(m.name || '').trim()).filter(Boolean);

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

  // Preserve custom metadata only for tags still installed when Ollama is running;
  // when Ollama is offline, keep existing entries so offline catalog isn't wiped prematurely.
  const nextModels = {};
  if (running) {
    for (const tag of installedTags) {
      const rec = RECOMMENDED_LOCAL_MODELS.find((r) => matchesOllamaTag(tag, r.tag));
      const prev = existingModels[tag] && typeof existingModels[tag] === 'object' ? existingModels[tag] : {};
      nextModels[tag] = {
        ...prev,
        name: prev.name || rec?.name || `Offline Model - ${tag}`,
        limit: { context: 32768, output: 8192 }
      };
    }
  } else {
    for (const tag of Object.keys(existingModels)) {
      const entry = existingModels[tag] && typeof existingModels[tag] === 'object' ? existingModels[tag] : {};
      nextModels[tag] = {
        ...entry,
        limit: { context: 32768, output: 8192 }
      };
    }
  }

  cfg.provider.ollama = {
    npm: existingOllama.npm || '@ai-sdk/openai-compatible',
    name: existingOllama.name || 'Ollama (Local Offline - Unlimited Free)',
    options: {
      ...(existingOllama.options || {}),
      baseURL: existingOllama.options?.baseURL || `${OLLAMA_BASE}/v1`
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
  const { running, models } = await fetchOllamaTags(2500);
  const installedTags = models.map((m) => String(m.name || '').trim()).filter(Boolean);
  const totalRamGb = Math.round(os.totalmem() / 1024 ** 3);
  const modelsDir = process.env.OLLAMA_MODELS || 'M:\\OllamaModels';

  const catalog = RECOMMENDED_LOCAL_MODELS.map((item) => ({
    ...item,
    installed: installedTags.some((t) => matchesOllamaTag(t, item.tag)),
    pulling: activePulls.has(item.tag)
  }));

  return {
    ollamaRunning: running,
    totalRamGb,
    modelsDir,
    installedTags,
    catalog
  };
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
    const res = await fetch(`${OLLAMA_BASE}/api/pull`, {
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
        : err?.message || 'Could not reach Ollama at http://127.0.0.1:11434';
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
  const res = await fetch(`${OLLAMA_BASE}/api/delete`, {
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
  syncOllamaModelsToOpenCodeConfig,
  getLocalModelCatalog,
  pullLocalModel,
  cancelLocalModelPull,
  deleteLocalModel
};
