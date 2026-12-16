import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileDiff,
  FileText,
  FolderOpen,
  FolderTree,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  MoreVertical,
  NotebookPen,
  Palette,
  PanelLeft,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Square,
  Terminal as TerminalIcon,
  Users,
  X
} from 'lucide-react';
import { BrowserPanel } from './BrowserPanel';
import { CustomizePanel } from './CustomizePanel';
import { FilesPanel } from './FilesPanel';
import { NotepadPanel } from './NotepadPanel';
import { PlanArtifactsPanel } from './PlanArtifactsPanel';
import { SideAgentsPanel } from './SideAgentsPanel';
import type {
  ArtifactItem,
  BackgroundTaskEntry,
  BrowserCapture,
  CustomAgent,
  FileNode,
  NoteItem,
  OrchestrationStatus,
  ProjectBrowserState,
  ProjectNotesState,
  SessionMessage,
  SideAgentRecord,
  StudioSettings,
  VerificationResult,
  WorkbenchTab
} from '../types';

export interface ParsedDiffFile {
  path: string;
  additions: number;
  deletions: number;
  lines: string[];
}

export function parseUnifiedGitDiff(rawDiff: string): ParsedDiffFile[] {
  const raw = String(rawDiff || '');
  if (!raw.trim()) return [];
  const chunks = raw.split(/^diff --git /m).filter(Boolean);
  const parsed: ParsedDiffFile[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const header = lines[0] || '';
    const bMatch = header.match(/\sb\/(.+)$/);
    const aMatch = header.match(/^a\/(\S+)/);
    const filePath = (bMatch?.[1] || aMatch?.[1] || 'unknown-file').trim();
    let additions = 0;
    let deletions = 0;
    const bodyLines: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('+++') || l.startsWith('---') || l.startsWith('index ') || l.startsWith('new file') || l.startsWith('deleted file')) {
        continue;
      }
      if (l.startsWith('+')) additions++;
      else if (l.startsWith('-')) deletions++;
      bodyLines.push(l);
    }
    parsed.push({ path: filePath, additions, deletions, lines: bodyLines });
  }
  return parsed;
}

function getFileTint(filename: string): string {
  if (/\.(ts|tsx)$/i.test(filename)) return '#1a73e8';
  if (/\.(js|jsx|cjs|mjs)$/i.test(filename)) return '#d97706';
  if (/\.(css|scss)$/i.test(filename)) return '#7c3aed';
  if (/\.json$/i.test(filename)) return '#16a34a';
  if (/\.md$/i.test(filename)) return '#0891b2';
  if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(filename)) return '#db2777';
  return 'var(--md-sys-color-on-surface-variant)';
}

function resolveAbsPath(projectPath: string, relOrAbs: string): string {
  const clean = relOrAbs.trim().replace(/^@/, '');
  if (/^[A-Za-z]:[\\/]/.test(clean) || clean.startsWith('/')) return clean;
  if (!projectPath) return clean;
  const sep = projectPath.includes('\\') ? '\\' : '/';
  const norm = clean.replace(/[\\/]+/g, sep);
  return `${projectPath}${projectPath.endsWith(sep) ? '' : sep}${norm}`;
}

interface RightWorkbenchPanelProps {
  projectPath: string;
  projectName: string;
  sessionID: string | null;
  tabs: WorkbenchTab[];
  activeTabId: string;
  maximized: boolean;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onOpenNewTabLauncher: () => void;
  onToggleMaximize: () => void;
  onClosePanel: () => void;
  onOpenTab: (tab: WorkbenchTab) => void;
  onOpenFileTab: (relPath: string, startLine?: number, endLine?: number) => void;
  onOpenReviewTab: () => void;
  onOpenTaskTab: (taskId: string) => void;
  onOpenSideQuestionTab: (quote?: string) => void;
  onOpenBrowserUrl: (url: string) => void;
  onOpenPluginsView: () => void;
  workspaceFiles: string[];
  changedFilesCount: number;
  backgroundTasks: BackgroundTaskEntry[];
  onInsertMention: (relPath: string) => void;
  onInsertImageRegionComment: (label: string, dataUrl: string, regionText: string, comment: string) => void;
  onInsertTextToChat: (text: string) => void;
  onNotify: (msg: string, kind?: 'success' | 'info' | 'error') => void;
  // Terminal live stream & control
  terminalOutput: string;
  terminalRunning: boolean;
  terminalLastExit?: { exitCode: number; durationMs: number } | null;
  onRunTerminalCommand: (cmd: string) => void;
  onKillTerminalCommand: () => void;
  onClearTerminalOutput?: () => void;
  // Side question session integration
  sideAgents: SideAgentRecord[];
  customAgents: CustomAgent[];
  onSpawnSideQuestionAgent: (question: string, initialQuote?: string) => Promise<SideAgentRecord | null>;
  onMessageSideAgent: (sideAgentId: string, text: string) => Promise<void>;
  onSpawnSideAgent: (agent: CustomAgent, taskText: string, useWorktree?: boolean) => void;
  onClearSideAgents: () => void;
  onSendReportToChat: (sa: SideAgentRecord) => void;
  // Embedded standard panel props
  orchestration: OrchestrationStatus | null;
  isBusy: boolean;
  onClearOrchestration: () => void;
  verification: VerificationResult | null;
  onRunVerificationNow: () => void;
  verifyingNow: boolean;
  artifacts: ArtifactItem[];
  onDeleteArtifact: (id: string) => void;
  onSendArtifactToChat: (art: ArtifactItem) => void;
  notesState: ProjectNotesState;
  onUpdateNotes: (next: ProjectNotesState) => void;
  onSendNoteToChat: (note: NoteItem) => void;
  browserState: ProjectBrowserState;
  onUpdateBrowserState: (next: ProjectBrowserState) => void;
  onAnalyzeCapture: (capture: BrowserCapture) => void;
  onRunBrowserAgent: (goal: string, currentUrl: string, consoleErrors: string[]) => void;
  customBookmarks: Array<{ label: string; url: string }>;
  onAddCustomBookmark: (bm: { label: string; url: string }) => void;
  onRemoveCustomBookmark: (url: string) => void;
  settings: StudioSettings;
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  onStartSelfEnhance: (promptText?: string) => void;
  activeMessages?: SessionMessage[];
}

