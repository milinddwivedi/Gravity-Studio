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
  Film,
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
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Send,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { BrowserPanel } from './BrowserPanel';
import { CustomizePanel } from './CustomizePanel';
import { FilesPanel } from './FilesPanel';
import { OcrToolsBar } from './OcrToolsBar';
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
  SwarmRecord,
  VerificationResult,
  WorkbenchTab
} from '../types';

export interface ParsedDiffFile {
  path: string;
  additions: number;
  deletions: number;
  lines: string[];
  isDeleted?: boolean;
}

export function stripLineSuffix(rawPath: string): string {
  return String(rawPath || '')
    .trim()
    .replace(/^@/, '')
    .replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/i, '');
}

export function cleanGitStatusPath(rawLine: string): string {
  let s = String(rawLine || '').trim();
  // Strip git status --short 2-char status code + space (e.g. "M  src/App.tsx", "?? foo.ts", " R a -> b")
  const m = rawLine.match(/^[ MADRCU?!]{2}\s+(.+)$/);
  if (m && m[1]) {
    s = m[1].trim();
  }
  if (s.includes(' -> ')) {
    s = s.split(' -> ').pop()?.trim() || s;
  }
  if (s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return s.replace(/\\/g, '/').replace(/^@/, '');
}

export function parseUnifiedGitDiff(rawDiff: string): ParsedDiffFile[] {
  const cleanedRaw = String(rawDiff || '')
    .replace(/^===\s*(?:STAGED|UNSTAGED)\s+DIFF\s*===\s*$/gm, '')
    .trim();
  if (!cleanedRaw) return [];

  const chunks = cleanedRaw.split(/^diff --git /m).filter((c) => c.trim().length > 0);
  const byPath = new Map<string, ParsedDiffFile>();

  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const header = lines[0] || '';
    const bMatch = header.match(/\sb\/(.+)$/);
    const aMatch = header.match(/^a\/(\S+)/);
    if (!bMatch && !aMatch) continue;

    const filePath = (bMatch?.[1] || aMatch?.[1] || '').trim().replace(/\\/g, '/');
    if (!filePath) continue;

    let additions = 0;
    let deletions = 0;
    let isDeleted = false;
    const bodyLines: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('deleted file')) {
        isDeleted = true;
        continue;
      }
      if (
        l.startsWith('+++') ||
        l.startsWith('---') ||
        l.startsWith('index ') ||
        l.startsWith('new file') ||
        /^===\s*(?:STAGED|UNSTAGED)\s+DIFF\s*===$/.test(l.trim())
      ) {
        continue;
      }
      if (l.startsWith('+')) additions++;
      else if (l.startsWith('-')) deletions++;
      bodyLines.push(l);
    }

    const existing = byPath.get(filePath);
    if (existing) {
      existing.additions += additions;
      existing.deletions += deletions;
      if (isDeleted) existing.isDeleted = true;
      existing.lines = [...existing.lines, '@@ unstaged / additional chunk @@', ...bodyLines];
    } else {
      byPath.set(filePath, { path: filePath, additions, deletions, lines: bodyLines, isDeleted });
    }
  }
  return Array.from(byPath.values());
}

const COMMON_FILE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'cjs', 'mjs', 'json', 'css', 'scss', 'html', 'htm',
  'md', 'txt', 'py', 'yml', 'yaml', 'toml', 'lock', 'env', 'svg', 'png', 'jpg',
  'jpeg', 'webp', 'gif', 'sh', 'ps1', 'bat', 'cmd', 'sql', 'rs', 'go', 'java'
]);

