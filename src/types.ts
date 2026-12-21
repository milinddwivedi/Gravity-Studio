export type ThemeMode = 'system' | 'light' | 'dark';
export type AppearanceContrast = 'default' | 'strong';
export type CornerStyle = 'sharp' | 'rounded' | 'pill';
export type ConversationStepsMode = 'default' | 'verbose';
export interface ThemeColorConfig {
  preset: string;
  background: string;
  foreground: string;
  accent: string;
}
export type ColorSeed = 'google-blue' | 'emerald' | 'amethyst' | 'terracotta';
export type NavSection = 'projects' | 'chats' | 'agents' | 'skills' | 'plugins' | 'files' | 'parity' | 'settings';
export type RightTab = 'team' | 'plan' | 'notepad' | 'browser' | 'files' | 'customize';
export type WorkbenchTabKind =
  | 'launcher'
  | 'review'
  | 'file'
  | 'image'
  | 'task'
  | 'side-question'
  | 'browser'
  | 'terminal'
  | 'team'
  | 'plan'
  | 'notepad'
  | 'customize'
  | 'files';

export interface WorkbenchTab {
  id: string;
  kind: WorkbenchTabKind;
  title: string;
  closable?: boolean;
  filePath?: string;
  startLine?: number;
  endLine?: number;
  imageDataUrl?: string;
  imageLabel?: string;
  taskId?: string;
  sideAgentId?: string;
  initialQuote?: string;
}

export interface BackgroundTaskEntry {
  id: string;
  title: string;
  command?: string;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  completedAt?: number;
  output: string;
  source: 'terminal' | 'verification' | 'side-agent';
  sideAgentId?: string;
}
export type IntelligenceMode = 'fast' | 'orchestrated' | 'council';
export type EffortLevel = 'quick' | 'standard' | 'deep';
export type PermissionPreset = 'review' | 'auto' | 'turbo';

export interface ProjectItem {
  id: string;
  name: string;
  path: string;
  isSelf?: boolean;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  todos: TodoItem[];
  updatedAt: number;
}

export interface ProjectNotesState {
  activeNoteId: string;
  notes: NoteItem[];
}

export interface CustomAgent {
  id: string;
  name: string;
  tagline: string;
  icon: string;
  recommendedModel: string;
  systemPrompt: string;
  whenToUse?: string;
  notFor?: string;
}

export interface QuickPrompt {
  id: string;
  label: string;
  prompt: string;
}

export interface OrchestrationModels {
  planner: string;
  builder: string;
  reviewer: string;
  visual: string;
  researcher: string;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  loading?: boolean;
  consoleErrors?: string[];
}

export interface ProjectBrowserState {
  activeTabId: string;
  tabs: BrowserTab[];
}

export interface ProjectOverrideSettings {
  defaultMode?: IntelligenceMode | 'inherit';
  defaultEffort?: EffortLevel | 'inherit';
  defaultPermissionPreset?: PermissionPreset | 'inherit';
  defaultAgentId?: string;
}

export interface PluginIntegrationItem {
  id: string;
  name: string;
  category: 'git' | 'cloud' | 'database' | 'browser' | 'docs' | 'custom';
  description: string;
  connected: boolean;
  configured?: boolean;
  hasToken?: boolean;
  accountLabel?: string;
  mcpEnabled: boolean;
  mcpServerName?: string;
  mcpUrl?: string;
  authType: 'gh-cli' | 'token-and-mcp' | 'mcp-only';
  authNote?: string;
  runtimeStatus?: 'connected' | 'needs_auth' | 'error' | 'cli_only' | 'saved_not_loaded' | 'disabled' | 'not_configured';
  runtimeError?: string;
  restApiStatus?: 'ok' | 'unauthorized' | 'error' | 'missing' | 'unchecked';
  restApiDetail?: string;
  toolCount?: number;
  tools?: string[];
  transportLabel?: string;
  domains?: string[];
  quickPrompts?: string[];
  skillPluginNames?: string[];
  permissionsSummary?: { read: string; write: string };
  checkedAt?: number;
  docsUrl?: string;
  tokenUrl?: string;
  tokenPlaceholder?: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  gitCommit: string;
  gitBranch: string;
  status: 'up-to-date' | 'changes-available' | 'local-only';
  message: string;
  checkedAt: number;
}

