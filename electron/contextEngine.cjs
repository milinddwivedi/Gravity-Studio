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
  const seenPaths = new Set();
  const home = os.homedir();

  const pushRuleFile = (fullPath, label, scope, reason, maxChars) => {
    if (!fullPath) return false;
    const normKey = path.resolve(fullPath).toLowerCase();
    if (seenPaths.has(normKey)) return false;
    const content = readTextCapped(fullPath, maxChars);
    if (!content) return false;
    seenPaths.add(normKey);
    sections.push(`[${scope === 'global' ? 'Global Rule' : scope === 'memory' ? 'PROJECT_MEMORY.md' : 'Project Rule'}: ${label}]\n${content}`);
    loadedRules.push({ path: label, scope, reason });
    return true;
  };

  // 1. Global rules (~/.gemini/GEMINI.md, ~/.gemini/AGENTS.md)
  for (const name of ['GEMINI.md', 'AGENTS.md']) {
    pushRuleFile(path.join(home, '.gemini', name), `~/.gemini/${name}`, 'global', 'Always-on global rule', 1800);
  }

  if (!projectDir) {
    return { text: sections.join('\n\n'), loadedRules };
  }

  // 2. Project always-on rules (AGENTS.md, GEMINI.md)
  for (const name of ['AGENTS.md', 'GEMINI.md']) {
    pushRuleFile(path.join(projectDir, name), name, 'project', 'Always-on project rule', 3500);
  }

  // 3. Directory-scoped rules (.agents/rules/*.md and .agent/rules/*.md)
  const promptLower = String(userPrompt || '').toLowerCase();
  for (const folderName of ['.agents', '.agent']) {
    const rulesDir = path.join(projectDir, folderName, 'rules');
    if (!fs.existsSync(rulesDir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(rulesDir, { withFileTypes: true }); } catch {}
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      const fullPath = path.join(rulesDir, entry.name);
      const normKey = path.resolve(fullPath).toLowerCase();
      if (seenPaths.has(normKey)) continue;
      const raw = readTextCapped(fullPath, 2400);
      if (!raw) continue;
      const parsed = parseRuleFrontmatter(raw);
      const matchGlob = parsed.globs.length > 0 && parsed.globs.some((g) => globMatchesAny(g, mentionedFiles));
      const matchDesc = parsed.description && parsed.description.toLowerCase().split(/\W+/).filter((w) => w.length >= 5).some((w) => promptLower.includes(w));
      if (parsed.alwaysApply || matchGlob || matchDesc) {
        seenPaths.add(normKey);
        sections.push(`[Scoped Rule: ${folderName}/rules/${entry.name}]\n${parsed.body}`);
        loadedRules.push({
          path: `${folderName}/rules/${entry.name}`,
          scope: 'project-rule',
          reason: parsed.alwaysApply ? 'alwaysApply' : matchGlob ? 'glob match' : 'topic match'
        });
      }
    }
  }

  // 4. Persistent project memory
  pushRuleFile(path.join(projectDir, 'PROJECT_MEMORY.md'), 'PROJECT_MEMORY.md', 'memory', 'Project memory', 2800);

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

