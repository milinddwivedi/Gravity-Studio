import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowDown,
  AtSign,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  GitFork,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  PanelLeft,
  PanelRight,
  Pencil,
  Quote,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Slash,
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
  CustomAgent,
  EffortLevel,
  FileNode,
  IntelligenceMode,
  ModelInfo,
  OrchestrationStatus,
  PermissionPreset,
  PermissionRequest,
  PlanApprovalRequest,
  ProjectItem,
  QuickPrompt,
  SessionMessage,
  SideAgentRecord,
  SkillItem,
  VerificationResult
} from '../types';

export interface SlashCommandItem {
  cmd: string;
  label: string;
  desc: string;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  { cmd: '/plan', label: 'Plan & Build Mode', desc: 'Switch to 2-Model Plan → Build → Review with Plan Approval ON' },
  { cmd: '/team', label: 'Max Accuracy Team', desc: 'Parallel Researcher + Critic + Planner + Builder + Reviewer' },
  { cmd: '/fast', label: 'Fast Mode', desc: 'Single-model quick answers (great for tiny edits)' },
  { cmd: '/grill', label: 'Interview Me (/grill)', desc: 'Hard-gated read-only interview: asks 3-5 questions before any edits' },
  { cmd: '/browser', label: 'Browser Visual QA', desc: 'Open live page with Playwright & analyze screenshot' },
  { cmd: '/review', label: 'Independent Code Review', desc: 'Ask an independent reviewer model to check this project' },
  { cmd: '/enhance', label: 'Enhance Gravity Studio', desc: 'Upgrade this app itself in Spiral Loop mode' },
  { cmd: '/skills', label: 'Open Skills Library', desc: 'Browse & attach Antigravity, Plugin, and custom skills' }
];

interface ChatCanvasProps {
  project: ProjectItem | null;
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
  verification: VerificationResult | null;
  planApproval: PlanApprovalRequest | null;
  onRespondPlanApproval: (approved: boolean, feedback?: string) => void;
  isBusy: boolean;
  failoverBanner: string | null;
  onSend: (text: string) => void;
  onInterrupt: () => void;
  quickPrompts: QuickPrompt[];
  skills: SkillItem[];
  attachedSkillIds: string[];
  onToggleSkill: (slug: string) => void;
  pendingAttachment: { dataUrl: string; label: string } | null;
  onClearAttachment: () => void;
  onPickImage: (dataUrl: string, label: string) => void;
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
  onOpenFileInRightPanel?: (relPath: string) => void;
  sideAgents?: SideAgentRecord[];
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
  queuedMessages?: Array<{ id: string; text: string }>;
  onQueueMessage?: (text: string) => void;
  onRemoveQueued?: (id: string) => void;
  onEditQueued?: (id: string) => void;
  onSendQueuedNow?: (id: string) => void;
  onRetryWithCloud?: (promptText: string) => void;
  loadingSession?: boolean;
  onOpenLocalModels?: () => void;
  onOpenSettings?: () => void;
  onSwitchToLocalModel?: () => void;
}

function detectBrokenAgentReply(text: string): { isBroken: boolean; reason?: string; toolName?: string } {
  const raw = String(text || '');
  let trimmed = raw.trim();
  if (!trimmed) return { isBroken: false };
  const fenced = trimmed.match(/^```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```$/);
  if (fenced) trimmed = fenced[1].trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed);
        const hasName = typeof parsed.name === 'string' && parsed.name.trim().length > 0;
        const hasArgs =
          (parsed.arguments !== undefined && (typeof parsed.arguments === 'object' || typeof parsed.arguments === 'string')) ||
          (parsed.parameters !== undefined && (typeof parsed.parameters === 'object' || typeof parsed.parameters === 'string'));
        const allowed = keys.every((k) => k === 'name' || k === 'arguments' || k === 'parameters' || k === 'id' || k === 'type');
        if (hasName && hasArgs && allowed) {
          return { isBroken: true, reason: 'tool_json', toolName: parsed.name };
        }
      }
    } catch {}
  }

  const codeBlockRe = /```(?:json|JSON)?\s*\r?\n([\s\S]*?)\r?\n```/g;
  let match: RegExpExecArray | null;
  while ((match = codeBlockRe.exec(raw)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof parsed.name === 'string' &&
        /^(read|edit|write|bash|grep|glob|ls|list|patch|shell|run|webfetch)$/i.test(parsed.name.trim()) &&
        (parsed.arguments !== undefined || parsed.parameters !== undefined)
      ) {
        return { isBroken: true, reason: 'embedded_tool_json', toolName: parsed.name };
      }
    } catch {}
  }

  if (
    /\bas an ai(?:\s+language)?\s+model\b[\s\S]{0,180}\b(?:don't|do not|cannot|can't|unable to)\s+(?:have\s+)?(?:direct\s+)?access\s+to\s+(?:your\s+)?(?:codebase|files|repository|local|filesystem|computer|project)\b/i.test(
      raw
    )
  ) {
    return { isBroken: true, reason: 'false_refusal' };
  }

  return { isBroken: false };
}

type RenderMessage = SessionMessage & {
  _collapsedRetries?: number;
  _groupedErrors?: SessionMessage[];
};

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

function formatConciseErrorLine(m: SessionMessage): string {
  const modelName = m.model ? `${m.model.providerID}/${m.model.id}` : 'model';
  const raw = m.error || m.metadata?.error;
  if (!raw) return `${modelName}: unknown error`;
  if (typeof raw === 'string') return `${modelName}: ${raw.slice(0, 140)}`;
  const msg = raw.message || raw.type || JSON.stringify(raw);
  return `${modelName}: ${String(msg).slice(0, 140)}`;
}

