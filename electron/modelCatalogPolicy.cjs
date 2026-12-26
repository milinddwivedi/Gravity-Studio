'use strict';

/**
 * Hardware-tuned and quality-verified model exclusion policy for Gravity Studio.
 *
 * Cloud exclusions (9):
 *   - Retired by Google, agent-only HTTP 400 endpoints, specialized non-coding models,
 *     persistent 503 aliases/open-weight endpoints, and dead upstream OpenCode models.
 *
 * Local Ollama exclusions for this PC (32 GB RAM + GTX 1650 4 GB VRAM) (7):
 *   - Tiny/weak models that failed real coding & context checks, and slow dense CPU-offloaded
 *     models superseded by Qwen 3 Coder 30B MoE (3.3B active params, 11.45 tok/s, verified).
 *
 * Note: This removes non-useful models from Gravity Studio's UI, backend catalog, routing,
 * failover, and OpenCode config sync — it never deletes user weights from disk.
 */

const EXCLUDED_CLOUD_MODEL_KEYS = Object.freeze([
  'google/gemini-2.5-flash-lite',
  'google/deep-research-preview-04-2026',
  'google/deep-research-max-preview-04-2026',
  'google/gemini-robotics-er-2-preview',
  'google/gemini-helium',
  'google/gemma-4-26b-a4b-it',
  'google/gemma-4-31b-it',
  'google/gemini-flash-latest',
  'opencode/tidepool-alpha-free'
]);

const EXCLUDED_OLLAMA_TAGS = Object.freeze([
  'qwen3:1.7b',
  'qwen2.5-coder:3b',
  'qwen3:8b',
  'devstral:24b',
  'qwen3:14b',
  'qwen2.5-coder:14b',
  'qwen2.5-coder:7b'
]);

const EXCLUDED_OLLAMA_TAG_SET = new Set(EXCLUDED_OLLAMA_TAGS.map((t) => t.toLowerCase()));

const EXCLUDED_MODEL_KEYS = new Set([
  ...EXCLUDED_CLOUD_MODEL_KEYS.map((k) => k.toLowerCase()),
  ...EXCLUDED_OLLAMA_TAGS.map((t) => `ollama/${t.toLowerCase()}`)
]);

const EXCLUDED_MODEL_REASONS = Object.freeze({
  'google/gemini-2.5-flash-lite': 'Retired by Google (no longer available to new users)',
  'google/deep-research-preview-04-2026': 'Agent-only endpoint (HTTP 400 in chat model field)',
  'google/deep-research-max-preview-04-2026': 'Agent-only endpoint (HTTP 400 in chat model field)',
  'google/gemini-robotics-er-2-preview': 'Specialized robotics model (not for software coding)',
  'google/gemini-helium': 'Experimental chat-only model (not verified for coding)',
  'google/gemma-4-26b-a4b-it': 'Persistent HTTP 503 high-demand errors; superseded',
  'google/gemma-4-31b-it': 'Persistent high-demand errors; superseded',
  'google/gemini-flash-latest': 'Legacy rolling alias returning HTTP 503; superseded by Gemini 3.8/3.6 Flash',
  'opencode/tidepool-alpha-free': 'Dead upstream endpoint (HTTP 400 Model is unavailable)',
  'ollama/qwen3:1.7b': 'Failed conversation, context recall, and coding task checks (2.0B)',
  'ollama/qwen2.5-coder:3b': 'No reliable native tool calling; failed coding edit check (3.1B)',
  'ollama/qwen3:8b': 'Dense 8B (4.01 tok/s), failed context recall & timed out on UI edit; superseded by Qwen3 Coder 30B MoE',
  'ollama/devstral:24b': 'Dense 24B CPU crawl (1.38 tok/s), failed coding edit check on 32 GB RAM + 4 GB VRAM',
  'ollama/qwen3:14b': 'Dense 14B unsuited for 4 GB VRAM CPU offload; superseded by Qwen3 Coder 30B MoE',
  'ollama/qwen2.5-coder:14b': 'Dense 14B unsuited for 4 GB VRAM CPU offload; superseded by Qwen3 Coder 30B MoE',
  'ollama/qwen2.5-coder:7b': 'Dense 7B unverified and weaker than Qwen3 Coder 30B MoE on 32 GB RAM'
});

function isExcludedOllamaTag(tag) {
  const clean = String(tag || '').trim().toLowerCase().replace(/^ollama\//, '');
  if (!clean) return false;
  return EXCLUDED_OLLAMA_TAG_SET.has(clean);
}

function isExcludedModelKey(modelKey) {
  const clean = String(modelKey || '').trim().toLowerCase();
  if (!clean) return false;
  if (EXCLUDED_MODEL_KEYS.has(clean)) return true;
  if (!clean.includes('/') && EXCLUDED_OLLAMA_TAG_SET.has(clean)) return true;
  return false;
}

const RETIRED_FREE_MODEL_KEYS = Object.freeze([
  'opencode/deepseek-v4.1-flash-free',
  'opencode/subq-savant-1.4-free',
  'opencode/mimo-v2.6-flash-free',
  'opencode/nemotron-3.5-super-vl-free'
]);

const DEFAULT_FALLBACK_CLOUD_MODELS = Object.freeze([
  'google/gemini-3-flash-preview',
  'google/gemini-3.5-flash-lite',
  'opencode/muse-ember-1.1-free',
  'opencode/nemotron-3.5-lightning-free',
  'opencode/flint-v1.1-free',
  'opencode/hy4-flash-free',
  'opencode/iceman-free'
]);

function pickDefaultModelKey(availableKeys = [], { allowPaid = false, offline = false } = {}) {
  const clean = (Array.isArray(availableKeys) ? availableKeys : [])
    .map((k) => String(k || '').trim())
    .filter((k) => k && k !== 'gravity/auto' && !isExcludedModelKey(k));
  if (offline) {
    return clean.find((k) => k.startsWith('ollama/')) || 'ollama/qwen3-coder:30b';
  }
  for (const preferred of DEFAULT_FALLBACK_CLOUD_MODELS) {
    if (clean.includes(preferred)) return preferred;
  }
  const nonOllama = clean.find((k) => !k.startsWith('ollama/') && (allowPaid || k !== 'opencode/big-pickle'));
  return nonOllama || DEFAULT_FALLBACK_CLOUD_MODELS[0];
}

module.exports = {
  EXCLUDED_CLOUD_MODEL_KEYS,
  EXCLUDED_OLLAMA_TAGS,
  EXCLUDED_OLLAMA_TAG_SET,
  EXCLUDED_MODEL_KEYS,
  EXCLUDED_MODEL_REASONS,
  RETIRED_FREE_MODEL_KEYS,
  DEFAULT_FALLBACK_CLOUD_MODELS,
  isExcludedOllamaTag,
  isExcludedModelKey,
  pickDefaultModelKey
};