export interface StudioSettings {
  themeMode: ThemeMode;
  colorSeed: ColorSeed;
  density: 'compact' | 'comfortable' | 'spacious';
  contrast?: AppearanceContrast;
  fontFamily?: string;
  fontSizePx?: number;
  cornerStyle?: CornerStyle;
  conversationSteps?: ConversationStepsMode;
  reducedMotion?: boolean;
  seasonalTouches?: boolean;
  lightTheme?: ThemeColorConfig;
  darkTheme?: ThemeColorConfig;
  autoFailover: boolean;
  autoModelNetworkPreference?: 'offline' | 'online' | 'either';
  intelligenceMode: IntelligenceMode;
  effortLevel: EffortLevel;
  permissionPreset: PermissionPreset;
  requirePlanApproval: boolean;
  autoSkills: boolean;
  orchestrationModels: OrchestrationModels;
  builderFollowsChatModel?: boolean;
  rightPanelWidth: number;
  defaultRightTab: RightTab;
  pinnedSessionIds: string[];
  archivedSessionIds?: string[];
  sessionTitles: Record<string, string>;
  sessionOrderByProject?: Record<string, string[]>;
  projectSettingsById?: Record<string, ProjectOverrideSettings>;
  collapsedProjectIds?: string[];
  browserTabsByProject: Record<string, ProjectBrowserState>;
  customBookmarks?: Array<{ label: string; url: string }>;
  favoriteModelKeys?: string[];
  fontSizeScale?: 'small' | 'default' | 'large';
  composerCurve?: 'crisp' | 'antigravity' | 'expressive';
  leftSidebarCollapsed?: boolean;
  leftSidebarWidth?: number;
  rightPanelCollapsed?: boolean;
  enterToSend?: boolean;
  workbenchTabsByProject?: Record<string, { tabs: WorkbenchTab[]; activeTabId: string }>;
  windowBounds?: { width: number; height: number };
  voiceLanguage: string;
  voiceReadAloud: boolean;
  quickPrompts: QuickPrompt[];
}

export interface StudioState {
  projects: ProjectItem[];
  activeProjectId: string;
  notesByProject: Record<string, ProjectNotesState>;
  customAgents: CustomAgent[];
  settings: StudioSettings;
}

export interface ModelInfo {
  key: string;
  providerID: string;
  id: string;
  name: string;
  badge: string;
  bestFor: string;
  isOffline: boolean;
  isFree: boolean;
  runtimeReady?: boolean;
  rank?: number;
  capabilities?: string[];
  nativeToolCalling?: boolean;
  vision?: boolean;
  thinking?: boolean;
  contextLength?: number;
  capabilitySource?: string;
  accessClass?: 'free' | 'paid' | 'unknown';
  accessType?: 'free-tier' | 'paid-api' | 'subscription' | 'open-license' | 'restricted-license' | 'provider-tier' | 'provider-dependent' | 'automatic' | 'unknown';
  accessLabel?: string;
  accessDetails?: string;
  accessSource?: string | null;
  accessTiers?: Array<'free' | 'paid'>;
  hasFreeAccess?: boolean;
  hasPaidAccess?: boolean;
  activeAccessTier?: 'free' | 'paid' | null;
  paidKeyId?: string | null;
  paidKeyLabel?: string | null;
  freeKeyId?: string | null;
  freeKeyLabel?: string | null;
  category?: 'coding' | 'reasoning' | 'fast' | 'vision' | 'open-weight' | 'research' | 'specialized' | 'backup';
  categoryLabel?: string;
  license?: string | null;
  capabilityTestStatus?: 'tested' | 'untested' | 'automatic';
  capabilityTestOutcome?: 'verified-coding' | 'verified-chat' | 'paid-only-on-free' | 'failed' | 'untested';
  freeTierZeroQuota?: boolean;
  testedAt?: number | null;
  testedCapabilities?: Record<string, any> | null;
  capabilityScore?: Record<string, number> | null;
}

