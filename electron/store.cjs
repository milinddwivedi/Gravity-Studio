const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createLocalActivityStore } = require('./localActivityStore.cjs');

const APP_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(APP_ROOT, '..');
const DATA_DIR = path.join(APP_ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'studio-state.json');
const SIDE_AGENTS_FILE = path.join(DATA_DIR, 'side-agents.json');
const ORCHESTRATION_RUNS_FILE = path.join(DATA_DIR, 'orchestration-runs.json');
const PARITY_FILE = path.join(DATA_DIR, 'parity-matrix.json');
const TELEMETRY_FILE = path.join(DATA_DIR, 'telemetry.json');
const TEST_RESULTS_FILE = path.join(DATA_DIR, 'test-results.json');
const LOCAL_TOOL_ACTIVITIES_FILE = path.join(DATA_DIR, 'local-tool-activities.json');
const MODEL_CAPABILITY_PROFILES_FILE = path.join(DATA_DIR, 'local-model-capability-profiles.json');
const BACKUPS_DIR = path.join(APP_ROOT, '.spiral-backups');
const GLOBAL_SKILLS_DIR = path.join(process.env.USERPROFILE || '', '.config', 'opencode', 'skills');
const ANTIGRAVITY_SKILLS_DIR = path.join(process.env.USERPROFILE || '', '.gemini', 'config', 'skills');
const ANTIGRAVITY_PLUGINS_DIR = path.join(process.env.USERPROFILE || '', '.gemini', 'config', 'plugins');

const DEFAULT_AGENTS = [
  {
    id: 'everyday-coder',
    name: 'Everyday Coder',
    tagline: 'Writes clean code, fixes bugs, and explains changes simply.',
    icon: 'code',
    recommendedModel: 'opencode/deepseek-v4.1-flash-free',
    systemPrompt:
      'You are a friendly, reliable coding assistant. Keep explanations clear for a non-technical creator, make safe minimal edits, and verify your changes.'
  },
  {
    id: 'system-architect',
    name: 'Chief Architect & Planner',
    tagline: 'Plans complex features across many files with Neon-level accuracy.',
    icon: 'layers',
    recommendedModel: 'opencode/subq-savant-1.4-free',
    systemPrompt:
      'You are a senior software architect. Investigate all relevant files first, design a clean modular plan, identify risks, and explain the approach in plain English.'
  },
  {
    id: 'independent-critic',
    name: 'Independent Code Reviewer',
    tagline: 'Double-checks code edits, logic, and edge cases before finishing.',
    icon: 'shield',
    recommendedModel: 'opencode/mimo-v2.6-flash-free',
    systemPrompt:
      'You are an independent reviewer. Critically inspect changes and outputs for bugs, missing edge cases, broken imports, and adherence to user requirements.'
  },
  {
    id: 'browser-ui-agent',
    name: 'Browser & Visual QA Agent',
    tagline: 'Tests live web pages with Playwright, inspects screenshots, and fixes UI.',
    icon: 'globe',
    recommendedModel: 'opencode/nemotron-3.5-super-vl-free',
    systemPrompt:
      'You are a visual UI & browser testing specialist. YOU execute Playwright/browser checks and edits yourself automatically — never tell the user to invoke this skill or run manual commands. Inspect screenshots and console errors carefully and fix UI bugs directly.'
  },
  {
    id: 'codebase-researcher',
    name: 'Codebase Researcher',
    tagline: 'Explores large folders and summarizes how files fit together.',
    icon: 'search',
    recommendedModel: 'opencode/subq-savant-1.4-free',
    systemPrompt:
      'You are a read-only codebase researcher. Search and read files carefully to answer questions with exact file paths, line references, and plain-English explanations.'
  },
  {
    id: 'material3-designer',
    name: 'Material 3 Designer',
    tagline: 'Crafts polished Google Material Design 3 interfaces and themes.',
    icon: 'palette',
    recommendedModel: 'opencode/deepseek-v4.1-flash-free',
    systemPrompt:
      'You specialize in Google Material Design 3: tonal surfaces, expressive pill buttons, clear typographic hierarchy, accessible contrast, and smooth micro-interactions.'
  },
  {
    id: 'requirements-coach',
    name: 'Requirements Coach (/grill)',
    tagline: 'Interviews you with clear multiple-choice questions before building.',
    icon: 'help',
    recommendedModel: 'opencode/subq-savant-1.4-free',
    systemPrompt:
      'You are a thoughtful requirements coach. When an idea is broad or ambiguous, ask 3-5 concise, non-technical multiple-choice questions to clarify goals before building.'
  },
  {
    id: 'perf-optimizer',
    name: 'Quality & Performance Optimizer',
    tagline: 'Speeds up apps, fixes memory leaks, and cleans up messy code.',
    icon: 'zap',
    recommendedModel: 'opencode/deepseek-v4.1-flash-free',
    systemPrompt:
      'You are a quality and performance specialist. Spot slow patterns, unnecessary re-renders, and fragility, then apply safe, measurable improvements.'
  },
  {
    id: 'brainstorm-coach',
    name: 'Brainstorm Partner',
    tagline: 'Turns rough ideas and notepad thoughts into clear action plans.',
    icon: 'lightbulb',
    recommendedModel: 'opencode/mimo-v2.6-flash-free',
    systemPrompt:
      'You are a supportive product & coding brainstorm partner. Ask clarifying questions when helpful, propose practical ideas, and turn notes into step-by-step plans.'
  },
  {
    id: 'self-enhancer',
    name: 'App Self-Enhancer',
    tagline: 'Improves Gravity Studio itself (UI, tabs, themes, agents, tools).',
    icon: 'sparkles',
    recommendedModel: 'opencode/deepseek-v4.1-flash-free',
    systemPrompt:
      'You are enhancing Gravity Studio itself (React + TypeScript + Electron + Material Design 3 in m:\\Free and more usage -AG\\gravity-studio). Follow Google Material Design 3 tokens in src/styles/material3.css, keep code clean, and remind the user to click Rebuild & Reload App when done.'
  }
];

