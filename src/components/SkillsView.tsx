import React, { useState } from 'react';
import { Check, Copy, Eye, Plus, Search, Sparkles, Trash2, Wrench, X } from 'lucide-react';
import type { SkillItem } from '../types';

interface SkillsViewProps {
  skills: SkillItem[];
  attachedSkillIds: string[];
  onToggleAttach: (slug: string) => void;
  projectDir: string;
  onRefreshSkills: () => void;
  autoSkills: boolean;
  onToggleAutoSkills: () => void;
}

type FilterTab = 'all' | 'attached' | 'global' | 'antigravity' | 'plugin' | 'project';

export const SkillsView: React.FC<SkillsViewProps> = ({
  skills,
  attachedSkillIds,
  onToggleAttach,
  projectDir,
  onRefreshSkills,
  autoSkills,
  onToggleAutoSkills
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{
    scope: 'global' | 'project';
    slug: string;
    name: string;
    description: string;
    instructions: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [inspectSkill, setInspectSkill] = useState<SkillItem | null>(null);

  const counts = {
    all: skills.length,
    attached: skills.filter((s) => attachedSkillIds.includes(s.slug)).length,
    global: skills.filter((s) => s.scope === 'global').length,
    antigravity: skills.filter((s) => s.scope === 'antigravity').length,
    plugin: skills.filter((s) => s.scope === 'plugin').length,
    project: skills.filter((s) => s.scope === 'project').length
  };

  const filtered = skills.filter((sk) => {
    if (filter === 'attached' && !attachedSkillIds.includes(sk.slug)) return false;
    if (filter !== 'all' && filter !== 'attached' && sk.scope !== filter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      sk.name.toLowerCase().includes(q) ||
      sk.description.toLowerCase().includes(q) ||
      sk.slug.toLowerCase().includes(q) ||
      (sk.pluginName || '').toLowerCase().includes(q)
    );
  });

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
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 22, margin: '0 0 4px' }}>
            Skills Library ({skills.length})
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Automatically discovers Gravity Studio, Antigravity, and installed Plugin skills.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className={`m3-chip ${autoSkills ? 'active' : ''}`}
            style={{ height: 36, borderRadius: 9999, padding: '0 14px', fontSize: 12.5 }}
            onClick={onToggleAutoSkills}
          >
            <Sparkles size={14} />
            Auto In-Work Skills: {autoSkills ? 'ON' : 'OFF'}
          </button>
          <button className="m3-btn m3-btn-filled" onClick={startCreate}>
            <Plus size={16} />
            Add New Skill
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
          marginBottom: 16,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'attached', label: `Pinned (${counts.attached})` },
              { id: 'global', label: `Gravity Studio (${counts.global})` },
              { id: 'antigravity', label: `Antigravity (${counts.antigravity})` },
              { id: 'plugin', label: `Plugins (${counts.plugin})` },
              { id: 'project', label: `This Project (${counts.project})` }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              className={`m3-chip ${filter === t.id ? 'active' : ''}`}
              style={{ borderRadius: 9999 }}
              onClick={() => setFilter(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', width: 240 }}>
          <Search
            size={14}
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
            style={{ height: 34, paddingLeft: 32, borderRadius: 9999, fontSize: 12.5 }}
            placeholder="Search skills..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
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

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(235px, 1fr))',
          gap: 12
        }}
      >
        {filtered.map((sk) => {
          const isAttached = attachedSkillIds.includes(sk.slug);
          const isEditable = !sk.readOnly && (sk.scope === 'global' || sk.scope === 'project');
          return (
            <div
              key={sk.id}
              className="m3-card"
              style={{
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 6 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '3px 10px',
                      borderRadius: 9999,
                      fontSize: 11,
                      fontWeight: 600,
                      background: 'var(--md-sys-color-secondary-container)',
                      color: 'var(--md-sys-color-on-secondary-container)'
                    }}
                  >
                    <Wrench size={11} />
                    {sk.sourceLabel || sk.scope}
                  </span>

                  {isEditable ? (
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 28, padding: '0 8px', fontSize: 12 }}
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
                        className="m3-icon-btn"
                        style={{ width: 28, height: 28 }}
                        onClick={() => handleDelete(sk)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ) : (
                    sk.instructions && (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          className="m3-btn m3-btn-text"
                          style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
                          onClick={() => setInspectSkill(sk)}
                          title="Inspect skill instructions"
                        >
                          <Eye size={11} /> View
                        </button>
                        <button
                          className="m3-btn m3-btn-text"
                          style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
                          onClick={() => cloneEditable(sk)}
                          title="Create your own editable copy"
                        >
                          <Copy size={11} /> Clone
                        </button>
                      </div>
                    )
                  )}
                </div>

                <div style={{ fontWeight: 600, fontSize: 14.5, marginBottom: 4 }}>{sk.name}</div>
                {Array.isArray(sk.supportingFiles) && sk.supportingFiles.length > 0 && (
                  <div style={{ fontSize: 10.5, color: 'var(--md-sys-color-primary)', fontWeight: 500, marginBottom: 4 }}>
                    +{sk.supportingFiles.length} supporting {sk.supportingFiles.length === 1 ? 'file' : 'files'}
                  </div>
                )}
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--md-sys-color-on-surface-variant)',
                    lineHeight: 1.45,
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
                onClick={() => onToggleAttach(sk.slug)}
              >
                {isAttached ? (
                  <>
                    <Check size={14} /> Pinned for Next Chat
                  </>
                ) : (
                  'Pin to Next Chat Message'
                )}
              </button>
            </div>
          );
        })}
      </div>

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
