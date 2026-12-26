import React, { useState } from 'react';
import { Check, FolderOpen, FolderPlus, MessageSquarePlus, Search, Settings, Sparkles, Trash2 } from 'lucide-react';
import type { ProjectItem } from '../types';

interface ProjectsViewProps {
  projects: ProjectItem[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onAddProject: () => void;
  onRemoveProject: (id: string) => void;
  onOpenProjectSettings?: (project: ProjectItem) => void;
  onNewChatInProject?: (projectId: string) => void;
  onAttachProjectToChat?: (projectId: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onAddProject,
  onRemoveProject,
  onOpenProjectSettings,
  onNewChatInProject,
  onAttachProjectToChat
}) => {
  const [search, setSearch] = useState('');

  const filtered = projects.filter(
    (p) =>
      !search.trim() ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.path.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <main className="center-stage" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18,
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 22, margin: '0 0 4px' }}>
            Your Projects &amp; Workspaces
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Open any folder on your computer to code, keep notes, run terminal commands, and test live pages.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ position: 'relative', width: 200 }}>
            <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--md-sys-color-on-surface-variant)' }} />
            <input
              className="m3-input"
              style={{ height: 34, paddingLeft: 30, fontSize: 12.5, borderRadius: 9999 }}
              placeholder="Search projects..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button className="m3-btn m3-btn-filled" onClick={onAddProject}>
            <FolderPlus size={16} />
            Open Folder
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: 12
        }}
      >
        {filtered.map((p) => {
          const isActive = p.id === activeProjectId;
          return (
            <div
              key={p.id}
              className="m3-card"
              style={{
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
                border: isActive
                  ? '2px solid var(--md-sys-color-primary)'
                  : '1px solid var(--md-sys-color-outline-variant)'
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 12,
                      background: p.isSelf
                        ? 'var(--md-sys-color-primary-container)'
                        : 'var(--md-sys-color-secondary-container)',
                      color: p.isSelf
                        ? 'var(--md-sys-color-on-primary-container)'
                        : 'var(--md-sys-color-on-secondary-container)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    {p.isSelf ? <Sparkles size={19} /> : <FolderOpen size={19} />}
                  </div>

                  <div style={{ display: 'flex', gap: 3 }}>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 28, height: 28 }}
                      title="Reveal folder in Windows Explorer"
                      onClick={() => window.gravityAPI.openPath(p.path)}
                    >
                      <FolderOpen size={14} />
                    </button>
                    {onOpenProjectSettings && (
                      <button
                        className="m3-icon-btn"
                        style={{ width: 28, height: 28 }}
                        title="Project Settings"
                        onClick={() => onOpenProjectSettings(p)}
                      >
                        <Settings size={14} />
                      </button>
                    )}
                    {!p.isSelf && projects.length > 1 && (
                      <button
                        className="m3-icon-btn"
                        style={{ width: 28, height: 28 }}
                        title="Remove from workspace list (does not delete files)"
                        onClick={() => onRemoveProject(p.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 4 }}>{p.name}</div>
                <div
                  style={{
                    fontSize: 11.5,
                    fontFamily: 'var(--md-font-mono)',
                    color: 'var(--md-sys-color-on-surface-variant)',
                    wordBreak: 'break-all'
                  }}
                >
                  {p.path}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className={`m3-btn ${isActive ? 'm3-btn-tonal' : 'm3-btn-filled'}`}
                  style={{ flex: 1 }}
                  onClick={() => onSelectProject(p.id)}
                >
                  {isActive ? (
                    <>
                      <Check size={14} /> Active Workspace
                    </>
                  ) : (
                    'Open Workspace'
                  )}
                </button>
                {!isActive && onAttachProjectToChat && (
                  <button
                    className="m3-btn m3-btn-outlined"
                    style={{ padding: '0 10px', fontSize: 11.5 }}
                    onClick={() => onAttachProjectToChat(p.id)}
                    title="Attach this project to the active conversation"
                  >
                    + Attach
                  </button>
                )}
                {onNewChatInProject && (
                  <button
                    className="m3-btn m3-btn-outlined"
                    style={{ padding: '0 10px' }}
                    onClick={() => onNewChatInProject(p.id)}
                    title="Start new chat in this project"
                  >
                    <MessageSquarePlus size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
};