function looksLikeBrowserUrl(raw: string): boolean {
  const q = raw.trim();
  if (!q || /\s/.test(q)) return false;
  if (/^https?:\/\//i.test(q)) return true;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(q)) return true;
  const domainMatch = q.match(/^[\w-]+\.([a-z]{2,})(\/.*)?$/i);
  if (!domainMatch) return false;
  return !COMMON_FILE_EXTENSIONS.has(domainMatch[1].toLowerCase());
}

function attachInlineChildren(nodes: FileNode[], targetPath: string, children: FileNode[]): FileNode[] {
  return nodes.map((n) => {
    if (n.path === targetPath) return { ...n, children };
    if (n.children) return { ...n, children: attachInlineChildren(n.children, targetPath, children) };
    return n;
  });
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
  const clean = stripLineSuffix(relOrAbs);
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
  onReorderTabs?: (fromId: string, toId: string) => void;
  onRenameTab?: (id: string, title: string) => void;
  onCloseOtherTabs?: (keepId: string) => void;
  onCloseTabsToRight?: (tabId: string) => void;
  onOpenNewTabLauncher: () => void;
  onToggleMaximize: () => void;
  onClosePanel: () => void;
  onOpenTab: (tab: WorkbenchTab) => void;
  onOpenFileTab: (relPath: string, startLine?: number, endLine?: number, workspaceRoot?: string) => void;
  onOpenReviewTab: () => void;
  onOpenTaskTab: (taskId: string) => void;
  onOpenSideQuestionTab: (quote?: string) => void;
  onOpenBrowserUrl: (url: string) => void;
  onOpenPluginsView: () => void;
  playwrightConnected?: boolean;
  playwrightStatus?: string;
  onStartPlaywright?: () => Promise<any>;
  workspaceFiles: string[];
  changedFilesCount: number;
  backgroundTasks: BackgroundTaskEntry[];
  onRemoveBackgroundTask?: (taskId: string) => void;
  onInsertMention: (relPath: string) => void;
  onInsertImageRegionComment: (label: string, dataUrl: string, regionText: string, comment: string) => void;
  onInsertTextToChat: (text: string) => void;
  onFileSaved?: () => void;
  onWorkspaceFilesChanged?: () => void;
  onNotify: (msg: string, kind?: 'success' | 'info' | 'error') => void;
  // Terminal live stream & control
  terminalOutput: string;
  terminalRunning: boolean;
  terminalLastExit?: { exitCode: number; durationMs: number } | null;
  onRunTerminalCommand: (cmd: string, cwd?: string) => void;
  onKillTerminalCommand: () => void;
  onClearTerminalOutput?: () => void;
  // Side question session integration
  sideAgents: SideAgentRecord[];
  swarms?: SwarmRecord[];
  onMessageSwarm?: (swarmId: string, target: string, text: string) => void;
  onAddSwarmWorker?: (swarmId: string, payload: { name: string; role: string; brief: string; canEdit: boolean }) => void;
  onStopSwarmWorker?: (swarmId: string, workerName: string) => void;
  onStopSwarm?: (swarmId: string) => void;
  customAgents: CustomAgent[];
  onSpawnSideQuestionAgent: (question: string, initialQuote?: string) => Promise<SideAgentRecord | null>;
  onMessageSideAgent: (sideAgentId: string, text: string) => Promise<void>;
  onStopSideAgent?: (sideAgentId: string) => void;
  onSpawnSideAgent: (agent: CustomAgent, taskText: string, useWorktree?: boolean) => void;
  onClearSideAgents: () => void;
  onSendReportToChat: (sa: SideAgentRecord) => void;
  onWorktreeApplied?: () => void;
  // Embedded standard panel props
  orchestration: OrchestrationStatus | null;
  isBusy: boolean;
  onClearOrchestration: () => void;
  verification: VerificationResult | null;
  onRunVerificationNow: () => void;
  verifyingNow: boolean;
  artifacts: ArtifactItem[];
  onDeleteArtifact: (id: string) => void;
  onRefreshArtifacts?: () => void;
  onSendArtifactToChat: (art: ArtifactItem) => void;
  hasPendingPlanApproval?: boolean;
  onProducePlan?: (art: ArtifactItem) => void;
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
  onOpenAppearanceSettings?: () => void;
  onStartSelfEnhance: (promptText?: string) => void;
  onRunQuickPrompt?: (promptText: string) => void;
  attachedWorkspaces?: Array<{ id: string; name: string; path: string; access: 'read-write' | 'read-only'; isPrimary?: boolean }>;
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
    onReorderTabs,
    onRenameTab,
    onCloseOtherTabs,
    onCloseTabsToRight,
    onOpenNewTabLauncher,
    onToggleMaximize,
    onClosePanel,
    onOpenFileTab,
    onOpenReviewTab,
    onOpenTaskTab,
    onOpenSideQuestionTab,
    onOpenBrowserUrl,
    onOpenPluginsView,
    playwrightConnected,
    playwrightStatus,
    onStartPlaywright,
    workspaceFiles,
    changedFilesCount,
    backgroundTasks,
    onRemoveBackgroundTask,
    onInsertMention,
    onInsertImageRegionComment,
    onInsertTextToChat,
    onFileSaved,
    onWorkspaceFilesChanged,
    onNotify,
    terminalOutput,
    terminalRunning,
    terminalLastExit,
    onRunTerminalCommand,
    onKillTerminalCommand,
    onClearTerminalOutput,
    sideAgents,
    swarms = [],
    onMessageSwarm,
    onAddSwarmWorker,
    onStopSwarmWorker,
    onStopSwarm,
    customAgents,
    onSpawnSideQuestionAgent,
    onMessageSideAgent,
    onStopSideAgent,
    onSpawnSideAgent,
    onClearSideAgents,
    onSendReportToChat,
    onWorktreeApplied,
    orchestration,
    isBusy,
    onClearOrchestration,
    verification,
    onRunVerificationNow,
    verifyingNow,
    artifacts,
    onDeleteArtifact,
    onRefreshArtifacts,
    onSendArtifactToChat,
    hasPendingPlanApproval = false,
    onProducePlan,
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
    onStartSelfEnhance,
    onRunQuickPrompt,
    attachedWorkspaces = []
  } = props;

  const [reviewRoot, setReviewRoot] = useState(projectPath);
  const [termRoot, setTermRoot] = useState(projectPath);
  const effectiveReviewRoot = reviewRoot || projectPath;
  const effectiveTermRoot = termRoot || projectPath;

  useEffect(() => {
    setReviewRoot(projectPath);
    setTermRoot(projectPath);
  }, [projectPath]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0] || {
    id: 'tab-team',
    kind: 'team',
    title: 'Agents'
  };

  // Workbench tab strip drag & context menu state
  const [dragWbTabId, setDragWbTabId] = useState<string | null>(null);
  const [dropWbTabId, setDropWbTabId] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);

  // Launcher state
  const [launcherQuery, setLauncherQuery] = useState('');
  const [launcherSelectedIdx, setLauncherSelectedIdx] = useState(0);

  // Review tab state
  const [reviewDiffFiles, setReviewDiffFiles] = useState<ParsedDiffFile[]>([]);
  const [reviewRawDiff, setReviewRawDiff] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewFilter, setReviewFilter] = useState('');
  const [collapsedDiffFiles, setCollapsedDiffFiles] = useState<Record<string, boolean>>({});
  const [checkpointBusy, setCheckpointBusy] = useState(false);
  const reviewLoadSeqRef = useRef(0);

  // File tab state
  const [fileContent, setFileContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileEditMode, setFileEditMode] = useState(false);
  const [fileDirty, setFileDirty] = useState(false);
  const [pendingFileAction, setPendingFileAction] = useState<{
    type: 'open' | 'readview' | 'reload' | 'switch-tab' | 'close-tab';
    relPath?: string;
    tabId?: string;
  } | null>(null);
  const [fileViewMode, setFileViewMode] = useState<'code' | 'diff'>('code');
  const [showInlineTree, setShowInlineTree] = useState(false);
  const [inlineTree, setInlineTree] = useState<FileNode[]>([]);
  const [inlineTreeProject, setInlineTreeProject] = useState<string>('');
  const [inlineExpanded, setInlineExpanded] = useState<Record<string, boolean>>({});
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const [perFileDiff, setPerFileDiff] = useState<ParsedDiffFile | null>(null);
  const codeLinesRef = useRef<HTMLDivElement | null>(null);
  const fileLoadSeqRef = useRef(0);
  const [fileFindOpen, setFileFindOpen] = useState(false);
  const [fileFindQuery, setFileFindQuery] = useState('');
  const [fileFindIdx, setFileFindIdx] = useState(0);
  const fileFindInputRef = useRef<HTMLInputElement | null>(null);

  // Image tab state
  const [resolvedImgUrl, setResolvedImgUrl] = useState<string>('');
  const [imgLoadError, setImgLoadError] = useState(false);
  const [imgZoom, setImgZoom] = useState(1);
  const [imgDragStart, setImgDragStart] = useState<{ x: number; y: number } | null>(null);
  const [imgRegion, setImgRegion] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [imgComment, setImgComment] = useState('');
  const imgContainerRef = useRef<HTMLDivElement | null>(null);

  // Terminal quick-input + persistent command history state
  const [termInput, setTermInput] = useState('');
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistIdx, setTermHistIdx] = useState(-1);
  const termPreRef = useRef<HTMLPreElement | null>(null);
  const taskOutputRef = useRef<HTMLDivElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);

  // Side Question state (per-tab input & error)
  const [sqInputs, setSqInputs] = useState<Record<string, string>>({});
  const [sqSendingMap, setSqSendingMap] = useState<Record<string, boolean>>({});
  const [sqErrors, setSqErrors] = useState<Record<string, string | null>>({});
  const [sqCopied, setSqCopied] = useState(false);
  const [sqLinkedAgentId, setSqLinkedAgentId] = useState<Record<string, string>>({});
  const sqScrollRef = useRef<HTMLDivElement | null>(null);
  const sqCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Dismiss popovers cleanly on outside click / Escape / blur
  useEffect(() => {
    if (!tabContextMenu && !fileMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (fileMenuOpen && fileMenuRef.current && !fileMenuRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false);
      }
      if (tabContextMenu) {
        setTabContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFileMenuOpen(false);
        setTabContextMenu(null);
      }
    };
    const onBlur = () => {
      setFileMenuOpen(false);
      setTabContextMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [tabContextMenu, fileMenuOpen]);

  useEffect(() => {
    return () => {
      if (sqCopyTimerRef.current) clearTimeout(sqCopyTimerRef.current);
    };
  }, []);

  // Purge per-tab side-question state when tabs are closed (prevents memory leaks / stale state)
  useEffect(() => {
    const live = new Set(tabs.map((t) => t.id));
    const prune = <T,>(prev: Record<string, T>) => {
      let changed = false;
      const next: Record<string, T> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (live.has(k)) next[k] = v;
        else changed = true;
      }
      return changed ? next : prev;
    };
    setSqInputs(prune);
    setSqErrors(prune);
    setSqSendingMap(prune);
    setSqLinkedAgentId(prune);
  }, [tabs]);

  useEffect(() => {
    if (!projectPath) {
      setTermHistory([]);
      return;
    }
    try {
      const raw = localStorage.getItem(`gravity_term_hist_${projectPath}`);
      const parsed = raw ? JSON.parse(raw) : [];
      setTermHistory(Array.isArray(parsed) ? parsed.slice(0, 30) : []);
    } catch (err: any) {
      setTermHistory([]);
      onNotify('Could not load terminal history for this project.', 'error');
    }
    setTermHistIdx(-1);
  }, [projectPath]);

  const recordTermHistory = (cmd: string) => {
    setTermHistory((prev) => {
      const next = [cmd, ...prev.filter((x) => x !== cmd).slice(0, 29)];
      if (projectPath) {
        try {
          localStorage.setItem(`gravity_term_hist_${projectPath}`, JSON.stringify(next));
        } catch (err: any) {
          onNotify('Could not save terminal history.', 'error');
        }
      }
      return next;
    });
    setTermHistIdx(-1);
  };

  // Clear stuck image drag state even if mouseup fires outside the image container
  useEffect(() => {
    if (!imgDragStart) return;
    const onWinUp = () => {
      setImgDragStart(null);
      setImgRegion((cur) => (cur && (cur.w < 12 || cur.h < 12) ? null : cur));
    };
    window.addEventListener('mouseup', onWinUp);
    return () => window.removeEventListener('mouseup', onWinUp);
  }, [imgDragStart]);

  // Reset inline tree when switching projects
  useEffect(() => {
    setInlineTree([]);
    setInlineTreeProject('');
    setInlineExpanded({});
    setCollapsedDiffFiles({});
  }, [projectPath]);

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
    const seq = ++reviewLoadSeqRef.current;
    if (!effectiveReviewRoot) {
      setReviewDiffFiles([]);
      setReviewRawDiff('');
      setReviewLoading(false);
      return;
    }
    setReviewLoading(true);
    try {
      const res = await window.gravityAPI.getFullGitDiff(effectiveReviewRoot);
      if (seq !== reviewLoadSeqRef.current) return;
      const raw = res?.fullDiff || '';
      setReviewRawDiff(raw);
      const parsed = parseUnifiedGitDiff(raw);
      const seenPaths = new Set(parsed.map((p) => p.path.toLowerCase()));
      const extraChanged: ParsedDiffFile[] = [];
      if (Array.isArray(res?.changedFiles)) {
        for (const rawLine of res.changedFiles) {
          const clean = cleanGitStatusPath(rawLine);
          if (clean && !seenPaths.has(clean.toLowerCase())) {
            seenPaths.add(clean.toLowerCase());
            const isDel = /^\s*D/i.test(rawLine);
            extraChanged.push({
              path: clean,
              additions: 0,
              deletions: 0,
              isDeleted: isDel,
              lines: [
                isDel
                  ? '(Deleted file — inspect diff or restore from Git checkpoint)'
                  : '(Untracked or binary workspace file — click Open to inspect)'
              ]
            });
          }
        }
      }
      setReviewDiffFiles([...parsed, ...extraChanged]);
    } catch {
      if (seq !== reviewLoadSeqRef.current) return;
      setReviewDiffFiles([]);
      setReviewRawDiff('');
    } finally {
      if (seq === reviewLoadSeqRef.current) setReviewLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab.kind === 'review') {
      loadReviewDiff();
    }
  }, [activeTab.kind, activeTab.id, effectiveReviewRoot, isBusy]);

  const refreshPerFileDiff = async (filePath?: string) => {
    if (!filePath || !projectPath) {
      setPerFileDiff(null);
      return;
    }
    try {
      const diffRes = await window.gravityAPI.getFullGitDiff(projectPath).catch(() => null);
      const parsed = parseUnifiedGitDiff(diffRes?.fullDiff || '');
      const normRel = cleanGitStatusPath(filePath).toLowerCase();
      const match =
        parsed.find((d) => d.path.toLowerCase() === normRel) ||
        parsed.find((d) => normRel.endsWith('/' + d.path.toLowerCase()) || d.path.toLowerCase().endsWith('/' + normRel));
      setPerFileDiff(match || null);
    } catch {
      setPerFileDiff(null);
    }
  };

  // Load File Viewer content when activeTab.kind === 'file'
  const effectiveFileRoot = activeTab.workspaceRoot || projectPath;
  const loadFileTabContent = async (filePath?: string) => {
    if (!filePath) return;
    const seq = ++fileLoadSeqRef.current;
    const abs = resolveAbsPath(effectiveFileRoot, filePath);
    setFileLoading(true);
    setFileError(null);
    setFileEditMode(false);
    setFileDirty(false);
    setPendingFileAction(null);
    try {
      const content = await window.gravityAPI.readFile(abs);
      if (seq !== fileLoadSeqRef.current) return;
      setFileContent(typeof content === 'string' ? content : '');
      await refreshPerFileDiff(filePath);
    } catch (err: any) {
      if (seq !== fileLoadSeqRef.current) return;
      const msg = String(err?.message || 'File not found or binary');
      setFileError(
        msg.includes('BINARY_FILE:')
          ? msg.replace(/^.*BINARY_FILE:\s*/i, '')
          : msg
      );
      setFileContent('');
      setPerFileDiff(null);
    } finally {
      if (seq === fileLoadSeqRef.current) setFileLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab.kind === 'file' && activeTab.filePath) {
      loadFileTabContent(activeTab.filePath);
      setFileViewMode('code');
      setFileMenuOpen(false);
      setFileFindOpen(false);
      setFileFindQuery('');
      setFileFindIdx(0);
    }
  }, [activeTab.kind, activeTab.id, activeTab.filePath, projectPath]);

  const fileFindMatchLines = useMemo(() => {
    const q = fileFindQuery.trim().toLowerCase();
    if (!q || !fileContent) return [] as number[];
    const lines = fileContent.split(/\r?\n/);
    const hits: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) hits.push(i + 1);
    }
    return hits;
  }, [fileContent, fileFindQuery]);

  useEffect(() => {
    setFileFindIdx(0);
  }, [fileFindQuery]);

  useEffect(() => {
    if (activeTab.kind === 'file' && fileFindOpen && fileFindMatchLines.length > 0 && codeLinesRef.current) {
      const lineNum = fileFindMatchLines[Math.min(fileFindIdx, fileFindMatchLines.length - 1)];
      const el = codeLinesRef.current.querySelector(`[data-line="${lineNum}"]`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [activeTab.kind, fileFindOpen, fileFindIdx, fileFindMatchLines]);

  useEffect(() => {
    if (activeTab.kind === 'file' && activeTab.startLine && codeLinesRef.current) {
      const targetEl = codeLinesRef.current.querySelector(`[data-line="${activeTab.startLine}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }, [activeTab.kind, activeTab.startLine, fileContent, fileViewMode]);

  useEffect(() => {
    if (showInlineTree && projectPath && inlineTreeProject !== projectPath) {
      window.gravityAPI
        .listFiles(projectPath)
        .then((nodes: FileNode[]) => {
          setInlineTree(Array.isArray(nodes) ? nodes : []);
          setInlineTreeProject(projectPath);
        })
        .catch((err: any) => {
          onNotify(err?.message || 'Could not load workspace tree.', 'error');
        });
    }
  }, [showInlineTree, projectPath, inlineTreeProject]);

  // Load Image Preview
  useEffect(() => {
    if (activeTab.kind !== 'image') return;
    let cancelled = false;
    setImgRegion(null);
    setImgComment('');
    setImgLoadError(false);
    setImgZoom(1);
    if (activeTab.imageDataUrl) {
      setResolvedImgUrl(activeTab.imageDataUrl);
      return;
    }
    if (activeTab.filePath) {
      const abs = resolveAbsPath(projectPath, activeTab.filePath);
      window.gravityAPI
        .readImageDataUrl?.(abs)
        .then((res: any) => {
          if (cancelled) return;
          if (res?.dataUrl) setResolvedImgUrl(res.dataUrl);
          else {
            setResolvedImgUrl('');
            setImgLoadError(true);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResolvedImgUrl('');
            setImgLoadError(true);
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeTab.kind, activeTab.id, activeTab.imageDataUrl, activeTab.filePath, projectPath]);

  const handleSaveFile = async () => {
    if (!activeTab.filePath) return false;
    const abs = resolveAbsPath(activeTab.workspaceRoot || projectPath, activeTab.filePath);
    try {
      await window.gravityAPI.writeFile({ filePath: abs, content: fileContent });
      setFileDirty(false);
      setPendingFileAction(null);
      await refreshPerFileDiff(activeTab.filePath);
      onFileSaved?.();
      onNotify(`Saved ${activeTab.title}`, 'success');
      return true;
    } catch (err: any) {
      // Clear pending action even on failure so the stale-changes bar doesn't get stuck
      setPendingFileAction(null);
      setFileDirty(false);
      onNotify(err?.message || 'Could not save file', 'error');
      return false;
    }
  };

  const requestOpenInlineFile = (relPath: string) => {
    if (fileEditMode && fileDirty && cleanGitStatusPath(activeTab.filePath || '') !== cleanGitStatusPath(relPath)) {
      setPendingFileAction({ type: 'open', relPath });
      return;
    }
    onOpenFileTab(relPath);
  };

  const renderInlineTreeNodes = (nodes: FileNode[], depth = 0): React.ReactNode =>
    nodes.map((n) => {
      if (n.isDirectory) {
        const isOpen = Boolean(inlineExpanded[n.path]);
        return (
          <div key={n.path}>
            <button
              data-testid="inline-tree-folder"
              className="ag-timeline-row"
              style={{ height: 24, fontSize: 11.5, paddingLeft: 6 + depth * 10 }}
              onClick={async () => {
                const nextOpen = !isOpen;
                setInlineExpanded((prev) => ({ ...prev, [n.path]: nextOpen }));
                if (nextOpen && !n.children) {
                  try {
                    const kids = await window.gravityAPI.listFiles(n.path);
                    setInlineTree((prev) => attachInlineChildren(prev, n.path, Array.isArray(kids) ? kids : []));
                  } catch (err: any) {
                    onNotify(err?.message || 'Could not load folder contents.', 'error');
                  }
                }
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <FolderOpen size={12} color="var(--md-sys-color-primary)" style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
              </span>
            </button>
            {isOpen && n.children && renderInlineTreeNodes(n.children, depth + 1)}
          </div>
        );
      }
      const rel = projectPath && n.path.startsWith(projectPath)
        ? n.path.slice(projectPath.length).replace(/^[\\/]+/, '')
        : n.path;
      return (
        <button
          key={n.path}
          className="ag-timeline-row"
          style={{ height: 24, fontSize: 11.5, paddingLeft: 18 + depth * 10 }}
          onClick={() => requestOpenInlineFile(rel.replace(/\\/g, '/'))}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <FileCode2 size={12} style={{ color: getFileTint(n.name), flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
          </span>
        </button>
      );
    });

  const tabIcon = (tab: WorkbenchTab) => {
    switch (tab.kind) {
      case 'review': return <FileDiff size={12} color="var(--md-sys-color-primary)" />;
      case 'file': return <FileCode2 size={12} style={{ color: getFileTint(tab.filePath || tab.title) }} />;
      case 'image': return <ImageIcon size={12} color="#db2777" />;
      case 'video': return <Film size={12} color="#7c3aed" />;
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
  const sqInput = sqInputs[activeTab.id] || '';
  const sqSending = Boolean(sqSendingMap[activeTab.id]);
  const sqError = sqErrors[activeTab.id] || null;

  useEffect(() => {
    if (activeTab.kind === 'task' && taskOutputRef.current) {
      taskOutputRef.current.scrollTop = taskOutputRef.current.scrollHeight;
    }
  }, [activeTask?.output, activeTab.kind]);

  useEffect(() => {
    if (activeTab.kind === 'side-question' && sqScrollRef.current) {
      sqScrollRef.current.scrollTop = sqScrollRef.current.scrollHeight;
    }
  }, [activeTab.kind, activeSideAgent?.turns?.length, activeSideAgent?.fullOutput, activeSideAgent?.status, sqSending]);

  const requestTabSwitch = (nextTabId: string) => {
    setTabContextMenu(null);
    if (nextTabId !== activeTab.id && activeTab.kind === 'file' && fileEditMode && fileDirty) {
      setPendingFileAction({ type: 'switch-tab', tabId: nextTabId });
      return;
    }
    onSelectTab(nextTabId);
  };

  const requestTabClose = (targetTabId: string) => {
    if (targetTabId === activeTab.id && activeTab.kind === 'file' && fileEditMode && fileDirty) {
      setPendingFileAction({ type: 'close-tab', tabId: targetTabId });
      return;
    }
    onCloseTab(targetTabId);
  };

  const submitSideQuestion = async (overrideQuestion?: string) => {
    const tabId = activeTab.id;
    const q = (overrideQuestion ?? (sqInputs[tabId] || '')).trim();
    if (!q || sqSendingMap[tabId] || activeSideAgent?.status === 'running') return;
    if (!overrideQuestion) setSqInputs((prev) => ({ ...prev, [tabId]: '' }));
    setSqErrors((prev) => ({ ...prev, [tabId]: null }));
    setSqSendingMap((prev) => ({ ...prev, [tabId]: true }));
    try {
      if (activeSideAgent) {
        await onMessageSideAgent(activeSideAgent.id, q);
      } else {
        onRenameTab?.(tabId, q.slice(0, 26));
        const created = await onSpawnSideQuestionAgent(q, activeTab.initialQuote);
        if (created?.id) {
          setSqLinkedAgentId((prev) => ({ ...prev, [tabId]: created.id }));
          props.onOpenTab({
            ...activeTab,
            title: q.slice(0, 26),
            sideAgentId: created.id
          });
        } else {
          setSqErrors((prev) => ({
            ...prev,
            [tabId]: 'Open a project folder first to run a Side Question.'
          }));
        }
      }
    } catch (err: any) {
      setSqErrors((prev) => ({
        ...prev,
        [tabId]: err?.message || 'Could not answer side question right now.'
      }));
    } finally {
      setSqSendingMap((prev) => ({ ...prev, [tabId]: false }));
    }
  };

  const filteredLauncherFiles = useMemo(() => {
    const q = launcherQuery.trim().toLowerCase();
    if (!q || /^https?:\/\//i.test(q) || q.startsWith('localhost')) return [];
    return workspaceFiles.filter((f) => f.toLowerCase().includes(q)).slice(0, 12);
  }, [launcherQuery, workspaceFiles]);

  useEffect(() => {
    setLauncherSelectedIdx(0);
  }, [launcherQuery]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflow: 'hidden' }}>
      {/* Dynamic Workbench Tab Strip */}
      <div className="ag-workbench-tabbar" data-testid="workbench-tab-strip">
        <div
          ref={tabsScrollRef}
          className="ag-workbench-tabs-scroll"
          style={{ paddingRight: 8 }}
          onWheel={(e) => {
            if (tabsScrollRef.current && Math.abs(e.deltaY) > 0) {
              tabsScrollRef.current.scrollLeft += e.deltaY;
            }
          }}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                draggable={Boolean(onReorderTabs)}
                onDragStart={() => setDragWbTabId(tab.id)}
                onDragOver={(e) => {
                  if (!dragWbTabId || dragWbTabId === tab.id) return;
                  e.preventDefault();
                  setDropWbTabId(tab.id);
                }}
                onDrop={() => {
                  if (dragWbTabId && dragWbTabId !== tab.id) {
                    onReorderTabs?.(dragWbTabId, tab.id);
                  }
                  setDragWbTabId(null);
                  setDropWbTabId(null);
                }}
                onDragEnd={() => {
                  setDragWbTabId(null);
                  setDropWbTabId(null);
                }}
                onClick={() => requestTabSwitch(tab.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTabContextMenu({
                    tabId: tab.id,
                    x: Math.max(8, Math.min(e.clientX, window.innerWidth - 200)),
                    y: Math.max(8, Math.min(e.clientY, window.innerHeight - 150))
                  });
                }}
                onMouseDown={(e) => {
                  if (e.button === 1 && tab.closable !== false && tabs.length > 1) {
                    e.preventDefault();
                    requestTabClose(tab.id);
                  }
                }}
                title={tab.filePath || tab.title}
                className={`ag-workbench-tab ${isActive ? 'active' : ''} ${dropWbTabId === tab.id ? 'ag-drop-target' : ''}`}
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
                      requestTabClose(tab.id);
                    }}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {tabContextMenu && (
          <div
            className="ag-context-menu"
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {tabs.length > 1 && (
              <button
                className="ag-timeline-row"
                onClick={() => {
                  const tid = tabContextMenu.tabId;
                  setTabContextMenu(null);
                  requestTabClose(tid);
                }}
              >
                <span>Close Tab</span>
              </button>
            )}
            {tabs.length > 1 && onCloseOtherTabs && (
              <button
                className="ag-timeline-row"
                onClick={() => {
                  onCloseOtherTabs(tabContextMenu.tabId);
                  setTabContextMenu(null);
                }}
              >
                <span>Close Other Tabs</span>
              </button>
            )}
            {onCloseTabsToRight && tabs.findIndex((t) => t.id === tabContextMenu.tabId) < tabs.length - 1 && (
              <button
                className="ag-timeline-row"
                onClick={() => {
                  onCloseTabsToRight(tabContextMenu.tabId);
                  setTabContextMenu(null);
                }}
              >
                <span>Close Tabs to the Right</span>
              </button>
            )}
          </div>
        )}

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
                data-testid="launcher-search-input"
                className="m3-input"
                autoFocus
                style={{ height: 34, paddingLeft: 32, paddingRight: launcherQuery ? 30 : 12, fontSize: 12.5, borderRadius: 10 }}
                placeholder="Search files or enter a URL..."
                value={launcherQuery}
                onChange={(e) => setLauncherQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && filteredLauncherFiles.length > 0) {
                    e.preventDefault();
                    setLauncherSelectedIdx((i) => (i + 1) % filteredLauncherFiles.length);
                    return;
                  }
                  if (e.key === 'ArrowUp' && filteredLauncherFiles.length > 0) {
                    e.preventDefault();
                    setLauncherSelectedIdx((i) => (i - 1 + filteredLauncherFiles.length) % filteredLauncherFiles.length);
                    return;
                  }
                  if (e.key === 'Escape' && launcherQuery) {
                    e.preventDefault();
                    setLauncherQuery('');
                    return;
                  }
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && launcherQuery.trim()) {
                    const q = launcherQuery.trim();
                    const isExplicitUrl = /^https?:\/\//i.test(q) || /^localhost\b/i.test(q);
                    if (isExplicitUrl) {
                      const target = /^https?:\/\//i.test(q) ? q : `http://${q}`;
                      setLauncherQuery('');
                      onOpenBrowserUrl(target);
                    } else if (filteredLauncherFiles.length > 0) {
                      const picked = filteredLauncherFiles[Math.min(launcherSelectedIdx, filteredLauncherFiles.length - 1)];
                      setLauncherQuery('');
                      onOpenFileTab(picked);
                    } else if (looksLikeBrowserUrl(q)) {
                      const target = /^https?:\/\//i.test(q) ? q : `https://${q}`;
                      setLauncherQuery('');
                      onOpenBrowserUrl(target);
                    }
                  }
                }}
              />
              {launcherQuery && (
                <button
                  className="m3-icon-btn"
                  style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 22, height: 22, fontSize: 13 }}
                  onClick={() => setLauncherQuery('')}
                  title="Clear search"
                >
                  ×
                </button>
              )}
            </div>

            {looksLikeBrowserUrl(launcherQuery) && (
              <button
                className="ag-timeline-row"
                onClick={() => {
                  const q = launcherQuery.trim();
                  const target = /^https?:\/\//i.test(q)
                    ? q
                    : q.startsWith('localhost') || q.startsWith('127.')
                      ? `http://${q}`
                      : `https://${q}`;
                  setLauncherQuery('');
                  onOpenBrowserUrl(target);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Globe size={13} color="var(--md-sys-color-primary)" />
                  <span>Open URL in Browser: <strong>{launcherQuery.trim()}</strong></span>
                </span>
              </button>
            )}

            {filteredLauncherFiles.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', padding: '2px 6px' }}>
                  Matching Workspace Files ({filteredLauncherFiles.length})
                </div>
                {filteredLauncherFiles.map((f, idx) => (
                  <button
                    key={f}
                    className="ag-timeline-row"
                    style={{
                      background: idx === launcherSelectedIdx ? 'var(--md-sys-color-secondary-container)' : undefined,
                      color: idx === launcherSelectedIdx ? 'var(--md-sys-color-on-secondary-container)' : undefined
                    }}
                    onMouseEnter={() => setLauncherSelectedIdx(idx)}
                    onClick={() => {
                      setLauncherQuery('');
                      onOpenFileTab(f);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <FileCode2 size={13} style={{ color: getFileTint(f), flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : launcherQuery.trim() && !looksLikeBrowserUrl(launcherQuery) ? (
              <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', padding: '4px 6px' }}>
                No workspace files match &ldquo;{launcherQuery.trim()}&rdquo;.
              </div>
            ) : null}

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
                  label: 'Files',
                  Icon: FolderTree,
                  onClick: () => props.onOpenTab({ id: 'tab-files', kind: 'files', title: 'Files', closable: true })
                },
                {
                  id: 'browser',
                  label: 'Browser',
                  Icon: Globe,
                  onClick: () => props.onOpenTab({ id: 'tab-browser', kind: 'browser', title: 'Browser', closable: true })
                },
                {
                  id: 'side-question',
                  label: 'Side Question',
                  Icon: MessageSquarePlus,
                  onClick: () => onOpenSideQuestionTab()
                },
                {
                  id: 'notepad',
                  label: 'Notes',
                  Icon: NotebookPen,
                  onClick: () => props.onOpenTab({ id: 'tab-notepad', kind: 'notepad', title: 'Notes', closable: true })
                },
                {
                  id: 'plan',
                  label: 'Artifacts',
                  Icon: FileText,
                  onClick: () => props.onOpenTab({ id: 'tab-plan', kind: 'plan', title: 'Artifacts', closable: true })
                },
                {
                  id: 'team',
                  label: 'Agents',
                  Icon: Users,
                  onClick: () => props.onOpenTab({ id: 'tab-team', kind: 'team', title: 'Agents', closable: true })
                },
                {
                  id: 'customize',
                  label: 'Style',
                  Icon: Palette,
                  onClick: () => props.onOpenTab({ id: 'tab-customize', kind: 'customize', title: 'Style', closable: true })
                },
                {
                  id: 'plugins',
                  label: 'Plugins & Accounts',
                  Icon: Plug,
                  onClick: onOpenPluginsView
                },
                {
                  id: 'terminal',
                  label: 'Terminal',
                  Icon: TerminalIcon,
                  onClick: () => props.onOpenTab({ id: 'tab-terminal', kind: 'terminal', title: 'Terminal', closable: true })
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
                    onClick={() => {
                      const existing = tabs.find(
                        (t) =>
                          t.kind === 'side-question' &&
                          (t.sideAgentId === sq.id || sqLinkedAgentId[t.id] === sq.id)
                      );
                      if (existing) {
                        requestTabSwitch(existing.id);
                        return;
                      }
                      props.onOpenTab({
                        id: `sq-existing-${sq.id}`,
                        kind: 'side-question',
                        title: sq.prompt.slice(0, 24) || 'Side Question',
                        closable: true,
                        sideAgentId: sq.id
                      });
                    }}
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
                padding: '6px 10px',
                borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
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
                {(() => {
                  const visibleDiffs = reviewDiffFiles.filter(
                    (f) => !reviewFilter.trim() || f.path.toLowerCase().includes(reviewFilter.toLowerCase())
                  );
                  const allCollapsedNow =
                    visibleDiffs.length > 0 && visibleDiffs.every((f) => Boolean(collapsedDiffFiles[f.path]));
                  return (
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      disabled={visibleDiffs.length === 0}
                      onClick={() => {
                        const next = !allCollapsedNow;
                        const map: Record<string, boolean> = { ...collapsedDiffFiles };
                        visibleDiffs.forEach((f) => { map[f.path] = next; });
                        setCollapsedDiffFiles(map);
                      }}
                    >
                      {allCollapsedNow ? 'Expand all' : 'Collapse all'}
                    </button>
                  );
                })()}
                <button
                  className="m3-icon-btn"
                  style={{ width: 25, height: 25 }}
                  onClick={loadReviewDiff}
                  title="Refresh diff"
                >
                  <RefreshCw size={12} />
                </button>
                {reviewRawDiff && (
                  <button
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(reviewRawDiff);
                        onNotify('Copied full Git diff', 'success');
                      } catch (err: any) {
                        onNotify(err?.message || 'Could not copy diff.', 'error');
                      }
                    }}
                    title="Copy full Git diff"
                  >
                    <Copy size={12} />
                  </button>
                )}
                <button
                  className="m3-chip"
                  style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                  disabled={!effectiveReviewRoot || checkpointBusy}
                  title="Save a safe snapshot of your project changes"
                  onClick={async () => {
                    if (!effectiveReviewRoot || checkpointBusy) return;
                    setCheckpointBusy(true);
                    try {
                      const res = await window.gravityAPI.createGitCheckpoint({
                        projectDir: effectiveReviewRoot,
                        label: 'review'
                      });
                      onNotify(
                        res?.message || 'Git checkpoint checked',
                        res?.ok ? 'success' : 'error'
                      );
                    } catch (err: any) {
                      onNotify(err?.message || 'Could not create Git checkpoint', 'error');
                    } finally {
                      setCheckpointBusy(false);
                    }
                  }}
                >
                  <GitBranch size={11} /> {checkpointBusy ? 'Saving...' : 'Checkpoint'}
                </button>
              </div>
            </div>

            {attachedWorkspaces.length > 1 && (
              <div style={{ padding: '5px 10px', borderBottom: '1px solid var(--md-sys-color-outline-variant)', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {attachedWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    className={`m3-chip ${effectiveReviewRoot === ws.path ? 'active' : ''}`}
                    style={{ height: 22, fontSize: 10.5, borderRadius: 9999, padding: '0 8px' }}
                    onClick={() => setReviewRoot(ws.path)}
                    title={`${ws.path} (${ws.access})`}
                  >
                    {ws.name}{ws.access === 'read-only' ? ' · RO' : ''}
                  </button>
                ))}
              </div>
            )}

            {reviewDiffFiles.length > 4 && (
              <div style={{ padding: '6px 10px', borderBottom: '1px solid var(--md-sys-color-outline-variant)' }}>
                <input
                  className="m3-input"
                  style={{ height: 26, fontSize: 11.5, borderRadius: 8 }}
                  placeholder="Filter changed files..."
                  value={reviewFilter}
                  onChange={(e) => setReviewFilter(e.target.value)}
                />
              </div>
            )}

            <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {reviewLoading ? (
                <div style={{ padding: 20, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <Loader2 size={14} className="pulse-dot" /> Loading changes...
                </div>
              ) : reviewDiffFiles.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  All clean — no uncommitted changes yet.
                </div>
              ) : (() => {
                const visibleDiffs = reviewDiffFiles.filter(
                  (f) => !reviewFilter.trim() || f.path.toLowerCase().includes(reviewFilter.toLowerCase())
                );
                if (visibleDiffs.length === 0) {
                  return (
                    <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                      <div>No changed files match &ldquo;{reviewFilter}&rdquo;.</div>
                      <button
                        className="m3-btn m3-btn-tonal"
                        style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                        onClick={() => setReviewFilter('')}
                      >
                        Clear Filter
                      </button>
                    </div>
                  );
                }
                return visibleDiffs.map((file) => {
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
                            {file.isDeleted && (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: 9999,
                                  background: 'var(--md-sys-color-error-container)',
                                  color: 'var(--md-sys-color-on-error-container)'
                                }}
                              >
                                Deleted
                              </span>
                            )}
                            <span style={{ fontSize: 11, color: '#16a34a', fontWeight: 600 }}>+{file.additions}</span>
                            <span style={{ fontSize: 11, color: '#dc2626', fontWeight: 600 }}>-{file.deletions}</span>
                            <button
                              className="m3-chip"
                              style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                              disabled={Boolean(file.isDeleted)}
                              title={file.isDeleted ? 'File was deleted in working tree' : 'Open file in editor tab'}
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
                                      onClick={() => {
                                        onInsertTextToChat(`Regarding \`${file.path}\` diff (\`${line.slice(0, 60).trim()}\`): `);
                                        onNotify('Added diff comment reference to Chat', 'info');
                                      }}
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
                  });
              })()}
            </div>
          </div>
        )}

        {/* 3. INTERCONNECTED FILE VIEWER / EDITOR TAB */}
        {activeTab.kind === 'file' && (
          <div
            data-testid="workbench-file-tab"
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                e.stopPropagation();
                setFileViewMode('code');
                setFileFindOpen((v) => !v);
                setTimeout(() => fileFindInputRef.current?.focus(), 40);
              }
            }}
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative', outline: 'none' }}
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
                  data-testid="file-inline-tree-toggle"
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
                  {fileContent ? ` · ${fileContent.split(/\r?\n/).length}L` : ''}
                  {fileDirty ? ' •' : ''}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                {perFileDiff && (
                  <button
                    className={`m3-chip ${fileViewMode === 'diff' ? 'active' : ''}`}
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={() => {
                      const nextMode = fileViewMode === 'code' ? 'diff' : 'code';
                      setFileViewMode(nextMode);
                      if (nextMode === 'diff') setFileEditMode(false);
                    }}
                  >
                    {fileViewMode === 'diff' ? 'Code' : `Diff (+${perFileDiff.additions} -${perFileDiff.deletions})`}
                  </button>
                )}
                <button
                  data-testid="file-find-toggle"
                  className={`m3-icon-btn ${fileFindOpen ? 'active' : ''}`}
                  style={{ width: 25, height: 25 }}
                  disabled={fileLoading || Boolean(fileError)}
                  onClick={() => {
                    setFileViewMode('code');
                    setFileFindOpen((v) => {
                      const next = !v;
                      if (next) setTimeout(() => fileFindInputRef.current?.focus(), 40);
                      return next;
                    });
                  }}
                  title="Find inside file (Ctrl+F)"
                >
                  <Search size={12} />
                </button>
                <button
                  data-testid="file-reload-btn"
                  className="m3-icon-btn"
                  style={{ width: 25, height: 25 }}
                  disabled={fileLoading}
                  onClick={() => {
                    if (fileEditMode && fileDirty) {
                      setPendingFileAction({ type: 'reload' });
                      return;
                    }
                    loadFileTabContent(activeTab.filePath);
                  }}
                  title="Reload file from disk"
                >
                  <RefreshCw size={12} />
                </button>
                <button
                  data-testid="file-edit-toggle"
                  className={`m3-chip ${fileEditMode ? 'active' : ''}`}
                  style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                  disabled={fileLoading || Boolean(fileError)}
                  onClick={() => {
                    if (fileEditMode && fileDirty) {
                      setPendingFileAction({ type: 'readview' });
                      return;
                    }
                    const nextEdit = !fileEditMode;
                    setFileEditMode(nextEdit);
                    if (nextEdit) {
                      setFileViewMode('code');
                      setFileFindOpen(false);
                    }
                  }}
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
                <div ref={fileMenuRef} style={{ position: 'relative', display: 'inline-flex' }}>
                  <button
                    data-testid="file-more-menu-btn"
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    onClick={() => setFileMenuOpen((v) => !v)}
                    title="File actions"
                  >
                    <MoreVertical size={13} />
                  </button>

                  {fileMenuOpen && activeTab.filePath && (
                    <div
                      data-testid="file-more-menu"
                      className="ag-context-menu"
                      style={{ position: 'absolute', top: 30, right: 0 }}
                    >
                      <button
                        className="ag-timeline-row"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(fileContent);
                            onNotify('Copied file content', 'success');
                          } catch (err: any) {
                            onNotify(err?.message || 'Could not copy file content.', 'error');
                          }
                          setFileMenuOpen(false);
                        }}
                      >
                        <span>Copy Content</span>
                      </button>
                      <button
                        className="ag-timeline-row"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(`@${activeTab.filePath}`);
                            onNotify(`Copied @${activeTab.filePath}`, 'success');
                          } catch (err: any) {
                            onNotify(err?.message || 'Could not copy path.', 'error');
                          }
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
                        data-testid="file-menu-download"
                        className="ag-timeline-row"
                        onClick={() => {
                          const blob = new Blob([fileContent], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = activeTab.filePath!.split(/[\\/]/).pop() || 'file.txt';
                          a.click();
                          URL.revokeObjectURL(url);
                          setFileMenuOpen(false);
                        }}
                      >
                        <span>Download File</span>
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
                </div>
              </div>
            </div>

            {pendingFileAction && (
              <div
                style={{
                  padding: '6px 10px',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  background: 'var(--md-sys-color-secondary-container)',
                  color: 'var(--md-sys-color-on-secondary-container)',
                  fontSize: 11.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  flexWrap: 'wrap'
                }}
              >
                <span>You have unsaved edits in {activeTab.title}.</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                    onClick={async () => {
                      const action = pendingFileAction;
                      const ok = await handleSaveFile();
                      if (!ok) return;
                      if (action.type === 'open' && action.relPath) onOpenFileTab(action.relPath);
                      else if (action.type === 'readview') setFileEditMode(false);
                      else if (action.type === 'reload') loadFileTabContent(activeTab.filePath);
                      else if (action.type === 'switch-tab' && action.tabId) onSelectTab(action.tabId);
                      else if (action.type === 'close-tab' && action.tabId) onCloseTab(action.tabId);
                    }}
                  >
                    Save
                  </button>
                  <button
                    className="m3-chip"
                    style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                    onClick={() => {
                      const action = pendingFileAction;
                      setPendingFileAction(null);
                      setFileDirty(false);
                      if (action.type === 'open' && action.relPath) {
                        onOpenFileTab(action.relPath);
                      } else if (action.type === 'switch-tab' && action.tabId) {
                        setFileEditMode(false);
                        onSelectTab(action.tabId);
                      } else if (action.type === 'close-tab' && action.tabId) {
                        setFileEditMode(false);
                        onCloseTab(action.tabId);
                      } else {
                        loadFileTabContent(activeTab.filePath);
                      }
                    }}
                  >
                    Discard
                  </button>
                  <button
                    className="m3-btn m3-btn-text"
                    style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                    onClick={() => setPendingFileAction(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {fileFindOpen && !fileEditMode && fileViewMode === 'code' && (
              <div
                data-testid="file-find-bar"
                style={{
                  padding: '5px 10px',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  background: 'var(--md-sys-color-surface-container)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6
                }}
              >
                <Search size={12} color="var(--md-sys-color-primary)" />
                <input
                  ref={fileFindInputRef}
                  data-testid="file-find-input"
                  className="m3-input"
                  style={{ height: 24, fontSize: 11.5, padding: '0 8px', flex: 1 }}
                  placeholder="Find in file..."
                  value={fileFindQuery}
                  onChange={(e) => setFileFindQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && fileFindMatchLines.length > 0) {
                      e.preventDefault();
                      setFileFindIdx((i) =>
                        e.shiftKey
                          ? (i - 1 + fileFindMatchLines.length) % fileFindMatchLines.length
                          : (i + 1) % fileFindMatchLines.length
                      );
                    } else if (e.key === 'Escape') {
                      setFileFindOpen(false);
                      setFileFindQuery('');
                    }
                  }}
                />
                {fileFindQuery.trim() && (
                  <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', whiteSpace: 'nowrap' }}>
                    {fileFindMatchLines.length > 0
                      ? `${fileFindIdx + 1}/${fileFindMatchLines.length}`
                      : '0 matches'}
                  </span>
                )}
                {fileFindMatchLines.length > 1 && (
                  <>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() =>
                        setFileFindIdx((i) => (i - 1 + fileFindMatchLines.length) % fileFindMatchLines.length)
                      }
                      title="Previous match"
                    >
                      ▲
                    </button>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setFileFindIdx((i) => (i + 1) % fileFindMatchLines.length)}
                      title="Next match"
                    >
                      ▼
                    </button>
                  </>
                )}
                <button
                  className="m3-icon-btn"
                  style={{ width: 22, height: 22 }}
                  onClick={() => {
                    setFileFindOpen(false);
                    setFileFindQuery('');
                  }}
                  title="Close search"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
              {showInlineTree && (
                <div
                  data-testid="file-inline-tree-panel"
                  style={{
                    width: 190,
                    flexShrink: 0,
                    borderRight: '1px solid var(--md-sys-color-outline-variant)',
                    overflowY: 'auto',
                    padding: 6,
                    background: 'var(--md-sys-color-surface-container-low)'
                  }}
                >
                  {renderInlineTreeNodes(inlineTree)}
                </div>
              )}

              <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', background: 'var(--md-sys-color-surface-container-lowest)' }}>
                {fileLoading ? (
                  <div style={{ padding: 20, fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Loader2 size={13} className="pulse-dot" /> Loading file...
                  </div>
                ) : fileError ? (
                  <div style={{ padding: 28, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, textAlign: 'center', fontSize: 12.5 }}>
                    <span className="m3-chip" style={{ fontSize: 11, fontFamily: 'var(--md-font-mono)' }}>
                      {(activeTab.filePath?.split('.').pop() || 'FILE').toUpperCase()}
                    </span>
                    <div style={{ color: 'var(--md-sys-color-on-surface)', fontWeight: 500 }}>
                      {activeTab.filePath?.split(/[\\/]/).pop()}
                    </div>
                    <div style={{ color: 'var(--md-sys-color-on-surface-variant)', maxWidth: 320 }}>
                      {fileError}
                    </div>
                    {activeTab.filePath && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                        <button
                          className="m3-btn m3-btn-filled"
                          style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                          onClick={() => window.gravityAPI.openPath(resolveAbsPath(projectPath, activeTab.filePath!))}
                        >
                          Open with System App
                        </button>
                        <button
                          className="m3-chip"
                          style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                          onClick={() => window.gravityAPI.revealFile(resolveAbsPath(projectPath, activeTab.filePath!))}
                        >
                          <FolderOpen size={12} /> Show in Folder
                        </button>
                      </div>
                    )}
                    {activeTab.filePath && (
                      <OcrToolsBar
                        filePath={resolveAbsPath(projectPath, activeTab.filePath)}
                        onSendToChat={(text) => onInsertMention(`${activeTab.filePath}\n\n${text.slice(0, 2000)}`)}
                        onNotify={onNotify}
                      />
                    )}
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
                      } else if (e.key === 'Tab' && !e.shiftKey) {
                        e.preventDefault();
                        const el = e.currentTarget;
                        const s = el.selectionStart;
                        const end = el.selectionEnd;
                        const next = fileContent.slice(0, s) + '  ' + fileContent.slice(end);
                        setFileContent(next);
                        setFileDirty(true);
                        requestAnimationFrame(() => {
                          el.selectionStart = el.selectionEnd = s + 2;
                        });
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
                      const isFindActive =
                        fileFindOpen &&
                        fileFindMatchLines.length > 0 &&
                        fileFindMatchLines[Math.min(fileFindIdx, fileFindMatchLines.length - 1)] === ln;
                      const isFindMatch = fileFindOpen && fileFindMatchLines.includes(ln);
                      return (
                        <div
                          key={ln}
                          data-line={ln}
                          className={
                            isFindActive
                              ? 'ag-line-highlight ag-search-hit-active'
                              : inRange || isFindMatch
                                ? 'ag-line-highlight'
                                : undefined
                          }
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
            <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Drag across the image to select a region to comment
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                {resolvedImgUrl && !imgLoadError && (
                  <>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setImgZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                      title="Zoom out image"
                    >
                      <ZoomOut size={11} />
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 22, fontSize: 10.5, padding: '0 6px' }}
                      onClick={() => setImgZoom(1)}
                      title="Reset image zoom to 100%"
                    >
                      {Math.round(imgZoom * 100)}%
                    </button>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setImgZoom((z) => Math.min(2, Number((z + 0.2).toFixed(2))))}
                      title="Zoom in image"
                    >
                      <ZoomIn size={11} />
                    </button>
                    {imgRegion && (
                      <button
                        className="m3-chip"
                        style={{ height: 23, fontSize: 11, padding: '0 8px' }}
                        onClick={() => setImgRegion(null)}
                      >
                        Reset Region
                      </button>
                    )}
                    <button
                      className="m3-chip"
                      style={{ height: 23, fontSize: 11, padding: '0 8px' }}
                      onClick={() => {
                        const a = document.createElement('a');
                        a.href = resolvedImgUrl;
                        a.download = activeTab.imageLabel || 'image-preview.png';
                        a.click();
                      }}
                    >
                      <Download size={11} /> Download
                    </button>
                    {activeTab.filePath && (
                      <>
                        <button
                          className="m3-chip"
                          style={{ height: 23, fontSize: 11, padding: '0 8px' }}
                          title="Open folder with this file selected"
                          onClick={() => window.gravityAPI?.revealFile?.(resolveAbsPath(projectPath, activeTab.filePath!))}
                        >
                          <FolderOpen size={11} /> Show in Folder
                        </button>
                        <button
                          className="m3-chip"
                          style={{ height: 23, fontSize: 11, padding: '0 8px' }}
                          title="Copy full file path"
                          onClick={() => {
                            const abs = resolveAbsPath(projectPath, activeTab.filePath!);
                            navigator.clipboard?.writeText(abs).catch(() => {});
                            onNotify('Copied image path', 'success');
                          }}
                        >
                          <Copy size={11} /> Copy Path
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
            {resolvedImgUrl && !imgLoadError ? (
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
                  setImgRegion((cur) => (cur && (cur.w < 12 || cur.h < 12) ? null : cur));
                }}
              >
                <img
                  src={resolvedImgUrl}
                  alt={activeTab.imageLabel || activeTab.title}
                  draggable={false}
                  onError={() => setImgLoadError(true)}
                  style={{
                    maxWidth: imgZoom === 1 ? '100%' : undefined,
                    width: imgZoom === 1 ? undefined : `${Math.round(imgZoom * 100)}%`,
                    maxHeight: imgZoom === 1 ? 420 : undefined,
                    display: 'block'
                  }}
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
                  placeholder="Leave a comment about this region (Enter to attach)..."
                  value={imgComment}
                  onChange={(e) => setImgComment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && imgComment.trim()) {
                      const regionStr = `${imgRegion.w}x${imgRegion.h} at (${imgRegion.x},${imgRegion.y})`;
                      onInsertImageRegionComment(
                        activeTab.imageLabel || activeTab.title,
                        resolvedImgUrl,
                        regionStr,
                        imgComment.trim()
                      );
                      onNotify('Attached image region comment to Chat', 'success');
                      setImgRegion(null);
                      setImgComment('');
                    } else if (e.key === 'Escape') {
                      setImgRegion(null);
                    }
                  }}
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
                      onNotify('Attached image region comment to Chat', 'success');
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

        {/* 4B. INTERCONNECTED VIDEO PREVIEW + EXPLORER REVEAL + REFERENCE IN CHAT */}
        {activeTab.kind === 'video' && activeTab.filePath && (() => {
          const absVid = resolveAbsPath(projectPath, activeTab.filePath);
          const mediaUrl = `gravity-media://local/?path=${encodeURIComponent(absVid)}`;
          return (
            <div
              data-testid="workbench-video-tab"
              style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeTab.title}
                  </div>
                  <div style={{ fontSize: 10.5, opacity: 0.68, fontFamily: 'var(--md-font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={absVid}>
                    {absVid}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                    title="Open File Explorer with this video selected"
                    onClick={() => window.gravityAPI?.revealFile?.(absVid)}
                  >
                    <FolderOpen size={12} /> Show in Folder
                  </button>
                  <button
                    className="m3-chip"
                    style={{ height: 26, fontSize: 11, padding: '0 9px' }}
                    title="Copy full path"
                    onClick={() => {
                      navigator.clipboard?.writeText(absVid).catch(() => {});
                      onNotify('Copied video path', 'success');
                    }}
                  >
                    <Copy size={11} /> Copy Path
                  </button>
                  <button
                    className="m3-chip"
                    style={{ height: 26, fontSize: 11, padding: '0 9px' }}
                    title="Attach path into chat composer to edit or follow up"
                    onClick={() => {
                      onInsertTextToChat(`"${absVid}" `);
                      onNotify('Inserted video reference into chat', 'success');
                    }}
                  >
                    <Send size={11} /> Reference in Chat
                  </button>
                </div>
              </div>
              <div style={{ width: '100%', background: '#000', borderRadius: 12, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 280 }}>
                <video
                  key={mediaUrl}
                  controls
                  playsInline
                  preload="metadata"
                  src={mediaUrl}
                  style={{ width: '100%', maxHeight: '72vh', display: 'block', background: '#000' }}
                />
              </div>
            </div>
          );
        })()}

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
                  {activeTask.status !== 'running' && activeTask.source === 'terminal' && activeTask.command && (
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      disabled={terminalRunning}
                      onClick={() => {
                        recordTermHistory(activeTask.command!);
                        onRunTerminalCommand(activeTask.command!);
                        props.onOpenTab({ id: 'tab-terminal', kind: 'terminal', title: 'Terminal', closable: true });
                      }}
                      title="Re-run this command in Terminal"
                    >
                      <RotateCw size={11} /> Re-run
                    </button>
                  )}
                  <button
                    className="m3-icon-btn"
                    style={{ width: 24, height: 24 }}
                    disabled={!activeTask.output?.trim()}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(activeTask.output);
                        onNotify('Copied task output', 'success');
                      } catch (err: any) {
                        onNotify(err?.message || 'Could not copy task output.', 'error');
                      }
                    }}
                    title="Copy output"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    disabled={!activeTask.output?.trim()}
                    onClick={() =>
                      onInsertTextToChat(
                        `Analyze this output from "${activeTask.title}":\n\`\`\`\n${activeTask.output.slice(-3000)}\n\`\`\``
                      )
                    }
                  >
                    Send to Chat
                  </button>
                  {onRemoveBackgroundTask && activeTask.status !== 'running' && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 24, height: 24 }}
                      title="Remove from history"
                      onClick={() => {
                        onRemoveBackgroundTask(activeTask.id);
                        onCloseTab(activeTab.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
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
                <div ref={taskOutputRef} style={{ flex: 1, overflowY: 'auto', padding: '8px 0', fontFamily: 'var(--md-font-mono)', fontSize: 11.5, lineHeight: 1.5 }}>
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
        {activeTab.kind === 'side-question' && (() => {
          const sqTurns =
            activeSideAgent && Array.isArray(activeSideAgent.turns) && activeSideAgent.turns.length > 0
              ? activeSideAgent.turns
              : activeSideAgent
                ? [
                    { role: 'user' as const, text: activeSideAgent.prompt, createdAt: activeSideAgent.createdAt },
                    ...(activeSideAgent.fullOutput || activeSideAgent.summary
                      ? [
                          {
                            role: 'assistant' as const,
                            text: activeSideAgent.fullOutput || activeSideAgent.summary,
                            createdAt: activeSideAgent.completedAt || activeSideAgent.createdAt
                          }
                        ]
                      : [])
                  ]
                : [];
          const latestAssistantTurn = [...sqTurns].reverse().find((t) => t.role === 'assistant');
          const sqLatestAnswer =
            latestAssistantTurn?.text || activeSideAgent?.fullOutput || activeSideAgent?.summary || '';
          const sqFullTranscript = sqTurns
            .map((t) => `${t.role === 'user' ? 'You' : 'Side Answer'}: ${t.text}`)
            .join('\n\n') || sqLatestAnswer;
          const sqCanRetry = Boolean(
            activeSideAgent &&
              activeSideAgent.status !== 'running' &&
              (activeSideAgent.status === 'error' || sqError)
          );
          return (
          <div
            data-testid="workbench-side-question-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 10, gap: 8 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                Side Question {activeSideAgent?.status === 'running' || sqSending ? '· Thinking...' : ''}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {activeSideAgent?.status === 'running' && onStopSideAgent && (
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px', color: 'var(--md-sys-color-error)' }}
                    onClick={() => onStopSideAgent(activeSideAgent.id)}
                  >
                    <Square size={10} /> Stop
                  </button>
                )}
                {sqCanRetry && (
                  <button
                    className="m3-chip"
                    style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                    onClick={() => {
                      const lastUser = [...sqTurns].reverse().find((t) => t.role === 'user');
                      if (lastUser?.text) submitSideQuestion(lastUser.text);
                    }}
                  >
                    <RotateCw size={10} /> Retry
                  </button>
                )}
                {sqFullTranscript && (
                  <>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(sqFullTranscript);
                          setSqCopied(true);
                          if (sqCopyTimerRef.current) clearTimeout(sqCopyTimerRef.current);
                          sqCopyTimerRef.current = setTimeout(() => setSqCopied(false), 1400);
                        } catch (err: any) {
                          onNotify(err?.message || 'Could not copy side question.', 'error');
                        }
                      }}
                    >
                      {sqCopied ? <Check size={11} /> : <Copy size={11} />}
                      {sqCopied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => {
                        const txt = sqLatestAnswer || sqFullTranscript;
                        const clipped = txt.length > 3000 ? `${txt.slice(0, 3000)}\n...[truncated]` : txt;
                        onInsertTextToChat(clipped);
                        if (txt.length > 3000) onNotify('Inserted first 3,000 chars into Chat.', 'info');
                      }}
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
                <button
                  className="m3-icon-btn"
                  style={{ width: 20, height: 20 }}
                  onClick={() => setSqErrors((prev) => ({ ...prev, [activeTab.id]: null }))}
                >
                  <X size={11} />
                </button>
              </div>
            )}

            <div ref={sqScrollRef} style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {!activeSideAgent ? (
                <div style={{ margin: 'auto', textAlign: 'center', maxWidth: 280, fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  Ask a quick side question without interrupting the main conversation.
                </div>
              ) : (
                <>
                  {sqTurns.map((turn, idx) =>
                    turn.role === 'user' ? (
                      <div
                        key={idx}
                        style={{
                          alignSelf: 'flex-end',
                          maxWidth: '88%',
                          padding: '8px 11px',
                          borderRadius: 12,
                          background: 'var(--md-sys-color-primary-container)',
                          color: 'var(--md-sys-color-on-primary-container)',
                          fontSize: 12.5,
                          whiteSpace: 'pre-wrap'
                        }}
                      >
                        {turn.text}
                      </div>
                    ) : (
                      <div key={idx} className="md-prose" style={{ fontSize: 12.5 }}>
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => (
                              <a
                                href={href}
                                onClick={(e) => {
                                  e.preventDefault();
                                  if (href && /^https?:\/\//i.test(href)) {
                                    window.gravityAPI.openExternal(href);
                                  }
                                }}
                                style={{ color: 'var(--md-sys-color-primary)', cursor: 'pointer' }}
                              >
                                {children}
                              </a>
                            )
                          }}
                        >
                          {turn.text}
                        </ReactMarkdown>
                      </div>
                    )
                  )}
                  {(activeSideAgent.status === 'running' || sqSending) && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, opacity: 0.75, fontSize: 12 }}>
                      <Loader2 size={13} className="pulse-dot" /> Investigating in parallel...
                    </div>
                  )}
                </>
              )}
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="m3-input"
                style={{ flex: 1, height: 34, fontSize: 12.5, borderRadius: 10 }}
                placeholder={activeSideAgent?.status === 'running' ? 'Waiting for reply...' : 'Ask a quick side question without leaving your main chat...'}
                value={sqInput}
                disabled={sqSending || activeSideAgent?.status === 'running'}
                onChange={(e) =>
                  setSqInputs((prev) => ({ ...prev, [activeTab.id]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && sqInput.trim() && !sqSending) {
                    submitSideQuestion();
                  }
                }}
              />
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 34, padding: '0 12px', borderRadius: 10 }}
                disabled={!sqInput.trim() || sqSending || activeSideAgent?.status === 'running'}
                onClick={() => submitSideQuestion()}
              >
                <Send size={13} />
              </button>
            </div>
          </div>
          );
        })()}

        {/* 7. EMBEDDED TERMINAL TAB (FULL END-TO-END PARITY) */}
        {activeTab.kind === 'terminal' && (
          <div
            data-testid="workbench-terminal-tab"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 10, gap: 8 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Project Terminal</span>
                {effectiveTermRoot && (
                  <button
                    className="m3-icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => window.gravityAPI.openPath(effectiveTermRoot)}
                    title={`Open folder: ${effectiveTermRoot}`}
                  >
                    <FolderOpen size={12} />
                  </button>
                )}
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
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(terminalOutput);
                          onNotify('Copied terminal output', 'success');
                        } catch (err: any) {
                          onNotify(err?.message || 'Could not copy terminal output', 'error');
                        }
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

            {attachedWorkspaces.length > 1 && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {attachedWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    className={`m3-chip ${effectiveTermRoot === ws.path ? 'active' : ''}`}
                    style={{ height: 22, fontSize: 10.5, borderRadius: 9999, padding: '0 8px' }}
                    onClick={() => setTermRoot(ws.path)}
                    title={`${ws.path} (${ws.access})`}
                  >
                    {ws.name}
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {['npm run verify', 'git status', 'git log -n 5 --oneline', 'npm test'].map((preset) => (
                <button
                  key={preset}
                  className="m3-chip"
                  disabled={!effectiveTermRoot || terminalRunning}
                  style={{ height: 23, fontSize: 10.5, padding: '0 8px', fontFamily: 'var(--md-font-mono)' }}
                  onClick={() => {
                    recordTermHistory(preset);
                    onRunTerminalCommand(preset, effectiveTermRoot);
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
              {terminalOutput || `Ready in ${effectiveTermRoot || 'project'}\nType a command below or click a quick preset above...`}
            </pre>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                data-testid="workbench-terminal-input"
                className="m3-input"
                style={{ flex: 1, height: 32, fontSize: 12, fontFamily: 'var(--md-font-mono)' }}
                placeholder={projectPath ? 'Run command (Up/Down for history)...' : 'Select a project folder first...'}
                disabled={!projectPath}
                value={termInput}
                onChange={(e) => setTermInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.ctrlKey && e.key.toLowerCase() === 'c' && terminalRunning) {
                    const sel = e.currentTarget.selectionEnd !== e.currentTarget.selectionStart;
                    if (!sel) {
                      e.preventDefault();
                      onKillTerminalCommand();
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && termInput.trim() && !terminalRunning && effectiveTermRoot) {
                    const cmd = termInput.trim();
                    recordTermHistory(cmd);
                    setTermInput('');
                    onRunTerminalCommand(cmd, effectiveTermRoot);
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
                data-testid="workbench-terminal-run"
                className="m3-btn m3-btn-filled"
                style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                disabled={!effectiveTermRoot || !termInput.trim() || terminalRunning}
                onClick={() => {
                  const cmd = termInput.trim();
                  if (!cmd || !effectiveTermRoot) return;
                  recordTermHistory(cmd);
                  setTermInput('');
                  onRunTerminalCommand(cmd, effectiveTermRoot);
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
            swarms={swarms}
            onMessageSwarm={onMessageSwarm}
            onAddSwarmWorker={onAddSwarmWorker}
            onStopSwarmWorker={onStopSwarmWorker}
            onStopSwarm={onStopSwarm}
            onSpawnSideAgent={onSpawnSideAgent}
            onMessageSideAgent={async (id, txt) => {
              try {
                await onMessageSideAgent(id, txt);
              } catch (err: any) {
                onNotify(err?.message || 'Could not send follow-up to side agent', 'error');
              }
            }}
            onStopSideAgent={onStopSideAgent}
            onClearSideAgents={onClearSideAgents}
            onSendReportToChat={onSendReportToChat}
            onWorktreeApplied={onWorktreeApplied}
            onNotify={onNotify}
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
            onRefreshArtifacts={onRefreshArtifacts}
            onSendArtifactToChat={onSendArtifactToChat}
            onSendTextToChat={onInsertTextToChat}
            hasPendingPlanApproval={hasPendingPlanApproval}
            onProducePlan={onProducePlan}
            onOpenReviewTab={onOpenReviewTab}
            onNotify={onNotify}
          />
        )}
        {activeTab.kind === 'notepad' && (
          <NotepadPanel
            projectName={projectName}
            notesState={notesState}
            onUpdateNotes={onUpdateNotes}
            onSendNoteToChat={onSendNoteToChat}
            onNotify={onNotify}
          />
        )}
        {tabs.some((t) => t.kind === 'browser') && (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: activeTab.kind === 'browser' ? 'flex' : 'none',
              flexDirection: 'column'
            }}
          >
            <BrowserPanel
              browserState={browserState}
              onUpdateBrowserState={onUpdateBrowserState}
              onAnalyzeCapture={onAnalyzeCapture}
              onRunBrowserAgent={onRunBrowserAgent}
              customBookmarks={customBookmarks}
              onAddCustomBookmark={onAddCustomBookmark}
              onRemoveCustomBookmark={onRemoveCustomBookmark}
              isActive={activeTab.kind === 'browser'}
              onNotify={onNotify}
              playwrightConnected={playwrightConnected}
              playwrightStatus={playwrightStatus}
              onStartPlaywright={onStartPlaywright}
              onOpenPluginsView={onOpenPluginsView}
            />
          </div>
        )}
        {activeTab.kind === 'files' && (
          <FilesPanel
            projectPath={projectPath}
            sessionID={sessionID}
            attachedWorkspaces={attachedWorkspaces}
            onInsertMention={onInsertMention}
            onOpenReview={onOpenReviewTab}
            onOpenInTab={(relPath, wsRoot) => onOpenFileTab(relPath, undefined, undefined, wsRoot)}
            onWorkspaceFilesChanged={onWorkspaceFilesChanged}
            onNotify={onNotify}
          />
        )}
        {activeTab.kind === 'customize' && (
          <CustomizePanel
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onOpenAppearanceSettings={props.onOpenAppearanceSettings}
            onStartSelfEnhance={onStartSelfEnhance}
            onRunQuickPrompt={onRunQuickPrompt}
            onSendTextToChat={onInsertTextToChat}
            onNotify={onNotify}
          />
        )}
      </div>
    </div>
  );
};
