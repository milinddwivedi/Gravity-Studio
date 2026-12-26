import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  ArrowDown,
  AtSign,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Cloud,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileDiff,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  GitFork,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  Mic,
  MicOff,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pencil,
  Plug,
  Plus,
  Quote,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Slash,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap
} from 'lucide-react';
import type {
  BackgroundTaskEntry,
  ChatAttachment,
  CustomAgent,
  EffortLevel,
  FileNode,
  GeminiVaultState,
  IntelligenceMode,
  ModelInfo,
  ModelProgress,
  OrchestrationStatus,
  PermissionPreset,
  PermissionRequest,
  PlanApprovalRequest,
  PluginIntegrationItem,
  ProjectItem,
  QueuedFollowUp,
  QuickPrompt,
  SessionMessage,
  SideAgentRecord,
  SkillItem,
  SwarmRecord,
  VerificationResult
} from '../types';
import { SwarmBoardCard } from './SwarmBoardCard';
import {
  detectBrokenAgentReply,
  extractCleanUserDisplay,
  groupConversationTurns,
  type RenderMessage
} from '../utils/chatTurns';
import { ImageLightboxModal, type LightboxImageItem } from './ImageLightboxModal';
import { TurnProgressTimeline, type TimelineActionItem as StageTimelineActionItem } from './TurnProgressTimeline';
import { ConversationWorkspacesPopover } from './ConversationWorkspacesPopover';
import type { AttachedWorkspaceInfo, WorkspaceAccessMode } from '../types';

export interface SlashCommandItem {
  cmd: string;
  label: string;
  desc: string;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  { cmd: '/plan', label: 'Plan & Build Mode', desc: 'Switch to 2-Model Plan → Build → Review with Plan Approval ON' },
  { cmd: '/build', label: 'Build Mode', desc: 'Switch to direct execution mode and start building' },
  { cmd: '/team', label: 'Max Accuracy Team', desc: 'Parallel Researcher + Critic + Planner + Builder + Reviewer' },
  { cmd: '/swarm', label: 'Agent Swarm (/swarm)', desc: 'Coordinate specialist workers on a shared board for big goals' },
  { cmd: '/learn', label: 'Learn & Remember (/learn)', desc: 'Save a rule, preference, or lesson from this chat permanently' },
  { cmd: '/fork', label: 'Fork Conversation (/fork)', desc: 'Branch this conversation into a new chat with full context' },
  { cmd: '/compact', label: 'Compact Context (/compact)', desc: 'Summarize this chat into a fresh lightweight continuation' },
  { cmd: '/btw', label: 'Side Aside (/btw)', desc: 'Ask a quick ephemeral side question without cluttering this chat' },
  { cmd: '/video', label: 'Video Studio (/video)', desc: 'Open the dedicated Video Production Studio workspace' },
  { cmd: '/schedule', label: 'Scheduled Tasks (/schedule)', desc: 'Create or manage recurring automated tasks' },
  { cmd: '/fast', label: 'Fast Mode', desc: 'Single-model quick answers (great for tiny edits)' },
  { cmd: '/grill', label: 'Interview Me (/grill)', desc: 'Hard-gated read-only interview: asks 3-5 questions before any edits' },
  { cmd: '/browser', label: 'Browser Visual QA', desc: 'Open live page with Playwright & analyze screenshot' },
  { cmd: '/review', label: 'Independent Code Review', desc: 'Ask an independent reviewer model to check this project' },
  { cmd: '/enhance', label: 'Enhance Gravity Studio', desc: 'Upgrade this app itself in Spiral Loop mode' },
  { cmd: '/skills', label: 'Open Skills Library', desc: 'Browse & attach Antigravity, Plugin, and custom skills' },
  { cmd: '/plugins', label: 'Plugins & MCP Integrations', desc: 'Inspect and connect GitHub, Vercel, Supabase & MCP tools' }
];

interface ChangedFileEntry {
  path: string;
  additions: number;
  deletions: number;
}

interface ChatCanvasProps {
  project: ProjectItem | null;
  activeSessionTitle?: string;
  activeAgent: CustomAgent;
  selectedModel: ModelInfo | undefined;
  intelligenceMode: IntelligenceMode;
  onChangeIntelligenceMode: (mode: IntelligenceMode) => void;
  effortLevel: EffortLevel;
  onChangeEffortLevel: (level: EffortLevel) => void;
  permissionPreset: PermissionPreset;
  onChangePermissionPreset: (preset: PermissionPreset) => void;
  requirePlanApproval: boolean;
  onTogglePlanApproval: () => void;
  autoFailover: boolean;
  onToggleFailover: () => void;
  onOpenModelPicker: () => void;
  messages: SessionMessage[];
  permissions: PermissionRequest[];
  onReplyPermission: (requestId: string, decision: 'once' | 'always' | 'reject') => void;
  orchestration: OrchestrationStatus | null;
  modelProgress?: ModelProgress | null;
  verification: VerificationResult | null;
  planApproval: PlanApprovalRequest | null;
  onRespondPlanApproval: (approved: boolean, feedback?: string, action?: 'approve' | 'revise' | 'cancel') => void;
  isBusy: boolean;
  failoverBanner: string | null;
  onSend: (text: string, overrideModelKey?: string, displayPromptOverride?: string, options?: { isRetry?: boolean }) => void;
  onInterrupt: () => void;
  quickPrompts: QuickPrompt[];
  skills: SkillItem[];
  attachedSkillIds: string[];
  onToggleSkill: (slug: string) => void;
  pendingAttachments: ChatAttachment[];
  onAddAttachments: (atts: ChatAttachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  onClearAttachments: () => void;
  conversationKind?: 'project' | 'quick';
  sessionAttachmentCount?: number;
  onQuickSwitchModel?: (modelKey: string) => void;
  draftText: string;
  onChangeDraft: (val: string) => void;
  onOpenAgents: () => void;
  onExportChat: () => void;
  onExecuteSlashCommand: (cmd: string) => void;
  slashMenuExternalOpen?: boolean;
  onChangeSlashMenuExternal?: (open: boolean) => void;
  voiceLanguage: string;
  onChangeVoiceLanguage: (lang: string) => void;
  voiceReadAloud: boolean;
  onToggleVoiceReadAloud: () => void;
  onOpenFileInRightPanel?: (relPath: string, startLine?: number, endLine?: number) => void;
  onOpenImageInRightPanel?: (srcOrPath: string, label?: string) => void;
  onOpenReviewInRightPanel?: () => void;
  onOpenTaskOutputInRightPanel?: (title: string, command?: string, output?: string, existingTaskId?: string) => void;
  onAskSideQuestion?: (selectedText: string) => void;
  sideAgents?: SideAgentRecord[];
  activeSessionId?: string;
  backgroundTasks?: BackgroundTaskEntry[];
  gitDiffSummary?: { files: ChangedFileEntry[]; totalAdd: number; totalDel: number };
  enterToSend?: boolean;
  onDismissFailover?: () => void;
  onForkFromMessage?: (text: string) => void;
  onOpenTeamPanel?: () => void;
  onToggleLeftSidebar?: () => void;
  onToggleRightPanel?: () => void;
  onToggleTerminal?: () => void;
  leftCollapsed?: boolean;
  rightCollapsed?: boolean;
  terminalOpen?: boolean;
  queuedMessages?: QueuedFollowUp[];
  onQueueMessage?: (text: string) => void;
  onRemoveQueued?: (id: string) => void;
  onEditQueued?: (id: string) => void;
  onSendQueuedNow?: (id: string) => void;
  onRetryWithCloud?: (promptText: string) => void;
  loadingSession?: boolean;
  onOpenLocalModels?: () => void;
  onOpenSettings?: () => void;
  conversationSteps?: 'default' | 'verbose';
  onSwitchToLocalModel?: () => string | null | void;
  customAgents?: CustomAgent[];
  onSelectAgentId?: (agentId: string) => void;
  liveModelKey?: string;
  models?: ModelInfo[];
  failoverHistory?: Array<{ from: string; to: string; at: number }>;
  activeRunningSessionsCount?: number;
  orchestrationModels?: { planner: string; builder: string; reviewer: string };
  geminiVault?: GeminiVaultState | null;
  switchingGeminiKey?: boolean;
  onSwitchGeminiKey?: (keyId: string) => void;
  onOpenGeminiKeyManager?: () => void;
  paidStandbyOffer?: { paidKeyId: string; paidLabel: string } | null;
  onDismissPaidStandbyOffer?: () => void;
  plugins?: PluginIntegrationItem[];
  onRefreshPlugins?: () => void;
  onOpenPlugin?: (pluginId: string, tab?: 'overview' | 'accounts' | 'skills' | 'mcp' | 'permissions') => void;
  swarms?: SwarmRecord[];
  onMessageSwarm?: (swarmId: string, target: string, text: string) => void;
  onAddSwarmWorker?: (swarmId: string, payload: { name: string; role: string; brief: string; canEdit: boolean }) => void;
  onStopSwarmWorker?: (swarmId: string, workerName: string) => void;
  onStopSwarm?: (swarmId: string) => void;
  learnBanner?: { id?: string; text: string; kind: 'success' | 'info' | 'error'; canUndo?: boolean } | null;
  onDismissLearnBanner?: () => void;
  onUndoLearn?: () => void;
  onOpenLearnModal?: (tab?: 'teach' | 'saved') => void;
  attachedWorkspaces?: AttachedWorkspaceInfo[];
  allProjects?: ProjectItem[];
  onAttachProjectToChat?: (projectId: string, access?: WorkspaceAccessMode) => void;
  onDetachProjectFromChat?: (projectId: string) => void;
  onToggleLinkedAccess?: (projectId: string) => void;
  onBrowseNewProject?: () => void;
  onOpenVideoStudio?: (filePath?: string) => void;
  onForkFromMessageId?: (msgId: string, text: string) => void;
  recentChats?: Array<{ id: string; title: string }>;
}



function formatTokenCount(n: number): string {
  if (!n || n <= 0) return '0';
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
}

function estimateMessageTokens(m: SessionMessage): { input: number; output: number; total: number; exact: boolean } {
  const tokIn = Number(m.tokens?.input ?? m.usage?.promptTokens ?? 0);
  const tokOut = Number(m.tokens?.output ?? m.usage?.completionTokens ?? 0);
  const tokReason = Number(m.tokens?.reasoning ?? 0);
  const tokTotal = Number(m.tokens?.total ?? m.usage?.totalTokens ?? 0);
  if (tokIn > 0 || tokOut > 0 || tokTotal > 0) {
    const out = tokOut + tokReason;
    return {
      input: tokIn,
      output: out,
      total: tokTotal > 0 ? tokTotal : tokIn + out,
      exact: true
    };
  }
  if (m.type === 'user') {
    const chars = String(m.metadata?.displayPrompt || m.text || '').length;
    const est = chars > 0 ? Math.max(1, Math.ceil(chars / 4)) : 0;
    return { input: est, output: 0, total: est, exact: false };
  }
  if (m.type === 'assistant') {
    const parts = Array.isArray(m.content) ? m.content : [];
    const chars = parts.reduce((acc, p) => {
      if (p.type === 'text' || p.type === 'reasoning') return acc + String(p.text || '').length;
      if (p.type === 'tool') {
        const s = (p as any).state || {};
        return acc + JSON.stringify(s.input || '').length + String(s.output || '').length;
      }
      return acc;
    }, String(m.text || '').length);
    const est = chars > 0 ? Math.max(1, Math.ceil(chars / 4)) : 0;
    return { input: 0, output: est, total: est, exact: false };
  }
  return { input: 0, output: 0, total: 0, exact: false };
}

function isErrorOnlyAssistant(m: SessionMessage): boolean {
  const parts = Array.isArray(m.content) ? m.content : [];
  const hasTool = parts.some((p) => p.type === 'tool');
  const textJoined = parts
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => String(p.text || '').trim())
    .join('\n')
    .trim();
  if (hasTool) return false;
  if (m.error || m.metadata?.error) {
    return textJoined.length === 0 || /^Error:/i.test(textJoined);
  }
  return /^Error:\s*\{/i.test(textJoined);
}

function summarizeFriendlyErrors(errs: SessionMessage[]) {
  const joined = errs
    .map((e) => JSON.stringify(e.error || e.metadata?.error || ''))
    .join(' ');
  if (/provider\.free-limit|FreeUsageLimitError|429/i.test(joined)) {
    return {
      kind: 'rate_limit' as const,
      title: 'Free cloud models reached their temporary hourly limit',
      desc: 'Your free cloud models need a cooldown break. Switch to an offline model on your PC, download a bigger 8B / 14B / 30B local model, or add a free Gemini / OpenRouter key.'
    };
  }
  if (/"type"\s*:\s*"aborted"|step interrupted|cancelled/i.test(joined)) {
    return {
      kind: 'aborted' as const,
      title: 'Generation stopped',
      desc: 'This run was stopped before it finished. You can retry or send a new instruction below.'
    };
  }
  if (/timed out|timeout|stopped making progress|did not finish within/i.test(joined)) {
    return {
      kind: 'timeout' as const,
      title: 'The model took too long to finish',
      desc: 'Your request is still safe to retry. Large local models can need several minutes to load and answer. Try again with a smaller model, keep waiting with the larger model, or switch to Gemini.'
    };
  }
  if (/ECONNREFUSED|could not connect|connection refused|ollama.*not running|fetch failed/i.test(joined)) {
    return {
      kind: 'offline' as const,
      title: 'Gravity Studio could not reach the model service',
      desc: 'Ollama or the selected provider is not responding. Check that Ollama is open, then retry; you can also switch to a connected Gemini model.'
    };
  }
  if (/401|403|invalid api key|unauthorized|authentication/i.test(joined)) {
    return {
      kind: 'auth' as const,
      title: 'The provider did not accept its saved connection',
      desc: 'Reconnect the provider in Settings → Accounts, then retry. Your conversation and request are still here.'
    };
  }
  if (/model is unavailable|provider\.invalid-request|400|503/i.test(joined)) {
    return {
      kind: 'unavailable' as const,
      title: 'That free cloud model is temporarily offline',
      desc: 'The upstream server is busy right now. Try again, switch to a local PC model, or add an API key.'
    };
  }
  return {
    kind: 'error' as const,
    title: 'Could not get a response from AI',
    desc: 'The model timed out or returned an error. Retry, use a local PC model, or check your connection.'
  };
}

function explainOrchestrationFailure(status: OrchestrationStatus): string {
  const raw = String(status.focusText || '').toLowerCase();
  const usedOllamaOnly =
    Array.isArray(status.modelsUsed) &&
    status.modelsUsed.length > 0 &&
    status.modelsUsed.every((m) => String(m || '').toLowerCase().startsWith('ollama/'));
  if (status.stage === 'cancelled') return 'You stopped this run. Any changes already made are still visible in Files.';
  if (status.stage === 'interrupted') return 'Gravity Studio closed while this task was running. Changes already made are preserved; check them before continuing.';
  if (/503|endpoint is unavailable|upstream request failed|provider\.internal|provider\.invalid-request|model is unavailable|server_error|free usage limit|429|rate.?limit/.test(raw)) {
    return 'The selected cloud model returned a temporary server error (503 / unavailable). Retry, switch to another free model, or turn on Auto Failover in Run Controls so Gravity Studio switches automatically.';
  }
  if (/timed out|timeout|stopped making progress|did not finish within/.test(raw)) {
    return 'The selected model stopped responding before it finished. Your request is still here; try again with a faster model or switch to Gemini.';
  }
  if (/ollama|127\.0\.0\.1:11434/.test(raw) || (usedOllamaOnly && /connection refused|could not connect|fetch failed/.test(raw))) {
    return 'Gravity Studio could not reach your local Ollama service. Check that Ollama is open, or switch to a cloud model.';
  }
  if (/connection refused|could not connect|fetch failed|unavailable/.test(raw)) {
    return 'Gravity Studio could not reach the selected cloud model service. Check your internet connection, retry, or switch models.';
  }
  if (/permission|approval|denied/.test(raw)) {
    return 'The run needs an approval or permission before it can continue. Review the request above and approve it, or send a different instruction.';
  }
  const failedStep = status.steps.find((step) => step.status === 'error' || step.status === 'interrupted');
  return failedStep
    ? `The run stopped during “${failedStep.title}”. Open the details below to see the reason and choose a next step.`
    : 'The run stopped before it could confirm completion. Open the details below to see the reason.';
}

function formatConciseErrorLine(m: SessionMessage): string {
  const modelName = m.model ? `${m.model.providerID}/${m.model.id}` : 'model';
  const raw = m.error || m.metadata?.error;
  if (!raw) return `${modelName}: unknown error`;
  if (typeof raw === 'string') return `${modelName}: ${raw.slice(0, 140)}`;
  const msg = raw.message || raw.type || JSON.stringify(raw);
  return `${modelName}: ${String(msg).slice(0, 140)}`;
}

function collapseVisibleMessages(raw: SessionMessage[]): RenderMessage[] {
  return groupConversationTurns(raw);
}

function getFileBadgeMeta(nameOrPath: string): { label: string; color: string } {
  const clean = String(nameOrPath || '').toLowerCase();
  if (/\.(tsx|ts)$/.test(clean)) return { label: 'TS', color: '#3b82f6' };
  if (/\.(jsx|js|cjs|mjs)$/.test(clean)) return { label: 'JS', color: '#eab308' };
  if (/\.json$/.test(clean)) return { label: '{}', color: '#22c55e' };
  if (/\.(css|scss)$/.test(clean)) return { label: '#', color: '#a855f7' };
  if (/\.md$/.test(clean)) return { label: 'M', color: '#06b6d4' };
  if (/\.(png|jpg|jpeg|webp|gif|svg)$/.test(clean)) return { label: 'IMG', color: '#ec4899' };
  if (/\.(mp4|mov|webm|mkv|avi|m4v)$/.test(clean)) return { label: 'VID', color: '#7c3aed' };
  if (/\.(wav|mp3|m4a|aac|flac|ogg)$/.test(clean)) return { label: 'AUD', color: '#0ea5e9' };
  if (/\.(srt|vtt|ass|otio)$/.test(clean)) return { label: 'SUB', color: '#14b8a6' };
  if (/\.(pdf|docx?|xlsx?|pptx?|txt)$/.test(clean)) return { label: 'DOC', color: '#f97316' };
  return { label: '•', color: 'var(--md-sys-color-on-surface-variant)' };
}

interface TimelineActionItem {
  key: string;
  verb: string;
  displayTarget: string;
  targetPath?: string;
  startLine?: number;
  endLine?: number;
  isImage?: boolean;
  isCommand?: boolean;
  isMcp?: boolean;
  isExpandable?: boolean;
  commandText?: string;
  outputText?: string;
  errorText?: string;
  additions?: number;
  deletions?: number;
  status: 'done' | 'running' | 'rejected' | 'cancelled' | 'interrupted' | 'error';
}

function formatToolError(err: any): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    if (typeof err.message === 'string' && err.message.trim()) return err.message;
    if (typeof err.error === 'string' && err.error.trim()) return err.error;
    try {
      return JSON.stringify(err, null, 2);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

function normalizeToolStatus(raw?: string): 'done' | 'running' | 'rejected' | 'cancelled' | 'interrupted' | 'error' {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'done' || s === 'completed' || s === 'complete' || s === 'success' || s === 'ok') return 'done';
  if (s === 'running' || s === 'pending' || s === 'in_progress' || s === 'streaming') return 'running';
  if (s === 'rejected' || s === 'denied') return 'rejected';
  if (s === 'cancelled' || s === 'canceled' || s === 'aborted') return 'cancelled';
  if (s === 'interrupted') return 'interrupted';
  return 'error';
}

interface ActivitySequenceEntry {
  kind: 'tool' | 'note';
  key: string;
  text?: string;
  item?: TimelineActionItem;
}

function summarizeTurnActivity(msg: SessionMessage, projectPath?: string) {
  const parts = Array.isArray(msg.content) ? msg.content : [];
  const reasonParts = parts.filter((p) => p.type === 'reasoning' && p.text && p.text.trim());
  const toolParts = parts.filter((p) => p.type === 'tool');
  const noteParts = parts.filter((p) => p.type === 'text' && p.intermediate && p.text && p.text.trim());

  let durationLabel = 'Worked';
  if (msg.time?.created && msg.time?.completed && msg.time.completed >= msg.time.created) {
    const secs = Math.max(1, Math.round((msg.time.completed - msg.time.created) / 1000));
    if (secs < 60) {
      durationLabel = `Worked for ${secs}s`;
    } else {
      const m = Math.floor(secs / 60);
      const s = secs % 60;
      durationLabel = s > 0 ? `Worked for ${m}m ${s}s` : `Worked for ${m}m`;
    }
  } else if (!msg.time?.completed) {
    durationLabel = 'Thinking';
  }

  let didExplore = false;
  let didCommand = false;
  let didEdit = false;
  let didMcp = false;
  const editedMap = new Map<string, ChangedFileEntry>();

  const normalizeTarget = (rawPath: string) => {
    const raw = String(rawPath || '').trim();
    if (!projectPath) return raw;
    const normProj = projectPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const normRaw = raw.replace(/\\/g, '/');
    if (normRaw.toLowerCase().startsWith(normProj.toLowerCase() + '/')) {
      return normRaw.slice(normProj.length + 1);
    }
    return raw.replace(/\\/g, '/');
  };

  const timelineItems: TimelineActionItem[] = toolParts.map((t, idx) => {
    const rawName = String(t.name || 'tool');
    const name = rawName.toLowerCase();
    const inp = t.state?.input || {};
    let status = normalizeToolStatus(t.state?.status);
    if (t.state?.metadata?.error === true && status === 'done') {
      status = 'error';
    }
    const errText = formatToolError(t.state?.error);
    const rawOut =
      typeof t.state?.output === 'string'
        ? t.state.output
        : t.state?.output
          ? JSON.stringify(t.state.output, null, 2)
          : '';
    const detailText = errText || rawOut;
    const rawFilePath = String(inp.filePath || inp.path || '').trim();
    const hasRegexMeta = /[*|?()<>]/.test(rawFilePath);
    const relPath = rawFilePath && !hasRegexMeta ? normalizeTarget(rawFilePath) : '';
    const baseName = relPath ? relPath.split('/').pop() || relPath : rawName;
    const key = `${msg.id}-tl-${t.id || idx}`;

    if (/^(bash|shell|run|terminal)/.test(name)) {
      didCommand = true;
      const cmd = String(inp.command || inp.cmd || '');
      const desc = String(inp.description || cmd || 'Run command').slice(0, 72);
      return {
        key,
        verb: 'Ran',
        displayTarget: desc,
        isCommand: true,
        isExpandable: true,
        commandText: cmd,
        outputText: detailText,
        errorText: errText || undefined,
        status
      };
    }

    if (name === 'execute') {
      didCommand = true;
      const code = String(inp.code || '');
      const metaCalls = Array.isArray(t.state?.metadata?.toolCalls) ? t.state.metadata.toolCalls : [];
      const firstUrl = metaCalls[0]?.input?.url ? String(metaCalls[0].input.url).replace(/^https?:\/\//i, '') : '';
      const firstLine = code
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('//') && !l.startsWith('#'));
      const desc = (firstUrl ? `fetch ${firstUrl}` : firstLine || 'Script').slice(0, 72);
      return {
        key,
        verb: 'Ran script',
        displayTarget: desc,
        isCommand: true,
        isExpandable: true,
        commandText: code,
        outputText: detailText || (status === 'error' ? 'Script failed inside sandbox.' : ''),
        errorText: errText || undefined,
        status
      };
    }

    if (/^(webfetch|web_fetch)$/.test(name)) {
      didExplore = true;
      const targetUrl = String(inp.url || rawName).replace(/^https?:\/\//i, '').slice(0, 72);
      return {
        key,
        verb: 'Fetched',
        displayTarget: targetUrl,
        isExpandable: Boolean(detailText),
        commandText: inp.url ? String(inp.url) : undefined,
        outputText: detailText || undefined,
        errorText: errText || undefined,
        status
      };
    }

    if (/^(websearch|web_search)$/.test(name)) {
      didExplore = true;
      const qText = String(inp.query || inp.q || rawName).slice(0, 72);
      return {
        key,
        verb: 'Searched web',
        displayTarget: qText,
        isExpandable: Boolean(detailText),
        commandText: inp.query || inp.q ? String(inp.query || inp.q) : undefined,
        outputText: detailText || undefined,
        errorText: errText || undefined,
        status
      };
    }

    if (/^(edit|write|patch|create|delete|apply_patch|multiedit)/.test(name)) {
      didEdit = true;
      let additions: number | undefined;
      let deletions: number | undefined;
      if (typeof inp.newString === 'string' || typeof inp.oldString === 'string') {
        additions = inp.newString ? String(inp.newString).split(/\r?\n/).length : 0;
        deletions = inp.oldString ? String(inp.oldString).split(/\r?\n/).length : 0;
      } else if (typeof inp.newText === 'string' || typeof inp.oldText === 'string') {
        additions = inp.newText ? String(inp.newText).split(/\r?\n/).length : 0;
        deletions = inp.oldText ? String(inp.oldText).split(/\r?\n/).length : 0;
      } else if (typeof inp.content === 'string') {
        additions = String(inp.content).split(/\r?\n/).length;
        deletions = 0;
      }
      if (relPath) {
        const keyNorm = relPath.toLowerCase();
        const prev = editedMap.get(keyNorm);
        editedMap.set(keyNorm, {
          path: prev?.path || relPath,
          additions: (prev?.additions || 0) + (additions || 0),
          deletions: (prev?.deletions || 0) + (deletions || 0)
        });
      }
      return {
        key,
        verb: name === 'write' ? 'Created' : 'Edited',
        displayTarget: baseName,
        targetPath: relPath || undefined,
        additions,
        deletions,
        status
      };
    }

    const isFileOrSearch = /^(read|grep|glob|find|search|ls|list|webfetch|web_fetch|websearch)/.test(name);
    const isMcpTool =
      !isFileOrSearch &&
      (/^(github|vercel|supabase|context7|playwright|mcp_|browser_)/.test(name) || name.includes('_'));
    if (isMcpTool) {
      didMcp = true;
      const friendlyMcp = rawName
        .replace(/^mcp_/i, '')
        .replace(/^(github|vercel|supabase|context7|playwright|browser)_/i, (_m, p) => {
          const map: Record<string, string> = {
            github: 'GitHub',
            vercel: 'Vercel',
            supabase: 'Supabase',
            context7: 'Context7',
            playwright: 'Playwright',
            browser: 'Browser'
          };
          return `${map[String(p).toLowerCase()] || p} · `;
        })
        .replace(/_/g, ' ');
      const targetHint =
        inp.repo && inp.owner
          ? `${inp.owner}/${inp.repo}`
          : inp.repository || inp.repo || inp.path || inp.command || '';
      const displayMcp = targetHint ? `${friendlyMcp} (${String(targetHint).slice(0, 48)})` : friendlyMcp;
      return {
        key,
        verb: 'Called',
        displayTarget: displayMcp,
        isMcp: true,
        isExpandable: Boolean(detailText),
        commandText: Object.keys(inp).length > 0 ? `${rawName} ${JSON.stringify(inp)}` : rawName,
        outputText: detailText || undefined,
        errorText: errText || undefined,
        status
      };
    }

    didExplore = true;
    const isImage = Boolean(relPath && /\.(png|jpg|jpeg|webp|gif|svg)$/i.test(relPath));
    const offset = typeof inp.offset === 'number' ? inp.offset : typeof inp.startLine === 'number' ? inp.startLine : undefined;
    const limit = typeof inp.limit === 'number' ? inp.limit : undefined;
    const endLine =
      typeof inp.endLine === 'number'
        ? inp.endLine
        : offset && limit
          ? offset + limit - 1
          : undefined;
    const lineTag = offset ? ` #L${offset}${endLine ? `-${endLine}` : ''}` : '';
    const isSearchTool = /^(grep|glob|find|search)/.test(name);
    const verb = isSearchTool ? 'Searched' : 'Analyzed';
    const searchDisplay = isSearchTool ? String(inp.pattern || baseName).slice(0, 64) : `${baseName}${lineTag}`;

    return {
      key,
      verb,
      displayTarget: searchDisplay,
      targetPath: isSearchTool ? (relPath && !/\s/.test(relPath) ? relPath : undefined) : relPath || undefined,
      startLine: offset,
      endLine,
      isImage,
      status
    };
  });

  const actionPhrases: string[] = [];
  if (didExplore) actionPhrases.push('Explored files');
  if (didCommand) actionPhrases.push('ran commands');
  if (didEdit) actionPhrases.push('edited files');
  if (didMcp) actionPhrases.push('called MCP tools');
  const rawSummary =
    actionPhrases.length > 0
      ? actionPhrases.join(', ')
      : reasonParts.length > 0
        ? 'Thought process'
        : `${timelineItems.length} action(s)`;
  const summaryLabel = rawSummary.charAt(0).toUpperCase() + rawSummary.slice(1);

  const activitySequence: ActivitySequenceEntry[] = [];
  let toolCursor = 0;
  parts.forEach((p, partIdx) => {
    if (p.type === 'tool') {
      const item = timelineItems[toolCursor++];
      if (item) {
        activitySequence.push({ kind: 'tool', key: item.key, item });
      }
    } else if (p.type === 'text' && p.intermediate && p.text && p.text.trim()) {
      activitySequence.push({
        kind: 'note',
        key: `${msg.id}-note-${partIdx}`,
        text: p.text.trim()
      });
    }
  });

  return {
    durationLabel,
    summaryLabel,
    reasonParts,
    timelineItems,
    noteParts,
    activitySequence,
    didEdit,
    editedFiles: Array.from(editedMap.values()),
    hasActivity: reasonParts.length > 0 || timelineItems.length > 0 || noteParts.length > 0
  };
}

const CodeBlock: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);
  let lang = 'code';
  if (React.isValidElement(children) && typeof (children.props as any)?.className === 'string') {
    const m = (children.props as any).className.match(/language-(\S+)/);
    if (m && m[1]) lang = m[1];
  }
  const handleCopy = () => {
    const text = preRef.current?.innerText || '';
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };
  return (
    <div style={{ position: 'relative' }}>
      <span
        style={{
          position: 'absolute',
          top: 9,
          left: 12,
          fontSize: 10,
          fontFamily: 'var(--md-font-mono)',
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          color: 'var(--md-sys-color-on-surface-variant)',
          opacity: 0.78
        }}
      >
        {lang}
      </span>
      <button
        onClick={handleCopy}
        className="m3-chip"
        style={{
          position: 'absolute',
          top: 8,
          right: 8,
          height: 24,
          fontSize: 11,
          padding: '0 8px'
        }}
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
      <pre ref={preRef} style={{ paddingTop: 32 }}>{children}</pre>
    </div>
  );
};

