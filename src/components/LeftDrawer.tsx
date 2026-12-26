import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  MessageCircle,
  MessageSquarePlus,
  MoreVertical,
  Pencil,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X
} from 'lucide-react';
import type { AppUpdateInfo, NavSection, ProjectItem } from '../types';

function formatRelativeTime(rawTs?: number): string {
  if (!rawTs || typeof rawTs !== 'number') return '';
  const ts = rawTs < 1e12 ? rawTs * 1000 : rawTs;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  return `${months}mo`;
}

interface LeftDrawerProps {
  width?: number;
  activeNav: NavSection;
  projects: ProjectItem[];
  activeProject: ProjectItem | null;
  onSelectProject: (id: string) => void;
  onAddProject: () => void;
  onReorderProjects: (draggedId: string, targetId: string) => void;
  onOpenProjectSettings: (project: ProjectItem) => void;
  onRemoveProject?: (projectId: string) => void;
  onOpenTerminalForProject?: () => void;
  collapsedProjectIds: string[];
  onToggleProjectCollapse: (projectId: string) => void;
  sessions: any[];
  quickSessions?: any[];
  activeWorkspaceMode?: 'project' | 'quick';
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onSelectQuickSession?: (id: string) => void;
  onNewChat: (forProjectId?: string) => void;
  onNewQuickChat?: () => void;
  onDeleteSession: (id: string) => void;
  pinnedSessionIds: string[];
  archivedSessionIds?: string[];
  onTogglePinSession: (id: string) => void;
  onToggleArchiveSession?: (id: string) => void;
  onBulkSessionAction?: (ids: string[], action: 'pin' | 'archive' | 'delete') => void;
  sessionTitles: Record<string, string>;
  onRenameSession: (id: string, title: string) => void;
  sessionOrder: string[];
  onReorderSessions: (draggedId: string, targetId: string) => void;
  onStartSelfEnhance: () => void;
  onNavigate: (nav: NavSection) => void;
  appVersion: string;
  engineVersion?: string;
  ollamaReady: boolean;
  isBusy?: boolean;
  busyProjectIds?: string[];
  busySessionIds?: string[];
  gitInfo?: { isGit: boolean; branch: string; dirtyCount: number };
  sessionLinkedProjectsBySession?: Record<string, Array<{ projectId: string; access: string }>>;
  onAttachProjectToChat?: (projectId: string) => void;
}

