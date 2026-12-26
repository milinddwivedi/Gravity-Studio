'use strict';

const GLOBAL_READ_ONLY_RX =
  /\b(?:do\s+not|don't|never|without)\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing|touching|altering|creating|deleting)(?:\s+or\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing))*\s+(?:any\s+(?:files?|code|workspace|repo|repository|database)|anything|the\s+(?:workspace|repo|repository|codebase))\b|\bread[\s-]?only\b|\bonly\s+(?:explain|answer|inspect|review|summarize|describe)\b/i;

const SCOPED_NEGATIVE_CLAUSE_RX =
  /\b(?:do\s+not|don't|never|without)\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing|touching|altering|creating|deleting)(?:\s+(?:any|the|my|our|existing|other|unrelated|code|css|style|styling|layout|design|theme|logic|behavior|behaviour|files?))+\b/gi;

const EXPLAIN_HOW_TO_RX =
  /^\s*(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:explain|describe|tell\s+me|show\s+me|walk\s+me\s+through|summarize|compare|what\s+(?:is|are|does|do|would\s+happen|happens|causes)|why\s+(?:is|are|does|do|did)|how\s+(?:does|do|is|are|can\s+i|to|would))\b/i;

const HYPOTHETICAL_RX =
  /\b(?:what\s+would\s+happen|what\s+happens\s+if|if\s+i\s+(?:delete|drop|remove|deploy)|should\s+i\s+(?:delete|drop|remove|deploy)|is\s+it\s+safe\s+to)\b/i;

const DESTRUCTIVE_RX =
  /\b(?:delete\s+(?:(?:the|all|old|existing|entire|whole|my|our|this|that|prod(?:uction)?)\s+)*(?:database|db|tables?|users?|records?|production|prod|data|bucket|repo|repository|branch|folder|directory|project|workspace)|(?:delete|remove|wipe)\s+(?:all|every)\s+(?:[\w-]+\s+){0,3}files?|delete\s+(?:the\s+)?(?:entire|whole)\s+(?:[\w-]+\s+){0,2}(?:folder|directory|project|workspace|dist|src)|drop\s+(?:(?:the|all|old|existing|if\s+exists)\s+)*(?:table|tables|database|schema)|truncate\s+(?:(?:the|all)\s+)*(?:table|tables|database)|wipe\s+(?:(?:the|all|old|entire)\s+)*(?:database|db|data|disk|repo)|rm\s+-rf|remove-item\s+.*-recurse|rmdir\s+\/s|del\s+\/s|format\s+[a-z]:|git\s+push\s+--force|git\s+reset\s+--hard|destroy\s+(?:(?:the|all|old|prod(?:uction)?)\s+)*(?:database|db|infra|production|cluster))\b/i;

const DEPLOY_RX =
  /\b(?:deploy\s+(?:this|the|my|our)?\s*(?:app|application|site|website|project|service|backend|frontend|api|to\s+prod|to\s+production|to\s+vercel|to\s+cloudflare|to\s+netlify|live)|publish\s+to\s+(?:prod|production|npm|live)|push\s+to\s+(?:prod|production)|release\s+to\s+production|run\s+migration\s+on\s+(?:prod|production))\b/i;

const PLAN_REQUEST_RX =
  /\b(?:propose\s+(?:a|an|the)?\s*(?:plan|architecture|design|approach|improvements?)|design\s+(?:a|an)\s+(?:plan|architecture)|create\s+(?:a|an)\s+(?:plan|roadmap|spec)|plan\s+(?:how\s+to|before\s+editing|first)|interview\s+me|before\s+(?:making|writing)\s+(?:any\s+)?(?:edits?|changes?|code))\b/i;

const REVIEW_RX =
  /\b(?:review\s+(?:(?:my|the|this|all|our|uncommitted|staged|recent|current|latest)\s+)*(?:code|changes?|diff|pr|pull\s+request|project|app|files?|ui)|code\s+review|audit\s+(?:of\s+)?(?:(?:my|the|this|all|our|uncommitted|staged|recent|current|latest)\s+)*(?:code|project|repo|repository|security|app|changes?|architecture|product)|product\s+architecture\s+audit|codebase\s+discovery|deep\s+audit|inspect\s+(?:(?:my|the|this|all|our|uncommitted|staged|recent|current|latest)\s+)*(?:code|diff|changes?|repo|repository)\s+for\s+(?:bugs?|issues?|security|edge\s+cases?))\b/i;

const INVESTIGATE_RX =
  /\b(?:find\s+(?:out\s+)?why|investigate|diagnose|trace\s+(?:why|where|how)|root\s+cause|figure\s+out\s+why|check\s+why|debug\s+why|look\s+into\s+why|are\s+you\s+(?:not\s+)?able\s+to\s+access|can\s+you\s+access\s+(?:the\s+|my\s+)?private\s+repo)\b|^\s*(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:find|locate|research|trace)\s+(?:the\s+|where\s+|how\s+|why\s+|all\s+)?(?:[\w\s-]{0,40}\b(?:bug|bugs|issue|issues|error|errors|crash|problem|cause|works?|implemented|defined|used)\b|how\s+)/i;

const ACTION_FIX_OR_BUILD_RX =
  /\b(?:fix|build|create|add|edit|update|change|modify|implement|refactor|wire|upgrade|enhance|install|write|design|replicate|solve|resolve|apply|replace|rename|move|setup|configure|connect|polish|optimize|swap|switch|tweak|adjust|relabel|reword|restyle|convert|push|commit|publish|run|execute|package|export|generate|test|open|navigate|should\s+say|should\s+be|and\s+fix|then\s+fix|also\s+fix|fix\s+(?:it|them|this|that|the\s+bug|the\s+issue|any\s+errors?))\b/i;

const DELIVERABLE_ACTION_RX =
  /\b(?:(?:and|then|also|to)\s+)?(?:create|generate|export|produce|build|make|render|animate|save|write|modify|edit|update|trim|cut|merge|concat|stitch|reframe|convert|caption|subtitle|output|append|add\s+(?:a\s+)?(?:new\s+)?(?:sheet|tab|section|column|page|summary\s+sheet|chart|table|music|voiceover|captions?|subtitles?|watermark|overlay))\s+[\s\S]{0,65}\b(?:pdf|docx|word|xlsx|xlsm|excel|workbook|spreadsheet|csv|tsv|report|file|document|deck|pptx|presentation|html|markdown|md|json|zip|script|code|copy|sheet|tab|video|mp4|webm|mov|gif|animation|reel|short|clip|subtitles?|captions?|voiceover|music)\b/i;

const CLARIFICATION_ONLY_RX =
  /\b(?:clarify|clarification|confused\s+about|what\s+is\s+ambiguous|ask\s+me\s+(?:\d+\s+)?questions?|before\s+modifying|before\s+editing|before\s+building)\b/i;

const COMPLEX_EXEC_RX =
  /\b(?:from\s+scratch|build\s+(?:a\s+)?(?:new|full|complete|universal|comprehensive|modular)?\s*(?:app|application|website|dashboard|feature|system|api|service|studio|ecosystem|skill\s+library|project)|build\s+(?:this|the|my|our)\s+(?:app|application|project|website|dashboard|studio|ecosystem)|create\s+(?:a\s+|the\s+)?(?:new\s+)?(?:complete|full|universal|comprehensive)?\s*(?:project|app|application|studio|ecosystem|skill\s+library)|package\s+[\s\S]{0,60}(?:\.exe|executable|installer|windows\s+app|portable)|(?:create|generate|export)\s+[\s\S]{0,60}\b(?:pdf|excel|xlsx|docx|workbook)\b[\s\S]{0,60}\band\b|improve\s+(?:this|the)\s+(?:dashboard|app|application|architecture|ui|codebase)|multi[\s-]?file|multiple\s+files?|across\s+(?:the\s+|multiple\s+)?(?:project|files?|codebase)|refactor|migrate|migration|implement\s+(?:a\s+)?(?:new\s+)?(?:feature|system|flow|auth|pipeline)|investigate\s+[\s\S]{0,120}\band\s+fix|find\s+why\s+[\s\S]{0,120}\band\s+fix)\b/i;

const QUICK_EXEC_RX =
  /\b(?:swap|relabel|reword|restyle|rename|tweak|adjust|typo|run\s+(?:the\s+)?(?:tests?|verify|build|typecheck|checks?)|verify\s+(?:the\s+)?build|change\s+(?:the\s+)?(?:text|label|icon|title|heading|color|button)|should\s+say|should\s+be)\b/i;

function isExplicitReadOnlyPrompt(userPrompt) {
  const raw = String(userPrompt || '').trim();
  if (!raw) return false;
  const globalRO = GLOBAL_READ_ONLY_RX.test(raw);
  if (!globalRO) return false;
  // Distinguish scoped negative constraints inside an actionable edit prompt
  // e.g. "Fix the button color but do not modify the existing layout" or "Update README.md and do not change any code files"
  const withoutNeg = raw.replace(SCOPED_NEGATIVE_CLAUSE_RX, ' ').trim();
  const hasPrimaryEditVerb =
    /\b(?:fix|update|edit|add|create|write|refactor|replace|rename|polish|optimize|tweak|adjust|change|restyle|reword|relabel|implement|build|export|package)\b/i.test(
      withoutNeg
    );
  const onlyScopedTarget =
    /\b(?:do\s+not|don't|never|without)\s+(?:modify|edit|write|change|touch|alter|modifying|editing|writing|changing|touching|altering)\s+(?:(?:any|the|my|our|existing|other|unrelated)\s+)*(?:layout|design|styling|styles?|theme|colors?|other\s+files?|unrelated\s+files?|existing\s+logic|behavior|behaviour|code\s+files?)\b/i.test(
      raw
    );
  if (hasPrimaryEditVerb && onlyScopedTarget) {
    return false;
  }
  return true;
}

function stripReadOnlyClauses(text) {
  return String(text || '')
    .replace(/\b(?:do\s+not|don't|never|without)\s+(?:modify|edit|write|change|touch|alter|create|delete|modifying|editing|writing|changing|touching|altering|creating|deleting)[^.!?\n]*/gi, '')
    .trim();
}

function unwrapContinuationPrompt(raw) {
  const s = String(raw || '').trim();
  if (!/^Continue this unfinished task safely\b/i.test(s)) return s;
  const idx = s.lastIndexOf('\nOriginal request:\n');
  if (idx !== -1) {
    const inner = s.slice(idx + '\nOriginal request:\n'.length).trim();
    if (inner) return inner;
  }
  return s;
}

const FOLLOWUP_PROCEED_RX =
  /^(?:please\s+|okay\s+|ok\s+|yes\s+|sure\s+)?(?:you\s+can\s+access(?:\s+it)?(?:\s+and\s+(?:then\s+)?proceed)?|go\s+ahead|continue|proceed|try\s+again|check\s+again|retry|resume|access\s+(?:it\s+)?and\s+proceed)[.!\s]*$/i;

function classifyIntent(userPrompt, opts = {}) {
  const raw = unwrapContinuationPrompt(userPrompt);
  if (!raw) {
    return {
      intent: 'explain',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Empty prompt'
    };
  }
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
  const hasDeliverableAction = !explicitReadOnly && !CLARIFICATION_ONLY_RX.test(raw) && DELIVERABLE_ACTION_RX.test(strippedLower);
  const hasExplicitActionAfterExplain =
    startsAsExplain &&
    (hasDeliverableAction ||
      /\b(?:and\s+(?:fix|edit|update|change|apply|implement|build|add|create|generate|export|modify)|then\s+(?:fix|edit|update|change|apply|implement|build|add|create|generate|export|modify))\b/i.test(
        strippedLower
      ));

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
        const isBugDiag = /\b(?:bug|bugs|error|errors|crash|crashes|crashing|fail(?:s|ed|ing|ure)?|broken|exception|traceback|stack\s*trace|500|404|not\s+working|doesn't\s+work|won't\s+start|root\s+cause)\b/i.test(strippedLower);
        return {
          intent: 'investigate',
          readOnly: true,
          requiresConfirmation: false,
          confirmationKind: null,
          confirmationSummary: '',
          suggestedComplexity: 'quick',
          reason: isBugDiag ? 'Read-only issue diagnosis' : 'Read-only inspection & analysis'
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

  // Pure clarification prompts stay cleanly read-only unless paired with explicit edit instruction
  if (CLARIFICATION_ONLY_RX.test(raw) && !/\b(?:and\s+then\s+build|and\s+fix|and\s+modify|and\s+export)\b/i.test(strippedLower)) {
    return {
      intent: 'plan',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Clarification requested before making changes'
    };
  }

  // Code review (unless paired with explicit fix/modify/deliverable instruction)
  const wantsFixToo = /\b(?:and\s+fix|then\s+fix|also\s+fix|and\s+update|then\s+update|and\s+apply|and\s+build|and\s+create|and\s+export|and\s+generate|and\s+modify|fix\s+(?:them|those|any|all))\b/i.test(strippedLower) || hasDeliverableAction;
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

  // Preserve read-only continuity for short follow-up replies ("go ahead", "you can access and proceed", etc.)
  const hasExplicitCodeEditVerb =
    /\b(?:fix|build|create|add|edit|update|change|modify|implement|refactor|wire|upgrade|enhance|install|write|replace|rename|move|delete|remove|push|commit|publish|deploy|package|export|generate)\b/i.test(
      strippedLower
    );
  if (
    opts.previousTurnReadOnly &&
    !hasExplicitCodeEditVerb &&
    (FOLLOWUP_PROCEED_RX.test(strippedLower) ||
      /\b(?:private\s+repo|access\s+(?:the\s+|my\s+)?(?:private\s+)?repo|and\s+(?:then\s+)?proceed)\b/i.test(strippedLower))
  ) {
    return {
      intent: REVIEW_RX.test(strippedLower) ? 'review' : 'investigate',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Follow-up to previous read-only inspection — keeping read-only mode'
    };
  }

  // Pure questions ending with '?' with no actionable edit verb
  const isPoliteActionQuestion =
    /^\s*(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:fix|add|build|create|edit|update|change|modify|implement|refactor|remove|delete|rename|write|polish|optimize|setup|configure|push|commit|publish|run|execute|package|export|generate|test|open|navigate|check\s+[\s\S]{0,40}\band\s+(?:push|commit|publish|fix|run))\b/i.test(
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

  // Ultra-vague prompts without a concrete file, feature, or target — clarify read-only instead of guessing edits
  const VAGUE_NO_TARGET_RX = /^(?:please\s+)?(?:make\s+(?:it|this)\s+(?:better|nicer|cleaner|good|great|faster)|improve\s+(?:it|this)|fix\s+(?:it|this)|help\s*(?:me)?|do\s+(?:it|this)|update\s+(?:it|this)|change\s+(?:it|this))\s*[.!?]*$/i;
  if (VAGUE_NO_TARGET_RX.test(strippedLower)) {
    return {
      intent: 'explain',
      readOnly: true,
      requiresConfirmation: false,
      confirmationKind: null,
      confirmationSummary: '',
      suggestedComplexity: 'quick',
      reason: 'Vague request without a target — responding read-only to clarify before editing files'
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
  if (!hasDeliverableAction && /\b(?:what|why|where|when|who|which|explain|describe|compare|summarize|understand)\b/i.test(strippedLower)) {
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
  /^\s*(?:\[Active Persona:|\[Active Specialist \(Read-Only\):|\[Live Connected MCP Integrations\]:|\[Available Project\/Studio Skills Index|\[Approved Plan to Execute\]:|\[QUESTION & INVESTIGATION MODE\]|\[Issue Diagnosis Mode|\[Repository Inspection & Analysis Mode|\[Question & Explanation Mode|\[Code & Architecture Review Mode|\[Quick Conversation Mode|\[STRICT READ-ONLY|\[AUTONOMOUS EXECUTION MANDATE|\[Gravity Studio local tool adapter\]|\[Gravity Studio local tool result\]|\[Permission Preset:|\[Workspace Repo Map|\[Code Review Mode|\[PROJECT_MEMORY\.md\]|\[Rules \(|\[Antigravity Response Style|\[Active In-Work Skills|<system_directives>|<workspace_boundary>|<attached_files|<cross_file_analysis_directive>|<previously_attached_files|<user_request>)/i;

function extractCleanUserPrompt(rawText) {
  const raw = String(rawText || '').trim();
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
  unwrapContinuationPrompt,
  INTERNAL_WRAPPER_RX
};
