'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');
const DEFAULT_GLOBAL_SKILLS_DIR = path.join(os.homedir(), '.config', 'opencode', 'skills');
const LEARN_FILE_NAME = 'learned-memories.json';
const MEMORY_START_MARKER = '<!-- GRAVITY_LEARN_START -->';
const MEMORY_END_MARKER = '<!-- GRAVITY_LEARN_END -->';

const SECRET_PATTERNS = [
  { rx: /\bAIza[0-9A-Za-z_-]{20,}\b/, reason: 'Google/Gemini API key pattern detected' },
  { rx: /\bsk-[A-Za-z0-9_-]{16,}\b/, reason: 'OpenAI/Anthropic-style API key pattern detected' },
  { rx: /\bghp_[A-Za-z0-9]{20,}\b/, reason: 'GitHub personal access token detected' },
  { rx: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/, reason: 'GitHub fine-grained token detected' },
  { rx: /\bgho_[A-Za-z0-9]{20,}\b/, reason: 'GitHub OAuth token detected' },
  { rx: /\bsbp_[A-Za-z0-9]{20,}\b/, reason: 'Supabase access token detected' },
  { rx: /\bvercel_[A-Za-z0-9_-]{16,}\b/i, reason: 'Vercel token detected' },
  { rx: /\bAKIA[0-9A-Z]{16}\b/, reason: 'AWS access key ID detected' },
  { rx: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, reason: 'Slack token detected' },
  { rx: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: 'Private key block detected' },
  { rx: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/, reason: 'JWT token detected' },
  { rx: /\b(?:api[_-]?key|secret|password|passwd|auth[_-]?token|access[_-]?token)\s*[:=]\s*["']?[^\s"']{10,}/i, reason: 'Inline secret/credential assignment detected' }
];

function ensureDir(dir) {
  if (!dir) return;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function normalizeProjectKey(projectDir) {
  if (!projectDir) return null;
  const resolved = path.resolve(String(projectDir));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function normalizeContentKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugify(text, maxLen = 42) {
  const s = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return s || 'lesson';
}

function deriveTitle(text, maxLen = 72) {
  const clean = String(text || '')
    .replace(/^(?:rule|memory|skill|remember|lesson|note)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'Learned Preference';
  const firstClause = clean.split(/(?:[.!?\n]|\s+—\s+|\s+-\s+)/)[0].trim() || clean;
  if (firstClause.length <= maxLen) return firstClause;
  return firstClause.slice(0, maxLen - 1).trimEnd() + '…';
}

function writeAtomicJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    fs.writeFileSync(filePath, payload, 'utf8');
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function containsSecretOrToken(text) {
  const s = String(text || '');
  for (const pat of SECRET_PATTERNS) {
    if (pat.rx.test(s)) {
      return { hasSecret: true, reason: pat.reason };
    }
  }
  return { hasSecret: false, reason: null };
}

function classifyLearning({ text = '', projectDir = null, preferredScope = null, preferredKind = null } = {}) {
  const clean = String(text || '').trim();
  const lower = clean.toLowerCase();

  let scope = preferredScope === 'global' || preferredScope === 'project' ? preferredScope : null;
  if (!scope) {
    if (!projectDir) {
      scope = 'global';
    } else if (
      /\b(?:all\s+projects?|every\s+project|globally|across\s+projects?|always\s+explain|plain\s+english|powershell|my\s+style|my\s+tone|non[- ]?technical|for\s+me\s+always|remember\s+across)\b/i.test(clean)
    ) {
      scope = 'global';
    } else {
      scope = 'project';
    }
  }

  let kind = preferredKind === 'rule' || preferredKind === 'memory' || preferredKind === 'skill' ? preferredKind : null;
  if (!kind) {
    if (/\b(?:step\s*1|workflow|checklist|procedure|how\s+to|runbook|recipe)\b/i.test(clean) || /^skill\s*:/i.test(clean)) {
      kind = 'skill';
    } else if (
      /\b(?:benchmark|located\s+at|path\s+is|runs\s+on|command\s+is|port\s+\d+|gpu|uses\s+|repo\s+is|installed\s+(?:at|in)|lives\s+(?:at|in))\b/i.test(lower) ||
      /^memory\s*:/i.test(clean)
    ) {
      kind = 'memory';
    } else {
      kind = 'rule';
    }
  }

  const title = deriveTitle(clean);
  const slug = slugify(title);
  return { scope, kind, title, slug };
}

function readEntriesFile(dataDir = DEFAULT_DATA_DIR) {
  const filePath = path.join(dataDir || DEFAULT_DATA_DIR, LEARN_FILE_NAME);
  const parsed = readJsonSafe(filePath, { version: 1, entries: [] });
  return Array.isArray(parsed?.entries) ? parsed.entries : [];
}

function getActiveLearningsForContext(projectDirOrDirs, { dataDir = DEFAULT_DATA_DIR } = {}) {
  const entries = readEntriesFile(dataDir);
  const projKeys = new Set(
    (Array.isArray(projectDirOrDirs) ? projectDirOrDirs : [projectDirOrDirs])
      .map((d) => normalizeProjectKey(d))
      .filter(Boolean)
  );
  const globalRules = [];
  const projectRules = [];
  const mirrorPaths = [];

  for (const entry of entries) {
    if (!entry || entry.enabled === false || !entry.content) continue;
    if (entry.kind === 'skill') continue; // Skills are discovered via store.listSkills()
    if (entry.scope === 'global') {
      globalRules.push(entry);
    } else if (entry.scope === 'project' && projKeys.size > 0 && projKeys.has(normalizeProjectKey(entry.projectDir))) {
      projectRules.push(entry);
      if (entry.mirrorPath) mirrorPaths.push(entry.mirrorPath);
    }
  }

  const formatLines = (items, maxChars) => {
    const out = [];
    let total = 0;
    for (const item of items) {
      const label = item.kind === 'memory' ? 'Memory' : 'Rule';
      const line = `- **${item.title}** (${label}): ${String(item.content).trim()}`;
      if (total + line.length + 1 > maxChars) {
        if (out.length === 0) out.push(line.slice(0, maxChars - 12) + '…');
        break;
      }
      out.push(line);
      total += line.length + 1;
    }
    return out.join('\n');
  };

  return {
    globalRules,
    projectRules,
    globalText: globalRules.length ? formatLines(globalRules, 1600) : '',
    projectText: projectRules.length ? formatLines(projectRules, 1200) : '',
    mirrorPaths
  };
}

class LearnEngine {
  constructor({
    dataDir = DEFAULT_DATA_DIR,
    globalSkillsDir = DEFAULT_GLOBAL_SKILLS_DIR,
    store = null
  } = {}) {
    this.dataDir = dataDir || DEFAULT_DATA_DIR;
    this.filePath = path.join(this.dataDir, LEARN_FILE_NAME);
    this.globalSkillsDir = globalSkillsDir || DEFAULT_GLOBAL_SKILLS_DIR;
    this.store = store;
    this.entries = readEntriesFile(this.dataDir);
  }

  _persist() {
    writeAtomicJson(this.filePath, {
      version: 1,
      updatedAt: Date.now(),
      entries: this.entries
    });
  }

  _invalidateSkillsCache() {
    try {
      if (this.store && typeof this.store.invalidateSkillsCache === 'function') {
        this.store.invalidateSkillsCache();
      } else if (this.store && this.store._skillsCache && typeof this.store._skillsCache.clear === 'function') {
        this.store._skillsCache.clear();
      }
    } catch {}
  }

  _removeMirrorFile(entry) {
    if (!entry || !entry.mirrorPath) return;
    try {
      const target = path.resolve(entry.mirrorPath);
      const base = path.basename(target);
      const parentName = path.basename(path.dirname(target));
      if (entry.kind === 'rule' && /^learned-.+\.md$/i.test(base)) {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } else if (entry.kind === 'skill' && base.toUpperCase() === 'SKILL.MD' && /^learned-/i.test(parentName)) {
        const folder = path.dirname(target);
        if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true });
        this._invalidateSkillsCache();
      } else if (entry.kind === 'memory' && entry.projectDir && base.toUpperCase() === 'PROJECT_MEMORY.MD') {
        this.syncProjectMemoryBlock(entry.projectDir);
      }
    } catch {}
  }

  syncProjectMemoryBlock(projectDir) {
    if (!projectDir) return null;
    const projKey = normalizeProjectKey(projectDir);
    const memPath = path.join(projectDir, 'PROJECT_MEMORY.md');
    const activeMems = this.entries
      .filter(
        (e) =>
          e &&
          e.enabled !== false &&
          e.scope === 'project' &&
          e.kind === 'memory' &&
          normalizeProjectKey(e.projectDir) === projKey
      )
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));

    let existing = '';
    try {
      if (fs.existsSync(memPath)) existing = fs.readFileSync(memPath, 'utf8');
    } catch {}

    const blockRx = new RegExp(
      `\\r?\\n?${MEMORY_START_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${MEMORY_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`,
      'g'
    );
    const stripped = existing.replace(blockRx, '\n').replace(/\n{3,}/g, '\n\n').trimEnd();

    if (activeMems.length === 0) {
      if (fs.existsSync(memPath) && existing !== stripped) {
        if (stripped.trim()) {
          fs.writeFileSync(memPath, stripped + '\n', 'utf8');
        } else {
          fs.unlinkSync(memPath);
        }
      }
      return null;
    }

    const lines = [];
    let len = 0;
    for (const m of activeMems) {
      const line = `- **${m.title}**: ${String(m.content).trim()}`;
      if (len + line.length + 1 > 1100) break;
      lines.push(line);
      len += line.length + 1;
    }
    const managedBlock = `${MEMORY_START_MARKER}\n## Learned Project Memory\n${lines.join('\n')}\n${MEMORY_END_MARKER}`;
    const nextContent = stripped.trim()
      ? `${stripped}\n\n${managedBlock}\n`
      : `# Project Memory\n\n${managedBlock}\n`;

    ensureDir(projectDir);
    fs.writeFileSync(memPath, nextContent, 'utf8');
    return memPath;
  }

  _writeMirror(entry) {
    if (!entry || entry.enabled === false) {
      this._removeMirrorFile(entry);
      return null;
    }
    const safeTitle = String(entry.title || 'Learned Rule').replace(/[\r\n]+/g, ' ').trim();
    const safeContent = String(entry.content || '').trim();
    const safeSlug = slugify(entry.slug || safeTitle);

    if (entry.kind === 'rule' && entry.scope === 'project' && entry.projectDir) {
      const rulesDir = path.join(entry.projectDir, '.agents', 'rules');
      ensureDir(rulesDir);
      const target = path.join(rulesDir, `learned-${safeSlug}.md`);
      const body = [
        '---',
        'alwaysApply: true',
        `description: ${safeTitle}`,
        '---',
        '',
        `# ${safeTitle}`,
        '',
        safeContent,
        ''
      ].join('\n');
      fs.writeFileSync(target, body, 'utf8');
      return target;
    }

    if (entry.kind === 'memory' && entry.scope === 'project' && entry.projectDir) {
      return this.syncProjectMemoryBlock(entry.projectDir);
    }

    if (entry.kind === 'skill') {
      const skillsBase =
        entry.scope === 'project' && entry.projectDir
          ? path.join(entry.projectDir, '.agents', 'skills')
          : this.globalSkillsDir;
      const skillDir = path.join(skillsBase, `learned-${safeSlug}`);
      ensureDir(skillDir);
      const target = path.join(skillDir, 'SKILL.md');
      const desc = safeContent.replace(/[\r\n]+/g, ' ').slice(0, 180);
      const body = [
        '---',
        `name: ${safeTitle}`,
        `description: ${desc}`,
        '---',
        '',
        `# ${safeTitle}`,
        '',
        safeContent,
        ''
      ].join('\n');
      fs.writeFileSync(target, body, 'utf8');
      this._invalidateSkillsCache();
      return target;
    }

    // Global rule / memory: kept cleanly in learned-memories.json and injected by contextEngine.cjs
    return null;
  }

  saveLearning({
    text,
    title,
    scope,
    kind,
    projectDir = null,
    sourceSessionId = null,
    enabled = true
  } = {}) {
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return { ok: false, error: 'Please enter a rule, preference, or lesson to remember.' };
    }
    if (cleanText.length > 2000) {
      return { ok: false, error: 'Keep each learned lesson concise (under 2,000 characters).' };
    }

    const secretCheck = containsSecretOrToken(cleanText);
    if (secretCheck.hasSecret) {
      return {
        ok: false,
        blocked: true,
        error: `Blocked: looks like a secret, API key, or password (${secretCheck.reason}). Save credentials in Settings → Accounts instead.`
      };
    }
    if (title) {
      const titleSecret = containsSecretOrToken(title);
      if (titleSecret.hasSecret) {
        return {
          ok: false,
          blocked: true,
          error: `Blocked: title looks like a secret or token (${titleSecret.reason}).`
        };
      }
    }

    const classified = classifyLearning({
      text: cleanText,
      projectDir,
      preferredScope: scope,
      preferredKind: kind
    });
    const finalScope = classified.scope === 'project' && !projectDir ? 'global' : classified.scope;
    const finalKind = classified.kind;
    const finalTitle = String(title || classified.title).trim().slice(0, 100) || classified.title;
    const finalProjectDir = finalScope === 'project' ? path.resolve(String(projectDir)) : null;
    const contentKey = normalizeContentKey(cleanText);
    const projKey = normalizeProjectKey(finalProjectDir);
    const now = Date.now();

    const dupIdx = this.entries.findIndex(
      (e) =>
        e &&
        e.scope === finalScope &&
        normalizeProjectKey(e.projectDir) === projKey &&
        normalizeContentKey(e.content) === contentKey
    );

    if (dupIdx !== -1) {
      const existing = { ...this.entries[dupIdx] };
      const oldMirror = existing.mirrorPath;
      const oldKind = existing.kind;
      const oldProject = existing.projectDir;
      existing.title = finalTitle;
      existing.content = cleanText;
      existing.kind = finalKind;
      existing.enabled = Boolean(enabled);
      existing.updatedAt = now;
      if (sourceSessionId) existing.sourceSessionId = sourceSessionId;
      this.entries[dupIdx] = existing;
      if (oldKind !== finalKind || !existing.enabled) {
        this._removeMirrorFile({ ...existing, kind: oldKind, mirrorPath: oldMirror, projectDir: oldProject });
      }
      existing.mirrorPath = this._writeMirror(existing);
      if (oldKind === 'memory' && finalKind !== 'memory' && oldProject) {
        this.syncProjectMemoryBlock(oldProject);
      }
      this._persist();
      return { ok: true, deduped: true, updated: true, entry: existing };
    }

    // Ensure unique slug within same scope/dir so rules/skills don't overwrite unrelated ones
    let baseSlug = slugify(finalTitle);
    let slug = baseSlug;
    let n = 2;
    while (
      this.entries.some(
        (e) =>
          e &&
          e.slug === slug &&
          e.scope === finalScope &&
          e.kind === finalKind &&
          normalizeProjectKey(e.projectDir) === projKey
      )
    ) {
      slug = `${baseSlug}-${n++}`;
    }

    const entry = {
      id: `learn-${now}-${Math.random().toString(16).slice(2, 7)}`,
      slug,
      title: finalTitle,
      content: cleanText,
      kind: finalKind,
      scope: finalScope,
      projectDir: finalProjectDir,
      enabled: Boolean(enabled),
      mirrorPath: null,
      sourceSessionId: sourceSessionId || null,
      createdAt: now,
      updatedAt: now
    };

    this.entries.unshift(entry);
    entry.mirrorPath = this._writeMirror(entry);
    this._persist();
    return { ok: true, deduped: false, updated: false, entry };
  }

  listLearnings({ projectDir = null, scope = 'all' } = {}) {
    const projKey = normalizeProjectKey(projectDir);
    return this.entries
      .filter((e) => {
        if (!e) return false;
        if (scope === 'global') return e.scope === 'global';
        if (scope === 'project') {
          return e.scope === 'project' && (!projKey || normalizeProjectKey(e.projectDir) === projKey);
        }
        if (e.scope === 'global') return true;
        return Boolean(projKey && normalizeProjectKey(e.projectDir) === projKey);
      })
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  }

  toggleLearning(id, enabled) {
    const idx = this.entries.findIndex((e) => e && e.id === id);
    if (idx === -1) return { ok: false, error: 'Learning entry not found.' };
    const entry = { ...this.entries[idx], enabled: Boolean(enabled), updatedAt: Date.now() };
    this.entries[idx] = entry;
    if (entry.enabled) {
      entry.mirrorPath = this._writeMirror(entry);
    } else {
      this._removeMirrorFile(entry);
      if (entry.kind !== 'memory') entry.mirrorPath = null;
    }
    this._persist();
    return { ok: true, entry };
  }

  updateLearning(id, patch = {}) {
    const idx = this.entries.findIndex((e) => e && e.id === id);
    if (idx === -1) return { ok: false, error: 'Learning entry not found.' };
    const prev = { ...this.entries[idx] };
    const nextContent = patch.content !== undefined ? String(patch.content).trim() : prev.content;
    const nextTitle = patch.title !== undefined ? String(patch.title).trim().slice(0, 100) : prev.title;
    if (!nextContent) return { ok: false, error: 'Content cannot be empty.' };
    if (nextContent.length > 2000) return { ok: false, error: 'Keep each learned lesson concise (under 2,000 characters).' };

    const sec = containsSecretOrToken(nextContent);
    if (sec.hasSecret) {
      return { ok: false, blocked: true, error: `Blocked: looks like a secret or token (${sec.reason}).` };
    }
    if (nextTitle) {
      const tSec = containsSecretOrToken(nextTitle);
      if (tSec.hasSecret) {
        return { ok: false, blocked: true, error: `Blocked: title looks like a secret or token (${tSec.reason}).` };
      }
    }

    const nextScope = patch.scope === 'global' || patch.scope === 'project' ? patch.scope : prev.scope;
    const nextKind = patch.kind === 'rule' || patch.kind === 'memory' || patch.kind === 'skill' ? patch.kind : prev.kind;
    const nextProjectDir =
      nextScope === 'project' ? (patch.projectDir || prev.projectDir || null) : null;
    const resolvedScope = nextScope === 'project' && !nextProjectDir ? 'global' : nextScope;
    const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled;

    this._removeMirrorFile(prev);
    const updated = {
      ...prev,
      title: nextTitle || deriveTitle(nextContent),
      content: nextContent,
      scope: resolvedScope,
      kind: nextKind,
      projectDir: resolvedScope === 'project' ? path.resolve(String(nextProjectDir)) : null,
      enabled: nextEnabled,
      updatedAt: Date.now(),
      mirrorPath: null
    };
    this.entries[idx] = updated;
    if (prev.kind === 'memory' && prev.projectDir) {
      this.syncProjectMemoryBlock(prev.projectDir);
    }
    updated.mirrorPath = updated.enabled ? this._writeMirror(updated) : null;
    this._persist();
    return { ok: true, entry: updated };
  }

  deleteLearning(id) {
    const idx = this.entries.findIndex((e) => e && e.id === id);
    if (idx === -1) return { ok: false, error: 'Learning entry not found.' };
    const [removed] = this.entries.splice(idx, 1);
    this._removeMirrorFile(removed);
    this._persist();
    return { ok: true, removed };
  }

  extractDeterministicCandidates({ messages = [], projectDir = null } = {}) {
    const recent = (Array.isArray(messages) ? messages : []).slice(-18);
    const existingKeys = new Set(
      this.listLearnings({ projectDir }).map((e) => normalizeContentKey(e.content))
    );
    const seen = new Set();
    const candidates = [];

    const cueRx =
      /\b(?:always|never|don't|do\s+not|remember(?:\s+that|\s+to)?|from\s+now\s+on|instead\s+of|stop\s+(?:using|doing|adding|editing|changing|calling)|make\s+sure|benchmark|prefer|in\s+this\s+project|use\s+powershell|plain\s+english|non[- ]?technical|no\s+paid|without\s+asking)\b/i;

    for (const msg of recent) {
      if (!msg || msg.type !== 'user') continue;
      const raw = String(msg.metadata?.displayPrompt || msg.text || '').trim();
      if (!raw || /^\/(?:learn|swarm|plan|team|fast|skills|plugins|browser|review|enhance)\b/i.test(raw)) continue;

      const sentences = raw
        .split(/(?<=[.!?])\s+|\r?\n+/)
        .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((s) => s.length >= 14 && s.length <= 280);

      for (const sentence of sentences) {
        if (!cueRx.test(sentence)) continue;
        if (containsSecretOrToken(sentence).hasSecret) continue;
        const norm = normalizeContentKey(sentence);
        if (!norm || norm.length < 12 || seen.has(norm) || existingKeys.has(norm)) continue;
        seen.add(norm);
        const cls = classifyLearning({ text: sentence, projectDir });
        candidates.push({
          id: `cand-${candidates.length + 1}-${slugify(cls.title, 18)}`,
          title: cls.title,
          content: sentence,
          scope: cls.scope,
          kind: cls.kind,
          reason: 'Captured from your instruction in this chat'
        });
        if (candidates.length >= 5) return candidates;
      }
    }
    return candidates;
  }

  async extractCandidatesFromMessages({
    messages = [],
    projectDir = null,
    bridge = null,
    model = null,
    allowPaidModels = false,
    networkPreference = 'either',
    useModel = false
  } = {}) {
    const deterministic = this.extractDeterministicCandidates({ messages, projectDir });
    if (!useModel || !bridge || !bridge.started || !Array.isArray(messages) || messages.length === 0) {
      return { ok: true, candidates: deterministic, source: 'rules' };
    }

    const recentText = messages
      .slice(-14)
      .map((m) => {
        if (!m) return '';
        if (m.type === 'user') return `USER: ${String(m.metadata?.displayPrompt || m.text || '').slice(0, 500)}`;
        if (m.type === 'assistant') {
          const text = Array.isArray(m.content)
            ? m.content.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join(' ')
            : String(m.text || '');
          return `ASSISTANT: ${text.slice(0, 500)}`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');

    if (!recentText.trim()) {
      return { ok: true, candidates: deterministic, source: 'rules' };
    }

    let childId = null;
    try {
      const child = await bridge.createSession({
        directory: projectDir || process.cwd(),
        title: 'Learn Extractor'
      });
      childId = child?.id || null;
      if (!childId) return { ok: true, candidates: deterministic, source: 'rules' };

      const prompt = [
        'Extract up to 3 reusable rules, preferences, or project facts worth remembering from this conversation.',
        'Ignore one-off requests, secrets, API keys, and passwords.',
        'Return ONLY valid JSON array: [{"title":"...","content":"...","scope":"project"|"global","kind":"rule"|"memory"|"skill","reason":"..."}].',
        'If nothing durable is worth saving, return [].',
        '',
        recentText.slice(0, 4500)
      ].join('\n');

      const res = await bridge.sendPromptAndWait({
        sessionID: childId,
        text: prompt,
        model: model || undefined,
        workspaceDir: projectDir || process.cwd(),
        autoFailover: true,
        timeoutMs: 12000,
        isChildSession: true,
        emitSessionUpdates: false,
        allowPaidModels: Boolean(allowPaidModels),
        networkPreference,
        onPermissions: async (sid, perms) => {
          for (const p of perms || []) {
            await bridge.replyPermission?.(sid, p.id, 'reject', 'Learn extractor is strictly read-only.').catch(() => {});
          }
        }
      });

      if (!res?.ok) return { ok: true, candidates: deterministic, source: 'rules' };
      const rawOut = Array.isArray(res.assistant?.content)
        ? res.assistant.content.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n')
        : String(res.assistant?.text || '');
      const jsonMatch = rawOut.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return { ok: true, candidates: deterministic, source: 'rules' };
      const parsed = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(parsed)) return { ok: true, candidates: deterministic, source: 'rules' };

      const existingKeys = new Set(
        this.listLearnings({ projectDir }).map((e) => normalizeContentKey(e.content))
      );
      const merged = [...deterministic];
      const seen = new Set(merged.map((c) => normalizeContentKey(c.content)));
      for (const item of parsed.slice(0, 4)) {
        const content = String(item?.content || '').trim();
        if (!content || content.length < 10 || containsSecretOrToken(content).hasSecret) continue;
        const norm = normalizeContentKey(content);
        if (seen.has(norm) || existingKeys.has(norm)) continue;
        seen.add(norm);
        const cls = classifyLearning({
          text: content,
          projectDir,
          preferredScope: item?.scope,
          preferredKind: item?.kind
        });
        merged.push({
          id: `cand-ai-${merged.length + 1}-${slugify(cls.title, 18)}`,
          title: String(item?.title || cls.title).trim().slice(0, 80),
          content,
          scope: cls.scope,
          kind: cls.kind,
          reason: String(item?.reason || 'Extracted from recent chat').trim().slice(0, 120)
        });
      }
      return { ok: true, candidates: merged.slice(0, 5), source: 'model+rules' };
    } catch {
      return { ok: true, candidates: deterministic, source: 'rules' };
    } finally {
      if (childId && typeof bridge?.deleteSession === 'function') {
        try {
          await bridge.deleteSession(childId);
        } catch {}
      }
    }
  }
}

module.exports = {
  LearnEngine,
  containsSecretOrToken,
  classifyLearning,
  getActiveLearningsForContext,
  DEFAULT_DATA_DIR,
  MEMORY_START_MARKER,
  MEMORY_END_MARKER
};