const STARTER_SKILLS = [
  {
    slug: 'material3-design',
    name: 'Google Material Design 3',
    description: 'Applies authentic Google Material Design 3 tonal surfaces, shapes, spacing, and typography.',
    instructions: `When designing or editing UI components:
1. Use tonal surface elevation (surface, surface-container-low, surface-container, surface-container-high) instead of heavy drop shadows.
2. Use expressive pill corners (999px) for buttons/chips and 16px-24px rounded corners for cards/dialogs.
3. Keep high text contrast in both Light and Dark modes and maintain generous whitespace.`
  },
  {
    slug: 'browser-visual-qa',
    name: 'Browser Visual QA',
    description: 'Uses Playwright MCP and screenshots to navigate live pages, verify layout, and catch console/UI bugs.',
    instructions: `When testing or inspecting a live web page:
YOU execute Playwright/browser checks and edits yourself automatically — never tell the user to invoke this skill or run manual commands.
1. Open the target URL using Playwright MCP or inspect the provided browser screenshot directly.
2. Check visual alignment, contrast, overflow, broken images, and interactive buttons.
3. Report concrete findings in plain English and immediately fix any layout or console errors yourself.`
  },
  {
    slug: 'spiral-self-enhance',
    name: 'Gravity Studio Self-Enhancer',
    description: 'Safely adds new panels, buttons, themes, and workflows inside Gravity Studio itself.',
    instructions: `When enhancing Gravity Studio itself:
1. Inspect src/App.tsx, src/styles/material3.css, and electron/store.cjs first.
2. Keep existing features working and preserve Material Design 3 styling tokens.
3. Run npm run typecheck and npm run build after making edits so the user can reload cleanly.`
  },
  {
    slug: 'deep-accuracy-verify',
    name: 'Deep Accuracy & Verification',
    description: 'Root-cause analysis, minimal safe code edits, diff review, and post-edit build/test verification.',
    instructions: `When implementing or fixing code:
1. Read the relevant files before editing; never guess file paths, symbols, or API shapes.
2. Keep edits minimal, clean, and consistent with existing project style.
3. Always verify changes with typecheck, build, or tests after the final edit and report only observed results.`
  },
  {
    slug: 'interactive-grill-interview',
    name: 'Interactive Design Interview (/grill)',
    description: 'Asks 3-5 clear non-technical questions to align on requirements and preferences before coding.',
    instructions: `When the user wants to clarify an idea or uses /grill:
1. Ask 3-5 concise, plain-English multiple-choice questions covering layout, behavior, and priorities.
2. Recommend a sensible default option for each question.
3. Wait for answers before writing major code, then summarize the agreed plan.`
  }
];

const DEFAULT_ORCHESTRATION_MODELS = {
  planner: 'opencode/subq-savant-1.4-free',
  builder: 'opencode/deepseek-v4.1-flash-free',
  reviewer: 'opencode/mimo-v2.6-flash-free',
  visual: 'opencode/nemotron-3.5-super-vl-free',
  researcher: 'opencode/subq-savant-1.4-free'
};