function collapseVisibleMessages(raw: SessionMessage[]): RenderMessage[] {
  const result: RenderMessage[] = [];
  for (const m of raw) {
    if (m.type !== 'user' && m.type !== 'assistant') continue;

    if (m.type === 'user') {
      if (m.metadata?.isFailoverRetry) continue;
      const norm = (m.metadata?.displayPrompt || m.text || '').trim();
      const prev = result[result.length - 1];
      if (prev && prev.type === 'user') {
        const prevNorm = (prev.metadata?.displayPrompt || prev.text || '').trim();
        if (norm && norm === prevNorm) {
          prev._collapsedRetries = (prev._collapsedRetries || 1) + 1;
          continue;
        }
      }
      result.push({ ...m });
      continue;
    }

    const parts = Array.isArray(m.content) ? m.content : [];
    const hasReason = parts.some((p) => p.type === 'reasoning' && p.text && p.text.trim());
    const hasTool = parts.some((p) => p.type === 'tool');
    const hasText = parts.some((p) => p.type === 'text' && p.text && p.text.trim());
    if (!hasReason && !hasTool && !hasText && !m.error && !m.metadata?.error) {
      continue;
    }

    if (isErrorOnlyAssistant(m)) {
      const prev = result[result.length - 1];
      if (prev && prev.type === 'assistant' && prev._groupedErrors) {
        prev._groupedErrors.push(m);
      } else {
        result.push({ ...m, _groupedErrors: [m] });
      }
      continue;
    }

    result.push({ ...m });
  }
  return result;
}

