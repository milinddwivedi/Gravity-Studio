export type ThemeMode = 'light' | 'dark';
export type ColorSeed = 'google-blue' | 'emerald' | 'amethyst' | 'terracotta';
export type NavSection = 'projects' | 'chats' | 'agents' | 'skills' | 'files' | 'settings';
export type RightTab = 'team' | 'plan' | 'notepad' | 'browser' | 'files' | 'customize';
export type IntelligenceMode = 'fast' | 'orchestrated' | 'council';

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

export interface StudioSettings {
  themeMode: ThemeMode;
  colorSeed: ColorSeed;
  density: 'comfortable' | 'compact';
  autoFailover: boolean;
  intelligenceMode: IntelligenceMode;
  requirePlanApproval: boolean;
  autoSkills: boolean;
  orchestrationModels: OrchestrationModels;
  rightPanelWidth: number;
  defaultRightTab: RightTab;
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
  rank?: number;
}

export interface SkillItem {
  id: string;
  slug: string;
  scope: 'project' | 'global' | 'antigravity' | 'plugin' | 'builtin';
  readOnly?: boolean;
  pluginName?: string | null;
  sourceLabel?: string;
  filePath: string;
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
  ollama: { ok: boolean; models: string[]; error?: string };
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
    error?: string;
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
    attachedNoteTitle?: string;
    attachedBrowserUrl?: string;
    screenshotPreview?: string;
    activeSkills?: Array<{ slug: string; name: string; autoMatched?: boolean }>;
    planArtifactId?: string;
    error?: any;
  };
  agent?: string;
  model?: { providerID: string; id: string };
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
}

export interface SpiralBackup {
  name: string;
  path: string;
  createdAt: number;
}

export interface OrchestrationStep {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'error';
  model: string;
}

export interface OrchestrationStatus {
  runId: string;
  sessionID: string;
  mode: IntelligenceMode;
  stage: string;
  focusText: string;
  steps: OrchestrationStep[];
  activeSkills: Array<{ slug: string; name: string; autoMatched?: boolean }>;
}

export interface SideAgentRecord {
  id: string;
  parentSessionID?: string | null;
  projectDir?: string;
  sessionID?: string | null;
  role: string;
  agentName: string;
  model: string;
  status: 'running' | 'done' | 'error';
  prompt: string;
  summary: string;
  fullOutput: string;
  createdAt: number;
  completedAt?: number | null;
}

export interface PlanApprovalRequest {
  runId: string;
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
