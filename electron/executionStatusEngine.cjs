'use strict';

const crypto = require('crypto');
const path = require('path');

const OPERATION_STATUSES = [
  'preparing',
  'pending',
  'running',
  'calling_tool',
  'tool_running',
  'editing',
  'reading',
  'checking',
  'verifying',
  'completed',
  'verified',
  'failed',
  'cancelled',
  'blocked',
  'waiting_for_approval',
  'timed_out'
];

const ACTIVE_STATUSES = new Set([
  'preparing',
  'pending',
  'running',
  'calling_tool',
  'tool_running',
  'editing',
  'reading',
  'checking',
  'verifying'
]);

const TERMINAL_STATUSES = new Set([
  'completed',
  'verified',
  'failed',
  'cancelled',
  'blocked',
  'timed_out'
]);

// Priority order when deriving aggregate conversation/run status from concurrent operations
const ACTIVE_PRIORITY = [
  'editing',
  'verifying',
  'tool_running',
  'calling_tool',
  'reading',
  'checking',
  'running',
  'preparing',
  'pending'
];

const LEGAL_TRANSITIONS = {
  preparing: new Set(['pending', 'running', 'calling_tool', 'waiting_for_approval', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  pending: new Set(['preparing', 'running', 'calling_tool', 'waiting_for_approval', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  running: new Set(['calling_tool', 'tool_running', 'editing', 'reading', 'checking', 'verifying', 'waiting_for_approval', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  calling_tool: new Set(['tool_running', 'editing', 'reading', 'checking', 'verifying', 'waiting_for_approval', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  tool_running: new Set(['editing', 'reading', 'checking', 'verifying', 'waiting_for_approval', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  editing: new Set(['checking', 'verifying', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  reading: new Set(['completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  checking: new Set(['verifying', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  verifying: new Set(['verified', 'completed', 'failed', 'cancelled', 'blocked', 'timed_out']),
  waiting_for_approval: new Set(['pending', 'running', 'calling_tool', 'tool_running', 'editing', 'reading', 'checking', 'verifying', 'cancelled', 'blocked', 'timed_out', 'failed']),
  // Terminal states cannot reopen to active states. Only completed -> verified is legal with passing evidence.
  completed: new Set(['verified']),
  verified: new Set([]),
  failed: new Set([]),
  cancelled: new Set([]),
  blocked: new Set([]),
  timed_out: new Set([])
};

function isValidStatus(status) {
  return OPERATION_STATUSES.includes(status);
}

function isLegalTransition(fromStatus, toStatus, context = {}) {
  if (!isValidStatus(toStatus)) {
    return { ok: false, reason: `Unknown status "${toStatus}".` };
  }
  if (!isValidStatus(fromStatus)) {
    return { ok: false, reason: `Unknown source status "${fromStatus}".` };
  }
  if (fromStatus === toStatus) {
    return { ok: true, idempotent: true };
  }
  const allowed = LEGAL_TRANSITIONS[fromStatus];
  if (!allowed || !allowed.has(toStatus)) {
    return {
      ok: false,
      reason: `Illegal state transition: "${fromStatus}" -> "${toStatus}".`
    };
  }
  // Enforce semantic invariants
  const opType = String(context.operationType || '').toLowerCase();
  const hasToolIdentity = Boolean(context.toolId || context.toolName);
  if (toStatus === 'editing' && opType !== 'file_edit') {
    return {
      ok: false,
      reason: `Cannot enter "editing" without operationType="file_edit" (got "${opType || 'none'}").`
    };
  }
  if (toStatus === 'tool_running' && !hasToolIdentity) {
    return {
      ok: false,
      reason: 'Cannot enter "tool_running" without a toolId or toolName.'
    };
  }
  if (toStatus === 'verifying' && opType !== 'verification') {
    return {
      ok: false,
      reason: `Cannot enter "verifying" without operationType="verification" (got "${opType || 'none'}").`
    };
  }
  if (toStatus === 'verified') {
    if (!context.verificationEvidence || context.verificationEvidence.passed !== true) {
      return {
        ok: false,
        reason: 'Cannot enter "verified" without passing verificationEvidence.'
      };
    }
  }
  return { ok: true };
}

function deriveWorkspaceId(workspaceRoot) {
  const norm = path.resolve(String(workspaceRoot || '')).toLowerCase();
  if (!workspaceRoot) return 'workspace:none';
  return `ws_${crypto.createHash('sha1').update(norm).digest('hex').slice(0, 10)}`;
}

function inferOperationTypeFromToolName(toolName) {
  const n = String(toolName || '').toLowerCase();
  if (/^(edit|write|patch|create|delete|apply_patch|multiedit|edit_file|write_file)$/.test(n)) {
    return 'file_edit';
  }
  if (/^read(?:_file)?$/.test(n)) return 'file_read';
  if (/^(grep|glob|find|search|ls|list|search_files|list_files)$/.test(n)) return 'search';
  if (/^run_project_verification$/.test(n)) return 'verification';
  if (/^(bash|shell|run|terminal|execute)$/.test(n)) return 'command';
  if (/^(webfetch|web_fetch|websearch|web_search)$/.test(n)) return 'web';
  if (/^(github|vercel|supabase|context7|playwright|browser|gravity-tools)[_-]/.test(n)) return 'mcp';
  return 'tool';
}

function statusForActiveOperationType(opType) {
  if (opType === 'file_edit') return 'editing';
  if (opType === 'file_read') return 'reading';
  if (opType === 'verification') return 'verifying';
  if (opType === 'search') return 'checking';
  return 'tool_running';
}

function redactSummary(val, maxLen = 300) {
  if (val == null) return '';
  let str = typeof val === 'string' ? val : '';
  if (!str) {
    if (typeof val === 'object') {
      if (typeof val.message === 'string') str = val.message;
      else if (typeof val.error === 'string') str = val.error;
      else {
        try { str = JSON.stringify(val); } catch { str = String(val); }
      }
    } else {
      str = String(val);
    }
  }
  // Redact obvious secret tokens from audit records
  str = str
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g, '***REDACTED_GH_TOKEN***')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, '***REDACTED_GOOGLE_KEY***')
    .replace(/\bsk-(?:or-v1-)?[A-Za-z0-9_-]{16,}\b/g, '***REDACTED_API_KEY***')
    .replace(/\bsbp_[A-Za-z0-9]{16,}\b/g, '***REDACTED_SUPABASE_TOKEN***');
  return str.length > maxLen ? str.slice(0, maxLen) + '...' : str;
}

const CLAIM_EDITED_RX =
  /\b(?:i(?:'ve|\s+have)?\s+(?:updated|edited|modified|changed|created|wrote|written|patched|fixed)|successfully\s+(?:updated|edited|modified|created|written|patched)|changes\s+(?:have\s+been|were)\s+(?:written|applied|saved))\b/i;

const CLAIM_VERIFIED_RX =
  /\b(?:all\s+tests?\s+(?:passed|are\s+passing)|(?:build|typecheck|verification|tests?)\s+(?:passed|succeeded|verified)|i(?:'ve|\s+have)?\s+verified\s+(?:the\s+|all\s+)?(?:changes|build|tests?|fix)|verified\s+with\s+real\s+(?:command|build|test))\b/i;

const CLAIM_EXECUTED_TOOL_RX =
  /\b(?:i\s+(?:ran|executed)\s+(?:the\s+|a\s+)?(?:command|build|test|script|git|npm|tool)|i(?:'ve|\s+have)?\s+(?:inspected|checked|queried)\s+(?:the\s+)?(?:github|vercel|supabase)\s+(?:mcp|repo|repository|deployment|database))\b/i;

const NEGATION_BEFORE_CLAIM_RX =
  /\b(?:did\s+not|didn't|have\s+not|haven't|could\s+not|couldn't|unable\s+to|cannot|can't|not\s+yet|no\s+files?\s+(?:were|was)|never|without|failed\s+to)\b/i;

function isNegatedClaimSentence(text, matchIndex) {
  const start = Math.max(0, text.lastIndexOf('\n', matchIndex - 1) + 1);
  const before = text.slice(Math.max(start, matchIndex - 65), matchIndex);
  return NEGATION_BEFORE_CLAIM_RX.test(before);
}

function auditAssistantClaimsAgainstSnapshot(assistantText, snapshot) {
  const raw = String(assistantText || '').trim();
  if (!raw || !snapshot) return [];
  const claims = [];

  const checkClaim = (rx, kind, violated, explanation) => {
    if (!violated) return;
    const m = rx.exec(raw);
    if (!m) return;
    if (isNegatedClaimSentence(raw, m.index)) return;
    claims.push({
      kind,
      excerpt: m[0].slice(0, 120),
      reason: explanation
    });
  };

  const editedCount = Array.isArray(snapshot.editedFiles) ? snapshot.editedFiles.length : 0;
  const toolsCount = Array.isArray(snapshot.toolsExecuted) ? snapshot.toolsExecuted.length : 0;
  const verPerformed = Boolean(snapshot.verification?.performed);
  const verPassed = Boolean(snapshot.verification?.passed);

  checkClaim(
    CLAIM_EDITED_RX,
    'unverified_edit_claim',
    editedCount === 0,
    'The model text claims files were modified, but no file write/edit operation was recorded by the execution engine.'
  );
  checkClaim(
    CLAIM_VERIFIED_RX,
    'unverified_verification_claim',
    !verPerformed || !verPassed,
    !verPerformed
      ? 'The model text claims verification or tests passed, but no verification operation ran.'
      : 'The model text claims verification or tests passed, but the recorded verification did not pass.'
  );
  checkClaim(
    CLAIM_EXECUTED_TOOL_RX,
    'unverified_tool_claim',
    toolsCount === 0,
    'The model text claims commands or MCP tools were executed, but no tool execution was recorded.'
  );

  return claims;
}

class ExecutionRunLedger {
  constructor({ runId, sessionId, workspaceRoot = '', workspaceName = '', additionalWorkspaceRoots = [], readOnly = false } = {}) {
    this.runId = runId || `run-${Date.now()}`;
    this.sessionId = sessionId || '';
    this.workspaceRoot = workspaceRoot || '';
    this.workspaceId = deriveWorkspaceId(workspaceRoot);
    this.workspaceName = workspaceName || (workspaceRoot ? path.basename(workspaceRoot) : 'Workspace');
    this.additionalWorkspaceRoots = Array.isArray(additionalWorkspaceRoots) ? additionalWorkspaceRoots.filter(Boolean) : [];
    this.readOnly = Boolean(readOnly);
    this.seq = 0;
    this.startedAt = Date.now();
    this.completedAt = null;
    this.cancelled = false;
    this.operations = new Map();
    this.permissionAudit = [];
    this.verification = {
      performed: false,
      passed: null,
      summary: 'Not run',
      checks: [],
      timestamp: null
    };
    this.rejectedTransitions = [];
    this.inspectedFiles = new Set();
    this.editedFiles = new Set();
  }

  nextSeq() {
    this.seq += 1;
    return this.seq;
  }

  registerOperation({
    operationId,
    toolId = null,
    toolName = '',
    operationType = 'tool',
    target = '',
    status = 'preparing'
  } = {}) {
    const id = String(operationId || `op-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);
    const existing = this.operations.get(id);
    if (existing) return existing;

    const initialStatus = isValidStatus(status) ? status : 'preparing';
    const safeType = operationType || inferOperationTypeFromToolName(toolName);
    // Reject impossible initial states (e.g. 'editing' on a non-edit operation)
    const normalizedInitial =
      initialStatus === 'editing' && safeType !== 'file_edit'
        ? 'running'
        : initialStatus === 'verifying' && safeType !== 'verification'
          ? 'running'
          : initialStatus === 'verified'
            ? 'completed'
            : initialStatus;

    const now = Date.now();
    const record = {
      operationId: id,
      runId: this.runId,
      sessionId: this.sessionId,
      workspaceId: this.workspaceId,
      toolId: toolId || null,
      toolName: toolName || '',
      operationType: safeType,
      target: String(target || '').slice(0, 260),
      status: normalizedInitial,
      startedAt: now,
      updatedAt: now,
      completedAt: TERMINAL_STATUSES.has(normalizedInitial) ? now : null,
      result: '',
      error: '',
      verificationEvidence: null,
      seq: this.nextSeq()
    };
    this.operations.set(id, record);
    return record;
  }

  transitionOperation(operationId, nextStatus, patch = {}) {
    const record = this.operations.get(operationId);
    if (!record) {
      return { ok: false, reason: `Operation "${operationId}" not registered.` };
    }
    const check = isLegalTransition(record.status, nextStatus, {
      operationType: patch.operationType || record.operationType,
      toolId: patch.toolId ?? record.toolId,
      toolName: patch.toolName ?? record.toolName,
      verificationEvidence: patch.verificationEvidence ?? record.verificationEvidence
    });
    if (!check.ok) {
      this.rejectedTransitions.push({
        operationId,
        from: record.status,
        to: nextStatus,
        reason: check.reason,
        at: Date.now()
      });
      if (this.rejectedTransitions.length > 30) this.rejectedTransitions.shift();
      return check;
    }
    if (check.idempotent && !patch.result && !patch.error && !patch.verificationEvidence) {
      return { ok: true, idempotent: true, record };
    }

    const now = Date.now();
    record.status = nextStatus;
    record.updatedAt = now;
    if (patch.target !== undefined && patch.target) record.target = String(patch.target).slice(0, 260);
    if (patch.toolName !== undefined && patch.toolName) record.toolName = String(patch.toolName);
    if (patch.result !== undefined) record.result = redactSummary(patch.result, 500);
    if (patch.error !== undefined) record.error = redactSummary(patch.error, 500);
    if (patch.verificationEvidence !== undefined) record.verificationEvidence = patch.verificationEvidence;
    if (TERMINAL_STATUSES.has(nextStatus) && !record.completedAt) {
      record.completedAt = now;
    }
    record.seq = this.nextSeq();

    if (record.target) {
      if (record.operationType === 'file_edit' && (nextStatus === 'completed' || nextStatus === 'verified')) {
        this.editedFiles.add(record.target);
      } else if (record.operationType === 'file_read' && (nextStatus === 'completed' || nextStatus === 'verified')) {
        this.inspectedFiles.add(record.target);
      }
    }
    return { ok: true, record };
  }

  recordToolActivity(activity) {
    if (!activity || !activity.id) return null;
    const rawName = String(activity.name || '').trim();
    const opType = inferOperationTypeFromToolName(rawName);
    const opId = `tool:${activity.id}`;
    let rec = this.operations.get(opId);
    if (!rec) {
      rec = this.registerOperation({
        operationId: opId,
        toolId: activity.id,
        toolName: rawName || 'tool',
        operationType: opType,
        target: activity.target || '',
        status: 'calling_tool'
      });
    }
    const rawStatus = String(activity.status || '').toLowerCase();
    if (rawStatus === 'running' || rawStatus === 'streaming') {
      const targetStatus = statusForActiveOperationType(rec.operationType);
      this.transitionOperation(opId, targetStatus, { target: activity.target });
    } else if (rawStatus === 'done' || rawStatus === 'completed') {
      if (ACTIVE_STATUSES.has(rec.status) || rec.status === 'waiting_for_approval') {
        this.transitionOperation(opId, 'completed', {
          target: activity.target,
          result: activity.result || 'Completed'
        });
      }
    } else if (rawStatus === 'rejected' || rawStatus === 'denied' || rawStatus === 'blocked') {
      if (!TERMINAL_STATUSES.has(rec.status)) {
        this.transitionOperation(opId, 'blocked', {
          target: activity.target,
          error: activity.error || activity.result || 'Blocked or rejected'
        });
      }
    } else if (rawStatus === 'cancelled') {
      if (!TERMINAL_STATUSES.has(rec.status)) {
        this.transitionOperation(opId, 'cancelled', {
          target: activity.target,
          error: activity.error || 'Cancelled'
        });
      }
    } else if (rawStatus === 'timed_out' || rawStatus === 'timeout') {
      if (!TERMINAL_STATUSES.has(rec.status)) {
        this.transitionOperation(opId, 'timed_out', {
          target: activity.target,
          error: activity.error || 'Timed out'
        });
      }
    } else if (rawStatus === 'error' || rawStatus === 'failed') {
      if (!TERMINAL_STATUSES.has(rec.status)) {
        this.transitionOperation(opId, 'failed', {
          target: activity.target,
          error: activity.error || activity.result || 'Operation failed'
        });
      }
    }
    return this.operations.get(opId);
  }

  recordPermissionDecision({ category = 'external', decision = 'ask', target = '', reason = '' } = {}) {
    this.permissionAudit.push({
      seq: this.nextSeq(),
      at: Date.now(),
      category: String(category),
      decision: String(decision),
      target: redactSummary(target, 160),
      reason: redactSummary(reason, 220)
    });
    if (this.permissionAudit.length > 50) this.permissionAudit.shift();
  }

  recordVerification({ performed = false, passed = false, checks = [], summary = '' } = {}) {
    const cleanChecks = (Array.isArray(checks) ? checks : []).map((c) => ({
      name: String(c.name || c.command || 'Check'),
      ok: Boolean(c.ok),
      summary: c.ok ? 'Passed' : redactSummary(c.output || c.summary || 'Failed', 240)
    }));
    const now = Date.now();
    this.verification = {
      performed: Boolean(performed),
      passed: performed ? Boolean(passed) : null,
      summary: summary || (performed ? (passed ? 'Verification passed.' : 'Verification failed.') : 'Not run'),
      checks: cleanChecks,
      timestamp: now
    };
    if (performed) {
      const verId = `verify:${this.runId}`;
      this.registerOperation({
        operationId: verId,
        toolName: 'verification_gate',
        operationType: 'verification',
        target: this.workspaceName,
        status: 'verifying'
      });
      this.transitionOperation(verId, passed ? 'verified' : 'failed', {
        verificationEvidence: { passed: Boolean(passed), checks: cleanChecks, at: now },
        result: passed ? summary || 'Verification passed.' : '',
        error: passed ? '' : summary || 'Verification failed.'
      });
    }
    return this.verification;
  }

  markCancelled() {
    this.cancelled = true;
    for (const [id, rec] of this.operations.entries()) {
      if (!TERMINAL_STATUSES.has(rec.status)) {
        this.transitionOperation(id, 'cancelled', { error: 'Cancelled by user' });
      }
    }
  }

  deriveAggregateStatus({ runStage = '' } = {}) {
    const ops = Array.from(this.operations.values());
    if (ops.some((o) => o.status === 'waiting_for_approval') || runStage === 'awaiting_approval') {
      return 'waiting_for_approval';
    }
    const active = ops.filter((o) => ACTIVE_STATUSES.has(o.status));
    if (active.length > 0) {
      for (const prio of ACTIVE_PRIORITY) {
        if (active.some((o) => o.status === prio)) return prio;
      }
      return 'running';
    }
    if (this.cancelled || runStage === 'cancelled') return 'cancelled';
    if (runStage === 'interrupted') return 'interrupted';
    if (ops.some((o) => o.status === 'timed_out')) return 'timed_out';
    if (runStage === 'error') return 'failed';

    const toolOps = ops.filter((o) => o.operationType !== 'verification');
    const failedOps = ops.filter((o) => o.status === 'failed');
    const blockedOps = ops.filter((o) => o.status === 'blocked');
    const completedTools = toolOps.filter((o) => o.status === 'completed' || o.status === 'verified');

    if (this.verification.performed && this.verification.passed === false) {
      return 'failed';
    }
    if (blockedOps.length > 0 && completedTools.length === 0 && failedOps.length === 0) {
      return 'blocked';
    }
    if (failedOps.length > 0) {
      return completedTools.length > 0 && runStage === 'done_with_issues'
        ? 'completed_with_issues'
        : 'failed';
    }
    if (runStage === 'done_with_issues') {
      return 'completed_with_issues';
    }
    if (this.verification.performed && this.verification.passed === true) {
      return 'verified';
    }
    return 'completed';
  }

  getSnapshot(assistantText = '', { runStage = '' } = {}) {
    const ops = Array.from(this.operations.values());
    const activeOperations = ops
      .filter((o) => ACTIVE_STATUSES.has(o.status) || o.status === 'waiting_for_approval')
      .map((o) => ({
        operationId: o.operationId,
        toolName: o.toolName,
        operationType: o.operationType,
        target: o.target,
        status: o.status,
        startedAt: o.startedAt
      }));
    const toolsExecuted = ops
      .filter((o) => o.operationType !== 'verification' && TERMINAL_STATUSES.has(o.status))
      .map((o) => ({
        operationId: o.operationId,
        toolName: o.toolName,
        operationType: o.operationType,
        target: o.target,
        status: o.status,
        error: o.error || undefined
      }));
    const outstandingIssues = ops
      .filter((o) => ['failed', 'blocked', 'timed_out'].includes(o.status))
      .map((o) => ({
        operationId: o.operationId,
        toolName: o.toolName,
        status: o.status,
        reason: o.error || o.status
      }));
    const snapshot = {
      runId: this.runId,
      sessionId: this.sessionId,
      workspaceId: this.workspaceId,
      workspaceRoot: this.workspaceRoot,
      workspaceName: this.workspaceName,
      additionalWorkspaceRoots: this.additionalWorkspaceRoots,
      readOnly: this.readOnly,
      seq: this.seq,
      authoritativeStatus: this.deriveAggregateStatus({ runStage }),
      activeOperations,
      operationsCount: ops.length,
      inspectedFiles: Array.from(this.inspectedFiles),
      editedFiles: Array.from(this.editedFiles),
      toolsExecuted,
      verification: { ...this.verification },
      permissionAudit: this.permissionAudit.slice(-20),
      outstandingIssues,
      rejectedTransitionsCount: this.rejectedTransitions.length,
      unverifiedClaims: []
    };
    if (assistantText) {
      snapshot.unverifiedClaims = auditAssistantClaimsAgainstSnapshot(assistantText, snapshot);
    }
    return snapshot;
  }

  auditAssistantClaims(assistantText) {
    return auditAssistantClaimsAgainstSnapshot(assistantText, this.getSnapshot(''));
  }
}

module.exports = {
  OPERATION_STATUSES,
  ACTIVE_STATUSES,
  TERMINAL_STATUSES,
  LEGAL_TRANSITIONS,
  isLegalTransition,
  deriveWorkspaceId,
  inferOperationTypeFromToolName,
  auditAssistantClaimsAgainstSnapshot,
  ExecutionRunLedger
};
