import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  GripVertical,
  MessageCircle,
  MessageSquarePlus,
  Pencil,
  Pin,
  Plug,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import type { AppUpdateInfo, NavSection, ProjectItem } from '../types';

interface LeftDrawerProps {
  activeNav: NavSection;
  projects: ProjectItem[];
  activeProject: ProjectItem | null;
  onSelectProject: (id: string) => void;
  onAddProject: () => void;
  onReorderProjects: (draggedId: string, targetId: string) => void;
  onOpenProjectSettings: (project: ProjectItem) => void;
  collapsedProjectIds: string[];
  onToggleProjectCollapse: (projectId: string) => void;
  sessions: any[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: (forProjectId?: string) => void;
  onDeleteSession: (id: string) => void;
  pinnedSessionIds: string[];
  onTogglePinSession: (id: string) => void;
  sessionTitles: Record<string, string>;
  onRenameSession: (id: string, title: string) => void;
  sessionOrder: string[];
  onReorderSessions: (draggedId: string, targetId: string) => void;
  onStartSelfEnhance: () => void;
  onNavigate: (nav: NavSection) => void;
  appVersion: string;
  engineVersion?: string;
  ollamaReady: boolean;
}

export const LeftDrawer: React.FC<LeftDrawerProps> = ({
  activeNav,
  projects,
  activeProject,
  onSelectProject,
  onAddProject,
  onReorderProjects,
  onOpenProjectSettings,
  collapsedProjectIds,
  onToggleProjectCollapse,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
  pinnedSessionIds,
  onTogglePinSession,
  sessionTitles,
  onRenameSession,
  sessionOrder,
  onReorderSessions,
  onStartSelfEnhance,
  onNavigate,
  appVersion,
  engineVersion,
  ollamaReady
}) => {
  const [search, setSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);
  const [versionHovered, setVersionHovered] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  // Drag & drop state
  const [dragProjId, setDragProjId] = useState<string | null>(null);
  const [dropProjId, setDropProjId] = useState<string | null>(null);
  const [dragSessId, setDragSessId] = useState<string | null>(null);
  const [dropSessId, setDropSessId] = useState<string | null>(null);

  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!versionMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setVersionMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [versionMenuOpen]);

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
  const filteredSessions = sessions
    .filter((s) => getTitle(s).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const aPin = pinnedSessionIds.includes(a.id) ? 1 : 0;
      const bPin = pinnedSessionIds.includes(b.id) ? 1 : 0;
      if (bPin !== aPin) return bPin - aPin;
      const aIdx = orderIndex.has(a.id) ? (orderIndex.get(a.id) as number) : 9999;
      const bIdx = orderIndex.has(b.id) ? (orderIndex.get(b.id) as number) : 9999;
      return aIdx - bIdx;
    });

  return (
    <aside className="left-drawer">
      {/* Antigravity Top-Left Header with Hover & Click Version/Update Menu */}
      <div
        ref={popoverRef}
        style={{
          position: 'relative',
          padding: '10px 10px 8px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6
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
            gap: 8,
            padding: '5px 8px',
            borderRadius: 10,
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
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontFamily: 'var(--md-font-display)',
                fontWeight: 600,
                fontSize: 13.5,
                letterSpacing: '-0.01em',
                display: 'flex',
                alignItems: 'center',
                gap: 5
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Gravity Studio
              </span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 9999,
                  background: 'var(--md-sys-color-surface-container-high)',
                  color: 'var(--md-sys-color-on-surface-variant)'
                }}
              >
                v{appVersion}
              </span>
              <ChevronDown size={12} style={{ opacity: 0.65, flexShrink: 0 }} />
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {versionHovered ? 'Click for updates & info' : 'Antigravity Edition · Free'}
            </div>
          </div>
        </button>

        <button
          className="m3-btn m3-btn-filled"
          style={{ height: 30, padding: '0 10px', fontSize: 12 }}
          onClick={() => onNewChat()}
          title="Start a fresh chat (Ctrl+N)"
        >
          <MessageSquarePlus size={14} />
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
              Offline GPU: {ollamaReady ? 'Ollama Active (100% GPU)' : 'Offline'}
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
      <div style={{ padding: '8px 10px 4px' }}>
        <div style={{ position: 'relative' }}>
          <Search
            size={13}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          />
          <input
            className="m3-input"
            style={{
              paddingLeft: 30,
              height: 30,
              fontSize: 12,
              borderRadius: 10,
              background: 'var(--md-sys-color-surface-container-lowest)'
            }}
            placeholder="Filter projects & chats..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Scrollable Nested Projects & Conversations Tree */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '6px 8px 12px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '4px 6px',
            marginBottom: 2
          }}
        >
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.07em',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          >
            Projects ({projects.length})
          </span>
          <button
            className="m3-icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={onAddProject}
            title="Add project folder"
          >
            <FolderPlus size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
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
                  className={dropProjId === p.id ? 'ag-drop-target' : ''}
                  style={{ borderRadius: 10 }}
                >
                  <div
                    className="ag-row-hover"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 3,
                      padding: '5px 4px',
                      borderRadius: 10,
                      background: isSel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                      color: isSel
                        ? 'var(--md-sys-color-on-secondary-container)'
                        : 'var(--md-sys-color-on-surface)',
                      transition: 'background-color 120ms ease'
                    }}
                  >
                    <span
                      style={{ opacity: 0.45, cursor: 'grab', display: 'inline-flex', alignItems: 'center' }}
                      title="Drag to reorder project"
                    >
                      <GripVertical size={12} />
                    </span>

                    <button
                      className="m3-icon-btn"
                      style={{ width: 20, height: 20 }}
                      onClick={() => {
                        if (!isSel) {
                          onSelectProject(p.id);
                        } else {
                          onToggleProjectCollapse(p.id);
                        }
                      }}
                      title={showChatsHere ? 'Collapse conversations' : 'Expand conversations'}
                    >
                      {showChatsHere ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>

                    <button
                      onClick={() => onSelectProject(p.id)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        padding: '2px 0',
                        textAlign: 'left',
                        color: 'inherit'
                      }}
                      title={p.path}
                    >
                      <FolderOpen size={14} style={{ flexShrink: 0, opacity: 0.85 }} />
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
                    </button>

                    <button
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() => onNewChat(p.id)}
                      title="New chat in this project"
                    >
                      <MessageSquarePlus size={12} />
                    </button>
                    <button
                      data-testid={isSel ? 'project-settings-btn' : undefined}
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      onClick={() => onOpenProjectSettings(p)}
                      title="Project Settings & Rules"
                    >
                      <Settings size={12} />
                    </button>
                  </div>

                  {/* Nested Aligned Conversations inside Active Project */}
                  {showChatsHere && (
                    <div className="ag-tree-branch">
                      {filteredSessions.length === 0 ? (
                        <div
                          style={{
                            padding: '8px 10px',
                            fontSize: 11.5,
                            color: 'var(--md-sys-color-on-surface-variant)',
                            borderRadius: 8,
                            background: 'var(--md-sys-color-surface-container)'
                          }}
                        >
                          No chats yet — type on the right or click New!
                        </div>
                      ) : (
                        filteredSessions.map((s) => {
                          const isChatSel = s.id === activeSessionId;
                          const isPinned = pinnedSessionIds.includes(s.id);
                          const title = getTitle(s);

                          if (renamingId === s.id) {
                            return (
                              <div key={s.id} style={{ display: 'flex', gap: 4, padding: '2px 4px' }}>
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
                              draggable
                              onDragStart={(e) => {
                                e.stopPropagation();
                                setDragSessId(s.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragOver={(e) => {
                                if (!dragSessId || dragSessId === s.id) return;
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
                              className={`ag-row-hover ${dropSessId === s.id ? 'ag-drop-target' : ''}`}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 2,
                                borderRadius: 9,
                                background: isChatSel
                                  ? 'var(--md-sys-color-surface-container-highest)'
                                  : 'transparent',
                                paddingLeft: 3,
                                paddingRight: 3
                              }}
                            >
                              <span
                                style={{ opacity: 0.38, cursor: 'grab', display: 'inline-flex' }}
                                title="Drag to reorder chat"
                              >
                                <GripVertical size={11} />
                              </span>
                              <button
                                onClick={() => onSelectSession(s.id)}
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
                                  padding: '6px 4px',
                                  border: 'none',
                                  background: 'transparent',
                                  color: 'var(--md-sys-color-on-surface)',
                                  cursor: 'pointer',
                                  textAlign: 'left'
                                }}
                                title={`${title} (Drag to reorder · Double-click to rename)`}
                              >
                                <MessageCircle size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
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
                              </button>

                              {confirmDeleteId === s.id ? (
                                <div style={{ display: 'flex', gap: 1 }}>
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
                                <div style={{ display: 'flex', gap: 0, flexShrink: 0 }}>
                                  <button
                                    className="m3-icon-btn"
                                    style={{
                                      width: 21,
                                      height: 21,
                                      color: isPinned ? 'var(--md-sys-color-primary)' : undefined
                                    }}
                                    title={isPinned ? 'Unpin chat' : 'Pin chat'}
                                    onClick={() => onTogglePinSession(s.id)}
                                  >
                                    <Pin size={11} />
                                  </button>
                                  <button
                                    className="m3-icon-btn"
                                    style={{ width: 21, height: 21 }}
                                    title="Rename chat"
                                    onClick={() => {
                                      setRenamingId(s.id);
                                      setRenameText(title);
                                    }}
                                  >
                                    <Pencil size={10} />
                                  </button>
                                  <button
                                    className="m3-icon-btn"
                                    style={{ width: 21, height: 21 }}
                                    title="Delete chat"
                                    onClick={() => setConfirmDeleteId(s.id)}
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>

      {/* Compact Antigravity Footer */}
      <div
        style={{
          padding: '8px 10px',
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
            height: 30,
            borderRadius: 10,
            justifyContent: 'center',
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            borderColor: 'transparent',
            fontWeight: 600
          }}
          title="Upgrade Gravity Studio itself"
        >
          <Sparkles size={13} />
          Enhance App
        </button>
        <button
          onClick={() => onNavigate('plugins')}
          className="m3-chip"
          style={{
            height: 30,
            borderRadius: 10,
            background: activeNav === 'plugins' ? 'var(--md-sys-color-secondary-container)' : undefined
          }}
          title="GitHub, Vercel & Supabase Plugins"
        >
          <Plug size={13} />
        </button>
      </div>
    </aside>
  );
};