export interface SkillItem {
  id: string;
  slug: string;
  scope: 'project' | 'global' | 'antigravity' | 'plugin' | 'builtin';
  readOnly?: boolean;
  pluginName?: string | null;
  sourceLabel?: string;
  filePath: string;
  supportingFiles?: string[];
  name: string;
  description: string;
  instructions: string;
}

export interface FileNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children?: FileNode[] | null;
}

export interface EngineStatus {
  engine: { ok: boolean; version?: string; port?: number; error?: string };
  ollama: { ok: boolean; models: string[]; baseUrl?: string; error?: string };
  mcp: any[];
}

export interface AssistantPart {
  type: 'text' | 'reasoning' | 'tool';
  text?: string;
  id?: string;
  name?: string;
  executed?: boolean;
  state?: {
    status?: string;
    input?: any;
    output?: any;
    error?: any;
    metadata?: any;
    title?: string;
  };
}

export interface SessionMessage {
  id: string;
  type: 'user' | 'assistant' | 'system' | 'idle' | string;
  text?: string;
  files?: Array<{ uri: string; name?: string }>;
  skills?: Array<{ id: string }>;
  metadata?: {
    displayPrompt?: string;
    agentName?: string;
    agentId?: string;
    autoRoutedReason?: string;
    attachedNoteTitle?: string;
    attachedBrowserUrl?: string;
    screenshotPreview?: string;
    activeSkills?: Array<{ slug: string; name: string; autoMatched?: boolean }>;
    planArtifactId?: string;
    turnGroupId?: string;
    isFailoverRetry?: boolean;
    failoverAttempt?: number;
    localToolContinuation?: boolean;
    isInternalTurn?: boolean;
    internalRole?: 'planner' | 'replan' | 'fix';
    error?: any;
  };
  agent?: string;
  model?: { providerID: string; id: string };
  tokens?: { input?: number; output?: number; reasoning?: number; total?: number };
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  cost?: number;
  content?: AssistantPart[];
  time?: { created: number; completed?: number };
  error?: any;
}

export interface PermissionRequest {
  id: string;
  title?: string;
  pattern?: string | string[];
  type?: string;
  metadata?: Record<string, any>;
}

export interface BrowserCapture {
  url: string;
  title: string;
  headings?: string[];
  summary: string;
  screenshotDataUrl: string;
  consoleErrors?: string[];
}

export interface DomInspectionResult extends BrowserCapture {
  viewport?: { width: number; height: number };
  buttonCount?: number;
  linkCount?: number;
  inputCount?: number;
  brokenImages?: string[];
}

export interface WorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isMain: boolean;
  isGravity: boolean;
}

export interface TerminalResult {
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
}

export interface SpiralBackup {
  name: string;
  path: string;
  createdAt: number;
}

export interface OrchestrationStep {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'error' | 'cancelled' | 'interrupted';
  model: string;
}

