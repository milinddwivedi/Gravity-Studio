import React, { useState } from 'react';
import {
  FolderOpen,
  FolderPlus,
  MessageSquarePlus,
  Search,
  Sparkles,
  Trash2,
  MessageCircle
} from 'lucide-react';
import type { NavSection, ProjectItem } from '../types';

interface LeftDrawerProps {
  activeNav: NavSection;
  projects: ProjectItem[];
  activeProject: ProjectItem | null;
  onSelectProject: (id: string) => void;
  onAddProject: () => void;
  sessions: any[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onDeleteSession: (id: string) => void;
  onStartSelfEnhance: () => void;
}

export const LeftDrawer: React.FC<LeftDrawerProps> = ({
  activeNav,
  projects,
  activeProject,
  onSelectProject,
  onAddProject,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
  onStartSelfEnhance
}) => {
  const [search, setSearch] = useState('');

  const filteredSessions = sessions.filter((s) =>
    (s.title || 'Untitled Chat').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <aside className="left-drawer">
      {/* Drawer Header */}
      <div
        style={{
          padding: '14px 14px 10px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8
        }}
      >
        <div>
          <div
            style={{
              fontFamily: 'var(--md-font-display)',
              fontWeight: 600,
              fontSize: 15,
              letterSpacing: '-0.01em'
            }}
          >
            Gravity Studio
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Free · Multi-Model · Customizable
          </div>
        </div>
        <button
          className="m3-btn m3-btn-filled"
          style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
          onClick={onNewChat}
          title="Start a fresh coding chat (Ctrl+N)"
        >
          <MessageSquarePlus size={15} />
          New
        </button>
      </div>

      {/* Spiral Self-Enhance Quick Banner */}
      <div style={{ padding: '10px 12px 4px' }}>
        <button
          onClick={onStartSelfEnhance}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 12px',
            borderRadius: 14,
            border: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            cursor: 'pointer',
            textAlign: 'left',
            transition: 'transform 120ms ease'
          }}
        >
          <Sparkles size={18} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>Enhance This App</div>
            <div style={{ fontSize: 11, opacity: 0.86 }}>Customize Gravity Studio itself</div>
          </div>
        </button>
      </div>

      {/* Scrollable Content */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 12px 14px' }}>
        {/* Projects Section */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 8,
            marginBottom: 6
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          >
            Workspaces
          </span>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={onAddProject}
            title="Open any project folder on your PC"
          >
            <FolderPlus size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 14 }}>
          {projects.map((p) => {
            const isSel = activeProject?.id === p.id;
            return (
              <button
                key={p.id}
                onClick={() => onSelectProject(p.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  padding: '8px 10px',
                  borderRadius: 12,
                  border: 'none',
                  background: isSel
                    ? 'var(--md-sys-color-secondary-container)'
                    : 'transparent',
                  color: isSel
                    ? 'var(--md-sys-color-on-secondary-container)'
                    : 'var(--md-sys-color-on-surface)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  width: '100%'
                }}
                title={p.path}
              >
                <FolderOpen size={16} style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: isSel ? 600 : 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {p.name}
                  </div>
                  <div
                    style={{
                      fontSize: 10.5,
                      opacity: 0.72,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {p.path}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Chats Section */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 6
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          >
            {activeNav === 'projects' ? 'Recent Chats' : 'Conversations'}
          </span>
          <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {sessions.length}
          </span>
        </div>

        <div style={{ position: 'relative', marginBottom: 8 }}>
          <Search
            size={14}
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
            style={{ paddingLeft: 30, height: 32, fontSize: 12.5, borderRadius: 9999 }}
            placeholder="Filter chats..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {filteredSessions.length === 0 ? (
            <div
              style={{
                padding: '14px 10px',
                fontSize: 12,
                color: 'var(--md-sys-color-on-surface-variant)',
                textAlign: 'center',
                borderRadius: 12,
                background: 'var(--md-sys-color-surface-container)'
              }}
            >
              No chats yet. Click <strong>New</strong> above or type below!
            </div>
          ) : (
            filteredSessions.map((s) => {
              const isSel = s.id === activeSessionId;
              return (
                <div
                  key={s.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    borderRadius: 12,
                    background: isSel ? 'var(--md-sys-color-surface-container-highest)' : 'transparent',
                    paddingRight: 4
                  }}
                >
                  <button
                    onClick={() => onSelectSession(s.id)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 10px',
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--md-sys-color-on-surface)',
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <MessageCircle size={14} style={{ flexShrink: 0, opacity: 0.75 }} />
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: isSel ? 600 : 400,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {s.title || 'Coding Session'}
                    </span>
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 26, height: 26, flexShrink: 0 }}
                    title="Delete chat"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(s.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
};
