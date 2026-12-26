import type { AssistantPart, SessionMessage } from '../types';

export type RenderMessage = SessionMessage & {
  _collapsedRetries?: number;
  _groupedErrors?: SessionMessage[];
  _modelsUsed?: string[];
  _mergedStepCount?: number;
};

const INTERNAL_WRAPPER_RX =
  /^\s*(?:\[Active Persona:|\[Active Specialist \(Read-Only\):|\[Live Connected MCP Integrations\]:|\[Available Project\/Studio Skills Index|\[Approved Plan to Execute\]:|\[QUESTION & INVESTIGATION MODE\]|\[Issue Diagnosis Mode|\[Repository Inspection & Analysis Mode|\[Question & Explanation Mode|\[Code & Architecture Review Mode|\[Quick Conversation Mode|\[STRICT READ-ONLY|\[AUTONOMOUS EXECUTION MANDATE|\[SAFE EDIT & INTEGRITY RULES|\[Gravity Studio local tool adapter\]|\[Gravity Studio local tool result\]|\[Permission Preset:|\[Workspace Repo Map|\[Code Review Mode|\[PROJECT_MEMORY\.md\]|\[Rules \(|\[Antigravity Response Style|\[Active In-Work Skills|<system_directives>|<workspace_boundary>|<attached_files|<cross_file_analysis_directive>|<previously_attached_files|<user_request>|You are an Independent Critic|You are a read-only Codebase Researcher|You are a Strategy & Risk Advisor|You are the Lead Architect|Real Verification Gate Results|Full Git Diff:|Builder Summary:|Verification Gate Status:)/i;

export function extractCleanUserDisplay(msg: SessionMessage): string {
  const display = String(msg.metadata?.displayPrompt || '').trim();
  if (display && !INTERNAL_WRAPPER_RX.test(display)) return display;
  const raw = display || String(msg.text || '').trim();
  if (!raw) return '';
  if (
    !INTERNAL_WRAPPER_RX.test(raw) &&
    !raw.includes('\nUser Request:\n') &&
    !raw.includes('\nUser Question:\n') &&
    !raw.includes('<user_request>')
  ) {
    return raw;
  }
  const xmlMatch = raw.match(/<user_request>\s*([\s\S]*?)\s*<\/user_request>/i);
  if (xmlMatch && xmlMatch[1] && xmlMatch[1].trim()) {
    return xmlMatch[1].trim();
  }
  const markers = ['\nUser Request:\n', '\nUser Question:\n', '\nOriginal request:\n', '\nTask:\n'];
  let lastIdx = -1;
  let markerLen = 0;
  for (const marker of markers) {
    const idx = raw.lastIndexOf(marker);
    if (idx > lastIdx) {
      lastIdx = idx;
      markerLen = marker.length;
    }
  }
  if (lastIdx !== -1) {
    const after = raw
      .slice(lastIdx + markerLen)
      .replace(/\n\nExecute carefully\. Do not fabricate command results[\s\S]*$/i, '')
      .trim();
    if (after) return after;
  }
  return raw
    .split(/\r?\n/)
    .filter((line) => !INTERNAL_WRAPPER_RX.test(line))
    .join('\n')
    .trim() || raw;
}

export function isInternalHiddenMessage(msg: SessionMessage): boolean {
  if (msg.type !== 'user') return false;
  if (
    msg.metadata?.isFailoverRetry ||
    msg.metadata?.localToolContinuation ||
    msg.metadata?.isInternalTurn
  ) {
    return true;
  }
  const raw = String(msg.text || '').trim();
  if (raw.startsWith('[Gravity Studio local tool result]')) return true;
  return false;
}

export function detectBrokenAgentReply(text: string): { isBroken: boolean; reason?: string; toolName?: string } {
  const raw = String(text || '');
  let trimmed = raw.trim();
  if (!trimmed) return { isBroken: false };
  const fenced = trimmed.match(/^```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```$/);
  if (fenced) trimmed = fenced[1].trim();
  if (/<(?:function=[\w.-]+|tool_call)\b[\s\S]*?<\/(?:function|tool_call)>/i.test(raw)) {
    return { isBroken: true, reason: 'tool_json', toolName: 'tool_call' };
  }
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed);
        const hasName =
          (typeof parsed.name === 'string' && parsed.name.trim().length > 0) ||
          (typeof parsed.tool === 'string' && parsed.tool.trim().length > 0);
        const hasArgs =
          (parsed.arguments !== undefined && (typeof parsed.arguments === 'object' || typeof parsed.arguments === 'string')) ||
          (parsed.parameters !== undefined && (typeof parsed.parameters === 'object' || typeof parsed.parameters === 'string')) ||
          (parsed.args !== undefined && (typeof parsed.args === 'object' || typeof parsed.args === 'string'));
        const allowed = keys.every((k) => ['name', 'tool', 'arguments', 'parameters', 'args', 'id', 'type'].includes(k));
        if (hasName && hasArgs && allowed) {
          return { isBroken: true, reason: 'tool_json', toolName: parsed.name || parsed.tool };
        }
      }
    } catch {
      // Expected for non-JSON braces
    }
  }

  const codeBlockRe = /```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```/g;
  let match: RegExpExecArray | null;
  while ((match = codeBlockRe.exec(raw)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (typeof parsed.name === 'string' || typeof parsed.tool === 'string') &&
        /^(read|read_file|edit|edit_file|write|grep|search|search_files|glob|ls|list|list_files|patch|bash|shell|run|webfetch)$/i.test(
          String(parsed.name || parsed.tool).trim()
        ) &&
        (parsed.arguments !== undefined || parsed.parameters !== undefined || parsed.args !== undefined)
      ) {
        return { isBroken: true, reason: 'embedded_tool_json', toolName: parsed.name || parsed.tool };
      }
    } catch {}
  }

  if (
    /\bas an ai(?:\s+language)?\s+model\b[\s\S]{0,180}\b(?:don't|do not|cannot|can't|unable to)\s+(?:have\s+)?(?:direct\s+)?access\s+to\s+(?:your\s+)?(?:codebase|files|repository|local|filesystem|computer|project)\b/i.test(
      raw
    )
  ) {
    return { isBroken: true, reason: 'false_refusal' };
  }

  const apologetic = /^(?:i'm sorry|sorry|unfortunately)\b/i.test(raw.trim());
  const refusal = /\b(?:cannot|can't|unable to|couldn't)\b/i.test(raw);
  const providerLimit = /\b(?:rate limit|quota|resource[_\s-]?exhausted|too many requests|429)\b/i.test(raw);
  const upgradeOrWait = /\b(?:please upgrade|upgrade your (?:tier|plan)|try again later|wait for (?:the )?(?:limit|quota))\b/i.test(raw);
  if (providerLimit && ((apologetic && refusal) || upgradeOrWait)) {
    return { isBroken: true, reason: 'provider_limit_refusal' };
  }

  return { isBroken: false };
}

function isErrorOnlyAssistant(m: SessionMessage): boolean {
  const parts = Array.isArray(m.content) ? m.content : [];
  const hasTool = parts.some((p) => p.type === 'tool');
  const textJoined = parts
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => String(p.text || '').trim())
    .join('\n')
    .trim();
  if (hasTool) return false;
  if (m.error || m.metadata?.error) {
    return textJoined.length === 0 || /^Error:/i.test(textJoined);
  }
  return /^Error:\s*\{/i.test(textJoined);
}

function isBrokenDisclosureOnly(m: SessionMessage): boolean {
  const parts = Array.isArray(m.content) ? m.content : [];
  const hasTool = parts.some((p) => p.type === 'tool');
  if (hasTool) return false;
  const text = parts
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => String(p.text || ''))
    .join('\n\n')
    .trim();
  return Boolean(text && detectBrokenAgentReply(text).isBroken);
}

function formatModelTag(m: SessionMessage): string | null {
  if (!m.model?.id) return null;
  if (m.model.id === 'local-tool-adapter') return null;
  return m.model.providerID ? `${m.model.providerID}/${m.model.id}` : m.model.id;
}

const TRANSITIONAL_NARRATION_RX =
  /^(?:let\s+me\b|now\s+let\s+me\b|next,?\s+i['’]?ll\b|i['’]?ll\s+(?:now\s+)?(?:read|check|inspect|look|explore|search|run|open|fetch|verify|list)\b|i\s+will\s+now\b|(?:great|excellent|perfect|good|okay|ok|got\s+it|nice|the\s+repository\s+is\s+accessible)[!.,]\s+[\s\S]{0,160}\blet\s+me\b)/i;

/**
 * Separates intermediate tool-step narration ("Let me read package.json...")
 * from the final substantive assistant answer. Substantive multi-section
 * reports (headings, code fences, or multi-bullet lists) are NEVER hidden
 * when no trailing answer exists after the final tool call.
 */
export function classifyTurnTextParts(parts: AssistantPart[]): AssistantPart[] {
  if (!Array.isArray(parts) || parts.length === 0) return parts;
  let lastToolIdx = -1;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]?.type === 'tool') lastToolIdx = i;
  }
  if (lastToolIdx === -1) {
    return parts.map((p) => (p.intermediate ? { ...p, intermediate: false } : p));
  }
  const hasFinalTextAfterTools = parts
    .slice(lastToolIdx + 1)
    .some((p) => p?.type === 'text' && String(p.text || '').trim().length > 0);

  return parts.map((p, idx) => {
    if (!p || p.type !== 'text') return p;
    const trimmed = String(p.text || '').trim();
    if (!trimmed) return p;
    if (idx >= lastToolIdx) {
      return p.intermediate ? { ...p, intermediate: false } : p;
    }
    const hasHeading = /^#{1,3}\s/m.test(trimmed);
    const hasCodeFence = /```/.test(trimmed);
    const hasMultiBulletList = /^\s*[-*]\s.+\r?\n\s*[-*]\s/m.test(trimmed);
    const isTransitional = TRANSITIONAL_NARRATION_RX.test(trimmed);
    const shouldFold = hasFinalTextAfterTools
      ? (trimmed.length <= 420 && !hasHeading && !hasCodeFence) || (isTransitional && !hasHeading && !hasCodeFence && trimmed.length <= 650)
      : trimmed.length <= 360 && !hasHeading && !hasCodeFence && !hasMultiBulletList;
    if (shouldFold) {
      return p.intermediate ? p : { ...p, intermediate: true };
    }
    return p.intermediate ? { ...p, intermediate: false } : p;
  });
}

function promptsMatchSameTurn(plannerMsg: SessionMessage, visibleUserMsg: SessionMessage): boolean {
  const a = extractCleanUserDisplay(plannerMsg).replace(/\s+/g, ' ').trim();
  const b = extractCleanUserDisplay(visibleUserMsg).replace(/\s+/g, ' ').trim();
  if (!a || !b) return false;
  return a === b || a.endsWith(b) || b.endsWith(a);
}

/**
 * Reorders in-session two-phase Planner turns so the user's visible message always
 * sits above the Planner's assistant reply (both live during Stage 1 and after
 * Stage 2 appends the visible Builder/Producer user turn).
 */
export function normalizePlannerTurnOrder(raw: SessionMessage[]): SessionMessage[] {
  const out: SessionMessage[] = [];

  for (let i = 0; i < raw.length; i++) {
    const m = raw[i];
    if (m.type === 'user' && isInternalHiddenMessage(m) && m.metadata?.internalRole === 'planner') {
      let k = i + 1;
      while (k < raw.length) {
        const cur = raw[k];
        if (cur.type === 'assistant') {
          k++;
          continue;
        }
        if (
          cur.type === 'user' &&
          isInternalHiddenMessage(cur) &&
          (cur.metadata?.internalRole === 'planner' || cur.metadata?.internalRole === 'replan')
        ) {
          k++;
          continue;
        }
        break;
      }

      const plannerBlock = raw.slice(i, k);
      const next = raw[k];
      const prevOut = out[out.length - 1];
      const hasPrevVisibleUser = Boolean(prevOut && prevOut.type === 'user' && !isInternalHiddenMessage(prevOut));

      // Case A: Trailing visible user message belongs to this same turn
      if (next && next.type === 'user' && !isInternalHiddenMessage(next) && promptsMatchSameTurn(m, next)) {
        if (hasPrevVisibleUser && promptsMatchSameTurn(prevOut, next)) {
          out[out.length - 1] = next;
        } else {
          out.push(next);
        }
        out.push(...plannerBlock);
        i = k;
        continue;
      }

      // Case B: No matching trailing visible user message (live Stage 1 or interrupted/different next turn)
      if (!hasPrevVisibleUser) {
        const cleanPrompt = extractCleanUserDisplay(m);
        if (cleanPrompt) {
          out.push({
            id: `${m.id}::user-display`,
            type: 'user',
            text: cleanPrompt,
            time: m.time,
            metadata: { displayPrompt: cleanPrompt }
          });
        }
      }
      out.push(...plannerBlock);
      i = k - 1;
      continue;
    }

    out.push(m);
  }

  return out;
}

/**
 * Collapses internal retry/continuation messages, deduplicates consecutive identical
 * user messages, groups consecutive error-only assistant messages, and merges
 * consecutive normal assistant steps (read -> edit -> bash -> final reply) inside
 * the SAME user turn into ONE cohesive collapsible Antigravity/Codex turn.
 */
export function groupConversationTurns(raw: SessionMessage[]): RenderMessage[] {
  const normalized = normalizePlannerTurnOrder(raw);
  const result: RenderMessage[] = [];
  let pendingInternalRole: 'planner' | 'replan' | 'fix' | null = null;

  for (let i = 0; i < normalized.length; i++) {
    const m = normalized[i];
    if (m.type !== 'user' && m.type !== 'assistant') continue;

    if (m.type === 'user') {
      const role = m.metadata?.internalRole || null;
      if (isInternalHiddenMessage(m)) {
        pendingInternalRole = role === 'planner' || role === 'replan' || role === 'fix' ? role : null;
        continue;
      }
      pendingInternalRole = null;
      const clean = extractCleanUserDisplay(m);
      const prev = result[result.length - 1];
      if (prev && prev.type === 'user') {
        const prevClean = extractCleanUserDisplay(prev);
        if (clean === prevClean) {
          prev._collapsedRetries = (prev._collapsedRetries || 1) + 1;
          continue;
        }
      }
      result.push({ ...m });
      continue;
    }

    const activeInternalRole = pendingInternalRole;
    pendingInternalRole = null;

    const rawParts = Array.isArray(m.content) ? m.content : [];
    const hasReason = rawParts.some((p) => p.type === 'reasoning' && p.text && p.text.trim());
    const hasTool = rawParts.some((p) => p.type === 'tool');
    const hasText = rawParts.some((p) => p.type === 'text' && p.text && p.text.trim());
    if (!hasReason && !hasTool && !hasText && !m.error && !m.metadata?.error) {
      continue;
    }

    // Antigravity-style in-session two-phase Planner: fold planner output into
    // collapsible reasoning ONLY when a subsequent Builder assistant reply exists in this same turn.
    let parts = rawParts;
    if ((activeInternalRole === 'planner' || activeInternalRole === 'replan') && hasText && !m.error && !m.metadata?.error) {
      let hasLaterAssistantInTurn = false;
      for (let j = i + 1; j < normalized.length; j++) {
        const next = normalized[j];
        if (next.type === 'user') {
          if (!isInternalHiddenMessage(next)) break;
          continue;
        }
        if (next.type === 'assistant') {
          const nextParts = Array.isArray(next.content) ? next.content : [];
          if (nextParts.some((p) => (p.type === 'text' && p.text?.trim()) || p.type === 'tool')) {
            hasLaterAssistantInTurn = true;
            break;
          }
        }
      }
      if (hasLaterAssistantInTurn) {
        const label = activeInternalRole === 'replan' ? 'Revised Recovery Plan' : 'Implementation Plan';
        parts = rawParts.map((p) =>
          p.type === 'text' && p.text?.trim()
            ? { type: 'reasoning' as const, text: `${label}:\n${p.text.trim()}` }
            : p
        );
      }
    }

    if (isErrorOnlyAssistant(m)) {
      const prev = result[result.length - 1];
      if (prev && prev.type === 'assistant' && prev._groupedErrors) {
        prev._groupedErrors.push(m);
      } else {
        result.push({ ...m, _groupedErrors: [m] });
      }
      continue;
    }

    const isBroken = isBrokenDisclosureOnly(m);
    const modelTag = formatModelTag(m);
    const prev = result[result.length - 1];

    const canMergeWithPrev =
      prev &&
      prev.type === 'assistant' &&
      !prev._groupedErrors &&
      !isBroken &&
      !isBrokenDisclosureOnly(prev) &&
      !prev.error &&
      !m.error;

    if (canMergeWithPrev) {
      const prevParts: AssistantPart[] = Array.isArray(prev.content) ? prev.content : [];
      const seenModels = new Set(prev._modelsUsed || (formatModelTag(prev) ? [formatModelTag(prev)!] : []));
      if (modelTag) seenModels.add(modelTag);
      const created = prev.time?.created || m.time?.created;
      const completed = m.time?.completed ?? prev.time?.completed;
      const prevTokensIn = Number(prev.tokens?.input ?? prev.usage?.promptTokens ?? 0);
      const prevTokensOut = Number(prev.tokens?.output ?? prev.usage?.completionTokens ?? 0);
      const curTokensIn = Number(m.tokens?.input ?? m.usage?.promptTokens ?? 0);
      const curTokensOut = Number(m.tokens?.output ?? m.usage?.completionTokens ?? 0);
      const hasTokens = prevTokensIn + prevTokensOut + curTokensIn + curTokensOut > 0;

      result[result.length - 1] = {
        ...prev,
        id: prev.id,
        model: m.model || prev.model,
        content: classifyTurnTextParts([...prevParts, ...parts]),
        time: created
          ? { created, ...(completed !== undefined ? { completed } : {}) }
          : prev.time,
        ...(hasTokens
          ? {
              tokens: {
                input: prevTokensIn + curTokensIn,
                output: prevTokensOut + curTokensOut,
                total: prevTokensIn + prevTokensOut + curTokensIn + curTokensOut
              }
            }
          : {}),
        _modelsUsed: Array.from(seenModels),
        _mergedStepCount: (prev._mergedStepCount || 1) + 1
      };
      continue;
    }

    result.push({
      ...m,
      content: classifyTurnTextParts(parts),
      _modelsUsed: modelTag ? [modelTag] : [],
      _mergedStepCount: 1
    });
  }

  return result;
}
