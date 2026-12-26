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
export type NavSection = 'projects' | 'chats' | 'agents' | 'skills' | 'plugins' | 'files' | 'video-studio' | 'parity' | 'settings';
export type WorkspaceAccessMode = 'read-write' | 'read-only';
export interface LinkedWorkspaceGrant {
  projectId: string;
  access: WorkspaceAccessMode;
}
export interface AttachedWorkspaceInfo {
  id: string;
  name: string;
  path: string;
  access: WorkspaceAccessMode;
  isPrimary?: boolean;
}
export type RightTab = 'team' | 'plan' | 'notepad' | 'browser' | 'files' | 'customize';
export type WorkbenchTabKind =
  | 'launcher'
  | 'review'
  | 'file'
  | 'image'
  | 'video'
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
  workspaceRoot?: string;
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
export type IntelligenceMode = 'auto' | 'fast' | 'orchestrated' | 'council';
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
  defaultLinkedProjects?: LinkedWorkspaceGrant[];
  networkPolicy?: 'inherit' | 'either' | 'offline' | 'online';
  customVerifyCommand?: string;
  readOnlyWorkspace?: boolean;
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
  authType: 'gh-cli' | 'token-and-mcp' | 'mcp-only' | 'google-oauth';
  googleDriveAuth?: {
    hasClient: boolean;
    clientIdMasked?: string;
    hasTokens: boolean;
    hasRefreshToken: boolean;
    email?: string;
    displayName?: string;
    usageGb?: number;
    limitGb?: number;
    localSyncPath?: string;
    tokenExpiresAt?: number | null;
    authMode?: 'oauth' | 'token' | 'none';
  };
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
  workflowAutoDefaultV1?: boolean;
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
  sessionLinkedProjectsBySession?: Record<string, LinkedWorkspaceGrant[]>;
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
  scope: 'project' | 'global' | 'antigravity' | 'plugin' | 'builtin' | 'studio';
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
  intermediate?: boolean;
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

export interface ChatAttachment {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'docx' | 'xlsx' | 'csv' | 'pptx' | 'zip' | 'text' | 'code' | 'binary';
  mime: string;
  sizeBytes: number;
  stagedPath?: string;
  previewDataUrl?: string;
  dataUrl?: string;
  pageCount?: number;
  embeddedImageCount?: number;
  sheetCount?: number;
  durationSec?: number;
  width?: number;
  height?: number;
  mediaUrl?: string;
  contextText?: string;
  extractionNote?: string;
  visionSent?: boolean;
}

