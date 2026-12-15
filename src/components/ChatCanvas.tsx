import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  ImagePlus,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  Users,
  Wrench,
  X,
  Zap
} from 'lucide-react';
import type {
  CustomAgent,
  IntelligenceMode,
  ModelInfo,
  OrchestrationStatus,
  PermissionRequest,
  PlanApprovalRequest,
  ProjectItem,
  QuickPrompt,
  SessionMessage,
  SkillItem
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
  { cmd: '/grill', label: 'Interview Me (/grill)', desc: 'Ask 3-5 quick design questions before coding' },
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
  requirePlanApproval: boolean;
  onTogglePlanApproval: () => void;
  autoFailover: boolean;
  onToggleFailover: () => void;
  onOpenModelPicker: () => void;
  messages: SessionMessage[];
  permissions: PermissionRequest[];
  onReplyPermission: (requestId: string, decision: 'once' | 'always' | 'reject') => void;
  orchestration: OrchestrationStatus | null;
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
}

const CodeBlock: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement | null>(null);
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
      <pre ref={preRef}>{children}</pre>
    </div>
  );
};

export const ChatCanvas: React.FC<ChatCanvasProps> = ({
  project,
  activeAgent,
  selectedModel,
  intelligenceMode,
  onChangeIntelligenceMode,
  requirePlanApproval,
  onTogglePlanApproval,
  autoFailover,
  onToggleFailover,
  onOpenModelPicker,
  messages,
  permissions,
  onReplyPermission,
  orchestration,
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
  onChangeSlashMenuExternal
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [slashMenuLocalOpen, setSlashMenuLocalOpen] = useState(false);
  const [expandedReason, setExpandedReason] = useState<Record<string, boolean>>({});
  const [planFeedback, setPlanFeedback] = useState('');

  const slashOpen = Boolean(slashMenuExternalOpen || slashMenuLocalOpen);
  const setSlashOpen = (val: boolean) => {
    setSlashMenuLocalOpen(val);
    onChangeSlashMenuExternal?.(val);
  };

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, isBusy, orchestration?.stage, planApproval?.runId]);

  const visibleMessages = messages.filter(
    (m) => m.type === 'user' || m.type === 'assistant'
  );

  const handleDraftChange = (val: string) => {
    onChangeDraft(val);
    if (val === '/') {
      setSlashOpen(true);
    } else if (!val.startsWith('/') && slashMenuLocalOpen) {
      setSlashOpen(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && slashOpen) {
      setSlashOpen(false);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isBusy && (draftText.trim() || pendingAttachment)) {
        const trimmed = draftText.trim();
        if (SLASH_COMMANDS.some((c) => c.cmd === trimmed)) {
          setSlashOpen(false);
          onChangeDraft('');
          onExecuteSlashCommand(trimmed);
          return;
        }
        setSlashOpen(false);
        onSend(draftText);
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

  const slashFilter = draftText.startsWith('/') ? draftText.toLowerCase() : '/';
  const matchingCommands = SLASH_COMMANDS.filter(
    (c) => slashFilter === '/' || c.cmd.includes(slashFilter) || c.label.toLowerCase().includes(slashFilter.slice(1))
  );

  return (
    <main className="center-stage">
      {/* Clean Expressive M3 Header */}
      <header
        style={{
          minHeight: 58,
          flexShrink: 0,
          padding: '8px 14px',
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
              padding: 3,
              borderRadius: 9999,
              flexShrink: 0
            }}
            title="Choose speed vs. multi-model Neon-level accuracy"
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

          <button
            className="m3-chip"
            style={{ height: 30, flexShrink: 0 }}
            onClick={onOpenAgents}
            title="Switch AI Persona / Agent"
          >
            <Bot size={13} color="var(--md-sys-color-primary)" />
            <span>{activeAgent.name}</span>
          </button>

          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 30, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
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

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          {intelligenceMode !== 'fast' && (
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
        </div>
      </header>

      {/* Auto-Failover Banner */}
      {failoverBanner && (
        <div
          style={{
            padding: '7px 16px',
            background: 'var(--md-sys-color-secondary-container)',
            color: 'var(--md-sys-color-on-secondary-container)',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          <Zap size={14} />
          <span>{failoverBanner}</span>
        </div>
      )}

      {/* Live Orchestration Focus Strip */}
      {isBusy && orchestration && (
        <div
          style={{
            padding: '8px 16px',
            background: 'var(--md-sys-color-surface-container-low)',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            <Loader2 size={14} className="pulse-dot" color="var(--md-sys-color-primary)" />
            <span style={{ fontWeight: 600 }}>{orchestration.focusText}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {orchestration.steps.map((s) => (
              <span
                key={s.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 11,
                  padding: '2px 8px',
                  borderRadius: 9999,
                  background:
                    s.status === 'in_progress'
                      ? 'var(--md-sys-color-primary-container)'
                      : 'var(--md-sys-color-surface-container)',
                  color:
                    s.status === 'in_progress'
                      ? 'var(--md-sys-color-on-primary-container)'
                      : 'var(--md-sys-color-on-surface-variant)'
                }}
              >
                {s.status === 'done' ? (
                  <CheckCircle2 size={11} color="var(--md-sys-color-tertiary)" />
                ) : s.status === 'in_progress' ? (
                  <Loader2 size={11} className="pulse-dot" />
                ) : (
                  <Circle size={11} />
                )}
                {s.title}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '20px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14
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
                  ? 'Max Accuracy Team (Research + Plan + Build + Review)'
                  : intelligenceMode === 'orchestrated'
                    ? '2-Model Plan → Build → Review'
                    : activeAgent.name}
              </strong>
              . Antigravity &amp; plugin skills activate automatically as you chat.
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
                  title: 'Build with High Accuracy',
                  desc: 'Plan with SubQ Savant, build with DeepSeek, review with MiMo',
                  prompt: 'Review this project and propose the top improvement, then build it cleanly.'
                },
                {
                  title: 'Interview Me First (/grill)',
                  desc: 'Ask 4 quick questions before coding so it matches my vision',
                  prompt: '/grill'
                },
                {
                  title: 'Test a Web Page Visually',
                  desc: 'Open a URL with Playwright & analyze layout & UX',
                  prompt: 'Use Playwright browser tools to inspect http://localhost:5173 (or the current page) and tell me how the UI looks.'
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
          visibleMessages.map((msg) => {
            if (msg.type === 'user') {
              const display = msg.metadata?.displayPrompt || msg.text || '';
              const activeSk = msg.metadata?.activeSkills || [];
              return (
                <div
                  key={msg.id}
                  style={{
                    alignSelf: 'flex-end',
                    maxWidth: '78%',
                    background: 'var(--md-sys-color-primary-container)',
                    color: 'var(--md-sys-color-on-primary-container)',
                    padding: '11px 16px',
                    borderRadius: '20px 20px 6px 20px',
                    fontSize: 14,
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
                  {activeSk.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                      {activeSk.map((sk) => (
                        <span
                          key={sk.slug}
                          style={{
                            fontSize: 10.5,
                            padding: '2px 7px',
                            borderRadius: 9999,
                            background: 'var(--md-sys-color-surface-container-lowest)',
                            color: 'var(--md-sys-color-on-surface)'
                          }}
                        >
                          {sk.autoMatched ? 'Auto Skill: ' : 'Skill: '}
                          {sk.name}
                        </span>
                      ))}
                    </div>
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
                className="m3-card"
                style={{
                  alignSelf: 'flex-start',
                  maxWidth: '88%',
                  padding: '14px 18px',
                  borderRadius: '20px 20px 20px 6px'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 8,
                    fontSize: 11.5,
                    color: 'var(--md-sys-color-on-surface-variant)'
                  }}
                >
                  <Sparkles size={13} color="var(--md-sys-color-primary)" />
                  <span style={{ fontWeight: 600 }}>
                    {msg.model ? `${msg.model.providerID}/${msg.model.id}` : 'Gravity AI'}
                  </span>
                  {!msg.time?.completed && <span className="pulse-dot">· Working...</span>}
                </div>

                {reasonParts.length > 0 && (
                  <div style={{ marginBottom: 10 }}>
                    <button
                      className="m3-chip"
                      style={{ height: 26, fontSize: 11 }}
                      onClick={() =>
                        setExpandedReason((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                    >
                      {isThinkingExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      Thought Process
                    </button>
                    {isThinkingExpanded && (
                      <div
                        style={{
                          marginTop: 6,
                          padding: '8px 12px',
                          borderRadius: 10,
                          background: 'var(--md-sys-color-surface-container)',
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
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    {toolParts.map((t, idx) => (
                      <span
                        key={t.id || idx}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 9px',
                          borderRadius: 9999,
                          fontSize: 11,
                          background: 'var(--md-sys-color-surface-container)',
                          color: 'var(--md-sys-color-on-surface-variant)',
                          border: '1px solid var(--md-sys-color-outline-variant)'
                        }}
                      >
                        <Wrench size={11} />
                        {t.name || 'tool'} {t.state?.status ? `(${t.state.status})` : ''}
                      </span>
                    ))}
                  </div>
                )}

                {combinedText ? (
                  <div className="md-prose">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>
                      }}
                    >
                      {combinedText}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {msg.error ? `Error: ${JSON.stringify(msg.error)}` : 'Working on your request...'}
                  </div>
                )}
              </div>
            );
          })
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

      {/* Expressive Material 3 Composer */}
      <div style={{ padding: '10px 20px 16px', flexShrink: 0, position: 'relative' }}>
        {/* Slash Command Menu */}
        {slashOpen && (
          <div
            className="m3-card"
            style={{
              position: 'absolute',
              bottom: 130,
              left: 20,
              width: 380,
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
            {matchingCommands.map((item) => (
              <button
                key={item.cmd}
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
                  background: 'transparent',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflowX: 'auto', paddingBottom: 8 }}>
            {quickPrompts.map((qp) => (
              <button
                key={qp.id}
                className="m3-chip"
                style={{ height: 27, fontSize: 11.5, borderRadius: 9999 }}
                onClick={() => onChangeDraft(qp.prompt)}
                title={qp.prompt}
              >
                {qp.label}
              </button>
            ))}
          </div>
        )}

        <div
          style={{
            background: 'var(--md-sys-color-surface-container-high)',
            borderRadius: 24,
            padding: '10px 14px',
            border: '1px solid var(--md-sys-color-outline-variant)',
            boxShadow: 'var(--md-elevation-1)'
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

          <textarea
            rows={2}
            value={draftText}
            onChange={(e) => handleDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Ask anything or type "/" for workflows (${
              intelligenceMode === 'council'
                ? 'Max Accuracy Team'
                : intelligenceMode === 'orchestrated'
                  ? 'Plan → Build → Review'
                  : 'Fast Mode'
            })...`}
            style={{
              width: '100%',
              border: 'none',
              background: 'transparent',
              color: 'var(--md-sys-color-on-surface)',
              fontFamily: 'var(--md-font-sans)',
              fontSize: 14,
              resize: 'none',
              outline: 'none',
              lineHeight: 1.5
            }}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 6,
              position: 'relative'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleImageUpload}
              />
              <button
                className="m3-chip"
                style={{ height: 30, borderRadius: 9999 }}
                onClick={() => setSlashOpen(!slashOpen)}
                title="Open workflow slash commands"
              >
                <Slash size={13} />
                Commands
              </button>

              <button
                className="m3-chip"
                style={{ height: 30, borderRadius: 9999 }}
                onClick={() => fileInputRef.current?.click()}
                title="Attach an image or screenshot"
              >
                <ImagePlus size={14} />
                Image
              </button>

              <button
                className="m3-chip"
                style={{ height: 30, borderRadius: 9999 }}
                onClick={() => setSkillMenuOpen((v) => !v)}
                title="Pin specific skills (auto-matching is also ON)"
              >
                <Wrench size={14} />
                Skills ({attachedSkillIds.length})
              </button>

              {skillMenuOpen && (
                <div
                  className="m3-card"
                  style={{
                    position: 'absolute',
                    bottom: 42,
                    left: 165,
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

            {isBusy ? (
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
            ) : (
              <button
                className="m3-btn m3-btn-filled"
                disabled={!draftText.trim() && !pendingAttachment}
                onClick={() => onSend(draftText)}
              >
                <Send size={14} />
                Send
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
