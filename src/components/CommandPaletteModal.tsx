import React, { useEffect, useRef, useState } from 'react';
import {
  Command,
  FileCode2,
  Folder,
  MessageSquare,
  Search,
  Settings,
  Terminal,
  X
} from 'lucide-react';

export type PaletteGroup = 'all' | 'commands' | 'files' | 'conversations' | 'projects' | 'settings';

export interface PaletteAction {
  id: string;
  label: string;
  category: string;
  group?: Exclude<PaletteGroup, 'all'>;
  subtitle?: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  actions: PaletteAction[];
  initialCategory?: PaletteGroup;
  onClose: () => void;
}

const GROUPS: Array<{ id: PaletteGroup; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'commands', label: 'Commands' },
  { id: 'files', label: 'Files' },
  { id: 'conversations', label: 'Conversations' },
  { id: 'projects', label: 'Projects' },
  { id: 'settings', label: 'Settings' }
];

function groupIcon(group?: Exclude<PaletteGroup, 'all'>) {
  switch (group) {
    case 'files':
      return <FileCode2 size={13} color="var(--md-sys-color-primary)" />;
    case 'conversations':
      return <MessageSquare size={13} color="var(--md-sys-color-tertiary)" />;
    case 'projects':
      return <Folder size={13} color="var(--md-sys-color-primary)" />;
    case 'settings':
      return <Settings size={13} color="var(--md-sys-color-on-surface-variant)" />;
    default:
      return <Terminal size={13} color="var(--md-sys-color-on-surface-variant)" />;
  }
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  actions,
  initialCategory = 'all',
  onClose
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState<PaletteGroup>(initialCategory);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setSelectedGroup(initialCategory);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open, initialCategory]);

  if (!open) return null;

  const filtered = actions
    .filter((a) => {
      if (selectedGroup !== 'all') {
        const g = a.group || 'commands';
        if (g !== selectedGroup) return false;
      }
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (
        a.label.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        (a.subtitle && a.subtitle.toLowerCase().includes(q))
      );
    })
    .slice(0, 60);

  const safeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-dialog"
        data-testid="command-palette"
        style={{ maxWidth: 620, maxHeight: '76vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '12px 14px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            gap: 10
          }}
        >
          <Command size={16} color="var(--md-sys-color-primary)" />
          <Search size={14} color="var(--md-sys-color-on-surface-variant)" />
          <input
            ref={inputRef}
            style={{
              flex: 1,
              border: 'none',
              background: 'transparent',
              color: 'var(--md-sys-color-on-surface)',
              fontSize: 13.5,
              outline: 'none'
            }}
            placeholder={`Search ${selectedGroup === 'all' ? 'files, commands, conversations, projects, settings' : selectedGroup}...`}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'ArrowDown' && filtered.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => {
                  const next = (i + 1) % filtered.length;
                  listRef.current?.querySelector(`[data-palette-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
                  return next;
                });
              } else if (e.key === 'ArrowUp' && filtered.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => {
                  const next = (i - 1 + filtered.length) % filtered.length;
                  listRef.current?.querySelector(`[data-palette-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
                  return next;
                });
              } else if (e.key === 'Enter' && filtered[safeIdx]) {
                e.preventDefault();
                filtered[safeIdx].run();
                onClose();
              }
            }}
          />
          <button className="m3-icon-btn" style={{ width: 26, height: 26 }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* Category Filter Pills (Antigravity Multi-Category Quick Switcher) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            padding: '8px 14px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-surface-container-low)',
            overflowX: 'auto'
          }}
        >
          {GROUPS.map((g) => {
            const active = selectedGroup === g.id;
            return (
              <button
                key={g.id}
                className={`m3-chip ${active ? 'active' : ''}`}
                style={{ height: 25, fontSize: 11.5, padding: '0 10px', borderRadius: 9999 }}
                onClick={() => {
                  setSelectedGroup(g.id);
                  setActiveIdx(0);
                }}
              >
                {g.label}
              </button>
            );
          })}
          <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', marginLeft: 'auto', flexShrink: 0 }}>
            {filtered.length} result{filtered.length === 1 ? '' : 's'}
          </span>
        </div>

        <div ref={listRef} style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
          {filtered.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              No matching {selectedGroup === 'all' ? 'items' : selectedGroup} found.
            </div>
          ) : (
            filtered.map((a, idx) => {
              const sel = idx === safeIdx;
              return (
                <button
                  key={a.id}
                  data-palette-idx={idx}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    a.run();
                    onClose();
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 11px',
                    borderRadius: 10,
                    border: 'none',
                    background: sel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                    color: sel
                      ? 'var(--md-sys-color-on-secondary-container)'
                      : 'var(--md-sys-color-on-surface)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: 13
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
                    <span style={{ flexShrink: 0, display: 'inline-flex' }}>{groupIcon(a.group)}</span>
                    <span style={{ fontWeight: sel ? 600 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {a.label}
                    </span>
                    {a.subtitle && (
                      <span style={{ fontSize: 11, opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {a.subtitle}
                      </span>
                    )}
                    <span style={{ fontSize: 10.5, opacity: 0.65, flexShrink: 0 }}>{a.category}</span>
                  </div>
                  {a.shortcut && (
                    <kbd
                      style={{
                        fontSize: 11,
                        fontFamily: 'var(--md-font-mono)',
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'var(--md-sys-color-surface-container)',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                        flexShrink: 0
                      }}
                    >
                      {a.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