export interface SessionMessage {
  id: string;
  type: 'user' | 'assistant' | 'system' | 'idle' | string;
  text?: string;
  files?: Array<{ uri?: string; data?: string; mime?: string; name?: string }>;
  skills?: Array<{ id: string }>;
  metadata?: {
    displayPrompt?: string;
    agentName?: string;
    agentId?: string;
    autoRoutedReason?: string;
    attachedNoteTitle?: string;
    attachedBrowserUrl?: string;
    screenshotPreview?: string;
    attachments?: ChatAttachment[];
    attachmentWarnings?: string[];
    activeSkills?: Array<{ slug: string; name: string; autoMatched?: boolean }>;
    planArtifactId?: string;
    turnGroupId?: string;
    isFailoverRetry?: boolean;
    failoverAttempt?: number;
    localToolContinuation?: boolean;
    isInternalTurn?: boolean;
    isUserRetry?: boolean;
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

export interface ExecutionSummary {
  runId: string;
  sessionId: string;
  workspaceId: string;
  workspaceRoot: string;
  workspaceName: string;
  additionalWorkspaceRoots?: string[];
  readOnly: boolean;
  seq: number;
  authoritativeStatus: string;
  activeOperations: Array<{
    operationId: string;
    toolName: string;
    operationType: string;
    target: string;
    status: string;
    startedAt: number;
  }>;
  operationsCount: number;
  inspectedFiles: string[];
  editedFiles: string[];
  toolsExecuted: Array<{
    operationId: string;
    toolName: string;
    operationType: string;
    target: string;
    status: string;
    error?: string;
  }>;
  verification: {
    performed: boolean;
    passed: boolean | null;
    summary: string;
    checks: Array<{ name: string; ok: boolean; summary: string }>;
    timestamp: number | null;
  };
  outstandingIssues: Array<{ operationId: string; toolName: string; status: string; reason: string }>;
  unverifiedClaims: Array<{ kind: string; excerpt: string; reason: string }>;
}

export interface OrchestrationStatus {
  runId: string;
  sessionID: string;
  projectDir?: string;
  additionalWorkspaceRoots?: string[];
  userPrompt?: string;
  mode: IntelligenceMode;
  effort?: EffortLevel;
  permissionPreset?: PermissionPreset;
  intent?: string;
  workflowKind?: 'video' | 'code' | 'general';
  executionPattern?: string;
  autoFastTracked?: boolean;
  videoDeliverables?: Array<{
    name: string;
    path: string;
    width?: number;
    height?: number;
    fps?: number;
    durationSec?: number;
    hasAudio?: boolean;
    meanVolumeDb?: number | null;
    maxVolumeDb?: number | null;
    motionDelta?: number;
    verdict?: string;
    contactSheetPath?: string;
    qaReportPath?: string;
    gates?: VideoQaGate[];
    profile?: string;
  }>;
  eventSeq?: number;
  authoritativeStatus?: string;
  executionSummary?: ExecutionSummary;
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
  consumedFollowUpIds?: string[];
  pendingFollowUpCount?: number;
  connectedRunContext?: Record<string, any> | null;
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

export type SwarmWorkerStatus = 'queued' | 'working' | 'waiting' | 'done' | 'error' | 'cancelled' | 'interrupted';
export type SwarmStatus = 'planning' | 'running' | 'synthesizing' | 'done' | 'done_with_issues' | 'error' | 'cancelled' | 'interrupted';

export interface SwarmWorker {
  name: string;
  role: string;
  phase: number;
  canEdit: boolean;
  brief: string;
  model: string;
  status: SwarmWorkerStatus;
  summary: string;
  fullOutput: string;
  error?: string;
  turns?: SideAgentTurn[];
  createdAt: number;
  startedAt?: number | null;
  completedAt?: number | null;
}

export interface SwarmBoardPost {
  id: string;
  author: string;
  authorRole?: string;
  mentions: string[];
  kind: 'brief' | 'update' | 'result' | 'error' | 'status' | 'user' | 'system' | 'synthesis';
  text: string;
  createdAt: number;
}

export interface SwarmRecord {
  id: string;
  sessionID?: string | null;
  projectDir?: string;
  additionalWorkspaceRoots?: string[];
  isQuickChat?: boolean;
  goal: string;
  domain: 'code' | 'video' | 'research';
  status: SwarmStatus;
  workers: SwarmWorker[];
  board: SwarmBoardPost[];
  modelsUsed: string[];
  allowPaidModels?: boolean;
  networkPreference?: 'offline' | 'online' | 'either';
  verification?: { ok: boolean; summary: string } | null;
  finalSynthesis: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number | null;
}

export type LearningScope = 'project' | 'global';
export type LearningKind = 'rule' | 'memory' | 'skill';

export interface LearningEntry {
  id: string;
  slug: string;
  title: string;
  content: string;
  kind: LearningKind;
  scope: LearningScope;
  projectDir?: string | null;
  enabled: boolean;
  mirrorPath?: string | null;
  sourceSessionId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface LearningCandidate {
  id: string;
  title: string;
  content: string;
  scope: LearningScope;
  kind: LearningKind;
  reason: string;
}

export interface QueuedFollowUp {
  id: string;
  text: string;
  attachments?: ChatAttachment[];
  status?: 'queued' | 'steered';
  injectedRunId?: string;
}

export interface VideoQaGate {
  id?: string;
  name?: string;
  gate?: string;
  status: 'PASS' | 'WARN' | 'FAIL' | string;
  detail?: string;
  value?: unknown;
}

export interface VideoQaReport {
  gates?: VideoQaGate[];
  checks?: Record<string, any>;
  overall?: string;
  verdict?: string;
  passed?: boolean;
  profile?: string;
  metrics?: Record<string, any>;
  probe?: Record<string, any>;
  [key: string]: any;
}

export interface VideoPickClipResult {
  ok: boolean;
  canceled?: boolean;
  attachments: ChatAttachment[];
  errors?: Array<{ name?: string; error: string }>;
}

export interface VideoReadQaReportResult {
  ok: boolean;
  report?: VideoQaReport | null;
  reportPath?: string;
  contactSheetPath?: string;
  error?: string;
}

export interface VideoPresetsAndBrandsResult {
  ok: boolean;
  studioDir?: string;
  brands?: Array<{ slug: string; name: string; path: string }>;
  qaProfiles?: Array<{ name: string; description?: string }>;
  presets?: string[];
  luts?: Array<{ name: string; path: string }>;
  remotionCompositions?: string[];
  error?: string;
}

export interface VideoExportOtioResult {
  ok: boolean;
  outputPath?: string;
  error?: string;
}

export interface VoiceProfileMeta {
  id: string;
  name: string;
  engine?: string;
  dtype?: string;
  delivery?: string;
  sampleRate?: number;
  referenceDurationSec?: number;
  referenceRms?: number;
  sourceName?: string;
  referenceWav?: string;
  embeddingPath?: string;
  embeddingReady?: boolean;
  referenceReady?: boolean;
  isDefault?: boolean;
  modelReady?: boolean;
  characterReady?: boolean;
  characterProfilePath?: string;
  characterSheetPath?: string;
  characterSummary?: string;
  createdAt?: string;
}

export interface VoiceProfilesListResult {
  ok?: boolean;
  voicesRoot?: string;
  modelReady?: boolean;
  modelDtype?: string | null;
  modelDir?: string;
  defaultProfile?: string | null;
  count?: number;
  profiles?: VoiceProfileMeta[];
  deliveryPresets?: Record<string, { label: string; description: string }>;
  error?: string;
}

export interface VideoStudioEngines {
  studioDir?: string;
  ffmpeg?: string | boolean;
  remotionBin?: string | boolean;
  remotionCompositions?: string[];
  hasThreeJs?: boolean;
  blender?: string | boolean;
  manim?: string | boolean;
  hasHyperFrames?: boolean;
  hasHyperFramesStudio?: boolean;
  hasKokoro?: boolean;
  hasFasterWhisper?: boolean;
  hasPersonalVoiceModel?: boolean;
  activeVoiceProfile?: VoiceProfileMeta | null;
  hasLibvmaf?: boolean;
  hasRembg?: boolean;
  hasDepthAnything?: boolean;
  hasBrands?: boolean;
  hasQaProfiles?: boolean;
  opentimelineio?: boolean;
  videoSkillsCount?: number;
  [key: string]: any;
}

export interface VideoStudioStatus {
  ok?: boolean;
  engines?: VideoStudioEngines;
  workerHealth?: any;
  nvencAvailable?: boolean;
}

export interface VideoRunOpOptions {
  profile?: string;
  brand?: string;
  composition?: string;
  props?: Record<string, any>;
  durationSec?: number;
  preset?: string;
  aspect?: string;
  mode?: string;
  fps?: number;
  width?: number;
  lutPath?: string;
  musicPath?: string;
  music?: string;
  voiceoverPath?: string;
  srtPath?: string;
  cpu?: boolean;
  heroHex?: string;
  accentHex?: string;
  scene?: string;
  quality?: string;
  [key: string]: any;
}

export interface VideoRunOpPayload {
  op: string;
  inputPath?: string;
  outputPath?: string;
  projectDir?: string;
  options?: VideoRunOpOptions;
  jobId?: string;
}

export interface GravityVideoAPI {
  pickVideoClip?: () => Promise<VideoPickClipResult>;
  readVideoQaReport?: (payload: { reportPath?: string; inputPath?: string }) => Promise<VideoReadQaReportResult>;
  getVideoPresetsAndBrands?: (projectDir?: string) => Promise<VideoPresetsAndBrandsResult>;
  exportVideoOtio?: (payload: { inputPath: string; outputPath?: string; projectDir?: string }) => Promise<VideoExportOtioResult>;
  runVideoOp?: (payload: VideoRunOpPayload) => Promise<any>;
  runVideoQa?: (payload: { inputPath: string; allowSilent?: boolean; profile?: string }) => Promise<any>;
  probeVideo?: (payload: { inputPath: string; contactSheetPath?: string; frames?: number }) => Promise<any>;
  listVideoOutputs?: (projectDirs?: string[]) => Promise<any[]>;
  listVideoAssets?: (projectDir?: string) => Promise<any>;
  getVideoStudioStatus?: (projectDir?: string) => Promise<VideoStudioStatus>;
  cancelVideoJob?: (jobId: string) => Promise<any>;
  listVoiceProfiles?: (projectDir?: string) => Promise<VoiceProfilesListResult>;
  downloadVoiceCloneModel?: (payload?: { dtype?: string; projectDir?: string; jobId?: string }) => Promise<any>;
  pickVoiceSample?: () => Promise<{ ok?: boolean; canceled?: boolean; path?: string; name?: string; error?: string }>;
  enrollVoiceProfile?: (payload: {
    name: string;
    inputPath: string;
    id?: string;
    start?: number | null;
    duration?: number;
    delivery?: string;
    setDefault?: boolean;
    projectDir?: string;
    jobId?: string;
  }) => Promise<any>;
  setDefaultVoiceProfile?: (payload: { id: string; projectDir?: string }) => Promise<any>;
  deleteVoiceProfile?: (payload: { id: string; projectDir?: string }) => Promise<any>;
  previewVoiceProfile?: (payload: { id?: string; text?: string; delivery?: string; projectDir?: string; jobId?: string }) => Promise<any>;
}