export const RightWorkbenchPanel: React.FC<RightWorkbenchPanelProps> = (props) => {
  const {
    projectPath,
    projectName,
    sessionID,
    tabs,
    activeTabId,
    maximized,
    onSelectTab,
    onCloseTab,
    onOpenNewTabLauncher,
    onToggleMaximize,
    onClosePanel,
    onOpenFileTab,
    onOpenReviewTab,
    onOpenTaskTab,
    onOpenSideQuestionTab,
    onOpenBrowserUrl,
    onOpenPluginsView,
    workspaceFiles,
    changedFilesCount,
    backgroundTasks,
    onInsertMention,
    onInsertImageRegionComment,
    onInsertTextToChat,
    onNotify,
    terminalOutput,
    terminalRunning,
    terminalLastExit,
    onRunTerminalCommand,
    onKillTerminalCommand,
    onClearTerminalOutput,
    sideAgents,
    customAgents,
    onSpawnSideQuestionAgent,
    onMessageSideAgent,
    onSpawnSideAgent,
    onClearSideAgents,
    onSendReportToChat,
    orchestration,
    isBusy,
    onClearOrchestration,
    verification,
    onRunVerificationNow,
    verifyingNow,
    artifacts,
    onDeleteArtifact,
    onSendArtifactToChat,
    notesState,
    onUpdateNotes,
    onSendNoteToChat,
    browserState,
    onUpdateBrowserState,
    onAnalyzeCapture,
    onRunBrowserAgent,
    customBookmarks,
    onAddCustomBookmark,
    onRemoveCustomBookmark,
    settings,
    onUpdateSettings,
    onStartSelfEnhance
  } = props;

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0] || {
    id: 'tab-team',
    kind: 'team',
    title: 'Team'
  };

  // Launcher state
  const [launcherQuery, setLauncherQuery] = useState('');

  // Review tab state
  const [reviewDiffFiles, setReviewDiffFiles] = useState<ParsedDiffFile[]>([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewFilter, setReviewFilter] = useState('');
  const [collapsedDiffFiles, setCollapsedDiffFiles] = useState<Record<string, boolean>>({});
  const [allDiffsCollapsed, setAllDiffsCollapsed] = useState(false);

  // File tab state
  const [fileContent, setFileContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileEditMode, setFileEditMode] = useState(false);
  const [fileDirty, setFileDirty] = useState(false);
  const [fileViewMode, setFileViewMode] = useState<'code' | 'diff'>('code');
  const [showInlineTree, setShowInlineTree] = useState(false);
  const [inlineTree, setInlineTree] = useState<FileNode[]>([]);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [perFileDiff, setPerFileDiff] = useState<ParsedDiffFile | null>(null);
  const codeLinesRef = useRef<HTMLDivElement | null>(null);

  // Image tab state
  const [resolvedImgUrl, setResolvedImgUrl] = useState<string>('');
  const [imgDragStart, setImgDragStart] = useState<{ x: number; y: number } | null>(null);
  const [imgRegion, setImgRegion] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [imgComment, setImgComment] = useState('');
  const imgContainerRef = useRef<HTMLDivElement | null>(null);

  // Terminal quick-input + command history state
  const [termInput, setTermInput] = useState('');
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistIdx, setTermHistIdx] = useState(-1);
  const termPreRef = useRef<HTMLPreElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);

  // Side Question state
  const [sqInput, setSqInput] = useState('');
  const [sqSending, setSqSending] = useState(false);
  const [sqError, setSqError] = useState<string | null>(null);
  const [sqCopied, setSqCopied] = useState(false);
  const [sqLinkedAgentId, setSqLinkedAgentId] = useState<Record<string, string>>({});

  useEffect(() => {
    const activeEl = tabsScrollRef.current?.querySelector('[aria-selected="true"]') as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }, [activeTabId, tabs.length]);

  useEffect(() => {
    if (activeTab.kind === 'terminal' && termPreRef.current) {
      termPreRef.current.scrollTop = termPreRef.current.scrollHeight;
    }
  }, [terminalOutput, activeTab.kind]);

  // Load Review Diff when activeTab.kind === 'review'
  const loadReviewDiff = async () => {
    if (!projectPath) return;
    setReviewLoading(true);
    try {
      const res = await window.gravityAPI.getFullGitDiff(projectPath);
      const parsed = parseUnifiedGitDiff(res?.fullDiff || '');
      if (parsed.length === 0 && Array.isArray(res?.changedFiles) && res.changedFiles.length > 0) {
        setReviewDiffFiles(
          res.changedFiles.map((f: string) => ({
            path: f,
            additions: 0,
            deletions: 0,
            lines: ['(Modified or untracked workspace file — click Open File to inspect)']
          }))
        );
      } else {
        setReviewDiffFiles(parsed);
      }
    } catch {
      setReviewDiffFiles([]);
    } finally {
      setReviewLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab.kind === 'review') {
      loadReviewDiff();
    }
  }, [activeTab.kind, activeTab.id, projectPath, isBusy]);

  // Load File Viewer content when activeTab.kind === 'file'
  const loadFileTabContent = async (filePath?: string) => {
    if (!filePath) return;
    const abs = resolveAbsPath(projectPath, filePath);
    setFileLoading(true);
    setFileError(null);
    setFileEditMode(false);
    setFileDirty(false);
    try {
      const content = await window.gravityAPI.readFile(abs);
      setFileContent(typeof content === 'string' ? content : '');
      // Check if git diff exists for this file
      if (projectPath) {
        const diffRes = await window.gravityAPI.getFullGitDiff(projectPath).catch(() => null);
        const parsed = parseUnifiedGitDiff(diffRes?.fullDiff || '');
        const normRel = filePath.replace(/\\/g, '/').replace(/^@/, '');
        const match = parsed.find((d) => normRel.endsWith(d.path) || d.path.endsWith(normRel));
        setPerFileDiff(match || null);
      }
    } catch (err: any) {
      setFileError(err?.message || 'File not found or binary');
      setFileContent('');
    } finally {
      setFileLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab.kind === 'file' && activeTab.filePath) {
      loadFileTabContent(activeTab.filePath);
      setFileViewMode('code');
      setFileMenuOpen(false);
    }
  }, [activeTab.kind, activeTab.id, activeTab.filePath, projectPath]);

  useEffect(() => {
    if (activeTab.kind === 'file' && activeTab.startLine && codeLinesRef.current) {
      const targetEl = codeLinesRef.current.querySelector(`[data-line="${activeTab.startLine}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }, [activeTab.kind, activeTab.startLine, fileContent, fileViewMode]);

  useEffect(() => {
    if (showInlineTree && projectPath && inlineTree.length === 0) {
      window.gravityAPI.listFiles(projectPath).then((nodes: FileNode[]) => setInlineTree(nodes || [])).catch(() => {});
    }
  }, [showInlineTree, projectPath]);

  // Load Image Preview
  useEffect(() => {
    if (activeTab.kind !== 'image') return;
    setImgRegion(null);
    setImgComment('');
    if (activeTab.imageDataUrl) {
      setResolvedImgUrl(activeTab.imageDataUrl);
      return;
    }
    if (activeTab.filePath) {
      const abs = resolveAbsPath(projectPath, activeTab.filePath);
      window.gravityAPI
        .readImageDataUrl?.(abs)
        .then((res: any) => {
          if (res?.dataUrl) setResolvedImgUrl(res.dataUrl);
          else setResolvedImgUrl('');
        })
        .catch(() => setResolvedImgUrl(''));
    }
  }, [activeTab.kind, activeTab.id, activeTab.imageDataUrl, activeTab.filePath, projectPath]);

  const handleSaveFile = async () => {
    if (!activeTab.filePath) return;
    const abs = resolveAbsPath(projectPath, activeTab.filePath);
    try {
      await window.gravityAPI.writeFile({ filePath: abs, content: fileContent });
      setFileDirty(false);
      onNotify(`Saved ${activeTab.title}`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Could not save file', 'error');
    }
  };

  const tabIcon = (tab: WorkbenchTab) => {
    switch (tab.kind) {
      case 'review': return <FileDiff size={12} color="var(--md-sys-color-primary)" />;
      case 'file': return <FileCode2 size={12} style={{ color: getFileTint(tab.filePath || tab.title) }} />;
      case 'image': return <ImageIcon size={12} color="#db2777" />;
      case 'task': return <TerminalIcon size={12} color="var(--md-sys-color-primary)" />;
      case 'side-question': return <MessageSquarePlus size={12} color="var(--md-sys-color-primary)" />;
      case 'browser': return <Globe size={12} />;
      case 'terminal': return <TerminalIcon size={12} />;
      case 'team': return <Users size={12} />;
      case 'plan': return <FileText size={12} />;
      case 'notepad': return <NotebookPen size={12} />;
      case 'files': return <FolderTree size={12} />;
      case 'customize': return <Palette size={12} />;
      case 'launcher':
      default:
        return <Plus size={12} />;
    }
  };

  const sideQuestionsList = useMemo(
    () =>
      sideAgents.filter(
        (sa) => sa.role === 'Side Question' || String(sa.agentName || '').startsWith('Side Question')
      ),
    [sideAgents]
  );

  const activeSideQuestionId =
    activeTab.sideAgentId || sqLinkedAgentId[activeTab.id] || '';
  const activeSideAgent = sideAgents.find((sa) => sa.id === activeSideQuestionId) || null;

  const activeTask = backgroundTasks.find((t) => t.id === activeTab.taskId) || null;

  const filteredLauncherFiles = useMemo(() => {
    const q = launcherQuery.trim().toLowerCase();
    if (!q || q.startsWith('http') || q.includes('localhost')) return [];
    return workspaceFiles.filter((f) => f.toLowerCase().includes(q)).slice(0, 8);
  }, [launcherQuery, workspaceFiles]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflow: 'hidden' }}>
      {/* Dynamic Workbench Tab Strip */}
      <div className="ag-workbench-tabbar" data-testid="workbench-tab-strip">
        <div
          ref={tabsScrollRef}
          className="ag-workbench-tabs-scroll"
          style={{ paddingRight: 8 }}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1 && tab.closable !== false) {
                    e.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                title={tab.filePath || tab.title}
                className={`ag-workbench-tab ${isActive ? 'active' : ''}`}
              >
                <span style={{ flexShrink: 0, display: 'inline-flex' }}>{tabIcon(tab)}</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                  {tab.title}
                </span>
                {tab.closable !== false && tabs.length > 1 && (
                  <button
                    className="ag-workbench-tab-close"
                    title="Close tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <button
          data-testid="workbench-new-tab-btn"
          className="m3-icon-btn"
          style={{ width: 26, height: 26, flexShrink: 0 }}
          onClick={onOpenNewTabLauncher}
          title="New Tab Launcher"
        >
          <Plus size={14} />
        </button>
        <button
          className="m3-icon-btn"
          style={{ width: 26, height: 26, flexShrink: 0 }}
          onClick={onToggleMaximize}
          title={maximized ? 'Restore workbench width' : 'Expand workbench width'}
        >
          {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
        <button
          className="m3-icon-btn"
          style={{ width: 26, height: 26, flexShrink: 0 }}
          onClick={onClosePanel}
          title="Close side panel"
        >
          <X size={14} />
        </button>
      </div>

      {/* Active Workbench Content */}
      <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {/* 1. NEW TAB LAUNCHER HUB */}
        {activeTab.kind === 'launcher' && (
          <div
            data-testid="workbench-launcher"
            style={{ flex: 1, overflowY: 'auto', padding: '16px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div style={{ position: 'relative' }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--md-sys-color-on-surface-variant)'
                }}
              />
              <input
                className="m3-input"
                autoFocus
                style={{ height: 34, paddingLeft: 32, fontSize: 12.5, borderRadius: 10 }}
                placeholder="Search files or enter a URL..."
                value={launcherQuery}
                onChange={(e) => setLauncherQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && launcherQuery.trim()) {
                    const q = launcherQuery.trim();
                    if (/^https?:\/\//i.test(q) || q.includes('localhost') || /^[\w-]+\.[a-z]{2,}/i.test(q)) {
                      const target = /^https?:\/\//i.test(q) ? q : `http://${q}`;
                      onOpenBrowserUrl(target);
                    } else if (filteredLauncherFiles[0]) {
                      onOpenFileTab(filteredLauncherFiles[0]);
                    }
                  }
                }}
              />
            </div>

            {filteredLauncherFiles.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', padding: '2px 6px' }}>
                  Matching Workspace Files
                </div>
                {filteredLauncherFiles.map((f) => (
                  <button
                    key={f}
                    className="ag-timeline-row"
                    onClick={() => onOpenFileTab(f)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <FileCode2 size={13} style={{ color: getFileTint(f), flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {[
                {
                  id: 'review',
                  label: 'Review Changes',
                  badge: changedFilesCount > 0 ? `${changedFilesCount}` : undefined,
                  Icon: FileDiff,
                  onClick: () => onOpenReviewTab()
                },
                {
                  id: 'files',
                  label: 'Open File Explorer',
                  Icon: FolderTree,
                  onClick: () => props.onOpenTab({ id: 'tab-files', kind: 'files', title: 'Files', closable: true })
                },
                {
                  id: 'terminal',
                  label: 'Terminal',
                  Icon: TerminalIcon,
                  onClick: () => props.onOpenTab({ id: 'tab-terminal', kind: 'terminal', title: 'Terminal', closable: true })
                },
                {
                  id: 'browser',
                  label: 'Browser',
                  Icon: Globe,
                  onClick: () => props.onOpenTab({ id: 'tab-browser', kind: 'browser', title: 'Browser', closable: true })
                },
                {
                  id: 'side-question',
                  label: 'New Side Question',
                  Icon: MessageSquarePlus,
                  onClick: () => onOpenSideQuestionTab()
                },
                {
                  id: 'team',
                  label: 'Team & Side Agents',
                  Icon: Users,
                  onClick: () => props.onOpenTab({ id: 'tab-team', kind: 'team', title: 'Team', closable: true })
                },
                {
                  id: 'plan',
                  label: 'Plan & Artifacts',
                  Icon: FileText,
                  onClick: () => props.onOpenTab({ id: 'tab-plan', kind: 'plan', title: 'Plan', closable: true })
                },
                {
                  id: 'notepad',
                  label: 'Project Notes',
                  Icon: NotebookPen,
                  onClick: () => props.onOpenTab({ id: 'tab-notepad', kind: 'notepad', title: 'Notes', closable: true })
                },
                {
                  id: 'customize',
                  label: 'Style & Customize',
                  Icon: Palette,
                  onClick: () => props.onOpenTab({ id: 'tab-customize', kind: 'customize', title: 'Style', closable: true })
                },
                {
                  id: 'plugins',
                  label: 'Plugins & Accounts',
                  Icon: Plug,
                  onClick: onOpenPluginsView
                }
              ].map(({ id, label, badge, Icon, onClick }) => (
                <button
                  key={id}
                  data-testid={`launcher-item-${id}`}
                  className="ag-timeline-row"
                  style={{ height: 31, fontSize: 12.5, color: 'var(--md-sys-color-on-surface)' }}
                  onClick={onClick}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                    <Icon size={14} color="var(--md-sys-color-on-surface-variant)" />
                    <span>{label}</span>
                  </span>
                  {badge && (
                    <span
                      style={{
                        fontSize: 10.5,
                        padding: '1px 6px',
                        borderRadius: 9999,
                        background: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)'
                      }}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {sideQuestionsList.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', padding: '2px 6px' }}>
                  Side Questions ({sideQuestionsList.length})
                </div>
                {sideQuestionsList.slice(0, 6).map((sq) => (
                  <button
                    key={sq.id}
                    className="ag-timeline-row"
                    onClick={() =>
                      props.onOpenTab({
                        id: `sq-existing-${sq.id}`,
                        kind: 'side-question',
                        title: sq.prompt.slice(0, 24) || 'Side Question',
                        closable: true,
                        sideAgentId: sq.id
                      })
                    }
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <MessageSquarePlus size={13} color="var(--md-sys-color-primary)" style={{ flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {sq.prompt}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            {backgroundTasks.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', padding: '2px 6px' }}>
                  Background Tasks ({backgroundTasks.length})
                </div>
                {backgroundTasks.slice(0, 8).map((tk) => (
                  <button
                    key={tk.id}
                    className="ag-timeline-row"
                    onClick={() => onOpenTaskTab(tk.id)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          flexShrink: 0,
                          background:
                            tk.status === 'running'
                              ? 'var(--md-sys-color-primary)'
                              : tk.status === 'done'
                                ? 'var(--md-sys-color-tertiary)'
                                : 'var(--md-sys-color-error)'
                        }}
                      />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {tk.title}
                      </span>
                    </span>
                    <span style={{ fontSize: 10.5, opacity: 0.7 }}>{tk.status}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 2. INTERCONNECTED REVIEW DIFF TAB */}
        {activeTab.kind === 'review' && (
          <div
            data-testid="workbench-review-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
          >
            <div
              style={{
                padding: '8px 12px',
                borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Workspace Changes ({reviewDiffFiles.length})
                </span>
                <span style={{ fontSize: 11.5, color: '#16a34a', fontWeight: 600 }}>
                  +{reviewDiffFiles.reduce((s, f) => s + f.additions, 0)}
                </span>
                <span style={{ fontSize: 11.5, color: '#dc2626', fontWeight: 600 }}>
                  -{reviewDiffFiles.reduce((s, f) => s + f.deletions, 0)}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  className="m3-chip"
                  style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                  onClick={() => {
                    const next = !allDiffsCollapsed;
                    setAllDiffsCollapsed(next);
                    const map: Record<string, boolean> = {};
                    reviewDiffFiles.forEach((f) => { map[f.path] = next; });
                    setCollapsedDiffFiles(map);
                  }}
                >
                  {allDiffsCollapsed ? 'Expand all' : 'Collapse all'}
                </button>
                <button
                  className="m3-icon-btn"
                  style={{ width: 25, height: 25 }}
                  onClick={loadReviewDiff}
                  title="Refresh diff"
                >
                  <RefreshCw size={12} />
                </button>
                <button
                  className="m3-chip"
                  style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                  onClick={async () => {
                    if (!projectPath) return;
                    const res = await window.gravityAPI.createGitCheckpoint({
                      projectDir: projectPath,
                      label: 'review'
                    });
                    onNotify(res?.message || 'Git checkpoint saved', 'success');
                  }}
                >
                  <GitBranch size={11} /> Checkpoint
                </button>
              </div>
            </div>

            <div style={{ padding: '6px 12px', borderBottom: '1px solid var(--md-sys-color-outline-variant)' }}>
              <input
                className="m3-input"
                style={{ height: 28, fontSize: 11.5, borderRadius: 8 }}
                placeholder="Filter changed files..."
                value={reviewFilter}
                onChange={(e) => setReviewFilter(e.target.value)}
              />
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {reviewLoading ? (
                <div style={{ padding: 20, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <Loader2 size={14} className="pulse-dot" /> Loading Git diff...
                </div>
              ) : reviewDiffFiles.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  Working tree is clean — no uncommitted changes yet.
                </div>
              ) : (
                reviewDiffFiles
                  .filter((f) => !reviewFilter.trim() || f.path.toLowerCase().includes(reviewFilter.toLowerCase()))
                  .map((file) => {
                    const collapsed = Boolean(collapsedDiffFiles[file.path]);
                    const base = file.path.split('/').pop() || file.path;
                    const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
                    return (
                      <div key={file.path} className="m3-card" style={{ overflow: 'hidden', borderRadius: 10 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '6px 10px',
                            background: 'var(--md-sys-color-surface-container)',
                            borderBottom: collapsed ? 'none' : '1px solid var(--md-sys-color-outline-variant)'
                          }}
                        >
                          <button
                            onClick={() =>
                              setCollapsedDiffFiles((p) => ({ ...p, [file.path]: !p[file.path] }))
                            }
                            style={{
                              flex: 1,
                              minWidth: 0,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                              border: 'none',
                              background: 'transparent',
                              color: 'inherit',
                              cursor: 'pointer',
                              textAlign: 'left',
                              padding: 0,
                              fontSize: 12
                            }}
                          >
                            {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                            <FileCode2 size={13} style={{ color: getFileTint(base), flexShrink: 0 }} />
                            <span style={{ fontWeight: 600 }}>{base}</span>
                            {dir && (
                              <span style={{ fontSize: 11, opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {dir}
                              </span>
                            )}
                          </button>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            <span style={{ fontSize: 11, color: '#16a34a', fontWeight: 600 }}>+{file.additions}</span>
                            <span style={{ fontSize: 11, color: '#dc2626', fontWeight: 600 }}>-{file.deletions}</span>
                            <button
                              className="m3-chip"
                              style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                              onClick={() => onOpenFileTab(file.path)}
                            >
                              Open
                            </button>
                          </div>
                        </div>
                        {!collapsed && (
                          <pre
                            style={{
                              margin: 0,
                              padding: '6px 0',
                              fontFamily: 'var(--md-font-mono)',
                              fontSize: 11,
                              lineHeight: 1.48,
                              overflowX: 'auto'
                            }}
                          >
                            {file.lines.slice(0, 320).map((line, i) => {
                              const cls = line.startsWith('+')
                                ? 'ag-diff-add'
                                : line.startsWith('-')
                                  ? 'ag-diff-del'
                                  : line.startsWith('@@')
                                    ? 'ag-diff-hunk'
                                    : '';
                              return (
                                <div
                                  key={i}
                                  className={cls}
                                  style={{
                                    padding: '0 10px',
                                    whiteSpace: 'pre',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 8
                                  }}
                                >
                                  <span>{line || ' '}</span>
                                  {(line.startsWith('+') || line.startsWith('-')) && (
                                    <button
                                      onClick={() =>
                                        onInsertTextToChat(`Regarding \`${file.path}\` diff (\`${line.slice(0, 60).trim()}\`): `)
                                      }
                                      title="Comment on this diff line in chat"
                                      style={{
                                        border: 'none',
                                        background: 'var(--md-sys-color-primary-container)',
                                        color: 'var(--md-sys-color-on-primary-container)',
                                        borderRadius: 4,
                                        width: 16,
                                        height: 16,
                                        fontSize: 11,
                                        lineHeight: '16px',
                                        cursor: 'pointer',
                                        flexShrink: 0,
                                        opacity: 0.72
                                      }}
                                    >
                                      +
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                            {file.lines.length > 320 && (
                              <div style={{ padding: '4px 10px', fontSize: 11, opacity: 0.7 }}>
                                ... +{file.lines.length - 320} more lines (click Open to inspect full file)
                              </div>
                            )}
                          </pre>
                        )}
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        )}

        {/* 3. INTERCONNECTED FILE VIEWER / EDITOR TAB */}
        {activeTab.kind === 'file' && (
          <div
            data-testid="workbench-file-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}
          >
            <div
              style={{
                padding: '6px 10px',
                borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                background: 'var(--md-sys-color-surface-container-low)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                <button
                  className={`m3-icon-btn ${showInlineTree ? 'active' : ''}`}
                  style={{ width: 25, height: 25 }}
                  onClick={() => setShowInlineTree((v) => !v)}
                  title="Toggle workspace file tree"
                >
                  <PanelLeft size={13} />
                </button>
                <span
                  style={{
                    fontSize: 11.5,
                    fontFamily: 'var(--md-font-mono)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--md-sys-color-on-surface-variant)'
                  }}
                  title={activeTab.filePath}
                >
                  {activeTab.filePath}
                  {activeTab.startLine ? ` #L${activeTab.startLine}${activeTab.endLine ? `-${activeTab.endLine}` : ''}` : ''}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                {perFileDiff && (
                  <button
                    className={`m3-chip ${fileViewMode === 'diff' ? 'active' : ''}`}
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={() => setFileViewMode((m) => (m === 'code' ? 'diff' : 'code'))}
                  >
                    {fileViewMode === 'diff' ? 'Code' : `Diff (+${perFileDiff.additions} -${perFileDiff.deletions})`}
                  </button>
                )}
                <button
                  className={`m3-chip ${fileEditMode ? 'active' : ''}`}
                  style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                  onClick={() => setFileEditMode((v) => !v)}
                >
                  <Pencil size={11} /> {fileEditMode ? 'Read View' : 'Edit'}
                </button>
                {fileEditMode && fileDirty && (
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 24, fontSize: 11, padding: '0 9px' }}
                    onClick={handleSaveFile}
                  >
                    <Save size={11} /> Save
                  </button>
                )}
                <button
                  className="m3-icon-btn"
                  style={{ width: 25, height: 25 }}
                  onClick={() => setFileMenuOpen((v) => !v)}
                  title="File actions"
                >
                  <MoreVertical size={13} />
                </button>
              </div>
            </div>

            {fileMenuOpen && activeTab.filePath && (
              <div
                className="ag-context-menu"
                style={{ position: 'absolute', top: 38, right: 10 }}
                onMouseLeave={() => setFileMenuOpen(false)}
              >
                <button
                  className="ag-timeline-row"
                  onClick={() => {
                    navigator.clipboard.writeText(fileContent).catch(() => {});
                    onNotify('Copied file content', 'success');
                    setFileMenuOpen(false);
                  }}
                >
                  <span>Copy Content</span>
                </button>
                <button
                  className="ag-timeline-row"
                  onClick={() => {
                    navigator.clipboard.writeText(`@${activeTab.filePath}`).catch(() => {});
                    onNotify(`Copied @${activeTab.filePath}`, 'success');
                    setFileMenuOpen(false);
                  }}
                >
                  <span>Copy @Path</span>
                </button>
                <button
                  className="ag-timeline-row"
                  onClick={() => {
                    onInsertMention(activeTab.filePath!);
                    setFileMenuOpen(false);
                  }}
                >
                  <span>Mention in Chat</span>
                </button>
                <button
                  className="ag-timeline-row"
                  onClick={() => {
                    window.gravityAPI.revealFile(resolveAbsPath(projectPath, activeTab.filePath!));
                    setFileMenuOpen(false);
                  }}
                >
                  <span>Show in File Explorer</span>
                </button>
              </div>
            )}

            <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
              {showInlineTree && (
                <div
                  style={{
                    width: 190,
                    flexShrink: 0,
                    borderRight: '1px solid var(--md-sys-color-outline-variant)',
                    overflowY: 'auto',
                    padding: 6,
                    background: 'var(--md-sys-color-surface-container-low)'
                  }}
                >
                  {inlineTree.map((n) => (
                    <button
                      key={n.path}
                      className="ag-timeline-row"
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() => {
                        const rel = projectPath && n.path.startsWith(projectPath)
                          ? n.path.slice(projectPath.length).replace(/^[\\/]+/, '')
                          : n.path;
                        if (!n.isDirectory) onOpenFileTab(rel);
                        else {
                          props.onOpenTab({ id: 'tab-files', kind: 'files', title: 'Files', closable: true });
                        }
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                        {n.isDirectory ? <FolderOpen size={12} color="var(--md-sys-color-primary)" /> : <FileCode2 size={12} style={{ color: getFileTint(n.name) }} />}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', background: 'var(--md-sys-color-surface-container-lowest)' }}>
                {fileLoading ? (
                  <div style={{ padding: 20, fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Loader2 size={13} className="pulse-dot" /> Loading file...
                  </div>
                ) : fileError ? (
                  <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-error)' }}>
                    {fileError}
                  </div>
                ) : fileViewMode === 'diff' && perFileDiff ? (
                  <pre style={{ margin: 0, padding: '8px 0', fontFamily: 'var(--md-font-mono)', fontSize: 11.5, lineHeight: 1.5 }}>
                    {perFileDiff.lines.map((line, idx) => {
                      const cls = line.startsWith('+') ? 'ag-diff-add' : line.startsWith('-') ? 'ag-diff-del' : line.startsWith('@@') ? 'ag-diff-hunk' : '';
                      return (
                        <div key={idx} className={cls} style={{ padding: '0 10px', whiteSpace: 'pre' }}>
                          {line || ' '}
                        </div>
                      );
                    })}
                  </pre>
                ) : fileEditMode ? (
                  <textarea
                    value={fileContent}
                    onChange={(e) => {
                      setFileContent(e.target.value);
                      setFileDirty(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.ctrlKey && e.key.toLowerCase() === 's') {
                        e.preventDefault();
                        handleSaveFile();
                      }
                    }}
                    style={{
                      width: '100%',
                      height: '100%',
                      border: 'none',
                      padding: 12,
                      resize: 'none',
                      outline: 'none',
                      fontFamily: 'var(--md-font-mono)',
                      fontSize: 12,
                      lineHeight: 1.5,
                      background: 'transparent',
                      color: 'var(--md-sys-color-on-surface)'
                    }}
                  />
                ) : (
                  <div ref={codeLinesRef} style={{ padding: '8px 0', fontFamily: 'var(--md-font-mono)', fontSize: 11.5, lineHeight: 1.52 }}>
                    {fileContent.split(/\r?\n/).map((line, i) => {
                      const ln = i + 1;
                      const inRange =
                        typeof activeTab.startLine === 'number' &&
                        ln >= activeTab.startLine &&
                        ln <= (activeTab.endLine ?? activeTab.startLine);
                      return (
                        <div
                          key={ln}
                          data-line={ln}
                          className={inRange ? 'ag-line-highlight' : undefined}
                          style={{ display: 'flex', gap: 12, padding: '0 10px' }}
                        >
                          <span style={{ width: 38, textAlign: 'right', userSelect: 'none', opacity: 0.45, flexShrink: 0 }}>
                            {ln}
                          </span>
                          <span style={{ whiteSpace: 'pre', minWidth: 0 }}>{line || ' '}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 4. INTERCONNECTED IMAGE PREVIEW + REGION COMMENT */}
        {activeTab.kind === 'image' && (
          <div
            data-testid="workbench-image-tab"
            style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}
          >
            <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
              Drag across the image to select a region to comment
            </div>
            {resolvedImgUrl ? (
              <div
                ref={imgContainerRef}
                style={{
                  position: 'relative',
                  display: 'inline-block',
                  userSelect: 'none',
                  cursor: 'crosshair',
                  borderRadius: 10,
                  overflow: 'hidden',
                  border: '1px solid var(--md-sys-color-outline-variant)'
                }}
                onMouseDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = Math.max(0, Math.round(e.clientX - rect.left));
                  const y = Math.max(0, Math.round(e.clientY - rect.top));
                  setImgDragStart({ x, y });
                  setImgRegion({ x, y, w: 0, h: 0 });
                }}
                onMouseMove={(e) => {
                  if (!imgDragStart) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const curX = Math.max(0, Math.min(rect.width, Math.round(e.clientX - rect.left)));
                  const curY = Math.max(0, Math.min(rect.height, Math.round(e.clientY - rect.top)));
                  setImgRegion({
                    x: Math.min(imgDragStart.x, curX),
                    y: Math.min(imgDragStart.y, curY),
                    w: Math.abs(curX - imgDragStart.x),
                    h: Math.abs(curY - imgDragStart.y)
                  });
                }}
                onMouseUp={() => {
                  setImgDragStart(null);
                  if (imgRegion && (imgRegion.w < 12 || imgRegion.h < 12)) {
                    setImgRegion(null);
                  }
                }}
              >
                <img
                  src={resolvedImgUrl}
                  alt={activeTab.imageLabel || activeTab.title}
                  draggable={false}
                  style={{ maxWidth: '100%', maxHeight: 420, display: 'block' }}
                />
                {imgRegion && imgRegion.w >= 8 && imgRegion.h >= 8 && (
                  <div
                    style={{
                      position: 'absolute',
                      left: imgRegion.x,
                      top: imgRegion.y,
                      width: imgRegion.w,
                      height: imgRegion.h,
                      border: '2px solid var(--md-sys-color-primary)',
                      background: 'rgba(26, 115, 232, 0.16)',
                      pointerEvents: 'none'
                    }}
                  />
                )}
              </div>
            ) : (
              <div style={{ padding: 24, fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Preview unavailable for this image path.
              </div>
            )}

            {imgRegion && resolvedImgUrl && (
              <div className="m3-card" style={{ width: '100%', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <input
                  className="m3-input"
                  autoFocus
                  style={{ height: 32, fontSize: 12 }}
                  placeholder="Leave a comment about this region..."
                  value={imgComment}
                  onChange={(e) => setImgComment(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button className="m3-btn m3-btn-text" style={{ height: 28, fontSize: 11.5 }} onClick={() => setImgRegion(null)}>
                    Cancel
                  </button>
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 28, fontSize: 11.5, padding: '0 12px' }}
                    disabled={!imgComment.trim()}
                    onClick={() => {
                      const regionStr = `${imgRegion.w}x${imgRegion.h} at (${imgRegion.x},${imgRegion.y})`;
                      onInsertImageRegionComment(
                        activeTab.imageLabel || activeTab.title,
                        resolvedImgUrl,
                        regionStr,
                        imgComment.trim()
                      );
                      setImgRegion(null);
                      setImgComment('');
                    }}
                  >
                    Add Comment
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 5. INTERCONNECTED BACKGROUND TASK OUTPUT TAB */}
        {activeTab.kind === 'task' && (
          <div
            data-testid="workbench-task-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
          >
            <div
              style={{
                padding: '8px 12px',
                borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                Background Task Output {activeTask ? `· ${activeTask.status}` : ''}
              </span>
              {activeTask && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {activeTask.status === 'running' && activeTask.source === 'terminal' && (
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, color: 'var(--md-sys-color-error)' }}
                      onClick={onKillTerminalCommand}
                    >
                      <Square size={10} /> Stop
                    </button>
                  )}
                  <button
                    className="m3-icon-btn"
                    style={{ width: 24, height: 24 }}
                    onClick={() => {
                      navigator.clipboard.writeText(activeTask.output).catch(() => {});
                      onNotify('Copied task output', 'success');
                    }}
                    title="Copy output"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={() =>
                      onInsertTextToChat(
                        `Analyze this output from "${activeTask.title}":\n\`\`\`\n${activeTask.output.slice(-3000)}\n\`\`\``
                      )
                    }
                  >
                    Send to Chat
                  </button>
                </div>
              )}
            </div>

            {activeTask ? (
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                {activeTask.command && (
                  <div
                    style={{
                      padding: '8px 12px',
                      background: 'var(--md-sys-color-surface-container)',
                      borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                      fontFamily: 'var(--md-font-mono)',
                      fontSize: 11.5,
                      whiteSpace: 'pre-wrap'
                    }}
                  >
                    {activeTask.command}
                  </div>
                )}
                <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0', fontFamily: 'var(--md-font-mono)', fontSize: 11.5, lineHeight: 1.5 }}>
                  {(activeTask.output || '(Waiting for output...)').split(/\r?\n/).map((line, i) => (
                    <div key={i} style={{ display: 'flex', gap: 10, padding: '0 10px' }}>
                      <span style={{ width: 28, textAlign: 'right', opacity: 0.4, userSelect: 'none', flexShrink: 0 }}>
                        {i + 1}
                      </span>
                      <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{line || ' '}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Task output cleared or unavailable.
              </div>
            )}
          </div>
        )}

        {/* 6. INTERCONNECTED SIDE QUESTION PARALLEL CHAT */}
        {activeTab.kind === 'side-question' && (
          <div
            data-testid="workbench-side-question-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12, gap: 10 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                Side Question {activeSideAgent?.status === 'running' || sqSending ? '· Thinking...' : ''}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {activeSideAgent?.fullOutput && (
                  <>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => {
                        navigator.clipboard.writeText(activeSideAgent.fullOutput).catch(() => {});
                        setSqCopied(true);
                        setTimeout(() => setSqCopied(false), 1400);
                      }}
                    >
                      {sqCopied ? <Check size={11} /> : <Copy size={11} />}
                      {sqCopied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => onInsertTextToChat(activeSideAgent.fullOutput.slice(0, 3000))}
                    >
                      Insert into Chat
                    </button>
                  </>
                )}
                {activeSideAgent && (
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={() => onOpenSideQuestionTab()}
                    title="Start another side question"
                  >
                    <Plus size={11} /> New
                  </button>
                )}
              </div>
            </div>

            {activeTab.initialQuote && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 9,
                  borderLeft: '3px solid var(--md-sys-color-primary)',
                  background: 'var(--md-sys-color-surface-container)',
                  fontSize: 12,
                  color: 'var(--md-sys-color-on-surface-variant)'
                }}
              >
                “{activeTab.initialQuote.slice(0, 260)}”
              </div>
            )}

            {sqError && (
              <div
                style={{
                  padding: '7px 10px',
                  borderRadius: 8,
                  background: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)',
                  fontSize: 11.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6
                }}
              >
                <span>{sqError}</span>
                <button className="m3-icon-btn" style={{ width: 20, height: 20 }} onClick={() => setSqError(null)}>
                  <X size={11} />
                </button>
              </div>
            )}

            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {!activeSideAgent ? (
                <div style={{ margin: 'auto', textAlign: 'center', maxWidth: 280, fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  Ask a quick side question without interrupting the main conversation.
                </div>
              ) : (
                <>
                  <div
                    style={{
                      alignSelf: 'flex-end',
                      maxWidth: '88%',
                      padding: '8px 11px',
                      borderRadius: 12,
                      background: 'var(--md-sys-color-primary-container)',
                      color: 'var(--md-sys-color-on-primary-container)',
                      fontSize: 12.5
                    }}
                  >
                    {activeSideAgent.prompt}
                  </div>
                  <div className="md-prose" style={{ fontSize: 12.5 }}>
                    {activeSideAgent.status === 'running' && !activeSideAgent.fullOutput ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, opacity: 0.75 }}>
                        <Loader2 size={13} className="pulse-dot" /> Investigating in parallel...
                      </div>
                    ) : (
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {activeSideAgent.fullOutput || activeSideAgent.summary}
                      </ReactMarkdown>
                    )}
                  </div>
                </>
              )}
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="m3-input"
                style={{ flex: 1, height: 34, fontSize: 12.5, borderRadius: 10 }}
                placeholder="Ask a side question..."
                value={sqInput}
                onChange={(e) => setSqInput(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && sqInput.trim() && !sqSending) {
                    const q = sqInput.trim();
                    setSqInput('');
                    setSqError(null);
                    setSqSending(true);
                    try {
                      if (activeSideAgent) {
                        await onMessageSideAgent(activeSideAgent.id, q);
                      } else {
                        const created = await onSpawnSideQuestionAgent(q, activeTab.initialQuote);
                        if (created?.id) {
                          setSqLinkedAgentId((prev) => ({ ...prev, [activeTab.id]: created.id }));
                        } else {
                          setSqError('Open a project folder first to run a Side Question.');
                        }
                      }
                    } catch (err: any) {
                      setSqError(err?.message || 'Could not answer side question right now.');
                    } finally {
                      setSqSending(false);
                    }
                  }
                }}
              />
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 34, padding: '0 12px', borderRadius: 10 }}
                disabled={!sqInput.trim() || sqSending}
                onClick={async () => {
                  const q = sqInput.trim();
                  if (!q) return;
                  setSqInput('');
                  setSqError(null);
                  setSqSending(true);
                  try {
                    if (activeSideAgent) {
                      await onMessageSideAgent(activeSideAgent.id, q);
                    } else {
                      const created = await onSpawnSideQuestionAgent(q, activeTab.initialQuote);
                      if (created?.id) {
                        setSqLinkedAgentId((prev) => ({ ...prev, [activeTab.id]: created.id }));
                      } else {
                        setSqError('Open a project folder first to run a Side Question.');
                      }
                    }
                  } catch (err: any) {
                    setSqError(err?.message || 'Could not answer side question right now.');
                  } finally {
                    setSqSending(false);
                  }
                }}
              >
                <Send size={13} />
              </button>
            </div>
          </div>
        )}

        {/* 7. EMBEDDED TERMINAL TAB (FULL END-TO-END PARITY) */}
        {activeTab.kind === 'terminal' && (
          <div
            data-testid="workbench-terminal-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 10, gap: 8 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Project Terminal</span>
                {terminalRunning && (
                  <span style={{ fontSize: 11, color: 'var(--md-sys-color-primary)' }}>Running...</span>
                )}
                {!terminalRunning && terminalLastExit && (
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: '1px 7px',
                      borderRadius: 9999,
                      background: terminalLastExit.exitCode === 0
                        ? 'var(--md-sys-color-tertiary-container)'
                        : 'var(--md-sys-color-error-container)',
                      color: terminalLastExit.exitCode === 0
                        ? 'var(--md-sys-color-on-tertiary-container)'
                        : 'var(--md-sys-color-on-error-container)',
                      fontWeight: 600
                    }}
                  >
                    exit {terminalLastExit.exitCode} · {(terminalLastExit.durationMs / 1000).toFixed(1)}s
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {terminalRunning && (
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, color: 'var(--md-sys-color-error)' }}
                    onClick={onKillTerminalCommand}
                  >
                    <Square size={10} /> Stop
                  </button>
                )}
                {terminalOutput && (
                  <>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 7px' }}
                      onClick={() => {
                        navigator.clipboard.writeText(terminalOutput).catch(() => {});
                        onNotify('Copied terminal output', 'success');
                      }}
                    >
                      <Copy size={11} /> Copy
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 7px' }}
                      onClick={() =>
                        onInsertTextToChat(
                          `Analyze this terminal output and fix any errors:\n\`\`\`\n${terminalOutput.slice(-3000)}\n\`\`\``
                        )
                      }
                    >
                      Send to Chat
                    </button>
                    {onClearTerminalOutput && (
                      <button
                        className="m3-chip"
                        style={{ height: 24, fontSize: 11, padding: '0 7px' }}
                        onClick={onClearTerminalOutput}
                      >
                        Clear
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {['npm run verify', 'git status', 'git log -n 5 --oneline', 'npm test'].map((preset) => (
                <button
                  key={preset}
                  className="m3-chip"
                  disabled={terminalRunning}
                  style={{ height: 23, fontSize: 10.5, padding: '0 8px', fontFamily: 'var(--md-font-mono)' }}
                  onClick={() => {
                    setTermHistory((h) => [preset, ...h.slice(0, 29)]);
                    setTermHistIdx(-1);
                    onRunTerminalCommand(preset);
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>

            <pre
              ref={termPreRef}
              style={{
                flex: 1,
                margin: 0,
                padding: 10,
                borderRadius: 10,
                background: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                overflowY: 'auto',
                fontFamily: 'var(--md-font-mono)',
                fontSize: 11.5,
                lineHeight: 1.48,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word'
              }}
            >
              {terminalOutput || `Ready in ${projectPath}\nType a PowerShell/cmd command below or click a quick preset above...`}
            </pre>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="m3-input"
                style={{ flex: 1, height: 32, fontSize: 12, fontFamily: 'var(--md-font-mono)' }}
                placeholder="Run command (Up/Down for history)..."
                value={termInput}
                onChange={(e) => setTermInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && termInput.trim() && !terminalRunning) {
                    const cmd = termInput.trim();
                    setTermHistory((h) => [cmd, ...h.slice(0, 29)]);
                    setTermHistIdx(-1);
                    setTermInput('');
                    onRunTerminalCommand(cmd);
                  } else if (e.key === 'ArrowUp' && termHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(termHistIdx + 1, termHistory.length - 1);
                    setTermHistIdx(nextIdx);
                    setTermInput(termHistory[nextIdx] || '');
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (termHistIdx <= 0) {
                      setTermHistIdx(-1);
                      setTermInput('');
                    } else {
                      const nextIdx = termHistIdx - 1;
                      setTermHistIdx(nextIdx);
                      setTermInput(termHistory[nextIdx] || '');
                    }
                  }
                }}
              />
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                disabled={!termInput.trim() || terminalRunning}
                onClick={() => {
                  const cmd = termInput.trim();
                  if (!cmd) return;
                  setTermHistory((h) => [cmd, ...h.slice(0, 29)]);
                  setTermHistIdx(-1);
                  setTermInput('');
                  onRunTerminalCommand(cmd);
                }}
              >
                Run
              </button>
            </div>
          </div>
        )}

        {/* 8. EXISTING STANDARD WORKBENCH PANELS */}
        {activeTab.kind === 'team' && (
          <SideAgentsPanel
            projectDir={projectPath}
            agents={customAgents}
            sideAgents={sideAgents}
            onSpawnSideAgent={onSpawnSideAgent}
            onMessageSideAgent={(id, txt) => {
              onMessageSideAgent(id, txt);
            }}
            onClearSideAgents={onClearSideAgents}
            onSendReportToChat={onSendReportToChat}
            onNotify={(m) => onNotify(m, 'info')}
          />
        )}
        {activeTab.kind === 'plan' && (
          <PlanArtifactsPanel
            orchestration={orchestration}
            isBusy={isBusy}
            onClearOrchestration={onClearOrchestration}
            verification={verification}
            onRunVerificationNow={onRunVerificationNow}
            verifyingNow={verifyingNow}
            artifacts={artifacts}
            onDeleteArtifact={onDeleteArtifact}
            onSendArtifactToChat={onSendArtifactToChat}
          />
        )}
        {activeTab.kind === 'notepad' && (
          <NotepadPanel
            projectName={projectName}
            notesState={notesState}
            onUpdateNotes={onUpdateNotes}
            onSendNoteToChat={onSendNoteToChat}
          />
        )}
        {activeTab.kind === 'browser' && (
          <BrowserPanel
            browserState={browserState}
            onUpdateBrowserState={onUpdateBrowserState}
            onAnalyzeCapture={onAnalyzeCapture}
            onRunBrowserAgent={onRunBrowserAgent}
            customBookmarks={customBookmarks}
            onAddCustomBookmark={onAddCustomBookmark}
            onRemoveCustomBookmark={onRemoveCustomBookmark}
          />
        )}
        {activeTab.kind === 'files' && (
          <FilesPanel
            projectPath={projectPath}
            sessionID={sessionID}
            onInsertMention={onInsertMention}
            onNotify={(m) => onNotify(m, 'info')}
          />
        )}
        {activeTab.kind === 'customize' && (
          <CustomizePanel
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onStartSelfEnhance={onStartSelfEnhance}
          />
        )}
      </div>
    </div>
  );
};