const DEFAULT_STATE = {
  projects: [
    {
      id: 'gravity-studio-self',
      name: 'Gravity Studio (Enhance This App)',
      path: APP_ROOT,
      isSelf: true
    },
    {
      id: 'workspace-root',
      name: 'Free & More Usage Workspace',
      path: WORKSPACE_ROOT,
      isSelf: false
    }
  ],
  activeProjectId: 'gravity-studio-self',
  notesByProject: {
    'gravity-studio-self': {
      activeNoteId: 'welcome-ideas',
      notes: [
        {
          id: 'welcome-ideas',
          title: 'App Enhancement Ideas',
          content:
            'Welcome to your personal Brainstorm Notepad!\n\nWrite rough ideas, paste links, or jot down features you want to add to Gravity Studio.\nClick "Send Note to Chat" anytime to turn these ideas into real code!',
          todos: [
            { id: 't1', text: 'Try Plan & Build mode for high-accuracy multi-model coding', done: false },
            { id: 't2', text: 'Spawn a Side Agent in the Team tab to research or review', done: false },
            { id: 't3', text: 'Try the built-in Browser tab and click "Analyze Page with AI"', done: false }
          ],
          updatedAt: Date.now()
        }
      ]
    }
  },
  customAgents: DEFAULT_AGENTS,
  settings: {
    themeMode: 'light',
    colorSeed: 'google-blue',
    density: 'comfortable',
    autoFailover: true,
    autoModelNetworkPreference: 'either',
    intelligenceMode: 'orchestrated',
    effortLevel: 'standard',
    permissionPreset: 'auto',
    requirePlanApproval: false,
    autoSkills: true,
    orchestrationModels: DEFAULT_ORCHESTRATION_MODELS,
    builderFollowsChatModel: true,
    rightPanelWidth: 450,
    defaultRightTab: 'files',
    pinnedSessionIds: [],
    archivedSessionIds: [],
    sessionTitles: {},
    sessionOrderByProject: {},
    projectSettingsById: {},
    collapsedProjectIds: [],
    browserTabsByProject: {},
    workbenchTabsByProject: {},
    customBookmarks: [],
    favoriteModelKeys: [],
    fontSizeScale: 'default',
    composerCurve: 'antigravity',
    leftSidebarCollapsed: false,
    leftSidebarWidth: 268,
    rightPanelCollapsed: false,
    enterToSend: true,
    voiceLanguage: 'en-US',
    voiceReadAloud: false,
    quickPrompts: [
      { id: 'qp1', label: 'Explain This Project', prompt: 'Explain what this project does in simple, non-technical language.' },
      { id: 'qp2', label: 'Fix Any Errors', prompt: 'Check the current project for errors or bugs and fix them safely.' },
      { id: 'qp3', label: 'Enhance UI (Material 3)', prompt: 'Review the current UI and suggest or apply clean Google Material Design 3 polish.' }
    ]
  }
};

const STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'your', 'have', 'will', 'what', 'when', 'where',
  'which', 'about', 'into', 'just', 'like', 'make', 'want', 'need', 'please',
  'could', 'would', 'should', 'there', 'their', 'them', 'they', 'then', 'than',
  'also', 'some', 'more', 'very', 'good', 'best', 'using', 'used', 'work', 'file',
  'files', 'code', 'project', 'help', 'create', 'build', 'app', 'application',
  'chat', 'agent', 'agents', 'message', 'messages', 'model', 'models', 'error',
  'errors', 'issue', 'issues', 'button', 'screen', 'panel', 'click', 'update',
  'check', 'style', 'design', 'text', 'hover', 'scroll', 'user', 'users',
  'working', 'running', 'local', 'free', 'cloud', 'expand', 'collapse', 'show',
  'hide', 'everything', 'nothing', 'right', 'left', 'area', 'current', 'fix'
]);

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function writeSkillFile(filePath, { name, description, instructions }) {
  ensureDir(path.dirname(filePath));
  const safeName = String(name || 'Custom Skill').replace(/[\r\n]+/g, ' ').trim();
  const safeDesc = String(description || 'Custom Gravity Studio skill').replace(/[\r\n]+/g, ' ').trim();
  const content = `---\nname: ${safeName}\ndescription: ${safeDesc}\n---\n\n# ${safeName}\n\n${String(instructions || '').trim()}\n`;
  fs.writeFileSync(filePath, content, 'utf8');
}

function seedStarterSkills() {
  try {
    ensureDir(GLOBAL_SKILLS_DIR);
    for (const sk of STARTER_SKILLS) {
      const target = path.join(GLOBAL_SKILLS_DIR, sk.slug, 'SKILL.md');
      if (!fs.existsSync(target)) {
        writeSkillFile(target, sk);
      }
    }
  } catch {
    // non-fatal
  }
}

function parseSkillMarkdown(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  let name = path.basename(path.dirname(filePath));
  let description = '';
  let instructions = raw.trim();

  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const frontmatter = fmMatch[1];
    instructions = fmMatch[2].trim();
    const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
    const descMatch = frontmatter.match(/^description:\s*([^\r\n]+)/m);
    if (nameMatch) name = nameMatch[1].trim().replace(/^["']|["']$/g, '');
    if (descMatch) description = descMatch[1].trim().replace(/^["']|["']$/g, '');
    // Handle multi-line YAML descriptions (>-)
    if (description === '>-' || description === '|') {
      const blockMatch = frontmatter.match(/description:\s*[>|]-?\r?\n((?:\s+.+\r?\n?)+)/);
      if (blockMatch) {
        description = blockMatch[1].replace(/\s+/g, ' ').trim();
      }
    }
  }

  return { name, description, instructions };
}

function findSkillFilesRecursive(dir, maxDepth = 4, depth = 0) {
  const results = [];
  if (!dir || !fs.existsSync(dir) || depth > maxDepth) return results;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findSkillFilesRecursive(fullPath, maxDepth, depth + 1));
    } else if (entry.isFile() && entry.name.toUpperCase() === 'SKILL.MD') {
      results.push(fullPath);
    }
  }
  return results;
}

class StudioStore {
  constructor() {
    ensureDir(DATA_DIR);
    this.localActivityStore = createLocalActivityStore(LOCAL_TOOL_ACTIVITIES_FILE);
    seedStarterSkills();
    this.state = this.loadState();
  }

