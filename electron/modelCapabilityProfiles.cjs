const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PROFILES_FILE = path.join(DATA_DIR, 'local-model-capability-profiles.json');
const AUTO_MODEL_KEY = 'gravity/auto';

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
  if (hasImage || /screenshot|image|picture|visual|ui screenshot/.test(text)) return 'vision';
  if (/plan|architecture|design|compare|reason|strategy|trade.?off/.test(text)) return 'planning';
  if (/multi.?file|across the project|refactor|implement|build|fix|change|edit|modify|debug|test|verify|code|feature/.test(text)) return 'coding';
  return 'everyday';
}

function profileSupports(profile, task) {
  if (!profile || profile.status !== 'tested') return false;
  const caps = profile.capabilities || {};
  if (!caps.conversation?.passed) return false;
  if (task === 'coding') return Boolean(caps.projectTask?.passed && caps.toolExecution?.passed && caps.verification?.passed);
  if (task === 'planning') return Boolean(caps.planning?.passed && caps.conversation?.passed);
  if (task === 'vision') return Boolean(caps.vision?.passed);
  return true;
}

function recommendModel({ models = [], profiles = {}, prompt = '', preference = 'either', hasImage = false } = {}) {
  const task = classifyTask(prompt, { hasImage });
  const allowedPreference = ['offline', 'online'].includes(preference) ? preference : 'either';
  const candidates = models
    .filter((model) => model?.key && model.key !== AUTO_MODEL_KEY)
    .filter((model) => allowedPreference === 'either' || (allowedPreference === 'offline') === Boolean(model.isOffline))
    .filter((model) => model.isOffline ? model.runtimeReady !== false : true)
    .filter((model) => profileSupports(profiles[model.key], task))
    .map((model) => ({ model, profile: profiles[model.key] }))
    .sort((a, b) => {
      const aScore = Number(a.profile?.scores?.[task] || 0);
      const bScore = Number(b.profile?.scores?.[task] || 0);
      if (bScore !== aScore) return bScore - aScore;
      return Number(a.profile?.metrics?.taskDurationMs || Infinity) - Number(b.profile?.metrics?.taskDurationMs || Infinity);
    });

  if (candidates.length === 0) {
    const taskLabel = task === 'vision' ? 'image understanding' : task === 'coding' ? 'project editing and verification' : task;
    return {
      ok: false,
      task,
      preference: allowedPreference,
      reason: `No installed ${allowedPreference === 'either' ? '' : `${allowedPreference} `}model has passed Gravity Studio's ${taskLabel} capability check yet. Choose a model manually or run the local model capability check first.`
    };
  }

  const chosen = candidates[0];
  return {
    ok: true,
    task,
    preference: allowedPreference,
    model: chosen.model.key,
    modelName: chosen.model.name,
    reason: `Selected ${chosen.model.name} because Gravity Studio verified it for ${task} tasks${chosen.profile.metrics?.taskDurationMs ? ` (${Math.round(chosen.profile.metrics.taskDurationMs / 1000)} seconds in the project check)` : ''}.`,
    testedAt: chosen.profile.testedAt || null
  };
}

module.exports = { AUTO_MODEL_KEY, PROFILES_FILE, loadProfiles, saveProfiles, classifyTask, profileSupports, recommendModel };
