'use strict';

const READ_ONLY_CONSTRAINT_RX =
  /\b(?:do\s+not|don't|never|without)\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing|touching|altering|creating|deleting)(?:\s+or\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing))*\s+(?:any\s+)?(?:files?|code|workspace|repo|repository|database)?\b/i;

const EXPLAIN_HOW_TO_RX =
  /^\s*(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:explain|describe|tell\s+me|show\s+me|walk\s+me\s+through|summarize|compare|what\s+(?:is|are|does|do|would\s+happen|happens|causes)|why\s+(?:is|are|does|do|did)|how\s+(?:does|do|is|are|can\s+i|to|would))\b/i;

const HYPOTHETICAL_RX =
  /\b(?:what\s+would\s+happen|what\s+happens\s+if|if\s+i\s+(?:delete|drop|remove|deploy)|should\s+i\s+(?:delete|drop|remove|deploy)|is\s+it\s+safe\s+to)\b/i;

const DESTRUCTIVE_RX =
  /\b(?:delete\s+(?:(?:the|all|old|existing|entire|my|our|this|that|prod(?:uction)?)\s+)*(?:database|db|tables?|users?|records?|production|prod|data|bucket|repo|repository|branch|folder|directory)|drop\s+(?:(?:the|all|old|existing|if\s+exists)\s+)*(?:table|tables|database|schema)|truncate\s+(?:(?:the|all)\s+)*(?:table|tables|database)|wipe\s+(?:(?:the|all|old|entire)\s+)*(?:database|db|data|disk|repo)|rm\s+-rf|remove-item\s+.*-recurse|rmdir\s+\/s|del\s+\/s|format\s+[a-z]:|git\s+push\s+--force|git\s+reset\s+--hard|destroy\s+(?:(?:the|all|old|prod(?:uction)?)\s+)*(?:database|db|infra|production|cluster))\b/i;

const DEPLOY_RX =
  /\b(?:deploy\s+(?:this|the|my|our)?\s*(?:app|application|site|website|project|service|backend|frontend|api|to\s+prod|to\s+production|to\s+vercel|to\s+cloudflare|to\s+netlify|live)|publish\s+to\s+(?:prod|production|npm|live)|push\s+to\s+(?:prod|production)|release\s+to\s+production|run\s+migration\s+on\s+(?:prod|production))\b/i;

const PLAN_REQUEST_RX =
  /\b(?:propose\s+(?:a|an|the)?\s*(?:plan|architecture|design|approach|improvements?)|design\s+(?:a|an)\s+(?:plan|architecture)|create\s+(?:a|an)\s+(?:plan|roadmap|spec)|plan\s+(?:how\s+to|before\s+editing|first)|interview\s+me|before\s+(?:making|writing)\s+(?:any\s+)?(?:edits?|changes?|code))\b/i;

const REVIEW_RX =
  /\b(?:review\s+(?:(?:my|the|this|all|our|uncommitted|staged|recent|current|latest)\s+)*(?:code|changes?|diff|pr|pull\s+request|project|app|files?|ui)|code\s+review|audit\s+(?:(?:my|the|this|all|our|uncommitted|staged|recent|current|latest)\s+)*(?:code|project|repo|security|app|changes?)|inspect\s+(?:(?:my|the|this|all|our|uncommitted|staged|recent|current|latest)\s+)*(?:code|diff|changes?)\s+for\s+(?:bugs?|issues?|security|edge\s+cases?))\b/i;

const INVESTIGATE_RX =
  /\b(?:find\s+(?:out\s+)?why|investigate|diagnose|trace\s+(?:why|where|how)|root\s+cause|figure\s+out\s+why|check\s+why|debug\s+why|look\s+into\s+why)\b/i;

const ACTION_FIX_OR_BUILD_RX =
  /\b(?:fix|build|create|add|edit|update|change|modify|implement|refactor|wire|upgrade|enhance|install|write|design|replicate|solve|resolve|apply|replace|rename|move|setup|configure|connect|polish|optimize|swap|switch|tweak|adjust|relabel|reword|restyle|convert|should\s+say|should\s+be|and\s+fix|then\s+fix|also\s+fix|fix\s+(?:it|them|this|that|the\s+bug|the\s+issue|any\s+errors?))\b/i;

const COMPLEX_EXEC_RX =
  /\b(?:build\s+(?:a\s+)?(?:new|full|complete)?\s*(?:app|application|website|dashboard|feature|system|api|service)|improve\s+(?:this|the)\s+(?:dashboard|app|application|architecture|ui|codebase)|multi[\s-]?file|multiple\s+files?|across\s+(?:the\s+|multiple\s+)?(?:project|files?|codebase)|refactor|migrate|migration|implement\s+(?:a\s+)?(?:new\s+)?(?:feature|system|flow|auth|pipeline)|investigate\s+[\s\S]{0,120}\band\s+fix|find\s+why\s+[\s\S]{0,120}\band\s+fix)\b/i;

const QUICK_EXEC_RX =
  /\b(?:swap|relabel|reword|restyle|rename|tweak|adjust|typo|run\s+(?:the\s+)?(?:tests?|verify|build|typecheck|checks?)|verify\s+(?:the\s+)?build|change\s+(?:the\s+)?(?:text|label|icon|title|heading|color|button)|should\s+say|should\s+be)\b/i;

function isExplicitReadOnlyPrompt(userPrompt) {
  return READ_ONLY_CONSTRAINT_RX.test(String(userPrompt || ''));
}

function stripReadOnlyClauses(text) {
  return String(text || '')
    .replace(/\b(?:do\s+not|don't|never|without)\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing|touching|altering|creating|deleting)[^.!?\n]*/gi, '')
    .trim();
}

function classifyIntent(userPrompt, opts = {}) {
  const raw = String(userPrompt || '').trim();
  const lower = raw.toLowerCase();
  const stripped = stripReadOnlyClauses(raw);
  const strippedLower = stripped.toLowerCase();
  const explicitReadOnly = isExplicitReadOnlyPrompt(raw);

  if (opts.grillOnly || /^\/grill\b/i.test(raw)) {
    return {
      intent: 'plan',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Interactive /grill clarification requested before editing'
    };
  }

  // Leading /review or /plan slash aliases (unless paired with explicit fix/build)
  if (/^\/review\b/i.test(raw) && !/\b(?:and\s+fix|then\s+fix|also\s+fix|and\s+apply)\b/i.test(strippedLower)) {
    return {
      intent: 'review',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Read-only /review command requested'
    };
  }
  if (/^\/plan\b/i.test(raw) && !/\b(?:and\s+build|then\s+build|and\s+implement|then\s+implement)\b/i.test(strippedLower)) {
    return {
      intent: 'plan',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'complex',
      reason: 'Read-only /plan command requested before edits'
    };
  }

  // Self-enhance commands always intend execution unless explicitly read-only
  if (opts.isSelfEnhance && !explicitReadOnly) {
    return {
      intent: 'execute_complex',
      readOnly: false,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'complex',
      reason: 'Gravity Studio self-enhancement task'
    };
  }

  // Hypothetical questions & "explain how to..." MUST remain read-only
  const startsAsExplain = EXPLAIN_HOW_TO_RX.test(raw);
  const isHypothetical = HYPOTHETICAL_RX.test(lower);
  const hasExplicitActionAfterExplain =
    startsAsExplain &&
    /\b(?:and\s+(?:fix|edit|update|change|apply|implement|build|add)|then\s+(?:fix|edit|update|change|apply|implement|build|add))\b/i.test(
      strippedLower
    );

  if ((isHypothetical || (startsAsExplain && !hasExplicitActionAfterExplain)) && !explicitReadOnly) {
    // Still allow "explain this screen" with an action like "and fix it" to fall through
    if (!/\b(?:please\s+(?:fix|swap|change|rename|edit|update|build|create|add|remove|delete))\b/i.test(strippedLower)) {
      if (REVIEW_RX.test(strippedLower)) {
        return {
          intent: 'review',
          readOnly: true,
          requiresConfirmation: false,
          confirmationKind: null,
          confirmationSummary: '',
          suggestedComplexity: 'quick',
          reason: 'Read-only code review question'
        };
      }
      if (INVESTIGATE_RX.test(strippedLower)) {
        return {
          intent: 'investigate',
          readOnly: true,
          requiresConfirmation: false,
          confirmationKind: null,
          confirmationSummary: '',
          suggestedComplexity: 'quick',
          reason: 'Read-only root-cause investigation'
        };
      }
      return {
        intent: 'explain',
        readOnly: true,
        requiresConfirmation: false,
        confirmationKind: null,
        confirmationSummary: '',
        suggestedComplexity: 'quick',
        reason: isHypothetical ? 'Hypothetical question — no changes performed' : 'Explanation or question — read-only inspection'
      };
    }
  }

  // Destructive or deployment confirmation gates (must NOT fire on read-only/hypothetical questions)
  if (!explicitReadOnly && !isHypothetical) {
    if (DESTRUCTIVE_RX.test(lower)) {
      const targetMatch = raw.match(/\b(?:delete|drop|truncate|wipe|destroy)\s+[^.!?\n]{1,60}/i);
      const targetDesc = targetMatch ? targetMatch[0].trim() : raw.slice(0, 80);
      return {
        intent: 'confirm_destructive',
        readOnly: true,
        requiresConfirmation: true,
        confirmationKind: 'destructive',
        confirmationSummary: `This request asks to perform a potentially destructive or irreversible action ("${targetDesc}"). Please confirm the exact target and approve before Gravity Studio makes any changes.`,
        suggestedComplexity: 'complex',
        reason: 'Destructive or irreversible action requires explicit confirmation'
      };
    }
    if (DEPLOY_RX.test(lower)) {
      return {
        intent: 'confirm_destructive',
        readOnly: true,
        requiresConfirmation: true,
        confirmationKind: 'deploy',
        confirmationSummary: `This request asks to deploy or publish your application ("${raw.slice(0, 80)}"). Please confirm the target environment, project settings, and permissions before Gravity Studio proceeds.`,
        suggestedComplexity: 'complex',
        reason: 'Deployment or production release requires explicit confirmation'
      };
    }
  }

  // Explicit read-only planning requests
  if (PLAN_REQUEST_RX.test(lower) && !/\b(?:then\s+build\s+it|and\s+build\s+it|and\s+implement\s+it)\b/i.test(strippedLower)) {
    return {
      intent: 'plan',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'complex',
      reason: 'Read-only planning or proposal requested before edits'
    };
  }

  // Code review (unless paired with explicit fix/modify instruction)
  const wantsFixToo = /\b(?:and\s+fix|then\s+fix|also\s+fix|and\s+update|then\s+update|and\s+apply|and\s+build|fix\s+(?:them|those|any|all))\b/i.test(strippedLower);
  if (REVIEW_RX.test(strippedLower)) {
    if (explicitReadOnly || !wantsFixToo) {
      return {
        intent: 'review',
        readOnly: true,
        requiresConfirmation: false,
        confirmationKind: null,
        confirmationSummary: '',
        suggestedComplexity: 'quick',
        reason: 'Read-only code review requested'
      };
    }
    return {
      intent: 'execute_complex',
      readOnly: false,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'complex',
      reason: 'Combined code review and fix workflow'
    };
  }

  // Bug/issue investigation (without explicit fix)
  if (INVESTIGATE_RX.test(strippedLower)) {
    const hasFixAfterInvestigate = ACTION_FIX_OR_BUILD_RX.test(strippedLower.replace(INVESTIGATE_RX, ''));
    if (explicitReadOnly || !hasFixAfterInvestigate) {
      return {
        intent: 'investigate',
        readOnly: true,
        requiresConfirmation: false,
        confirmationKind: null,
        confirmationSummary: '',
        suggestedComplexity: 'quick',
        reason: 'Read-only investigation requested'
      };
    }
    return {
      intent: 'execute_complex',
      readOnly: false,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'complex',
      reason: 'Combined investigation and fix workflow'
    };
  }

  // Explicit read-only constraint on any other prompt
  if (explicitReadOnly) {
    return {
      intent: REVIEW_RX.test(lower) ? 'review' : 'explain',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'User explicitly requested read-only inspection'
    };
  }

  // Pure questions ending with '?' with no actionable edit verb
  const isPoliteActionQuestion =
    /^\s*(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:fix|add|build|create|edit|update|change|modify|implement|refactor|remove|delete|rename|write|polish|optimize|setup|configure)\b/i.test(
      strippedLower
    );
  if (raw.endsWith('?') && !ACTION_FIX_OR_BUILD_RX.test(strippedLower) && !isPoliteActionQuestion) {
    return {
      intent: 'explain',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Question detected — answering without modifying files'
    };
  }

  // Execution classification: complex vs quick
  if (COMPLEX_EXEC_RX.test(strippedLower)) {
    return {
      intent: 'execute_complex',
      readOnly: false,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'complex',
      reason: 'Multi-step or architectural implementation task'
    };
  }

  if (QUICK_EXEC_RX.test(strippedLower) || (opts.hasScreenshot && ACTION_FIX_OR_BUILD_RX.test(strippedLower) && raw.length < 220)) {
    return {
      intent: 'execute_quick',
      readOnly: false,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Targeted edit or quick verification task'
    };
  }

  if (ACTION_FIX_OR_BUILD_RX.test(strippedLower)) {
    const looksComplex = raw.length > 260 || /\band\b[\s\S]{10,}\band\b/i.test(strippedLower);
    return {
      intent: looksComplex ? 'execute_complex' : 'execute_quick',
      readOnly: false,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: looksComplex ? 'complex' : 'quick',
      reason: looksComplex ? 'Multi-part coding request' : 'Actionable coding request'
    };
  }

  // Fallback: questions without verbs stay explain; statements default to execute_quick
  if (/\b(?:what|why|where|when|who|which|explain|describe|compare|summarize|understand)\b/i.test(strippedLower)) {
    return {
      intent: 'explain',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Informational prompt — read-only inspection'
    };
  }

  return {
    intent: 'execute_quick',
    readOnly: false,
    requiresConfirmation: false,
    confirmationKind: null,
    confirmationSummary: '',
    suggestedComplexity: 'quick',
    reason: 'Direct task request'
  };
}

const INTERNAL_WRAPPER_RX =
  /^\s*(?:\[Active Persona:|\[Active Specialist \(Read-Only\):|\[Live Connected MCP Integrations\]:|\[Available Project\/Studio Skills Index|\[Approved Plan to Execute\]:|\[QUESTION & INVESTIGATION MODE\]|\[STRICT READ-ONLY|\[AUTONOMOUS EXECUTION MANDATE|\[Gravity Studio local tool adapter\]|\[Gravity Studio local tool result\]|\[Permission Preset:|\[Workspace Repo Map|\[Code Review Mode|\[PROJECT_MEMORY\.md\]|\[Rules \(|\[Antigravity Response Style|\[Active In-Work Skills)/i;

function extractCleanUserPrompt(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return '';
  if (!INTERNAL_WRAPPER_RX.test(raw) && !raw.includes('\nUser Request:\n') && !raw.includes('\nUser Question:\n')) {
    return raw;
  }

  const markers = [
    '\nUser Request:\n',
    '\nUser Question:\n',
    '\nOriginal request:\n',
    '\nTask:\n'
  ];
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

  // Fallback: strip leading bracketed header lines
  const lines = raw.split(/\r?\n/);
  const cleaned = lines.filter((line) => !INTERNAL_WRAPPER_RX.test(line)).join('\n').trim();
  return cleaned || raw;
}

module.exports = {
  classifyIntent,
  isExplicitReadOnlyPrompt,
  extractCleanUserPrompt,
  INTERNAL_WRAPPER_RX
};
