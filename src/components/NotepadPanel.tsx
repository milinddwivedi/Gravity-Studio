import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  CheckSquare,
  Copy,
  Download,
  Eye,
  HelpCircle,
  Pencil,
  Plus,
  Search,
  Send,
  Square,
  Trash2
} from 'lucide-react';
import type { NoteItem, ProjectNotesState } from '../types';

export function formatNoteMarkdown(note: NoteItem): string {
  const todos = Array.isArray(note.todos) ? note.todos : [];
  const todoBlock = todos.length > 0
    ? `\n\n## Checklist\n${todos.map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}`).join('\n')}`
    : '';
  return `# ${note.title || 'Untitled'}\n\n${note.content || ''}${todoBlock}`.trim() + '\n';
}

interface NotepadPanelProps {
  projectName: string;
  notesState: ProjectNotesState;
  onUpdateNotes: (next: ProjectNotesState) => void;
  onSendNoteToChat: (note: NoteItem) => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

export const NotepadPanel: React.FC<NotepadPanelProps> = ({
  projectName,
  notesState,
  onUpdateNotes,
  onSendNoteToChat,
  onNotify
}) => {
  const [newTodo, setNewTodo] = useState('');
  const [showGuide, setShowGuide] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [noteFilter, setNoteFilter] = useState('');
  const [copiedNote, setCopiedNote] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const [editingTodoText, setEditingTodoText] = useState('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setNoteFilter('');
    setConfirmDeleteId(null);
    setNewTodo('');
    setEditingTodoId(null);
    setEditingTodoText('');
  }, [projectName]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const allNotes = notesState.notes;
  const trimmedFilter = noteFilter.trim().toLowerCase();
  const filteredNotes = allNotes.filter(
    (n) =>
      !trimmedFilter ||
      n.title.toLowerCase().includes(trimmedFilter) ||
      n.content.toLowerCase().includes(trimmedFilter) ||
      (n.todos || []).some((t) => t.text.toLowerCase().includes(trimmedFilter))
  );
  const activeNote =
    filteredNotes.find((n) => n.id === notesState.activeNoteId) ||
    filteredNotes[0] ||
    null;

  const updateActive = (patch: Partial<NoteItem>) => {
    if (!activeNote) return;
    const nextNotes = allNotes.map((n) =>
      n.id === activeNote.id ? { ...n, ...patch, updatedAt: Date.now() } : n
    );
    onUpdateNotes({ ...notesState, notes: nextNotes });
  };

  const addNote = () => {
    const id = 'note-' + Date.now();
    const created: NoteItem = {
      id,
      title: `Idea ${allNotes.length + 1}`,
      content: '',
      todos: [],
      updatedAt: Date.now()
    };
    setNoteFilter('');
    setConfirmDeleteId(null);
    onUpdateNotes({ activeNoteId: id, notes: [created, ...allNotes] });
  };

  const performDeleteNote = (id: string) => {
    if (allNotes.length <= 1) return;
    const remaining = allNotes.filter((n) => n.id !== id);
    const nextActiveId =
      notesState.activeNoteId === id ? remaining[0].id : notesState.activeNoteId;
    setConfirmDeleteId(null);
    onUpdateNotes({
      activeNoteId: nextActiveId,
      notes: remaining
    });
  };

  const handleRequestDeleteNote = (note: NoteItem) => {
    if (allNotes.length <= 1) return;
    const hasContent = Boolean(note.content.trim() || (note.todos || []).length > 0);
    if (hasContent && confirmDeleteId !== note.id) {
      setConfirmDeleteId(note.id);
      return;
    }
    performDeleteNote(note.id);
  };

  const addTodo = () => {
    if (!activeNote || !newTodo.trim()) return;
    updateActive({
      todos: [
        ...(activeNote.todos || []),
        { id: 'todo-' + Date.now(), text: newTodo.trim(), done: false }
      ]
    });
    setNewTodo('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 14, gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>Brainstorm Notepad</div>
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Auto-saved for {projectName}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 32, height: 32 }}
            onClick={() => setShowGuide((v) => !v)}
            title="Which AI Model is for what?"
          >
            <HelpCircle size={17} />
          </button>
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 32, padding: '0 10px', fontSize: 12 }}
            onClick={addNote}
          >
            <Plus size={14} /> Note
          </button>
        </div>
      </div>

      {/* Collapsible Which Model Is For What Cheat-Card */}
      {showGuide && (
        <div
          className="m3-card"
          style={{
            padding: 12,
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            fontSize: 12,
            lineHeight: 1.5
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Which Model Should I Pick?</div>
          <div>• <strong>Everyday Coding:</strong> DeepSeek V4.1 Flash Free (Default)</div>
          <div>• <strong>Huge Multi-File Projects:</strong> SubQ Savant 1.4 Free</div>
          <div>• <strong>UI & Screenshots:</strong> Nemotron 3.5 Super VL Free</div>
          <div>• <strong>Quick Tweaks:</strong> Nemotron 3.5 Lightning Free</div>
          <div>• <strong>Unlimited Offline:</strong> Qwen 3 8B / Qwen 3 Coder 30B (local Ollama)</div>
        </div>
      )}

      {/* Note Search */}
      <div style={{ position: 'relative' }}>
        <Search size={12} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--md-sys-color-on-surface-variant)' }} />
        <input
          data-testid="notepad-search-input"
          className="m3-input"
          style={{ height: 28, paddingLeft: 28, paddingRight: noteFilter ? 28 : 12, fontSize: 12, borderRadius: 9999 }}
          placeholder="Search notes..."
          value={noteFilter}
          onChange={(e) => setNoteFilter(e.target.value)}
        />
        {noteFilter && (
          <button
            className="m3-icon-btn"
            style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', width: 20, height: 20, fontSize: 11 }}
            onClick={() => setNoteFilter('')}
            title="Clear note search"
          >
            ×
          </button>
        )}
      </div>

      {/* Note Tabs */}
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
        {filteredNotes.map((n) => {
          const isSel = n.id === activeNote?.id;
          return (
            <div
              key={n.id}
              data-testid="notepad-note-tab"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: 9999,
                background: isSel
                  ? 'var(--md-sys-color-secondary-container)'
                  : 'var(--md-sys-color-surface-container)',
                paddingRight: allNotes.length > 1 ? 4 : 0
              }}
            >
              <button
                onClick={() => {
                  setConfirmDeleteId(null);
                  onUpdateNotes({ ...notesState, activeNoteId: n.id });
                }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: '5px 10px',
                  fontSize: 12,
                  fontWeight: isSel ? 600 : 400,
                  color: 'var(--md-sys-color-on-surface)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                {n.title || 'Untitled'}
              </button>
              {allNotes.length > 1 && (
                confirmDeleteId === n.id ? (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, paddingRight: 4 }}>
                    <button
                      onClick={() => performDeleteNote(n.id)}
                      style={{
                        border: 'none',
                        borderRadius: 9999,
                        padding: '1px 6px',
                        fontSize: 10.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        background: 'var(--md-sys-color-error)',
                        color: 'var(--md-sys-color-on-error)'
                      }}
                    >
                      Delete
                    </button>
                    <button
                      onClick={() => setConfirmDeleteId(null)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        fontSize: 10.5,
                        cursor: 'pointer',
                        color: 'var(--md-sys-color-on-surface-variant)'
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => handleRequestDeleteNote(n)}
                    title="Delete note"
                    style={{
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      color: 'var(--md-sys-color-on-surface-variant)',
                      padding: '2px 5px'
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                )
              )}
            </div>
          );
        })}
      </div>

      {trimmedFilter && filteredNotes.length === 0 && (
        <div
          className="m3-card"
          style={{
            padding: 18,
            textAlign: 'center',
            fontSize: 12.5,
            color: 'var(--md-sys-color-on-surface-variant)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8
          }}
        >
          <div>No notes match &ldquo;{noteFilter}&rdquo;.</div>
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 28, fontSize: 11.5, padding: '0 12px' }}
            onClick={() => setNoteFilter('')}
          >
            Clear Search
          </button>
        </div>
      )}

      {activeNote && (
        <>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              data-testid="notepad-title-input"
              className="m3-input"
              style={{ flex: 1, fontWeight: 600, padding: '7px 12px' }}
              value={activeNote.title}
              onChange={(e) => updateActive({ title: e.target.value })}
              placeholder="Note title..."
            />
            <button
              className="m3-icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={() => setPreviewMode((v) => !v)}
              title={previewMode ? 'Edit Note' : 'Preview Markdown'}
            >
              {previewMode ? <Pencil size={14} /> : <Eye size={14} />}
            </button>
            <button
              className="m3-icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={() => {
                navigator.clipboard.writeText(formatNoteMarkdown(activeNote)).catch(() => {});
                setCopiedNote(true);
                onNotify?.('Copied note & checklist', 'success');
                if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                copyTimerRef.current = setTimeout(() => setCopiedNote(false), 1400);
              }}
              title="Copy note & checklist"
            >
              {copiedNote ? <Check size={14} color="var(--md-sys-color-tertiary)" /> : <Copy size={14} />}
            </button>
            <button
              data-testid="notepad-export-btn"
              className="m3-icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={() => {
                const md = formatNoteMarkdown(activeNote);
                const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${activeNote.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'note'}.md`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              title="Export note & checklist to .md"
            >
              <Download size={14} />
            </button>
          </div>

          {previewMode ? (
            <div
              className="m3-card md-prose"
              style={{ flex: 1, minHeight: 150, padding: 12, overflowY: 'auto' }}
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) => (
                    <a
                      href={href}
                      onClick={(e) => {
                        e.preventDefault();
                        if (href && /^https?:\/\//i.test(href)) {
                          window.gravityAPI.openExternal(href);
                        }
                      }}
                      style={{ color: 'var(--md-sys-color-primary)', cursor: 'pointer' }}
                    >
                      {children}
                    </a>
                  )
                }}
              >
                {activeNote.content || '*Empty note — switch back to Edit mode to write.*'}
              </ReactMarkdown>
            </div>
          ) : (
            <textarea
              className="m3-textarea"
              style={{ flex: 1, minHeight: 150, resize: 'none', lineHeight: 1.55 }}
              value={activeNote.content}
              onChange={(e) => updateActive({ content: e.target.value })}
              placeholder="Write ideas, brainstorm features, paste links, or draft instructions for your AI..."
            />
          )}

          {/* Interactive Checklist */}
          <div
            className="m3-card"
            style={{ padding: 10, maxHeight: 185, overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                Checklist ({(activeNote.todos || []).filter((t) => t.done).length}/{(activeNote.todos || []).length})
              </span>
              {(activeNote.todos || []).some((t) => t.done) && (
                <button
                  className="m3-btn m3-btn-text"
                  style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                  onClick={() =>
                    updateActive({ todos: (activeNote.todos || []).filter((t) => !t.done) })
                  }
                >
                  Clear Completed
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
              {(activeNote.todos || []).map((t) => {
                const isEditingTodo = editingTodoId === t.id;
                const commitTodoEdit = () => {
                  const trimmed = editingTodoText.trim();
                  if (trimmed && trimmed !== t.text) {
                    updateActive({
                      todos: activeNote.todos.map((x) => (x.id === t.id ? { ...x, text: trimmed } : x))
                    });
                  }
                  setEditingTodoId(null);
                  setEditingTodoText('');
                };
                return (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <button
                    onClick={() =>
                      updateActive({
                        todos: activeNote.todos.map((x) =>
                          x.id === t.id ? { ...x, done: !x.done } : x
                        )
                      })
                    }
                    title={t.done ? 'Mark incomplete' : 'Mark complete'}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      cursor: 'pointer',
                      color: t.done ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline)'
                    }}
                  >
                    {t.done ? <CheckSquare size={15} /> : <Square size={15} />}
                  </button>
                  {isEditingTodo ? (
                    <input
                      className="m3-input"
                      autoFocus
                      style={{ flex: 1, height: 24, fontSize: 12, padding: '2px 7px' }}
                      value={editingTodoText}
                      onChange={(e) => setEditingTodoText(e.target.value)}
                      onBlur={commitTodoEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitTodoEdit();
                        else if (e.key === 'Escape') {
                          setEditingTodoId(null);
                          setEditingTodoText('');
                        }
                      }}
                    />
                  ) : (
                    <span
                      onDoubleClick={() => {
                        setEditingTodoId(t.id);
                        setEditingTodoText(t.text);
                      }}
                      title="Double-click to edit"
                      style={{
                        flex: 1,
                        fontSize: 12,
                        textDecoration: t.done ? 'line-through' : 'none',
                        opacity: t.done ? 0.6 : 1,
                        cursor: 'text'
                      }}
                    >
                      {t.text}
                    </span>
                  )}
                  <button
                    onClick={() => {
                      setEditingTodoId(t.id);
                      setEditingTodoText(t.text);
                    }}
                    title="Edit task"
                    style={{
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      color: 'var(--md-sys-color-on-surface-variant)'
                    }}
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    onClick={() =>
                      updateActive({
                        todos: activeNote.todos.filter((x) => x.id !== t.id)
                      })
                    }
                    title="Delete task"
                    style={{
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      color: 'var(--md-sys-color-on-surface-variant)'
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="m3-input"
                style={{ height: 30, fontSize: 12, padding: '4px 10px' }}
                placeholder="Add a task..."
                value={newTodo}
                onChange={(e) => setNewTodo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) addTodo();
                }}
              />
              <button
                className="m3-btn m3-btn-tonal"
                style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                disabled={!newTodo.trim()}
                onClick={addTodo}
              >
                Add
              </button>
            </div>
          </div>

          <button
            className="m3-btn m3-btn-filled"
            style={{ width: '100%' }}
            disabled={!activeNote.content.trim() && (activeNote.todos || []).length === 0}
            onClick={() => onSendNoteToChat(activeNote)}
          >
            <Send size={14} />
            Send Note & Checklist to Chat
          </button>
        </>
      )}
    </div>
  );
};
