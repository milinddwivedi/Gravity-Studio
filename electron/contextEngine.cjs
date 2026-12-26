'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isSensitivePath } = require('./permissionPolicy.cjs');
const verifier = require('./verifier.cjs');
const { getAutoSkillCap, isVideoTaskSignal } = require('./agentRouter.cjs');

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

function loadWorkspaceRules(projectDir, { additionalWorkspaces = [], mentionedFiles = [], userPrompt = '', learnDataDir } = {}) {
  const sections = [];
  const loadedRules = [];
  const seenPaths = new Set();
  const home = os.homedir();
  const extraWs = (Array.isArray(additionalWorkspaces) ? additionalWorkspaces : []).filter(
    (w) => w && w.path && path.resolve(w.path).toLowerCase() !== path.resolve(projectDir || '').toLowerCase()
  );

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

  // 1b. Gravity Studio /learn global entries (never double-injected into unrelated files)
  let learned = null;
  try {
    const { getActiveLearningsForContext } = require('./learnEngine.cjs');
    const allDirs = [projectDir, ...extraWs.map((w) => w.path)].filter(Boolean);
    learned = getActiveLearningsForContext(allDirs, learnDataDir ? { dataDir: learnDataDir } : {});
  } catch {}
  if (learned && learned.globalText) {
    sections.push(`[Learned Global Rules & Memory]\n${learned.globalText}`);
    loadedRules.push({ path: 'learned:global', scope: 'global', reason: 'Saved via /learn' });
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

  // 4b. Additional attached workspace rules & memory (scoped clearly with workspace name + access)
  for (const ws of extraWs.slice(0, 4)) {
    const wsName = ws.name || path.basename(ws.path);
    const wsAccess = ws.access === 'read-only' ? 'read-only' : 'read-write';
    const wsParts = [];
    for (const fname of ['AGENTS.md', 'GEMINI.md', 'PROJECT_MEMORY.md']) {
      const fp = path.join(ws.path, fname);
      const normKey = path.resolve(fp).toLowerCase();
      if (seenPaths.has(normKey)) continue;
      const content = readTextCapped(fp, 1400);
      if (!content) continue;
      seenPaths.add(normKey);
      wsParts.push(`### ${fname}\n${content}`);
      loadedRules.push({ path: `${wsName}/${fname}`, scope: 'project-rule', reason: `Attached workspace (${wsAccess})` });
    }
    if (wsParts.length > 0) {
      sections.push(`<workspace_rules workspace="${wsName}" path="${ws.path}" access="${wsAccess}">\n${wsParts.join('\n\n')}\n</workspace_rules>`);
    }
  }

  // 5. Fallback /learn project entries not already mirrored into seenPaths (zero double-injection!)
  if (learned && Array.isArray(learned.projectRules) && learned.projectRules.length > 0) {
    const unmirrored = learned.projectRules.filter(
      (entry) => !entry.mirrorPath || !seenPaths.has(path.resolve(entry.mirrorPath).toLowerCase())
    );
    if (unmirrored.length > 0) {
      const lines = [];
      let len = 0;
      for (const item of unmirrored) {
        const line = `- **${item.title}** (${item.kind === 'memory' ? 'Memory' : 'Rule'}): ${String(item.content).trim()}`;
        if (len + line.length + 1 > 1200) break;
        lines.push(line);
        len += line.length + 1;
      }
      if (lines.length > 0) {
        sections.push(`[Learned Project Rules & Memory]\n${lines.join('\n')}`);
        loadedRules.push({ path: 'learned:project', scope: 'project-rule', reason: 'Saved via /learn' });
      }
    }
  }

  return { text: sections.join('\n\n'), loadedRules };
}

const LIBRARY_OR_PRODUCT_DOT_NAMES = new Set([
  'three.js', 'next.js', 'node.js', 'react.js', 'vue.js', 'nuxt.js',
  'express.js', 'chart.js', 'd3.js', 'gsap.js', 'babylon.js', 'p5.js',
  'anime.js', 'reveal.js', 'tone.js', 'electron.js', 'pixi.js', 'fabric.js',
  'konva.js', 'svelte.js', 'alpine.js', 'solid.js', 'ember.js', 'backbone.js',
  'angular.js', 'socket.io', 'remotion.dev', 'ffmpeg.org', 'blender.org'
]);

function extractMentionedFiles(userPrompt) {
  const raw = String(userPrompt || '');
  const found = new Set();
  const atRx = /@([A-Za-z0-9._\-/\\]+\.[A-Za-z0-9]+)/g;
  let m;
  while ((m = atRx.exec(raw)) !== null) {
    const clean = m[1].replace(/\\/g, '/').replace(/^\.\//, '');
    if (!LIBRARY_OR_PRODUCT_DOT_NAMES.has(clean.toLowerCase())) {
      found.add(clean);
    }
  }
  const bareRx = /\b((?:src|electron|scripts|test|tests|app|components|pages|lib|docs)\/[A-Za-z0-9._\-/]+\.[A-Za-z0-9]+|[A-Za-z0-9._-]+\.(?:tsx?|jsx?|cjs|mjs|css|html|json|md|py|mp4|mov|webm|otio(?:\.json)?|cube|srt|blend|glb))\b/gi;
  while ((m = bareRx.exec(raw)) !== null) {
    const idx = m.index || 0;
    const prefix = raw.slice(Math.max(0, idx - 12), idx);
    if (/https?:\/\/\S*$/i.test(prefix)) continue;
    const clean = m[1].replace(/\\/g, '/').replace(/^\.\//, '');
    if (LIBRARY_OR_PRODUCT_DOT_NAMES.has(clean.toLowerCase())) continue;
    found.add(clean);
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

function gatherRelevantContext({ projectDir, additionalWorkspaces = [], userPrompt = '', modelKey = '', files = [], compact = false, effort = 'standard' } = {}) {
  const isLocal = String(modelKey || '').startsWith('ollama/');
  const extraWs = (Array.isArray(additionalWorkspaces) ? additionalWorkspaces : []).filter(
    (w) => w && w.path && path.resolve(w.path).toLowerCase() !== path.resolve(projectDir || '').toLowerCase()
  );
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
  const rules = loadWorkspaceRules(projectDir, { additionalWorkspaces: extraWs, mentionedFiles, userPrompt });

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

  // Additional attached project workspaces: repo maps + @ProjectName/path mentions
  for (const ws of extraWs.slice(0, 4)) {
    if (!ws?.path || !fs.existsSync(ws.path) || usedChars >= budget - 200) continue;
    const wsName = ws.name || path.basename(ws.path);
    const wsAccess = ws.access === 'read-only' ? 'READ-ONLY' : 'READ-WRITE';
    const wsRepo = verifier.getRepoMap(ws.path, 45);
    const wsFiles = wsRepo.files || [];
    const rankedWs = rankRelevantFiles(wsFiles, { mentionedFiles, userPrompt }, compact ? 12 : 25);
    if (rankedWs.length > 0) {
      const block = `[Attached Workspace Repo Map — ${wsName} (${wsAccess}) · ${ws.path}]:\n${rankedWs.join('\n')}`;
      const cap = Math.max(0, Math.min(block.length, Math.floor((budget - usedChars) * 0.45)));
      if (cap > 120) {
        const sliced = block.length > cap ? block.slice(0, cap) + '\n... [map condensed]' : block;
        orderedParts.push(sliced);
        usedChars += sliced.length + 2;
      }
    }
    if (!compact && usedChars < budget - 250) {
      for (const mf of mentionedFiles.slice(0, 4)) {
        const prefix = `${wsName.toLowerCase()}/`;
        const cleanMf = mf.replace(/\\/g, '/');
        const stripped = cleanMf.toLowerCase().startsWith(prefix) ? cleanMf.slice(prefix.length) : cleanMf;
        if (isSensitivePath(stripped)) continue;
        const cand = path.resolve(ws.path, stripped);
        const rel = path.relative(path.resolve(ws.path), cand);
        if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(cand)) continue;
        const remain = budget - usedChars - 120;
        if (remain < 200) break;
        const snippet = readTextCapped(cand, Math.min(1800, remain));
        if (snippet) {
          const blk = `[Referenced File — ${wsName}/${rel.replace(/\\/g, '/')} (${wsAccess})]\n${snippet}`;
          orderedParts.push(blk);
          usedChars += blk.length + 2;
        }
      }
    }
  }

  // Rich @rule:<name>, @mcp:<name> context mentions
  const ruleMentions = Array.from(String(userPrompt || '').matchAll(/@rule:([A-Za-z0-9._-]+)/gi)).map((m) => m[1]);
  if (ruleMentions.length > 0 && projectDir && usedChars < budget - 160) {
    const rParts = [];
    for (const rn of ruleMentions.slice(0, 3)) {
      const candidates = [
        path.join(projectDir, rn),
        path.join(projectDir, '.agents', 'rules', rn.endsWith('.md') ? rn : `${rn}.md`),
        path.join(projectDir, '.agent', 'rules', rn.endsWith('.md') ? rn : `${rn}.md`)
      ];
      for (const c of candidates) {
        if (fs.existsSync(c) && !isSensitivePath(c)) {
          const txt = readTextCapped(c, Math.min(1800, budget - usedChars - 100));
          if (txt) {
            rParts.push(`--- @rule:${rn} ---\n${txt}`);
            usedChars += txt.length + 20;
            break;
          }
        }
      }
    }
    if (rParts.length > 0) orderedParts.push(`[Explicitly Mentioned Rules]:\n${rParts.join('\n\n')}`);
  }

  let contextText = orderedParts.length > 0 ? '\n\n' + orderedParts.join('\n\n') : '';
  if (contextText.length > budget) {
    contextText = contextText.slice(0, budget) + '\n... [context condensed for model budget]';
  }

  const workspaceAgents = discoverWorkspaceAgents(projectDir, {
    userPrompt,
    mentionedFiles,
    additionalWorkspaces: extraWs
  });
  const mcpConfig = inspectWorkspaceMcpConfig(projectDir, {
    userPrompt,
    mentionedFiles
  });

  return {
    contextText,
    rulesText: rulesBlock,
    rulesLoaded: rules.loadedRules,
    relevantFiles,
    mentionedFiles,
    hasAttachments: Array.isArray(files) && files.length > 0,
    workspaceAgents,
    mcpConfig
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

function resolveProgressiveSkills({
  store,
  userPrompt = '',
  projectDir = '',
  explicitSkillSlugs = [],
  autoSkills = true,
  allSkills = undefined,
  isVideoTask = undefined,
  maxAutoSkills = undefined,
  attachedFileKinds = [],
  mentionedFiles = [],
  agentId = ''
} = {}) {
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

  // 3. Auto-discovered skills (reusing skillPool to avoid redundant disk scan; up to 4 on video tasks, 2 elsewhere)
  if (autoSkills && typeof store?.matchAutoSkills === 'function') {
    const autoCap =
      typeof maxAutoSkills === 'number' && maxAutoSkills > 0
        ? maxAutoSkills
        : getAutoSkillCap(userPrompt, {
            projectDir,
            isVideoTask,
            attachedFileKinds,
            mentionedFiles,
            agentId
          });
    const matched = store.matchAutoSkills(userPrompt, projectDir, autoCap, skillPool);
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
        (s.scope === 'project' || s.scope === 'studio' || s.scope === 'global' || s.scope === 'antigravity') &&
        !loadedSlugs.has(String(s.slug || '').toLowerCase())
    )
    .map((s) => {
      const hay = `${s.slug || ''} ${s.name || ''} ${s.description || ''}`.toLowerCase();
      let rel = s.scope === 'project' ? 3 : s.scope === 'studio' ? 2.5 : s.scope === 'global' ? 2 : 1;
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

const BUILT_IN_VIDEO_DIRECTOR_FALLBACK = Object.freeze({
  id: 'video-director',
  name: 'Video Creator & Editor',
  description: 'Multi-engine local video studio director (Remotion, HyperFrames, Blender 3D, Manim, Three.js, PySceneDetect, FFmpeg) with profile-aware QA.',
  tagline: 'Multi-engine local video studio director (Remotion, HyperFrames, Blender 3D, Manim, Three.js, PySceneDetect, FFmpeg) with profile-aware QA.',
  icon: 'film',
  recommendedModel: 'auto',
  modelTier: 'balanced',
  prompt:
    'You are Gravity Studio’s Lead Video Producer & Director. Use the local Video Production Studio stack (`scripts/studio_engine.py`, Remotion, HyperFrames, Blender 5.3.1, Three.js WebGL, Manim 0.22.1, PySceneDetect, FFmpeg, and `gravity-tools` video MCP tools). Apply the requested brand kit (`brands/`) and export/QA profile (`resources/presets/qa-profiles.json`), NEVER overwrite source clips or write outside authorized workspaces, and verify every deliverable through profile-aware QA before reporting verified metrics.',
  systemPrompt:
    'You are Gravity Studio’s Lead Video Producer & Director. Use the local Video Production Studio stack (`scripts/studio_engine.py`, Remotion, HyperFrames, Blender 5.3.1, Three.js WebGL, Manim 0.22.1, PySceneDetect, FFmpeg, and `gravity-tools` video MCP tools). Apply the requested brand kit (`brands/`) and export/QA profile (`resources/presets/qa-profiles.json`), NEVER overwrite source clips or write outside authorized workspaces, and verify every deliverable through profile-aware QA before reporting verified metrics.',
  skills: ['creative-director', 'video-qa'],
  tools: ['video_brief', 'video_create', 'video_edit', 'video_qa'],
  handoffTo: [],
  readOnly: true,
  scope: 'builtin',
  sourceLabel: 'Built-in Fallback'
});

function resolveStudioDirSafe(projectDir = '', registeredDirs = []) {
  try {
    const videoEngine = require('./videoEngine.cjs');
    if (videoEngine && typeof videoEngine.resolveStudioDir === 'function') {
      const resolved = videoEngine.resolveStudioDir(projectDir, registeredDirs);
      if (resolved) return path.resolve(resolved);
    }
  } catch {}
  const fallback = process.env.GRAVITY_VIDEO_STUDIO_DIR || 'M:\\VIDEO PRODUCTION STUDIO';
  try {
    if (fallback && fs.existsSync(fallback)) return path.resolve(fallback);
  } catch {}
  return '';
}

function isStudioDirectory(dirPath, studioDir = '') {
  if (!dirPath) return false;
  try {
    const abs = path.resolve(String(dirPath));
    if (studioDir && abs.toLowerCase() === path.resolve(studioDir).toLowerCase()) {
      return true;
    }
    return fs.existsSync(path.join(abs, 'scripts', 'studio_engine.py'));
  } catch {
    return false;
  }
}

function parseYamlStringList(frontmatter, key) {
  const inlineRx = new RegExp(`^${key}:\\s*\\[(.*?)\\]\\s*$`, 'im');
  const inlineMatch = frontmatter.match(inlineRx);
  if (inlineMatch) {
    return inlineMatch[1]
      .split(',')
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  const blockRx = new RegExp(`^${key}:\\s*\\r?\\n((?:[ \\t]+-\\s+.+\\r?\\n?)+)`, 'im');
  const blockMatch = frontmatter.match(blockRx);
  if (blockMatch) {
    return blockMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^[ \t]+-\s+/, '').trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  return [];
}

function titleCaseSlug(slug) {
  return String(slug || '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (/^(?:3d|2d|qa|vfx|sfx|ai|ui|ux|mcp)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

function parseWorkspaceAgentMarkdown(filePath, { scope = 'project', readOnly = false, sourceLabel = '', relativePath = '' } = {}) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const fileSlug = path.basename(filePath, path.extname(filePath))
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'workspace-agent';

  let id = fileSlug;
  let name = titleCaseSlug(fileSlug);
  let description = '';
  let modelTier = 'balanced';
  let recommendedModel = 'auto';
  let icon = scope === 'studio' ? 'film' : 'bot';
  let skills = [];
  let tools = [];
  let handoffTo = [];
  let whenToUse = '';
  let notFor = '';
  let body = raw.trim();

  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2].trim();
    const readScalar = (k) => {
      const m = fm.match(new RegExp(`^${k}:\\s*([^\\r\\n]+)`, 'im'));
      if (!m) return '';
      const val = m[1].trim().replace(/^["']|["']$/g, '');
      if (val === '>' || val === '>-' || val === '|' || val === '|-') {
        const blk = fm.match(new RegExp(`^${k}:\\s*[>|]-?\\r?\\n((?:[ \\t]+.+\\r?\\n?)+)`, 'im'));
        return blk ? blk[1].replace(/\s+/g, ' ').trim() : '';
      }
      return val;
    };
    const fmId = readScalar('id');
    const fmName = readScalar('name');
    const fmDesc = readScalar('description') || readScalar('tagline');
    const fmTier = readScalar('model_tier') || readScalar('modelTier');
    const fmModel = readScalar('recommendedModel') || readScalar('recommended_model');
    const fmIcon = readScalar('icon');
    const fmWhen = readScalar('whenToUse') || readScalar('when_to_use');
    const fmNot = readScalar('notFor') || readScalar('not_for');

    if (fmId) id = fmId.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || fileSlug;
    if (fmName) name = fmName;
    if (fmDesc) description = fmDesc;
    if (fmTier) modelTier = fmTier;
    if (fmModel) recommendedModel = fmModel;
    if (fmIcon) icon = fmIcon;
    if (fmWhen) whenToUse = fmWhen;
    if (fmNot) notFor = fmNot;
    skills = parseYamlStringList(fm, 'skills');
    tools = parseYamlStringList(fm, 'tools');
    handoffTo = parseYamlStringList(fm, 'handoff_to');
    if (handoffTo.length === 0) handoffTo = parseYamlStringList(fm, 'handoffTo');
  }

  if (!description && body) {
    const firstLine = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('```'));
    if (firstLine) description = firstLine.slice(0, 220);
  }

  const promptText = body.length > 6000 ? body.slice(0, 6000) + '\n... [truncated]' : body;
  return {
    id,
    name,
    description,
    tagline: description,
    prompt: promptText,
    systemPrompt: promptText,
    icon,
    recommendedModel,
    modelTier,
    skills,
    tools,
    handoffTo,
    ...(whenToUse ? { whenToUse } : {}),
    ...(notFor ? { notFor } : {}),
    readOnly: Boolean(readOnly),
    scope,
    sourceLabel: sourceLabel || (scope === 'studio' ? 'Video Studio' : 'Project'),
    path: relativePath || `.agents/agents/${path.basename(filePath)}`,
    filePath
  };
}

function discoverWorkspaceAgents(projectDir, opts = {}) {
  const out = [];
  const seenIds = new Set();
  const extraDirs = (Array.isArray(opts.additionalWorkspaces) ? opts.additionalWorkspaces : [])
    .map((w) => (typeof w === 'string' ? w : w?.path))
    .filter(Boolean);
  const regDirs = [
    ...(Array.isArray(opts.registeredProjectDirs) ? opts.registeredProjectDirs : []),
    ...extraDirs
  ];
  const studioDir = resolveStudioDirSafe(projectDir, regDirs);
  const isStudioActive = isStudioDirectory(projectDir, studioDir);
  const hasVideoSignal =
    opts.isVideoTask === true ||
    opts.includeStudio === true ||
    opts.includeStudioAgents === true ||
    (opts.isVideoTask !== false &&
      Boolean(opts.userPrompt || (Array.isArray(opts.attachedFileKinds) && opts.attachedFileKinds.length > 0)) &&
      isVideoTaskSignal(opts.userPrompt || '', {
        projectDir,
        attachedFileKinds: opts.attachedFileKinds,
        mentionedFiles: opts.mentionedFiles
      }));
  const wantsStudioAgents = isStudioActive || hasVideoSignal;

  const scanAgentsRoot = (rootDir, scope, readOnly, sourceLabel) => {
    if (!rootDir) return;
    for (const folder of ['.agents', '.agent']) {
      const dir = path.join(rootDir, folder, 'agents');
      if (!fs.existsSync(dir)) continue;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'))
          .sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          try {
            const parsed = parseWorkspaceAgentMarkdown(fullPath, {
              scope,
              readOnly,
              sourceLabel,
              relativePath: `${folder}/agents/${entry.name}`
            });
            if (seenIds.has(parsed.id)) continue;
            seenIds.add(parsed.id);
            out.push(parsed);
          } catch {}
        }
      } catch {}
    }
  };

  if (projectDir) {
    scanAgentsRoot(projectDir, 'project', false, isStudioActive ? 'Video Studio' : 'Project');
  }

  if (wantsStudioAgents && studioDir && !isStudioActive) {
    scanAgentsRoot(studioDir, 'studio', true, 'Video Studio');
  }

  // Ensure built-in video-director fallback always exists when VPS/video context is active
  if (wantsStudioAgents && !seenIds.has('video-director')) {
    seenIds.add('video-director');
    out.push({ ...BUILT_IN_VIDEO_DIRECTOR_FALLBACK });
  }

  return out;
}

function inspectWorkspaceMcpConfig(projectDir, opts = {}) {
  const candidates = [];
  const serverNameSet = new Set();
  const servers = [];
  let primaryPath = '';
  let parseError = false;

  const inspectRoot = (rootDir, scope) => {
    if (!rootDir) return;
    for (const rel of [
      path.join('.agents', 'mcp_config.json'),
      path.join('.agent', 'mcp_config.json'),
      '.mcp.json'
    ]) {
      const cfgPath = path.join(rootDir, rel);
      if (!fs.existsSync(cfgPath)) continue;
      const normRel = rel.replace(/\\/g, '/');
      if (!primaryPath) primaryPath = normRel;
      candidates.push({ scope, path: normRel, filePath: cfgPath });
      try {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const serversObj = parsed?.mcpServers || parsed?.mcp?.servers || {};
        if (serversObj && typeof serversObj === 'object') {
          for (const [name, cfg] of Object.entries(serversObj)) {
            if (!name || serverNameSet.has(name)) continue;
            serverNameSet.add(name);
            servers.push({
              name,
              scope,
              command: typeof cfg?.command === 'string' ? cfg.command : undefined,
              url: typeof cfg?.url === 'string' ? cfg.url : undefined
            });
          }
        }
      } catch {
        parseError = true;
      }
      break;
    }
  };

  if (projectDir) {
    inspectRoot(projectDir, 'project');
  }

  const studioDir = resolveStudioDirSafe(projectDir, opts.registeredProjectDirs || []);
  const isStudioActive = isStudioDirectory(projectDir, studioDir);
  const studioAvailable = Boolean(studioDir && isStudioDirectory(studioDir, studioDir));
  const includeStudioMcp =
    isStudioActive ||
    opts.includeStudio === true ||
    opts.isVideoTask === true ||
    (opts.isVideoTask !== false &&
      Boolean(opts.userPrompt) &&
      isVideoTaskSignal(opts.userPrompt, { projectDir, mentionedFiles: opts.mentionedFiles }));

  if (includeStudioMcp && studioDir && !isStudioActive) {
    inspectRoot(studioDir, 'studio');
  }

  const serverNames = Array.from(serverNameSet);
  const recommendedServers = studioAvailable && includeStudioMcp ? ['gravity-tools'] : [];

  const result = {
    exists: candidates.length > 0,
    ...(primaryPath ? { path: primaryPath } : {}),
    serverNames,
    ...(servers.length > 0 ? { servers } : {}),
    ...(candidates.length > 0 ? { sources: candidates.map((c) => ({ scope: c.scope, path: c.path })) } : {}),
    studioAvailable,
    ...(studioDir ? { studioDir } : {}),
    recommendedServers
  };
  if (parseError) result.parseError = true;
  return result;
}

module.exports = {
  loadWorkspaceRules,
  extractMentionedFiles,
  rankRelevantFiles,
  gatherRelevantContext,
  buildCompactContextFromGathered,
  resolveProgressiveSkills,
  buildProgressiveSkillContext,
  listSkillSupportingFiles,
  parseWorkspaceAgentMarkdown,
  BUILT_IN_VIDEO_DIRECTOR_FALLBACK,
  discoverWorkspaceAgents,
  inspectWorkspaceMcpConfig
};
