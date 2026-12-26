import React, { useEffect, useState } from 'react';
import {
  Check,
  FileCode2,
  FolderOpen,
  Settings,
  Shield,
  Trash2,
  X
} from 'lucide-react';
import type {
  CustomAgent,
  EffortLevel,
  IntelligenceMode,
  PermissionPreset,
  ProjectItem,
  ProjectOverrideSettings
} from '../types';

interface ProjectSettingsModalProps {
  open: boolean;
  project: ProjectItem | null;
  allProjects?: ProjectItem[];
  currentSettings: ProjectOverrideSettings;
  agents: CustomAgent[];
  onClose: () => void;
  onSaveProject: (
    projectId: string,
    nextName: string,
    nextOverrides: ProjectOverrideSettings
  ) => Promise<void>;
  onRemoveProject: (projectId: string) => void;
  canRemove: boolean;
}

export const ProjectSettingsModal: React.FC<ProjectSettingsModalProps> = ({
  open,
  project,
  allProjects = [],
  currentSettings,
  agents,
  onClose,
  onSaveProject,
  onRemoveProject,
  canRemove
}) => {
  const [tab, setTab] = useState<'general' | 'rules'>('general');
  const [name, setName] = useState('');
  const [overrides, setOverrides] = useState<ProjectOverrideSettings>({});
  const [agentsMd, setAgentsMd] = useState('');
  const [memoryMd, setMemoryMd] = useState('');
  const [rulesDirty, setRulesDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !project) return;
    setTab('general');
    setName(project.name);
    setOverrides({
      defaultMode: currentSettings?.defaultMode || 'inherit',
      defaultEffort: currentSettings?.defaultEffort || 'inherit',
      defaultPermissionPreset: currentSettings?.defaultPermissionPreset || 'inherit',
      defaultAgentId: currentSettings?.defaultAgentId || 'auto',
      networkPolicy: currentSettings?.networkPolicy || 'inherit',
      customVerifyCommand: currentSettings?.customVerifyCommand || '',
      readOnlyWorkspace: Boolean(currentSettings?.readOnlyWorkspace),
      defaultLinkedProjects: Array.isArray(currentSettings?.defaultLinkedProjects) ? currentSettings.defaultLinkedProjects : []
    });
    setRulesDirty(false);
    setSavedNotice(null);
    setConfirmRemove(false);

    Promise.all([
      window.gravityAPI.readProjectDoc({ projectDir: project.path, filename: 'AGENTS.md' }).catch(() => ''),
      window.gravityAPI.readProjectDoc({ projectDir: project.path, filename: 'PROJECT_MEMORY.md' }).catch(() => '')
    ]).then(([a, m]) => {
      setAgentsMd(a || '');
      setMemoryMd(m || '');
      setRulesDirty(false);
    });
  }, [open, project, currentSettings]);

  if (!open || !project) return null;

  const handleSave = async () => {
    setSaving(true);
    setSavedNotice(null);
    try {
      await onSaveProject(project.id, name.trim() || project.name, overrides);
      if (rulesDirty || tab === 'rules') {
        await window.gravityAPI.writeProjectDoc({
          projectDir: project.path,
          filename: 'AGENTS.md',
          content: agentsMd
        });
        await window.gravityAPI.writeProjectDoc({
          projectDir: project.path,
          filename: 'PROJECT_MEMORY.md',
          content: memoryMd
        });
        setRulesDirty(false);
      }
      setSavedNotice('Project settings saved cleanly.');
    } catch (err: any) {
      setSavedNotice(`Could not save: ${err?.message || 'Unknown error'}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-dialog"
        data-testid="project-settings-modal"
        style={{ maxWidth: 680 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Settings size={17} />
            </div>
            <div>
              <div style={{ fontFamily: 'var(--md-font-display)', fontWeight: 600, fontSize: 16 }}>
                Project Settings — {project.name}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {project.path}
              </div>
            </div>
          </div>

          <button className="m3-icon-btn" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>

        {/* Sub-tabs */}
        <div
          style={{
            display: 'flex',
            gap: 6,
            padding: '10px 20px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-surface-container-low)'
          }}
        >
          <button
            className={`m3-chip ${tab === 'general' ? 'active' : ''}`}
            style={{ borderRadius: 9999 }}
            onClick={() => setTab('general')}
          >
            <Shield size={13} />
            General &amp; AI Defaults
          </button>
          <button
            className={`m3-chip ${tab === 'rules' ? 'active' : ''}`}
            style={{ borderRadius: 9999 }}
            onClick={() => setTab('rules')}
          >
            <FileCode2 size={13} />
            Rules &amp; Memory (AGENTS.md)
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px' }}>
          {tab === 'general' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 5 }}>
                  Project Label
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="m3-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Project display name..."
                  />
                  <button
                    className="m3-btn m3-btn-outlined"
                    onClick={() => window.gravityAPI.openPath(project.path)}
                    title="Open folder in Windows Explorer"
                  >
                    <FolderOpen size={14} />
                    Open Folder
                  </button>
                </div>
              </div>

              <div className="m3-card" style={{ padding: 14 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
                  Per-Project AI Workflow Overrides
                </div>
                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 12 }}>
                  Leave as Global Default to use the top chat bar settings, or lock a custom mode for this workspace.
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Intelligence Mode
                    </label>
                    <select
                      className="m3-input"
                      style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                      value={overrides.defaultMode || 'inherit'}
                      onChange={(e) =>
                        setOverrides((o) => ({
                          ...o,
                          defaultMode: e.target.value as IntelligenceMode | 'inherit'
                        }))
                      }
                    >
                      <option value="inherit">Use Global Toolbar Setting</option>
                      <option value="auto">Auto (Smart — Recommended)</option>
                      <option value="fast">Fast (Single Model)</option>
                      <option value="orchestrated">Plan &amp; Build</option>
                      <option value="council">Max Team (Parallel)</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Effort Level
                    </label>
                    <select
                      className="m3-input"
                      style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                      value={overrides.defaultEffort || 'inherit'}
                      onChange={(e) =>
                        setOverrides((o) => ({
                          ...o,
                          defaultEffort: e.target.value as EffortLevel | 'inherit'
                        }))
                      }
                    >
                      <option value="inherit">Use Global Toolbar Setting</option>
                      <option value="quick">Quick</option>
                      <option value="standard">Standard</option>
                      <option value="deep">Deep</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Permission Preset
                    </label>
                    <select
                      className="m3-input"
                      style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                      value={overrides.defaultPermissionPreset || 'inherit'}
                      onChange={(e) =>
                        setOverrides((o) => ({
                          ...o,
                          defaultPermissionPreset: e.target.value as PermissionPreset | 'inherit'
                        }))
                      }
                    >
                      <option value="inherit">Use Global Toolbar Setting</option>
                      <option value="review">Request Review (Strict)</option>
                      <option value="auto">Auto (Balanced)</option>
                      <option value="turbo">Turbo (Auto-Run Safe)</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Default Specialist Agent
                    </label>
                    <select
                      className="m3-input"
                      style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                      value={overrides.defaultAgentId || 'auto'}
                      onChange={(e) =>
                        setOverrides((o) => ({ ...o, defaultAgentId: e.target.value }))
                      }
                    >
                      <option value="auto">Auto (Pick Best Agent Automatically)</option>
                      {agents.map((ag) => (
                        <option key={ag.id} value={ag.id}>
                          {ag.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Network, Read-Only Lock & Default Linked Workspaces */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Network Policy
                    </label>
                    <select
                      className="m3-input"
                      style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                      value={overrides.networkPolicy || 'inherit'}
                      onChange={(e) => setOverrides((o) => ({ ...o, networkPolicy: e.target.value as any }))}
                    >
                      <option value="inherit">Use Global Setting</option>
                      <option value="either">Cloud + Local</option>
                      <option value="online">Cloud Only</option>
                      <option value="offline">Offline Only (Ollama)</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Custom Verify Command
                    </label>
                    <input
                      className="m3-input"
                      style={{ height: 34, fontSize: 12 }}
                      placeholder="e.g. npm run test"
                      value={overrides.customVerifyCommand || ''}
                      onChange={(e) => setOverrides((o) => ({ ...o, customVerifyCommand: e.target.value }))}
                    />
                  </div>
                </div>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, marginTop: 10, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(overrides.readOnlyWorkspace)}
                    onChange={(e) => setOverrides((o) => ({ ...o, readOnlyWorkspace: e.target.checked }))}
                  />
                  <span>Treat this workspace as Read-Only by default (protect from accidental edits)</span>
                </label>

                {allProjects.filter((p) => p.id !== project.id).length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      Default Linked Projects for New Chats
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {allProjects
                        .filter((p) => p.id !== project.id)
                        .map((p) => {
                          const linked = (overrides.defaultLinkedProjects || []).some((l) => l.projectId === p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              className={`m3-chip ${linked ? 'active' : ''}`}
                              style={{ height: 26, fontSize: 11 }}
                              onClick={() =>
                                setOverrides((o) => {
                                  const cur = Array.isArray(o.defaultLinkedProjects) ? o.defaultLinkedProjects : [];
                                  return {
                                    ...o,
                                    defaultLinkedProjects: linked
                                      ? cur.filter((l) => l.projectId !== p.id)
                                      : [...cur, { projectId: p.id, access: 'read-write' }]
                                  };
                                })
                              }
                            >
                              {linked ? '✓ ' : '+ '}
                              {p.name}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>

              {canRemove && (
                <div
                  className="m3-card"
                  style={{
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>Remove from Projects List</div>
                    <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      Removes the shortcut from your sidebar only; your files on disk stay untouched.
                    </div>
                  </div>
                  {confirmRemove ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="m3-btn"
                        style={{
                          height: 30,
                          fontSize: 12,
                          background: 'var(--md-sys-color-error)',
                          color: 'var(--md-sys-color-on-error)'
                        }}
                        onClick={() => {
                          onRemoveProject(project.id);
                          onClose();
                        }}
                      >
                        Confirm Remove
                      </button>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 30, fontSize: 12 }}
                        onClick={() => setConfirmRemove(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      className="m3-btn m3-btn-outlined"
                      style={{ height: 30, fontSize: 12, color: 'var(--md-sys-color-error)' }}
                      onClick={() => setConfirmRemove(true)}
                    >
                      <Trash2 size={13} />
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                  AGENTS.md (Project Rules &amp; Definition of Done)
                </label>
                <textarea
                  className="m3-textarea"
                  rows={7}
                  style={{ fontFamily: 'var(--md-font-mono)', fontSize: 12 }}
                  value={agentsMd}
                  onChange={(e) => {
                    setAgentsMd(e.target.value);
                    setRulesDirty(true);
                  }}
                  placeholder="Write rules every AI session in this workspace should follow..."
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                  PROJECT_MEMORY.md (Persistent Architecture &amp; Context Notes)
                </label>
                <textarea
                  className="m3-textarea"
                  rows={6}
                  style={{ fontFamily: 'var(--md-font-mono)', fontSize: 12 }}
                  value={memoryMd}
                  onChange={(e) => {
                    setMemoryMd(e.target.value);
                    setRulesDirty(true);
                  }}
                  placeholder="Key conventions, tech stack, or decisions remembered across chats..."
                />
              </div>
            </div>
          )}

          {savedNotice && (
            <div
              style={{
                marginTop: 12,
                padding: '8px 12px',
                borderRadius: 10,
                background: 'var(--md-sys-color-tertiary-container)',
                color: 'var(--md-sys-color-on-tertiary-container)',
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                gap: 6
              }}
            >
              <Check size={14} />
              <span>{savedNotice}</span>
            </div>
          )}
        </div>

        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8
          }}
        >
          <button className="m3-btn m3-btn-text" onClick={onClose}>
            Close
          </button>
          <button className="m3-btn m3-btn-filled" disabled={saving} onClick={handleSave}>
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
};
