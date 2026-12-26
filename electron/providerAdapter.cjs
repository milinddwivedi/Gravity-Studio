'use strict';

/**
 * Provider-Independent Response, Tool-Call & Error Normalization Layer.
 *
 * Ensures every model/provider (Gemini, OpenAI, Anthropic, OpenCode Cloud,
 * OpenRouter, Groq, Ollama) goes through identical validation, deduplication,
 * schema checking, and error classification before reaching the orchestrator.
 */

const KNOWN_TOOL_NAMES = [
  'read', 'read_file', 'edit', 'edit_file', 'write', 'write_file', 'patch', 'apply_patch', 'multiedit',
  'glob', 'grep', 'find', 'search', 'search_files', 'list', 'list_files', 'ls',
  'bash', 'shell', 'run', 'terminal', 'execute', 'webfetch', 'web_fetch', 'websearch', 'web_search',
  'run_project_verification', 'github_get_file_contents', 'github_list_branches', 'github_list_commits',
  'github_search_code', 'github_search_repositories', 'github_get_me', 'github_list_issues',
  'github_list_pull_requests'
];

function extractErrorText(err) {
  if (!err) return '';
  if (typeof err === 'string') return err.trim();
  if (err instanceof Error) return String(err.message || err.name || 'Unknown error').trim();
  if (typeof err === 'object') {
    if (typeof err.message === 'string' && err.message.trim()) return err.message.trim();
    if (typeof err.error === 'string' && err.error.trim()) return err.error.trim();
    if (err.error && typeof err.error === 'object' && typeof err.error.message === 'string') {
      return err.error.message.trim();
    }
    if (typeof err.detail === 'string' && err.detail.trim()) return err.detail.trim();
    try {
      const s = JSON.stringify(err);
      return s === '{}' ? '' : s;
    } catch {
      return 'Unknown error';
    }
  }
  return String(err).trim();
}

function classifyProviderError(err) {
  const rawMessage = extractErrorText(err);
  const status = Number(err?.status || err?.statusCode || err?.code || 0);
  const type = String(err?.type || '').toLowerCase();
  const hay = `${type} ${rawMessage}`.toLowerCase();

  if (type === 'aborted' || /\b(?:aborted|cancelled by user|step interrupted)\b/.test(hay)) {
    return { category: 'cancelled', retryable: false, userMessage: 'Stopped by user.', rawMessage };
  }
  if (/\b(?:timed?\s*out|timeout|etimedout|deadline exceeded|stopped making progress)\b/.test(hay) || status === 408 || status === 504) {
    return { category: 'timeout', retryable: true, userMessage: 'The request timed out before finishing.', rawMessage };
  }
  if (status === 401 || status === 403 || /\b(?:unauthorized|forbidden|invalid api key|missing.*(?:key|token|credential)|authentication failed|bad credentials)\b/.test(hay)) {
    return { category: 'auth', retryable: false, userMessage: 'Authentication failed or credentials are missing for this provider.', rawMessage };
  }
  if (type === 'provider.free-limit' || /\b(?:free usage limit|limit:\s*0|resource_exhausted|quota exceeded|insufficient quota)\b/.test(hay)) {
    return { category: 'quota', retryable: false, userMessage: 'This provider quota is exhausted.', rawMessage };
  }
  if (status === 429 || type === 'provider.rate-limit' || /\b(?:rate limit|too many requests|429)\b/.test(hay)) {
    return { category: 'rate_limit', retryable: true, userMessage: 'The provider is temporarily rate-limiting requests.', rawMessage };
  }
  if (/\b(?:econnrefused|enotfound|econnreset|fetch failed|network error|socket hang up|service unavailable|bad gateway)\b/.test(hay) || status === 502 || status === 503) {
    return { category: 'network_disconnect', retryable: true, userMessage: 'Could not reach the model provider service.', rawMessage };
  }
  if (/\b(?:context length|token limit|maximum context|too many tokens|prompt is too long|exceeds.*tokens)\b/.test(hay)) {
    return { category: 'context_limit', retryable: false, userMessage: 'The request exceeded this model’s context or token limit.', rawMessage };
  }
  if (status === 400 || type === 'provider.invalid-request' || /\b(?:invalid request|malformed|unsupported model|model.*not found|deprecated|retired)\b/.test(hay)) {
    return { category: 'invalid_request', retryable: false, userMessage: 'The model or request format was rejected by the provider.', rawMessage };
  }
  return { category: 'unknown', retryable: false, userMessage: rawMessage || 'An unexpected provider error occurred.', rawMessage };
}

function isEditToolName(name) {
  return /^(edit|write|patch|create|delete|apply_patch|multiedit|edit_file|write_file)$/i.test(String(name || '').trim());
}

function stableArgsKey(args) {
  if (!args || typeof args !== 'object') return String(args || '');
  const sortedKeys = Object.keys(args).sort();
  const obj = {};
  for (const k of sortedKeys) obj[k] = args[k];
  try { return JSON.stringify(obj); } catch { return ''; }
}

function parseJsonToolCandidate(rawCandidate) {
  const s = String(rawCandidate || '').trim();
  if (!s || (!s.startsWith('{') && !s.startsWith('['))) return { found: false };
  try {
    const parsed = JSON.parse(s);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const validObjects = items.filter(
      (it) =>
        it &&
        typeof it === 'object' &&
        !Array.isArray(it) &&
        (typeof it.name === 'string' || typeof it.tool === 'string')
    );
    if (validObjects.length === 0) return { found: false };
    return { found: true, ok: true, items: validObjects };
  } catch (err) {
    if (/"(?:name|tool)"\s*:/.test(s)) {
      return { found: true, ok: false, error: `Malformed tool JSON: ${err.message}` };
    }
    return { found: false };
  }
}