function gatherRelevantContext({ projectDir, userPrompt = '', modelKey = '', files = [], compact = false, effort = 'standard' } = {}) {
  const isLocal = String(modelKey || '').startsWith('ollama/');
  const budget = compact
    ? 3800
    : isLocal
      ? effort === 'deep'
        ? 7500
        : 5500
      : effort === 'deep'
        ? 20000
        : effort === 'quick'
          ? 9000
          : 14000;
  const mentionedFiles = extractMentionedFiles(userPrompt);
  const rules = loadWorkspaceRules(projectDir, { mentionedFiles, userPrompt });

  let rulesBlock = rules.text || '';
  const rulesCap = Math.floor(budget * 0.45);
  if (rulesBlock.length > rulesCap) {
    rulesBlock = rulesBlock.slice(0, rulesCap) + '\n... [rules condensed for model budget]';
  }

  const orderedParts = [];
  if (rulesBlock) {
    orderedParts.push(rulesBlock);
  }
  let usedChars = rulesBlock.length;
  let relevantFiles = [];

  if (projectDir && fs.existsSync(projectDir)) {
    const repo = verifier.getRepoMap(projectDir, 120);
    const repoFiles = repo.files || [];
    relevantFiles = rankRelevantFiles(repoFiles, { mentionedFiles, userPrompt }, compact ? 25 : isLocal ? 30 : 55);
    if (relevantFiles.length > 0 && usedChars < budget - 200) {
      const mapText = `[Workspace Repo Map (${relevantFiles.length} relevant files)]:\n${relevantFiles.join('\n')}`;
      const mapCap = Math.max(0, Math.min(mapText.length, Math.floor((budget - usedChars) * 0.55)));
      if (mapCap > 120) {
        const slicedMap = mapText.length > mapCap ? mapText.slice(0, mapCap) + '\n... [map condensed]' : mapText;
        orderedParts.push(slicedMap);
        usedChars += slicedMap.length + 2;
      }
    }

    // Include bounded excerpts for up to 3 explicitly mentioned safe text files (resolving bare filenames too)
    const excerptParts = [];
    if (!compact && usedChars < budget - 250) {
      for (const mf of mentionedFiles.slice(0, 3)) {
        if (isSensitivePath(mf)) continue;
        let resolvedRel = mf;
        let candidate = path.resolve(projectDir, mf);
        if (!fs.existsSync(candidate)) {
          const mfLower = mf.toLowerCase();
          const match = repoFiles.find((rf) => {
            const norm = String(rf).replace(/\\/g, '/').toLowerCase();
            return norm === mfLower || norm.endsWith('/' + mfLower) || path.basename(norm) === mfLower;
          });
          if (match && !isSensitivePath(match)) {
            resolvedRel = String(match).replace(/\\/g, '/');
            candidate = path.resolve(projectDir, resolvedRel);
          }
        }
        const rel = path.relative(path.resolve(projectDir), candidate);
        if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
        if (!fs.existsSync(candidate)) continue;
        const remain = budget - usedChars - 120;
        if (remain < 200) break;
        const perFileCap = Math.min(isLocal ? 1200 : 2500, remain);
        const snippet = readTextCapped(candidate, perFileCap);
        if (snippet) {
          const block = `--- ${resolvedRel} ---\n${snippet}`;
          excerptParts.push(block);
          usedChars += block.length + 2;
        }
      }
    }
    if (excerptParts.length > 0) {
      orderedParts.push(`[Referenced File Excerpts]:\n${excerptParts.join('\n\n')}`);
    }
  }

  let contextText = orderedParts.length > 0 ? '\n\n' + orderedParts.join('\n\n') : '';
  if (contextText.length > budget) {
    contextText = contextText.slice(0, budget) + '\n... [context condensed for model budget]';
  }

  return {
    contextText,
    rulesText: rulesBlock,
    rulesLoaded: rules.loadedRules,
    relevantFiles,
    mentionedFiles,
    hasAttachments: Array.isArray(files) && files.length > 0
  };
}

