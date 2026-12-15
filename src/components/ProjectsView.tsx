import React from 'react';
import { Check, FolderOpen, FolderPlus, Sparkles, Trash2 } from 'lucide-react';
import type { ProjectItem } from '../types';

interface ProjectsViewProps {
  projects: ProjectItem[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onAddProject: () => void;
  onRemoveProject: (id: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onAddProject,
  onRemoveProject
}) => {
  return (
    <main className="center-stage" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18,
          gap: 12
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 22, margin: '0 0 4px' }}>
            Your Projects &amp; Workspaces
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Open any folder on your computer to code, keep notes, and test live pages.
          </div>
        </div>
        <button className="m3-btn m3-btn-filled" onClick={onAddProject}>
          <FolderPlus size={16} />
          Open Folder
        </button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: 12
        }}
      >
        {projects.map((p) => {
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

              <button
                className={`m3-btn ${isActive ? 'm3-btn-tonal' : 'm3-btn-filled'}`}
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
            </div>
          );
        })}
      </div>
    </main>
  );
};