function validateToolArgs(name, args, knownToolSchemas = null) {
  if (args === null || args === undefined || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, error: `Tool "${name}" arguments must be a JSON object.` };
  }
  if (knownToolSchemas && knownToolSchemas[name] && Array.isArray(knownToolSchemas[name].required)) {
    const missing = knownToolSchemas[name].required.filter(
      (k) => args[k] === undefined || args[k] === null || args[k] === ''
    );
    if (missing.length > 0) {
      return { ok: false, error: `Tool "${name}" is missing required argument(s): ${missing.join(', ')}.` };
    }
  }
  return { ok: true };
}

/**
 * Normalizes a model turn across providers.
 * NEVER treats conversational mentions of a tool name as an executable tool call.
 */
function normalizeModelResponse({
  providerID = 'unknown',
  nativeToolParts = [],
  text = '',
  allowedTools = null,
  knownToolSchemas = null
} = {}) {
  const allowedSet = Array.isArray(allowedTools)
    ? new Set(allowedTools.map((t) => String(t).toLowerCase()))
    : null;
  const toolCalls = [];
  const diagnostics = [];
  const seenSignatures = new Set();
  let deduplicatedCount = 0;
  let hasActiveTool = false;

  const pushCall = (source, rawCall, idx) => {
    const name = String(rawCall?.name || rawCall?.tool || '').trim();
    if (!name) {
      diagnostics.push({ kind: 'invalid_tool_call', source, error: 'Tool call omitted a tool name.' });
      return;
    }
    let args = rawCall?.args ?? rawCall?.arguments ?? rawCall?.parameters ?? rawCall?.state?.input;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        diagnostics.push({ kind: 'invalid_tool_args', toolName: name, source, error: `Arguments for "${name}" were not valid JSON.` });
        return;
      }
    }
    if (args === undefined) args = {};
    if (allowedSet && !allowedSet.has(name.toLowerCase())) {
      diagnostics.push({ kind: 'unsupported_tool', toolName: name, source, error: `Tool "${name}" is not in the authorized tool list.` });
      return;
    }
    const argCheck = validateToolArgs(name, args, knownToolSchemas);
    if (!argCheck.ok) {
      diagnostics.push({ kind: 'invalid_tool_args', toolName: name, source, error: argCheck.error });
      return;
    }
    const rawStatus = String(rawCall?.state?.status || rawCall?.status || 'pending').toLowerCase();
    const metaErr = rawCall?.state?.metadata?.error === true;
    const errText = extractErrorText(rawCall?.state?.error || rawCall?.error);
    const status = metaErr || errText || /error|fail/.test(rawStatus)
      ? 'failed'
      : /running|streaming/.test(rawStatus)
        ? 'tool_running'
        : /completed|done/.test(rawStatus)
          ? 'completed'
          : /cancel/.test(rawStatus)
            ? 'cancelled'
            : /reject|denied|block/.test(rawStatus)
              ? 'blocked'
              : 'calling_tool';
    if (status === 'tool_running' || status === 'calling_tool') hasActiveTool = true;

    const sig = `${name.toLowerCase()}:${stableArgsKey(args)}`;
    if (source === 'json_text' && seenSignatures.has(sig)) {
      deduplicatedCount += 1;
      return;
    }
    seenSignatures.add(sig);

    toolCalls.push({
      id: rawCall?.id || `${source}-${idx}-${name}`,
      source,
      name,
      args,
      status,
      isEdit: isEditToolName(name),
      error: errText || undefined,
      output: rawCall?.state?.output ?? rawCall?.output
    });
  };

  // 1. Native structured tool calls (authoritative across providers)
  if (Array.isArray(nativeToolParts)) {
    nativeToolParts.forEach((p, idx) => pushCall('native', p, idx));
  }

  // 2. Fallback: explicit fenced JSON or pure JSON body (ONLY if no native calls exist)
  const rawText = String(text || '').trim();
  if (toolCalls.length === 0 && rawText) {
    const fencedMatches = Array.from(rawText.matchAll(/```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```/g));
    if (fencedMatches.length > 0) {
      for (let i = 0; i < fencedMatches.length; i++) {
        const res = parseJsonToolCandidate(fencedMatches[i][1]);
        if (res.found) {
          if (!res.ok) {
            diagnostics.push({ kind: 'malformed_tool_json', source: 'json_text', error: res.error });
          } else {
            res.items.forEach((it, j) => pushCall('json_text', it, i * 100 + j));
          }
        }
      }
    } else if (rawText.startsWith('{') || rawText.startsWith('[')) {
      const res = parseJsonToolCandidate(rawText);
      if (res.found) {
        if (!res.ok) {
          diagnostics.push({ kind: 'malformed_tool_json', source: 'json_text', error: res.error });
        } else {
          res.items.forEach((it, j) => pushCall('json_text', it, j));
        }
      }
    }
  }

  // 3. Detect conversational mentions of tool names (NEVER executed!)
  const conversationalMentions = [];
  if (rawText) {
    const checkList = allowedSet ? Array.from(allowedSet) : KNOWN_TOOL_NAMES;
    for (const tn of checkList) {
      const rx = new RegExp(`\\b${tn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (rx.test(rawText) && !toolCalls.some((c) => c.name.toLowerCase() === tn.toLowerCase())) {
        conversationalMentions.push(tn);
      }
    }
  }

  return {
    providerID,
    toolCalls,
    text: rawText,
    diagnostics,
    deduplicatedCount,
    conversationalMentions,
    prematureFinalResponse: hasActiveTool && rawText.length > 40
  };
}

module.exports = {
  extractErrorText,
  classifyProviderError,
  isEditToolName,
  normalizeModelResponse
};