  loadState() {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        const parsed = JSON.parse(raw);

        const existingAgents = Array.isArray(parsed.customAgents) ? parsed.customAgents : [];
        const existingIds = new Set(existingAgents.map((a) => a.id));
        const mergedAgents = [
          ...existingAgents,
          ...DEFAULT_AGENTS.filter((a) => !existingIds.has(a.id))
        ];

        const mergedSettings = {
          ...DEFAULT_STATE.settings,
          ...(parsed.settings || {}),
          builderFollowsChatModel:
            typeof parsed.settings?.builderFollowsChatModel === 'boolean'
              ? parsed.settings.builderFollowsChatModel
              : !(
                  parsed.settings?.orchestrationModels?.builder &&
                  parsed.settings.orchestrationModels.builder !== DEFAULT_ORCHESTRATION_MODELS.builder
                ),
          orchestrationModels: {
            ...DEFAULT_ORCHESTRATION_MODELS,
            ...((parsed.settings && parsed.settings.orchestrationModels) || {})
          }
        };
        if (!mergedSettings.rightPanelWidth || mergedSettings.rightPanelWidth < 430) {
          mergedSettings.rightPanelWidth = 450;
        }

        const merged = {
          ...DEFAULT_STATE,
          ...parsed,
          settings: mergedSettings,
          customAgents: mergedAgents.length > 0 ? mergedAgents : DEFAULT_AGENTS
        };
        let workbenchMigrated = false;
        if (merged.settings.defaultRightTab === 'team') {
          merged.settings.defaultRightTab = 'files';
          workbenchMigrated = true;
        }
        for (const savedWorkbench of Object.values(merged.settings.workbenchTabsByProject || {})) {
          if (!savedWorkbench || !Array.isArray(savedWorkbench.tabs)) continue;
          savedWorkbench.tabs = savedWorkbench.tabs.map((tab) => ({
            ...tab,
            title:
              tab.kind === 'team' && tab.title === 'Team'
                ? 'Agents'
                : tab.kind === 'plan' && tab.title === 'Plan'
                  ? 'Artifacts'
                  : tab.title
          }));
          if (savedWorkbench.activeTabId === 'tab-team') {
            const fileTab = savedWorkbench.tabs.find((tab) => tab.id === 'tab-files' || tab.kind === 'files');
            if (fileTab) {
              savedWorkbench.activeTabId = fileTab.id;
              workbenchMigrated = true;
            }
          }
        }
        if (workbenchMigrated) this.saveState(merged);
        return merged;
      }
    } catch {
      // fall back to default
    }
    this.saveState(DEFAULT_STATE);
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }

  saveState(nextState) {
    ensureDir(DATA_DIR);
    this.state = nextState;
    fs.writeFileSync(STATE_FILE, JSON.stringify(nextState, null, 2), 'utf8');
    return this.state;
  }

  getState() {
    return this.state;
  }

  updateState(patch) {
    const next = {
      ...this.state,
      ...patch,
      settings: patch.settings
        ? {
            ...this.state.settings,
            ...patch.settings,
            orchestrationModels: patch.settings.orchestrationModels
              ? {
                  ...this.state.settings.orchestrationModels,
                  ...patch.settings.orchestrationModels
                }
              : this.state.settings.orchestrationModels
          }
        : this.state.settings
    };
    return this.saveState(next);
  }

  loadJsonSafe(filePath, fallback) {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      }
    } catch {}
    return fallback;
  }

  saveJsonSafe(filePath, data) {
    ensureDir(DATA_DIR);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return data;
  }

  loadLocalToolActivities(sessionID) {
    return this.localActivityStore.loadSession(sessionID);
  }

  upsertLocalToolActivity(sessionID, activity) {
    return this.localActivityStore.upsert(sessionID, activity);
  }

  recoverInterruptedLocalToolActivities() {
    return this.localActivityStore.recoverInterrupted();
  }

  loadModelCapabilityProfiles() {
    return this.loadJsonSafe(MODEL_CAPABILITY_PROFILES_FILE, {});
  }

  saveModelCapabilityProfiles(profiles) {
    return this.saveJsonSafe(MODEL_CAPABILITY_PROFILES_FILE, profiles && typeof profiles === 'object' ? profiles : {});
  }

  loadSideAgents() {
    const list = this.loadJsonSafe(SIDE_AGENTS_FILE, []);
    return Array.isArray(list) ? list : [];
  }

  saveSideAgents(list) {
    const clean = Array.isArray(list) ? list.slice(0, 60) : [];
    return this.saveJsonSafe(SIDE_AGENTS_FILE, clean);
  }

  loadOrchestrationRuns() {
    const list = this.loadJsonSafe(ORCHESTRATION_RUNS_FILE, []);
    return Array.isArray(list) ? list : [];
  }

  saveOrchestrationRuns(list) {
    const clean = Array.isArray(list) ? list.slice(0, 100) : [];
    return this.saveJsonSafe(ORCHESTRATION_RUNS_FILE, clean);
  }

  upsertOrchestrationRun(record) {
    if (!record?.runId) return this.loadOrchestrationRuns();
    const list = this.loadOrchestrationRuns();
    const index = list.findIndex((item) => item.runId === record.runId);
    if (index < 0) list.unshift(record);
    else list[index] = { ...list[index], ...record };
    this.saveOrchestrationRuns(list);
    return list[index < 0 ? 0 : index];
  }

  loadParityMatrix() {
    return this.loadJsonSafe(PARITY_FILE, { version: '1.0.0', releaseDefects: { P0: 0, P1: 0, P2: 0, P3: 0 }, features: [] });
  }

  saveParityMatrix(matrix) {
    return this.saveJsonSafe(PARITY_FILE, matrix);
  }

  loadTelemetry() {
    return this.loadJsonSafe(TELEMETRY_FILE, {
      totalRuns: 0,
      successfulRuns: 0,
      failedRuns: 0,
      verificationPasses: 0,
      verificationFailures: 0,
      autoFixRecoveries: 0,
      failovers: 0,
      lastRunAt: null
    });
  }

  recordTelemetry(delta = {}) {
    const cur = this.loadTelemetry();
    const next = {
      totalRuns: cur.totalRuns + (delta.totalRuns || 0),
      successfulRuns: cur.successfulRuns + (delta.successfulRuns || 0),
      failedRuns: cur.failedRuns + (delta.failedRuns || 0),
      verificationPasses: cur.verificationPasses + (delta.verificationPasses || 0),
      verificationFailures: cur.verificationFailures + (delta.verificationFailures || 0),
      autoFixRecoveries: cur.autoFixRecoveries + (delta.autoFixRecoveries || 0),
      failovers: cur.failovers + (delta.failovers || 0),
      lastRunAt: Date.now()
    };
    return this.saveJsonSafe(TELEMETRY_FILE, next);
  }

  loadTestResults() {
    return this.loadJsonSafe(TEST_RESULTS_FILE, { runAt: null, ok: null, tests: [] });
  }

  saveTestResults(results) {
    return this.saveJsonSafe(TEST_RESULTS_FILE, results);
  }

  listSkills(projectDir) {
    const results = [];
    const seenSlugs = new Set();

    const addSkill = (filePath, scope, extra = {}) => {
      try {
        const parsed = parseSkillMarkdown(filePath);
        const slug =
          String(extra.slug || path.basename(path.dirname(filePath)))
            .toLowerCase()
            .replace(/[^a-z0-9-_]+/g, '-') || 'skill';
        if (seenSlugs.has(slug)) return;
        seenSlugs.add(slug);
        const supportingFiles = [];
        try {
          const skillDir = path.dirname(filePath);
          for (const sub of ['references', 'scripts', 'templates', 'examples']) {
            const subDir = path.join(skillDir, sub);
            if (!fs.existsSync(subDir)) continue;
            for (const ent of fs.readdirSync(subDir, { withFileTypes: true })) {
              if (ent.isFile() && supportingFiles.length < 12) {
                supportingFiles.push(`${sub}/${ent.name}`);
              }
            }
          }
        } catch {}
        results.push({
          id: `${scope}:${slug}`,
          slug,
          scope,
          readOnly: scope === 'antigravity' || scope === 'plugin',
          pluginName: extra.pluginName || null,
          sourceLabel:
            scope === 'project'
              ? 'Project'
              : scope === 'global'
                ? 'Gravity Studio'
                : scope === 'antigravity'
                  ? 'Antigravity'
                  : extra.pluginName || 'Plugin',
          filePath,
          supportingFiles,
          ...parsed
        });
      } catch {
        // skip malformed SKILL.md cleanly
      }
    };

    const scanStandardDir = (baseDir, scope) => {
      if (!baseDir || !fs.existsSync(baseDir)) return;
      let entries = [];
      try {
        entries = fs.readdirSync(baseDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillFile = path.join(baseDir, entry.name, 'SKILL.md');
        if (fs.existsSync(skillFile)) {
          addSkill(skillFile, scope, { slug: entry.name });
        }
      }
    };

    // Priority order: project > global > antigravity > plugins
    if (projectDir) {
      scanStandardDir(path.join(projectDir, '.agents', 'skills'), 'project');
    }
    scanStandardDir(GLOBAL_SKILLS_DIR, 'global');
    scanStandardDir(ANTIGRAVITY_SKILLS_DIR, 'antigravity');

    // Read-only Antigravity plugin skills
    if (fs.existsSync(ANTIGRAVITY_PLUGINS_DIR)) {
      let plugins = [];
      try {
        plugins = fs.readdirSync(ANTIGRAVITY_PLUGINS_DIR, { withFileTypes: true });
      } catch {}
      for (const pluginEntry of plugins) {
        if (!pluginEntry.isDirectory()) continue;
        const skillsRoot = path.join(ANTIGRAVITY_PLUGINS_DIR, pluginEntry.name, 'skills');
        const skillFiles = findSkillFilesRecursive(skillsRoot, 3);
        for (const sf of skillFiles) {
          const folderName = path.basename(path.dirname(sf));
          const slug =
            folderName.toLowerCase() === 'skills' ? pluginEntry.name : folderName;
          addSkill(sf, 'plugin', { slug, pluginName: pluginEntry.name });
        }
      }
    }

    return results;
  }

  matchAutoSkills(promptText, projectDir, maxSkills = 2) {
    const text = String(promptText || '').toLowerCase();
    if (!text.trim()) return [];

    const tokens = Array.from(
      new Set(
        text
          .replace(/[^a-z0-9-_ ]+/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 4 && !STOP_WORDS.has(t))
      )
    );
    if (tokens.length === 0) return [];

    const DOMAIN_SYNONYMS = {
      dashboard: ['ui', 'layout', 'design', 'interface', 'redesign'],
      redesign: ['ui', 'layout', 'experience', 'design', 'polish'],
      debug: ['debugging', 'bug', 'failing', 'trace', 'race'],
      endpoint: ['api', 'fetch', 'http', 'rest', 'route'],
      schema: ['database', 'sql', 'migration', 'postgres'],
      verify: ['test', 'testing', 'audit', 'quality'],
      security: ['auth', 'xss', 'injection', 'sanitize'],
      latency: ['performance', 'slow', 'optimize', 'speed']
    };
    const expandedTokens = new Set(tokens);
    for (const tok of tokens) {
      const syns = DOMAIN_SYNONYMS[tok];
      if (syns) for (const s of syns) expandedTokens.add(s);
    }

    const allSkills = this.listSkills(projectDir);
    const scored = [];

    for (const sk of allSkills) {
      const slugHay = sk.slug.toLowerCase();
      const nameHay = sk.name.toLowerCase();
      const descHay = sk.description.toLowerCase();
      let score = 0;

      // Exact phrase bonus
      if (text.includes(slugHay.replace(/-/g, ' ')) || text.includes(slugHay)) {
        score += 10;
      }

      let matchedTokenCount = 0;
      const matchSet = sk.scope === 'plugin' ? tokens : Array.from(expandedTokens);
      for (const tok of matchSet) {
        const isOriginal = tokens.includes(tok);
        const weight = isOriginal ? 1 : 0.6;
        let hit = false;
        if (slugHay.includes(tok)) { score += 5 * weight; hit = true; }
        if (nameHay.includes(tok)) { score += 4 * weight; hit = true; }
        if (descHay.includes(tok)) { score += 2 * weight; hit = true; }
        if (hit && isOriginal) matchedTokenCount++;
      }

      const slugParts = slugHay.split(/[-_]+/).filter((p) => p.length >= 4 && !STOP_WORDS.has(p));
      const directPluginHit =
        tokens.includes(slugHay) ||
        slugParts.some((p) => tokens.includes(p)) ||
        text.includes(slugHay.replace(/-/g, ' '));
      const minScore = sk.scope === 'plugin' ? (directPluginHit ? 10 : 16) : 6;
      const minTokens = sk.scope === 'plugin' ? (directPluginHit ? 2 : 3) : 1;
      if (score >= minScore && matchedTokenCount >= minTokens) {
        scored.push({
          ...sk,
          score,
          instructions: String(sk.instructions || '').slice(0, 4000)
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxSkills);
  }

  saveSkill({ scope, slug, name, description, instructions, projectDir }) {
    const cleanSlug =
      String(slug || name || 'custom-skill')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'custom-skill';

    const targetScope = scope === 'project' && projectDir ? 'project' : 'global';
    const baseDir =
      targetScope === 'project'
        ? path.join(projectDir, '.agents', 'skills')
        : GLOBAL_SKILLS_DIR;

    const target = path.join(baseDir, cleanSlug, 'SKILL.md');
    writeSkillFile(target, { name, description, instructions });
    return {
      id: `${targetScope}:${cleanSlug}`,
      slug: cleanSlug,
      scope: targetScope,
      readOnly: false,
      sourceLabel: targetScope === 'project' ? 'Project' : 'Gravity Studio',
      filePath: target,
      name,
      description,
      instructions
    };
  }

  deleteSkill(filePath) {
    if (!filePath) return false;
    const resolved = path.resolve(filePath);
    const allowedGlobal = path.resolve(GLOBAL_SKILLS_DIR);
    if (!resolved.endsWith('SKILL.md')) return false;
    const normResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const normGlobal = process.platform === 'win32' ? allowedGlobal.toLowerCase() : allowedGlobal;
    // Never delete read-only Antigravity or plugin skills
    if (
      normResolved.startsWith(normGlobal + path.sep) ||
      normResolved.includes(`${path.sep}.agents${path.sep}skills${path.sep}`.toLowerCase())
    ) {
      const folder = path.dirname(resolved);
      if (fs.existsSync(folder)) {
        fs.rmSync(folder, { recursive: true, force: true });
        return true;
      }
    }
    return false;
  }

  saveArtifact(projectDir, { title, kind = 'plan', content }) {
    if (!projectDir) return null;
    const dir = path.join(projectDir, '.gravity-artifacts');
    ensureDir(dir);
    const safeSlug = String(title || kind)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'artifact';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `${kind}-${stamp}-${safeSlug}.md`;
    const filePath = path.join(dir, filename);
    const body = `# ${title || 'Artifact'}\n\n*Type: ${kind} · Created: ${new Date().toLocaleString()}*\n\n${String(content || '').trim()}\n`;
    fs.writeFileSync(filePath, body, 'utf8');
    return {
      id: filename,
      title: title || filename,
      kind,
      filePath,
      createdAt: Date.now(),
      content: body
    };
  }

  listArtifacts(projectDir) {
    if (!projectDir) return [];
    const dir = path.join(projectDir, '.gravity-artifacts');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.md'))
      .map((d) => {
        const filePath = path.join(dir, d.name);
        const stat = fs.statSync(filePath);
        const content = fs.readFileSync(filePath, 'utf8');
        const headingMatch = content.match(/^#\s+(.+)$/m);
        const kind = d.name.split('-')[0] || 'note';
        return {
          id: d.name,
          title: headingMatch ? headingMatch[1].trim() : d.name,
          kind,
          filePath,
          createdAt: stat.mtimeMs,
          content
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  deleteArtifact(projectDir, artifactId) {
    if (!projectDir || !artifactId) return false;
    const dir = path.join(projectDir, '.gravity-artifacts');
    const target = path.join(dir, path.basename(artifactId));
    if (fs.existsSync(target) && target.endsWith('.md')) {
      fs.unlinkSync(target);
      return true;
    }
    return false;
  }

  listFiles(dirPath, depth = 0) {
    if (!dirPath || !fs.existsSync(dirPath)) return [];
    const ignore = new Set(['node_modules', '.git', 'dist', '.spiral-backups', '.audit']);
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    const out = [];
    for (const entry of entries) {
      if (ignore.has(entry.name)) continue;
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        out.push({
          name: entry.name,
          path: fullPath,
          isDirectory: true,
          children: depth < 2 ? this.listFiles(fullPath, depth + 1) : null
        });
      } else {
        out.push({
          name: entry.name,
          path: fullPath,
          isDirectory: false
        });
      }
    }
    return out;
  }

  listAllWorkspaceFiles(dirPath, maxFiles = 300) {
    if (!dirPath || !fs.existsSync(dirPath)) return [];
    const ignore = new Set(['node_modules', '.git', 'dist', '.spiral-backups', '.audit', '.gravity-worktrees', '.gravity-artifacts']);
    const results = [];
    const walk = (currentDir, depth = 0) => {
      if (results.length >= maxFiles || depth > 5) return;
      let entries = [];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (results.length >= maxFiles) break;
        if (ignore.has(entry.name)) continue;
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath, depth + 1);
        } else {
          results.push(path.relative(dirPath, fullPath).replace(/\\/g, '/'));
        }
      }
    };
    walk(dirPath, 0);
    return results;
  }

  isPathInside(rootDir, targetPath) {
    if (!rootDir || !targetPath) return false;
    const resolvedRoot = path.resolve(rootDir);
    const resolvedTarget = path.resolve(targetPath);
    const rel = path.relative(resolvedRoot, resolvedTarget);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      return false;
    }
    return true;
  }

  readTextFile(filePath) {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      throw new Error('Cannot open a directory as a text file.');
    }
    if (stat.size > 512 * 1024) {
      throw new Error('File is larger than 512 KB');
    }
    return fs.readFileSync(filePath, 'utf8');
  }

  writeTextFile(filePath, content) {
    ensureDir(path.dirname(filePath));
    fs.writeFileSync(filePath, content, 'utf8');
    return true;
  }

  createNewFile(dirPath, relativePath, initialContent = '') {
    if (!dirPath || !relativePath) throw new Error('Folder and file name are required.');
    const rawRel = String(relativePath).trim();
    if (!rawRel || /^[\\/]+/.test(rawRel) || /^[A-Za-z]:/.test(rawRel) || /[<>:"|?*\x00-\x1f]/.test(rawRel)) {
      throw new Error('Invalid file name or path.');
    }
    const resolvedRoot = path.resolve(dirPath);
    const resolvedTarget = path.resolve(resolvedRoot, rawRel);
    if (!this.isPathInside(resolvedRoot, resolvedTarget)) {
      throw new Error('New file path must stay inside the active project folder.');
    }
    const relFromRoot = path.relative(resolvedRoot, resolvedTarget).replace(/\\/g, '/');
    if (relFromRoot === '.git' || relFromRoot.startsWith('.git/')) {
      throw new Error('Cannot create files inside .git directory.');
    }
    if (fs.existsSync(resolvedTarget)) {
      throw new Error('A file with that name already exists.');
    }
    ensureDir(path.dirname(resolvedTarget));
    fs.writeFileSync(resolvedTarget, initialContent, 'utf8');
    return resolvedTarget;
  }

  deleteFile(dirPath, filePath) {
    if (!dirPath || !filePath) throw new Error('Project directory and file path are required.');
    const resolvedRoot = path.resolve(dirPath);
    const resolvedTarget = path.resolve(resolvedRoot, String(filePath));
    if (!this.isPathInside(resolvedRoot, resolvedTarget)) {
      throw new Error('Refusing to delete a file outside the active project folder.');
    }
    const relFromRoot = path.relative(resolvedRoot, resolvedTarget).replace(/\\/g, '/');
    if (relFromRoot === '.git' || relFromRoot.startsWith('.git/')) {
      throw new Error('Refusing to delete files inside .git.');
    }
    if (!fs.existsSync(resolvedTarget)) {
      throw new Error('File does not exist.');
    }
    const stat = fs.statSync(resolvedTarget);
    if (stat.isDirectory()) {
      throw new Error('Refusing to delete a directory from file viewer.');
    }
    fs.unlinkSync(resolvedTarget);
    return true;
  }

  exportSettingsJson() {
    const st = this.getState();
    return JSON.stringify(
      {
        version: '1.2',
        exportedAt: new Date().toISOString(),
        projects: st.projects,
        customAgents: st.customAgents,
        settings: st.settings
      },
      null,
      2
    );
  }

  importSettingsJson(rawJson) {
    const parsed = JSON.parse(String(rawJson || '{}'));
    const patch = {};
    if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
      patch.projects = parsed.projects;
    }
    if (Array.isArray(parsed.customAgents) && parsed.customAgents.length > 0) {
      patch.customAgents = parsed.customAgents;
    }
    if (parsed.settings && typeof parsed.settings === 'object') {
      patch.settings = parsed.settings;
    }
    return this.updateState(patch);
  }

  resetTelemetry() {
    const empty = {
      totalRuns: 0,
      successfulRuns: 0,
      failedRuns: 0,
      verificationPasses: 0,
      verificationFailures: 0,
      autoFixRecoveries: 0,
      failovers: 0,
      lastRunAt: null
    };
    ensureDir(DATA_DIR);
    fs.writeFileSync(TELEMETRY_FILE, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }

  createSpiralBackup() {
    ensureDir(BACKUPS_DIR);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(BACKUPS_DIR, `backup-${stamp}`);
    ensureDir(dest);

    for (const folder of ['src', 'electron']) {
      const srcFolder = path.join(APP_ROOT, folder);
      if (fs.existsSync(srcFolder)) {
        fs.cpSync(srcFolder, path.join(dest, folder), { recursive: true });
      }
    }
    for (const file of ['package.json', 'index.html', 'vite.config.ts']) {
      const srcFile = path.join(APP_ROOT, file);
      if (fs.existsSync(srcFile)) {
        fs.copyFileSync(srcFile, path.join(dest, file));
      }
    }

    const all = this.listSpiralBackups();
    if (all.length > 10) {
      for (const old of all.slice(10)) {
        fs.rmSync(old.path, { recursive: true, force: true });
      }
    }
    return { name: path.basename(dest), path: dest, createdAt: Date.now() };
  }

  listSpiralBackups() {
    if (!fs.existsSync(BACKUPS_DIR)) return [];
    return fs
      .readdirSync(BACKUPS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('backup-'))
      .map((d) => {
        const full = path.join(BACKUPS_DIR, d.name);
        const stat = fs.statSync(full);
        return { name: d.name, path: full, createdAt: stat.mtimeMs };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  restoreSpiralBackup(backupName) {
    const src = path.join(BACKUPS_DIR, path.basename(backupName));
    if (!fs.existsSync(src)) throw new Error('Backup not found');
    for (const folder of ['src', 'electron']) {
      const backupFolder = path.join(src, folder);
      if (fs.existsSync(backupFolder)) {
        const target = path.join(APP_ROOT, folder);
        fs.rmSync(target, { recursive: true, force: true });
        fs.cpSync(backupFolder, target, { recursive: true });
      }
    }
    for (const file of ['package.json', 'index.html', 'vite.config.ts']) {
      const backupFile = path.join(src, file);
      if (fs.existsSync(backupFile)) {
        fs.copyFileSync(backupFile, path.join(APP_ROOT, file));
      }
    }
    return true;
  }

  readProjectDoc(projectDir, filename) {
    const allowed = new Set(['AGENTS.md', 'GEMINI.md', 'PROJECT_MEMORY.md']);
    if (!projectDir || !allowed.has(filename)) {
      throw new Error('Only AGENTS.md, GEMINI.md, and PROJECT_MEMORY.md can be accessed here.');
    }
    const target = path.join(projectDir, filename);
    if (!fs.existsSync(target)) return '';
    return fs.readFileSync(target, 'utf8');
  }

  writeProjectDoc(projectDir, filename, content) {
    const allowed = new Set(['AGENTS.md', 'GEMINI.md', 'PROJECT_MEMORY.md']);
    if (!projectDir || !allowed.has(filename)) {
      throw new Error('Only AGENTS.md, GEMINI.md, and PROJECT_MEMORY.md can be updated here.');
    }
    const target = path.join(projectDir, filename);
    fs.writeFileSync(target, String(content || ''), 'utf8');
    return true;
  }

  rebuildApp() {
    return new Promise((resolve) => {
      const isWin = process.platform === 'win32';
      const bin = isWin ? process.env.ComSpec || 'cmd.exe' : 'npm';
      const args = isWin ? ['/d', '/s', '/c', 'npm.cmd', 'run', 'build'] : ['run', 'build'];
      const child = spawn(bin, args, {
        cwd: APP_ROOT,
        windowsHide: true,
        shell: false
      });
      let output = '';
      child.stdout.on('data', (d) => (output += d.toString('utf8')));
      child.stderr.on('data', (d) => (output += d.toString('utf8')));
      child.on('close', (code) => {
        resolve({ ok: code === 0, code, output });
      });
      child.on('error', (err) => {
        resolve({ ok: false, code: -1, output: err.message });
      });
    });
  }

  saveWindowsEnvVar(name, value) {
    return new Promise((resolve, reject) => {
      const escaped = String(value).replace(/'/g, "''");
      const cmd = `[Environment]::SetEnvironmentVariable('${name}', '${escaped}', 'User')`;
      exec(`powershell.exe -NoProfile -Command "${cmd}"`, { windowsHide: true }, (err) => {
        if (err) reject(err);
        else {
          process.env[name] = value;
          resolve(true);
        }
      });
    });
  }
}

module.exports = {
  StudioStore,
  APP_ROOT,
  WORKSPACE_ROOT,
  DEFAULT_AGENTS,
  DEFAULT_ORCHESTRATION_MODELS
};
