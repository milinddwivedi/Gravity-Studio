'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isSensitivePath } = require('./permissionPolicy.cjs');
const verifier = require('./verifier.cjs');

function readTextCapped(filePath, maxChars) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 256 * 1024) return '';
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return '';
    return raw.length > maxChars ? raw.slice(0, maxChars) + '\n... [truncated]' : raw;
  } catch {
    return '';
  }
}

function parseRuleFrontmatter(raw) {
  const m = String(raw || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { alwaysApply: true, globs: [], description: '', body: String(raw || '').trim() };
  const fm = m[1];
  const body = m[2].trim();
  const alwaysApply = /alwaysApply:\s*true/i.test(fm) || !/(?:globs:|description:|trigger:\s*(?:glob|model_decision))/i.test(fm);
  const globMatch = fm.match(/^globs?:\s*(.+)$/im);
  const globs = globMatch
    ? globMatch[1].split(',').map((s) => s.trim().replace(/^["'[\]]+|["'[\]]+$/g, '')).filter(Boolean)
    : [];
  const descMatch = fm.match(/^description:\s*(.+)$/im);
  const description = descMatch ? descMatch[1].trim().replace(/^["']|["']$/g, '') : '';
  return { alwaysApply, globs, description, body };
}

function globMatchesAny(glob, filePaths) {
  if (!glob || !filePaths.length) return false;
  const rx = new RegExp(
    '^' + String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$',
    'i'
  );
  return filePaths.some((fp) => rx.test(fp.replace(/\\/g, '/')));
}

function loadWorkspaceRules(projectDir, { mentionedFiles = [], userPrompt = '' } = {}) {
  const sections = [];
  const loadedRules = [];
  const home = os.homedir();

  // 1. Global rules (~/.gemini/GEMINI.md, ~/.gemini/AGENTS.md)
  for (const name of ['GEMINI.md', 'AGENTS.md']) {
    const p = path.join(home, '.gemini', name);
    const content = readTextCapped(p, 1800);
    if (content) {
      sections.push(`[Global Rule: ~/.gemini/${name}]\n${content}`);
      loadedRules.push({ path: `~/.gemini/${name}`, scope: 'global', reason: 'Always-on global rule' });
    }
  }

  if (!projectDir) {
    return { text: sections.join('\n\n'), loadedRules };
  }

  // 2. Project always-on rules (AGENTS.md, GEMINI.md)
  for (const name of ['AGENTS.md', 'GEMINI.md']) {
    const p = path.join(projectDir, name);
    const content = readTextCapped(p, 3500);
    if (content) {
      sections.push(`[Project Rule: ${name}]\n${content}`);
      loadedRules.push({ path: name, scope: 'project', reason: 'Always-on project rule' });
    }
  }

  // 3. Directory-scoped rules (.agents/rules/*.md)
  const rulesDir = path.join(projectDir, '.agents', 'rules');
  if (fs.existsSync(rulesDir)) {
    let entries = [];
    try { entries = fs.readdirSync(rulesDir, { withFileTypes: true }); } catch {}
    const promptLower = String(userPrompt || '').toLowerCase();
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      const fullPath = path.join(rulesDir, entry.name);
      const raw = readTextCapped(fullPath, 2400);
      if (!raw) continue;
      const parsed = parseRuleFrontmatter(raw);
      const matchGlob = parsed.globs.length > 0 && parsed.globs.some((g) => globMatchesAny(g, mentionedFiles));
      const matchDesc = parsed.description && parsed.description.toLowerCase().split(/\W+/).filter((w) => w.length >= 5).some((w) => promptLower.includes(w));
      if (parsed.alwaysApply || matchGlob || matchDesc) {
        sections.push(`[Scoped Rule: .agents/rules/${entry.name}]\n${parsed.body}`);
        loadedRules.push({
          path: `.agents/rules/${entry.name}`,
          scope: 'project-rule',
          reason: parsed.alwaysApply ? 'alwaysApply' : matchGlob ? 'glob match' : 'topic match'
        });
      }
    }
  }

  // 4. Persistent project memory
  const memContent = readTextCapped(path.join(projectDir, 'PROJECT_MEMORY.md'), 2800);
  if (memContent) {
    sections.push(`[PROJECT_MEMORY.md]\n${memContent}`);
    loadedRules.push({ path: 'PROJECT_MEMORY.md', scope: 'memory', reason: 'Project memory' });
  }

  return { text: sections.join('\n\n'), loadedRules };
}

function extractMentionedFiles(userPrompt) {
  const raw = String(userPrompt || '');
  const found = new Set();
  const atRx = /@([A-Za-z0-9._\-/\\]+\.[A-Za-z0-9]+)/g;
  let m;
  while ((m = atRx.exec(raw)) !== null) {
    found.add(m[1].replace(/\\/g, '/').replace(/^\.\//, ''));
  }
  const bareRx = /\b((?:src|electron|scripts|test|tests|app|components|pages|lib|docs)\/[A-Za-z0-9._\-/]+\.[A-Za-z0-9]+|[A-Za-z0-9._-]+\.(?:tsx?|jsx?|cjs|mjs|css|html|json|md|py))\b/g;
  while ((m = bareRx.exec(raw)) !== null) {
    found.add(m[1].replace(/\\/g, '/').replace(/^\.\//, ''));
  }
  return Array.from(found).slice(0, 12);
}

function rankRelevantFiles(allFiles, { mentionedFiles = [], userPrompt = '' } = {}, limit = 50) {
  const tokens = String(userPrompt || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  const mentionLower = mentionedFiles.map((f) => f.toLowerCase());

  const scored = (allFiles || []).map((rel) => {
    const clean = String(rel).replace(/\\/g, '/');
    const lower = clean.toLowerCase();
    const base = path.basename(lower);
    let score = 0;
    if (mentionLower.some((mf) => lower === mf || lower.endsWith('/' + mf) || base === mf)) score += 100;
    for (const tok of tokens) {
      if (base.includes(tok)) score += 15;
      else if (lower.includes(tok)) score += 6;
    }
    if (/^(?:package\.json|readme\.md|agents\.md|gemini\.md|index\.html)$/.test(base)) score += 8;
    return { path: clean, score };
  });

  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return scored.slice(0, limit).map((s) => s.path);
}

function gatherRelevantContext({ projectDir, userPrompt = '', modelKey = '', files = [], compact = false } = {}) {
  const isLocal = String(modelKey || '').startsWith('ollama/');
  const budget = compact ? 3800 : isLocal ? 5500 : 14000;
  const mentionedFiles = extractMentionedFiles(userPrompt);
  const rules = loadWorkspaceRules(projectDir, { mentionedFiles, userPrompt });

  const parts = [];
  let relevantFiles = [];

  if (projectDir && fs.existsSync(projectDir)) {
    const repo = verifier.getRepoMap(projectDir, 120);
    relevantFiles = rankRelevantFiles(repo.files || [], { mentionedFiles, userPrompt }, compact ? 25 : isLocal ? 30 : 55);
    if (relevantFiles.length > 0) {
      parts.push(`[Workspace Repo Map (${relevantFiles.length} relevant files)]:\n${relevantFiles.join('\n')}`);
    }

    // Include bounded excerpts for up to 3 explicitly mentioned safe text files (skipped in compact child prompts)
    const excerptParts = [];
    if (!compact) {
      for (const mf of mentionedFiles.slice(0, 3)) {
        if (isSensitivePath(mf)) continue;
        const candidate = path.resolve(projectDir, mf);
        const rel = path.relative(path.resolve(projectDir), candidate);
        if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
        if (!fs.existsSync(candidate)) continue;
        const snippet = readTextCapped(candidate, isLocal ? 1200 : 2500);
        if (snippet) {
          excerptParts.push(`--- ${mf} ---\n${snippet}`);
        }
      }
    }
    if (excerptParts.length > 0) {
      parts.push(`[Referenced File Excerpts]:\n${excerptParts.join('\n\n')}`);
    }
  }

  if (rules.text) {
    parts.push(rules.text);
  }

  let contextText = parts.length > 0 ? '\n\n' + parts.join('\n\n') : '';
  if (contextText.length > budget) {
    contextText = contextText.slice(0, budget) + '\n... [context condensed for model budget]';
  }

  return {
    contextText,
    rulesLoaded: rules.loadedRules,
    relevantFiles,
    mentionedFiles,
    hasAttachments: Array.isArray(files) && files.length > 0
  };
}

function listSkillSupportingFiles(skillFilePath) {
  if (!skillFilePath || String(skillFilePath).startsWith('skill://')) return [];
  const dir = path.dirname(skillFilePath);
  const found = [];
  for (const sub of ['references', 'scripts', 'templates', 'examples']) {
    const subDir = path.join(dir, sub);
    if (!fs.existsSync(subDir)) continue;
    try {
      for (const entry of fs.readdirSync(subDir, { withFileTypes: true })) {
        if (entry.isFile()) found.push(`${sub}/${entry.name}`);
      }
    } catch {}
  }
  return found.slice(0, 12);
}

function resolveProgressiveSkills({ store, userPrompt = '', projectDir = '', explicitSkillSlugs = [], autoSkills = true } = {}) {
  const allSkills = typeof store?.listSkills === 'function' ? store.listSkills(projectDir) : [];
  const bySlug = new Map(allSkills.map((s) => [s.slug.toLowerCase(), s]));
  const selected = [];
  const seen = new Set();

  // 1. Explicitly attached skill chips
  for (const slug of explicitSkillSlugs || []) {
    const sk = bySlug.get(String(slug || '').toLowerCase());
    if (sk && !seen.has(sk.slug)) {
      seen.add(sk.slug);
      selected.push({
        ...sk,
        supportingFiles: listSkillSupportingFiles(sk.filePath),
        instructions: String(sk.instructions || '').slice(0, 4500),
        autoMatched: false
      });
    }
  }

  // 2. Explicit /<skill-slug> mention in prompt
  const slashRx = /(?:^|\s)\/([a-z0-9][a-z0-9-_]{2,40})\b/gi;
  let m;
  while ((m = slashRx.exec(String(userPrompt || ''))) !== null) {
    const sk = bySlug.get(m[1].toLowerCase());
    if (sk && !seen.has(sk.slug)) {
      seen.add(sk.slug);
      selected.push({
        ...sk,
        supportingFiles: listSkillSupportingFiles(sk.filePath),
        instructions: String(sk.instructions || '').slice(0, 4500),
        autoMatched: false
      });
    }
  }

  // 3. Auto-discovered skills
  if (autoSkills && typeof store?.matchAutoSkills === 'function') {
    const matched = store.matchAutoSkills(userPrompt, projectDir, 2);
    for (const sk of matched || []) {
      if (!seen.has(sk.slug)) {
        seen.add(sk.slug);
        selected.push({
          ...sk,
          supportingFiles: listSkillSupportingFiles(sk.filePath),
          autoMatched: true
        });
      }
    }
  }

  return selected;
}

function buildProgressiveSkillContext(skills, allSkills = []) {
  const loadedList = Array.isArray(skills) ? skills : [];
  const loadedSlugs = new Set(loadedList.map((s) => String(s.slug || '').toLowerCase()));
  const blocks = [];

  if (loadedList.length > 0) {
    blocks.push(
      '[Active In-Work Skills — internal guidance to execute automatically]:\n' +
      loadedList
        .map((s) => {
          const refs =
            Array.isArray(s.supportingFiles) && s.supportingFiles.length > 0
              ? s.supportingFiles
              : listSkillSupportingFiles(s.filePath);
          const extra =
            refs.length > 0
              ? `\nSupporting files in skill folder (read on demand if needed): ${refs.join(', ')}`
              : '';
          return `### Skill: ${s.name} (${s.slug})${extra}\n${String(s.instructions || '').slice(0, 4500)}`;
        })
        .join('\n\n')
    );
  }

  // Lightweight progressive-disclosure index of up to 6 non-loaded project/global skills
  const indexCandidates = (Array.isArray(allSkills) ? allSkills : [])
    .filter((s) => s && (s.scope === 'project' || s.scope === 'global') && !loadedSlugs.has(String(s.slug || '').toLowerCase()))
    .slice(0, 6);
  if (indexCandidates.length > 0) {
    blocks.push(
      '[Available Project/Studio Skills Index — mention or read SKILL.md only if relevant]:\n' +
      indexCandidates
        .map((s) => `- /${s.slug}: ${String(s.description || '').replace(/\s+/g, ' ').slice(0, 90)}`)
        .join('\n')
    );
  }

  return blocks.length > 0 ? '\n\n' + blocks.join('\n\n') : '';
}

module.exports = {
  loadWorkspaceRules,
  extractMentionedFiles,
  rankRelevantFiles,
  gatherRelevantContext,
  resolveProgressiveSkills,
  buildProgressiveSkillContext,
  listSkillSupportingFiles
};
