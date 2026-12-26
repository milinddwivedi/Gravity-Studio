import React, { useEffect, useRef, useState } from 'react';
import { FolderGit2, FolderPlus, Lock, Pencil, Plus, X } from 'lucide-react';
import type { AttachedWorkspaceInfo, ProjectItem, WorkspaceAccessMode } from '../types';

interface ConversationWorkspacesPopoverProps {
  primaryProject: ProjectItem | null;
  attachedWorkspaces: AttachedWorkspaceInfo[];
  allProjects: ProjectItem[];
  onAttachProject: (projectId: string, access?: WorkspaceAccessMode) => void;
  onDetachProject: (projectId: string) => void;
  onToggleAccess: (projectId: string) => void;
  onBrowseNewFolder: () => void;
}

export const ConversationWorkspacesPopover: React.FC<ConversationWorkspacesPopoverProps> = ({
  primaryProject,
  attachedWorkspaces,
  allProjects,
  onAttachProject,
  onDetachProject,
  onToggleAccess,
  onBrowseNewFolder
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!primaryProject) return null;

  const secondary = attachedWorkspaces.filter((w) => !w.isPrimary && w.id !== primaryProject.id);
  const attachedIds = new Set([primaryProject.id, ...secondary.map((w) => w.id)]);
  const availableToAdd = allProjects.filter((p) => !attachedIds.has(p.id));

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', minWidth: 0, maxWidth: '100%', flex: '0 1 auto' }}>
      <button
        type="button"
        data-testid="conversation-workspaces-trigger"
        className="m3-chip"
        onClick={() => setOpen((v) => !v)}
        title="Manage projects attached to this conversation"
        style={{
          height: 26,
          padding: '0 8px',
          fontSize: 12,
          borderRadius: 9999,
          gap: 5,
          maxWidth: 'min(165px, 100%)',
          minWidth: 0,
          overflow: 'hidden'
        }}
      >
        <FolderGit2 size={12} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
          {primaryProject.name}
        </span>
        {secondary.length > 0 && (
          <span
            data-testid="conversation-workspaces-count"
            style={{
              fontSize: 10,
              fontWeight: 700,
              padding: '0 5px',
              borderRadius: 9999,
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)'
            }}
          >
            +{secondary.length}
          </span>
        )}
      </button>

      {open && (
        <div
          data-testid="conversation-workspaces-popover"
          className="ag-popover"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            width: 'min(320px, calc(100vw - 48px))',
            padding: 10,
            zIndex: 220,
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 650, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>Projects in this chat</span>
            <span style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {1 + secondary.length} attached
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              padding: '6px 8px',
              borderRadius: 8,
              background: 'var(--md-sys-color-surface-container-low)',
              border: '1px solid var(--md-sys-color-outline-variant)'
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {primaryProject.name}
              </div>
              <div style={{ fontSize: 10, opacity: 0.68, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {primaryProject.path}
              </div>
            </div>
            <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 9999, background: 'var(--md-sys-color-primary-container)', color: 'var(--md-sys-color-on-primary-container)' }}>
              Primary
            </span>
          </div>

          {secondary.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {secondary.map((ws) => (
                <div
                  key={ws.id}
                  data-testid={`linked-workspace-row-${ws.id}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: 'var(--md-sys-color-surface-container)',
                    border: '1px solid var(--md-sys-color-outline-variant)'
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 12, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ws.name}
                    </div>
                    <div style={{ fontSize: 10, opacity: 0.68, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ws.path}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="m3-btn m3-btn-text"
                    style={{ height: 22, padding: '0 6px', fontSize: 10, gap: 3 }}
                    title={ws.access === 'read-only' ? 'Switch to Read-Write' : 'Switch to Read-Only'}
                    onClick={() => onToggleAccess(ws.id)}
                  >
                    {ws.access === 'read-only' ? <Lock size={10} /> : <Pencil size={10} />}
                    {ws.access === 'read-only' ? 'RO' : 'RW'}
                  </button>
                  <button
                    type="button"
                    className="m3-icon-btn"
                    style={{ width: 22, height: 22 }}
                    title="Detach from this chat"
                    onClick={() => onDetachProject(ws.id)}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {availableToAdd.length > 0 && (
            <div style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Attach another project
              </div>
              <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
                {availableToAdd.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="ag-timeline-row"
                    style={{ padding: '5px 8px' }}
                    onClick={() => onAttachProject(p.id, 'read-write')}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <Plus size={12} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                    </span>
                    <span style={{ fontSize: 10, opacity: 0.65 }}>Attach</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            className="m3-btn m3-btn-outlined"
            style={{ height: 30, fontSize: 11.5, justifyContent: 'center' }}
            onClick={() => {
              setOpen(false);
              onBrowseNewFolder();
            }}
          >
            <FolderPlus size={13} />
            Add New Folder…
          </button>
        </div>
      )}
    </div>
  );
};
