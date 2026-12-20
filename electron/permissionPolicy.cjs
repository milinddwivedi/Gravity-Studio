'use strict';

const fs = require('fs');
const path = require('path');
const { isCodeFile, inspectFileIntegrity } = require('./fileSafetyGuard.cjs');

const CATASTROPHIC_COMMAND_RX =
  /\b(?:rm\s+-rf\s+(?:\/|~|[a-z]:\\|\.\.)|format\s+[a-z]:|mkfs\b|del\s+\/s\s+\/q\s+[a-z]:\\|rmdir\s+\/s\s+\/q\s+[a-z]:\\|diskpart\b|reg\s+delete\s+hklm)\b/i;

const EXFIL_COMMAND_RX =
  /\b(?:curl|wget|invoke-webrequest|iwr)\b[\s\S]{0,160}(?:API[_-]?KEY|GEMINI_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY|OPENROUTER_API_KEY|GITHUB_PERSONAL_ACCESS_TOKEN|SUPABASE_ACCESS_TOKEN|VERCEL_TOKEN|vault\.json)/i;

const IRREVERSIBLE_RX =
  /\b(?:rm\s+-rf|remove-item.*-recurse|rmdir\s+\/s|del\s+\/s|git\s+push\s+(?:--force|-f\b)|git\s+reset\s+--hard|git\s+clean\s+-fd|drop\s+table|drop\s+database|truncate\s+table|delete\s+from\s+\w+\s*(?:;|$))/i;

const DEPLOY_CMD_RX =
  /\b(?:vercel\s+(?:--prod|deploy|promote)|netlify\s+deploy|wrangler\s+(?:deploy|publish)|npm\s+publish|firebase\s+deploy|supabase\s+db\s+(?:push|reset)|fly\s+deploy|kubectl\s+(?:apply|delete)|terraform\s+(?:apply|destroy))\b/i;

