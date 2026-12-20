'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PROFILES_FILE = path.join(DATA_DIR, 'local-model-capability-profiles.json');
const AUTO_MODEL_KEY = 'gravity/auto';
const { isExcludedModelKey } = require('./modelCatalogPolicy.cjs');

function loadProfiles(filePath = PROFILES_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveProfiles(profiles, filePath = PROFILES_FILE) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(profiles || {}, null, 2), 'utf8');
  fs.renameSync(temporary, filePath);
  return profiles;
}

function classifyTask(prompt, { hasImage = false } = {}) {
  const text = String(prompt || '').toLowerCase();
  if (hasImage || /\b(screenshot|image|picture|visual|ui screenshot|png|jpg)\b/.test(text)) return 'vision';
  if (/\b(review|audit|diff|critic|security|edge cases?)\b/.test(text) && !/\b(and fix|then fix|fix it)\b/.test(text)) return 'review';
  if (/\b(plan|architecture|design|compare|reason|strategy|trade.?off|propose)\b/.test(text)) return 'planning';
  if (/\b(multi.?file|across the project|refactor|build a new|dashboard|feature|implement)\b/.test(text)) return 'multiFile';
  if (/\b(fix|change|edit|modify|debug|test|verify|code|swap|rename|update|button|package|executable|installer|script|pdf|excel|xlsx|docx|csv|json|python|html|css|sql|git|push|commit|publish|readme|export|generate)\b/.test(text)) return 'coding';
  if (text.length < 100 && /\b(what|why|how|explain|hello|hi|quick|short|summarize)\b/.test(text)) return 'fast';
  return 'everyday';
}

function getEffectiveTierView(profile, activeGeminiTier = 'free', isGoogle = false) {
  if (!profile) return null;
  if (isGoogle && activeGeminiTier === 'paid' && profile.paidTier && profile.paidTier.status === 'tested') {
    return profile.paidTier;
  }
  return profile;
}

/**
 * Honest capability tier classification:
 * 'verified' | 'partial' | 'chat-only' | 'unsupported' | 'failed' | 'not-tested'
 */
function getModelCapabilityTier(profile, task = 'coding', { activeGeminiTier = 'free', isGoogle = false, category = '' } = {}) {
  const view = getEffectiveTierView(profile, activeGeminiTier, isGoogle);
  if (!view || view.status !== 'tested') return 'not-tested';
  const caps = view.capabilities || {};
  const isCodingTask = ['coding', 'multiFile', 'review'].includes(task);
  const projectPassed = Boolean(
    caps.projectTask?.passed ||
      caps.uiEditTask?.passed ||
      Number(view.scores?.coding || 0) >= 100
  );
  const convPassed = Boolean(caps.conversation?.passed || caps.uiEditTask?.passed || projectPassed);

  if (task === 'vision') {
    if (caps.vision?.passed) return 'verified';
    if (caps.vision?.status && /not advertised|unsupported/i.test(String(caps.vision.status))) return 'unsupported';
    return 'not-tested';
  }
  if (['specialized', 'research'].includes(category)) {
    return convPassed ? 'chat-only' : view.freeTierZeroQuota && activeGeminiTier !== 'paid' ? 'unsupported' : 'failed';
  }
  if (isCodingTask) {
    if (projectPassed) return 'verified';
    if (convPassed && (caps.planning?.passed || caps.nativeToolCalling?.passed)) return 'partial';
    if (view.freeTierZeroQuota && activeGeminiTier !== 'paid' && isGoogle) return 'unsupported';
    if (convPassed) return 'chat-only';
    return 'failed';
  }
  if (task === 'planning') {
    if (caps.planning?.passed && convPassed) return 'verified';
    if (projectPassed || convPassed) return 'partial';
    return 'failed';
  }
  // everyday / fast
  if (convPassed || projectPassed) return 'verified';
  if (view.freeTierZeroQuota && activeGeminiTier !== 'paid' && isGoogle) return 'unsupported';
  return 'failed';
}

