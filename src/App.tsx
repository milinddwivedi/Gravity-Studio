import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentsView } from './components/AgentsView';
import { ChatCanvas } from './components/ChatCanvas';
import { CommandPaletteModal, type PaletteAction, type PaletteGroup } from './components/CommandPaletteModal';
import { LeftDrawer } from './components/LeftDrawer';
import { ModelPickerModal, type PullProgressInfo } from './components/ModelPickerModal';
import { NavRail } from './components/NavRail';
import { ParityDashboardView } from './components/ParityDashboardView';
import { PluginsView } from './components/PluginsView';
import type { PluginDetailTab } from './components/PluginDetailModal';
import { ProjectSettingsModal } from './components/ProjectSettingsModal';
import { ProjectsView } from './components/ProjectsView';
import { cleanGitStatusPath, parseUnifiedGitDiff, RightWorkbenchPanel } from './components/RightWorkbenchPanel';
import { SettingsModal, type SettingsTabId } from './components/SettingsModal';
import {
  applyAppearanceToDocument,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  resolveThemeMode
} from './utils/appearanceTheme';
import { ShortcutsModal } from './components/ShortcutsModal';
import { SkillsView } from './components/SkillsView';
import { TerminalDrawer } from './components/TerminalDrawer';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import type {
  ArtifactItem,
  BackgroundTaskEntry,
  BrowserCapture,
  ColorSeed,
  CustomAgent,
  EffortLevel,
  EngineStatus,
  FileNode,
  GeminiVaultState,
  ModelInfo,
  ModelProgress,
  NavSection,
  NoteItem,
  OrchestrationStatus,
  PermissionPreset,
  PermissionRequest,
  PlanApprovalRequest,
  PluginIntegrationItem,
  ProjectBrowserState,
  ProjectItem,
  ProjectNotesState,
  ProjectOverrideSettings,
  RightTab,
  SessionMessage,
  SideAgentRecord,
  SkillItem,
  StudioSettings,
  StudioState,
  ThemeMode,
  VerificationResult,
  WorkbenchTab
} from './types';

declare global {
  interface Window {
    gravityAPI: any;
    __gravityAudit?: {
      setTheme: (mode: ThemeMode, seed: ColorSeed) => void;
      setRightTab: (tab: RightTab) => void;
      setNav: (nav: NavSection) => void;
      openModelPicker: (open: boolean) => void;
      openSettings: (open: boolean, tab?: SettingsTabId) => void;
      openSlashMenu: (open: boolean) => void;
      setDraft: (text: string) => void;
      openCommandPalette?: (open: boolean) => void;
      openTerminal?: (open: boolean) => void;
      verifyOptimisticMessage?: (text: string) => { pass: boolean; visibleCount: number };
      verifyDedupeAndQueue?: () => { ok: boolean };
      verifyBrokenReplyDisclosure?: () => { ready: boolean };
      verifyHoverAndErrorCollapse?: () => { ok: boolean };
      verifyAntigravityWorkbench?: () => { ok: boolean };
      verifyTurnGroupingAndPromptCleanliness?: () => { ok: boolean };
      verifyRunActivityAndStatus?: (recoveryRunId: string, reviewRunId: string) => Promise<{ ready: boolean; recoveredRunStage?: string; childAgentStatus?: string }>;
      verifyProviderHealth?: () => Promise<{ localReachable: boolean; localModelCount: number }>;
    };
  }
}

const FALLBACK_NOTES: ProjectNotesState = {
  activeNoteId: 'default-note',
  notes: [
    {
      id: 'default-note',
      title: 'Project Ideas',
      content: '',
      todos: [],
      updatedAt: Date.now()
    }
  ]
};