const CodeBlock: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement | null>(null);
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
        setTimeout(() => setCopied(false), 1500);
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
  pendingAttachment,
  onClearAttachment,
  onPickImage,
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
  sideAgents = [],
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
  onSwitchToLocalModel
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);

  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [slashMenuLocalOpen, setSlashMenuLocalOpen] = useState(false);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [selectedSlashIdx, setSelectedSlashIdx] = useState(0);
  const [selectedMentionIdx, setSelectedMentionIdx] = useState(0);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [expandedReason, setExpandedReason] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [planFeedback, setPlanFeedback] = useState('');
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [busySeconds, setBusySeconds] = useState(0);
  const [composerDragOver, setComposerDragOver] = useState(false);
  const [orchDetailsOpen, setOrchDetailsOpen] = useState(false);
  const [expandedSkipped, setExpandedSkipped] = useState<Record<string, boolean>>({});
  const [expandedErrorTech, setExpandedErrorTech] = useState<Record<string, boolean>>({});
  const userScrolledUpRef = useRef(false);

  // Voice Dictation State
  const [micState, setMicState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [micError, setMicError] = useState<string | null>(null);
  const [micSeconds, setMicSeconds] = useState(0);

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
        e.preventDefault();
        setChatSearchOpen((v) => !v);
      } else if (e.key === 'Escape' && chatSearchOpen) {
        setChatSearchOpen(false);
        setChatSearchQuery('');
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [chatSearchOpen]);

  useEffect(() => {
    if (scrollRef.current && !userScrolledUpRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, isBusy, orchestration?.stage, planApproval?.runId]);

  useEffect(() => {
    if (micState !== 'listening') {
      setMicSeconds(0);
      return;
    }
    const t = setInterval(() => setMicSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [micState]);

  // Load workspace files for @ mentions
  useEffect(() => {
    if (!project?.path) return;
    window.gravityAPI
      .listFiles(project.path)
      .then((nodes: FileNode[]) => {
        setWorkspaceFiles(flattenFileNodes(nodes || [], project.path));
      })
      .catch(() => setWorkspaceFiles([]));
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

  const handleDraftChange = (val: string) => {
    onChangeDraft(val);
    if (val === '/') {
      setSlashOpen(true);
      setMentionMenuOpen(false);
    } else if (!val.startsWith('/') && slashMenuLocalOpen) {
      setSlashOpen(false);
    }

    const atMatch = val.match(/(?:^|\s)@([^\s@]*)$/);
    if (atMatch) {
      setMentionQuery(atMatch[1].toLowerCase());
      setMentionMenuOpen(true);
    } else {
      setMentionMenuOpen(false);
    }
  };

  const insertMention = (relPath: string) => {
    const replaced = draftText.replace(/@([^\s@]*)$/, `@${relPath} `);
    onChangeDraft(replaced);
    setMentionMenuOpen(false);
    textareaRef.current?.focus();
  };

  const toggleMic = () => {
    setMicError(null);
    if (micState === 'listening') {
      setMicState('transcribing');
      try {
        recognitionRef.current?.stop?.();
      } catch {}
      setTimeout(() => setMicState('idle'), 300);
      return;
    }

    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setMicError('Voice dictation is not supported in this runtime.');
      return;
    }

    try {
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
              ? 'Speech service needs internet connection right now (offline Whisper planned in Milestone 4).'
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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      if (slashOpen) setSlashOpen(false);
      if (mentionMenuOpen) setMentionMenuOpen(false);
      if (skillMenuOpen) setSkillMenuOpen(false);
      return;
    }

    if (mentionMenuOpen && matchingFiles.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedMentionIdx((i) => (i + 1) % matchingFiles.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedMentionIdx((i) => (i - 1 + matchingFiles.length) % matchingFiles.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        insertMention(matchingFiles[Math.min(selectedMentionIdx, matchingFiles.length - 1)]);
        return;
      }
    }

    if (slashOpen && matchingCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedSlashIdx((i) => (i + 1) % matchingCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedSlashIdx((i) => (i - 1 + matchingCommands.length) % matchingCommands.length);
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
      if (draftText.trim() || pendingAttachment) {
        const trimmed = draftText.trim();
        if (isBusy) {
          if (trimmed && onQueueMessage) {
            setSlashOpen(false);
            setMentionMenuOpen(false);
            onQueueMessage(draftText);
          }
          return;
        }
        if (SLASH_COMMANDS.some((c) => c.cmd === trimmed)) {
          setSlashOpen(false);
          onChangeDraft('');
          onExecuteSlashCommand(trimmed);
          return;
        }
        setSlashOpen(false);
        setMentionMenuOpen(false);
        userScrolledUpRef.current = false;
        onSend(draftText);
      }
    }
  };

  const readDroppedOrPastedImage = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onPickImage(reader.result, file.name || 'pasted-image.png');
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (imgItem) {
      const f = imgItem.getAsFile();
      if (f) {
        e.preventDefault();
        readDroppedOrPastedImage(f);
      }
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onPickImage(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const copyMessageText = (id: string, text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedMsgId(id);
        setTimeout(() => setCopiedMsgId(null), 1400);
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

  const slashFilter = draftText.startsWith('/') ? draftText.toLowerCase() : '/';
  const matchingCommands = SLASH_COMMANDS.filter(
    (c) =>
      slashFilter === '/' ||
      c.cmd.includes(slashFilter) ||
      c.label.toLowerCase().includes(slashFilter.slice(1))
  );
  const matchingFiles = workspaceFiles
    .filter((f) => !mentionQuery || f.toLowerCase().includes(mentionQuery))
    .slice(0, 12);

  return (
    <main className="center-stage">
      {/* Antigravity Sleek Top Toolbar */}
      <header
        style={{
          minHeight: 54,
          flexShrink: 0,
          padding: '8px 16px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          background: 'var(--md-sys-color-surface-container-lowest)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* Intelligence Mode Pill Switcher */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              background: 'var(--md-sys-color-surface-container)',
              border: '1px solid var(--md-sys-color-outline-variant)',
              padding: 2,
              borderRadius: 9999
            }}
          >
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
                  onClick={() => onChangeIntelligenceMode(id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    height: 28,
                    padding: '0 9px',
                    borderRadius: 9999,
                    border: 'none',
                    fontSize: 11.5,
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    background: active ? 'var(--md-sys-color-primary)' : 'transparent',
                    color: active ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface-variant)'
                  }}
                >
                  <Icon size={12} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Effort Dial */}
          <select
            aria-label="Effort Level"
            title="Effort level controls research depth, plan critique, and verification rounds"
            className="m3-chip"
            style={{ height: 30, padding: '0 8px' }}
            value={effortLevel}
            onChange={(e) => onChangeEffortLevel(e.target.value as EffortLevel)}
          >
            <option value="quick">Effort: Quick</option>
            <option value="standard">Effort: Standard</option>
            <option value="deep">Effort: Deep</option>
          </select>

          {/* Permission Preset */}
          <select
            aria-label="Permission Preset"
            title="Review: pause for plan & permissions | Auto: balanced | Turbo: auto-run safe edits"
            className="m3-chip"
            style={{ height: 30, padding: '0 8px' }}
            value={permissionPreset}
            onChange={(e) => onChangePermissionPreset(e.target.value as PermissionPreset)}
          >
            <option value="review">Mode: Request Review</option>
            <option value="auto">Mode: Auto</option>
            <option value="turbo">Mode: Turbo</option>
          </select>

          <button
            className="m3-chip"
            style={{ height: 30, borderRadius: 9999 }}
            onClick={onOpenAgents}
            title={
              activeAgent.id === 'auto'
                ? 'Auto Router automatically selects the best specialist for each prompt (Click to change)'
                : `Active Agent: ${activeAgent.name} (Click to switch or enable Auto)`
            }
          >
            <Bot size={13} color="var(--md-sys-color-primary)" />
            <span>
              {activeAgent.id === 'auto'
                ? orchestration?.autoRoutedAgent && isBusy
                  ? `Auto → ${orchestration.autoRoutedAgent.name}`
                  : 'Auto (Smart)'
                : activeAgent.name}
            </span>
          </button>

          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 30, padding: '0 10px', fontSize: 12 }}
            onClick={onOpenModelPicker}
            title="Choose AI Model (Ctrl+K)"
          >
            <span>
              {intelligenceMode === 'fast'
                ? selectedModel?.name || 'DeepSeek V4.1'
                : 'Models'}
            </span>
            <ChevronDown size={13} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {onToggleLeftSidebar && (
            <button
              className="m3-icon-btn"
              style={{ width: 28, height: 28, color: leftCollapsed ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={onToggleLeftSidebar}
              title="Toggle Left Sidebar (Ctrl+Shift+B)"
            >
              <PanelLeft size={14} />
            </button>
          )}
          <button
            className={`m3-icon-btn ${chatSearchOpen ? 'active' : ''}`}
            style={{ width: 28, height: 28 }}
            onClick={() => setChatSearchOpen((v) => !v)}
            title="Search inside this chat (Ctrl+F)"
          >
            <Search size={14} />
          </button>
          {intelligenceMode !== 'fast' && permissionPreset === 'auto' && (
            <button
              className={`m3-chip ${requirePlanApproval ? 'active' : ''}`}
              style={{ height: 28, fontSize: 11.5, borderRadius: 9999, padding: '0 10px' }}
              onClick={onTogglePlanApproval}
              title="Pause to let you approve the plan before editing files"
            >
              <ShieldCheck size={12} />
              <span>{requirePlanApproval ? 'Approve: ON' : 'Auto-Run'}</span>
            </button>
          )}

          <button
            className={`m3-chip ${autoFailover ? 'active' : ''}`}
            style={{ height: 28, fontSize: 11.5, borderRadius: 9999, padding: '0 10px' }}
            onClick={onToggleFailover}
            title="Automatically switches to another free model if one gets busy"
          >
            <Zap size={12} />
            <span>Failover</span>
          </button>

          {visibleMessages.length > 0 && (
            <button
              className="m3-btn m3-btn-text"
              style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
              onClick={onExportChat}
              title="Export conversation to Markdown"
            >
              <Download size={13} />
              Export
            </button>
          )}
          {onToggleTerminal && (
            <button
              className="m3-icon-btn"
              style={{ width: 28, height: 28, color: terminalOpen ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={onToggleTerminal}
              title="Toggle Terminal (Ctrl+`)"
            >
              <Terminal size={14} />
            </button>
          )}
          {onToggleRightPanel && (
            <button
              className="m3-icon-btn"
              style={{ width: 28, height: 28, color: rightCollapsed ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={onToggleRightPanel}
              title="Toggle Right Panel"
            >
              <PanelRight size={14} />
            </button>
          )}
        </div>
      </header>

      {/* In-Chat Search Bar */}
      {chatSearchOpen && (
        <div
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
            className="m3-input"
            style={{ height: 28, fontSize: 12, maxWidth: 320, borderRadius: 9999 }}
            placeholder="Find text in this conversation..."
            autoFocus
            value={chatSearchQuery}
            onChange={(e) => setChatSearchQuery(e.target.value)}
          />
          {chatSearchQuery.trim() && (
            <span style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {visibleMessages.filter((m) => {
                const body = m.type === 'user'
                  ? m.metadata?.displayPrompt || m.text || ''
                  : (m.content || []).map((p) => p.text || '').join(' ');
                return body.toLowerCase().includes(chatSearchQuery.toLowerCase());
              }).length} match(es)
            </span>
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

      {/* Auto-Failover / Info Banner */}
      {failoverBanner && (
        <div
          style={{
            padding: '7px 16px',
            background: 'var(--md-sys-color-secondary-container)',
            color: 'var(--md-sys-color-on-secondary-container)',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Zap size={14} />
            <span>{failoverBanner}</span>
          </div>
          {onDismissFailover && (
            <button className="m3-icon-btn" style={{ width: 22, height: 22 }} onClick={onDismissFailover}>
              <X size={12} />
            </button>
          )}
        </div>
      )}

      {/* Background Session / Project Loading Indicator */}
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

      {/* Messages Area (Editorial Antigravity Reading Column) */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          const far = distFromBottom > 160;
          userScrolledUpRef.current = far;
          setShowJumpLatest(far);
        }}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '22px 24px',
          position: 'relative'
        }}
      >
        <div
          style={{
            maxWidth: 820,
            width: '100%',
            minHeight: '100%',
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 18
          }}
        >
        {visibleMessages.length === 0 ? (
          <div style={{ margin: 'auto', maxWidth: 650, textAlign: 'center', padding: '24px 16px' }}>
            <div
              style={{
                width: 56,
                height: 56,
                margin: '0 auto 14px',
                borderRadius: 18,
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Sparkles size={26} />
            </div>
            <h1
              style={{
                fontFamily: 'var(--md-font-display)',
                fontSize: 24,
                fontWeight: 600,
                margin: '0 0 8px'
              }}
            >
              What shall we build next?
            </h1>
            <p
              style={{
                margin: '0 0 20px',
                fontSize: 13.5,
                lineHeight: 1.55,
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            >
              Working in <strong>{project?.name}</strong> with{' '}
              <strong>
                {intelligenceMode === 'council'
                  ? 'Max Accuracy Team'
                  : intelligenceMode === 'orchestrated'
                    ? '2-Model Plan → Build → Verification → Full-Diff Review'
                    : activeAgent.name}
              </strong>
              . Type <code>@</code> to reference files or <code>/</code> for workflows.
            </p>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 10,
                textAlign: 'left'
              }}
            >
              {[
                {
                  title: 'Build with Verification Gate',
                  desc: 'Plan → Build → real typecheck/build → Full-Diff Review',
                  prompt: 'Review this project and propose the top improvement, then build and verify it cleanly.'
                },
                {
                  title: 'Interview Me First (/grill)',
                  desc: 'Hard-gated questions before touching any code',
                  prompt: '/grill'
                },
                {
                  title: 'Test a Web Page Visually',
                  desc: 'Open a URL with Playwright & analyze layout & console errors',
                  prompt: 'Use Playwright browser tools to inspect http://localhost:5173 (or the current page) and report any UI or console issues.'
                },
                {
                  title: 'Enhance Gravity Studio',
                  desc: 'Add a new button, panel, or feature to this app itself',
                  prompt: 'Propose 3 high-impact, easy-to-use Material Design 3 improvements for Gravity Studio and ask which one I want to build first.'
                }
              ].map((card) => (
                <button
                  key={card.title}
                  onClick={() =>
                    card.prompt.startsWith('/')
                      ? onExecuteSlashCommand(card.prompt)
                      : onSend(card.prompt)
                  }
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
              const display = msg.metadata?.displayPrompt || msg.text || '';
              const isSearchHit =
                chatSearchQuery.trim() &&
                display.toLowerCase().includes(chatSearchQuery.toLowerCase());
              return (
                <div
                  key={msg.id}
                  data-testid="chat-user-message"
                  className="ag-hover-reveal-target"
                  style={{ alignSelf: 'flex-end', maxWidth: '76%', position: 'relative' }}
                >
                  <div
                    style={{
                      background: 'var(--md-sys-color-primary-container)',
                      color: 'var(--md-sys-color-on-primary-container)',
                      border: isSearchHit
                        ? '2px solid var(--md-sys-color-primary)'
                        : '1px solid var(--md-sys-color-outline-variant)',
                      padding: '10px 15px',
                      borderRadius: '18px 18px 6px 18px',
                      fontSize: 13.5,
                      lineHeight: 1.55,
                      boxShadow: 'var(--md-elevation-1)'
                    }}
                  >
                    {msg.metadata?.screenshotPreview && (
                      <img
                        src={msg.metadata.screenshotPreview}
                        alt="Attached screenshot"
                        style={{
                          maxWidth: 280,
                          borderRadius: 10,
                          marginBottom: 8,
                          display: 'block',
                          border: '1px solid var(--md-sys-color-outline-variant)'
                        }}
                      />
                    )}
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
                      gap: 4,
                      marginTop: 4,
                      height: 26
                    }}
                  >
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => copyMessageText(msg.id, display)}
                    >
                      <Copy size={11} /> {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => {
                        onChangeDraft(display);
                        textareaRef.current?.focus();
                      }}
                    >
                      <Pencil size={11} /> Edit &amp; Resend
                    </button>
                  </div>
                </div>
              );
            }

            if (msg._groupedErrors && msg._groupedErrors.length > 0) {
              const errs = msg._groupedErrors;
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
                      className="m3-chip"
                      style={{ alignSelf: 'flex-start', height: 25, fontSize: 11, borderRadius: 9999 }}
                      onClick={() => setExpandedSkipped((p) => ({ ...p, [msg.id]: !p[msg.id] }))}
                    >
                      {openSkip ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      Skipped {errs.length} unavailable model attempt{errs.length > 1 ? 's' : ''}
                    </button>
                    {openSkip && (
                      <div
                        style={{
                          padding: '8px 12px',
                          borderRadius: 10,
                          background: 'var(--md-sys-color-surface-container)',
                          fontSize: 11.5,
                          fontFamily: 'var(--md-font-mono)',
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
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
                          onSwitchToLocalModel();
                          const lastUser = [...visibleMessages]
                            .slice(0, msgIdx)
                            .reverse()
                            .find((u) => u.type === 'user');
                          if (lastUser) onSend(lastUser.metadata?.displayPrompt || lastUser.text || '');
                        }}
                      >
                        Use Local PC Model
                      </button>
                    )}
                    {summary.kind !== 'aborted' && onOpenLocalModels && (
                      <button
                        className="m3-btn m3-btn-tonal"
                        style={{ height: 29, fontSize: 11.5, padding: '0 12px' }}
                        onClick={onOpenLocalModels}
                      >
                        <Download size={12} /> Download Bigger Local Model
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
                      disabled={isBusy}
                      onClick={() => {
                        const lastUser = [...visibleMessages]
                          .slice(0, msgIdx)
                          .reverse()
                          .find((u) => u.type === 'user');
                        if (lastUser) {
                          const p = lastUser.metadata?.displayPrompt || lastUser.text || '';
                          (onRetryWithCloud || onSend)(p);
                        }
                      }}
                    >
                      <RotateCcw size={11} /> Retry
                    </button>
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
            const reasonParts = parts.filter((p) => p.type === 'reasoning' && p.text);
            const toolParts = parts.filter((p) => p.type === 'tool');
            const textParts = parts.filter((p) => p.type === 'text' && p.text);
            const combinedText = textParts.map((p) => p.text).join('\n\n');
            const isThinkingExpanded = Boolean(expandedReason[msg.id]);

            return (
              <div
                key={msg.id}
                className="ag-assistant-turn ag-hover-reveal-target"
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 8,
                    fontSize: 11.5,
                    color: 'var(--md-sys-color-on-surface-variant)',
                    flexWrap: 'wrap'
                  }}
                >
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 7,
                      background: 'var(--md-sys-color-primary-container)',
                      color: 'var(--md-sys-color-on-primary-container)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Sparkles size={12} />
                  </div>
                  <span style={{ fontWeight: 600, color: 'var(--md-sys-color-on-surface)' }}>
                    {msg.metadata?.agentName || 'Gravity AI'}
                  </span>
                  {msg.metadata?.autoRoutedReason && (
                    <span
                      style={{
                        fontSize: 10.5,
                        padding: '1px 7px',
                        borderRadius: 9999,
                        background: 'var(--md-sys-color-surface-container)',
                        border: '1px solid var(--md-sys-color-outline-variant)'
                      }}
                    >
                      Auto · {msg.metadata.autoRoutedReason}
                    </span>
                  )}
                  <span style={{ opacity: 0.8 }}>
                    {msg.model ? `${msg.model.providerID}/${msg.model.id}` : ''}
                  </span>
                  {msg.time?.completed && (
                    <span style={{ opacity: 0.65, fontSize: 11 }}>
                      · {new Date(msg.time.completed).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                  {!msg.time?.completed && <span className="pulse-dot">· Working...</span>}
                </div>

                {reasonParts.length > 0 && (
                  <div style={{ marginBottom: 10 }}>
                    <button
                      className="m3-chip"
                      style={{ height: 25, fontSize: 11, borderRadius: 9999 }}
                      onClick={() =>
                        setExpandedReason((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                    >
                      {isThinkingExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      Thought process
                    </button>
                    {isThinkingExpanded && (
                      <div
                        style={{
                          marginTop: 6,
                          padding: '8px 12px',
                          borderLeft: '2px solid var(--md-sys-color-outline-variant)',
                          marginLeft: 6,
                          fontSize: 12,
                          whiteSpace: 'pre-wrap',
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        {reasonParts.map((r) => r.text).join('\n')}
                      </div>
                    )}
                  </div>
                )}

                {toolParts.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 10 }}>
                    {toolParts.map((t, idx) => {
                      const toolKey = `${msg.id}-${t.id || idx}`;
                      const isToolOpen = Boolean(expandedTools[toolKey]);
                      const targetPath = t.state?.input?.path || t.state?.input?.filePath || t.state?.input?.pattern;
                      const label = targetPath
                        ? `${t.name || 'tool'}: ${String(targetPath).split(/[\\/]/).slice(-2).join('/')}`
                        : t.name || 'tool';
                      return (
                        <div key={toolKey} className="ag-tool-card">
                          <button
                            onClick={() =>
                              setExpandedTools((prev) => ({ ...prev, [toolKey]: !prev[toolKey] }))
                            }
                            style={{
                              width: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '5px 10px',
                              border: 'none',
                              background: 'transparent',
                              cursor: 'pointer',
                              fontSize: 11.5,
                              color: 'var(--md-sys-color-on-surface-variant)',
                              textAlign: 'left'
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <Wrench size={11} color="var(--md-sys-color-primary)" />
                              <span style={{ fontWeight: 500, color: 'var(--md-sys-color-on-surface)' }}>
                                {label}
                              </span>
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <span>{t.state?.status || 'done'}</span>
                              {isToolOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            </span>
                          </button>
                          {isToolOpen && (
                            <div
                              style={{
                                padding: '6px 10px',
                                borderTop: '1px solid var(--md-sys-color-outline-variant)',
                                fontFamily: 'var(--md-font-mono)',
                                fontSize: 11,
                                whiteSpace: 'pre-wrap',
                                maxHeight: 160,
                                overflowY: 'auto',
                                color: 'var(--md-sys-color-on-surface-variant)'
                              }}
                            >
                              {JSON.stringify(t.state?.input || t.state || {}, null, 2)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {(() => {
                  const brokenCheck =
                    toolParts.length === 0 && combinedText ? detectBrokenAgentReply(combinedText) : { isBroken: false };
                  if (brokenCheck.isBroken) {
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
                          <span>
                            {brokenCheck.reason === 'false_refusal' ? (
                              <>
                                <strong>{msg.model?.id || 'Fallback model'}</strong> answered like a plain text chatbot without using workspace tools.
                              </>
                            ) : (
                              <>
                                <strong>{msg.model?.id || 'Fallback model'}</strong> printed raw tool JSON (<code>{brokenCheck.toolName}</code>) instead of executing it.
                              </>
                            )}
                          </span>
                          <button
                            className="m3-btn m3-btn-tonal"
                            style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                            disabled={isBusy}
                            onClick={() => {
                              const lastUser = [...visibleMessages].reverse().find((m) => m.type === 'user');
                              const prompt = lastUser?.metadata?.displayPrompt || lastUser?.text || '';
                              if (prompt) {
                                (onRetryWithCloud || onSend)(prompt);
                              }
                            }}
                          >
                            <RotateCcw size={12} /> Retry with Cloud Model
                          </button>
                        </div>
                        <pre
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
                      </div>
                    );
                  }
                  if (combinedText) {
                    return (
                      <div className="md-prose">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
                            code: ({ children, className }) => {
                              const raw = String(children || '').trim();
                              const looksLikeFile =
                                !className &&
                                onOpenFileInRightPanel &&
                                /\.(tsx?|jsx?|cjs|mjs|css|json|md)$/i.test(raw) &&
                                !raw.includes(' ');
                              if (looksLikeFile) {
                                return (
                                  <code
                                    onClick={() => onOpenFileInRightPanel(raw)}
                                    style={{
                                      cursor: 'pointer',
                                      color: 'var(--md-sys-color-primary)',
                                      textDecoration: 'underline',
                                      textDecorationStyle: 'dotted'
                                    }}
                                    title={`Open ${raw} in Files panel`}
                                  >
                                    {children}
                                  </code>
                                );
                              }
                              return <code className={className}>{children}</code>;
                            }
                          }}
                        >
                          {combinedText}
                        </ReactMarkdown>
                      </div>
                    );
                  }
                  return (
                    <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {msg.error ? `Error: ${JSON.stringify(msg.error)}` : 'Working on your request...'}
                    </div>
                  );
                })()}

                <div
                  className={combinedText ? 'ag-hover-reveal-actions' : undefined}
                  style={{
                    display: 'flex',
                    gap: 4,
                    marginTop: 6,
                    height: 26,
                    alignItems: 'center',
                    opacity: combinedText ? undefined : 0,
                    pointerEvents: combinedText ? undefined : 'none'
                  }}
                >
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px', borderRadius: 9999 }}
                    onClick={() => copyMessageText(msg.id, combinedText)}
                  >
                    <Copy size={11} /> {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px', borderRadius: 9999 }}
                    onClick={() => quoteMessageText(combinedText)}
                  >
                    <Quote size={11} /> Quote
                  </button>
                  {'speechSynthesis' in window && (
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px', borderRadius: 9999 }}
                      onClick={() => {
                        window.speechSynthesis.cancel();
                        const u = new SpeechSynthesisUtterance(combinedText.slice(0, 700));
                        u.lang = voiceLanguage;
                        window.speechSynthesis.speak(u);
                      }}
                    >
                      <Volume2 size={11} /> Read
                    </button>
                  )}
                  {onForkFromMessage && (
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px', borderRadius: 9999 }}
                      onClick={() => onForkFromMessage(combinedText)}
                    >
                      <GitFork size={11} /> Fork
                    </button>
                  )}
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px', borderRadius: 9999 }}
                    onClick={() => {
                      const lastUser = [...visibleMessages].reverse().find((m) => m.type === 'user');
                      if (lastUser) onSend(lastUser.metadata?.displayPrompt || lastUser.text || '');
                    }}
                  >
                    <RotateCcw size={11} /> Retry
                  </button>
                </div>
              </div>
            );
          })
        )}

        {/* Live Antigravity-Style Collapsible Progress Block */}
        {isBusy && (
          <div
            className="m3-card"
            data-testid="live-orchestration-card"
            style={{
              padding: '10px 14px',
              background: 'var(--md-sys-color-surface-container-low)',
              borderRadius: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              minWidth: 0,
              overflow: 'hidden'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minWidth: 0 }}>
              <button
                onClick={() => setOrchDetailsOpen((v) => !v)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  minWidth: 0,
                  flex: 1,
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'inherit',
                  textAlign: 'left'
                }}
              >
                <Loader2 size={14} className="pulse-dot" color="var(--md-sys-color-primary)" style={{ flexShrink: 0 }} />
                <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {orchestration?.focusText || 'Working on your request...'}
                </span>
                {orchestration?.autoRoutedAgent && (
                  <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', flexShrink: 0 }}>
                    · {orchestration.autoRoutedAgent.name}
                  </span>
                )}
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span style={{ fontSize: 11.5, fontFamily: 'var(--md-font-mono)', color: 'var(--md-sys-color-on-surface-variant)' }}>
                  {Math.floor(busySeconds / 60)}:{String(busySeconds % 60).padStart(2, '0')}
                </span>
                {(orchestration?.steps?.length || 0) > 0 && (
                  <button
                    className="m3-chip"
                    style={{ height: 22, fontSize: 10.5, padding: '0 8px', borderRadius: 9999 }}
                    onClick={() => setOrchDetailsOpen((v) => !v)}
                  >
                    {orchDetailsOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                    Steps
                  </button>
                )}
              </div>
            </div>

            {orchDetailsOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, borderTop: '1px solid var(--md-sys-color-outline-variant)' }}>
                {orchestration?.steps && orchestration.steps.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {orchestration.steps.map((s) => (
                      <div
                        key={s.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 11.5,
                          color:
                            s.status === 'in_progress'
                              ? 'var(--md-sys-color-primary)'
                              : 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          {s.status === 'done' ? (
                            <CheckCircle2 size={12} color="var(--md-sys-color-tertiary)" />
                          ) : s.status === 'in_progress' ? (
                            <Loader2 size={12} className="pulse-dot" />
                          ) : (
                            <Circle size={12} />
                          )}
                          <span>{s.title}</span>
                        </span>
                        <span style={{ fontSize: 10.5, opacity: 0.75 }}>{s.model.split('/').pop()}</span>
                      </div>
                    ))}
                  </div>
                )}

                {sideAgents.filter((sa) => sa.status === 'running').length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>Helpers running:</span>
                    {sideAgents
                      .filter((sa) => sa.status === 'running')
                      .map((sa) => (
                        <button
                          key={sa.id}
                          className="m3-chip"
                          style={{ height: 22, fontSize: 10.5, padding: '0 8px', borderRadius: 9999 }}
                          onClick={onOpenTeamPanel}
                        >
                          <Loader2 size={10} className="pulse-dot" /> {sa.agentName}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Auto-Check Result Card (only shown when actual build/test checks exist) */}
        {verification && verification.checks.length > 0 && visibleMessages.length > 0 && (
          <div
            className="m3-card"
            style={{
              padding: '10px 14px',
              background: verification.ok
                ? 'var(--md-sys-color-tertiary-container)'
                : 'var(--md-sys-color-error-container)',
              color: verification.ok
                ? 'var(--md-sys-color-on-tertiary-container)'
                : 'var(--md-sys-color-on-error-container)',
              fontSize: 12.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={16} />
              <strong>Auto-Check (Build &amp; Tests):</strong>
              <span>{verification.summary}</span>
            </div>
            {verification.gitDiff?.isGit && (
              <span style={{ fontSize: 11.5 }}>
                {verification.gitDiff.changedFiles.length} file(s) changed
              </span>
            )}
          </div>
        )}

        {/* Interactive Plan Approval Gate */}
        {planApproval && (
          <div
            className="m3-card"
            style={{
              padding: 16,
              border: '2px solid var(--md-sys-color-primary)',
              background: 'var(--md-sys-color-surface-container-low)'
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={17} color="var(--md-sys-color-primary)" />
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
              />
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 34 }}
                onClick={() => {
                  onRespondPlanApproval(true, planFeedback);
                  setPlanFeedback('');
                }}
              >
                Approve &amp; Build
              </button>
              <button
                className="m3-btn m3-btn-outlined"
                style={{ height: 34 }}
                onClick={() => {
                  onRespondPlanApproval(false);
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
              <button
                className="m3-btn m3-btn-outlined"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => onReplyPermission(perm.id, 'always')}
              >
                Always
              </button>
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

      {/* Exact Antigravity Curved Dynamic Composer */}
      <div style={{ padding: '6px 20px 14px', flexShrink: 0, position: 'relative' }}>
        <div style={{ maxWidth: 820, width: '100%', margin: '0 auto', position: 'relative' }}>
        {/* @ File Mention Menu */}
        {mentionMenuOpen && matchingFiles.length > 0 && (
          <div
            className="m3-card"
            style={{
              position: 'absolute',
              bottom: '100%',
              left: 20,
              marginBottom: 6,
              width: 340,
              maxHeight: 220,
              overflowY: 'auto',
              padding: 6,
              zIndex: 65,
              boxShadow: 'var(--md-elevation-3)'
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', color: 'var(--md-sys-color-primary)' }}>
              Reference Workspace File (@)
            </div>
            {matchingFiles.map((f, idx) => (
              <button
                key={f}
                onMouseEnter={() => setSelectedMentionIdx(idx)}
                onClick={() => insertMention(f)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '6px 8px',
                  borderRadius: 8,
                  border: 'none',
                  background:
                    idx === selectedMentionIdx ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontFamily: 'var(--md-font-mono)'
                }}
              >
                @{f}
              </button>
            ))}
          </div>
        )}

        {/* Slash Command Menu */}
        {slashOpen && (
          <div
            className="m3-card"
            style={{
              position: 'absolute',
              bottom: '100%',
              left: 20,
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
                Antigravity-Style Workflows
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

        {/* Custom Quick Prompt Chips */}
        {quickPrompts.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflowX: 'auto', paddingBottom: 7 }}>
            {quickPrompts.map((qp) => (
              <button
                key={qp.id}
                className="m3-chip"
                style={{ height: 26, fontSize: 11.5, borderRadius: 9999 }}
                onClick={() => onChangeDraft(qp.prompt)}
                title={qp.prompt}
              >
                {qp.label}
              </button>
            ))}
          </div>
        )}

        {micError && (
          <div
            style={{
              marginBottom: 6,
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

        {queuedMessages.length > 0 && (
          <div
            data-testid="queued-message-bar"
            style={{
              marginBottom: 8,
              padding: '6px 10px',
              borderRadius: 12,
              background: 'var(--md-sys-color-surface-container)',
              border: '1px solid var(--md-sys-color-outline-variant)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-sys-color-primary)' }}>
              Queued next ({queuedMessages.length}) — sends automatically when AI finishes
            </div>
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
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {q.text}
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
          </div>
        )}

        <div
          className={`ag-composer-box ${composerDragOver ? 'ag-drop-target' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setComposerDragOver(true);
          }}
          onDragLeave={() => setComposerDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setComposerDragOver(false);
            const files = Array.from(e.dataTransfer?.files || []);
            const img = files.find((f) => f.type.startsWith('image/'));
            if (img) {
              readDroppedOrPastedImage(img);
            } else if (files[0]) {
              onChangeDraft(`${draftText}${draftText.trim() ? ' ' : ''}@${files[0].name} `);
            }
          }}
        >
          {(pendingAttachment || attachedSkillIds.length > 0) && (
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {pendingAttachment && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 10px',
                    borderRadius: 10,
                    background: 'var(--md-sys-color-surface-container-lowest)',
                    fontSize: 12
                  }}
                >
                  <img
                    src={pendingAttachment.dataUrl}
                    alt="Preview"
                    style={{ width: 22, height: 22, borderRadius: 4, objectFit: 'cover' }}
                  />
                  <span>{pendingAttachment.label}</span>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 20, height: 20 }}
                    onClick={onClearAttachment}
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              {attachedSkillIds.map((slug) => (
                <button
                  key={slug}
                  className="m3-chip active"
                  style={{ height: 26, fontSize: 11 }}
                  onClick={() => onToggleSkill(slug)}
                >
                  <Wrench size={11} />
                  {slug}
                  <X size={11} />
                </button>
              ))}
            </div>
          )}

          {/* Auto-Expanding Dynamic Textarea */}
          <textarea
            ref={textareaRef}
            data-testid="chat-composer"
            rows={1}
            value={draftText}
            onChange={(e) => handleDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={`Ask anything, type "@" for files, "/" for workflows, or paste a screenshot...`}
            style={{
              width: '100%',
              minHeight: 44,
              maxHeight: 220,
              border: 'none',
              background: 'transparent',
              color: 'var(--md-sys-color-on-surface)',
              fontFamily: 'var(--md-font-sans)',
              fontSize: 14,
              resize: 'none',
              outline: 'none',
              lineHeight: 1.5,
              padding: '4px 2px'
            }}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 6,
              position: 'relative',
              gap: 8,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleImageUpload}
              />
              <button
                className="m3-chip"
                style={{ height: 29, borderRadius: 9999 }}
                onClick={() => setSlashOpen(!slashOpen)}
                title="Open workflow slash commands (/)"
              >
                <Slash size={12} />
                Commands
              </button>

              <button
                className="m3-chip"
                style={{ height: 29, borderRadius: 9999 }}
                onClick={() => {
                  onChangeDraft(draftText + '@');
                  setMentionMenuOpen(true);
                  setMentionQuery('');
                  textareaRef.current?.focus();
                }}
                title="Mention a workspace file (@)"
              >
                <AtSign size={12} />
                File
              </button>

              <button
                className="m3-chip"
                style={{ height: 29, borderRadius: 9999 }}
                onClick={() => fileInputRef.current?.click()}
                title="Attach an image or screenshot"
              >
                <ImagePlus size={13} />
                Image
              </button>

              <button
                className="m3-chip"
                style={{ height: 29, borderRadius: 9999 }}
                onClick={() => setSkillMenuOpen((v) => !v)}
                title="Pin specific skills (auto-matching is also ON)"
              >
                <Wrench size={13} />
                Skills ({attachedSkillIds.length})
              </button>

              {skillMenuOpen && (
                <div
                  className="m3-card"
                  style={{
                    position: 'absolute',
                    bottom: 40,
                    left: 160,
                    width: 300,
                    maxHeight: 240,
                    overflowY: 'auto',
                    padding: 8,
                    zIndex: 50,
                    boxShadow: 'var(--md-elevation-3)'
                  }}
                >
                  <div style={{ fontSize: 11.5, fontWeight: 600, padding: '4px 6px' }}>
                    Pin Skills for Next Message ({skills.length} available)
                  </div>
                  {skills.slice(0, 30).map((sk) => {
                    const active = attachedSkillIds.includes(sk.slug);
                    return (
                      <button
                        key={sk.id}
                        onClick={() => onToggleSkill(sk.slug)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '7px 8px',
                          borderRadius: 10,
                          border: 'none',
                          background: active
                            ? 'var(--md-sys-color-secondary-container)'
                            : 'transparent',
                          color: 'var(--md-sys-color-on-surface)',
                          cursor: 'pointer',
                          fontSize: 12
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>
                          {sk.name}{' '}
                          <span style={{ fontSize: 10, opacity: 0.7 }}>({sk.sourceLabel})</span>
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.78 }}>{sk.description}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Voice Dictation + TTS + Send */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <select
                aria-label="Dictation language"
                className="m3-chip"
                style={{ height: 29, padding: '0 6px', fontSize: 11, borderRadius: 9999 }}
                value={voiceLanguage}
                onChange={(e) => onChangeVoiceLanguage(e.target.value)}
              >
                <option value="en-US">EN-US</option>
                <option value="en-IN">EN-IN</option>
                <option value="hi-IN">HI-IN</option>
                <option value="es-ES">ES-ES</option>
              </select>

              <button
                data-testid="chat-mic-btn"
                onClick={toggleMic}
                className="m3-chip"
                style={{
                  height: 30,
                  borderRadius: 9999,
                  background:
                    micState === 'listening'
                      ? 'var(--md-sys-color-error-container)'
                      : undefined,
                  color:
                    micState === 'listening'
                      ? 'var(--md-sys-color-on-error-container)'
                      : undefined
                }}
                title="Voice dictation into composer"
              >
                {micState === 'listening' ? (
                  <>
                    <MicOff size={13} className="pulse-dot" />
                    <span>Listening {micSeconds}s</span>
                  </>
                ) : (
                  <>
                    <Mic size={13} />
                    <span>{micState === 'transcribing' ? 'Transcribing...' : 'Mic'}</span>
                  </>
                )}
              </button>

              <button
                className="m3-icon-btn"
                style={{
                  width: 30,
                  height: 30,
                  color: voiceReadAloud ? 'var(--md-sys-color-primary)' : undefined
                }}
                onClick={onToggleVoiceReadAloud}
                title={voiceReadAloud ? 'Read AI replies aloud: ON' : 'Read AI replies aloud: OFF'}
              >
                {voiceReadAloud ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </button>

              {draftText.trim().length > 0 && (
                <>
                  <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    ~{Math.max(1, Math.ceil(draftText.length / 4))} tok
                  </span>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 24, height: 24 }}
                    onClick={() => onChangeDraft('')}
                    title="Clear draft"
                  >
                    <X size={12} />
                  </button>
                </>
              )}
              {isBusy ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {draftText.trim() && onQueueMessage && (
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 36, padding: '0 12px' }}
                      onClick={() => onQueueMessage(draftText)}
                      title="Queue message to run right after current response"
                    >
                      <Send size={13} />
                      Queue
                    </button>
                  )}
                  <button
                    className="m3-btn"
                    style={{
                      background: 'var(--md-sys-color-error)',
                      color: 'var(--md-sys-color-on-error)',
                      height: 36,
                      padding: '0 16px'
                    }}
                    onClick={onInterrupt}
                  >
                    <Square size={14} />
                    Stop
                  </button>
                </div>
              ) : (
                <button
                  className="m3-btn m3-btn-filled"
                  disabled={!draftText.trim() && !pendingAttachment}
                  onClick={() => {
                    userScrolledUpRef.current = false;
                    onSend(draftText);
                  }}
                >
                  <Send size={14} />
                  Send
                </button>
              )}
            </div>
          </div>
        </div>
        </div>
      </div>
    </main>
  );
};