function profileSupports(profile, task, opts = {}) {
  const tier = getModelCapabilityTier(profile, task, opts);
  if (task === 'vision') return tier === 'verified';
  if (task === 'coding' || task === 'multiFile') return tier === 'verified';
  if (task === 'planning' || task === 'review') return tier === 'verified' || tier === 'partial';
  return tier === 'verified' || tier === 'chat-only';
}

function scoreCandidateForTask(model, profile, task, activeGeminiTier, effort = 'standard') {
  const view = getEffectiveTierView(profile, activeGeminiTier, model.providerID === 'google') || {};
  const tier = getModelCapabilityTier(profile, task, {
    activeGeminiTier,
    isGoogle: model.providerID === 'google',
    category: model.category || ''
  });
  let score = tier === 'verified' ? 1000 : tier === 'partial' ? 500 : tier === 'chat-only' ? 200 : 0;
  const s = view.scores || {};
  score += Number(s[task] || s.coding || s.everyday || 0);
  if (view.capabilities?.uiEditTask?.passed) score += 80;
  if (view.capabilities?.projectTask?.passed) score += 80;
  if (view.capabilities?.multiFile?.passed && (task === 'multiFile' || effort === 'deep')) {
    score += effort === 'deep' ? 150 : 120;
  }
  if (view.capabilities?.planning?.passed && effort === 'deep') score += 70;
  if (view.capabilities?.vision?.passed && task === 'vision') score += 150;
  if (view.capabilities?.review?.passed && task === 'review') score += 100;
  // Prefer faster verified models for quick/fast/everyday; stronger for complex/planning/multiFile
  const durationMs = Number(view.metrics?.taskDurationMs || view.capabilities?.uiEditTask?.durationMs || 60000);
  if (effort === 'quick' || task === 'fast' || task === 'everyday' || task === 'coding') {
    const speedCap = effort === 'quick' ? 95 : 60;
    const speedDiv = effort === 'quick' ? 1400 : 2000;
    score += Math.max(0, speedCap - Math.round(durationMs / speedDiv));
  }
  // Prefer fuller verified coding models over ultra-lightweight lightning/nano/mini/tiny variants for real edits
  if (['coding', 'multiFile'].includes(task) && effort !== 'quick') {
    if (/(?:^|[-_/])(?:lightning|nano|mini|tiny)(?:$|[-_/])/i.test(String(model.id || ''))) {
      score -= 55;
    }
  }
  // Prefer cloud slightly over very slow >3m CPU-offloaded local when preference === 'either'
  if (model.isOffline && durationMs > 120000) score -= effort === 'deep' ? 15 : 40;
  // When user actively turned on Paid key, slightly boost Paid-verified flagship coding models on complex work
  if (model.providerID === 'google' && activeGeminiTier === 'paid' && profile?.paidTier?.capabilities?.projectTask?.passed && ['multiFile', 'planning', 'review'].includes(task)) {
    score += 110;
  }
  return score;
}

function buildRoleModels(models, profiles, preference, activeGeminiTier, effort = 'standard', defaultFallbackKey = '') {
  const pick = (task, fallbackKey) => {
    const allowed = models
      .filter((m) => m?.key && m.key !== AUTO_MODEL_KEY && !isExcludedModelKey(m.key))
      .filter((m) => preference === 'either' || (preference === 'offline') === Boolean(m.isOffline))
      .filter((m) => (m.isOffline ? m.runtimeReady !== false : true))
      .filter((m) => !(m.providerID === 'google' && activeGeminiTier !== 'paid' && (m.freeTierZeroQuota || profiles[m.key]?.freeTierZeroQuota)))
      .filter((m) => profileSupports(profiles[m.key], task, { activeGeminiTier, isGoogle: m.providerID === 'google', category: m.category || '' }))
      .sort((a, b) => scoreCandidateForTask(b, profiles[b.key], task, activeGeminiTier, effort) - scoreCandidateForTask(a, profiles[a.key], task, activeGeminiTier, effort));
    return allowed[0]?.key || fallbackKey;
  };
  const fallback = pick('coding', defaultFallbackKey) || defaultFallbackKey;
  return {
    planner: pick('planning', fallback) || fallback,
    builder: pick('coding', fallback) || fallback,
    reviewer: pick('review', fallback) || fallback,
    visual: pick('vision', fallback) || fallback,
    researcher: pick('planning', fallback) || fallback
  };
}