export interface SideAgentActivity {
  id: string;
  title: string;
  status: 'running' | 'done' | 'error' | 'cancelled' | 'interrupted';
  target?: string;
  technicalDetails?: string;
  result?: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface OrchestrationCheckSummary {
  name: string;
  ok: boolean;
  summary?: string;
}

export interface OrchestrationStatus {
  runId: string;
  sessionID: string;
  projectDir?: string;
  userPrompt?: string;
  mode: IntelligenceMode;
  effort?: EffortLevel;
  permissionPreset?: PermissionPreset;
  intent?: string;
  executionPattern?: string;
  metrics?: {
    timeToFirstResponseMs?: number | null;
    modelCallCount?: number;
    toolCallCount?: number;
    retryCount?: number;
    replanCount?: number;
    filesInspected?: string[];
    filesModified?: string[];
  };
  stage: string;
  focusText: string;
  steps: OrchestrationStep[];
  activeSkills: Array<{ slug: string; name: string; autoMatched?: boolean }>;
  autoRoutedAgent?: {
    id: string;
    name: string;
    reason: string;
    confidence?: 'high' | 'medium' | 'fallback';
    consideredCount?: number;
  };
  autoModelReason?: string;
  modelsUsed?: string[];
  agentsUsed?: string[];
  rulesLoaded?: string[];
  hooksTriggered?: string[];
  reviewVerdict?: string;
  reviewSummary?: string;
  verificationSummary?: {
    ok: boolean;
    summary: string;
    checks: OrchestrationCheckSummary[];
    changedFiles: string[];
    hookWarnings?: string[];
    safetyGuardTriggered?: boolean;
    restoredFiles?: string[];
    timestamp: number;
  };
  startedAt?: number;
  completedAt?: number;
}

export interface ModelProgress {
  model: string;
  elapsedMs: number;
  sinceLastProgressMs: number;
  timeToFirstTokenMs?: number | null;
  hasOutput: boolean;
  activeToolCount: number;
  completedToolCount?: number;
  activeState?: string;
  activeToolName?: string;
  activeToolLabel?: string;
  didEditFiles?: boolean;
  ollamaActiveModel?: string | null;
  maxWaitMs: number;
  idleWaitMs: number;
}

export interface VerificationCheck {
  name: string;
  command: string;
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
}

export interface VerificationResult {
  ok: boolean;
  effort: EffortLevel;
  checks: VerificationCheck[];
  gitDiff: {
    isGit: boolean;
    statusSummary: string;
    changedFiles: string[];
    fullDiff: string;
  };
  summary: string;
  timestamp: number;
}

export interface SideAgentTurn {
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
}

export interface SideAgentRecord {
  id: string;
  parentSessionID?: string | null;
  projectDir?: string;
  worktreePath?: string | null;
  sessionID?: string | null;
  role: string;
  agentName: string;
  model: string;
  status: 'running' | 'done' | 'error' | 'cancelled' | 'interrupted';
  prompt: string;
  summary: string;
  fullOutput: string;
  error?: string;
  startedAt?: number;
  activities?: SideAgentActivity[];
  progress?: ModelProgress;
  lastActivityAt?: number;
  turns?: SideAgentTurn[];
  createdAt: number;
  completedAt?: number | null;
}

export interface PlanApprovalRequest {
  runId: string;
  sessionID?: string;
  kind?: 'plan' | 'confirmation';
  title: string;
  planMarkdown: string;
  checklist: string[];
  artifact?: ArtifactItem | null;
}

export interface ArtifactItem {
  id: string;
  title: string;
  kind: string;
  filePath: string;
  createdAt: number;
  content: string;
}

export type ParityStatus = 'Working' | 'Partial' | 'Broken' | 'Missing' | 'Unverified';

export interface ParityEntry {
  id: string;
  category: string;
  name: string;
  reference: string;
  current: string;
  status: ParityStatus;
  severity: 'P0' | 'P1' | 'P2' | 'P3';
  evidence: string;
  missing: string;
  testId: string;
}

export interface ParityDashboardData {
  matrix: {
    version: string;
    referenceVersion?: string;
    updatedAt?: string;
    releaseDefects: { P0: number; P1: number; P2: number; P3: number };
    features: ParityEntry[];
  };
  telemetry: {
    totalRuns: number;
    successfulRuns: number;
    failedRuns: number;
    verificationPasses: number;
    verificationFailures: number;
    autoFixRecoveries: number;
    failovers: number;
    lastRunAt: number | null;
  };
  testResults: {
    runAt: number | null;
    ok: boolean | null;
    tests: Array<{ id: string; name: string; ok: boolean; detail: string }>;
  };
}

export type GeminiKeyTier = 'free' | 'paid';

export interface GeminiKeySummary {
  id: string;
  label: string;
  tier: GeminiKeyTier;
  maskedKey: string;
  source?: string;
  addedAt: number;
  lastUsedAt?: number | null;
  cooldownUntil?: number | null;
  lastError?: string | null;
  isActive: boolean;
}

export interface GeminiVaultState {
  keys: GeminiKeySummary[];
  activeKeyId: string | null;
  activeTier: GeminiKeyTier | null;
  activeLabel: string | null;
  paidAutoFallback: boolean;
  alwaysResetToFreeOnLaunch: boolean;
}
