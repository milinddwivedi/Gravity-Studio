import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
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

interface NotepadPanelProps {
  projectName: string;
  notesState: ProjectNotesState;
  onUpdateNotes: (next: ProjectNotesState) => void;
  onSendNoteToChat: (note: NoteItem) => void;
}

export const NotepadPanel: React.FC<NotepadPanelProps> = ({
  projectName,
  notesState,
  onUpdateNotes,
  onSendNoteToChat
}) => {
  const [newTodo, setNewTodo] = useState('');
  const [showGuide, setShowGuide] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [noteFilter, setNoteFilter] = useState('');

  const notes = notesState.notes.filter(
    (n) => !noteFilter.trim() || n.title.toLowerCase().includes(noteFilter.toLowerCase()) || n.content.toLowerCase().includes(noteFilter.toLowerCase())
  );
  const activeNote = notes.find((n) => n.id === notesState.activeNoteId) || notes[0] || notesState.notes[0];

  const updateActive = (patch: Partial<NoteItem>) => {
    if (!activeNote) return;
    const nextNotes = notes.map((n) =>
      n.id === activeNote.id ? { ...n, ...patch, updatedAt: Date.now() } : n
    );
    onUpdateNotes({ ...notesState, notes: nextNotes });
  };

  const addNote = () => {
    const id = 'note-' + Date.now();
    const created: NoteItem = {
      id,
      title: `Idea ${notes.length + 1}`,
      content: '',
      todos: [],
      updatedAt: Date.now()
    };
    onUpdateNotes({ activeNoteId: id, notes: [created, ...notes] });
  };

  const deleteNote = (id: string) => {
    if (notes.length <= 1) return;
    const remaining = notes.filter((n) => n.id !== id);
    onUpdateNotes({
      activeNoteId: remaining[0].id,
      notes: remaining
    });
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
          <div>• <strong>Unlimited Offline:</strong> Qwen 2.5 Coder 3B or Qwen 3 1.7B</div>
        </div>
      )}

      {/* Note Search */}
      <div style={{ position: 'relative' }}>
        <Search size={12} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--md-sys-color-on-surface-variant)' }} />
        <input
          className="m3-input"
          style={{ height: 28, paddingLeft: 28, fontSize: 12, borderRadius: 9999 }}
          placeholder="Search notes..."
          value={noteFilter}
          onChange={(e) => setNoteFilter(e.target.value)}
        />
      </div>

      {/* Note Tabs */}
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
        {notes.map((n) => {
          const isSel = n.id === activeNote?.id;
          return (
            <div
              key={n.id}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: 9999,
                background: isSel
                  ? 'var(--md-sys-color-secondary-container)'
                  : 'var(--md-sys-color-surface-container)',
                paddingRight: notes.length > 1 ? 4 : 0
              }}
            >
              <button
                onClick={() => onUpdateNotes({ ...notesState, activeNoteId: n.id })}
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
              {notes.length > 1 && (
                <button
                  onClick={() => deleteNote(n.id)}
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
              )}
            </div>
          );
        })}
      </div>

      {activeNote && (
        <>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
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
              onClick={() => navigator.clipboard.writeText(activeNote.content).catch(() => {})}
              title="Copy note text"
            >
              <Copy size={14} />
            </button>
            <button
              className="m3-icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={() => {
                const blob = new Blob([`# ${activeNote.title}\n\n${activeNote.content}`], { type: 'text/markdown;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${activeNote.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'note'}.md`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              title="Export note to .md"
            >
              <Download size={14} />
            </button>
          </div>

          {previewMode ? (
            <div
              className="m3-card md-prose"
              style={{ flex: 1, minHeight: 150, padding: 12, overflowY: 'auto' }}
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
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
              {(activeNote.todos || []).map((t) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <button
                    onClick={() =>
                      updateActive({
                        todos: activeNote.todos.map((x) =>
                          x.id === t.id ? { ...x, done: !x.done } : x
                        )
                      })
                    }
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
                  <span
                    style={{
                      flex: 1,
                      fontSize: 12,
                      textDecoration: t.done ? 'line-through' : 'none',
                      opacity: t.done ? 0.6 : 1
                    }}
                  >
                    {t.text}
                  </span>
                  <button
                    onClick={() =>
                      updateActive({
                        todos: activeNote.todos.filter((x) => x.id !== t.id)
                      })
                    }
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
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="m3-input"
                style={{ height: 30, fontSize: 12, padding: '4px 10px' }}
                placeholder="Add a task..."
                value={newTodo}
                onChange={(e) => setNewTodo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addTodo();
                }}
              />
              <button
                className="m3-btn m3-btn-tonal"
                style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                onClick={addTodo}
              >
                Add
              </button>
            </div>
          </div>

          <button
            className="m3-btn m3-btn-filled"
            style={{ width: '100%' }}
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