function recommendModel({
  models = [],
  profiles = {},
  prompt = '',
  preference = 'either',
  activeGeminiTier = 'free',
  hasImage = false,
  effort = 'standard'
} = {}) {
  const task = classifyTask(prompt, { hasImage });
  const allowedPreference = ['offline', 'online'].includes(preference) ? preference : 'either';
  const eligible = models
    .filter((model) => model?.key && model.key !== AUTO_MODEL_KEY && !isExcludedModelKey(model.key))
    .filter((model) => allowedPreference === 'either' || (allowedPreference === 'offline') === Boolean(model.isOffline))
    .filter((model) => (model.isOffline ? model.runtimeReady !== false : true))
    .filter((model) => !(model.providerID === 'google' && activeGeminiTier !== 'paid' && (model.freeTierZeroQuota || profiles[model.key]?.freeTierZeroQuota)))
    .filter((model) =>
      profileSupports(profiles[model.key], task, {
        activeGeminiTier,
        isGoogle: model.providerID === 'google',
        category: model.category || ''
      })
    )
    .sort((a, b) => scoreCandidateForTask(b, profiles[b.key], task, activeGeminiTier, effort) - scoreCandidateForTask(a, profiles[a.key], task, activeGeminiTier, effort));

  if (eligible.length === 0) {
    const taskLabel =
      task === 'vision'
        ? 'image understanding'
        : task === 'coding' || task === 'multiFile'
          ? 'project editing and verification'
          : task;
    return {
      ok: false,
      task,
      preference: allowedPreference,
      activeGeminiTier,
      reason: `No installed ${allowedPreference === 'either' ? '' : `${allowedPreference} `}model has passed Gravity Studio's ${taskLabel} capability check${activeGeminiTier === 'free' ? ' on your Free tier' : ''}. Choose a model manually or switch keys/runtime first.`
    };
  }

  const chosen = eligible[0];
  const runnerUp = eligible[1] ? { key: eligible[1].key, name: eligible[1].name } : null;
  const view = getEffectiveTierView(profiles[chosen.key], activeGeminiTier, chosen.providerID === 'google');
  const durationMs = Number(view?.metrics?.taskDurationMs || view?.capabilities?.uiEditTask?.durationMs || 0);
  const roleModels = buildRoleModels(models, profiles, allowedPreference, activeGeminiTier, effort, chosen.key);
  const tierNote = chosen.providerID === 'google'
    ? activeGeminiTier === 'paid' ? ' (Paid key)' : ' (Free key)'
    : chosen.isOffline ? ' (Offline)' : ' (Free cloud)';

  return {
    ok: true,
    task,
    preference: allowedPreference,
    activeGeminiTier,
    effort,
    model: chosen.key,
    modelName: chosen.name,
    runnerUp,
    roleModels,
    reason: `Auto selected ${chosen.name}${tierNote} — verified for ${task} tasks${durationMs ? ` (${Math.max(1, Math.round(durationMs / 1000))}s check)` : ''}.`,
    testedAt: view?.testedAt || null
  };
}

module.exports = {
  AUTO_MODEL_KEY,
  PROFILES_FILE,
  loadProfiles,
  saveProfiles,
  classifyTask,
  getModelCapabilityTier,
  profileSupports,
  recommendModel
};
