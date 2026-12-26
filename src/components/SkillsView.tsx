import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkCheck, Check, ChevronDown, ChevronRight, Copy, Eye, Plus, Search, Sparkles, Trash2, Wrench, X } from 'lucide-react';
import type { SkillItem } from '../types';

interface SkillsViewProps {
  skills: SkillItem[];
  attachedSkillIds: string[];
  onToggleAttach: (slug: string) => void;
  projectDir: string;
  onRefreshSkills: () => void;
  autoSkills: boolean;
  onToggleAutoSkills: () => void;
  onOpenLearnModal?: () => void;
}

type FilterTab = 'mine' | 'project' | 'global' | 'attached' | 'plugin';

function friendlyScopeBadge(sk: SkillItem): string {
  if (sk.scope === 'project') return 'This Project';
  if (sk.scope === 'studio') return sk.sourceLabel || 'Video Studio';
  if (sk.scope === 'plugin') {
    const label = sk.sourceLabel || sk.pluginName || 'Plugin';
    return label.startsWith('Plugin:') ? label : `Plugin: ${label}`;
  }
  return 'All Projects';
}

export const SkillsView: React.FC<SkillsViewProps> = ({
  skills,
  attachedSkillIds,
  onToggleAttach,
  projectDir,
  onRefreshSkills,
  autoSkills,
  onToggleAutoSkills,
  onOpenLearnModal
}) => {
  const [filter, setFilter] = useState<FilterTab>('mine');
  const [search, setSearch] = useState('');
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<{
    scope: 'global' | 'project';
    slug: string;
    name: string;
    description: string;
    instructions: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [inspectSkill, setInspectSkill] = useState<SkillItem | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  useEffect(() => {
    if (!inspectSkill) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectSkill(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectSkill]);

  const counts = {
    mine: skills.filter((s) => s.scope === 'project' || s.scope === 'global' || s.scope === 'antigravity' || s.scope === 'studio').length,
    project: skills.filter((s) => s.scope === 'project').length,
    global: skills.filter((s) => s.scope === 'global' || s.scope === 'antigravity' || s.scope === 'studio').length,
    attached: skills.filter((s) => attachedSkillIds.includes(s.slug)).length,
    plugin: skills.filter((s) => s.scope === 'plugin').length
  };

  const trimmedQuery = search.trim().toLowerCase();
  const filtered = skills.filter((sk) => {
    if (trimmedQuery) {
      return (
        sk.name.toLowerCase().includes(trimmedQuery) ||
        sk.description.toLowerCase().includes(trimmedQuery) ||
        sk.slug.toLowerCase().includes(trimmedQuery) ||
        (sk.pluginName || '').toLowerCase().includes(trimmedQuery) ||
        (sk.sourceLabel || '').toLowerCase().includes(trimmedQuery)
      );
    }
    if (filter === 'attached') return attachedSkillIds.includes(sk.slug);
    if (filter === 'mine') return sk.scope === 'project' || sk.scope === 'global' || sk.scope === 'antigravity' || sk.scope === 'studio';
    if (filter === 'global') return sk.scope === 'global' || sk.scope === 'antigravity' || sk.scope === 'studio';
    if (filter === 'project') return sk.scope === 'project';
    if (filter === 'plugin') return sk.scope === 'plugin';
    return true;
  });

  const pluginGroups = useMemo(() => {
    const groups = new Map<string, SkillItem[]>();
    for (const sk of skills) {
      if (sk.scope !== 'plugin') continue;
      const key = sk.sourceLabel || sk.pluginName || 'Other Plugins';
      const arr = groups.get(key) || [];
      arr.push(sk);
      groups.set(key, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [skills]);

  const startCreate = () => {
    setEditing({
      scope: 'global',
      slug: '',
      name: 'My Custom Skill',
      description: 'Teaches the AI how to follow my favorite workflow.',
      instructions:
        '1. Explain everything simply.\n2. Keep the UI clean using Google Material Design 3.'
    });
  };

  const cloneEditable = (sk: SkillItem) => {
    setEditing({
      scope: 'global',
      slug: `${sk.slug}-custom`,
      name: `${sk.name} (Custom)`,
      description: sk.description,
      instructions: sk.instructions || ''
    });
  };

  const handleSave = async () => {
    if (!editing || !editing.name.trim()) return;
    setSaving(true);
    try {
      await window.gravityAPI.saveSkill({
        ...editing,
        projectDir
      });
      setEditing(null);
      onRefreshSkills();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (skill: SkillItem) => {
    if (skill.readOnly || skill.scope === 'builtin') return;
    if (confirmDeletePath !== skill.filePath) {
      setConfirmDeletePath(skill.filePath);
      setTimeout(() => setConfirmDeletePath((cur) => (cur === skill.filePath ? null : cur)), 3500);
      return;
    }
    setConfirmDeletePath(null);
    await window.gravityAPI.deleteSkill(skill.filePath);
    onRefreshSkills();
  };

  return (
    <main className="center-stage" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 14,
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 21, margin: '0 0 3px' }}>
            Skills
          </h2>
          <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Automatic playbooks that guide AI on specific tasks. Leave Auto Skills ON — Gravity Studio picks what it needs automatically.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className={`m3-chip ${autoSkills ? 'active' : ''}`}
            style={{ height: 34, borderRadius: 9999, padding: '0 13px', fontSize: 12 }}
            onClick={onToggleAutoSkills}
            title="Automatically applies matching skills behind the scenes based on your message"
          >
            <Sparkles size={13} />
            Auto Skills: {autoSkills ? 'ON' : 'OFF'}
          </button>
          {onOpenLearnModal && (
            <button
              className="m3-btn m3-btn-tonal"
              style={{ height: 34, fontSize: 12.5 }}
              onClick={onOpenLearnModal}
              title="View and manage rules, memories, and skills saved via /learn"
            >
              <BookmarkCheck size={14} />
              Learned Rules &amp; Memory
            </button>
          )}
          <button className="m3-btn m3-btn-filled" style={{ height: 34, fontSize: 12.5 }} onClick={startCreate}>
            <Plus size={15} />
            Add Skill
          </button>
        </div>
      </div>

      {/* Filter Tabs + Search */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 14,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              { id: 'mine', label: `My Skills (${counts.mine})` },
              { id: 'project', label: `This Project (${counts.project})` },
              { id: 'global', label: `All Projects (${counts.global})` },
              { id: 'attached', label: `Pinned (${counts.attached})` },
              { id: 'plugin', label: `From Plugins (${counts.plugin})` }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              className={`m3-chip ${!trimmedQuery && filter === t.id ? 'active' : ''}`}
              style={{ borderRadius: 9999, height: 28, fontSize: 12 }}
              onClick={() => {
                setSearch('');
                setFilter(t.id);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', width: 230 }}>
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
            style={{ height: 32, paddingLeft: 30, paddingRight: search ? 26 : 12, borderRadius: 9999, fontSize: 12 }}
            placeholder="Search all skills..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              className="m3-icon-btn"
              style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', width: 20, height: 20 }}
              onClick={() => setSearch('')}
              aria-label="Clear search"
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      {editing && (
        <div className="m3-card" style={{ padding: 18, marginBottom: 20 }}>
          <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>Create / Edit Skill</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Skill Name</label>
              <input
                className="m3-input"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Save Scope</label>
              <select
                className="m3-input"
                value={editing.scope}
                onChange={(e) =>
                  setEditing({ ...editing, scope: e.target.value as 'global' | 'project' })
                }
              >
                <option value="global">All Projects (Global)</option>
                <option value="project">This Project Only (.agents/skills)</option>
              </select>
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 12, fontWeight: 600 }}>When to Use It</label>
            <input
              className="m3-input"
              value={editing.description}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            />
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Skill Instructions</label>
            <textarea
              className="m3-textarea"
              rows={5}
              value={editing.instructions}
              onChange={(e) => setEditing({ ...editing, instructions: e.target.value })}
            />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="m3-btn m3-btn-filled" disabled={saving} onClick={handleSave}>
              {saving ? 'Saving...' : 'Save Skill'}
            </button>
            <button className="m3-btn m3-btn-outlined" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {(() => {
        const renderCard = (sk: SkillItem) => {
          const isAttached = attachedSkillIds.includes(sk.slug);
          const isEditable = !sk.readOnly && (sk.scope === 'global' || sk.scope === 'project');
          return (
            <div
              key={sk.id}
              className="m3-card"
              style={{
                padding: 13,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 6 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 8px',
                      borderRadius: 9999,
                      fontSize: 10.5,
                      fontWeight: 600,
                      background: 'var(--md-sys-color-secondary-container)',
                      color: 'var(--md-sys-color-on-secondary-container)'
                    }}
                  >
                    <Wrench size={10} />
                    {friendlyScopeBadge(sk)}
                  </span>

                  {isEditable ? (
                    <div style={{ display: 'flex', gap: 2 }}>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 24, padding: '0 6px', fontSize: 11.5 }}
                        onClick={() =>
                          setEditing({
                            scope: sk.scope === 'project' ? 'project' : 'global',
                            slug: sk.slug,
                            name: sk.name,
                            description: sk.description,
                            instructions: sk.instructions
                          })
                        }
                      >
                        Edit
                      </button>
                      <button
                        className={confirmDeletePath === sk.filePath ? 'm3-btn m3-btn-tonal' : 'm3-icon-btn'}
                        style={
                          confirmDeletePath === sk.filePath
                            ? { height: 24, padding: '0 7px', fontSize: 11, color: 'var(--md-sys-color-error)' }
                            : { width: 24, height: 24 }
                        }
                        onClick={() => handleDelete(sk)}
                        title={confirmDeletePath === sk.filePath ? 'Click again to delete skill' : 'Delete skill'}
                      >
                        {confirmDeletePath === sk.filePath ? 'Delete?' : <Trash2 size={12} />}
                      </button>
                    </div>
                  ) : (
                    sk.instructions && (
                      <div style={{ display: 'flex', gap: 2 }}>
                        <button
                          className="m3-btn m3-btn-text"
                          style={{ height: 24, padding: '0 6px', fontSize: 11 }}
                          onClick={() => setInspectSkill(sk)}
                          title="Inspect skill instructions"
                        >
                          <Eye size={11} /> View
                        </button>
                        <button
                          className="m3-btn m3-btn-text"
                          style={{ height: 24, padding: '0 6px', fontSize: 11 }}
                          onClick={() => cloneEditable(sk)}
                          title="Create your own editable copy"
                        >
                          <Copy size={11} /> Clone
                        </button>
                      </div>
                    )
                  )}
                </div>

                <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 3 }}>{sk.name}</div>
                {Array.isArray(sk.supportingFiles) && sk.supportingFiles.length > 0 && (
                  <div style={{ fontSize: 10.5, color: 'var(--md-sys-color-primary)', fontWeight: 500, marginBottom: 3 }}>
                    +{sk.supportingFiles.length} supporting {sk.supportingFiles.length === 1 ? 'file' : 'files'}
                  </div>
                )}
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--md-sys-color-on-surface-variant)',
                    lineHeight: 1.4,
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden'
                  }}
                >
                  {sk.description}
                </div>
              </div>

              <button
                className={`m3-btn ${isAttached ? 'm3-btn-tonal' : 'm3-btn-outlined'}`}
                style={{ height: 30, fontSize: 12 }}
                onClick={() => onToggleAttach(sk.slug)}
              >
                {isAttached ? (
                  <>
                    <Check size={13} /> Pinned
                  </>
                ) : (
                  'Pin'
                )}
              </button>
            </div>
          );
        };

        if (filter === 'plugin' && !trimmedQuery) {
          const allExpanded =
            pluginGroups.length > 0 && pluginGroups.every(([label]) => Boolean(expandedPlugins[label]));
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {pluginGroups.length > 1 && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    className="m3-chip"
                    style={{ height: 25, fontSize: 11, borderRadius: 9999 }}
                    onClick={() => {
                      if (allExpanded) {
                        setExpandedPlugins({});
                      } else {
                        const next: Record<string, boolean> = {};
                        for (const [label] of pluginGroups) next[label] = true;
                        setExpandedPlugins(next);
                      }
                    }}
                  >
                    {allExpanded ? 'Collapse All' : 'Expand All'}
                  </button>
                </div>
              )}
              {pluginGroups.map(([pluginLabel, items]) => {
                const isOpen = Boolean(expandedPlugins[pluginLabel]);
                return (
                  <div key={pluginLabel} className="m3-card" style={{ overflow: 'hidden' }}>
                    <button
                      onClick={() =>
                        setExpandedPlugins((prev) => ({ ...prev, [pluginLabel]: !prev[pluginLabel] }))
                      }
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '11px 14px',
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        color: 'var(--md-sys-color-on-surface)',
                        textAlign: 'left'
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5 }}>
                        {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <span>{pluginLabel}</span>
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 9999,
                          background: 'var(--md-sys-color-surface-container)',
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        {items.length} skill{items.length === 1 ? '' : 's'}
                      </span>
                    </button>
                    {isOpen && (
                      <div
                        style={{
                          padding: '0 12px 12px',
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))',
                          gap: 10,
                          borderTop: '1px solid var(--md-sys-color-outline-variant)',
                          paddingTop: 12
                        }}
                      >
                        {items.map(renderCard)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        }

        if (filtered.length === 0) {
          return (
            <div className="m3-card" style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {trimmedQuery ? (
                `No skills match "${search.trim()}".`
              ) : filter === 'attached' ? (
                'No skills pinned yet. Auto Skills handles matching automatically.'
              ) : filter === 'project' ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <span>No project-specific skills yet. Create one just for this project.</span>
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 30, fontSize: 12 }}
                    onClick={() =>
                      setEditing({
                        scope: 'project',
                        slug: '',
                        name: 'Project Playbook',
                        description: 'Teaches AI conventions specific to this project.',
                        instructions: '1. Follow this project structure.\n2. Verify changes after edits.'
                      })
                    }
                  >
                    <Plus size={13} /> Create Project Skill
                  </button>
                </div>
              ) : (
                'No skills in this category.'
              )}
            </div>
          );
        }

        return (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(235px, 1fr))',
              gap: 10
            }}
          >
            {filtered.map(renderCard)}
          </div>
        );
      })()}

      {inspectSkill && (
        <div className="modal-backdrop" onClick={() => setInspectSkill(null)}>
          <div className="modal-dialog" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--md-sys-color-outline-variant)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong style={{ fontSize: 15 }}>{inspectSkill.name}</strong>
                <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>{inspectSkill.filePath}</div>
              </div>
              <button className="m3-icon-btn" onClick={() => setInspectSkill(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {Array.isArray(inspectSkill.supportingFiles) && inspectSkill.supportingFiles.length > 0 && (
                <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--md-sys-color-outline-variant)', fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  <strong style={{ color: 'var(--md-sys-color-on-surface)' }}>Supporting files:</strong>{' '}
                  {inspectSkill.supportingFiles.join(', ')}
                </div>
              )}
              <pre style={{ margin: 0, padding: 16, fontFamily: 'var(--md-font-mono)', fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {inspectSkill.instructions || inspectSkill.description}
              </pre>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