const SAFE_TERMINAL_RX =
  /^\s*(?:npm(?:\.cmd)?\s+(?:run\s+(?:verify|test|test:suite|typecheck|check|build|lint)|test)|node\s+-v|node\s+--version|node\s+check\.mjs|node\s+scripts\/run_regression_suite\.mjs(?:\s+--quick)?|git\s+(?:status|diff|log|branch|rev-parse)(?:\s+[^;&|`$()<>]*)?|git\s+remote(?:\s+-v)?|gh\s+auth\s+status|gh\s+repo\s+view\s+[\w./-]+(?:\s+--json\s+[\w,]+)?|tsc(?:\.cmd)?\s+--noEmit|ls|dir|pwd)\s*$/i;

function isSensitivePath(targetPath) {
  const norm = String(targetPath || '').replace(/\\/g, '/').toLowerCase();
  if (!norm) return false;
  if (/(?:^|\/)\.git(?:\/|$)/.test(norm)) return true;
  if (/(?:^|\/)\.env(?:\.(?!example$|template$)[^/]+)?$/.test(norm)) return true;
  if (/\.vault\.json$|gemini-keys\.vault\.json$/.test(norm)) return true;
  if (/(?:^|\/)(?:id_rsa|id_ed25519|\.npmrc|\.netrc|credentials\.json|service-account[^/]*\.json)$/.test(norm)) return true;
  if (/\.(?:pem|key|pfx|p12|jks)$/.test(norm)) return true;
  return false;
}

function isOutsideWorkspace(projectDir, targetPath) {
  if (!projectDir || !targetPath) return false;
  const raw = String(targetPath).trim();
  if (!raw || /^[a-z]+:\/\//i.test(raw)) return false;
  try {
    const root = path.resolve(projectDir);
    const resolved = path.resolve(root, raw);
    const rel = path.relative(root, resolved);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function extractTargetAndCommand(permission) {
  const meta = permission?.metadata && typeof permission.metadata === 'object' ? permission.metadata : {};
  const patterns = Array.isArray(permission?.pattern)
    ? permission.pattern.map(String)
    : permission?.pattern
      ? [String(permission.pattern)]
      : [];
  const command = String(meta.command || permission?.command || (String(permission?.type || '').toLowerCase() === 'bash' ? patterns.join(' ') : '')).trim();
  const target = String(meta.filePath || meta.path || patterns[0] || '').trim();
  return { target, command, patterns };
}

function classifyAction(permOrTool) {
  const type = String(permOrTool?.type || permOrTool?.name || '').toLowerCase();
  const title = String(permOrTool?.title || '').toLowerCase();
  const { command } = extractTargetAndCommand(permOrTool);
  const hay = `${type} ${title} ${command}`;

  if (IRREVERSIBLE_RX.test(hay) || CATASTROPHIC_COMMAND_RX.test(hay)) return 'irreversible';
  if (DEPLOY_CMD_RX.test(command || hay) || /\bdeploy\b/.test(type)) return 'deploy';
  if (/delete|remove|unlink|rmdir/.test(type) || /\b(?:delete|remove)\b/.test(title)) return 'delete';
  if (/read|cat|view/.test(type) || /^(?:read|read_file)$/.test(type)) return 'read';
  if (/glob|grep|search|list|find|ls/.test(type)) return 'search';
  if (/create|write/.test(type) && !/overwrite/.test(title)) return 'create';
  if (/edit|patch|update|replace/.test(type)) return 'edit';
  if (/browser|playwright|navigate|click|webview|page/.test(type)) return 'browser';
  if (/bash|shell|terminal|exec|command|run_project_verification/.test(type)) return 'terminal';
  if (/mcp|external|http|fetch|github|vercel|supabase|postgres/.test(type)) return 'external';
  return 'external';
}

function loadWorkspacePermissionRules(projectDir) {
  if (!projectDir) return null;
  const rulesPath = path.join(projectDir, '.agents', 'permissions.json');
  try {
    if (!fs.existsSync(rulesPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    return {
      deny: Array.isArray(parsed?.deny) ? parsed.deny.map(String) : [],
      ask: Array.isArray(parsed?.ask) ? parsed.ask.map(String) : [],
      allow: Array.isArray(parsed?.allow) ? parsed.allow.map(String) : []
    };
  } catch {
    return null;
  }
}

function mapExpressionAction(rawAction) {
  const a = String(rawAction || '').trim().toLowerCase();
  if (a === 'command' || a === 'bash' || a === 'shell' || a === 'exec' || a === 'run_command') return 'terminal';
  if (a === 'file' || a === 'write' || a === 'patch' || a === 'edit_file') return 'edit';
  if (a === 'view' || a === 'read_file') return 'read';
  return a;
}

function globTest(pattern, value) {
  const rx = new RegExp(
    String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'),
    'i'
  );
  return rx.test(String(value || ''));
}

function ruleMatches(pattern, category, target, command) {
  const p = String(pattern || '').trim();
  if (!p) return false;
  const pLower = p.toLowerCase();
  if (pLower === '*' || pLower === category) return true;

  // Support Antigravity action(target) syntax, e.g. "command(git push)", "edit(src/*)", "read(*.key)"
  const exprMatch = p.match(/^([a-z_]+)\((.+)\)$/i);
  if (exprMatch) {
    const mappedCat = mapExpressionAction(exprMatch[1]);
    const exprTarget = exprMatch[2].trim();
    const catOk =
      mappedCat === '*' ||
      mappedCat === category ||
      (mappedCat === 'edit' && category === 'create');
    if (!catOk) return false;
    if (exprTarget === '*') return true;
    const normTarget = String(target || '').replace(/\\/g, '/');
    const normCmd = String(command || '');
    return globTest(exprTarget, normTarget) || globTest(exprTarget, normCmd) || normTarget.toLowerCase().includes(exprTarget.toLowerCase()) || normCmd.toLowerCase().includes(exprTarget.toLowerCase());
  }

  const hay = `${category}:${target} ${command}`.toLowerCase();
  if (pLower.includes('*')) {
    return globTest(pLower, hay) || globTest(pLower, target) || globTest(pLower, command);
  }
  return hay.includes(pLower);
}

/**
 * Evaluates a permission request using strict Deny > Ask > Allow precedence.
 * Workspace rules can tighten permissions or allow safe non-sensitive actions,
 * but can NEVER override built-in Deny or Irreversible safeguards.
 */
function evaluatePermission({ permission, preset = 'auto', projectDir = '', workspaceRules = undefined } = {}) {
  const { target, command, patterns } = extractTargetAndCommand(permission);
  const category = classifyAction(permission);
  const combinedHay = `${permission?.title || ''} ${patterns.join(' ')} ${command}`;

  // 1. Hard Built-In DENY (cannot be overridden by Turbo or workspace allow rules)
  if (CATASTROPHIC_COMMAND_RX.test(command || combinedHay)) {
    return { decision: 'deny', category: 'irreversible', reason: 'Blocked catastrophic system command.' };
  }
  if (EXFIL_COMMAND_RX.test(command || combinedHay)) {
    return { decision: 'deny', category: 'external', reason: 'Blocked potential credential exfiltration command.' };
  }
  const allTargets = [target, ...patterns].filter(Boolean);
  for (const t of allTargets) {
    if (category !== 'terminal' && category !== 'browser' && isSensitivePath(t)) {
      return { decision: 'deny', category, reason: `Blocked access to sensitive path: ${t}` };
    }
    if (category !== 'terminal' && category !== 'browser' && category !== 'external' && isOutsideWorkspace(projectDir, t)) {
      return { decision: 'deny', category, reason: `Blocked path outside active project folder: ${t}` };
    }
  }
  if (category === 'terminal' && command && /\b(?:\.vault\.json|gemini-keys\.vault\.json|\.env\b(?!\.example|\.template))/i.test(command)) {
    return { decision: 'deny', category: 'terminal', reason: 'Blocked shell command referencing secret/vault file.' };
  }

  // 1b. Hard Built-In Guard against destructive full-file `write` overwrites on existing code files
  const rawType = String(permission?.type || permission?.name || '').toLowerCase();
  const isFullFileWrite = /^write(?:_file)?$/.test(rawType) || (category === 'create' && /\bwrite\b/.test(rawType));
  if (isFullFileWrite && projectDir && target && !isOutsideWorkspace(projectDir, target) && isCodeFile(target)) {
    try {
      const absPath = path.resolve(projectDir, target);
      if (fs.existsSync(absPath)) {
        const stat = fs.statSync(absPath);
        if (stat.isFile() && stat.size <= 2 * 1024 * 1024) {
          const existing = fs.readFileSync(absPath, 'utf8');
          const proposedContent =
            permission?.metadata && typeof permission.metadata.content === 'string'
              ? permission.metadata.content
              : permission?.input && typeof permission.input.content === 'string'
                ? permission.input.content
                : null;
          if (typeof proposedContent === 'string') {
            const check = inspectFileIntegrity(existing, proposedContent, target);
            if (!check.ok) {
              return {
                decision: 'deny',
                category: 'edit',
                reason: `Blocked destructive full-file overwrite: ${check.reasons.join('; ')}. Use targeted edit calls instead.`
              };
            }
          } else {
            const existingLines = existing.split(/\r?\n/).length;
            if (existingLines >= 150 && preset !== 'turbo') {
              return {
                decision: 'ask',
                category: 'edit',
                reason: `Full-file overwrite on large existing file (${existingLines} lines) requires explicit approval — use targeted edit instead.`
              };
            }
          }
        }
      }
    } catch {
      // Never block legitimate actions if stat/read fails unexpectedly
    }
  }

  // 2. Hard Built-In ASK for destructive / deploy / irreversible actions (even in Turbo!)
  if (category === 'irreversible' || category === 'deploy') {
    return {
      decision: 'ask',
      category,
      reason: category === 'deploy'
        ? 'Deployments and production releases always require explicit approval.'
        : 'Irreversible or destructive actions always require explicit approval.'
    };
  }

  // 3. Workspace rules (.agents/permissions.json) with strict Deny > Ask > Allow precedence
  const rules = workspaceRules === undefined ? loadWorkspacePermissionRules(projectDir) : workspaceRules;
  if (rules) {
    if (rules.deny.some((p) => ruleMatches(p, category, target, command))) {
      return { decision: 'deny', category, reason: 'Blocked by project .agents/permissions.json deny rule.' };
    }
    if (rules.ask.some((p) => ruleMatches(p, category, target, command))) {
      return { decision: 'ask', category, reason: 'Approval required by project .agents/permissions.json ask rule.' };
    }
    if (rules.allow.some((p) => ruleMatches(p, category, target, command))) {
      return { decision: 'allow', category, reason: 'Allowed by project .agents/permissions.json allow rule.' };
    }
  }

  // 4. Execution preset defaults
  const normalizedPreset = ['review', 'auto', 'turbo'].includes(preset) ? preset : 'auto';
  if (category === 'read' || category === 'search') {
    return { decision: 'allow', category, reason: 'Safe read-only workspace inspection.' };
  }

  if (normalizedPreset === 'review') {
    return { decision: 'ask', category, reason: 'Request Review mode asks before edits, commands, or external actions.' };
  }

  if (normalizedPreset === 'auto') {
    if (category === 'create' || category === 'edit') {
      return { decision: 'allow', category, reason: 'Auto mode allows safe edits inside the active workspace.' };
    }
    if (category === 'terminal' && SAFE_TERMINAL_RX.test(command)) {
      return { decision: 'allow', category, reason: 'Auto mode allows safe verification and read-only commands.' };
    }
    return { decision: 'ask', category, reason: `Auto mode asks before ${category} actions.` };
  }

  // Turbo: automates safe edits, non-destructive terminal & browser inside workspace
  if (category === 'create' || category === 'edit' || category === 'terminal' || category === 'browser') {
    return { decision: 'allow', category, reason: 'Turbo mode allows non-destructive workspace actions.' };
  }
  return { decision: 'ask', category, reason: `Turbo mode still asks before ${category} actions.` };
}

module.exports = {
  classifyAction,
  evaluatePermission,
  loadWorkspacePermissionRules,
  isSensitivePath,
  isOutsideWorkspace
};