export const LeftDrawer: React.FC<LeftDrawerProps> = ({
  width,
  activeNav,
  projects,
  activeProject,
  onSelectProject,
  onAddProject,
  onReorderProjects,
  onOpenProjectSettings,
  onRemoveProject,
  onOpenTerminalForProject,
  collapsedProjectIds,
  onToggleProjectCollapse,
  sessions,
  quickSessions = [],
  activeWorkspaceMode = 'project',
  activeSessionId,
  onSelectSession,
  onSelectQuickSession,
  onNewChat,
  onNewQuickChat,
  onDeleteSession,
  pinnedSessionIds,
  archivedSessionIds = [],
  onTogglePinSession,
  onToggleArchiveSession,
  onBulkSessionAction,
  sessionTitles,
  onRenameSession,
  sessionOrder,
  onReorderSessions,
  onStartSelfEnhance,
  onNavigate,
  appVersion,
  engineVersion,
  ollamaReady,
  isBusy,
  busyProjectIds = [],
  busySessionIds = [],
  gitInfo,
  sessionLinkedProjectsBySession = {},
  onAttachProjectToChat
}) => {
  const [search, setSearch] = useState('');
  const [projectsSectionCollapsed, setProjectsSectionCollapsed] = useState(false);
  const [quickSectionCollapsed, setQuickSectionCollapsed] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);
  const [versionHovered, setVersionHovered] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  // Multi-selection on conversations
  const [selectMode, setSelectMode] = useState(false);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const lastClickedIdxRef = useRef<number | null>(null);

  useEffect(() => {
    setConfirmBulkDelete(false);
  }, [selectedSessionIds.length, selectMode]);

  // Right-click / overflow context menu
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    kind: 'project' | 'session';
    target: any;
  } | null>(null);

  // Drag & drop state
  const [dragProjId, setDragProjId] = useState<string | null>(null);
  const [dropProjId, setDropProjId] = useState<string | null>(null);
  const [dragSessId, setDragSessId] = useState<string | null>(null);
  const [dropSessId, setDropSessId] = useState<string | null>(null);

  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!versionMenuOpen && !contextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (versionMenuOpen && popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setVersionMenuOpen(false);
      }
      if (contextMenu) {
        setContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setVersionMenuOpen(false);
        setContextMenu(null);
        setSelectedSessionIds([]);
        setSelectMode(false);
        setConfirmBulkDelete(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [versionMenuOpen, contextMenu]);

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.gravityAPI.checkUpdates();
      setUpdateInfo(info);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const getTitle = (s: any) => sessionTitles[s.id] || s.title || 'Coding Session';

  const orderIndex = new Map(sessionOrder.map((id, idx) => [id, idx]));
  const matchingSessions = sessions
    .filter((s) => getTitle(s).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const aPin = pinnedSessionIds.includes(a.id) ? 1 : 0;
      const bPin = pinnedSessionIds.includes(b.id) ? 1 : 0;
      if (bPin !== aPin) return bPin - aPin;
      const aIdx = orderIndex.has(a.id) ? (orderIndex.get(a.id) as number) : 9999;
      const bIdx = orderIndex.has(b.id) ? (orderIndex.get(b.id) as number) : 9999;
      return aIdx - bIdx;
    });

  const activeSessionsList = matchingSessions.filter((s) => !archivedSessionIds.includes(s.id));
  const archivedSessionsList = matchingSessions.filter((s) => archivedSessionIds.includes(s.id));

  const handleSessionClick = (e: React.MouseEvent, s: any, idx: number, list: any[]) => {
    if (selectMode) {
      e.preventDefault();
      if (e.shiftKey && lastClickedIdxRef.current !== null) {
        const start = Math.min(lastClickedIdxRef.current, idx);
        const end = Math.max(lastClickedIdxRef.current, idx);
        const rangeIds = list.slice(start, end + 1).map((item) => item.id);
        setSelectedSessionIds(Array.from(new Set([...selectedSessionIds, ...rangeIds])));
        return;
      }
      setSelectedSessionIds((prev) =>
        prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
      );
      lastClickedIdxRef.current = idx;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setSelectMode(true);
      setSelectedSessionIds((prev) =>
        prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
      );
      lastClickedIdxRef.current = idx;
      return;
    }
    if (e.shiftKey && lastClickedIdxRef.current !== null) {
      e.preventDefault();
      setSelectMode(true);
      const start = Math.min(lastClickedIdxRef.current, idx);
      const end = Math.max(lastClickedIdxRef.current, idx);
      const rangeIds = list.slice(start, end + 1).map((item) => item.id);
      setSelectedSessionIds(Array.from(new Set([...selectedSessionIds, ...rangeIds])));
      return;
    }
    setSelectedSessionIds([]);
    lastClickedIdxRef.current = idx;
    onSelectSession(s.id);
  };

  const renderSessionRow = (s: any, idx: number, list: any[], isArchivedRow = false) => {
    const isChatSel = s.id === activeSessionId;
    const isChatRunning = busySessionIds.includes(s.id) || (isChatSel && Boolean(isBusy));
    const isMultiSel = selectedSessionIds.includes(s.id);
    const isPinned = pinnedSessionIds.includes(s.id);
    const title = getTitle(s);
    const relTime = formatRelativeTime(s.time?.updated || s.time?.created);

    if (renamingId === s.id) {
      return (
        <div key={s.id} style={{ display: 'flex', gap: 4, padding: '2px 6px 2px 24px' }}>
          <input
            className="m3-input"
            style={{ height: 26, fontSize: 12, padding: '2px 8px' }}
            value={renameText}
            autoFocus
            onChange={(e) => setRenameText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renameText.trim()) {
                onRenameSession(s.id, renameText.trim());
                setRenamingId(null);
              } else if (e.key === 'Escape') {
                setRenamingId(null);
              }
            }}
          />
          <button
            className="m3-icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={() => {
              if (renameText.trim()) onRenameSession(s.id, renameText.trim());
              setRenamingId(null);
            }}
          >
            <Check size={12} />
          </button>
        </div>
      );
    }

    return (
      <div
        key={s.id}
        draggable={!isArchivedRow}
        onDragStart={(e) => {
          e.stopPropagation();
          setDragSessId(s.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (!dragSessId || dragSessId === s.id || isArchivedRow) return;
          e.preventDefault();
          e.stopPropagation();
          setDropSessId(s.id);
        }}
        onDragLeave={() => {
          if (dropSessId === s.id) setDropSessId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (dragSessId && dragSessId !== s.id) {
            onReorderSessions(dragSessId, s.id);
          }
          setDragSessId(null);
          setDropSessId(null);
        }}
        onDragEnd={() => {
          setDragSessId(null);
          setDropSessId(null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({ x: e.clientX, y: e.clientY, kind: 'session', target: s });
        }}
        className={`ag-row-hover ag-row-swap-target ${dropSessId === s.id ? 'ag-drop-target' : ''}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          height: 28,
          borderRadius: 7,
          border: isMultiSel ? '1px solid var(--md-sys-color-primary)' : '1px solid transparent',
          background: isMultiSel
            ? 'var(--md-sys-color-primary-container)'
            : isChatSel
              ? 'var(--md-sys-color-surface-container-highest)'
              : 'transparent',
          paddingLeft: 24,
          paddingRight: 5,
          opacity: isArchivedRow ? 0.72 : 1,
          transition: 'background-color 110ms ease'
        }}
      >
        <button
          onClick={(e) => handleSessionClick(e, s, idx, list)}
          onDoubleClick={() => {
            setRenamingId(s.id);
            setRenameText(title);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 0',
            border: 'none',
            background: 'transparent',
            color: 'var(--md-sys-color-on-surface)',
            cursor: 'pointer',
            textAlign: 'left'
          }}
          title={`${title} (Drag to reorder · Double-click to rename · Right-click options)`}
        >
          {selectMode ? (
            isMultiSel ? (
              <CheckSquare size={13} style={{ flexShrink: 0, color: 'var(--md-sys-color-primary)' }} />
            ) : (
              <Square size={13} style={{ flexShrink: 0, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.7 }} />
            )
          ) : isChatRunning ? (
            <span className="ag-dot-matrix" title="Running in this chat">
              <span />
              <span />
              <span />
              <span />
            </span>
          ) : isPinned ? (
            <Pin size={11} style={{ flexShrink: 0, color: 'var(--md-sys-color-primary)' }} />
          ) : null}
          <span
            style={{
              fontSize: 12,
              fontWeight: isChatSel ? 600 : 400,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {title}
          </span>
          {(sessionLinkedProjectsBySession[s.id]?.length || 0) > 0 && (
            <span
              title={`${sessionLinkedProjectsBySession[s.id].length} linked project(s) attached to this conversation`}
              style={{
                fontSize: 9.5,
                fontWeight: 700,
                padding: '0 4px',
                borderRadius: 9999,
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                flexShrink: 0,
                lineHeight: '14px'
              }}
            >
              +{sessionLinkedProjectsBySession[s.id].length}
            </span>
          )}
        </button>

        {/* Right slot: relative timestamp swaps smoothly to Archive + ⋮ on hover */}
        {confirmDeleteId === s.id ? (
          <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
            <button
              className="m3-icon-btn"
              style={{ width: 22, height: 22, color: 'var(--md-sys-color-error)' }}
              title="Confirm delete"
              onClick={() => {
                onDeleteSession(s.id);
                setConfirmDeleteId(null);
              }}
            >
              <Check size={12} />
            </button>
            <button
              className="m3-icon-btn"
              style={{ width: 22, height: 22 }}
              title="Cancel"
              onClick={() => setConfirmDeleteId(null)}
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <div style={{ position: 'relative', width: 42, height: 24, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
            {relTime && (
              <span
                className="ag-row-swap-meta"
                style={{
                  fontSize: 11,
                  color: 'var(--md-sys-color-on-surface-variant)',
                  opacity: 0.72,
                  paddingRight: 2,
                  pointerEvents: 'none'
                }}
              >
                {relTime}
              </span>
            )}
            <div
              className="ag-row-swap-actions"
              style={{
                position: 'absolute',
                right: 0,
                top: '50%',
                transform: 'translateY(-50%)',
                display: selectMode ? 'none' : 'flex',
                alignItems: 'center',
                gap: 1
              }}
            >
              <button
                className="m3-icon-btn"
                style={{ width: 21, height: 21, color: 'var(--md-sys-color-error)' }}
                title="Delete chat"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteId(s.id);
                }}
              >
                <Trash2 size={11} />
              </button>
              <button
                className="m3-icon-btn"
                style={{ width: 21, height: 21 }}
                title="Conversation actions"
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setContextMenu({ x: r.right - 10, y: r.bottom + 4, kind: 'session', target: s });
                }}
              >
                <MoreVertical size={12} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className="left-drawer"
      style={{ width: width ? `${width}px` : undefined }}
    >
      {/* Top-Left Header with Clickable Version/Update Menu */}
      <div
        ref={popoverRef}
        className="ag-titlebar-drag"
        style={{
          position: 'relative',
          height: 'var(--ag-topbar-height)',
          padding: '0 8px',
          background: 'var(--md-sys-color-surface-container-lowest)',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          flexShrink: 0
        }}
      >
        <button
          data-testid="app-version-trigger"
          onClick={() => {
            const next = !versionMenuOpen;
            setVersionMenuOpen(next);
            if (next && !updateInfo) handleCheckUpdates();
          }}
          onMouseEnter={() => setVersionHovered(true)}
          onMouseLeave={() => setVersionHovered(false)}
          title={`Gravity Studio v${appVersion} — Click for version & updates`}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 6px',
            borderRadius: 8,
            border: versionMenuOpen
              ? '1px solid var(--md-sys-color-primary)'
              : '1px solid transparent',
            background:
              versionMenuOpen || versionHovered
                ? 'var(--md-sys-color-surface-container)'
                : 'transparent',
            cursor: 'pointer',
            textAlign: 'left',
            transition: 'background-color 140ms ease, border-color 140ms ease'
          }}
        >
          <div
            style={{
              fontFamily: 'var(--md-font-display)',
              fontWeight: 600,
              fontSize: 13,
              letterSpacing: '-0.01em',
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              minWidth: 0
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Gravity Studio
            </span>
            <span
              style={{
                fontSize: 9.5,
                fontWeight: 600,
                padding: '1px 5px',
                borderRadius: 9999,
                background: 'var(--md-sys-color-surface-container-high)',
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            >
              v{appVersion}
            </span>
            <ChevronDown size={11} style={{ opacity: 0.6, flexShrink: 0 }} />
          </div>
        </button>

        <button
          className="m3-btn m3-btn-filled"
          style={{ height: 28, padding: '0 9px', fontSize: 11.5, gap: 5 }}
          onClick={() => onNewChat()}
          title="Start a fresh chat (Ctrl+N)"
        >
          <MessageSquarePlus size={13} />
          New
        </button>

        {/* Version & Update Popover */}
        {versionMenuOpen && (
          <div
            data-testid="app-version-popover"
            className="ag-popover"
            style={{
              position: 'absolute',
              top: 'calc(100% + 6px)',
              left: 10,
              right: 10,
              padding: 12,
              zIndex: 120,
              display: 'flex',
              flexDirection: 'column',
              gap: 9
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 12.5 }}>Gravity Studio v{appVersion}</strong>
              <span
                style={{
                  fontSize: 10.5,
                  padding: '2px 7px',
                  borderRadius: 9999,
                  background: 'var(--md-sys-color-tertiary-container)',
                  color: 'var(--md-sys-color-on-tertiary-container)',
                  fontWeight: 600
                }}
              >
                {updateInfo?.gitCommit || 'local'}
              </span>
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.45 }}>
              Engine: OpenCode {engineVersion ? `v${engineVersion}` : 'Ready'}
              <br />
              Local AI: {ollamaReady ? 'Ollama Ready' : 'Offline'}
              {updateInfo && (
                <>
                  <br />
                  {updateInfo.message}
                </>
              )}
            </div>

            <button
              className="m3-btn m3-btn-tonal"
              style={{ height: 30, fontSize: 12, width: '100%' }}
              disabled={checkingUpdate}
              onClick={handleCheckUpdates}
            >
              <RefreshCw size={12} className={checkingUpdate ? 'pulse-dot' : ''} />
              {checkingUpdate ? 'Checking...' : 'Check for Updates'}
            </button>

            <div style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <button
                className="ag-row-hover"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  fontSize: 12,
                  textAlign: 'left'
                }}
                onClick={() => {
                  setVersionMenuOpen(false);
                  onNavigate('plugins');
                }}
              >
                <Plug size={13} color="var(--md-sys-color-primary)" />
                Plugins (GitHub · Vercel · Supabase)
              </button>
              <button
                className="ag-row-hover"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  fontSize: 12,
                  textAlign: 'left'
                }}
                onClick={() => {
                  setVersionMenuOpen(false);
                  onNavigate('parity');
                }}
              >
                <ShieldCheck size={13} color="var(--md-sys-color-tertiary)" />
                Antigravity Parity Dashboard
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Unified Filter Bar */}
      <div style={{ padding: '6px 8px 3px' }}>
        <div style={{ position: 'relative' }}>
          <Search
            size={12}
            style={{
              position: 'absolute',
              left: 9,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          />
          <input
            className="m3-input"
            style={{
              paddingLeft: 28,
              paddingRight: search ? 24 : 9,
              height: 28,
              fontSize: 12,
              borderRadius: 8,
              background: 'var(--md-sys-color-surface-container-lowest)'
            }}
            placeholder="Filter projects & chats..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearch('');
            }}
          />
          {search && (
            <button
              className="m3-icon-btn"
              style={{ position: 'absolute', right: 3, top: '50%', transform: 'translateY(-50%)', width: 22, height: 22 }}
              onClick={() => setSearch('')}
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      {/* Multi-Selection Bulk Action Bar */}
      {(selectMode || selectedSessionIds.length > 0) && onBulkSessionAction && (
        <div
          style={{
            margin: '4px 8px',
            padding: '7px 8px',
            borderRadius: 10,
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 11.5
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <strong>{selectedSessionIds.length} selected</strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="m3-chip"
                style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
                onClick={() => {
                  const allIds = (showArchived ? [...activeSessionsList, ...archivedSessionsList] : activeSessionsList).map((item) => item.id);
                  if (selectedSessionIds.length >= allIds.length && allIds.length > 0) {
                    setSelectedSessionIds([]);
                  } else {
                    setSelectedSessionIds(allIds);
                  }
                }}
              >
                {selectedSessionIds.length >= (showArchived ? activeSessionsList.length + archivedSessionsList.length : activeSessionsList.length) && activeSessionsList.length > 0
                  ? 'Clear'
                  : 'Select all'}
              </button>
              <button
                type="button"
                className="m3-chip"
                style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
                onClick={() => {
                  setSelectedSessionIds([]);
                  setSelectMode(false);
                  setConfirmBulkDelete(false);
                }}
              >
                Done
              </button>
            </div>
          </div>
          {selectedSessionIds.length > 0 && (
            confirmBulkDelete ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontWeight: 600 }}>Delete {selectedSessionIds.length} chat{selectedSessionIds.length === 1 ? '' : 's'}?</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    data-testid="bulk-delete-confirm"
                    className="m3-btn"
                    style={{
                      height: 24,
                      padding: '0 9px',
                      fontSize: 11,
                      borderRadius: 7,
                      background: 'var(--md-sys-color-error)',
                      color: 'var(--md-sys-color-on-error)'
                    }}
                    onClick={() => {
                      onBulkSessionAction(selectedSessionIds, 'delete');
                      setSelectedSessionIds([]);
                      setSelectMode(false);
                      setConfirmBulkDelete(false);
                    }}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="m3-chip"
                    style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                    onClick={() => setConfirmBulkDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="m3-chip"
                  style={{ height: 24, padding: '0 8px', fontSize: 11, gap: 4 }}
                  title="Pin selected"
                  onClick={() => {
                    onBulkSessionAction(selectedSessionIds, 'pin');
                    setSelectedSessionIds([]);
                    setSelectMode(false);
                  }}
                >
                  <Pin size={11} /> Pin
                </button>
                <button
                  type="button"
                  className="m3-chip"
                  style={{ height: 24, padding: '0 8px', fontSize: 11, gap: 4 }}
                  title="Archive selected"
                  onClick={() => {
                    onBulkSessionAction(selectedSessionIds, 'archive');
                    setSelectedSessionIds([]);
                    setSelectMode(false);
                  }}
                >
                  <Archive size={11} /> Archive
                </button>
                <button
                  type="button"
                  data-testid="bulk-delete-btn"
                  className="m3-chip"
                  style={{
                    height: 24,
                    padding: '0 8px',
                    fontSize: 11,
                    gap: 4,
                    marginLeft: 'auto',
                    color: 'var(--md-sys-color-error)',
                    borderColor: 'color-mix(in srgb, var(--md-sys-color-error) 35%, transparent)'
                  }}
                  title="Delete selected chats"
                  onClick={() => setConfirmBulkDelete(true)}
                >
                  <Trash2 size={11} /> Delete ({selectedSessionIds.length})
                </button>
              </div>
            )
          )}
        </div>
      )}

      {/* Antigravity Clean Quick Chats + Projects & Nested Chats List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '6px 8px 12px' }}>
        {onNewQuickChat && (
          <div style={{ marginBottom: 10 }}>
            <div
              className="ag-hover-reveal-target"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '4px 6px',
                marginBottom: 2
              }}
            >
              <button
                onClick={() => setQuickSectionCollapsed((v) => !v)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: 'var(--md-sys-color-on-surface-variant)'
                }}
              >
                <Sparkles size={11} color="var(--md-sys-color-primary)" />
                <span>Quick Chats</span>
                <span className="ag-hover-reveal-actions" style={{ display: 'inline-flex', alignItems: 'center' }}>
                  {quickSectionCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                </span>
              </button>
              <button
                type="button"
                data-testid="new-quick-chat-btn"
                className="m3-chip"
                style={{
                  height: 22,
                  padding: '0 7px',
                  fontSize: 10.5,
                  gap: 3,
                  background: activeWorkspaceMode === 'quick' ? 'var(--md-sys-color-primary-container)' : 'transparent',
                  color: activeWorkspaceMode === 'quick' ? 'var(--md-sys-color-on-primary-container)' : 'var(--md-sys-color-on-surface-variant)'
                }}
                onClick={() => onNewQuickChat()}
                title="Start a standalone Quick Chat (no coding project needed)"
              >
                <Plus size={11} /> Quick
              </button>
            </div>
            {!quickSectionCollapsed && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {quickSessions
                  .filter((qs) => !search.trim() || getTitle(qs).toLowerCase().includes(search.toLowerCase()))
                  .map((qs) => {
                    const isSel = activeWorkspaceMode === 'quick' && qs.id === activeSessionId;
                    const qTitle = getTitle(qs);
                    const qRunning = busySessionIds.includes(qs.id) || (isSel && Boolean(isBusy));
                    return (
                      <div
                        key={qs.id}
                        data-testid="quick-chat-item"
                        className="ag-row-hover ag-hover-reveal-target"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          height: 28,
                          borderRadius: 7,
                          paddingLeft: 10,
                          paddingRight: 5,
                          background: isSel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                          color: isSel ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface)'
                        }}
                      >
                        <button
                          onClick={() => (onSelectQuickSession ? onSelectQuickSession(qs.id) : onSelectSession(qs.id))}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 7,
                            border: 'none',
                            background: 'transparent',
                            cursor: 'pointer',
                            padding: 0,
                            textAlign: 'left',
                            color: 'inherit',
                            fontSize: 12,
                            fontWeight: isSel ? 600 : 450
                          }}
                        >
                          <MessageCircle size={12} style={{ opacity: 0.72, flexShrink: 0 }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{qTitle}</span>
                          {qRunning && (
                            <span className="ag-dot-matrix" style={{ marginLeft: 'auto', flexShrink: 0 }}>
                              <span /><span /><span /><span />
                            </span>
                          )}
                        </button>
                        <button
                          className="m3-icon-btn ag-hover-reveal-actions"
                          style={{ width: 20, height: 20, flexShrink: 0 }}
                          title="Delete Quick Chat"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSession(qs.id);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    );
                  })}
                {quickSessions.length === 0 && (
                  <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.65, padding: '2px 10px' }}>
                    Ask, audit, or attach files — no project needed
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div
          className="ag-hover-reveal-target"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '4px 6px',
            marginBottom: 2
          }}
        >
          <button
            onClick={() => setProjectsSectionCollapsed((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              border: 'none',
              background: 'transparent',
              padding: 0,
              cursor: 'pointer',
              fontSize: 11.5,
              fontWeight: 600,
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
            title={projectsSectionCollapsed ? 'Expand Projects list' : 'Collapse Projects list'}
          >
            <span>Projects</span>
            <span className="ag-hover-reveal-actions" style={{ display: 'inline-flex', alignItems: 'center' }}>
              {projectsSectionCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            </span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {(activeSessionsList.length > 0 || archivedSessionsList.length > 0 || selectMode) && onBulkSessionAction && (
              <button
                type="button"
                data-testid="select-chats-toggle"
                className="m3-chip"
                style={{
                  height: 22,
                  padding: '0 7px',
                  fontSize: 10.5,
                  gap: 4,
                  background: selectMode ? 'var(--md-sys-color-primary-container)' : 'transparent',
                  color: selectMode ? 'var(--md-sys-color-on-primary-container)' : 'var(--md-sys-color-on-surface-variant)'
                }}
                onClick={() => {
                  if (selectMode) {
                    setSelectMode(false);
                    setSelectedSessionIds([]);
                    setConfirmBulkDelete(false);
                  } else {
                    setSelectMode(true);
                  }
                }}
                title={selectMode ? 'Finish selecting chats' : 'Select multiple chats to delete, archive, or pin'}
              >
                <CheckSquare size={11} />
                {selectMode ? 'Done' : 'Select'}
              </button>
            )}
            <button
              className="m3-icon-btn"
              style={{ width: 24, height: 24 }}
              onClick={onAddProject}
              title="Add project folder"
            >
              <FolderPlus size={14} />
            </button>
          </div>
        </div>

        {!projectsSectionCollapsed && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {projects
              .filter(
                (p) =>
                  !search.trim() ||
                  p.name.toLowerCase().includes(search.toLowerCase()) ||
                  p.id === activeProject?.id
              )
              .map((p) => {
                const isSel = activeProject?.id === p.id;
                const isCollapsed = collapsedProjectIds.includes(p.id);
                const showChatsHere = isSel && !isCollapsed;

                return (
                  <div
                    key={p.id}
                    draggable
                    onDragStart={(e) => {
                      setDragProjId(p.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => {
                      if (!dragProjId || dragProjId === p.id) return;
                      e.preventDefault();
                      setDropProjId(p.id);
                    }}
                    onDragLeave={() => {
                      if (dropProjId === p.id) setDropProjId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragProjId && dragProjId !== p.id) {
                        onReorderProjects(dragProjId, p.id);
                      }
                      setDragProjId(null);
                      setDropProjId(null);
                    }}
                    onDragEnd={() => {
                      setDragProjId(null);
                      setDropProjId(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, kind: 'project', target: p });
                    }}
                    className={dropProjId === p.id ? 'ag-drop-target' : ''}
                    style={{
                      borderRadius: 9,
                      opacity: dragProjId === p.id ? 0.55 : 1,
                      transition: 'opacity 120ms ease'
                    }}
                  >
                    <div
                      className="ag-row-hover ag-hover-reveal-target"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        height: 30,
                        padding: '0 5px 0 7px',
                        borderRadius: 8,
                        background: isSel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                        color: isSel
                          ? 'var(--md-sys-color-on-secondary-container)'
                          : 'var(--md-sys-color-on-surface)',
                        transition: 'background-color 110ms ease'
                      }}
                    >
                      <button
                        onClick={() => {
                          if (!isSel) {
                            onSelectProject(p.id);
                          } else {
                            onToggleProjectCollapse(p.id);
                          }
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: '3px 0',
                          textAlign: 'left',
                          color: 'inherit'
                        }}
                        title={`${p.path} (Click to open/collapse · Drag to reorder · Right-click options)`}
                      >
                        {showChatsHere ? (
                          <FolderOpen size={14} style={{ flexShrink: 0, opacity: 0.9 }} />
                        ) : (
                          <Folder size={14} style={{ flexShrink: 0, opacity: 0.78 }} />
                        )}
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: isSel ? 600 : 500,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {p.name}
                        </span>
                        {busyProjectIds.includes(p.id) && (
                          <span className="ag-dot-matrix" style={{ marginLeft: 'auto', flexShrink: 0 }} title="Running chat in this project">
                            <span />
                            <span />
                            <span />
                            <span />
                          </span>
                        )}
                      </button>

                      {/* Hover-revealed Project Controls: Settings, ⋮ Menu, + New Chat */}
                      <div
                        className="ag-hover-reveal-actions"
                        style={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}
                      >
                        <button
                          data-testid={isSel ? 'project-settings-btn' : undefined}
                          className="m3-icon-btn"
                          style={{ width: 22, height: 22 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenProjectSettings(p);
                          }}
                          title="Project Settings"
                        >
                          <Settings size={12} />
                        </button>
                        <button
                          className="m3-icon-btn"
                          style={{ width: 22, height: 22 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            setContextMenu({ x: r.right - 10, y: r.bottom + 4, kind: 'project', target: p });
                          }}
                          title="Project options"
                        >
                          <MoreVertical size={12} />
                        </button>
                        <button
                          className="m3-icon-btn"
                          style={{ width: 22, height: 22 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onNewChat(p.id);
                          }}
                          title="New chat in this project"
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                    </div>

                    {/* Subtle Git Branch indicator only when expanded & dirty */}
                    {showChatsHere && gitInfo?.isGit && gitInfo.dirtyCount > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '1px 8px 2px 24px',
                          fontSize: 10.5,
                          color: 'var(--md-sys-color-on-surface-variant)',
                          opacity: 0.78
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <GitBranch size={10} color="var(--md-sys-color-primary)" />
                          <span>{gitInfo.branch}</span>
                          <span>· {gitInfo.dirtyCount} edited</span>
                        </span>
                      </div>
                    )}

                    {/* Clean Indented Conversations inside Active Expanded Project */}
                    {showChatsHere && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 4 }}>
                        {activeSessionsList.length === 0 ? (
                          <div
                            style={{
                              marginLeft: 26,
                              marginRight: 6,
                              padding: '6px 8px',
                              fontSize: 11.5,
                              color: 'var(--md-sys-color-on-surface-variant)',
                              borderRadius: 8,
                              opacity: 0.8
                            }}
                          >
                            No chats yet — click + to start
                          </div>
                        ) : (
                          activeSessionsList.map((s, idx) => renderSessionRow(s, idx, activeSessionsList, false))
                        )}

                        {archivedSessionsList.length > 0 && (
                          <div style={{ marginTop: 3 }}>
                            <button
                              onClick={() => setShowArchived((v) => !v)}
                              style={{
                                width: '100%',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 5,
                                padding: '4px 8px 4px 26px',
                                border: 'none',
                                background: 'transparent',
                                color: 'var(--md-sys-color-on-surface-variant)',
                                cursor: 'pointer',
                                fontSize: 11
                              }}
                            >
                              {showArchived ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                              <Archive size={11} />
                              <span>Archived ({archivedSessionsList.length})</span>
                            </button>
                            {showArchived &&
                              archivedSessionsList.map((s, idx) =>
                                renderSessionRow(s, idx, archivedSessionsList, true)
                              )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>

      {/* Context Menu (Project & Conversation) */}
      {contextMenu && (
        <div
          className="ag-context-menu"
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 210),
            top: Math.min(contextMenu.y, window.innerHeight - 220)
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'project' ? (
            <>
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                onClick={() => {
                  onNewChat(contextMenu.target.id);
                  setContextMenu(null);
                }}
              >
                <MessageSquarePlus size={13} /> New Chat Here
              </button>
              {contextMenu.target.id !== activeProject?.id && onAttachProjectToChat && (
                <button
                  className="ag-row-hover"
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left', color: 'var(--md-sys-color-primary)' }}
                  onClick={() => {
                    onAttachProjectToChat(contextMenu.target.id);
                    setContextMenu(null);
                  }}
                >
                  <Plus size={13} /> Attach to Current Chat
                </button>
              )}
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                onClick={() => {
                  onOpenProjectSettings(contextMenu.target);
                  setContextMenu(null);
                }}
              >
                <Settings size={13} /> Project Settings
              </button>
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                onClick={() => {
                  window.gravityAPI.openPath(contextMenu.target.path);
                  setContextMenu(null);
                }}
              >
                <FolderOpen size={13} /> Open in Explorer
              </button>
              {onOpenTerminalForProject && (
                <button
                  className="ag-row-hover"
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                  onClick={() => {
                    onSelectProject(contextMenu.target.id);
                    onOpenTerminalForProject();
                    setContextMenu(null);
                  }}
                >
                  <Terminal size={13} /> Open Terminal
                </button>
              )}
              {onRemoveProject && projects.length > 1 && (
                <button
                  className="ag-row-hover"
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left', color: 'var(--md-sys-color-error)' }}
                  onClick={() => {
                    onRemoveProject(contextMenu.target.id);
                    setContextMenu(null);
                  }}
                >
                  <Trash2 size={13} /> Remove from List
                </button>
              )}
            </>
          ) : (
            <>
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                onClick={() => {
                  onSelectSession(contextMenu.target.id);
                  setContextMenu(null);
                }}
              >
                <MessageCircle size={13} /> Open Conversation
              </button>
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                onClick={() => {
                  setRenamingId(contextMenu.target.id);
                  setRenameText(getTitle(contextMenu.target));
                  setContextMenu(null);
                }}
              >
                <Pencil size={13} /> Rename
              </button>
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                onClick={() => {
                  onTogglePinSession(contextMenu.target.id);
                  setContextMenu(null);
                }}
              >
                <Pin size={13} /> {pinnedSessionIds.includes(contextMenu.target.id) ? 'Unpin' : 'Pin'}
              </button>
              {onToggleArchiveSession && (
                <button
                  className="ag-row-hover"
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                  onClick={() => {
                    onToggleArchiveSession(contextMenu.target.id);
                    setContextMenu(null);
                  }}
                >
                  <Archive size={13} /> {archivedSessionIds.includes(contextMenu.target.id) ? 'Restore' : 'Archive'}
                </button>
              )}
              {onBulkSessionAction && (
                <button
                  className="ag-row-hover"
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}
                  onClick={() => {
                    setSelectMode(true);
                    setSelectedSessionIds((prev) =>
                      prev.includes(contextMenu.target.id) ? prev : [...prev, contextMenu.target.id]
                    );
                    setContextMenu(null);
                  }}
                >
                  <CheckSquare size={13} /> Select Multiple
                </button>
              )}
              <button
                className="ag-row-hover"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', fontSize: 12, textAlign: 'left', color: 'var(--md-sys-color-error)' }}
                onClick={() => {
                  setConfirmDeleteId(contextMenu.target.id);
                  setContextMenu(null);
                }}
              >
                <Trash2 size={13} /> Delete
              </button>
            </>
          )}
        </div>
      )}

      {/* Compact Footer */}
      <div
        style={{
          padding: '6px 8px',
          borderTop: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          alignItems: 'center',
          gap: 6
        }}
      >
        <button
          onClick={onStartSelfEnhance}
          className="m3-chip"
          style={{
            flex: 1,
            height: 28,
            borderRadius: 8,
            justifyContent: 'center',
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            borderColor: 'transparent',
            fontWeight: 600,
            fontSize: 11.5
          }}
          title="Upgrade Gravity Studio itself"
        >
          <Sparkles size={12} />
          Enhance App
        </button>
      </div>
    </aside>
  );
};
