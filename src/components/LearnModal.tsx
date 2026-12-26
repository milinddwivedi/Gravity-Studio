import React, { useEffect, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  Edit3,
  Globe,
  FolderOpen,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import type { LearningCandidate, LearningEntry, LearningKind, LearningScope } from '../types';

interface LearnModalProps {
  open: boolean;
  initialTab?: 'teach' | 'saved';
  projectName?: string;
  hasProject?: boolean;
  learnings: LearningEntry[];
  candidates: LearningCandidate[];
  extracting: boolean;
  onClose: () => void;
  onScanChat: () => void;
  onSaveLearning: (payload: {
    text: string;
    title?: string;
    scope: LearningScope;
    kind: LearningKind;
  }) => Promise<{ ok: boolean; error?: string; deduped?: boolean }>;
  onToggleLearning: (id: string, enabled: boolean) => Promise<void>;
  onUpdateLearning: (
    id: string,
    patch: { title?: string; content?: string; scope?: LearningScope; kind?: LearningKind }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteLearning: (id: string) => Promise<void>;
}

const KIND_LABELS: Record<LearningKind, string> = {
  rule: 'Rule',
  memory: 'Memory',
  skill: 'Skill'
};

export const LearnModal: React.FC<LearnModalProps> = ({
  open,
  initialTab = 'teach',
  projectName = 'Current Project',
  hasProject = true,
  learnings,
  candidates,
  extracting,
  onClose,
  onScanChat,
  onSaveLearning,
  onToggleLearning,
  onUpdateLearning,
  onDeleteLearning
}) => {
  const [tab, setTab] = useState<'teach' | 'saved'>(initialTab);
  const [manualText, setManualText] = useState('');
  const [manualScope, setManualScope] = useState<LearningScope>(hasProject ? 'project' : 'global');
  const [manualKind, setManualKind] = useState<LearningKind>('rule');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [candidateEdits, setCandidateEdits] = useState<Record<string, { content: string; scope: LearningScope; kind: LearningKind }>>({});
  const [scopeFilter, setScopeFilter] = useState<'all' | 'project' | 'global'>('all');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{ title: string; content: string; scope: LearningScope; kind: LearningKind } | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setFeedback(null);
      setManualScope(hasProject ? 'project' : 'global');
    }
  }, [open, initialTab, hasProject]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const getCandidateDraft = (c: LearningCandidate) =>
    candidateEdits[c.id] || {
      content: c.content,
      scope: hasProject ? c.scope : 'global',
      kind: c.kind
    };

  const handleSaveManual = async () => {
    if (!manualText.trim()) return;
    setSaving(true);
    setFeedback(null);
    const res = await onSaveLearning({
      text: manualText.trim(),
      scope: hasProject ? manualScope : 'global',
      kind: manualKind
    });
    setSaving(false);
    if (res.ok) {
      setManualText('');
      setFeedback({
        kind: 'ok',
        text: res.deduped
          ? 'Already remembered — updated your existing learning and kept it active.'
          : 'Saved! Gravity Studio will apply this starting on your very next message.'
      });
    } else {
      setFeedback({ kind: 'err', text: res.error || 'Could not save learning.' });
    }
  };

  const handleSaveCandidate = async (c: LearningCandidate) => {
    const draft = getCandidateDraft(c);
    setFeedback(null);
    const res = await onSaveLearning({
      text: draft.content,
      title: c.title,
      scope: hasProject ? draft.scope : 'global',
      kind: draft.kind
    });
    if (res.ok) {
      setSavedIds((prev) => ({ ...prev, [c.id]: true }));
      setFeedback({ kind: 'ok', text: `Saved "${c.title}".` });
    } else {
      setFeedback({ kind: 'err', text: res.error || 'Could not save lesson.' });
    }
  };

  const filtered = learnings.filter((item) => {
    if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.content.toLowerCase().includes(q) ||
      item.kind.toLowerCase().includes(q)
    );
  });

  return (
    <div
      className="modal-backdrop"
      data-testid="learn-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="m3-card"
        style={{
          width: 'min(680px, 94vw)',
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0,
          borderRadius: 20
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px 12px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BookmarkCheck size={20} color="var(--md-sys-color-primary)" />
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Learn &amp; Memory (/learn)</h2>
              <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Save rules, facts, and workflows so Gravity Studio remembers them on future chats.
              </div>
            </div>
          </div>
          <button type="button" className="m3-icon-btn" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 20px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)'
          }}
        >
          <button
            type="button"
            className={`m3-chip ${tab === 'teach' ? 'm3-chip-active' : ''}`}
            style={{
              height: 30,
              fontSize: 12,
              background: tab === 'teach' ? 'var(--md-sys-color-primary-container)' : undefined,
              color: tab === 'teach' ? 'var(--md-sys-color-on-primary-container)' : undefined,
              fontWeight: tab === 'teach' ? 700 : 500
            }}
            onClick={() => setTab('teach')}
          >
            <Sparkles size={13} /> Teach &amp; Extract
          </button>
          <button
            type="button"
            className={`m3-chip ${tab === 'saved' ? 'm3-chip-active' : ''}`}
            style={{
              height: 30,
              fontSize: 12,
              background: tab === 'saved' ? 'var(--md-sys-color-primary-container)' : undefined,
              color: tab === 'saved' ? 'var(--md-sys-color-on-primary-container)' : undefined,
              fontWeight: tab === 'saved' ? 700 : 500
            }}
            onClick={() => setTab('saved')}
          >
            Saved Learnings ({learnings.length})
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {feedback && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 12,
                fontSize: 12.5,
                background: feedback.kind === 'ok' ? 'var(--ag-status-ok-bg)' : 'var(--md-sys-color-error-container)',
                color: feedback.kind === 'ok' ? 'var(--ag-status-ok-fg)' : 'var(--md-sys-color-on-error-container)',
                border: `1px solid ${feedback.kind === 'ok' ? 'var(--ag-status-ok-border)' : 'transparent'}`
              }}
            >
              {feedback.text}
            </div>
          )}

          {tab === 'teach' ? (
            <>
              {/* Manual Teach Box */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: 'var(--md-sys-color-surface-container-low)',
                  border: '1px solid var(--md-sys-color-outline-variant)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10
                }}
              >
                <label style={{ fontSize: 12.5, fontWeight: 600 }}>
                  Teach Gravity Studio something to remember
                </label>
                <textarea
                  className="m3-input"
                  rows={3}
                  style={{ resize: 'vertical', padding: '9px 12px', fontSize: 12.5, height: 'auto' }}
                  placeholder="Example: Always explain technical changes in plain English with bullet points. Or: In this project, run npm.cmd run verify after editing UI files."
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      className="m3-input"
                      style={{ height: 30, fontSize: 12, padding: '0 8px', width: 155 }}
                      value={hasProject ? manualScope : 'global'}
                      onChange={(e) => setManualScope(e.target.value as LearningScope)}
                    >
                      {hasProject && <option value="project">This Project ({projectName})</option>}
                      <option value="global">All Projects (Global)</option>
                    </select>
                    <select
                      className="m3-input"
                      style={{ height: 30, fontSize: 12, padding: '0 8px', width: 115 }}
                      value={manualKind}
                      onChange={(e) => setManualKind(e.target.value as LearningKind)}
                    >
                      <option value="rule">Rule</option>
                      <option value="memory">Memory</option>
                      <option value="skill">Skill</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    className="m3-btn m3-btn-filled"
                    style={{ height: 32, padding: '0 14px', fontSize: 12.5 }}
                    disabled={saving || !manualText.trim()}
                    onClick={() => void handleSaveManual()}
                  >
                    {saving ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Save Learning
                  </button>
                </div>
              </div>

              {/* Extracted Candidates */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>Lessons detected from current chat</span>
                  <button
                    type="button"
                    className="m3-chip"
                    style={{ height: 26, fontSize: 11.5 }}
                    disabled={extracting}
                    onClick={onScanChat}
                  >
                    {extracting ? <Loader2 size={12} className="spin" /> : <Sparkles size={12} />}
                    {extracting ? 'Scanning…' : 'Rescan Chat'}
                  </button>
                </div>

                {candidates.length === 0 ? (
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 12,
                      textAlign: 'center',
                      fontSize: 12,
                      color: 'var(--md-sys-color-on-surface-variant)',
                      background: 'var(--md-sys-color-surface-container-low)',
                      border: '1px dashed var(--md-sys-color-outline-variant)'
                    }}
                  >
                    {extracting
                      ? 'Looking through recent messages for reusable rules and preferences…'
                      : 'No new rules detected in this chat yet. You can type one directly above or use /learn <rule> in chat.'}
                  </div>
                ) : (
                  candidates.map((c) => {
                    const draft = getCandidateDraft(c);
                    const isSaved = Boolean(savedIds[c.id]);
                    return (
                      <div
                        key={c.id}
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          background: 'var(--md-sys-color-surface-container-lowest)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <strong style={{ fontSize: 12.5 }}>{c.title}</strong>
                          <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                            {c.reason}
                          </span>
                        </div>
                        <textarea
                          className="m3-input"
                          rows={2}
                          style={{ padding: '6px 10px', fontSize: 12, height: 'auto', resize: 'vertical' }}
                          value={draft.content}
                          onChange={(e) =>
                            setCandidateEdits((prev) => ({
                              ...prev,
                              [c.id]: { ...draft, content: e.target.value }
                            }))
                          }
                        />
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <select
                              className="m3-input"
                              style={{ height: 26, fontSize: 11.5, padding: '0 6px', width: 130 }}
                              value={draft.scope}
                              onChange={(e) =>
                                setCandidateEdits((prev) => ({
                                  ...prev,
                                  [c.id]: { ...draft, scope: e.target.value as LearningScope }
                                }))
                              }
                            >
                              {hasProject && <option value="project">This Project</option>}
                              <option value="global">All Projects</option>
                            </select>
                            <select
                              className="m3-input"
                              style={{ height: 26, fontSize: 11.5, padding: '0 6px', width: 95 }}
                              value={draft.kind}
                              onChange={(e) =>
                                setCandidateEdits((prev) => ({
                                  ...prev,
                                  [c.id]: { ...draft, kind: e.target.value as LearningKind }
                                }))
                              }
                            >
                              <option value="rule">Rule</option>
                              <option value="memory">Memory</option>
                              <option value="skill">Skill</option>
                            </select>
                          </div>
                          <button
                            type="button"
                            className={`m3-btn ${isSaved ? 'm3-btn-tonal' : 'm3-btn-filled'}`}
                            style={{ height: 28, padding: '0 12px', fontSize: 11.5 }}
                            disabled={isSaved || !draft.content.trim()}
                            onClick={() => void handleSaveCandidate(c)}
                          >
                            {isSaved ? <><Check size={12} /> Saved</> : 'Save'}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <>
              {/* Saved List Filters */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(['all', 'project', 'global'] as const).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      className="m3-chip"
                      style={{
                        height: 26,
                        fontSize: 11.5,
                        background: scopeFilter === sc ? 'var(--md-sys-color-secondary-container)' : undefined,
                        fontWeight: scopeFilter === sc ? 700 : 500
                      }}
                      onClick={() => setScopeFilter(sc)}
                    >
                      {sc === 'all' ? 'All' : sc === 'project' ? 'This Project' : 'Global'}
                    </button>
                  ))}
                </div>
                <div style={{ position: 'relative', flex: '1 1 180px', maxWidth: 260 }}>
                  <Search size={13} style={{ position: 'absolute', left: 10, top: 8, opacity: 0.6 }} />
                  <input
                    className="m3-input"
                    style={{ height: 28, fontSize: 12, paddingLeft: 28, width: '100%' }}
                    placeholder="Filter learnings..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>

              {filtered.length === 0 ? (
                <div
                  style={{
                    padding: 20,
                    borderRadius: 12,
                    textAlign: 'center',
                    fontSize: 12.5,
                    color: 'var(--md-sys-color-on-surface-variant)'
                  }}
                >
                  No saved learnings match your filter yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {filtered.map((item) => {
                    const isEditing = editingId === item.id && editDraft;
                    const mirrorBase = item.mirrorPath ? item.mirrorPath.replace(/\\/g, '/').split('/').slice(-2).join('/') : '';
                    return (
                      <div
                        key={item.id}
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          background: 'var(--md-sys-color-surface-container-lowest)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          opacity: item.enabled ? 1 : 0.65,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6
                        }}
                      >
                        {isEditing ? (
                          <>
                            <input
                              className="m3-input"
                              style={{ height: 28, fontSize: 12, padding: '0 8px' }}
                              value={editDraft.title}
                              onChange={(e) => setEditDraft({ ...editDraft, title: e.target.value })}
                            />
                            <textarea
                              className="m3-input"
                              rows={3}
                              style={{ fontSize: 12, padding: '6px 8px', height: 'auto' }}
                              value={editDraft.content}
                              onChange={(e) => setEditDraft({ ...editDraft, content: e.target.value })}
                            />
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
                              <button
                                type="button"
                                className="m3-chip"
                                style={{ height: 26, fontSize: 11.5 }}
                                onClick={() => {
                                  setEditingId(null);
                                  setEditDraft(null);
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="m3-btn m3-btn-filled"
                                style={{ height: 26, fontSize: 11.5, padding: '0 12px' }}
                                onClick={async () => {
                                  const res = await onUpdateLearning(item.id, editDraft);
                                  if (res.ok) {
                                    setEditingId(null);
                                    setEditDraft(null);
                                    setFeedback({ kind: 'ok', text: 'Updated learning.' });
                                  } else {
                                    setFeedback({ kind: 'err', text: res.error || 'Could not update.' });
                                  }
                                }}
                              >
                                Save
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: 12.5 }}>{item.title}</strong>
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                    fontSize: 10,
                                    padding: '1px 7px',
                                    borderRadius: 9999,
                                    background: 'var(--md-sys-color-surface-container-highest)'
                                  }}
                                >
                                  {item.scope === 'global' ? <Globe size={10} /> : <FolderOpen size={10} />}
                                  {item.scope === 'global' ? 'Global' : 'Project'}
                                </span>
                                <span
                                  style={{
                                    fontSize: 10,
                                    padding: '1px 7px',
                                    borderRadius: 9999,
                                    background: 'var(--md-sys-color-primary-container)',
                                    color: 'var(--md-sys-color-on-primary-container)'
                                  }}
                                >
                                  {KIND_LABELS[item.kind]}
                                </span>
                                {mirrorBase && (
                                  <code style={{ fontSize: 10, opacity: 0.72 }}>{mirrorBase}</code>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <button
                                  type="button"
                                  className="m3-chip"
                                  style={{ height: 24, fontSize: 10.5, padding: '0 8px' }}
                                  onClick={() => void onToggleLearning(item.id, !item.enabled)}
                                >
                                  {item.enabled ? 'Active' : 'Paused'}
                                </button>
                                <button
                                  type="button"
                                  className="m3-icon-btn"
                                  style={{ width: 24, height: 24 }}
                                  title="Edit learning"
                                  onClick={() => {
                                    setEditingId(item.id);
                                    setEditDraft({
                                      title: item.title,
                                      content: item.content,
                                      scope: item.scope,
                                      kind: item.kind
                                    });
                                  }}
                                >
                                  <Edit3 size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="m3-icon-btn"
                                  style={{ width: 24, height: 24, color: 'var(--md-sys-color-error)' }}
                                  title="Delete learning"
                                  onClick={() => void onDeleteLearning(item.id)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface)', opacity: 0.9, whiteSpace: 'pre-wrap' }}>
                              {item.content}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