function buildCompactContextFromGathered(gathered, maxChars = 3800) {
  if (!gathered) return '';
  const parts = [];
  const rawRules = String(gathered.rulesText || '').trim();
  const files = Array.isArray(gathered.relevantFiles) ? gathered.relevantFiles.slice(0, 25) : [];
  if (rawRules) {
    const ruleCap = 1800;
    if (rawRules.length <= ruleCap) {
      parts.push(rawRules);
    } else {
      // Prioritize workspace/project rules over long global rules so project constraints never get dropped.
      const blocks = rawRules
        .split(/\n{2,}(?=\[(?:Global Rule|Project Rule|Scoped Rule|PROJECT_MEMORY\.md):)/)
        .map((b) => b.trim())
        .filter(Boolean);
      const projectFirst = [
        ...blocks.filter((b) => !b.startsWith('[Global Rule:')),
        ...blocks.filter((b) => b.startsWith('[Global Rule:'))
      ];
      let chosen = '';
      for (const blk of projectFirst) {
        const sep = chosen ? '\n\n' : '';
        if (chosen.length + sep.length + blk.length <= ruleCap) {
          chosen += sep + blk;
        } else {
          const remain = ruleCap - chosen.length - sep.length - 26;
          if (remain > 80) {
            chosen += sep + blk.slice(0, remain) + '\n... [rules condensed]';
          } else if (!chosen) {
            chosen = blk.slice(0, Math.max(80, ruleCap - 26)) + '\n... [rules condensed]';
          }
          break;
        }
      }
      if (chosen) parts.push(chosen);
    }
  }
  if (files.length > 0) {
    parts.push(`[Workspace Repo Map (${files.length} relevant files)]:\n${files.join('\n')}`);
  }
  if (parts.length === 0) return '';
  let out = '\n\n' + parts.join('\n\n');
  if (out.length > maxChars) {
    out = out.slice(0, maxChars) + '\n... [context condensed for model budget]';
  }
  return out;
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

function resolveProgressiveSkills({ store, userPrompt = '', projectDir = '', explicitSkillSlugs = [], autoSkills = true, allSkills = undefined } = {}) {
  const skillPool = Array.isArray(allSkills)
    ? allSkills
    : typeof store?.listSkills === 'function'
      ? store.listSkills(projectDir)
      : [];
  const bySlug = new Map(skillPool.map((s) => [s.slug.toLowerCase(), s]));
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

  // 3. Auto-discovered skills (reusing skillPool to avoid redundant disk scan)
  if (autoSkills && typeof store?.matchAutoSkills === 'function') {
    const matched = store.matchAutoSkills(userPrompt, projectDir, 2, skillPool);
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

function buildProgressiveSkillContext(skills, allSkills = [], userPrompt = '') {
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

  // Relevance-ranked progressive-disclosure index of up to 8 non-loaded skills (capped at 1,100 chars)
  const promptTokens = String(userPrompt || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
  const indexCandidates = (Array.isArray(allSkills) ? allSkills : [])
    .filter(
      (s) =>
        s &&
        (s.scope === 'project' || s.scope === 'global' || s.scope === 'antigravity') &&
        !loadedSlugs.has(String(s.slug || '').toLowerCase())
    )
    .map((s) => {
      const hay = `${s.slug || ''} ${s.name || ''} ${s.description || ''}`.toLowerCase();
      let rel = s.scope === 'project' ? 3 : s.scope === 'global' ? 2 : 1;
      for (const tok of promptTokens) {
        if (hay.includes(tok)) rel += 4;
      }
      return { s, rel };
    })
    .sort((a, b) => b.rel - a.rel)
    .slice(0, 8)
    .map((x) => x.s);
  if (indexCandidates.length > 0) {
    let idxBody = indexCandidates
      .map((s) => `- /${s.slug}: ${String(s.description || '').replace(/\s+/g, ' ').slice(0, 90)}`)
      .join('\n');
    if (idxBody.length > 1100) idxBody = idxBody.slice(0, 1100) + '\n...';
    blocks.push(
      '[Available Project/Studio Skills Index — mention or read SKILL.md only if relevant]:\n' +
      idxBody
    );
  }

  return blocks.length > 0 ? '\n\n' + blocks.join('\n\n') : '';
}

module.exports = {
  loadWorkspaceRules,
  extractMentionedFiles,
  rankRelevantFiles,
  gatherRelevantContext,
  buildCompactContextFromGathered,
  resolveProgressiveSkills,
  buildProgressiveSkillContext,
  listSkillSupportingFiles
};