function flattenFileNodes(nodes: FileNode[], baseDir: string, out: string[] = []): string[] {
  for (const n of nodes) {
    if (out.length >= 80) break;
    const rel = baseDir && n.path.startsWith(baseDir)
      ? n.path.slice(baseDir.length).replace(/^[\\/]+/, '')
      : n.name;
    out.push(rel);
    if (n.isDirectory && Array.isArray(n.children)) {
      flattenFileNodes(n.children, baseDir, out);
    }
  }
  return out;
}

export const ChatCanvas: React.FC<ChatCanvasProps> = ({
  project,
  activeSessionTitle,
  activeAgent,
  selectedModel,
  intelligenceMode,
  onChangeIntelligenceMode,
  effortLevel,
  onChangeEffortLevel,
  permissionPreset,
  onChangePermissionPreset,
  requirePlanApproval,
  onTogglePlanApproval,
  autoFailover,
  onToggleFailover,
  onOpenModelPicker,
  messages,
  permissions,
  onReplyPermission,
  orchestration,
  modelProgress,
  verification,
  planApproval,
  onRespondPlanApproval,
  isBusy,
  failoverBanner,
  onSend,
  onInterrupt,
  quickPrompts,
  skills,
  attachedSkillIds,
  onToggleSkill,
  pendingAttachments = [],
  onAddAttachments,
  onRemoveAttachment,
  onClearAttachments,
  conversationKind = 'project',
  sessionAttachmentCount = 0,
  onQuickSwitchModel,
  draftText,
  onChangeDraft,
  onOpenAgents,
  onExportChat,
  onExecuteSlashCommand,
  slashMenuExternalOpen,
  onChangeSlashMenuExternal,
  voiceLanguage,
  onChangeVoiceLanguage,
  voiceReadAloud,
  onToggleVoiceReadAloud,
  onOpenFileInRightPanel,
  onOpenImageInRightPanel,
  onOpenReviewInRightPanel,
  onOpenTaskOutputInRightPanel,
  onAskSideQuestion,
  sideAgents = [],
  activeSessionId,
  backgroundTasks = [],
  gitDiffSummary,
  enterToSend = true,
  onDismissFailover,
  onForkFromMessage,
  onOpenTeamPanel,
  onToggleLeftSidebar,
  onToggleRightPanel,
  onToggleTerminal,
  leftCollapsed,
  rightCollapsed,
  terminalOpen,
  queuedMessages = [],
  onQueueMessage,
  onRemoveQueued,
  onEditQueued,
  onSendQueuedNow,
  onRetryWithCloud,
  loadingSession = false,
  onOpenLocalModels,
  onOpenSettings,
  conversationSteps = 'default',
  onSwitchToLocalModel,
  customAgents = [],
  onSelectAgentId,
  liveModelKey,
  models = [],
  failoverHistory = [],
  activeRunningSessionsCount = 0,
  orchestrationModels,
  geminiVault,
  switchingGeminiKey = false,
  onSwitchGeminiKey,
  onOpenGeminiKeyManager,
  paidStandbyOffer,
  onDismissPaidStandbyOffer,
  plugins = [],
  onRefreshPlugins,
  onOpenPlugin,
  swarms = [],
  onMessageSwarm,
  onAddSwarmWorker,
  onStopSwarmWorker,
  onStopSwarm,
  learnBanner = null,
  onDismissLearnBanner,
  onUndoLearn,
  onOpenLearnModal,
  attachedWorkspaces,
  allProjects,
  onAttachProjectToChat,
  onDetachProjectFromChat,
  onToggleLinkedAccess,
  onBrowseNewProject,
  onOpenVideoStudio,
  recentChats
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const runControlsRef = useRef<HTMLDivElement | null>(null);
  const telemetryRef = useRef<HTMLDivElement | null>(null);
  const composerAreaRef = useRef<HTMLDivElement | null>(null);
  const mentionListRef = useRef<HTMLDivElement | null>(null);
  const slashListRef = useRef<HTMLDivElement | null>(null);
  const chatSearchInputRef = useRef<HTMLInputElement | null>(null);
  const micTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyMsgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [runControlsOpen, setRunControlsOpen] = useState(false);
  const [showAdvancedControls, setShowAdvancedControls] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [skillFilter, setSkillFilter] = useState('');
  const [slashMenuLocalOpen, setSlashMenuLocalOpen] = useState(false);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [selectedSlashIdx, setSelectedSlashIdx] = useState(0);
  const [selectedMentionIdx, setSelectedMentionIdx] = useState(0);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);

  // Turn Activity & Timeline collapsible layers (DEFAULT COLLAPSED)
  const [expandedTurns, setExpandedTurns] = useState<Record<string, boolean>>({});
  const [expandedReason, setExpandedReason] = useState<Record<string, boolean>>({});
  const [expandedCmds, setExpandedCmds] = useState<Record<string, boolean>>({});

  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [planFeedback, setPlanFeedback] = useState('');
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatSearchIdx, setChatSearchIdx] = useState(0);
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [busySeconds, setBusySeconds] = useState(0);
  const [runSummaryDetailsOpen, setRunSummaryDetailsOpen] = useState(false);
  const [composerDragOver, setComposerDragOver] = useState(false);
  const [orchDetailsOpen, setOrchDetailsOpen] = useState(false);
  const [expandedFilesByTurn, setExpandedFilesByTurn] = useState<Record<string, boolean>>({});
  const [expandedSkipped, setExpandedSkipped] = useState<Record<string, boolean>>({});
  const [expandedErrorTech, setExpandedErrorTech] = useState<Record<string, boolean>>({});
  const [lightboxState, setLightboxState] = useState<{
    open: boolean;
    images: LightboxImageItem[];
    index: number;
    filePreview?: (ChatAttachment & { previewText?: string; loading?: boolean; error?: string }) | null;
  }>({ open: false, images: [], index: 0, filePreview: null });
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const userScrolledUpRef = useRef(false);

  const openImageGallery = (images: LightboxImageItem[], index = 0) => {
    if (!images.length) return;
    setLightboxState({ open: true, images, index, filePreview: null });
  };

  const openFileAttachmentPreview = async (att: ChatAttachment) => {
    setLightboxState({ open: true, images: [], index: 0, filePreview: { ...att, loading: Boolean(att.stagedPath) } });
    if (att.stagedPath && window.gravityAPI?.readAttachmentPreview) {
      try {
        const res = await window.gravityAPI.readAttachmentPreview(att.stagedPath);
        setLightboxState((prev) =>
          prev.open && prev.filePreview?.id === att.id
            ? {
                ...prev,
                filePreview: {
                  ...att,
                  pageCount: res?.pageCount ?? att.pageCount,
                  sheetCount: res?.sheetCount ?? att.sheetCount,
                  mediaUrl: res?.mediaUrl ?? att.mediaUrl,
                  durationSec: res?.durationSec ?? att.durationSec,
                  width: res?.width ?? att.width,
                  height: res?.height ?? att.height,
                  previewText: res?.text || att.contextText || '',
                  loading: false,
                  error: res?.ok === false ? res?.error : undefined
                }
              }
            : prev
        );
      } catch (err: any) {
        setLightboxState((prev) =>
          prev.open && prev.filePreview?.id === att.id
            ? { ...prev, filePreview: { ...att, loading: false, error: err?.message || 'Could not load preview.' } }
            : prev
        );
      }
    } else {
      setLightboxState((prev) =>
        prev.open && prev.filePreview?.id === att.id
          ? { ...prev, filePreview: { ...att, previewText: att.contextText || '', loading: false } }
          : prev
      );
    }
  };

  const stageBrowserFiles = async (fileList: File[]) => {
    if (!fileList || fileList.length === 0) return;
    setAttachmentNotice(null);
    const items: Array<{ name: string; path?: string; dataUrl?: string; mime?: string }> = [];
    for (const f of fileList.slice(0, 10)) {
      const diskPath = String((f as any).path || '').trim();
      if (diskPath) {
        items.push({ name: f.name, path: diskPath, mime: f.type });
      } else {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(f);
        });
        if (dataUrl) items.push({ name: f.name || 'attachment', dataUrl, mime: f.type });
      }
    }
    if (items.length === 0) return;
    if (window.gravityAPI?.stageAttachments) {
      try {
        const res = await window.gravityAPI.stageAttachments(items);
        if (Array.isArray(res?.attachments) && res.attachments.length > 0) {
          onAddAttachments(res.attachments);
        }
        if (Array.isArray(res?.errors) && res.errors.length > 0) {
          setAttachmentNotice(res.errors.map((e: any) => `${e.name}: ${e.error}`).join(' · '));
        }
        return;
      } catch (err: any) {
        setAttachmentNotice(err?.message || 'Could not attach files.');
      }
    }
    const fallbackAtts: ChatAttachment[] = [];
    for (const it of items) {
      if (!it.dataUrl) continue;
      const mime = it.mime || 'application/octet-stream';
      const kind: ChatAttachment['kind'] = mime.startsWith('image/')
        ? 'image'
        : /\.pdf$/i.test(it.name)
          ? 'pdf'
          : /\.docx$/i.test(it.name)
            ? 'docx'
            : /\.xlsx?$/i.test(it.name)
              ? 'xlsx'
              : /\.csv$/i.test(it.name)
                ? 'csv'
                : 'text';
      fallbackAtts.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: it.name,
        kind,
        mime,
        sizeBytes: Math.round((it.dataUrl.length * 3) / 4),
        previewDataUrl: kind === 'image' ? it.dataUrl : undefined,
        dataUrl: it.dataUrl
      });
    }
    if (fallbackAtts.length > 0) onAddAttachments(fallbackAtts);
  };

  const handleOpenNativeFilePicker = async () => {
    if (window.gravityAPI?.pickFiles) {
      try {
        const res = await window.gravityAPI.pickFiles();
        if (Array.isArray(res?.attachments) && res.attachments.length > 0) {
          setAttachmentNotice(null);
          onAddAttachments(res.attachments);
        }
        if (Array.isArray(res?.errors) && res.errors.length > 0) {
          setAttachmentNotice(res.errors.map((e: any) => `${e.name}: ${e.error}`).join(' · '));
        }
        return;
      } catch (err: any) {
        setAttachmentNotice(err?.message || 'Could not open file picker.');
      }
    }
    fileInputRef.current?.click();
  };

  // Floating text-selection popover state
  const [selectionPopup, setSelectionPopup] = useState<{
    text: string;
    top: number;
    left: number;
  } | null>(null);

  // Voice Dictation State
  const [micState, setMicState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [micError, setMicError] = useState<string | null>(null);
  const [micSeconds, setMicSeconds] = useState(0);
  const [mcpPopoverOpen, setMcpPopoverOpen] = useState(false);
  const [dismissedPluginHints, setDismissedPluginHints] = useState<string[]>([]);

  const liveMcpCount = useMemo(
    () => plugins.filter((p) => p.runtimeStatus === 'connected').length,
    [plugins]
  );
  const enabledMcpCount = useMemo(
    () => plugins.filter((p) => p.mcpEnabled).length,
    [plugins]
  );

  // Detect if current draft mentions a core integration that is NOT live in chat
  const unconnectedPluginSuggestion = useMemo(() => {
    const q = (draftText || '').toLowerCase();
    if (!q.trim() || plugins.length === 0) return null;
    const checks: Array<{ id: string; re: RegExp }> = [
      { id: 'vercel', re: /\bvercel\b/i },
      { id: 'supabase', re: /\bsupabase\b/i },
      { id: 'github', re: /\b(github|pull request|gh pr)\b/i },
      { id: 'playwright', re: /\bplaywright\b/i }
    ];
    for (const c of checks) {
      if (dismissedPluginHints.includes(c.id)) continue;
      if (c.re.test(q)) {
        const found = plugins.find((p) => p.id === c.id);
        if (found && found.runtimeStatus !== 'connected') {
          return found;
        }
      }
    }
    return null;
  }, [draftText, plugins, dismissedPluginHints]);

  const slashOpen = Boolean(slashMenuExternalOpen || slashMenuLocalOpen);
  const setSlashOpen = (val: boolean) => {
    setSlashMenuLocalOpen(val);
    onChangeSlashMenuExternal?.(val);
  };

  // Dynamic Auto-Expanding Composer (44px -> 220px, internal scroll beyond 220px)
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(220, Math.max(44, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 220 ? 'auto' : 'hidden';
  }, [draftText]);

  useEffect(() => {
    if (!isBusy) {
      setBusySeconds(0);
      return;
    }
    const t = setInterval(() => setBusySeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [isBusy]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        const hasModal = Boolean(document.querySelector('.modal-backdrop'));
        const activeEl = document.activeElement as HTMLElement | null;
        const inRightWorkbenchFind = Boolean(
          activeEl?.closest?.('[data-testid="workbench-file-tab"], [data-testid="workbench-review-tab"]')
        );
        if (hasModal || inRightWorkbenchFind) return;
        e.preventDefault();
        setChatSearchOpen((v) => {
          const next = !v;
          if (next) setTimeout(() => chatSearchInputRef.current?.focus(), 40);
          return next;
        });
      } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
        const sel = window.getSelection()?.toString().trim() || '';
        if (sel.length >= 2) {
          e.preventDefault();
          quoteMessageText(sel);
          setSelectionPopup(null);
        }
      } else if (e.key === 'Escape') {
        if (chatSearchOpen) {
          setChatSearchOpen(false);
          setChatSearchQuery('');
        }
        if (runControlsOpen) setRunControlsOpen(false);
        if (telemetryOpen) setTelemetryOpen(false);
        if (plusMenuOpen) setPlusMenuOpen(false);
        if (skillMenuOpen) setSkillMenuOpen(false);
        if (slashOpen) setSlashOpen(false);
        if (mentionMenuOpen) setMentionMenuOpen(false);
        if (mcpPopoverOpen) setMcpPopoverOpen(false);
        if (selectionPopup) setSelectionPopup(null);
      }
    };
    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (runControlsOpen && runControlsRef.current && target && !runControlsRef.current.contains(target)) {
        setRunControlsOpen(false);
      }
      if (telemetryOpen && telemetryRef.current && target && !telemetryRef.current.contains(target)) {
        setTelemetryOpen(false);
      }
      if (
        (plusMenuOpen || skillMenuOpen || slashOpen || mentionMenuOpen || mcpPopoverOpen) &&
        composerAreaRef.current &&
        target &&
        !composerAreaRef.current.contains(target)
      ) {
        setPlusMenuOpen(false);
        setSkillMenuOpen(false);
        setSlashOpen(false);
        setMentionMenuOpen(false);
        setMcpPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    document.addEventListener('mousedown', onOutsideMouseDown);
    return () => {
      window.removeEventListener('keydown', onGlobalKey);
      document.removeEventListener('mousedown', onOutsideMouseDown);
    };
  }, [chatSearchOpen, runControlsOpen, telemetryOpen, plusMenuOpen, skillMenuOpen, slashOpen, mentionMenuOpen, mcpPopoverOpen, selectionPopup]);

  const lastMessageTailSig = useMemo(() => {
    const last = messages[messages.length - 1];
    if (!last) return '0';
    const parts = Array.isArray(last.content) ? last.content : [];
    const totalLen = parts.reduce((acc, p) => acc + String(p.text || '').length, String(last.text || '').length);
    return `${last.id}:${parts.length}:${totalLen}:${last.time?.completed || ''}`;
  }, [messages]);

  useEffect(() => {
    if (scrollRef.current && !userScrolledUpRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, lastMessageTailSig, isBusy, orchestration?.stage, planApproval?.runId]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort?.();
      } catch {}
      try {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      } catch {}
      if (micTimerRef.current) clearTimeout(micTimerRef.current);
      if (copyMsgTimerRef.current) clearTimeout(copyMsgTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (micState !== 'listening') {
      setMicSeconds(0);
      return;
    }
    const t = setInterval(() => setMicSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [micState]);

  // Load workspace files for @ mentions (full recursive workspace index)
  useEffect(() => {
    if (!project?.path) {
      setWorkspaceFiles([]);
      return;
    }
    let cancelled = false;
    const load = window.gravityAPI.indexWorkspaceFiles
      ? window.gravityAPI.indexWorkspaceFiles(project.path).catch(() => null)
      : Promise.resolve(null);
    Promise.resolve(load)
      .then((indexed: string[] | null) => {
        if (cancelled) return;
        if (Array.isArray(indexed) && indexed.length > 0) {
          setWorkspaceFiles(indexed);
          return;
        }
        return window.gravityAPI
          .listFiles(project.path)
          .then((nodes: FileNode[]) => {
            if (!cancelled) setWorkspaceFiles(flattenFileNodes(nodes || [], project.path));
          });
      })
      .catch(() => {
        if (!cancelled) setWorkspaceFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [project?.path]);

  // Optional Read-Aloud TTS when assistant finishes
  const lastSpokenRef = useRef<string | null>(null);
  useEffect(() => {
    if (!voiceReadAloud || isBusy) return;
    const assistants = messages.filter((m) => m.type === 'assistant' && m.time?.completed);
    const latest = assistants[assistants.length - 1];
    if (!latest || latest.id === lastSpokenRef.current) return;
    const text = (latest.content || [])
      .filter((p) => p.type === 'text' && p.text)
      .map((p) => p.text)
      .join(' ')
      .trim();
    if (text && 'speechSynthesis' in window) {
      lastSpokenRef.current = latest.id;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.slice(0, 600));
      u.lang = voiceLanguage;
      window.speechSynthesis.speak(u);
    }
  }, [messages, isBusy, voiceReadAloud, voiceLanguage]);

  const visibleMessages = collapseVisibleMessages(messages);
  const lastUserPrompt = [...visibleMessages].reverse().find((message) => message.type === 'user');
  const retryPrompt = lastUserPrompt?.metadata?.displayPrompt || lastUserPrompt?.text || '';
  const canRetryWithCloud = Boolean(onRetryWithCloud && models.some((model) => !model.isOffline));

  const chatSearchMatchIds = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return visibleMessages
      .filter((m) => {
        if (m.type === 'user') {
          return String(m.metadata?.displayPrompt || m.text || '').toLowerCase().includes(q);
        }
        const parts = Array.isArray(m.content) ? m.content : [];
        const body = parts
          .map((p) => {
            if (p.type === 'text' || p.type === 'reasoning') return String(p.text || '');
            if (p.type === 'tool') return String(p.name || '') + ' ' + String(p.state?.output || '');
            return '';
          })
          .join(' ');
        return body.toLowerCase().includes(q);
      })
      .map((m) => m.id);
  }, [visibleMessages, chatSearchQuery]);

  useEffect(() => {
    setChatSearchIdx(0);
  }, [chatSearchQuery]);

  useEffect(() => {
    if (chatSearchOpen && chatSearchMatchIds.length > 0 && scrollRef.current) {
      const targetId = chatSearchMatchIds[Math.min(chatSearchIdx, chatSearchMatchIds.length - 1)];
      const el = scrollRef.current.querySelector(`[data-msg-id="${CSS.escape(targetId)}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [chatSearchOpen, chatSearchIdx, chatSearchMatchIds]);

  const handleDraftChange = (val: string) => {
    onChangeDraft(val);
    if (val === '/') {
      setSlashOpen(true);
      setMentionMenuOpen(false);
    } else if (!val.startsWith('/') && slashMenuLocalOpen) {
      setSlashOpen(false);
    }

    const caret = textareaRef.current?.selectionStart ?? val.length;
    const beforeCaret = val.slice(0, caret);
    const atMatch = beforeCaret.match(/(?:^|\s)@([^\s@]*)$/);
    if (atMatch) {
      setMentionQuery(atMatch[1].toLowerCase());
      setMentionMenuOpen(true);
      setSelectedMentionIdx(0);
    } else {
      setMentionMenuOpen(false);
    }
  };

  const insertMention = (relPath: string) => {
    const el = textareaRef.current;
    const caret = el?.selectionStart ?? draftText.length;
    const before = draftText.slice(0, caret);
    const after = draftText.slice(caret);
    const replacedBefore = before.replace(/@([^\s@]*)$/, `@${relPath} `);
    const nextVal = replacedBefore + after;
    onChangeDraft(nextVal);
    setMentionMenuOpen(false);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.selectionStart = el.selectionEnd = replacedBefore.length;
      }
    });
  };

  const toggleMic = () => {
    if (micState === 'transcribing') return;
    setMicError(null);
    if (micState === 'listening') {
      setMicState('transcribing');
      try {
        recognitionRef.current?.stop?.();
      } catch {}
      if (micTimerRef.current) clearTimeout(micTimerRef.current);
      micTimerRef.current = setTimeout(() => setMicState('idle'), 300);
      return;
    }

    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setMicError('Voice dictation is not supported in this runtime.');
      return;
    }

    try {
      try {
        recognitionRef.current?.abort?.();
      } catch {}
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = voiceLanguage;
      const baseText = draftText.trim() ? draftText.trimEnd() + ' ' : '';

      rec.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        onChangeDraft((baseText + transcript).trimStart());
      };

      rec.onerror = (event: any) => {
        const errCode = event?.error || 'unknown';
        setMicError(
          errCode === 'not-allowed'
            ? 'Microphone permission denied. Allow mic access in Windows Privacy settings.'
            : errCode === 'network'
              ? 'Speech service needs internet connection right now.'
              : `Voice dictation paused (${errCode}).`
        );
        setMicState('idle');
      };

      rec.onend = () => {
        setMicState('idle');
      };

      recognitionRef.current = rec;
      rec.start();
      setMicState('listening');
    } catch (err: any) {
      setMicError(`Could not start microphone: ${err?.message || 'Unknown error'}`);
      setMicState('idle');
    }
  };

  const submitCurrentDraft = () => {
    if (!draftText.trim() && pendingAttachments.length === 0) return;
    const trimmed = draftText.trim();
    if (isBusy) {
      if ((trimmed || pendingAttachments.length > 0) && onQueueMessage) {
        setSlashOpen(false);
        setMentionMenuOpen(false);
        onQueueMessage(draftText);
      }
      return;
    }
    if (
      SLASH_COMMANDS.some((c) => c.cmd === trimmed) ||
      /^\/learn\s+list$/i.test(trimmed)
    ) {
      setSlashOpen(false);
      setMentionMenuOpen(false);
      onChangeDraft('');
      onExecuteSlashCommand(trimmed);
      return;
    }
    setSlashOpen(false);
    setMentionMenuOpen(false);
    userScrolledUpRef.current = false;
    onSend(draftText);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (e.key === 'Escape') {
      if (slashOpen) setSlashOpen(false);
      if (mentionMenuOpen) setMentionMenuOpen(false);
      if (skillMenuOpen) setSkillMenuOpen(false);
      if (plusMenuOpen) setPlusMenuOpen(false);
      return;
    }

    if (mentionMenuOpen && unifiedMentions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedMentionIdx((i) => {
          const next = (i + 1) % unifiedMentions.length;
          mentionListRef.current?.querySelector(`[data-mention-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
          return next;
        });
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedMentionIdx((i) => {
          const next = (i - 1 + unifiedMentions.length) % unifiedMentions.length;
          mentionListRef.current?.querySelector(`[data-mention-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
          return next;
        });
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        insertMention(unifiedMentions[Math.min(selectedMentionIdx, unifiedMentions.length - 1)].value);
        return;
      }
    }

    if (slashOpen && matchingCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedSlashIdx((i) => {
          const next = (i + 1) % matchingCommands.length;
          slashListRef.current?.querySelector(`[data-slash-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
          return next;
        });
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedSlashIdx((i) => {
          const next = (i - 1 + matchingCommands.length) % matchingCommands.length;
          slashListRef.current?.querySelector(`[data-slash-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
          return next;
        });
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const item = matchingCommands[Math.min(selectedSlashIdx, matchingCommands.length - 1)];
        setSlashOpen(false);
        if (draftText.startsWith('/')) onChangeDraft('');
        onExecuteSlashCommand(item.cmd);
        return;
      }
    }

    const sendCombo = enterToSend ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' && e.ctrlKey;
    if (sendCombo) {
      e.preventDefault();
      submitCurrentDraft();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles: File[] = [];
    for (const it of items) {
      if (it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) imgFiles.push(f);
      }
    }
    if (imgFiles.length > 0) {
      e.preventDefault();
      void stageBrowserFiles(imgFiles);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    if (picked.length > 0) {
      void stageBrowserFiles(picked);
    }
    e.target.value = '';
  };

  const copyMessageText = (id: string, text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedMsgId(id);
        if (copyMsgTimerRef.current) clearTimeout(copyMsgTimerRef.current);
        copyMsgTimerRef.current = setTimeout(() => setCopiedMsgId(null), 1400);
      })
      .catch(() => {});
  };

  const quoteMessageText = (text: string) => {
    const quoted = text
      .split(/\r?\n/)
      .slice(0, 6)
      .map((l) => `> ${l}`)
      .join('\n');
    onChangeDraft(`${quoted}\n\n${draftText}`);
    textareaRef.current?.focus();
  };

  const handleChatTextSelection = () => {
    const sel = window.getSelection();
    const txt = sel?.toString().trim() || '';
    if (!sel || sel.rangeCount === 0 || txt.length < 4 || !scrollRef.current) {
      setSelectionPopup(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!scrollRef.current.contains(range.commonAncestorContainer)) {
      setSelectionPopup(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const containerRect = scrollRef.current.getBoundingClientRect();
    if (!rect || rect.width === 0) {
      setSelectionPopup(null);
      return;
    }
    setSelectionPopup({
      text: txt,
      top: Math.max(containerRect.top + 8, rect.top - 40),
      left: Math.min(Math.max(containerRect.left + 16, rect.left + rect.width / 2 - 115), containerRect.right - 250)
    });
  };

  const slashFilter = draftText.startsWith('/') ? draftText.toLowerCase() : '/';
  const skillScopeOrder = (scope: string) =>
    scope === 'project' ? 0 : scope === 'global' ? 1 : scope === 'antigravity' ? 2 : 3;
  const sortedSkillsForSlash = useMemo(
    () => [...skills].sort((a, b) => skillScopeOrder(a.scope) - skillScopeOrder(b.scope)),
    [skills]
  );
  const matchingSkillSlashItems: SlashCommandItem[] = sortedSkillsForSlash
    .filter((sk) => {
      if (slashFilter === '/') return true;
      const q = slashFilter.slice(1);
      return (
        `/${sk.slug}`.toLowerCase().includes(slashFilter) ||
        sk.name.toLowerCase().includes(q) ||
        sk.description.toLowerCase().includes(q)
      );
    })
    .slice(0, 18)
    .map((sk) => ({
      cmd: `/${sk.slug}`,
      label: `${sk.name} (Skill)`,
      desc: sk.description || 'Attach this skill to your next message'
    }));
  const matchingBuiltins = SLASH_COMMANDS.filter(
    (c) =>
      slashFilter === '/' ||
      c.cmd.toLowerCase().includes(slashFilter) ||
      c.label.toLowerCase().includes(slashFilter.slice(1))
  );
  const matchingCommands = [...matchingBuiltins, ...matchingSkillSlashItems];
  const matchingFiles = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    const list = workspaceFiles
      .filter((f) => !q || f.toLowerCase().includes(q))
      .map((f) => {
        const lower = f.toLowerCase();
        const base = lower.split('/').pop() || lower;
        const rank = !q ? 0 : base === q ? 0 : base.startsWith(q) ? 1 : base.includes(q) ? 2 : 3;
        return { f, rank };
      })
      .sort((a, b) => a.rank - b.rank || a.f.localeCompare(b.f))
      .slice(0, 10)
      .map((x) => x.f);
    return list;
  }, [workspaceFiles, mentionQuery]);
  const matchingAgentsForMention = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    if (!q && customAgents.length === 0) return [] as CustomAgent[];
    return customAgents
      .filter((ag) => !q || ag.id.toLowerCase().includes(q) || ag.name.toLowerCase().includes(q))
      .slice(0, q ? 4 : 3);
  }, [customAgents, mentionQuery]);
  const unifiedMentions = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    const ruleItems = ['AGENTS.md', 'GEMINI.md', 'PROJECT_MEMORY.md']
      .filter((r) => !q || r.toLowerCase().includes(q))
      .map((r) => ({ kind: 'rule' as const, value: `rule:${r}`, label: `@rule:${r}`, hint: 'Rule' }));
    const mcpItems = plugins
      .filter((p) => p.connected && (!q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)))
      .slice(0, 4)
      .map((p) => ({ kind: 'mcp' as const, value: `mcp:${p.id}`, label: `@mcp:${p.id}`, hint: `${p.name} MCP` }));
    const chatItems = (recentChats || [])
      .filter((c) => c.id !== activeSessionId && (!q || c.title.toLowerCase().includes(q)))
      .slice(0, 3)
      .map((c) => ({ kind: 'chat' as const, value: `chat:${c.id}`, label: `@chat:${c.title.slice(0, 26)}`, hint: 'Previous Chat' }));
    return [
      ...matchingFiles.map((f) => ({ kind: 'file' as const, value: f, label: `@${f}`, hint: '' })),
      ...matchingAgentsForMention.map((ag) => ({
        kind: 'agent' as const,
        value: ag.id,
        label: `@${ag.id}`,
        hint: ag.name
      })),
      ...ruleItems,
      ...mcpItems,
      ...chatItems
    ];
  }, [matchingFiles, matchingAgentsForMention, mentionQuery, plugins, recentChats, activeSessionId]);

  useEffect(() => {
    setSelectedSlashIdx(0);
  }, [slashFilter, matchingCommands.length]);

  useEffect(() => {
    setSelectedMentionIdx(0);
  }, [mentionQuery, unifiedMentions.length]);

  // Merge changed files bar source from gitDiffSummary or verification.gitDiff
  const changedSummary = useMemo(() => {
    if (gitDiffSummary && gitDiffSummary.files.length > 0) {
      return gitDiffSummary;
    }
    if (verification?.gitDiff?.changedFiles?.length) {
      return {
        files: verification.gitDiff.changedFiles.map((p) => ({ path: p, additions: 0, deletions: 0 })),
        totalAdd: 0,
        totalDel: 0
      };
    }
    return { files: [] as ChangedFileEntry[], totalAdd: 0, totalDel: 0 };
  }, [gitDiffSummary, verification]);

  const lastEditTurnIndex = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i];
      if (m.type === 'assistant' && summarizeTurnActivity(m, project?.path).didEdit) {
        return i;
      }
    }
    return -1;
  }, [visibleMessages, project?.path]);

  const lastUserIndex = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      if (visibleMessages[i].type === 'user') return i;
    }
    return -1;
  }, [visibleMessages]);

  const runningTasksList = useMemo(() => {
    const liveTasks = backgroundTasks.filter((t) => t.status === 'running');
    const liveSide = sideAgents.filter((s) => s.status === 'running');
    return { total: liveTasks.length + liveSide.length, liveTasks, liveSide };
  }, [backgroundTasks, sideAgents]);

  const modeLabel =
    intelligenceMode === 'auto'
      ? 'Auto'
      : intelligenceMode === 'council'
        ? 'Max Team'
        : intelligenceMode === 'orchestrated'
          ? 'Plan & Build'
          : 'Fast';
  const effortLabel = effortLevel === 'deep' ? 'Deep' : effortLevel === 'quick' ? 'Quick' : 'Standard';
  const permLabel = permissionPreset === 'turbo' ? 'Turbo' : permissionPreset === 'review' ? 'Ask First' : 'Auto';

  const effectiveModelKey = liveModelKey || selectedModel?.key || '';
  const effectiveModelInfo =
    models.find((m) => m.key === effectiveModelKey) || selectedModel;
  const shortLiveModelName = (
    effectiveModelInfo?.name ||
    effectiveModelKey.split('/').pop() ||
    'Select model'
  )
    .replace(/\s*\(AI Studio\)\s*/i, '')
    .replace(/^Offline\s+(?:Coding|Thinking\s*&\s*Tools)\s*-\s*/i, '');
  const isLocalLiveModel = effectiveModelInfo
    ? effectiveModelInfo.isOffline
    : effectiveModelKey.startsWith('ollama/');

  const sessionTelemetry = useMemo(() => {
    let input = 0;
    let output = 0;
    let total = 0;
    let exactCount = 0;
    for (const m of messages) {
      const est = estimateMessageTokens(m);
      input += est.input;
      output += est.output;
      total += est.total;
      if (est.exact) exactCount += 1;
    }
    return { input, output, total, hasExact: exactCount > 0 };
  }, [messages]);

  const activeOrchStepModel =
    orchestration?.steps?.find((s) => s.status === 'in_progress')?.model || shortLiveModelName;

  const stepsDoneCount = (orchestration?.steps || []).filter((s) => s.status === 'done').length;
  const stepsTotalCount = (orchestration?.steps || []).length;
  const runIsTerminal = Boolean(
    orchestration?.completedAt && ['done', 'done_with_issues', 'error', 'cancelled', 'interrupted'].includes(orchestration.stage) && !isBusy
  );
  const runVerification =
    verification &&
    (!orchestration?.startedAt || !verification.timestamp || verification.timestamp >= orchestration.startedAt)
      ? verification
      : null;
  const runHasIssues = Boolean(
    orchestration &&
      (orchestration.stage === 'error' ||
        orchestration.stage === 'done_with_issues' ||
        orchestration.stage === 'interrupted' ||
        orchestration.stage === 'cancelled' ||
        runVerification?.ok === false ||
        orchestration.verificationSummary?.ok === false ||
        orchestration.reviewVerdict === 'NEEDS_ATTENTION' ||
        orchestration.steps.some((step) => step.status === 'error' || step.status === 'interrupted'))
  );
  const sessionSideAgents = sideAgents.filter((agent) =>
    activeSessionId
      ? agent.parentSessionID === activeSessionId && agent.role !== 'side-question'
      : false
  );
  const changedFileCount = Math.max(
    gitDiffSummary?.files.length || 0,
    runVerification?.gitDiff?.changedFiles?.length ||
    orchestration?.verificationSummary?.changedFiles?.length || 0
  );
  const successfulChecks = runVerification?.checks?.filter((check) => check.ok).length ??
    orchestration?.verificationSummary?.checks?.filter((check) => check.ok).length ?? 0;
  const totalChecks = runVerification?.checks?.length ?? orchestration?.verificationSummary?.checks?.length ?? 0;
  const runElapsedSeconds = orchestration?.startedAt && orchestration?.completedAt
    ? Math.max(1, Math.round((orchestration.completedAt - orchestration.startedAt) / 1000))
    : 0;

  return (
    <main className="center-stage" style={{ position: 'relative' }}>
      {/* Antigravity Minimal Single-Row Top Bar */}
      <header
        className={rightCollapsed ? 'ag-titlebar-drag ag-titlebar-end' : 'ag-titlebar-drag'}
        style={{
          position: 'relative',
          height: 'var(--ag-topbar-height)',
          flexShrink: 0,
          padding: '0 10px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          background: 'var(--md-sys-color-surface-container-lowest)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
          {onToggleLeftSidebar && (
            <button
              className="m3-icon-btn"
              style={{ width: 26, height: 26, flexShrink: 0, color: leftCollapsed ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={onToggleLeftSidebar}
              title="Toggle Left Sidebar (Ctrl+Shift+B)"
            >
              <PanelLeft size={14} />
            </button>
          )}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 12.5,
              minWidth: 0
            }}
          >
            {conversationKind === 'quick' ? (
              <span
                data-testid="quick-chat-badge"
                title="Quick Chat — standalone conversation, no project required"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  fontSize: 10.5,
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: 9999,
                  background: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0
                }}
              >
                <Sparkles size={10} /> Quick
              </span>
            ) : attachedWorkspaces && onAttachProjectToChat && onDetachProjectFromChat && onToggleLinkedAccess && onBrowseNewProject && project ? (
              <ConversationWorkspacesPopover
                primaryProject={project}
                attachedWorkspaces={attachedWorkspaces}
                allProjects={allProjects || [project]}
                onAttachProject={onAttachProjectToChat}
                onDetachProject={onDetachProjectFromChat}
                onToggleAccess={onToggleLinkedAccess}
                onBrowseNewFolder={onBrowseNewProject}
              />
            ) : (
              <span style={{ color: 'var(--md-sys-color-on-surface-variant)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 180 }}>
                {project?.name || 'Workspace'}
              </span>
            )}
            <span style={{ opacity: 0.45, flexShrink: 0 }}>/</span>
            <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flexShrink: 1 }}>
              {activeSessionTitle || (conversationKind === 'quick' ? 'New Quick Chat' : 'New Coding Chat')}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {/* Calm Live Model & Token Telemetry Pill (M3) */}
          <div ref={telemetryRef}>
            <button
              data-testid="live-telemetry-pill"
              className={`m3-chip ${telemetryOpen ? 'active' : ''}`}
              style={{ height: 26, fontSize: 11, borderRadius: 9999, padding: '0 8px', gap: 5 }}
              onClick={() => {
                setRunControlsOpen(false);
                setTelemetryOpen((v) => !v);
              }}
              title={`Live Model: ${effectiveModelKey || 'Auto'} · Session Tokens: ${sessionTelemetry.total.toLocaleString()}`}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  flexShrink: 0,
                  background: isBusy
                    ? 'var(--md-sys-color-primary)'
                    : isLocalLiveModel
                      ? 'var(--md-sys-color-secondary)'
                      : 'var(--md-sys-color-tertiary)',
                  boxShadow: isBusy ? '0 0 0 3px rgba(26, 115, 232, 0.22)' : undefined
                }}
              />
              <span style={{ fontWeight: 500 }}>
                {isBusy
                  ? `Running · ${busySeconds}s`
                  : 'Ready'}
                {isBusy && liveModelKey && selectedModel?.key && liveModelKey !== selectedModel.key
                  ? ` → ${shortLiveModelName}`
                  : ''}
              </span>
              {geminiVault?.activeTier === 'paid' && effectiveModelKey.startsWith('google/') && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: 9999,
                    background: 'var(--ag-status-warn-bg)',
                    color: 'var(--ag-status-warn-fg)',
                    border: '1px solid var(--ag-status-warn-border)'
                  }}
                >
                  PAID
                </span>
              )}
              <span style={{ opacity: 0.72, fontFamily: 'var(--md-font-mono)', fontSize: 11 }}>
                · {sessionTelemetry.hasExact ? '' : '~'}{formatTokenCount(sessionTelemetry.total)} tok
              </span>
              {activeRunningSessionsCount > 1 && (
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 9999,
                    background: 'var(--md-sys-color-primary-container)',
                    color: 'var(--md-sys-color-on-primary-container)'
                  }}
                >
                  {activeRunningSessionsCount} live
                </span>
              )}
            </button>

            {telemetryOpen && (
              <div
                data-testid="live-telemetry-popover"
                className="ag-popover"
                style={{
                  position: 'absolute',
                  top: 44,
                  right: 12,
                  width: 340,
                  maxWidth: 'calc(100% - 24px)',
                  padding: 14,
                  zIndex: 125,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600 }}>
                    <Activity size={14} color="var(--md-sys-color-primary)" />
                    <span>Live Model & Usage Telemetry</span>
                  </div>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 24, height: 24 }}
                    onClick={() => setTelemetryOpen(false)}
                    aria-label="Close Telemetry"
                  >
                    <X size={13} />
                  </button>
                </div>

                {/* Active Model Card */}
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 12,
                    background: 'var(--md-sys-color-surface-container)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                      {isLocalLiveModel ? <Cpu size={13} /> : <Cloud size={13} color="var(--md-sys-color-primary)" />}
                      <span>{effectiveModelInfo?.name || shortLiveModelName}</span>
                    </span>
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        padding: '2px 7px',
                        borderRadius: 9999,
                        background: isBusy
                          ? 'var(--md-sys-color-primary-container)'
                          : 'var(--md-sys-color-surface-container-highest)',
                        color: isBusy
                          ? 'var(--md-sys-color-on-primary-container)'
                          : 'var(--md-sys-color-on-surface-variant)'
                      }}
                    >
                      {isBusy ? `Running · ${busySeconds}s` : 'Ready'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, fontFamily: 'var(--md-font-mono)', color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {effectiveModelKey || 'auto'} · {isLocalLiveModel ? 'Local PC' : 'Cloud API'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    Active parallel project chats: <strong>{activeRunningSessionsCount}</strong> running now
                  </div>
                </div>

                {/* Gemini Free/Paid Key Switcher */}
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--md-sys-color-surface-container-low)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      Gemini Key Tier
                    </div>
                    <div style={{ fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          padding: '1px 6px',
                          borderRadius: 9999,
                          background: geminiVault?.activeTier === 'paid' ? 'var(--ag-status-warn-bg)' : 'var(--ag-status-ok-bg)',
                          color: geminiVault?.activeTier === 'paid' ? 'var(--ag-status-warn-fg)' : 'var(--ag-status-ok-fg)',
                          border: `1px solid ${geminiVault?.activeTier === 'paid' ? 'var(--ag-status-warn-border)' : 'var(--ag-status-ok-border)'}`
                        }}
                      >
                        {geminiVault?.activeTier === 'paid' ? 'PAID' : 'FREE'}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {geminiVault?.activeLabel || 'Saved Free Key'}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {(() => {
                      const saved = geminiVault?.keys || [];
                      const firstPaid = saved.find((k) => k.tier === 'paid');
                      const firstFree = saved.find((k) => k.tier === 'free');
                      if (geminiVault?.activeTier !== 'paid' && firstPaid) {
                        return (
                          <button
                            className="m3-btn m3-btn-tonal"
                            style={{ height: 26, fontSize: 11, padding: '0 9px' }}
                            disabled={switchingGeminiKey}
                            onClick={() => onSwitchGeminiKey?.(firstPaid.id)}
                          >
                            {switchingGeminiKey ? 'Switching...' : 'Switch to Paid'}
                          </button>
                        );
                      }
                      if (geminiVault?.activeTier === 'paid' && firstFree) {
                        return (
                          <button
                            className="m3-btn m3-btn-tonal"
                            style={{ height: 26, fontSize: 11, padding: '0 9px' }}
                            disabled={switchingGeminiKey}
                            onClick={() => onSwitchGeminiKey?.(firstFree.id)}
                          >
                            {switchingGeminiKey ? 'Switching...' : 'Use Free'}
                          </button>
                        );
                      }
                      return null;
                    })()}
                    {onOpenGeminiKeyManager && (
                      <button
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--md-sys-color-primary)',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                          padding: 0
                        }}
                        onClick={() => {
                          setTelemetryOpen(false);
                          onOpenGeminiKeyManager();
                        }}
                      >
                        Manage Keys
                      </button>
                    )}
                  </div>
                </div>

                {/* Session Token Breakdown */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      This Chat Usage
                    </span>
                    <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {sessionTelemetry.hasExact ? 'Measured provider usage' : 'Estimated (~4 chars/tok)'}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                    {(
                      [
                        { label: 'Input', val: sessionTelemetry.input },
                        { label: 'Output', val: sessionTelemetry.output },
                        { label: 'Total', val: sessionTelemetry.total }
                      ] as const
                    ).map((box) => (
                      <div
                        key={box.label}
                        style={{
                          padding: '7px 8px',
                          borderRadius: 10,
                          background: 'var(--md-sys-color-surface-container-low)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          textAlign: 'center'
                        }}
                      >
                        <div style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>{box.label}</div>
                        <div style={{ fontSize: 13, fontWeight: 600, fontFamily: 'var(--md-font-mono)' }}>
                          {formatTokenCount(box.val)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Auto-Failover Log */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    Model Switch / Failover History ({failoverHistory.length})
                  </div>
                  {failoverHistory.length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.8 }}>
                      No failovers in this chat — running primary selection cleanly.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 96, overflowY: 'auto' }}>
                      {failoverHistory.slice(-4).map((fh, idx) => (
                        <div
                          key={`${fh.at}-${idx}`}
                          style={{
                            fontSize: 10.5,
                            fontFamily: 'var(--md-font-mono)',
                            padding: '4px 7px',
                            borderRadius: 8,
                            background: 'var(--md-sys-color-surface-container-low)'
                          }}
                        >
                          {fh.from.split('/').pop()} → {fh.to.split('/').pop()}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 28, fontSize: 11.5, padding: '0 12px' }}
                    onClick={() => {
                      setTelemetryOpen(false);
                      onOpenModelPicker();
                    }}
                  >
                    Switch Model (Ctrl+K)
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Compact Run Controls Popover Trigger (Click-outside & Escape dismissed, M3 segmented pills) */}
          <div ref={runControlsRef}>
            <button
              data-testid="run-controls-trigger"
              className={`m3-chip ${runControlsOpen ? 'active' : ''}`}
              style={{ height: 28, fontSize: 11.5, borderRadius: 9999, padding: '0 10px' }}
              onClick={() => {
                setTelemetryOpen(false);
                setRunControlsOpen((v) => !v);
              }}
              title="Workflow Mode, Effort Depth, Permissions, Specialist Agent & Failover"
            >
              <SlidersHorizontal size={12} color="var(--md-sys-color-primary)" />
              <span>{intelligenceMode === 'auto' && effortLevel === 'standard' ? 'Auto' : `${modeLabel} · ${effortLabel}`}</span>
              <ChevronDown size={12} />
            </button>

            {runControlsOpen && (
              <div
                data-testid="run-controls-popover"
                className="ag-popover"
                style={{
                  position: 'absolute',
                  top: 40,
                  right: 12,
                  width: 'min(336px, calc(100% - 24px))',
                  maxWidth: 'calc(100% - 24px)',
                  maxHeight: 'min(80vh, 680px)',
                  overflowY: 'auto',
                  padding: 12,
                  zIndex: 120,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>Run Controls</span>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setRunControlsOpen(false)}
                    aria-label="Close Run Controls"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, gap: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      Smart Workflow
                    </span>
                    {intelligenceMode !== 'auto' && (
                      <button
                        type="button"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--md-sys-color-primary)',
                          fontSize: 10.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                          padding: 0
                        }}
                        onClick={() => {
                          onChangeIntelligenceMode('auto');
                          onChangeEffortLevel('standard');
                        }}
                      >
                        Reset to Auto
                      </button>
                    )}
                  </div>
                  <button
                    className={`m3-chip ${intelligenceMode === 'auto' ? 'active' : ''}`}
                    style={{ width: '100%', height: 32, fontSize: 12, justifyContent: 'center', gap: 6 }}
                    onClick={() => onChangeIntelligenceMode('auto')}
                  >
                    <Sparkles size={12} /> Auto (Recommended)
                  </button>
                  <div style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 4, lineHeight: 1.35 }}>
                    {intelligenceMode === 'auto'
                      ? 'Automatically picks the right workflow for questions, coding, websites, documents, and dedicated Video Studio production.'
                      : intelligenceMode === 'fast'
                        ? 'Manual override: uses one model directly for quick edits or fast videos.'
                        : intelligenceMode === 'orchestrated'
                          ? 'Manual override: always plans first, builds/renders, then verifies.'
                          : 'Manual override: runs specialist helpers together before building/rendering.'}
                  </div>
                </div>

                <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.85 }}>
                  Permissions are managed cleanly in the composer bar pill below.
                </div>

                <button
                  className={`m3-chip ${autoFailover ? 'active' : ''}`}
                  style={{ width: '100%', height: 29, fontSize: 11.5, justifyContent: 'center' }}
                  onClick={onToggleFailover}
                  title="Automatically switches to a backup AI if the current model is busy or hits a limit"
                >
                  <Zap size={11} /> Auto-Backup (Failover): {autoFailover ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  style={{
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    background: 'var(--md-sys-color-surface-container-low)',
                    color: 'var(--md-sys-color-on-surface-variant)',
                    borderRadius: 9,
                    height: 28,
                    padding: '0 10px',
                    fontSize: 11,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer'
                  }}
                  onClick={() => setShowAdvancedControls((v) => !v)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Advanced overrides
                    {(intelligenceMode !== 'auto' || effortLevel !== 'standard' || activeAgent.id !== 'auto' || requirePlanApproval) && (
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: 'var(--md-sys-color-primary)'
                        }}
                      />
                    )}
                  </span>
                  <ChevronDown
                    size={13}
                    style={{
                      transform: showAdvancedControls ? 'rotate(180deg)' : 'none',
                      transition: 'transform 140ms ease'
                    }}
                  />
                </button>

                {showAdvancedControls && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 2 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, gap: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                          Manual Mode Override
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                        {(
                          [
                            { id: 'fast', label: 'Fast', Icon: Zap },
                            { id: 'orchestrated', label: 'Plan & Build', Icon: Sparkles },
                            { id: 'council', label: 'Max Team', Icon: Users }
                          ] as const
                        ).map(({ id, label, Icon }) => {
                          const active = intelligenceMode === id;
                          return (
                            <button
                              key={id}
                              className={`m3-chip ${active ? 'active' : ''}`}
                              style={{ height: 28, fontSize: 11, justifyContent: 'center', whiteSpace: 'nowrap', padding: '0 6px' }}
                              onClick={() => onChangeIntelligenceMode(id)}
                            >
                              <Icon size={11} /> {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {intelligenceMode !== 'fast' && orchestrationModels && (() => {
                      const pName = orchestrationModels.planner.split('/').pop() || '';
                      const bName = orchestrationModels.builder.split('/').pop() || '';
                      const rName = orchestrationModels.reviewer.split('/').pop() || '';
                      const uniqueNames = Array.from(new Set([pName, bName, rName].filter(Boolean)));
                      const summary = uniqueNames.length === 1 ? uniqueNames[0] : `${pName} · ${bName} · ${rName}`;
                      return (
                        <div
                          style={{
                            padding: '6px 9px',
                            borderRadius: 9,
                            border: '1px solid var(--md-sys-color-outline-variant)',
                            background: 'var(--md-sys-color-surface-container-low)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8
                          }}
                          title={`Plan: ${pName} · Build: ${bName} · Review: ${rName}`}
                        >
                          <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                            <span style={{ fontWeight: 600, flexShrink: 0 }}>Team models</span>
                            <span style={{ color: 'var(--md-sys-color-on-surface-variant)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {summary}
                            </span>
                          </div>
                          {onOpenSettings && (
                            <button
                              className="m3-btn m3-btn-tonal"
                              style={{ height: 23, flexShrink: 0, padding: '0 8px', fontSize: 10.5 }}
                              onClick={() => {
                                setRunControlsOpen(false);
                                onOpenSettings();
                              }}
                            >
                              Configure
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, gap: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                          Effort Depth
                        </span>
                        <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.85 }}>
                          {effortLevel === 'deep'
                            ? 'Extra thorough'
                            : effortLevel === 'quick'
                              ? 'Fast & light'
                              : 'Balanced'}
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                        {(
                          [
                            { id: 'quick', label: 'Quick' },
                            { id: 'standard', label: 'Standard' },
                            { id: 'deep', label: 'Deep' }
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            className={`m3-chip ${effortLevel === opt.id ? 'active' : ''}`}
                            style={{ height: 27, fontSize: 11.5, justifyContent: 'center' }}
                            onClick={() => onChangeEffortLevel(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                          Specialist Agent
                        </span>
                        <button
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--md-sys-color-primary)',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0
                          }}
                          onClick={() => {
                            setRunControlsOpen(false);
                            onOpenAgents();
                          }}
                        >
                          Manage →
                        </button>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        <button
                          className={`m3-chip ${activeAgent.id === 'auto' ? 'active' : ''}`}
                          style={{ height: 26, fontSize: 11, padding: '0 8px' }}
                          onClick={() => onSelectAgentId?.('auto')}
                          title="Automatically picks the best specialist instructions for your request"
                        >
                          <Bot size={11} /> Auto Router
                        </button>
                        {(() => {
                          const base = customAgents.slice(0, 3);
                          const list =
                            activeAgent.id !== 'auto' && !base.some((a) => a.id === activeAgent.id)
                              ? [activeAgent, ...base.slice(0, 2)]
                              : base;
                          return list;
                        })().map((ag) => (
                          <button
                            key={ag.id}
                            className={`m3-chip ${activeAgent.id === ag.id ? 'active' : ''}`}
                            style={{ height: 26, fontSize: 11, maxWidth: 145, padding: '0 8px' }}
                            onClick={() => onSelectAgentId?.(ag.id)}
                            title={ag.tagline}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {ag.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {intelligenceMode !== 'fast' && (
                      <button
                        className={`m3-chip ${requirePlanApproval ? 'active' : ''}`}
                        style={{ width: '100%', height: 28, fontSize: 11, justifyContent: 'center' }}
                        onClick={onTogglePlanApproval}
                        title="Pause after writing the plan so you can review it before any files or renders execute"
                      >
                        <ShieldCheck size={11} /> Review Plan Before Running: {requirePlanApproval ? 'ON' : 'OFF'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            className={`m3-icon-btn ${chatSearchOpen ? 'active' : ''}`}
            style={{ width: 28, height: 28 }}
            onClick={() => setChatSearchOpen((v) => !v)}
            title="Search inside this chat (Ctrl+F)"
          >
            <Search size={14} />
          </button>

          {visibleMessages.length > 0 && (
            <button
              className="m3-icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={onExportChat}
              title="Export conversation to Markdown"
            >
              <Download size={14} />
            </button>
          )}

          {onToggleRightPanel && (
            <button
              className="m3-icon-btn"
              style={{ width: 28, height: 28, color: rightCollapsed ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={onToggleRightPanel}
              title="Toggle Right Workbench"
            >
              <PanelRight size={14} />
            </button>
          )}
        </div>
      </header>

      {/* In-Chat Search Bar */}
      {chatSearchOpen && (
        <div
          data-testid="chat-search-bar"
          style={{
            padding: '6px 16px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-surface-container-low)',
            display: 'flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          <Search size={13} color="var(--md-sys-color-primary)" />
          <input
            ref={chatSearchInputRef}
            data-testid="chat-search-input"
            className="m3-input"
            style={{ height: 28, fontSize: 12, maxWidth: 320, borderRadius: 9999 }}
            placeholder="Find text in this conversation..."
            autoFocus
            value={chatSearchQuery}
            onChange={(e) => setChatSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && chatSearchMatchIds.length > 0) {
                e.preventDefault();
                setChatSearchIdx((i) =>
                  e.shiftKey
                    ? (i - 1 + chatSearchMatchIds.length) % chatSearchMatchIds.length
                    : (i + 1) % chatSearchMatchIds.length
                );
              } else if (e.key === 'Escape') {
                setChatSearchOpen(false);
                setChatSearchQuery('');
              }
            }}
          />
          {chatSearchQuery.trim() && (
            <span data-testid="chat-search-count" style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {chatSearchMatchIds.length > 0
                ? `${Math.min(chatSearchIdx + 1, chatSearchMatchIds.length)}/${chatSearchMatchIds.length} match(es)`
                : '0 matches'}
            </span>
          )}
          {chatSearchMatchIds.length > 1 && (
            <div style={{ display: 'flex', gap: 2 }}>
              <button
                className="m3-icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={() =>
                  setChatSearchIdx((i) => (i - 1 + chatSearchMatchIds.length) % chatSearchMatchIds.length)
                }
                title="Previous match (Shift+Enter)"
              >
                ▲
              </button>
              <button
                className="m3-icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={() => setChatSearchIdx((i) => (i + 1) % chatSearchMatchIds.length)}
                title="Next match (Enter)"
              >
                ▼
              </button>
            </div>
          )}
          <div style={{ flex: 1 }} />
          <button
            className="m3-icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={() => {
              setChatSearchOpen(false);
              setChatSearchQuery('');
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Auto-Failover / Paid Standby Prompt Banner */}
      {(failoverBanner || paidStandbyOffer) && (
        <div
          style={{
            padding: '6px 16px',
            background: 'var(--md-sys-color-secondary-container)',
            color: 'var(--md-sys-color-on-secondary-container)',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 220 }}>
            <Zap size={13} />
            <span>
              {paidStandbyOffer
                ? 'Free Gemini quota hit — Paid key is protected on standby.'
                : failoverBanner}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {paidStandbyOffer && onSwitchGeminiKey && (
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                disabled={switchingGeminiKey}
                onClick={() => onSwitchGeminiKey(paidStandbyOffer.paidKeyId)}
              >
                {switchingGeminiKey ? 'Switching...' : `Switch to Paid (${paidStandbyOffer.paidLabel})`}
              </button>
            )}
            {(onDismissFailover || onDismissPaidStandbyOffer) && (
              <button
                className="m3-icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={() => {
                  onDismissFailover?.();
                  onDismissPaidStandbyOffer?.();
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {loadingSession && (
        <div
          style={{
            padding: '6px 16px',
            background: 'var(--md-sys-color-surface-container-low)',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            fontSize: 12,
            color: 'var(--md-sys-color-on-surface-variant)',
            display: 'flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          <Loader2 size={13} className="pulse-dot" color="var(--md-sys-color-primary)" />
          <span>Loading conversation history...</span>
        </div>
      )}

      {/* Messages Area */}
      <div
        ref={scrollRef}
        onMouseUp={handleChatTextSelection}
        onKeyUp={handleChatTextSelection}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          const far = distFromBottom > 160;
          userScrolledUpRef.current = far;
          setShowJumpLatest(far);
          if (selectionPopup) setSelectionPopup(null);
        }}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px 20px',
          position: 'relative'
        }}
      >
        <div
          style={{
            maxWidth: 800,
            width: '100%',
            minHeight: '100%',
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 6
          }}
        >
        {visibleMessages.length === 0 ? (
          <div style={{ margin: 'auto', maxWidth: 650, textAlign: 'center', padding: '24px 16px' }}>
            <div
              style={{
                width: 54,
                height: 54,
                margin: '0 auto 14px',
                borderRadius: 16,
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Sparkles size={25} />
            </div>
            <h1
              style={{
                fontFamily: 'var(--md-font-display)',
                fontSize: 23,
                fontWeight: 600,
                margin: '0 0 8px'
              }}
            >
              {conversationKind === 'quick' ? 'Quick Conversation' : 'What would you like to build?'}
            </h1>
            <p
              style={{
                margin: '0 0 20px',
                fontSize: 13.5,
                lineHeight: 1.55,
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            >
              {conversationKind === 'quick' ? (
                <>Standalone chat — attach multiple images, PDFs, Word docs, or spreadsheets to analyze, audit, and create deliverables.</>
              ) : (
                <>Working in <strong>{project?.name}</strong> — ask a question, or describe what you want built and verified.</>
              )}
            </p>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 10,
                textAlign: 'left'
              }}
            >
              {(conversationKind === 'quick'
                ? [
                    {
                      title: 'Attach & Analyze Files',
                      desc: 'Read multiple images, PDFs (including embedded images), Word, Slides, Excel & CSV together',
                      prompt: '__PICK_FILES__'
                    },
                    {
                      title: 'Audit & Reconcile Docs',
                      desc: 'Compare numbers, mapping rules, clauses, and field IDs across all attachments',
                      prompt: 'Cross-reference all attached files, list key findings with exact file/page/sheet citations, and highlight any discrepancies.'
                    },
                    {
                      title: 'Clarify or Plan First (/grill)',
                      desc: 'Ask structured multiple-choice questions grounded in your brief before building or drafting',
                      prompt: '/grill Help me clarify requirements and edge cases before finalizing this.'
                    },
                    {
                      title: 'Creative or Strategy Brief',
                      desc: 'Draft campaigns, executive summaries, pitch decks, or visual critiques — no project needed',
                      prompt: 'Draft a crisp executive strategy & creative brief with options, trade-offs, and concrete next steps.'
                    }
                  ]
                : [
                    {
                      title: 'Build & Verify a Feature',
                      desc: 'Plans, edits files, runs build checks, and summarizes the diff',
                      prompt: 'Review this project and propose the top improvement, then build and verify it cleanly.'
                    },
                    {
                      title: 'Interview Me First (/grill)',
                      desc: 'Hard-gated questions before touching any code',
                      prompt: '/grill'
                    },
                    {
                      title: 'Test a Web Page Visually',
                      desc: 'Open a URL with Playwright & fix UI or console issues',
                      prompt: 'Use Playwright browser tools to inspect http://localhost:5173 and fix any UI or console issues.'
                    },
                    {
                      title: 'Enhance Gravity Studio',
                      desc: 'Add a new button, panel, or feature to this app itself',
                      prompt: 'Propose 3 high-impact, easy-to-use Material Design 3 improvements for Gravity Studio and ask which one I want to build first.'
                    }
                  ]
              ).map((card) => (
                <button
                  key={card.title}
                  onClick={() => {
                    if (card.prompt === '__PICK_FILES__') {
                      void handleOpenNativeFilePicker();
                    } else if (card.prompt.startsWith('/')) {
                      onExecuteSlashCommand(card.prompt);
                    } else {
                      onSend(card.prompt);
                    }
                  }}
                  className="m3-card"
                  style={{
                    padding: '13px 15px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    background: 'var(--md-sys-color-surface-container-low)'
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{card.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {card.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          visibleMessages.map((msg, msgIdx) => {
            if (msg.type === 'user') {
              const display = extractCleanUserDisplay(msg);
              const isSearchHit = chatSearchMatchIds.includes(msg.id);
              const isActiveSearchHit =
                chatSearchMatchIds.length > 0 &&
                chatSearchMatchIds[Math.min(chatSearchIdx, chatSearchMatchIds.length - 1)] === msg.id;
              return (
                <div
                  key={msg.id}
                  data-msg-id={msg.id}
                  data-testid="chat-user-message"
                  className={`ag-user-turn ag-hover-reveal-target ${
                    isActiveSearchHit ? 'ag-search-hit-active' : isSearchHit ? 'ag-search-hit' : ''
                  }`}
                  style={{ alignSelf: 'flex-end', maxWidth: '78%', position: 'relative' }}
                >
                  {/* Multi-File & Image Attachment Gallery above user bubble (click image to enlarge pop-up) */}
                  {(() => {
                    const metaAtts: ChatAttachment[] = Array.isArray(msg.metadata?.attachments)
                      ? msg.metadata!.attachments!
                      : [];
                    const fallbackFileImages: ChatAttachment[] = metaAtts.length === 0 && Array.isArray(msg.files)
                      ? msg.files
                          .map((f, idx): ChatAttachment | null => {
                            const src = f.uri || (f.data && f.mime ? `data:${f.mime};base64,${f.data}` : '');
                            if (!src) return null;
                            const isImg = /^data:image\//i.test(src) || String(f.mime || '').startsWith('image/');
                            return {
                              id: `mf-${msg.id}-${idx}`,
                              name: f.name || (isImg ? `Image ${idx + 1}` : `File ${idx + 1}`),
                              kind: isImg ? 'image' : /\.pdf$/i.test(f.name || '') ? 'pdf' : 'text',
                              mime: f.mime || (isImg ? 'image/png' : 'application/octet-stream'),
                              sizeBytes: 0,
                              previewDataUrl: isImg ? src : undefined
                            };
                          })
                          .filter(Boolean) as ChatAttachment[]
                      : [];
                    const legacyShot: ChatAttachment[] =
                      metaAtts.length === 0 && fallbackFileImages.length === 0 && msg.metadata?.screenshotPreview
                        ? [{
                            id: `shot-${msg.id}`,
                            name: 'Attached Screenshot',
                            kind: 'image',
                            mime: 'image/png',
                            sizeBytes: 0,
                            previewDataUrl: msg.metadata.screenshotPreview
                          }]
                        : [];
                    const allAtts = metaAtts.length > 0 ? metaAtts : fallbackFileImages.length > 0 ? fallbackFileImages : legacyShot;
                    if (allAtts.length === 0) return null;
                    const imgAtts = allAtts.filter((a) => a.kind === 'image' && (a.previewDataUrl || a.dataUrl));
                    const docAtts = allAtts.filter((a) => a.kind !== 'image' || !(a.previewDataUrl || a.dataUrl));
                    const galleryItems: LightboxImageItem[] = imgAtts.map((a) => ({
                      src: a.previewDataUrl || a.dataUrl || '',
                      name: a.name,
                      stagedPath: a.stagedPath
                    }));
                    return (
                      <div
                        data-testid="message-attachments"
                        style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6, marginBottom: 6 }}
                      >
                        {imgAtts.map((att, i) => (
                          <button
                            key={att.id || i}
                            data-testid="message-image-thumb"
                            onClick={() => openImageGallery(galleryItems, i)}
                            title={`Click to enlarge ${att.name}`}
                            style={{
                              padding: 2,
                              borderRadius: 10,
                              border: '1px solid var(--md-sys-color-outline-variant)',
                              background: 'var(--md-sys-color-surface-container-lowest)',
                              cursor: 'zoom-in',
                              boxShadow: 'var(--md-elevation-1)'
                            }}
                          >
                            <img
                              src={att.previewDataUrl || att.dataUrl}
                              alt={att.name}
                              style={{
                                width: 84,
                                height: 58,
                                objectFit: 'cover',
                                borderRadius: 8,
                                display: 'block'
                              }}
                            />
                          </button>
                        ))}
                        {docAtts.map((att, i) => (
                          <button
                            key={att.id || `doc-${i}`}
                            data-testid="message-file-chip"
                            className="m3-chip"
                            onClick={() => void openFileAttachmentPreview(att)}
                            title={`${att.name}${att.extractionNote ? ` · ${att.extractionNote}` : ''} (Click to preview)`}
                            style={{
                              height: 28,
                              fontSize: 11.5,
                              padding: '0 9px',
                              borderRadius: 9,
                              gap: 5,
                              background: 'var(--md-sys-color-surface-container-low)'
                            }}
                          >
                            {att.kind === 'xlsx' || att.kind === 'csv' ? (
                              <FileSpreadsheet size={12} color="var(--md-sys-color-primary)" />
                            ) : att.kind === 'video' ? (
                              <Film size={12} color="var(--md-sys-color-primary)" />
                            ) : (
                              <FileText size={12} color="var(--md-sys-color-primary)" />
                            )}
                            <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {att.name}
                            </span>
                            {att.pageCount ? (
                              <span style={{ fontSize: 10, opacity: 0.7 }}>{att.pageCount}p</span>
                            ) : att.sheetCount ? (
                              <span style={{ fontSize: 10, opacity: 0.7 }}>{att.sheetCount}sh</span>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    );
                  })()}

                  <div
                    style={{
                      background: 'var(--md-sys-color-surface-container)',
                      color: 'var(--md-sys-color-on-surface)',
                      border: isActiveSearchHit
                        ? '2px solid var(--md-sys-color-primary)'
                        : isSearchHit
                          ? '1.5px solid var(--md-sys-color-primary)'
                          : '1px solid var(--md-sys-color-outline-variant)',
                      padding: '8px 12px',
                      borderRadius: 12,
                      fontSize: 13,
                      lineHeight: 1.5
                    }}
                  >
                    <div style={{ whiteSpace: 'pre-wrap' }}>{display}</div>
                    {(msg._collapsedRetries || 0) > 1 && (
                      <div style={{ marginTop: 4, fontSize: 10.5, opacity: 0.72 }}>
                        Auto-retried {msg._collapsedRetries}x on model failover (duplicates collapsed)
                      </div>
                    )}
                  </div>

                  <div
                    data-testid="user-hover-actions"
                    className="ag-hover-reveal-actions"
                    style={{
                      display: 'flex',
                      justifyContent: 'flex-end',
                      alignItems: 'center',
                      gap: 3,
                      marginTop: 2,
                      height: 20
                    }}
                  >
                    <button
                      className="m3-chip"
                      style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}
                      onClick={() => copyMessageText(msg.id, display)}
                    >
                      <Copy size={11} /> {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}
                      onClick={() => {
                        onChangeDraft(display);
                        textareaRef.current?.focus();
                      }}
                    >
                      <Pencil size={11} /> Edit
                    </button>
                  </div>
                </div>
              );
            }

            if (msg._groupedErrors && msg._groupedErrors.length > 0) {
              const errs = msg._groupedErrors;
              const relatedUserMessage = [...visibleMessages]
                .slice(0, msgIdx)
                .reverse()
                .find((entry) => entry.type === 'user');
              const retryErrorPrompt =
                relatedUserMessage?.metadata?.displayPrompt || relatedUserMessage?.text || '';
              const failedModel = errs[errs.length - 1]?.model;
              const failedModelKey = failedModel?.providerID && failedModel?.id
                ? `${failedModel.providerID}/${failedModel.id}`
                : undefined;
              let hasSuccessLaterInTurn = false;
              for (let j = msgIdx + 1; j < visibleMessages.length; j++) {
                const later = visibleMessages[j];
                if (later.type === 'user') break;
                if (later.type === 'assistant' && !later._groupedErrors?.length) {
                  hasSuccessLaterInTurn = true;
                  break;
                }
              }

              if (hasSuccessLaterInTurn) {
                const openSkip = Boolean(expandedSkipped[msg.id]);
                return (
                  <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <button
                      className="ag-turn-activity-btn"
                      onClick={() => setExpandedSkipped((p) => ({ ...p, [msg.id]: !p[msg.id] }))}
                    >
                      {openSkip ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span>Skipped {errs.length} busy model attempt{errs.length > 1 ? 's' : ''}</span>
                    </button>
                    {openSkip && (
                      <div className="ag-collapse-panel" style={{ fontSize: 11.5, fontFamily: 'var(--md-font-mono)' }}>
                        {errs.map((er, k) => (
                          <div key={k} style={{ marginBottom: k < errs.length - 1 ? 3 : 0 }}>
                            {formatConciseErrorLine(er)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              const summary = summarizeFriendlyErrors(errs);
              const techOpen = Boolean(expandedErrorTech[msg.id]);
              return (
                <div
                  key={msg.id}
                  data-testid="friendly-error-card"
                  className="m3-card"
                  style={{
                    padding: '13px 16px',
                    borderRadius: 14,
                    background:
                      summary.kind === 'aborted'
                        ? 'var(--md-sys-color-surface-container)'
                        : 'var(--md-sys-color-error-container)',
                    color:
                      summary.kind === 'aborted'
                        ? 'var(--md-sys-color-on-surface)'
                        : 'var(--md-sys-color-on-error-container)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{summary.title}</div>
                  <div style={{ fontSize: 12.5, opacity: 0.9, lineHeight: 1.5 }}>{summary.desc}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {summary.kind !== 'aborted' && onSwitchToLocalModel && (
                      <button
                        className="m3-btn m3-btn-filled"
                        style={{ height: 29, fontSize: 11.5, padding: '0 12px' }}
                        onClick={() => {
                          const pickedLocalKey = onSwitchToLocalModel();
                          const lastUser = [...visibleMessages]
                            .slice(0, msgIdx)
                            .reverse()
                            .find((u) => u.type === 'user');
                          if (lastUser) {
                            onSend(
                              lastUser.metadata?.displayPrompt || lastUser.text || '',
                              typeof pickedLocalKey === 'string' ? pickedLocalKey : undefined,
                              undefined,
                              { isRetry: true }
                            );
                          }
                        }}
                      >
                        Use a Faster Local Model
                      </button>
                    )}
                    {summary.kind !== 'aborted' && onOpenLocalModels && (
                      <button
                        className="m3-btn m3-btn-tonal"
                        style={{ height: 29, fontSize: 11.5, padding: '0 12px' }}
                        onClick={onOpenLocalModels}
                      >
                        <Download size={12} /> Explore Local Models
                      </button>
                    )}
                    {summary.kind !== 'aborted' && onOpenSettings && (
                      <button
                        className="m3-chip"
                        style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                        onClick={onOpenSettings}
                      >
                        Connect Free API Key
                      </button>
                    )}
                    <button
                      className="m3-chip"
                      style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                      disabled={isBusy || !retryErrorPrompt}
                      onClick={() => retryErrorPrompt && onSend(retryErrorPrompt, failedModelKey, undefined, { isRetry: true })}
                    >
                      <RotateCcw size={11} /> Retry same model
                    </button>
                    {canRetryWithCloud && summary.kind !== 'aborted' && (
                      <button
                        className="m3-chip"
                        style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                        disabled={isBusy || !retryErrorPrompt}
                        onClick={() => retryErrorPrompt && onRetryWithCloud?.(retryErrorPrompt)}
                      >
                        <Cloud size={11} /> Try Gemini / cloud
                      </button>
                    )}
                    <button
                      className="m3-chip"
                      style={{ height: 26, fontSize: 11, padding: '0 8px' }}
                      onClick={() => setExpandedErrorTech((p) => ({ ...p, [msg.id]: !p[msg.id] }))}
                    >
                      {techOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      Technical details ({errs.length})
                    </button>
                  </div>
                  {techOpen && (
                    <pre
                      style={{
                        margin: 0,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'rgba(0,0,0,0.08)',
                        fontSize: 11,
                        fontFamily: 'var(--md-font-mono)',
                        whiteSpace: 'pre-wrap',
                        maxHeight: 150,
                        overflowY: 'auto'
                      }}
                    >
                      {errs.map(formatConciseErrorLine).join('\n')}
                    </pre>
                  )}
                </div>
              );
            }

            const parts = msg.content || [];
            const toolParts = parts.filter((p) => p.type === 'tool');
            const finalTextParts = parts.filter((p) => p.type === 'text' && p.text && !p.intermediate);
            const combinedText = finalTextParts.map((p) => p.text).join('\n\n');
            const activity = summarizeTurnActivity(msg, project?.path);
            const isActiveStreamingTurn = Boolean(
              isBusy &&
                msg.type === 'assistant' &&
                msgIdx === visibleMessages.length - 1 &&
                msgIdx > lastUserIndex
            );
            const isTurnOpen = expandedTurns[msg.id] ?? (conversationSteps === 'verbose');
            const isThinkingOpen = Boolean(expandedReason[msg.id]);
            const turnModels = Array.isArray(msg._modelsUsed) && msg._modelsUsed.length > 0
              ? msg._modelsUsed
              : msg.model?.id && msg.model.id !== 'local-tool-adapter'
                ? [msg.model.providerID ? `${msg.model.providerID}/${msg.model.id}` : msg.model.id]
                : [];
            const turnModelLabel = turnModels.length > 0
              ? turnModels.map((mk) => mk.split('/').pop() || mk).join(' → ')
              : '';
            const isAssistHit = chatSearchMatchIds.includes(msg.id);
            const isAssistActiveHit =
              chatSearchMatchIds.length > 0 &&
              chatSearchMatchIds[Math.min(chatSearchIdx, chatSearchMatchIds.length - 1)] === msg.id;

            return (
              <div
                key={msg.id}
                data-msg-id={msg.id}
                className={`ag-assistant-turn ag-hover-reveal-target ${
                  isAssistActiveHit ? 'ag-search-hit-active' : isAssistHit ? 'ag-search-hit' : ''
                }`}
              >
                {/* Unified Antigravity Inline Chronological Stage Timeline */}
                {(() => {
                  const isLatestAssistant = msgIdx === visibleMessages.length - 1 && msgIdx > lastUserIndex;
                  const attachOrch = Boolean(isLatestAssistant && orchestration);
                  const showTimeline = activity.hasActivity || isActiveStreamingTurn || (attachOrch && runIsTerminal);
                  if (!showTimeline) return null;
                  const timelineActions: StageTimelineActionItem[] = activity.timelineItems.map((it, idx) => ({
                    id: it.key || `act-${idx}`,
                    partIndex: idx,
                    kind: it.isCommand ? 'command' : it.isMcp ? 'mcp' : /read/i.test(it.verb) ? 'read' : /search|grep|glob/i.test(it.verb) ? 'search' : /edit|write|patch/i.test(it.verb) ? 'edit' : 'tool',
                    label: `${it.verb} ${it.displayTarget || ''}`.trim(),
                    filePath: it.targetPath || undefined,
                    startLine: it.startLine,
                    endLine: it.endLine,
                    cmdText: (it as any).cmdText || undefined,
                    cmdOutput: it.outputText || undefined,
                    status: it.status === 'error' ? 'error' : it.status === 'running' ? 'running' : 'completed',
                    errorText: it.errorText || undefined,
                    isMcp: Boolean(it.isMcp),
                    isImage: Boolean(it.isImage)
                  }));
                  return (
                    <TurnProgressTimeline
                      turnId={msg.id}
                      isActive={isActiveStreamingTurn}
                      conversationSteps={conversationSteps}
                      durationLabel={activity.durationLabel}
                      summaryLabel={activity.summaryLabel}
                      modelLabel={turnModelLabel}
                      modelTitle={turnModels.join(' → ')}
                      reasoningTexts={activity.reasonParts.map((r) => String(r.text || '')).filter(Boolean)}
                      intermediateNotes={activity.activitySequence.filter((e) => e.kind === 'note').map((e) => e.text || '').filter(Boolean)}
                      actions={timelineActions}
                      orchestration={attachOrch ? orchestration : null}
                      verification={attachOrch ? runVerification : null}
                      busySeconds={busySeconds}
                      activeToolLabel={isActiveStreamingTurn ? (modelProgress?.activeToolLabel || '') : ''}
                      activeStateLabel={isActiveStreamingTurn ? (modelProgress?.activeState === 'thinking' ? 'Thinking…' : modelProgress?.activeState === 'streaming' ? 'Writing…' : modelProgress?.activeState === 'retrying' ? 'Retrying backup…' : modelProgress?.activeState === 'local_generating' ? 'PC generating…' : '') : ''}
                      failureExplanation={attachOrch && runHasIssues ? explainOrchestrationFailure(orchestration!) : ''}
                      hasIssues={attachOrch ? runHasIssues : false}
                      isTerminal={attachOrch ? runIsTerminal : !isActiveStreamingTurn}
                      showOutcomeSummary={Boolean(attachOrch && runIsTerminal && (runHasIssues || totalChecks > 0 || changedFileCount > 0 || (orchestration?.videoDeliverables?.length || 0) > 0 || orchestration?.reviewSummary))}
                      projectPath={project?.path || ''}
                      onOpenFile={onOpenFileInRightPanel}
                      onOpenImage={onOpenImageInRightPanel}
                      onOpenReview={onOpenReviewInRightPanel}
                      onRetry={attachOrch && lastUserIndex >= 0 ? () => onSend(extractCleanUserDisplay(visibleMessages[lastUserIndex]), undefined, undefined, { isRetry: true }) : undefined}
                      onSwitchModel={onOpenModelPicker}
                      onOpenVideoStudio={onOpenVideoStudio}
                      onHelpTest={attachOrch && changedFileCount > 0 ? () => onSend('Help me test the changes you just made step by step.') : undefined}
                    />
                  );
                })()}

                {/* Assistant Markdown Body */}
                {(() => {
                  const brokenCheck =
                    toolParts.length === 0 && combinedText ? detectBrokenAgentReply(combinedText) : { isBroken: false };
                  if (brokenCheck.isBroken) {
                    const failureModelKey = msg.model?.providerID && msg.model?.id
                      ? `${msg.model.providerID}/${msg.model.id}`
                      : '';
                    const failureModelName = models.find((model) => model.key === failureModelKey)?.name || msg.model?.id || 'Selected model';
                    const techOpen = Boolean(expandedErrorTech[msg.id]);
                    return (
                      <div
                        data-testid="raw-tool-json-notice"
                        className="m3-card"
                        style={{
                          padding: '10px 14px',
                          background: 'var(--md-sys-color-error-container)',
                          color: 'var(--md-sys-color-on-error-container)',
                          borderRadius: 12,
                          fontSize: 12.5,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <strong>{brokenCheck.reason === 'provider_limit_refusal' ? 'The model provider reached its current request limit.' : 'The requested project action was not carried out.'}</strong>
                            <span style={{ lineHeight: 1.45 }}>
                              {brokenCheck.reason === 'provider_limit_refusal'
                                ? 'This provider could not answer because it is temporarily limiting requests. Your message is saved; choose another model or try again later.'
                                : brokenCheck.reason === 'false_refusal'
                                  ? `${failureModelName} replied with advice instead of using project tools. Gravity Studio could not confirm the requested work.`
                                  : `${failureModelName} suggested an action in its reply but did not run it. Gravity Studio could not confirm a completed change.`}
                            </span>
                          </div>
                          <button
                            className="m3-btn m3-btn-tonal"
                            style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                            disabled={isBusy}
                            onClick={() => {
                              if (brokenCheck.reason === 'provider_limit_refusal') {
                                onOpenModelPicker();
                                return;
                              }
                              const lastUser = [...visibleMessages]
                                .slice(0, msgIdx)
                                .reverse()
                                .find((m) => m.type === 'user');
                              const prompt = lastUser?.metadata?.displayPrompt || lastUser?.text || '';
                              if (prompt) {
                                if (onRetryWithCloud) onRetryWithCloud(prompt);
                                else onOpenModelPicker();
                              }
                            }}
                          >
                            <RotateCcw size={12} /> {brokenCheck.reason === 'provider_limit_refusal' ? 'Choose another model' : 'Try with Gemini / cloud'}
                          </button>
                        </div>
                        <button
                          data-testid="raw-tool-json-details-toggle"
                          className="m3-chip"
                          style={{ alignSelf: 'flex-start', height: 25, fontSize: 10.5, padding: '0 8px' }}
                          aria-expanded={techOpen}
                          onClick={() => setExpandedErrorTech((previous) => ({ ...previous, [msg.id]: !previous[msg.id] }))}
                        >
                          {techOpen ? 'Hide technical details' : 'Show technical details'}
                        </button>
                        {techOpen && (
                          <pre
                            data-testid="raw-tool-json-details"
                            style={{
                              margin: 0,
                              padding: '6px 8px',
                              borderRadius: 8,
                              background: 'rgba(0,0,0,0.08)',
                              fontSize: 11,
                              fontFamily: 'var(--md-font-mono)',
                              overflowX: 'auto',
                              maxHeight: 160,
                              whiteSpace: 'pre-wrap'
                            }}
                          >
                            {combinedText}
                          </pre>
                        )}
                      </div>
                    );
                  }
                  if (combinedText) {
                    return (
                      <div>
                        {!activity.hasActivity && turnModelLabel && (
                          <div style={{ marginBottom: 4 }}>
                            <span
                              data-testid="turn-model-badge"
                              title={turnModels.join(' → ')}
                              style={{
                                fontSize: 10.5,
                                fontFamily: 'var(--md-font-mono)',
                                padding: '1px 7px',
                                borderRadius: 9999,
                                background: 'var(--md-sys-color-surface-container)',
                                color: 'var(--md-sys-color-on-surface-variant)',
                                border: '1px solid var(--md-sys-color-outline-variant)'
                              }}
                            >
                              {turnModelLabel}
                            </span>
                          </div>
                        )}
                        <div className="md-prose">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => (
                              <a
                                href={href}
                                onClick={(e) => {
                                  e.preventDefault();
                                  const rawHref = String(href || '').trim();
                                  if (/^https?:\/\//i.test(rawHref)) {
                                    window.gravityAPI.openExternal(rawHref);
                                  } else if (/^file:\/\//i.test(rawHref) && onOpenFileInRightPanel) {
                                    const decoded = decodeURIComponent(rawHref.replace(/^file:\/\/\/?/i, ''));
                                    const hashMatch = decoded.match(/^(.+?)#L(\d+)(?:-L?(\d+))?$/i);
                                    if (hashMatch) {
                                      onOpenFileInRightPanel(
                                        hashMatch[1],
                                        Number(hashMatch[2]),
                                        hashMatch[3] ? Number(hashMatch[3]) : undefined
                                      );
                                    } else {
                                      onOpenFileInRightPanel(decoded);
                                    }
                                  }
                                }}
                                style={{ color: 'var(--md-sys-color-primary)', cursor: 'pointer' }}
                              >
                                {children}
                              </a>
                            ),
                            pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
                            code: ({ children, className }) => {
                              const raw = String(children || '').trim();
                              const fileMatch =
                                !className &&
                                onOpenFileInRightPanel &&
                                raw.length <= 260 &&
                                !/[\r\n]/.test(raw) &&
                                !/[;|<>"]/.test(raw)
                                  ? raw.match(/^((?:[A-Za-z]:[\\/]|(?:\.\.?[\\/])?[\w .()_-]+[\\/])?[^:*?\r\n]+?\.(?:tsx?|jsx?|cjs|mjs|css|scss|json|md|html|py|png|jpg|jpeg|webp|gif|svg|mp4|mov|webm|mkv|avi|m4v|wav|mp3|srt|vtt|ass|otio|pdf|docx|xlsx|pptx|txt|cube))(?::(\d+)(?::\d+)?(?:-(\d+))?|#L(\d+)(?:-L?(\d+))?)?$/i)
                                  : null;
                              if (fileMatch) {
                                const cleanPath = fileMatch[1].trim();
                                const startLn = fileMatch[2]
                                  ? Number(fileMatch[2])
                                  : fileMatch[4]
                                    ? Number(fileMatch[4])
                                    : undefined;
                                const endLn = fileMatch[3]
                                  ? Number(fileMatch[3])
                                  : fileMatch[5]
                                    ? Number(fileMatch[5])
                                    : undefined;
                                const isAbsPath = /^[A-Za-z]:[\\/]|^\//.test(cleanPath);
                                const absReveal = isAbsPath
                                  ? cleanPath
                                  : project?.path
                                    ? `${project.path.replace(/[\\/]+$/, '')}\\${cleanPath.replace(/[\\/]+/g, '\\')}`
                                    : cleanPath;
                                const badge = getFileBadgeMeta(cleanPath);
                                return (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, verticalAlign: 'middle' }}>
                                    <code
                                      onClick={() => {
                                        if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(cleanPath)) {
                                          onOpenImageInRightPanel?.(cleanPath, cleanPath);
                                        } else {
                                          onOpenFileInRightPanel!(cleanPath, startLn, endLn);
                                        }
                                      }}
                                      style={{
                                        cursor: 'pointer',
                                        color: 'var(--md-sys-color-primary)',
                                        textDecoration: 'underline',
                                        textDecorationColor: 'color-mix(in srgb, var(--md-sys-color-primary) 40%, transparent)',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4
                                      }}
                                      title={`Preview ${cleanPath} in right side panel`}
                                    >
                                      <span style={{ fontSize: 9.5, fontWeight: 700, color: badge.color }}>{badge.label}</span>
                                      <span>{children}</span>
                                    </code>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        window.gravityAPI?.revealFile?.(absReveal);
                                      }}
                                      title="Open folder with this file selected"
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        border: 'none',
                                        background: 'transparent',
                                        color: 'var(--md-sys-color-on-surface-variant)',
                                        cursor: 'pointer',
                                        padding: '1px 2px',
                                        borderRadius: 4,
                                        opacity: 0.72
                                      }}
                                    >
                                      <FolderOpen size={11} />
                                    </button>
                                  </span>
                                );
                              }
                              return <code className={className}>{children}</code>;
                            }
                          }}
                        >
                          {combinedText}
                        </ReactMarkdown>
                        </div>
                      </div>
                    );
                  }
                  if (msg.error) {
                    return (
                      <div style={{ fontSize: 13, color: 'var(--md-sys-color-error)' }}>
                        Error: {JSON.stringify(msg.error)}
                      </div>
                    );
                  }
                  if (!msg.time?.completed && isBusy && !isActiveStreamingTurn) {
                    return (
                      <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
                        Working on your request...
                      </div>
                    );
                  }
                  return null;
                })()}

                {/* Inline Files Changed + Review Strip (scoped strictly to the turn that edited files) */}
                {(() => {
                  if (!activity.didEdit) return null;
                  const isLastEditTurn = msgIdx === lastEditTurnIndex;
                  const byPath = new Map<string, ChangedFileEntry>();
                  const gitByPath = new Map(
                    changedSummary.files.map((gf) => [gf.path.replace(/\\/g, '/').toLowerCase(), gf])
                  );
                  for (const ef of activity.editedFiles) {
                    const norm = ef.path.replace(/\\/g, '/').toLowerCase();
                    const gm = gitByPath.get(norm);
                    byPath.set(norm, {
                      path: gm?.path || ef.path,
                      additions: gm ? gm.additions : ef.additions,
                      deletions: gm ? gm.deletions : ef.deletions
                    });
                  }
                  if (isLastEditTurn && changedSummary.files.length > byPath.size) {
                    for (const gf of changedSummary.files) {
                      const norm = gf.path.replace(/\\/g, '/').toLowerCase();
                      if (!byPath.has(norm)) byPath.set(norm, gf);
                    }
                  }
                  const turnFiles = Array.from(byPath.values());
                  const hasTurnChecks = isLastEditTurn && Boolean(verification && verification.checks.length > 0);
                  if (turnFiles.length === 0 && !hasTurnChecks) return null;
                  const totalAdd = turnFiles.reduce((s, f) => s + (f.additions || 0), 0);
                  const totalDel = turnFiles.reduce((s, f) => s + (f.deletions || 0), 0);
                  const isExpanded = Boolean(expandedFilesByTurn[msg.id]);

                  return (
                    <div className="ag-files-changed-bar" data-testid="files-changed-bar" style={{ marginTop: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        {turnFiles.length > 0 ? (
                          <button
                            onClick={() =>
                              setExpandedFilesByTurn((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                            }
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              border: 'none',
                              background: 'transparent',
                              color: 'var(--md-sys-color-on-surface)',
                              fontSize: 12,
                              fontWeight: 500,
                              cursor: 'pointer',
                              padding: 0
                            }}
                          >
                            <span>{turnFiles.length} file{turnFiles.length === 1 ? '' : 's'} changed</span>
                            {(totalAdd > 0 || totalDel > 0) && (
                              <span style={{ fontFamily: 'var(--md-font-mono)', fontSize: 11.5 }}>
                                <span style={{ color: '#16a34a' }}>+{totalAdd}</span>{' '}
                                <span style={{ color: '#dc2626' }}>-{totalDel}</span>
                              </span>
                            )}
                            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </button>
                        ) : (
                          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--md-sys-color-on-surface-variant)' }}>
                            Checks finished
                          </span>
                        )}

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {hasTurnChecks && verification && (
                            <span
                              style={{
                                fontSize: 11,
                                padding: '1px 7px',
                                borderRadius: 9999,
                                background: verification.ok
                                  ? 'var(--md-sys-color-tertiary-container)'
                                  : 'var(--md-sys-color-error-container)',
                                color: verification.ok
                                  ? 'var(--md-sys-color-on-tertiary-container)'
                                  : 'var(--md-sys-color-on-error-container)'
                              }}
                            >
                              {verification.ok ? 'Auto-Check Passed' : 'Auto-Check Warnings'}
                            </span>
                          )}
                          {onOpenReviewInRightPanel && (
                            <button
                              data-testid="open-review-btn"
                              className="m3-chip"
                              style={{ height: 24, fontSize: 11.5, padding: '0 9px', borderRadius: 7 }}
                              onClick={onOpenReviewInRightPanel}
                            >
                              <FileDiff size={12} /> Review
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && turnFiles.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, borderTop: '1px solid var(--md-sys-color-outline-variant)', paddingTop: 4 }}>
                          {turnFiles.map((cf) => {
                            const badge = getFileBadgeMeta(cf.path);
                            return (
                              <button
                                key={cf.path}
                                className="ag-timeline-row"
                                style={{ height: 24, fontSize: 11.5 }}
                                onClick={() => onOpenFileInRightPanel?.(cf.path)}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                  <span style={{ fontSize: 9.5, fontWeight: 700, color: badge.color }}>{badge.label}</span>
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cf.path}</span>
                                </span>
                                {(cf.additions > 0 || cf.deletions > 0) && (
                                  <span style={{ fontFamily: 'var(--md-font-mono)', fontSize: 11 }}>
                                    <span style={{ color: '#16a34a' }}>+{cf.additions}</span>{' '}
                                    <span style={{ color: '#dc2626' }}>-{cf.deletions}</span>
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Subtle Fixed-Height Footer Bar (0px shift) */}
                <div
                  className={combinedText ? 'ag-hover-reveal-actions' : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 3,
                    marginTop: 3,
                    height: 20,
                    opacity: combinedText ? undefined : 0,
                    pointerEvents: combinedText ? undefined : 'none'
                  }}
                >
                  <button
                    className="m3-icon-btn"
                    style={{ width: 20, height: 20 }}
                    title="Copy reply"
                    onClick={() => copyMessageText(msg.id, combinedText)}
                  >
                    {copiedMsgId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 20, height: 20 }}
                    title="Quote in composer"
                    onClick={() => quoteMessageText(combinedText)}
                  >
                    <Quote size={12} />
                  </button>
                  {onAskSideQuestion && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 20, height: 20 }}
                      title="Ask side question from this reply"
                      onClick={() => onAskSideQuestion(combinedText.slice(0, 320))}
                    >
                      <MessageSquarePlus size={12} />
                    </button>
                  )}
                  {'speechSynthesis' in window && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 20, height: 20 }}
                      title="Read aloud"
                      onClick={() => {
                        window.speechSynthesis.cancel();
                        const u = new SpeechSynthesisUtterance(combinedText.slice(0, 700));
                        u.lang = voiceLanguage;
                        window.speechSynthesis.speak(u);
                      }}
                    >
                      <Volume2 size={12} />
                    </button>
                  )}
                  {onForkFromMessage && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 20, height: 20 }}
                      title="Branch new chat from here"
                      onClick={() => onForkFromMessage(combinedText)}
                    >
                      <GitFork size={12} />
                    </button>
                  )}
                  <button
                    className="m3-icon-btn"
                    style={{ width: 20, height: 20 }}
                    title="Retry"
                    onClick={() => {
                      const lastUser = [...visibleMessages]
                        .slice(0, msgIdx)
                        .reverse()
                        .find((m) => m.type === 'user');
                      if (lastUser) onSend(lastUser.metadata?.displayPrompt || lastUser.text || '', undefined, undefined, { isRetry: true });
                    }}
                  >
                    <RotateCcw size={12} />
                  </button>
                  {msg.time?.completed && (
                    <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.72, marginLeft: 4 }}>
                      {msg.model?.id ? `${msg.model.id} · ` : ''}
                      {(() => {
                        const t = estimateMessageTokens(msg);
                        return t.total > 0 ? `${t.exact ? '' : '~'}${formatTokenCount(t.total)} tok · ` : '';
                      })()}
                      {new Date(msg.time.completed).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}

        {/* T0 Inline Turn Progress Shell (ONLY before first assistant message arrives — zero up/down jump) */}
        {isBusy && !(visibleMessages.length > 0 && visibleMessages[visibleMessages.length - 1].type === 'assistant' && visibleMessages.length - 1 > lastUserIndex) && (
          <div className="ag-assistant-turn" data-testid="live-orchestration-card">
            <TurnProgressTimeline
              turnId="live-t0"
              isActive={true}
              conversationSteps={conversationSteps}
              durationLabel=""
              summaryLabel=""
              modelLabel={(activeOrchStepModel && activeOrchStepModel !== 'verifier' ? activeOrchStepModel.split('/').pop() : '') || selectedModel?.name || ''}
              modelTitle={orchestration?.autoModelReason || activeOrchStepModel}
              reasoningTexts={[]}
              intermediateNotes={[]}
              actions={[]}
              orchestration={orchestration}
              verification={null}
              busySeconds={busySeconds}
              activeToolLabel={modelProgress?.activeToolLabel || ''}
              activeStateLabel={modelProgress?.activeState === 'thinking' ? 'Thinking…' : modelProgress?.activeState === 'streaming' ? 'Writing…' : modelProgress?.activeState === 'retrying' ? 'Retrying backup…' : modelProgress?.activeState === 'local_generating' ? 'PC generating…' : ''}
              isTerminal={false}
              projectPath={project?.path || ''}
            />
          </div>
        )}

        {sessionSideAgents.length > 0 && (
          <section
            aria-label="Agent activity"
            className="m3-card"
            style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 7 }}
          >
            <div
              style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 650 }}
              title={
                orchestration?.executionPattern === 'max_team'
                  ? 'Max Team runs specialist helpers side-by-side during investigation before planning.'
                  : undefined
              }
            >
              <Users size={13} />
              {orchestration?.executionPattern === 'video_max_team'
                ? 'Video Studio specialists'
                : orchestration?.executionPattern === 'max_team'
                  ? 'Max Team helpers'
                  : 'Agent activity'}
              <span style={{ color: 'var(--md-sys-color-on-surface-variant)', fontWeight: 450 }}>
                {sessionSideAgents.some((agent) => agent.status === 'running')
                  ? orchestration?.executionPattern === 'max_team'
                    ? `${sessionSideAgents.filter((agent) => agent.status === 'running').length} working in parallel`
                    : `${sessionSideAgents.filter((agent) => agent.status === 'running').length} working`
                  : sessionSideAgents.some((agent) => agent.status === 'interrupted')
                    ? `${sessionSideAgents.filter((agent) => agent.status === 'interrupted').length} interrupted`
                    : `${sessionSideAgents.length} finished`}
              </span>
            </div>
            {sessionSideAgents.map((agent) => {
              const latest = agent.activities?.[agent.activities.length - 1];
              const progress = agent.progress;
              return (
                <details key={agent.id} style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)', paddingTop: 6 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 11.5, display: 'flex', gap: 6, alignItems: 'center' }}>
                    {agent.status === 'running' ? <Loader2 size={12} className="pulse-dot" /> : agent.status === 'error' ? <ShieldAlert size={12} /> : agent.status === 'cancelled' || agent.status === 'interrupted' ? <Square size={11} /> : <CheckCircle2 size={12} />}
                    <strong>{agent.agentName}</strong>
                    {agent.model && (
                      <span
                        style={{
                          fontSize: 10,
                          fontFamily: 'var(--md-font-mono)',
                          padding: '0 6px',
                          borderRadius: 9999,
                          background: 'var(--md-sys-color-surface-container)',
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        {agent.model.split('/').pop()}
                      </span>
                    )}
                    <span style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {agent.status === 'interrupted' ? `Interrupted when app closed · last activity: ${latest?.title || 'Unknown activity'}` : agent.status === 'running' ? latest?.title || 'Working on your request' : agent.status === 'done' ? 'Finished' : agent.status === 'cancelled' ? 'Stopped' : 'Needs attention'}
                    </span>
                    {progress?.elapsedMs ? <span style={{ marginLeft: 'auto', opacity: 0.7 }}>{Math.floor(progress.elapsedMs / 60000)}m {Math.floor((progress.elapsedMs % 60000) / 1000)}s</span> : null}
                  </summary>
                  <div style={{ margin: '6px 0 0 20px', display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    <div>{agent.summary || agent.prompt}</div>
                    {agent.error && <div style={{ color: 'var(--md-sys-color-error)' }}>What went wrong: {agent.error}</div>}
                    {(agent.activities || []).slice(-5).map((activity) => (
                      <details key={activity.id} style={{ paddingLeft: 6 }}>
                        <summary style={{ cursor: 'pointer' }}>{activity.status === 'error' ? 'Could not complete' : activity.status === 'running' ? 'In progress' : activity.status === 'interrupted' ? 'Interrupted when app closed' : 'Completed'}: {activity.title}</summary>
                        {activity.target && <div>File or page: {activity.target}</div>}
                        {activity.result && <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 100, overflow: 'auto', margin: '4px 0' }}>{activity.result}</pre>}
                        {activity.technicalDetails && <details><summary style={{ cursor: 'pointer' }}>Technical details</summary><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 100, overflow: 'auto' }}>{activity.technicalDetails}</pre></details>}
                      </details>
                    ))}
                    {agent.activities?.length ? null : <div>More detail will appear here as this agent uses project tools.</div>}
                  </div>
                </details>
              );
            })}
          </section>
        )}

        {runIsTerminal && orchestration && !(visibleMessages.length > 0 && visibleMessages[visibleMessages.length - 1].type === 'assistant' && visibleMessages.length - 1 > lastUserIndex) && (
          <div className="ag-assistant-turn">
            <TurnProgressTimeline
              turnId={orchestration.runId || 'terminal-fallback'}
              isActive={false}
              conversationSteps={conversationSteps}
              durationLabel={runElapsedSeconds > 0 ? `${runElapsedSeconds}s` : 'Done'}
              summaryLabel=""
              modelLabel={(orchestration.modelsUsed?.[0] || '').split('/').pop() || ''}
              reasoningTexts={[]}
              intermediateNotes={[]}
              actions={[]}
              orchestration={orchestration}
              verification={runVerification}
              failureExplanation={runHasIssues ? explainOrchestrationFailure(orchestration) : ''}
              hasIssues={runHasIssues}
              isTerminal={true}
              showOutcomeSummary={true}
              projectPath={project?.path || ''}
              onOpenFile={onOpenFileInRightPanel}
              onOpenImage={onOpenImageInRightPanel}
              onOpenReview={onOpenReviewInRightPanel}
              onSwitchModel={onOpenModelPicker}
              onOpenVideoStudio={onOpenVideoStudio}
            />
          </div>
        )}

        {/* Running Background Tasks / Helpers Single-Line Link (excluding side agents already shown above) */}
        {(() => {
          const extraSideCount = runningTasksList.liveSide.filter(
            (s) => !sessionSideAgents.some((sa) => sa.id === s.id)
          ).length;
          const extraRunningTasks = runningTasksList.liveTasks.length + extraSideCount;
          if (extraRunningTasks <= 0) return null;
          return (
            <button
              data-testid="running-tasks-row"
              className="ag-turn-activity-btn"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                if (runningTasksList.liveTasks[0] && onOpenTaskOutputInRightPanel) {
                  const tk = runningTasksList.liveTasks[0];
                  onOpenTaskOutputInRightPanel(tk.title, tk.command, tk.output, tk.id);
                } else {
                  onOpenTeamPanel?.();
                }
              }}
            >
              <span className="ag-dot-matrix">
                <span />
                <span />
                <span />
                <span />
              </span>
              <span>
                {extraRunningTasks} task{extraRunningTasks > 1 ? 's' : ''} running
              </span>
              <ChevronRight size={12} />
            </button>
          );
        })()}

        {/* Compact Session Swarm Strips (/swarm) — full board opens in Right Panel Agents tab */}
        {swarms.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {swarms.map((sw) => (
              <details key={sw.id} className="m3-card" style={{ padding: '8px 12px' }}>
                <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <Users size={13} />
                    Swarm ({sw.domain}): {sw.goal.slice(0, 56)}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, opacity: 0.78 }}>
                    {sw.workers.filter((w) => w.status === 'done').length}/{sw.workers.length} done · {sw.status.replace('_', ' ')}
                    {onOpenTeamPanel && (
                      <span
                        role="button"
                        style={{ color: 'var(--md-sys-color-primary)', fontWeight: 600 }}
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenTeamPanel();
                        }}
                      >
                        Open Panel
                      </span>
                    )}
                  </span>
                </summary>
                <div style={{ marginTop: 8 }}>
                  <SwarmBoardCard
                    swarm={sw}
                    onMessageSwarm={onMessageSwarm}
                    onAddWorker={onAddSwarmWorker}
                    onStopWorker={onStopSwarmWorker}
                    onStopSwarm={onStopSwarm}
                  />
                </div>
              </details>
            ))}
          </div>
        )}

        {/* Interactive Plan / Confirmation Approval Gate */}
        {planApproval && (
          <div
            data-testid={planApproval.kind === 'confirmation' ? 'destructive-confirmation-card' : 'plan-approval-card'}
            className="m3-card"
            style={{
              padding: 16,
              border: `2px solid ${planApproval.kind === 'confirmation' ? 'var(--md-sys-color-error)' : 'var(--md-sys-color-primary)'}`,
              background: planApproval.kind === 'confirmation' ? 'var(--md-sys-color-error-container)' : 'var(--md-sys-color-surface-container-low)'
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
              {planApproval.kind === 'confirmation'
                ? <ShieldAlert size={17} color="var(--md-sys-color-error)" />
                : <ShieldCheck size={17} color="var(--md-sys-color-primary)" />}
              {planApproval.title}
            </div>
            <div
              className="md-prose"
              style={{
                maxHeight: 220,
                overflowY: 'auto',
                padding: 10,
                borderRadius: 12,
                background: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                marginBottom: 10,
                fontSize: 12.5
              }}
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{planApproval.planMarkdown}</ReactMarkdown>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="m3-input"
                style={{ flex: 1, minWidth: 200, height: 34, fontSize: 12.5 }}
                placeholder="Optional note or tweak before building..."
                value={planFeedback}
                onChange={(e) => setPlanFeedback(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    onRespondPlanApproval(true, planFeedback);
                    setPlanFeedback('');
                  } else if (e.key === 'Escape') {
                    e.currentTarget.blur();
                  }
                }}
              />
              <button
                className="m3-btn m3-btn-filled"
                style={{
                  height: 34,
                  ...(planApproval.kind === 'confirmation'
                    ? { background: 'var(--md-sys-color-error)', color: 'var(--md-sys-color-on-error)' }
                    : {})
                }}
                onClick={() => {
                  onRespondPlanApproval(true, planFeedback);
                  setPlanFeedback('');
                }}
              >
                {planApproval.kind === 'confirmation' ? 'Confirm & Proceed' : 'Approve & Build'}
              </button>
              {planApproval.kind !== 'confirmation' && (
                <button
                  className="m3-btn m3-btn-tonal"
                  style={{ height: 34 }}
                  disabled={!planFeedback.trim()}
                  title="Ask the Planner to revise the plan using your feedback before building"
                  onClick={() => {
                    onRespondPlanApproval(false, planFeedback, 'revise');
                    setPlanFeedback('');
                  }}
                >
                  Revise Plan
                </button>
              )}
              <button
                className="m3-btn m3-btn-outlined"
                style={{ height: 34 }}
                onClick={() => {
                  onRespondPlanApproval(false, '', 'cancel');
                  setPlanFeedback('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Inline Permission Approval Cards */}
        {permissions.map((perm) => (
          <div
            key={perm.id}
            className="m3-card"
            style={{
              padding: '12px 16px',
              background: 'var(--md-sys-color-secondary-container)',
              color: 'var(--md-sys-color-on-secondary-container)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <ShieldAlert size={18} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  Permission Needed: {perm.title || perm.type || 'Action'}
                </div>
                {perm.pattern && (
                  <div style={{ fontSize: 12, opacity: 0.85 }}>
                    {Array.isArray(perm.pattern) ? perm.pattern.join(', ') : perm.pattern}
                  </div>
                )}
                {perm.metadata?.oneTimeOnly && (
                  <div style={{ fontSize: 11, opacity: 0.8, marginTop: 3 }}>
                    This approval applies to this single, exact file change.
                  </div>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => onReplyPermission(perm.id, 'once')}
              >
                Allow Once
              </button>
              {!perm.metadata?.oneTimeOnly && (
                <button
                  className="m3-btn m3-btn-outlined"
                  style={{ height: 30, fontSize: 12 }}
                  onClick={() => onReplyPermission(perm.id, 'always')}
                >
                  Always
                </button>
              )}
              <button
                className="m3-btn m3-btn-text"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => onReplyPermission(perm.id, 'reject')}
              >
                Deny
              </button>
            </div>
          </div>
        ))}
        </div>
      </div>

      {/* Floating Selection Popover (Quote Ctrl+L | Ask Side Question) */}
      {selectionPopup && (
        <div
          data-testid="selection-popover"
          className="ag-popover"
          style={{
            position: 'fixed',
            top: selectionPopup.top,
            left: selectionPopup.left,
            zIndex: 400,
            padding: 4,
            display: 'flex',
            alignItems: 'center',
            gap: 4
          }}
        >
          <button
            className="m3-chip"
            style={{ height: 26, fontSize: 11.5, border: 'none' }}
            onMouseDown={(e) => {
              e.preventDefault();
              quoteMessageText(selectionPopup.text);
              setSelectionPopup(null);
            }}
          >
            <Quote size={11} /> Quote <kbd style={{ fontSize: 10, opacity: 0.7 }}>Ctrl+L</kbd>
          </button>
          {onAskSideQuestion && (
            <button
              className="m3-chip"
              style={{ height: 26, fontSize: 11.5, border: 'none', color: 'var(--md-sys-color-primary)' }}
              onMouseDown={(e) => {
                e.preventDefault();
                onAskSideQuestion(selectionPopup.text);
                setSelectionPopup(null);
              }}
            >
              <MessageSquarePlus size={11} /> Ask Side Question
            </button>
          )}
        </div>
      )}

      {/* Floating Jump-to-Latest Button */}
      {showJumpLatest && (
        <div style={{ position: 'relative', height: 0 }}>
          <button
            className="m3-btn m3-btn-tonal"
            style={{
              position: 'absolute',
              bottom: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              height: 30,
              fontSize: 11.5,
              boxShadow: 'var(--md-elevation-2)',
              zIndex: 30
            }}
            onClick={() => {
              userScrolledUpRef.current = false;
              setShowJumpLatest(false);
              if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
            }}
          >
            <ArrowDown size={13} /> Jump to Latest
          </button>
        </div>
      )}

      {/* Minimal Curved Composer */}
      <div style={{ padding: '2px 16px 10px', flexShrink: 0, position: 'relative' }}>
        <div
          ref={composerAreaRef}
          style={{ maxWidth: 800, width: '100%', margin: '0 auto', position: 'relative', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {/* @ File & Specialist Mention Menu */}
          {mentionMenuOpen && unifiedMentions.length > 0 && (
            <div
              ref={mentionListRef}
              className="m3-card"
              style={{
                position: 'absolute',
                bottom: '100%',
                left: 14,
                marginBottom: 6,
                width: 360,
                maxHeight: 240,
                overflowY: 'auto',
                padding: 6,
                zIndex: 65,
                boxShadow: 'var(--md-elevation-3)'
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', color: 'var(--md-sys-color-primary)' }}>
                Reference File or Specialist Agent (@)
              </div>
              {unifiedMentions.map((item, idx) => (
                <button
                  key={`${item.kind}:${item.value}`}
                  data-mention-idx={idx}
                  onMouseEnter={() => setSelectedMentionIdx(idx)}
                  onClick={() => insertMention(item.value)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '6px 8px',
                    borderRadius: 8,
                    border: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    background:
                      idx === selectedMentionIdx ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                    cursor: 'pointer',
                    fontSize: 12,
                    fontFamily: 'var(--md-font-mono)'
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.label}
                  </span>
                  {item.kind === 'agent' && (
                    <span style={{ fontSize: 10, fontFamily: 'var(--md-font-sans)', opacity: 0.72, flexShrink: 0 }}>
                      Agent · {item.hint}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Slash Command Menu */}
          {slashOpen && (
            <div
              ref={slashListRef}
              className="m3-card"
              style={{
                position: 'absolute',
                bottom: '100%',
                left: 14,
                marginBottom: 6,
                width: 390,
                maxHeight: 280,
                overflowY: 'auto',
                padding: 8,
                zIndex: 60,
                boxShadow: 'var(--md-elevation-3)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 8px 6px' }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--md-sys-color-primary)' }}>
                  Workflows (/)
                </span>
                <button
                  className="m3-icon-btn"
                  style={{ width: 22, height: 22 }}
                  onClick={() => setSlashOpen(false)}
                >
                  <X size={13} />
                </button>
              </div>
              {matchingCommands.map((item, idx) => (
                <button
                  key={item.cmd}
                  data-slash-idx={idx}
                  onMouseEnter={() => setSelectedSlashIdx(idx)}
                  onClick={() => {
                    setSlashOpen(false);
                    if (draftText.startsWith('/')) onChangeDraft('');
                    onExecuteSlashCommand(item.cmd);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 10,
                    border: 'none',
                    background:
                      idx === selectedSlashIdx ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <code
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: 6,
                        background: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)'
                      }}
                    >
                      {item.cmd}
                    </code>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>{item.label}</span>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {item.desc}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Custom Quick Prompt Chips only when empty (avoid duplicating built-in starters) */}
          {visibleMessages.length === 0 &&
            quickPrompts.some((qp) => !/^(qp[123]|qp-(explain|fix|ui))$/.test(qp.id)) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {quickPrompts
                  .filter((qp) => !/^(qp[123]|qp-(explain|fix|ui))$/.test(qp.id))
                  .map((qp) => (
                    <button
                      key={qp.id}
                      className="m3-chip"
                      style={{ height: 25, fontSize: 11.5, borderRadius: 9999 }}
                      onClick={() => {
                        onChangeDraft(qp.prompt);
                        textareaRef.current?.focus();
                      }}
                      title={qp.prompt}
                    >
                      {qp.label}
                    </button>
                  ))}
              </div>
            )}

          {unconnectedPluginSuggestion && onOpenPlugin && (
            <div
              data-testid="plugin-connect-suggestion"
              style={{
                padding: '8px 12px',
                borderRadius: 12,
                background: 'var(--ag-status-warn-bg)',
                color: 'var(--ag-status-warn-fg)',
                border: '1px solid var(--ag-status-warn-border)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap'
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Plug size={13} />
                <span>
                  <strong>{unconnectedPluginSuggestion.name}</strong> is not live in chat right now ({unconnectedPluginSuggestion.runtimeStatus || 'not connected'}). Connect it so I can run real {unconnectedPluginSuggestion.name} tools.
                </span>
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  className="m3-btn m3-btn-tonal"
                  style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                  onClick={() => onOpenPlugin(unconnectedPluginSuggestion.id, 'accounts')}
                >
                  Connect {unconnectedPluginSuggestion.name}
                </button>
                <button
                  className="m3-icon-btn"
                  style={{ width: 22, height: 22 }}
                  title="Dismiss suggestion"
                  onClick={() =>
                    setDismissedPluginHints((prev) =>
                      prev.includes(unconnectedPluginSuggestion.id)
                        ? prev
                        : [...prev, unconnectedPluginSuggestion.id]
                    )
                  }
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {micError && (
            <div
              style={{
                padding: '6px 12px',
                borderRadius: 12,
                background: 'var(--md-sys-color-error-container)',
                color: 'var(--md-sys-color-on-error-container)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <span>{micError}</span>
              <button className="m3-icon-btn" style={{ width: 20, height: 20 }} onClick={() => setMicError(null)}>
                <X size={12} />
              </button>
            </div>
          )}

          {learnBanner && (
            <div
              data-testid="learn-feedback-banner"
              style={{
                padding: '8px 12px',
                borderRadius: 12,
                background:
                  learnBanner.kind === 'error'
                    ? 'var(--md-sys-color-error-container)'
                    : learnBanner.kind === 'success'
                      ? 'var(--ag-status-ok-bg)'
                      : 'var(--md-sys-color-surface-container-high)',
                color:
                  learnBanner.kind === 'error'
                    ? 'var(--md-sys-color-on-error-container)'
                    : learnBanner.kind === 'success'
                      ? 'var(--ag-status-ok-fg)'
                      : 'var(--md-sys-color-on-surface)',
                border:
                  learnBanner.kind === 'success'
                    ? '1px solid var(--ag-status-ok-border)'
                    : '1px solid var(--md-sys-color-outline-variant)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap'
              }}
            >
              <span>{learnBanner.text}</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {learnBanner.canUndo && onUndoLearn && (
                  <button
                    type="button"
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={onUndoLearn}
                  >
                    Undo
                  </button>
                )}
                {onOpenLearnModal && (
                  <button
                    type="button"
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={() => onOpenLearnModal('saved')}
                  >
                    Manage
                  </button>
                )}
                {onDismissLearnBanner && (
                  <button
                    type="button"
                    className="m3-icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={onDismissLearnBanner}
                    title="Dismiss"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>
          )}

          {queuedMessages.length > 0 && (
            <details
              data-testid="queued-message-bar"
              open
              style={{
                padding: '6px 10px',
                borderRadius: 12,
                background: 'var(--md-sys-color-surface-container)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}
            >
              <summary
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: 'var(--md-sys-color-primary)',
                  cursor: 'pointer',
                  userSelect: 'none',
                  listStyle: 'none'
                }}
              >
                Queued next ({queuedMessages.length}) — connects into active run or sends right after
              </summary>
              {queuedMessages.map((q) => (
                <div
                  key={q.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '4px 8px',
                    borderRadius: 8,
                    background: 'var(--md-sys-color-surface-container-lowest)',
                    fontSize: 12
                  }}
                >
                  <span style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {q.status === 'steered' && (
                      <span
                        data-testid="followup-steered-badge"
                        style={{
                          flexShrink: 0,
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: 'color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent)',
                          color: 'var(--md-sys-color-primary)',
                          border: '1px solid color-mix(in srgb, var(--md-sys-color-primary) 38%, transparent)'
                        }}
                      >
                        Connected to active run
                      </span>
                    )}
                    {q.attachments && q.attachments.length > 0 && (
                      <span
                        style={{
                          flexShrink: 0,
                          fontSize: 10,
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                        title={`${q.attachments.length} attachment(s) saved`}
                      >
                        +{q.attachments.length} file{q.attachments.length > 1 ? 's' : ''}
                      </span>
                    )}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {q.text}
                    </span>
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    {onSendQueuedNow && (
                      <button
                        className="m3-chip"
                        style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                        onClick={() => onSendQueuedNow(q.id)}
                      >
                        Send Now
                      </button>
                    )}
                    {onEditQueued && (
                      <button
                        className="m3-chip"
                        style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                        onClick={() => onEditQueued(q.id)}
                      >
                        Edit
                      </button>
                    )}
                    {onRemoveQueued && (
                      <button
                        className="m3-icon-btn"
                        style={{ width: 20, height: 20 }}
                        onClick={() => onRemoveQueued(q.id)}
                        title="Remove from queue"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </details>
          )}

          {/* Minimal Antigravity Composer */}
          <div
            className={`ag-composer-box ${composerDragOver ? 'ag-drop-target' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setComposerDragOver(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setComposerDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setComposerDragOver(false);
              const droppedFiles = Array.from(e.dataTransfer?.files || []);
              if (droppedFiles.length > 0) {
                void stageBrowserFiles(droppedFiles);
              }
            }}
          >
            {(pendingAttachments.length === 0 && sessionAttachmentCount > 0) && (
              <div
                data-testid="session-attachment-memory-pill"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 10.5,
                  color: 'var(--md-sys-color-on-surface-variant)',
                  background: 'var(--md-sys-color-surface-container)',
                  border: '1px solid var(--md-sys-color-outline-variant)',
                  borderRadius: 9999,
                  padding: '2px 8px',
                  marginBottom: 6,
                  alignSelf: 'flex-start'
                }}
                title="Gravity Studio remembers files attached earlier in this chat so follow-up questions stay connected automatically."
              >
                <Paperclip size={10} /> Remembering {sessionAttachmentCount} file{sessionAttachmentCount === 1 ? '' : 's'} from this chat
              </div>
            )}
            {(pendingAttachments.length > 0 || attachedSkillIds.length > 0 || attachmentNotice) && (
              <div
                data-testid="composer-attachments-strip"
                style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 6 }}
              >
                {pendingAttachments.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px', fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    <span>{pendingAttachments.length} files attached</span>
                    <button
                      type="button"
                      onClick={onClearAttachments}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: '0 2px',
                        cursor: 'pointer',
                        fontSize: 10.5,
                        fontWeight: 500,
                        color: 'var(--md-sys-color-primary)'
                      }}
                    >
                      Clear all
                    </button>
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  {(() => {
                    const imgList = pendingAttachments.filter((a) => a.kind === 'image' && (a.previewDataUrl || a.dataUrl));
                    const galleryItems: LightboxImageItem[] = imgList.map((a) => ({
                      src: a.previewDataUrl || a.dataUrl || '',
                      name: a.name,
                      stagedPath: a.stagedPath
                    }));
                    return pendingAttachments.map((att) => {
                      const isImg = att.kind === 'image' && (att.previewDataUrl || att.dataUrl);
                      const imgIdx = isImg ? imgList.findIndex((x) => x.id === att.id) : -1;
                      const sizeLabel =
                        att.sizeBytes > 1024 * 1024
                          ? `${(att.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                          : att.sizeBytes > 0
                            ? `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB`
                            : '';
                      return (
                        <div
                          key={att.id}
                          data-testid="composer-attachment-item"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: isImg ? '3px 7px 3px 3px' : '4px 7px',
                            borderRadius: 10,
                            background: 'var(--md-sys-color-surface-container)',
                            border: '1px solid var(--md-sys-color-outline-variant)',
                            fontSize: 11.5
                          }}
                        >
                          {isImg ? (
                            <button
                              type="button"
                              data-testid="composer-image-thumb"
                              onClick={() => openImageGallery(galleryItems, Math.max(0, imgIdx))}
                              title={`Click to enlarge ${att.name}`}
                              style={{ padding: 0, border: 'none', background: 'transparent', cursor: 'zoom-in', display: 'inline-flex' }}
                            >
                              <img
                                src={att.previewDataUrl || att.dataUrl}
                                alt={att.name}
                                style={{ width: 32, height: 32, borderRadius: 7, objectFit: 'cover', display: 'block' }}
                              />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void openFileAttachmentPreview(att)}
                              title={`Preview ${att.name}`}
                              style={{ padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: 'var(--md-sys-color-primary)' }}
                            >
                              {att.kind === 'xlsx' || att.kind === 'csv' ? <FileSpreadsheet size={15} /> : att.kind === 'video' ? <Film size={15} /> : <FileText size={15} />}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              isImg
                                ? openImageGallery(galleryItems, Math.max(0, imgIdx))
                                : void openFileAttachmentPreview(att)
                            }
                            style={{
                              padding: 0,
                              border: 'none',
                              background: 'transparent',
                              cursor: 'pointer',
                              color: 'var(--md-sys-color-on-surface)',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'flex-start',
                              maxWidth: 118
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%', fontWeight: 500 }}>
                              {att.name}
                            </span>
                            <span style={{ fontSize: 10, opacity: 0.65 }}>
                              {att.kind.toUpperCase()}{sizeLabel ? ` · ${sizeLabel}` : ''}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="m3-icon-btn"
                            style={{ width: 18, height: 18 }}
                            title={`Remove ${att.name}`}
                            onClick={() => onRemoveAttachment(att.id)}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    });
                  })()}
                  {attachedSkillIds.map((slug) => (
                    <button
                      key={slug}
                      className="m3-chip active"
                      style={{ height: 24, fontSize: 11 }}
                      onClick={() => onToggleSkill(slug)}
                    >
                      <Wrench size={10} /> {slug} <X size={10} />
                    </button>
                  ))}
                </div>
                {pendingAttachments.some((a) => a.kind === 'image' || a.kind === 'pdf') &&
                  selectedModel &&
                  selectedModel.key !== 'gravity/auto' &&
                  selectedModel.vision === false && (
                    <div
                      data-testid="attachment-ocr-fallback-hint"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 6,
                        fontSize: 11,
                        color: 'var(--md-sys-color-on-surface-variant)',
                        opacity: 0.92
                      }}
                    >
                      <span>
                        Note: <strong>{selectedModel.name}</strong> is text-only — Gravity Studio will run offline OCR on attached visuals.
                      </span>
                      {onQuickSwitchModel && (() => {
                        const visionPick =
                          models.find((m) => m.key === 'opencode/deepseek-v4.1-flash-free') ||
                          models.find((m) => m.vision === true && !m.isOffline);
                        if (!visionPick) return null;
                        return (
                          <button
                            type="button"
                            className="m3-chip"
                            style={{ height: 21, fontSize: 10.5, padding: '0 8px', fontWeight: 600 }}
                            onClick={() => onQuickSwitchModel(visionPick.key)}
                          >
                            Switch to {visionPick.name.replace(/\s+Free$/i, '')}
                          </button>
                        );
                      })()}
                    </div>
                  )}
                {attachmentNotice && (
                  <div style={{ fontSize: 11, color: 'var(--md-sys-color-error)' }}>
                    {attachmentNotice}
                  </div>
                )}
              </div>
            )}

            <textarea
              ref={textareaRef}
              data-testid="chat-composer"
              rows={1}
              value={draftText}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                enterToSend
                  ? 'Ask anything, @ to mention, / for actions'
                  : 'Ask anything, @ to mention, / for actions (Ctrl+Enter to send)'
              }
              style={{
                width: '100%',
                minHeight: 40,
                maxHeight: 200,
                border: 'none',
                background: 'transparent',
                color: 'var(--md-sys-color-on-surface)',
                fontFamily: 'var(--md-font-sans)',
                fontSize: 13,
                resize: 'none',
                outline: 'none',
                lineHeight: 1.4,
                padding: '3px 2px'
              }}
            />

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,video/*,audio/*,.mp4,.mov,.webm,.mkv,.avi,.m4v,.mp3,.wav,.m4a,.pdf,.docx,.pptx,.xlsx,.xlsm,.xls,.csv,.tsv,.zip,.txt,.md,.json,.eml,.rtf,.ics,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.xml,.yaml,.yml,.log,.sql"
              style={{ display: 'none' }}
              onChange={handleImageUpload}
            />

            {/* Single Clean Bottom Control Strip */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 4,
                position: 'relative',
                gap: 6
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: '1 1 auto', overflow: 'hidden' }}>
                <button
                  className="m3-icon-btn"
                  style={{ width: 28, height: 28, flexShrink: 0 }}
                  onClick={() => {
                    setPlusMenuOpen((v) => !v);
                    setSkillMenuOpen(false);
                  }}
                  title="Attach image, @ file, / workflow, or skill"
                >
                  <Plus size={15} />
                </button>

                <button
                  className="m3-chip"
                  data-testid="chat-model-picker-btn"
                  style={{ height: 27, minWidth: 0, maxWidth: 'calc(100% - 32px)', flex: '1 1 auto', overflow: 'hidden', border: 'none', background: 'transparent', fontSize: 12, padding: '0 8px' }}
                  onClick={onOpenModelPicker}
                  title="Choose the model for this chat and the default Build role (Ctrl+K)"
                >
                  <Sparkles size={12} color="var(--md-sys-color-primary)" />
                  <span style={{ minWidth: 0, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {selectedModel?.name || 'Auto (Smart)'}
                    {isBusy && liveModelKey && selectedModel?.key && liveModelKey !== selectedModel.key
                      ? ` → ${shortLiveModelName}`
                      : ''}
                  </span>
                  {selectedModel?.key?.startsWith('google/') && geminiVault?.activeTier && (
                    <span
                      data-testid="composer-key-tier-tag"
                      title={`All Google Gemini models use your ${geminiVault.activeTier === 'paid' ? 'PAID' : 'FREE'} key right now (${geminiVault.activeLabel || 'saved key'}). Change it in Choose your AI model.`}
                      style={{
                        flexShrink: 0,
                        fontSize: 9.5,
                        fontWeight: 700,
                        letterSpacing: 0.3,
                        padding: '1px 6px',
                        borderRadius: 9999,
                        background: geminiVault.activeTier === 'paid' ? 'var(--ag-status-warn-bg)' : 'var(--ag-status-ok-bg)',
                        color: geminiVault.activeTier === 'paid' ? 'var(--ag-status-warn-fg)' : 'var(--ag-status-ok-fg)',
                        border: `1px solid ${geminiVault.activeTier === 'paid' ? 'var(--ag-status-warn-border)' : 'var(--ag-status-ok-border)'}`
                      }}
                    >
                      {geminiVault.activeTier === 'paid' ? 'PAID KEY' : 'FREE KEY'}
                    </span>
                  )}
                  <ChevronDown size={12} />
                </button>

                {plusMenuOpen && (
                  <div
                    className="ag-popover"
                    style={{
                      position: 'absolute',
                      bottom: 36,
                      left: 0,
                      width: 220,
                      padding: 6,
                      zIndex: 70,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2
                    }}
                  >
                    <button
                      data-testid="plus-attach-files-btn"
                      className="ag-timeline-row"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void handleOpenNativeFilePicker();
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Paperclip size={13} /> Attach Files, Images &amp; Media
                      </span>
                    </button>
                    <button
                      className="ag-timeline-row"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        onChangeDraft(draftText + '@');
                        setMentionMenuOpen(true);
                        setMentionQuery('');
                        textareaRef.current?.focus();
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <AtSign size={13} /> Reference File (@)
                      </span>
                    </button>
                    <button
                      className="ag-timeline-row"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        setSlashOpen(true);
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Slash size={13} /> Workflows (/)
                      </span>
                    </button>
                    <button
                      className="ag-timeline-row"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        setSkillMenuOpen(true);
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Wrench size={13} /> Pin Skills ({attachedSkillIds.length})
                      </span>
                    </button>
                  </div>
                )}

                {skillMenuOpen && (() => {
                  const sq = skillFilter.trim().toLowerCase();
                  const sortedSkills = [...skills]
                    .filter(
                      (sk) =>
                        !sq ||
                        sk.name.toLowerCase().includes(sq) ||
                        sk.slug.toLowerCase().includes(sq) ||
                        sk.description.toLowerCase().includes(sq)
                    )
                    .sort((a, b) => {
                      const aa = attachedSkillIds.includes(a.slug) ? 0 : 1;
                      const ba = attachedSkillIds.includes(b.slug) ? 0 : 1;
                      return aa - ba;
                    });
                  return (
                    <div
                      className="ag-popover"
                      style={{
                        position: 'absolute',
                        bottom: 36,
                        left: 0,
                        width: 310,
                        maxHeight: 280,
                        overflowY: 'auto',
                        padding: 8,
                        zIndex: 75
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 6px' }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                          Pin Skills ({skills.length} available)
                        </span>
                        <button className="m3-icon-btn" style={{ width: 20, height: 20 }} onClick={() => setSkillMenuOpen(false)}>
                          <X size={12} />
                        </button>
                      </div>
                      <input
                        className="m3-input"
                        style={{ height: 26, fontSize: 11.5, marginBottom: 6, borderRadius: 8 }}
                        placeholder="Filter skills..."
                        value={skillFilter}
                        onChange={(e) => setSkillFilter(e.target.value)}
                      />
                      {sortedSkills.length === 0 ? (
                        <div style={{ padding: 10, fontSize: 11.5, textAlign: 'center', color: 'var(--md-sys-color-on-surface-variant)' }}>
                          No skills match &ldquo;{skillFilter}&rdquo;.
                        </div>
                      ) : (
                        sortedSkills.slice(0, 50).map((sk) => {
                          const active = attachedSkillIds.includes(sk.slug);
                          return (
                            <button
                              key={sk.id}
                              onClick={() => onToggleSkill(sk.slug)}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '6px 8px',
                                borderRadius: 8,
                                border: 'none',
                                background: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                                color: 'var(--md-sys-color-on-surface)',
                                cursor: 'pointer',
                                fontSize: 12
                              }}
                            >
                              <div style={{ fontWeight: 600 }}>
                                {sk.name} <span style={{ fontSize: 10, opacity: 0.7 }}>({sk.sourceLabel})</span>
                              </div>
                              <div style={{ fontSize: 11, opacity: 0.78 }}>{sk.description}</div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  );
                })()}
              </div>

              <div data-testid="chat-composer-right-controls" style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, position: 'relative' }}>
                <div
                  data-testid="composer-mode-toggle"
                  role="group"
                  aria-label="Quick workflow mode"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    borderRadius: 9999,
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    background: 'var(--md-sys-color-surface-container-low)',
                    padding: 1,
                    gap: 1
                  }}
                >
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'orchestrated', label: 'Plan' },
                      { id: 'fast', label: 'Build' }
                    ] as const
                  ).map((m) => {
                    const active = intelligenceMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onChangeIntelligenceMode(m.id)}
                        style={{
                          height: 22,
                          padding: '0 7px',
                          fontSize: 10.5,
                          fontWeight: active ? 650 : 500,
                          borderRadius: 9999,
                          border: 'none',
                          cursor: 'pointer',
                          background: active ? 'var(--md-sys-color-primary-container)' : 'transparent',
                          color: active ? 'var(--md-sys-color-on-primary-container)' : 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {plugins.length > 0 && onOpenPlugin && (
                  <div style={{ position: 'relative' }}>
                    <button
                      type="button"
                      data-testid="chat-mcp-pill"
                      className="m3-chip"
                      style={{
                        height: 27,
                        border: 'none',
                        background: mcpPopoverOpen ? 'var(--md-sys-color-surface-container-highest)' : 'transparent',
                        fontSize: 11.5,
                        padding: '0 7px',
                        color: liveMcpCount > 0 ? 'var(--ag-status-ok-fg)' : 'var(--md-sys-color-on-surface-variant)'
                      }}
                      onClick={() => {
                        const next = !mcpPopoverOpen;
                        setMcpPopoverOpen(next);
                        if (next) onRefreshPlugins?.();
                      }}
                      title={
                        liveMcpCount > 0
                          ? `${liveMcpCount} MCP server${liveMcpCount === 1 ? '' : 's'} live in chat`
                          : enabledMcpCount > 0
                            ? `${enabledMcpCount} configured MCP server${enabledMcpCount === 1 ? '' : 's'} — click to inspect live status`
                            : 'No MCP servers enabled'
                      }
                    >
                      <Plug size={12} />
                      <span>{liveMcpCount > 0 ? liveMcpCount : enabledMcpCount} MCP</span>
                    </button>
                    {mcpPopoverOpen && (
                      <div
                        className="m3-card"
                        data-testid="chat-mcp-popover"
                        style={{
                          position: 'absolute',
                          bottom: 34,
                          right: 0,
                          width: 240,
                          padding: 10,
                          zIndex: 80,
                          boxShadow: 'var(--md-elevation-3)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5, fontWeight: 600 }}>
                          <span>Live MCP Tools in Chat</span>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                            {onRefreshPlugins && (
                              <button
                                className="m3-icon-btn"
                                style={{ width: 20, height: 20 }}
                                title="Refresh live MCP status"
                                onClick={() => onRefreshPlugins()}
                              >
                                <RefreshCw size={11} />
                              </button>
                            )}
                            <button
                              className="m3-icon-btn"
                              style={{ width: 20, height: 20 }}
                              onClick={() => setMcpPopoverOpen(false)}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        </div>
                        {plugins
                          .filter((p) => ['github', 'vercel', 'supabase', 'context7', 'playwright'].includes(p.id) || p.mcpEnabled)
                          .map((p) => {
                            const ok = p.runtimeStatus === 'connected';
                            const warn = p.runtimeStatus === 'needs_auth' || p.runtimeStatus === 'cli_only' || p.runtimeStatus === 'saved_not_loaded';
                            return (
                              <button
                                key={p.id}
                                onClick={() => {
                                  setMcpPopoverOpen(false);
                                  onOpenPlugin(p.id, ok ? 'mcp' : 'accounts');
                                }}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  padding: '5px 7px',
                                  borderRadius: 8,
                                  fontSize: 12,
                                  color: 'var(--md-sys-color-on-surface)',
                                  textAlign: 'left'
                                }}
                                className="plugin-quick-prompt-row"
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                                  <span
                                    style={{
                                      width: 7,
                                      height: 7,
                                      borderRadius: '50%',
                                      background: ok ? 'var(--ag-status-ok-fg)' : warn ? 'var(--ag-status-warn-fg)' : 'var(--md-sys-color-outline)'
                                    }}
                                  />
                                  {p.name}
                                </span>
                                <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                                  {ok
                                    ? p.toolCount
                                      ? `${p.toolCount} tools`
                                      : 'Live in Chat'
                                    : p.runtimeStatus === 'needs_auth'
                                      ? 'Needs Auth'
                                      : p.runtimeStatus === 'error'
                                        ? 'Error'
                                        : p.runtimeStatus === 'cli_only'
                                          ? 'CLI Only'
                                          : p.runtimeStatus === 'saved_not_loaded'
                                            ? 'Waiting for engine'
                                            : p.runtimeStatus === 'disabled'
                                              ? 'Disabled'
                                              : 'Off'}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </div>
                )}

                <button
                  className="m3-chip"
                  style={{ height: 27, border: 'none', background: 'transparent', fontSize: 11.5, padding: '0 7px' }}
                  onClick={() => {
                    const order: PermissionPreset[] = ['auto', 'turbo', 'review'];
                    const next = order[(order.indexOf(permissionPreset) + 1) % order.length];
                    onChangePermissionPreset(next);
                  }}
                  title="Click to cycle Permission Mode: Auto / Turbo / Request Review"
                >
                  <Shield size={12} />
                  <span>{permLabel}</span>
                </button>

                <button
                  data-testid="chat-mic-btn"
                  onClick={toggleMic}
                  className="m3-icon-btn"
                  style={{
                    width: 28,
                    height: 28,
                    color: micState === 'listening' ? 'var(--md-sys-color-error)' : undefined
                  }}
                  title={
                    micState === 'listening'
                      ? `Listening ${micSeconds}s (${voiceLanguage}) — click to stop`
                      : `Voice dictation (${voiceLanguage})`
                  }
                >
                  {micState === 'listening' ? <MicOff size={14} className="pulse-dot" /> : <Mic size={14} />}
                </button>

                <button
                  className="m3-icon-btn"
                  style={{
                    width: 28,
                    height: 28,
                    color: voiceReadAloud ? 'var(--md-sys-color-primary)' : undefined
                  }}
                  onClick={onToggleVoiceReadAloud}
                  title={voiceReadAloud ? 'Read AI replies aloud: ON' : 'Read AI replies aloud: OFF'}
                >
                  {voiceReadAloud ? <Volume2 size={14} /> : <VolumeX size={14} />}
                </button>

                {isBusy ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {(draftText.trim() || pendingAttachments.length > 0) && onQueueMessage && (
                      <button
                        className="m3-chip"
                        style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                        onClick={() => onQueueMessage(draftText)}
                        title="Send into active run / queue next"
                      >
                        Queue
                      </button>
                    )}
                    <button
                      className="m3-btn"
                      style={{
                        background: 'var(--md-sys-color-error)',
                        color: 'var(--md-sys-color-on-error)',
                        height: 30,
                        width: 30,
                        padding: 0,
                        borderRadius: '50%'
                      }}
                      onClick={onInterrupt}
                      title="Stop generation"
                    >
                      <Square size={12} />
                    </button>
                  </div>
                ) : (
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{
                      height: 30,
                      width: 30,
                      padding: 0,
                      borderRadius: '50%',
                      justifyContent: 'center'
                    }}
                    disabled={!draftText.trim() && pendingAttachments.length === 0}
                    onClick={submitCurrentDraft}
                    title="Send message"
                  >
                    <Send size={13} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <ImageLightboxModal
        open={lightboxState.open}
        images={lightboxState.images}
        initialIndex={lightboxState.index}
        filePreview={lightboxState.filePreview}
        onClose={() => setLightboxState((prev) => ({ ...prev, open: false, filePreview: null }))}
        onOpenInWorkbench={onOpenImageInRightPanel}
      />
    </main>
  );
};