function buildSmartChatTitle(prompt: string): string {
  let s = String(prompt || '').trim();
  if (!s) return 'Coding Chat';
  s = s.replace(/^\/(?:grill|enhance|plan|browser|review)\b\s*/i, '');
  s = s.replace(/https?:\/\/github\.com\/[^\s/]+\/([^\s/?#]+)/gi, '$1');
  s = s.replace(/https?:\/\/\S+/gi, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:i\s+want\s+to|please|can\s+you|could\s+you|help\s+me\s+to|help\s+me|let'?s)\s+/i, '').trim();
  if (!s) return 'Coding Chat';
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (s.length <= 44) return s;
  const cut = s.slice(0, 44);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace >= 18 ? cut.slice(0, lastSpace) : cut).replace(/[,:;.\-–—]+$/, '').trim();
}

const DEFAULT_BROWSER_STATE: ProjectBrowserState = {
  activeTabId: 'tab-1',
  tabs: [{ id: 'tab-1', title: 'Example', url: 'https://example.com' }]
};

function scoreGoogleCodingModel(key: string): number {
  const raw = String(key || '').toLowerCase();
  if (!raw.startsWith('google/')) return -1;
  const id = raw.slice(7);
  if (/\b(tts|image|imagen|veo|lyria|transcribe|audio|live|robotics|deep-research|embedding|nano-banana|computer-use|omni)\b/.test(id)) return -1;
  let base = -1;
  const ver = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
  if (ver) base = parseInt(ver[1], 10) * 1000 + (ver[2] ? parseInt(ver[2], 10) : 0) * 100;
  else if (id === 'gemini-pro-latest') base = 3050;
  else if (id === 'gemini-flash-latest') base = 2900;
  else if (id === 'gemini-flash-lite-latest') base = 2600;
  else if (/^antigravity-preview/.test(id)) base = id.includes('latest') ? 3970 : 3950;
  else if (/^gemma-(\d+)/.test(id)) base = 1500 + parseInt(id.match(/^gemma-(\d+)/)![1], 10) * 100;
  if (base < 0) return -1;
  let bonus = 0;
  if (/\b(neon|ultra)\b/.test(id)) bonus = 50;
  else if (/\bcustomtools\b/.test(id)) bonus = 42;
  else if (/\bpro\b/.test(id)) bonus = 40;
  else if (/\bhydrogen\b/.test(id)) bonus = 35;
  else if (/\bcarbon\b/.test(id)) bonus = 28;
  else if (/\bargon\b/.test(id)) bonus = 24;
  else if (/\bflash-lite\b|\blite\b/.test(id)) bonus = 10;
  else if (/\bflash\b/.test(id)) bonus = 20;
  if (/\bpreview\b/.test(id)) bonus -= 2;
  return base + bonus;
}

function getRankedGoogleCodingModels(list: ModelInfo[]): ModelInfo[] {
  return list
    .map((m) => ({ m, s: scoreGoogleCodingModel(m.key) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.m.key.localeCompare(b.m.key))
    .map((x) => x.m);
}

const DEFAULT_ORCHESTRATION_MODELS = {
  planner: 'opencode/subq-savant-1.4-free',
  builder: 'opencode/deepseek-v4.1-flash-free',
  reviewer: 'opencode/mimo-v2.6-flash-free',
  visual: 'opencode/nemotron-3.5-super-vl-free',
  researcher: 'opencode/subq-savant-1.4-free'
};

function msgSignature(list: SessionMessage[]): string {
  if (!Array.isArray(list) || list.length === 0) return '0';
  return list
    .map((m) => {
      const parts = Array.isArray(m.content) ? m.content : [];
      const partSig = parts
        .map((p) => `${p.type}:${p.text?.length || 0}:${p.state?.status || ''}`)
        .join(',');
      return `${m.id}|${m.type}|${m.time?.completed || ''}|${m.error ? 1 : 0}|${partSig}`;
    })
    .join(';');
}

const STANDARD_TAB_LABELS: Record<RightTab, string> = {
  team: 'Agents',
  plan: 'Artifacts',
  notepad: 'Notes',
  browser: 'Browser',
  files: 'Files',
  customize: 'Style'
};

const DEFAULT_WORKBENCH_TABS: WorkbenchTab[] = [
  { id: 'tab-files', kind: 'files', title: 'Files', closable: true },
  { id: 'tab-plan', kind: 'plan', title: 'Artifacts', closable: true },
  { id: 'tab-browser', kind: 'browser', title: 'Browser', closable: true }
];

function isValidWorkbenchTab(t: WorkbenchTab): boolean {
  if (t.kind === 'launcher' || t.kind === 'task') return false;
  if (t.kind === 'image' && t.imageDataUrl) return false;
  if (t.kind === 'file' && typeof t.filePath === 'string' && /[*?<>|]/.test(t.filePath)) return false;
  return true;
}

function sanitizeTabsForStorage(tabs: WorkbenchTab[]): WorkbenchTab[] {
  const cleaned = tabs.filter(isValidWorkbenchTab).slice(0, 12);
  return cleaned.length > 0 ? cleaned : DEFAULT_WORKBENCH_TABS;
}

function restoreWorkbenchState(
  saved: { tabs?: WorkbenchTab[]; activeTabId?: string } | null | undefined,
  defaultRightTab?: RightTab
): { tabs: WorkbenchTab[]; activeTabId: string } {
  const savedTabs = (Array.isArray(saved?.tabs) ? saved!.tabs! : []).filter(isValidWorkbenchTab);
  const isLegacyDefault =
    savedTabs.length === 3 &&
    savedTabs.some((tab) => tab.id === 'tab-team' && tab.kind === 'team') &&
    savedTabs.some((tab) => tab.id === 'tab-plan' && tab.kind === 'plan') &&
    savedTabs.some((tab) => tab.id === 'tab-browser' && tab.kind === 'browser');
  const tabs = isLegacyDefault
    ? DEFAULT_WORKBENCH_TABS
    : savedTabs.length > 0
      ? savedTabs.map((tab) => ({
          ...tab,
          title:
            tab.kind === 'team' && tab.title === 'Team'
              ? 'Agents'
              : tab.kind === 'plan' && tab.title === 'Plan'
                ? 'Artifacts'
                : tab.title
        }))
      : DEFAULT_WORKBENCH_TABS;
  const requestedTab = defaultRightTab === 'team' ? 'files' : defaultRightTab || 'files';
  const preferredId = isLegacyDefault && saved?.activeTabId === 'tab-team'
    ? 'tab-files'
    : saved?.activeTabId || `tab-${requestedTab}`;
  const activeTabId = tabs.some((tab) => tab.id === preferredId) ? preferredId : tabs[0]?.id || 'tab-files';
  return { tabs, activeTabId };
}

function flattenProjectPaths(nodes: FileNode[], baseDir: string, out: string[] = []): string[] {
  for (const n of nodes) {
    if (out.length >= 120) break;
    const rel = baseDir && n.path.startsWith(baseDir)
      ? n.path.slice(baseDir.length).replace(/^[\\/]+/, '')
      : n.name;
    if (!n.isDirectory) out.push(rel.replace(/\\/g, '/'));
    if (n.isDirectory && Array.isArray(n.children)) {
      flattenProjectPaths(n.children, baseDir, out);
    }
  }
  return out;
}

export default function App() {
  const [studioState, setStudioState] = useState<StudioState | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('chats');
  const [workbenchTabs, setWorkbenchTabs] = useState<WorkbenchTab[]>(DEFAULT_WORKBENCH_TABS);
  const [activeWorkbenchTabId, setActiveWorkbenchTabId] = useState<string>('tab-files');
  const [workbenchMaximized, setWorkbenchMaximized] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1460
  );
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTaskEntry[]>([]);
  const [gitDiffSummary, setGitDiffSummary] = useState<{
    files: Array<{ path: string; additions: number; deletions: number }>;
    totalAdd: number;
    totalDel: number;
  }>({ files: [], totalAdd: 0, totalDel: 0 });
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [commandPaletteCategory, setCommandPaletteCategory] = useState<PaletteGroup>('all');
  const [leftWidth, setLeftWidth] = useState(268);
  const [rightWidth, setRightWidth] = useState(450);
  const [draggingDivider, setDraggingDivider] = useState<'left' | 'right' | null>(null);
  const [status, setStatus] = useState<EngineStatus>({
    engine: { ok: false },
    ollama: { ok: false, models: [] },
    mcp: []
  });
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState(() =>
    window.localStorage.getItem('gravity-studio:selected-model') || 'opencode/deepseek-v4.1-flash-free'
  );
  const [activeAgentId, setActiveAgentId] = useState('auto');
  const [appVersion, setAppVersion] = useState('1.1.0');
  const [projectSettingsTarget, setProjectSettingsTarget] = useState<ProjectItem | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [attachedSkillIds, setAttachedSkillIds] = useState<string[]>([]);
  const [sideAgents, setSideAgents] = useState<SideAgentRecord[]>([]);
  const [orchestrationBySession, setOrchestrationBySession] = useState<Record<string, OrchestrationStatus>>({});
  const [busySessions, setBusySessions] = useState<Record<string, boolean>>({});
  const [busySessionProjectMap, setBusySessionProjectMap] = useState<Record<string, string>>({});
  const [liveModelBySession, setLiveModelBySession] = useState<Record<string, string>>({});
  const liveModelBySessionRef = useRef<Record<string, string>>({});
  liveModelBySessionRef.current = liveModelBySession;
  const [modelProgressBySession, setModelProgressBySession] = useState<Record<string, ModelProgress>>({});
  const [failoverHistoryBySession, setFailoverHistoryBySession] = useState<
    Record<string, Array<{ from: string; to: string; at: number }>>
  >({});
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [verifyingNow, setVerifyingNow] = useState(false);
  const [planApproval, setPlanApproval] = useState<PlanApprovalRequest | null>(null);
  const sendLockRef = useRef<boolean>(false);
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [pendingAttachment, setPendingAttachment] = useState<{
    dataUrl: string;
    label: string;
    contextText?: string;
  } | null>(null);
  const [draftText, setDraftText] = useState('');
  const [failoverBanner, setFailoverBanner] = useState<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('appearance');
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  const [geminiVault, setGeminiVault] = useState<GeminiVaultState | null>(null);
  const [plugins, setPlugins] = useState<PluginIntegrationItem[]>([]);
  const [pluginOpenRequest, setPluginOpenRequest] = useState<{ id: string; tab?: PluginDetailTab } | null>(null);
  const [switchingGeminiKey, setSwitchingGeminiKey] = useState(false);
  const [paidStandbyOffer, setPaidStandbyOffer] = useState<{ paidKeyId: string; paidLabel: string } | null>(null);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [grillNextTurn, setGrillNextTurn] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalOutput, setTerminalOutput] = useState('');
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [terminalLastExit, setTerminalLastExit] = useState<{ exitCode: number; durationMs: number } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<Array<{ id: string; text: string }>>([]);
  const [loadingSession, setLoadingSession] = useState(false);
  const [modelPickerInitialTab, setModelPickerInitialTab] = useState<'all' | 'favorites' | 'free' | 'offline'>('all');
  const [ollamaPullProgress, setOllamaPullProgress] = useState<Record<string, PullProgressInfo>>({});
  const [gitInfo, setGitInfo] = useState<{ isGit: boolean; branch: string; dirtyCount: number }>({
    isGit: false,
    branch: '',
    dirtyCount: 0
  });

  const resizingRef = useRef<'left' | 'right' | null>(null);
  const activeTerminalTaskIdRef = useRef<string | null>(null);
  const terminalStreamedRef = useRef(false);
  const openBrowserUrlRef = useRef<(url: string) => void>(() => {});
  const studioStateRef = useRef<StudioState | null>(null);
  studioStateRef.current = studioState;
  const pendingOptimisticRef = useRef<{
    sessionID: string;
    msg: SessionMessage;
    prevUserCount: number;
  } | null>(null);
  const skipSessionLoadRef = useRef<string | null>(null);
  const userPickedModelRef = useRef(false);
  const busySessionsRef = useRef<Record<string, boolean>>({});
  busySessionsRef.current = busySessions;
  const orchestrationBySessionRef = useRef<Record<string, OrchestrationStatus>>({});
  orchestrationBySessionRef.current = orchestrationBySession;
  const cancelledBySessionRef = useRef<Record<string, boolean>>({});
  const lastMsgSigRef = useRef('');
  const activeSessionIdRef = useRef<string | null>(null);
  const localToolMessagesRef = useRef<Record<string, SessionMessage[]>>({});
  const activeProjectRef = useRef<ProjectItem | null>(null);
  const shortcutCtxRef = useRef<any>({});
  const leftWidthRef = useRef(leftWidth);
  leftWidthRef.current = leftWidth;
  const rightWidthRef = useRef(rightWidth);
  rightWidthRef.current = rightWidth;
  activeSessionIdRef.current = activeSessionId;

  useEffect(() => {
    window.localStorage.setItem('gravity-studio:selected-model', selectedModelKey);
  }, [selectedModelKey]);

  const notify = useCallback((message: string, kind: 'success' | 'info' | 'error' = 'info') => {
    const id = 'toast-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const mergeWithOptimistic = useCallback((sessionID: string, serverMsgs: SessionMessage[]) => {
    const pending = pendingOptimisticRef.current;
    if (!pending || pending.sessionID !== sessionID) return serverMsgs;
    const serverUserCount = serverMsgs.filter((m) => m.type === 'user').length;
    if (serverUserCount > pending.prevUserCount) {
      pendingOptimisticRef.current = null;
      return serverMsgs;
    }
    return [...serverMsgs, pending.msg];
  }, []);

  const activeProject = useMemo(() => {
    if (!studioState) return null;
    return (
      studioState.projects.find((p) => p.id === studioState.activeProjectId) ||
      studioState.projects[0] ||
      null
    );
  }, [studioState]);
  activeProjectRef.current = activeProject;

  const activeAgent = useMemo<CustomAgent>(() => {
    const autoAgent: CustomAgent = {
      id: 'auto',
      name: 'Auto (Smart Router)',
      tagline: 'Automatically picks the best specialist for each prompt.',
      icon: 'sparkles',
      recommendedModel: 'auto',
      systemPrompt: ''
    };
    if (activeAgentId === 'auto') return autoAgent;
    const fallback: CustomAgent = {
      id: 'everyday-coder',
      name: 'Everyday Coder',
      tagline: 'Writes clean code and fixes bugs.',
      icon: 'code',
      recommendedModel: 'auto',
      systemPrompt: 'Be clear, helpful, and explain changes in plain English.'
    };
    if (!studioState) return autoAgent;
    return (
      studioState.customAgents.find((a) => a.id === activeAgentId) ||
      studioState.customAgents[0] ||
      fallback
    );
  }, [studioState, activeAgentId]);

  const selectedModel = useMemo(
    () => models.find((m) => m.key === selectedModelKey) || models[0],
    [models, selectedModelKey]
  );

  const isBusy = Boolean(activeSessionId && busySessions[activeSessionId]);
  const orchestration = activeSessionId ? orchestrationBySession[activeSessionId] || null : null;
  const busySessionIds = useMemo(
    () => Object.keys(busySessions).filter((k) => busySessions[k]),
    [busySessions]
  );
  const busyProjectIds = useMemo(
    () => Array.from(new Set(busySessionIds.map((sid) => busySessionProjectMap[sid]).filter(Boolean))),
    [busySessionIds, busySessionProjectMap]
  );
  const activeRunningSessionsCount = busySessionIds.length;
  const activeLiveModelKey = (activeSessionId && liveModelBySession[activeSessionId]) || selectedModelKey;
  const activeFailoverHistory = (activeSessionId && failoverHistoryBySession[activeSessionId]) || [];

  const effectiveOrchestrationModels = useMemo(() => {
    const saved = studioState?.settings.orchestrationModels || DEFAULT_ORCHESTRATION_MODELS;
    const defaults = DEFAULT_ORCHESTRATION_MODELS;
    const isPaidActive = geminiVault?.activeTier === 'paid';
    const eligibleGoogle = getRankedGoogleCodingModels(models).filter(
      (m) => isPaidActive || !m.freeTierZeroQuota
    );
    const isOfflineSelected = selectedModelKey.startsWith('ollama/');
    const isExplicitManualModel = Boolean(selectedModelKey && selectedModelKey !== 'gravity/auto');
    const followChatModel = studioState?.settings.builderFollowsChatModel !== false;
    const hasGoogleModel = selectedModelKey.startsWith('google/') && eligibleGoogle.length > 0;
    const hasCustomModel = (role: keyof typeof defaults) =>
      Boolean(saved[role] && saved[role] !== defaults[role]);

    const modelExists = (key: string) =>
      !key || key === 'gravity/auto' || models.length === 0 || models.some((m) => m.key === key);

    const pickRole = (role: keyof typeof defaults, fallback: string) => {
      const targetFallback = isExplicitManualModel && followChatModel ? selectedModelKey : fallback;
      const safeFallback = modelExists(targetFallback)
        ? targetFallback
        : models.find((m) => m.key === 'opencode/deepseek-v4.1-flash-free')?.key ||
          models.find((m) => m.key !== 'gravity/auto')?.key ||
          targetFallback;
      const configured = saved[role];
      if (!followChatModel && hasCustomModel(role) && modelExists(configured)) return configured;
      return isOfflineSelected ? selectedModelKey : safeFallback;
    };

    const chosenBuilder =
      studioState?.settings.builderFollowsChatModel === false
        ? saved.builder || defaults.builder
        : selectedModelKey || saved.builder || defaults.builder;
    const safeBuilder = modelExists(chosenBuilder)
      ? chosenBuilder
      : models.find((m) => m.key === 'opencode/deepseek-v4.1-flash-free')?.key ||
        models.find((m) => m.key !== 'gravity/auto')?.key ||
        defaults.builder;

    return {
      planner: pickRole('planner', hasGoogleModel ? eligibleGoogle[0].key : defaults.planner),
      builder: safeBuilder,
      reviewer: pickRole('reviewer', hasGoogleModel ? (eligibleGoogle[1] || eligibleGoogle[0]).key : defaults.reviewer),
      visual: pickRole('visual', hasGoogleModel ? eligibleGoogle[0].key : defaults.visual),
      researcher: pickRole('researcher', hasGoogleModel ? (eligibleGoogle[1] || eligibleGoogle[0]).key : defaults.researcher)
    };
  }, [studioState?.settings.orchestrationModels, studioState?.settings.builderFollowsChatModel, models, selectedModelKey, geminiVault?.activeTier]);
  const effectiveOrchestrationModelsRef = useRef<any>(effectiveOrchestrationModels);
  effectiveOrchestrationModelsRef.current = effectiveOrchestrationModels;

  // Track OS color scheme for System theme mode
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener?.(onChange);
    return () => mq.removeListener?.(onChange);
  }, []);

  const resolvedTheme = resolveThemeMode(studioState?.settings.themeMode, systemPrefersDark);

  // Sync M3 theme, typography, contrast, corners & custom colors on <html>
  useEffect(() => {
    applyAppearanceToDocument(studioState?.settings, systemPrefersDark);
  }, [
    studioState?.settings.themeMode,
    studioState?.settings.colorSeed,
    studioState?.settings.density,
    studioState?.settings.contrast,
    studioState?.settings.fontFamily,
    studioState?.settings.fontSizePx,
    studioState?.settings.fontSizeScale,
    studioState?.settings.cornerStyle,
    studioState?.settings.composerCurve,
    studioState?.settings.reducedMotion,
    studioState?.settings.lightTheme,
    studioState?.settings.darkTheme,
    systemPrefersDark
  ]);

  useEffect(() => {
    document.title = activeProject ? `${activeProject.name} — Gravity Studio` : 'Gravity Studio';
  }, [activeProject]);

  // Persist unsent draft per project
  useEffect(() => {
    if (!activeProject?.id) return;
    try {
      const saved = localStorage.getItem(`gravity_draft_${activeProject.id}`);
      if (saved !== null) setDraftText(saved);
      else setDraftText('');
    } catch (err: any) {
      notify(err?.message || 'Could not load draft', 'info');
    }
  }, [activeProject?.id]);

  useEffect(() => {
    if (!activeProject?.id) return;
    try {
      localStorage.setItem(`gravity_draft_${activeProject.id}`, draftText);
    } catch (err: any) {
      notify(err?.message || 'Could not save draft', 'info');
    }
  }, [activeProject?.id, draftText]);

  // Poll git branch + dirty state for active project
  useEffect(() => {
    if (!activeProject?.path) {
      setGitInfo({ isGit: false, branch: '', dirtyCount: 0 });
      return;
    }
    let cancelled = false;
    const pollGit = () => {
      window.gravityAPI
        .getGitBranch?.(activeProject.path)
        .then((res: any) => {
          if (!cancelled && res) setGitInfo(res);
        })
        .catch(() => notify('Failed to poll git branch', 'info'));
    };
    pollGit();
    const timer = setInterval(pollGit, 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeProject?.path]);

  const refreshGitSummary = useCallback(async (projectDir?: string) => {
    if (!projectDir) {
      setGitDiffSummary({ files: [], totalAdd: 0, totalDel: 0 });
      return;
    }
    try {
      const diffRes = await window.gravityAPI.getFullGitDiff(projectDir);
      const parsed = parseUnifiedGitDiff(diffRes?.fullDiff || '');
      if (parsed.length > 0) {
        setGitDiffSummary({
          files: parsed.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
          totalAdd: parsed.reduce((s, f) => s + f.additions, 0),
          totalDel: parsed.reduce((s, f) => s + f.deletions, 0)
        });
      } else if (Array.isArray(diffRes?.changedFiles) && diffRes.changedFiles.length > 0) {
        setGitDiffSummary({
          files: diffRes.changedFiles.map((p: string) => ({ path: cleanGitStatusPath(p), additions: 0, deletions: 0 })),
          totalAdd: 0,
          totalDel: 0
        });
      } else {
        setGitDiffSummary({ files: [], totalAdd: 0, totalDel: 0 });
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to refresh git summary', 'info');
    }
  }, []);

  const refreshWorkspaceFiles = useCallback(async (projectDir?: string) => {
    if (!projectDir) {
      setWorkspaceFiles([]);
      return;
    }
    try {
      const indexed = window.gravityAPI.indexWorkspaceFiles
        ? await window.gravityAPI.indexWorkspaceFiles(projectDir)
        : null;
      if (Array.isArray(indexed) && indexed.length > 0) {
        setWorkspaceFiles(indexed);
        return;
      }
      const tree = await window.gravityAPI.listFiles(projectDir).catch(() => []);
      if (Array.isArray(tree)) {
        setWorkspaceFiles(flattenProjectPaths(tree, projectDir));
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to refresh workspace files', 'info');
    }
  }, []);

  const refreshEngineData = useCallback(async (projectDir?: string) => {
    try {
      const [st, modRes, sk, sa, arts, vaultState, savedRuns, plugRes] = await Promise.all([
        window.gravityAPI.getStatus(),
        window.gravityAPI.listModels(projectDir),
        window.gravityAPI.listSkills(projectDir),
        window.gravityAPI.listSideAgents(projectDir),
        projectDir ? window.gravityAPI.listArtifacts(projectDir) : Promise.resolve([]),
        window.gravityAPI.listGeminiKeys ? window.gravityAPI.listGeminiKeys().catch(() => null) : Promise.resolve(null),
        window.gravityAPI.listOrchestrationRuns ? window.gravityAPI.listOrchestrationRuns(projectDir).catch(() => []) : Promise.resolve([]),
        window.gravityAPI.listPlugins ? window.gravityAPI.listPlugins({ directory: projectDir }).catch(() => null) : Promise.resolve(null)
      ]);
      setStatus(st);
      if (vaultState) setGeminiVault(vaultState);
      if (plugRes?.plugins) setPlugins(plugRes.plugins);
      if (modRes?.models) {
        setModels(modRes.models);
        const savedModel = window.localStorage.getItem('gravity-studio:selected-model');
        const hasValidSaved = Boolean(
          savedModel &&
            (savedModel === 'gravity/auto' || modRes.models.some((m: ModelInfo) => m.key === savedModel))
        );
        const currentModel = savedModel || selectedModelKey;
        const currentValid =
          currentModel === 'gravity/auto' ||
          modRes.models.some((m: ModelInfo) => m.key === currentModel);
        if ((!userPickedModelRef.current && !hasValidSaved) || (modRes.models.length > 0 && !currentValid)) {
          const isPaidActive = vaultState?.activeTier === 'paid';
          const verifiedFreeCloud = modRes.models.find(
            (m: ModelInfo) => m.key === 'opencode/deepseek-v4.1-flash-free'
          );
          const verifiedGoogle = getRankedGoogleCodingModels(modRes.models).find(
            (m: ModelInfo) => isPaidActive || (!m.freeTierZeroQuota && m.capabilityTestOutcome === 'verified-coding')
          );
          const fallbackDefault = verifiedGoogle || verifiedFreeCloud || modRes.models.find((m: ModelInfo) => m.key !== 'gravity/auto');
          if (fallbackDefault) {
            setSelectedModelKey(fallbackDefault.key);
            try {
              window.localStorage.setItem('gravity-studio:selected-model', fallbackDefault.key);
            } catch {}
          }
        }
      }
      if (Array.isArray(sk)) setSkills(sk);
      if (Array.isArray(sa)) setSideAgents(sa);
      if (Array.isArray(savedRuns)) {
        setOrchestrationBySession((prev) => {
          const next = { ...prev };
          for (const run of savedRuns) {
            if (run?.sessionID && (!next[run.sessionID] || Number(run.startedAt || 0) >= Number(next[run.sessionID].startedAt || 0))) {
              next[run.sessionID] = run;
            }
          }
          return next;
        });
      }
      if (Array.isArray(arts)) setArtifacts(arts);
      if (projectDir) {
        refreshWorkspaceFiles(projectDir);
        refreshGitSummary(projectDir);
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to refresh engine data', 'info');
    }
  }, [refreshGitSummary, refreshWorkspaceFiles]);

  // Keep provider indicators tied to the live services, including after Ollama
  // starts or stops while Gravity Studio remains open.
  // Bounded polling while MCP servers finish connecting after engine boot
  const hasPendingMcp =
    plugins.length === 0 ||
    plugins.some((p) => p.mcpEnabled && p.runtimeStatus === 'saved_not_loaded');

  useEffect(() => {
    if (!status.engine.ok || !hasPendingMcp || !window.gravityAPI.listPlugins) return;
    let cancelled = false;
    let ticks = 0;
    const poll = () => {
      if (cancelled) return;
      ticks += 1;
      window.gravityAPI
        .listPlugins({ directory: activeProject?.path })
        .then((res: any) => {
          if (!cancelled && res?.plugins) setPlugins(res.plugins);
        })
        .catch(() => {});
      if (ticks >= 12) window.clearInterval(timer);
    };
    const timer = window.setInterval(poll, 2000);
    const kick = window.setTimeout(poll, 800);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(kick);
    };
  }, [status.engine.ok, hasPendingMcp, activeProject?.path]);

  // Auto-recover online models if engine turns ready while online model list is still empty
  const onlineRecoveryRef = useRef<{ attempts: number; lastAt: number; wasOk: boolean }>({
    attempts: 0,
    lastAt: 0,
    wasOk: false
  });
  useEffect(() => {
    const isOk = Boolean(status.engine.ok);
    const becameOk = isOk && !onlineRecoveryRef.current.wasOk;
    onlineRecoveryRef.current.wasOk = isOk;
    if (!isOk) return;
    const onlineCount = models.filter((m) => !m.isOffline && m.key !== 'gravity/auto').length;
    if (onlineCount > 0) {
      onlineRecoveryRef.current.attempts = 0;
      return;
    }
    const now = Date.now();
    if (!becameOk && (onlineRecoveryRef.current.attempts >= 3 || now - onlineRecoveryRef.current.lastAt < 4000)) {
      return;
    }
    onlineRecoveryRef.current.attempts += 1;
    onlineRecoveryRef.current.lastAt = now;
    refreshEngineData(activeProjectRef.current?.path);
  }, [status.engine.ok, models, refreshEngineData]);

  useEffect(() => {
    let disposed = false;
    let checking = false;
    const refreshProviderStatus = async () => {
      if (disposed || checking || !window.gravityAPI?.getStatus) return;
      checking = true;
      try {
        const next = await window.gravityAPI.getStatus();
        if (!disposed && next) setStatus(next);
      } catch {
        if (!disposed) {
          setStatus((previous) => ({
            ...previous,
            engine: { ok: false, error: 'Could not check the model service.' },
            ollama: { ok: false, models: [], error: 'Could not check the local model service.' }
          }));
        }
      } finally {
        checking = false;
      }
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshProviderStatus();
    };
    const interval = window.setInterval(() => void refreshProviderStatus(), 15000);
    window.addEventListener('focus', refreshProviderStatus);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshProviderStatus);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  const refreshSessions = useCallback(async (projectDir?: string) => {
    if (!projectDir) return;
    try {
      const rawList = await window.gravityAPI.listSessions(projectDir);
      const list = (Array.isArray(rawList) ? rawList : []).filter(
        (s: any) => !(s?.parentID || s?.parentId || s?.parent_id)
      );
      setSessions(list);
      if (list.length > 0) {
        setActiveSessionId((prev) =>
          prev && list.some((s: any) => s.id === prev) ? prev : list[0].id
        );
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to refresh sessions', 'info');
    }
  }, []);

  // Boot sequence (register engine event listener BEFORE async calls so 'engine-ready' is never missed)
  useEffect(() => {
    let activeProjPath: string | undefined;
    const cleanupEvent = window.gravityAPI.onEngineEvent((evt: any) => {
        if (evt.type === 'engine-ready') {
          const curPath = activeProjectRef.current?.path || activeProjPath;
          refreshEngineData(curPath);
          if (curPath) refreshSessions(curPath);
        } else if (evt.type === 'session-messages-updated') {
          const curr = activeSessionIdRef.current;
          if (curr && evt.sessionID === curr) {
            const nextMsgs = mergeWithOptimistic(curr, [
              ...(evt.messages || []),
              ...(localToolMessagesRef.current[curr] || [])
            ]);
            const sig = msgSignature(nextMsgs);
            if (sig !== lastMsgSigRef.current) {
              lastMsgSigRef.current = sig;
              setMessages(nextMsgs);
            }
            setPermissions(Array.isArray(evt.permissions) ? evt.permissions : []);
          }
        } else if (evt.type === 'local-tool-activity') {
          const sessionID = String(evt.sessionID || '');
          const activity = evt.activity || {};
          if (!sessionID || !activity.id) return;
          const prior = localToolMessagesRef.current[sessionID] || [];
          const priorMessage = prior.find((message) => message.id === activity.id);
          const time = Number(activity.updatedAt || Date.now());
          const rawModelKey = String(activity.model || liveModelBySessionRef.current[sessionID] || 'ollama/local');
          const slashIdx = rawModelKey.indexOf('/');
          const modelRef = slashIdx > 0
            ? { providerID: rawModelKey.slice(0, slashIdx), id: rawModelKey.slice(slashIdx + 1) }
            : { providerID: 'ollama', id: rawModelKey };
          const toolMessage: SessionMessage = {
            id: activity.id,
            type: 'assistant',
            model: modelRef,
            content: [{
              type: 'tool',
              id: activity.id,
              name: String(activity.name || 'local tool'),
              state: {
                status: String(activity.status || 'done'),
                input: activity.input || {},
                output: activity.output || '',
                error: activity.error || undefined,
                title: activity.title || ''
              }
            }],
            time: {
              created: priorMessage?.time?.created || Number(activity.startedAt || time),
              ...(activity.status === 'running' ? {} : { completed: time })
            }
          };
          const nextLocal = prior.filter((message) => message.id !== activity.id);
          nextLocal.push(toolMessage);
          localToolMessagesRef.current[sessionID] = nextLocal.slice(-80);
          if (sessionID === activeSessionIdRef.current) {
            setMessages((current) => {
              const next = [...current.filter((message) => message.id !== activity.id), toolMessage];
              next.sort((a, b) => Number(a.time?.created || 0) - Number(b.time?.created || 0));
              lastMsgSigRef.current = msgSignature(next);
              return next;
            });
          }
        } else if (evt.type === 'permission-policy-notice') {
          notify(`Safety policy blocked ${evt.title || 'action'}: ${evt.reason || 'Restricted action'}`, 'error');
        } else if (evt.type === 'local-tool-approval-requested') {
          if (evt.sessionID === activeSessionIdRef.current && Array.isArray(evt.permissions)) {
            setPermissions((current) => [
              ...current.filter((permission) => !evt.permissions.some((incoming: PermissionRequest) => incoming.id === permission.id)),
              ...evt.permissions
            ]);
          }
        } else if (evt.type === 'local-tool-approval-resolved') {
          if (evt.sessionID === activeSessionIdRef.current) {
            setPermissions((current) => current.filter((permission) => permission.id !== evt.requestID));
          }
        } else if (evt.type === 'terminal-output') {
          const chunk = evt.text ?? evt.chunk ?? '';
          if (chunk) {
            terminalStreamedRef.current = true;
            setTerminalOutput((prev) => (prev + chunk).slice(-60000));
            const tid = activeTerminalTaskIdRef.current;
            if (tid) {
              setBackgroundTasks((prev) =>
                prev.map((t) =>
                  t.id === tid ? { ...t, output: (t.output + chunk).slice(-40000) } : t
                )
              );
            }
          }
        } else if (evt.type === 'browser-open-url' && evt.url) {
          openBrowserUrlRef.current?.(evt.url);
        } else if (evt.type === 'browser-blocked-url') {
          notify('Blocked unsafe URL navigation inside built-in browser.', 'error');
        } else if (evt.type === 'orchestration-status') {
          const st = evt.status || null;
          const sid = st?.sessionID || evt.sessionID || activeSessionIdRef.current;
          if (sid && st) {
            setOrchestrationBySession((prev) => ({ ...prev, [sid]: st }));
          }
        } else if (evt.type === 'active-model-changed') {
          if (evt.isChildSession) return;
          const sid = evt.sessionID || activeSessionIdRef.current;
          if (sid && evt.model) {
            setLiveModelBySession((prev) => ({ ...prev, [sid]: evt.model }));
            setModelProgressBySession((prev) => {
              if (!prev[sid]) return prev;
              const next = { ...prev };
              delete next[sid];
              return next;
            });
          }
        } else if (evt.type === 'model-progress' && !evt.isChildSession) {
          const sid = evt.sessionID || activeSessionIdRef.current;
          if (sid) {
            setModelProgressBySession((prev) => ({
              ...prev,
              [sid]: {
                model: String(evt.model || ''),
                elapsedMs: Number(evt.elapsedMs || 0),
                sinceLastProgressMs: Number(evt.sinceLastProgressMs || 0),
                timeToFirstTokenMs: typeof evt.timeToFirstTokenMs === 'number' ? evt.timeToFirstTokenMs : null,
                hasOutput: Boolean(evt.hasOutput),
                activeToolCount: Number(evt.activeToolCount || 0),
                completedToolCount: Number(evt.completedToolCount || 0),
                activeState: typeof evt.activeState === 'string' ? evt.activeState : undefined,
                ollamaActiveModel: evt.ollamaActiveModel ? String(evt.ollamaActiveModel) : null,
                maxWaitMs: Number(evt.maxWaitMs || 0),
                idleWaitMs: Number(evt.idleWaitMs || 0)
              }
            }));
          }
        } else if (evt.type === 'verification-result') {
          const ver: VerificationResult | null = evt.verification || null;
          setVerification(ver);
          if (ver) {
            const parsed = parseUnifiedGitDiff(ver.gitDiff?.fullDiff || '');
            if (parsed.length > 0) {
              setGitDiffSummary({
                files: parsed.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
                totalAdd: parsed.reduce((s, f) => s + f.additions, 0),
                totalDel: parsed.reduce((s, f) => s + f.deletions, 0)
              });
            }
            const verOutput = (ver.checks || [])
              .map((c) => `$ ${c.command} -> ${c.ok ? 'PASS' : 'FAIL'} (${c.exitCode})\n${c.output || ''}`)
              .join('\n\n');
            if (verOutput) {
              setBackgroundTasks((prev) => [
                {
                  id: `task-verify-${ver.timestamp || Date.now()}`,
                  title: `Auto-Check: ${ver.ok ? 'Passed' : 'Warnings'}`,
                  command: (ver.checks || []).map((c) => c.command).join(' && '),
                  status: ver.ok ? 'done' : 'error',
                  startedAt: (ver.timestamp || Date.now()) - 1000,
                  completedAt: ver.timestamp || Date.now(),
                  output: verOutput,
                  source: 'verification'
                },
                ...prev.slice(0, 24)
              ]);
            }
          }
        } else if (evt.type === 'side-agent-updated' && evt.sideAgent) {
          setSideAgents((prev) => {
            const idx = prev.findIndex((a) => a.id === evt.sideAgent.id);
            if (idx === -1) return [evt.sideAgent, ...prev];
            const copy = [...prev];
            copy[idx] = evt.sideAgent;
            return copy;
          });
        } else if (evt.type === 'plan-approval-needed') {
          const incoming = evt.approval || null;
          if (incoming) {
            setPlanApproval({
              ...incoming,
              sessionID: incoming.sessionID || activeSessionIdRef.current || undefined
            });
          } else {
            setPlanApproval(null);
          }
        } else if (evt.type === 'artifact-created' && evt.artifact) {
          setArtifacts((prev) => [evt.artifact, ...prev.filter((a) => a.id !== evt.artifact.id)]);
        } else if (evt.type === 'ollama-pull-progress' && evt.tag) {
          setOllamaPullProgress((prev) => ({
            ...prev,
            [evt.tag]: {
              tag: evt.tag,
              status: evt.status || 'Downloading...',
              percent: Number(evt.percent || 0),
              completed: evt.completed,
              total: evt.total,
              done: Boolean(evt.done),
              error: evt.error
            }
          }));
          if (evt.done && !evt.error) {
            notify(`${evt.tag} installed and ready in Gravity Studio!`, 'success');
            refreshEngineData(activeProjectRef.current?.path);
          } else if (evt.error) {
            notify(`Download paused (${evt.tag}): ${evt.error}`, 'error');
          }
        } else if (evt.type === 'gemini-vault-updated' && evt.vault) {
          setGeminiVault(evt.vault);
          window.gravityAPI?.listModels?.(activeProjectRef.current?.path).then((modRes: any) => {
            if (modRes?.models) setModels(modRes.models);
          }).catch(() => {});
        } else if (evt.type === 'gemini-free-exhausted' && evt.paidKeyId) {
          setPaidStandbyOffer({
            paidKeyId: evt.paidKeyId,
            paidLabel: evt.paidLabel || 'Gemini Paid'
          });
        } else if (evt.type === 'failover-notice') {
          if (evt.isChildSession) return;
          const sid = evt.sessionID || activeSessionIdRef.current;
          if (sid && evt.from && evt.to) {
            setFailoverHistoryBySession((prev) => ({
              ...prev,
              [sid]: [...(prev[sid] || []).slice(-11), { from: evt.from, to: evt.to, at: Date.now() }]
            }));
            setLiveModelBySession((prev) => ({ ...prev, [sid]: evt.to }));
          }
          if (evt.sessionID && evt.sessionID !== activeSessionIdRef.current) return;
          if (String(evt.to || '').startsWith('ollama/')) {
            setFailoverBanner(
              `Used offline fallback (${evt.toLabel}) for this turn — will automatically retry cloud models next turn.`
            );
          } else {
            setFailoverBanner(
              `Switched automatically from ${evt.from} to ${evt.toLabel} so you can keep coding.`
            );
            setSelectedModelKey(evt.to);
          }
        }
      });

    (async () => {
      window.gravityAPI.getAppInfo?.().then((info: any) => {
        if (info?.version) setAppVersion(info.version);
      }).catch(() => notify('Failed to get app info', 'info'));
      const st: StudioState = await window.gravityAPI.getState();
      setStudioState(st);
      setLeftWidth(Math.min(500, Math.max(180, st.settings.leftSidebarWidth || 256)));
      setRightWidth(Math.min(1400, Math.max(280, st.settings.rightPanelWidth || 460)));

      const proj =
        st.projects.find((p) => p.id === st.activeProjectId) || st.projects[0];
      activeProjPath = proj?.path;
      const savedWb = proj?.id ? st.settings.workbenchTabsByProject?.[proj.id] : null;
      const initialWorkbench = restoreWorkbenchState(savedWb, st.settings.defaultRightTab);
      setWorkbenchTabs(initialWorkbench.tabs);
      setActiveWorkbenchTabId(initialWorkbench.activeTabId);
      await refreshEngineData(proj?.path);
      if (proj?.path) await refreshSessions(proj.path);
    })();

    return () => {
      if (cleanupEvent) cleanupEvent();
    };
  }, [refreshEngineData, refreshSessions]);

  // Load messages when active session changes (skip if we just pushed an optimistic turn)
  useEffect(() => {
    if (!activeSessionId) {
      lastMsgSigRef.current = '0';
      setMessages([]);
      return;
    }
    if (skipSessionLoadRef.current === activeSessionId) {
      skipSessionLoadRef.current = null;
      return;
    }
    setLoadingSession(true);
    const activityHistory = typeof window.gravityAPI.getLocalToolActivities === 'function'
      ? window.gravityAPI.getLocalToolActivities(activeSessionId).catch(() => [])
      : Promise.resolve([]);
    Promise.all([window.gravityAPI.getMessages(activeSessionId), activityHistory])
      .then(([msgs, activities]: [SessionMessage[], any[]]) => {
        const localMessages: SessionMessage[] = (activities || []).map((activity: any) => {
          const completed = Number(activity.updatedAt || Date.now());
          const status = String(activity.status || 'done');
          const rawModelKey = String(activity.model || 'ollama/local');
          const slashIdx = rawModelKey.indexOf('/');
          const modelRef = slashIdx > 0
            ? { providerID: rawModelKey.slice(0, slashIdx), id: rawModelKey.slice(slashIdx + 1) }
            : { providerID: 'ollama', id: rawModelKey };
          return {
            id: String(activity.id),
            type: 'assistant',
            model: modelRef,
            content: [{
              type: 'tool',
              id: String(activity.id),
              name: String(activity.name || 'project activity'),
              state: {
                status: status === 'failed' ? 'error' : status,
                input: activity.input || {},
                output: activity.output || '',
                error: activity.error || undefined,
                title: activity.title || ''
              }
            }],
            time: { created: Number(activity.startedAt || completed), completed }
          } as SessionMessage;
        });
        const combinedLocal = new Map(localMessages.map((message) => [message.id, message]));
        for (const message of localToolMessagesRef.current[activeSessionId] || []) combinedLocal.set(message.id, message);
        const restoredLocal = Array.from(combinedLocal.values()).sort((a, b) => Number(a.time?.created || 0) - Number(b.time?.created || 0)).slice(-80);
        localToolMessagesRef.current[activeSessionId] = restoredLocal;
        const merged = mergeWithOptimistic(activeSessionId, [...(msgs || []), ...restoredLocal])
          .sort((a, b) => Number(a.time?.created || 0) - Number(b.time?.created || 0));
        lastMsgSigRef.current = msgSignature(merged);
        setMessages(merged);
      })
      .catch(() => {})
      .finally(() => setLoadingSession(false));
  }, [activeSessionId, mergeWithOptimistic]);

  // Keyboard shortcuts (bound once using ref so typing never tears down/re-attaches listeners)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctx = shortcutCtxRef.current;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && e.shiftKey && k === 'p') {
        e.preventDefault();
        setCommandPaletteCategory('all');
        setCommandPaletteOpen((v) => !v);
      } else if (e.ctrlKey && !e.shiftKey && k === 'p') {
        e.preventDefault();
        setCommandPaletteCategory('files');
        setCommandPaletteOpen(true);
      } else if (e.ctrlKey && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      } else if (e.ctrlKey && e.shiftKey && k === 'b') {
        e.preventDefault();
        ctx.updateSettings?.({ leftSidebarCollapsed: !(ctx.leftSidebarCollapsed ?? false) });
      } else if (e.ctrlKey && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (ctx.commandPaletteOpen) setCommandPaletteOpen(false);
        else if (ctx.shortcutsOpen) setShortcutsOpen(false);
        else if (ctx.modelPickerOpen) setModelPickerOpen(false);
        else if (ctx.settingsOpen) setSettingsOpen(false);
        else if (ctx.projectSettingsTarget) setProjectSettingsTarget(null);
      } else if (e.ctrlKey && !e.shiftKey && k === 'k') {
        e.preventDefault();
        setModelPickerOpen((v) => !v);
      } else if (e.ctrlKey && !e.shiftKey && k === 'n') {
        e.preventDefault();
        ctx.handleNewChat?.();
      } else if (e.ctrlKey && !e.shiftKey && k === 'b') {
        e.preventDefault();
        ctx.toggleBrowserTab?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Clamped Left & Right Panel Resizers (full range up to MIN_CHAT_WIDTH = 340px)
  useEffect(() => {
    const NAV_RAIL_WIDTH = 66;
    const MIN_CHAT_WIDTH = 340;

    const clampWidthsOnResize = () => {
      setViewportWidth(window.innerWidth);
      const settings = studioStateRef.current?.settings;
      const activeLeft = settings?.leftSidebarCollapsed ? 0 : leftWidthRef.current;
      const activeRight = settings?.rightPanelCollapsed ? 0 : rightWidthRef.current;
      const avail = window.innerWidth - NAV_RAIL_WIDTH - MIN_CHAT_WIDTH;
      if (activeLeft + activeRight > avail) {
        const overflow = activeLeft + activeRight - avail;
        if (activeRight > 0) {
          const nextR = Math.max(280, activeRight - overflow);
          setRightWidth(nextR);
        }
        if (activeLeft > 0 && activeLeft + Math.max(280, activeRight - overflow) > avail) {
          const nextL = Math.max(180, avail - Math.max(280, activeRight - overflow));
          setLeftWidth(nextL);
        }
      }
    };

    const onMove = (e: MouseEvent) => {
      const side = resizingRef.current;
      if (!side) return;
      const settings = studioStateRef.current?.settings;
      if (side === 'left') {
        const activeRight = settings?.rightPanelCollapsed ? 0 : rightWidthRef.current;
        const maxLeft = Math.max(
          180,
          Math.min(500, window.innerWidth - NAV_RAIL_WIDTH - activeRight - MIN_CHAT_WIDTH)
        );
        const nextLeft = Math.min(maxLeft, Math.max(180, e.clientX - NAV_RAIL_WIDTH));
        setLeftWidth(nextLeft);
      } else if (side === 'right') {
        const activeLeft = settings?.leftSidebarCollapsed ? 0 : leftWidthRef.current;
        const maxRight = Math.max(
          280,
          window.innerWidth - NAV_RAIL_WIDTH - activeLeft - MIN_CHAT_WIDTH
        );
        const nextRight = Math.min(maxRight, Math.max(280, window.innerWidth - e.clientX));
        setRightWidth(nextRight);
      }
    };

    const onUp = () => {
      const side = resizingRef.current;
      if (side) {
        resizingRef.current = null;
        setDraggingDivider(null);
        document.body.style.userSelect = '';
        if (side === 'left') {
          shortcutCtxRef.current.updateSettings?.({ leftSidebarWidth: leftWidthRef.current });
        } else {
          shortcutCtxRef.current.updateSettings?.({ rightPanelWidth: rightWidthRef.current });
        }
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('resize', clampWidthsOnResize);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('resize', clampWidthsOnResize);
    };
  }, []);

  // Visual & Interactive E2E Audit Controls
  useEffect(() => {
    window.__gravityAudit = {
      setTheme: (mode, seed) => {
        const nextResolved = resolveThemeMode(mode, systemPrefersDark);
        setStudioState((prev) => {
          if (!prev) return prev;
          const nextSettings: StudioSettings = {
            ...prev.settings,
            themeMode: mode,
            colorSeed: seed,
            lightTheme: nextResolved === 'light' ? { ...DEFAULT_LIGHT_THEME } : prev.settings.lightTheme,
            darkTheme: nextResolved === 'dark' ? { ...DEFAULT_DARK_THEME } : prev.settings.darkTheme
          };
          applyAppearanceToDocument(nextSettings, systemPrefersDark);
          const next = { ...prev, settings: nextSettings };
          studioStateRef.current = next;
          return next;
        });
        document.documentElement.setAttribute('data-theme', nextResolved);
        document.documentElement.setAttribute('data-seed', seed);
      },
      setRightTab: (tab) => setRightTab(tab),
      setNav: (nav) => setActiveNav(nav),
      openModelPicker: (open) => setModelPickerOpen(open),
      openSettings: (open, tab) => {
        if (open) setSettingsInitialTab(tab || 'appearance');
        setSettingsOpen(open);
      },
      openSlashMenu: (open) => setSlashMenuOpen(open),
      setDraft: (text) => setDraftText(text),
      openCommandPalette: (open) => setCommandPaletteOpen(open),
      openTerminal: (open) => setTerminalOpen(open),
      verifyOptimisticMessage: (text) => {
        const sid = 'audit-session-' + Date.now();
        const optMsg: SessionMessage = {
          id: 'temp-audit-' + Date.now(),
          type: 'user',
          text,
          metadata: { displayPrompt: text }
        };
        pendingOptimisticRef.current = { sessionID: sid, msg: optMsg, prevUserCount: 0 };
        skipSessionLoadRef.current = sid;
        setActiveSessionId(sid);
        const afterEmpty = mergeWithOptimistic(sid, []);
        lastMsgSigRef.current = msgSignature(afterEmpty);
        setMessages(afterEmpty);
        const pass = afterEmpty.some((m) => m.id === optMsg.id && (m.metadata?.displayPrompt || m.text) === text);
        pendingOptimisticRef.current = null;
        return { pass, visibleCount: afterEmpty.length };
      },
      verifyDedupeAndQueue: () => {
        const dupPrompt = 'I want to delete the queue recordings as well, right now it is restricting.';
        const sid = 'audit-dedupe-' + Date.now();
        skipSessionLoadRef.current = sid;
        setActiveSessionId(sid);
        const sample: SessionMessage[] = [
          ...Array.from({ length: 5 }, (_, idx) => ({
            id: `dup-u-${idx}`,
            type: 'user' as const,
            text: dupPrompt,
            metadata: { displayPrompt: dupPrompt }
          })),
          {
            id: 'raw-tool-a1',
            type: 'assistant' as const,
            model: { providerID: 'ollama', id: 'qwen2.5-coder:3b' },
            time: { created: Date.now(), completed: Date.now() },
            content: [
              {
                type: 'text',
                text: '{"name": "read", "arguments": {"path": "src/voxlocal/storage/database.py"}}'
              }
            ]
          }
        ];
        lastMsgSigRef.current = msgSignature(sample);
        setMessages(sample);
        setBusySessions({ [sid]: true });
        setQueuedMessages([{ id: 'q-audit-1', text: 'Now also verify database cleanup' }]);
        return { ok: true };
      },
      verifyBrokenReplyDisclosure: () => {
        const now = Date.now();
        const sid = `audit-broken-replies-${now}`;
        const prompt = 'Change the empty-chat heading to "What would you like to build?"';
        const sample: SessionMessage[] = [
          { id: `broken-user-${now}`, type: 'user', text: prompt, metadata: { displayPrompt: prompt } },
          {
            id: `broken-tool-${now}`,
            type: 'assistant',
            model: { providerID: 'ollama', id: 'qwen2.5-coder:3b' },
            time: { created: now - 2000, completed: now - 1000 },
            content: [{ type: 'text', text: '{"name":"edit","arguments":{"path":"src/App.tsx","oldString":"What shall we build next?","newString":"What would you like to build?"}}' }]
          },
          {
            id: `broken-limit-${now}`,
            type: 'assistant',
            model: { providerID: 'google', id: 'gemini-4-neon' },
            time: { created: now - 900, completed: now },
            content: [{ type: 'text', text: "I'm sorry, but I cannot proceed with your request at the moment due to the rate limit error. Please upgrade your tier on AI Studio to use this service." }]
          }
        ];
        skipSessionLoadRef.current = sid;
        setActiveSessionId(sid);
        lastMsgSigRef.current = msgSignature(sample);
        setMessages(sample);
        setBusySessions({});
        setQueuedMessages([]);
        return { ready: true };
      },
      verifyHoverAndErrorCollapse: () => {
        const sid = 'audit-errors-' + Date.now();
        skipSessionLoadRef.current = sid;
        setActiveSessionId(sid);
        const prompt = 'Fix bugs in my project cleanly';
        const sample: SessionMessage[] = [
          {
            id: 'err-u-1',
            type: 'user',
            text: prompt,
            metadata: { displayPrompt: prompt }
          },
          ...['deepseek-v4.1-flash-free', 'mimo-v2.6-flash-free', 'big-pickle', 'flint-v1.1-free', 'hy4-flash-free'].map(
            (m, i) => ({
              id: `err-a-${i}`,
              type: 'assistant' as const,
              model: { providerID: 'opencode', id: m },
              time: { created: Date.now(), completed: Date.now() },
              content: [],
              error: {
                type: 'provider.free-limit',
                message: 'Free usage limit reached. Subscribe to keep going.',
                status: 429
              }
            })
          )
        ];
        lastMsgSigRef.current = msgSignature(sample);
        setMessages(sample);
        setBusySessions({});
        setQueuedMessages([]);
        return { ok: true };
      },
      verifyTurnGroupingAndPromptCleanliness: () => {
        const sid = 'audit-turn-group-' + Date.now();
        skipSessionLoadRef.current = sid;
        setActiveSessionId(sid);
        const now = Date.now();
        const sample: SessionMessage[] = [
          {
            id: 'tg-u-1',
            type: 'user',
            text: '[Active Persona: Everyday Coder]\n[AUTONOMOUS EXECUTION MANDATE]\n\nUser Request:\nFix the discount bug in src/cart.js'
          },
          {
            id: 'tg-a-1',
            type: 'assistant',
            model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' },
            time: { created: now - 10000, completed: now - 8000 },
            content: [
              { type: 'reasoning', text: 'Checking cart.js first.' },
              { type: 'tool', id: 't1', name: 'read', state: { status: 'completed', input: { filePath: 'src/cart.js' } } }
            ]
          },
          {
            id: 'tg-u-internal',
            type: 'user',
            text: '[Gravity Studio local tool result]\nResult: read finished',
            metadata: { localToolContinuation: true, isInternalTurn: true }
          },
          {
            id: 'tg-a-2',
            type: 'assistant',
            model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' },
            time: { created: now - 7000, completed: now - 4000 },
            content: [
              { type: 'tool', id: 't2', name: 'edit', state: { status: 'completed', input: { filePath: 'src/cart.js', oldString: '+', newString: '-' } } }
            ]
          },
          {
            id: 'tg-a-3',
            type: 'assistant',
            model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' },
            time: { created: now - 3000, completed: now },
            content: [
              { type: 'text', text: 'Fixed the discount subtraction bug in `src/cart.js` and verified tests pass.' }
            ]
          }
        ];
        lastMsgSigRef.current = msgSignature(sample);
        setMessages(sample);
        setBusySessions({});
        setQueuedMessages([]);
        return { ok: true };
      },
      verifyAntigravityWorkbench: () => {
        const sid = 'audit-workbench-' + Date.now();
        skipSessionLoadRef.current = sid;
        setActiveSessionId(sid);
        const now = Date.now();
        const sample: SessionMessage[] = [
          {
            id: 'wb-u-1',
            type: 'user',
            text: 'Update the workbench tabs and verify the build.',
            metadata: { displayPrompt: 'Update the workbench tabs and verify the build.' }
          },
          {
            id: 'wb-a-1',
            type: 'assistant',
            model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free' },
            time: { created: now - 14000, completed: now },
            content: [
              { type: 'reasoning', text: 'Inspecting src/App.tsx and ChatCanvas.tsx before wiring workbench tabs.' },
              {
                type: 'tool',
                id: 'tl-1',
                name: 'read',
                state: { status: 'completed', input: { filePath: 'src/App.tsx', offset: 1, limit: 80 } }
              },
              {
                type: 'tool',
                id: 'tl-2',
                name: 'edit',
                state: {
                  status: 'completed',
                  input: {
                    filePath: 'src/components/ChatCanvas.tsx',
                    oldString: 'const old = 1;',
                    newString: 'const updated = 1;\nconst ready = true;'
                  }
                }
              },
              {
                type: 'tool',
                id: 'tl-3',
                name: 'bash',
                state: {
                  status: 'completed',
                  input: { command: 'npm run typecheck', description: 'Run TypeScript verification' },
                  output: 'tsc --noEmit exited 0 cleanly.'
                }
              },
              {
                type: 'text',
                text: 'Updated `src/App.tsx` and `src/components/ChatCanvas.tsx`, and verified `npm run typecheck` passed cleanly.'
              }
            ]
          }
        ];
        lastMsgSigRef.current = msgSignature(sample);
        setMessages(sample);
        setGitDiffSummary({
          files: [
            { path: 'src/App.tsx', additions: 12, deletions: 4 },
            { path: 'src/components/ChatCanvas.tsx', additions: 18, deletions: 6 }
          ],
          totalAdd: 30,
          totalDel: 10
        });
        setBusySessions({});
        setQueuedMessages([]);
        return { ok: true };
      },
      verifyRunActivityAndStatus: async (recoveryRunId, reviewRunId) => {
        const projectDir = activeProjectRef.current?.path;
        const [runs, agents] = await Promise.all([
          window.gravityAPI.listOrchestrationRuns(projectDir || undefined),
          window.gravityAPI.listSideAgents(projectDir || undefined)
        ]);
        const savedRuns = Array.isArray(runs) ? runs as OrchestrationStatus[] : [];
        const savedAgents = Array.isArray(agents) ? agents as SideAgentRecord[] : [];
        const recoveredRun = savedRuns.find((run) => run.runId === recoveryRunId);
        const reviewRun = savedRuns.find((run) => run.runId === reviewRunId);
        if (!recoveredRun || !reviewRun) return { ready: false };
        const sid = reviewRun.sessionID;
        const now = Date.now();
        const prompt = reviewRun.userPrompt || 'Review this saved task.';
        skipSessionLoadRef.current = sid;
        setActiveNav('chats');
        setActiveSessionId(sid);
        const sample: SessionMessage[] = [{
          id: `activity-audit-user-${now}`,
          type: 'user',
          text: prompt,
          metadata: { displayPrompt: prompt }
        }];
        lastMsgSigRef.current = msgSignature(sample);
        setMessages(sample);
        setBusySessions({});
        setVerification(null);
        setGitDiffSummary({ files: [], totalAdd: 0, totalDel: 0 });
        setQueuedMessages([]);
        setOrchestrationBySession((prev) => ({
          ...prev,
          [recoveredRun.sessionID]: recoveredRun,
          [sid]: reviewRun
        }));
        setSideAgents(savedAgents);
        const childAgent = savedAgents.find((agent) => agent.parentSessionID === sid);
        return {
          ready: recoveredRun.stage === 'interrupted' && recoveredRun.steps.some((step) => step.status === 'interrupted') && reviewRun.stage === 'done_with_issues' && reviewRun.reviewVerdict === 'NEEDS_ATTENTION' && childAgent?.status === 'interrupted',
          recoveredRunStage: recoveredRun.stage,
          childAgentStatus: childAgent?.status
        };
      },
      verifyProviderHealth: async () => {
        const liveStatus = await window.gravityAPI.getStatus();
        setStatus(liveStatus);
        return {
          localReachable: Boolean(liveStatus?.ollama?.ok),
          localModelCount: Array.isArray(liveStatus?.ollama?.models) ? liveStatus.ollama.models.length : 0
        };
      }
    };
  }, [mergeWithOptimistic]);

  const updateStudioState = async (patch: Partial<StudioState>) => {
    const updated = await window.gravityAPI.updateState(patch);
    studioStateRef.current = updated;
    setStudioState(updated);
  };

  const updateSettings = useCallback(async (patch: Partial<StudioSettings>) => {
    const cur = studioStateRef.current;
    if (!cur) return;
    const optimisticSettings = { ...cur.settings, ...patch };
    const optimisticState = { ...cur, settings: optimisticSettings };
    studioStateRef.current = optimisticState;
    setStudioState(optimisticState);
    const updated = await window.gravityAPI.updateState({
      settings: optimisticSettings
    });
    if (updated) {
      const merged = {
        ...updated,
        settings: {
          ...updated.settings,
          ...(studioStateRef.current?.settings || {})
        }
      };
      studioStateRef.current = merged;
      setStudioState(merged);
    }
  }, []);

  const persistWorkbench = useCallback((nextTabs: WorkbenchTab[], nextActiveId: string) => {
    const projId = activeProjectRef.current?.id;
    if (!projId) return;
    const sanitized = sanitizeTabsForStorage(nextTabs);
    const validActive = sanitized.some((t) => t.id === nextActiveId)
      ? nextActiveId
      : sanitized[0].id;
    const curMap = studioStateRef.current?.settings.workbenchTabsByProject || {};
    updateSettings({
      workbenchTabsByProject: {
        ...curMap,
        [projId]: { tabs: sanitized, activeTabId: validActive }
      }
    });
  }, [updateSettings]);

  const selectWorkbenchTab = useCallback(
    (id: string) => {
      setActiveWorkbenchTabId(id);
      persistWorkbench(workbenchTabs, id);
    },
    [persistWorkbench, workbenchTabs]
  );

  const openWorkbenchTab = useCallback(
    (tab: WorkbenchTab) => {
      if (studioStateRef.current?.settings.rightPanelCollapsed) {
        updateSettings({ rightPanelCollapsed: false });
      }
      setWorkbenchTabs((prev) => {
        const cleaned =
          tab.id !== 'tab-launcher' ? prev.filter((t) => t.id !== 'tab-launcher') : prev;
        const idx = cleaned.findIndex((t) => t.id === tab.id);
        let nextTabs: WorkbenchTab[];
        if (idx !== -1) {
          const copy = [...cleaned];
          copy[idx] = { ...copy[idx], ...tab };
          nextTabs = copy;
        } else {
          nextTabs = [...cleaned, tab];
        }
        persistWorkbench(nextTabs, tab.id);
        return nextTabs;
      });
      setActiveWorkbenchTabId(tab.id);
      setActiveNav('chats');
    },
    [persistWorkbench, updateSettings]
  );

  const setRightTab = useCallback(
    (tab: RightTab) => {
      openWorkbenchTab({
        id: `tab-${tab}`,
        kind: tab,
        title: STANDARD_TAB_LABELS[tab] || tab,
        closable: true
      });
    },
    [openWorkbenchTab]
  );

  const openFileTab = useCallback(
    (relPath: string, startLine?: number, endLine?: number) => {
      const clean = relPath.trim().replace(/^@/, '').replace(/\\/g, '/');
      const base = clean.split('/').pop() || clean;
      openWorkbenchTab({
        id: `file-${clean}`,
        kind: 'file',
        title: base,
        closable: true,
        filePath: clean,
        startLine,
        endLine
      });
    },
    [openWorkbenchTab]
  );

  const openReviewTab = useCallback(() => {
    openWorkbenchTab({
      id: 'tab-review',
      kind: 'review',
      title: 'Review',
      closable: true
    });
  }, [openWorkbenchTab]);

  const openImageTab = useCallback(
    (srcOrPath: string, label?: string) => {
      const isData = /^data:image\//i.test(srcOrPath);
      const base = label || (isData ? 'Screenshot' : srcOrPath.split(/[\\/]/).pop() || 'Image');
      openWorkbenchTab({
        id: `img-${base}-${isData ? srcOrPath.length : srcOrPath}`,
        kind: 'image',
        title: base,
        closable: true,
        imageDataUrl: isData ? srcOrPath : undefined,
        filePath: isData ? undefined : srcOrPath,
        imageLabel: base
      });
    },
    [openWorkbenchTab]
  );

  const openTaskTab = useCallback(
    (taskId: string) => {
      const existing = backgroundTasks.find((t) => t.id === taskId);
      openWorkbenchTab({
        id: `task-${taskId}`,
        kind: 'task',
        title: existing?.title?.slice(0, 26) || 'Task Output',
        closable: true,
        taskId
      });
    },
    [backgroundTasks, openWorkbenchTab]
  );

  const openCommandOutputTab = useCallback(
    (title: string, command?: string, output?: string, existingTaskId?: string) => {
      if (existingTaskId) {
        openTaskTab(existingTaskId);
        return;
      }
      const id = `cmd-out-${Date.now()}`;
      setBackgroundTasks((prev) => [
        {
          id,
          title: title || command || 'Command Output',
          command,
          status: 'done',
          startedAt: Date.now(),
          completedAt: Date.now(),
          output: output || '(No output captured)',
          source: 'terminal'
        },
        ...prev.slice(0, 24)
      ]);
      openWorkbenchTab({
        id: `task-${id}`,
        kind: 'task',
        title: (title || command || 'Output').slice(0, 26),
        closable: true,
        taskId: id
      });
    },
    [openTaskTab, openWorkbenchTab]
  );

  const openSideQuestionTab = useCallback(
    (initialQuote?: string) => {
      if (!initialQuote) {
        const existing = workbenchTabs.find((t) => t.kind === 'side-question' && !t.initialQuote);
        if (existing) {
          setActiveWorkbenchTabId(existing.id);
          if (studioStateRef.current?.settings.rightPanelCollapsed) {
            updateSettings({ rightPanelCollapsed: false });
          }
          persistWorkbench(workbenchTabs, existing.id);
          return;
        }
      }
      const id = `sq-${Date.now()}`;
      openWorkbenchTab({
        id,
        kind: 'side-question',
        title: initialQuote ? `Side: ${initialQuote.slice(0, 18)}` : 'Side Question',
        closable: true,
        initialQuote
      });
    },
    [openWorkbenchTab, workbenchTabs, persistWorkbench, updateSettings]
  );

  const openLauncherTab = useCallback(() => {
    openWorkbenchTab({
      id: 'tab-launcher',
      kind: 'launcher',
      title: 'New Tab',
      closable: true
    });
  }, [openWorkbenchTab]);

  const closeWorkbenchTab = useCallback((id: string) => {
    setWorkbenchTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((t) => t.id === id);
      const next = prev.filter((t) => t.id !== id);
      let resolvedActive = activeWorkbenchTabId;
      if (activeWorkbenchTabId === id) {
        const fallback = next[Math.max(0, idx - 1)] || next[0];
        resolvedActive = fallback?.id || '';
        setActiveWorkbenchTabId(resolvedActive);
      }
      persistWorkbench(next, resolvedActive);
      return next;
    });
  }, [activeWorkbenchTabId, persistWorkbench]);

  const reorderWorkbenchTabs = useCallback((fromId: string, toId: string) => {
    if (fromId === toId) return;
    setWorkbenchTabs((prev) => {
      const copy = [...prev];
      const fromIdx = copy.findIndex((t) => t.id === fromId);
      const toIdx = copy.findIndex((t) => t.id === toId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      persistWorkbench(copy, activeWorkbenchTabId);
      return copy;
    });
  }, [activeWorkbenchTabId, persistWorkbench]);

  const renameWorkbenchTab = useCallback((id: string, title: string) => {
    setWorkbenchTabs((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, title } : t));
      persistWorkbench(next, activeWorkbenchTabId);
      return next;
    });
  }, [activeWorkbenchTabId, persistWorkbench]);

  const closeOtherWorkbenchTabs = useCallback((keepId: string) => {
    setWorkbenchTabs((prev) => {
      const keep = prev.filter((t) => t.id === keepId || t.closable === false);
      const next = keep.length > 0 ? keep : prev.slice(0, 1);
      const nextActive = next.some((t) => t.id === keepId) ? keepId : next[0].id;
      setActiveWorkbenchTabId(nextActive);
      persistWorkbench(next, nextActive);
      return next;
    });
  }, [persistWorkbench]);

  const closeWorkbenchTabsToRight = useCallback((tabId: string) => {
    setWorkbenchTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return prev;
      const next = prev.filter((t, i) => i <= idx || t.closable === false);
      const nextActive = next.some((t) => t.id === activeWorkbenchTabId) ? activeWorkbenchTabId : tabId;
      setActiveWorkbenchTabId(nextActive);
      persistWorkbench(next, nextActive);
      return next;
    });
  }, [activeWorkbenchTabId, persistWorkbench]);

  const handleSelectProject = async (projectId: string) => {
    if (!studioState) return;
    pendingOptimisticRef.current = null;
    setQueuedMessages([]);
    setVerification(null);
    setBackgroundTasks([]);
    setTerminalOutput('');
    setTerminalLastExit(null);
    const proj = studioState.projects.find((p) => p.id === projectId);
    const savedWb = studioState.settings.workbenchTabsByProject?.[projectId];
    const nextWorkbench = restoreWorkbenchState(savedWb, studioState.settings.defaultRightTab);
    setWorkbenchTabs(nextWorkbench.tabs);
    setActiveWorkbenchTabId(nextWorkbench.activeTabId);
    await updateStudioState({ activeProjectId: projectId });
    setActiveNav('chats');
    if (proj?.path) {
      await refreshEngineData(proj.path);
      await refreshSessions(proj.path);
    }
  };

  const handleAddProject = async () => {
    const picked = await window.gravityAPI.pickFolder();
    if (!picked || !studioState) return;
    const existing = studioState.projects.find(
      (p) => p.path.toLowerCase() === picked.toLowerCase()
    );
    if (existing) {
      await handleSelectProject(existing.id);
      return;
    }
    const newProj = {
      id: 'proj-' + Date.now(),
      name: picked.split(/[\\/]/).pop() || picked,
      path: picked
    };
    await updateStudioState({
      projects: [newProj, ...studioState.projects],
      activeProjectId: newProj.id
    });
    await refreshEngineData(newProj.path);
    await refreshSessions(newProj.path);
  };

  const ensureSessionForProject = async (titleHint = 'New Coding Chat', modelKey = selectedModelKey) => {
    if (activeSessionId) return activeSessionId;
    if (!activeProject) return null;
    const created = await window.gravityAPI.createSession({
      title: titleHint.slice(0, 42),
      directory: activeProject.path,
      model: modelKey
    });
    skipSessionLoadRef.current = created.id;
    setActiveSessionId(created.id);
    await refreshSessions(activeProject.path);
    return created.id as string;
  };

  const handleNewChat = async (forProjectId?: string) => {
    const targetProj =
      (forProjectId && studioState?.projects.find((p) => p.id === forProjectId)) || activeProject;
    if (!targetProj) return;
    if (forProjectId && forProjectId !== activeProject?.id) {
      await updateStudioState({ activeProjectId: forProjectId });
      await refreshEngineData(targetProj.path);
    }
    const autoPref = studioState?.settings.autoModelNetworkPreference || 'either';
    const initialModel = selectedModelKey === 'gravity/auto'
      ? models.find((model) =>
          model.key !== 'gravity/auto' &&
          model.runtimeReady !== false &&
          (autoPref === 'either' || (autoPref === 'offline') === Boolean(model.isOffline))
        )?.key || (autoPref === 'offline' ? 'ollama/qwen3:8b' : 'opencode/deepseek-v4.1-flash-free')
      : selectedModelKey;
    const created = await window.gravityAPI.createSession({
      title: `Chat · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      directory: targetProj.path,
      model: initialModel
    });
    pendingOptimisticRef.current = null;
    skipSessionLoadRef.current = created.id;
    lastMsgSigRef.current = '0';
    setActiveSessionId(created.id);
    setMessages([]);
    setQueuedMessages([]);
    setVerification(null);
    setPlanApproval(null);
    setActiveNav('chats');
    await refreshSessions(targetProj.path);
  };

  const handleReorderProjects = async (draggedId: string, targetId: string) => {
    if (!studioState || draggedId === targetId) return;
    const list = [...studioState.projects];
    const fromIdx = list.findIndex((p) => p.id === draggedId);
    const toIdx = list.findIndex((p) => p.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    await updateStudioState({ projects: list });
  };

  const handleReorderSessions = async (draggedId: string, targetId: string) => {
    if (!studioState || !activeProject || draggedId === targetId) return;
    const existingOrder = studioState.settings.sessionOrderByProject?.[activeProject.id] || [];
    const curIds = sessions.map((s) => s.id);
    const merged = [
      ...existingOrder.filter((id) => curIds.includes(id)),
      ...curIds.filter((id) => !existingOrder.includes(id))
    ];
    const fromIdx = merged.indexOf(draggedId);
    const toIdx = merged.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = merged.splice(fromIdx, 1);
    merged.splice(toIdx, 0, moved);
    await updateSettings({
      sessionOrderByProject: {
        ...(studioState.settings.sessionOrderByProject || {}),
        [activeProject.id]: merged
      }
    });
  };

  const handleToggleProjectCollapse = async (projectId: string) => {
    const cur = studioState?.settings.collapsedProjectIds || [];
    const next = cur.includes(projectId)
      ? cur.filter((id) => id !== projectId)
      : [...cur, projectId];
    await updateSettings({ collapsedProjectIds: next });
  };

  const handleSaveProjectSettings = async (
    projectId: string,
    nextName: string,
    nextOverrides: ProjectOverrideSettings
  ) => {
    if (!studioState) return;
    const nextProjects = studioState.projects.map((p) =>
      p.id === projectId ? { ...p, name: nextName } : p
    );
    await updateStudioState({
      projects: nextProjects,
      settings: {
        ...studioState.settings,
        projectSettingsById: {
          ...(studioState.settings.projectSettingsById || {}),
          [projectId]: nextOverrides
        }
      }
    });
  };

  const handleDeleteSession = async (sessionId: string) => {
    await window.gravityAPI.deleteSession(sessionId);
    if (studioState) {
      const nextTitles = { ...(studioState.settings.sessionTitles || {}) };
      delete nextTitles[sessionId];
      await updateSettings({
        pinnedSessionIds: (studioState.settings.pinnedSessionIds || []).filter((id) => id !== sessionId),
        archivedSessionIds: (studioState.settings.archivedSessionIds || []).filter((id) => id !== sessionId),
        sessionTitles: nextTitles
      });
    }
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setMessages([]);
    }
    if (activeProject) await refreshSessions(activeProject.path);
  };

  const handleTogglePinSession = async (sessionId: string) => {
    const cur = studioState?.settings.pinnedSessionIds || [];
    const next = cur.includes(sessionId)
      ? cur.filter((id) => id !== sessionId)
      : [...cur, sessionId];
    await updateSettings({ pinnedSessionIds: next });
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    const cur = studioState?.settings.sessionTitles || {};
    await updateSettings({ sessionTitles: { ...cur, [sessionId]: title } });
  };

  const handleSend = async (
    rawText: string,
    overrideModelKey?: string,
    displayPromptOverride?: string
  ) => {
    if (!activeProject || sendLockRef.current || (activeSessionId && busySessions[activeSessionId])) return;
    const userPrompt = rawText.trim() || (pendingAttachment ? 'Please analyze this screenshot.' : '');
    if (!userPrompt) return;
    sendLockRef.current = true;

    const isGrillTurn = grillNextTurn || /^\/grill\b/i.test(userPrompt);
    const cleanPrompt = userPrompt.replace(/^\/grill\s*/i, '').trim() || userPrompt;
    let requestModelKey = overrideModelKey || selectedModelKey;
    const shouldAutoSelectModel = requestModelKey === 'gravity/auto';
    setGrillNextTurn(false);

    setDraftText('');
    setFailoverBanner(null);
    setPlanApproval(null);
    setVerification(null);

    let autoModelReason = '';
    let autoRoleModels: Record<string, string> | null = null;
    if (requestModelKey === 'gravity/auto') {
      setFailoverBanner('Auto is checking which available model has passed the right capability test…');
      const decision = await window.gravityAPI.recommendModel({
        projectDir: activeProject.path,
        prompt: pendingAttachment?.contextText ? `${pendingAttachment.contextText}\n\n${userPrompt}` : userPrompt,
        hasImage: Boolean(pendingAttachment?.dataUrl),
        preference: studioState?.settings.autoModelNetworkPreference || 'either'
      }).catch((error: any) => ({ ok: false, reason: error?.message || 'Gravity could not check the tested model profiles.' }));
      if (!decision?.ok || !decision.model) {
        setFailoverBanner(decision?.reason || 'No suitable model has passed Gravity Studio’s capability checks yet.');
        setDraftText(rawText);
        sendLockRef.current = false;
        return;
      }
      requestModelKey = decision.model;
      autoModelReason = decision.reason || '';
      autoRoleModels = decision.roleModels || null;
      setFailoverBanner(decision.reason);
    }

    let activeRunSessionId: string | null = null;
    try {
      const hadActiveSession = Boolean(activeSessionId);
      const prevUserCount = hadActiveSession
        ? messages.filter((m) => m.type === 'user').length
        : 0;
      const sessionId = await ensureSessionForProject(cleanPrompt, requestModelKey);
      if (!sessionId || busySessionsRef.current[sessionId]) {
        if (!sessionId) setDraftText(rawText);
        return;
      }
      const existingCustomTitle = studioState?.settings.sessionTitles?.[sessionId];
      const existingRawTitle = sessions.find((s: any) => s.id === sessionId)?.title || '';
      if (
        !existingCustomTitle &&
        (!existingRawTitle || /^(?:Chat\s*·|New Coding Chat|Untitled)/i.test(existingRawTitle))
      ) {
        const autoTitle = buildSmartChatTitle(cleanPrompt);
        if (autoTitle && autoTitle !== 'Coding Chat') {
          void updateSettings({
            sessionTitles: {
              ...(studioState?.settings.sessionTitles || {}),
              [sessionId]: autoTitle
            }
          });
        }
      }
      activeRunSessionId = sessionId;
      const targetProjectId = activeProject.id;
      const targetProjectDir = activeProject.path;
      cancelledBySessionRef.current[sessionId] = false;
      setBusySessions((prev) => ({ ...prev, [sessionId]: true }));
      setBusySessionProjectMap((prev) => ({ ...prev, [sessionId]: targetProjectId }));
      setLiveModelBySession((prev) => ({ ...prev, [sessionId]: requestModelKey }));
      setModelProgressBySession((prev) => {
        if (!prev[sessionId]) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });

      const files = pendingAttachment
        ? [{ uri: pendingAttachment.dataUrl, name: pendingAttachment.label }]
        : undefined;
      const previewShot = pendingAttachment?.dataUrl;
      const effectivePrompt = pendingAttachment?.contextText
        ? `${pendingAttachment.contextText}\n\n${cleanPrompt}`
        : cleanPrompt;

      setPendingAttachment(null);

      const visiblePrompt = (displayPromptOverride && displayPromptOverride.trim()) || cleanPrompt;
      const optimisticMsg: SessionMessage = {
        id: 'temp-' + Date.now(),
        type: 'user',
        text: effectivePrompt,
        metadata: {
          displayPrompt: visiblePrompt,
          screenshotPreview: previewShot
        }
      };
      pendingOptimisticRef.current = { sessionID: sessionId, msg: optimisticMsg, prevUserCount };
      if (activeSessionIdRef.current === sessionId || !activeSessionIdRef.current) {
        setMessages((prev) => {
          const next = [...prev, optimisticMsg];
          lastMsgSigRef.current = msgSignature(next);
          return next;
        });
      }

      const projOverrides = studioState?.settings.projectSettingsById?.[targetProjectId] || {};
      const mode =
        projOverrides.defaultMode && projOverrides.defaultMode !== 'inherit'
          ? projOverrides.defaultMode
          : studioState?.settings.intelligenceMode || 'orchestrated';
      const effort =
        projOverrides.defaultEffort && projOverrides.defaultEffort !== 'inherit'
          ? projOverrides.defaultEffort
          : studioState?.settings.effortLevel || 'standard';
      const permissionPreset =
        projOverrides.defaultPermissionPreset && projOverrides.defaultPermissionPreset !== 'inherit'
          ? projOverrides.defaultPermissionPreset
          : studioState?.settings.permissionPreset || 'auto';
      const resolvedAgent =
        activeAgentId === 'auto' &&
        projOverrides.defaultAgentId &&
        projOverrides.defaultAgentId !== 'auto'
          ? studioState?.customAgents.find((a) => a.id === projOverrides.defaultAgentId) || activeAgent
          : activeAgent;

      const resolvedOrchestrationModels = shouldAutoSelectModel
        ? {
            ...Object.fromEntries(Object.keys(effectiveOrchestrationModelsRef.current || {}).map((role) => [role, requestModelKey])),
            ...(autoRoleModels
              ? Object.fromEntries(Object.entries(autoRoleModels).filter(([, k]) => Boolean(k)))
              : {})
          }
        : Object.fromEntries(
            Object.entries(effectiveOrchestrationModelsRef.current || {}).map(([role, key]) => [
              role,
              key === 'gravity/auto' ? requestModelKey : key
            ])
          );
      const res = await window.gravityAPI.runOrchestratedTask({
        sessionID: sessionId,
        projectDir: targetProjectDir,
        userPrompt: effectivePrompt,
        displayPrompt: visiblePrompt !== effectivePrompt ? visiblePrompt : undefined,
        agent: resolvedAgent,
        model: requestModelKey,
        mode,
        effort,
        permissionPreset,
        requirePlanApproval: studioState?.settings.requirePlanApproval ?? false,
        grillOnly: isGrillTurn,
        autoSkills: studioState?.settings.autoSkills ?? true,
        autoFailover: studioState?.settings.autoFailover ?? true,
        explicitSkillSlugs: attachedSkillIds,
        files,
        screenshotPreview: previewShot,
        orchestrationModels: resolvedOrchestrationModels,
        autoModelReason,
        networkPreference: studioState?.settings.autoModelNetworkPreference || 'either',
        allowPaidModels: geminiVault?.activeTier === 'paid'
      });

      if (res && res.ok === false && (res as any).error && !res.cancelled && !res.messages?.length) {
        setFailoverBanner(`Could not complete request: ${(res as any).error}`);
      }
      if (res?.messages && activeSessionIdRef.current === sessionId) {
        const merged = mergeWithOptimistic(sessionId, res.messages);
        lastMsgSigRef.current = msgSignature(merged);
        setMessages(merged);
      }
      if (res?.verification && activeSessionIdRef.current === sessionId) {
        setVerification(res.verification);
      }
      if (targetProjectDir && activeProjectRef.current?.path === targetProjectDir) {
        const arts = await window.gravityAPI.listArtifacts(targetProjectDir).catch(() => []);
        if (Array.isArray(arts)) setArtifacts(arts);
        refreshGitSummary(targetProjectDir);
      }
    } catch (err: any) {
      setFailoverBanner(
        `Could not complete request: ${err?.message || 'Check connection or switch to an Offline GPU model.'}`
      );
    } finally {
      sendLockRef.current = false;
      if (activeRunSessionId) {
        const doneSid = activeRunSessionId;
        setBusySessions((prev) => {
          const next = { ...prev };
          delete next[doneSid];
          return next;
        });
        setBusySessionProjectMap((prev) => {
          const next = { ...prev };
          delete next[doneSid];
          return next;
        });
        setModelProgressBySession((prev) => {
          if (!prev[doneSid]) return prev;
          const next = { ...prev };
          delete next[doneSid];
          return next;
        });
      }
    }
  };

  const stopCurrentRun = async (clearQueue: boolean) => {
    const sid = activeSessionId;
    if (sid) cancelledBySessionRef.current[sid] = clearQueue;
    if (clearQueue) setQueuedMessages([]);
    const runOrch = sid ? orchestrationBySessionRef.current[sid] : null;
    if (runOrch?.runId) {
      await window.gravityAPI.cancelOrchestration(runOrch.runId).catch(() => {});
    }
    if (sid) {
      await window.gravityAPI.interruptSession(sid).catch(() => {});
      setOrchestrationBySession((prev) => {
        const cur = prev[sid];
        if (!cur) return prev;
        return {
          ...prev,
          [sid]: {
              ...cur,
            stage: 'cancelled',
            focusText: 'Stopped by user',
            completedAt: Date.now(),
              steps: (cur.steps || []).map((s) =>
              s.status === 'in_progress' ? { ...s, status: 'cancelled' } : s
            )
          }
        };
      });
      setBusySessions((prev) => {
        const next = { ...prev };
        delete next[sid];
        return next;
      });
      setBusySessionProjectMap((prev) => {
        const next = { ...prev };
        delete next[sid];
        return next;
      });
    }
    setPlanApproval(null);
  };

  const handleInterrupt = async () => {
    await stopCurrentRun(true);
  };

  const handleQueueMessage = (rawText: string) => {
    const clean = rawText.trim();
    if (!clean) return;
    setQueuedMessages((prev) => [
      ...prev,
      { id: 'q-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5), text: clean }
    ]);
    setDraftText('');
    notify('Queued — will send automatically when AI finishes.', 'info');
  };

  const handleRemoveQueued = (id: string) => {
    setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
  };

  const handleEditQueued = (id: string) => {
    const item = queuedMessages.find((q) => q.id === id);
    if (!item) return;
    setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
    setDraftText(item.text);
  };

  const handleSendQueuedNow = async (id: string) => {
    const item = queuedMessages.find((q) => q.id === id);
    if (!item) return;
    setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
    if (isBusy) {
      await stopCurrentRun(false);
    }
    if (activeSessionId) cancelledBySessionRef.current[activeSessionId] = false;
    handleSend(item.text);
  };

  useEffect(() => {
    const wasCancelled = Boolean(activeSessionId && cancelledBySessionRef.current[activeSessionId]);
    // Only auto-send when transitioning FROM busy TO idle (AI finished)
    // AND there are queued messages waiting. Skip if we just cancelled.
    if (!isBusy && queuedMessages.length > 0 && !wasCancelled) {
      // Debounce: avoid sending if isBusy might flip back quickly
      const debounceId = setTimeout(() => {
        if (!isBusy && queuedMessages.length > 0 && !wasCancelled) {
          const [next, ...rest] = queuedMessages;
          setQueuedMessages(rest);
          handleSend(next.text);
        }
      }, 150);
      return () => clearTimeout(debounceId);
    }
  }, [isBusy, queuedMessages, activeSessionId]);

  const handleRespondPlanApproval = async (approved: boolean, feedback?: string) => {
    if (!planApproval) return;
    const runId = planApproval.runId;
    setPlanApproval(null);
    await window.gravityAPI.approvePlan({ runId, approved, feedback });
  };

  const handleReplyPermission = async (
    requestId: string,
    decision: 'once' | 'always' | 'reject'
  ) => {
    if (!activeSessionId) return;
    await window.gravityAPI.replyPermission({
      sessionID: activeSessionId,
      requestID: requestId,
      decision
    });
    setPermissions((prev) => prev.filter((p) => p.id !== requestId));
  };

  const handleAnalyzeBrowserCapture = (capture: BrowserCapture) => {
    const errText =
      capture.consoleErrors && capture.consoleErrors.length > 0
        ? `- Console Errors (${capture.consoleErrors.length}):\n  ${capture.consoleErrors.join('\n  ')}`
        : '- Console Errors: none detected';

    const contextText = [
      `Attached Embedded Browser Page:`,
      `- URL: ${capture.url}`,
      `- Title: ${capture.title}`,
      capture.headings?.length ? `- Headings: ${capture.headings.join(' | ')}` : '',
      errText,
      capture.summary ? `- Page Text Snippet: ${capture.summary}` : ''
    ]
      .filter(Boolean)
      .join('\n');

    setPendingAttachment({
      dataUrl: capture.screenshotDataUrl,
      label: capture.title || 'browser-screenshot.png',
      contextText
    });
    if (!draftText.trim()) {
      setDraftText('Analyze this web page screenshot and console errors, and suggest or fix any UI issues.');
    }
    if (
      models.some((m) => m.key === 'opencode/nemotron-3.5-super-vl-free') &&
      selectedModelKey !== 'opencode/nemotron-3.5-super-vl-free'
    ) {
      setSelectedModelKey('opencode/nemotron-3.5-super-vl-free');
      setFailoverBanner(
        'Switched to Nemotron 3.5 Super VL Free so the AI can visually inspect your screenshot.'
      );
    }
    setActiveNav('chats');
  };

  const handleRunBrowserAgent = (goal: string, currentUrl: string, consoleErrors: string[]) => {
    setActiveNav('chats');
    const browserAgent = studioState?.customAgents.find((a) => a.id === 'browser-ui-agent');
    if (browserAgent) setActiveAgentId(browserAgent.id);
    const errCtx =
      consoleErrors.length > 0 ? `\nObserved console errors on page:\n${consoleErrors.join('\n')}` : '';
    handleSend(`Use Playwright browser tools to open ${currentUrl} and complete this task: ${goal}${errCtx}`);
  };

  const handleStartSelfEnhance = async (promptText?: string) => {
    if (!studioState) return;
    const selfProj = studioState.projects.find((p) => p.isSelf) || studioState.projects[0];
    if (selfProj) {
      await handleSelectProject(selfProj.id);
    }
    setActiveAgentId('self-enhancer');
    setRightTab('customize');
    await window.gravityAPI.createSpiralBackup().catch(() => {});
    if (promptText) {
      setDraftText(promptText);
    }
  };

  const handleSpawnSideAgent = async (agent: CustomAgent, taskText: string, useWorktree = false) => {
    if (!activeProject) return;
    const sessionId = await ensureSessionForProject(`Side Team: ${taskText}`);
    setRightTab('team');
    let worktreePath: string | undefined;
    if (useWorktree) {
      const wt = await window.gravityAPI
        .createWorktree({ projectDir: activeProject.path, label: agent.id || agent.name })
        .catch(() => null);
      if (wt?.ok && wt.path) {
        worktreePath = wt.path;
        notify(`Created isolated worktree for ${agent.name}`, 'success');
      }
    }
    await window.gravityAPI.spawnSideAgent({
      parentSessionID: sessionId,
      projectDir: activeProject.path,
      worktreePath,
      role: agent.name,
      agentName: agent.name,
      systemPrompt: agent.systemPrompt,
      model: agent.recommendedModel && agent.recommendedModel !== 'auto' ? agent.recommendedModel : selectedModelKey,
      prompt: taskText,
      autoSkills: studioState?.settings.autoSkills ?? true
    });
  };

  const handleStopSideAgent = async (sideAgentId: string) => {
    await window.gravityAPI.stopSideAgent?.(sideAgentId).catch(() => {});
    notify('Stopped side agent', 'info');
  };

  const handleMessageSideAgent = async (sideAgentId: string, text: string) => {
    await window.gravityAPI.messageSideAgent({ sideAgentId, text });
  };

  const handleExecuteSlashCommand = async (cmd: string) => {
    switch (cmd) {
      case '/plan':
        await updateSettings({ intelligenceMode: 'orchestrated', requirePlanApproval: true });
        setRightTab('plan');
        setFailoverBanner('Plan & Build mode enabled with Plan Approval ON.');
        break;
      case '/team':
        await updateSettings({ intelligenceMode: 'council', effortLevel: 'deep' });
        setRightTab('team');
        setFailoverBanner('Max Accuracy Team + Deep Effort enabled.');
        break;
      case '/fast':
        await updateSettings({ intelligenceMode: 'fast', effortLevel: 'quick', requirePlanApproval: false });
        setFailoverBanner('Switched to Fast / Quick mode.');
        break;
      case '/grill': {
        const coach = studioState?.customAgents.find((a) => a.id === 'requirements-coach');
        if (coach) setActiveAgentId(coach.id);
        setGrillNextTurn(true);
        setFailoverBanner('Hard-Gated /grill active: next message will ask clarifying questions ONLY (no file edits).');
        if (!draftText.trim()) {
          setDraftText('Interview me about what I want to build in this project before making any edits.');
        }
        break;
      }
      case '/browser':
        setRightTab('browser');
        setDraftText('Use Playwright browser tools to inspect the current website and report any UI or console issues.');
        break;
      case '/review':
        if (activeProject) {
          const critic =
            studioState?.customAgents.find((a) => a.id === 'independent-critic') || activeAgent;
          await handleSpawnSideAgent(
            critic,
            'Review the current project structure and Git diff for bugs, edge cases, and polish opportunities.'
          );
        }
        break;
      case '/enhance':
        await handleStartSelfEnhance(
          'Propose 3 high-impact Material Design 3 upgrades for Gravity Studio and ask which one to build.'
        );
        break;
      case '/skills':
        setActiveNav('skills');
        break;
      case '/plugins':
        setActiveNav('plugins');
        break;
      default: {
        const cleanSlug = cmd.replace(/^\//, '').toLowerCase();
        const skillMatch = skills.find((s) => s.slug.toLowerCase() === cleanSlug);
        if (skillMatch) {
          setAttachedSkillIds((prev) =>
            prev.includes(skillMatch.slug) ? prev : [...prev, skillMatch.slug]
          );
          notify(`Attached skill: ${skillMatch.name}`, 'success');
        }
        break;
      }
    }
  };

  const handleRunVerificationNow = async () => {
    if (!activeProject?.path) return;
    setVerifyingNow(true);
    try {
      const res = await window.gravityAPI.runVerificationGate({
        projectDir: activeProject.path,
        effort: studioState?.settings.effortLevel || 'standard'
      });
      setVerification(res);
      refreshGitSummary(activeProject.path);
      if (res) {
        const verOutput = (res.checks || [])
          .map((c: any) => `$ ${c.command} -> ${c.ok ? 'PASS' : 'FAIL'} (${c.exitCode})\n${c.output || ''}`)
          .join('\n\n');
        if (verOutput) {
          setBackgroundTasks((prev) => [
            {
              id: `task-verify-${res.timestamp || Date.now()}`,
              title: `Auto-Check: ${res.ok ? 'Passed' : 'Warnings'}`,
              command: (res.checks || []).map((c: any) => c.command).join(' && '),
              status: res.ok ? 'done' : 'error',
              startedAt: (res.timestamp || Date.now()) - 1000,
              completedAt: res.timestamp || Date.now(),
              output: verOutput,
              source: 'verification'
            },
            ...prev.slice(0, 24)
          ]);
        }
        notify(
          res.ok ? 'Auto-Check passed with zero errors!' : 'Auto-Check finished with warnings.',
          res.ok ? 'success' : 'info'
        );
      }
    } catch (err: any) {
      notify(err?.message || 'Could not run Auto-Check', 'error');
    } finally {
      setVerifyingNow(false);
    }
  };

  const currentNotes: ProjectNotesState =
    (activeProject && studioState?.notesByProject[activeProject.id]) || FALLBACK_NOTES;

  const handleUpdateNotes = async (next: ProjectNotesState) => {
    if (!studioState || !activeProject) return;
    await updateStudioState({
      notesByProject: {
        ...studioState.notesByProject,
        [activeProject.id]: next
      }
    });
  };

  const currentBrowserState: ProjectBrowserState =
    (activeProject && studioState?.settings.browserTabsByProject?.[activeProject.id]) ||
    DEFAULT_BROWSER_STATE;

  const handleUpdateBrowserState = async (next: ProjectBrowserState) => {
    if (!studioState || !activeProject) return;
    await updateSettings({
      browserTabsByProject: {
        ...(studioState.settings.browserTabsByProject || {}),
        [activeProject.id]: next
      }
    });
  };

  const handleSendNoteToChat = (note: NoteItem) => {
    const todoLines = (note.todos || [])
      .map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}`)
      .join('\n');
    const combined = `Here are my ideas from my Notepad (${note.title}):\n\n${note.content}${
      todoLines ? `\n\nChecklist:\n${todoLines}` : ''
    }\n\nHelp me turn these into a clear plan or build them.`;
    setDraftText(combined);
    setActiveNav('chats');
  };

  const toggleSkill = (slug: string) => {
    setAttachedSkillIds((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const handleExportChat = () => {
    const visible = messages.filter((m) => m.type === 'user' || m.type === 'assistant');
    if (visible.length === 0) return;
    const md = visible
      .map((m) => {
        if (m.type === 'user') {
          return `## You\n\n${m.metadata?.displayPrompt || m.text || ''}`;
        }
        const text = (m.content || [])
          .filter((p) => p.type === 'text' && p.text)
          .map((p) => p.text)
          .join('\n\n');
        return `## Gravity AI (${m.model?.id || 'assistant'})\n\n${text}`;
      })
      .join('\n\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gravity-chat-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRemoveProject = async (projectId: string) => {
    if (!studioState) return;
    const remaining = studioState.projects.filter((p) => p.id !== projectId);
    if (remaining.length === 0) return;
    const nextActive =
      studioState.activeProjectId === projectId ? remaining[0].id : studioState.activeProjectId;
    await updateStudioState({ projects: remaining, activeProjectId: nextActive });
    notify('Project removed from workspace.', 'info');
  };

  const handleToggleArchiveSession = async (sessionId: string) => {
    const cur = studioState?.settings.archivedSessionIds || [];
    const next = cur.includes(sessionId)
      ? cur.filter((id) => id !== sessionId)
      : [...cur, sessionId];
    await updateSettings({ archivedSessionIds: next });
    notify(cur.includes(sessionId) ? 'Restored chat from Archive' : 'Chat archived', 'info');
  };

  const handleBulkSessionAction = async (ids: string[], action: 'pin' | 'archive' | 'delete') => {
    if (!studioState || ids.length === 0) return;
    if (action === 'pin') {
      const cur = new Set(studioState.settings.pinnedSessionIds || []);
      ids.forEach((id) => cur.add(id));
      await updateSettings({ pinnedSessionIds: Array.from(cur) });
      notify(`Pinned ${ids.length} chats`, 'success');
    } else if (action === 'archive') {
      const cur = new Set(studioState.settings.archivedSessionIds || []);
      ids.forEach((id) => cur.add(id));
      await updateSettings({ archivedSessionIds: Array.from(cur) });
      notify(`Archived ${ids.length} chats`, 'success');
    } else if (action === 'delete') {
      const idSet = new Set(ids);
      for (const id of ids) {
        await window.gravityAPI.deleteSession(id).catch(() => {});
      }
      const nextTitles = { ...(studioState.settings.sessionTitles || {}) };
      for (const id of ids) delete nextTitles[id];
      await updateSettings({
        pinnedSessionIds: (studioState.settings.pinnedSessionIds || []).filter((id) => !idSet.has(id)),
        archivedSessionIds: (studioState.settings.archivedSessionIds || []).filter((id) => !idSet.has(id)),
        sessionTitles: nextTitles
      });
      if (activeSessionId && ids.includes(activeSessionId)) {
        setActiveSessionId(null);
        setMessages([]);
      }
      if (activeProject) await refreshSessions(activeProject.path);
      notify(`Deleted ${ids.length} chats`, 'info');
    }
  };

  const handleToggleFavoriteModel = async (key: string) => {
    const cur = studioState?.settings.favoriteModelKeys || [];
    const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
    await updateSettings({ favoriteModelKeys: next });
  };

  const handleAddCustomBookmark = async (bm: { label: string; url: string }) => {
    const cur = studioState?.settings.customBookmarks || [];
    if (cur.some((b) => b.url === bm.url)) return;
    await updateSettings({ customBookmarks: [...cur, bm] });
    notify(`Saved bookmark "${bm.label}"`, 'success');
  };

  const handleRemoveCustomBookmark = async (url: string) => {
    const cur = studioState?.settings.customBookmarks || [];
    await updateSettings({ customBookmarks: cur.filter((b) => b.url !== url) });
  };

  const handleRunTerminalCommand = async (command: string, opts?: { openDrawer?: boolean }) => {
    if (!activeProject?.path || terminalRunning) return;
    const shouldOpenDrawer = opts?.openDrawer !== false;
    const taskId = `term-${Date.now()}`;
    activeTerminalTaskIdRef.current = taskId;
    setBackgroundTasks((prev) => [
      {
        id: taskId,
        title: command.slice(0, 48),
        command,
        status: 'running',
        startedAt: Date.now(),
        output: `$ ${command}\n`,
        source: 'terminal'
      },
      ...prev.slice(0, 24)
    ]);
    if (shouldOpenDrawer) setTerminalOpen(true);
    terminalStreamedRef.current = false;
    setTerminalRunning(true);
    setTerminalLastExit(null);
    setTerminalOutput((prev) => (prev ? prev + '\n' : '') + `$ ${command}\n`);
    try {
      const res = await window.gravityAPI.runTerminalCommand({
        projectDir: activeProject.path,
        command
      });
      const code = res?.exitCode ?? 0;
      const fallbackOut = !terminalStreamedRef.current && res?.output ? String(res.output) : '';
      if (fallbackOut) {
        setTerminalOutput((prev) => (prev + fallbackOut + (fallbackOut.endsWith('\n') ? '' : '\n')).slice(-60000));
      }
      setTerminalLastExit({ exitCode: code, durationMs: res?.durationMs ?? 0 });
      setBackgroundTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: code === 0 ? 'done' : 'error',
                completedAt: Date.now(),
                output: fallbackOut ? (t.output + fallbackOut).slice(-40000) : t.output
              }
            : t
        )
      );
    } catch (err: any) {
      setTerminalOutput((prev) => prev + `\n[Error] ${err?.message || 'Command failed'}\n`);
      setTerminalLastExit({ exitCode: 1, durationMs: 0 });
      setBackgroundTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'error',
                completedAt: Date.now(),
                output: t.output + `\n[Error] ${err?.message || 'Command failed'}\n`
              }
            : t
        )
      );
    } finally {
      activeTerminalTaskIdRef.current = null;
      setTerminalRunning(false);
    }
  };

  const handleKillTerminalCommand = async () => {
    if (!activeProject?.path) return;
    await window.gravityAPI.killTerminalCommand(activeProject.path).catch(() => {});
    const tid = activeTerminalTaskIdRef.current;
    if (tid) {
      setBackgroundTasks((prev) =>
        prev.map((t) => (t.id === tid ? { ...t, status: 'error', completedAt: Date.now() } : t))
      );
      activeTerminalTaskIdRef.current = null;
    }
    setTerminalRunning(false);
  };

  const paletteActions: PaletteAction[] = useMemo(() => {
    const baseCommands: PaletteAction[] = [
      { id: 'new-chat', label: 'New Coding Chat', category: 'Command', group: 'commands', shortcut: 'Ctrl+N', run: () => handleNewChat() },
      { id: 'open-review', label: 'Review Uncommitted Changes', category: 'Workbench', group: 'commands', run: () => openReviewTab() },
      { id: 'new-side-q', label: 'Open New Side Question Tab', category: 'Workbench', group: 'commands', run: () => openSideQuestionTab() },
      { id: 'model-picker', label: 'Switch AI Model', category: 'Models', group: 'commands', shortcut: 'Ctrl+K', run: () => setModelPickerOpen(true) },
      { id: 'terminal', label: terminalOpen ? 'Hide Integrated Terminal' : 'Open Integrated Terminal', category: 'Workspace', group: 'commands', shortcut: 'Ctrl+`', run: () => setTerminalOpen((v) => !v) },
      { id: 'verify', label: 'Run Verification Gate (typecheck & build)', category: 'Verification', group: 'commands', run: () => { setRightTab('plan'); handleRunVerificationNow(); } },
      { id: 'mode-plan', label: 'Switch to Plan & Build Mode', category: 'Modes', group: 'commands', run: () => updateSettings({ intelligenceMode: 'orchestrated', requirePlanApproval: true }) },
      { id: 'mode-team', label: 'Switch to Max Accuracy Team + Deep Effort', category: 'Modes', group: 'commands', run: () => updateSettings({ intelligenceMode: 'council', effortLevel: 'deep' }) },
      { id: 'mode-fast', label: 'Switch to Fast Mode', category: 'Modes', group: 'commands', run: () => updateSettings({ intelligenceMode: 'fast', effortLevel: 'quick' }) },
      { id: 'toggle-theme', label: 'Toggle Light / Dark Theme', category: 'Appearance', group: 'settings', run: () => updateSettings({ themeMode: resolvedTheme === 'dark' ? 'light' : 'dark' }) },
      { id: 'appearance-settings', label: 'Open Appearance Settings', category: 'Appearance', group: 'settings', run: () => { setSettingsInitialTab('appearance'); setSettingsOpen(true); } },
      { id: 'tab-browser', label: 'Open Built-In Browser', category: 'Panels', group: 'commands', shortcut: 'Ctrl+B', run: () => { setActiveNav('chats'); setRightTab('browser'); } },
      { id: 'tab-files', label: 'Open Files & Git Diffs', category: 'Panels', group: 'commands', run: () => { setActiveNav('chats'); setRightTab('files'); } },
      { id: 'tab-notepad', label: 'Open Project Notepad', category: 'Panels', group: 'commands', run: () => { setActiveNav('chats'); setRightTab('notepad'); } },
      { id: 'nav-plugins', label: 'Open Plugins & MCP Manager', category: 'Navigation', group: 'commands', run: () => setActiveNav('plugins') },
      { id: 'nav-skills', label: 'Open Skills Library', category: 'Navigation', group: 'commands', run: () => setActiveNav('skills') },
      { id: 'nav-parity', label: 'Open Antigravity Parity Dashboard', category: 'Navigation', group: 'commands', run: () => setActiveNav('parity') },
      { id: 'settings', label: 'Open Settings', category: 'Settings', group: 'settings', run: () => { setSettingsInitialTab('appearance'); setSettingsOpen(true); } },
      { id: 'shortcuts', label: 'Show Keyboard Shortcuts', category: 'Help', group: 'settings', shortcut: 'Ctrl+/', run: () => setShortcutsOpen(true) }
    ];

    const fileEntries: PaletteAction[] = workspaceFiles.map((rel) => ({
      id: `file-${rel}`,
      label: rel.split('/').pop() || rel,
      subtitle: rel,
      category: 'File',
      group: 'files',
      run: () => openFileTab(rel)
    }));

    const convEntries: PaletteAction[] = sessions.slice(0, 30).map((s: any) => ({
      id: `conv-${s.id}`,
      label: studioState?.settings.sessionTitles?.[s.id] || s.title || 'Untitled Chat',
      subtitle: activeProject?.name,
      category: 'Chat',
      group: 'conversations',
      run: () => {
        pendingOptimisticRef.current = null;
        setQueuedMessages([]);
        setActiveSessionId(s.id);
        setActiveNav('chats');
      }
    }));

    const projEntries: PaletteAction[] = (studioState?.projects || []).map((p) => ({
      id: `proj-${p.id}`,
      label: p.name,
      subtitle: p.path,
      category: 'Project',
      group: 'projects',
      run: () => handleSelectProject(p.id)
    }));

    return [...baseCommands, ...fileEntries, ...convEntries, ...projEntries];
  }, [
    terminalOpen,
    studioState?.settings.themeMode,
    studioState?.settings.sessionTitles,
    studioState?.projects,
    workspaceFiles,
    sessions,
    activeProject?.name,
    openReviewTab,
    openSideQuestionTab,
    openFileTab,
    setRightTab,
    updateSettings
  ]);

  const leftCollapsed = studioState?.settings.leftSidebarCollapsed ?? false;
  const rightCollapsed = studioState?.settings.rightPanelCollapsed ?? false;
  const activeSessionTitle =
    (activeSessionId &&
      (studioState?.settings.sessionTitles?.[activeSessionId] ||
        sessions.find((s: any) => s.id === activeSessionId)?.title)) ||
    'New Coding Chat';

  const openBrowserUrlFromEvent = useCallback(
    (rawUrl: string) => {
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
      const curState =
        (activeProjectRef.current &&
          studioStateRef.current?.settings.browserTabsByProject?.[activeProjectRef.current.id]) ||
        DEFAULT_BROWSER_STATE;
      const nextTabId = 'browser-tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5);
      if (activeProjectRef.current && studioStateRef.current) {
        updateSettings({
          browserTabsByProject: {
            ...(studioStateRef.current.settings.browserTabsByProject || {}),
            [activeProjectRef.current.id]: {
              activeTabId: nextTabId,
              tabs: [...(curState.tabs || []), { id: nextTabId, title: rawUrl, url: rawUrl }]
            }
          }
        });
      }
      setRightTab('browser');
    },
    [setRightTab, updateSettings]
  );
  openBrowserUrlRef.current = openBrowserUrlFromEvent;

  shortcutCtxRef.current = {
    commandPaletteOpen,
    shortcutsOpen,
    modelPickerOpen,
    settingsOpen,
    projectSettingsTarget,
    leftSidebarCollapsed: leftCollapsed,
    updateSettings,
    handleNewChat,
    toggleBrowserTab: () => {
      if (activeWorkbenchTabId === 'tab-browser') setRightTab('team');
      else setRightTab('browser');
    }
  };

  return (
    <div className={`studio-shell ${draggingDivider ? 'is-resizing' : ''}`}>
      {draggingDivider && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            cursor: 'col-resize'
          }}
        />
      )}
      <NavRail
        activeNav={activeNav}
        onSelectNav={(nav) => {
          if (nav === 'settings') {
            setSettingsInitialTab('appearance');
            setSettingsOpen(true);
            return;
          }
          if (nav === 'files') {
            if (rightCollapsed) updateSettings({ rightPanelCollapsed: false });
            setRightTab('files');
            setActiveNav('chats');
            return;
          }
          setActiveNav(nav);
        }}
        themeMode={studioState?.settings.themeMode || 'light'}
        resolvedTheme={resolvedTheme}
        seasonalTouches={Boolean(studioState?.settings.seasonalTouches)}
        onToggleTheme={() =>
          updateSettings({
            themeMode: resolvedTheme === 'dark' ? 'light' : 'dark'
          })
        }
        engineReady={status.engine.ok}
        ollamaReady={status.ollama.ok}
        ollamaModelCount={status.ollama.models.length}
        terminalOpen={terminalOpen}
        onToggleTerminal={() => setTerminalOpen((v) => !v)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {!leftCollapsed && (
        <>
          <LeftDrawer
            width={leftWidth}
            activeNav={activeNav}
          projects={studioState?.projects || []}
          activeProject={activeProject}
          onSelectProject={handleSelectProject}
          onAddProject={handleAddProject}
          onReorderProjects={handleReorderProjects}
          onOpenProjectSettings={(proj) => setProjectSettingsTarget(proj)}
          onRemoveProject={handleRemoveProject}
          onOpenTerminalForProject={() => setTerminalOpen(true)}
          collapsedProjectIds={studioState?.settings.collapsedProjectIds || []}
          onToggleProjectCollapse={handleToggleProjectCollapse}
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelectSession={(id) => {
            pendingOptimisticRef.current = null;
            setQueuedMessages([]);
            setActiveSessionId(id);
            setActiveNav('chats');
          }}
          onNewChat={handleNewChat}
          onDeleteSession={handleDeleteSession}
          pinnedSessionIds={studioState?.settings.pinnedSessionIds || []}
          archivedSessionIds={studioState?.settings.archivedSessionIds || []}
          onTogglePinSession={handleTogglePinSession}
          onToggleArchiveSession={handleToggleArchiveSession}
          onBulkSessionAction={handleBulkSessionAction}
          sessionTitles={studioState?.settings.sessionTitles || {}}
          onRenameSession={handleRenameSession}
          sessionOrder={
            (activeProject && studioState?.settings.sessionOrderByProject?.[activeProject.id]) || []
          }
          onReorderSessions={handleReorderSessions}
          onStartSelfEnhance={() => handleStartSelfEnhance()}
          onNavigate={(nav) => {
            if (nav === 'settings') {
              setSettingsInitialTab('appearance');
              setSettingsOpen(true);
            } else setActiveNav(nav);
          }}
          appVersion={appVersion}
          engineVersion={status.engine.version}
          ollamaReady={status.ollama.ok}
          isBusy={isBusy}
          busyProjectIds={busyProjectIds}
          busySessionIds={busySessionIds}
          gitInfo={gitInfo}
          />
          <div
            data-testid="left-resizer"
            className={`resizer-handle ${draggingDivider === 'left' ? 'ag-resizer-active' : ''}`}
            onMouseDown={() => {
              resizingRef.current = 'left';
              setDraggingDivider('left');
              document.body.style.userSelect = 'none';
            }}
            onDoubleClick={() => {
              setLeftWidth(256);
              updateSettings({ leftSidebarWidth: 256 });
            }}
            title="Drag to resize · Double-click to reset"
          />
        </>
      )}

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
          {activeNav === 'projects' ? (
            <ProjectsView
              projects={studioState?.projects || []}
              activeProjectId={activeProject?.id || ''}
              onSelectProject={handleSelectProject}
              onAddProject={handleAddProject}
              onRemoveProject={handleRemoveProject}
              onOpenProjectSettings={(proj) => setProjectSettingsTarget(proj)}
              onNewChatInProject={(projId) => handleNewChat(projId)}
            />
          ) : activeNav === 'agents' ? (
            <AgentsView
              agents={studioState?.customAgents || []}
              activeAgentId={activeAgent.id}
              models={models}
              onSelectAgent={(ag) => {
                setActiveAgentId(ag.id);
                setActiveNav('chats');
              }}
              onSaveAgents={(next) => updateStudioState({ customAgents: next })}
            />
          ) : activeNav === 'skills' ? (
            <SkillsView
              skills={skills}
              attachedSkillIds={attachedSkillIds}
              onToggleAttach={toggleSkill}
              projectDir={activeProject?.path || ''}
              onRefreshSkills={() => refreshEngineData(activeProject?.path)}
              autoSkills={studioState?.settings.autoSkills ?? true}
              onToggleAutoSkills={() =>
                updateSettings({ autoSkills: !(studioState?.settings.autoSkills ?? true) })
              }
            />
          ) : activeNav === 'plugins' ? (
            <PluginsView
              skills={skills}
              attachedSkillIds={attachedSkillIds}
              onToggleSkill={toggleSkill}
              onRunQuickPrompt={(prompt) => {
                setActiveNav('chats');
                setDraftText(prompt);
              }}
              initialPluginId={pluginOpenRequest?.id || null}
              initialPluginTab={pluginOpenRequest?.tab || 'overview'}
              onClearInitialPluginId={() => setPluginOpenRequest(null)}
              onPluginsChanged={setPlugins}
            />
          ) : activeNav === 'parity' ? (
            <ParityDashboardView onNotify={notify} />
          ) : (
            <ChatCanvas
              activeSessionTitle={activeSessionTitle}
              onOpenFileInRightPanel={(relPath, startLine, endLine) =>
                openFileTab(relPath, startLine, endLine)
              }
              onOpenImageInRightPanel={(srcOrPath, label) => openImageTab(srcOrPath, label)}
              onOpenReviewInRightPanel={openReviewTab}
              onOpenTaskOutputInRightPanel={openCommandOutputTab}
              onAskSideQuestion={(selectedText) => openSideQuestionTab(selectedText)}
              backgroundTasks={backgroundTasks}
              gitDiffSummary={gitDiffSummary}
              project={activeProject}
              activeAgent={activeAgent}
              customAgents={studioState?.customAgents || []}
              onSelectAgentId={(agentId) => {
                setActiveAgentId(agentId);
              }}
              selectedModel={selectedModel}
              liveModelKey={activeLiveModelKey}
              models={models}
              failoverHistory={activeFailoverHistory}
              activeRunningSessionsCount={activeRunningSessionsCount}
              orchestrationModels={effectiveOrchestrationModels}
              intelligenceMode={studioState?.settings.intelligenceMode || 'orchestrated'}
              onChangeIntelligenceMode={(mode) => updateSettings({ intelligenceMode: mode })}
              effortLevel={studioState?.settings.effortLevel || 'standard'}
              onChangeEffortLevel={(level: EffortLevel) => updateSettings({ effortLevel: level })}
              permissionPreset={studioState?.settings.permissionPreset || 'auto'}
              onChangePermissionPreset={(preset: PermissionPreset) =>
                updateSettings({ permissionPreset: preset })
              }
              requirePlanApproval={studioState?.settings.requirePlanApproval ?? false}
              onTogglePlanApproval={() =>
                updateSettings({
                  requirePlanApproval: !(studioState?.settings.requirePlanApproval ?? false)
                })
              }
              autoFailover={studioState?.settings.autoFailover ?? true}
              onToggleFailover={() =>
                updateSettings({ autoFailover: !(studioState?.settings.autoFailover ?? true) })
              }
              onOpenModelPicker={() => {
                setModelPickerInitialTab('all');
                setModelPickerOpen(true);
              }}
              loadingSession={loadingSession}
              onOpenLocalModels={() => {
                setModelPickerInitialTab('offline');
                setModelPickerOpen(true);
              }}
              onOpenSettings={() => {
                setSettingsInitialTab('accounts');
                setSettingsOpen(true);
              }}
              conversationSteps={studioState?.settings.conversationSteps || 'default'}
              geminiVault={geminiVault}
              switchingGeminiKey={switchingGeminiKey}
              onSwitchGeminiKey={async (keyId) => {
                setSwitchingGeminiKey(true);
                try {
                  const res = await window.gravityAPI.activateGeminiKey({ keyId });
                  if (res?.vault) setGeminiVault(res.vault);
                  setPaidStandbyOffer(null);
                  if (!selectedModelKey.startsWith('google/')) {
                    const gPick =
                      getRankedGoogleCodingModels(models)[0];
                    if (gPick) {
                      userPickedModelRef.current = true;
                      setSelectedModelKey(gPick.key);
                    }
                  }
                  notify(
                    res?.entry?.tier === 'paid'
                      ? `Switched to Paid Gemini (${res.entry.label}) — coding now uses your Paid key!`
                      : `Switched to Free Gemini (${res?.entry?.label || 'Free'}).`,
                    'success'
                  );
                } catch (err: any) {
                  notify(`Could not switch Gemini key: ${err?.message || 'Unknown error'}`, 'error');
                } finally {
                  setSwitchingGeminiKey(false);
                }
              }}
              onOpenGeminiKeyManager={() => {
                setSettingsInitialTab('accounts');
                setSettingsOpen(true);
              }}
              plugins={plugins}
              onRefreshPlugins={() => {
                window.gravityAPI.listPlugins?.({ directory: activeProject?.path }).then((res: any) => {
                  if (res?.plugins) setPlugins(res.plugins);
                }).catch(() => {});
              }}
              onOpenPlugin={(pluginId, tab) => {
                setPluginOpenRequest({ id: pluginId, tab: tab || 'accounts' });
                setActiveNav('plugins');
              }}
              paidStandbyOffer={paidStandbyOffer}
              onDismissPaidStandbyOffer={() => setPaidStandbyOffer(null)}
              onSwitchToLocalModel={() => {
                const modelSize = (key: string) =>
                  Number(key.match(/(?:^|[:\-])(\d+(?:\.\d+)?)b(?:$|[-_])/i)?.[1] || 4);
                const localPick = models
                  .filter((m) => m.isOffline)
                  .sort((a, b) => modelSize(a.key) - modelSize(b.key) || a.name.localeCompare(b.name))[0];
                if (localPick) {
                  userPickedModelRef.current = true;
                  setSelectedModelKey(localPick.key);
                  notify(`Switched to local PC model: ${localPick.name}`, 'success');
                  return localPick.key;
                }
                notify('No local models are available yet. Open Models to install one.', 'info');
                return null;
              }}
              messages={messages}
              permissions={permissions}
              onReplyPermission={handleReplyPermission}
              orchestration={orchestration}
              modelProgress={activeSessionId ? modelProgressBySession[activeSessionId] || null : null}
              verification={verification}
              planApproval={
                planApproval && (!planApproval.sessionID || planApproval.sessionID === activeSessionId)
                  ? planApproval
                  : null
              }
              onRespondPlanApproval={handleRespondPlanApproval}
              isBusy={isBusy}
              failoverBanner={failoverBanner}
              onDismissFailover={() => setFailoverBanner(null)}
              onSend={handleSend}
              onRetryWithCloud={(promptText) => {
                const cloudPick =
                  getRankedGoogleCodingModels(models)[0] ||
                  models.find((m) => !m.isOffline);
                if (cloudPick) {
                  userPickedModelRef.current = true;
                  setSelectedModelKey(cloudPick.key);
                  setFailoverBanner(null);
                  handleSend(promptText, cloudPick.key);
                }
              }}
              onInterrupt={handleInterrupt}
              quickPrompts={studioState?.settings.quickPrompts || []}
              skills={skills}
              attachedSkillIds={attachedSkillIds}
              onToggleSkill={toggleSkill}
              pendingAttachment={pendingAttachment}
              onClearAttachment={() => setPendingAttachment(null)}
              onPickImage={(dataUrl, label) => setPendingAttachment({ dataUrl, label })}
              draftText={draftText}
              onChangeDraft={setDraftText}
              onOpenAgents={() => setActiveNav('agents')}
              onExportChat={handleExportChat}
              onExecuteSlashCommand={handleExecuteSlashCommand}
              slashMenuExternalOpen={slashMenuOpen}
              onChangeSlashMenuExternal={setSlashMenuOpen}
              voiceLanguage={studioState?.settings.voiceLanguage || 'en-US'}
              onChangeVoiceLanguage={(lang) => updateSettings({ voiceLanguage: lang })}
              voiceReadAloud={studioState?.settings.voiceReadAloud ?? false}
              onToggleVoiceReadAloud={() =>
                updateSettings({ voiceReadAloud: !(studioState?.settings.voiceReadAloud ?? false) })
              }
              sideAgents={sideAgents}
              activeSessionId={activeSessionId || undefined}
              enterToSend={studioState?.settings.enterToSend ?? true}
              onForkFromMessage={(prompt) => {
                handleNewChat().then(() => setDraftText(prompt));
              }}
              onOpenTeamPanel={() => {
                if (rightCollapsed) updateSettings({ rightPanelCollapsed: false });
                setRightTab('team');
              }}
              onToggleLeftSidebar={() =>
                updateSettings({ leftSidebarCollapsed: !leftCollapsed })
              }
              onToggleRightPanel={() =>
                updateSettings({ rightPanelCollapsed: !rightCollapsed })
              }
              onToggleTerminal={() => setTerminalOpen((v) => !v)}
              leftCollapsed={leftCollapsed}
              rightCollapsed={rightCollapsed}
              terminalOpen={terminalOpen}
              queuedMessages={queuedMessages}
              onQueueMessage={handleQueueMessage}
              onRemoveQueued={handleRemoveQueued}
              onEditQueued={handleEditQueued}
              onSendQueuedNow={handleSendQueuedNow}
            />
          )}
        </div>

        <TerminalDrawer
          open={terminalOpen}
          projectDir={activeProject?.path || ''}
          output={terminalOutput}
          running={terminalRunning}
          lastExit={terminalLastExit}
          onRunCommand={handleRunTerminalCommand}
          onKillCommand={handleKillTerminalCommand}
          onClearOutput={() => {
            setTerminalOutput('');
            setTerminalLastExit(null);
          }}
          onSendOutputToChat={(text) => {
            setDraftText((prev) =>
              `${prev ? prev + '\n\n' : ''}Analyze this terminal output and help fix any issues:\n\`\`\`\n${text}\n\`\`\``
            );
            setActiveNav('chats');
          }}
          onClose={() => setTerminalOpen(false)}
        />
      </div>

      {!rightCollapsed && activeNav === 'chats' && (
        <>
          <div
            data-testid="right-resizer"
            className={`resizer-handle ${draggingDivider === 'right' ? 'ag-resizer-active' : ''}`}
            onMouseDown={() => {
              setWorkbenchMaximized(false);
              resizingRef.current = 'right';
              setDraggingDivider('right');
              document.body.style.userSelect = 'none';
            }}
            onDoubleClick={() => {
              setWorkbenchMaximized(false);
              setRightWidth(460);
              updateSettings({ rightPanelWidth: 460 });
            }}
            title="Drag to resize · Double-click to reset"
          />

          <aside
            className="right-studio"
            style={{
              width: workbenchMaximized
                ? Math.max(
                    360,
                    viewportWidth - 66 - (!leftCollapsed ? leftWidth : 0) - 340
                  )
                : rightWidth
            }}
          >
            {studioState && (
              <RightWorkbenchPanel
                projectPath={activeProject?.path || ''}
                projectName={activeProject?.name || 'Project'}
                sessionID={activeSessionId}
                tabs={workbenchTabs}
                activeTabId={activeWorkbenchTabId}
                maximized={workbenchMaximized}
                onSelectTab={selectWorkbenchTab}
                onCloseTab={closeWorkbenchTab}
                onReorderTabs={reorderWorkbenchTabs}
                onRenameTab={renameWorkbenchTab}
                onCloseOtherTabs={closeOtherWorkbenchTabs}
                onCloseTabsToRight={closeWorkbenchTabsToRight}
                onOpenNewTabLauncher={openLauncherTab}
                onToggleMaximize={() => setWorkbenchMaximized((v) => !v)}
                onClosePanel={() => updateSettings({ rightPanelCollapsed: true })}
                onOpenTab={openWorkbenchTab}
                onOpenFileTab={openFileTab}
                onOpenReviewTab={openReviewTab}
                onOpenTaskTab={openTaskTab}
                onOpenSideQuestionTab={openSideQuestionTab}
                onOpenBrowserUrl={(url) => {
                  const nextTabId = 'browser-tab-' + Date.now();
                  handleUpdateBrowserState({
                    activeTabId: nextTabId,
                    tabs: [
                      ...(currentBrowserState.tabs || []),
                      { id: nextTabId, title: url, url }
                    ]
                  });
                  setRightTab('browser');
                }}
                onOpenPluginsView={() => setActiveNav('plugins')}
                playwrightConnected={(() => {
                  const pw = plugins.find((p) => p.id === 'playwright');
                  if (!pw) return undefined;
                  // Truthful status: ONLY live 'connected' counts as connected!
                  if (pw.runtimeStatus === 'connected') return true;
                  if (pw.runtimeStatus && ['saved_not_loaded', 'disabled', 'not_configured', 'error', 'needs_auth'].includes(pw.runtimeStatus)) {
                    return false;
                  }
                  return undefined;
                })()}
                playwrightStatus={plugins.find((p) => p.id === 'playwright')?.runtimeStatus || 'not_configured'}
                onStartPlaywright={async () => {
                  try {
                    const res = await window.gravityAPI.warmMcp(activeProject?.path);
                    if (Array.isArray(res?.plugins)) setPlugins(res.plugins);
                    return res?.playwrightReady || { ok: false, error: 'Could not start Playwright.' };
                  } catch (err: any) {
                    return { ok: false, error: err?.message || 'Could not start Playwright.' };
                  }
                }}
                workspaceFiles={workspaceFiles}
                changedFilesCount={gitDiffSummary.files.length}
                backgroundTasks={backgroundTasks}
                onRemoveBackgroundTask={(taskId) =>
                  setBackgroundTasks((prev) => prev.filter((t) => t.id !== taskId))
                }
                onInsertMention={(relPath) => {
                  setDraftText((d) => `${d}${d.endsWith(' ') || !d ? '' : ' '}@${relPath} `);
                  setActiveNav('chats');
                }}
                onInsertImageRegionComment={(label, dataUrl, regionText, comment) => {
                  setPendingAttachment({
                    dataUrl,
                    label,
                    contextText: `[Annotated Image "${label}" (${regionText})]: ${comment}`
                  });
                  setDraftText((d) =>
                    d.trim()
                      ? `${d}\n\n[Image Comment on ${label} (${regionText})]: ${comment}`
                      : `[Image Comment on ${label} (${regionText})]: ${comment}`
                  );
                  setActiveNav('chats');
                }}
                onInsertTextToChat={(txt) => {
                  setDraftText((d) => `${d ? d + '\n\n' : ''}${txt}`);
                  setActiveNav('chats');
                }}
                onFileSaved={() => {
                  if (activeProject?.path) {
                    refreshGitSummary(activeProject.path);
                  }
                }}
                onWorkspaceFilesChanged={() => {
                  if (activeProject?.path) {
                    refreshWorkspaceFiles(activeProject.path);
                  }
                }}
                onNotify={notify}
                terminalOutput={terminalOutput}
                terminalRunning={terminalRunning}
                terminalLastExit={terminalLastExit}
                onRunTerminalCommand={(cmd) => handleRunTerminalCommand(cmd, { openDrawer: false })}
                onKillTerminalCommand={handleKillTerminalCommand}
                onClearTerminalOutput={() => {
                  setTerminalOutput('');
                  setTerminalLastExit(null);
                }}
                sideAgents={sideAgents}
                customAgents={studioState.customAgents || []}
                onSpawnSideQuestionAgent={async (question, initialQuote) => {
                  const sid = await ensureSessionForProject(`Side: ${question}`);
                  if (!sid || !activeProject) return null;
                  const fullQ = initialQuote
                    ? `Context quote:\n> ${initialQuote}\n\nSide question: ${question}`
                    : question;
                  const res = await window.gravityAPI.spawnSideAgent({
                    parentSessionID: sid,
                    projectDir: activeProject.path,
                    role: 'Side Question',
                    agentName: 'Side Question',
                    systemPrompt: 'Answer this concise side question clearly without modifying workspace files.',
                    model: selectedModelKey,
                    prompt: fullQ,
                    autoSkills: false
                  });
                  return res || null;
                }}
                onMessageSideAgent={handleMessageSideAgent}
                onStopSideAgent={handleStopSideAgent}
                onSpawnSideAgent={handleSpawnSideAgent}
                onClearSideAgents={async () => {
                  await window.gravityAPI.clearSideAgents(activeProject?.path);
                  setSideAgents([]);
                  notify('Cleared side-agent history', 'info');
                }}
                onSendReportToChat={(sa) => {
                  setDraftText(
                    `Use these findings from ${sa.agentName}:\n\n${sa.fullOutput.slice(0, 3500)}\n\nNext step:`
                  );
                  setActiveNav('chats');
                }}
                onWorktreeApplied={() => {
                  if (activeProject?.path) {
                    refreshGitSummary(activeProject.path);
                    refreshWorkspaceFiles(activeProject.path);
                  }
                }}
                orchestration={orchestration}
                isBusy={isBusy}
                onClearOrchestration={() => {
                  if (!activeSessionId) return;
                  setOrchestrationBySession((prev) => {
                    const next = { ...prev };
                    delete next[activeSessionId];
                    return next;
                  });
                }}
                verification={verification}
                onRunVerificationNow={handleRunVerificationNow}
                verifyingNow={verifyingNow}
                artifacts={artifacts}
                onDeleteArtifact={async (artifactId) => {
                  if (!activeProject) return;
                  await window.gravityAPI.deleteArtifact({
                    projectDir: activeProject.path,
                    artifactId
                  });
                  setArtifacts((prev) => prev.filter((a) => a.id !== artifactId));
                }}
                onRefreshArtifacts={async () => {
                  if (!activeProject?.path) return;
                  const arts = await window.gravityAPI.listArtifacts(activeProject.path).catch(() => []);
                  if (Array.isArray(arts)) setArtifacts(arts);
                }}
                onSendArtifactToChat={(art) => {
                  setDraftText(`Let's review and act on this artifact (${art.title}):\n\n${art.content.slice(0, 3500)}`);
                  setActiveNav('chats');
                }}
                notesState={currentNotes}
                onUpdateNotes={handleUpdateNotes}
                onSendNoteToChat={handleSendNoteToChat}
                browserState={currentBrowserState}
                onUpdateBrowserState={handleUpdateBrowserState}
                onAnalyzeCapture={handleAnalyzeBrowserCapture}
                onRunBrowserAgent={handleRunBrowserAgent}
                customBookmarks={studioState.settings.customBookmarks || []}
                onAddCustomBookmark={handleAddCustomBookmark}
                onRemoveCustomBookmark={handleRemoveCustomBookmark}
                settings={studioState.settings}
                onUpdateSettings={updateSettings}
                onOpenAppearanceSettings={() => {
                  setSettingsInitialTab('appearance');
                  setSettingsOpen(true);
                }}
                onStartSelfEnhance={handleStartSelfEnhance}
                onRunQuickPrompt={(prompt) => {
                  setDraftText(prompt);
                  setActiveNav('chats');
                }}
                activeMessages={messages}
              />
            )}
          </aside>
        </>
      )}

      <ModelPickerModal
        open={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        models={models}
        selectedModel={selectedModelKey}
        onSelectModel={(key) => {
          userPickedModelRef.current = true;
          setSelectedModelKey(key);
        }}
        autoFailover={studioState?.settings.autoFailover ?? true}
        onToggleFailover={() =>
          updateSettings({ autoFailover: !(studioState?.settings.autoFailover ?? true) })
        }
        autoModelNetworkPreference={studioState?.settings.autoModelNetworkPreference || 'either'}
        onChangeAutoModelNetworkPreference={(preference) => updateSettings({ autoModelNetworkPreference: preference })}
        favoriteModelKeys={studioState?.settings.favoriteModelKeys || []}
        onToggleFavoriteModel={handleToggleFavoriteModel}
        initialFilter={modelPickerInitialTab}
        geminiVault={geminiVault}
        switchingGeminiKey={switchingGeminiKey}
        onSwitchGeminiKey={async (keyId) => {
          setSwitchingGeminiKey(true);
          try {
            const res = await window.gravityAPI.activateGeminiKey({ keyId });
            if (res?.vault) setGeminiVault(res.vault);
            setPaidStandbyOffer(null);
            await refreshEngineData(activeProject?.path);
            notify(
              res?.entry?.tier === 'paid'
                ? `Switched to Paid Gemini key: ${res.entry.label}`
                : `Switched to Free Gemini key: ${res?.entry?.label || 'Free'}`,
              'info'
            );
          } catch (e: any) {
            notify(e?.message || 'Could not switch Gemini key', 'error');
          } finally {
            setSwitchingGeminiKey(false);
          }
        }}
        pullProgress={ollamaPullProgress}
        onModelsUpdated={() => refreshEngineData(activeProject?.path)}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsInitialTab}
        resolvedTheme={resolvedTheme}
        onClose={() => setSettingsOpen(false)}
        status={status}
        onKeyConnected={() => refreshEngineData(activeProject?.path)}
        models={models}
        selectedModelKey={selectedModelKey}
        orchestrationModels={
          studioState?.settings.orchestrationModels || DEFAULT_ORCHESTRATION_MODELS
        }
        onUpdateOrchestrationModels={(next) => updateSettings({ orchestrationModels: next })}
        settings={studioState?.settings}
        onUpdateSettings={updateSettings}
        onStateImported={(next) => setStudioState(next)}
        onNotify={(msg) => notify(msg, 'success')}
        geminiVault={geminiVault}
        switchingGeminiKey={switchingGeminiKey}
        onAddGeminiKey={async (payload) => {
          setSwitchingGeminiKey(Boolean(payload.activateNow));
          try {
            const res = await window.gravityAPI.addGeminiKey(payload);
            if (res?.vault) setGeminiVault(res.vault);
            if (res?.activated) {
              setPaidStandbyOffer(null);
              if (!selectedModelKey.startsWith('google/')) {
                const gPick =
                  getRankedGoogleCodingModels(models)[0];
                if (gPick) {
                  userPickedModelRef.current = true;
                  setSelectedModelKey(gPick.key);
                }
              }
              refreshEngineData(activeProject?.path);
              notify(
                res?.entry?.tier === 'paid'
                  ? `Saved & activated Paid Gemini (${res.entry.label}) — ready for Paid coding!`
                  : `Saved & activated Free Gemini (${res?.entry?.label || 'Free'})!`,
                'success'
              );
            } else {
              notify('Gemini key saved to your vault.', 'success');
            }
          } finally {
            setSwitchingGeminiKey(false);
          }
        }}
        onActivateGeminiKey={async (keyId) => {
          setSwitchingGeminiKey(true);
          try {
            const res = await window.gravityAPI.activateGeminiKey({ keyId });
            if (res?.vault) setGeminiVault(res.vault);
            setPaidStandbyOffer(null);
            if (!selectedModelKey.startsWith('google/')) {
              const gPick =
                getRankedGoogleCodingModels(models)[0];
              if (gPick) {
                userPickedModelRef.current = true;
                setSelectedModelKey(gPick.key);
              }
            }
            refreshEngineData(activeProject?.path);
            notify(
              res?.entry?.tier === 'paid'
                ? `Switched to Paid Gemini (${res.entry.label}) — coding now uses your Paid key!`
                : `Switched to Free Gemini (${res?.entry?.label || 'Free'}).`,
              'success'
            );
          } finally {
            setSwitchingGeminiKey(false);
          }
        }}
        onRemoveGeminiKey={async (keyId) => {
          const res = await window.gravityAPI.removeGeminiKey({ keyId });
          if (res?.vault) setGeminiVault(res.vault);
          notify('Removed Gemini key from vault.', 'info');
        }}
        onUpdateGeminiPolicy={async (patch) => {
          const res = await window.gravityAPI.updateGeminiKeyPolicy(patch);
          if (res?.vault) setGeminiVault(res.vault);
        }}
      />

      <ProjectSettingsModal
        open={Boolean(projectSettingsTarget)}
        project={projectSettingsTarget}
        currentSettings={
          (projectSettingsTarget &&
            studioState?.settings.projectSettingsById?.[projectSettingsTarget.id]) ||
          {}
        }
        agents={studioState?.customAgents || []}
        onClose={() => setProjectSettingsTarget(null)}
        onSaveProject={handleSaveProjectSettings}
        onRemoveProject={handleRemoveProject}
        canRemove={(studioState?.projects.length || 0) > 1}
      />

      <CommandPaletteModal
        open={commandPaletteOpen}
        actions={paletteActions}
        initialCategory={commandPaletteCategory}
        onClose={() => setCommandPaletteOpen(false)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
